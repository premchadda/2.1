/**
 * Monitoring Middleware with Redis-backed persistent metrics
 * Provides request logging, metrics collection, and health tracking
 *
 * Falls back to in-memory storage when Redis is unavailable.
 */

import {
  isRedisReady,
  getRedisClient,
} from "../infrastructure/cache/redisClient.js";
import { SLOW_REQUEST_MS } from "../infrastructure/logger/requestLogFormat.js";
import logger from "../infrastructure/logger/logger.js";

// In-memory fallback metrics storage
const memoryMetrics = {
  requests: {
    total: 0,
    byMethod: {},
    byPath: {},
    byStatus: {},
    errors: 0,
  },
  responseTimes: [],
  activeConnections: 0,
  startTime: Date.now(),
};

// Redis key prefixes
const REDIS_KEYS = {
  REQUESTS_TOTAL: "metrics:requests:total",
  REQUESTS_BY_METHOD: "metrics:requests:method:",
  REQUESTS_BY_PATH: "metrics:requests:path:",
  REQUESTS_BY_STATUS: "metrics:requests:status:",
  REQUESTS_ERRORS: "metrics:requests:errors",
  RESPONSE_TIMES: "metrics:response:times",
  START_TIME: "metrics:start:time",
};

// Response time samples to keep in Redis (last 1000)
const MAX_RESPONSE_SAMPLES = 1000;

// PERF FIX (H9): cap the number of distinct path buckets kept in memory.
// Path normalization only collapses numeric/hex segments, so arbitrary
// (e.g. attacker-supplied) alpha path segments could otherwise grow the
// byPath map without bound and eventually OOM the process. Once the cap is
// reached, further unseen paths are folded into a single "__other__" bucket.
const MAX_TRACKED_PATHS = 500;
const MAX_TRACKED_METHODS = 500;
const MAX_TRACKED_STATUSES = 500;

const trackBounded = (bucket, key, cap) => {
  if (bucket[key] === undefined && Object.keys(bucket).length >= cap) {
    bucket.__other__ = (bucket.__other__ || 0) + 1;
    return;
  }
  bucket[key] = (bucket[key] || 0) + 1;
};

/**
 * Get Redis client if available
 */
const getRedis = () => {
  if (isRedisReady()) {
    return getRedisClient();
  }
  return null;
};

/**
 * Increment a Redis counter
 */
const incrementRedisCounter = async (key, amount = 1) => {
  const redis = getRedis();
  if (!redis) return;
  try {
    await redis.incrby(key, amount);
  } catch {
    // Silent fail for metrics - don't break the request
  }
};

/**
 * Record response time in Redis (sliding window of last 1000)
 */
const recordResponseTime = async (duration) => {
  const redis = getRedis();
  if (!redis) {
    // In-memory fallback
    memoryMetrics.responseTimes.push(duration);
    if (memoryMetrics.responseTimes.length > MAX_RESPONSE_SAMPLES) {
      memoryMetrics.responseTimes.shift();
    }
    return;
  }
  try {
    const timestamp = Date.now();
    await redis.zadd(
      "metrics:response:times",
      timestamp,
      `${timestamp}:${duration}`,
    );
    // Trim to keep only last MAX_RESPONSE_SAMPLES entries
    await redis.zremrangebyrank(
      "metrics:response:times",
      0,
      -(MAX_RESPONSE_SAMPLES + 1),
    );
  } catch {
    // Silent fail
  }
};

/**
 * Request monitoring middleware
 */
