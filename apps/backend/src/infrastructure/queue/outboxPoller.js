import {
  emitDomainEvent,
  validateDomainEvent,
  getEventQueueMap,
} from "../events/eventBus.js";
import { isQueueEnabled, initQueues } from "./queueManager.js";
import { isRedisReady } from "../cache/redisClient.js";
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
  let releaseError;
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
    } catch (rollbackError) {
      // Do not return a broken/transaction-poisoned connection to the pool.
      releaseError = rollbackError;
    }
    throw err;
  } finally {
    if (releaseError) client.release(releaseError);
    else client.release();
  }
};

const truncateReason = (reason) =>
  String(reason || "Unknown error").slice(0, MAX_FAILED_REASON_LENGTH);

const scheduleNextPoll = (fn, delayMs) => {
  if (stopped) return;
  pollerTimeout = setTimeout(fn, delayMs);
  pollerTimeout.unref?.();
};

const CLAIM_LIMIT = 100;
const DELIVERY_CONCURRENCY = 5;
const FINALIZE_BATCH = 20;

// Single fenced update per completed group, rather than one DB transaction
// per event. A stale/reclaimed row cannot be overwritten by its former owner.
export const FINALIZE_OUTBOX_SQL = `
  UPDATE outbox_events o
  SET status = result.status, retry_count = result.retry_count,
      failed_reason = result.failed_reason,
      processed_at = CASE WHEN result.status = 'processed' THEN NOW() ELSE NULL END
  FROM jsonb_to_recordset($1::jsonb) AS result(
    id uuid, claim_token text, status text, retry_count int, failed_reason text
  )
  WHERE o.id = result.id AND o.status = 'processing'
    AND o.processed_at = result.claim_token::timestamptz
  RETURNING o.status
`;

async function dispatchClaimedEvent(row, stopRequested) {
  const result = {
    id: row.id,
    claim_token: row.claim_token,
    status: "pending",
    retry_count: Number(row.retry_count ?? 0),
    failed_reason: null,
  };
  if (stopRequested()) return result;

  let isPoisonPill = false;
  try {
    let payload;
    try {
      payload =
        typeof row.payload === "string"
          ? JSON.parse(row.payload)
          : { ...(row.payload ?? {}) };
      if (row.event_version) payload.eventVersion = row.event_version;
    } catch (parseErr) {
      isPoisonPill = true;
      throw new Error(`unparseable payload: ${parseErr.message}`);
    }
    if (!validateDomainEvent(row.event_type, payload)) {
      isPoisonPill = true;
      throw new Error("invalid domain event shape");
    }
    try {
      assertDomainEventContract(row.event_type, payload);
    } catch (contractErr) {
      isPoisonPill = true;
      throw contractErr;
    }
    const targets = getEventQueueMap()[row.event_type] ?? [];
    // A partly queued live event already delivered its best-effort realtime
    // signal. Preserve its original BullMQ ID on replay and do not toast it
    // again. Older transactional outbox rows use their existing identity.
    const { _outboxJobId, _outboxRealtimePublished, ...domainPayload } = payload;
    const ack = await emitDomainEvent(row.event_type, domainPayload, {
      jobId: typeof _outboxJobId === "string" ? _outboxJobId : `outbox-${row.id}`,
      replay: true,
      ...(_outboxRealtimePublished === true ? { realtimePublished: true } : {}),
    });
    if (!ack?.queueEnabled || ack.queuedJobs !== targets.length) {
      throw new Error("outbox fanout not fully acknowledged");
    }
    result.status = "processed";
  } catch (error) {
    result.retry_count += 1;
    result.status =
      isPoisonPill || result.retry_count >= MAX_OUTBOX_RETRIES
        ? "dead_letter"
        : "pending";
    result.failed_reason = truncateReason(
      isPoisonPill ? "invalid event contract or payload" : error.message,
    );
  }
  return result;
}

