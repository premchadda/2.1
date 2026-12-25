import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { EntitlementService } from "../../services/EntitlementService.js";

const router = express.Router();

router.use(protect);
router.use(admin);

// ===== COUPONS MANAGEMENT =====
router.get(
  "/coupons",
  asyncHandler(async (req, res) => {
    const { includeInactive } = req.query;
    const query = includeInactive === "true" ? {} : { isActive: true };
    const coupons = await dbHelpers.find("coupons", query);
    res.json({ success: true, data: coupons });
  }),
);

// Allowed fields for coupon create/update — prevents mass assignment of
// internal fields like id, createdAt, createdBy, usedCount, usedByUsers, etc.
const COUPON_ALLOWED_FIELDS = new Set([
  "code",
  "description",
  "discountType",
  "discountValue",
  "maxDiscount",
  "minPurchase",
  "minOrderValue",
  "maxUses",
  "usageLimit",
  "userUsageLimit",
  "validFrom",
  "validUntil",
  "isActive",
  "applicablePlans",
  "applicableCategories",
]);

// Allowed fields for subscription plan create/update
const PLAN_ALLOWED_FIELDS = new Set([
  "name",
  "planId",
  "slug",
  "price",
  "originalPrice",
  "period",
  "duration",
  "features",
  "buttonText",
  "buttonClass",
  "popular",
  "isPopular",
  "savings",
  "isActive",
  "active",
  "sortOrder",
  "description",
  "trialDays",
  "maxAttempts",
  "isPro",
]);

// Allowed fields for notification create/update
const NOTIFICATION_ALLOWED_FIELDS = new Set([
  "title",
  "message",
  "type",
  "userId",
  "userIds",
  "isRead",
  "isActive",
  "actionUrl",
  "priority",
  "scheduledAt",
  "sentVia",
  "metadata",
]);

const filterAllowed = (body, allowed) => {
  const filtered = Object.fromEntries(
    Object.entries(body).filter(([k]) => allowed.has(k)),
  );
  // Normalize Coupon aliases
  if ("minOrderValue" in filtered && !("minPurchase" in filtered)) {
    filtered.minPurchase = filtered.minOrderValue;
  }
  if ("usageLimit" in filtered && !("maxUses" in filtered)) {
    filtered.maxUses = filtered.usageLimit;
  }
  // Normalize Plan aliases
  if ("isPopular" in filtered && !("popular" in filtered)) {
    filtered.popular = filtered.isPopular;
  }
  if ("duration" in filtered && !("period" in filtered)) {
    filtered.period = filtered.duration;
  }
  if ("active" in filtered) {
    if (!("isActive" in filtered)) {
      filtered.isActive = filtered.active;
    }
    delete filtered.active;
  }
  return filtered;
};

const validateNonNegativeMoney = (payload, fields) => {
  for (const field of fields) {
    if (
      payload[field] === undefined ||
      payload[field] === null ||
      payload[field] === ""
    ) {
      continue;
    }
    const num = Number(payload[field]);
    if (!Number.isFinite(num) || num < 0) {
      return `${field} must be a non-negative number`;
    }
  }
  return null;
};

const validateCouponPayload = (filtered) => {
  const moneyError = validateNonNegativeMoney(filtered, [
    "discountValue",
    "maxDiscount",
    "minPurchase",
    "minOrderValue",
  ]);
  if (moneyError) return moneyError;
  if (
    filtered.discountType === "percentage" &&
    filtered.discountValue !== undefined &&
    Number(filtered.discountValue) > 100
  ) {
    return "discountValue cannot exceed 100 for percentage coupons";
  }
  return null;
};

const validatePlanPayload = (filtered) =>
  validateNonNegativeMoney(filtered, ["price", "originalPrice"]);

router.post(
  "/coupons",
  asyncHandler(async (req, res) => {
    const filtered = filterAllowed(req.body, COUPON_ALLOWED_FIELDS);
    const validationError = validateCouponPayload(filtered);
    if (validationError) {
      return res.status(400).json({ success: false, message: validationError });
    }
    const newCoupon = await dbHelpers.insertOne("coupons", {
      ...filtered,
      createdAt: new Date().toISOString(),
    });
    Promise.allSettled([invalidateResponseCache("admin-payment-stats")]).catch(
      () => {},
    );
    res.status(201).json({ success: true, data: newCoupon });
  }),
);

router.put(
  "/coupons/:id",
  asyncHandler(async (req, res) => {
    const filtered = filterAllowed(req.body, COUPON_ALLOWED_FIELDS);
    const validationError = validateCouponPayload(filtered);
    if (validationError) {
      return res.status(400).json({ success: false, message: validationError });
    }
    const updated = await dbHelpers.updateById("coupons", req.params.id, {
      ...filtered,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Coupon not found" });
    }
    Promise.allSettled([invalidateResponseCache("admin-payment-stats")]).catch(
      () => {},
    );
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/coupons/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "coupons",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Coupon not found" });
    }
    Promise.allSettled([invalidateResponseCache("admin-payment-stats")]).catch(
      () => {},
    );
    res.json({ success: true, message: "Coupon moved to trash" });
  }),
);

