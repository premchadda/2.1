import {
  pool,
  dbHelpers,
} from "../../infrastructure/database/postgres-helpers.js";
import {
  CLOSED_ATTEMPT_STATUSES,
  assertMutableAttempt,
} from "../../modules/attempts/attemptGuards.js";

/**
 * In-memory idempotency tracking cache for sync replay operations.
 * Bounded to 5,000 keys with FIFO eviction.
 */
const processedIdempotencyKeys = new Map();
const MAX_IDEMPOTENCY_CACHE = 5000;
const inFlightByAttempt = new Map();

const runSerializedByAttempt = async (attemptId, fn) => {
  const key = String(attemptId);
  const previous = inFlightByAttempt.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => gate);
  inFlightByAttempt.set(key, chained);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (inFlightByAttempt.get(key) === chained) {
      inFlightByAttempt.delete(key);
    }
  }
};

const areOptionsEqual = (a, b) => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => areOptionsEqual(v, b[i]));
  }
  return false;
};

export const clearIdempotencyCache = () => {
  processedIdempotencyKeys.clear();
};

/**
 * Validates and arbitrates potential answer conflicts using Last-Write-Wins (LWW)
 */
export const resolveAnswerConflict = (serverAnswer, clientAnswer) => {
  if (!serverAnswer) {
    return { winner: "client", answer: clientAnswer, conflict: false };
  }

  const serverTime = new Date(
    serverAnswer.updatedAt || serverAnswer.timestamp || 0,
  ).getTime();
  const clientTime = new Date(
    clientAnswer.updatedAt || clientAnswer.timestamp || 0,
  ).getTime();

  // If server has a strictly newer timestamp and different selected option, server wins
  if (
    serverTime > clientTime &&
    !areOptionsEqual(serverAnswer.selectedOption, clientAnswer.selectedOption)
  ) {
    return { winner: "server", answer: serverAnswer, conflict: true };
  }

  return { winner: "client", answer: clientAnswer, conflict: false };
};

const SYNC_REPLAY_CLOSED_MESSAGE =
  "Attempt is closed and cannot accept sync replay";
const SYNC_REPLAY_EXPIRED_MESSAGE =
  "Attempt has expired and cannot accept sync replay";

/**
 * Processes queued offline mutations with strict idempotency and conflict resolution.
 */
export const processSyncReplay = async (attemptId, userId, payload = {}) => {
  if (!attemptId) {
    throw new Error("Attempt ID is required for sync replay");
  }

  return runSerializedByAttempt(attemptId, () =>
    executeSyncReplay(attemptId, userId, payload),
  );
};

