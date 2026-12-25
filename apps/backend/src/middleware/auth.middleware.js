import jwt from "jsonwebtoken";
import rateLimit from "express-rate-limit";
import { dbHelpers } from "../infrastructure/database/postgres-helpers.js";
import {
  getRedisClient,
  isRedisReady,
} from "../infrastructure/cache/redisClient.js";
import { isTransientDbError } from "../shared/utils/db-errors.js";
import { runWithRequestIdentity } from "../../config/database-replicas.js";
import { getRuntimeSecuritySettings } from "../services/SettingsService.js";
import {
  decryptUserPii,
  isProUser as isProUserHelper,
} from "../shared/utils/user-utils.js";
import { clearAuthCookies } from "../modules/auth/auth.service.js";
import logger from "../infrastructure/logger/logger.js";

export const ROLES = {
  USER: "user",
  ADMIN: "admin",
};
// Single-tier model: Historical second-tier values in old rows are treated
// as plain non-admin until migration normalizes them.

// Several app-level limiter skip predicates inspect the same credential before
// protect/optionalAuth executes. Reuse ONLY signature verification within that
// specific request; never cache admin decisions, session or entitlement state.
// Token/secret changes and clock-boundary changes force a fresh verification.
const requestJwtProof = new WeakMap();
function verifyRequestJwt(req, token) {
  const secret = process.env.JWT_SECRET;
  const cached = requestJwtProof.get(req);
  const now = Math.floor(Date.now() / 1000);
  if (
    cached?.token === token &&
    cached.secret === secret &&
    (cached.decoded.exp == null || cached.decoded.exp > now) &&
    (cached.decoded.nbf == null || cached.decoded.nbf <= now)
  ) {
    return cached.decoded;
  }
  const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
  if (decoded && typeof decoded === "object")
    requestJwtProof.set(req, { token, secret, decoded });
  return decoded;
}

// User cache (Redis-backed with local fallback for multi-node horizontal scaling)
const localUserCache = new Map();
const USER_CACHE_TTL = 60_000;
const USER_CACHE_MAX = 500;

// Session cache (Redis-backed with local fallback to eliminate N+1 DB hits)
const localSessionCache = new Map();
const SESSION_CACHE_TTL = 300_000;
const SESSION_CACHE_MAX = 2000;

// Revocation is a short negative tombstone, not a DEL. A DB read started
// before revocation may finish afterwards on another replica; its delayed
// positive cache write must never overwrite the tombstone.
const SESSION_CACHE_SET_LUA = `
  local prior = redis.call("GET", KEYS[1])
  if prior then
    local ok, value = pcall(cjson.decode, prior)
    if ok and type(value) == "table" and value.revoked == true then return 0 end
  end
  redis.call("SET", KEYS[1], ARGV[1], "EX", ARGV[2])
  return 1
`;
const SESSION_CACHE_INVALIDATE_LUA = `
  local prior = redis.call("GET", KEYS[1])
  if prior then
    local ok, value = pcall(cjson.decode, prior)
    if ok and type(value) == "table" and value.revoked == true then return 0 end
  end
  return redis.call("DEL", KEYS[1])
`;

function rememberSession(sessionId, session, ttlMs) {
  if (localSessionCache.size >= SESSION_CACHE_MAX) {
    localSessionCache.delete(localSessionCache.keys().next().value);
  }
  localSessionCache.set(String(sessionId), {
    session,
    expiresAt: Date.now() + ttlMs,
  });
}

const sessionMatchesOwner = (session, userId) =>
  session && (
    session.revoked === true ||
    (session.isActive === false && session.userId == null) ||
    String(session.userId) === String(userId)
  );

async function getCachedSession(sessionId, userId) {
  const local = getLocalSessionEntry(sessionId);
  if (local?.revoked) return local;
  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const cached = await redis.get(`session:${sessionId}`);
        if (cached) {
          const session = JSON.parse(cached);
          if (sessionMatchesOwner(session, userId)) {
            // Redis rounds TTL to seconds; never extend a DB expiry (or the
            // original cache observation) by rehydrating an L1 hit.
            const remaining = session.isActive === true
              ? Number(session.validUntil) - Date.now()
              : SESSION_CACHE_TTL;
            if (Number.isFinite(remaining) && remaining > 0) {
              rememberSession(sessionId, session, Math.min(remaining, SESSION_CACHE_TTL));
              return session;
            }
          }
          // Legacy positive entries without a verified owner/expiry miss.
          return null;
        }
        localSessionCache.delete(String(sessionId));
        return null;
      } catch (err) {
        logger.warn("[Auth] Redis getCachedSession error:", err.message);
      }
    }
  }

  // During a distributed cache outage, an active L1 entry may predate
  // revocation by another API replica. Production falls back to the DB
  // instead of authenticating from stale positive state.
  if (process.env.NODE_ENV === "production" && local?.isActive) return null;
  return sessionMatchesOwner(local, userId) ? local : null;
}

export async function setCachedSession(
  sessionId,
  session,
  ttlMs = SESSION_CACHE_TTL,
) {
  if (getLocalSessionEntry(sessionId)?.revoked || ttlMs <= 0) return false;
  if (session.isActive === true) {
    session = { ...session, validUntil: Date.now() + ttlMs };
  }
  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const accepted = await redis.eval(
          SESSION_CACHE_SET_LUA, 1, `session:${sessionId}`,
          JSON.stringify(session), Math.max(1, Math.ceil(ttlMs / 1000)),
        );
        if (Number(accepted) === 0) {
          rememberSession(sessionId, { isActive: false, revoked: true }, SESSION_CACHE_TTL);
          return false;
        }
      } catch (err) {
        logger.warn("[Auth] Redis setCachedSession error:", err.message);
      }
    }
  }
  // Revocation may have arrived on this process during the Redis roundtrip.
  if (getLocalSessionEntry(sessionId)?.revoked) return false;
  // Time spent waiting for Redis must not extend an active observation.
  const remaining = session.isActive === true
    ? session.validUntil - Date.now()
    : ttlMs;
  if (remaining <= 0) return false;
  rememberSession(sessionId, session, remaining);
  return true;
}

