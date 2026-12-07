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

import {
  resolveQuestionMarks,
  scoreMcqAnswer,
} from "../../shared/utils/scoreAttempt.js";
import { idsMatch } from "../../services/core/common.js";
import { sanitizeOptions } from "../tests/test.helpers.js";
import { isAttemptClosed } from "../attempts/attemptGuards.js";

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
      if (!session) throw new Error("Live test not found");

      // Check if test has started
      const now = new Date();
      const contestStart = session.start_time
        ? new Date(session.start_time)
        : null;
      const contestEnd = session.end_time ? new Date(session.end_time) : null;
      if (contestStart && contestStart > now) {
        throw new Error("Live test has not started yet");
      }
      if (contestEnd && contestEnd <= now) {
        throw new Error("Live test has ended");
      }

      // Get or create attempt
      let attempt = await client.query(
        `SELECT id, user_id, test_id, series_id, status, score, total_marks, time_taken, is_completed, is_reattempt, is_active, started_at, submitted_at, completed_at, last_activity, last_question_id, marked_for_review, question_results, solutions, section_scores, section_times, section_timers, percentile, rank, attempted, incorrect, skipped, created_at, updated_at FROM attempts WHERE user_id = $1 AND test_id = $2 AND is_active = true`,
        [userId, session.test_id],
      );

      if (attempt.rows.length === 0) {
        // Auto-register and start
        const regResult = await this.register(userId, liveTestId);
        attempt = await client.query(
          `SELECT id, user_id, test_id, series_id, status, score, total_marks, time_taken, is_completed, is_reattempt, is_active, started_at, submitted_at, completed_at, last_activity, last_question_id, marked_for_review, question_results, solutions, section_scores, section_times, section_timers, percentile, rank, attempted, incorrect, skipped, created_at, updated_at FROM attempts WHERE id = $1`,
          [regResult.attemptId],
        );
      }

      // Preserve the original start time across refreshes and repeated starts.
      // Only a not_started attempt receives a new start timestamp.
      const attemptRow = attempt.rows[0];
      // A terminal attempt must never be reopened by a refresh/start retry.
      if (isAttemptClosed(attemptRow)) {
        throw new Error("Live test attempt is already completed");
      }
      await client.query(
        `UPDATE attempts
         SET status = CASE WHEN status = 'completed' THEN status ELSE 'in_progress' END,
             started_at = CASE
               WHEN started_at IS NULL OR status = 'not_started' THEN NOW()
               ELSE started_at
             END,
             updated_at = NOW()
         WHERE id = $1
         RETURNING started_at`,
        [attemptRow.id],
      );

      const refreshedAttempt = await client.query(
        `SELECT id, started_at, status FROM attempts WHERE id = $1`,
        [attemptRow.id],
      );
      const activeAttempt = refreshedAttempt.rows[0];
      if (activeAttempt.status === "completed") {
        throw new Error("Live test attempt is already completed");
      }

      const durationMs = Number(session.duration || 0) * 60 * 1000;
      const attemptStartedAt = activeAttempt.started_at
        ? new Date(activeAttempt.started_at)
        : now;
      const attemptDeadline =
        durationMs > 0
          ? new Date(attemptStartedAt.getTime() + durationMs)
          : null;
      const deadlineCandidates = [contestEnd, attemptDeadline].filter(
        (value) => value instanceof Date && !Number.isNaN(value.getTime()),
      );
      const deadlineAt =
        deadlineCandidates.length > 0
          ? new Date(
              Math.min(...deadlineCandidates.map((value) => value.getTime())),
            )
          : null;

      if (deadlineAt && deadlineAt <= now) {
        throw new Error("Live test attempt deadline has passed");
      }

      // Get questions
      const questions = await client.query(
        `
        SELECT q.id, q.question_text, q.options, q.marks, q.negative_marks,
               q.difficulty, q.question_type,
               q.passage_id AS "passageId",
               p.content AS passage,
               p.title AS "passageTitle"
        FROM test_questions tq
        JOIN questions q ON q.id = tq.question_id
        LEFT JOIN passages p
          ON p.id = q.passage_id AND COALESCE(p.is_active, true)
        WHERE tq.test_id = $1
        ORDER BY tq.question_number
      `,
        [session.test_id],
      );

      // VULN-CLIENT-02: Sanitize option rows to prevent isCorrect flag leakage during live contest
      const safeQuestions = (questions.rows || []).map((q) => ({
        ...q,
        options: sanitizeOptions(q.options),
      }));

      return {
        attemptId: attemptRow.id,
        questions: safeQuestions,
        duration: session.duration,
        startTime: session.start_time,
        endTime: session.end_time,
        startedAt: attemptStartedAt.toISOString(),
        deadlineAt: deadlineAt ? deadlineAt.toISOString() : null,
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
        `SELECT id, answers, started_at, status FROM attempts 
         WHERE user_id = $1 AND test_id = $2 AND is_active = true 
         ORDER BY id DESC LIMIT 1`,
        [userId, targetTestId],
      );

      if (attempt.rows.length === 0) {
        return { success: false, message: "No active attempt found" };
      }
      // An attempt that was only registered (never started) must not accept
      // answers: otherwise a client could skip /start's entitlement and
      // schedule checks and write answers straight into a registered attempt.
      if (attempt.rows[0].status === "not_started") {
        return { success: false, message: "Live test has not been started" };
      }
      if (attempt.rows[0].status === "completed") {
        return {
          success: false,
          message: "Live test attempt is already completed",
        };
      }

      const now = new Date();
      const contestEnd = session?.end_time ? new Date(session.end_time) : null;
      const durationMs = Number(session?.duration || 0) * 60 * 1000;
      const attemptStart = attempt.rows[0].started_at
        ? new Date(attempt.rows[0].started_at)
        : null;
      const attemptDeadline =
        durationMs > 0 && attemptStart
          ? new Date(attemptStart.getTime() + durationMs)
          : null;
      const deadlines = [contestEnd, attemptDeadline].filter(
        (value) => value instanceof Date && !Number.isNaN(value.getTime()),
      );
      if (
        deadlines.length > 0 &&
        now >= new Date(Math.min(...deadlines.map((value) => value.getTime())))
      ) {
        return { success: false, message: "Live test deadline has passed" };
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

      // Get correct answers
      const questions = await client.query(
        `SELECT q.id, q.options, q.correct_option, q.marks, q.negative_marks
         FROM test_questions tq
         JOIN questions q ON q.id = tq.question_id
         WHERE tq.test_id = $1
         ORDER BY tq.order_index, q.id`,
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

        // If rawAnswer is a string matching one of the options text, map to index
        let resolvedSelected = rawAnswer;
        let parsedOptions = question.options;
        if (typeof parsedOptions === "string") {
          try {
            parsedOptions = JSON.parse(parsedOptions);
          } catch {
            parsedOptions = [];
          }
        }
        if (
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

        const scored = scoreMcqAnswer({
          selectedOption: resolvedSelected,
          correctOption: question.correct_option,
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
          `SELECT q.id, q.question_text, q.options, q.correct_option,
                  q.question_type, q.marks, q.negative_marks
           FROM test_questions tq
           JOIN questions q ON q.id = tq.question_id
           WHERE tq.test_id = $1
           ORDER BY tq.question_number, q.id`,
          [targetTestId],
        );
        questions = questionRows.rows.map((q) => {
          const userAnswer = answers[q.id] ?? answers[String(q.id)];
          const scored = scoreMcqAnswer({
            selectedOption: userAnswer,
            correctOption: q.correct_option,
            positive: 1,
            negative: 0,
          });
          let options = q.options;
          if (typeof options === "string") {
            try {
              options = JSON.parse(options);
            } catch {
              options = [];
            }
          }
          return {
            id: q.id,
            questionText: q.question_text,
            options: Array.isArray(options) ? options : [],
            correctOption: q.correct_option,
            questionType: q.question_type,
            marks: Number(q.marks || 0),
            negativeMarks: Number(q.negative_marks || 0),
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
