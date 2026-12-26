import express from "express";
import {
  dbHelpers,
  pool,
  withTransaction,
} from "../../infrastructure/database/postgres-helpers.js";
import { findEntityByIdentifier } from "../../shared/utils/identifier-utils.js";
import {
  protect,
  admin,
  invalidateUserCache,
} from "../../middleware/auth.middleware.js";
import { invalidateAdminPermissionsCache } from "../../middleware/admin-permission.middleware.js";
import logger from "../../infrastructure/logger/logger.js";
import { sanitizeUser } from "../../shared/utils/user-utils.js";
import { decryptPii, getPhoneLookup } from "../../shared/utils/piiCrypto.js";
import { getClientIp } from "../../shared/utils/clientIp.js";

const router = express.Router();

async function revokeUserAuthState(userId, { revokeSessions = false } = {}) {
  const numericId = Number(userId);
  if (!Number.isInteger(numericId) || numericId <= 0) return;
  await invalidateUserCache(numericId);
  invalidateAdminPermissionsCache(String(numericId));
  if (revokeSessions) {
    const { rows: revoked } = await pool.query(
      `UPDATE user_sessions SET is_active = false WHERE user_id = $1 AND is_active = true RETURNING id, session_id, user_id`,
      [numericId],
    );
    const { notifySessionRevocation } =
      await import("../../services/SessionCaptureService.js");
    for (const row of revoked) {
      await notifySessionRevocation(row, "system:account-state");
    }
  }
}

// User administration grants do not confer authority over privileged accounts.
async function canManageAccountSecurity(actor, target) {
  if (target.role !== "admin") return true;
  const permissions = Array.isArray(actor?.permissions)
    ? actor.permissions
    : [];
  if (actor?.isAdmin !== true) return false;
  if (permissions.includes("*") || permissions.includes("*:*")) return true;
  if (!permissions.includes("roles:*") && !permissions.includes("roles:edit"))
    return false;
  const { rows } = await pool.query(
    `SELECT 1 FROM user_roles ur
      JOIN role_permissions rp ON rp.role_id = ur.role_id
      JOIN permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = $1 AND p.name IN ('*', '*:*') LIMIT 1`,
    [target.id],
  );
  return rows.length === 0;
}

function forbiddenAccountSecurity(res) {
  return res.status(403).json({
    success: false,
    message: "Insufficient permission to manage this administrator account",
  });
}

router.use(protect);
router.use(admin);