export async function invalidateSessionCache(sessionId, { revoked = false } = {}) {
  const key = String(sessionId);
  if (revoked) {
    rememberSession(sessionId, { isActive: false, revoked: true }, SESSION_CACHE_TTL);
  } else if (!getLocalSessionEntry(sessionId)?.revoked) {
    localSessionCache.delete(key);
  }
  idleActivityCache.delete(getIdleActivityKey(sessionId));
  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      try {
        if (revoked) {
          await redis.set(`session:${sessionId}`, JSON.stringify({ isActive: false, revoked: true }), "EX", Math.ceil(SESSION_CACHE_TTL / 1000));
        } else {
          // A routine logout/refresh cache clear must not erase a confirmed
          // tombstone written by another replica.
          await redis.eval(SESSION_CACHE_INVALIDATE_LUA, 1, `session:${sessionId}`);
        }
      } catch (err) {
        logger.warn("[Auth] Redis invalidateSessionCache error:", err.message);
      }
    }
  }
}

async function lookupOwnedSession(decoded) {
  const { rows } = await runWithRequestIdentity(
    { userId: decoded.id },
    () => dbHelpers.pool.query(
      `SELECT id, is_active, created_at, last_active, last_activity,
              EXTRACT(EPOCH FROM expires_at AT TIME ZONE 'UTC') * 1000 AS expires_at_ms
       FROM user_sessions
       WHERE (session_id = $1 OR id = $1) AND user_id = $2
         AND NOT COALESCE(is_deleted, false)
         AND (expires_at IS NULL OR expires_at > timezone('UTC', now()))
       ORDER BY CASE WHEN session_id = $1 THEN 0 ELSE 1 END LIMIT 1`,
      [String(decoded.sessionId), Number(decoded.id)],
    ),
  );
  return rows[0] || null;
}

function activeSessionTtlMs(row) {
  if (row.expires_at_ms == null) return SESSION_CACHE_TTL;
  const expiresAt = Number(row.expires_at_ms);
  return Number.isFinite(expiresAt)
    ? Math.min(SESSION_CACHE_TTL, expiresAt - Date.now())
    : 0;
}

async function verifyAuxiliarySession(decoded) {
  const cached = await getCachedSession(decoded.sessionId, decoded.id);
  if (cached !== null) return cached.isActive === true;
  const row = await lookupOwnedSession(decoded);
  const active = row?.is_active === true;
  const accepted = await setCachedSession(decoded.sessionId, {
    isActive: active,
    userId: decoded.id,
  }, active ? activeSessionTtlMs(row) : 60_000);
  return active && accepted !== false;
}

function getLocalSessionEntry(sessionId) {
  if (!sessionId) return null;
  const key = String(sessionId);
  const entry = localSessionCache.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    localSessionCache.delete(key);
    return null;
  }
  return entry.session;
}

function getLocalUserEntry(id) {
  if (id === undefined || id === null) return null;
  const strKey = String(id);
  const numKey = typeof id === "string" && /^\d+$/.test(id) ? Number(id) : null;
  const entry =
    localUserCache.get(id) ??
    localUserCache.get(strKey) ??
    (numKey !== null ? localUserCache.get(numKey) : undefined);
  if (!entry) return null;
  if (Date.now() >= entry.expiresAt) {
    localUserCache.delete(id);
    localUserCache.delete(strKey);
    if (numKey !== null) localUserCache.delete(numKey);
    return null;
  }
  return entry.user;
}

// Use a versioned key so a rolling deploy cannot feed an envelope to an
// older replica expecting a raw user object. Expiry belongs to the original
// DB observation, not to successive L1/L2 hits.
const userCacheKey = (id) => `user:cache:v2:${id}`;
const AUTH_CACHE_SECRETS = new Set([
  "password", "passwordhash", "salt", "refreshtoken", "refreshtokenversion",
  "otp", "otpsecret", "emailverificationtoken", "emailverificationexpires",
  "resettoken", "resetpasswordtoken", "resetpasswordexpires",
  "twofactorsecret", "twofactorsecretencrypted", "twofactorbackupcodes",
  "twofactorbackuphashes", "twofactorrecoverycodes", "backupcodes",
  "backupcodehashes", "otpcode", "phoneauthsecret", "loginsecret", "devicefingerprint",
]);
const stripAuthSecrets = (user) => Object.fromEntries(
  Object.entries(user ?? {}).filter(([key]) =>
    !AUTH_CACHE_SECRETS.has(key.replaceAll("_", "").toLowerCase()),
  ),
);
const ownsUserCache = (user, id) =>
  user && String(user.id ?? user._id) === String(id);
const rememberUser = (id, user, expiresAt) => {
  if (localUserCache.size >= USER_CACHE_MAX) {
    localUserCache.delete(localUserCache.keys().next().value);
  }
  localUserCache.set(String(id), { user, expiresAt });
};

async function getCachedUser(id) {
  const local = getLocalUserEntry(id);
  if (local && ownsUserCache(local, id)) return local;

  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const cached = await redis.get(userCacheKey(id));
        if (cached) {
          const { user, expiresAt } = JSON.parse(cached);
          const now = Date.now();
          if (
            ownsUserCache(user, id) &&
            Number.isFinite(expiresAt) &&
            expiresAt > now &&
            expiresAt <= now + USER_CACHE_TTL
          ) {
            const safeUser = stripAuthSecrets(user);
            rememberUser(id, safeUser, expiresAt);
            return safeUser;
          }
        }
      } catch (err) {
        logger.warn("[Auth] Redis getCachedUser error:", err.message);
      }
    }
  }
  return null;
}

