import { randomUUID } from "node:crypto";
import * as dbReplicas from "../../../config/database-replicas.js";
import emailService from "../EmailService.js";

const CHUNK_SIZE = 200;
const REMINDER_WINDOW_MS = 6 * 60 * 60 * 1000;
const TITLE = "Practice reminder";
const MESSAGE =
  "You have pending revision and quizzes. Resume today to stay on track.";
const REASON = "scheduled_inactivity_reminder";

const adminEmailAllowed = (policy) =>
  policy &&
  typeof policy === "object" &&
  !Array.isArray(policy) &&
  [
    policy.emailOnRegistration ?? policy.email_on_registration ?? true,
    policy.emailOnPayment ?? policy.email_on_payment ?? true,
  ].some((value) => value === true || (typeof value === "string" && value.toLowerCase() === "true"));

const frequencyDays = (value) =>
  !value || value === "instant"
    ? 0
    : value === "weekly"
      ? 7
      : value === "monthly"
        ? 30
        : 1;

const servicePool = () => dbReplicas.getServicePool();

// Canonical user preference rows and the profile's legacy JSON are both
// respected: an explicit opt-out in either location prevents this reminder.
const REMINDER_OPT_IN_SQL = `
  COALESCE(p.test_reminders, true)
  AND LOWER(COALESCE(u.notification_preferences->>'testReminders', 'true')) <> 'false'
  AND LOWER(COALESCE(u.notification_preferences->>'test_reminders', 'true')) <> 'false'`;

const EMAIL_OPT_IN_SQL = `
  COALESCE(p.email_notifications, true)
  AND LOWER(COALESCE(u.notification_preferences->>'email', 'true')) <> 'false'
  AND LOWER(COALESCE(u.notification_preferences->>'email_notifications', 'true')) <> 'false'`;

const ACTIVE_USER_SQL = `
  u.is_active = true AND COALESCE(u.is_deleted, false) = false AND u.deleted_at IS NULL`;

const ADMIN_POLICY_SQL = `
  SELECT site_config->'notifications' AS policy
  FROM app_settings WHERE is_active = true ORDER BY id ASC LIMIT 1`;

// One atomic, bounded transaction per page (one SQL statement). The existing
// outbox PK is the durable per-user/per-window idempotency marker. It serializes
// concurrent or retried sweeps WITHOUT a new index or a lock across I/O.
// Random notification public UUIDs remain unrelated to predictable dedupe keys.
// For users with email disabled, the marker is immediately processed; no
// external delivery job is required. The notification and marker commit together.
export const REMINDER_BATCH_SQL = `
  WITH candidates AS MATERIALIZED (
    SELECT u.id AS user_id, gen_random_uuid() AS notification_uuid,
           md5('scheduled-inactivity-reminder:' || u.id::text || ':' || $4::text)::uuid AS event_id,
           (
             $5::boolean AND NULLIF(TRIM(u.email), '') IS NOT NULL
             AND (${EMAIL_OPT_IN_SQL})
             AND ($6::int = 0 OR NOT EXISTS (
               SELECT 1 FROM notifications recent
               WHERE recent.user_id = u.id
                 AND recent.created_at >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - ($6::int * INTERVAL '1 day')
             ))
           ) AS send_email
    FROM users u
    LEFT JOIN notification_preferences p ON p.user_id = u.id
    WHERE u.id > $1::int AND ${ACTIVE_USER_SQL}
      AND (${REMINDER_OPT_IN_SQL})
      AND NOT EXISTS (
        SELECT 1 FROM attempts a WHERE a.user_id = u.id
          AND GREATEST(COALESCE(a.updated_at, '1970-01-01'),
                       COALESCE(a.submitted_at, '1970-01-01'),
                       COALESCE(a.created_at, '1970-01-01'))
              > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - ($3::int * INTERVAL '1 hour')
      )
    ORDER BY u.id LIMIT $2::int
  ), marked AS (
    INSERT INTO outbox_events (id, event_type, payload, status, retry_count, processed_at)
    SELECT event_id, 'scheduled_reminder_email',
           jsonb_build_object('source', 'scheduler', 'userId', user_id,
                              'notificationUuid', notification_uuid::text),
           CASE WHEN send_email THEN 'pending' ELSE 'processed' END,
           0, CASE WHEN send_email THEN NULL ELSE NOW() END
    FROM candidates
    ON CONFLICT (id) DO NOTHING
    RETURNING payload, status
  ), notified AS (
    INSERT INTO notifications (public_id_uuid, user_id, title, message, type,
                               channel, is_read, action_url, metadata, is_active,
                               created_at, updated_at)
    SELECT (payload->>'notificationUuid')::uuid, (payload->>'userId')::int,
           $7::text, $8::text, 'test_reminder', 'in_app', false, NULL,
           jsonb_build_object('reason', $9::text, 'link', NULL),
           true, CURRENT_TIMESTAMP AT TIME ZONE 'UTC', CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
    FROM marked
    RETURNING id
  )
  SELECT (SELECT COUNT(*)::int FROM candidates) AS scanned,
         (SELECT MAX(user_id) FROM candidates) AS next_cursor,
         (SELECT COUNT(*)::int FROM notified) AS reminders_sent,
         (SELECT COUNT(*)::int FROM marked WHERE status = 'pending') AS emails_queued
`;

