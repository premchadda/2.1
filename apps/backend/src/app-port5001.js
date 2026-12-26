import "../config/previewIsolation.js";
import "./middleware/expressAsyncErrors.js";
import express from "express"; // server-boot-v8
import dns from "dns";
import { isIP } from "node:net";

// Force IPv4-first DNS resolution (Supabase IPv6 often fails to resolve locally)
dns.setDefaultResultOrder("ipv4first");
import * as Sentry from "@sentry/node";
import { createServer } from "http";
import os from "os";
import cors from "cors";
// Node 22+ native WebSocket and crypto support
import crypto from "crypto";
import dotenv from "dotenv";
import helmet from "helmet";
import morgan from "morgan";
import { guardTestContentStatic } from "./services/import/testContentStorage.js";
import { formatDevelopmentRequest } from "./infrastructure/logger/requestLogFormat.js";
import compressionMiddleware from "./middleware/compression.js";
import { drainEmailQueue } from "./infrastructure/email/emailService.js";
// NOTE: no app-level responseCache import — route-level caching is authoritative.
import requestDedup from "./middleware/requestDedup.js";
import imageOptimization from "./middleware/imageOptimization.js";
import {
  guardAssetPath,
  PUBLIC_PROFILE_ASSET_RE,
  isPublicProfilePath,
} from "./middleware/imagePath.js";
import { initWebSocket } from "./infrastructure/websocket/websocketManager.js";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import rateLimit from "express-rate-limit";
import cookieParser from "cookie-parser";

import {
  pool,
  dbHelpers,
  testConnection,
} from "./infrastructure/database/postgres-helpers.js";
import { createDatabaseReadiness } from "./infrastructure/database/readiness.js";
import {
  runMigrations,
  previewMigrations,
} from "./infrastructure/database/migrationRunner.js";
import {
  warmPools,
  createMigrationPool,
  getServicePool,
} from "../config/database-replicas.js";
import {
  errorHandler,
  notFoundHandler,
} from "./middleware/error.middleware.js";
import {
  protect,
  admin,
  requireImageAuth,
  isUserAdminRequest,
} from "./middleware/auth.middleware.js";
import {
  validateCsrfToken,
  csrfCleanupInterval,
} from "./middleware/csrf.middleware.js";
import {
  startAccountPurgeCron,
  stopAccountPurgeCron,
} from "./workers/accountPurgeWorker.js";
import {
  validateOrigin,
  restrictAdminOrigin,
  validateAdminApiKey,
  secretsEqual,
} from "./middleware/origin.middleware.js";
import { normalizeFields } from "./middleware/normalize-fields.js";
import {
  loadAdminPermissions,
  requireAdminPermission,
} from "./middleware/admin-permission.middleware.js";
import { auditMiddleware } from "./middleware/audit.middleware.js";
import { adminLimiter as adminGuardLimiter } from "./middleware/rateLimiterFactory.js";
import { publicIdResponseMiddleware } from "./middleware/public-id-response.middleware.js";
import cacheControlMiddleware from "./middleware/cacheControl.js";
import { traceMiddleware } from "./middleware/trace.middleware.js";
import { getClientIp } from "./shared/utils/clientIp.js";
import { redactUrlForLogging } from "./shared/utils/urlRedaction.js";
import adminRoutes from "./api/routes/admin.js";
import { mountExtractedRoutes } from "./api/routes/public-routes-index.js";
import logger from "./infrastructure/logger/logger.js";

import testsRoutes from "./modules/tests/test.routes.js";
import questionsRoutes from "./api/routes/questions.js";
import studyRoutes from "./api/routes/study.js";
import kbPublicRoutes from "./api/routes/kb-public.js";
import certificatesRoutes from "./api/routes/certificates.js";
import assetRoutes from "./api/routes/assets.js";
import { describeIntegrations } from "./integrations/optionalIntegrations.js";
import usersRoutes from "./modules/users/user.routes.js";
import examEnrollmentRoutes from "./modules/users/exam-enrollment.routes.js";
import studyMaterialEnrollmentRoutes from "./modules/users/study-material-enrollment.routes.js";
import examRoutes from "./modules/exams/exam.routes.js";
import seriesRoutes from "./api/routes/series.js";
import examInfoRoutes from "./modules/exams/examInfo.routes.js";
import testCategoryRoutes from "./api/routes/testCategories.js";
import examCategoryRoutes from "./modules/exams/examCategory.routes.js";
import examYearlyRoutes from "./modules/exams/examYearly.routes.js";
import examSeasonsRoutes from "./modules/exams/exam-seasons.routes.js";
import bookmarksRoutes from "./api/routes/bookmarks.js";
import notesRoutes from "./api/routes/notes.js";
import notificationsRoutes from "./api/routes/notifications.js";
import achievementsRoutes from "./api/routes/achievements.js";
import blogRoutes from "./api/routes/blog.js";
import referralsRoutes from "./api/routes/referrals.js";
import doubtsRoutes from "./api/routes/doubts.js";
import studyGroupsRoutes from "./api/routes/studyGroups.js";
import stageRoutes from "./api/routes/stages.js";
import paymentRoutes from "./api/routes/payments.js";
import currentAffairsRoutes from "./api/routes/currentAffairs.js";
import practiceRoutes from "./api/routes/practice.js";
import notificationsPrefRoutes from "./api/routes/notificationsPref.js";
import phoneAuthRoutes from "./api/routes/phoneAuth.js";
import attemptRoutes from "./modules/attempts/attempt.routes.js";
import { stopAttemptSweep as stopAttemptThrottleSweep } from "./modules/attempts/attempt.routes.js";
import authRoutes from "./modules/auth/auth.routes.js";
import subscriptionService from "./services/SubscriptionService.js";
import certificateService from "./services/certificateService.js";
import subscriptionRoutes from "./api/routes/subscriptions.js";
import sessionRoutes from "./modules/sessions/session.routes.js";
import mathRoutes from "./modules/ai/math.routes.js";
import intelligenceRoutes from "./api/routes/intelligence.js";
import discussionsRoutes from "./api/routes/discussions.js";
import promotionsRoutes from "./api/routes/promotions.js";
import tagConfigRoutes from "./api/routes/tagConfigs.js";
import pypHierarchyRoutes from "./api/routes/pyp-hierarchy.js";
import leaderboardAdminRoutes from "./api/routes/leaderboards-admin.js";
import enrollmentsAdminRoutes from "./api/routes/enrollments-admin.js";
import communityRoutes from "./api/routes/community.js";
import analyticsRoutes from "./api/routes/analytics.js";
// NOTE: ./api/routes/admin-audit.js is intentionally not imported here — its
// router is mounted through the canonical admin router (api/routes/admin.js).
// An earlier direct import was unused and implied a second mount point.
import { adminIpAllowlist } from "./middleware/adminIpAllowlist.middleware.js";
import { maintenanceMiddleware } from "./middleware/maintenance.middleware.js";
import { createHttpsRedirectMiddleware } from "./middleware/httpsRedirect.middleware.js";
import { createUploadLimiter } from "./middleware/uploadRateLimit.js";
import { setupSwagger } from "./api/docs/swagger.js";
import fortskyRoutes from "./api/routes/fortspy.js";
import importRoutes from "./modules/import/bulkImport.routes.js";
import adaptiveTestRoutes from "./modules/adaptive/adaptiveTest.routes.js";
import aiMentorRoutes from "./modules/ai/aiMentor.routes.js";
import aiExplanationRoutes from "./modules/ai/aiExplanation.routes.js";
import aiGenerationLogRoutes from "./modules/ai/aiGenerationLog.routes.js";
import embeddingRoutes from "./modules/ai/embedding.routes.js";
import nodeEngineRoutes from "./modules/nodeEngine/nodeEngine.routes.js";
import adaptiveDifficultyRoutes from "./modules/ai/adaptiveDifficulty.routes.js";
import topicAnalyticsRoutes from "./modules/analytics/topicAnalytics.routes.js";
import weakAreaDetectionRoutes from "./modules/analytics/weakAreaDetection.routes.js";
import liveMockRoutes from "./modules/live/liveMock.routes.js";
import rankingRoutes from "./modules/ranking/ranking.routes.js";
import smartRevisionRoutes from "./modules/revision/smartRevision.routes.js";
import questionSearchRoutes from "./modules/search/questionSearch.routes.js";
import vectorSearchRoutes from "./modules/search/vectorSearch.routes.js";
import testTemplateRoutes from "./modules/templates/testTemplate.routes.js";
import questionBuilderRoutes from "./modules/questions/questionBuilder.routes.js";
import testBuilderRoutes from "./modules/tests/testBuilder.routes.js";
import sectionRoutes from "./modules/sections/section.routes.js";
import {
  closeRedis,
  getRedisClient,
  getRedisStatus,
  initRedis,
} from "./infrastructure/cache/redisClient.js";
import {
  addJob,
  closeQueueResources,
  getQueueStatus,
  initQueues,
  isQueueEnabled,
  QUEUE_NAMES,
} from "./infrastructure/queue/queueManager.js";
import {
  monitoringMiddleware,
  metricsHandler,
} from "./middleware/monitoring.js";
import { messageBroker } from "./infrastructure/events/messageBroker.js";
import { registerUserEventSubscribers } from "./modules/users/userEventSubscribers.js";
import {
  startScheduler,
  stopScheduler,
  SUBSCRIPTION_LOCK_KEY,
} from "./services/core/testScheduler.js";
import {
  startOutboxPoller,
  stopOutboxPoller,
  startAttemptCleaner,
  stopAttemptCleaner,
} from "./infrastructure/queue/outboxPoller.js";