export async function setCachedUser(id, user, observedAt = Date.now()) {
  if (!ownsUserCache(user, id)) return;
  const expiresAt = observedAt + USER_CACHE_TTL;
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) return;
  // Keep encrypted DB profile shadows for /auth/me; never cache a decrypted
  // projection or credentials from the DB helper or a request.
  const safeUser = stripAuthSecrets(user);
  rememberUser(id, safeUser, expiresAt);

  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      // Redis I/O is intentionally not on the response's critical path.
      redis.set(
        userCacheKey(id),
        JSON.stringify({ user: safeUser, expiresAt }),
        "PX",
        remaining,
      ).catch((err) => {
        logger.warn("[Auth] Redis setCachedUser error:", err.message);
      });
    }
  }
}

async function loadAuthUser(id) {
  const cached = await getCachedUser(id);
  if (cached) return cached;
  const observedAt = Date.now();
  const user = await runWithRequestIdentity({ userId: id }, () =>
    dbHelpers.findById("users", id),
  );
  if (!ownsUserCache(user, id)) return null;
  const safeUser = stripAuthSecrets(user);
  // Fixed TTL; do not write or renew the cache on a successful hit.
  await setCachedUser(id, safeUser, observedAt);
  return safeUser;
}

export async function invalidateUserCache(id) {
  localUserCache.delete(id);
  localUserCache.delete(String(id));
  if (typeof id === "string" && /^\d+$/.test(id)) {
    localUserCache.delete(Number(id));
  }
  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      await redis.del(userCacheKey(id), `user:cache:${id}`).catch((err) => {
        logger.warn("[Auth] Redis invalidateUserCache error:", err.message);
      });
    }
  }
}

/**
 * Clear all in-memory caches. Used by tests to prevent cross-test pollution.
 * @param {boolean} includeRedis — also flush Redis user/session caches via SCAN (DEL does not support glob)
 */
export function clearAuthCaches(includeRedis = false) {
  localUserCache.clear();
  localSessionCache.clear();
  idleActivityCache.clear();
  if (includeRedis) {
    const redis = getRedisClient();
    if (redis) {
      // Best-effort async SCAN + DEL — DEL with glob pattern is invalid in Redis
      (async () => {
        for (const pattern of ["user:cache:*", "session:*"]) {
          let cursor = "0";
          try {
            do {
              const [nextCursor, keys] = await redis.scan(
                cursor,
                "MATCH",
                pattern,
                "COUNT",
                100,
              );
              cursor = nextCursor;
              if (keys && keys.length > 0) {
                await redis.del(...keys);
              }
            } while (cursor !== "0");
          } catch {
            // best-effort; ignore scan errors in test cleanup
          }
        }
      })().catch(() => {});
    }
  }
}

// ─── Server-side session expiry (idle + absolute) ────────────────────────────
// Enforces TWO bounds on every authenticated session:
//   1. IDLE timeout  — no recorded activity for SESSION_IDLE_TIMEOUT_MIN
//      (admins use the tighter ADMIN_IDLE_TIMEOUT_MIN). Detects abandoned sessions.
//   2. ABSOLUTE timeout — session older than SESSION_ABSOLUTE_TIMEOUT_DAYS since
//      creation, regardless of activity. Caps the maximum lifetime of any session.
//
// Activity is persisted to user_sessions.last_active and throttled to one DB
// write per IDLE_WRITE_THROTTLE_MS per session to avoid a write on every request.
//
// FAIL-CLOSED: any DB/lookup error returns 503 so transient outages do not silently
// bypass session expiry. A definitive expiry signal returns 401.
const defaultUserIdleMin = "4320"; // 3 days default inactivity timeout
const defaultUserRememberMeIdleMin = "10080"; // 7 days when rememberMe is checked
const defaultAdminIdleMin =
  process.env.NODE_ENV === "development" ? "10080" : "4320";
export const ADMIN_IDLE_TIMEOUT_MS =
  parseInt(process.env.ADMIN_IDLE_TIMEOUT_MIN || defaultAdminIdleMin, 10) *
  60_000;
export const SESSION_IDLE_TIMEOUT_MS =
  parseInt(process.env.SESSION_IDLE_TIMEOUT_MIN || defaultUserIdleMin, 10) *
  60_000;
export const SESSION_IDLE_REMEMBER_ME_TIMEOUT_MS =
  parseInt(
    process.env.SESSION_IDLE_REMEMBER_ME_TIMEOUT_MIN ||
      defaultUserRememberMeIdleMin,
    10,
  ) * 60_000;
export const SESSION_ABSOLUTE_TIMEOUT_MS =
  parseInt(process.env.SESSION_ABSOLUTE_TIMEOUT_DAYS || "30", 10) *
  24 *
  60 *
  60 *
  1000;
const IDLE_WRITE_THROTTLE_MS = 60_000;
const IDLE_CACHE_MAX = 2000;
// Privileged roles get the tighter admin idle window (single-admin model).
const IDLE_ENFORCED_ROLES = new Set([ROLES.ADMIN]);
// sessionId -> { activityTs: ms (last activity), createdAt: ms, lastOp: ms (last DB op) }
const idleActivityCache = new Map();

function getIdleActivityKey(sessionId) {
  return String(sessionId);
}

