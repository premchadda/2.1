import crypto from "crypto";
import path from "path";
import jwt from "jsonwebtoken";
import { secretsEqual } from "./origin.middleware.js";
import { dbHelpers } from "../infrastructure/database/postgres-helpers.js";
import {
  getRedisClient,
  isRedisReady,
} from "../infrastructure/cache/redisClient.js";
import logger from "../infrastructure/logger/logger.js";

// ============================================================
// FIX 2.8: CSRF Token Store — Redis Primary, No Silent Fallback
//
// Previous: fell back to in-memory Map when DB failed.
// Problem: per-instance storage breaks multi-instance deploys.
//
// New approach:
// 1. Try database (primary)
// 2. Try Redis (secondary)
// 3. In production, reject if both fail (no silent fallback)
// 4. In development, allow memory fallback with warning
//
// The csrfTokensMemory Map is kept ONLY for grace-period
// prev: tokens (inherently per-instance, short-lived).
// ============================================================

// Grace-period prev: tokens only (NOT for primary storage)
export const csrfTokensMemory = new Map();
const CSRF_MAX_MEMORY_TOKENS = 500;
const CSRF_TOKEN_TTL = 24 * 60 * 60 * 1000; // 24 hours

// CSRF token lifecycle configuration
export const CSRF_TOKEN_EXPIRY_MS = CSRF_TOKEN_TTL;
export const CSRF_TOKEN_CLEANUP_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

function cleanupCsrfTokens() {
  const now = Date.now();
  for (const [key, val] of csrfTokensMemory) {
    if (now - val.createdAt > CSRF_TOKEN_TTL) {
      csrfTokensMemory.delete(key);
    }
  }
  if (csrfTokensMemory.size > CSRF_MAX_MEMORY_TOKENS) {
    const keysIter = csrfTokensMemory.keys();
    while (csrfTokensMemory.size > CSRF_MAX_MEMORY_TOKENS) {
      csrfTokensMemory.delete(keysIter.next().value);
    }
  }
}

// Instance fallback pepper generated at boot if env var not configured (cryptographic isolation from JWT_SECRET)
const DEFAULT_INSTANCE_PEPPER = crypto.randomBytes(32).toString("hex");

// HMAC pepper for auth token hashing — prefer dedicated CSRF_HMAC_PEPPER / CSRF_PEPPER,
// then shared CSRF_SECRET (with domain separation) so multi-replica pods agree;
// never reuse JWT_SECRET and only use randomBytes as last-resort single-process fallback.
const getCsrfPepper = () => {
  if (process.env.CSRF_HMAC_PEPPER) return process.env.CSRF_HMAC_PEPPER;
  if (process.env.CSRF_PEPPER) return process.env.CSRF_PEPPER;
  if (process.env.CSRF_SECRET) {
    return crypto
      .createHmac("sha256", process.env.CSRF_SECRET)
      .update("trstprep:csrf-auth-hash-pepper:v1")
      .digest("hex");
  }
  return DEFAULT_INSTANCE_PEPPER;
};

const hashAuthToken = (authToken) => {
  const pepper = getCsrfPepper();
  return crypto.createHmac("sha256", pepper).update(authToken).digest("hex");
};

// The trusted API derives this hash server-side. The transaction-local scope
// keeps reused connections from seeing token rows for a different request.
const queryCsrfToken = (hash, sql, params = [hash]) =>
  dbHelpers.withTransaction(async (client) => {
    await client.query("SELECT set_config('app.csrf_token_hash', $1, true)", [
      hash,
    ]);
    return client.query(sql, params);
  });

// L5: timing-safe CSRF token compare — never use `!==` here (length/content
// timing leak). Shared helper from origin.middleware.js.
const csrfTokensEqual = (a, b) => secretsEqual(a, b);

// Generate CSRF token
export const generateCsrfToken = () => {
  return crypto.randomBytes(32).toString("hex");
};