import { unlinkSync, existsSync } from "fs";
import { writeFile } from "fs/promises";
import { sanitizeErrorMessage } from "./utils/sanitizeError.js";
import { closeWebSocket } from "./infrastructure/websocket/websocketManager.js";

// Module-scoped handles so gracefulShutdown can stop/close everything started at boot
let httpServer = null;
let subscriptionSweeperHandle = null;

// Re-exported stopper for the stale-paused-attempt sweeper (tests/admin tooling).
export const stopAttemptSweep = stopAttemptCleaner;

const READY_FILE =
  process.env.TRSTPREP_READY_FILE ||
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    ".backend-ready",
  );

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Provide defaults for optional URLs
process.env.FRONTEND_URL =
  process.env.FRONTEND_URL || "https://trstprep.vercel.app";
process.env.ADMIN_PANEL_URL =
  process.env.ADMIN_PANEL_URL || "https://trstprep-admin.vercel.app";

// HIGH-10 FIX (previously orphaned — nothing imported this module):
// validate the runtime environment before boot, AFTER the FRONTEND_URL /
// ADMIN_PANEL_URL fallback assignments above so honest deployments pass.
import "./utils/env-validation.mjs";

const requiredEnvVars = ["DATABASE_URL", "JWT_SECRET", "JWT_REFRESH_SECRET"];
const missingEnvVars = requiredEnvVars.filter((v) => !process.env[v]);
if (missingEnvVars.length > 0) {
  const errMsg = `❌ Missing required environment variable(s): ${missingEnvVars.join(", ")}. Please set them in your deployment dashboard.`;
  logger.error(errMsg);
  logger.error(errMsg);
  process.exit(1);
}

const jwtSecret = process.env.JWT_SECRET;
if (
  process.env.JWT_REFRESH_SECRET === jwtSecret ||
  process.env.JWT_REFRESH_SECRET.length < 32
) {
  throw new Error(
    "JWT_REFRESH_SECRET must be distinct from JWT_SECRET and at least 32 characters.",
  );
}
if (
  !jwtSecret ||
  jwtSecret.length < 32 ||
  !/[A-Z]/.test(jwtSecret) ||
  !/[a-z]/.test(jwtSecret) ||
  !/[0-9]/.test(jwtSecret) ||
  !/[^a-zA-Z0-9]/.test(jwtSecret)
) {
  throw new Error(
    "❌ JWT_SECRET must be at least 32 chars with mixed case, numbers, and special characters.",
  );
}

// A02 Cryptographic Failures — Block known-compromised secrets that were leaked in git history.
// SHA-256 hashes of the leaked secrets; we compare hashes to avoid re-embedding the plaintext.
const hashSecret = (s) => crypto.createHash("sha256").update(s).digest("hex");
const COMPROMISED_SECRET_HASHES = new Set([
  "c3ac812763de696d1f1fbf8ab3f69e01d4e0211eb82a7381ba417e1202aceacc", // leaked JWT_SECRET
  "26d9fb6b2ab8af744a319970f172277d77a4065dec221286d10a4d24c891172b", // leaked JWT_REFRESH_SECRET
]);
const jwtSecretHash = hashSecret(jwtSecret);
const refreshSecretHash = hashSecret(process.env.JWT_REFRESH_SECRET || "");
if (
  COMPROMISED_SECRET_HASHES.has(jwtSecretHash) ||
  COMPROMISED_SECRET_HASHES.has(refreshSecretHash)
) {
  throw new Error(
    "❌ SECURITY: JWT_SECRET or JWT_REFRESH_SECRET matches a known-compromised value that was leaked in git history. " +
      "Rotate IMMEDIATELY: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\" — " +
      "See docs/SECURITY.md for the full rotation runbook.",
  );
}

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || "production",
  });
}

const app = express();
const PORT = process.env.PORT || 5001;
const isProduction = process.env.NODE_ENV === "production";

app.use(compressionMiddleware);

// FIX #14: Enable strong ETags for JSON API responses (static mounts already set etag).
app.set("etag", "strong");
const TRUST_PROXY_KEYWORDS = new Set(["loopback", "linklocal", "uniquelocal"]);
const isValidTrustedProxyToken = (token) => {
  if (!token) return false;
  if (TRUST_PROXY_KEYWORDS.has(token.toLowerCase())) return true;
  if (token.includes("/")) {
    const parts = token.split("/");
    if (parts.length !== 2) return false;
    const [ip, prefixStr] = parts;
    const version = isIP(ip);
    if (!version || !/^\d+$/.test(prefixStr)) return false;
    const prefix = Number(prefixStr);
    return version === 4
      ? prefix >= 0 && prefix <= 32
      : prefix >= 0 && prefix <= 128;
  }
  return isIP(token) !== 0;
};

const rawTrustProxy = (process.env.TRUST_PROXY_CIDRS || "").trim();
let trustProxyValue = false;
if (!rawTrustProxy) {
  if (["production", "staging"].includes(process.env.NODE_ENV)) {
    trustProxyValue = ["loopback", "linklocal", "uniquelocal"];
  }
} else if (!["false", "none"].includes(rawTrustProxy.toLowerCase())) {
  const validTokens = rawTrustProxy
    .split(",")
    .map((cidr) => cidr.trim())
    .filter(Boolean)
    .map((token) =>
      TRUST_PROXY_KEYWORDS.has(token.toLowerCase())
        ? token.toLowerCase()
        : token,
    )
    .filter((token) => {
      const valid = isValidTrustedProxyToken(token);
      if (!valid) {
        logger.warn(
          { token },
          "[app] Ignoring invalid TRUST_PROXY_CIDRS entry",
        );
      }
      return valid;
    });
  if (validTokens.length > 0) {
    trustProxyValue = validTokens;
  } else if (["production", "staging"].includes(process.env.NODE_ENV)) {
    trustProxyValue = ["loopback", "linklocal", "uniquelocal"];
  }
}
app.set("trust proxy", trustProxyValue);

// Correlate policy and body-parser rejections, not only requests that reach routes.
app.use(traceMiddleware);
// Sanitize URL to avoid leaking PII/tokens in logs (Issue #164, #83)
morgan.token("url-sanitize", (req) =>
  redactUrlForLogging(req.originalUrl || req.url || ""),
);

const morganFormat = isProduction
  ? ":method :url-sanitize :status :response-time ms requestId=:res[x-request-id]"
  : formatDevelopmentRequest;
app.use(morgan(morganFormat));

