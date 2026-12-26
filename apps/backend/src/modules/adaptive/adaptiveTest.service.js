/**
 * Adaptive Testing Service — single-choice adaptive assessments.
 *
 * Use the canonical attempts columns (submitted_at, time_spent) and the
 * active question-placement junction. Never grade an arbitrary question ID
 * supplied by a client or overwrite a standard assessment attempt.
 */
import adaptiveDifficultyService from "../ai/adaptiveDifficulty.js";
import { randomInt } from "node:crypto";
import {
  ensureInitialRevision,
  getTestRevision,
} from "../tests/testRevisions.service.js";
import { TestPolicyEngine } from "../../services/core/TestPolicyEngine.js";
import {
  getTestQuestionPlacementSql,
  liveQuestionTestSql,
  proQuestionTestSql,
} from "../tests/questionPlacements.js";
import {
  normalizeScorerOption,
  resolveNegativeMarking,
} from "../../shared/utils/scoreAttempt.js";

const DIFFICULTIES = ["easy", "medium", "hard", "very_hard"];
const MAX_QUESTIONS = 200;
const MAX_POOL_QUESTIONS = 5000;
const MAX_ANSWER_TIME_SECONDS = 86400;

// Keep historical sessions made before the explicit marker was introduced.
const adaptiveMetadataSql = (column = "metadata") => `(
  ${column}->>'adaptiveSession' = 'true' OR (
    ${column} ? 'startingDifficulty' AND
    jsonb_typeof(${column}->'questionHistory') = 'array' AND
    jsonb_typeof(${column}->'difficultyHistory') = 'array'
  )
)`;

const scopedAttempt = `
  SELECT id, user_id, test_id, status, is_completed, is_active, metadata,
         score, total_marks, correct, wrong, unattempted, time_spent,
         total_time_spent, submitted_at, answers, question_results
    FROM attempts
   WHERE id = $1 AND user_id = $2 AND is_deleted IS NOT TRUE
     AND ${adaptiveMetadataSql()}
   FOR UPDATE
`;

const questionPlacement = getTestQuestionPlacementSql("$1");
// This endpoint accepts exactly one option index and returns the answer key
// immediately after answering. Other response types need the normal engine.
const questionFilter = `${questionPlacement.filter}
  AND lower(COALESCE(q.question_type, q.type, 'single_correct'))
    IN ('single_correct', 'single-correct', 'mcq')
  AND lower(COALESCE(q.type, 'mcq')) NOT IN
    ('numeric', 'numerical', 'integer', 'descriptive', 'subjective',
     'msq', 'multi_correct', 'multiple_correct', 'boolean',
     'true_false', 'true-false')
  AND q.passage_id IS NULL
  AND cardinality(q.options) > 0
  AND q.correct_option >= 0
  AND q.correct_option < cardinality(q.options)
  AND NOT ${liveQuestionTestSql("q.id")}
  AND ($2::boolean OR NOT ${proQuestionTestSql("q.id")})
`;

const queryQuestion = `
 SELECT q.id, q.question_text, q.options, q.difficulty, q.question_type,
        q.topic_id, t.name as topic_name, q.version, q.correct_option,
        q.explanation, q.section, q.section_id,
        COALESCE(tq.marks, q.marks) AS marks,
        COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks
   FROM questions q
   ${questionPlacement.join}
   LEFT JOIN subject_topics t ON t.id = q.topic_id
  WHERE ${questionFilter}
`;

// The revision fixes membership and content. Current active placement and
// entitlement checks are a one-way withdrawal gate: a retired/deleted row or
// newly restricted content may not be issued, but a draft addition or update
// can never expand the original pool or supply a different answer key.
const eligibleRevisionIdsSql = `
  SELECT DISTINCT q.id
    FROM questions q
    ${questionPlacement.join}
   WHERE ${questionPlacement.filter}
     AND q.id = ANY($3::int[])
     AND NOT ${liveQuestionTestSql("q.id")}
     AND ($2::boolean OR NOT ${proQuestionTestSql("q.id")})
`;

const validId = (value) => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !/^\d+$/.test(value.trim())) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? id : null;
};

const questionLimit = (value) => {
  const count = value == null ? 30 : Number(value);
  if (!Number.isInteger(count) || count < 1 || count > MAX_QUESTIONS) {
    throw new Error("totalQuestions must be an integer between 1 and 200");
  }
  return count;
};

