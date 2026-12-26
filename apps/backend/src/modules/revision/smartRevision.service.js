/**
 * Smart Revision Planner Service
 *
 * AI-powered revision planning:
 * - Spaced repetition scheduling
 * - Priority-based revision
 * - Custom revision plans
 * - Progress tracking
 */

import weakAreaDetectionService from "../analytics/weakAreaDetection.service.js";
import AiGenerationLog from "../../data/models/ai/AiGenerationLog.js";
import { AI_CONFIG, callAIWithFallback } from "../ai/aiClient.js";
import { sanitizeForPrompt } from "../ai/aiMentor.service.js";

import { liveQuestionTestSql, proQuestionTestSql, visibleQuestionPlacementSql } from "../tests/questionPlacements.js";

// Current bank content can become protected after a card was scheduled.
// A queue row alone is not proof of access. Only explicitly published
// practice content or a question actually issued to the owner in a completed
// attempt can be reviewed, subject to current live/paid restrictions.
const revisionQuestionAccess = (owner, pro) => `(
  q.is_active IS TRUE AND q.is_deleted IS NOT TRUE
  AND LOWER(COALESCE(q.status, 'published')) IN ('published', 'active')
  AND NOT ${liveQuestionTestSql("q.id")}
  AND ${visibleQuestionPlacementSql("q.id")}
  AND NOT EXISTS (SELECT 1 FROM tests legacy WHERE legacy.id=q.test_id
    AND (legacy.is_deleted IS TRUE OR legacy.is_active IS FALSE
      OR LOWER(COALESCE(legacy.status,'published')) NOT IN ('published','active')
      OR ((legacy.is_live IS TRUE OR legacy.type IN ('live','live-tests') OR legacy.test_type IN ('live','live-tests'))
          AND (legacy.end_time IS NULL OR legacy.end_time > NOW()))
      OR (NOT ${pro}::boolean AND (legacy.is_pro IS TRUE
        OR COALESCE(to_jsonb(legacy)->>'is_pro_pass','false')='true'
        OR LOWER(COALESCE(to_jsonb(legacy)->>'access_type',''))='pro'
        OR LOWER(COALESCE(legacy.type,''))='pro' OR LOWER(COALESCE(legacy.test_type,''))='pro'
        OR CASE WHEN (to_jsonb(legacy)->>'price') ~ '^[0-9]+([.][0-9]+)?$'
          THEN (to_jsonb(legacy)->>'price')::numeric > 0 ELSE false END))))
  AND (${pro}::boolean OR (
     NOT ${proQuestionTestSql("q.id")}
     AND NOT (COALESCE(q.tags, ARRAY[]::text[]) @> ARRAY['pro']::text[])
     AND COALESCE(q.source_config->>'isPro','false') <> 'true'
     AND NOT EXISTS (SELECT 1 FROM study_materials sm WHERE sm.id=q.study_material_id AND sm.is_pro IS TRUE)
  ))
  AND (q.is_practice IS TRUE OR EXISTS (
    SELECT 1 FROM attempts a JOIN attempt_question_snapshots issued ON issued.attempt_id=a.id
    WHERE a.user_id=${owner} AND issued.question_id=q.id
      AND a.is_deleted IS NOT TRUE AND LOWER(COALESCE(a.status,'')) IN ('completed','submitted')
  ))
)`;

// All LLM calls go through the shared aiClient (provider fallback, input
// moderation, budget tracking) — no direct fetch() here.
async function callAI(messages, options = {}) {
  const startedAt = Date.now();
  try {
    const result = await callAIWithFallback(messages, {
      model: options.model,
      maxTokens: options.maxTokens || AI_CONFIG.maxTokens,
      temperature: options.temperature ?? AI_CONFIG.temperature,
    });
    return {
      text: result.text,
      model: result.model,
      tokensInput: result.tokensInput,
      tokensOutput: result.tokensOutput,
      latencyMs: result.latencyMs ?? Date.now() - startedAt,
    };
  } catch (error) {
    throw {
      message: error.message,
      latencyMs: Date.now() - startedAt,
    };
  }
}

// Serialize manual queue mutations per learner/question. The lock is acquired
// before reading due state, so a concurrent repeat sees the committed schedule.
async function withRevisionLock(pool, userId, questionId, work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('revision:' || $1::text || ':' || $2::text, 0))",
      [userId, questionId],
    );
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