const helmetOptions = {
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  dnsPrefetchControl: { allow: false },
  frameguard: { action: "deny" },
  hidePoweredBy: true,
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  ieNoOpen: true,
  noSniff: true,
  originAgentCluster: true,
  permittedCrossDomainPolicies: { permittedPolicies: "none" },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" },
  xssFilter: true,
};
if (process.env.NODE_ENV === "production") {
  helmetOptions.contentSecurityPolicy = {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://checkout.razorpay.com"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: [
        "'self'",
        process.env.FRONTEND_URL,
        process.env.ADMIN_PANEL_URL,
        "https://trstprep.vercel.app",
        "https://trstprep-admin.vercel.app",
        "https://trstprep.com",
        "https://www.trstprep.com",
        "https://api.razorpay.com",
        "https://*.supabase.co",
        "wss:",
        "ws:",
      ].filter(Boolean),
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      frameSrc: ["'self'", "https://api.razorpay.com"],
    },
  };
} else {
  helmetOptions.contentSecurityPolicy = {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        "'unsafe-inline'",
        "'unsafe-eval'",
        "https://checkout.razorpay.com",
      ],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      connectSrc: [
        "'self'",
        process.env.FRONTEND_URL || "http://localhost:3000",
        "ws:",
        "wss:",
        "http:",
        "https:",
      ],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      frameSrc: ["'self'", "https://api.razorpay.com"],
    },
  };
}
// HTTPS enforcement. The redirect target comes from CANONICAL_API_ORIGIN
// only (never the Host header), so a poisoned Host cannot redirect off-site.
if (
  process.env.NODE_ENV === "production" &&
  process.env.ENFORCE_HTTPS === "true"
) {
  app.use(createHttpsRedirectMiddleware(process.env.CANONICAL_API_ORIGIN));
}
app.use(helmet(helmetOptions));

// SEC-EDGE-04: Strip Render origin identification headers to prevent backend topology leakage
app.use((_req, res, next) => {
  res.removeHeader("X-Render-Origin-Server");
  res.removeHeader("Rndr-Id");
  const origWriteHead = res.writeHead;
  res.writeHead = function (statusCode, ...rest) {
    res.removeHeader("X-Render-Origin-Server");
    res.removeHeader("Rndr-Id");
    const headers =
      rest.length > 0 && typeof rest[rest.length - 1] === "object"
        ? rest[rest.length - 1]
        : null;
    if (headers && !Array.isArray(headers)) {
      for (const key of Object.keys(headers)) {
        const lower = key.toLowerCase();
        if (lower === "x-render-origin-server" || lower === "rndr-id") {
          delete headers[key];
        }
      }
    }
    return origWriteHead.call(this, statusCode, ...rest);
  };
  next();
});

