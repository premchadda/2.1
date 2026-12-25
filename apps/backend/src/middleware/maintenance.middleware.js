import { getPublicSettings } from "../services/SettingsService.js";
import jwt from "jsonwebtoken";
import { pool } from "../infrastructure/database/postgres-helpers.js";
import logger from "../infrastructure/logger/logger.js";
import { runWithRequestIdentity } from "../../config/database-replicas.js";
import { readMaintenanceState } from "../services/maintenanceStateCache.js";
export { invalidateMaintenanceCache } from "../services/maintenanceStateCache.js";

// Whitelisted paths that must ALWAYS be reachable during maintenance
const WHITELIST_PATH_PATTERNS = [
  /^\/api\/settings\/public$/,
  /^\/api\/site-settings(\/public)?$/,
  /^\/api\/health$/,
  /^\/health$/,
  /^\/metrics$/,
  /^\/api\/auth\/login$/,
  /^\/api\/auth\/admin-login$/,
  /^\/api\/auth\/me$/,
  /^\/api\/auth\/logout$/,
  /^\/api\/auth\/csrf$/,
  /^\/favicon\.ico$/,
];

/**
 * Maintenance mode middleware for the backend API.
 * When maintenance mode is toggled on in admin settings:
 * 1. Blocks student/public API requests with HTTP 503 Service Unavailable.
 * 2. Whitelists admin routes, health checks, public settings, and auth endpoints.
 * 3. Allows authenticated administrators through if allowAdminAccess is true.
 */
export const maintenanceMiddleware = async (req, res, next) => {
  const path = req.path || req.originalUrl || "";

  // 1. Check if path is explicitly whitelisted
  if (WHITELIST_PATH_PATTERNS.some((regex) => regex.test(path))) {
    return next();
  }

  try {
    const maintenance = await readMaintenanceState(getPublicSettings);

    if (!maintenance.enabled) {
      return next();
    }

    // 2. If maintenance is enabled and allowAdminAccess is true, check if current user is an admin
    // Single-admin model: never trust stale JWT claims alone — re-check the
    // live DB row (users.role must be admin) and the session row
    // (user_sessions.is_active must be true). Any lookup failure blocks.
    if (maintenance.allowAdminAccess !== false) {
      const authHeader = req.headers.authorization || "";
      const token = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7)
        : req.cookies?.token;
      if (token && process.env.JWT_SECRET) {
        try {
          const decoded = jwt.verify(token, process.env.JWT_SECRET, {
            algorithms: ["HS256"],
          });
          const userId = Number(decoded?.id);
          if (Number.isSafeInteger(userId) && userId > 0 && decoded.sessionId) {
            // The gate runs before protect(), so establish the verified
            // user's non-admin RLS identity only for their own role/session
            // checks. Never authorize from the JWT role claim alone.
            const activeAdmin = await runWithRequestIdentity(
              { userId, isAdmin: false },
              async () => {
                const userRes = await pool.query(
                  "SELECT role FROM users WHERE id = $1 AND (is_deleted = false OR is_deleted IS NULL) AND is_active = true",
                  [userId],
                );
                if (userRes.rows[0]?.role !== "admin") return false;
                const sessRes = await pool.query(
                  "SELECT is_active FROM user_sessions WHERE (session_id = $1 OR id::text = $1) AND user_id = $2",
                  [String(decoded.sessionId), userId],
                );
                return sessRes.rows[0]?.is_active === true;
              },
            );
            if (activeAdmin) return next();
          }
        } catch {
          // Token invalid or expired — proceed to maintenance block
        }
      }
    }

    // 3. Block regular requests with HTTP 503
    return res.status(503).json({
      success: false,
      code: "MAINTENANCE_MODE",
      message:
        maintenance.message ||
        "We're performing scheduled maintenance. Please check back soon.",
      endTime: maintenance.endTime || null,
      estimatedDowntime: maintenance.estimatedDowntime || "30 minutes",
    });
  } catch (settingsErr) {
    logger.error(
      "[Maintenance] settings lookup failed:",
      settingsErr?.message || settingsErr,
    );
    return res.status(503).json({
      success: false,
      code: "MAINTENANCE_MODE",
      message:
        "The service is temporarily unavailable. Please try again shortly.",
    });
  }
};
