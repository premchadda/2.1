import { emitDomainEvent, validateDomainEvent } from "../events/eventBus.js";
import { validateDomainEvent as assertDomainEventContract } from "../events/eventSchemas.js";
import { pool } from "../database/postgres-helpers.js";
import { sweepStaleAttempts } from "../../modules/attempts/attemptCleaner.service.js";
import * as dbReplicas from "../../../config/database-replicas.js";
import logger from "../logger/logger.js";

let pollerTimeout = null;
let consecutiveFailures = 0;
const MAX_BACKOFF_MS = 60_000; // max 60 seconds between retries during outage

let isPolling = false;
// Stopped flag: stopOutboxPoller sets this so an in-flight poll never
// reschedules after shutdown (clearTimeout alone can't stop a running tick).
let stopped = false;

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
      if (!stopped) pollerTimeout = setTimeout(poll, intervalMs);
      return;
    }
    isPolling = true;
    let client = null;
    try {
      const workerPool =
        typeof dbReplicas.getServicePool === "function"
          ? dbReplicas.getServicePool()
          : pool;
      client = await workerPool.connect();
      await client.query("BEGIN");
      if (typeof dbReplicas.applyServiceGucs === "function") {
        await dbReplicas.applyServiceGucs(client);
      }

      // Select up to 100 pending events using SELECT FOR UPDATE SKIP LOCKED for high-concurrency safety
      const res = await client.query(`
        SELECT id, event_type, payload, retry_count, event_version
        FROM outbox_events
        WHERE status = 'pending' AND retry_count < 5
        ORDER BY created_at ASC
        LIMIT 100
        FOR UPDATE SKIP LOCKED
      `);

      // Successful DB contact — reset backoff
      consecutiveFailures = 0;

      if (res.rows.length === 0) {
        await client.query("COMMIT");
        return;
      }

      for (const row of res.rows) {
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
            throw new Error(`unparseable payload: ${parseErr.message}`);
          }
          if (row.event_version) {
            payload.eventVersion = row.event_version;
          }

          // Validate before fan-out: poison rows (empty type, queue-prefixed
          // legacy shape, non-object payload) fail fast to dead-letter
          // instead of fanning out malformed jobs to every queue.
          if (!validateDomainEvent(row.event_type, payload)) {
            throw new Error(
              `invalid domain event shape: type=${JSON.stringify(row.event_type)}`,
            );
          }

          // Strict contract: zod schema validation (throws on unknown event
          // types or schema violations → dead_letter, no fan-out).
          assertDomainEventContract(row.event_type, payload);

          // Publish event to local bus and external queues safely.
          // Idempotent jobId lets BullMQ dedup redeliveries of this row.
          await emitDomainEvent(row.event_type, payload, {
            jobId: `outbox-${row.id}`,
          });

          // Mark event as processed successfully
          await client.query(
            `
            UPDATE outbox_events 
            SET status = 'processed', processed_at = NOW() 
            WHERE id = $1
          `,
            [row.id],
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
          const status = nextRetryCount >= 5 ? "dead_letter" : "pending";

          // Mark event as failed and update metrics
          await client.query(
            `
            UPDATE outbox_events
            SET status = $1, retry_count = $2, failed_reason = $3
            WHERE id = $4
          `,
            [status, nextRetryCount, eventError.message, row.id],
          );
        }
      }
      await client.query("COMMIT");
    } catch (err) {
      try {
        if (client) await client.query("ROLLBACK");
      } catch {
        /* ignore rollback errors */
      }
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
      if (!stopped) pollerTimeout = setTimeout(poll, backoff);
      return;
    } finally {
      isPolling = false;
      if (client) {
        client.release();
      }
    }

    // Schedule next normal poll (never after stop)
    if (!stopped) pollerTimeout = setTimeout(poll, intervalMs);
  };

  // Kick off first poll
  if (!stopped) pollerTimeout = setTimeout(poll, intervalMs);
};

export const stopOutboxPoller = () => {
  stopped = true;
  if (pollerTimeout) {
    clearTimeout(pollerTimeout);
    pollerTimeout = null;
    consecutiveFailures = 0;
    isPolling = false;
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
      client = await pool.connect();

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
};

export const stopAttemptCleaner = () => {
  if (cleanerInterval) {
    clearInterval(cleanerInterval);
    cleanerInterval = null;
    logger.info("🧹 [Attempt Cleaner] Stale attempt session cleaner stopped.");
  }
};
