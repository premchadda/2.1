import express from "express";
import {
  pool,
  dbHelpers,
  withTransaction,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect } from "../../middleware/auth.middleware.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { getIO } from "../../infrastructure/websocket/websocketManager.js";
import {
  findEntityByIdentifier,
  getInternalId,
} from "../../shared/utils/identifier-utils.js";
import {
  buildPublicIdLookup,
  getPublicResponseId,
  mapLookupId,
} from "../../shared/utils/public-id-response.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import {
  ingestProctoringTelemetry,
  getAttemptProctoringReport,
} from "../../services/core/proctoringService.js";
import {
  createHandoffSession,
  claimHandoffSession,
  getHandoffStatus,
  revokeHandoff,
  isSourceSessionEvicted,
} from "../../services/core/sessionHandoffService.js";
import { processSyncReplay } from "../../services/core/syncReplayService.js";
import attemptControllerRouter from "./attempt.controller.js";
import { isAdaptiveAttempt } from "./attemptMode.js";
import {
  MAX_CUMULATIVE_PAUSE_SECONDS,
  computeServerRemainingTime,
  computeAttemptResumeTiming,
} from "./attemptResumeTiming.js";
import logger from "../../infrastructure/logger/logger.js";
import {
  insertAttemptEventBatch,
  resolveAttemptEventQuestions,
} from "./attemptEventBatch.js";

const router = express.Router();

const adaptiveAttemptBody = {
  success: false,
  code: "ADAPTIVE_ATTEMPT",
  message: "Adaptive sessions must use the adaptive assessment endpoints",
};

const ATTEMPT_STATUS = {
  NOT_STARTED: "not_started",
  IN_PROGRESS: "in_progress",
  PAUSED: "paused",
  SUBMITTED: "submitted",
  COMPLETED: "completed",
  EXPIRED: "expired",
  ABANDONED: "abandoned",
  REVOKED: "revoked",
};

const CLOSED_ATTEMPT_STATUSES = [
  ATTEMPT_STATUS.SUBMITTED,
  ATTEMPT_STATUS.COMPLETED,
  ATTEMPT_STATUS.REVOKED,
  ATTEMPT_STATUS.EXPIRED,
  ATTEMPT_STATUS.ABANDONED,
];

const normalizeStatus = (status) => String(status || "").toLowerCase();

const parseMetadata = (rawMeta) => {
  if (rawMeta && typeof rawMeta === "object" && !Array.isArray(rawMeta)) {
    return rawMeta;
  }
  if (typeof rawMeta === "string") {
    try {
      const parsed = JSON.parse(rawMeta);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      return {};
    }
  }
  return {};
};

const EVENT_TYPES = {
  START: "start",
  PAUSE: "pause",
  RESUME: "resume",
  QUESTION_CHANGE: "question_change",
  ANSWER_SELECT: "answer_select",
  SAVE_PROGRESS: "save_progress",
  SUBMIT: "submit",
  TAB_SWITCH: "tab_switch",
  WINDOW_BLUR: "window_blur",
  WINDOW_FOCUS: "window_focus",
  REFRESH: "refresh",
  INACTIVITY: "inactivity",
  VISIBILITY_HIDDEN: "visibility_hidden",
  VISIBILITY_VISIBLE: "visibility_visible",
  FULLSCREEN_ENTER: "fullscreen_enter",
  FULLSCREEN_EXIT: "fullscreen_exit",
  COPY: "copy",
  CUT: "cut",
  PASTE: "paste",
  CONTEXT_MENU: "context_menu",
  ONLINE: "online",
  OFFLINE: "offline",
  STOP: "stop",
  DEVTOOLS_OPEN: "devtools_open",
};

const findAttemptByIdentifier = (attemptId) =>
  findEntityByIdentifier(dbHelpers, "attempts", attemptId);

// PERF: lastActivityAt/heartbeat writes are only used for coarse liveness
// tracking (session cleaners poll at 60s intervals), so writing on every
// event/heartbeat is redundant. Throttle to one write per attempt per window.
const ACTIVITY_WRITE_THROTTLE_MS = 30_000;
const lastActivityWrites = new Map();

const shouldWriteActivity = (attemptId) => {
  const now = Date.now();
  const last = lastActivityWrites.get(attemptId) || 0;
  if (now - last < ACTIVITY_WRITE_THROTTLE_MS) return false;
  lastActivityWrites.set(attemptId, now);
  return true;
};

// Periodic cleanup so the throttle map cannot grow unbounded across attempts
let lastThrottleSweep = Date.now();
const sweepThrottleMap = () => {
  const now = Date.now();
  if (now - lastThrottleSweep < 10 * 60_000) return false;
  lastThrottleSweep = now;
  for (const [id, ts] of lastActivityWrites) {
    if (now - ts > 60 * 60_000) lastActivityWrites.delete(id);
  }
  return true;
};
// Exported stopper so gracefulShutdown can clear the interval on teardown
// (the handle is unref'd so it never blocks process.exit in tests).
const throttleSweepInterval = setInterval(sweepThrottleMap, 10 * 60_000);
throttleSweepInterval.unref?.();
export const stopAttemptSweep = () => {
  clearInterval(throttleSweepInterval);
};

const findQuestionByIdentifier = (questionId) =>
  findEntityByIdentifier(dbHelpers, "questions", questionId);

