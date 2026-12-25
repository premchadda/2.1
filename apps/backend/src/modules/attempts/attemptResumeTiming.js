import { MAX_CUMULATIVE_PAUSE_SECONDS } from "../../shared/utils/timingPolicy.js";

export { MAX_CUMULATIVE_PAUSE_SECONDS };

const finiteNonNegative = (value) => {
  if (value == null || value === "" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
};

const getCappedPausedSeconds = (meta) => {
  const raw = finiteNonNegative(
    meta?.cumulativePauseDuration ?? meta?.pausedSeconds,
  );
  return Math.min(raw ?? 0, MAX_CUMULATIVE_PAUSE_SECONDS);
};

const getStoredRemaining = (attempt) =>
  finiteNonNegative(
    attempt?.remaining_time_seconds ?? attempt?.remainingTimeSeconds,
  );

export function computeServerRemainingTime(
  attempt,
  meta,
  referenceTimeMs = Date.now(),
) {
  const rawDuration = finiteNonNegative(
    attempt?.duration ?? attempt?.durationMinutes,
  );
  const durationSeconds = rawDuration > 0 ? rawDuration * 60 : null;
  const startedAt =
    attempt?.started_at ??
    attempt?.startedAt ??
    attempt?.start_time ??
    attempt?.startTime;
  const startedMs = startedAt ? new Date(startedAt).getTime() : NaN;
  if (durationSeconds !== null && Number.isFinite(startedMs)) {
    const elapsedSeconds = Math.max(
      0,
      (referenceTimeMs - startedMs) / 1000 - getCappedPausedSeconds(meta),
    );
    return Math.max(
      0,
      Math.min(durationSeconds, Math.round(durationSeconds - elapsedSeconds)),
    );
  }
  const stored = getStoredRemaining(attempt);
  if (stored === null) return null;
  return durationSeconds === null
    ? Math.round(stored)
    : Math.round(Math.min(durationSeconds, stored));
}

/**
 * Resume a paused attempt without giving back uncredited wall-clock time.
 * For legacy rows that lack the original duration/start date, subtract
 * the over-budget pause directly from the recorded frozen time.
 */
export function computeAttemptResumeTiming(attempt, meta, nowMs = Date.now()) {
  const priorPause = getCappedPausedSeconds(meta);
  const status = String(attempt?.status ?? "").toLowerCase();
  const rawPausedAt = attempt?.paused_at ?? attempt?.pausedAt;
  const parsedPausedAt = rawPausedAt ? new Date(rawPausedAt).getTime() : NaN;
  const rawPause =
    status === "paused" && Number.isFinite(parsedPausedAt)
      ? Math.max(0, Math.floor((nowMs - parsedPausedAt) / 1000))
      : 0;
  const pauseDuration = Math.min(
    rawPause,
    MAX_CUMULATIVE_PAUSE_SECONDS - priorPause,
  );
  const cumulative = priorPause + pauseDuration;
  const nextMeta = {
    ...meta,
    cumulativePauseDuration: cumulative,
    pausedSeconds: cumulative,
  };
  const stored = getStoredRemaining(attempt);
  const computed = computeServerRemainingTime(attempt, nextMeta, nowMs);
  // Never increase the snapshot remaining time, even when a legacy clock
  // had been persisted more conservatively than the elapsed-time projection.
  const frozenLimit =
    stored === null ? null : Math.max(0, stored - (rawPause - pauseDuration));
  const remainingTime =
    computed === null
      ? frozenLimit
      : frozenLimit === null
        ? computed
        : Math.min(computed, frozenLimit);

  return {
    nextMeta,
    pauseDuration,
    remainingTime: remainingTime === null ? null : Math.round(remainingTime),
    serverNow: new Date(nowMs).toISOString(),
  };
}