export async function pollOutboxOnce({ stopRequested = () => false } = {}) {
  // A known broker outage should not consume the retry budget or create new
  // outbox rows. If the broker recovered after boot, initialize queues now.
  if (!isRedisReady()) return { claimed: 0, skipped: "broker_unavailable" };
  if (!isQueueEnabled() && !initQueues()) {
    return { claimed: 0, skipped: "queues_unavailable" };
  }
  if (stopRequested()) return { claimed: 0, skipped: "stopped" };
  const claimedRows = await withServiceClient(async (client) => {
    await client.query(
      `UPDATE outbox_events
       SET status = CASE WHEN COALESCE(retry_count, 0) + 1 >= $1 THEN 'dead_letter' ELSE 'pending' END,
           retry_count = COALESCE(retry_count, 0) + 1,
           processed_at = NULL, failed_reason = 'stale processing claim reclaimed'
       WHERE status = 'processing' AND processed_at IS NOT NULL
         AND processed_at < NOW() - ($2 || ' minutes')::interval`,
      [MAX_OUTBOX_RETRIES, String(STALE_CLAIM_MINUTES)],
    );
    const res = await client.query(
      `WITH claimed AS (
         SELECT id FROM outbox_events
         WHERE status = 'pending' AND COALESCE(retry_count, 0) < $1
         ORDER BY created_at, id LIMIT $2
         FOR UPDATE SKIP LOCKED
       )
       UPDATE outbox_events o SET status = 'processing', processed_at = clock_timestamp()
       FROM claimed c WHERE o.id = c.id
       RETURNING o.id, o.event_type, o.payload, o.retry_count, o.event_version,
                 o.processed_at::text AS claim_token`,
      [MAX_OUTBOX_RETRIES, CLAIM_LIMIT],
    );
    return res.rows;
  });

  let processed = 0;
  let pending = 0;
  let deadLetter = 0;
  let reclaimed = 0;
  for (let offset = 0; offset < claimedRows.length; offset += FINALIZE_BATCH) {
    const group = claimedRows.slice(offset, offset + FINALIZE_BATCH);
    const results = [];
    for (let index = 0; index < group.length; index += DELIVERY_CONCURRENCY) {
      results.push(
        ...(await Promise.all(
          group
            .slice(index, index + DELIVERY_CONCURRENCY)
            .map((row) => dispatchClaimedEvent(row, stopRequested)),
        )),
      );
    }
    // Never hold DB locks while Redis or local subscribers perform I/O.
    const saved = await withServiceClient((client) =>
      client.query(FINALIZE_OUTBOX_SQL, [JSON.stringify(results)]),
    );
    if (saved.rowCount !== results.length) {
      reclaimed += results.length - saved.rowCount;
      logger.warn(
        "[Outbox Poller] Some completed leases were reclaimed before acknowledgement",
      );
    }
    for (const row of saved.rows) {
      if (row.status === "processed") processed++;
      else if (row.status === "dead_letter") deadLetter++;
      else pending++;
    }
  }
  return {
    claimed: claimedRows.length,
    processed,
    pending,
    deadLetter,
    ...(reclaimed ? { reclaimed } : {}),
  };
}

export const startOutboxPoller = (intervalMs = 5000) => {
  if (pollerTimeout) return;
  stopped = false;
  logger.info(`[Outbox Poller] Starting (base interval: ${intervalMs}ms)`);

  const poll = async () => {
    if (stopped) return;
    if (isPolling) {
      scheduleNextPoll(poll, intervalMs);
      return;
    }
    isPolling = true;
    let delay = intervalMs;
    try {
      await pollOutboxOnce({ stopRequested: () => stopped });
      consecutiveFailures = 0;
    } catch (err) {
      consecutiveFailures++;
      delay = Math.min(
        intervalMs * Math.pow(2, consecutiveFailures - 1),
        MAX_BACKOFF_MS,
      );
      logger.error(
        `[Outbox Poller] Poll failed (failure #${consecutiveFailures}, retrying in ${delay / 1000}s):`,
        err.message,
      );
    } finally {
      isPolling = false;
      // Even an empty claim or broker outage must schedule the next poll.
      scheduleNextPoll(poll, delay);
    }
  };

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
