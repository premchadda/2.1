// Timestamp links emitted by verified study references carry integer seconds.
export function readVideoTimestamp(search) {
  const values = new URLSearchParams(search).getAll("t");
  if (values.length !== 1 || !/^(0|[1-9]\d*)$/.test(values[0])) return null;
  const seconds = Number(values[0]);
  return Number.isSafeInteger(seconds) && seconds <= 604800 ? seconds : null;
}

export function validVideoTimestamp(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 604800;
}

export function nativeTimestampTarget(timestamp, duration) {
  if (
    !validVideoTimestamp(timestamp) ||
    !Number.isFinite(duration) ||
    duration <= 0
  )
    return null;
  return Math.min(timestamp, duration);
}