const ensureActive = (attempt) => {
  if (
    attempt.is_completed ||
    attempt.is_active === false ||
    String(attempt.status).toLowerCase() !== "in_progress"
  ) {
    throw new Error("Session is no longer in progress");
  }
};

async function withTransaction(action) {
  const { pool } =
    await import("../../infrastructure/database/postgres-helpers.js");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await action(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Preserve the primary error.
    }
    throw error;
  } finally {
    client.release();
  }
}

async function getSession(client, sessionId, userId) {
  if (!validId(sessionId)) throw new Error("Session not found");
  const { rows } = await client.query(scopedAttempt, [sessionId, userId]);
  if (!rows.length) throw new Error("Session not found");
  return rows[0];
}

const availableTestSql = `
  SELECT id, series_id, title, type, test_type, status, is_active,
         is_pro, adaptive, is_live, live_schedule, scheduled_at,
         start_time, end_time, max_attempts, content_source
    FROM tests
   WHERE id = $1 AND is_deleted IS NOT TRUE
`;

function assertAdaptiveTest(test, user) {
  if (
    !test ||
    test.adaptive?.enabled !== true ||
    test.is_active === false ||
    !["published", "active"].includes(String(test.status).toLowerCase()) ||
    test.is_live ||
    test.live_schedule ||
    test.scheduled_at ||
    test.start_time ||
    ["live", "live-tests"].includes(
      String(test.test_type || "").toLowerCase(),
    ) ||
    ["live", "live-tests"].includes(String(test.type || "").toLowerCase()) ||
    test.content_source === "json-file"
  ) {
    throw new Error("Adaptive test is not available");
  }
  const policy = TestPolicyEngine.resolveTestAccess(user, test);
  if (!policy.canStart)
    throw new Error(policy.message || "Test access required");
  return policy;
}

async function getAdaptiveTest(client, id, user) {
  const { rows } = await client.query(availableTestSql, [id]);
  const test = rows[0];
  const policy = assertAdaptiveTest(test, user);
  return { test, privileged: policy.isPro || policy.isAdmin };
}

// Read only published immutable placement data. Never reconstitute an
// unavailable revision from today's questions, and never put answer keys in
// learner-readable attempt metadata.
function revisionPool(revision, testId, user) {
  const snapshot = revision?.snapshot;
  if (
    !revision?.id ||
    String(revision.test_id) !== String(testId) ||
    !["published", "superseded"].includes(revision.status) ||
    snapshot?.format !== 2 ||
    !Array.isArray(snapshot.placements) ||
    String(snapshot.test?.id) !== String(testId)
  ) {
    throw new Error("Published adaptive revision is unavailable");
  }
  assertAdaptiveTest(snapshot.test, user);
  if (snapshot.placements.length > MAX_POOL_QUESTIONS)
    throw new Error("Published adaptive pool exceeds the supported size");
  const sections = new Map(
    (Array.isArray(snapshot.sections) ? snapshot.sections : []).map(
      (section) => [String(section.id), section.name],
    ),
  );
  const questions = new Map();
  for (const row of snapshot.placements) {
    const id = validId(row?.question_id ?? row?.id);
    const type = String(row?.type || "mcq").toLowerCase();
    const questionType = String(row?.question_type || type).toLowerCase();
    if (
      !id ||
      !["single_correct", "single-correct", "mcq"].includes(questionType) ||
      [
        "numeric",
        "numerical",
        "integer",
        "descriptive",
        "subjective",
        "msq",
        "multi_correct",
        "multiple_correct",
        "boolean",
        "true_false",
        "true-false",
      ].includes(type) ||
      row.passage_id != null ||
      typeof row.question_text !== "string" ||
      !Array.isArray(row.options) ||
      !Number.isInteger(row.correct_option) ||
      row.correct_option < 0 ||
      row.correct_option >= row.options.length
    )
      continue;
    // A malformed duplicate placement must not silently change marks/order.
    if (questions.has(id))
      throw new Error("Published adaptive pool has duplicate questions");
    questions.set(id, {
      id,
      question_text: row.question_text,
      options: row.options,
      difficulty: row.difficulty,
      question_type: row.question_type ?? questionType,
      topic_id: row.topic_id ?? null,
      topic_name: row.topic_name ?? null,
      version: row.version,
      correct_option: row.correct_option,
      explanation: row.explanation,
      marks: row.marks,
      negative_marks: row.negative_marks,
      section: sections.get(String(row.section_id)) ?? row.section_name ?? null,
      section_id: row.section_id ?? null,
    });
  }
  return questions;
}

