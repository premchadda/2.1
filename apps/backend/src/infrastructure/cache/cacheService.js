import {
  getRedisClient,
  isRedisReady,
  recordRedisFailure,
  recordRedisSuccess,
} from "./redisClient.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import logger from "../logger/logger.js";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, "..", "..", "..");

const localCache = new Map();
const LOCAL_CACHE_MAX = 1000;
const MEMORY_CACHE_TTL = 5 * 60 * 1000;

// Explicit allowlist of application cache key prefixes used by cacheService /
// responseCache / swrCache. clearAllCaches() scans ONLY these prefixes (plus
// any namespace actually passed to setCache() at runtime) and NEVER scans "*"
// so BullMQ (bull:*), rate limiters (rl:*), sessions (sess:*), Socket.IO,
// scheduler locks, and CSRF tokens sharing REDIS_URL are never wiped.
const APP_CACHE_NAMESPACES = Object.freeze([
  "admin-analytics",
  "admin-analytics-cohort",
  "admin-analytics-engagement",
  "admin-analytics-funnel",
  "admin-audit-logs",
  "admin-audit-stats",
  "admin-backups",
  "admin-mod-doubts",
  "admin-mod-stats",
  "admin-navigation",
  "admin-payment-stats",
  "admin-questions-stats",
  "admin-recent-activity",
  "admin-section-aliases",
  "admin-sections",
  "admin-sections-batch",
  "admin-settings",
  "admin-stages-counts",
  "admin-stages-list",
  "admin-stats",
  "admin-tag-configs",
  "admin-test-categories",
  "admin-test-series-list",
  "admin-tests-list",
  "admin-tests-orphaned",
  "auth-me",
  "bookmarks-list",
  "curriculum",
  "doubts",
  "exam-categories",
  "exam-info",
  "exams-by-slug",
  "exams-compare",
  "exams-list",
  "exams-year",
  "intelligence-leaderboard",
  "intelligence-recommendations",
  "intelligence-streak",
  "intelligence-top-performers",
  "intelligence-weak-topics",
  "kb-public",
  "practice-dashboard",
  "practice-mistakes-count",
  "practice-subjects",
  "practice-tree",
  "public-faqs",
  "public-quizzes",
  "public-search-v2",
  "public-settings",
  "public-stats-v2",
  "res:",
  "series-detail",
  "series-list-v2",
  "stages-list",
  "study-material-chapters",
  "study-material-detail",
  "study-materials",
  "study-videos-hierarchical",
  "subscription-plans",
  "test-categories",
  "test-categories-roots",
  "test-categories-tree",
  "test-result",
  "test-result-attempt:standard-v2",
  "tests-list-v2",
  "tests-series-v3",
  "tests-tag-v2",
  "user-analytics",
  "user-enrolled-series",
  "user-incomplete-attempts",
]);
const RESERVED_NON_CACHE_PREFIX_RE =
  /^(?:|[*]|bull|rl|rate|sess|session|socket\.io|scheduler|csrf|lock|subscription:lock|ws)(?:[:*]|$)/i;
const seenNamespaces = new Set(APP_CACHE_NAMESPACES);
const isSafeCacheNamespace = (ns) =>
  typeof ns === "string" &&
  ns.length > 0 &&
  !RESERVED_NON_CACHE_PREFIX_RE.test(ns) &&
  !ns.includes("*");
const registerCacheNamespace = (ns) => {
  if (isSafeCacheNamespace(ns)) seenNamespaces.add(ns);
};
const CACHE_IO_TIMEOUT_MS = Math.min(
  Math.max(Number.parseInt(process.env.CACHE_IO_TIMEOUT_MS, 10) || 500, 50),
  2000,
);

const toNamespacedKey = (namespace, key) => `${namespace}:${key}`;

let hasLoggedMemoryFallbackWarning = false;