const executeSyncReplay = async (attemptId, userId, payload = {}) => {
  const { idempotencyKey, answers = [], sectionChanges = [] } = payload;

  // 1. Fetch Attempt FIRST (before idempotency cache lookup)
  let attempt = null;
  const res = await pool
    .query(
      "SELECT id, user_id, status, is_completed, expires_at, answers, current_section, remaining_time_seconds FROM attempts WHERE id = $1 LIMIT 1",
      [attemptId],
    )
    .catch(() => ({ rows: [] }));

  if (res.rows.length > 0) {
    attempt = dbHelpers.toCamel(res.rows[0]);
  } else {
    // Check in-memory/mock fallback
    attempt = await dbHelpers.findById("attempts", attemptId).catch(() => null);
  }

  if (!attempt) {
    const err = new Error(`Attempt ${attemptId} not found`);
    err.statusCode = 404;
    throw err;
  }

  // 2. Ownership Check
  const attemptUserId = String(attempt.userId || attempt.user_id);
  if (String(userId) !== attemptUserId) {
    const err = new Error("Unauthorized to replay sync onto this attempt");
    err.statusCode = 403;
    throw err;
  }

  // 3. Lifecycle & Expiry Check (same guard as the canonical attempt routes)
  assertMutableAttempt(attempt, {
    message: SYNC_REPLAY_CLOSED_MESSAGE,
    expiredMessage: SYNC_REPLAY_EXPIRED_MESSAGE,
  });
  const remainingSec =
    attempt.remainingTimeSeconds ?? attempt.remaining_time_seconds;
  if (
    remainingSec !== undefined &&
    remainingSec !== null &&
    Number(remainingSec) <= 0
  ) {
    const err = new Error(SYNC_REPLAY_EXPIRED_MESSAGE);
    err.statusCode = 409;
    err.code = "ATTEMPT_CLOSED";
    throw err;
  }

  // 4. Scoped Idempotency Check (scoped to userId + attemptId + idempotencyKey)
  const scopedKey = idempotencyKey
    ? `${String(userId)}:${String(attemptId)}:${String(idempotencyKey)}`
    : null;
  if (scopedKey && processedIdempotencyKeys.has(scopedKey)) {
    const cachedResponse = processedIdempotencyKeys.get(scopedKey);
    return {
      ...cachedResponse,
      alreadyProcessed: true,
      isReplay: true,
    };
  }

  // 5. Batch Process Answers with Conflict Resolution
  const parsedAnswers =
    typeof attempt.answers === "string"
      ? JSON.parse(attempt.answers)
      : attempt.answers || {};
  const wasArrayAnswers = Array.isArray(parsedAnswers);
  const currentAnswers = wasArrayAnswers
    ? Object.fromEntries(
        parsedAnswers
          .filter((a) => a && (a.questionId ?? a.question_id))
          .map((a) => [String(a.questionId ?? a.question_id), a]),
      )
    : { ...parsedAnswers };
  let processedCount = 0;
  let conflictsCount = 0;

  if (Array.isArray(answers)) {
    for (const ans of answers) {
      if (!ans || !ans.questionId) continue;

      const qId = String(ans.questionId);
      const prevAnswer = currentAnswers[qId];

      const resolution = resolveAnswerConflict(prevAnswer, ans);
      if (resolution.winner === "client") {
        currentAnswers[qId] = {
          ...(wasArrayAnswers ? { questionId: ans.questionId } : {}),
          selectedOption: ans.selectedOption,
          timeSpent:
            (prevAnswer?.timeSpent || 0) + (Number(ans.timeSpent) || 0),
          updatedAt: ans.timestamp || new Date().toISOString(),
          syncedFromOffline: true,
          clientVersion: ans.clientVersion || 1,
        };
        processedCount++;
      } else {
        conflictsCount++;
      }
    }
  }

  const persistedAnswers = wasArrayAnswers
    ? Object.values(currentAnswers)
    : currentAnswers;

  // 6. Apply Section Navigation & In-flight State
  let lastSectionId =
    attempt.currentSection ||
    attempt.current_section ||
    attempt.currentSectionId ||
    attempt.current_section_id;
  if (Array.isArray(sectionChanges) && sectionChanges.length > 0) {
    const latestSectionChange = sectionChanges[sectionChanges.length - 1];
    if (latestSectionChange?.sectionId) {
      lastSectionId = latestSectionChange.sectionId;
    }
  }

  // 7. Persist Synced State into PostgreSQL.
  // The UPDATE re-checks the lifecycle predicate atomically: an attempt that
  // was submitted/completed between the check above and this write matches
  // zero rows, so the replay is rejected instead of overwriting the result.
  let updateResult = null;
  try {
    updateResult = await pool.query(
      `UPDATE attempts
       SET answers = $1, current_section = $2, updated_at = NOW()
       WHERE id = $3
         AND COALESCE(is_completed, false) = false
         AND (status IS NULL OR LOWER(status) <> ALL ($4::text[]))
       RETURNING id`,
      [
        JSON.stringify(persistedAnswers),
        lastSectionId,
        attemptId,
        [...CLOSED_ATTEMPT_STATUSES],
      ],
    );
  } catch {
    // Non-PostgreSQL fallback keeps the data-layer path working, but only
    // after a fresh lifecycle re-check.
    const freshAttempt = await dbHelpers
      .findById("attempts", attemptId)
      .catch(() => null);
    assertMutableAttempt(freshAttempt || attempt, {
      message: SYNC_REPLAY_CLOSED_MESSAGE,
      expiredMessage: SYNC_REPLAY_EXPIRED_MESSAGE,
    });
    await dbHelpers.updateById("attempts", attemptId, {
      answers: persistedAnswers,
      currentSection: lastSectionId,
      updatedAt: new Date().toISOString(),
    });
  }

  if (Array.isArray(updateResult?.rows) && updateResult.rows.length === 0) {
    const err = new Error(SYNC_REPLAY_CLOSED_MESSAGE);
    err.statusCode = 409;
    err.code = "ATTEMPT_CLOSED";
    throw err;
  }

  const responsePayload = {
    success: true,
    attemptId,
    idempotencyKey: idempotencyKey || null,
    processedCount,
    conflictsCount,
    serverTimestamp: new Date().toISOString(),
    syncedState: {
      totalAnswersCount: Object.keys(currentAnswers).length,
      currentSectionId: lastSectionId,
    },
  };

  // Cache scoped idempotency key
  if (scopedKey) {
    if (processedIdempotencyKeys.size >= MAX_IDEMPOTENCY_CACHE) {
      const firstKey = processedIdempotencyKeys.keys().next().value;
      processedIdempotencyKeys.delete(firstKey);
    }
    processedIdempotencyKeys.set(scopedKey, responsePayload);
  }

  return responsePayload;
};

export default {
  clearIdempotencyCache,
  resolveAnswerConflict,
  processSyncReplay,
};
