import express from "express";
import {
  dbHelpers,
  withTransaction,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, optionalAuth } from "../../middleware/auth.middleware.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import {
  getQuestionResponseType,
  resolveNegativeMarking,
  resolveQuestionMarks,
  scoreQuestionAnswer,
} from "../../shared/utils/scoreAttempt.js";
import {
  enrichQuestionsWithImageAssets,
  getCorrectOption,
  getQuestionCorrectOptionIds,
  getQuestionId,
  getQuestionOptionIds,
  sanitizeQuestionForAttempt,
} from "./test.helpers.js";

const router = express.Router();

export const toPublicQuizDTO = (row, user = null) => {
  const q = dbHelpers.toCamel(row);
  const entitlement = EntitlementService.getTestEntitlement(user, q);
  const qCount =
    Number(q.totalQuestions ?? q.questionCount) ||
    (Array.isArray(q.questionIds) ? q.questionIds.length : 0);
  return {
    id: q.id,
    _id: q.id,
    publicId: q.publicId || q.slug || String(q.id),
    slug: q.slug || `quiz-${q.id}`,
    title: q.title,
    description: q.description || "",
    subject: q.subject || null,
    subjectId: q.subjectId ?? null,
    chapter: q.chapter || null,
    chapterId: q.chapterId ?? null,
    topic: q.topic || null,
    topicId: q.topicId ?? null,
    category: q.category || "Quizzes",
    difficulty: q.difficulty || "medium",
    duration: Number(q.duration) || 15,
    totalQuestions: qCount,
    totalMarks: Number(q.totalMarks) || qCount,
    passingMarks: q.passingMarks ?? q.passingScore ?? null,
    negativeMarking: resolveNegativeMarking(q, 0),
    isPro: Boolean(q.isPro),
    isPublic: q.isPublic !== false,
    tags: Array.isArray(q.tags) ? q.tags : [],
    type: "quiz",
    testType: "quiz",
    sourceTable: "quizzes",
    entitlement,
    createdAt: q.createdAt || null,
  };
};

async function findPublishedCatalogQuiz(executor, id) {
  const rawId = String(id || "").trim();
  const isInt = /^\d+$/.test(rawId);
  const textIdParam = isInt ? "$2" : "$1";
  const { rows } = await executor.query(
    `SELECT * FROM quizzes
       WHERE is_active = true
         AND COALESCE(is_deleted, false) = false
         AND COALESCE(is_public, true) = true
         AND (status IS NULL OR LOWER(status) IN ('active', 'published'))
         AND (${isInt ? "id = $1::int OR" : ""} slug = ${textIdParam} OR public_id = ${textIdParam})
       LIMIT 1`,
    isInt ? [parseInt(rawId, 10), rawId] : [rawId],
  );
  return rows[0] ?? null;
}

async function loadCatalogQuizQuestions(executor, row) {
  let questionRows = [];
  const quizId = row.id;
  const regRes = await executor.query(
    "SELECT to_regclass('public.quiz_questions') IS NOT NULL AS enabled",
  );
  if (regRes?.rows?.[0]?.enabled) {
    const m2mRes = await executor.query(
      `SELECT q.*
           FROM quiz_questions qq
           JOIN questions q ON q.id = qq.question_id
           WHERE qq.quiz_id = $1
             AND q.is_active = true
             AND COALESCE(q.is_deleted, false) = false
           ORDER BY qq.order_index ASC, q.id ASC`,
      [quizId],
    );
    questionRows = m2mRes.rows || [];
  }

  if (questionRows.length === 0) {
    const legacyIds = Array.isArray(row.question_ids) ? row.question_ids : [];
    const fallbackRes = await executor.query(
      `SELECT q.*
         FROM questions q
         WHERE q.is_active = true
           AND COALESCE(q.is_deleted, false) = false
           AND (q.quiz_id = $1 OR q.id = ANY($2::int[]))
         ORDER BY array_position($2::int[], q.id) NULLS LAST, q.question_number ASC, q.id ASC`,
      [quizId, legacyIds],
    );
    questionRows = fallbackRes.rows || [];
  }

  return questionRows.map((question) => dbHelpers.toCamel(question));
}

function quizUnavailable(res, dto) {
  if (!dto)
    return res.status(404).json({ success: false, message: "Quiz not found" });
  return res.status(403).json({
    success: false,
    code: dto.entitlement.reason || "PRO_REQUIRED",
    message: dto.entitlement.message || "Pro Pass required for this quiz",
  });
}

