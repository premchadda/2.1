import express from "express";
import {
  protect,
  admin,
  optionalAuth,
} from "../../middleware/auth.middleware.js";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import {
  normalizeNotificationType,
  isResultNotification,
  isReminderNotification,
} from "../../services/core/notificationTypes.js";
import { isTransientDbError } from "../../shared/utils/db-errors.js";
import { updateOwnNotificationPreferences } from "../../services/core/notificationPreferences.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// @route   GET /api/notifications
// @desc    Get notifications for logged in user
// @access  Private
const ACTIVE = "is_active = true AND NOT COALESCE(is_deleted, false)";
const numericId = (value) => {
  if (!/^\d+$/.test(String(value))) return null;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= 2147483647 ? number : null;
};
const notificationId = (value) => {
  const id = numericId(value);
  return id != null ? [id, null] :
    /^nfy_[0-9a-f-]{36}$/i.test(String(value)) ? [null, String(value)] : null;
};
const safeMetadata = (value) => {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};
const routeFailure = (res, error) => res.status(isTransientDbError(error) ? 503 : 500).json({
  success: false, message: sanitizeErrorMessage(error),
});

router.get("/", protect, async (req, res) => {
  try {
    const { unreadOnly, readOnly } = req.query;
    if (unreadOnly === "true" && readOnly === "true") {
      return res.status(400).json({ success: false, message: "Choose one notification filter" });
    }
    const filter = unreadOnly === "true" ? "unread" : readOnly === "true" ? "read" : "all";
    const parsedLimit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const parsedPage = Math.min(1_000_000, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
    const offset = (parsedPage - 1) * parsedLimit;
    const filtered = filter === "read" ? "is_read = true" : filter === "unread" ? "is_read = false" : "true";

    // One owner-scoped statement returns exact counts even if the page is
    // empty. Only the requested page reads message bodies/metadata. Keeping
    // the totals separate prevents a window-count miss on out-of-range pages.
    const { rows } = await pool.query(
      `WITH counts AS (
         SELECT COUNT(*) FILTER (WHERE ${filtered})::int AS _total_count,
                COUNT(*) FILTER (WHERE is_read = false)::int AS _unread_count
         FROM notifications WHERE user_id = $1 AND ${ACTIVE}
       ), page_rows AS (
         SELECT id, title, message, type, is_read, created_at,
                action_url AS link_url, metadata
         FROM notifications WHERE user_id = $1 AND ${ACTIVE} AND ${filtered}
         ORDER BY created_at DESC NULLS LAST, id DESC LIMIT $2 OFFSET $3
       )
       SELECT page_rows.*, counts._total_count, counts._unread_count
       FROM counts LEFT JOIN page_rows ON true
       ORDER BY page_rows.created_at DESC NULLS LAST, page_rows.id DESC`,
      [req.user.id, parsedLimit, offset],
    );
    const total = Number(rows[0]?._total_count) || 0;
    const unreadCount = Number(rows[0]?._unread_count) || 0;
    const notifications = rows.filter((row) => row.id != null).map(
      ({ _total_count, _unread_count, ...row }) => row,
    );

    // Resolve seriesSlug by testId via tests -> test_series lookup (no hardcoded fallback).
    // Precedence: metadata.seriesSlug/series_slug wins; otherwise resolve from DB.
    // If testId is missing/unresolvable, leave link null (do NOT fabricate exam slug).
    const testsNeedingSlug = [
      ...new Set(
        (notifications || [])
          .map((n) => {
            const md = safeMetadata(n.metadata);
            if (
              n.link_url || md.link || md.actionUrl || md.seriesSlug || md.series_slug ||
              (!isResultNotification(n.type) && !isReminderNotification(n.type))
            ) return null;
            return md.testId || md.test_id || n.test_id || n.testId || null;
          })
          .filter(Boolean)
          .map((v) => String(v)),
      ),
    ];
    const seriesSlugByTestId = new Map();
    if (testsNeedingSlug.length > 0) {
      try {
        const numericIds = testsNeedingSlug
          .map(numericId)
          .filter((v) => v != null);
        if (numericIds.length > 0) {
          const testsRes = await pool.query(
            `SELECT t.id AS test_id, ts.slug AS series_slug
             FROM tests t
             INNER JOIN test_series ts ON ts.id = t.series_id
             WHERE t.id = ANY($1::int[])
             LIMIT 200`,
            [numericIds],
          );
          (testsRes.rows || []).forEach((r) => {
            if (r.series_slug) {
              seriesSlugByTestId.set(String(r.test_id), r.series_slug);
            }
          });
        }
      } catch {
        // Fail-soft: leave unresolvable links null.
      }
    }

    const formattedNotifications = (notifications || []).map((n) => {
      const metadata = safeMetadata(n.metadata);
      const testId =
        metadata.testId || metadata.test_id || n.test_id || n.testId;
      // Explicit metadata slug wins; else DB-resolved slug; else null (no fabricated fallback).
      const seriesSlug =
        metadata.seriesSlug ||
        metadata.series_slug ||
        (testId ? seriesSlugByTestId.get(String(testId)) || null : null);
      const attemptId = metadata.attemptId || metadata.attempt_id;

      let link =
        n.link_url ||
        n.action_url ||
        n.linkUrl ||
        n.actionUrl ||
        metadata.link ||
        metadata.actionUrl ||
        null;
      if (!link && testId && seriesSlug && isResultNotification(n.type)) {
        link = `/${encodeURIComponent(seriesSlug)}/tests/${encodeURIComponent(testId)}/result${attemptId ? `?attemptId=${encodeURIComponent(attemptId)}` : ""}`;
      } else if (!link && testId && seriesSlug && isReminderNotification(n.type)) {
        link = `/${encodeURIComponent(seriesSlug)}/tests/${encodeURIComponent(testId)}/instructions`;
      }

      return {
        id: n.id,
        _id: n.id,
        title: n.title,
        message: n.message,
        type: n.type || "general",
        read: n.is_read !== undefined ? n.is_read : n.isRead || false,
        isRead: n.is_read !== undefined ? n.is_read : n.isRead || false,
        time: getTimeAgo(n.created_at || n.createdAt),
        createdAt: n.created_at || n.createdAt,
        link,
        linkUrl: link,
        metadata,
      };
    });

    res.json({
      success: true,
      data: formattedNotifications,
      unreadCount,
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        total,
      },
    });
  } catch (error) {
    logger.error("Get notifications error:", error);
    return routeFailure(res, error);
  }
});

