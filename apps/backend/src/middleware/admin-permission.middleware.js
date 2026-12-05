import { pool } from "../infrastructure/database/postgres-helpers.js";

const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Dropdown / taxonomy paths shared across Group 3-4-5 editors that may be
// read by admins holding read/view/manage on EITHER `tests` or `content`.
// Write operations remain strictly scoped to the route's owning resource.
const CROSS_GROUP_READ_RESOURCES = new Set([
  "subjects",
  "chapters",
  "topics",
  "subtopics",
  "passages",
  "tests",
  "quizzes",
  "test-series",
  "exam-info",
  "exam-categories",
  "exam-categories-list",
  "test-categories",
  "stages",
]);

const TESTS_RESOURCES = new Set([
  "tests",
  "test-series",
  "test-categories",
  "questions",
  "question-builder",
  "test-builder",
  "test-templates",
  "quizzes",
  "sections",
  "stages",
  "exam-categories",
  "exam-categories-list",
  "exam-info",
  "exams",
  "exam-seasons",
  "practice-questions",
  "categories",
  "tag-configs",
  "ai",
  "import",
  "full-test",
  "full-tests",
  "live",
  "live-tests",
  "live-monitor",
  "live-proctoring",
  "proctoring",
]);

const SETTINGS_RESOURCES = new Set([
  "settings",
  "system-settings",
  "system",
  "backups",
  "navigation",
  "two-factor",
  "trash",
  "recycle-bin",
  "system-health",
  "coming-soon",
  "logs",
  "terminal",
]);

const resourceForPath = (path = "") => {
  if (path.includes("..")) {
    return null;
  }
  const segments = path.split("?")[0].split("/").filter(Boolean);
  const resource = (segments[0] || "content").toLowerCase();
  if (["roles", "permissions"].includes(resource)) return "roles";
  if (["users", "enrollments", "sessions"].includes(resource)) return "users";
  if (TESTS_RESOURCES.has(resource)) return "tests";
  if (SETTINGS_RESOURCES.has(resource)) return "settings";
  if (
    [
      "monetization",
      "payments",
      "subscription-plans",
      "plans",
      "coupons",
      "promotions",
    ].includes(resource)
  )
    return "monetization";
  if (
    [
      "communications",
      "banners",
      "faqs",
      "notifications",
      "email-templates",
    ].includes(resource)
  )
    return "communications";
  if (["moderation"].includes(resource)) return "moderation";
  if (["audit", "audit-trail", "audit-logs", "results"].includes(resource))
    return "audit";
  if (["analytics", "deep-analytics", "leaderboards"].includes(resource))
    return "analytics";
  return "content";
};

const actionForMethod = (method) => {
  if (READ_METHODS.has(method)) return "view";
  if (method === "POST") return "create";
  if (method === "DELETE") return "delete";
  return "edit";
};

/**
 * Default permissions granted to any user with `role = admin` who has not yet
 * been assigned an explicit RBAC role (`user_roles`). This preserves the
 * hardening performed in audit fix H6 (no more wildcard `*` permissions for
 * every admin) while preventing existing admins from being locked out by
 * missing permission tables. Once an admin is granted a role in
 * `user_roles`, their granular permissions take over.
 *
 * SECURITY: This list ONLY activates if and only if:
 *   1. The user is authenticated (`req.user` exists)
 *   2. The user has `isAdmin === true`
 *   3. The user has zero matching rows in `role_permissions`
 */
const DEFAULT_ADMIN_TIER_PERMISSIONS = Object.freeze([
  "users:view",
  "users:create",
  "users:edit",
  "users:delete",
  "tests:view",
  "tests:create",
  "tests:edit",
  "tests:delete",
  "content:view",
  "content:create",
  "content:edit",
  "content:delete",
  "settings:view",
  "settings:create",
  "settings:edit",
  "settings:delete",
  "monetization:view",
  "monetization:create",
  "monetization:edit",
  "monetization:delete",
  "communications:view",
  "communications:create",
  "communications:edit",
  "communications:delete",
  "moderation:view",
  "moderation:create",
  "moderation:edit",
  "moderation:delete",
  "audit:view",
  "audit:create",
  "audit:edit",
  "audit:delete",
  "analytics:view",
  "analytics:create",
  "analytics:edit",
  "analytics:delete",
]);

const permissionsCache = new Map();
const PERMISSIONS_CACHE_TTL_MS = 60_000;

export const invalidateAdminPermissionsCache = (userId) => {
  if (userId) permissionsCache.delete(String(userId));
  else permissionsCache.clear();
};