const getLocalNetworkIPs = () => {
  const ips = [];
  try {
    for (const interfaces of Object.values(os.networkInterfaces())) {
      for (const entry of interfaces ?? []) {
        if (
          (entry.family === "IPv4" || entry.family === 4) &&
          !entry.internal
        ) {
          ips.push(entry.address);
        }
      }
    }
  } catch (error) {
    // LAN address discovery is optional in restricted runtimes.
    logger.warn({ code: error?.code }, "Local network discovery unavailable");
  }
  return ips;
};
const localIPs = getLocalNetworkIPs();
const PRIVATE_IP_REGEX =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})$/;
const allowedOrigins = [
  process.env.FRONTEND_URL,
  process.env.ADMIN_PANEL_URL,
  process.env.CLIENT_URL,
  "https://trstprep.vercel.app",
  "https://trstprep-admin.vercel.app",
  "https://trstprep.com",
  "https://www.trstprep.com",
  ...(process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
].filter(Boolean);
const isDevelopment = process.env.NODE_ENV !== "production";

// Explicit LAN host allowlist (comma-separated host[:port] entries via env).
// Never wildcard-match private IP ranges — only explicitly-listed hosts are trusted.
const ALLOWED_LAN_HOSTS = (process.env.ALLOWED_LAN_HOSTS || "")
  .split(",")
  .map((h) => h.trim())
  .filter(Boolean);
const allowedLanOrigins = new Set(
  ALLOWED_LAN_HOSTS.map((host) =>
    host.startsWith("http") ? host : `http://${host}`,
  ),
);

const isLocalNetworkOrigin = (origin) => {
  if (!origin) return false;
  // Only allow origins explicitly listed in ALLOWED_LAN_HOSTS env var.
  if (allowedLanOrigins.has(origin)) return true;
  // In development, allow localhost/loopback and private IPv4 LAN addresses (e.g. 10.x.x.x, 192.168.x.x, 172.16-31.x.x).
  if (isDevelopment) {
    try {
      const hostname = new URL(origin).hostname;
      if (
        hostname === "localhost" ||
        hostname === "127.0.0.1" ||
        hostname === "[::1]" ||
        hostname === "0.0.0.0"
      )
        return true;
      if (localIPs.includes(hostname) || PRIVATE_IP_REGEX.test(hostname))
        return true;
    } catch {
      return false;
    }
  }
  return false;
};

const RATE_LIMIT_WINDOW_MS = parseInt(
  process.env.RATE_LIMIT_WINDOW_MS || "900000",
  10,
);
const GENERAL_RATE_LIMIT_MAX = parseInt(
  process.env.GENERAL_RATE_LIMIT_MAX || "1000",
  10,
);
const isDev = process.env.NODE_ENV === "development";

const generalLimiter = rateLimit({
  windowMs: RATE_LIMIT_WINDOW_MS,
  max: GENERAL_RATE_LIMIT_MAX,
  message: {
    success: false,
    message: "Too many requests, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => getClientIp(req),
  skip: (req) =>
    isUserAdminRequest(req) ||
    req.path === "/health" ||
    req.path === "/healthz" ||
    (!isProduction && req.headers["x-load-test"] === "true"),
});

// DX-05 / NEW-03: All rate-limiter values env-var driven for ops tuning.
const AUTH_RATE_LIMIT_WINDOW_MS = parseInt(
  process.env.AUTH_RATE_LIMIT_WINDOW_MS || "900000",
  10,
);
const AUTH_RATE_LIMIT_MAX = parseInt(
  process.env.AUTH_RATE_LIMIT_MAX || (isProduction ? "20" : "10000"),
  10,
);
const ADMIN_RATE_LIMIT_WINDOW_MS = parseInt(
  process.env.ADMIN_RATE_LIMIT_WINDOW_MS || "900000",
  10,
);
const ADMIN_RATE_LIMIT_MAX = parseInt(
  process.env.ADMIN_RATE_LIMIT_MAX || "500",
  10,
);

const authLimiter = rateLimit({
  windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
  max: AUTH_RATE_LIMIT_MAX,
  message: {
    success: false,
    message: "Too many authentication attempts, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) =>
    isUserAdminRequest(req) ||
    req.path === "/health" ||
    req.path === "/healthz" ||
    (req.method === "GET" && (req.path === "/me" || req.path === "/csrf")),
});

const adminLimiter = rateLimit({
  windowMs: ADMIN_RATE_LIMIT_WINDOW_MS,
  max: isDev ? ADMIN_RATE_LIMIT_MAX * 100 : ADMIN_RATE_LIMIT_MAX,
  message: {
    success: false,
    message: "Too many admin requests, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => isUserAdminRequest(req) || isDev,
  keyGenerator: (req) => `admin-ip-${getClientIp(req)}`,
});

const CATALOG_RATE_LIMIT_WINDOW_MS = parseInt(
  process.env.CATALOG_RATE_LIMIT_WINDOW_MS || "60000",
  10,
);
const CATALOG_RATE_LIMIT_MAX = parseInt(
  process.env.CATALOG_RATE_LIMIT_MAX || (isProduction ? "120" : "10000"),
  10,
);

const catalogLimiter = rateLimit({
  windowMs: CATALOG_RATE_LIMIT_WINDOW_MS,
  max: CATALOG_RATE_LIMIT_MAX,
  message: {
    success: false,
    message: "Too many catalog requests. Please wait a moment.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) =>
    isUserAdminRequest(req) ||
    (!isProduction && req.headers["x-load-test"] === "true"),
  keyGenerator: (req) => getClientIp(req),
});

// P0 FIX: Razorpay webhook needs raw body for HMAC verification.
// Mount raw parser BEFORE global JSON parser so /api/payments/webhook receives Buffer.
app.use(
  "/api/payments/webhook",
  express.raw({ type: "application/json", limit: "1mb" }),
);
// Profile photo/cover uploads send base64 JSON payloads up to 10MB.
// Mount BEFORE the global 1MB parser so it is not rejected before user.routes.js.
app.put("/api/users/profile", express.json({ limit: "10mb" }));
// OBS-03: Global body limit is 1MB; larger JSON routes must mount their parser above this line.
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(cookieParser());
// Capture a server-side receipt timestamp after parsing the complete body,
// before rate limiting or CSRF/DB work. Network upload time is not exempt.
app.use((req, _res, next) => {
  req.assessmentReceivedAtMs = Date.now();
  next();
});

app.use(monitoringMiddleware);
app.use(publicIdResponseMiddleware);

app.get("/favicon.ico", (req, res) => res.status(204).end());

app.get("/", (req, res) => {
  if (isProduction) {
    return res.status(204).end();
  }
  res.json({
    success: true,
    status: "online",
  });
});

// Lightweight zero-DB liveness probe for Render & keep-warm monitors
app.get("/healthz", (_req, res) => {
  res.status(200).json({
    status: "ok",
    uptime: Math.round(process.uptime()),
  });
});

// Production readiness checks only the runtime database. Deep diagnostics
// still run in non-production. No externally shared cache for either route.
const checkProductionDatabase = createDatabaseReadiness(() =>
  pool.query({ text: "SELECT 1", query_timeout: 1500 }),
);
const productionReadiness = async (res) => {
  const healthy = await checkProductionDatabase();
  return res
    .set("Cache-Control", "no-store")
    .status(healthy ? 200 : 503)
    .json({
      status: healthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
    });
};

app.get("/health", async (req, res) => {
  if (isProduction) return productionReadiness(res);
  const health = {
    status: "ok",
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  };
  try {
    await pool.query("SELECT 1");
    health.db = "connected";
  } catch {
    health.db = "disconnected";
    health.status = "degraded";
  }
  // Check Redis if available
  if (global.redis) {
    try {
      await global.redis.ping();
      health.redis = "connected";
    } catch {
      health.redis = "disconnected";
    }
  }
  const statusCode = health.status === "ok" ? 200 : 503;
  res.status(statusCode).json(health);
});

app.use(
  cors({
    origin: (origin, callback) => {
      if (isDevelopment && origin && process.env.REQUEST_METHOD !== "OPTIONS")
        logger.debug(`[CORS Check] Origin: ${origin}`);
      if (!origin) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      if (isLocalNetworkOrigin(origin)) {
        logger.debug(`[CORS] Allowed LAN: ${origin}`);
        return callback(null, true);
      }
      // M1: localhost/loopback origins are only permitted in development. A
      // misconfigured NODE_ENV (e.g. unset, "staging") will NOT fall through to
      // this dev allowlist.
      if (isDevelopment) {
        try {
          const hostname = new URL(origin).hostname;
          const devOrigins = [
            "localhost",
            "127.0.0.1",
            "0.0.0.0",
            "[::1]",
            ...localIPs,
          ];
          const devPorts = ["3000", "3001", "3002", "5001", "5173"];
          const url = new URL(origin);
          const isDevHost =
            devOrigins.includes(hostname) || PRIVATE_IP_REGEX.test(hostname);
          if (isDevHost && (devPorts.includes(url.port) || !url.port)) {
            logger.debug(`[CORS] Allowed Dev Origin: ${origin}`);
            return callback(null, true);
          }
          if (isDevHost) {
            logger.debug(`[CORS] Allowed Dev Host: ${origin}`);
            return callback(null, true);
          }
        } catch {
          /* ignore */
        }
        logger.warn(`[CORS] Blocked unknown origin: ${origin}`);
        const err = new Error(`Origin ${origin} not in development allowlist`);
        err.statusCode = 403;
        err.status = 403;
        err.code = "CORS_ORIGIN_BLOCKED";
        err.isOperational = true;
        return callback(err);
      }
      logger.warn(`[CORS] Blocked origin: ${origin}`);
      const err = new Error("Not allowed by CORS");
      err.statusCode = 403;
      err.status = 403;
      err.code = "CORS_ORIGIN_BLOCKED";
      err.isOperational = true;
      callback(err);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "X-CSRF-Token",
      "X-Admin-API-Key",
      // Sent by frontend/admin-panel for per-app session fingerprinting
      // (SessionCaptureService). Required in preflight when clients call the
      // API cross-origin (direct API_BASE_URL, not through the dev proxy).
      "X-Client-App",
      // Short-lived FortSpy stream JWT (fortspy.js /stream/:id) — must be
      // preflight-allowed or cross-origin browsers reject the stream fetch.
      "X-Stream-Token",
    ],
    exposedHeaders: ["X-CSRF-Token"],
    maxAge: 86400,
  }),
);

// Origin validation — CSRF defense-in-depth for state-changing requests.
// Applied globally so it also covers /api/auth/refresh (which CSRF token
// validation intentionally skips). GET/HEAD/OPTIONS and webhook callbacks are
// exempt inside the middleware itself.
app.use(validateOrigin);

app.use("/api", generalLimiter);
app.use(["/api/tests", "/api/exams", "/api/series"], catalogLimiter);
app.use(cacheControlMiddleware);
app.use(requestDedup);
// NOTE: the app-level catch-all responseCache(...) mount was removed. It
// stacked a second cache layer above routes that already carry their own
// responseCache(...) — the shared inFlight barrier collided on identical
// keys across layers, deadlocking cold GETs for the 12s barrier timeout
// (measured ~12.5s first-hit stalls on subscription-plans/exams/tests),
// and its "res:" copies were never invalidated by namespace-scoped
// invalidation, risking stale responses after admin edits. Route-level
// caches remain authoritative; heavy unrouted public paths are covered by
// their own namespace caches.
app.use(maintenanceMiddleware);
app.use("/api/auth", authLimiter, authRoutes);

app.use("/api/admin/assets/upload", createUploadLimiter());

// QUESTION ENGINE FIX #5 (HIGH): question/answer/solution images under
// /uploads and /storage must not be publicly fetchable. Guard image requests
// with requireImageAuth (valid session required). Legacy unguarded file types
// keep flowing publicly for backward compatibility, and the
// public avatar/banner route below is intentionally left unguarded.

// Image auth must run BEFORE imageOptimization and static serving so that
// unauthenticated requests cannot bypass requireImageAuth by appending ?w=... or ?format=...
app.use(
  "/uploads",
  guardAssetPath(path.join(__dirname, "..", "uploads"), {
    requireAuth: requireImageAuth,
  }),
  imageOptimization,
  (req, res, next) => {
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cross-Origin-Embedder-Policy", "unsafe-none");
    next();
  },
  express.static(path.join(__dirname, "..", "uploads"), {
    maxAge: "7d",
    etag: true,
  }),
  (req, res, next) => {
    const safeProfileFile = (file) => {
      try {
        return fs.realpathSync(file) === file && fs.statSync(file).isFile();
      } catch {
        return false;
      }
    };
    // Check if an avatar/banner was requested from a legacy path or missing file
    const decoded = req.decodedAssetPath;
    if (!isPublicProfilePath(decoded)) return next();
    const filename = path.basename(decoded);
    if (PUBLIC_PROFILE_ASSET_RE.test(filename) && /^avatar_/i.test(filename)) {
      const inAvatars = path.join(
        __dirname,
        "..",
        "uploads",
        "avatars",
        filename,
      );
      if (safeProfileFile(inAvatars)) {
        return res.sendFile(inAvatars);
      }
      const inImages = path.join(
        __dirname,
        "..",
        "uploads",
        "images",
        filename,
      );
      if (safeProfileFile(inImages)) {
        return res.sendFile(inImages);
      }
      const match = filename.match(/^avatar_(\d+)_/i);
      if (match) {
        const userId = match[1];
        const avatarsDir = path.join(__dirname, "..", "uploads", "avatars");
        if (
          fs.existsSync(avatarsDir) &&
          fs.realpathSync(avatarsDir) === avatarsDir
        ) {
          const files = fs
            .readdirSync(avatarsDir)
            .filter((f) =>
                f.startsWith(`avatar_${userId}_`) &&
                isPublicProfilePath(`/avatars/${f}`) &&
                safeProfileFile(path.join(avatarsDir, f)),
              );
          if (files.length > 0) {
            return res.sendFile(path.join(avatarsDir, files[files.length - 1]));
          }
        }
      }
      return res
        .status(200)
        .type("svg")
        .set("Cache-Control", "public, max-age=300")
        .send(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" role="img" aria-label="User avatar"><rect width="80" height="80" rx="40" fill="#e2e8f0"/><circle cx="40" cy="31" r="14" fill="#64748b"/><path d="M16 70c3-14 12-21 24-21s21 7 24 21" fill="#64748b"/></svg>',
        );
    }
    if (PUBLIC_PROFILE_ASSET_RE.test(filename) && /^banner_/i.test(filename)) {
      const inAvatars = path.join(
        __dirname,
        "..",
        "uploads",
        "avatars",
        filename,
      );
      if (safeProfileFile(inAvatars)) {
        return res.sendFile(inAvatars);
      }
      const inImages = path.join(
        __dirname,
        "..",
        "uploads",
        "images",
        filename,
      );
      if (safeProfileFile(inImages)) {
        return res.sendFile(inImages);
      }
      const match = filename.match(/^banner_(\d+)_/i);
      if (match) {
        const userId = match[1];
        const avatarsDir = path.join(__dirname, "..", "uploads", "avatars");
        if (
          fs.existsSync(avatarsDir) &&
          fs.realpathSync(avatarsDir) === avatarsDir
        ) {
          const files = fs
            .readdirSync(avatarsDir)
            .filter((f) =>
                f.startsWith(`banner_${userId}_`) &&
                isPublicProfilePath(`/avatars/${f}`) &&
                safeProfileFile(path.join(avatarsDir, f)),
              );
          if (files.length > 0) {
            return res.sendFile(path.join(avatarsDir, files[files.length - 1]));
          }
        }
      }
      return res
        .status(200)
        .type("svg")
        .set("Cache-Control", "public, max-age=300")
        .send(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 400" role="img" aria-label="Banner"><rect width="1200" height="400" fill="#6366f1"/></svg>',
        );
    }
    next();
  },
);

// Avatars/banners are public profile assets — left unauthenticated by design.
app.use(
  "/assets/avatar",
  (req, res, next) => {
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    next();
  },
  express.static(path.join(__dirname, "..", "uploads", "avatars"), {
    // Avatar/banner filenames are timestamped and never mutated in place, so
    // they can be cached aggressively and treated as immutable by the browser.
    maxAge: "30d",
    immutable: true,
    etag: true,
  }),
  // A profile can reference an asset created by a previous deployment. Check images and user candidate, or serve placeholder.
  (req, res) => {
    const filename = path.basename(req.path);
    if (!PUBLIC_PROFILE_ASSET_RE.test(filename)) {
      return res.status(404).end();
    }
    const inImages = path.join(__dirname, "..", "uploads", "images", filename);
    if (fs.existsSync(inImages)) {
      return res.sendFile(inImages);
    }
    const match = filename.match(/^(avatar|banner)_(\d+)_/i);
    if (match) {
      const [, kind, userId] = match;
      const avatarsDir = path.join(__dirname, "..", "uploads", "avatars");
      if (fs.existsSync(avatarsDir)) {
        const files = fs
          .readdirSync(avatarsDir)
          .filter((f) => f.startsWith(`${kind}_${userId}_`))
          .sort();
        if (files.length > 0) {
          return res.sendFile(path.join(avatarsDir, files[files.length - 1]));
        }
      }
    }
    if (/^banner_/i.test(filename)) {
      return res.status(404).set("Cache-Control", "no-store").end();
    }
    res
      .status(200)
      .type("svg")
      .set("Cache-Control", "public, max-age=300")
      .send(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80" role="img" aria-label="User avatar"><rect width="80" height="80" rx="40" fill="#e2e8f0"/><circle cx="40" cy="31" r="14" fill="#64748b"/><path d="M16 70c3-14 12-21 24-21s21 7 24 21" fill="#64748b"/></svg>',
      );
  },
);

app.use(
  "/storage",
  guardTestContentStatic,
  guardAssetPath(path.join(__dirname, "..", "storage"), {
    storage: true,
    requireAuth: requireImageAuth,
  }),
  (req, res, next) => {
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    next();
  },
  express.static(path.join(__dirname, "..", "storage"), {
    maxAge: "7d",
    etag: true,
  }),
);

app.get("/api/health", async (req, res) => {
  if (isProduction) return productionReadiness(res);
  try {
    const dbHealth =
      typeof dbHelpers.healthCheck === "function"
        ? await dbHelpers.healthCheck()
        : await (async () => {
            const startedAt = Date.now();
            try {
              await pool.query("SELECT 1");
              return {
                healthy: true,
                latencyMs: Date.now() - startedAt,
                provider: "postgres",
              };
            } catch (err) {
              return {
                healthy: false,
                error: err.message,
                provider: "postgres",
              };
            }
          })();
    const redisHealth = getRedisStatus();
    const queueHealth = await getQueueStatus();

    // Sanitize dbHealth to prevent info leakage
    const cleanDbHealth = {
      healthy: dbHealth.healthy,
      latencyMs: dbHealth.latencyMs,
      provider: dbHealth.provider,
    };
    if (dbHealth.error) {
      cleanDbHealth.error = dbHealth.error;
    }

    // Sanitize redisHealth to prevent info leakage
    const cleanRedisHealth = {
      enabled: redisHealth?.enabled,
      connected: redisHealth?.connected,
      status: redisHealth?.status,
    };
    if (redisHealth?.error) {
      cleanRedisHealth.error = redisHealth.error;
    }

    // Sanitize queueHealth to prevent info leakage
    const cleanQueueHealth = {
      enabled: queueHealth?.enabled,
      status: queueHealth?.status,
    };
    if (queueHealth?.error) {
      cleanQueueHealth.error = queueHealth.error;
    }

    if (!cleanDbHealth.healthy) {
      return res.status(503).json({
        status: "degraded",
        message: "Database connection issues",
        database: "PostgreSQL",
        dbHealth: cleanDbHealth,
        redis: cleanRedisHealth,
        queues: cleanQueueHealth,
        timestamp: new Date().toISOString(),
      });
    }

    const degraded = cleanRedisHealth.enabled && !cleanRedisHealth.connected;
    res.status(degraded ? 206 : 200).json({
      status: degraded ? "degraded" : "ok",
      message: degraded
        ? "API is running, but Redis/queue services are degraded"
        : "Trstprep API is running with PostgreSQL + Redis queue foundations",
      database: "PostgreSQL",
      dbHealth: cleanDbHealth,
      redis: cleanRedisHealth,
      queues: cleanQueueHealth,
      integrations: describeIntegrations(),
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    if (process.env.NODE_ENV === "production") {
      return res
        .status(503)
        .json({ status: "error", timestamp: new Date().toISOString() });
    }
    res.status(503).json({
      status: "error",
      message: "Health check failed",
      error: error.message,
      timestamp: new Date().toISOString(),
    });
  }
});

// ============================================================
// FIX 2.5: /metrics endpoint requires authentication
// Set METRICS_AUTH_TOKEN env var. Prometheus config must include:
//   authorization:
//     credentials: <your-token>
// In development, unauthenticated access is allowed with a warning.
// ============================================================
app.get(
  "/metrics",
  (req, res, next) => {
    const metricsToken = process.env.METRICS_AUTH_TOKEN;
    if (metricsToken) {
      const authHeader = req.headers.authorization || "";
      const provided = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7)
        : authHeader;
      // FIX: constant-time compare (was `provided !== metricsToken`, which
      // leaks the token through response-time side channels).
      if (!secretsEqual(provided, metricsToken)) {
        return res
          .status(401)
          .send("Unauthorized: invalid or missing METRICS_AUTH_TOKEN");
      }
    } else if (process.env.NODE_ENV === "production") {
      logger.error(
        "[SECURITY] /metrics endpoint blocked: no METRICS_AUTH_TOKEN configured in production!",
      );
      return res
        .status(401)
        .send("Unauthorized: METRICS_AUTH_TOKEN is not configured");
    }
    next();
  },
  async (req, res) => {
    try {
      const memory = process.memoryUsage();
      const uptime = process.uptime();
      const freeMem = os.freemem();
      const totalMem = os.totalmem();

      let dbLatency = 0;
      let dbStatus = 1;
      try {
        const start = Date.now();
        await pool.query("SELECT 1");
        dbLatency = Date.now() - start;
      } catch {
        dbStatus = 0;
      }

      res.set("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
      res.send(`# HELP process_uptime_seconds Uptime of the Node.js process in seconds.
# TYPE process_uptime_seconds gauge
process_uptime_seconds ${uptime}

# HELP process_resident_memory_bytes Resident memory size in bytes.
# TYPE process_resident_memory_bytes gauge
process_resident_memory_bytes ${memory.rss}

# HELP process_heap_total_bytes Total size of the allocated heap in bytes.
# TYPE process_heap_total_bytes gauge
process_heap_total_bytes ${memory.heapTotal}

# HELP process_heap_used_bytes Memory used by heap in bytes.
# TYPE process_heap_used_bytes gauge
process_heap_used_bytes ${memory.heapUsed}

# HELP system_free_memory_bytes Free system memory in bytes.
# TYPE system_free_memory_bytes gauge
system_free_memory_bytes ${freeMem}

# HELP system_total_memory_bytes Total system memory in bytes.
# TYPE system_total_memory_bytes gauge
system_total_memory_bytes ${totalMem}

# HELP db_status Status of connection to PostgreSQL (1 = up, 0 = down).
# TYPE db_status gauge
db_status ${dbStatus}

# HELP db_query_latency_ms Database simple query response latency in milliseconds.
# TYPE db_query_latency_ms gauge
db_query_latency_ms ${dbLatency}
`);
    } catch {
      res.status(500).send("Error generating metrics");
    }
  },
);

app.get("/api/metrics", protect, admin, (req, res) => metricsHandler(req, res));

// ── Canonical route mounts (/api/* only) ──────────────────────────────
// Previously routes were mounted at both /api/v1/* and /api/* (triple-mounted
// in some cases). Consolidated to /api/* as single canonical path. The frontend
// and admin panel both use /api/* prefix.

app.use(adminIpAllowlist);
// Note: subscriptionAdminRoutes and adminLimiter are mounted inside admin.js
// so that subscriptions inherit the full admin security pipeline and adminLimiter
// evaluates after authentication (avoiding admin lockout).
app.use("/api/admin", adminRoutes);

const publicQuizzesRouter = express.Router();
publicQuizzesRouter.get(["/", "/:id"], (req, res, next) => {
  const suffix = req.url === "/" ? "" : req.url.replace(/^\/\?/, "?");
  req.url = `/quizzes${suffix}`;
  return testsRoutes(req, res, next);
});

app.use("/api/tests", validateCsrfToken, testsRoutes);
app.use("/api/quizzes", publicQuizzesRouter);
app.use("/api/questions", validateCsrfToken, questionsRoutes);
app.use("/api/study", studyRoutes);
app.use("/api/users", validateCsrfToken, usersRoutes);
app.use("/api/users", validateCsrfToken, examEnrollmentRoutes);
app.use("/api/users", validateCsrfToken, studyMaterialEnrollmentRoutes);
app.use("/api/exams", examRoutes);
app.use("/api/exam-yearly", validateCsrfToken, examYearlyRoutes);
app.use("/api/exam-seasons", examSeasonsRoutes);
app.use("/api/series", seriesRoutes);
app.use("/api/exam-info", examInfoRoutes);
app.use("/api/test-categories", validateCsrfToken, testCategoryRoutes);
app.use("/api/exam-categories", examCategoryRoutes);
app.use("/api/notes", protect, validateCsrfToken, notesRoutes);
app.use("/api/bookmarks", validateCsrfToken, bookmarksRoutes);
app.use("/api/notifications", validateCsrfToken, notificationsRoutes);
app.use("/api/achievements", validateCsrfToken, achievementsRoutes);
const adminGuardRouter = express.Router();
adminGuardRouter.use(normalizeFields({ methods: ["POST", "PUT", "PATCH"] }));
adminGuardRouter.use(restrictAdminOrigin);
adminGuardRouter.use(validateAdminApiKey);
adminGuardRouter.use(protect);
adminGuardRouter.use(admin);
adminGuardRouter.use(adminGuardLimiter);
adminGuardRouter.use(validateCsrfToken);
adminGuardRouter.use(loadAdminPermissions);
adminGuardRouter.use(requireAdminPermission);
adminGuardRouter.use((req, res, next) => {
  if (req.method === "GET" && !req.path.match(/\/[^/]+\/[^/]+$/)) {
    return next();
  }
  return auditMiddleware({ includeBody: true })(req, res, next);
});

const conditionalAdminGuard = (predicate) => (req, res, next) => {
  if (!predicate(req)) return next();
  return adminGuardRouter(req, res, next);
};

const isNonReadRequest = (req) =>
  !["GET", "HEAD", "OPTIONS"].includes(String(req.method || "").toUpperCase());

const isBlogAdminRequest = (req) => {
  const path = req.path || "/";
  return (
    isNonReadRequest(req) || path === "/admin" || path.startsWith("/admin/")
  );
};

app.use(
  "/api/blogs",
  conditionalAdminGuard(isBlogAdminRequest),
  validateCsrfToken,
  blogRoutes,
);
app.use(
  "/api/blog",
  conditionalAdminGuard(isBlogAdminRequest),
  validateCsrfToken,
  blogRoutes,
);
app.use("/api/referrals", validateCsrfToken, referralsRoutes);
app.use("/api/doubts", validateCsrfToken, doubtsRoutes);
app.use("/api/study-groups", validateCsrfToken, studyGroupsRoutes);
app.use(
  "/api/stages",
  conditionalAdminGuard(isNonReadRequest),
  validateCsrfToken,
  stageRoutes,
);
app.use("/api/payments", validateCsrfToken, paymentRoutes);
app.use("/api/current-affairs", validateCsrfToken, currentAffairsRoutes);
app.use("/api/attempt", protect, validateCsrfToken, attemptRoutes);
app.use("/api/practice", validateCsrfToken, practiceRoutes);
app.use("/api/notifications-pref", validateCsrfToken, notificationsPrefRoutes);
app.use("/api/auth/phone", authLimiter, phoneAuthRoutes);
app.use("/api/sessions", validateCsrfToken, sessionRoutes);
app.use("/api/subscriptions", validateCsrfToken, subscriptionRoutes);
app.use("/api/intelligence", validateCsrfToken, intelligenceRoutes);
app.use("/api/discussions", validateCsrfToken, discussionsRoutes);
app.use("/api/promotions", validateCsrfToken, promotionsRoutes);
app.use("/api/tag-configs", validateCsrfToken, tagConfigRoutes);
app.use("/api/pyps", pypHierarchyRoutes);
// Compatibility alias — same router, chain-complete. LeaderboardResultsUnified.jsx
// (out of scope) still calls /leaderboards/admin/list + /stats; remove this mount
// once that page migrates to /admin/leaderboards/*.
app.use(
  "/api/leaderboards/admin",
  normalizeFields({ methods: ["POST", "PUT", "PATCH"] }),
  leaderboardAdminRoutes,
);
app.use("/api/enrollments", enrollmentsAdminRoutes);
app.use("/api/community", validateCsrfToken, communityRoutes);
// Admin-only legacy analytics surface: run the canonical admin guard chain
// (origin, API key, JWT, RBAC, CSRF, audit) instead of CSRF alone.
app.use("/api/analytics", adminGuardRouter, analyticsRoutes);
app.use("/api/fortspy", (_req, res) =>
  res.status(410).json({
    success: false,
    code: "GONE",
    message: "Legacy FortSpy streaming endpoints have been retired",
  }),
);
app.use("/api/import", adminGuardRouter, importRoutes);
app.use("/api/embeddings", validateCsrfToken, embeddingRoutes);
app.use("/api/node-engine", validateCsrfToken, nodeEngineRoutes);

// AI & adaptive routes (previously only at /api/v1/*)
app.use("/api/math", validateCsrfToken, mathRoutes);
app.use("/api/adaptive", validateCsrfToken, adaptiveTestRoutes);
app.use("/api/ai/mentor", validateCsrfToken, aiMentorRoutes);
app.use("/api/ai/explanation", validateCsrfToken, aiExplanationRoutes);
app.use("/api/ai/logs", validateCsrfToken, aiGenerationLogRoutes);
app.use("/api/adaptive-difficulty", adaptiveDifficultyRoutes);
app.use("/api/topic-analytics", topicAnalyticsRoutes);
app.use("/api/weak-areas", weakAreaDetectionRoutes);
app.use("/api/live-mock", validateCsrfToken, liveMockRoutes);
// NOTE: /api/live-tests is intentionally NOT mounted here. The identical
// router (live-tests-public.js) is mounted once, with all other extracted
// public routes, by mountExtractedRoutes() below (see public-routes-index.js).
// Registering it twice would register every route handler twice.
app.use("/api/ranking", rankingRoutes);
app.use("/api/smart-revision", validateCsrfToken, smartRevisionRoutes);
app.use("/api/revision", validateCsrfToken, smartRevisionRoutes);
app.use("/api/search/questions", questionSearchRoutes);
app.use("/api/search/vector", validateCsrfToken, vectorSearchRoutes);
app.use("/api/test-templates", validateCsrfToken, testTemplateRoutes);
app.use("/api/question-builder", questionBuilderRoutes);
app.use("/api/test-builder", validateCsrfToken, testBuilderRoutes);
app.use("/api/sections", validateCsrfToken, sectionRoutes);
app.use("/api/study-materials", studyRoutes);
app.use("/api/kb", kbPublicRoutes);
app.use("/api/certificates", certificatesRoutes);
app.use("/api/assets", assetRoutes);

// Certificate Generation & Verification Engine
app.get("/api/certificates/:attemptId", protect, async (req, res) => {
  try {
    const result = await certificateService.generateCertificate(
      req.params.attemptId,
      req.user.id,
    );
    if (!result.success)
      return res.status(result.statusCode || 400).json(result);
    res.json(result);
  } catch (err) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(err) });
  }
});
app.get("/api/certificates/verify/:hash", async (req, res) => {
  try {
    const result = await certificateService.verifyCertificate(req.params.hash);
    res.json(result);
  } catch (err) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(err) });
  }
});

mountExtractedRoutes(app);

if (process.env.SENTRY_DSN) {
  Sentry.setupExpressErrorHandler(app);
}
setupSwagger(app);
app.use(notFoundHandler);
app.use(errorHandler);

// Optional warming never holds up the listener or scheduler startup.
const enabledFlag = (value) =>
  ["true", "1", "yes", "on"].includes(
    String(value ?? "")
      .trim()
      .toLowerCase(),
  );
const warmPublicCaches = async (signal) => {
  if (
    enabledFlag(process.env.WARMUP_OFF) ||
    enabledFlag(process.env.PRIME_DB_OFF)
  )
    return;
  let warmed = 0;
  for (const path of [
    "/api/settings/public",
    "/api/exam-categories",
    "/api/test-categories",
    "/api/series",
  ]) {
    if (signal.aborted) break;
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}${path}`, {
        headers: { "x-request-id": "warmup" },
        signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      });
      await response.arrayBuffer();
      if (response.ok) warmed++;
    } catch {
      // Best-effort only: do not retry while real traffic needs the pool.
    }
  }
  if (!signal.aborted) logger.info({ warmed }, "Optional public caches warmed");
};
let warmupController;

/**
 * Should this process apply pending migrations at boot?
 *
 * Development is the default-skip case because `npm run dev` watches
 * src/infrastructure (which contains the migrations directory) and restarts on
 * any file change there. Unconditional boot-time migration turned "save a new
 * .sql file" into "run it against production", with no review step.
 *
 * Production keeps migrating at boot so the existing deploy path (Docker,
 * `pnpm start`, rolling-deploy.sh) is unchanged.
 */
const resolveMigrateAtBoot = () => {
  const raw = String(process.env.RUN_MIGRATIONS_AT_BOOT ?? "")
    .trim()
    .toLowerCase();
  if (raw === "true" || raw === "1" || raw === "yes") return true;
  if (raw === "false" || raw === "0" || raw === "no") return false;
  return !isDevelopment;
};

const startServer = async () => {
  const bootStartedAt = Date.now();
  let phaseStartedAt = bootStartedAt;
  const recordBootPhase = (phase) => {
    const now = Date.now();
    logger.info(
      {
        phase,
        durationMs: now - phaseStartedAt,
        elapsedMs: now - bootStartedAt,
      },
      "Backend boot phase",
    );
    phaseStartedAt = now;
  };
  try {
    if (!isDevelopment && existsSync(READY_FILE)) unlinkSync(READY_FILE);
    const connected = await testConnection(5, 3000);
    if (!connected) {
      logger.error("Failed to connect to database after multiple attempts");
      process.exit(1);
    }
    recordBootPhase("database-connect");
    // Migration policy (see MIGRATION_BOOT_POLICY below).
    //
    // `npm run dev` runs Node --watch with `--watch-path src/infrastructure`,
    // which is recursive and has no extension filter — so it includes
    // src/infrastructure/database/migrations. Creating or editing any .sql file
    // therefore restarted the process, and the restart ran runMigrations() with
    // no gate, applying unreviewed DDL to whatever DATABASE_URL pointed at. Both
    // 151 and 152 were applied to production that way.
    //
    // The watch loop is a development-only concern, so the policy is:
    //   RUN_MIGRATIONS_AT_BOOT unset  -> apply in production, SKIP in development
    //   RUN_MIGRATIONS_AT_BOOT=true   -> always apply
    //   RUN_MIGRATIONS_AT_BOOT=false  -> never apply (preview only)
    if (resolveMigrateAtBoot()) {
      logger.info("Verifying and applying database migrations...");
      const migrationPool = createMigrationPool();
      try {
        await runMigrations(migrationPool, {
          afterMigrations: () => dbHelpers.clearColumnExistsCache(),
        });
      } finally {
        await migrationPool.end();
      }
    } else {
      const preview = await previewMigrations(getServicePool());
      logger.warn(
        `Migrations NOT applied at boot (development default). ` +
          (preview.pending.length
            ? `${preview.pending.length} pending: ${preview.pending.join(", ")}. ` +
              "Apply explicitly with RUN_MIGRATIONS_AT_BOOT=true npm run dev, " +
              "or: node scripts/run-migrations.mjs"
            : "Schema is up to date."),
      );
    }

    recordBootPhase("migrations");
    logger.info("Warming database connection pools...");
    try {
      const { writeWarmed, readWarmed } = await warmPools();
      logger.info(
        `Connection pools warmed (write: ${writeWarmed}, read: ${readWarmed}).`,
      );
    } catch (e) {
      if (e.code === "RLS_NOT_ENFORCED") throw e;
      logger.warn(`Pool warming failed (non-fatal): ${e.message}`);
    }
    recordBootPhase("runtime-pools");

    logger.info("Initializing Redis and background queues...");
    await initRedis();
    // Store Redis client reference for phone auth OTP store
    const redisClient = getRedisClient();
    if (redisClient) global.redis = redisClient;
    initQueues();
    recordBootPhase("redis-and-queues");

    logger.info("Initializing Event-Driven Message Broker...");
    await messageBroker.init();
    registerUserEventSubscribers();
    recordBootPhase("message-broker");

    logger.info("Initializing WebSocket server...");
    const server = createServer(app);
    httpServer = server;
    await initWebSocket(server);
    recordBootPhase("websocket");

    // FIX #11: Per-request timeout to bound runaway/abandoned connections.
    server.setTimeout(30000);
    server.headersTimeout = 31000;

    logger.info("Starting server listener...");
    server.listen(PORT, "0.0.0.0", async () => {
      recordBootPhase("listener");
      const localIPs = getLocalNetworkIPs();
      const primaryIP = localIPs[0] || "localhost";
      logger.info(`Server running on http://localhost:${PORT}`);
      localIPs.forEach((ip) =>
        logger.info(`Network access: http://${ip}:${PORT}`),
      );
      logger.info(`Frontend (port 3000) is configured to proxy requests here.`);
      logger.info(`WebSocket enabled: ws://${primaryIP}:${PORT}`);
      logger.info(`API Health: http://${primaryIP}:${PORT}/api/health`);
      if (!isDevelopment) {
        try {
          await writeFile(READY_FILE, String(Date.now()));
          logger.info(`Readiness signal written to ${READY_FILE}`);
        } catch (e) {
          logger.warn(`Failed to write readiness signal: ${e.message}`);
        }
      }

      if (isQueueEnabled()) {
        // Reliability fix: schedule a BullMQ repeatable job instead of a raw
        // setInterval. BullMQ retries failures with exponential backoff
        // (DEFAULT_JOB_OPTIONS) and survives process restarts. Keep the job
        // payload stable so restarts don't register duplicate repeatables.
        try {
          await addJob(
            QUEUE_NAMES.NOTIFICATIONS,
            "notifications.scheduled-reminders",
            {
              name: "scheduled_reminder",
              payload: { inactivityHours: 24 },
            },
            {
              repeat: { every: 6 * 60 * 60 * 1000 },
              jobId: "scheduled-reminders-6h",
            },
          );
          logger.info(
            "Scheduled repeating reminder job (every 6h, with retry).",
          );
        } catch (e) {
          logger.warn(`Failed to schedule reminder job: ${e.message}`);
        }
      }

      logger.info(`[Redis] ${getRedisStatus().message}`);
      logger.info(`[Queue] ${isQueueEnabled() ? "Enabled" : "Disabled"}`);
      logger.info(`Background initialization complete.`);

      try {
        startScheduler();
        startOutboxPoller();
        startAttemptCleaner();
        subscriptionService
          .processExpiredSubscriptions()
          .catch((e) =>
            logger.warn(
              `[SubscriptionExpiry] Startup run failed: ${e.message}`,
            ),
          );
        // Distributed lock on the dedicated subscription key (never the
        // scheduler lock — sharing it would let a long sweep block test
        // state transitions and vice versa) so only one replica runs the
        // hourly expiry sweep in scaled deployments.
        const runSubscriptionSweep = async () => {
          const redis = getRedisClient();
          let lockAcquired = false;
          if (redis) {
            try {
              const locked = await redis.set(
                SUBSCRIPTION_LOCK_KEY,
                "locked",
                "PX",
                55_000,
                "NX",
              );
              if (!locked) return;
              lockAcquired = true;
            } catch {
              /* fail-open to local execution on Redis error */
            }
          }
          try {
            await subscriptionService
              .processExpiredSubscriptions()
              .catch((e) =>
                logger.warn(
                  `[SubscriptionExpiry] Interval run failed: ${e.message}`,
                ),
              );
          } finally {
            // Release immediately so the next tick never waits out the full
            // TTL after a fast sweep; TTL remains as the crash-safety net.
            if (redis && lockAcquired) {
              try {
                await redis.del(SUBSCRIPTION_LOCK_KEY);
              } catch {
                /* best-effort */
              }
            }
          }
        };
        subscriptionSweeperHandle = setInterval(
          runSubscriptionSweep,
          60 * 60 * 1000,
        );
        subscriptionSweeperHandle.unref?.();
        if (isProduction) {
          startAccountPurgeCron();
        }
        logger.info(
          "Schedulers, subscription expiry worker, and background cleaners started successfully.",
        );
      } catch (err) {
        logger.error(`Failed to start schedulers: ${err.message}`);
      }
      warmupController = new AbortController();
      const signal = warmupController.signal;
      setTimeout(() => {
        void warmPublicCaches(signal);
      }, 8000).unref();
      logger.info(
        `Available endpoints: /api/auth/*, /api/admin/*, /api/tests/*, /api/study/*`,
      );
    });
  } catch (error) {
    logger.error(`Server startup error: ${error.message}`);
    process.exit(1);
  }
};