async function eligibleRevisionIds(client, testId, privileged, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query(eligibleRevisionIdsSql, [
    testId,
    Boolean(privileged),
    ids,
  ]);
  const allowed = new Set(ids);
  return [
    ...new Set(
      rows.map((row) => validId(row.id)).filter((id) => allowed.has(id)),
    ),
  ];
}

function chooseRevisionQuestion(pool, ids, difficulties) {
  const choices = ids.map((id) => pool.get(id)).filter(Boolean);
  const preferred = choices.filter((q) =>
    difficulties.includes(String(q.difficulty).toLowerCase()),
  );
  const available = preferred.length ? preferred : choices;
  return available.length ? available[randomInt(available.length)] : null;
}

const publicQuestion = (question) => ({
  id: question.id,
  question_text: question.question_text,
  options: Array.isArray(question.options)
    ? question.options.map((option) => {
        if (option && typeof option === "object") {
          // Explicit allowlist: do not return correctness or nested key data.
          return { id: option.id, text: option.text ?? option.label };
        }
        return option;
      })
    : [],
  marks: question.marks,
  negative_marks: question.negative_marks,
  difficulty: question.difficulty,
  question_type: question.question_type,
  topic_id: question.topic_id,
  topic_name: question.topic_name,
});

const safeQuestionResult = (question, metadata) => ({
  ...publicQuestion(question),
  currentDifficulty: metadata.currentDifficulty,
  questionsAnswered: metadata.questionsAnswered || 0,
  totalQuestions: metadata.totalQuestions || 30,
});

// A snapshot contains the exact rendered question plus its server-only key.
// Original question ID is retained even if the bank FK is later set NULL.
const snapshotQuestion = (row) => ({
  id: validId(row.metadata?.originalQuestionId),
  question_text: row.text,
  options: row.options,
  difficulty: row.difficulty,
  question_type: row.question_type,
  topic_id: row.metadata?.topicId ?? null,
  topic_name: row.metadata?.topicName ?? null,
  marks: Number(row.marks),
  negative_marks: Number(row.negative_marks),
  correct_option: row.correct_answer,
  explanation: row.explanation,
});

async function readPendingSnapshot(client, session, metadata) {
  const id = validId(metadata.pendingSnapshotId);
  if (!id) return null;
  const { rows } = await client.query(
    `SELECT * FROM attempt_question_snapshots
      WHERE attempt_id = $1 AND id = $2
        AND metadata->>'adaptiveIssued' = 'true'`,
    [session.id, id],
  );
  const row = rows[0];
  if (
    !row ||
    validId(row.metadata?.originalQuestionId) !==
      validId(metadata.pendingQuestionId)
  ) {
    throw new Error("Issued question snapshot is missing");
  }
  return row;
}

async function persistIssuedSnapshot(client, session, question, metadata) {
  const marks = Number(question.marks ?? 2);
  const negativeMarks = resolveNegativeMarking(
    { negative_marks: question.negative_marks },
    marks === 2 ? 0.5 : marks * 0.25,
  );
  if (
    !Number.isFinite(marks) ||
    marks < 0 ||
    marks > 999.99 ||
    !Number.isFinite(negativeMarks) ||
    negativeMarks < 0 ||
    negativeMarks > 999.99
  ) {
    throw new Error("Question grading configuration is invalid");
  }
  const safe = safeQuestionResult(question, metadata);
  const { rows } = await client.query(
    `INSERT INTO attempt_question_snapshots
       (attempt_id, question_id, question_number, text, options, correct_answer,
        explanation, marks, negative_marks, difficulty, question_type,
        section, section_id, order_index, metadata)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)
     RETURNING *`,
    [
      session.id,
      question.id,
      (metadata.questionsAnswered || 0) + 1,
      safe.question_text,
      JSON.stringify(safe.options),
      question.correct_option,
      question.explanation ?? null,
      marks,
      negativeMarks,
      question.difficulty,
      question.question_type,
      question.section ?? null,
      question.section_id ?? null,
      metadata.questionsAnswered || 0,
      JSON.stringify({
        adaptiveIssued: true,
        originalQuestionId: question.id,
        sourceVersion: question.version,
        topicId: question.topic_id,
        topicName: question.topic_name,
      }),
    ],
  );
  if (!rows[0]) throw new Error("Issued question snapshot could not be saved");
  return rows[0];
}

