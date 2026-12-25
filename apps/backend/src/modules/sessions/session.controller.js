/**
 * Session Controller — Modular session management (V2.2 structure)
 * Merged with V2.1's SessionCaptureService for WebSocket events + IP geolocation.
 *
 * This controller provides REST endpoints for both user-facing and admin session management.
 * Actual session creation/invalidation is delegated to SessionCaptureService (which handles
 * WebSocket events, IP geolocation, and audit logging).
 */
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { findEntityByIdentifier } from "../../shared/utils/identifier-utils.js";
import {
  captureSession,
  invalidateSession,
  getUserSessions,
  parseUserAgent as parseUA,
} from "../../services/SessionCaptureService.js";
import { logAuditEvent } from "../../middleware/audit.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { getClientIp } from "../../shared/utils/clientIp.js";
import logger from "../../infrastructure/logger/logger.js";

// getClientIp is imported from ../../shared/utils/clientIp.js

// ─── User-Agent Parser ────────────────────────────────────────────────────────
// Delegates to canonical implementation in SessionCaptureService to avoid drift.
// Keeps legacy {browser, os, type} shape for backward compat (type = Desktop/Mobile/Tablet).
export const parseUserAgent = (ua = "") => {
  const { device, browser, os } = parseUA(ua);
  const typeMap = { desktop: "Desktop", mobile: "Mobile", tablet: "Tablet" };
  return { browser, os, type: typeMap[device] || "Desktop", device, raw: ua };
};