// Helper to log attempt event
async function logAttemptEvent(
  attemptId,
  eventType,
  questionId = null,
  eventData = {},
) {
  try {
    let resolvedQuestionId = null;
    if (questionId !== null && questionId !== undefined && questionId !== "") {
      const map = await resolveAttemptEventQuestions(pool, attemptId, [
        questionId,
      ]);
      resolvedQuestionId = map.get(String(questionId).trim()) ?? null;
    }

    await dbHelpers.insertOne("attemptEvents", {
      attemptId,
      eventType,
      questionId: resolvedQuestionId,
      eventData: JSON.stringify(eventData || {}),
      eventTimestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error("[Attempt Events] Failed to log event:", error.message);
  }
}

// Server-side timer guard (anti-tamper): the client must not be able to
// increase the remaining test time. The attempt row stores the test duration
// (in minutes, copied from tests.duration at start), so the client value is
// clamped to [0, duration * 60]; a value that would increase remaining time
// over the previously stored value is rejected (non-monotonic guard).
// Returns undefined when the client sent no value (field skipped on update),
// the sanitized value, or null when the client value must be rejected.
const sanitizeRemainingTime = (clientValue, attempt) => {
  if (clientValue === undefined || clientValue === null) return undefined;
  const parsed = Number(clientValue);
  if (!Number.isFinite(parsed)) return null;
  const durationSeconds = (Number(attempt.duration) || 60) * 60;
  const clamped = Math.min(Math.max(parsed, 0), durationSeconds);
  const stored = attempt.remaining_time_seconds ?? attempt.remainingTimeSeconds;
  if (
    stored !== null &&
    stored !== undefined &&
    Number.isFinite(Number(stored)) &&
    clamped > Number(stored)
  ) {
    return null;
  }
  return clamped;
};

const normalizeAttemptAnswers = async (answers) => {
  if (!Array.isArray(answers)) {
    return [];
  }

  const cache = new Map();

  return Promise.all(
    answers.map(async (entry) => {
      if (!entry || typeof entry !== "object") {
        return entry;
      }

      const rawQuestionId = entry.questionId;
      if (rawQuestionId === undefined || rawQuestionId === null) {
        return entry;
      }

      const cacheKey = String(rawQuestionId);
      if (!cache.has(cacheKey)) {
        cache.set(cacheKey, findQuestionByIdentifier(rawQuestionId));
      }

      const question = await cache.get(cacheKey);
      return {
        ...entry,
        questionId: getInternalId(question) ?? rawQuestionId,
      };
    }),
  );
};

const normalizeQuestionTimers = async (questionTimers) => {
  if (!Array.isArray(questionTimers)) {
    return [];
  }

  const cache = new Map();

  return Promise.all(
    questionTimers.map(async (entry) => {
      if (!entry || typeof entry !== "object") {
        return entry;
      }

      const rawQuestionId = entry.questionId;
      if (rawQuestionId === undefined || rawQuestionId === null) {
        return entry;
      }

      const cacheKey = String(rawQuestionId);
      if (!cache.has(cacheKey)) {
        cache.set(cacheKey, findQuestionByIdentifier(rawQuestionId));
      }

      const question = await cache.get(cacheKey);
      return {
        ...entry,
        questionId: getInternalId(question) ?? rawQuestionId,
      };
    }),
  );
};

// @route   POST /api/attempt/start
// @desc    Start a new test attempt
// @access  Private
// @removed Deprecated — superseded by POST /api/tests/:testId/start in test.routes.js.
//          That canonical handler enforces attempt limits, Pro gating, and publishes
//          the `test_started` event. The old handler below used a find-then-insert
//          pattern with no DB uniqueness guard, so two concurrent POSTs could create
//          two active attempts for the same test. Clients must use the canonical path.
//          Kept as an explicit 410 to surface the deprecation in logs rather than a
//          silent 404 that looks like a routing bug.
router.post("/start", protect, (req, res) => {
  res.status(410).json({
    success: false,
    code: "ENDPOINT_DEPRECATED",
    message:
      "POST /api/attempt/start is deprecated. Use POST /api/tests/:testId/start instead.",
  });
});

// @route   POST /api/attempt/pause
// @desc    Pause an active test attempt
// @access  Private
router.post("/pause", protect, async (req, res) => {
  try {
    const { attemptId, remainingTime, currentQuestionIndex, questionTimers } =
      req.body;
    const userId = req.user.id;

    if (!attemptId) {
      return res
        .status(400)
        .json({ success: false, message: "Attempt ID is required" });
    }

    // Resolve identifier before acquiring the row lock.
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const internalAttemptId = getInternalId(attempt);

    if (
      String(attempt.userId) !== String(userId) &&
      req.user.role !== "admin"
    ) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    // Lookup test metadata & normalize question timers before holding FOR UPDATE lock.
    const testId = attempt.testId || attempt.test_id;
    let test = null;
    if (testId) {
      test = await dbHelpers.findById("tests", testId);
    }
    const normalizedQuestionTimers =
      await normalizeQuestionTimers(questionTimers);

    const outcome = await withTransaction(async (client) => {
      const { rows: lockedRows } = await client.query(
        "SELECT * FROM attempts WHERE id = $1 FOR UPDATE",
        [internalAttemptId],
      );
      const locked = lockedRows[0];
      if (!locked) {
        return {
          status: 404,
          body: { success: false, message: "Attempt not found" },
        };
      }

      const lockedUserId = locked.user_id ?? locked.userId;
      if (
        String(lockedUserId) !== String(userId) &&
        req.user.role !== "admin"
      ) {
        return {
          status: 403,
          body: { success: false, message: "Not authorized" },
        };
      }

      if (isAdaptiveAttempt(locked)) {
        return { status: 409, body: adaptiveAttemptBody };
      }

      // Closed attempts reject pause: only live attempts can transition state.
      const pauseStatus = normalizeStatus(locked.status);
      if (
        locked.is_completed ||
        locked.isCompleted ||
        CLOSED_ATTEMPT_STATUSES.includes(pauseStatus)
      ) {
        return {
          status: 409,
          body: {
            success: false,
            code: "ATTEMPT_CLOSED",
            message: "Attempt is no longer active and cannot be paused",
          },
        };
      }

      // Disallow pausing if the attempt belongs to a live competitive test series
      const isLiveAttempt = Boolean(locked.is_live || locked.isLive);
      const isLiveTest = Boolean(
        isLiveAttempt ||
        test?.isLive ||
        test?.is_live ||
        test?.category === "live" ||
        test?.category === "live_mock" ||
        test?.type === "live" ||
        test?.testType === "live" ||
        test?.test_type === "live",
      );
      if (isLiveTest) {
        return {
          status: 400,
          body: {
            success: false,
            code: "LIVE_TEST_PAUSE_DISALLOWED",
            message: "Pausing is not allowed during live competitive tests.",
          },
        };
      }

      // Cumulative pause duration guard: enforce a maximum cumulative pause duration (15 min)
      const existingMeta = parseMetadata(locked.metadata);
      let cumulativePauseDuration = 0;
      if (
        existingMeta.cumulativePauseDuration !== undefined &&
        existingMeta.cumulativePauseDuration !== null &&
        Number.isFinite(Number(existingMeta.cumulativePauseDuration))
      ) {
        cumulativePauseDuration = Math.max(
          0,
          Number(existingMeta.cumulativePauseDuration),
        );
      } else if (
        existingMeta.pausedSeconds !== undefined &&
        existingMeta.pausedSeconds !== null &&
        Number.isFinite(Number(existingMeta.pausedSeconds))
      ) {
        cumulativePauseDuration = Math.max(
          0,
          Number(existingMeta.pausedSeconds),
        );
      } else {
        try {
          await client.query("SAVEPOINT pause_events_sp");
          const pauseEventsRes = await client.query(
            `SELECT COALESCE(SUM((event_data::jsonb->>'pauseDuration')::numeric), 0) AS total_pause
             FROM attempt_events
             WHERE attempt_id = $1 AND event_type = 'resume'`,
            [internalAttemptId],
          );
          await client.query("RELEASE SAVEPOINT pause_events_sp");
          cumulativePauseDuration = Math.max(
            0,
            Number(pauseEventsRes.rows[0]?.total_pause || 0),
          );
        } catch {
          await client
            .query("ROLLBACK TO SAVEPOINT pause_events_sp")
            .catch(() => {});
          cumulativePauseDuration = 0;
        }
      }

      if (cumulativePauseDuration >= MAX_CUMULATIVE_PAUSE_SECONDS) {
        return {
          status: 400,
          body: {
            success: false,
            code: "MAX_PAUSE_LIMIT_EXCEEDED",
            message: `Maximum cumulative pause duration of ${Math.round(MAX_CUMULATIVE_PAUSE_SECONDS / 60)} minutes has been reached for this attempt.`,
          },
        };
      }

      // Compute remaining time server-side from startedAt, duration, and pausedSeconds.
      const existingPausedAt = locked.paused_at ?? locked.pausedAt;
      const alreadyPaused =
        pauseStatus === ATTEMPT_STATUS.PAUSED && Boolean(existingPausedAt);
      const parsedPausedAtMs = alreadyPaused
        ? new Date(existingPausedAt).getTime()
        : Date.now();
      const safeRefMs = Number.isFinite(parsedPausedAtMs)
        ? parsedPausedAtMs
        : Date.now();
      const pausedAtTime = new Date(safeRefMs).toISOString();
      const clampedCumulativePause = Math.min(
        MAX_CUMULATIVE_PAUSE_SECONDS,
        cumulativePauseDuration,
      );
      const nextMeta = {
        ...existingMeta,
        cumulativePauseDuration: clampedCumulativePause,
        pausedSeconds: clampedCumulativePause,
      };
      const serverRemainingTime = computeServerRemainingTime(
        locked,
        nextMeta,
        safeRefMs,
      );

      const { rows: updatedRows } = await client.query(
        `UPDATE attempts
           SET status = $1,
               paused_at = $2,
               remaining_time_seconds = COALESCE($3, remaining_time_seconds),
               last_activity_at = NOW(),
               metadata = $4::jsonb
         WHERE id = $5
         RETURNING *`,
        [
          ATTEMPT_STATUS.PAUSED,
          pausedAtTime,
          serverRemainingTime,
          JSON.stringify(nextMeta),
          internalAttemptId,
        ],
      );

      // Dedupe question timers by questionId so multi-row ON CONFLICT never touches a row twice.
      if (normalizedQuestionTimers.length > 0) {
        const deduped = new Map();
        for (const qt of normalizedQuestionTimers) {
          if (!qt || qt.questionId === undefined || qt.questionId === null) {
            continue;
          }
          const key = String(qt.questionId);
          const timeSpent = Math.max(0, Number(qt.timeSpent) || 0);
          const visits = Math.max(1, Number(qt.visits) || 1);
          const prev = deduped.get(key);
          if (prev) {
            prev.timeSpent = Math.max(prev.timeSpent, timeSpent);
            prev.visits = Math.max(prev.visits, visits);
          } else {
            deduped.set(key, {
              questionId: qt.questionId,
              timeSpent,
              visits,
            });
          }
        }

        if (deduped.size > 0) {
          const values = [];
          const params = [];
          let i = 1;
          for (const qt of deduped.values()) {
            values.push(`($${i++}, $${i++}, $${i++}, $${i++}, NOW())`);
            params.push(
              internalAttemptId,
              qt.questionId,
              qt.timeSpent,
              qt.visits,
            );
          }
          await client.query(
            `INSERT INTO question_attempts (attempt_id, question_id, time_spent_seconds, visits_count, last_viewed_at)
             VALUES ${values.join(", ")}
             ON CONFLICT (attempt_id, question_id) DO UPDATE SET
               time_spent_seconds = GREATEST(question_attempts.time_spent_seconds, EXCLUDED.time_spent_seconds),
               visits_count = GREATEST(question_attempts.visits_count, EXCLUDED.visits_count),
               last_viewed_at = NOW()`,
            params,
          );
        }
      }

      return {
        status: 200,
        updated: updatedRows[0],
        serverRemainingTime,
        pausedAtTime,
      };
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json(outcome.body);
    }

    // Log pause event (best-effort, outside transaction)
    await logAttemptEvent(internalAttemptId, EVENT_TYPES.PAUSE, null, {
      remainingTime: outcome.serverRemainingTime ?? remainingTime,
      currentQuestionIndex,
    });

    Promise.allSettled([
      invalidateResponseCache("user-attempts"),
      invalidateResponseCache("user-incomplete-attempts"),
    ]).catch(() => {});

    res.json({
      success: true,
      data: {
        attemptId: getPublicResponseId(
          dbHelpers,
          "attempts",
          outcome.updated,
          outcome.updated.id,
        ),
        status: ATTEMPT_STATUS.PAUSED,
        pausedAt: outcome.updated.paused_at ?? outcome.updated.pausedAt,
        remainingTime: outcome.serverRemainingTime,
      },
    });
  } catch (error) {
    logger.error("[Attempt Pause] Error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/attempt/resume
// @desc    Resume a paused test attempt
// @access  Private
router.post("/resume", protect, async (req, res) => {
  try {
    const { attemptId } = req.body;
    const userId = req.user.id;

    if (!attemptId) {
      return res
        .status(400)
        .json({ success: false, message: "Attempt ID is required" });
    }

    // Resolve identifier before acquiring the row lock.
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const internalAttemptId = getInternalId(attempt);

    if (
      String(attempt.userId) !== String(userId) &&
      req.user.role !== "admin"
    ) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    const outcome = await withTransaction(async (client) => {
      const { rows: lockedRows } = await client.query(
        "SELECT * FROM attempts WHERE id = $1 FOR UPDATE",
        [internalAttemptId],
      );
      const locked = lockedRows[0];
      if (!locked) {
        return {
          status: 404,
          body: { success: false, message: "Attempt not found" },
        };
      }

      const lockedUserId = locked.user_id ?? locked.userId;
      if (
        String(lockedUserId) !== String(userId) &&
        req.user.role !== "admin"
      ) {
        return {
          status: 403,
          body: { success: false, message: "Not authorized" },
        };
      }

      if (isAdaptiveAttempt(locked)) {
        return { status: 409, body: adaptiveAttemptBody };
      }

      const currentStatus = normalizeStatus(locked.status);
      if (
        locked.is_completed ||
        locked.isCompleted ||
        (currentStatus !== ATTEMPT_STATUS.PAUSED &&
          currentStatus !== ATTEMPT_STATUS.IN_PROGRESS)
      ) {
        return {
          status: 400,
          body: {
            success: false,
            message: `Attempt cannot be resumed (status: ${locked.status})`,
          },
        };
      }

      const existingMeta = parseMetadata(locked.metadata);
      // Evaluate wall time and the remaining pause budget at one instant.
      // A paused attempt only gets credit up to the cumulative limit; any
      // time spent paused beyond that budget consumes normal exam time.
      const { nextMeta, pauseDuration, remainingTime, serverNow } =
        computeAttemptResumeTiming(locked, existingMeta);

      const { rows: updatedRows } = await client.query(
        `UPDATE attempts
           SET status = $1,
               paused_at = NULL,
               resumed_at = CASE WHEN status = $2 THEN NOW() ELSE resumed_at END,
               last_activity_at = NOW(),
               metadata = $3::jsonb,
               remaining_time_seconds = COALESCE($4, remaining_time_seconds)
         WHERE id = $5
         RETURNING *`,
        [
          ATTEMPT_STATUS.IN_PROGRESS,
          ATTEMPT_STATUS.PAUSED,
          JSON.stringify(nextMeta),
          remainingTime,
          internalAttemptId,
        ],
      );
      return {
        status: 200,
        updated: updatedRows[0],
        pauseDuration,
        remainingTime,
        serverNow,
      };
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json(outcome.body);
    }

    const { updated, pauseDuration, remainingTime, serverNow } = outcome;

    // Get question attempts for this attempt
    const questionAttempts = await dbHelpers.find("questionAttempts", {
      attemptId: internalAttemptId,
    });
    const questionIdLookup = await buildPublicIdLookup(
      dbHelpers,
      "questions",
      questionAttempts.map((entry) => entry.questionId),
    );
    const serializedQuestionAttempts = questionAttempts.map((entry) => ({
      ...entry,
      questionId: mapLookupId(
        entry.questionId,
        questionIdLookup,
        entry.questionId,
      ),
    }));
    // Log resume event
    await logAttemptEvent(internalAttemptId, EVENT_TYPES.RESUME, null, {
      pauseDuration,
      questionCount: questionAttempts.length,
    });

    Promise.allSettled([
      invalidateResponseCache("user-attempts"),
      invalidateResponseCache("user-incomplete-attempts"),
    ]).catch(() => {});

    res.json({
      success: true,
      data: {
        attemptId: getPublicResponseId(
          dbHelpers,
          "attempts",
          updated,
          updated.id,
        ),
        status: ATTEMPT_STATUS.IN_PROGRESS,
        remainingTime,
        serverNow,
        questionAttempts: serializedQuestionAttempts,
      },
    });
  } catch (error) {
    logger.error("[Attempt Resume] Error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/attempt/save-progress
// @desc    Save attempt progress (auto-save or manual)
// @access  Private
router.post("/save-progress", protect, async (req, res) => {
  try {
    const {
      attemptId,
      answers,
      remainingTime,
      currentQuestionIndex,
      questionTimers,
      markedForReview,
    } = req.body;
    const userId = req.user.id;

    if (!attemptId) {
      return res
        .status(400)
        .json({ success: false, message: "Attempt ID is required" });
    }

    // Verify ownership
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const internalAttemptId = getInternalId(attempt);

    if (
      String(attempt.userId) !== String(userId) &&
      req.user.role !== "admin"
    ) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    if (isAdaptiveAttempt(attempt)) {
      return res.status(409).json(adaptiveAttemptBody);
    }

    // Validate client-provided remaining time (anti-tamper): reject values
    // that would increase the remaining time or exceed the test duration.
    const safeRemainingTime = sanitizeRemainingTime(remainingTime, attempt);
    if (safeRemainingTime === null) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid remaining time value" });
    }

    // Closed attempts reject writes: post-revoke/submit autosaves must not
    // silently resurrect activity timestamps on a terminal row.
    const saveStatus = String(attempt.status || "").toLowerCase();
    if (
      attempt.isCompleted ||
      attempt.is_completed ||
      ["submitted", "completed", "revoked", "expired", "abandoned"].includes(
        saveStatus,
      )
    ) {
      return res.status(409).json({
        success: false,
        code: "ATTEMPT_CLOSED",
        message: "Attempt is no longer active and cannot be modified",
      });
    }

    // Resolve client question identifiers before acquiring the row lock.
    const normalizedAnswers = await normalizeAttemptAnswers(answers);
    const normalizedQuestionTimers =
      await normalizeQuestionTimers(questionTimers);

    const updated = await dbHelpers.withTransaction(async (client) => {
      const { rows } = await client.query(
        "SELECT id, user_id, metadata, status, is_completed, duration, remaining_time_seconds, total_time_spent, last_activity_at FROM attempts WHERE id = $1 FOR UPDATE",
        [internalAttemptId],
      );
      const locked = rows[0];
      if (!locked)
        throw Object.assign(new Error("Attempt not found"), {
          statusCode: 404,
        });
      if (
        String(locked.user_id) !== String(userId) &&
        req.user.role !== "admin"
      ) {
        throw Object.assign(new Error("Not authorized"), { statusCode: 403 });
      }
      if (isAdaptiveAttempt(locked)) {
        throw Object.assign(new Error(adaptiveAttemptBody.message), {
          statusCode: 409,
          code: adaptiveAttemptBody.code,
        });
      }
      if (
        locked.is_completed ||
        CLOSED_ATTEMPT_STATUSES.includes(normalizeStatus(locked.status))
      ) {
        throw Object.assign(
          new Error("Attempt is no longer active and cannot be modified"),
          { statusCode: 409, code: "ATTEMPT_CLOSED" },
        );
      }
      // A concurrent save or pause may have changed the timer after the
      // initial read. Validate and account for elapsed time from this locked
      // row, never from a stale snapshot.
      const lockedRemaining = sanitizeRemainingTime(remainingTime, locked);
      if (lockedRemaining === null) {
        throw Object.assign(new Error("Invalid remaining time value"), {
          statusCode: 400,
        });
      }
      const now = new Date();
      const activityMs = new Date(locked.last_activity_at ?? 0).getTime();
      const elapsed =
        normalizeStatus(locked.status) !== ATTEMPT_STATUS.PAUSED &&
        locked.last_activity_at && Number.isFinite(activityMs)
          ? Math.max(0, Math.floor((now.getTime() - activityMs) / 1000))
          : 0;
      const updateData = {
        answers: JSON.stringify(normalizedAnswers),
        ...(lockedRemaining !== undefined
          ? { remainingTimeSeconds: lockedRemaining }
          : {}),
        totalTimeSpent: Number(locked.total_time_spent ?? 0) + elapsed,
        markedForReview: JSON.stringify(markedForReview || []),
        lastActivityAt: now.toISOString(),
      };
      const updated = await dbHelpers.updateById(
        "attempts",
        internalAttemptId,
        updateData,
        client,
      );

      // Save question-level time tracking
      if (normalizedQuestionTimers.length > 0) {
        // PERF: fetch all existing rows once (was an N+1 find loop), then
        // apply increments in JS and write everything in a single upsert.
        const existingRes = await client.query(
          "SELECT id, question_id, time_spent_seconds, visits_count FROM question_attempts WHERE attempt_id = $1",
          [internalAttemptId],
        );
        const existingMap = new Map(
          existingRes.rows.map((r) => [String(r.question_id), r]),
        );

        // Deduplicate by questionId (last entry wins, summing deltas) so PostgreSQL
        // never throws 21000 ("ON CONFLICT DO UPDATE cannot affect row a second time").
        const dedupedTimers = new Map();
        for (const qt of normalizedQuestionTimers) {
          const k = String(qt.questionId);
          const prev = dedupedTimers.get(k);
          if (prev) {
            dedupedTimers.set(k, {
              ...prev,
              ...qt,
              timeSpentDelta:
                Number(prev.timeSpentDelta || 0) +
                Number(qt.timeSpentDelta || 0),
              newVisit: Boolean(prev.newVisit || qt.newVisit),
            });
          } else {
            dedupedTimers.set(k, qt);
          }
        }

        const values = [];
        const params = [];
        let i = 1;
        for (const qt of dedupedTimers.values()) {
          const ex = existingMap.get(String(qt.questionId));
          const existingTimeSpent = Number(
            ex?.time_spent_seconds ?? ex?.timeSpentSeconds ?? 0,
          );
          const existingVisits = Number(
            ex?.visits_count ?? ex?.visitsCount ?? 0,
          );
          const timeSpent = ex
            ? existingTimeSpent + Number(qt.timeSpentDelta || 0)
            : Number(qt.timeSpent || 0);
          const visits = ex
            ? existingVisits + (qt.newVisit ? 1 : 0)
            : Number(qt.visits || 1);
          values.push(
            `($${i++}, $${i++}, $${i++}, $${i++}, $${i++}, $${i++}, NOW())`,
          );
          params.push(
            internalAttemptId,
            qt.questionId,
            qt.selectedOption ?? null,
            qt.isMarked || false,
            timeSpent,
            visits,
          );
        }
        await client.query(
          `INSERT INTO question_attempts (attempt_id, question_id, selected_option, is_marked_for_review, time_spent_seconds, visits_count, last_viewed_at)
           VALUES ${values.join(", ")}
           ON CONFLICT (attempt_id, question_id) DO UPDATE SET
             selected_option = EXCLUDED.selected_option,
             is_marked_for_review = EXCLUDED.is_marked_for_review,
             time_spent_seconds = EXCLUDED.time_spent_seconds,
             visits_count = EXCLUDED.visits_count,
             last_viewed_at = EXCLUDED.last_viewed_at`,
          params,
        );
      }

      return updated;
    });

    // Log save event (less verbose)
    await logAttemptEvent(internalAttemptId, EVENT_TYPES.SAVE_PROGRESS, null, {
      answersCount: answers?.length || 0,
      remainingTime,
      currentQuestionIndex,
    });

    Promise.allSettled([invalidateResponseCache("user-attempts")]).catch(
      () => {},
    );

    res.json({
      success: true,
      data: {
        attemptId: getPublicResponseId(
          dbHelpers,
          "attempts",
          updated,
          updated.id,
        ),
        savedAt: updated.lastActivityAt,
        remainingTime: updated.remainingTimeSeconds,
      },
    });
  } catch (error) {
    logger.error("[Attempt Save Progress] Error:", error);
    res.status(error.statusCode || 500).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/attempt/:attemptId/state
// @desc    Get current attempt state for restoration
// @access  Private
router.get("/:attemptId/state", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;
    const userId = req.user.id;

    // Verify ownership
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const internalAttemptId = getInternalId(attempt);

    if (
      String(attempt.userId) !== String(userId) &&
      req.user.role !== "admin"
    ) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    const stateStatus = normalizeStatus(attempt.status);
    if (
      attempt.isCompleted ||
      attempt.is_completed ||
      CLOSED_ATTEMPT_STATUSES.includes(stateStatus)
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Attempt already submitted" });
    }

    // Get question attempts
    const questionAttempts = await dbHelpers.find("questionAttempts", {
      attemptId: internalAttemptId,
    });
    const questionIdLookup = await buildPublicIdLookup(
      dbHelpers,
      "questions",
      questionAttempts.map((entry) => entry.questionId),
    );
    const serializedQuestionAttempts = questionAttempts.map((entry) => ({
      ...entry,
      questionId: mapLookupId(
        entry.questionId,
        questionIdLookup,
        entry.questionId,
      ),
    }));

    const serializedAnswers = questionAttempts.reduce((acc, entry) => {
      if (
        entry.selectedOption !== null &&
        entry.selectedOption !== undefined &&
        entry.selectedOption !== ""
      ) {
        const publicQuestionId = mapLookupId(
          entry.questionId,
          questionIdLookup,
          entry.questionId,
        );
        acc[publicQuestionId] = entry.selectedOption;
      }
      return acc;
    }, {});

    // Get test details
    const test = await dbHelpers.findById("tests", attempt.testId);

    // Get recent events for anti-cheat
    const recentEvents = await dbHelpers.find("attempt_events", {
      attemptId: internalAttemptId,
    });
    const suspiciousEvents = recentEvents.filter(
      (e) =>
        e.eventType === EVENT_TYPES.TAB_SWITCH ||
        e.eventType === EVENT_TYPES.WINDOW_BLUR,
    );

    res.json({
      success: true,
      data: {
        attemptId: getPublicResponseId(
          dbHelpers,
          "attempts",
          attempt,
          attempt.id,
        ),
        status: attempt.status,
        testId: getPublicResponseId(dbHelpers, "tests", test, attempt.testId),
        testTitle: test?.title,
        remainingTime: attempt.remainingTimeSeconds,
        totalTimeSpent: attempt.totalTimeSpent,
        answers: serializedAnswers,
        markedForReview: Array.isArray(attempt.markedForReview)
          ? attempt.markedForReview
          : typeof attempt.markedForReview === "string"
            ? (() => {
                try {
                  return JSON.parse(attempt.markedForReview);
                } catch {
                  return [];
                }
              })()
            : [],
        questionAttempts: serializedQuestionAttempts,
        startedAt: attempt.startTime,
        pausedAt: attempt.pausedAt,
        lastActivityAt: attempt.lastActivityAt,
        suspiciousActivity: suspiciousEvents.length > 5,
        tabSwitchCount: suspiciousEvents.length,
      },
    });
  } catch (error) {
    logger.error("[Attempt Get State] Error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/attempt/:attemptId/event
// @desc    Log an anti-cheat event
// @access  Private
router.post("/:attemptId/event", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;
    const { eventType, questionId, eventData } = req.body;

    const userId = req.user.id;

    // Verify ownership
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const internalAttemptId = getInternalId(attempt);

    if (String(attempt.userId) !== String(userId)) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    if (isAdaptiveAttempt(attempt)) {
      return res.status(409).json(adaptiveAttemptBody);
    }

    // Integrity states reject anti-cheat events: a revoked/expired attempt is
    // under administrative control, so further client events are meaningless
    // (submitted/completed still accept a post-submit flush).
    const eventStatus = String(attempt.status || "").toLowerCase();
    if (["revoked", "expired"].includes(eventStatus)) {
      return res.status(409).json({
        success: false,
        code: "ATTEMPT_CLOSED",
        message: "Attempt is closed and no longer accepts events",
      });
    }

    // Validate event type
    const validEvents = Object.values(EVENT_TYPES);
    if (!validEvents.includes(eventType)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid event type" });
    }

    // Log the event
    await logAttemptEvent(internalAttemptId, eventType, questionId, {
      ...eventData,
      ...(questionId != null ? { sourceQuestionId: questionId } : {}),
    });

    // Update last activity (throttled: autosave already touches this column)
    if (shouldWriteActivity(internalAttemptId)) {
      await dbHelpers.updateById("attempts", internalAttemptId, {
        lastActivityAt: new Date().toISOString(),
      });
    }

    res.json({ success: true });
  } catch (error) {
    logger.error("[Attempt Event] Error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Helper to calculate object nesting depth (P0 Hardening)
function getObjectDepth(obj) {
  if (obj === null || typeof obj !== "object") return 0;
  let depth = 0;
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      depth = Math.max(depth, getObjectDepth(obj[key]));
    }
  }
  return depth + 1;
}

// @route   POST /api/attempt/:attemptId/events
// @desc    Log a batch of anti-cheat/telemetry events
// @access  Private
router.post("/:attemptId/events", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;
    const { events } = req.body;
    const userId = req.user.id;

    // 1. Request string size validation (max 512KB)
    const payloadStr = JSON.stringify(req.body);
    if (payloadStr.length > 512 * 1024) {
      return res.status(400).json({
        success: false,
        message: "Payload too large. Maximum size is 512KB.",
      });
    }

    // 2. Request nesting depth validation (max 5)
    if (getObjectDepth(req.body) > 5) {
      return res.status(400).json({
        success: false,
        message: "Payload nested too deeply. Maximum JSON depth is 5.",
      });
    }

    if (!Array.isArray(events)) {
      return res.status(400).json({
        success: false,
        message: "Invalid events payload. Expected array.",
      });
    }

    if (events.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Payload too large. Maximum 100 events allowed per batch.",
      });
    }

    // 3. Event metadata validation
    for (const e of events) {
      if (e.metadata && JSON.stringify(e.metadata).length > 4096) {
        return res.status(400).json({
          success: false,
          message: "Event metadata size limit exceeded (maximum 4096 bytes).",
        });
      }
    }

    // Verify ownership
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const internalAttemptId = getInternalId(attempt);

    if (String(attempt.userId) !== String(userId)) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    if (isAdaptiveAttempt(attempt)) {
      return res.status(409).json(adaptiveAttemptBody);
    }

    // Revoked/expired attempts reject batched anti-cheat events (same rule as
    // the single-event endpoint); submitted/completed still accept a flush.
    const batchStatus = String(attempt.status || "").toLowerCase();
    if (["revoked", "expired"].includes(batchStatus)) {
      return res.status(409).json({
        success: false,
        code: "ATTEMPT_CLOSED",
        message: "Attempt is closed and no longer accepts events",
      });
    }

    const validEvents = Object.values(EVENT_TYPES);

    // Only valid events need identity resolution. Resolve the pinned aliases
    // in one bounded read; never issue a query per question.
    const validBatch = events.filter(
      (e) => e && validEvents.includes(e.eventType),
    );
    const qidMap = await resolveAttemptEventQuestions(
      pool,
      internalAttemptId,
      validBatch.map((e) => e.questionId),
    );

    const rows = validBatch.map((e) => {
      const sourceQuestionId = e.questionId ?? null;
      const mapped =
        sourceQuestionId != null
          ? (qidMap.get(String(sourceQuestionId).trim()) ?? null)
          : null;
      return {
        event_uuid: e.id || null,
        event_type: e.eventType,
        question_id: mapped,
        event_data: {
          ...(e.metadata || {}),
          ...(sourceQuestionId != null ? { sourceQuestionId } : {}),
          clientTime: e.clientTime,
          serverOffset: e.serverOffset,
          severity: e.severity,
          timeLeft: e.timeLeft,
          sessionId: req.user?.sessionId || e.sessionId || null,
          sdkVersion: e.sdkVersion || null,
          batchUuid: e.batchUuid || null,
        },
        event_timestamp: e.clientTime
          ? new Date(e.clientTime).toISOString()
          : new Date().toISOString(),
      };
    });

    // Batch insert using raw connection transaction
    let client;
    let shouldRevoke = false;
    let revokeReason = null;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      await insertAttemptEventBatch(client, internalAttemptId, rows);

      // Auto-revoke check INSIDE the transaction — atomic with the inserts so
      // two concurrent batches cannot each slip under the threshold and then
      // both pass. Window is a 5-minute sliding lookback so a user who tabbed
      // away 11 times across a 3-hour test is NOT revoked for old activity.
      // Violation types are restricted to the focus-loss signals that
      // genuinely indicate a candidate looking away from the test.
      const VIOLATION_WINDOW_MINUTES = 5;
      const VIOLATION_THRESHOLD = 10;
      const { rows: violationRows } = await client.query(
        `SELECT COUNT(*)::int AS count
         FROM attempt_events
         WHERE attempt_id = $1
           AND event_type IN ('window_blur', 'visibility_hidden')
           AND event_timestamp >= NOW() - ($2 * INTERVAL '1 minute')`,
        [internalAttemptId, VIOLATION_WINDOW_MINUTES],
      );
      const recentViolations = Number(violationRows[0]?.count || 0);
      if (recentViolations > VIOLATION_THRESHOLD) {
        shouldRevoke = true;
        revokeReason = `Auto-revoked: ${recentViolations} focus-loss violations in the last ${VIOLATION_WINDOW_MINUTES} minutes`;
        await client.query(
          `UPDATE attempts
             SET status = 'revoked',
                 is_completed = true,
                 submitted_at = NOW(),
                 flagged = true,
                 flag_reason = $2,
                 last_activity_at = NOW()
           WHERE id = $1 AND LOWER(COALESCE(status, '')) NOT IN ('revoked', 'submitted', 'completed', 'expired')`,
          [internalAttemptId, revokeReason],
        );
      }

      await client.query("COMMIT");
    } catch (dbErr) {
      await client?.query("ROLLBACK");
      throw dbErr;
    } finally {
      client?.release();
    }

    // Realtime notification (best-effort, outside tx)
    if (shouldRevoke) {
      logger.info(
        `🚫 [Anti-Cheat] Attempt ${internalAttemptId} auto-revoked: ${revokeReason}`,
      );
      try {
        const io = getIO();
        if (io) {
          io.to("admin:live-tests").emit("live_test:participant_left", {
            attemptId: internalAttemptId,
            userId: attempt?.userId ?? null,
            reason: "revoked",
            serverTime: new Date().toISOString(),
          });
        }
      } catch {
        /* realtime is non-fatal */
      }
    } else {
      // Update last activity only when we did not just revoke (the revoke
      // UPDATE already touched last_activity_at inside the transaction).
      // Throttled: autosave also updates this column every cycle.
      if (shouldWriteActivity(internalAttemptId)) {
        await dbHelpers.updateById("attempts", internalAttemptId, {
          lastActivityAt: new Date().toISOString(),
        });
      }
    }

    res.json({ success: true });
  } catch (error) {
    logger.error("[Attempt Batch Events] Error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/attempt/:attemptId/heartbeat
// @desc    Log attempt active heartbeat status
// @access  Private
router.post("/:attemptId/heartbeat", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;
    const userId = req.user.id;

    // Verify ownership
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const internalAttemptId = getInternalId(attempt);

    if (String(attempt.userId) !== String(userId)) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    if (isAdaptiveAttempt(attempt)) {
      return res.status(409).json(adaptiveAttemptBody);
    }

    const hbStatus = normalizeStatus(attempt.status);
    let attemptStatus = "active";
    if (
      attempt.isCompleted ||
      attempt.is_completed ||
      hbStatus === ATTEMPT_STATUS.COMPLETED ||
      hbStatus === ATTEMPT_STATUS.SUBMITTED
    ) {
      attemptStatus = "submitted";
    } else if (hbStatus === ATTEMPT_STATUS.PAUSED) {
      attemptStatus = "paused";
    } else if (hbStatus === ATTEMPT_STATUS.EXPIRED) {
      attemptStatus = "expired";
    } else if (hbStatus === ATTEMPT_STATUS.REVOKED) {
      attemptStatus = "revoked";
    } else if (hbStatus === ATTEMPT_STATUS.ABANDONED) {
      attemptStatus = "abandoned";
    }

    // Update last activity and heartbeat if attempt is still active
    // (throttled: the heartbeat fires every few seconds per client)
    if (attemptStatus === "active" && shouldWriteActivity(internalAttemptId)) {
      const nowIso = new Date().toISOString();
      await dbHelpers.updateById("attempts", internalAttemptId, {
        lastActivityAt: nowIso,
        last_activity_at: nowIso,
        lastHeartbeatAt: nowIso,
        last_heartbeat_at: nowIso,
        updated_at: nowIso,
      });
    }

    // Realtime admin presence: notify the live-test monitor room (best-effort)
    try {
      const io = getIO();
      if (io) {
        io.to("admin:live-tests").emit("live_test:presence", {
          attemptId: internalAttemptId,
          userId: attempt.userId,
          testId: attempt.testId ?? null,
          status: attemptStatus,
          serverTime: new Date().toISOString(),
        });
      }
    } catch {
      /* realtime is non-fatal */
    }

    res.json({
      success: true,
      serverTime: new Date().toISOString(),
      attemptStatus,
    });
  } catch (error) {
    logger.error("[Attempt Heartbeat] Error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/attempt/:attemptId/analytics
// @desc    Get question-level analytics for an attempt
// @access  Private
router.get("/:attemptId/analytics", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;
    const userId = req.user.id;

    // Get attempt details
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const internalAttemptId = getInternalId(attempt);

    // Ownership check — prevent IDOR: only the attempt owner (or an admin)
    // may read per-question analytics. Without this, any authenticated user
    // could enumerate attemptId values and read another user's time-spent /
    // visits / hardest-questions data.
    if (
      String(attempt.userId) !== String(userId) &&
      req.user.role !== "admin"
    ) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    // Get question attempts
    const questionAttempts = await dbHelpers.find("questionAttempts", {
      attemptId: internalAttemptId,
    });
    const questionIdLookup = await buildPublicIdLookup(
      dbHelpers,
      "questions",
      questionAttempts.map((entry) => entry.questionId),
    );
    const serializedQuestionAttempts = questionAttempts.map((entry) => ({
      ...entry,
      questionId: mapLookupId(
        entry.questionId,
        questionIdLookup,
        entry.questionId,
      ),
    }));

    // Calculate analytics
    const totalTime = questionAttempts.reduce(
      (sum, qa) => sum + (qa.timeSpentSeconds || 0),
      0,
    );
    const avgTime =
      questionAttempts.length > 0 ? totalTime / questionAttempts.length : 0;
    const maxTime = Math.max(
      ...questionAttempts.map((qa) => qa.timeSpentSeconds || 0),
      0,
    );
    const minTime = Math.min(
      ...questionAttempts.map((qa) => qa.timeSpentSeconds || 0),
      0,
    );

    // Sort by time spent
    const sortedByTime = [...questionAttempts].sort(
      (a, b) => (b.timeSpentSeconds || 0) - (a.timeSpentSeconds || 0),
    );

    res.json({
      success: true,
      data: {
        totalQuestions: questionAttempts.length,
        totalTimeSpent: totalTime,
        averageTimePerQuestion: Math.round(avgTime),
        maxTimeOnQuestion: maxTime,
        minTimeOnQuestion: minTime,
        hardestQuestions: sortedByTime.slice(0, 5).map((qa) => ({
          questionId: mapLookupId(
            qa.questionId,
            questionIdLookup,
            qa.questionId,
          ),
          timeSpent: qa.timeSpentSeconds,
          visits: qa.visitsCount,
        })),
        questionAttempts: serializedQuestionAttempts,
      },
    });
  } catch (error) {
    logger.error("[Attempt Analytics] Error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/attempt/:attemptId/proctoring
// @desc    Record proctoring telemetry events and calculate live integrity risk
// @access  Protected
router.post("/:attemptId/proctoring", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;
    const { events = [] } = req.body;

    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    if (
      String(attempt.userId) !== String(req.user.id) &&
      req.user?.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access to attempt telemetry",
      });
    }

    if (isAdaptiveAttempt(attempt)) {
      return res.status(409).json(adaptiveAttemptBody);
    }

    const internalId = getInternalId(attempt) || attemptId;
    const report = await ingestProctoringTelemetry(
      internalId,
      req.user.id,
      events,
      dbHelpers,
    );

    res.json({
      success: true,
      data: report,
    });
  } catch (error) {
    logger.error("[Proctoring Telemetry] Ingest error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/attempt/:attemptId/proctoring
// @desc    Get proctoring risk assessment report and suspicious incidents
// @access  Protected
router.get("/:attemptId/proctoring", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;

    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    if (
      String(attempt.userId) !== String(req.user.id) &&
      req.user?.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access to attempt proctoring",
      });
    }

    const internalId = getInternalId(attempt) || attemptId;
    const report = await getAttemptProctoringReport(internalId, dbHelpers);

    res.json({
      success: true,
      data: report,
    });
  } catch (error) {
    logger.error("[Proctoring Telemetry] Report error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/attempt/handoff/claim
// @desc    Claim an active test session on a companion device
// @access  Private
router.post("/handoff/claim", protect, async (req, res) => {
  try {
    const result = await claimHandoffSession(req.user.id, {
      ...(req.body || {}),
      targetSessionId: req.user?.sessionId,
    });
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/attempt/handoff/:handoffToken/status
// @desc    Check status of a handoff token
// @access  Private
router.get("/handoff/:handoffToken/status", protect, async (req, res) => {
  try {
    const result = getHandoffStatus(req.params.handoffToken, req.user.id);
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(error.statusCode || 400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/attempt/:attemptId/handoff/create
// @desc    Initiate cross-device session handoff
// @access  Private
router.post("/:attemptId/handoff/create", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }
    if (
      String(attempt.userId) !== String(req.user.id) &&
      req.user?.role !== "admin"
    ) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized access to attempt handoff",
      });
    }
    if (isAdaptiveAttempt(attempt)) {
      return res.status(409).json(adaptiveAttemptBody);
    }
    const attemptStatus = String(attempt.status || "").toLowerCase();
    if (
      attempt.isCompleted === true ||
      attempt.is_completed === true ||
      ["submitted", "completed", "revoked", "expired", "abandoned"].includes(
        attemptStatus,
      )
    ) {
      return res.status(409).json({
        success: false,
        code: "ATTEMPT_CLOSED",
        message: "Cannot create handoff for a closed attempt",
      });
    }

    const internalId = getInternalId(attempt) || attemptId;
    const { state, options } = req.body || {};
    const result = await createHandoffSession(req.user.id, internalId, state, {
      ...(options || {}),
      sourceSessionId: req.user?.sessionId,
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    logger.error("[Session Handoff] Create error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   DELETE /api/attempt/handoff/:handoffToken
// @desc    Revoke a pending handoff session
// @access  Private
router.delete("/handoff/:handoffToken", protect, async (req, res) => {
  try {
    const revoked = revokeHandoff(req.user.id, req.params.handoffToken);
    res.json({ success: true, revoked });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/attempt/:attemptId/sync-replay
// @desc    Replay queued offline mutations with idempotency and conflict resolution
// @access  Private
router.post("/:attemptId/sync-replay", protect, async (req, res) => {
  try {
    const { attemptId } = req.params;
    const attempt = await findAttemptByIdentifier(attemptId);
    if (!attempt) {
      return res
        .status(404)
        .json({ success: false, message: `Attempt ${attemptId} not found` });
    }
    if (String(attempt.userId) !== String(req.user.id)) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }
    if (isAdaptiveAttempt(attempt)) {
      return res.status(409).json(adaptiveAttemptBody);
    }
    const internalId = getInternalId(attempt) || attemptId;
    if (isSourceSessionEvicted(internalId, req.user?.sessionId)) {
      return res.status(409).json({
        success: false,
        code: "SESSION_HANDED_OFF",
        message: "This attempt session was handed off to another device",
      });
    }
    const result = await processSyncReplay(internalId, req.user.id, req.body);
    res.json({ success: true, data: result });
  } catch (error) {
    const status = error.statusCode || 500;
    res.status(status).json({
      success: false,
      ...(error.code ? { code: error.code } : {}),
      message: sanitizeErrorMessage(error),
    });
  }
});

// Wire previously-unmounted attempt.controller.js as a sub-router.
router.use("/managed", attemptControllerRouter);

export default router;
