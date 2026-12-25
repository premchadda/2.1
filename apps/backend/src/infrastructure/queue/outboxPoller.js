import { emitDomainEvent, validateDomainEvent } from "../events/eventBus.js";
import { validateDomainEvent as assertDomainEventContract } from "../events/eventSchemas.js";
import { pool } from "../database/postgres-helpers.js";
import { sweepStaleAttempts } from "../../modules/attempts/attemptCleaner.service.js";
import * as dbReplicas from "../../../config/database-replicas.js";
import logger from "../logger/logger.js";

let pollerTimeout = null;
let consecutiveFailures = 0;
const MAX_BACKOFF_MS = 60_000; // max 60 seconds between retries during outage
const MAX_OUTBOX_RETRIES = 5;
const STALE_CLAIM_MINUTES = 5;
const MAX_FAILED_REASON_LENGTH = 1000;

let isPolling = false;
// Stopped flag: stopOutboxPoller sets this so an in-flight poll never
// reschedules after shutdown (clearTimeout alone can't stop a running tick).
let stopped = false;

const getWorkerPool = () =>
  typeof dbReplicas.getServicePool === "function"
    ? dbReplicas.getServicePool()
    : pool;

const withServiceClient = async (fn) => {
  const workerPool = getWorkerPool();
  const client = await workerPool.connect();
  try {
    await client.query("BEGIN");
    if (typeof dbReplicas.applyServiceGucs === "function") {
      await dbReplicas.applyServiceGucs(client);
    }
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      /* ignore rollback errors */
    }
    throw err;
  } finally {
    client.release();
  }
};

const truncateReason = (reason) =>
  String(reason || "Unknown error").slice(0, MAX_FAILED_REASON_LENGTH);

const scheduleNextPoll = (fn, delayMs) => {
  if (stopped) return;
  pollerTimeout = setTimeout(fn, delayMs);
  pollerTimeout.unref?.();
};

export const startOutboxPoller = (intervalMs = 5000) => {
  if (pollerTimeout) return;
  stopped = false;

  logger.info(
    `\n📬 [Outbox Poller] Initializing Transactional Outbox Poller (base interval: ${intervalMs}ms)...`,
  );

  const poll = async () => {
    // Overlap guard: skip this tick if the previous poll is still running.
    // Reschedule before returning — the chain is setTimeout-driven, so an
    // early return without rescheduling would silently stop polling forever.
    if (stopped) return;
    if (isPolling) {
      scheduleNextPoll(poll, intervalMs);
      return;
    }
    isPolling = true;
    try {
      // Phase 1 (short TX): reclaim any stale 'processing' leases whose owner
      // crashed mid-flight, then atomically claim up to 100 pending rows with
      // FOR UPDATE SKIP LOCKED and release the DB lock BEFORE any Redis/SMTP I/O.
      const claimedRows = await withServiceClient(async (client) => {
        await client.query(
          `
          UPDATE outbox_events
          SET status = CASE WHEN retry_count + 1 >= $1 THEN 'dead_letter' ELSE 'pending' END,
              retry_count = retry_count + 1,
              processed_at = NULL,
              failed_reason = 'stale processing claim reclaimed'
          WHERE status = 'processing'
            AND processed_at IS NOT NULL
            AND processed_at < NOW() - ($2 || ' minutes')::interval
          `,
          [MAX_OUTBOX_RETRIES, String(STALE_CLAIM_MINUTES)],
        );

        const res = await client.query(
          `
          WITH claimed AS (
            SELECT id
            FROM outbox_events
            WHERE status = 'pending' AND retry_count < $1
            ORDER BY created_at ASC
            LIMIT 100
            FOR UPDATE SKIP LOCKED
          )
          UPDATE outbox_events o
          SET status = 'processing',
              processed_at = NOW()
          FROM claimed c
          WHERE o.id = c.id
          RETURNING o.id, o.event_type, o.payload, o.retry_count, o.event_version
          `,
          [MAX_OUTBOX_RETRIES],
        );

        return res.rows;
      });

      // Successful DB contact — reset backoff
      consecutiveFailures = 0;

      if (claimedRows.length === 0) {
        return;
      }

      // Phase 2 (no DB row lock held): validate & emit each claimed row to
      // Redis/BullMQ, then record its terminal or retry state in a short TX.
      for (const row of claimedRows) {
        if (stopped) {
          // Graceful shutdown mid-batch: return unclaimed work to 'pending'
          // without burning a retry attempt.
          await withServiceClient((client) =>
            client.query(
              `UPDATE outbox_events SET status = 'pending', processed_at = NULL WHERE id = $1 AND status = 'processing'`,
              [row.id],
            ),
          ).catch(() => {});
          continue;
        }

        let isPoisonPill = false;
        try {
          logger.info(
            `📬 [Outbox Poller] Dispatching event: ${row.event_type} (${row.id})`,
          );

          let payload;
          try {
            payload =
              typeof row.payload === "string"
                ? JSON.parse(row.payload)
                : (row.payload ?? {});
          } catch (parseErr) {
            isPoisonPill = true;
            throw new Error(`unparseable payload: ${parseErr.message}`);
          }
          if (row.event_version) {
            payload.eventVersion = row.event_version;
          }

          // Validate before fan-out: poison rows (empty type, queue-prefixed
          // legacy shape, non-object payload) fail fast to dead-letter
          // instead of fanning out malformed jobs to every queue.
          if (!validateDomainEvent(row.event_type, payload)) {
            isPoisonPill = true;
            throw new Error(
              `invalid domain event shape: type=${JSON.stringify(row.event_type)}`,
            );
          }

          // Strict contract: zod schema validation (throws on unknown event
          // types or schema violations → dead_letter, no fan-out).
          try {
            assertDomainEventContract(row.event_type, payload);
          } catch (contractErr) {
            isPoisonPill = true;
            throw contractErr;
          }

          // Publish event to local bus and external queues safely.
          // Idempotent jobId lets BullMQ dedup redeliveries of this row.
          await emitDomainEvent(row.event_type, payload, {
            jobId: `outbox-${row.id}`,
          });

          // Mark event as processed successfully (short TX, no prior lock held).
          await withServiceClient((client) =>
            client.query(
              `
              UPDATE outbox_events
              SET status = 'processed', processed_at = NOW(), failed_reason = NULL
              WHERE id = $1
              `,
              [row.id],
            ),
          );

          logger.info(
            `📬 [Outbox Poller] Event ${row.id} marked as processed.`,
          );
        } catch (eventError) {
          logger.error(
            `❌ [Outbox Poller] Failed event processing for ${row.id}:`,
            eventError.message,
          );

          const nextRetryCount = (row.retry_count || 0) + 1;
          const status =
            isPoisonPill || nextRetryCount >= MAX_OUTBOX_RETRIES
              ? "dead_letter"
              : "pending";
          const reason = truncateReason(eventError.message);

          // Record failure state in a short TX (never hold row locks across I/O).
          await withServiceClient((client) =>
            client.query(
              `
              UPDATE outbox_events
              SET status = $1, retry_count = $2, failed_reason = $3, processed_at = NULL
              WHERE id = $4
              `,
              [status, nextRetryCount, reason, row.id],
            ),
          ).catch((updateErr) => {
            logger.error(
              `❌ [Outbox Poller] Failed to update failure status for ${row.id}:`,
              updateErr.message,
            );
          });
        }
      }
    } catch (err) {
      consecutiveFailures++;
      // Exponential backoff: 5s, 10s, 20s, 40s, 60s (capped)
      const backoff = Math.min(
        intervalMs * Math.pow(2, consecutiveFailures - 1),
        MAX_BACKOFF_MS,
      );
      logger.error(
        `❌ [Outbox Poller] Error polling outbox table (failure #${consecutiveFailures}, retrying in ${backoff / 1000}s):`,
        err.message,
      );
      // Schedule next attempt after backoff instead of fixed interval
      scheduleNextPoll(poll, backoff);
      return;
    } finally {
      isPolling = false;
    }

    // Schedule next normal poll (never after stop)
    scheduleNextPoll(poll, intervalMs);
  };

  // Kick off first poll
  scheduleNextPoll(poll, intervalMs);
};

