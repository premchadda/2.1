/**
 * Live Mock Infrastructure Service
 *
 * Manages live mock tests:
 * - Real-time test sessions
 * - Timer management
 * - Anti-cheat measures
 * - Live leaderboard
 * - Results publication
 */

import { createHash } from "node:crypto";
import {
  getQuestionType,
  resolveQuestionMarks,
  scoreMcqAnswer,
} from "../../shared/utils/scoreAttempt.js";
import { idsMatch } from "../../services/core/common.js";
import {
  getCorrectOption,
  getQuestionText,
  sanitizeOptions,
  sanitizeQuestionForAttempt,
} from "../tests/test.helpers.js";
import {
  getQuestionCorrectOptionIds,
  getQuestionOptionIds,
  getQuestionOptions,
  getQuestionSourceIdentity,
} from "../questions/questionOptionIdentity.js";
import { isAttemptClosed } from "../attempts/attemptGuards.js";

const CLOZE_BLANK_PATTERN = /\{\{blank:([0-9]+)\}\}/g;

const parseJsonSafe = (value, fallback) => {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
};

const extractBlankKeys = (...values) => {
  const seen = new Set();
  const keys = [];
  const pushKey = (raw) => {
    if (raw === undefined || raw === null) return;
    const key = String(raw).trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    keys.push(key);
  };

  for (const value of values) {
    if (Array.isArray(value)) {
      value.forEach(pushKey);
      continue;
    }
    if (typeof value === "string" && value) {
      for (const match of value.matchAll(CLOZE_BLANK_PATTERN)) {
        pushKey(match[1]);
      }
    }
  }

  return keys.sort((a, b) => {
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
    return a.localeCompare(b);
  });
};

const computeLiveQuestionRevisionId = (question) => {
  const identity = getQuestionSourceIdentity(question);
  const optionIds = getQuestionOptionIds(question);
  const en = getQuestionOptions(question);
  const hi = question.optionsHi ?? question.options_hi;
  const options = optionIds.map((id, idx) => [id, en[idx], hi?.[idx] ?? null]);
  options.sort(([left], [right]) => left.localeCompare(right));
  return createHash("sha256")
    .update(
      JSON.stringify([
        identity,
        getQuestionText(question),
        question.questionTextHi ?? question.question_text_hi ?? null,
        options,
        getQuestionType(question),
        question.questionFormat ?? question.question_format ?? null,
        question.directions ?? null,
        question.directionsHi ?? question.directions_hi ?? null,
        question.passageId ?? question.passage_id ?? null,
        question.imageAssetId ?? question.image_asset_id ?? null,
        question.imageUrl ?? question.image_url ?? question.image ?? null,
      ]),
    )
    .digest("hex");
};