// ─── Auto-Schema Ensure ───────────────────────────────────────────────────────
// Run at module load — creates or migrates the user_sessions table
const ensureUserSessionsTable = async () => {
  if (process.env.NODE_ENV === "test") return;
  try {
    // Under restricted runtime roles (DATABASE_APP_URL), skip DDL when the
    // table and latest columns are already provisioned by migrations.
    const existing = await pool
      .query(
        `SELECT
           to_regclass('public.user_sessions') IS NOT NULL AS table_exists,
           EXISTS (
             SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'refresh_token_hash'
           ) AS has_hash_col`,
      )
      .catch(() => null);
    if (
      existing?.rows?.[0]?.table_exists &&
      existing?.rows?.[0]?.has_hash_col
    ) {
      logger.info("[Sessions] user_sessions table ready ✓");
      return;
    }

    // Note: id is VARCHAR not SERIAL — captureSession generates explicit
    // string ids like 'sess_<timestamp>_<random>'. If the table already
    // exists with SERIAL id, migrate it to VARCHAR.
    // Check if the table exists with SERIAL (integer) id and alter it to VARCHAR
    try {
      const idColCheck = await pool.query(`
        SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'user_sessions' AND column_name = 'id'
      `);
      if (
        idColCheck?.rows?.length > 0 &&
        (idColCheck.rows[0].data_type === "integer" ||
          idColCheck.rows[0].data_type === "bigint")
      ) {
        logger.info(
          "[Sessions] Migrating user_sessions.id from SERIAL to VARCHAR",
        );
        await pool.query(
          `ALTER TABLE user_sessions ALTER COLUMN id TYPE VARCHAR(255)`,
        );
        // Drop the default sequence after changing type
        await pool.query(
          `ALTER TABLE user_sessions ALTER COLUMN id DROP DEFAULT`,
        );
      }
    } catch {
      /* table may not exist yet, ignore */
    }

    await pool.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        id          VARCHAR(255) PRIMARY KEY,
        session_id  VARCHAR(255) UNIQUE,
        user_id     VARCHAR(255) NOT NULL,
        device_info JSONB        DEFAULT '{}',
        device_type VARCHAR(50)  DEFAULT 'desktop',
        browser     VARCHAR(100) DEFAULT 'unknown',
        os          VARCHAR(100) DEFAULT 'unknown',
        ip_address  VARCHAR(100) DEFAULT 'unknown',
        user_agent  TEXT         DEFAULT '',
        country     VARCHAR(100),
        country_code VARCHAR(10),
        city        VARCHAR(100),
        region      VARCHAR(100),
        session_type VARCHAR(50) DEFAULT 'web',
        refresh_token_hash      VARCHAR(64),
        prev_refresh_token_hash VARCHAR(64),
        rotated_at  TIMESTAMP,
        created_at  TIMESTAMP    DEFAULT NOW(),
        expires_at  TIMESTAMP,
        last_active TIMESTAMP    DEFAULT NOW(),
        is_active   BOOLEAN      DEFAULT true
      )
    `);

    // Detect if old camelCase columns exist and rename
    const colCheck = await pool.query(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'user_sessions'
    `);
    const cols = colCheck?.rows ? colCheck.rows.map((r) => r.column_name) : [];

    if (cols.includes("userId")) {
      logger.info(
        "[Sessions] Migrating user_sessions columns from camelCase → snake_case",
      );
      const renames = [
        ['"userId"', "user_id"],
        ['"deviceInfo"', "device_info"],
        ['"ipAddress"', "ip_address"],
        ['"userAgent"', "user_agent"],
        ['"createdAt"', "created_at"],
        ['"expiresAt"', "expires_at"],
        ['"isActive"', "is_active"],
        ['"deletedAt"', "deleted_at"],
        ['"deletedBy"', "deleted_by"],
      ];
      for (const [from, to] of renames) {
        if (cols.includes(from.replace(/"/g, ""))) {
          try {
            await pool.query(
              `ALTER TABLE user_sessions RENAME COLUMN ${from} TO ${to}`,
            );
          } catch {
            /* column may already be renamed */
          }
        }
      }
    }

    // Add missing columns (idempotent)
    const addCols = [
      ["session_id", "VARCHAR(255) UNIQUE"],
      ["last_active", "TIMESTAMP DEFAULT NOW()"],
      ["is_active", "BOOLEAN DEFAULT true"],
      ["device_info", "JSONB DEFAULT '{}'"],
      ["device_type", "VARCHAR(50) DEFAULT 'desktop'"],
      ["browser", "VARCHAR(100) DEFAULT 'unknown'"],
      ["os", "VARCHAR(100) DEFAULT 'unknown'"],
      ["ip_address", "VARCHAR(100) DEFAULT 'unknown'"],
      ["user_agent", "TEXT DEFAULT ''"],
      ["expires_at", "TIMESTAMP"],
      ["country", "VARCHAR(100)"],
      ["country_code", "VARCHAR(10)"],
      ["city", "VARCHAR(100)"],
      ["region", "VARCHAR(100)"],
      ["session_type", "VARCHAR(50) DEFAULT 'web'"],
      ["refresh_token_hash", "VARCHAR(64)"],
      ["prev_refresh_token_hash", "VARCHAR(64)"],
      ["rotated_at", "TIMESTAMP"],
      ["last_activity", "TIMESTAMP"],
    ];
    for (const [col, def] of addCols) {
      try {
        await pool.query(
          `ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS ${col} ${def}`,
        );
      } catch {
        /* already exists */
      }
    }

    // Indexes
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_us_user_id   ON user_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_us_active     ON user_sessions(is_active, expires_at);
      CREATE INDEX IF NOT EXISTS idx_us_created    ON user_sessions(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_us_session_id ON user_sessions(session_id);
    `);

    // Unique partial index to serialize device fingerprint and prevent TOCTOU duplicates.
    // Fingerprint = (user_id, device_type, browser, os, session_type) lowercased, active only.
    // Use COALESCE to match captureSession's lower(COALESCE(...)) fingerprint and to treat null as ''.
    try {
      // 1. Deactivate older duplicate active sessions for the same fingerprint, keeping only the latest active one
      await pool.query(`
        WITH ranked_sessions AS (
          SELECT id,
                 ROW_NUMBER() OVER (
                   PARTITION BY user_id, lower(COALESCE(device_type,'')), lower(COALESCE(browser,'')), lower(COALESCE(os,'')), lower(COALESCE(session_type,''))
                   ORDER BY last_activity DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
                 ) as rn
          FROM user_sessions
          WHERE is_active = true
        )
        UPDATE user_sessions
        SET is_active = false
        WHERE id IN (
          SELECT id FROM ranked_sessions WHERE rn > 1
        );
      `);

      // 2. Create the unique partial index
      await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS ux_user_sessions_active_fingerprint
          ON user_sessions (user_id, lower(COALESCE(device_type,'')), lower(COALESCE(browser,'')), lower(COALESCE(os,'')), lower(COALESCE(session_type,'')))
          WHERE is_active = true
      `);
    } catch (uxErr) {
      logger.warn(
        "[Sessions] ux_user_sessions_active_fingerprint not created:",
        uxErr.message,
      );
    }

    // Normalize legacy capitalized device_type values to lowercase for consistent stats
    try {
      await pool.query(`
        UPDATE user_sessions
           SET device_type = lower(device_type)
         WHERE device_type IN ('Desktop','Mobile','Tablet')
      `);
    } catch {
      // intentionally empty - legacy data normalization is best-effort
    }

    // Note: id column is VARCHAR (created by dbHelpers), not SERIAL.
    // captureSession generates explicit string ids like 'sess_<timestamp>_<random>'.

    logger.info("[Sessions] user_sessions table ready ✓");
  } catch (err) {
    logger.error("[Sessions] ensureUserSessionsTable failed:", err.message);
  }
};

