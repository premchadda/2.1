// Cross-tab single-flight lock for authentication token refresh (CLIENT-02).
//
// Refresh tokens rotate: when tab A refreshes, the server invalidates the old
// refresh token. If tab B replays that old token, the server can treat it as
// token theft and revoke the whole session. Every refresh therefore runs under
// one cross-tab lock:
//   - the Web Locks API when the browser supports it (navigator.locks);
//   - otherwise a localStorage lease (owner id + expiry) polled until free.
//
// The task MUST re-read the refresh token from storage while holding the lock:
// a token read before waiting for the lock may already have been rotated by a
// sibling tab. The lease is released in a finally block and also expires on
// its own, so a crashed tab cannot block refresh forever.

export const REFRESH_LOCK_NAME = "trstprep-admin-refresh";
export const REFRESH_LEASE_KEY = "trstprep_admin_refresh_lock";

const DEFAULT_LEASE_TTL_MS = 15_000;
const DEFAULT_LEASE_RENEW_MS = 5_000;
const DEFAULT_POLL_MS = 50;
const DEFAULT_ACQUIRE_TIMEOUT_MS = 20_000;

const getWebLocks = () => {
  try {
    return typeof navigator !== "undefined" &&
      navigator?.locks &&
      typeof navigator.locks.request === "function"
      ? navigator.locks
      : null;
  } catch {
    return null;
  }
};

const getDefaultStorage = () => {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    // Storage access can throw (private mode / blocked cookies).
    return null;
  }
};

let fallbackOwnerCounter = 0;
const createOwnerId = () => {
  try {
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return crypto.randomUUID();
    }
  } catch {
    // fall through to the counter-based id
  }
  fallbackOwnerCounter += 1;
  return `owner-${Date.now()}-${fallbackOwnerCounter}-${Math.random()
    .toString(36)
    .slice(2)}`;
};

const readLease = (storage, leaseKey) => {
  try {
    const raw = storage?.getItem(leaseKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.owner !== "string" ||
      typeof parsed.expiresAt !== "number"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const writeLease = (storage, leaseKey, lease) => {
  try {
    storage?.setItem(leaseKey, JSON.stringify(lease));
    return true;
  } catch {
    return false;
  }
};

const releaseLease = (storage, leaseKey, ownerId) => {
  try {
    const current = readLease(storage, leaseKey);
    // Only ever remove our own lease; a stolen/expired lease may belong to
    // another tab by now.
    if (!current || current.owner === ownerId) {
      storage.removeItem(leaseKey);
    }
  } catch {
    // ignore storage access errors
  }
};

const acquireLease = async ({
  storage,
  leaseKey,
  ownerId,
  ttlMs,
  pollMs,
  acquireTimeoutMs,
  now,
  sleep,
}) => {
  const deadline = now() + acquireTimeoutMs;
  for (;;) {
    const current = readLease(storage, leaseKey);
    const heldByOtherTab =
      current && current.owner !== ownerId && current.expiresAt > now();
    if (!heldByOtherTab) {
      if (
        writeLease(storage, leaseKey, {
          owner: ownerId,
          expiresAt: now() + ttlMs,
        })
      ) {
        // Re-read to detect a concurrent writer that overwrote us between
        // our write and this check; the loser simply polls again.
        const confirmed = readLease(storage, leaseKey);
        if (confirmed?.owner === ownerId) return true;
      }
    }
    if (now() >= deadline) return false;
    await sleep(pollMs);
  }
};

const startLeaseRenewal = ({
  storage,
  leaseKey,
  ownerId,
  ttlMs,
  renewMs,
  now,
}) => {
  if (!renewMs || renewMs <= 0 || typeof setInterval !== "function") {
    return () => {};
  }
  const timer = setInterval(() => {
    try {
      const current = readLease(storage, leaseKey);
      if (current?.owner === ownerId) {
        writeLease(storage, leaseKey, {
          owner: ownerId,
          expiresAt: now() + ttlMs,
        });
      }
    } catch {
      // ignore storage access errors
    }
  }, renewMs);
  // Never keep a process alive just for the lease heartbeat.
  timer?.unref?.();
  return () => clearInterval(timer);
};

/**
 * Runs `task` while holding the cross-tab refresh lock.
 *
 * Web Locks is used when available; otherwise a localStorage lease is
 * acquired by polling. The lease always has an expiry, so a tab that crashes
 * mid-refresh only blocks siblings until the TTL elapses.
 *
 * @template T
 * @param {() => Promise<T> | T} task Work to run exclusively (must re-read the
 *   refresh token from storage itself).
 * @param {object} [options]
 * @returns {Promise<T>}
 */
export async function withRefreshLock(task, options = {}) {
  if (typeof task !== "function") {
    throw new TypeError("withRefreshLock requires a task function");
  }
  const {
    lockName = REFRESH_LOCK_NAME,
    leaseKey = REFRESH_LEASE_KEY,
    leaseTtlMs = DEFAULT_LEASE_TTL_MS,
    renewMs = DEFAULT_LEASE_RENEW_MS,
    pollMs = DEFAULT_POLL_MS,
    acquireTimeoutMs = DEFAULT_ACQUIRE_TIMEOUT_MS,
    now = () => Date.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ownerIdFactory = createOwnerId,
    locks = getWebLocks(),
    storage = getDefaultStorage(),
  } = options;

  if (locks && typeof locks.request === "function") {
    // Web Locks releases automatically when the callback settles.
    return locks.request(lockName, { mode: "exclusive" }, () => task());
  }

  // No shared storage (SSR / blocked storage): nothing to coordinate across
  // tabs, so keep the in-tab single-flight behavior and just run the task.
  if (!storage) return task();

  const ownerId = ownerIdFactory();
  const acquired = await acquireLease({
    storage,
    leaseKey,
    ownerId,
    ttlMs: leaseTtlMs,
    pollMs,
    acquireTimeoutMs,
    now,
    sleep,
  });
  if (!acquired) {
    const error = new Error(
      "Timed out waiting for the cross-tab token refresh lock",
    );
    error.code = "REFRESH_LOCK_TIMEOUT";
    throw error;
  }

  const stopRenewal = startLeaseRenewal({
    storage,
    leaseKey,
    ownerId,
    ttlMs: leaseTtlMs,
    renewMs,
    now,
  });
  try {
    return await task();
  } finally {
    // Release on success, failure and timeout alike.
    stopRenewal();
    releaseLease(storage, leaseKey, ownerId);
  }
}
