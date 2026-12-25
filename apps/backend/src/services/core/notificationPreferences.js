import { getServicePool } from "../../../config/database-replicas.js";
const fields = [
  "email_notifications", "push_notifications", "sms_notifications", "marketing", "test_reminders",
];
const defaults = {
  email_notifications: true, push_notifications: true, sms_notifications: false,
  marketing: false, test_reminders: true,
};
const ownedUserId = (value) => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
    throw Object.assign(new Error("Invalid authenticated user"), { statusCode: 400 });
  }
  return id;
};
const columns = "id, user_id, email_notifications, push_notifications, sms_notifications, marketing, test_reminders, created_at, updated_at";

// notification_preferences currently has a service_role-only policy. Callers
// must supply the authenticated owner (or a verified internal job recipient),
// never a user ID from a preference request body. Queries remain owner-bound.
export async function readOwnNotificationPreferences(userId) {
  const id = ownedUserId(userId);
  const { rows } = await getServicePool().query(
    `SELECT ${columns} FROM notification_preferences WHERE user_id = $1 LIMIT 1`,
    [id],
  );
  return rows[0] || { user_id: id, ...defaults };
}

export async function updateOwnNotificationPreferences(userId, patch = {}) {
  const id = ownedUserId(userId);
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw Object.assign(new Error("Invalid notification preferences"), { statusCode: 400 });
  }
  for (const field of fields) {
    if (Object.hasOwn(patch, field) && typeof patch[field] !== "boolean") {
      throw Object.assign(new Error(`${field} must be a boolean`), { statusCode: 400 });
    }
  }
  const { rows } = await getServicePool().query(
    `INSERT INTO notification_preferences
       (user_id, email_notifications, push_notifications, sms_notifications, marketing, test_reminders, updated_at)
     VALUES ($1, COALESCE($2, true), COALESCE($3, true), COALESCE($4, false),
       COALESCE($5, false), COALESCE($6, true), NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       email_notifications = COALESCE($2, notification_preferences.email_notifications),
       push_notifications = COALESCE($3, notification_preferences.push_notifications),
       sms_notifications = COALESCE($4, notification_preferences.sms_notifications),
       marketing = COALESCE($5, notification_preferences.marketing),
       test_reminders = COALESCE($6, notification_preferences.test_reminders),
       updated_at = NOW()
     RETURNING ${columns}`,
    [id, ...fields.map((field) => Object.hasOwn(patch, field) ? patch[field] : null)],
  );
  if (!rows[0] || Number(rows[0].user_id) !== id) {
    throw new Error("Notification preference update was not persisted");
  }
  return rows[0];
}