// Pure, side-effect-free check used by both the per-request middleware and the
// refresh endpoint (which already holds the session row).
export function isSessionExpired(
  sessionRow,
  idleThresholdMs,
  absoluteThresholdMs,
  now = Date.now(),
) {
  if (!sessionRow) return { expired: false };
  const createdAt = sessionRow.created_at
    ? new Date(sessionRow.created_at).getTime()
    : null;
  // Older login/refresh paths write last_active; migrated paths also write
  // last_activity. Use the latest recorded activity without extending either.
  const activityTimes = [sessionRow.last_activity, sessionRow.last_active]
    .filter((value) => value != null)
    .map((value) => new Date(value).getTime())
    .filter(Number.isFinite);
  const lastActivityMs = activityTimes.length ? Math.max(...activityTimes) : null;

  if (createdAt && now - createdAt > absoluteThresholdMs) {
    return { expired: true, reason: "absolute" };
  }
  if (lastActivityMs && now - lastActivityMs > idleThresholdMs) {
    return { expired: true, reason: "idle" };
  }
  return { expired: false };
}

async function enforceSessionExpiry(decoded, user, sessionRow = null) {
  const sessionId = decoded.sessionId;
  if (!sessionId) return;

  // 3 days default, 7 days when rememberMe was checked. Admin roles keep their tighter window unless rememberMe overrides.
  const rememberMe =
    decoded.rememberMe === true || decoded.remember_me === true;
  let defaultIdleThreshold;
  if (rememberMe) {
    defaultIdleThreshold = SESSION_IDLE_REMEMBER_ME_TIMEOUT_MS;
  } else {
    defaultIdleThreshold = IDLE_ENFORCED_ROLES.has(user.role)
      ? ADMIN_IDLE_TIMEOUT_MS
      : SESSION_IDLE_TIMEOUT_MS;
  }
  const securitySettings = await getRuntimeSecuritySettings().catch(() => null);
  // securitySettings.sessionTimeout >0 is an explicit admin override and takes precedence for all.
  const idleThreshold =
    securitySettings?.sessionTimeout > 0
      ? securitySettings.sessionTimeout * 1000
      : defaultIdleThreshold;

  const key = getIdleActivityKey(sessionId);
  const now = Date.now();
  const entry = idleActivityCache.get(key);
  const needRefresh = !entry || String(entry.userId) !== String(decoded.id) ||
    now - entry.lastOp > IDLE_WRITE_THROTTLE_MS;

  if (!needRefresh) {
    const expired = isSessionExpired(
      { created_at: entry.createdAt, last_activity: entry.activityTs },
      idleThreshold,
      SESSION_ABSOLUTE_TIMEOUT_MS,
      now,
    );
    if (expired.expired) throw { sessionExpired: true, reason: expired.reason };
    return;
  }

  try {
    const row = sessionRow || await lookupOwnedSession(decoded);
    if (!row || row.is_active === false) {
      // Session row not found — fail-closed: missing session is treated as expired/revoked.
      idleActivityCache.delete(key);
      throw { sessionExpired: true, reason: "idle" };
    }

    const expired = isSessionExpired(
      row,
      idleThreshold,
      SESSION_ABSOLUTE_TIMEOUT_MS,
      now,
    );
    if (expired.expired) throw { sessionExpired: true, reason: expired.reason };

    // Throttled write: record activity now (non-blocking).
    if (row.id != null) {
      dbHelpers.pool
        .query(
          `UPDATE user_sessions SET last_active = NOW(), last_activity = NOW()
           WHERE id = $1 AND user_id = $2 AND is_active = true
             AND NOT COALESCE(is_deleted, false)`,
          [String(row.id), Number(decoded.id)],
        )
        .catch((writeErr) => {
          logger.warn(
            "[Auth] Session activity write failed:",
            writeErr.message,
          );
        });
    }

    if (idleActivityCache.size >= IDLE_CACHE_MAX) {
      idleActivityCache.delete(idleActivityCache.keys().next().value);
    }
    idleActivityCache.set(key, {
      userId: decoded.id,
      activityTs: now,
      createdAt: row.created_at ? new Date(row.created_at).getTime() : now,
      lastOp: now,
    });
  } catch (err) {
    if (err && err.sessionExpired) throw err;
    // Fail-closed: any DB lookup error after idle cache miss must not silently
    // extend the session. Surface as 503 so protect() returns SERVICE_UNAVAILABLE.
    if (err && err.code === "42703") {
      logger.warn(
        "[Auth] user_sessions activity columns missing — failing closed until migration runs",
      );
    } else {
      logger.warn(
        "[Auth] Session expiry lookup failed (fail-closed):",
        err && err.message,
      );
    }
    const svcErr = new Error("Session store unavailable");
    svcErr.code = err && err.code ? err.code : "SERVICE_UNAVAILABLE";
    svcErr.statusCode = 503;
    svcErr.isTransient = true;
    throw svcErr;
  }
}

// Rate limiter for authentication endpoints
// In production: 20 attempts per 15 minutes (account lockout also applies)
// In development: 10x relaxed to avoid blocking local tests (only when NODE_ENV=development)
const AUTH_RATE_LIMIT_WINDOW_MS = parseInt(
  process.env.AUTH_RATE_LIMIT_WINDOW_MS || "900000",
  10,
);
const isDevForRateLimit = process.env.NODE_ENV === "development";
const AUTH_RATE_LIMIT_MAX = parseInt(
  process.env.AUTH_RATE_LIMIT_MAX || (isDevForRateLimit ? "200" : "20"),
  10,
);