router.get("/:id", optionalAuth, async (req, res) => {
  try {
    const row = await findPublishedCatalogQuiz(dbHelpers.pool, req.params.id);
    const dto = row && toPublicQuizDTO(row, req.user);
    if (!dto?.entitlement.allowed) return quizUnavailable(res, dto);
    const questions = await loadCatalogQuizQuestions(dbHelpers.pool, row);
    const enriched = await enrichQuestionsWithImageAssets(questions);
    return res.json({
      success: true,
      data: { ...dto, questions: enriched.map(sanitizeQuestionForAttempt) },
    });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

const CATALOG_QUIZ_SUBMIT_GRACE_MS = 15_000;

router.post("/:id/attempts", protect, async (req, res) => {
  try {
    const started = await withTransaction(async (client) => {
      const row = await findPublishedCatalogQuiz(client, req.params.id);
      const dto = row && toPublicQuizDTO(row, req.user);
      if (!dto?.entitlement.allowed) return { unavailable: true, dto };

      await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [
        req.user.id,
      ]);
      await client.query(
        `UPDATE catalog_quiz_attempts SET expired_at = now()
         WHERE user_id = $1 AND quiz_id = $2 AND submitted_at IS NULL
           AND expired_at IS NULL AND deadline_at + $3 * interval '1 millisecond' <= now()`,
        [req.user.id, row.id, CATALOG_QUIZ_SUBMIT_GRACE_MS],
      );
      const { rows: open } = await client.query(
        `SELECT id, deadline_at, questions FROM catalog_quiz_attempts
         WHERE user_id = $1 AND quiz_id = $2 AND submitted_at IS NULL AND expired_at IS NULL`,
        [req.user.id, row.id],
      );
      if (open.length) return { attempt: open[0] };

      const questions = await loadCatalogQuizQuestions(client, row);
      if (!questions.length) return { empty: true };

      const { rows: inserted } = await client.query(
        `INSERT INTO catalog_quiz_attempts (quiz_id, user_id, quiz_snapshot, questions, deadline_at)
         VALUES ($1, $2, $3, $4, now() + $5 * interval '1 second')
         RETURNING id, deadline_at, questions`,
        [
          row.id,
          req.user.id,
          JSON.stringify({
            title: dto.title,
            passingMarks: dto.passingMarks,
            totalMarks: dto.totalMarks,
            negativeMarking: dto.negativeMarking,
          }),
          JSON.stringify(questions),
          Math.max(1, Math.round(dto.duration * 60)),
        ],
      );
      return { attempt: inserted[0] };
    });
    if (started.unavailable) return quizUnavailable(res, started.dto);
    if (started.empty)
      return res.status(409).json({
        success: false,
        message: "This quiz has no available questions",
      });
    const { id, deadline_at: deadlineAt, questions } = started.attempt;
    const enriched = await enrichQuestionsWithImageAssets(questions);
    return res.json({
      success: true,
      data: {
        attemptId: id,
        deadlineAt,
        serverNow: new Date().toISOString(),
        questions: enriched.map(sanitizeQuestionForAttempt),
      },
    });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/attempts/:attemptId/submit", protect, async (req, res) => {
  const { attemptId } = req.params;
  const { answers } = req.body ?? {};
  if (
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(attemptId) ||
    !Array.isArray(answers)
  ) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid quiz submission" });
  }
  try {
    const submission = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT questions, quiz_snapshot, deadline_at, expired_at, result
         FROM catalog_quiz_attempts WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [attemptId, req.user.id],
      );
      const attempt = rows[0];
      if (!attempt) return { status: 404, message: "Quiz attempt not found" };
      if (attempt.result) return { result: attempt.result };
      if (
        attempt.expired_at ||
        Date.now() >
          new Date(attempt.deadline_at).getTime() + CATALOG_QUIZ_SUBMIT_GRACE_MS
      ) {
        return { status: 409, message: "This quiz attempt has expired" };
      }
      if (answers.length > attempt.questions.length) {
        return { status: 400, message: "Too many answers" };
      }

      const answerByQuestionId = new Map();
      const hasObjectQuestionIds = answers.some(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          !Array.isArray(entry) &&
          entry.questionId !== undefined &&
          entry.questionId !== null,
      );
      if (hasObjectQuestionIds) {
        for (const entry of answers) {
          if (
            entry &&
            typeof entry === "object" &&
            !Array.isArray(entry) &&
            entry.questionId !== undefined &&
            entry.questionId !== null
          ) {
            const key = String(entry.questionId).trim();
            if (!answerByQuestionId.has(key)) {
              answerByQuestionId.set(key, entry);
            }
          }
        }
      }

      const rawTotalMarks = Number(attempt.quiz_snapshot.totalMarks);
      const defaultMarksPerQuestion =
        Number.isFinite(rawTotalMarks) &&
        rawTotalMarks > 0 &&
        attempt.questions.length > 0
          ? rawTotalMarks / attempt.questions.length
          : 2;
      const quizNegativeMarking = resolveNegativeMarking(
        attempt.quiz_snapshot,
        undefined,
      );

      const result = {
        score: 0,
        totalMarks: 0,
        correct: 0,
        wrong: 0,
        unattempted: 0,
        questions: [],
      };
      for (const [index, question] of attempt.questions.entries()) {
        const questionId = getQuestionId(question);
        let selectedOption = null;
        if (hasObjectQuestionIds) {
          const matchedEntry =
            questionId !== undefined && questionId !== null
              ? answerByQuestionId.get(String(questionId).trim())
              : undefined;
          selectedOption =
            matchedEntry?.selectedOption ?? matchedEntry?.answer ?? null;
        } else {
          const positional = answers[index];
          selectedOption =
            positional &&
            typeof positional === "object" &&
            !Array.isArray(positional)
              ? (positional.selectedOption ?? positional.answer ?? null)
              : (positional ?? null);
        }
        if (!(
          selectedOption === null ||
          typeof selectedOption === "string" ||
          Number.isInteger(selectedOption) ||
          (Array.isArray(selectedOption) &&
            selectedOption.every(Number.isInteger) &&
            new Set(selectedOption).size === selectedOption.length)
        )) {
          return { status: 400, message: "Invalid quiz answer" };
        }
        const correctIds = getQuestionCorrectOptionIds(question);
        let correctOption = getCorrectOption(question);
        let selectedIds;
        if (getQuestionResponseType(question) === "choice") {
          const optionIds = getQuestionOptionIds(question);
          const selections = Array.isArray(selectedOption)
            ? selectedOption
            : [selectedOption];
          const options = Array.isArray(question.options)
            ? question.options
            : (question.options?.en ?? []);
          if (
            selectedOption !== null &&
            selections.some(
              (position) =>
                !Number.isInteger(position) ||
                position < 0 ||
                position >= options.length,
            )
          )
            return { status: 400, message: "Invalid choice position" };
          selectedIds = selections
            .map((position) => optionIds[position])
            .filter(Boolean);
          if (correctIds.length) {
            const positions = correctIds.map((key) => optionIds.indexOf(key));
            if (positions.every((position) => position >= 0)) {
              correctOption = positions.length === 1 ? positions[0] : positions;
            }
          }
        }
        const { positive, negative } = resolveQuestionMarks(question, {
          negativeMarking: quizNegativeMarking,
          marksPerQuestion: defaultMarksPerQuestion,
        });
        const answer = scoreQuestionAnswer({
          question,
          selectedOption,
          correctOption,
          selectedOptionIds: selectedIds,
          correctOptionIds: correctIds,
          positive,
          negative,
        });
        result.score += answer.delta;
        result.totalMarks += positive;
        result.correct += answer.correct;
        result.wrong += answer.wrong;
        result.unattempted += answer.unattempted;
        result.questions.push({
          questionId: getQuestionId(question),
          questionText: question.questionText || question.text?.en || "",
          options: Array.isArray(question.options)
            ? question.options
            : (question.options?.en ?? []),
          selectedOption,
          correctOption,
          isCorrect: answer.isCorrect,
          isSkipped: Boolean(answer.unattempted),
          marksObtained: answer.delta,
        });
      }
      result.score = Number(result.score.toFixed(2));
      const configuredThreshold = attempt.quiz_snapshot.passingMarks;
      const threshold =
        configuredThreshold == null || configuredThreshold === ""
          ? null
          : Number(configuredThreshold);
      result.passingMarks =
        Number.isFinite(threshold) && threshold >= 0 ? threshold : null;
      result.passed =
        result.passingMarks === null
          ? null
          : result.score >= result.passingMarks;
      await client.query(
        "UPDATE catalog_quiz_attempts SET submitted_at = now(), result = $1 WHERE id = $2 AND user_id = $3",
        [JSON.stringify(result), attemptId, req.user.id],
      );
      return { result };
    });
    if (submission.status)
      return res
        .status(submission.status)
        .json({ success: false, message: submission.message });
    return res.json({ success: true, data: submission.result });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