const serializeLiveQuestion = (
  row,
  index,
  { stripSolutions = true } = {},
) => {
  const rawOptions = parseJsonSafe(row.options, []);
  const rawOptionsHi = parseJsonSafe(row.options_hi ?? row.optionsHi, null);
  const rawOptionIds = parseJsonSafe(row.option_ids ?? row.optionIds, null);
  const rawCorrectOptionIds = parseJsonSafe(
    row.correct_option_ids ?? row.correctOptionIds,
    null,
  );
  const sourceConfig = parseJsonSafe(
    row.source_config ?? row.sourceConfig,
    null,
  );
  const rowMetadata = parseJsonSafe(row.metadata, null);

  const normalizedInput = {
    ...row,
    options: rawOptions,
    optionsHi: rawOptionsHi,
    options_hi: rawOptionsHi,
    optionIds: rawOptionIds,
    option_ids: rawOptionIds,
    correctOptionIds: rawCorrectOptionIds,
    correct_option_ids: rawCorrectOptionIds,
    sourceConfig,
    source_config: sourceConfig,
  };

  const questionText = getQuestionText(normalizedInput);
  const questionTextHi =
    row.question_text_hi ?? row.questionTextHi ?? null;
  const optionIds = getQuestionOptionIds(normalizedInput);
  const canonicalOptions = getQuestionOptions(normalizedInput);
  const safeOptions = sanitizeOptions(canonicalOptions);
  const safeOptionsHi = Array.isArray(rawOptionsHi)
    ? sanitizeOptions(rawOptionsHi)
    : null;
  const questionType = getQuestionType(normalizedInput);
  const questionFormat =
    row.question_format ?? row.questionFormat ?? null;
  const passageId = row.passage_id ?? row.passageId ?? null;
  const passage = row.passage_content ?? row.passage ?? null;
  const passageHi =
    row.passage_content_hi ?? row.passageHi ?? row.passage_hi ?? null;
  const passageTitle =
    row.passage_title ?? row.passageTitle ?? null;
  const directions = row.directions ?? null;
  const directionsHi =
    row.directions_hi ?? row.directionsHi ?? null;

  const rawClozeMeta =
    row.cloze_metadata ??
    row.clozeMetadata ??
    rowMetadata?.cloze ??
    sourceConfig?.cloze ??
    null;
  const blankKeys = extractBlankKeys(
    row.passage_blanks,
    row.passageBlanks,
    rawClozeMeta?.blankKeys,
    rawClozeMeta?.blanks,
    passage,
    passageHi,
    questionText,
    questionTextHi,
    directions,
    directionsHi,
  );
  const isCloze =
    questionFormat === "cloze" ||
    blankKeys.length > 0 ||
    Boolean(rawClozeMeta);
  const clozeMetadata = isCloze
    ? {
        ...(typeof rawClozeMeta === "object" && rawClozeMeta !== null
          ? rawClozeMeta
          : {}),
        format: questionFormat || "cloze",
        blankKeys,
        blanks: blankKeys,
        blankCount: blankKeys.length,
      }
    : null;

  const questionVersionId =
    row.question_version_id ?? row.questionVersionId ?? null;
  const questionVersionNumber =
    row.question_version_number ??
    row.questionVersionNumber ??
    row.version ??
    null;
  const questionRevisionId =
    row.question_revision_id ??
    row.questionRevisionId ??
    computeLiveQuestionRevisionId({
      ...normalizedInput,
      questionFormat,
      directions,
      directionsHi,
      passageId,
    });

  const baseQuestion = {
    id: row.id,
    publicId: row.public_id ?? row.publicId ?? null,
    public_id: row.public_id ?? row.publicId ?? null,
    publicIdUuid: row.public_id_uuid ?? row.publicIdUuid ?? null,
    public_id_uuid: row.public_id_uuid ?? row.publicIdUuid ?? null,
    externalQuestionId:
      row.external_question_id ?? row.externalQuestionId ?? null,
    external_question_id:
      row.external_question_id ?? row.externalQuestionId ?? null,
    questionNumber:
      row.question_number ?? row.questionNumber ?? index + 1,
    question_number:
      row.question_number ?? row.questionNumber ?? index + 1,
    orderIndex: row.order_index ?? row.orderIndex ?? index,
    order_index: row.order_index ?? row.orderIndex ?? index,
    text: questionText,
    questionText,
    question_text: questionText,
    questionTextHi,
    question_text_hi: questionTextHi,
    options: Array.isArray(safeOptions) ? safeOptions : [],
    optionsHi: safeOptionsHi,
    options_hi: safeOptionsHi,
    optionIds,
    option_ids: optionIds,
    type: questionType,
    questionType,
    question_type: row.question_type ?? questionType,
    questionFormat,
    question_format: questionFormat,
    isCloze,
    clozeMetadata,
    cloze_metadata: clozeMetadata,
    passageBlanks: blankKeys,
    passage_blanks: blankKeys,
    directions,
    directionsHi,
    directions_hi: directionsHi,
    passageId,
    passage_id: passageId,
    passage,
    passageHi,
    passage_hi: passageHi,
    passageTitle,
    passage_title: passageTitle,
    questionVersionId,
    question_version_id: questionVersionId,
    questionVersionNumber,
    question_version_number: questionVersionNumber,
    version: questionVersionNumber,
    questionRevisionId,
    question_revision_id: questionRevisionId,
    marks: Number(row.marks ?? 1),
    negativeMarks: Number(row.negative_marks ?? row.negativeMarks ?? 0),
    negative_marks: Number(row.negative_marks ?? row.negativeMarks ?? 0),
    difficulty: row.difficulty ?? "medium",
    section: row.section_name ?? row.section ?? null,
    sectionId: row.section_id ?? row.sectionId ?? null,
    section_id: row.section_id ?? row.sectionId ?? null,
    sectionPath: row.section_path ?? row.sectionPath ?? null,
    section_path: row.section_path ?? row.sectionPath ?? null,
    sectionLevel: row.section_level ?? row.sectionLevel ?? null,
    section_level: row.section_level ?? row.sectionLevel ?? null,
    subjectId: row.subject_id ?? row.subjectId ?? null,
    subject_id: row.subject_id ?? row.subjectId ?? null,
    chapterId: row.chapter_id ?? row.chapterId ?? null,
    chapter_id: row.chapter_id ?? row.chapterId ?? null,
    topicId: row.topic_id ?? row.topicId ?? null,
    topic_id: row.topic_id ?? row.topicId ?? null,
    subtopicId: row.subtopic_id ?? row.subtopicId ?? null,
    subtopic_id: row.subtopic_id ?? row.subtopicId ?? null,
    imageAssetId: row.image_asset_id ?? row.imageAssetId ?? null,
    image_asset_id: row.image_asset_id ?? row.imageAssetId ?? null,
    imageUrl: row.image_url ?? row.imageUrl ?? row.image ?? null,
    image_url: row.image_url ?? row.imageUrl ?? row.image ?? null,
  };

  if (stripSolutions) {
    return sanitizeQuestionForAttempt(baseQuestion);
  }

  const resolvedCorrect = getCorrectOption(normalizedInput);
  const correctOptionIds = getQuestionCorrectOptionIds(normalizedInput);
  return {
    ...baseQuestion,
    options: Array.isArray(canonicalOptions) ? canonicalOptions : [],
    optionsHi: Array.isArray(rawOptionsHi) ? rawOptionsHi : null,
    options_hi: Array.isArray(rawOptionsHi) ? rawOptionsHi : null,
    correctOption: resolvedCorrect,
    correct_option: resolvedCorrect,
    correctAnswer: resolvedCorrect,
    correct_answer: resolvedCorrect,
    correctOptionIds,
    correct_option_ids: correctOptionIds,
    explanation: row.explanation ?? null,
    explanationHi: row.explanation_hi ?? row.explanationHi ?? null,
    explanation_hi: row.explanation_hi ?? row.explanationHi ?? null,
    solutionImageUrl:
      row.solution_image_url ?? row.solutionImageUrl ?? null,
    solution_image_url:
      row.solution_image_url ?? row.solutionImageUrl ?? null,
  };
};

const computeAttemptDeadline = (session, attemptStartedAt) => {
  const contestEnd = session?.end_time ? new Date(session.end_time) : null;
  const durationMs = Number(session?.duration || 0) * 60 * 1000;
  const attemptDeadline =
    durationMs > 0 && attemptStartedAt instanceof Date && !Number.isNaN(attemptStartedAt.getTime())
      ? new Date(attemptStartedAt.getTime() + durationMs)
      : null;
  const candidates = [contestEnd, attemptDeadline].filter(
    (value) => value instanceof Date && !Number.isNaN(value.getTime()),
  );
  if (candidates.length === 0) return null;
  return new Date(Math.min(...candidates.map((value) => value.getTime())));
};