const isActiveSessionValidSync = (sessionId, userId, rememberMe = false) => {
  if (!sessionId) return false;
  const session = getLocalSessionEntry(sessionId);
  if (
    !session || session.isActive !== true ||
    !sessionMatchesOwner(session, userId) ||
    !Number.isFinite(session.validUntil) || session.validUntil <= Date.now()
  ) return false;

  const idleEntry = idleActivityCache.get(getIdleActivityKey(sessionId));
  if (idleEntry && String(idleEntry.userId) === String(userId)) {
    const idleThreshold = rememberMe
      ? SESSION_IDLE_REMEMBER_ME_TIMEOUT_MS
      : ADMIN_IDLE_TIMEOUT_MS;
    const expired = isSessionExpired(
      { created_at: idleEntry.createdAt, last_activity: idleEntry.activityTs },
      idleThreshold,
      SESSION_ABSOLUTE_TIMEOUT_MS,
    );
    if (expired.expired) return false;
  }
  return true;
};

const isActiveAdminUserRecord = (user) => {
  if (!user || user.isActive === false) return false;
  if (user.isAdmin !== true && user.role !== ROLES.ADMIN) return false;
  const isVerified = user.isEmailVerified ?? user.emailVerified ?? false;
  if (isVerified === false && process.env.NODE_ENV === "production") {
    return false;
  }
  return true;
};

/**
 * Helper to check if a request comes from a verified, non-revoked admin.
 * Inspects verified req.user when protect() has run, or verifies the JWT
 * AND validates current session + admin user state from L1 auth caches
 * (failing closed on missing sessionId, cache miss, revocation, or demotion).
 */
export const isUserAdminRequest = (req) => {
  if (!req) return false;
  try {
    if (
      req.user &&
      req.user.isActive !== false &&
      (req.user.isAdmin === true || req.user.role === ROLES.ADMIN)
    ) {
      if (!req.authVerified) {
        if (req.user.sessionId) {
          const cachedSession = getLocalSessionEntry(req.user.sessionId);
          if (cachedSession && cachedSession.isActive !== true) return false;
        }
        if (req.user.id !== undefined && req.user.id !== null) {
          const cachedUser = getLocalUserEntry(req.user.id);
          if (cachedUser && !isActiveAdminUserRecord(cachedUser)) return false;
        }
      }
      return true;
    }
    // If protect() has not executed yet, cryptographically verify token AND
    // validate current session + admin status (fail-closed on stale/uncached JWT).
    const authHeader = req.headers?.authorization;
    const token =
      (authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null) ||
      req.cookies?.token;
    if (token && process.env.JWT_SECRET) {
      const decoded = verifyRequestJwt(req, token);
      const isValidTokenType =
        !decoded?.type || ["session", "web", "phone"].includes(decoded.type);
      const hasAdminClaim =
        decoded?.isAdmin === true || decoded?.role === ROLES.ADMIN;
      if (
        !isValidTokenType ||
        !hasAdminClaim ||
        !decoded?.sessionId ||
        decoded?.id === undefined ||
        decoded?.id === null
      ) {
        return false;
      }

      const rememberMe =
        decoded.rememberMe === true || decoded.remember_me === true;
      if (!isActiveSessionValidSync(decoded.sessionId, decoded.id, rememberMe)) {
        return false;
      }

      const cachedUser = getLocalUserEntry(decoded.id);
      if (!isActiveAdminUserRecord(cachedUser)) {
        return false;
      }

      return true;
    }
  } catch {
    // fail closed
  }
  return false;
};