export const stopOutboxPoller = () => {
  stopped = true;
  if (pollerTimeout) {
    clearTimeout(pollerTimeout);
    pollerTimeout = null;
    consecutiveFailures = 0;
    logger.info("📬 [Outbox Poller] Outbox poller stopped.");
  }
};

let cleanerInterval = null;
let isCleaning = false;

export const startAttemptCleaner = (intervalMs = 60000) => {
  if (cleanerInterval) return;

  logger.info(
    `🧹 [Attempt Cleaner] Initializing Auto-Recovery Attempt Session Cleaner (interval: ${intervalMs}ms)...`,
  );

  cleanerInterval = setInterval(async () => {
    // Overlap guard: a slow sweep must never stack with the next tick.
    if (isCleaning) return;
    isCleaning = true;
    let client = null;
    try {
      const workerPool =
        typeof dbReplicas.getServicePool === "function"
          ? dbReplicas.getServicePool()
          : pool;
      client = await workerPool.connect();
      if (typeof dbReplicas.applyServiceGucs === "function") {
        await dbReplicas.applyServiceGucs(client);
      }

      // Auto-abandon inactive attempts:
      // 1. IN_PROGRESS with no activity/heartbeat for 30 minutes
      // 2. PAUSED with no activity/resume for 24 hours (prevents freezing timers indefinitely - VULN-CLIENT-05)
      // The sweep marks attempts abandoned (never completed) so they stay out of
      // leaderboards and performance analytics.
      await sweepStaleAttempts({ client });
    } catch (err) {
      logger.error(
        "❌ [Attempt Cleaner] Error auto-cleaning stale attempts:",
        err.message,
      );
    } finally {
      isCleaning = false;
      if (client) {
        client.release();
      }
    }
  }, intervalMs);
  cleanerInterval.unref?.();
};

export const stopAttemptCleaner = () => {
  if (cleanerInterval) {
    clearInterval(cleanerInterval);
    cleanerInterval = null;
    logger.info("🧹 [Attempt Cleaner] Stale attempt session cleaner stopped.");
  }
};
