import express from "express";
import { createHash } from "node:crypto";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import {
  protect,
  admin,
  invalidateUserCache,
} from "../../middleware/auth.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import logger from "../../infrastructure/logger/logger.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { getClientIp } from "../../shared/utils/clientIp.js";

const router = express.Router();

router.use(protect);
router.use(admin);

// PII guard for list endpoints: mask emails (detail-by-id keeps full email)
const maskEmail = () => "***@***";

const PAYMENT_STATUSES = [
  "success",
  "failed",
  "pending",
  "refunded",
  "partially_refunded",
];

let paymentsTableEnsured = false;

const ensurePaymentsTable = async () => {
  // P1 FIX: table is now created via migration 098; this is idempotent fallback only.
  if (paymentsTableEnsured) return;
  try {
    await pool.query(`SELECT 1 FROM payments LIMIT 1`);
  } catch {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
        currency VARCHAR(10) DEFAULT 'INR',
        status VARCHAR(50) NOT NULL DEFAULT 'pending',
        gateway VARCHAR(50),
        gateway_payment_id VARCHAR(255),
        created_at TIMESTAMP DEFAULT NOW(),
        refunded_at TIMESTAMP,
        refunded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        metadata JSONB DEFAULT '{}'::jsonb
      )
    `);
    await pool.query(
      `CREATE INDEX IF NOT EXISTS idx_payments_user_id ON payments(user_id)`,
    );
    await pool.query(
      `CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status)`,
    );
    await pool.query(
      `CREATE INDEX IF NOT EXISTS idx_payments_created_at ON payments(created_at DESC)`,
    );
    await pool.query(
      `CREATE INDEX IF NOT EXISTS idx_payments_gateway_payment_id ON payments(gateway_payment_id)`,
    );
  }
  paymentsTableEnsured = true;
};

// getClientIp is imported from ../../shared/utils/clientIp.js

// GET /admin/payments — default list of payments
router.get(
  "/",
  asyncHandler(async (req, res, next) => {
    req.url = "/transactions";
    return router.handle(req, res, next);
  }),
);

// GET /admin/payments/transactions — paginated list of recent payments
router.get(
  "/transactions",
  asyncHandler(async (req, res) => {
    await ensurePaymentsTable();

    const rawPage = parseInt(req.query.page) || 1;
    const rawLimit = parseInt(req.query.limit) || 20;
    const page = Math.max(1, rawPage);
    const limit = Math.min(Math.max(1, rawLimit), 100);
    const offset = (page - 1) * limit;
    const search = req.query.search?.trim();
    const status = req.query.status;

    const conditions = [];
    const values = [];
    let i = 1;

    if (status && PAYMENT_STATUSES.includes(status)) {
      conditions.push(`p.status = $${i++}`);
      values.push(status);
    }
    if (search) {
      conditions.push(`(
      COALESCE(u.name, '') ILIKE $${i} OR
      COALESCE(u.email, '') ILIKE $${i} OR
      COALESCE(p.gateway_payment_id, '') ILIKE $${i} OR
      COALESCE(p.gateway, '') ILIKE $${i}
    )`);
      values.push(`%${search}%`);
      i++;
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total
     FROM payments p
     LEFT JOIN users u ON u.id = p.user_id
     ${whereClause}`,
      values,
    );
    const total = countResult.rows[0]?.total || 0;
    const totalPages = Math.ceil(total / limit) || 1;

    const pageResult = await pool.query(
      `SELECT
       p.id,
       p.user_id,
       p.amount,
       p.currency,
       p.status,
       p.gateway,
       p.gateway_payment_id,
       p.created_at,
       p.refunded_at,
       p.refunded_by,
       p.metadata,
       u.name AS user_name,
       u.email AS user_email
     FROM payments p
     LEFT JOIN users u ON u.id = p.user_id
     ${whereClause}
     ORDER BY p.created_at DESC
     LIMIT $${i} OFFSET $${i + 1}`,
      [...values, limit, offset],
    );

    const data = pageResult.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      userName: row.user_name || null,
      // PII: mask email on list endpoint
      userEmail: row.user_email ? maskEmail() : null,
      amount: parseFloat(row.amount) || 0,
      currency: row.currency || "INR",
      status: row.status,
      gateway: row.gateway || null,
      gatewayPaymentId: row.gateway_payment_id || null,
      createdAt: row.created_at,
      refundedAt: row.refunded_at,
      refundedBy: row.refunded_by,
      metadata: row.metadata || {},
    }));

    res.json({
      success: true,
      count: data.length,
      total,
      page,
      limit,
      totalPages,
      data,
    });
  }),
);

