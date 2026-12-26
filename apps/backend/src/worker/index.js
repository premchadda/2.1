import "../../config/previewIsolation.js";
import dotenv from "dotenv";
import { verifyRuntimeDatabaseRoles } from "../../config/database-replicas.js";
import {
  closeRedis,
  getRedisStatus,
  initRedis,
  isRedisReady,
} from "../infrastructure/cache/redisClient.js";
import {
  closeQueueResources,
  startWorkers,
} from "../infrastructure/queue/queueManager.js";
import { handlersByQueue } from "./jobHandlers.js";
import logger from "../infrastructure/logger/logger.js";

dotenv.config();

const queueConcurrency = {
  analytics: Number.parseInt(
    process.env.WORKER_ANALYTICS_CONCURRENCY || "4",
    10,
  ),
  leaderboard: Number.parseInt(
    process.env.WORKER_LEADERBOARD_CONCURRENCY || "2",
    10,
  ),
  notifications: Number.parseInt(
    process.env.WORKER_NOTIFICATIONS_CONCURRENCY || "5",
    10,
  ),
  recommendations: Number.parseInt(
    process.env.WORKER_RECOMMENDATIONS_CONCURRENCY || "2",
    10,
  ),
  // EVENTS must be explicit: without an entry it still runs (default 5), but
  // an explicit value keeps the queue visible in ops reviews so it is never
  // mistaken for unconsumed. NOTE: this worker process must actually be
  // deployed (npm run worker / compose worker) or EVENTS + all queues pile
  // up unprocessed — app-port5001.js only calls initQueues(), never
  // startWorkers().
  events: Number.parseInt(process.env.WORKER_EVENTS_CONCURRENCY || "4", 10),
};

const start = async () => {
  try {
    await verifyRuntimeDatabaseRoles();
    // Initialize Redis first (required for BullMQ queues + Socket.IO adapter).
    await initRedis();
    if (!isRedisReady()) {
      const status = getRedisStatus();
      throw new Error(
        `Redis is required for worker mode. Status: ${status.message}`,
      );
    }

    // Initialize the database pool — the worker process previously did NOT
    // connect to Postgres, so any job that touched the DB (analytics, leaderboard,
    // notifications, recommendations) would crash the worker.
    try {
      const { pool } =
        await import("../infrastructure/database/postgres-helpers.js");
      // Warm the pool with a simple query to fail fast if DB is unreachable.
      await pool.query("SELECT 1");
      logger.info("[Worker] Database connection established");
    } catch (dbErr) {
      logger.error(
        "[Worker] Fatal database connection failure during startup:",
        dbErr.message,
      );
      throw dbErr;
    }

    startWorkers(handlersByQueue, queueConcurrency);
    logger.info("[Worker] Worker service started successfully");
  } catch (error) {
    logger.error("[Worker] Startup failed:", error.message);
    process.exit(1);
  }
};

let shutdownPromise = null;
let shutdownExitCode = 0;
const SHUTDOWN_TIMEOUT_MS = 15_000;

const shutdown = (signal, exitCode = 0) => {
  shutdownExitCode = Math.max(shutdownExitCode, exitCode);
  if (shutdownPromise) return shutdownPromise;

  const forceExitTimer = setTimeout(() => {
    logger.error(
      `[Worker] Shutdown timed out after ${SHUTDOWN_TIMEOUT_MS}ms; forcing exit.`,
    );
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExitTimer.unref?.();

  shutdownPromise = (async () => {
    logger.info(`[Worker] ${signal} received. Shutting down...`);
    try {
      await closeQueueResources();
      await closeRedis();
      try {
        const { dbHelpers } =
          await import("../infrastructure/database/postgres-helpers.js");
        await dbHelpers?.close?.();
      } catch (dbCloseErr) {
        logger.error("[Worker] Database pool close error:", dbCloseErr.message);
        shutdownExitCode = 1;
      }
      logger.info("[Worker] Shutdown complete");
    } catch (error) {
      logger.error("[Worker] Shutdown error:", error.message);
      shutdownExitCode = 1;
    } finally {
      clearTimeout(forceExitTimer);
      process.exit(shutdownExitCode);
    }
  })();

  return shutdownPromise;
};

process.on("SIGTERM", () => shutdown("SIGTERM", 0));
process.on("SIGINT", () => shutdown("SIGINT", 0));

// Uncaught exception / unhandled rejection handlers — mirror the main app.
// Without these, an unhandled error in a job handler crashes the worker silently.
process.on("uncaughtException", (err) => {
  logger.error("[Worker] Uncaught exception:", err.message, {
    stack: err.stack,
  });
  shutdown("uncaughtException", 1);
});

process.on("unhandledRejection", (reason) => {
  logger.error("[Worker] Unhandled rejection:", reason);
  shutdown("unhandledRejection", 1);
});

start();
