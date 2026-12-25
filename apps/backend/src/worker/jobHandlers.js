import { QUEUE_NAMES } from "../infrastructure/queue/queueManager.js";
import { isUnavailableRecipient, isUnavailableCompletedAttempt } from "./recipientGuard.js";
import { runWithRequestIdentity } from "../../config/database-replicas.js";
import { messageBroker } from "../infrastructure/events/messageBroker.js";
import {
  analyticsService,
  leaderboardService,
  notificationService,
  recommendationService,
} from "../services/core/index.js";
import logger from "../infrastructure/logger/logger.js";

const logJobStart = (queueName, job) => {
  logger.info(
    `[Worker][${queueName}] Processing job ${job.id} (${job.name}) with payload keys: ${Object.keys(job.data?.payload || {}).join(", ")}`,
  );
};

const defaultResult = (extra = {}) => ({
  processedAt: new Date().toISOString(),
  ...extra,
});

export const handlersByQueue = {
  [QUEUE_NAMES.ANALYTICS]: async (job) => {
    logJobStart(QUEUE_NAMES.ANALYTICS, job);
    const payload = job.data?.payload || {};
    if (await isUnavailableRecipient(payload))
      return defaultResult({ action: "recipient-unavailable" });
    if (job.name === "analytics.test-submitted") {
      const processed = await analyticsService.processTestSubmissionAnalytics({
        userId: payload.userId,
        testId: payload.testId,
        attemptId: payload.attemptId,
      });
      return defaultResult({
        action: "analytics-test-submitted",
        ...processed,
      });
    }

    if (job.name === "analytics.question-answered") {
      return defaultResult({ action: "analytics-question-answered" });
    }

    if (job.name === "analytics.test-started") {
      return defaultResult({ action: "analytics-test-started" });
    }

    return defaultResult({ action: "analytics-noop" });
  },
  [QUEUE_NAMES.LEADERBOARD]: async (job) => {
    logJobStart(QUEUE_NAMES.LEADERBOARD, job);
    // Broadcast-only ticks carry no new submission data — skip the heavy
    // recalculation and return lightweight.
    if (job.name === "leaderboard.broadcast-update") {
      return defaultResult({ action: "leaderboard-broadcast-skip" });
    }
    const payload = job.data?.payload || {};
    if (await isUnavailableRecipient(payload))
      return defaultResult({ action: "recipient-unavailable" });
    if (job.name !== "leaderboard.recalculate") {
      return defaultResult({ action: "leaderboard-noop" });
    }
    if (await isUnavailableCompletedAttempt(payload)) {
      return defaultResult({ action: "attempt-unavailable" });
    }
    const recalculated = await leaderboardService.recalculateLeaderboards({
      testId: Number(payload.testId),
    });
    return defaultResult({ action: "leaderboard-updated", recalculated });
  },
  [QUEUE_NAMES.NOTIFICATIONS]: async (job) => {
    logJobStart(QUEUE_NAMES.NOTIFICATIONS, job);
    const payload = job.data?.payload || {};
    if (await isUnavailableRecipient(payload))
      return defaultResult({ action: "recipient-unavailable" });
    if (job.name === "notifications.send-email") {
      const emailService = (await import("../services/EmailService.js"))
        .default;
      const result = await emailService.sendDirect(
        payload.email,
        payload.subject,
        payload.htmlContent,
      );
      if (result && result.success === false) {
        throw new Error(result.error || "Email delivery failed");
      }
      return defaultResult({ action: "email-sent", ...result });
    }

    if (job.name === "notifications.scheduled-reminders") {
      const result = await notificationService.sendScheduledReminders({
        inactivityHours: Number(payload.inactivityHours || 24),
        scheduledAt: Number(
          job.opts?.prevMillis ?? job.timestamp ?? Date.now(),
        ),
      });
      return defaultResult({
        action: "notifications-scheduled-reminders",
        ...result,
      });
    }

    // The preceding recipient guard verifies an active internal recipient
    // against the service pool. Apply that exact owner identity to the
    // runtime pool; unscoped trstprep_app sees no user/notification rows.
    // Never use admin identity or loosen RLS for this queued delivery.
    const recipientId = Number(payload.userId);
    const deliver = () => notificationService.handleNotificationJob(job.name, payload);
    const dispatched = Number.isInteger(recipientId) && recipientId > 0
      ? await runWithRequestIdentity({ userId: recipientId, isAdmin: false }, deliver)
      : await deliver();
    return defaultResult({ action: "notification-dispatched", dispatched });
  },
  [QUEUE_NAMES.RECOMMENDATIONS]: async (job) => {
    logJobStart(QUEUE_NAMES.RECOMMENDATIONS, job);
    const payload = job.data?.payload || {};
    if (await isUnavailableRecipient(payload))
      return defaultResult({ action: "recipient-unavailable" });
    const refreshed =
      await recommendationService.refreshRecommendationsFromEvent({
        userId: payload.userId || null,
        testId: payload.testId || null,
      });
    return defaultResult({ action: "recommendations-refreshed", ...refreshed });
  },
  [QUEUE_NAMES.EVENTS]: async (job) => {
    logJobStart(QUEUE_NAMES.EVENTS, job);
    const payload = job.data?.payload || {};
    if (await isUnavailableRecipient(payload))
      return defaultResult({ action: "recipient-unavailable" });
    await messageBroker.triggerLocalSubscribers(job.name, payload);
    return defaultResult({ action: "event-triggered", eventName: job.name });
  },
};