// GET /admin/payments/stats — aggregate payment counts
router.get(
  "/stats",
  responseCache("admin-payment-stats", 60),
  asyncHandler(async (req, res) => {
    await ensurePaymentsTable();

    const result = await pool.query(`
    SELECT
      COALESCE(SUM(amount) FILTER (WHERE status IN ('success', 'partially_refunded')), 0)::float AS gross_revenue,
      (
        COALESCE(SUM(amount) FILTER (WHERE status IN ('success', 'partially_refunded')), 0)
        - COALESCE(SUM(
            CASE
              WHEN status = 'partially_refunded'
                AND (metadata->'refund'->>'totalRefunded') ~ '^\\d+(?:\\.\\d+)?$'
                THEN (metadata->'refund'->>'totalRefunded')::numeric
              WHEN status = 'partially_refunded'
                AND (metadata->'refund'->>'refundAmount') ~ '^\\d+(?:\\.\\d+)?$'
                THEN (metadata->'refund'->>'refundAmount')::numeric
              ELSE 0
            END
          ), 0)
      )::float AS total_revenue,
      COALESCE(SUM(
        CASE
          WHEN status = 'refunded' THEN amount
          WHEN status = 'partially_refunded'
            AND (metadata->'refund'->>'totalRefunded') ~ '^\\d+(?:\\.\\d+)?$'
            THEN (metadata->'refund'->>'totalRefunded')::numeric
          WHEN status = 'partially_refunded'
            AND (metadata->'refund'->>'refundAmount') ~ '^\\d+(?:\\.\\d+)?$'
            THEN (metadata->'refund'->>'refundAmount')::numeric
          ELSE 0
        END
      ), 0)::float AS total_refunded,
      COUNT(*) FILTER (WHERE status = 'success')::int AS successful,
      COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
      COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
      COUNT(*) FILTER (WHERE status = 'refunded')::int AS refunded,
      COUNT(*) FILTER (WHERE status = 'partially_refunded')::int AS partially_refunded,
      COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS last_24h,
      COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::int AS last_7d,
      COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days')::int AS last_30d,
      COUNT(*)::int AS total
    FROM payments
  `);

    res.json({ success: true, data: result.rows[0] || {} });
  }),
);