// Store CSRF token: DB (UPSERT ON CONFLICT) -> Redis -> reject (prod) / memory (dev)
// Uses HMAC pepper and atomic UPSERT to avoid race/duplicate rows.
export const storeCsrfToken = async (authToken, csrfToken) => {
  const expiresAt = new Date(Date.now() + CSRF_TOKEN_EXPIRY_MS).toISOString();
  const authTokenHash = hashAuthToken(authToken);

  // 1. Try database — atomic UPSERT ON CONFLICT (auth_token_hash)
  try {
    await queryCsrfToken(
      authTokenHash,
      `INSERT INTO csrf_tokens (auth_token_hash, csrf_token, expires_at, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (auth_token_hash) DO UPDATE SET
         csrf_token = EXCLUDED.csrf_token,
         expires_at = EXCLUDED.expires_at,
         created_at = EXCLUDED.created_at`,
      [authTokenHash, csrfToken, expiresAt, new Date().toISOString()],
    );
    // Also persist the previous token in DB so grace period survives restarts
    await storePrevCsrfToken(authTokenHash);
    csrfTokensMemory.set(authTokenHash, {
      token: csrfToken,
      expiresAt: Date.now() + CSRF_TOKEN_EXPIRY_MS,
      createdAt: Date.now(),
    });
    return true;
  } catch (dbError) {
    // If ON CONFLICT fails due to missing unique constraint, fallback to DELETE+INSERT
    if (dbError && dbError.code === "42P10") {
      try {
        await queryCsrfToken(
          authTokenHash,
          "DELETE FROM csrf_tokens WHERE auth_token_hash = $1",
        );
        await queryCsrfToken(
          authTokenHash,
          `INSERT INTO csrf_tokens (auth_token_hash, csrf_token, expires_at, created_at) VALUES ($1,$2,$3,$4)`,
          [authTokenHash, csrfToken, expiresAt, new Date().toISOString()],
        );
        await storePrevCsrfToken(authTokenHash);
        csrfTokensMemory.set(authTokenHash, {
          token: csrfToken,
          expiresAt: Date.now() + CSRF_TOKEN_EXPIRY_MS,
          createdAt: Date.now(),
        });
        return true;
      } catch (fallbackErr) {
        logger.warn(
          "CSRF database fallback store failed:",
          fallbackErr.message,
        );
      }
    } else {
      logger.warn("CSRF database storage failed:", dbError.message);
    }
  }

  // 2. Try Redis
  const redis = getRedisClient();
  if (redis) {
    try {
      const ttlSeconds = Math.floor(CSRF_TOKEN_EXPIRY_MS / 1000);
      await redis.setex(`csrf:${authTokenHash}`, ttlSeconds, csrfToken);
      // Also persist prev token in Redis
      await storePrevCsrfToken(authTokenHash);
      csrfTokensMemory.set(authTokenHash, {
        token: csrfToken,
        expiresAt: Date.now() + CSRF_TOKEN_EXPIRY_MS,
        createdAt: Date.now(),
      });
      return true;
    } catch (redisError) {
      logger.warn("CSRF Redis storage failed:", redisError.message);
    }
  }

  // 3. Production: reject (no silent memory fallback)
  if (process.env.NODE_ENV === "production") {
    logger.error(
      "CSRF: Both DB and Redis unavailable in production. Token NOT stored.",
    );
    return false;
  }

  // 4. Development only: memory fallback with size enforcement
  logger.warn("CSRF: Using in-memory fallback (development only).");
  if (csrfTokensMemory.size >= CSRF_MAX_MEMORY_TOKENS) {
    const firstKey = csrfTokensMemory.keys().next().value;
    csrfTokensMemory.delete(firstKey);
  }
  csrfTokensMemory.set(authTokenHash, {
    token: csrfToken,
    expiresAt: Date.now() + CSRF_TOKEN_EXPIRY_MS,
    createdAt: Date.now(),
  });
  return true;
};

// Persist previous CSRF tokens (for grace period) into DB/Redis so they
// survive server restarts. Called after a successful rotation.
async function storePrevCsrfToken(authTokenHash) {
  const prevEntry = csrfTokensMemory.get(`prev:${authTokenHash}`);
  if (!prevEntry) return;

  const items = Array.isArray(prevEntry) ? prevEntry : [prevEntry];
  const now = Date.now();
  const validItems = items.filter(
    (item) => item && item.token && item.expiresAt > now,
  );
  if (validItems.length === 0) return;

  const prevHashKey = hashAuthToken(`prev:${authTokenHash}`);

  // Try DB — UPSERT to avoid duplicate key errors on repeated grace writes
  try {
    for (const item of validItems) {
      if (item && item.token) {
        await queryCsrfToken(
          prevHashKey,
          `INSERT INTO csrf_tokens (auth_token_hash, csrf_token, expires_at, created_at)
           VALUES ($1,$2,$3,$4)
           ON CONFLICT (auth_token_hash) DO UPDATE SET
             csrf_token = EXCLUDED.csrf_token,
             expires_at = EXCLUDED.expires_at`,
          [
            prevHashKey,
            item.token,
            new Date(item.expiresAt).toISOString(),
            new Date().toISOString(),
          ],
        );
      }
    }
  } catch {
    // Ignore duplicate or cleanup errors
  }

  // Try Redis
  const redis = getRedisClient();
  if (redis) {
    try {
      const ttlSeconds = Math.floor(CSRF_GRACE_PERIOD_MS / 1000);
      for (const item of validItems) {
        if (item && item.token) {
          await redis.sadd(`csrf:prev:${authTokenHash}`, item.token);
        }
      }
      await redis.expire(`csrf:prev:${authTokenHash}`, ttlSeconds);
    } catch {
      // Ignore
    }
  }
}