const logMemoryFallbackWarningIfNeeded = () => {
  if (
    !hasLoggedMemoryFallbackWarning &&
    process.env.NODE_ENV === "production"
  ) {
    hasLoggedMemoryFallbackWarning = true;
    logger.warn(
      "[Cache] WARNING: Redis is unavailable. Falling back to local in-memory cache. This will cause cache incoherence in multi-instance deployments.",
    );
  }
};

// ============================================================
// File-backed cache persistence (dev/non-Redis only).
// ------------------------------------------------------------
// In dev Redis is usually not configured, so the in-memory Map cache is wiped
// on every `node --watch` restart. That forces every dashboard/landing request
// to re-run its (slow) cold DB query right after a restart — the dominant cause
// of the multi-second "304" spikes. Persisting the cache to a JSON file lets it
// survive restarts. Entries are still TTL-bounded, so staleness is limited.
// Disabled in production and when Redis is present (Redis is the source of truth
// there). Opt out with FILE_CACHE_ENABLED=false.
// NOTE: This is a function (not a const) because isRedisReady() is false at
// module load time — Redis hasn't been initialized yet. Checking at call time
// ensures file cache is disabled once Redis connects.
// ============================================================
const isFileCacheEnabled = () =>
  !isRedisReady() &&
  process.env.NODE_ENV !== "production" &&
  process.env.FILE_CACHE_ENABLED !== "false";

const FILE_CACHE_PATH =
  process.env.FILE_CACHE_PATH ||
  path.join(BACKEND_ROOT, ".cache", "response-cache.json");

let fileCacheLoaded = false;
let flushTimer = null;

const loadFileCache = () => {
  if (fileCacheLoaded) return;
  fileCacheLoaded = true;
  if (!isFileCacheEnabled()) return;
  try {
    if (fs.existsSync(FILE_CACHE_PATH)) {
      const raw = fs.readFileSync(FILE_CACHE_PATH, "utf8");
      const obj = JSON.parse(raw);
      const now = Date.now();
      let restored = 0;
      for (const [k, v] of Object.entries(obj)) {
        if (v && typeof v.expiresAt === "number" && v.expiresAt > now) {
          localCache.set(k, v);
          restored += 1;
        }
      }
      if (restored > 0) {
        logger.info(
          `[Cache] Restored ${restored} cached entries from ${FILE_CACHE_PATH}`,
        );
      }
    }
  } catch (err) {
    // Corrupt/unreadable cache file — start fresh, never fatal.
    logger.warn(
      "[Cache] Could not load file cache, starting empty:",
      err.message,
    );
  }
};

const flushFileCache = () => {
  if (!isFileCacheEnabled()) return;
  try {
    const dir = path.dirname(FILE_CACHE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const obj = {};
    const now = Date.now();
    for (const [k, v] of localCache) {
      if (v && typeof v.expiresAt === "number" && v.expiresAt > now) obj[k] = v;
    }
    fs.writeFileSync(FILE_CACHE_PATH, JSON.stringify(obj));
  } catch (err) {
    logger.warn("[Cache] Failed to flush file cache:", err.message);
  }
};

const scheduleFlush = () => {
  if (flushTimer || !isFileCacheEnabled()) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushFileCache();
  }, 2000);
  if (typeof flushTimer.unref === "function") flushTimer.unref();
};

// Best-effort flush so a clean shutdown (Ctrl-C, deploy) doesn't lose the cache.
const flushOnExit = () => flushFileCache();
process.once("SIGINT", flushOnExit);
process.once("SIGTERM", flushOnExit);

function setMemoryCache(key, value, ttlMs = MEMORY_CACHE_TTL) {
  // Delete existing key first so updates refresh LRU recency without evicting another entry.
  if (localCache.has(key)) {
    localCache.delete(key);
  } else if (localCache.size >= LOCAL_CACHE_MAX) {
    const oldestKey = localCache.keys().next().value;
    localCache.delete(oldestKey);
  }
  localCache.set(key, { value, expiresAt: Date.now() + ttlMs });
  if (isFileCacheEnabled()) scheduleFlush();
}