const liveMockService = {
  /**
   * Create a live mock test session.
   */
  async createSession(data) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const result = await client.query(
        `INSERT INTO live_tests (
          test_id, start_time, end_time, result_time,
          is_active, registration_open, max_participants,
          chat_enabled, is_all_india_mock, created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4,
          true, $5, $6,
          $7, $8, NOW(), NOW()
        ) RETURNING *`,
        [
          data.testId,
          data.startTime,
          data.endTime,
          data.resultTime || null,
          data.registrationOpen !== false,
          data.maxParticipants || 10000,
          data.chatEnabled !== false,
          data.isAllIndiaMock || false,
        ],
      );

      return result.rows[0];
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get upcoming live tests.
   */
  /**
   * Get upcoming and ongoing live tests.
   */
  async getUpcoming(limit = 20) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const result = await client.query(
        `
        SELECT lt.*, t.title, t.total_questions, t.duration,
               ts.title as series_name,
               CASE 
                 WHEN lt.start_time <= NOW() AND (lt.end_time IS NULL OR lt.end_time >= NOW()) THEN 'live'
                 WHEN lt.start_time > NOW() THEN 'upcoming'
                 ELSE 'ended'
               END as live_status
        FROM live_tests lt
        JOIN tests t ON t.id = lt.test_id
        LEFT JOIN test_series ts ON ts.id = t.series_id
        WHERE lt.is_active = true
          AND (lt.end_time IS NULL OR lt.end_time >= NOW() - INTERVAL '2 hours')
        ORDER BY 
          CASE WHEN lt.start_time <= NOW() AND (lt.end_time IS NULL OR lt.end_time >= NOW()) THEN 0 ELSE 1 END,
          lt.start_time ASC
        LIMIT $1
      `,
        [limit],
      );

      return result.rows;
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get active live test.
   */
  async getActive() {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const result = await client.query(`
        SELECT lt.*, t.title, t.total_questions, t.duration
        FROM live_tests lt
        JOIN tests t ON t.id = lt.test_id
        WHERE lt.is_active = true
          AND lt.start_time <= NOW()
          AND (lt.end_time IS NULL OR lt.end_time > NOW())
        ORDER BY lt.start_time DESC
        LIMIT 1
      `);

      return result.rows[0] || null;
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get live test details.
   */
  async getById(id) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const cleanId = String(id || "").trim();
      const rawUuid = cleanId.startsWith("tst_") ? cleanId.slice(4) : cleanId;
      const isInteger = /^\d+$/.test(cleanId);

      const result = await client.query(
        `
        SELECT lt.*, t.id as test_id, t.title, t.total_questions, t.duration, t.instructions,
               t.public_id, t.slug, t.start_time as test_start_time, t.end_time as test_end_time,
               t.scheduled_at as test_scheduled_at, ts.title as series_name
        FROM tests t
        LEFT JOIN live_tests lt ON lt.test_id = t.id
        LEFT JOIN test_series ts ON ts.id = t.series_id
        WHERE t.public_id = $1 
           OR t.public_id = $2
           OR t.slug = $1
           OR (t.public_id_uuid IS NOT NULL AND t.public_id_uuid::text = $2)
           OR ($3::boolean = true AND (t.id = $4::integer OR (lt.id IS NOT NULL AND lt.id = $4::integer)))
        ORDER BY lt.id DESC NULLS LAST
        LIMIT 1
      `,
        [cleanId, rawUuid, isInteger, isInteger ? parseInt(cleanId, 10) : 0],
      );

      if (result.rows[0]) {
        const row = result.rows[0];
        return {
          ...row,
          test_id: row.test_id,
          start_time:
            row.start_time || row.test_start_time || row.test_scheduled_at,
          end_time: row.end_time || row.test_end_time,
          max_participants: row.max_participants || 50000,
        };
      }

      return null;
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Register user for live test.
   */
  async register(userId, liveTestId) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const session = await this.getById(liveTestId);
      if (!session) throw new Error("Live test not found");

      // Check if already registered for this test
      const existing = await client.query(
        `SELECT id FROM attempts WHERE user_id = $1 AND test_id = $2 AND is_active = true`,
        [userId, session.test_id],
      );

      if (existing.rows.length > 0) {
        return { action: "already_registered", attemptId: existing.rows[0].id };
      }

      // Check capacity
      const participantCount = await client.query(
        `SELECT COUNT(*) as count FROM attempts WHERE test_id = $1 AND is_active = true`,
        [session.test_id],
      );

      if (participantCount.rows[0].count >= session.max_participants) {
        throw new Error("Live test is full");
      }

      // Create attempt
      const result = await client.query(
        `INSERT INTO attempts (
          user_id, test_id, status, is_active, started_at, created_at, updated_at
        ) VALUES (
          $1, $2, 'not_started', true, NOW(), NOW(), NOW()
        ) RETURNING id`,
        [userId, session.test_id],
      );

      return { action: "registered", attemptId: result.rows[0].id };
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Start live test attempt.
   */
  async startAttempt(userId, liveTestId) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const session = await this.getById(liveTestId);
      if (!session) {
        throw Object.assign(new Error("Live test not found"), {
          statusCode: 404,
          code: "LIVE_TEST_NOT_FOUND",
        });
      }

      // Check if test has started
      const now = new Date();
      const contestStart = session.start_time
        ? new Date(session.start_time)
        : null;
      const contestEnd = session.end_time ? new Date(session.end_time) : null;
      if (
        contestStart &&
        !Number.isNaN(contestStart.getTime()) &&
        contestStart > now
      ) {
        throw Object.assign(new Error("Live test has not started yet"), {
          statusCode: 400,
          code: "LIVE_TEST_NOT_STARTED",
        });
      }

      const attemptSelectSql = `SELECT id, user_id, test_id, series_id, status, score, total_marks, time_taken, is_completed, is_reattempt, is_active, started_at, submitted_at, completed_at, last_activity, last_question_id, marked_for_review, question_results, solutions, section_scores, section_times, section_timers, percentile, rank, attempted, incorrect, skipped, answers, created_at, updated_at FROM attempts`;

      // Get existing active attempt (most recent if multiple exist)
      let attempt = await client.query(
        `${attemptSelectSql} WHERE user_id = $1 AND test_id = $2 AND is_active = true ORDER BY id DESC LIMIT 1`,
        [userId, session.test_id],
      );

      let attemptRow = attempt.rows[0] || null;
      // A terminal attempt must never be reopened by a refresh/start retry.
      if (attemptRow && isAttemptClosed(attemptRow)) {
        throw Object.assign(
          new Error("Live test attempt is already completed"),
          {
            statusCode: 409,
            code: "ATTEMPT_ALREADY_COMPLETED",
          },
        );
      }

      if (
        contestEnd &&
        !Number.isNaN(contestEnd.getTime()) &&
        contestEnd <= now
      ) {
        throw Object.assign(new Error("Live test has ended"), {
          statusCode: 409,
          code: "LIVE_TEST_EXPIRED",
        });
      }

      if (!attemptRow) {
        // Auto-register directly on the same client connection (avoids a second pool.connect)
        const participantCount = await client.query(
          `SELECT COUNT(*) as count FROM attempts WHERE test_id = $1 AND is_active = true`,
          [session.test_id],
        );
        if (
          Number(participantCount.rows[0]?.count || 0) >=
          Number(session.max_participants || 50000)
        ) {
          throw Object.assign(new Error("Live test is full"), {
            statusCode: 409,
            code: "LIVE_TEST_FULL",
          });
        }
        const inserted = await client.query(
          `INSERT INTO attempts (
            user_id, test_id, status, is_active, started_at, created_at, updated_at
          ) VALUES (
            $1, $2, 'in_progress', true, NOW(), NOW(), NOW()
          ) RETURNING id`,
          [userId, session.test_id],
        );
        attempt = await client.query(`${attemptSelectSql} WHERE id = $1`, [
          inserted.rows[0].id,
        ]);
        attemptRow = attempt.rows[0];
      } else {
        const rawStatus = String(attemptRow.status || "")
          .trim()
          .toLowerCase();
        const needsStart = rawStatus === "not_started" || !attemptRow.started_at;

        if (!needsStart) {
          // Existing active attempt on refresh/reconnect: preserve started_at
          // and reject before mutating if its deadline already elapsed.
          const existingStartedAt = new Date(attemptRow.started_at);
          const existingDeadline = computeAttemptDeadline(
            session,
            existingStartedAt,
          );
          if (existingDeadline && existingDeadline <= now) {
            throw Object.assign(
              new Error("Live test attempt deadline has passed"),
              {
                statusCode: 409,
                code: "ATTEMPT_DEADLINE_PASSED",
              },
            );
          }
          if (rawStatus !== "in_progress") {
            await client.query(
              `UPDATE attempts
               SET status = CASE
                     WHEN is_completed = true OR LOWER(COALESCE(status, '')) IN ('completed', 'submitted', 'revoked', 'expired', 'abandoned') THEN status
                     ELSE 'in_progress'
                   END,
                   updated_at = NOW()
               WHERE id = $1`,
              [attemptRow.id],
            );
          }
        } else {
          // Transition not_started (or missing started_at) to in_progress and anchor started_at
          await client.query(
            `UPDATE attempts
             SET status = CASE
                   WHEN is_completed = true OR LOWER(COALESCE(status, '')) IN ('completed', 'submitted', 'revoked', 'expired', 'abandoned') THEN status
                   ELSE 'in_progress'
                 END,
                 started_at = CASE
                   WHEN started_at IS NULL OR LOWER(COALESCE(status, '')) = 'not_started' THEN NOW()
                   ELSE started_at
                 END,
                 updated_at = NOW()
             WHERE id = $1
             RETURNING started_at`,
            [attemptRow.id],
          );
        }

        const refreshedAttempt = await client.query(
          `SELECT id, started_at, status, is_completed FROM attempts WHERE id = $1`,
          [attemptRow.id],
        );
        const activeAttempt = refreshedAttempt.rows[0] || attemptRow;
        if (isAttemptClosed(activeAttempt)) {
          throw Object.assign(
            new Error("Live test attempt is already completed"),
            {
              statusCode: 409,
              code: "ATTEMPT_ALREADY_COMPLETED",
            },
          );
        }
        attemptRow = {
          ...attemptRow,
          started_at: activeAttempt.started_at ?? attemptRow.started_at,
          status: activeAttempt.status ?? attemptRow.status,
          is_completed: activeAttempt.is_completed ?? attemptRow.is_completed,
        };
      }

      const attemptStartedAt = attemptRow.started_at
        ? new Date(attemptRow.started_at)
        : now;
      const deadlineAt = computeAttemptDeadline(session, attemptStartedAt);

      if (deadlineAt && deadlineAt <= now) {
        throw Object.assign(
          new Error("Live test attempt deadline has passed"),
          {
            statusCode: 409,
            code: "ATTEMPT_DEADLINE_PASSED",
          },
        );
      }

      // Retrieve full canonical question fields matching the standard test engine
      const questions = await client.query(
        `
        SELECT q.*,
               COALESCE(NULLIF(tq.question_number, 0), q.question_number) AS question_number,
               COALESCE(NULLIF(tq.order_index, 0), NULLIF(tq.question_number, 0), q.question_number) AS order_index,
               tq.section_id AS section_id,
               COALESCE(tq.marks, q.marks) AS marks,
               COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks,
               ts.name AS section_name,
               ts.path AS section_path,
               ts.component_level AS section_level,
               version.id AS question_version_id,
               version.version_number AS question_version_number,
               p.content AS passage_content,
               p.content_hi AS passage_content_hi,
               p.title AS passage_title,
               pb.blank_keys AS passage_blanks
        FROM test_questions tq
        JOIN questions q ON q.id = tq.question_id
        LEFT JOIN passages p
          ON p.id = q.passage_id AND COALESCE(p.is_active, true)
        LEFT JOIN test_sections ts
          ON ts.id = tq.section_id AND (ts.test_id IS NULL OR ts.test_id = $1)
        LEFT JOIN LATERAL (
          SELECT id, version_number
          FROM question_versions
          WHERE question_id = q.id AND is_current = true
          ORDER BY version_number DESC
          LIMIT 1
        ) version ON true
        LEFT JOIN LATERAL (
          SELECT ARRAY_AGG(
            blank_key
            ORDER BY NULLIF(regexp_replace(blank_key, '[^0-9]', '', 'g'), '')::int NULLS LAST, blank_key
          ) AS blank_keys
          FROM passage_blanks
          WHERE passage_id = q.passage_id
        ) pb ON q.passage_id IS NOT NULL
        WHERE tq.test_id = $1
          AND COALESCE(tq.is_active, true)
          AND COALESCE(tq.is_deleted, false) = false
          AND COALESCE(q.is_active, true)
          AND COALESCE(q.is_deleted, false) = false
        ORDER BY COALESCE(NULLIF(tq.order_index, 0), NULLIF(tq.question_number, 0), q.question_number) NULLS LAST,
                 tq.question_number NULLS LAST,
                 q.id
      `,
        [session.test_id],
      );

      // Strip all answer/solution keys and option correctness flags during active attempts
      const safeQuestions = (questions.rows || []).map((q, index) =>
        serializeLiveQuestion(q, index, { stripSolutions: true }),
      );

      const savedAnswers = parseJsonSafe(attemptRow.answers, {});
      const remainingSeconds = deadlineAt
        ? Math.max(0, Math.ceil((deadlineAt.getTime() - now.getTime()) / 1000))
        : null;

      return {
        attemptId: attemptRow.id,
        questions: safeQuestions,
        answers:
          savedAnswers && typeof savedAnswers === "object" ? savedAnswers : {},
        duration: session.duration,
        startTime: session.start_time,
        endTime: session.end_time,
        startedAt: attemptStartedAt.toISOString(),
        deadlineAt: deadlineAt ? deadlineAt.toISOString() : null,
        serverTime: now.toISOString(),
        remainingSeconds,
      };
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get live leaderboard.
   */
  /**
   * Save in-progress answer during live test.
   */
  async saveAnswer(userId, liveTestId, data) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const session = await this.getById(liveTestId);
      const targetTestId = session ? session.test_id : liveTestId;

      // Find in-progress attempt
      const attempt = await client.query(
        `SELECT id, answers, started_at, status, is_completed FROM attempts 
         WHERE user_id = $1 AND test_id = $2 AND is_active = true 
         ORDER BY id DESC LIMIT 1`,
        [userId, targetTestId],
      );

      if (attempt.rows.length === 0) {
        return {
          success: false,
          statusCode: 404,
          code: "NO_ACTIVE_ATTEMPT",
          message: "No active attempt found",
        };
      }
      // An attempt that was only registered (never started) must not accept
      // answers: otherwise a client could skip /start's entitlement and
      // schedule checks and write answers straight into a registered attempt.
      if (
        String(attempt.rows[0].status || "")
          .trim()
          .toLowerCase() === "not_started"
      ) {
        return {
          success: false,
          statusCode: 409,
          code: "ATTEMPT_NOT_STARTED",
          message: "Live test has not been started",
        };
      }
      if (isAttemptClosed(attempt.rows[0])) {
        return {
          success: false,
          statusCode: 409,
          code: "ATTEMPT_ALREADY_COMPLETED",
          message: "Live test attempt is already completed",
        };
      }

      const now = new Date();
      const attemptStart = attempt.rows[0].started_at
        ? new Date(attempt.rows[0].started_at)
        : null;
      const deadlineAt = computeAttemptDeadline(session, attemptStart);
      if (deadlineAt && now >= deadlineAt) {
        return {
          success: false,
          statusCode: 409,
          code: "DEADLINE_PASSED",
          message: "Live test deadline has passed",
        };
      }

      let currentAnswers = {};
      try {
        if (
          typeof attempt.rows[0].answers === "object" &&
          attempt.rows[0].answers !== null
        ) {
          currentAnswers = attempt.rows[0].answers;
        } else if (typeof attempt.rows[0].answers === "string") {
          currentAnswers = JSON.parse(attempt.rows[0].answers);
        }
      } catch {
        currentAnswers = {};
      }

      if (data.questionId !== undefined) {
        currentAnswers[data.questionId] =
          data.selectedOption !== undefined ? data.selectedOption : data.answer;
      } else if (data.questionIndex !== undefined) {
        currentAnswers[data.questionIndex] =
          data.selectedOption !== undefined ? data.selectedOption : data.answer;
      } else if (data.answers && typeof data.answers === "object") {
        Object.assign(currentAnswers, data.answers);
      }

      await client.query(
        `UPDATE attempts SET answers = $1, last_activity = NOW(), updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(currentAnswers), attempt.rows[0].id],
      );

      return { success: true, message: "Answer saved" };
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get live leaderboard.
   */
  async getLeaderboard(liveTestId) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const session = await this.getById(liveTestId);
      const targetTestId = session ? session.test_id : liveTestId;

      const result = await client.query(
        `
        SELECT
          a.user_id,
          u.name as user_name,
          u.avatar_url,
          a.score,
          a.total_marks,
          CASE WHEN a.total_marks > 0
            THEN ROUND(a.score / a.total_marks * 100, 2)
            ELSE 0
          END as percentage,
          a.correct,
          a.wrong,
          a.time_spent,
          RANK() OVER (ORDER BY a.score DESC, a.time_spent ASC) as rank
        FROM attempts a
        JOIN users u ON u.id = a.user_id
        WHERE (a.test_id = $1 OR a.test_id = $2)
          AND a.is_active = true
          AND a.status = 'completed'
          AND COALESCE(to_jsonb(u)->'privacy'->>'showOnLeaderboard', 'true') <> 'false'
        ORDER BY a.score DESC, a.time_spent ASC
        LIMIT 100
      `,
        [targetTestId, liveTestId],
      );

      return result.rows;
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Submit live test attempt.
   */
  async submitAttempt(userId, liveTestId, answers = {}) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const session = await this.getById(liveTestId);
      if (!session) throw new Error("Live test not found");

      // Get attempt
      const attempt = await client.query(
        `SELECT id, user_id, test_id, series_id, status, score, total_marks, time_taken, is_completed, is_reattempt, is_active, started_at, submitted_at, completed_at, last_activity, last_question_id, marked_for_review, question_results, solutions, section_scores, section_times, section_timers, percentile, rank, attempted, incorrect, skipped, answers, created_at, updated_at FROM attempts WHERE user_id = $1 AND test_id = $2 AND is_active = true FOR UPDATE`,
        [userId, session.test_id],
      );

      if (attempt.rows.length === 0) {
        throw new Error("No active attempt found");
      }
      const attemptRow = attempt.rows[0];
      if (attemptRow.status === "not_started") {
        throw new Error("Live test has not been started");
      }
      // Idempotent submission: an auto-submit racing a manual submit (or a
      // retry after a lost response) must not re-grade the attempt. The row is
      // locked (FOR UPDATE), so concurrent submits serialize and only the first
      // one scores; every later call returns the stored result.
      if (isAttemptClosed(attemptRow)) {
        await client.query("ROLLBACK");
        return {
          attemptId: attemptRow.id,
          score: Number(attemptRow.score || 0),
          correct: Number(attemptRow.correct || 0),
          wrong: Number(attemptRow.wrong || 0),
          skipped: Number(attemptRow.unattempted || 0),
          totalMarks: Number(attemptRow.total_marks || 0),
          alreadySubmitted: true,
        };
      }

      const now = new Date();
      const contestEnd = session.end_time ? new Date(session.end_time) : null;
      const durationMs = Number(session.duration || 0) * 60 * 1000;
      const attemptStart = attemptRow.started_at
        ? new Date(attemptRow.started_at)
        : null;
      const attemptDeadline =
        durationMs > 0 && attemptStart
          ? new Date(attemptStart.getTime() + durationMs)
          : null;
      const deadlines = [contestEnd, attemptDeadline].filter(
        (value) => value instanceof Date && !Number.isNaN(value.getTime()),
      );
      const deadlineAt =
        deadlines.length > 0
          ? new Date(Math.min(...deadlines.map((value) => value.getTime())))
          : null;
      const isLate = Boolean(deadlineAt && now >= deadlineAt);

      // A late submission (the auto-submit fired at the deadline, or the
      // network was down) must still close the attempt and produce a result.
      // To keep the deadline authoritative, answers sent after it are ignored
      // and only the last server-persisted snapshot is graded.
      let effectiveAnswers = answers;
      if (isLate) {
        try {
          effectiveAnswers =
            typeof attemptRow.answers === "string"
              ? JSON.parse(attemptRow.answers)
              : attemptRow.answers || {};
        } catch {
          effectiveAnswers = {};
        }
      }

      // Get correct answers (order aligned with startAttempt so questionIndex answers match)
      const questions = await client.query(
        `SELECT q.id, q.options, q.options_hi, q.option_ids, q.correct_option,
                q.correct_answer, q.correct_option_ids, q.source_config,
                q.question_type, q.type,
                COALESCE(tq.marks, q.marks) AS marks,
                COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks
         FROM test_questions tq
         JOIN questions q ON q.id = tq.question_id
         WHERE tq.test_id = $1
           AND COALESCE(tq.is_active, true)
           AND COALESCE(tq.is_deleted, false) = false
         ORDER BY COALESCE(NULLIF(tq.order_index, 0), NULLIF(tq.question_number, 0), q.question_number) NULLS LAST,
                  tq.question_number NULLS LAST,
                  q.id`,
        [session.test_id],
      );

      // Fetch test level marks defaults if available
      const testMetaRes = await client.query(
        `SELECT marks_per_question, negative_marking, total_marks FROM tests WHERE id = $1`,
        [session.test_id],
      );
      const testMeta = testMetaRes.rows[0] || {};
      const testMarksPerQ =
        Number(testMeta.marks_per_question) > 0
          ? Number(testMeta.marks_per_question)
          : 2;
      const testNeg =
        testMeta.negative_marking !== null &&
        testMeta.negative_marking !== undefined
          ? Number(testMeta.negative_marking)
          : undefined;

      // Calculate score
      let score = 0;
      let correct = 0;
      let wrong = 0;
      let skipped = 0;
      let calculatedTotalMarks = 0;

      for (let i = 0; i < questions.rows.length; i++) {
        const question = questions.rows[i];
        let rawAnswer = undefined;

        if (Array.isArray(effectiveAnswers)) {
          const found = effectiveAnswers.find(
            (a) =>
              idsMatch(a.questionId, question.id) ||
              Number(a.questionIndex) === i,
          );
          rawAnswer = found?.selectedOption ?? found?.answer;
        } else if (effectiveAnswers && typeof effectiveAnswers === "object") {
          rawAnswer =
            effectiveAnswers[question.id] ??
            effectiveAnswers[String(question.id)] ??
            effectiveAnswers[i] ??
            effectiveAnswers[String(i)];
        }

        // If rawAnswer is an optionId or matches option text, map to index
        let resolvedSelected = rawAnswer;
        const parsedOptions = parseJsonSafe(question.options, []);
        const optionIds = getQuestionOptionIds({
          ...question,
          options: parsedOptions,
        });
        if (typeof rawAnswer === "string" && optionIds.includes(rawAnswer)) {
          resolvedSelected = optionIds.indexOf(rawAnswer);
        } else if (
          typeof rawAnswer === "string" &&
          Array.isArray(parsedOptions) &&
          parsedOptions.length > 0
        ) {
          const optIdx = parsedOptions.findIndex(
            (o) =>
              String(
                typeof o === "object" && o !== null ? o.text || o.en || "" : o,
              )
                .trim()
                .toLowerCase() === rawAnswer.trim().toLowerCase(),
          );
          if (optIdx !== -1) resolvedSelected = optIdx;
        }

        const { positive: qMarks, negative: qNegMarks } = resolveQuestionMarks(
          question,
          {
            marksPerQuestion: testMarksPerQ,
            negativeMarking: testNeg,
          },
        );
        calculatedTotalMarks += qMarks;

        const canonicalCorrect = getCorrectOption({
          ...question,
          options: parsedOptions,
        });
        const scored = scoreMcqAnswer({
          selectedOption: resolvedSelected,
          correctOption: canonicalCorrect ?? question.correct_option,
          positive: qMarks,
          negative: qNegMarks,
        });

        score += scored.delta;
        correct += scored.correct;
        wrong += scored.wrong;
        skipped += scored.unattempted;
      }

      const totalMarks =
        Number(testMeta.total_marks) > 0
          ? Number(testMeta.total_marks)
          : calculatedTotalMarks;

      // Cap recorded time at the authoritative deadline so a late submit
      // cannot inflate the leaderboard tie-breaker.
      const elapsedSeconds = attemptStart
        ? Math.max(
            0,
            Math.round((now.getTime() - attemptStart.getTime()) / 1000),
          )
        : null;
      const timeSpent =
        elapsedSeconds === null
          ? null
          : durationMs > 0
            ? Math.min(elapsedSeconds, Math.round(durationMs / 1000))
            : elapsedSeconds;

      // Update attempt
      await client.query(
        `UPDATE attempts SET
          status = 'completed',
          is_completed = true,
          score = $1,
          total_marks = $2,
          correct = $3,
          wrong = $4,
          unattempted = $5,
          time_spent = COALESCE($7, EXTRACT(EPOCH FROM (NOW() - started_at))),
          completed_at = NOW(),
          submitted_at = NOW(),
          updated_at = NOW()
         WHERE id = $6`,
        [
          Number(score.toFixed(2)),
          totalMarks,
          correct,
          wrong,
          skipped,
          attemptRow.id,
          timeSpent,
        ],
      );

      await client.query("COMMIT");

      return {
        attemptId: attemptRow.id,
        score: Number(score.toFixed(2)),
        correct,
        wrong,
        skipped,
        totalMarks,
      };
    } catch (err) {
      if (client) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Preserve the primary error.
        }
      }
      throw err;
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Get live test results.
   */
  async getResults(userId, liveTestId) {
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      const session = await this.getById(liveTestId);
      const targetTestId = session ? session.test_id : liveTestId;

      // Rank and participant totals must be computed over EVERY completed
      // attempt of the test. A window function over this user-filtered result
      // set always produced rank 1 and total_participants 1.
      const result = await client.query(
        `
        SELECT
          a.*,
          t.title as test_title,
          t.total_questions,
          lt.result_time,
          (
            SELECT COUNT(*) + 1
            FROM attempts a2
            WHERE a2.test_id = a.test_id
              AND a2.is_active = true
              AND a2.status = 'completed'
              AND (
                COALESCE(a2.score, 0) > COALESCE(a.score, 0)
                OR (
                  COALESCE(a2.score, 0) = COALESCE(a.score, 0)
                  AND COALESCE(a2.time_spent, 1e18) < COALESCE(a.time_spent, 1e18)
                )
              )
          )::int as rank,
          (
            SELECT COUNT(*)
            FROM attempts a3
            WHERE a3.test_id = a.test_id
              AND a3.is_active = true
              AND a3.status = 'completed'
          )::int as total_participants,
          (
            SELECT ROUND(AVG(score)::numeric, 2)
            FROM attempts a4
            WHERE a4.test_id = a.test_id
              AND a4.is_active = true
              AND a4.status = 'completed'
          ) as average_score,
          (
            SELECT MAX(score)
            FROM attempts a5
            WHERE a5.test_id = a.test_id
              AND a5.is_active = true
              AND a5.status = 'completed'
          ) as highest_score
        FROM attempts a
        JOIN tests t ON t.id = a.test_id
        LEFT JOIN live_tests lt ON lt.test_id = a.test_id
        WHERE a.user_id = $1
          AND (a.test_id = $2 OR lt.id = $3)
          AND a.is_active = true
        ORDER BY a.id DESC
        LIMIT 1
      `,
        [userId, targetTestId, liveTestId],
      );

      const row = result.rows[0];
      if (!row) return null;

      const resultTime = row.result_time ? new Date(row.result_time) : null;
      const resultReleased = !resultTime || resultTime <= new Date();

      let answers = {};
      try {
        answers =
          typeof row.answers === "string"
            ? JSON.parse(row.answers)
            : row.answers || {};
      } catch {
        answers = {};
      }

      // Per-question review is only built once results are released; before
      // that the payload must not carry correct options or the user's answers.
      let questions = [];
      if (resultReleased) {
        const questionRows = await client.query(
          `SELECT q.*,
                  COALESCE(NULLIF(tq.question_number, 0), q.question_number) AS question_number,
                  COALESCE(NULLIF(tq.order_index, 0), NULLIF(tq.question_number, 0), q.question_number) AS order_index,
                  tq.section_id AS section_id,
                  COALESCE(tq.marks, q.marks) AS marks,
                  COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks,
                  ts.name AS section_name,
                  ts.path AS section_path,
                  ts.component_level AS section_level,
                  version.id AS question_version_id,
                  version.version_number AS question_version_number,
                  p.content AS passage_content,
                  p.content_hi AS passage_content_hi,
                  p.title AS passage_title,
                  pb.blank_keys AS passage_blanks
           FROM test_questions tq
           JOIN questions q ON q.id = tq.question_id
           LEFT JOIN passages p
             ON p.id = q.passage_id AND COALESCE(p.is_active, true)
           LEFT JOIN test_sections ts
             ON ts.id = tq.section_id AND (ts.test_id IS NULL OR ts.test_id = $1)
           LEFT JOIN LATERAL (
             SELECT id, version_number
             FROM question_versions
             WHERE question_id = q.id AND is_current = true
             ORDER BY version_number DESC
             LIMIT 1
           ) version ON true
           LEFT JOIN LATERAL (
             SELECT ARRAY_AGG(
               blank_key
               ORDER BY NULLIF(regexp_replace(blank_key, '[^0-9]', '', 'g'), '')::int NULLS LAST, blank_key
             ) AS blank_keys
             FROM passage_blanks
             WHERE passage_id = q.passage_id
           ) pb ON q.passage_id IS NOT NULL
           WHERE tq.test_id = $1
             AND COALESCE(tq.is_active, true)
             AND COALESCE(tq.is_deleted, false) = false
           ORDER BY COALESCE(NULLIF(tq.order_index, 0), NULLIF(tq.question_number, 0), q.question_number) NULLS LAST,
                    tq.question_number NULLS LAST,
                    q.id`,
          [targetTestId],
        );
        questions = questionRows.rows.map((q, index) => {
          const userAnswer =
            answers[q.id] ??
            answers[String(q.id)] ??
            answers[index] ??
            answers[String(index)];
          const serialized = serializeLiveQuestion(q, index, {
            stripSolutions: false,
          });
          const optionIds = serialized.optionIds || [];
          const resolvedAnswer =
            typeof userAnswer === "string" && optionIds.includes(userAnswer)
              ? optionIds.indexOf(userAnswer)
              : userAnswer;
          const scored = scoreMcqAnswer({
            selectedOption: resolvedAnswer,
            correctOption: serialized.correctOption,
            positive: 1,
            negative: 0,
          });
          return {
            ...serialized,
            userAnswer: userAnswer ?? null,
            answered: userAnswer !== undefined && userAnswer !== null,
            isCorrect: scored.isCorrect,
          };
        });
      }

      const attempted = Number(
        row.attempted ?? Number(row.correct || 0) + Number(row.wrong || 0),
      );
      const timeSpent = Math.round(Number(row.time_spent || 0));
      const sectionScores = (() => {
        try {
          return typeof row.section_scores === "string"
            ? JSON.parse(row.section_scores)
            : row.section_scores || null;
        } catch {
          return null;
        }
      })();
      const subjectPerformance = Array.isArray(sectionScores)
        ? sectionScores.map((s) => ({
            name: s.name || s.section || s.subject || "Section",
            score: Number(s.score || 0),
            maxScore: Number(s.maxScore ?? s.total ?? s.totalMarks ?? 0),
          }))
        : [];

      // Never ship the answer key or the user's raw answer map before the
      // result is authorized for release.
      const {
        answers: _rawAnswers,
        solutions: _rawSolutions,
        question_results: _rawQuestionResults,
        ...safeRow
      } = row;

      // Keep the raw snake_case fields (backward compatibility) and expose the
      // camelCase contract LiveTestResults/LiveTestReview actually render.
      return {
        ...safeRow,
        ...(resultReleased
          ? {
              answers: row.answers,
              solutions: row.solutions,
              question_results: row.question_results,
            }
          : {}),
        id: row.id,
        attemptId: row.id,
        testId: row.test_id,
        testTitle: row.test_title,
        score: Number(row.score || 0),
        totalMarks: Number(row.total_marks || 0),
        totalQuestions: Number(row.total_questions || questions.length || 0),
        correct: Number(row.correct || 0),
        incorrect: Number(row.wrong || 0),
        wrong: Number(row.wrong || 0),
        skipped: Number(row.unattempted || 0),
        percentile: Number(row.percentile || 0),
        rank: Number(row.rank || 0),
        air: Number(row.rank || 0),
        totalParticipants: Number(row.total_participants || 0),
        averageScore: Number(row.average_score || 0),
        highestScore: Number(row.highest_score || 0),
        timeSpent,
        avgTime: attempted > 0 ? Math.round(timeSpent / attempted) : 0,
        partial: 0,
        subjectPerformance,
        resultReleased,
        questions,
      };
    } finally {
      if (client) client.release();
    }
  },
};

/**
 * Public leaderboard payload guard: keep the rank/score/percentage fields
 * useful, but never publish another learner's internal id, avatar or full
 * name. The caller's own row keeps its identity (and id) so the UI can
 * highlight it; for everyone else the row is reduced to an alias.
 */
export const anonymizeLiveLeaderboardRows = (
  rows = [],
  currentUserId = null,
) => {
  const current =
    currentUserId === null || currentUserId === undefined
      ? null
      : String(currentUserId);

  return (rows || []).map((entry) => {
    const isCurrentUser = Boolean(current && String(entry.user_id) === current);
    const safeEntry = { ...entry };
    delete safeEntry.avatar_url;

    if (isCurrentUser) {
      return { ...safeEntry, is_current_user: true };
    }

    delete safeEntry.user_id;
    return {
      ...safeEntry,
      user_name: `Learner #${entry.rank}`,
      is_current_user: false,
    };
  });
};

export default liveMockService;