// POST /admin/payments/:id/refund — mark a payment as refunded (single-tier admin per spec)
// P0 FIX: sync both ledgers + call Razorpay refund API + revoke Pro status
router.post(
  "/:id/refund",
  asyncHandler(async (req, res) => {
    await ensurePaymentsTable();

    const paymentId = Number(req.params.id);
    if (
      !/^\d+$/.test(req.params.id) ||
      !Number.isSafeInteger(paymentId) ||
      paymentId <= 0
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid payment id" });
    }

    const existing = await pool.query(
      `SELECT id, status, amount, currency, user_id, gateway, gateway_payment_id, metadata
     FROM payments WHERE id = $1`,
      [paymentId],
    );
    if (existing.rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Payment not found" });
    }
    const payment = existing.rows[0];
    if (payment.status === "refunded") {
      return res
        .status(400)
        .json({ success: false, message: "Payment already refunded" });
    }
    if (
      payment.status !== "success" &&
      payment.status !== "partially_refunded"
    ) {
      return res.status(400).json({
        success: false,
        message: "Only successful payments can be refunded",
      });
    }

    // HIGH partials (admin): optional req.body.amount (rupees) for partial
    // refunds; default = full captured amount. Only full (>=captured)
    // revokes Pro; partial keeps Pro + note. Razorpay API stays OUTSIDE the
    // txn (network I/O must never hold the DB txn open).
    const capturedPaise = Math.round(Number(payment.amount) * 100);
    const recordedRefund = payment.metadata?.refund;
    const priorRefundedPaise = Math.round(
      Number(
        recordedRefund?.totalRefunded ?? recordedRefund?.refundAmount ?? 0,
      ) * 100,
    );
    const remainingPaise = capturedPaise - priorRefundedPaise;
    const rawAmount = req.body?.amount;
    const validAmount =
      rawAmount === undefined ||
      ((typeof rawAmount === "number" || typeof rawAmount === "string") &&
        /^\d+(?:\.\d{1,2})?$/.test(String(rawAmount)));
    const refundPaise =
      rawAmount === undefined
        ? remainingPaise
        : Math.round(Number(rawAmount) * 100);
    if (
      !validAmount ||
      !Number.isSafeInteger(capturedPaise) ||
      !Number.isSafeInteger(priorRefundedPaise) ||
      priorRefundedPaise < 0 ||
      !Number.isSafeInteger(refundPaise) ||
      refundPaise <= 0 ||
      refundPaise > remainingPaise
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Enter a positive refund amount within the remaining payment balance",
      });
    }
    const refundAmountRupees = refundPaise / 100;

    // Attempt Razorpay refund if real payment (not mock)
    let razorpayRefundId = null;
    const isMock =
      payment.gateway_payment_id?.startsWith("pay_mock_") ||
      payment.metadata?.isMock;
    if (!isMock) {
      if (!payment.gateway_payment_id || payment.gateway !== "razorpay") {
        return res.status(409).json({
          success: false,
          message: "This payment has no supported gateway refund reference",
        });
      }
      try {
        const { getFullSettings } =
          await import("../../services/SettingsService.js");
        const full = await getFullSettings();
        const keyId =
          full.payment?.razorpayKeyId ||
          full.razorpayKeyId ||
          process.env.RAZORPAY_KEY_ID;
        const keySecret =
          full.payment?.razorpayKeySecret ||
          full.razorpayKeySecret ||
          process.env.RAZORPAY_KEY_SECRET;
        if (!keyId || !keySecret) {
          return res.status(503).json({
            success: false,
            message: "The refund gateway is not configured",
          });
        }
        const Razorpay = (await import("razorpay")).default;
        const rzp = new Razorpay({ key_id: keyId, key_secret: keySecret });
        const receipt = `admin-${createHash("sha256").update(`${paymentId}:${priorRefundedPaise}:${refundPaise}`).digest("hex").slice(0, 32)}`;
        const { items = [] } = await rzp.payments.fetchMultipleRefund(
          payment.gateway_payment_id,
          { count: 100 },
        );
        const existingRefund = items.find((item) => item.receipt === receipt);
        if (
          !existingRefund &&
          items.some((item) => item.status === "pending")
        ) {
          return res.status(409).json({
            success: false,
            message: "A refund is already pending for this payment",
          });
        }
        const refund =
          existingRefund ??
          (await rzp.payments.refund(payment.gateway_payment_id, {
            amount: refundPaise,
            receipt,
            notes: { reason: "admin_refund" },
          }));
        if (refund?.status === "pending" && refund.id) {
          return res.status(202).json({
            success: false,
            pending: true,
            message: "Razorpay is processing the refund",
            refundId: refund.id,
          });
        }
        if (
          refund?.status !== "processed" ||
          !refund.id ||
          Number(refund.amount) !== refundPaise
        ) {
          return res.status(502).json({
            success: false,
            message: "Razorpay did not confirm a completed refund",
          });
        }
        razorpayRefundId = refund.id;
      } catch (rzpErr) {
        logger.warn(
          { paymentId, gatewayStatus: rzpErr?.statusCode },
          "Razorpay refund could not be confirmed",
        );
        return res.status(502).json({
          success: false,
          message: "Razorpay did not confirm a completed refund",
        });
      }
    }

    // HIGH admin refund: SINGLE withTransaction covering payments +
    // transactions + users (Razorpay call above stays outside before BEGIN).
    let updated = null;
    let revokedUserPro = false;
    try {
      updated = await dbHelpers.withTransaction(async (client) => {
        if (payment.gateway_payment_id) {
          await client.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
            [`refund:payment:${payment.gateway_payment_id}`],
          );
        }
        const current = await client.query(
          "SELECT * FROM payments WHERE id = $1 FOR UPDATE",
          [paymentId],
        );
        const latest = current.rows[0];
        if (!latest) throw new Error("Payment no longer exists");
        if (latest.status === "refunded") return latest;
        const latestRefund = latest.metadata?.refund ?? {};
        const refundIds = new Set(
          [
            ...(Array.isArray(latestRefund.refundIds)
              ? latestRefund.refundIds
              : []),
            latestRefund.refundId ?? latestRefund.razorpayRefundId,
          ].filter(Boolean),
        );
        if (razorpayRefundId && refundIds.has(razorpayRefundId)) return latest;
        if (razorpayRefundId) refundIds.add(razorpayRefundId);
        const latestRefundedPaise = Math.round(
          Number(latestRefund.totalRefunded ?? latestRefund.refundAmount ?? 0) *
            100,
        );
        const totalRefundedPaise = Math.min(
          capturedPaise,
          latestRefundedPaise + refundPaise,
        );
        const totalRefunded = totalRefundedPaise / 100;
        const isFullRefund = totalRefundedPaise === capturedPaise;
        const payRes = await client.query(
          `UPDATE payments
           SET status = $4,
               refunded_at = NOW(),
               refunded_by = $2,
               metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb
         WHERE id = $1
         RETURNING *`,
          [
            paymentId,
            req.user.id,
            JSON.stringify({
              refund: {
                razorpayRefundId,
                refundAmount: refundAmountRupees,
                totalRefunded,
                refundIds: [...refundIds],
                isPartial: !isFullRefund,
                refundedAt: new Date().toISOString(),
                source: "admin",
              },
            }),
            isFullRefund ? "refunded" : "partially_refunded",
          ],
        );

        // Sync transactions ledger (same txn).
        if (payment.gateway_payment_id) {
          const {
            rows: [tx],
          } = await client.query(
            `SELECT id FROM transactions
             WHERE payment_id = $1 OR ($2::text IS NOT NULL AND order_id = $2)
             ORDER BY (payment_id = $1) DESC NULLS LAST, id LIMIT 1`,
            [payment.gateway_payment_id, payment.metadata?.orderId ?? null],
          );
          if (tx) {
            const saved = await dbHelpers.updateById(
              "transactions",
              tx.id || tx._id,
              {
                status: isFullRefund ? "refunded" : "partially_refunded",
                refundId: razorpayRefundId,
                refundAmount: totalRefunded,
                updatedAt: new Date().toISOString(),
              },
              client,
            );
            if (!saved)
              throw new Error("Refund transaction ledger update failed");
          }
        }
        if (payment.user_id && isFullRefund) {
          // Only revoke if no other active successful payment remains.
          // Partial refunds keep Pro (note stored in metadata above).
          const otherSuccess = await client.query(
            `SELECT 1 FROM payments WHERE user_id=$1 AND status IN ('success','partially_refunded') AND id != $2 LIMIT 1`,
            [payment.user_id, paymentId],
          );
          if (otherSuccess.rows.length === 0) {
            const saved = await dbHelpers.updateById(
              "users",
              payment.user_id,
              { isProUser: false, proExpiry: null, pass_type: null },
              client,
            );
            if (!saved) throw new Error("Refund entitlement update failed");
            revokedUserPro = true;
          }
        }
        return payRes.rows[0];
      });
    } catch (syncErr) {
      logger.error("[Refund] ledger sync failed:", syncErr.message);
      return res
        .status(500)
        .json({ success: false, message: "Refund ledger sync failed" });
    }

    if (revokedUserPro && payment.user_id) {
      await invalidateUserCache(payment.user_id);
    }

    try {
      await dbHelpers.insertOne("audit_logs", {
        action: "refund",
        resource: "payments",
        entity_type: "payments",
        resourceId: paymentId,
        adminId: req.user.id,
        adminEmail: req.user.email,
        adminName: req.user.name,
        ipAddress: getClientIp(req),
        userAgent: req.headers["user-agent"],
        details: {
          paymentId,
          userId: payment.user_id,
          amount: parseFloat(payment.amount) || 0,
          currency: payment.currency,
          gateway: payment.gateway,
          gatewayPaymentId: payment.gateway_payment_id,
          previousStatus: payment.status,
          newStatus: updated.status,
        },
        status: "success",
        requestMethod: req.method,
        requestPath: req.originalUrl,
        timestamp: new Date().toISOString(),
      });
    } catch (auditError) {
      logger.error("Audit log insert failed:", auditError);
    }

    Promise.allSettled([invalidateResponseCache("admin-payment-stats")]).catch(
      () => {},
    );

    res.json({ success: true, data: updated });
  }),
);