export async function sendScheduledReminders({
  inactivityHours = 24,
  scheduledAt = Date.now(),
} = {}) {
  const hours = Number(inactivityHours);
  if (!Number.isSafeInteger(hours) || hours < 1 || hours > 8760) {
    throw new Error("Invalid scheduled reminder inactivity interval");
  }
  const slot = Math.floor(Number(scheduledAt) / REMINDER_WINDOW_MS);
  const currentSlot = Math.floor(Date.now() / REMINDER_WINDOW_MS);
  // A delayed or manually replayed old repeat job must not send a new burst
  // after a newer six-hour window is already eligible.
  if (!Number.isSafeInteger(slot) || slot !== currentSlot) {
    return { remindersSent: 0, emailsQueued: 0, skipped: "stale_window" };
  }

  const workerPool = servicePool();
  const { rows } = await workerPool.query(ADMIN_POLICY_SQL);
  // Missing config fails closed for voluntary email; in-app delivery can
  // still respect per-user preferences. Database errors are retryable.
  const policy = rows[0]?.policy;
  const emailAllowed = adminEmailAllowed(policy) === true;
  const days = frequencyDays(
    policy?.notificationFrequency ?? policy?.notification_frequency,
  );

  let cursor = 0;
  let remindersSent = 0;
  let emailsQueued = 0;
  for (;;) {
    const page = await workerPool.query(REMINDER_BATCH_SQL, [
      cursor,
      CHUNK_SIZE,
      hours,
      slot,
      emailAllowed,
      days,
      TITLE,
      MESSAGE,
      REASON,
    ]);
    const result = page.rows[0];
    if (!result)
      throw new Error("Scheduled reminders batch returned no result");
    remindersSent += Number(result.reminders_sent);
    emailsQueued += Number(result.emails_queued);
    if (Number(result.scanned) < CHUNK_SIZE) break;
    const nextCursor = Number(result.next_cursor);
    if (!Number.isSafeInteger(nextCursor) || nextCursor <= cursor) {
      throw new Error("Scheduled reminder cursor did not advance");
    }
    cursor = nextCursor;
  }
  // Any failed page rejects the job. Prior pages are already durable and a
  // retry uses the same marker, so it cannot duplicate their notifications.
  return { remindersSent, emailsQueued };
}

// Re-read current recipient + preferences before each actual email. No email,
// template body or learner personal information is included in the queue job.
// A soft-deleted/opted-out user or removed notification is skipped.
const CURRENT_EMAIL_POLICY_SQL = `
  (
    LOWER(COALESCE(cfg.policy->>'emailOnRegistration', cfg.policy->>'email_on_registration', 'true')) = 'true'
    OR LOWER(COALESCE(cfg.policy->>'emailOnPayment', cfg.policy->>'email_on_payment', 'true')) = 'true'
  )
  AND NOT EXISTS (
    SELECT 1 FROM notifications recent
    WHERE recent.user_id = u.id AND recent.id <> n.id
      AND COALESCE(cfg.policy->>'notificationFrequency', cfg.policy->>'notification_frequency', 'instant') <> 'instant'
      AND recent.created_at >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - (
        CASE COALESCE(cfg.policy->>'notificationFrequency', cfg.policy->>'notification_frequency', 'instant')
          WHEN 'weekly' THEN 7 WHEN 'monthly' THEN 30 ELSE 1 END * INTERVAL '1 day')
  )`;