let shutdownPromise = null;
let shutdownExitCode = 0;
const gracefulShutdown = async (signal, exitCode = 0) => {
  shutdownExitCode = Math.max(shutdownExitCode, exitCode);
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    logger.info(`${signal} received. Shutting down gracefully...`);
    warmupController?.abort();
    try {
      if (existsSync(READY_FILE)) unlinkSync(READY_FILE);
    } catch {
      /* ignore */
    }
    // Shutdown order: close the HTTP server FIRST so no new connections are
    // accepted while background work drains (previously close was last, which
    // parked SIGTERM behind keep-alive sockets until the 15s force path).
    try {
      if (httpServer) {
        let httpCloseTimer = null;
        // Close idle keep-alive sockets immediately so SIGTERM drains fast.
        httpServer.closeIdleConnections?.();
        // Race the close against a 15s force path: a hung socket must not park
        // SIGTERM forever (container orchestrators SIGKILL).
        await Promise.race([
          new Promise((resolve) => httpServer.close(resolve)),
          new Promise((resolve) => {
            httpCloseTimer = setTimeout(() => {
              httpServer?.closeAllConnections?.();
              resolve();
            }, 15000);
            httpCloseTimer.unref?.();
          }),
        ]);
        if (httpCloseTimer) clearTimeout(httpCloseTimer);
        httpServer = null;
      }
    } catch (err) {
      logger.warn(`Failed to close HTTP server gracefully: ${err.message}`);
    }
    try {
      stopScheduler();
      stopOutboxPoller();
      stopAttemptCleaner();
      try {
        stopAttemptThrottleSweep?.();
      } catch {
        /* throttle sweep already stopped */
      }
      try {
        if (csrfCleanupInterval) clearInterval(csrfCleanupInterval);
      } catch {
        /* csrf sweeper already cleared */
      }
      if (subscriptionSweeperHandle) {
        clearInterval(subscriptionSweeperHandle);
        subscriptionSweeperHandle = null;
      }
      try {
        stopAccountPurgeCron();
      } catch {
        /* account purge cron already stopped */
      }
      logger.info("Schedulers and background cleaners stopped.");
    } catch (err) {
      logger.warn(`Failed to stop schedulers gracefully: ${err.message}`);
    }
    try {
      // Bound the email drain: an unreachable SMTP spool must not stall
      // shutdown past a 5s grace window (then queues/sockets/DB still close).
      let emailDrainTimer = null;
      await Promise.race([
        drainEmailQueue(),
        new Promise((resolve) => {
          emailDrainTimer = setTimeout(resolve, 5000);
          emailDrainTimer.unref?.();
        }),
      ]);
      if (emailDrainTimer) clearTimeout(emailDrainTimer);
      await closeQueueResources();
      await closeWebSocket();
      try {
        await messageBroker.unsubscribeAll?.();
      } catch {
        /* broker may not support bulk unsubscribe */
      }
      await messageBroker.close();
      await closeRedis();
      await dbHelpers.close();
      logger.info("Database connections closed");
      process.exit(shutdownExitCode);
    } catch (error) {
      logger.error(`Error during shutdown: ${error.message}`);
      process.exit(1);
    }
  })();
  return shutdownPromise;
};