// Retrieve CSRF token: DB-first -> Redis -> memory (grace/dev fallback)
export const getCsrfToken = async (authToken) => {
  const authTokenHash = hashAuthToken(authToken);

  // 1. Fast path: In-memory cache (0ms lookup)
  const memoryRecord = csrfTokensMemory.get(authTokenHash);
  if (memoryRecord && memoryRecord.expiresAt > Date.now()) {
    return memoryRecord.token;
  }

  // 2. Fast path: Redis (sub-millisecond)
  const redis = getRedisClient();
  if (redis) {
    try {
      const key = `csrf:${authTokenHash}`;
      const [cached, remainingTtl] = await Promise.all([
        redis.get(key),
        redis.pttl(key),
      ]);
      if (cached && remainingTtl > 0) {
        csrfTokensMemory.set(authTokenHash, {
          token: cached,
          expiresAt: Date.now() + Math.min(remainingTtl, CSRF_TOKEN_EXPIRY_MS),
          createdAt: Date.now(),
        });
        return cached;
      }
    } catch (redisError) {
      logger.warn("CSRF Redis lookup failed:", redisError.message);
    }
  }

  // 3. Fallback: Database (on cold start or cache miss)
  try {
    const {
      rows: [record],
    } = await queryCsrfToken(
      authTokenHash,
      "SELECT csrf_token, expires_at FROM csrf_tokens WHERE auth_token_hash = $1 AND expires_at > NOW()",
    );
    if (record) {
      const token = record.csrfToken || record.csrf_token;
      const expiresAt = record.expiresAt || record.expires_at;
      // Hydrate memory cache for next lookup without extra DB hit
      csrfTokensMemory.set(authTokenHash, {
        token,
        expiresAt:
          new Date(expiresAt).getTime() || Date.now() + CSRF_TOKEN_EXPIRY_MS,
        createdAt: Date.now(),
      });
      return token;
    }
  } catch (dbError) {
    logger.warn("CSRF database lookup failed:", dbError.message);
  }

  return null;
};

// Delete CSRF token (for logout)
export const deleteCsrfToken = async (authToken) => {
  const authTokenHash = hashAuthToken(authToken);
  try {
    await queryCsrfToken(
      authTokenHash,
      "DELETE FROM csrf_tokens WHERE auth_token_hash = $1",
    );
  } catch (error) {
    logger.warn("CSRF token deletion failed:", error.message);
  }
  csrfTokensMemory.delete(authTokenHash);
  csrfTokensMemory.delete(`prev:${authTokenHash}`);
  const redis = getRedisClient();
  if (redis) {
    try {
      await redis.del(`csrf:${authTokenHash}`, `csrf:prev:${authTokenHash}`);
    } catch {
      /* Authentication independently rejects revoked sessions. */
    }
  }
};

// Cleanup expired CSRF tokens (run periodically)
export const cleanupExpiredCsrfTokens = async () => {
  try {
    await dbHelpers.deleteMany("csrf_tokens", {
      expires_at: { $lt: new Date().toISOString() },
    });

    // Also cleanup memory fallback
    const now = Date.now();
    for (const [key, value] of csrfTokensMemory.entries()) {
      if (value.expiresAt < now) {
        csrfTokensMemory.delete(key);
      }
    }
  } catch (error) {
    logger.error("CSRF token cleanup failed:", error.message);
  }
};

// Run cleanup periodically — unref() so it doesn't block process.exit in tests
// LOW-02 FIX: Export so it can be cleared on graceful shutdown
// PERF FIX: previously this interval only purged the in-memory map, so expired
// rows accumulated in csrf_tokens forever (3,162/3,166 zombie rows observed).
// cleanupExpiredCsrfTokens uses the expires_at index, so the DB purge is cheap.
export const csrfCleanupInterval = setInterval(async () => {
  cleanupCsrfTokens();
  await cleanupExpiredCsrfTokens();
}, CSRF_TOKEN_CLEANUP_INTERVAL_MS);
csrfCleanupInterval.unref();

// CSRF validation middleware
// Accept previous tokens for a 5-minute rolling grace period to support concurrent requests & bulk jobs
export const CSRF_GRACE_PERIOD_MS = 5 * 60 * 1000; // 5 minutes

