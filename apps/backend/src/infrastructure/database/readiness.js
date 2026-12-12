// Keep health probes bounded even when waiting to check out a connection.
// The deadline does not cancel PostgreSQL; the underlying single-flight entry
// stays occupied until it finishes, so a busy pool won't queue more probes.
export function createDatabaseReadiness(
  probe,
  { deadlineMs = 2_000, successTtlMs = 1_000, now = Date.now } = {},
) {
  let checkInFlight = null;
  let lastHealthyAt = -Infinity;

  return async function isReady() {
    if (now() - lastHealthyAt < successTtlMs) return true;
    if (!checkInFlight) {
      checkInFlight = Promise.resolve()
        .then(probe)
        .then(
          () => {
            lastHealthyAt = now();
            return true;
          },
          () => false,
        )
        .finally(() => {
          checkInFlight = null;
        });
    }
    let timeout;
    try {
      return await Promise.race([
        checkInFlight,
        new Promise((resolve) => {
          timeout = setTimeout(resolve, deadlineMs, false);
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  };
}
