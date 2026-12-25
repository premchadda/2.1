// ============================================================
// FIX 2.9: Request Deduplication — Memory-Safe Implementation
//
// Previous implementation had no size limit, no TTL, no cleanup
// for orphaned entries, and no error handling. Under sustained
// load, the inflightRequests Map could grow without bound.
//
// Fixes:
// - MAX_INFLIGHT size limit (reject with 503 when exceeded)
// - TTL_MS auto-cleanup for entries older than 30s
// - Periodic cleanup interval for orphaned entries
// - Error event handler to clean up on response errors
// - Client disconnect detection via req.on('close')
// ============================================================

import { isAnonymousPublicCacheRequest } from "./cacheControl.js";

const MAX_INFLIGHT = 10000;
const TTL_MS = 30000; // 30 seconds
const CLEANUP_INTERVAL_MS = 10000; // 10 seconds

const inflightRequests = new Map();

const rejectSubscribers = (entry, status, message) => {
  for (const { res } of entry.subscribers.splice(0)) {
    try {
      if (!res.headersSent && !res.destroyed) {
        res
          .set("Cache-Control", "no-store")
          .status(status)
          .json({ error: message });
      }
    } catch {
      /* subscriber already disconnected */
    }
  }
};

// Periodic cleanup of orphaned/stale entries
const cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of inflightRequests) {
    if (now - entry.createdAt > TTL_MS) {
      inflightRequests.delete(key);
      rejectSubscribers(entry, 504, "Deduplicated request timed out");
    }
  }
}, CLEANUP_INTERVAL_MS);

// Don't block process exit
if (cleanupInterval.unref) cleanupInterval.unref();

const requestDedup = (req, res, next) => {
  // Subscribers skip the route handler. Only coalesce explicitly audited
  // anonymous public GETs, never auth, admin, attempts, or other private reads.
  if (req.method !== "GET" || !isAnonymousPublicCacheRequest(req))
    return next();

  const key = req.originalUrl;
  const existing = inflightRequests.get(key);

  if (existing) {
    // Size check on subscriber list
    if (existing.subscribers.length >= 100) {
      return res
        .set("Cache-Control", "no-store")
        .status(503)
        .json({ error: "Too many concurrent duplicate requests" });
    }
    existing.subscribers.push({ res });
    res.set("X-Dedup", "WAITING");

    // Clean up if client disconnects while waiting
    res.on("close", () => {
      const idx = existing.subscribers.findIndex((s) => s.res === res);
      if (idx !== -1) existing.subscribers.splice(idx, 1);
    });
    return;
  }

  // Size limit check
  if (inflightRequests.size >= MAX_INFLIGHT) {
    return res
      .set("Cache-Control", "no-store")
      .status(503)
      .json({ error: "Server busy — too many inflight requests" });
  }

  const subscribers = [];
  const entry = { subscribers, createdAt: Date.now() };
  inflightRequests.set(key, entry);
  const cleanup = () => {
    if (inflightRequests.get(key) === entry) inflightRequests.delete(key);
  };

  const originalJson = res.json.bind(res);
  const originalSend =
    typeof res.send === "function" ? res.send.bind(res) : null;
  let jsonHandled = false;

  res.json = (body) => {
    jsonHandled = true;
    const { statusCode } = res;
    if (statusCode >= 400) res.set("Cache-Control", "no-store");
    subscribers.splice(0).forEach(({ res: subRes }) => {
      try {
        if (!subRes.headersSent && !subRes.destroyed) {
          // Keep route-specific cache overrides (including transient fallbacks)
          // but never copy cookies, CORS, or other per-request headers.
          for (const name of ["Cache-Control", "Vary", "X-Settings-Fallback"]) {
            const value = res.getHeader(name);
            if (value !== undefined) subRes.setHeader(name, value);
          }
          subRes.status(statusCode).json(body);
        }
      } catch {
        /* subscriber already disconnected */
      }
    });
    cleanup();
    return originalJson(body);
  };

  if (originalSend) {
    res.send = (body) => {
      if (!jsonHandled) {
        cleanup();
        rejectSubscribers(entry, 503, "Deduplicated response unavailable");
      }
      return originalSend(body);
    };
  }

  // Clean up on finish, close, or error
  const finish = () => {
    cleanup();
    rejectSubscribers(entry, 503, "Deduplicated response unavailable");
  };
  res.on("finish", finish);
  res.on("close", finish);
  res.on("error", finish);

  next();
};

export default requestDedup;