process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

// M12: an uncaught exception / unhandled rejection is fatal, but killing the
// process without releasing DB/Redis/scheduler resources risks corruption and
// leaves a restart to chance. Route both through gracefulShutdown (which closes
// connections and lets the process manager — systemd/PM2/Docker — restart the
// service). `gracefulShutdown` is guarded against double-invocation below.
let isShuttingDown = false;
const fatalShutdown = (label, err) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.error(`[Fatal Error] ${label}:`, err);
  logger.error({ err }, label);
  void gracefulShutdown(label, 1);
};
process.on("uncaughtException", (error) =>
  fatalShutdown("Uncaught Exception", error),
);
process.on("unhandledRejection", (reason) => {
  const msg = String(reason?.message || reason || "");
  if (
    msg.includes("Command timed out") ||
    msg.includes("Connection is closed") ||
    msg.includes("enableOfflineQueue")
  ) {
    logger.warn(
      { err: reason },
      "[Redis] Transient background error handled non-fatally",
    );
    return;
  }
  fatalShutdown("Unhandled Rejection", reason);
});

const isMainModule = () => {
  if (!process.argv[1]) return false;
  const currentScript = path.resolve(process.argv[1]);
  return (
    currentScript === __filename ||
    currentScript === path.resolve(__dirname, "server.js")
  );
};

if (isMainModule()) {
  startServer();
}

export { startServer, app };
export default app;