export const loadAdminPermissions = async (req, res, next) => {
  if (!req.user || !req.user.id) {
    if (req.user) req.user.permissions = [];
    return next();
  }

  const userIdStr = String(req.user.id);
  const cached = permissionsCache.get(userIdStr);
  if (cached && Date.now() < cached.expiresAt) {
    req.user.permissions = cached.permissions;
    req.user.permissionSource = cached.permissionSource;
    return next();
  }

  try {
    const { rows } = await pool.query(
      `SELECT DISTINCT p.name
       FROM user_roles ur
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id
       WHERE ur.user_id = $1`,
      [req.user.id],
    );

    // SECURITY FIX (H6): Admin users MUST have explicit role_permissions entries.
    // Previously, admins with no role_permissions were auto-granted ['*'],
    // bypassing RBAC entirely. Now, missing permissions = 403.
    //
    // BACKWARD-COMPATIBILITY: For admins with no explicit role assignment,
    // fall back to the default admin tier permission set so they can still
    // access the panel. The moment a role is assigned, the explicit
    // permissions take precedence.
    if (rows.length === 0 && req.user?.isAdmin) {
      req.user.permissions = [...DEFAULT_ADMIN_TIER_PERMISSIONS];
      req.user.permissionSource = "default-admin-tier";
      permissionsCache.set(userIdStr, {
        permissions: req.user.permissions,
        permissionSource: req.user.permissionSource,
        expiresAt: Date.now() + PERMISSIONS_CACHE_TTL_MS,
      });
      return next();
    }

    req.user.permissions = rows.map((row) => row.name);
    req.user.permissionSource = "rbac";
    permissionsCache.set(userIdStr, {
      permissions: req.user.permissions,
      permissionSource: req.user.permissionSource,
      expiresAt: Date.now() + PERMISSIONS_CACHE_TTL_MS,
    });
    next();
  } catch (error) {
    console.error(
      "[RBAC] Error loading permissions for user",
      req.user?.id,
      ":",
      error.message,
    );
    // FAIL-CLOSED: on permission load error, deny access to prevent potential security bypass
    return res.status(403).json({
      success: false,
      message:
        "Access denied: Unable to verify permissions due to a system error",
      code: "RBAC_VERIFICATION_ERROR",
    });
  }
};

export const requireAdminPermission = (req, res, next) => {
  const rawPath = req.path || "";
  if (rawPath.includes("..") || (req.baseUrl && req.baseUrl.includes(".."))) {
    return res.status(400).json({ error: "Invalid path" });
  }

  // When an admin router is mounted directly at /api/<resource> (e.g.
  // /api/leaderboards/admin, /api/enrollments, /api/question-builder, /api/blogs,
  // /api/stages), req.path omits the mount segment; prepend it so resource
  // classification matches /api/admin/<resource> mounts.
  const mountSuffix =
    typeof req.baseUrl === "string"
      ? req.baseUrl.replace(/^\/api(?:\/admin)?/i, "")
      : "";
  const effectivePath = mountSuffix
    ? `${mountSuffix}${rawPath === "/" ? "" : rawPath}`
    : rawPath;

  const permissions = req.user?.permissions || [];
  // Wildcard bypass requires verified admin state — a bare "*" without isAdmin
  // must never pass (single-admin model, no role-name bypass).
  if (permissions.includes("*") && req.user?.isAdmin === true) return next();

  const segments = effectivePath.split("?")[0].split("/").filter(Boolean);
  const rawResource = (segments[0] || "content").toLowerCase();

  const resource = resourceForPath(effectivePath);
  if (resource === null) {
    return res.status(400).json({ error: "Invalid path" });
  }
  const method = String(req.method || "GET").toUpperCase();
  const isReadMethod = READ_METHODS.has(method);
  const action = actionForMethod(method);
  const required = `${resource}:${action}`;

  // Action aliases: view <-> read, create/edit <-> write/update
  const actionsToCheck = new Set([action]);
  if (action === "view") actionsToCheck.add("read");
  if (action === "read") actionsToCheck.add("view");
  if (action === "edit") {
    actionsToCheck.add("write");
    actionsToCheck.add("update");
  }
  if (action === "create") actionsToCheck.add("write");
  if (action === "write") {
    actionsToCheck.add("create");
    actionsToCheck.add("edit");
    actionsToCheck.add("update");
  }

  // Resources to check: grouped canonical resource and raw segment resource
  const resourcesToCheck = Array.from(
    new Set([resource, rawResource, rawResource.replace(/-/g, "_")]),
  );

  for (const resName of resourcesToCheck) {
    if (permissions.includes(`${resName}:*`)) return next();
    for (const act of actionsToCheck) {
      if (permissions.includes(`${resName}:${act}`)) return next();
    }
  }

  // Content fallback for general content resources — strictly read-only verbs
  if (
    resource === "content" &&
    isReadMethod &&
    (permissions.includes("content:read") ||
      permissions.includes("content:view") ||
      permissions.includes("content:manage"))
  ) {
    return next();
  }

  // Cross-group read dropdowns (e.g. subjects/chapters/topics for test authors,
  // tests/stages/exam-categories for content authors). Mutations stay scoped.
  if (
    isReadMethod &&
    CROSS_GROUP_READ_RESOURCES.has(rawResource) &&
    (permissions.includes("tests:view") ||
      permissions.includes("tests:read") ||
      permissions.includes("tests:manage") ||
      permissions.includes("tests:*") ||
      permissions.includes("content:view") ||
      permissions.includes("content:read") ||
      permissions.includes("content:manage") ||
      permissions.includes("content:*"))
  ) {
    return next();
  }

  console.error(
    "[RBAC] DENIED:",
    required,
    "- path:",
    effectivePath,
    "- method:",
    method,
    "- permissions:",
    permissions,
    "- user:",
    req.user?.id,
  );
  return res.status(403).json({
    success: false,
    message: "You do not have permission to perform this admin operation",
    requiredPermission: required,
  });
};
