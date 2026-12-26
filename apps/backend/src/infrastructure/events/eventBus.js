/**
 * EventBus - Domain event publisher with queue integration
 *
 * LU-02 FIX: Enhanced user targeting for WebSocket events.
 * All events now include userId extraction for targeted delivery.
 *
 * Usage:
 *   import { emitDomainEvent, eventBus } from './eventBus.js'
 *   await emitDomainEvent('test_submitted', { userId, testId, score })
 */

import { EventEmitter } from "events";
import { randomUUID } from "node:crypto";
import { validateDomainEvent as assertEventContract } from "./eventSchemas.js";
import { addJob, isQueueEnabled, QUEUE_NAMES } from "../queue/queueManager.js";
import logger from "../logger/logger.js";

const eventEmitter = new EventEmitter();
eventEmitter.setMaxListeners(100);

// Domain events that must reach WebSocket clients pinned to ANY replica.
// The Redis adapter is primary when ready; broker pub/sub remains fallback
// for replicas without a working adapter. Never fan out through both paths
// globally.
const WS_FANOUT_EVENTS = new Set([
  "test:result_ready",
  "leaderboard:updated",
  "notification:new",
  "series:updated",
  "test_submitted",
]);

let clusterTransportReady = () => false;

// The composition root registers a live readiness checker, not a static
// boot flag. A worker-only process has no Socket.IO transport.
export function registerWebSocketTransport(checkReady) {
  clusterTransportReady = checkReady;
  return () => {
    if (clusterTransportReady === checkReady) clusterTransportReady = () => false;
  };
}

const EVENT_QUEUE_MAP = Object.freeze({
  scheduled_reminder_email: [
    {
      queue: QUEUE_NAMES.NOTIFICATIONS,
      jobName: "notifications.scheduled-reminder-email",
    },
  ],
  test_started: [
    { queue: QUEUE_NAMES.ANALYTICS, jobName: "analytics.test-started" },
  ],
  test_submitted: [
    { queue: QUEUE_NAMES.ANALYTICS, jobName: "analytics.test-submitted" },
    { queue: QUEUE_NAMES.LEADERBOARD, jobName: "leaderboard.recalculate" },
    { queue: QUEUE_NAMES.RECOMMENDATIONS, jobName: "recommendations.refresh" },
    {
      queue: QUEUE_NAMES.NOTIFICATIONS,
      jobName: "notifications.test-result-ready",
    },
  ],
  question_answered: [
    { queue: QUEUE_NAMES.ANALYTICS, jobName: "analytics.question-answered" },
    {
      queue: QUEUE_NAMES.RECOMMENDATIONS,
      jobName: "recommendations.update-topic-signal",
    },
  ],
  subscription_purchased: [
    {
      queue: QUEUE_NAMES.NOTIFICATIONS,
      jobName: "notifications.subscription-purchased",
    },
    {
      queue: QUEUE_NAMES.RECOMMENDATIONS,
      jobName: "recommendations.plan-upgrade",
    },
  ],
  leaderboard_updated: [
    { queue: QUEUE_NAMES.LEADERBOARD, jobName: "leaderboard.broadcast-update" },
  ],
  notification_sent: [
    { queue: QUEUE_NAMES.NOTIFICATIONS, jobName: "notifications.deliver" },
  ],
});

/**
 * Validate a domain event name + payload before emit/replay.
 * Poll replay path calls this so poison rows fail fast instead of
 * fanning out malformed jobs to every queue.
 */
export const validateDomainEvent = (eventName, payload = {}) => {
  if (!eventName || typeof eventName !== "string") return false;
  // Domain names are bare identifiers (no queue prefix). Queue-prefixed
  // spool rows from older shapes are rejected — caller should unwrap first.
  if (eventName.includes(".")) return false;
  if (payload === null || typeof payload !== "object") return false;
  return true;
};

/**
 * Emit a domain event with automatic queue routing
 *
 * @param {string} eventName - The event name
 * @param {Object} payload - Event payload (should include userId when applicable)
 * @param {Object} opts - Optional overrides (e.g. { jobId } for idempotent replay)
 * @returns {Promise<{queuedJobs: number, queueEnabled: boolean}>}
 */