// ===== NOTIFICATIONS MANAGEMENT =====
router.get(
  "/notifications",
  asyncHandler(async (req, res) => {
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 100, 1),
      500,
    );
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const search =
      typeof req.query.search === "string"
        ? req.query.search.trim().slice(0, 200)
        : "";
    const filter = `is_active = true AND NOT COALESCE(is_deleted, false)
      AND ($1 = '' OR strpos(lower(COALESCE(title, '')), lower($1)) > 0
          OR strpos(lower(COALESCE(message, '')), lower($1)) > 0)`;
    const [page, counts] = await Promise.all([
      dbHelpers.pool.query(
        `SELECT * FROM notifications WHERE ${filter} ORDER BY created_at DESC NULLS LAST, id DESC LIMIT $2 OFFSET $3`,
        [search, limit, offset],
      ),
      dbHelpers.pool.query(
        `SELECT count(*)::int AS total,
        count(*) FILTER (WHERE is_sent IS TRUE OR sent_at IS NOT NULL)::int AS sent,
        count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS recent,
        count(*) FILTER (WHERE scheduled_at > now() AND is_sent IS NOT TRUE AND sent_at IS NULL)::int AS scheduled,
        count(*) FILTER (WHERE is_read IS TRUE)::int AS read
        FROM notifications WHERE ${filter}`,
        [search],
      ),
    ]);
    const data = page.rows
      .map((row) => dbHelpers.toCamel(row))
      .map((row) => ({
        ...row,
        isSent: row.isSent === true || row.sentAt != null,
        actionText: row.metadata?.actionText || null,
      }));
    res.json({
      success: true,
      data,
      pagination: { limit, offset, ...counts.rows[0] },
    });
  }),
);

router.post(
  "/notifications",
  asyncHandler(async (req, res) => {
    const filtered = filterAllowed(req.body, NOTIFICATION_ALLOWED_FIELDS);
    if (
      typeof filtered.title !== "string" ||
      !filtered.title.trim() ||
      typeof filtered.message !== "string" ||
      !filtered.message.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Notification title and message are required",
      });
    }
    filtered.title = filtered.title.trim();
    filtered.message = filtered.message.trim();
    // is_sent / action_text are NOT notifications columns — store them in the
    // metadata JSONB instead so insertOne never writes nonexistent columns.
    const actionText = req.body.actionText ?? req.body.action_text;
    const extraData = req.body.data;
    if (actionText !== undefined || extraData !== undefined) {
      filtered.metadata = {
        ...(filtered.metadata || {}),
        ...(actionText !== undefined ? { actionText } : {}),
        ...(extraData !== undefined ? { data: extraData } : {}),
      };
    }
    const newNotification = await dbHelpers.insertOne("notifications", {
      ...filtered,
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ success: true, data: newNotification });
  }),
);

router.post(
  "/notifications/bulk",
  asyncHandler(async (req, res) => {
    const userIds = req.body?.user_ids ?? req.body?.userIds;
    const recipientGroup =
      req.body?.recipient_group ?? req.body?.recipientGroup;
    const notification = req.body?.notification;
    const { title, message, type } = notification || {};
    if (
      typeof title !== "string" ||
      !title.trim() ||
      typeof message !== "string" ||
      !message.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Notification title and message are required",
      });
    }
    if (
      recipientGroup != null &&
      (!["all", "active", "inactive", "premium"].includes(recipientGroup) ||
        userIds != null)
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Select one valid recipient group" });
    }
    if (
      recipientGroup == null &&
      (!Array.isArray(userIds) || !userIds.length)
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Select notification recipients" });
    }
    const bulkActionText =
      notification?.actionText ?? notification?.action_text;
    const bulkData = notification?.data;
    const makeNotification = (userId) => ({
      title,
      message,
      type,
      userId,
      actionUrl: notification?.actionUrl ?? notification?.action_url ?? null,
      priority: notification?.priority ?? null,
      scheduledAt:
        notification?.scheduledAt ?? notification?.scheduled_at ?? null,
      sentVia: notification?.sentVia ?? notification?.sent_via ?? [],
      metadata: {
        ...(notification?.metadata || {}),
        ...(bulkActionText !== undefined ? { actionText: bulkActionText } : {}),
        ...(bulkData !== undefined ? { data: bulkData } : {}),
      },
      createdAt: new Date().toISOString(),
    });
    if (recipientGroup) {
      const count = await dbHelpers.withTransaction(async (client) => {
        const { rows } = await client.query(
          `SELECT id, role, is_active, is_pro_user, pass_type, pro_expiry,
                  to_jsonb(users)->>'status' AS status,
                  to_jsonb(users)->>'plan' AS plan,
                  (to_jsonb(users)->>'is_suspended')::boolean AS is_suspended
           FROM users WHERE NOT COALESCE(is_deleted, false)
           ORDER BY id`,
        );
        const recipients = rows.filter((account) => {
          if (recipientGroup === "all") return true;
          if (recipientGroup === "active") return account.is_active !== false;
          if (recipientGroup === "inactive") return account.is_active === false;
          return (
            account.is_active !== false &&
            account.role !== "admin" &&
            EntitlementService.isPro(account)
          );
        });
        let insertedCount = 0;
        for (let offset = 0; offset < recipients.length; offset += 250) {
          const notifications = recipients
            .slice(offset, offset + 250)
            .map(({ id }) => makeNotification(id));
          const inserted = await dbHelpers.insertMany(
            "notifications",
            notifications,
            client,
          );
          if (inserted.length !== notifications.length)
            throw new Error("Could not create every notification in the batch");
          insertedCount += inserted.length;
        }
        return insertedCount;
      });
      return res.status(201).json({ success: true, count });
    }
    const notifications = [...new Set(userIds.map(String))].map(
      makeNotification,
    );
    const inserted = await dbHelpers.insertMany("notifications", notifications);
    res
      .status(201)
      .json({ success: true, data: inserted, count: inserted.length });
  }),
);

