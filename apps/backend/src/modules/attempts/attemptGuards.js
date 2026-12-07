/**
 * Shared attempt lifecycle guards.
 *
 * An attempt is "closed" once it reaches a terminal state. Every write path
 * (canonical attempt routes, the managed sub-router, sync replay, live mock
 * submission) must use the same definition so a closed attempt can never be
 * resurrected or rewritten after its result has been produced.
 */

export const CLOSED_ATTEMPT_STATUSES = Object.freeze([
  "submitted",
  "completed",
  "revoked",
  "expired",
  "abandoned",
]);

const CLOSED_ATTEMPT_STATUS_SET = new Set(CLOSED_ATTEMPT_STATUSES);

export const normalizeAttemptStatus = (attempt) =>
  String(attempt?.status ?? "")
    .trim()
    .toLowerCase();

export const isAttemptClosed = (attempt) => {
  if (!attempt) return false;
  return (
    attempt.isCompleted === true ||
    attempt.is_completed === true ||
    CLOSED_ATTEMPT_STATUS_SET.has(normalizeAttemptStatus(attempt))
  );
};

export const getAttemptExpiresAt = (attempt) =>
  attempt?.expiresAt ?? attempt?.expires_at ?? null;

export const isAttemptExpired = (attempt, now = Date.now()) => {
  const expiresAt = getAttemptExpiresAt(attempt);
  if (!expiresAt) return false;
  const deadline = new Date(expiresAt).getTime();
  return Number.isFinite(deadline) && deadline < now;
};

/**
 * Throws a 409 error when the attempt is terminal or past its deadline.
 * Accepts both camelCase (dbHelpers.toCamel) and snake_case rows.
 */
export const assertMutableAttempt = (
  attempt,
  {
    message = "Attempt is closed",
    expiredMessage = "Attempt has expired",
    code = "ATTEMPT_CLOSED",
    now,
  } = {},
) => {
  if (isAttemptClosed(attempt)) {
    throw Object.assign(new Error(message), { statusCode: 409, code });
  }
  if (isAttemptExpired(attempt, now)) {
    throw Object.assign(new Error(expiredMessage), { statusCode: 409, code });
  }
};

export default {
  CLOSED_ATTEMPT_STATUSES,
  normalizeAttemptStatus,
  isAttemptClosed,
  getAttemptExpiresAt,
  isAttemptExpired,
  assertMutableAttempt,
};