function getMemoryCache(key) {
  const entry = localCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    localCache.delete(key);
    return null;
  }
  // True O(1) LRU promotion: move accessed entry to Map insertion tail.
  localCache.delete(key);
  localCache.set(key, entry);
  return entry.value;
}

const LOCAL_CACHE_CLEANUP_MS = 60 * 1000;

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, val] of localCache) {
    if (now > val.expiresAt) {
      localCache.delete(key);
    }
  }
}, LOCAL_CACHE_CLEANUP_MS);

cleanupTimer.unref();

const parseCachedValue = (value) => {
  if (value == null) {
    return null;
  }

  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const serializeCachedValue = (value) => {
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value);
};

const withCacheTimeout = async (promise, fallback) => {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), CACHE_IO_TIMEOUT_MS);
      }),
    ]);
  } finally {
    // Long-lived timers for successful fast Redis operations inflate the
    // active timer count during bursts. Promise.race already installs a
    // rejection handler on the losing operation.
    clearTimeout(timer);
  }
};

const CACHE_READ_TIMEOUT = Symbol("cache-read-timeout");

export const getCache = async (namespace, key, ttlSeconds = 300) => {
  const cacheKey = toNamespacedKey(namespace, key);

  if (isFileCacheEnabled()) loadFileCache();

  // 1. Check L1 in-memory cache first (0.001ms)
  const cached = getMemoryCache(cacheKey);
  if (cached !== null) {
    return cached;
  }

  // 2. Check L2 Redis only if L1 missed and Redis is ready
  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const startedAt = Date.now();
        let value = null;
        let ttl = null;
        let precisionMs = false;
        if (typeof redis.pipeline === "function") {
          const pipe = redis.pipeline().get(cacheKey);
          precisionMs = typeof pipe.pttl === "function";
          const pending = precisionMs
            ? pipe.pttl(cacheKey)
            : pipe.ttl(cacheKey);
          const results = await withCacheTimeout(
            pending.exec(),
            CACHE_READ_TIMEOUT,
          );
          if (results === CACHE_READ_TIMEOUT || !Array.isArray(results)) {
            recordRedisFailure();
            return null;
          }
          const [getErr, getVal] = results[0] || [];
          const [ttlErr, ttlVal] = results[1] || [];
          if (getErr) throw getErr;
          value = getVal;
          if (!ttlErr && Number.isFinite(ttlVal)) ttl = ttlVal;
        } else {
          value = await withCacheTimeout(
            redis.get(cacheKey),
            CACHE_READ_TIMEOUT,
          );
          if (value === CACHE_READ_TIMEOUT) {
            recordRedisFailure();
            return null;
          }
          if (value !== null) {
            try {
              precisionMs = typeof redis.pttl === "function";
              const pending = precisionMs
                ? redis.pttl(cacheKey)
                : redis.ttl(cacheKey);
              const result = await withCacheTimeout(pending, null);
              if (Number.isFinite(result)) ttl = result;
            } catch {
              // Return the hit without warming L1 when expiry is unknown.
            }
          }
        }
        recordRedisSuccess();
        const parsed = parseCachedValue(value);
        if (ttl === -2) return null; // expired while GET/PTTL was in flight
        if (parsed !== null) {
          // Cap L1 by the actual L2 lifetime AND the caller's TTL. TTL zero
          // means less than a second remains; do not incorrectly extend it
          // to 300s. A second-resolution fallback reserves a full second
          // for rounding. Missing TTL information must not extend staleness.
          const capMs = ttlSeconds * 1000;
          const warmMs =
            ttl === -1
              ? capMs
              : Number.isFinite(ttl) && ttl >= 0
                ? Math.min(
                    capMs,
                    (precisionMs ? ttl : Math.max(0, ttl - 1) * 1000) -
                      (Date.now() - startedAt),
                  )
                : 0;
          if (warmMs > 0) setMemoryCache(cacheKey, parsed, warmMs);
          return parsed;
        }
      } catch {
        recordRedisFailure();
        return null;
      }
    }
  }

  return null;
};