// Run at startup
ensureUserSessionsTable();

// ─── Session Controller ───────────────────────────────────────────────────────
const sessionController = {
  // GET /api/sessions — current user's own sessions
  getMySessions: async (req, res) => {
    try {
      const userId = String(req.user.id);
      const sessions = await getUserSessions(userId);
      // Map to the frontend-expected shape
      const mapped = sessions.map((s) => ({
        id: s.session_id || s.id,
        deviceInfo: s.device_info || {
          browser: s.browser,
          os: s.os,
          type: s.device_type,
        },
        browser: s.browser,
        os: s.os,
        type: s.device_type,
        ipAddress: s.ip_address,
        ip: s.ip_address,
        userAgent: s.user_agent,
        createdAt: s.created_at,
        expiresAt: s.expires_at,
        lastActive: s.last_active,
        isActive: s.is_active,
        country: s.country,
        city: s.city,
      }));
      res.json({ success: true, data: mapped });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },

  // DELETE /api/sessions/:sessionId — revoke own session
  revokeSession: async (req, res) => {
    try {
      const { sessionId } = req.params;
      const userId = String(req.user.id);
      const check = await pool.query(
        `SELECT user_id, session_id, id FROM user_sessions
         WHERE (session_id = $1 OR id::text = $1) AND is_active = true
         ORDER BY CASE WHEN session_id = $1 THEN 0 ELSE 1 END LIMIT 1`,
        [sessionId],
      );
      if (!check.rows.length) {
        return res
          .status(404)
          .json({ success: false, message: "Session not found" });
      }
      if (
        String(check.rows[0].user_id) !== userId &&
        req.user.role !== "admin"
      ) {
        return res
          .status(403)
          .json({ success: false, message: "Not authorized" });
      }
      // Delegate to SessionCaptureService (handles WebSocket events)
      const revoked = await invalidateSession(
        check.rows[0].session_id || check.rows[0].id,
        userId,
        { expectedUserId: req.user.role === "admin" ? null : userId },
      );
      if (!revoked) return res.status(404).json({ success: false, message: "Active session not found" });
      logAuditEvent({
        action: "session_revoked",
        resource: "auth",
        entityType: "session",
        entityId: sessionId,
        adminId: userId,
        ipAddress: getClientIp(req),
        userAgent: req.headers["user-agent"] || "unknown",
        status: "success",
        requestMethod: req.method,
        requestPath: req.originalUrl,
        details: { targetUserId: check.rows[0].user_id, by: req.user.role },
      });
      res.json({ success: true, message: "Session revoked" });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },

  // DELETE /api/sessions — revoke all my sessions except current
  revokeAllSessions: async (req, res) => {
    try {
      const userId = String(req.user.id);
      const currentSessionId =
        req.user?.sessionId || req.headers["x-session-id"] || null;

      // Find sessions to revoke
      // IMPORTANT: Never revoke the current session. If currentSessionId is provided,
      // exclude matches on both session_id and id. If currentSessionId is missing,
      // identify the latest active session (current) and keep it.
      let sessionsToRevoke;
      if (currentSessionId) {
        sessionsToRevoke = await pool.query(
          `SELECT COALESCE(session_id, id) AS session_id FROM user_sessions
           WHERE user_id = $1 AND is_active = true
             AND COALESCE(session_id, '') != $2 AND id::text != $2`,
          [userId, currentSessionId],
        );
      } else {
        // Fallback: keep the most recently active session as current, revoke older ones
        const allActive = await pool.query(
          `SELECT COALESCE(session_id, id) AS session_id FROM user_sessions
           WHERE user_id = $1 AND is_active = true
           ORDER BY last_active DESC, created_at DESC`,
          [userId],
        );
        // Exclude the most recent active session (index 0)
        sessionsToRevoke = {
          rows: allActive.rows.slice(1),
        };
      }

      let revokedCount = 0;
      for (const row of sessionsToRevoke.rows) {
        if (await invalidateSession(row.session_id, userId, { expectedUserId: userId })) {
          revokedCount++;
        }
      }

      logAuditEvent({
        action: "session_revoked_all",
        resource: "auth",
        entityType: "session",
        adminId: userId,
        ipAddress: getClientIp(req),
        userAgent: req.headers["user-agent"] || "unknown",
        status: "success",
        requestMethod: req.method,
        requestPath: req.originalUrl,
        details: {
          revoked: revokedCount,
          keptCurrent: Boolean(currentSessionId),
        },
      });

      res.json({
        success: true,
        message: `Revoked ${revokedCount} session(s)`,
        data: { revokedCount },
      });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },

  // ADMIN: GET /api/admin/sessions — all active sessions across all users
  getAllSessions: async (req, res) => {
    try {
      const { page = 1, limit = 50, userId, search } = req.query;
      const offset = (parseInt(page) - 1) * parseInt(limit);

      const buildWhere = () => {
        const params = [];
        let where = `s.is_active = true`;
        if (userId) {
          params.push(parseInt(userId));
          where += ` AND s.user_id = $${params.length}`;
        }
        if (search) {
          params.push(`%${search}%`, `%${search}%`);
          where += ` AND (u.name ILIKE $${params.length - 1} OR u.email ILIKE $${params.length})`;
        }
        return { where, params };
      };

      const { where, params: baseParams } = buildWhere();

      const dataParams = [...baseParams, parseInt(limit), offset];
      const limitN = `$${dataParams.length - 1}`;
      const offsetN = `$${dataParams.length}`;
      const result = await pool.query(
        `
        SELECT
          s.id,
          s.session_id     AS "sessionId",
          s.user_id        AS "userId",
          s.device_type    AS "device_type",
          s.browser,
          s.os,
          s.device_info    AS "deviceInfo",
          s.ip_address     AS "ipAddress",
          s.user_agent     AS "userAgent",
          s.country,
          s.country_code   AS "countryCode",
          s.city,
          s.created_at     AS "createdAt",
          s.expires_at     AS "expiresAt",
          s.last_active    AS "lastActive",
          u.name           AS "userName",
          u.email          AS "userEmail",
          u.role           AS "userRole"
        FROM user_sessions s
        LEFT JOIN users u ON s.user_id = u.id
        WHERE ${where}
        ORDER BY s.last_active DESC NULLS LAST
        LIMIT ${limitN}::int OFFSET ${offsetN}::int
      `,
        dataParams,
      );

      const countResult = await pool.query(
        `SELECT COUNT(*) FROM user_sessions s
        LEFT JOIN users u ON s.user_id = u.id
         WHERE ${where}`,
        baseParams,
      );

      res.json({
        success: true,
        data: { sessions: result.rows },
        pagination: {
          page: parseInt(page),
          limit: parseInt(limit),
          total: parseInt(countResult.rows[0]?.count || 0),
        },
      });
    } catch (error) {
      logger.error("[Sessions] getAllSessions error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },

  // ADMIN: GET /api/admin/sessions/stats
  getSessionStats: async (req, res) => {
    try {
      const result = await pool.query(`
        SELECT
          COUNT(*)::int                                                        AS "totalSessions",
          COUNT(DISTINCT user_id)::int                                         AS "uniqueUsers",
          COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::int AS "last24h",
          COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '7 days')::int   AS "last7days",
          COUNT(*) FILTER (WHERE device_type = 'mobile')::int                    AS "mobileCount",
          COUNT(*) FILTER (WHERE device_type = 'desktop')::int                   AS "desktopCount"
        FROM user_sessions
        WHERE is_active = true
      `);
      res.json({ success: true, data: result.rows[0] });
    } catch (error) {
      logger.error("[Sessions] getSessionStats error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },

  // ADMIN: DELETE /api/admin/sessions/:sessionId — force-revoke any session
  revokeAnySession: async (req, res) => {
    try {
      const { sessionId } = req.params;
      // Use SessionCaptureService for WebSocket notifications
      const revoked = await invalidateSession(sessionId, String(req.user.id));
      if (!revoked) return res.status(404).json({ success: false, message: "Active session not found" });
      res.json({ success: true, message: "Session revoked" });
    } catch (error) {
      logger.error("[Sessions] revokeAnySession error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },

  // ADMIN: DELETE /api/admin/users/:userId/sessions — revoke all sessions for a user
  revokeUserSessions: async (req, res) => {
    try {
      const { userId } = req.params;
      let internalUserId = parseInt(userId, 10);
      if (isNaN(internalUserId)) {
        const user = await findEntityByIdentifier(dbHelpers, "users", userId);
        internalUserId = user ? user.id || user._id : null;
      }
      if (!internalUserId) {
        return res
          .status(404)
          .json({ success: false, message: "User not found" });
      }

      // Get all active sessions for this user
      const sessions = await pool.query(
        `SELECT COALESCE(session_id, id) AS session_id FROM user_sessions WHERE user_id = $1 AND is_active = true`,
        [internalUserId],
      );
      // Invalidate each (triggers WebSocket events per session)
      let revoked = 0;
      for (const row of sessions.rows) {
        if (await invalidateSession(row.session_id, String(req.user.id), { expectedUserId: internalUserId })) {
          revoked++;
        }
      }
      res.json({ success: true, message: `Revoked ${revoked} session(s)` });
    } catch (error) {
      logger.error("[Sessions] revokeUserSessions error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },

  // ADMIN: GET /api/admin/users/:userId/sessions — get sessions for specific user
  getUserSessionsById: async (req, res) => {
    try {
      const { userId } = req.params;
      let internalUserId = parseInt(userId, 10);
      if (isNaN(internalUserId)) {
        const user = await findEntityByIdentifier(dbHelpers, "users", userId);
        internalUserId = user ? user.id || user._id : null;
      }
      if (!internalUserId) {
        return res
          .status(404)
          .json({ success: false, message: "User not found" });
      }

      const sessions = await getUserSessions(internalUserId);
      const mapped = sessions.map((s) => ({
        id: s.session_id || s.id,
        browser: s.browser,
        os: s.os,
        type: s.device_type,
        ip: s.ip_address,
        lastActive: s.last_active,
        createdAt: s.created_at,
        isActive: s.is_active,
        country: s.country,
        countryCode: s.country_code,
        city: s.city,
      }));
      res.json({ success: true, data: mapped });
    } catch (error) {
      logger.error("[Sessions] getUserSessionsById error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },

  // PUT /api/admin/users/:userId/session-limit — update session limit for a user
  updateSessionLimit: async (req, res) => {
    try {
      const { userId } = req.params;
      let internalUserId = parseInt(userId, 10);
      if (isNaN(internalUserId)) {
        const user = await findEntityByIdentifier(dbHelpers, "users", userId);
        internalUserId = user ? user.id || user._id : null;
      }
      if (!internalUserId) {
        return res
          .status(404)
          .json({ success: false, message: "User not found" });
      }

      const { sessionLimit, session_limit } = req.body;
      const rawLimit =
        sessionLimit !== undefined ? sessionLimit : session_limit;
      const limit =
        rawLimit !== undefined && rawLimit !== null && rawLimit !== ""
          ? parseInt(rawLimit, 10)
          : null;

      await pool.query(`UPDATE users SET session_limit = $1 WHERE id = $2`, [
        limit,
        internalUserId,
      ]);
      res.json({
        success: true,
        message: "Session limit updated",
        data: { sessionLimit: limit },
      });
    } catch (error) {
      logger.error("[Sessions] updateSessionLimit error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
};

export default sessionController;

// ─── createSession — called on every login ────────────────────────────────────
// Wrapper around captureSession from SessionCaptureService to maintain V2.2 API compat
export const createSession = async (
  userId,
  deviceInfo,
  ipAddress,
  userAgent = "",
  limit = null,
) => {
  try {
    if (limit) {
      // Find active sessions ordered by created_at DESC
      const activeSessions = await pool.query(
        `SELECT session_id FROM user_sessions 
         WHERE user_id = $1 AND is_active = true 
         ORDER BY created_at DESC`,
        [parseInt(userId)],
      );

      // If adding this new session exceeds the limit, revoke the oldest ones
      if (activeSessions.rows.length >= limit) {
        const keepCount = limit - 1;
        const sessionsToRevoke = activeSessions.rows.slice(
          Math.max(0, keepCount),
        );

        for (const row of sessionsToRevoke) {
          await invalidateSession(row.session_id, "system:limit-enforcement");
        }
        logger.info(
          `[Sessions] Revoked ${sessionsToRevoke.length} old session(s) for user ${userId} to enforce limit of ${limit}`,
        );
      }
    }

    // Use a fake request object for captureSession compatibility
    const fakeReq = {
      headers: { "user-agent": userAgent, "x-forwarded-for": ipAddress },
      socket: { remoteAddress: ipAddress },
      ip: ipAddress,
    };
    const sessionId = await captureSession(fakeReq, parseInt(userId), "web");

    logger.info(`[Sessions] Created session ${sessionId} for user ${userId}`);
    return sessionId;
  } catch (err) {
    // Don't break login if session creation fails — log and continue
    logger.error("[Sessions] createSession failed (non-fatal):", err.message);
    return null;
  }
};
