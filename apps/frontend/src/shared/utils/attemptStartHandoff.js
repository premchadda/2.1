// A short-lived, in-memory handoff distinguishes a live route transition
// from history state restored after a real document reload. Never persist it.
let pending = null;
const TTL_MS = 30_000;

export function markFreshAttemptHandoff(
  ownerId,
  attemptId,
  receivedAt = Date.now(),
) {
  pending =
    ownerId != null && attemptId != null
      ? {
          ownerId: String(ownerId),
          attemptId: String(attemptId),
          expiresAt: Date.now() + TTL_MS,
          receivedAt,
        }
      : null;
}

export function claimFreshAttemptHandoff(ownerId, attemptId) {
  if (pending && pending.expiresAt <= Date.now()) pending = null;
  if (
    !pending ||
    ownerId == null ||
    attemptId == null ||
    pending.ownerId !== String(ownerId) ||
    pending.attemptId !== String(attemptId)
  )
    return null;
  const handoff = pending;
  pending = null;
  return handoff;
}