export const setCache = async (namespace, key, value, ttlSeconds = 300) => {
  registerCacheNamespace(namespace);
  const cacheKey = toNamespacedKey(namespace, key);

  // 1. Always store in L1 in-memory cache immediately
  setMemoryCache(cacheKey, value, ttlSeconds * 1000);

  // 2. Asynchronously update L2 Redis without blocking the caller
  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      withCacheTimeout(
        redis.set(cacheKey, serializeCachedValue(value), "EX", ttlSeconds),
        false,
      ).catch(() => {});
    }
  }

  return true;
};

export const deleteCache = async (namespace, key) => {
  const cacheKey = toNamespacedKey(namespace, key);
  localCache.delete(cacheKey);

  if (typeof isRedisReady === "function" && isRedisReady()) {
    const redis = getRedisClient();
    if (redis) {
      redis.del(cacheKey).catch(() => {});
    }
  }
};

export const deleteCacheByPrefix = async (
  namespace,
  prefix = "",
  subPrefix = "",
) => {
  const namespacedPrefix = `${toNamespacedKey(namespace, prefix)}${subPrefix}`;

  const purgeLocal = () => {
    let count = 0;
    for (const key of localCache.keys()) {
      if (key.startsWith(namespacedPrefix)) {
        localCache.delete(key);
        count++;
      }
    }
    return count;
  };
  // Local invalidation must never depend on the network. Purge immediately
  // and again after the scan to clear any L1 entries restored while it ran.
  let localDeleted = purgeLocal();
  let redisDeleted = 0;
  try {
    if (isRedisReady()) {
      const redis = getRedisClient();
      let cursor = "0";
      do {
        const [newCursor, foundKeys] = await redis.scan(
          cursor,
          "MATCH",
          `${namespacedPrefix}*`,
          "COUNT",
          100,
        );
        cursor = newCursor;
        // Avoid collecting an unbounded array of matching cache keys or
        // passing a huge argument list to a single DEL.
        for (let i = 0; i < foundKeys.length; i += 100) {
          redisDeleted += await redis.del(...foundKeys.slice(i, i + 100));
        }
      } while (cursor !== "0");
    } else {
      logMemoryFallbackWarningIfNeeded();
    }
  } finally {
    localDeleted += purgeLocal();
  }
  return redisDeleted + localDeleted;
};

export const cacheWithFallback = async (
  namespace,
  key,
  ttlSeconds,
  resolver,
) => {
  const cached = await getCache(namespace, key, ttlSeconds);
  if (cached !== null) {
    return {
      value: cached,
      hit: true,
    };
  }

  const value = await resolver();
  await setCache(namespace, key, value, ttlSeconds);
  return {
    value,
    hit: false,
  };
};

export const clearAllCaches = async () => {
  const purgeLocal = () => {
    const count = localCache.size;
    localCache.clear();
    return count;
  };
  let localDeleted = purgeLocal();
  let redisDeleted = 0;
  try {
    if (isRedisReady()) {
      const redis = getRedisClient();
      const patterns = [...seenNamespaces]
        .filter(isSafeCacheNamespace)
        .map((ns) => (ns.endsWith(":") ? `${ns}*` : `${ns}:*`));
      for (const pattern of patterns) {
        let cursor = "0";
        do {
          const [newCursor, foundKeys] = await redis.scan(
            cursor,
            "MATCH",
            pattern,
            "COUNT",
            100,
          );
          cursor = newCursor;
          for (let i = 0; i < foundKeys.length; i += 100) {
            redisDeleted += await redis.del(...foundKeys.slice(i, i + 100));
          }
        } while (cursor !== "0");
      }
    } else {
      logMemoryFallbackWarningIfNeeded();
    }
  } finally {
    localDeleted += purgeLocal();
  }
  return redisDeleted + localDeleted;
};

export const clearCache = deleteCacheByPrefix;