router.put(
  "/notifications/:id",
  asyncHandler(async (req, res) => {
    const filtered = filterAllowed(req.body, NOTIFICATION_ALLOWED_FIELDS);
    if ("title" in filtered) {
      if (typeof filtered.title !== "string" || !filtered.title.trim()) {
        return res.status(400).json({
          success: false,
          message: "Notification title cannot be blank",
        });
      }
      filtered.title = filtered.title.trim();
    }
    if ("message" in filtered) {
      if (typeof filtered.message !== "string" || !filtered.message.trim()) {
        return res.status(400).json({
          success: false,
          message: "Notification message cannot be blank",
        });
      }
      filtered.message = filtered.message.trim();
    }
    const updated = await dbHelpers.updateById("notifications", req.params.id, {
      ...filtered,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Notification not found" });
    }
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/notifications/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "notifications",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Notification not found" });
    }
    res.json({ success: true, message: "Notification moved to trash" });
  }),
);

// ===== SUBSCRIPTION PLANS MANAGEMENT =====
router.get(
  "/subscription-plans",
  asyncHandler(async (req, res) => {
    const { includeInactive } = req.query;
    const query =
      includeInactive === "true"
        ? { includeInactive: true }
        : { isActive: true };
    const plans = await dbHelpers.find("subscriptionPlans", query);
    res.json({ success: true, data: plans });
  }),
);

router.post(
  "/subscription-plans",
  asyncHandler(async (req, res) => {
    const filtered = filterAllowed(req.body, PLAN_ALLOWED_FIELDS);
    const validationError = validatePlanPayload(filtered);
    if (validationError) {
      return res.status(400).json({ success: false, message: validationError });
    }
    const newPlan = await dbHelpers.insertOne("subscriptionPlans", {
      ...filtered,
      createdAt: new Date().toISOString(),
    });
    Promise.allSettled([
      invalidateResponseCache("subscription-plans"),
      invalidateResponseCache("admin-analytics-funnel"),
      invalidateResponseCache("admin-payment-stats"),
      invalidateResponseCache("admin-recent-activity"),
    ]).catch(() => {});
    res.status(201).json({ success: true, data: newPlan });
  }),
);

router.put(
  "/subscription-plans/:id",
  asyncHandler(async (req, res) => {
    const filtered = filterAllowed(req.body, PLAN_ALLOWED_FIELDS);
    const validationError = validatePlanPayload(filtered);
    if (validationError) {
      return res.status(400).json({ success: false, message: validationError });
    }
    const updated = await dbHelpers.updateById(
      "subscriptionPlans",
      req.params.id,
      {
        ...filtered,
        updatedAt: new Date().toISOString(),
      },
    );
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Plan not found" });
    }
    Promise.allSettled([
      invalidateResponseCache("subscription-plans"),
      invalidateResponseCache("admin-analytics-funnel"),
      invalidateResponseCache("admin-payment-stats"),
      invalidateResponseCache("admin-recent-activity"),
    ]).catch(() => {});
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/subscription-plans/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "subscriptionPlans",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Plan not found" });
    }
    Promise.allSettled([
      invalidateResponseCache("subscription-plans"),
      invalidateResponseCache("admin-analytics-funnel"),
      invalidateResponseCache("admin-payment-stats"),
      invalidateResponseCache("admin-recent-activity"),
    ]).catch(() => {});
    res.json({ success: true, message: "Plan moved to trash" });
  }),
);

export default router;