// Look up if a CSRF token is valid among recently rotated tokens across all storage layers (memory -> Redis -> DB)
// SEC-07 FIX: Redis set lookup is prioritized over DB so multi-instance deployments validate grace-period tokens seamlessly
async function isRecentCsrfToken(authTokenHash, csrfToken) {
  if (!csrfToken) return false;

  // 1. Memory check (fast path - 0ms instance cache)
  const list = csrfTokensMemory.get(`prev:${authTokenHash}`);
  if (Array.isArray(list)) {
    const now = Date.now();
    if (
      list.some(
        (item) => item && item.token === csrfToken && item.expiresAt > now,
      )
    ) {
      return true;
    }
  } else if (list && list.token === csrfToken && list.expiresAt > Date.now()) {
    return true;
  }

  // 2. Redis check (distributed multi-instance grace-period set)
  if (typeof isRedisReady === "function" ? isRedisReady() : true) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const isMember = await redis.sismember(
          `csrf:prev:${authTokenHash}`,
          csrfToken,
        );
        if (Number(isMember) === 1) return true;
      } catch (err) {
        logger.debug("[csrf] best-effort redis check failed", err?.message);
      }
    }
  }

  // 3. Database check (HMAC peppered persistent fallback)
  const prevHashKey = hashAuthToken(`prev:${authTokenHash}`);
  try {
    const {
      rows: [record],
    } = await queryCsrfToken(
      prevHashKey,
      "SELECT csrf_token FROM csrf_tokens WHERE auth_token_hash = $1 AND expires_at > NOW()",
    );
    if (record && csrfTokensEqual(record.csrf_token, csrfToken)) return true;
  } catch (err) {
    logger.debug("[csrf] best-effort token check failed", err?.message);
  }

  return false;
}

export const setCsrfCookie = (res, token) => {
  if (!res || !res.cookie) return;
  try {
    const cookieDomain = process.env.COOKIE_DOMAIN?.trim();
    const isProduction = ["production", "staging"].includes(
      process.env.NODE_ENV,
    );
    const cookieSecure = isProduction || process.env.COOKIE_SECURE === "true";
    res.cookie("_csrf_token", token, {
      path: "/",
      sameSite: "lax",
      secure: cookieSecure,
      httpOnly: false, // Accessible by JavaScript so getCsrfToken() can read it
      maxAge: CSRF_TOKEN_EXPIRY_MS,
      ...(cookieDomain ? { domain: cookieDomain } : {}),
    });
  } catch {
    // ignore cookie serialization errors
  }
};

export const extractCsrfToken = (req) => {
  // Neutralize cookie-ingestion CSRF bypass:
  // Under no circumstances accept tokens from req.cookies['XSRF-TOKEN'] or req.cookies['_csrf_token'].
  // Only accept from custom headers (x-csrf-token, x-xsrf-token, csrf-token) or body._csrf.
  return (
    req.headers?.["x-csrf-token"] ||
    req.headers?.["x-xsrf-token"] ||
    req.headers?.["csrf-token"] ||
    req.body?._csrf
  );
};

const csrfBootstrap = new Map();
async function getOrCreateCsrfToken(authToken) {
  const key = hashAuthToken(authToken);
  const pending = csrfBootstrap.get(key);
  if (pending) return pending;
  const operation = (async () => {
    const existing = await getCsrfToken(authToken);
    if (existing) return existing;
    const fresh = generateCsrfToken();
    return (await storeCsrfToken(authToken, fresh)) ? fresh : null;
  })();
  csrfBootstrap.set(key, operation);
  try {
    return await operation;
  } finally {
    if (csrfBootstrap.get(key) === operation) csrfBootstrap.delete(key);
  }
}

// Match protect(): an explicit Bearer credential wins; otherwise use the
// session cookie. If protect already ran, use its verified credential.
const extractAccessToken = (req) => {
  if (req.authVerified === true && req.user && req.authToken) {
    return req.authToken;
  }
  const header = req.headers?.authorization;
  const bearer =
    typeof header === "string" && header.startsWith("Bearer")
      ? header.split(" ")[1]
      : null;
  return bearer || req.cookies?.token;
};

const isIdentityClaim = (value) =>
  (typeof value === "string" && value.trim().length > 0) ||
  (typeof value === "number" && Number.isSafeInteger(value));