export const emitDomainEvent = async (eventName, payload = {}, opts = {}) => {
  const envelope = {
    name: eventName,
    payload,
    emittedAt: new Date().toISOString(),
  };

  const publishLocalAndRemote = () => {
    const wsEvent = WS_FANOUT_EVENTS.has(eventName);
    const adapterFanout = wsEvent && clusterTransportReady();
    const localEnvelope = wsEvent
      ? { ...envelope, wsDelivery: adapterFanout ? "adapter" : "local" }
      : envelope;
    eventEmitter.emit(eventName, localEnvelope);
    eventEmitter.emit("__all__", localEnvelope);
    if (wsEvent) {
      import("./messageBroker.js")
        .then(({ messageBroker }) =>
          messageBroker.publishRemote(eventName, payload, { adapterFanout }),
        )
        .catch(() => {});
    }
  };

  // Realtime-only notifications have no worker targets and must never
  // create poison outbox rows. Normal domain events own exactly one spool
  // record, with a stable BullMQ ID shared by initial and replay attempts.
  const queueTargets = EVENT_QUEUE_MAP[eventName] || [];
  const eventId = !opts.replay && queueTargets.length ? randomUUID() : null;
  const jobId = opts.jobId ? String(opts.jobId) : eventId ? `outbox-${eventId}` : undefined;
  const alreadyPublished = opts.replay && opts.realtimePublished === true;
  if (!opts.replay) publishLocalAndRemote();

  const spool = async () => {
    if (!eventId || !queueTargets.length) return;
    try {
      // Only known valid contract events enter the trusted service spool.
      // Keep the original payload (optional UI metadata must not disappear).
      assertEventContract(eventName, payload);
      const { getServicePool } = await import("../../../config/database-replicas.js");
      await getServicePool().query(
        `INSERT INTO outbox_events (id, event_type, payload, status, retry_count)
         VALUES ($1::uuid, $2, $3::jsonb, 'pending', 0)
         ON CONFLICT (id) DO NOTHING`,
        [
          eventId, eventName, JSON.stringify({
            ...payload, _outboxJobId: jobId, _outboxRealtimePublished: true,
          }),
        ],
      );
      logger.warn(`[EventBus] Pending event "${eventName}" spooled for replay`);
    } catch (err) {
      logger.error("[EventBus] Outbox spool failed:", err.message);
    }
  };

  if (!isQueueEnabled()) {
    if (!opts.replay) await spool();
    return { queuedJobs: 0, queueEnabled: false };
  }

  // Test submission targets are separate queues with independent workers.
  // Preserve acknowledgement and per-target failures without serial waits.
  const enqueue = async (target) => {
    try {
      // Idempotent replay: outbox poller passes jobId=`outbox-${row.id}` so
      // BullMQ dedups redeliveries of the same outbox row.
      const job = await addJob(target.queue, target.jobName, envelope, {
        // eventBus, not a queue target, owns one durable row on partial
        // dispatch. Prevent per-target fallback duplication if Redis drops
        // between the first readiness check and an individual queue write.
        jobId,
        outboxReplay: true,
      });
      return job ? 1 : 0;
    } catch (err) {
      // Queue outage must never fail the user flow — local listeners already
      // received the event above; degrade to local-emit only.
      logger.warn(
        `[EventBus] addJob failed for ${target.queue}/${target.jobName}: ${err.message}`,
      );
      return 0;
    }
  };
  let queuedJobs = 0;
  if (eventName === "test_submitted") {
    const counts = await Promise.all(queueTargets.map(enqueue));
    queuedJobs = counts.reduce((sum, value) => sum + value, 0);
  } else {
    for (const target of queueTargets) queuedJobs += await enqueue(target);
  }

  const queueEnabled = isQueueEnabled();
  if (opts.replay && queueEnabled && queuedJobs === queueTargets.length) {
    if (!alreadyPublished) publishLocalAndRemote();
  } else if (!opts.replay && queuedJobs < queueTargets.length) {
    await spool();
  }
  return { queuedJobs, queueEnabled };
};

/**
 * Emit a user-targeted event for WebSocket delivery
 *
 * LU-02 FIX: Provides explicit userId extraction for targeted WebSocket delivery.
 * WebSocket handlers should use this to route messages to specific user rooms.
 *
 * @param {string} eventName - Event name
 * @param {Object} data - Event data
 * @param {string|number} userId - Target user ID (optional, falls back to payload.userId)
 * @returns {Object} Event envelope with userId
 */
export const emitUserEvent = (eventName, data = {}, userId = null) => {
  const userIdResolved = userId || data?.userId || data?.payload?.userId;
  const envelope = {
    name: eventName,
    payload: { ...data, userId: userIdResolved },
    targetUser: userIdResolved,
    emittedAt: new Date().toISOString(),
  };

  eventEmitter.emit(eventName, envelope);
  eventEmitter.emit("user:event", envelope);

  return envelope;
};

/**
 * Emit a broadcast event (goes to all connected clients)
 *
 * @param {string} eventName - Event name
 * @param {Object} data - Event data
 */
export const emitBroadcastEvent = (eventName, data = {}) => {
  const envelope = {
    name: eventName,
    payload: data,
    isBroadcast: true,
    emittedAt: new Date().toISOString(),
  };

  eventEmitter.emit(eventName, envelope);
  eventEmitter.emit("broadcast", envelope);

  return envelope;
};

/**
 * Subscribe to domain events
 *
 * @param {string} eventName - Event to subscribe to
 * @param {Function} handler - Event handler
 * @returns {Function} Cleanup function to unsubscribe
 */
export const onDomainEvent = (eventName, handler) => {
  eventEmitter.on(eventName, handler);
  return () => eventEmitter.off(eventName, handler);
};

// Re-export raw EventEmitter for direct access
export const eventBus = eventEmitter;
export const getEventQueueMap = () => EVENT_QUEUE_MAP;
