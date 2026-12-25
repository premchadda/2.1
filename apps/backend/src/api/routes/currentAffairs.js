import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { auth, protect } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { requireFeatureAvailable } from "../../middleware/featureAvailability.middleware.js";

const router = express.Router();

// Admin-configured availability gate (SettingsService coming-soon config).
router.use(requireFeatureAvailable("currentAffairs"));

// NOTE: The optimized list handler (GET /) is served by
// current-affairs-public.js via mountExtractedRoutes.

/**
 * GET /api/current-affairs/:id
 * Get single current affairs article
 */
router.get("/:id", async (req, res, next) => {
  try {
    const { id } = req.params;
    // Express matches in registration order, so this parameterised route sits in
    // front of the literal `GET /categories` route declared further down and
    // would swallow it ("categories" parsed as an article id → 404). Forward the
    // literal so its handler is reachable — same pattern as doubts.js and
    // studyGroups.js.
    if (id === "categories") return next();

    const result = await dbHelpers.query(
      `SELECT id, title, content, category,
              COALESCE(published_at, created_at) AS date,
              COALESCE(metadata->>'language', 'en') AS language,
              is_active, created_at, updated_at, slug, excerpt, category_id,
              exam_id, image_asset_id, published_at, is_featured, view_count
       FROM current_affairs
       WHERE (id::text = $1 OR slug = $1)
         AND is_active = true AND is_deleted IS DISTINCT FROM true
       ORDER BY (id::text = $1) DESC, id DESC
       LIMIT 1`,
      [id],
    );

    if (result.rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, error: "Article not found" });
    }

    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: sanitizeErrorMessage(error) });
  }
});

async function resolveCaId(idOrSlug) {
  if (/^\d+$/.test(String(idOrSlug))) {
    return parseInt(idOrSlug, 10);
  }
  const { rows } = await dbHelpers.query(
    `SELECT id FROM current_affairs
     WHERE slug = $1 AND is_active = true AND is_deleted IS DISTINCT FROM true
     LIMIT 1`,
    [idOrSlug],
  );
  return rows[0]?.id ?? null;
}

function parseCaQuestions(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * GET /api/current-affairs/:id/quiz
 * Get quiz for current affairs article
 */
router.get("/:id/quiz", auth, async (req, res) => {
  try {
    const caId = await resolveCaId(req.params.id);
    if (!caId) {
      return res.status(404).json({ success: false, error: "Quiz not found" });
    }

    const result = await dbHelpers.query(
      `SELECT id, ca_id, title, quiz_date, total_questions, questions, created_at
       FROM ca_quizzes
       WHERE ca_id = $1 AND is_active = true AND is_deleted IS DISTINCT FROM true
       ORDER BY id DESC
       LIMIT 1`,
      [caId],
    );

    const quiz = result.rows[0];
    if (!quiz) {
      return res.status(404).json({ success: false, error: "Quiz not found" });
    }

    // SECURITY: Sanitize questions to remove correct answers before sending to client
    const questions = parseCaQuestions(quiz.questions);
    quiz.questions = questions.map((q) => {
      if (!q || typeof q !== "object") return q;
      const {
        correctAnswer: _ca,
        correct_answer: _cas,
        correctOption: _co,
        correct_option: _cos,
        explanation: _exp,
        ...safeQ
      } = q;
      return safeQ;
    });

    res.json({ success: true, data: quiz });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: sanitizeErrorMessage(error) });
  }
});

/**
 * POST /api/current-affairs/:id/quiz/attempt
 * Submit quiz answers (authenticated)
 */
router.post("/:id/quiz/attempt", protect, async (req, res) => {
  try {
    const caId = await resolveCaId(req.params.id);
    if (!caId) {
      return res.status(404).json({ success: false, error: "Quiz not found" });
    }

    const userId = req.user.id;
    const answers = req.body?.answers ?? {};

    // Get quiz questions
    const quizResult = await dbHelpers.query(
      `SELECT id, questions FROM ca_quizzes
       WHERE ca_id = $1 AND is_active = true AND is_deleted IS DISTINCT FROM true
       ORDER BY id DESC
       LIMIT 1`,
      [caId],
    );

    if (quizResult.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Quiz not found" });
    }

    const questions = parseCaQuestions(quizResult.rows[0].questions);
    if (questions.length === 0) {
      return res
        .status(400)
        .json({ success: false, error: "Quiz has no questions" });
    }

    let correctCount = 0;
    const questionResults = [];

    const normalizeChoice = (value, options) => {
      if (value === null || value === undefined || value === "") return null;
      const list = Array.isArray(options) ? options : [];
      const raw = String(value).trim();
      const upper = raw.toUpperCase();
      if (/^[0-9]+$/.test(raw)) {
        const idx = Number.parseInt(raw, 10);
        if (idx >= 0 && idx < list.length) return idx;
      }
      if (/^[A-H]$/.test(upper)) {
        const idx = upper.charCodeAt(0) - 65;
        if (idx >= 0 && idx < list.length) return idx;
      }
      const lower = raw.toLowerCase();
      const matchedIdx = list.findIndex((opt) => {
        const text =
          typeof opt === "object" && opt !== null
            ? String(opt.text ?? opt.en ?? opt.label ?? opt.value ?? "")
            : String(opt ?? "");
        return text.trim().toLowerCase() === lower;
      });
      return matchedIdx >= 0 ? matchedIdx : lower;
    };

    questions.forEach((question, index) => {
      const expected =
        question?.correctAnswer ??
        question?.correct_answer ??
        question?.correctOption ??
        question?.correct_option;
      const given = Array.isArray(answers)
        ? answers[index]
        : (answers?.[index] ?? answers?.[question?.id]);
      const normExpected = normalizeChoice(expected, question?.options);
      const normGiven = normalizeChoice(given, question?.options);
      const isCorrect = normExpected !== null && normGiven === normExpected;
      if (isCorrect) correctCount++;
      questionResults.push({
        questionId: question?.id ?? index + 1,
        isCorrect,
      });
    });

    const percentage = (correctCount / questions.length) * 100;

    // Save attempt
    const insertResult = await dbHelpers.query(
      `INSERT INTO ca_quiz_attempts (user_id, ca_id, answers, correct_count, percentage, created_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       RETURNING id, correct_count, percentage`,
      [userId, caId, JSON.stringify(answers), correctCount, percentage],
    );

    res.json({
      success: true,
      data: {
        attemptId: insertResult.rows[0].id,
        correctCount: insertResult.rows[0].correct_count,
        percentage: insertResult.rows[0].percentage,
        totalQuestions: questions.length,
        questionResults,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: sanitizeErrorMessage(error) });
  }
});

/**
 * GET /api/current-affairs/categories
 * Get all CA categories
 */
router.get("/categories", async (req, res) => {
  try {
    const { rows } = await dbHelpers.query(
      `SELECT DISTINCT category FROM current_affairs
       WHERE is_active = true AND is_deleted IS DISTINCT FROM true
         AND category IS NOT NULL
       ORDER BY category`,
    );

    res.json({
      success: true,
      data: rows.map((row) => row.category).filter(Boolean),
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: sanitizeErrorMessage(error) });
  }
});

export default router;