// Helper function to get time ago string
function getTimeAgo(dateString) {
  if (!dateString) return "";

  const date = new Date(dateString);
  const now = new Date();
  const seconds = Math.floor((now - date) / 1000);

  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} minutes ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hours ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)} days ago`;

  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// @route   GET /api/notifications/unread-count
// @desc    Get unread notification count
// @access  Private
router.get("/unread-count", protect, async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM notifications
       WHERE user_id = $1 AND ${ACTIVE} AND is_read = false`,
      [req.user.id],
    );
    res.json({ success: true, count: Number(rows[0]?.count) || 0 });
  } catch (error) { return routeFailure(res, error); }
});

router.put("/:id/read", protect, async (req, res) => {
  try {
    const id = notificationId(req.params.id);
    if (!id) return res.status(404).json({ success: false, message: "Notification not found" });
    const { rows } = await pool.query(
      `WITH target AS (
         SELECT id, is_read FROM notifications
         WHERE (id = $1 OR public_id = $2) AND user_id = $3 AND ${ACTIVE}
         FOR UPDATE
       )
       UPDATE notifications n SET is_read = true, read_at = COALESCE(n.read_at, NOW()),
         updated_at = CASE WHEN target.is_read THEN n.updated_at ELSE NOW() END
       FROM target WHERE n.id = target.id AND n.user_id = $3
       RETURNING n.id, n.is_read, n.read_at, NOT target.is_read AS changed`,
      [...id, req.user.id],
    );
    if (!rows.length) return res.status(404).json({ success: false, message: "Notification not found" });
    const row = rows[0];
    res.json({
      success: true, data: { id: row.id, _id: row.id, isRead: row.is_read, read: row.is_read, readAt: row.read_at },
      changed: row.changed, count: row.changed ? 1 : 0, message: "Notification marked as read",
    });
  } catch (error) { return routeFailure(res, error); }
});

router.put("/read-all", protect, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE notifications SET is_read = true, read_at = COALESCE(read_at, NOW()), updated_at = NOW()
       WHERE user_id = $1 AND ${ACTIVE} AND is_read = false`,
      [req.user.id],
    );
    res.json({ success: true, message: "All notifications marked as read", count: result.rowCount || 0 });
  } catch (error) { return routeFailure(res, error); }
});

router.delete("/clear-all", protect, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE notifications SET is_active = false, deleted_at = COALESCE(deleted_at, NOW()), updated_at = NOW()
       WHERE user_id = $1 AND ${ACTIVE}`,
      [req.user.id],
    );
    res.json({ success: true, message: "All notifications cleared", count: result.rowCount || 0 });
  } catch (error) { return routeFailure(res, error); }
});

router.delete("/:id", protect, async (req, res) => {
  try {
    const id = notificationId(req.params.id);
    if (!id) return res.status(404).json({ success: false, message: "Notification not found" });
    const result = await pool.query(
      `UPDATE notifications SET is_active = false, deleted_at = COALESCE(deleted_at, NOW()), updated_at = NOW()
       WHERE (id = $1 OR public_id = $2) AND user_id = $3 AND ${ACTIVE}`,
      [...id, req.user.id],
    );
    if (!result.rowCount) return res.status(404).json({ success: false, message: "Notification not found" });
    res.json({ success: true, count: result.rowCount, message: "Notification deleted" });
  } catch (error) { return routeFailure(res, error); }
});

// The existing feature-interest clients already require sign-in. There is
// no anonymous subscription store or mail provider configured by this route.
router.post("/subscribe", optionalAuth, async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({
        success: false, message: "Sign in to subscribe to notification updates",
      });
    }
    await updateOwnNotificationPreferences(req.user.id, { email_notifications: true });
    res.json({ success: true, message: "Successfully subscribed to notifications" });
  } catch (error) { return routeFailure(res, error); }
});