export const authRateLimiter = rateLimit({
  windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
  max: AUTH_RATE_LIMIT_MAX,
  message: {
    success: false,
    message: "Too many authentication attempts, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  // Admin bypass restored per product requirement (user 17-09: admin not rate-limited).
  // Verified admin sessions skip auth throttling; unauthenticated login attempts still limited.
  skip: (req) => isUserAdminRequest(req),
});

// Single-admin model: USER (1) < ADMIN (2). No second tier —
// historical rows are not privileged (see isUserAdminRequest).
// requireRole() uses this; admin routes should prefer admin() instead.
export const isHigherRole = (userRole, requiredRole) => {
  const rank = { [ROLES.USER]: 1, [ROLES.ADMIN]: 2 };
  const a = rank[userRole] || 0;
  const b = rank[requiredRole] || 0;
  if (a === 0 || b === 0) return false;
  return a >= b;
};

// Protect routes - verify JWT token
/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 * @returns {Promise<void>}
 */
export const protect = async (req, res, next) => {
  // FAST-PATH / IDEMPOTENT: only when an upstream middleware has ALREADY
  // verified the JWT and marked the request with req.authVerified === true
  // (e.g. a parent admin router that ran protect first). req.user alone is
  // NOT sufficient — unverified claims must never skip verification.
  if (req.user && req.authToken && req.authVerified === true) {
    return next();
  }

  let token;
  try {
    if (req.headers.authorization?.startsWith("Bearer")) {
      token = req.headers.authorization.split(" ")[1];
    }

    if (!token && req.cookies?.token) {
      token = req.cookies.token;
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Not authorized, no token provided",
      });
    }

    // SEC-01: JWT_SECRET is validated at startup (app-port5001.js:99-109).
    // No per-request check needed — the app won't start without it.

    // HS256 pinned at both ends (all signers use jsonwebtoken's HS256 default,
    // including generateToken()). Accepting any other `alg` would reopen
    // algorithm-confusion.
    const decoded = verifyRequestJwt(req, token);

    // SECURITY FIX: Reject tokens that are not session/web tokens.
    // Prevents token type confusion (e.g., password-reset or email-verification
    // tokens being used for API access).
    if (
      decoded.type &&
      !["session", "web", "phone", undefined, null].includes(decoded.type)
    ) {
      return res.status(401).json({
        success: false,
        message: "Not authorized, invalid token type",
      });
    }

    if (!decoded.sessionId) {
      return res.status(401).json({
        success: false,
        message: "A valid device session is required",
      });
    }

    // PERF: kick off the user lookup immediately so it runs concurrently with
    // session validation below. On a cold cache these were two sequential DB
    // round trips to Postgres; on hosted DBs (Supabase) that doubles auth latency.
    let userLookupError = null;
    const userPromise = loadAuthUser(decoded.id).catch((err) => {
      userLookupError = err;
      return null;
    });

    let verifiedSessionRow = null;
    // SESSION-SEC: Verify session is still active if token contains sessionId
    // (sessionId is embedded in JWT at login via auth.controller.js)
    if (decoded.sessionId) {
      const session = await getCachedSession(decoded.sessionId, decoded.id);
      if (session !== null) {
        if (!session.isActive) {
          return res.status(401).json({
            success: false,
            message: "Your session has been revoked. Please log in again.",
          });
        }
      } else {
        // Cache miss — fall back to DB and hydrate cache.
        try {
          const sessionRow = await lookupOwnedSession(decoded);
          const sessionCheck = { rows: sessionRow ? [sessionRow] : [] };
          if (sessionCheck.rows.length === 0) {
            await setCachedSession(
              decoded.sessionId,
              { isActive: false, userId: decoded.id },
              60_000,
            );
            return res.status(401).json({
              success: false,
              message:
                "Your session has expired or been revoked. Please log in again.",
            });
          } else if (!sessionCheck.rows[0].is_active) {
            await setCachedSession(decoded.sessionId, { isActive: false, userId: decoded.id });
            return res.status(401).json({
              success: false,
              message: "Your session has been revoked. Please log in again.",
            });
          } else {
            verifiedSessionRow = sessionCheck.rows[0];
            // Cache only until the earlier of five minutes or DB expiry.
            if (!(await setCachedSession(
              decoded.sessionId,
              { isActive: true, userId: decoded.id },
              activeSessionTtlMs(verifiedSessionRow),
            ))) {
              return res.status(401).json({
                success: false,
                message: "Your session has been revoked. Please log in again.",
              });
            }
            // Reuse this exact owner-bound row for expiry/activity checking,
            // avoiding another DB read and not resetting the activity throttle.
          }
        } catch (sessionErr) {
          if (sessionErr.code === "42P01") {
            // SECURITY: a missing user_sessions table means revocation cannot
            // be verified. Fail closed in production instead of granting a
            // temporary authenticated pass.
            if (process.env.NODE_ENV === "production") {
              logger.error(
                "[Auth] user_sessions table missing in production; denying request",
              );
              return res.status(503).json({
                success: false,
                code: "SERVICE_UNAVAILABLE",
                message: "Service temporarily unavailable. Please try again.",
              });
            }
            // Non-production only: local/test databases may predate the
            // user_sessions migration, so allow a short provisional pass.
            logger.warn(
              "[Auth] user_sessions table missing, skipping session check (non-production only)",
            );
            await setCachedSession(
              decoded.sessionId,
              { isActive: true, provisional: true, userId: decoded.id },
              60_000,
            );
          } else if (isTransientDbError(sessionErr)) {
            logger.warn(
              "[Auth] Session validation temporarily unavailable:",
              sessionErr.message,
            );
            return res.status(503).json({
              success: false,
              code: "SERVICE_UNAVAILABLE",
              message: "Service temporarily unavailable. Please try again.",
            });
          } else {
            logger.error(
              "[Auth] Session validation query failed (fatal):",
              sessionErr.message,
            );
            throw sessionErr;
          }
        }
      }
    }

    const user = await userPromise;
    if (userLookupError) {
      if (isTransientDbError(userLookupError)) {
        // Transient infra failure — keep the session alive, ask client to retry.
        logger.warn(
          "[Auth] User lookup temporarily unavailable during protect check:",
          userLookupError.message,
        );
        return res.status(503).json({
          success: false,
          code: "SERVICE_UNAVAILABLE",
          message: "Service temporarily unavailable. Please try again.",
        });
      }
      throw userLookupError;
    }

    if (!user) {
      // Cache was empty on this path (userPromise already tried cache + DB).
      return res.status(401).json({
        success: false,
        message: "Not authorized, user no longer exists",
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Account is deactivated. Please contact support.",
      });
    }

    // LOW-01 FIX: Check both field name variants (emailVerified / isEmailVerified)
    // Google OAuth users have isEmailVerified: true; the field name depends on the DB adapter
    // Dev/test relaxation: NODE_ENV !== 'production' auto-verifies registrations,
    // so the gate only applies in production (or when mailer is configured).
    const isVerified = user.isEmailVerified ?? user.emailVerified ?? false;
    if (isVerified === false && process.env.NODE_ENV === "production") {
      return res.status(403).json({
        success: false,
        message: "Please verify your email to continue.",
      });
    }

    const decryptedUser = decryptUserPii(user);
    const { password, ...userWithoutPassword } = decryptedUser;
    const isAdmin =
      decryptedUser.role === ROLES.ADMIN || decryptedUser.isAdmin === true;

    req.user = {
      ...userWithoutPassword,
      isAdmin,
      role: decryptedUser.role,
      sessionId: decoded.sessionId || null,
      // PRO-STATE (audit 17-09-2026 item 4): canonical pro flag derived from
      // the real source (users.is_pro_user + pro_expiry + pass_type via the
      // shared isProUser() helper). Previously proPass/aiRateLimiter read
      // req.user.isProUser which was never set here, so pro checks always
      // failed. Additive fields only — existing req.user shape unchanged.
      // Admins are entitled (mirrors shared helper semantics).
      isProUser: isProUserHelper(decryptedUser) || isAdmin,
    };
    // Snake_case/camelCase aliases for consumers that read raw row variants
    // (achievements routes, TestPolicyEngine resolveUserEntitlement).
    req.user.is_pro_user = req.user.isProUser;
    req.user.isPro = req.user.isProUser;
    req.authToken = token;
    // Server-side session expiry (idle + absolute) for all sessions.
    // enforceSessionExpiry() is fail-closed: any DB/lookup error returns 503.
    try {
      await runWithRequestIdentity({ userId: decoded.id }, () =>
        enforceSessionExpiry(decoded, req.user, verifiedSessionRow),
      );
    } catch (expiryErr) {
      if (expiryErr && expiryErr.sessionExpired) {
        return res.status(401).json({
          success: false,
          code:
            expiryErr.reason === "absolute"
              ? "SESSION_EXPIRED"
              : "SESSION_IDLE_TIMEOUT",
          message:
            expiryErr.reason === "absolute"
              ? "Session expired. Please sign in again."
              : "Session expired due to inactivity",
        });
      }
      if (
        expiryErr &&
        (expiryErr.statusCode === 503 ||
          expiryErr.code === "SERVICE_UNAVAILABLE" ||
          expiryErr.isTransient)
      ) {
        return res.status(503).json({
          success: false,
          code: "SERVICE_UNAVAILABLE",
          message: "Session validation temporarily unavailable. Please retry.",
        });
      }
      throw expiryErr;
    }

    // Only mark the request after *all* checks including expiry succeeded.
    req.authVerified = true;
    // RLS: run downstream handlers with this request's DB identity so every
    // pooled query in the chain evaluates user-scoped policies correctly.
    // SET LOCAL scoping (pool wrapper / withTransaction) guarantees no leak.
    return runWithRequestIdentity(
      { userId: req.user.id, isAdmin: req.user.isAdmin === true },
      () => next(),
    );
  } catch (error) {
    // A transient DB/infra failure (connection reset, DB booting during a
    // restart, DNS blip) must NOT be reported as an authentication failure.
    // Treat the JWT as still-valid and ask the client to retry — otherwise a
    // brief backend warmup would appear as a mass logout to all users whose
    // requests land in that window.
    if (isTransientDbError(error)) {
      logger.warn(
        "[Auth] Protect check temporarily unavailable; returning 503:",
        error.message,
      );
      return res.status(503).json({
        success: false,
        code: "SERVICE_UNAVAILABLE",
        message: "Service temporarily unavailable. Please try again.",
      });
    }
    // Definitive auth failure (bad signature, expired JWT, deactivated user, etc.)
    return res.status(401).json({
      success: false,
      message: "Not authorized, token failed",
    });
  }
};

