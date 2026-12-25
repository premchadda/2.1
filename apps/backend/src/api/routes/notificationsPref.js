import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { auth } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { isTransientDbError } from "../../shared/utils/db-errors.js";
import { readOwnNotificationPreferences, updateOwnNotificationPreferences } from "../../services/core/notificationPreferences.js";

const router = express.Router();

/**
 * GET /api/notifications
 * Get user notifications (authenticated)
 */
router.get("/", auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { read, page = 1, limit = 20 } = req.query;
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(
      100,
      Math.max(1, Number.parseInt(limit, 10) || 20),
    );
    const safeOffset = (safePage - 1) * safeLimit;

    let query =
      "SELECT id, user_id, type, title, message, data, image, action_url, action_text, is_read, read_at, sent_via, scheduled_at, is_sent, sent_at, priority, expires_at, created_at, updated_at, is_active, public_id_uuid, public_id, channel, is_deleted, deleted_at, deleted_by, metadata FROM notifications WHERE user_id = $1 AND is_active = true AND NOT COALESCE(is_deleted, false)";
    const params = [userId];
    const paramCount = 2;

    if (read === "true") {
      query += ` AND is_read = true`;
    } else if (read === "false") {
      query += ` AND is_read = false`;
    }

    query += ` ORDER BY created_at DESC NULLS LAST, id DESC LIMIT $${paramCount} OFFSET $${paramCount + 1}`;
    params.push(safeLimit, safeOffset);

    const result = await dbHelpers.query(query, params);

    // Get unread count
    const unreadResult = await dbHelpers.query(
      "SELECT COUNT(*) as unread FROM notifications WHERE user_id = $1 AND is_active = true AND NOT COALESCE(is_deleted, false) AND is_read = false",
      [userId],
    );

    res.json({
      success: true,
      data: result.rows,
      unreadCount: parseInt(unreadResult.rows[0].unread, 10) || 0,
      pagination: {
        page: safePage,
        limit: safeLimit,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: sanitizeErrorMessage(error) });
  }
});

/**
 * PUT /api/notifications/:id/read
 * Mark notification as read (authenticated)
 */
router.put("/:id/read", auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;

    const result = await dbHelpers.query(
      `UPDATE notifications SET is_read = true, read_at = COALESCE(read_at, NOW()), updated_at = NOW() 
       WHERE id = $1 AND user_id = $2 AND is_active = true AND NOT COALESCE(is_deleted, false)
       RETURNING *`,
      [id, userId],
    );

    if (result.rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, error: "Notification not found" });
    }

    res.json({ success: true, data: result.rows[0] });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: sanitizeErrorMessage(error) });
  }
});

/**
 * PUT /api/notifications/read-all
 * Mark all notifications as read (authenticated)
 */
router.put("/read-all", auth, async (req, res) => {
  try {
    const userId = req.user.id;

    await dbHelpers.query(
      `UPDATE notifications SET is_read = true, read_at = COALESCE(read_at, NOW()), updated_at = NOW() 
       WHERE user_id = $1 AND is_active = true AND NOT COALESCE(is_deleted, false) AND is_read = false`,
      [userId],
    );

    res.json({ success: true, message: "All notifications marked as read" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: sanitizeErrorMessage(error) });
  }
});

/**
 * DELETE /api/notifications/:id
 * Delete notification (authenticated)
 */
router.delete("/:id", auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { id } = req.params;

    const result = await dbHelpers.query(
      `UPDATE notifications SET is_active = false, deleted_at = COALESCE(deleted_at, NOW()), updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND is_active = true AND NOT COALESCE(is_deleted, false)`,
      [id, userId],
    );
    if (!result.rowCount) return res.status(404).json({ success: false, error: "Notification not found" });
    res.json({ success: true, message: "Notification deleted" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, error: sanitizeErrorMessage(error) });
  }
});

/**
 * GET /api/notifications-pref/preferences
 * Get current user notification preferences
 */
const preferenceFailure = (res, error) => res
  .status(error.statusCode === 400 ? 400 : isTransientDbError(error) ? 503 : 500)
  .json({ success: false, error: sanitizeErrorMessage(error) });

router.get("/preferences", auth, async (req, res) => {
  try {
    res.json({ success: true, data: await readOwnNotificationPreferences(req.user.id) });
  } catch (error) { return preferenceFailure(res, error); }
});

router.put("/preferences", auth, async (req, res) => {
  try {
    const updated = await updateOwnNotificationPreferences(req.user.id, req.body);
    res.json({ success: true, data: updated, message: "Preferences updated" });
  } catch (error) { return preferenceFailure(res, error); }
});

router.post("/unsubscribe", auth, async (req, res) => {
  try {
    const updated = await updateOwnNotificationPreferences(req.user.id, {
      email_notifications: false, push_notifications: false, marketing: false,
    });
    res.json({ success: true, data: updated, message: "Successfully unsubscribed" });
  } catch (error) { return preferenceFailure(res, error); }
});

router.post("/subscribe", auth, async (req, res) => {
  try {
    const { type = "coming_soon", email, push } = req.body ?? {};
    const allowed = ["coming_soon", "marketing", "product", "security", "system"];
    if (!allowed.includes(type)) {
      return res.status(400).json({ success: false, error: "Invalid notification type" });
    }
    const updated = await updateOwnNotificationPreferences(req.user.id, {
      email_notifications: email ?? true,
      push_notifications: push ?? true,
      ...(type === "marketing" ? { marketing: true } : {}),
    });
    res.json({ success: true, data: updated, message: "Subscription updated" });
  } catch (error) { return preferenceFailure(res, error); }
});

export default router;
