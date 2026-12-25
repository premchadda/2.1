import express from "express";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { pool } from "../../infrastructure/database/postgres-helpers.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { redactSensitiveValues } from "../../middleware/audit.middleware.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// PII guard for list endpoints: mask emails (detail-by-id keeps full email with admin audit)
const maskEmail = () => "***@***";

// Apply authentication and admin authorization to all routes
router.use(protect);
router.use(admin);

/**
 * GET /api/admin/audit-logs
 * Get paginated audit logs with filtering and search.
 * Query params: page, limit, action, tableName, entity_type, entity_id, user_id, date_from, date_to, search
 *
 * Response shape expected by AuditTrailManager.jsx:
 *   { success, data: [...logs], pagination: { page, limit, total, totalPages } }
 */
router.get("/", responseCache("admin-audit-logs", 15), async (req, res) => {
  try {
    const {
      page = 1,
      limit = 50,
      action,
      entity_type,
      entity_id,
      tableName, // frontend sends this; treated as alias for entity_type
      user_id,
      date_from,
      date_to,
      search,
    } = req.query;

    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(200, Math.max(1, parseInt(limit)));
    const offset = (pageNum - 1) * limitNum;

    const conditions = [];
    const params = [];
    let paramIndex = 1;

    if (action) {
      conditions.push(`al.action = $${paramIndex++}`);
      params.push(action);
    }

    // Accept both 'tableName' (frontend) and 'entity_type' (canonical)
    const entityTypeFilter = entity_type || tableName;
    if (entityTypeFilter) {
      conditions.push(`al.entity_type = $${paramIndex++}`);
      params.push(entityTypeFilter);
    }

    if (entity_id !== undefined) {
      if (
        typeof entity_id !== "string" ||
        !entity_id.trim() ||
        entity_id.length > 255
      ) {
        return res.status(400).json({
          success: false,
          error:
            "entity_id must be a non-empty identifier up to 255 characters",
        });
      }

      // Explicit entity IDs take precedence. Generic request audits store the
      // resource ID instead, including older records that omit entity_id.
      const recordId = `$${paramIndex++}`;
      conditions.push(
        `(al.entity_id::text = ${recordId} OR (al.entity_id IS NULL AND al.resource_id = ${recordId}))`,
      );
      params.push(entity_id.trim());
    }

    if (user_id) {
      conditions.push(`al.user_id = $${paramIndex++}`);
      params.push(user_id);
    }

    if (date_from) {
      conditions.push(`al.created_at >= $${paramIndex++}`);
      params.push(date_from);
    }

    if (date_to) {
      conditions.push(`al.created_at <= $${paramIndex++}`);
      params.push(date_to);
    }

    if (search) {
      conditions.push(
        `(al.action        ILIKE $${paramIndex}
          OR al.entity_type  ILIKE $${paramIndex}
          OR COALESCE(al.resource, '') ILIKE $${paramIndex}
          OR COALESCE(al.description, '') ILIKE $${paramIndex}
          OR COALESCE(al.request_path, '') ILIKE $${paramIndex}
          OR COALESCE(u.name,  '') ILIKE $${paramIndex}
          OR COALESCE(u.email, '') ILIKE $${paramIndex})`,
      );
      params.push(`%${search}%`);
      paramIndex++;
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    let client;
    try {
      client = await pool.connect();
      // Count needs the users JOIN too (search can filter by user name/email)
      const countQuery = `
        SELECT COUNT(*) FROM audit_logs al
        LEFT JOIN users u ON al.user_id = u.id
        ${whereClause}
      `;
      const { rows: countRows } = await client.query(countQuery, params);
      const total = parseInt(countRows[0].count);

      const logsQuery = `
        SELECT
          al.id,
          al.user_id,
          al.action,
          al.entity_type                   AS table_name,
          al.entity_id                     AS record_id,
          al.resource,
          al.resource_id,
          al.old_values                    AS old_data,
          al.new_values                    AS new_data,
          al.description,
          al.ip_address,
          al.user_agent,
          al.status,
          al.request_method,
          al.request_path,
          al.response_status_code,
          al.details,
          al.created_at                    AS timestamp,
          COALESCE(u.name,  al.admin_name)  AS user_name,
          COALESCE(u.email, al.admin_email) AS user_email
        FROM audit_logs al
        LEFT JOIN users u ON al.user_id = u.id
        ${whereClause}
        ORDER BY al.created_at DESC
        LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
      `;

      const { rows } = await client.query(logsQuery, [
        ...params,
        limitNum,
        offset,
      ]);

      // PII: mask user_email on list endpoint and deep-redact secrets in data
      const maskedRows = rows.map((row) => ({
        ...row,
        user_email: row.user_email ? maskEmail() : row.user_email,
        old_data: row.old_data
          ? redactSensitiveValues(row.old_data)
          : row.old_data,
        new_data: row.new_data
          ? redactSensitiveValues(row.new_data)
          : row.new_data,
        details: row.details ? redactSensitiveValues(row.details) : row.details,
      }));

      res.json({
        success: true,
        data: maskedRows,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          totalPages: Math.ceil(total / limitNum),
        },
      });
    } finally {
      client?.release();
    }
  } catch (error) {
    logger.error("Get audit logs error:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch audit logs",
      details:
        process.env.NODE_ENV === "development"
          ? error.message
          : "An error occurred",
    });
  }
});