export const auth = protect;

/**
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 * @returns {Promise<void>}
 */
/**
 * QUESTION ENGINE FIX #5 (HIGH): question/answer images are served from the
 * `/uploads` and `/storage` static directories. Those directories were mounted
 * as public `express.static`, so anyone with the URL could fetch exam question
 * images and solution images without authentication. This middleware guards
 * image requests: a valid session (JWT via Bearer header OR httpOnly cookie,
 * with an active session) is required. Avatars/banners remain on the separate
 * public `/assets/avatar` route and are intentionally not guarded.
 *
 * Note: this enforces authentication + active-user + email-verification
 * (production) so deactivated users cannot fetch guarded imagery, but it does
 * not require admin — authenticated students can still load images inside a
 * test. Unauthenticated requests are rejected with 401.
 */
export const requireImageAuth = async (req, res, next) => {
  let token;
  try {
    if (req.headers.authorization?.startsWith("Bearer")) {
      token = req.headers.authorization.split(" ")[1];
    }
    if (!token && req.cookies?.token) {
      token = req.cookies.token;
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Authentication required to view this asset",
      });
    }

    const decoded = verifyRequestJwt(req, token);
    if (
      decoded.type &&
      !["session", "web", "phone", undefined, null].includes(decoded.type)
    ) {
      return res.status(401).json({
        success: false,
        message: "Not authorized, invalid token type",
      });
    }

    if (!decoded.sessionId) {
      return res.status(401).json({
        success: false,
        message: "A valid device session is required",
      });
    }

    try {
      if (!(await verifyAuxiliarySession(decoded))) {
        return res.status(401).json({ success: false, message: "Session revoked" });
      }
    } catch (sessionErr) {
      if (sessionErr.code === "42P01" && process.env.NODE_ENV !== "production") {
        logger.warn("[ImageAuth] user_sessions table missing in development");
      } else if (isTransientDbError(sessionErr) || sessionErr.code === "42P01") {
        return res.status(503).json({
          success: false,
          code: "SERVICE_UNAVAILABLE",
          message: "Service temporarily unavailable. Please try again.",
        });
      } else {
        return res.status(401).json({ success: false, message: "Session revoked" });
      }
    }

    // USER-SEC (audit 17-09-2026 item 3): a valid session alone is not enough —
    // deactivated/removed/unverified users must not fetch guarded imagery.
    // Mirrors the protect() user checks (existence, isActive, email-verified
    // in production). Fail-closed: any outcome other than a verified active
    // user rejects the asset request.
    const imgUser = await loadAuthUser(decoded.id);
    if (!imgUser) {
      return res
        .status(401)
        .json({ success: false, message: "Session revoked" });
    }
    if (imgUser.isActive === false) {
      return res.status(403).json({
        success: false,
        message: "Account is deactivated. Please contact support.",
      });
    }
    const imgVerified =
      imgUser.isEmailVerified ?? imgUser.emailVerified ?? false;
    if (imgVerified === false && process.env.NODE_ENV === "production") {
      return res.status(403).json({
        success: false,
        message: "Please verify your email to continue.",
      });
    }
    // Attach minimal verified identity for downstream logging (additive only).
    const { password: _imgPw, ...imgWithoutPassword } = decryptUserPii(imgUser);
    req.user = {
      ...imgWithoutPassword,
      isAdmin: imgUser.role === ROLES.ADMIN || imgUser.isAdmin === true,
      role: imgUser.role,
      sessionId: decoded.sessionId || null,
      isProUser: isProUserHelper(imgUser),
    };
    req.user.is_pro_user = req.user.isProUser;
    req.user.isPro = req.user.isProUser;

    // RLS: image requests run pooled queries downstream — same identity rule.
    return runWithRequestIdentity(
      { userId: req.user.id, isAdmin: req.user.isAdmin === true },
      () => next(),
    );
  } catch {
    return res.status(401).json({
      success: false,
      message: "Authentication required to view this asset",
    });
  }
};