const smartRevisionService = {
  /**
   * Generate a smart revision plan.
   */
  async generateRevisionPlan(userId, options = {}) {
    const weakAreas = await weakAreaDetectionService.getFullAnalysis(userId);
    const wrongQuestions = await this.getWrongQuestions(userId, options.isPro === true);

    const systemPrompt = `You are an expert revision planner for competitive exam preparation.
Create a smart revision plan using spaced repetition principles.
Prioritize topics with low accuracy and high frequency of mistakes.
Include specific revision activities and time allocation.`;

    const userPrompt = `
Student Performance Analysis:
- Overall Accuracy: ${weakAreas.overallAccuracy}%
- Total Questions Attempted: ${weakAreas.totalQuestionsAttempted}

 Weak Topics (Priority for Revision):
${weakAreas.weakTopics
  .slice(0, 10)
  .map(
    (t, i) =>
      `${i + 1}. ${sanitizeForPrompt(t.topicName)} (${sanitizeForPrompt(t.subjectName)}) - ${t.accuracy}% accuracy, ${t.totalAttempts} attempts`,
  )
  .join("\n")}

 Wrong Questions Analysis:
 - Total Wrong Questions: ${wrongQuestions.length}
 - Most Common Topics: ${sanitizeForPrompt(this.getMostCommonTopics(wrongQuestions))}

Create a ${options.days || 14}-day revision plan that:
1. Uses spaced repetition (review after 1 day, 3 days, 7 days, 14 days)
2. Prioritizes high-impact topics (low accuracy + high frequency)
3. Includes daily revision targets (e.g., "Revise 20 questions from Algebra")
4. Suggests specific revision techniques (flashcards, practice tests, etc.)
5. Allocates more time to critical weak areas
6. Includes rest days and light revision days
`;

    const aiResult = await callAI([
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ]).catch(async (genErr) => {
      await AiGenerationLog.logFailure({
        entityType: "revision_plan",
        entityId: userId,
        prompt: userPrompt.substring(0, 500),
        model: AI_CONFIG.model,
        provider: AI_CONFIG.provider,
        errorMessage: genErr?.message || "Revision plan generation failed",
        metadata: { days: options.days || 14 },
        createdBy: userId,
      }).catch(() => {});
      throw genErr;
    });

    await AiGenerationLog.logSuccess({
      entityType: "revision_plan",
      entityId: userId,
      prompt: userPrompt.substring(0, 1000),
      model: aiResult.model,
      provider: AI_CONFIG.provider,
      tokensInput: aiResult.tokensInput,
      tokensOutput: aiResult.tokensOutput,
      latencyMs: aiResult.latencyMs,
      metadata: {
        days: options.days || 14,
        weakTopicsCount: weakAreas.weakTopics.length,
        wrongQuestionsCount: wrongQuestions.length,
      },
      createdBy: userId,
    });

    return {
      revisionPlan: aiResult.text,
      weakAreas: weakAreas.weakTopics.slice(0, 5),
      wrongQuestionsCount: wrongQuestions.length,
      model: aiResult.model,
    };
  },

  /**
   * Get questions user got wrong.
   */
  async getWrongQuestions(userId, isPro = false) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const result = await pool.query(
      `
        SELECT
          wq.id,
          wq.question_id,
          wq.wrong_count,
          wq.last_seen_at,
          q.question_text,
          q.difficulty,
          t.name as topic_name,
          s.name as subject_name
        FROM wrong_questions wq
        JOIN questions q ON q.id = wq.question_id
        LEFT JOIN subject_topics t ON t.id = q.topic_id
        LEFT JOIN subjects s ON s.id = t.subject_id
        WHERE wq.user_id = $1 AND wq.is_active IS NOT FALSE AND wq.is_deleted IS NOT TRUE
          AND ${revisionQuestionAccess("$1", "$2")}
        ORDER BY wq.wrong_count DESC, wq.last_seen_at DESC
      `,
      [userId, isPro],
    );

    return result.rows;
  },

  /**
   * Get most common topics from wrong questions.
   */
  getMostCommonTopics(wrongQuestions) {
    const topicCounts = {};
    wrongQuestions.forEach((q) => {
      const topic = q.topic_name || "Unknown";
      topicCounts[topic] = (topicCounts[topic] || 0) + 1;
    });

    return Object.entries(topicCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([topic, count]) => `${topic} (${count} wrong)`)
      .join(", ");
  },

  /**
   * Add question to revision queue.
   */
  async addToRevisionQueue(userId, questionId, priority = "medium", isPro = false) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const priorityMap = { low: 0, medium: 1, high: 2 };
    const priorityInt =
      priorityMap[priority] !== undefined ? priorityMap[priority] : 1;

    // Update an existing, active pending card, never silently change a
    // completed/deleted card without scheduling a new pending review.
    return withRevisionLock(pool, userId, questionId, async (client) => {
      const { rows } = await client.query(
        `UPDATE revision_queue SET priority = $1, updated_at = NOW()
         WHERE user_id = $2 AND question_id = $3
           AND status = 'pending' AND is_active IS NOT FALSE AND is_deleted IS NOT TRUE
           AND EXISTS (SELECT 1 FROM questions q WHERE q.id = revision_queue.question_id
             AND ${revisionQuestionAccess("$2", "$4")})
         RETURNING id`,
        [priorityInt, userId, questionId, isPro],
      );
      if (rows.length) return { action: "updated", priority };

      const intervals = { high: 1, medium: 3, low: 7 };
      const daysInterval = intervals[priority] || 3;
      const nextReview = new Date();
      nextReview.setDate(nextReview.getDate() + daysInterval);

      // Practice/manual cards share the existing partial unique key. An
      // explicit re-add can reactivate a retired manual row instead of
      // creating duplicates or mutating source-attempt history.
      const inserted = await client.query(
        `INSERT INTO revision_queue (user_id, question_id, priority, due_at, schedule_day, status)
         SELECT $1, q.id, $3, $4, $5, 'pending' FROM questions q
          WHERE q.id = $2 AND ${revisionQuestionAccess("$1", "$6")}
         ON CONFLICT (user_id, question_id, schedule_day) WHERE source_attempt_id IS NULL
         DO UPDATE SET priority=EXCLUDED.priority, due_at=EXCLUDED.due_at,
           status='pending', is_active=true, is_deleted=false, deleted_at=NULL, deleted_by=NULL,
           completed_at=NULL, review_count=0, metadata='{}'::jsonb, updated_at=NOW()
         RETURNING id`,
        [userId, questionId, priorityInt, nextReview, daysInterval, isPro],
      );
      if (!inserted.rows.length) throw new Error("Question unavailable");
      return { action: "added", priority, nextReview };
    });
  },

  /**
   * Get questions due for revision.
   */
  async getDueRevisions(userId, isPro = false) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const result = await pool.query(
      `
        SELECT
          id,
          question_id,
          priority,
          next_review_at,
          metadata,
          question_text,
          options,
          correct_option,
          difficulty,
          topic_name
        FROM (
          SELECT DISTINCT ON (rq.question_id)
            rq.id,
            rq.question_id,
            rq.priority,
            rq.due_at as next_review_at,
            rq.metadata,
            CASE WHEN frozen.id IS NOT NULL THEN frozen.text ELSE q.question_text END AS question_text,
            CASE WHEN frozen.id IS NOT NULL THEN frozen.options ELSE to_jsonb(q.options) END AS options,
            CASE WHEN frozen.id IS NOT NULL THEN frozen.correct_answer ELSE q.correct_option END AS correct_option,
            CASE WHEN frozen.id IS NOT NULL THEN frozen.difficulty ELSE q.difficulty END AS difficulty,
            t.name as topic_name
          FROM revision_queue rq
          JOIN questions q ON q.id = rq.question_id
          LEFT JOIN LATERAL (
            SELECT issued.id, issued.text, issued.options, issued.correct_answer, issued.difficulty
            FROM attempts a JOIN attempt_question_snapshots issued ON issued.attempt_id=a.id
            WHERE a.user_id=rq.user_id AND issued.question_id=q.id
              AND (rq.source_attempt_id IS NULL OR a.id=rq.source_attempt_id)
              AND a.is_deleted IS NOT TRUE AND LOWER(COALESCE(a.status,'')) IN ('completed','submitted')
              AND NULLIF(BTRIM(issued.text),'') IS NOT NULL
              AND CASE WHEN jsonb_typeof(issued.options)='array' THEN
                  issued.correct_answer >= 0 AND issued.correct_answer < jsonb_array_length(issued.options)
                  ELSE false END
              AND (issued.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb
                OR issued.metadata->'answerKey'=to_jsonb(issued.correct_answer))
            ORDER BY a.submitted_at DESC NULLS LAST, a.id DESC, issued.id ASC LIMIT 1
          ) frozen ON true
          LEFT JOIN subject_topics t ON t.id = q.topic_id
          WHERE rq.user_id = $1
            AND rq.due_at <= NOW()
            AND rq.status = 'pending'
            AND rq.is_active IS NOT FALSE AND rq.is_deleted IS NOT TRUE
            AND ${revisionQuestionAccess("$1", "$2")}
            AND (frozen.id IS NOT NULL OR (rq.source_attempt_id IS NULL AND q.is_practice IS TRUE))
          ORDER BY rq.question_id, rq.due_at ASC, rq.id ASC
        ) deduped
        ORDER BY priority DESC, next_review_at ASC, id ASC
      `,
      [userId, isPro],
    );

    const priorityStrMap = { 0: "low", 1: "medium", 2: "high" };
    return result.rows.map((row) => ({
      ...row,
      priority: priorityStrMap[row.priority] || "medium",
    }));
  },

  /**
   * Mark revision as completed and schedule next.
   */
  async completeRevision(userId, questionId, remembered = true) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    return withRevisionLock(pool, userId, questionId, async (client) => {
      // Get current revision — earliest-due pending row, so the reschedule
      // always targets the row the user was actually shown. review_count is
      // the dedicated column promoted out of metadata JSONB by migration 136
      // (COALESCE-guarded for rows written before the column existed).
      const current = await client.query(
        `SELECT id, user_id, question_id, priority, due_at, metadata,
                COALESCE(review_count, (metadata->>'reviewCount')::int, 0) AS review_count
         FROM revision_queue
         WHERE user_id = $1 AND question_id = $2 AND status = 'pending'
           AND due_at <= NOW() AND is_active IS NOT FALSE AND is_deleted IS NOT TRUE
           AND EXISTS (SELECT 1 FROM questions q WHERE q.id = revision_queue.question_id
             AND q.is_active IS TRUE AND q.is_deleted IS NOT TRUE)
         ORDER BY due_at ASC, id ASC LIMIT 1 FOR UPDATE`,
        [userId, questionId],
      );

      if (current.rows.length === 0) {
        return null;
      }

      const revision = current.rows[0];

      // Calculate next interval based on performance
      const intervals = {
        high: [1, 3, 7, 14, 30],
        medium: [3, 7, 14, 30, 60],
        low: [7, 14, 30, 60, 120],
      };

      const priorityStrMap = { 0: "low", 1: "medium", 2: "high" };
      const priorityStr = priorityStrMap[revision.priority] || "medium";
      const currentInterval = intervals[priorityStr] || intervals.medium;

      let metadata = {};
      try {
        metadata =
          typeof revision.metadata === "string"
            ? JSON.parse(revision.metadata)
            : revision.metadata || {};
      } catch {
        metadata = {};
      }
      // review_count is the dedicated column (migration 136) — only fall back
      // to the legacy metadata value when the column is somehow empty.
      const reviewCount = Number(
        revision.review_count ?? metadata.reviewCount ?? 0,
      );

      let nextInterval;
      if (remembered) {
        nextInterval =
          currentInterval[
            Math.min(reviewCount + 1, currentInterval.length - 1)
          ];
      } else {
        nextInterval = currentInterval[0];
      }

      const nextReview = new Date();
      nextReview.setDate(nextReview.getDate() + nextInterval);

      // Clear the other pre-inserted rows (days 1/3/7/14) for this question so
      // duplicates never resurface in the due list.
      await client.query(
        `UPDATE revision_queue SET
          status = 'completed',
          completed_at = NOW(),
          updated_at = NOW()
         WHERE user_id = $1 AND question_id = $2 AND status = 'pending' AND id <> $3
           AND is_active IS NOT FALSE AND is_deleted IS NOT TRUE`,
        [userId, questionId, revision.id],
      );

      await client.query(
        `UPDATE revision_queue SET
          due_at = $1,
          metadata = $2,
          review_count = $3,
          updated_at = NOW()
         WHERE id = $4 AND user_id = $5 AND question_id = $6`,
        [
          nextReview,
          JSON.stringify({
            ...metadata,
            lastReviewed: new Date(),
            remembered,
          }),
          reviewCount + 1,
          revision.id,
          userId,
          questionId,
        ],
      );

      return {
        nextReview,
        interval: nextInterval,
        reviewCount: reviewCount + 1,
      };
    });
  },

  /**
   * Get revision statistics.
   */
  async getRevisionStats(userId) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const result = await pool.query(
      `
        SELECT
          COUNT(*) as total_in_queue,
          COUNT(CASE WHEN due_at <= NOW() AND status = 'pending' THEN 1 END) as due_now,
          COUNT(CASE WHEN priority = 2 THEN 1 END) as high_priority,
          COUNT(CASE WHEN priority = 1 THEN 1 END) as medium_priority,
          COUNT(CASE WHEN priority = 0 THEN 1 END) as low_priority
        FROM (
          SELECT DISTINCT ON (rq.question_id) rq.priority, rq.due_at, rq.status
          FROM revision_queue rq
          JOIN questions q ON q.id = rq.question_id
          WHERE rq.user_id = $1 AND rq.status = 'pending'
            AND rq.is_active IS NOT FALSE AND rq.is_deleted IS NOT TRUE
            AND q.is_active IS TRUE AND q.is_deleted IS NOT TRUE
          ORDER BY rq.question_id, rq.due_at ASC, rq.id ASC
        ) pending
      `,
      [userId],
    );

    return result.rows[0];
  },

  /**
   * Get unified mistake questions for direct practice session.
   */
  async getMistakePracticeQuestions(
    userId,
    { testId = null, subjectId = null, limit = 25, isPro = false } = {},
  ) {
    const { pool, dbHelpers } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const params = [userId];
    let idx = 2;

    let testFilter = "";
    const numTestId = Number(testId);
    if (
      testId !== null &&
      testId !== "" &&
      Number.isInteger(numTestId) &&
      numTestId > 0
    ) {
      testFilter = `AND (wq.test_id = $${idx} OR EXISTS (
        SELECT 1 FROM attempts a WHERE a.id = wq.source_attempt_id
          AND a.user_id = wq.user_id AND a.test_id = $${idx}
          AND a.is_deleted IS NOT TRUE
      ))`;
      params.push(numTestId);
      idx++;
    }

    let subjectFilter = "";
    const numSubjectId = Number(subjectId);
    if (
      subjectId !== null &&
      subjectId !== "" &&
      Number.isInteger(numSubjectId) &&
      numSubjectId > 0
    ) {
      subjectFilter = `AND (t.subject_id = $${idx} OR q.subject_id = $${idx} OR q.subject = $${idx}::text)`;
      params.push(numSubjectId);
      idx++;
    }

    const safeLimit = Math.min(
      100,
      Math.max(1, Number.parseInt(limit, 10) || 25),
    );
    const sql = `
        WITH unified_mistakes AS (
          SELECT question_id, created_at FROM practice_answers WHERE user_id = $1 AND is_correct = false ${testFilter ? "AND false" : ""}
          UNION
          SELECT question_id, COALESCE(last_seen_at, updated_at, created_at) AS created_at
          FROM wrong_questions wq
          WHERE wq.user_id = $1 AND wq.is_active IS NOT FALSE AND wq.is_deleted IS NOT TRUE ${testFilter}
        ),
        deduped AS (
          SELECT DISTINCT ON (question_id) question_id, created_at
          FROM unified_mistakes
          ORDER BY question_id, created_at DESC
        )
        SELECT d.question_id, d.created_at, q.id, q.public_id, q.question_number,
               q.question_text, q.question_text_hi, q.options, q.options_hi,
               q.marks, q.negative_marks, q.section, q.difficulty, q.image, q.image_asset_id,
               q.subject_id, q.chapter_id, q.topic_id, q.topic, q.subtopic_id,
               q.question_type, q.type, q.language, q.option_ids, q.passage_id,
               q.directions, q.directions_hi, q.question_format,
               t.name as topic_name, s.name as subject_name
        FROM deduped d
        JOIN questions q ON d.question_id = q.id
        LEFT JOIN subject_topics t ON t.id = q.topic_id
        LEFT JOIN subjects s ON s.id = t.subject_id
        WHERE ${revisionQuestionAccess("$1", `$${idx + 1}`)} ${subjectFilter}
        ORDER BY d.created_at DESC
        LIMIT $${idx}
      `;
    params.push(safeLimit, isPro);

    const result = await pool.query(sql, params);
    return result.rows.map((row) => {
      const q = dbHelpers.toCamel(row);
      const {
        correctAnswer,
        correct_option,
        correctOption,
        correct,
        answer,
        isCorrect,
        is_correct,
        ...safe
      } = q;
      return safe;
    });
  },
};

export default smartRevisionService;