// This is an allocation gate, not authentication. Many public routers run
// CSRF before protect(); arbitrary input must never trigger storage reads or
// writes. Verify the credential locally, without another session/user DB
// lookup or marking the request authenticated. protect/optionalAuth still
// enforce revocation, ownership, expiry and account state downstream.
const hasSignedAccessIdentity = (req, token) => {
  if (typeof token !== "string" || !token) return false;
  if (req.authVerified === true && req.user && req.authToken === token) {
    return true;
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ["HS256"],
    });
    return (
      (decoded.type == null ||
        ["session", "web", "phone"].includes(decoded.type)) &&
      isIdentityClaim(decoded.id) &&
      isIdentityClaim(decoded.sessionId)
    );
  } catch {
    return false;
  }
};

export const validateCsrfToken = async (req, res, next) => {
  const authToken = extractAccessToken(req);

  // For GET/HEAD/OPTIONS: ensure a CSRF token exists so the client can
  // include it on subsequent mutation requests. This solves the "first
  // mutation fails because no token was ever set" bootstrapping problem.
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    if (hasSignedAccessIdentity(req, authToken)) {
      const existingToken = await getOrCreateCsrfToken(authToken);
      if (existingToken) {
        res.set("X-CSRF-Token", existingToken);
        setCsrfCookie(res, existingToken);
      }
    }
    return next();
  }

  // Skip CSRF for public stateless auth routes and webhook callbacks.
  // Match strictly against normalized originalUrl (resolving relative dot segments '..' and duplicate slashes)
  // so path traversal (/api/auth/login/../../api/tests) or relative prefix collisions (/api/auth/login-evil)
  // can never bypass CSRF validation.
  // NOTE: Administrative routes (/api/admin/*), 2FA state changes, and session/payment overrides REQUIRE CSRF.
  const rawUrl = (req.originalUrl || "").split("?")[0];
  const normalizedUrl = path.posix.normalize(rawUrl).replace(/\/+$/, "") || "/";

  const CSRF_EXEMPT_ROUTES = [
    "/api/auth/login",
    "/api/auth/logout",
    "/auth/logout",
    "/api/auth/register",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/auth/verify-email",
    "/api/auth/google",
    "/api/auth/login/2fa",
    "/api/auth/2fa/status",
    "/api/auth/resend-verification",
    "/api/payments/webhook",
    "/api/webhooks/razorpay",
  ];

  const isPublicAuthOrWebhook =
    !normalizedUrl.startsWith("/api/admin") &&
    CSRF_EXEMPT_ROUTES.some(
      (p) => normalizedUrl === p || normalizedUrl.startsWith(`${p}/`),
    );

  if (isPublicAuthOrWebhook) {
    return next();
  }

  const csrfToken = extractCsrfToken(req);

  if (!authToken && !req.headers?.authorization && !req.cookies?.token) {
    // No credentials, let the downstream route decide if anonymous is allowed.
    return next();
  }

  // Invalid credentials must not turn into a CSRF recovery token (or reach
  // a mutation as an anonymous request). A genuine session with missing or
  // mismatched CSRF still gets the existing 403 recovery handshake below.
  if (!hasSignedAccessIdentity(req, authToken)) {
    return res.status(401).json({
      success: false,
      message: "Not authorized, invalid access token",
    });
  }

  const storedToken = await getCsrfToken(authToken);
  const currentValid = Boolean(
    csrfToken && csrfTokensEqual(csrfToken, storedToken),
  );
  // A matching session-bound token needs no predecessor storage call.
  const previousValid =
    !currentValid &&
    Boolean(storedToken && csrfToken) &&
    (await isRecentCsrfToken(hashAuthToken(authToken), csrfToken));
  if (!currentValid && !previousValid) {
    // Generate/fetch fresh token and send in response so client can immediately self-heal and retry
    const recoveryToken =
      storedToken || (await getOrCreateCsrfToken(authToken));
    if (!recoveryToken) {
      return res.status(503).json({
        success: false,
        code: "CSRF_STORAGE_UNAVAILABLE",
        message: "Unable to initialize request protection",
      });
    }
    logger.info(
      { code: "INVALID_CSRF_TOKEN", method: req.method },
      "[csrf] request rejected",
    );
    res.set("X-CSRF-Token", recoveryToken);
    setCsrfCookie(res, recoveryToken);
    return res.status(403).json({
      success: false,
      code: "INVALID_CSRF_TOKEN",
      message: "Invalid CSRF token",
    });
  }

  if (previousValid) {
    res.set("X-CSRF-Token", storedToken);
    setCsrfCookie(res, storedToken);
  }
  // Synchronizer token remains bound to this auth token until its original
  // expiry, login/refresh, or logout. Per-request rotation races concurrent
  // saves/heartbeats and forces unnecessary remote writes.
  return next();
};