export const optionalAuth = async (req, res, next) => {
  let token;
  try {
    if (req.headers.authorization?.startsWith("Bearer")) {
      token = req.headers.authorization.split(" ")[1];
    } else if (req.cookies?.token) {
      token = req.cookies.token;
    }

    if (token && process.env.JWT_SECRET) {
      const decoded = verifyRequestJwt(req, token);

      // SECURITY (audit 17-09-2026 item 2): mirror protect() — non-session
      // token types (password-reset, email-verification, 2fa-pending, refresh
      // replays) must NEVER attach a user. Mark explicitly and continue as
      // anonymous so callers can distinguish "no token" from "wrong token".
      if (
        decoded.type &&
        !["session", "web", "phone", undefined, null].includes(decoded.type)
      ) {
        req.authError = "invalid_token_type";
        req.anonymousReason = "invalid_token_type";
        return next();
      }

      if (!decoded.sessionId) {
        req.authError = "missing_session";
        req.anonymousReason = "missing_session";
        return next();
      }

      // Use the same owner-bound, revocation-aware cache as protect and
      // hydrate a verified DB miss. Public routes remain anonymous on auth
      // failure, never silently authenticate when the session table is down.
      let sessionValid;
      try {
        sessionValid = await verifyAuxiliarySession(decoded);
      } catch (sessionErr) {
        if (sessionErr.code === "42P01" && process.env.NODE_ENV !== "production") {
          sessionValid = true;
        } else {
          logger.error("[Auth] Session validation query failed:", sessionErr.message);
          throw sessionErr;
        }
      }

      if (!sessionValid) {
        // EXPLICIT anonymous (audit 17-09-2026 item 2): a revoked/missing
        // session must never silently downgrade to anonymous. 401 is NOT
        // returned here because optionalAuth guards public routes (series,
        // tests, community) where a stale token must still see public
        // content — but the revocation is marked explicitly via req.authError
        // / req.anonymousReason instead of a bare next().
        req.authError = "session_revoked";
        req.anonymousReason = "session_revoked";
        // SEC-05 FIX: Clear stale auth cookies on the response so the browser drops
        // the revoked token and does not repeatedly submit it on subsequent requests.
        if (typeof res?.clearCookie === "function") {
          try {
            clearAuthCookies(res);
          } catch {
            // Best effort cookie cleanup
          }
        }
        return next();
      }

      const user = await loadAuthUser(decoded.id);
      const isVerified = user
        ? (user.isEmailVerified ?? user.emailVerified ?? false)
        : false;
      if (
        user &&
        user.isActive !== false &&
        (isVerified === true || process.env.NODE_ENV !== "production")
      ) {
        const { password, ...userWithoutPassword } = user;
        const optIsAdmin = user.role === ROLES.ADMIN || user.isAdmin === true;
        req.user = {
          ...userWithoutPassword,
          isAdmin: optIsAdmin,
          role: user.role,
          sessionId: decoded.sessionId || null,
          // PRO-STATE: same canonical flag as protect() (see item 4 above).
          isProUser: isProUserHelper(user) || optIsAdmin,
        };
        req.user.is_pro_user = req.user.isProUser;
        req.user.isPro = req.user.isProUser;
      } else if (token) {
        // Token present but no user attached — mark why (never silent).
        if (!user) req.authError = req.authError || "user_not_found";
        else if (user.isActive === false)
          req.authError = req.authError || "account_deactivated";
        else req.authError = req.authError || "email_unverified";
        req.anonymousReason = req.authError;
      }
    }

    // RLS: only an attached verified user establishes a DB identity;
    // anonymous paths keep today's (service-role) behavior.
    if (req.user) {
      return runWithRequestIdentity(
        { userId: req.user.id, isAdmin: req.user.isAdmin === true },
        () => next(),
      );
    }
    next();
  } catch (error) {
    // SEC-03: Differentiate error types so frontend can distinguish
    // "logged out" from "session expired" or "token tampered".
    if (error instanceof jwt.TokenExpiredError) {
      req.authError = "token_expired";
    } else if (error instanceof jwt.JsonWebTokenError) {
      req.authError = "invalid_token";
    }
    next();
  }
};

/**
 * Canonical authorization chain (single-admin model):
 *   protect -> admin                    // any admin (ADMIN role + isAdmin)
 *   protect -> requireRole(ROLES.ADMIN)  // exact-match only, no hierarchy
 *   protect -> proPass                  // pro-entitled users (see below)
 * Always run protect() (or equivalent verified-auth) first — these guards
 * read req.user set by verified JWTs and enforce (never bypass).
 */
export const admin = (req, res, next) => {
  if (req.user && req.user.isAdmin) {
    next();
  } else {
    res.status(403).json({
      success: false,
      message: "Not authorized as admin",
    });
  }
};

export const requireRole = (requiredRole) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Not authenticated",
      });
    }

    if (isHigherRole(req.user.role, requiredRole)) {
      next();
    } else {
      res.status(403).json({
        success: false,
        message: `Access denied. Required role: ${requiredRole}`,
      });
    }
  };
};

export const proPass = (req, res, next) => {
  // Re-evaluate the same server-side policy rather than bypassing expiry
  // via an already-present legacy flag.
  const u = req.user;
  if (isProUserHelper(u)) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: "Pro Pass required for this resource",
  });
};