// GET /admin/payments/webhooks — list recent webhook events
router.get(
  "/webhooks",
  asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 50, 1), 200);
    const eventFilter = req.query.event?.trim();
    try {
      // Prefer raw SQL for ordering/pagination + event filter
      if (eventFilter) {
        const result = await pool.query(
          `SELECT id, gateway, event, gateway_payment_id, order_id, status, payload, headers, signature_valid, error, created_at
           FROM webhook_events WHERE event = $1 ORDER BY created_at DESC LIMIT $2`,
          [eventFilter, limit],
        );
        return res.json({
          success: true,
          count: result.rows.length,
          data: result.rows,
        });
      }
      const result = await pool.query(
        `SELECT id, gateway, event, gateway_payment_id, order_id, status, payload, headers, signature_valid, error, created_at
         FROM webhook_events ORDER BY created_at DESC LIMIT $1`,
        [limit],
      );
      return res.json({
        success: true,
        count: result.rows.length,
        data: result.rows,
      });
    } catch {
      // Fallback for fresh DB / unit tests where table not yet migrated
      try {
        await pool.query(
          `CREATE TABLE IF NOT EXISTS webhook_events (
            id SERIAL PRIMARY KEY,
            gateway VARCHAR(50) NOT NULL DEFAULT 'razorpay',
            event VARCHAR(100) NOT NULL,
            gateway_payment_id VARCHAR(255),
            order_id VARCHAR(255),
            status VARCHAR(50) NOT NULL DEFAULT 'received',
            payload JSONB NOT NULL DEFAULT '{}'::jsonb,
            headers JSONB NOT NULL DEFAULT '{}'::jsonb,
            signature_valid BOOLEAN NOT NULL DEFAULT true,
            error TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )`,
        );
        const retry = await pool.query(
          `SELECT id, gateway, event, gateway_payment_id, order_id, status, payload, headers, signature_valid, error, created_at
           FROM webhook_events ORDER BY created_at DESC LIMIT $1`,
          [limit],
        );
        return res.json({
          success: true,
          count: retry.rows.length,
          data: retry.rows,
        });
      } catch (e) {
        logger.warn("webhook_events table unavailable:", e.message);
        return res.json({ success: true, count: 0, data: [] });
      }
    }
  }),
);

export default router;