const clearPending = (metadata) => {
  for (const key of [
    "pendingQuestionId",
    "pendingQuestionVersion",
    "pendingMarks",
    "pendingNegativeMarks",
    "pendingSnapshotId",
  ]) {
    delete metadata[key];
  }
};

// Keep only authenticated, already-graded records in detail responses. Missing
// legacy evidence remains missing rather than regrading against current content.
const answerRecords = (session) =>
  Array.isArray(session.question_results) ? session.question_results : [];

const completedResult = (sessionId, metadata) => ({
  sessionId,
  score: metadata.score,
  correct: metadata.correctCount,
  wrong: metadata.wrongCount,
  skipped: metadata.skippedCount || 0,
  totalQuestions: metadata.questionsAnswered,
  difficultyProgression: metadata.difficultyHistory,
});

const adaptiveTestService = {
  /**
   * Create an adaptive test session. attempts.test_id is a required FK,
   * not a nullable free-standing practice-session identifier.
   */
  async createSession(userId, config = {}) {
    const testId = validId(config.testId);
    if (!testId) throw new Error("A valid adaptive testId is required");
    const totalQuestions = questionLimit(config.totalQuestions);
    const startingDifficulty = config.startingDifficulty || "medium";
    if (!DIFFICULTIES.includes(startingDifficulty)) {
      throw new Error("Invalid starting difficulty");
    }
    const user = { ...config.user, id: userId };
    return withTransaction(async (client) => {
      // Use the same user-level lock as the ordinary attempt start flow.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('attempt_start:' || $1::text, 0))",
        [userId],
      );
      const { test, privileged } = await getAdaptiveTest(client, testId, user);
      const { rows: attempts } = await client.query(
        `SELECT id, status, is_completed
           FROM attempts
          WHERE user_id = $1 AND test_id = $2 AND is_deleted IS NOT TRUE`,
        [userId, testId],
      );
      if (
        attempts.some(
          (attempt) =>
            !attempt.is_completed &&
            ["in_progress", "paused"].includes(
              String(attempt.status).toLowerCase(),
            ),
        )
      ) {
        throw new Error("An attempt is already in progress");
      }
      const completedAttemptsCount = attempts.filter(
        (attempt) =>
          attempt.is_completed ||
          ["completed", "submitted"].includes(
            String(attempt.status).toLowerCase(),
          ),
      ).length;
      const policy = TestPolicyEngine.resolveTestAccess(user, test, {
        completedAttemptsCount,
      });
      if (!policy.canStart)
        throw new Error(policy.message || "Test access required");
      if (
        Number(test.max_attempts) > 0 &&
        completedAttemptsCount >= Number(test.max_attempts)
      ) {
        throw new Error("Test attempt limit reached");
      }

      // The normal publisher/backfill service serializes legacy publication
      // under its revision lock. Never invent a revision for an unpublished
      // or inconsistent test. Adaptive attempts deliberately do not set the
      // fixed-paper test_revision_id: ordinary cohort/readiness metrics assume
      // all attempts at that revision received the same assessment. The
      // server-owned adaptive metadata pointer is independently test-scoped.
      const revision = await ensureInitialRevision(client, testId, userId);
      const pool = revisionPool(revision, testId, user);
      const authorizedIds = await eligibleRevisionIds(
        client,
        testId,
        privileged,
        [...pool.keys()],
      );
      if (!authorizedIds.length)
        throw new Error("Published adaptive pool has no eligible questions");

      const session = {
        adaptiveSession: true,
        adaptiveSnapshotVersion: 1,
        userId,
        totalQuestions,
        startingDifficulty,
        currentDifficulty: startingDifficulty,
        questionsAnswered: 0,
        correctCount: 0,
        wrongCount: 0,
        skippedCount: 0,
        score: 0,
        questionHistory: [],
        difficultyHistory: [],
      };
      const result = await client.query(
        `INSERT INTO attempts (
          user_id, test_id, series_id, test_title, total_questions,
          status, is_active, metadata, started_at, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, 'in_progress', true, $6, NOW(), NOW(), NOW())
        RETURNING id`,
        [
          userId,
          testId,
          test.series_id,
          test.title,
          totalQuestions,
          JSON.stringify({
            ...session,
            adaptivePoolVersion: 1,
            adaptivePoolRevisionId: revision.id,
            adaptivePoolRevisionVersion: revision.version_number,
            adaptivePoolQuestionIds: authorizedIds,
          }),
        ],
      );
      return { sessionId: result.rows[0].id, ...session };
    });
  },

  /**
   * Return only a question from the authorized test's active placements.
   * A repeated GET returns the same pending question; no grading key is stored
   * in public attempt metadata or returned before submission.
   */
  async getNextQuestion(sessionId, userId, user = { id: userId }) {
    return withTransaction(async (client) => {
      const session = await getSession(client, sessionId, userId);
      ensureActive(session);
      const metadata = { ...session.metadata, adaptiveSession: true };
      if (
        (metadata.questionsAnswered || 0) >=
        questionLimit(metadata.totalQuestions)
      ) {
        return null;
      }

      const pending = await readPendingSnapshot(client, session, metadata);
      if (pending)
        return safeQuestionResult(snapshotQuestion(pending), metadata);

      const { privileged } = await getAdaptiveTest(
        client,
        session.test_id,
        user,
      );
      // Old pending IDs do not prove what the learner saw. Never reconstruct
      // one from mutable bank content; exclude that ID for this session.
      const legacyPending = validId(metadata.pendingQuestionId);
      const abandoned = Array.isArray(metadata.abandonedLegacyQuestions)
        ? metadata.abandonedLegacyQuestions.map(validId).filter(Boolean)
        : [];
      if (legacyPending) abandoned.push(legacyPending);
      const answeredIds = [
        ...new Set([
          ...(Array.isArray(metadata.questionHistory)
            ? metadata.questionHistory
            : []
          )
            .map(validId)
            .filter(Boolean),
          ...abandoned,
        ]),
      ];
      const params = [session.test_id, Boolean(privileged), answeredIds];
      {
        let target = DIFFICULTIES.includes(metadata.currentDifficulty)
          ? metadata.currentDifficulty
          : "medium";
        if (metadata.topicId) {
          try {
            const topicDifficulty =
              await adaptiveDifficultyService.getDifficulty(
                userId,
                metadata.topicId,
              );
            if (DIFFICULTIES.includes(topicDifficulty.level))
              target = topicDifficulty.level;
          } catch {
            // Fall back to the session's observed performance.
          }
        }
        metadata.currentDifficulty = target;
        const currentIdx = DIFFICULTIES.indexOf(target);
        const fallbackDifficulties = DIFFICULTIES.slice(
          currentIdx,
          currentIdx + 2,
        );

        let q;
        if (
          metadata.adaptivePoolVersion != null ||
          metadata.adaptivePoolRevisionId != null
        ) {
          // A deleted revision, malformed marker, or missing historical snapshot
          // is not permission to silently use today's published revision.
          if (
            metadata.adaptivePoolVersion !== 1 ||
            typeof metadata.adaptivePoolRevisionId !== "string" ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
              metadata.adaptivePoolRevisionId,
            ) ||
            !Number.isInteger(metadata.adaptivePoolRevisionVersion) ||
            !Array.isArray(metadata.adaptivePoolQuestionIds) ||
            metadata.adaptivePoolQuestionIds.length > MAX_POOL_QUESTIONS
          )
            throw new Error("Pinned adaptive pool is unavailable");
          const revision = await getTestRevision(
            client,
            session.test_id,
            metadata.adaptivePoolRevisionId,
            { usePreparedSnapshot: true },
          );
          if (
            String(revision?.id) !== metadata.adaptivePoolRevisionId ||
            revision.version_number !== metadata.adaptivePoolRevisionVersion
          )
            throw new Error("Published adaptive revision is unavailable");
          const pool = revisionPool(revision, session.test_id, user);
          const answered = new Set(answeredIds);
          const candidates = [
            ...new Set(metadata.adaptivePoolQuestionIds.map(validId)),
          ];
          if (candidates.some((id) => !id || !pool.has(id)))
            throw new Error("Pinned adaptive pool is inconsistent");
          const eligible = await eligibleRevisionIds(
            client,
            session.test_id,
            privileged,
            candidates.filter((id) => !answered.has(id)),
          );
          q = chooseRevisionQuestion(pool, eligible, fallbackDifficulties);
        } else {
          // Historical attempts started without a revision cannot prove
          // their original candidate pool. Keep their legacy selection
          // contract, and never backfill their historical grades or pin.
          let questions = await client.query(
            `${queryQuestion} AND NOT (q.id = ANY($3::int[]))
              AND lower(q.difficulty) = ANY($4::text[])
              ORDER BY RANDOM() LIMIT 1`,
            [...params, fallbackDifficulties],
          );
          if (!questions.rows.length) {
            questions = await client.query(
              `${queryQuestion} AND NOT (q.id = ANY($3::int[]))
                ORDER BY RANDOM() LIMIT 1`,
              params,
            );
          }
          q = questions.rows[0];
        }
        if (!q) return null;
        const snapshot = await persistIssuedSnapshot(
          client,
          session,
          q,
          metadata,
        );
        metadata.abandonedLegacyQuestions = [...new Set(abandoned)];
        metadata.pendingSnapshotId = snapshot.id;
        metadata.pendingQuestionId = q.id;
        metadata.pendingQuestionVersion = q.version;
        metadata.pendingMarks = Number(snapshot.marks);
        metadata.pendingNegativeMarks = Number(snapshot.negative_marks);
        await client.query(
          "UPDATE attempts SET metadata = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
          [JSON.stringify(metadata), sessionId, userId],
        );
        return safeQuestionResult(snapshotQuestion(snapshot), metadata);
      }
    });
  },

  /**
   * Submit one issued question once, transactionally. Maintain the canonical
   * counters/time and signed score rather than divergent metadata-only grades.
   */
  async submitAnswer(sessionId, userId, questionId, selectedOption, timeSpent) {
    const result = await withTransaction(async (client) => {
      const session = await getSession(client, sessionId, userId);
      ensureActive(session);
      const metadata = { ...session.metadata, adaptiveSession: true };
      const totalQuestions = questionLimit(metadata.totalQuestions);
      if ((metadata.questionsAnswered || 0) >= totalQuestions) {
        throw new Error("No more questions available");
      }
      const id = validId(questionId);
      if (!id || validId(metadata.pendingQuestionId) !== id) {
        throw new Error("Answer must match the issued adaptive question");
      }
      const questionHistory = Array.isArray(metadata.questionHistory)
        ? metadata.questionHistory
        : [];
      if (questionHistory.some((answeredId) => validId(answeredId) === id)) {
        throw new Error("Question has already been answered");
      }
      const snapshot = await readPendingSnapshot(client, session, metadata);
      if (!snapshot) {
        throw new Error(
          "Legacy issued question cannot be graded; request the next question again",
        );
      }
      // The user was authorized when the snapshot was issued. Bank updates,
      // retirement or entitlement changes cannot change an already-issued key.
      const q = snapshotQuestion(snapshot);
      const correctOption = q.correct_option;
      const selected = normalizeScorerOption(selectedOption);
      const isSkipped = selected == null;
      if (
        !isSkipped &&
        (!Number.isInteger(selected) ||
          selected < 0 ||
          selected >= q.options.length)
      ) {
        throw new Error("Invalid selected option");
      }
      const isCorrect = !isSkipped && selected === correctOption;
      const marks = q.marks;
      const negativeMarks = q.negative_marks;
      if (
        !Number.isFinite(marks) ||
        marks < 0 ||
        !Number.isFinite(negativeMarks) ||
        negativeMarks < 0
      ) {
        throw new Error("Question grading configuration is invalid");
      }
      const delta = isSkipped
        ? 0
        : isCorrect
          ? marks
          : negativeMarks === 0
            ? 0
            : -negativeMarks;
      const seconds = Math.min(
        MAX_ANSWER_TIME_SECONDS,
        Math.max(0, Math.floor(Number(timeSpent) || 0)),
      );

      metadata.questionsAnswered = (metadata.questionsAnswered || 0) + 1;
      metadata.questionHistory = [...questionHistory, id];
      metadata.difficultyHistory = [
        ...(metadata.difficultyHistory || []),
        metadata.currentDifficulty,
      ];
      metadata.skippedCount =
        (metadata.skippedCount || 0) + (isSkipped ? 1 : 0);
      metadata.correctCount =
        (metadata.correctCount || 0) + (isCorrect ? 1 : 0);
      metadata.wrongCount =
        (metadata.wrongCount || 0) + (!isSkipped && !isCorrect ? 1 : 0);
      metadata.score = Number(
        ((Number(metadata.score) || 0) + delta).toFixed(2),
      );

      let difficultyIdx = Math.max(
        0,
        DIFFICULTIES.indexOf(metadata.currentDifficulty),
      );
      if (isCorrect && metadata.correctCount > metadata.wrongCount) {
        difficultyIdx = Math.min(DIFFICULTIES.length - 1, difficultyIdx + 1);
      } else if (
        !isSkipped &&
        !isCorrect &&
        metadata.wrongCount > metadata.correctCount
      ) {
        difficultyIdx = Math.max(0, difficultyIdx - 1);
      }
      metadata.currentDifficulty = DIFFICULTIES[difficultyIdx];
      clearPending(metadata);

      const attempted = metadata.correctCount + metadata.wrongCount;
      const accuracy = attempted
        ? Number(((metadata.correctCount / attempted) * 100).toFixed(2))
        : 0;
      const totalMarks = Number(
        ((Number(session.total_marks) || 0) + marks).toFixed(2),
      );
      const record = {
        adaptiveAnswerVersion: 1,
        snapshotId: snapshot.id,
        questionId: id,
        selectedOption: selected,
        isCorrect,
        isSkipped,
        marks: delta,
        timeSpent: seconds,
        difficulty: q.difficulty,
        resultingDifficulty: metadata.currentDifficulty,
        scoreAfter: metadata.score,
      };
      const results = [...answerRecords(session), record];
      const answer = {
        questionId: id,
        selectedOption: selected,
        isCorrect,
        isUnattempted: isSkipped,
        timeSpent: seconds,
      };
      // Preserve any legacy answer array or keyed object rather than replace
      // old material with an invented representation.
      const updatedAnswers =
        Array.isArray(session.answers) && session.answers.length
          ? [...session.answers, answer]
          : {
              ...(session.answers &&
              !Array.isArray(session.answers) &&
              typeof session.answers === "object"
                ? session.answers
                : {}),
              [id]: answer,
            };
      // Normalized answers feed existing reporting; the attempt JSON remains
      // the durable answer evidence if a bank FK is subsequently hard-deleted.
      await client.query(
        `INSERT INTO attempt_answers
          (attempt_id,question_id,selected_option,is_correct,is_unattempted,
           time_spent,time_spent_seconds,section,metadata)
         VALUES ($1,$2,$3,$4,$5,$6,$6,$7,$8::jsonb)`,
        [
          session.id,
          snapshot.question_id ?? null,
          selected,
          isCorrect,
          isSkipped,
          seconds,
          snapshot.section ?? null,
          JSON.stringify({
            adaptiveAnswerVersion: 1,
            snapshotId: snapshot.id,
            originalQuestionId: id,
            awardedMarks: delta,
          }),
        ],
      );
      await client.query(
        `UPDATE attempts SET
          metadata = $1,
          score = $2,
          correct = $3,
          wrong = $4,
          incorrect = $4,
          unattempted = $5,
          skipped = $5,
          attempted = $6,
          accuracy = $7,
          total_marks = $8,
          time_spent = GREATEST(COALESCE(time_spent, 0), COALESCE(total_time_spent, 0)) + $9,
          total_time_spent = GREATEST(COALESCE(time_spent, 0), COALESCE(total_time_spent, 0)) + $9,
          question_results = $12::jsonb, answers = $13::jsonb,
          updated_at = NOW()
         WHERE id = $10 AND user_id = $11`,
        [
          JSON.stringify(metadata),
          metadata.score,
          metadata.correctCount,
          metadata.wrongCount,
          metadata.skippedCount,
          attempted,
          accuracy,
          totalMarks,
          seconds,
          sessionId,
          userId,
          JSON.stringify(results),
          JSON.stringify(updatedAnswers),
        ],
      );

      return {
        response: {
          isCorrect,
          isSkipped,
          correctOption,
          marks: delta,
          newDifficulty: metadata.currentDifficulty,
          score: metadata.score,
          questionsAnswered: metadata.questionsAnswered,
          totalQuestions,
        },
        topicId: q.topic_id,
        seconds,
      };
    });
    // Best-effort learning feedback only after the answer transaction commits;
    // a failed/replayed answer cannot distort the learner's topic statistics.
    if (result.topicId && !result.response.isSkipped) {
      try {
        await adaptiveDifficultyService.updatePerformance(
          userId,
          result.topicId,
          result.response.isCorrect,
          result.seconds,
        );
      } catch {
        // Preserve the committed result even if ancillary topic statistics fail.
      }
    }
    return result.response;
  },

  /**
   * Complete exactly this adaptive attempt. A retry must not change its
   * recorded submission time or historical grading.
   */
  async completeSession(sessionId, userId) {
    return withTransaction(async (client) => {
      const session = await getSession(client, sessionId, userId);
      const metadata = { ...session.metadata, adaptiveSession: true };
      if (
        session.is_completed &&
        ["completed", "submitted"].includes(
          String(session.status).toLowerCase(),
        )
      ) {
        return completedResult(sessionId, metadata);
      }
      ensureActive(session);
      clearPending(metadata);
      await client.query(
        `UPDATE attempts SET
          status = 'completed',
          is_completed = true,
          submitted_at = COALESCE(submitted_at, NOW()),
          total_questions = $3,
          metadata = $4,
          updated_at = NOW()
         WHERE id = $1 AND user_id = $2`,
        [
          sessionId,
          userId,
          metadata.questionsAnswered || 0,
          JSON.stringify(metadata),
        ],
      );
      return completedResult(sessionId, metadata);
    });
  },

  async getSessionHistory(sessionId, userId) {
    return withTransaction(async (client) => {
      const session = await getSession(client, sessionId, userId);
      const records = answerRecords(session);
      const { rows } = await client.query(
        `SELECT * FROM attempt_question_snapshots
          WHERE attempt_id = $1 AND metadata->>'adaptiveIssued' = 'true'
          ORDER BY order_index, id`,
        [session.id],
      );
      const byId = new Map(rows.map((row) => [row.id, row]));
      const answers = records.flatMap((record) => {
        if (
          !record ||
          typeof record !== "object" ||
          record.adaptiveAnswerVersion !== 1 ||
          validId(session.metadata?.pendingSnapshotId) === record.snapshotId ||
          !(
            Array.isArray(session.metadata?.questionHistory)
              ? session.metadata.questionHistory
              : []
          ).some((id) => validId(id) === record.questionId)
        )
          return [];
        const row = byId.get(record.snapshotId);
        if (
          !row ||
          validId(row.metadata?.originalQuestionId) !== record.questionId
        )
          return [];
        const q = snapshotQuestion(row);

        return [
          {
            ...publicQuestion(q),
            selectedOption: record.selectedOption,
            isCorrect: record.isCorrect,
            isSkipped: record.isSkipped,
            awardedMarks: record.marks,
            timeSpent: record.timeSpent,
            scoreAfter: record.scoreAfter,
            correctOption: q.correct_option,
            explanation: q.explanation,
          },
        ];
      });
      return {
        sessionId: session.id,
        score: session.score,
        totalMarks: session.total_marks,
        completedAt: session.submitted_at,
        recordedAnswers: answers,
        // Historical attempts may predate snapshot/answer capture.
        missingAnswerDetails: Math.max(
          0,
          (session.metadata?.questionsAnswered || 0) - answers.length,
        ),
      };
    });
  },

  /**
   * Read existing adaptive history without regrading against a current key.
   * Preserve the API's completedAt field by projecting canonical submitted_at.
   */
  async getHistory(userId, options = {}) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const n = Number(options.limit ?? 20);
    const limit = Number.isFinite(n)
      ? Math.max(1, Math.min(100, Math.floor(n)))
      : 20;
    const result = await pool.query(
      `SELECT a.id, a.metadata, a.score, a.correct, a.wrong,
              a.started_at, a.submitted_at, COALESCE(a.test_title, t.title) AS test_title
         FROM attempts a LEFT JOIN tests t ON t.id = a.test_id
        WHERE a.user_id = $1 AND a.is_deleted IS NOT TRUE
          AND ${adaptiveMetadataSql("a.metadata")}
        ORDER BY a.created_at DESC LIMIT $2`,
      [userId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      score: row.score,
      correct: row.correct,
      wrong: row.wrong,
      totalQuestions: row.metadata?.totalQuestions,
      difficultyProgression: row.metadata?.difficultyHistory,
      startedAt: row.started_at,
      completedAt: row.submitted_at,
      testTitle: row.test_title,
    }));
  },
};

export default adaptiveTestService;