export const monitoringMiddleware = (req, res, next) => {
  // M2: skip metrics collection on health-check endpoints (they are hit
  // constantly by orchestrators/liveness probes and would skew metrics).
  if (
    req.path === "/api/health" ||
    req.path === "/health" ||
    req.path === "/"
  ) {
    return next();
  }

  const traceId = req.traceId;
  if (traceId) res.setHeader("x-trace-id", traceId);
  const startTime = Date.now();

  // Track active connections
  memoryMetrics.activeConnections++;

  // Track request
  memoryMetrics.requests.total++;

  // Track by method
  const method = req.method;
  trackBounded(memoryMetrics.requests.byMethod, method, MAX_TRACKED_METHODS);

  // Track by path (simplified - remove query params and IDs)
  const requestPath = req.originalUrl || req.url || req.path;
  const normalizedPath = requestPath
    .split("?")[0]
    .replace(/\/[a-f0-9-]+/gi, "/:id")
    .replace(/\/\d+/g, "/:id");
  const pathBucketKey =
    memoryMetrics.requests.byPath[normalizedPath] === undefined &&
    Object.keys(memoryMetrics.requests.byPath).length >= MAX_TRACKED_PATHS
      ? "__other__"
      : normalizedPath;
  trackBounded(
    memoryMetrics.requests.byPath,
    normalizedPath,
    MAX_TRACKED_PATHS,
  );

  // Hook into response finish — batch all Redis metrics into 1 pipeline round-trip
  res.on("finish", () => {
    const duration = Date.now() - startTime;
    const status = res.statusCode;

    // Update in-memory fallback metrics
    memoryMetrics.responseTimes.push(duration);
    if (memoryMetrics.responseTimes.length > MAX_RESPONSE_SAMPLES) {
      memoryMetrics.responseTimes.shift();
    }
    trackBounded(
      memoryMetrics.requests.byStatus,
      String(status),
      MAX_TRACKED_STATUSES,
    );
    if (status >= 400) {
      memoryMetrics.requests.errors++;
    }
    memoryMetrics.activeConnections--;

    // Batch all Redis updates into a single pipeline round-trip (vs 6-7 sequential commands)
    const redis = getRedis();
    if (redis) {
      try {
        if (typeof redis.pipeline === "function") {
          const timestamp = Date.now();
          const pipe = redis.pipeline();
          pipe.incrby(REDIS_KEYS.REQUESTS_TOTAL, 1);
          pipe.incrby(`${REDIS_KEYS.REQUESTS_BY_METHOD}${method}`, 1);
          pipe.incrby(`${REDIS_KEYS.REQUESTS_BY_PATH}${pathBucketKey}`, 1);
          pipe.incrby(`${REDIS_KEYS.REQUESTS_BY_STATUS}${status}`, 1);
          if (status >= 400) {
            pipe.incrby(REDIS_KEYS.REQUESTS_ERRORS, 1);
          }
          pipe.zadd(
            REDIS_KEYS.RESPONSE_TIMES,
            timestamp,
            `${timestamp}:${duration}`,
          );
          pipe.zremrangebyrank(
            REDIS_KEYS.RESPONSE_TIMES,
            0,
            -(MAX_RESPONSE_SAMPLES + 1),
          );
          Promise.resolve(pipe.exec()).catch(() => {});
        } else {
          incrementRedisCounter(REDIS_KEYS.REQUESTS_TOTAL);
          incrementRedisCounter(`${REDIS_KEYS.REQUESTS_BY_METHOD}${method}`);
          incrementRedisCounter(
            `${REDIS_KEYS.REQUESTS_BY_PATH}${pathBucketKey}`,
          );
          incrementRedisCounter(`${REDIS_KEYS.REQUESTS_BY_STATUS}${status}`);
          if (status >= 400) incrementRedisCounter(REDIS_KEYS.REQUESTS_ERRORS);
          recordResponseTime(duration);
        }
      } catch {
        // Silent fail for metrics - don't break the request
      }
    }

    // Development access logs already flag slow requests on the same line.
    if (
      process.env.NODE_ENV === "production" &&
      duration > SLOW_REQUEST_MS &&
      req.headers["x-request-id"] !== "warmup"
    ) {
      logger.warn(
        `[SLOW REQUEST] ${method} ${requestPath} - ${duration}ms - ${status}`,
      );
    }
  });

  next();
};

/**
 * Get current metrics from Redis (with in-memory fallback)
 */