export const CLAIM_EMAIL_SQL = `
  WITH eligible AS (
    SELECT n.id, u.email, n.title, n.message
    FROM notifications n
    JOIN users u ON u.id = n.user_id
    LEFT JOIN notification_preferences p ON p.user_id = u.id
    CROSS JOIN LATERAL (${ADMIN_POLICY_SQL}) cfg
    WHERE n.public_id_uuid = $1::uuid AND n.user_id = $2::int
      AND n.type IN ('test_reminder', 'reminder') AND n.metadata->>'reason' = $3::text
      AND n.created_at >= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - INTERVAL '6 hours'
      AND jsonb_typeof(cfg.policy) = 'object'
      AND n.is_active = true AND NOT COALESCE(n.is_deleted, false) AND n.deleted_at IS NULL
      AND ${ACTIVE_USER_SQL} AND NULLIF(TRIM(u.email), '') IS NOT NULL
      AND (${REMINDER_OPT_IN_SQL}) AND (${EMAIL_OPT_IN_SQL})
      AND (${CURRENT_EMAIL_POLICY_SQL})
  )
  UPDATE notifications n
  SET metadata = COALESCE(n.metadata, '{}'::jsonb) ||
        jsonb_build_object('scheduledEmailClaim', $4::text, 'scheduledEmailClaimedAt', NOW()),
      updated_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
  FROM eligible e
  WHERE n.id = e.id
    AND NOT ('email' = ANY(COALESCE(n.sent_via, '{}'::text[])))
    AND (n.metadata->>'scheduledEmailClaimedAt' IS NULL
      OR (n.metadata->>'scheduledEmailClaimedAt')::timestamptz < NOW() - INTERVAL '5 minutes')
  RETURNING n.id, e.email, e.title, e.message
`;

const RELEASE_EMAIL_SQL = `
  UPDATE notifications
  SET metadata = metadata - 'scheduledEmailClaim' - 'scheduledEmailClaimedAt',
      updated_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
  WHERE id = $1 AND user_id = $2 AND metadata->>'scheduledEmailClaim' = $3`;

const COMPLETE_EMAIL_SQL = `
  UPDATE notifications
  SET sent_via = array_append(COALESCE(sent_via, '{}'::text[]), 'email'),
      is_sent = true, sent_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC',
      metadata = metadata - 'scheduledEmailClaim' - 'scheduledEmailClaimedAt',
      updated_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
  WHERE id = $1 AND user_id = $2 AND metadata->>'scheduledEmailClaim' = $3
    AND NOT ('email' = ANY(COALESCE(sent_via, '{}'::text[])))`;

export async function deliverScheduledReminderEmail({
  userId,
  notificationUuid,
} = {}) {
  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    typeof notificationUuid !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      notificationUuid,
    )
  ) {
    throw new Error("Invalid scheduled reminder delivery target");
  }
  const workerPool = servicePool();
  const claim = randomUUID();
  const { rows } = await workerPool.query(CLAIM_EMAIL_SQL, [
    notificationUuid,
    userId,
    REASON,
    claim,
  ]);
  if (!rows.length) {
    // A concurrent delivery is not a successful acknowledgement; BullMQ
    // retries it rather than considering it sent. A completed, deleted or
    // newly opted-out reminder can be acknowledged as skipped.
    const existing = await workerPool.query(
      `SELECT 1 FROM notifications WHERE public_id_uuid = $1::uuid AND user_id = $2
         AND NOT ('email' = ANY(COALESCE(sent_via, '{}'::text[])))
         AND (metadata->>'scheduledEmailClaimedAt')::timestamptz >= NOW() - INTERVAL '5 minutes'`,
      [notificationUuid, userId],
    );
    if (existing.rows.length)
      throw new Error("Scheduled reminder delivery already in progress");
    return { skipped: true };
  }

  const recipient = rows[0];
  let result;
  try {
    result = await emailService.sendNotificationEmail(
      recipient.email,
      recipient.title,
      recipient.message,
      null,
      { direct: true },
    );
    if (result?.success !== true)
      throw new Error("Email provider rejected reminder");
  } catch {
    // Release only our lease, then let the existing queue retry/backoff policy
    // handle an acknowledged delivery failure. No recipient details in errors.
    await workerPool.query(RELEASE_EMAIL_SQL, [recipient.id, userId, claim]);
    throw new Error("Scheduled reminder email delivery failed");
  }
  // Do not release our claim if this acknowledgement fails after delivery:
  // it blocks immediate duplicate sends. SMTP has no universal idempotency
  // token, so an ambiguous provider/DB crash cannot promise exactly-once.
  const saved = await workerPool.query(COMPLETE_EMAIL_SQL, [
    recipient.id,
    userId,
    claim,
  ]);
  if (saved.rowCount !== 1)
    throw new Error("Scheduled reminder delivery acknowledgement lost");
  return { success: true };
}