/**
 * GET /api/admin/audit-logs/stats
 * Audit statistics for the given time range.
 * Query params: range (7d|30d|90d)
 *
 * Response shape expected by AuditTrailManager.jsx:
 *   { success, data: { actions: [...], tables: [...], summary: {...} } }
 */
router.get(
  "/stats",
  responseCache("admin-audit-stats", 60),
  async (req, res) => {
    try {
      const { range = "30d" } = req.query;
      const days = Math.min(365, Math.max(1, parseInt(range.replace("d", ""))));

      let client;
      try {
        client = await pool.connect();
        // FIX CRIT-04: Use parameterized interval instead of string interpolation
        const totalResult = await client.query(
          `SELECT COUNT(*) AS total FROM audit_logs WHERE created_at >= NOW() - make_interval(days => $1)`,
          [days],
        );
        const total = parseInt(totalResult.rows[0].total);

        // Actions breakdown — returned as 'actions' to match frontend
        const { rows: byAction } = await client.query(
          `
        SELECT
          action,
          COUNT(*)::int               AS count,
          COUNT(DISTINCT user_id)::int AS unique_users
        FROM audit_logs
        WHERE created_at >= NOW() - make_interval(days => $1)
        GROUP BY action
        ORDER BY count DESC
        LIMIT 20
      `,
          [days],
        );

        // Entity-type breakdown — returned as 'tables', with 'table_name' alias for frontend dropdown
        const { rows: byEntity } = await client.query(
          `
        SELECT
          COALESCE(entity_type, resource, 'unknown') AS table_name,
          COUNT(*)::int                               AS count,
          COUNT(DISTINCT user_id)::int                AS unique_users
        FROM audit_logs
        WHERE created_at >= NOW() - make_interval(days => $1)
        GROUP BY COALESCE(entity_type, resource, 'unknown')
        ORDER BY count DESC
        LIMIT 20
      `,
          [days],
        );

        // Top active users
        const { rows: byUser } = await client.query(
          `
        SELECT
          u.id,
          u.name,
          u.email,
          COUNT(*)::int               AS action_count,
          MAX(al.created_at)          AS last_action
        FROM audit_logs al
        JOIN users u ON al.user_id = u.id
        WHERE al.created_at >= NOW() - make_interval(days => $1)
        GROUP BY u.id, u.name, u.email
        ORDER BY action_count DESC
        LIMIT 10
      `,
          [days],
        );

        // Daily trend
        const { rows: dailyTrend } = await client.query(
          `
        SELECT
          DATE(created_at)            AS date,
          COUNT(*)::int               AS count,
          COUNT(DISTINCT user_id)::int AS unique_users
        FROM audit_logs
        WHERE created_at >= NOW() - make_interval(days => $1)
        GROUP BY DATE(created_at)
        ORDER BY date ASC
      `,
          [days],
        );

        // PII: mask emails on stats top-users list (detail-by-id keeps full email)
        const maskedByUser = byUser.map((u) => ({
          ...u,
          email: u.email ? maskEmail() : u.email,
        }));

        res.json({
          success: true,
          data: {
            actions: byAction, // frontend: stats.actions
            tables: byEntity, // frontend: stats.tables
            summary: {
              total_logs: total,
              period_days: days,
              avg_per_day: days > 0 ? (total / days).toFixed(2) : "0.00",
            },
            by_user: maskedByUser,
            daily_trend: dailyTrend,
          },
        });
      } finally {
        client?.release();
      }
    } catch (error) {
      logger.error("Get audit stats error:", error);
      res.status(500).json({
        success: false,
        error: "Failed to fetch audit statistics",
        details:
          process.env.NODE_ENV === "development"
            ? error.message
            : "An error occurred",
      });
    }
  },
);

