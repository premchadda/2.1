import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { testStateMachine } from "./testStateMachine.js";
import { runDatabaseMaintenance } from "./maintenance.js";
import logger from "../../infrastructure/logger/logger.js";

const TRANSITION_MAP = Object.freeze([
  { from: "scheduled", to: "live", field: "scheduledAt" },
  { from: "live", to: "expired", field: "expiredAt" },
]);

const CHECK_INTERVAL_MS = 60_000;
// M22: run DB maintenance (DLQ cleanup, etc.) once per day.
const MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

let intervalHandle = null;
let maintenanceHandle = null;

import { getRedisClient } from "../../infrastructure/cache/redisClient.js";

const LOCK_KEY = "scheduler:lock";
const MAINTENANCE_LOCK_KEY = "scheduler:daily-maintenance:lock";
const MAINTENANCE_LOCK_TTL_MS = 10 * 60 * 1000;
// Subscription expiry sweeps must NEVER share the scheduler lock: a long
// subscription sweep would otherwise block test state transitions (and vice
// versa). Subscription callers use SUBSCRIPTION_LOCK_KEY independently.
export const SUBSCRIPTION_LOCK_KEY = "subscription:lock";
const LOCK_TTL_MS = 55_000; // Slightly less than CHECK_INTERVAL_MS

// Overlap guard: a slow sweep must never stack with the next tick, even on
// a single instance where the Redis lock is a no-op (redis null).
let isProcessing = false;

const processTransitions = async () => {
  if (isProcessing) return;
  isProcessing = true;
  const redis = getRedisClient();
  let lockAcquired = false;
  const lockToken =
    globalThis.crypto?.randomUUID?.() ||
    `${process.pid}-${Date.now()}-${Math.random()}`;
  try {
    if (redis) {
      // Attempt to acquire distributed lock with unique owner token
      const locked = await redis.set(
        LOCK_KEY,
        lockToken,
        "PX",
        LOCK_TTL_MS,
        "NX",
      );
      if (!locked) {
        isProcessing = false;
        return;
      } // Another instance holds the lock
      lockAcquired = true;
    }

    const now = new Date().toISOString();

    for (const t of TRANSITION_MAP) {
      try {
        const tests = await dbHelpers.find("tests", {
          status: t.from,
          isActive: true,
        });
        for (const test of tests) {
          if (test.isComingSoon === true || test.is_coming_soon === true) continue;
          // Live event phase is derived from the session clock, not a tests.status
          // value that the production database rejects.
          if (test.isLive || test.is_live || ["live", "live-test", "live-tests"].includes(String(test.type ?? "").toLowerCase())) continue;
          let targetFieldValue =
            test[t.field] ||
            test[t.field.replace("At", "_at")] ||
            test.startTime ||
            test.start_time;
          if (t.to === "expired" && !targetFieldValue) {
            targetFieldValue =
              test.endTime ||
              test.end_time ||
              test.scheduledEnd ||
              test.scheduled_end ||
              test.dateEnd ||
              test.date_end;
          }
          if (!targetFieldValue || targetFieldValue > now) continue;

          // Authoritative transition check (mirrors test.service.js transitionState):
          // canTransition enforces the allowed edge, validateTransition enforces guards.
          if (!testStateMachine.canTransition(test.status, t.to)) {
            logger.warn(
              `[TestScheduler] Invalid transition for test ${test.id} from ${test.status} → ${t.to}`,
            );
            continue;
          }
          const guardError = testStateMachine.validateTransition(test, t.to);
          if (guardError) {
            logger.warn(
              `[TestScheduler] Guard blocked transition for test ${test.id} from ${test.status} → ${t.to}: ${guardError}`,
            );
            continue;
          }

          await dbHelpers.updateById("tests", test.id || test._id, {
            status: t.to,
            [`${t.to}At`]: now,
            is_live: t.to === "live",
            stateUpdatedBy: null,
          });
          logger.info(
            `[TestScheduler] Auto-transitioned test ${test.id} from ${t.from} → ${t.to} (is_live: ${t.to === "live"})`,
          );
        }
      } catch (err) {
        logger.error(
          `[TestScheduler] Error processing ${t.from}→${t.to}:`,
          err.message,
        );
      }
    }
  } finally {
    // Release the distributed lock so the next tick never waits out the
    // full TTL after a fast sweep; TTL remains as the crash-safety net.
    if (redis && lockAcquired) {
      try {
        await redis.eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
          1,
          LOCK_KEY,
          lockToken,
        );
      } catch {
        /* best-effort */
      }
    }
    isProcessing = false;
  }
};

// Maintenance deletes are idempotent, but doing them on every API replica
// can generate unnecessary lock contention. Its lock must not block test
// transitions or subscription sweeps. In Redis-less development, the local
// guard still prevents overlapping work within a process.
let isMaintenanceRunning = false;

export const runScheduledMaintenance = async () => {
  if (isMaintenanceRunning) return;
  isMaintenanceRunning = true;
  const redis = getRedisClient();
  const token = globalThis.crypto.randomUUID();
  let acquired = false;
  try {
    if (redis) {
      acquired = Boolean(
        await redis.set(
          MAINTENANCE_LOCK_KEY,
          token,
          "PX",
          MAINTENANCE_LOCK_TTL_MS,
          "NX",
        ),
      );
      if (!acquired) return;
    }
    await runDatabaseMaintenance();
  } catch (error) {
    logger.warn("[TestScheduler] Daily maintenance missed:", error.message);
  } finally {
    if (redis && acquired) {
      try {
        await redis.eval(
          "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
          1,
          MAINTENANCE_LOCK_KEY,
          token,
        );
      } catch {
        // The lock TTL is the crash/failure fallback.
      }
    }
    isMaintenanceRunning = false;
  }
};

export const startScheduler = () => {
  if (intervalHandle) return;
  processTransitions();
  intervalHandle = setInterval(processTransitions, CHECK_INTERVAL_MS);
  intervalHandle.unref?.();
  // M22: lightweight daily maintenance (idempotent; never throws).
  maintenanceHandle = setInterval(
    runScheduledMaintenance,
    MAINTENANCE_INTERVAL_MS,
  );
  maintenanceHandle.unref?.();
  void runScheduledMaintenance();
  logger.info("[TestScheduler] Started (interval: 60s)");
};

export const stopScheduler = () => {
  if (intervalHandle) {
    clearInterval(intervalHandle);
    intervalHandle = null;
  }
  if (maintenanceHandle) {
    clearInterval(maintenanceHandle);
    maintenanceHandle = null;
  }
  logger.info("[TestScheduler] Stopped");
};

export const testScheduler = { startScheduler, stopScheduler };