// List users with pagination and filters
router.get("/users", async (req, res) => {
  try {
    const rawPage = parseInt(req.query.page) || 1;
    const rawLimit = parseInt(req.query.limit) || 20;
    const page = Math.max(1, rawPage);
    const limit = Math.min(Math.max(1, rawLimit), 100); // Max 100 per page
    const offset = (page - 1) * limit;
    if (!Number.isSafeInteger(offset)) {
      return res.status(400).json({ success: false, message: "Invalid page" });
    }
    if (
      req.query.search !== undefined &&
      typeof req.query.search !== "string"
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid search" });
    }
    const search = req.query.search?.trim().toLowerCase();
    // Older installations may retain phone; the canonical schema uses mobile
    // and encrypted phone identity. Never reference a missing SQL column.
    const hasLegacyPhone = await dbHelpers.columnExists("users", "phone");
    const statusFilter = req.query.status; // 'active' | 'inactive'
    const includeInactive = req.query.includeInactive === "true";
    const roleFilter = req.query.role; // 'admin' | 'user' (allowlisted below)
    const proFilter = req.query.pro === "true";

    // Build WHERE clauses in SQL so pagination and COUNT agree.
    // Multi-field search becomes ILIKE so search + filters + paging are all
    // evaluated by the DB (no more fetch-then-slice, which capped totals at
    // one page).
    const conditions = ["COALESCE(is_deleted, false) = false"];
    const params = [];
    const addParam = (value) => {
      params.push(value);
      return `$${params.length}`;
    };

    if (statusFilter === "inactive") {
      conditions.push(`is_active = ${addParam(false)}`);
    } else if (includeInactive) {
      // no is_active condition — include every row
    } else {
      conditions.push(`is_active = ${addParam(true)}`);
    }
    if (roleFilter) {
      // Single-admin model: only exact admin|user values filter. Anything
      // else is rejected so legacy tier names can never leak through.
      if (!["admin", "user"].includes(roleFilter)) {
        return res.status(400).json({
          success: false,
          message: "Invalid role filter (admin or user)",
        });
      }
      conditions.push(`role = ${addParam(roleFilter)}`);
    }
    if (proFilter) {
      conditions.push(`is_pro_user = ${addParam(true)}`);
    }
    if (search) {
      const like = addParam(`%${search}%`);
      const matches = [
        `LOWER(name) LIKE ${like}`,
        `LOWER(email) LIKE ${like}`,
        `LOWER(mobile) LIKE ${like}`,
      ];
      if (hasLegacyPhone) matches.push(`LOWER(phone) LIKE ${like}`);
      // Randomized ciphertext cannot be substring searched. Reuse the same
      // exact verified-phone lookup as phoneAuth for a full ten-digit number.
      if (/^[0-9]{10}$/.test(search)) {
        matches.push(
          `(phone_verified IS TRUE AND phone_lookup = ${addParam(getPhoneLookup(search))})`,
        );
      }
      conditions.push(`(${matches.join(" OR ")})`);
    }

    const whereClause = conditions.length
      ? `WHERE ${conditions.join(" AND ")}`
      : "";

    // Total must come from a COUNT over the SAME filtered set — not from the
    // length of one page.
    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total FROM users ${whereClause}`,
      params,
    );
    const total = countResult.rows[0]?.total || 0;

    // Page query reuses the filter params, then appends LIMIT/OFFSET.
    const pageParams = [...params, limit, offset];
    const pageResult = await pool.query(
      `SELECT id, public_id, name, email, mobile, phone_enc,
              ${hasLegacyPhone ? "phone AS legacy_phone," : ""}
              role, is_pro_user, pro_pass_expiry, pro_expiry, pass_type,
              is_active, created_at, session_limit
         FROM users ${whereClause}
       ORDER BY created_at DESC NULLS LAST, id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      pageParams,
    );

    // Raw SQL rows are snake_case — dbHelpers.find() normally applies
    // toCamel(); replicate that here so sanitizeUser + the admin panel see
    // the same camelCase shape as before (isProUser, isActive, createdAt…).
    const sanitized = pageResult.rows.map(
      ({ phone_enc, legacy_phone, mobile, ...row }) => {
        // Expose only the existing phone display field, not raw encrypted shadow
        // columns or the lookup hash. A decrypt failure must not return ciphertext.
        const phone = [legacy_phone, mobile, phone_enc]
          .filter(Boolean)
          .map(decryptPii)
          .find(
            (value) =>
              typeof value === "string" &&
              /^(?=.*[0-9])[+0-9 ()-]{3,32}$/.test(value),
          );
        return sanitizeUser(
          dbHelpers.toCamel({
            ...row,
            mobile: phone ?? null,
            phone: phone ?? null,
          }),
        );
      },
    );
    const totalPages = Math.ceil(total / limit);

    res.json({
      success: true,
      count: sanitized.length,
      total,
      page,
      limit,
      totalPages,
      data: sanitized,
    });
  } catch {
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

router.put("/users/:id/pro-pass", admin, async (req, res) => {
  try {
    const isProUser =
      req.body.is_pro_user ??
      req.body.isProUser ??
      req.body.is_pro ??
      req.body.isPro;
    const passType = req.body.pass_type ?? req.body.passType;
    const proPassExpiry =
      req.body.pro_expiry ??
      req.body.proExpiry ??
      req.body.pro_pass_expiry ??
      req.body.proPassExpiry;

    const user = await dbHelpers.findById("users", req.params.id);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }
    if (isProUser !== undefined && typeof isProUser !== "boolean") {
      return res
        .status(400)
        .json({ success: false, message: "isProUser must be a boolean value" });
    }
    const isProBool =
      isProUser !== undefined
        ? isProUser
        : Boolean(
            user.is_pro_user ?? user.isProUser ?? user.is_pro ?? user.isPro,
          );
    const effectivePassType = passType || user.pass_type || user.passType;
    const plan =
      effectivePassType && effectivePassType !== "free"
        ? effectivePassType
        : "pro_yearly";
    const planDays = {
      pro_monthly: 30,
      pro_pass_monthly: 30,
      pro_yearly: 365,
      pro_pass_yearly: 365,
      pro_lifetime: 36500,
      trial: 7,
    };
    const previousExpiry =
      user.pro_expiry ||
      user.proExpiry ||
      user.pro_pass_expiry ||
      user.proPassExpiry;
    if (
      isProBool &&
      proPassExpiry &&
      !Number.isFinite(Date.parse(proPassExpiry))
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid Pro Pass expiry" });
    }
    const expiry = isProBool
      ? proPassExpiry ||
        (Date.parse(previousExpiry) > Date.now() ? previousExpiry : null) ||
        new Date(
          Date.now() + (planDays[plan] || 365) * 86_400_000,
        ).toISOString()
      : null;
    const updated = await dbHelpers.updateById("users", req.params.id, {
      isProUser: isProBool,
      is_pro_user: isProBool,
      pro_expiry: expiry,
      proPassExpiry: expiry,
      pro_pass_expiry: expiry,
      pass_type: isProBool ? plan : "free",
    });
    if (!updated)
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    await invalidateUserCache(updated.id ?? user.id);
    res.json({ success: true, data: sanitizeUser(updated) });
  } catch {
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// 2FA overview for admin — list users with 2FA status (for user, not admin personal)
// Moved to serve "Two-Factor for user not for admin" — admin can see which students have 2FA enabled
router.get("/users/2fa-overview", async (req, res) => {
  try {
    const limit = Math.min(Math.max(1, parseInt(req.query.limit) || 50), 100);
    const search = (req.query.search || "").toLowerCase().trim();
    const params = [];
    const whereConditions = ["u.is_deleted IS NOT TRUE"];
    if (search) {
      params.push(`%${search}%`);
      whereConditions.push(
        `(LOWER(COALESCE(u.name, '')) LIKE $${params.length} OR LOWER(COALESCE(u.email, '')) LIKE $${params.length})`,
      );
    }
    const whereSql = whereConditions.join(" AND ");
    const countParams = [...params];
    params.push(limit);
    const [result, summaryResult] = await Promise.all([
      pool.query(
        `SELECT u.id, u.name, u.email, u.role, u.is_active,
                t.enabled AS twofa_enabled,
                t.enrolled_at AS twofa_enrolled_at,
                COALESCE(jsonb_array_length(t.backup_codes), 0) AS backup_codes_count
         FROM users u
         LEFT JOIN two_factor_secrets t ON t.user_id = u.id
         WHERE ${whereSql}
         ORDER BY t.enabled DESC NULLS LAST, u.created_at DESC
         LIMIT $${params.length}`,
        params,
      ),
      pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE t.enabled = true)::int AS enabled_count
         FROM users u
         LEFT JOIN two_factor_secrets t ON t.user_id = u.id
         WHERE ${whereSql}`,
        countParams,
      ),
    ]);
    const rows = result.rows;
    const data = rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      role: r.role,
      isActive: r.is_active,
      twoFactorEnabled: Boolean(r.twofa_enabled),
      twoFactorEnrolledAt: r.twofa_enrolled_at,
      backupCodesCount: Number(r.backup_codes_count) || 0,
    }));
    const total = Number(summaryResult.rows[0]?.total) || 0;
    const enabledCount = Number(summaryResult.rows[0]?.enabled_count) || 0;
    res.json({
      success: true,
      data,
      meta: {
        total,
        enabledCount,
        disabledCount: Math.max(0, total - enabledCount),
      },
    });
  } catch (error) {
    logger.error("Failed to fetch 2FA overview", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to load 2FA overview" });
  }
});

// Admin force-disable a user's 2FA (for user, not admin personal)
router.post("/users/:id/2fa/disable", async (req, res) => {
  try {
    const userId = String(req.params.id);
    const user = await dbHelpers.findById("users", req.params.id);
    if (!user)
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    if (String(user.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        message: "Use personal Disable 2FA for your own account",
      });
    }
    if (!(await canManageAccountSecurity(req.user, user)))
      return forbiddenAccountSecurity(res);
    await pool.query("DELETE FROM two_factor_secrets WHERE user_id = $1", [
      user.id,
    ]);
    logger.info(
      `[Admin] ${req.user.email} disabled 2FA for user ${user.email} (${userId})`,
    );
    res.json({ success: true, message: `2FA disabled for ${user.email}` });
  } catch (error) {
    logger.error("Failed to disable user 2FA", error);
    res.status(500).json({ success: false, message: "Failed to disable 2FA" });
  }
});

// Per-user enrollments — returns enriched enrollment rows with related names
router.get("/enrollments/user/:userId", async (req, res) => {
  try {
    const userId = req.params.userId;
    const user = await dbHelpers.findById("users", userId);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    const hasPlanId = await dbHelpers.columnExists("enrollments", "plan_id");

    let enrollmentRecords = [];
    try {
      const planCols = hasPlanId ? ", e.plan_id" : "";
      const planJoin = hasPlanId
        ? " LEFT JOIN subscription_plans sp ON sp.id = e.plan_id"
        : "";
      const planSelect = hasPlanId
        ? ", sp.name AS plan_name"
        : ", NULL AS plan_name";
      const result = await pool.query(
        `SELECT e.id, e.user_id, e.series_id, e.study_material_id, e.exam_id${planCols},
                e.status, e.progress, e.enrolled_at, e.is_active, e.created_at,
                ts.title AS series_name,
                sm.title AS study_material_name${planSelect}
         FROM enrollments e
         LEFT JOIN test_series ts ON ts.id = e.series_id
         LEFT JOIN study_materials sm ON sm.id = e.study_material_id${planJoin}
         WHERE e.user_id = $1 AND (e.is_deleted IS NOT TRUE)
         ORDER BY COALESCE(e.enrolled_at, e.created_at) DESC`,
        [userId],
      );
      enrollmentRecords = result.rows;
    } catch {
      /* enrollments table may not exist — non-fatal */
    }

    const coveredSeriesIds = new Set();
    const coveredMaterialIds = new Set();
    const coveredExamIds = new Set();

    const data = enrollmentRecords.map((row) => {
      if (row.series_id != null) coveredSeriesIds.add(row.series_id);
      if (row.study_material_id != null)
        coveredMaterialIds.add(row.study_material_id);
      if (row.exam_id != null) coveredExamIds.add(row.exam_id);
      const isPassPurchase = !!(
        row.isPassPurchase ??
        row.is_pass_purchase ??
        row.pro_pass ??
        row.plan_name
      );
      return {
        id: row.id,
        _id: row.id,
        userId: row.user_id,
        seriesId: row.series_id ?? null,
        studyMaterialId: row.study_material_id ?? null,
        examId: row.exam_id ?? null,
        planId: row.plan_id ?? null,
        seriesName: row.series_name ?? null,
        studyMaterialName: row.study_material_name ?? null,
        planName: row.plan_name ?? null,
        isPassPurchase,
        passType: isPassPurchase ? "pro_pass" : "subscription",
        status: row.status ?? "active",
        progress: row.progress ?? 0,
        isActive: row.is_active !== false,
        enrolledAt: row.enrolled_at || row.created_at || null,
      };
    });

    // Append legacy user-record arrays (users.enrolled_*) as synthetic rows
    const enrolledExams = user.enrolledExams || [];
    const enrolledSeries = user.enrolledSeries || [];
    const enrolledStudyMaterials = user.enrolledStudyMaterials || [];

    const missingSeriesIds = enrolledSeries
      .map((s) => (typeof s === "object" ? (s.id ?? s._id) : s))
      .filter((id) => id != null && !coveredSeriesIds.has(id));
    const missingMaterialIds = enrolledStudyMaterials
      .map((m) => (typeof m === "object" ? (m.id ?? m._id) : m))
      .filter((id) => id != null && !coveredMaterialIds.has(id));
    const missingExamIds = enrolledExams
      .map((x) => (typeof x === "object" ? (x.id ?? x._id) : x))
      .filter((id) => id != null && !coveredExamIds.has(id));

    const [seriesRows, materialRows, examRows] = await Promise.all([
      missingSeriesIds.length
        ? pool
            .query(
              "SELECT id, title, name FROM test_series WHERE id = ANY($1::int[])",
              [missingSeriesIds],
            )
            .catch(() => ({ rows: [] }))
        : { rows: [] },
      missingMaterialIds.length
        ? pool
            .query(
              "SELECT id, title, name FROM study_materials WHERE id = ANY($1::int[])",
              [missingMaterialIds],
            )
            .catch(() => ({ rows: [] }))
        : { rows: [] },
      missingExamIds.length
        ? pool
            .query("SELECT id, name FROM exams WHERE id = ANY($1::int[])", [
              missingExamIds,
            ])
            .catch(() => ({ rows: [] }))
        : { rows: [] },
    ]);

    for (const s of seriesRows.rows) {
      data.push({
        id: `series-${s.id}`,
        seriesId: s.id,
        seriesName: s.title || s.name || `Series #${s.id}`,
        studyMaterialName: null,
        planName: null,
        isPassPurchase: false,
        passType: "subscription",
        status: "active",
        progress: 0,
        enrolledAt: user.createdAt || null,
      });
    }
    for (const m of materialRows.rows) {
      data.push({
        id: `material-${m.id}`,
        studyMaterialId: m.id,
        seriesName: null,
        studyMaterialName: m.title || m.name || `Material #${m.id}`,
        planName: null,
        isPassPurchase: false,
        passType: "subscription",
        status: "active",
        progress: 0,
        enrolledAt: user.createdAt || null,
      });
    }
    for (const x of examRows.rows) {
      data.push({
        id: `exam-${x.id}`,
        examId: x.id,
        examName: x.name || `Exam #${x.id}`,
        seriesName: null,
        studyMaterialName: null,
        planName: null,
        isPassPurchase: false,
        passType: "subscription",
        status: "active",
        progress: 0,
        enrolledAt: user.createdAt || null,
      });
    }

    res.json({
      success: true,
      data,
      proPass: {
        isProUser: user.isProUser || false,
        proPassExpiry: user.proPassExpiry || user.proExpiry || null,
        passType: user.pass_type || (user.isProUser ? "pro_yearly" : "free"),
      },
    });
  } catch {
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// Update user status (active/inactive)
router.put("/users/:id/status", admin, async (req, res) => {
  try {
    const isActive = req.body?.is_active ?? req.body?.isActive;
    if (typeof isActive !== "boolean") {
      return res
        .status(400)
        .json({ success: false, message: "isActive must be a boolean value" });
    }
    const user = await dbHelpers.findById("users", req.params.id);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }
    if (
      isActive === false &&
      (String(req.user?.id) === String(req.params.id) ||
        String(req.user?.id) === String(user.id))
    ) {
      return res.status(400).json({
        success: false,
        message: "You cannot deactivate your own account",
      });
    }
    if (!(await canManageAccountSecurity(req.user, user)))
      return forbiddenAccountSecurity(res);
    const updated = await dbHelpers.updateById("users", req.params.id, {
      isActive,
      updatedAt: new Date().toISOString(),
    });
    if (!updated)
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    await revokeUserAuthState(updated.id ?? user.id, {
      revokeSessions: isActive === false,
    });
    res.json({ success: true, data: sanitizeUser(updated) });
  } catch {
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// Update user role - admin is the highest role
router.put("/users/:id/role", admin, async (req, res) => {
  try {
    const { role } = req.body;
    if (!role || !["admin", "user"].includes(role)) {
      return res.status(400).json({
        success: false,
        message: "Valid role required (admin or user)",
      });
    }
    const user = await dbHelpers.findById("users", req.params.id);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }

    const previousRole = user.role;
    const isPromotingToAdmin = role === "admin" && previousRole === "user";
    const isDemotingFromAdmin = role === "user" && previousRole === "admin";

    // Prevent self-demotion (supports both numeric ID and public_id)
    if (
      (String(req.user.id) === String(req.params.id) ||
        String(req.user.id) === String(user.id)) &&
      role === "user"
    ) {
      return res.status(400).json({
        success: false,
        message: "You cannot remove your own admin role",
      });
    }

    // SECURITY: Role changes involving admin role require wildcard '*' or roles:* / roles:edit
    const isPrivilegeChange = isPromotingToAdmin || isDemotingFromAdmin;

    if (isPrivilegeChange) {
      const perms = Array.isArray(req.user?.permissions)
        ? req.user.permissions
        : [];
      const callerHasWildcard = perms.includes("*") || perms.includes("*:*");
      const callerCanManageRoles =
        callerHasWildcard ||
        perms.includes("roles:*") ||
        perms.includes("roles:edit");

      let targetIsWildcardSuperadmin = false;
      if (isDemotingFromAdmin && !callerHasWildcard) {
        const { rows: targetPerms } = await pool.query(
          `SELECT 1 FROM user_roles ur
           JOIN role_permissions rp ON rp.role_id = ur.role_id
           JOIN permissions p ON p.id = rp.permission_id
           WHERE ur.user_id = $1 AND p.name IN ('*', '*:*')
           LIMIT 1`,
          [user.id],
        );
        targetIsWildcardSuperadmin = targetPerms.length > 0;
      }

      if (
        !req.user.isAdmin ||
        !callerCanManageRoles ||
        targetIsWildcardSuperadmin
      ) {
        logger.warn(
          `[SECURITY] Privilege escalation blocked: User ${req.user.id} (${req.user.email}, role: ${req.user.role}) ` +
            `attempted to change role of user ${user.id} (${user.email}) from ${previousRole} to ${role}`,
        );

        await dbHelpers.insertOne("audit_logs", {
          action: "privilege_escalation_attempt",
          resource: "users",
          entity_type: "users",
          resourceId: user.id,
          adminId: req.user.id,
          adminEmail: req.user.email,
          adminName: req.user.name,
          ipAddress: getClientIp(req),
          userAgent: req.headers["user-agent"],
          details: {
            targetUserId: user.id,
            targetUserEmail: user.email,
            previousRole,
            newRole: role,
            blocked: true,
            reason: targetIsWildcardSuperadmin
              ? "Cannot demote wildcard superadmin without wildcard permission"
              : "Requires wildcard or roles management permission",
          },
          status: "failure",
          requestMethod: req.method,
          requestPath: req.originalUrl,
          created_at: new Date().toISOString(),
        });

        return res.status(403).json({
          success: false,
          message: targetIsWildcardSuperadmin
            ? "Only a wildcard superadmin can demote another wildcard superadmin"
            : "Privilege changes require wildcard or roles management permission",
        });
      }
    }

    // Audit log for role change
    const auditEntry = {
      action: isPrivilegeChange ? "role_change" : "update",
      resource: "users",
      entity_type: "users",
      resourceId: user.id,
      adminId: req.user.id,
      adminEmail: req.user.email,
      adminName: req.user.name,
      ipAddress: getClientIp(req),
      userAgent: req.headers["user-agent"],
      details: {
        targetUserId: user.id,
        targetUserEmail: user.email,
        previousRole,
        newRole: role,
        isPrivilegeChange,
      },
      status: "success",
      requestMethod: req.method,
      requestPath: req.originalUrl,
      created_at: new Date().toISOString(),
    };

    // Wrap the privilege change and its audit record in a single transaction
    // (A01). A failure writing the audit log must roll back the role change so
    // the two writes can never diverge.
    const updated = await withTransaction(async (client) => {
      const result = await dbHelpers.updateById(
        "users",
        req.params.id,
        { role, updatedAt: new Date().toISOString() },
        client,
      );
      auditEntry.details.successful = true;
      await dbHelpers.insertOne("audit_logs", auditEntry, client);
      return result;
    });

    // M39: bust user + RBAC caches and revoke active sessions on admin demotion.
    await revokeUserAuthState(updated?.id ?? user.id, {
      revokeSessions: isDemotingFromAdmin,
    });

    res.json({ success: true, data: sanitizeUser(updated) });
  } catch {
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// Delete user (soft delete)
router.delete("/users/:id", async (req, res) => {
  try {
    if (String(req.params.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        message: "You cannot delete your own account",
      });
    }
    const user = await dbHelpers.findById("users", req.params.id);
    if (!user) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }
    if (String(user.id) === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        message: "You cannot delete your own account",
      });
    }
    if (!(await canManageAccountSecurity(req.user, user)))
      return forbiddenAccountSecurity(res);
    const deleted = await dbHelpers.softDelete(
      "users",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }
    // M39: bust cache + revoke sessions so soft-deleted user is rejected immediately by protect()
    await revokeUserAuthState(user.id, { revokeSessions: true });
    res.json({ success: true, message: "User moved to trash" });
  } catch {
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// Update session limit for a user (admin)
router.put("/users/:userId/session-limit", async (req, res) => {
  try {
    const { userId: userIdParam } = req.params;
    const user = await findEntityByIdentifier(dbHelpers, "users", userIdParam);
    const userId = user?.id ?? user?._id;

    if (!Number.isInteger(Number(userId)) || Number(userId) <= 0) {
      return res
        .status(404)
        .json({ success: false, message: "User not found" });
    }
    if (!(await canManageAccountSecurity(req.user, user)))
      return forbiddenAccountSecurity(res);

    const { sessionLimit, session_limit } = req.body;
    const rawLimit = sessionLimit !== undefined ? sessionLimit : session_limit;
    if (rawLimit === undefined) {
      return res.status(400).json({
        success: false,
        message: "sessionLimit is required; send null to clear it",
      });
    }
    let limit = null;
    if (rawLimit !== undefined && rawLimit !== null && rawLimit !== "") {
      const parsed =
        typeof rawLimit === "number"
          ? rawLimit
          : typeof rawLimit === "string" && /^\d+$/.test(rawLimit.trim())
            ? Number(rawLimit.trim())
            : NaN;
      if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 2147483647) {
        return res.status(400).json({
          success: false,
          message: "sessionLimit must be a non-negative integer or null",
        });
      }
      limit = parsed;
    }

    const result = await pool.query(
      `UPDATE users SET session_limit = $1 WHERE id = $2 RETURNING id`,
      [limit, userId],
    );
    if (!result.rows[0])
      return res
        .status(404)
        .json({ success: false, message: "User not found" });

    await invalidateUserCache(Number(userId));

    res.json({
      success: true,
      message: "Session limit updated",
      data: { sessionLimit: limit },
    });
  } catch (error) {
    logger.error("Failed to update session limit", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

export default router;