/**
 * GET /api/admin/audit-logs/:id
 * Single audit log entry detail.
 * NOTE: detail route keeps full user_email (admin audit trail); lists mask.
 */
router.get("/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT
         al.*,
         al.entity_type                   AS table_name,
         al.entity_id                     AS record_id,
         al.old_values                    AS old_data,
         al.new_values                    AS new_data,
         al.created_at                    AS timestamp,
         COALESCE(u.name,  al.admin_name)  AS user_name,
         COALESCE(u.email, al.admin_email) AS user_email,
         u.phone                          AS user_phone
       FROM audit_logs al
       LEFT JOIN users u ON al.user_id = u.id
       WHERE al.id = $1`,
      [id],
    );

    if (rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, error: "Audit log entry not found" });
    }

    const row = rows[0];
    const safeRow = {
      ...row,
      user_phone: row.user_phone ? "***" : null,
      old_data: row.old_data
        ? redactSensitiveValues(row.old_data)
        : row.old_data,
      new_data: row.new_data
        ? redactSensitiveValues(row.new_data)
        : row.new_data,
      details: row.details ? redactSensitiveValues(row.details) : row.details,
    };

    res.json({ success: true, data: safeRow });
  } catch (error) {
    logger.error("Get audit log detail error:", error);
    res.status(500).json({
      success: false,
      error: "Failed to fetch audit log detail",
      details:
        process.env.NODE_ENV === "development"
          ? error.message
          : "An error occurred",
    });
  }
});

/**
 * DELETE /api/admin/audit-logs
 * Purge old audit logs.
 * Query params: older_than (days, default 365), limit (max rows, default 10000)
 */
router.delete("/", admin, async (req, res) => {
  const { older_than = 365, limit = 10000 } = req.query;
  const days = Math.max(30, parseInt(older_than)); // safety: never delete < 30 days
  const maxRows = Math.min(50000, parseInt(limit));

  try {
    // FIX CRIT-04: Use parameterized queries instead of string interpolation
    const { rows } = await pool.query(
      `DELETE FROM audit_logs
       WHERE ctid IN (
         SELECT ctid FROM audit_logs
         WHERE created_at < NOW() - make_interval(days => $1)
         LIMIT $2
       )
       RETURNING id`,
      [days, maxRows],
    );

    Promise.allSettled([
      invalidateResponseCache("admin-audit-logs"),
      invalidateResponseCache("admin-audit-stats"),
    ]).catch(() => {});

    res.json({
      success: true,
      data: { deleted_count: rows.length, older_than_days: days },
      message: `Deleted ${rows.length} audit log entries older than ${days} days`,
    });
  } catch (error) {
    logger.error("Purge audit logs error:", error);
    res.status(500).json({
      success: false,
      error: "Failed to purge audit logs",
      details:
        process.env.NODE_ENV === "development"
          ? error.message
          : "An error occurred",
    });
  }
});

export default router;