export const getMetrics = async () => {
  const redis = getRedis();

  // Always include in-memory metrics for real-time accuracy
  const responseTimes = memoryMetrics.responseTimes;
  const avgResponseTime =
    responseTimes.length > 0
      ? responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length
      : 0;

  const sortedTimes = [...responseTimes].sort((a, b) => a - b);
  const p95 =
    sortedTimes.length > 0
      ? sortedTimes[Math.floor(sortedTimes.length * 0.95)]
      : 0;

  const baseMetrics = {
    uptime: Date.now() - memoryMetrics.startTime,
    requests: {
      ...memoryMetrics.requests,
      rps:
        memoryMetrics.requests.total /
        ((Date.now() - memoryMetrics.startTime) / 1000),
    },
    performance: {
      avgResponseTime: Math.round(avgResponseTime),
      p95ResponseTime: Math.round(p95),
      samples: responseTimes.length,
    },
    connections: {
      active: memoryMetrics.activeConnections,
    },
    memory: process.memoryUsage(),
    timestamp: new Date().toISOString(),
  };

  // Try to merge Redis metrics if available
  if (redis) {
    try {
      const [redisTotal, redisErrors] = await Promise.all([
        redis.get(REDIS_KEYS.REQUESTS_TOTAL).catch(() => null),
        redis.get(REDIS_KEYS.REQUESTS_ERRORS).catch(() => null),
      ]);

      if (redisTotal) {
        baseMetrics.requests.redisTotal = parseInt(redisTotal);
      }
      if (redisErrors) {
        baseMetrics.requests.redisErrors = parseInt(redisErrors);
      }
      baseMetrics.redis = { connected: true };
    } catch (err) {
      baseMetrics.redis = { connected: false, error: err.message };
    }
  } else {
    baseMetrics.redis = { connected: false, fallback: "in-memory" };
  }

  return baseMetrics;
};

/**
 * Prometheus-compatible text metrics format
 */
const formatPrometheusMetrics = (metrics) => {
  const lines = [];
  const ts = Math.floor(Date.now() / 1000);

  // Request count by route
  for (const [path, count] of Object.entries(metrics.requests.byPath || {})) {
    lines.push(`http_requests_total{path="${path}"} ${count} ${ts}`);
  }

  // Request count by method
  for (const [method, count] of Object.entries(
    metrics.requests.byMethod || {},
  )) {
    lines.push(`http_requests_total{method="${method}"} ${count} ${ts}`);
  }

  // Request count by status
  for (const [status, count] of Object.entries(
    metrics.requests.byStatus || {},
  )) {
    lines.push(`http_response_status{status="${status}"} ${count} ${ts}`);
  }

  // Total requests
  lines.push(`http_requests_total_all ${metrics.requests.total} ${ts}`);

  // Error rate
  lines.push(`http_errors_total ${metrics.requests.errors} ${ts}`);
  const errorRate =
    metrics.requests.total > 0
      ? ((metrics.requests.errors / metrics.requests.total) * 100).toFixed(2)
      : "0";
  lines.push(`http_error_rate_percent ${errorRate} ${ts}`);

  // Response times
  lines.push(
    `http_response_time_avg_ms ${metrics.performance.avgResponseTime} ${ts}`,
  );
  lines.push(
    `http_response_time_p95_ms ${metrics.performance.p95ResponseTime} ${ts}`,
  );

  // Active connections
  lines.push(`http_active_connections ${metrics.connections.active} ${ts}`);

  // Uptime
  lines.push(`process_uptime_ms ${metrics.uptime} ${ts}`);

  // Requests per second
  lines.push(
    `http_requests_per_second ${metrics.requests.rps.toFixed(2)} ${ts}`,
  );

  // Memory
  const mem = metrics.memory;
  if (mem) {
    lines.push(`process_heap_used_bytes ${mem.heapUsed} ${ts}`);
    lines.push(`process_heap_total_bytes ${mem.heapTotal} ${ts}`);
    lines.push(`process_rss_bytes ${mem.rss} ${ts}`);
  }

  return lines.join("\n") + "\n";
};

/**
 * Metrics endpoint handler — JSON by default, Prometheus text format with ?format=prometheus
 */
export const metricsHandler = async (req, res) => {
  const metrics = await getMetrics();

  if (req.query.format === "prometheus") {
    res.setHeader("Content-Type", "text/plain; version=0.0.4");
    return res.send(formatPrometheusMetrics(metrics));
  }

  res.json(metrics);
};

/**
 * Error tracking middleware
 */
export const errorTrackingMiddleware = (err, req, res, next) => {
  // Log error
  logger.error("[ERROR]", {
    message: err.message,
    stack: process.env.NODE_ENV === "development" ? err.stack : undefined,
    path: req.path,
    method: req.method,
    timestamp: new Date().toISOString(),
  });

  // Track error metrics
  memoryMetrics.requests.errors++;
  incrementRedisCounter(REDIS_KEYS.REQUESTS_ERRORS);

  next(err);
};

export default {
  monitoringMiddleware,
  getMetrics,
  metricsHandler,
  errorTrackingMiddleware,
};