// @route   POST /api/notifications/push-token
// @desc    Register web/mobile device push token for authenticated user
// @access  Private
router.post("/push-token", protect, async (req, res) => {
  try {
    const { token, deviceType = "web", p256dh, auth } = req.body;
    if (!token || typeof token !== "string" || token.trim().length === 0) {
      return res.status(400).json({
        success: false,
        message: "Push token is required",
      });
    }

    const { notificationService } =
      await import("../../services/core/notificationService.js");
    const result = await notificationService.registerPushToken(req.user.id, {
      token: token.trim(),
      deviceType,
      p256dh,
      auth,
    });

    if (!result.success && result.reason === "missing_token_or_user") {
      return res.status(400).json({
        success: false,
        message: "Invalid push token or user credentials",
      });
    }

    if (!result.success) {
      return res.status(503).json({
        success: false,
        code: "PUSH_UNAVAILABLE",
        message: "Push notification registration is currently unavailable",
      });
    }
    res.json({
      success: true,
      message: "Push token saved; delivery is not configured",
      data: result.subscription || { registered: true },
      deliveryAvailable: false,
    });
  } catch (error) {
    logger.error("Register push token error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// ============================================
// ADMIN ROUTES
// ============================================

// @route   POST /api/notifications/admin/send
// @desc    Send notification to specific user (Admin only)
// @access  Private/Admin
router.post("/admin/send", protect, admin, async (req, res) => {
  try {
    const { userId, title, message, type = "general", link } = req.body;
    const normalized = normalizeNotificationType(type, link ? { link } : {});
    const recipient = numericId(userId);
    if (!recipient || typeof title !== "string" || !title.trim() || title.length > 200 ||
        typeof message !== "string" || !message.trim() || message.length > 1000 || !normalized) {
      return res.status(400).json({
        success: false,
        message: "Valid userId, title, message and notification type are required",
      });
    }

    const notification = await dbHelpers.insertOne("notifications", {
      userId: recipient,
      title,
      message,
      type: normalized.type,
      metadata: normalized.metadata,
      isRead: false,
      isActive: true,
      createdAt: new Date().toISOString(),
    });

    res.status(201).json({
      success: true,
      data: notification,
      message: "Notification sent successfully",
    });
  } catch (error) {
    logger.error("Send notification error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   POST /api/notifications/admin/broadcast
// @desc    Send notification to all users (Admin only)
// @access  Private/Admin
router.post("/admin/broadcast", protect, admin, async (req, res) => {
  try {
    const { title, message, type = "general", link, filter = {} } = req.body;
    const normalized = normalizeNotificationType(type, { link: link || null });
    if (typeof title !== "string" || !title.trim() || title.length > 200 ||
        typeof message !== "string" || !message.trim() || message.length > 1000 ||
        !normalized || !filter || typeof filter !== "object" || Array.isArray(filter) ||
        (filter.role != null && typeof filter.role !== "string") ||
        (filter.isPro != null && typeof filter.isPro !== "boolean")) {
      return res.status(400).json({ success: false, message: "Invalid notification content, type or recipient filter" });
    }
    const maxRecipients = 10_000;
    const params = [title, message, normalized.type, JSON.stringify(normalized.metadata), maxRecipients];
    const conditions = ["is_active = true", "NOT COALESCE(is_deleted, false)"];
    if (filter.role) {
      params.push(filter.role);
      conditions.push(`role = $${params.length}`);
    }
    if (filter.isPro != null) {
      params.push(filter.isPro);
      conditions.push(`COALESCE(is_pro_user, false) = $${params.length}`);
    }
    // Single transactional statement: read at most cap+1 integer IDs and
    // insert all OR none. Never fetch user profiles or silently truncate an
    // otherwise valid audience to the generic ORM's 1,000-row default.
    const { rows } = await pool.query(
      `WITH recipients AS MATERIALIZED (
         SELECT id FROM users WHERE ${conditions.join(" AND ")}
         ORDER BY id LIMIT ($5::integer + 1)
       ), totals AS (SELECT COUNT(*)::int AS total FROM recipients),
       inserted AS (
         INSERT INTO notifications (user_id, title, message, type, metadata, is_read, is_active, created_at, updated_at)
         SELECT recipients.id, $1, $2, $3, $4::jsonb, false, true, NOW(), NOW()
         FROM recipients CROSS JOIN totals WHERE totals.total <= $5
         RETURNING id
       )
       SELECT totals.total, (SELECT COUNT(*)::int FROM inserted) AS created FROM totals`,
      params,
    );
    const total = Number(rows[0]?.total) || 0;
    if (total > maxRecipients) {
      return res.status(400).json({
        success: false,
        message: `More than ${maxRecipients} users match. Please narrow the audience.`,
      });
    }
    const count = Number(rows[0]?.created) || 0;
    res.status(201).json({ success: true, count, message: `Notification sent to ${count} users` });
  } catch (error) {
    logger.error("Broadcast notification error:", error);
    return routeFailure(res, error);
  }
});

export default router;
