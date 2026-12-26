import { pool } from "../infrastructure/database/postgres-helpers.js";
import {
  hasAnyTrashPermission,
  hasTrashTablePermission,
  resolveTrashTable,
  trashResourceForTable,
} from "../shared/utils/trash-rbac.js";
import logger from "../infrastructure/logger/logger.js";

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
  "certificates",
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
  if (resource === "users" && (segments[2] || "").toLowerCase() === "role") {
    return "roles";
  }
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

const DELETE_POST_ACTIONS = new Set(["bulk-delete", "delete", "purge"]);
const EDIT_POST_ACTIONS = new Set([
  "activate",
  "archive",
  "bulk-publish",
  "bulk-status",
  "deactivate",
  "force-submit",
  "intervene",
  "publish",
  "refund",
  "revoke",
  "restore",
  "unpublish",
  "reset",
  "terminate",
]);

const actionForRequest = (method, segments, body) => {
  if (READ_METHODS.has(method)) return "view";
  if (method === "DELETE") return "delete";
  if (method !== "POST") return "edit";

  const operation = String(segments.at(-1) || "").toLowerCase();
  if (
    segments[0]?.toLowerCase() === "users" &&
    segments[2]?.toLowerCase() === "2fa" &&
    operation === "disable"
  )
    return "edit";
  if (DELETE_POST_ACTIONS.has(operation)) return "delete";
  if (EDIT_POST_ACTIONS.has(operation)) return "edit";
  if (operation === "bulk-operation") {
    return body?.operation === "bulk-delete" ? "delete" : "edit";
  }
  return "create";
};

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
      `SELECT DISTINCT p.name, ur.role_id AS has_role
       FROM user_roles ur
       LEFT JOIN role_permissions rp ON rp.role_id = ur.role_id
       LEFT JOIN permissions p ON p.id = rp.permission_id
       WHERE ur.user_id = $1`,
      [req.user.id],
    );

    // Bootstrap access must come from a persisted role assignment. An
    // administrator account without assigned permissions starts with none.
    req.user.permissions = rows.map((row) => row.name).filter(Boolean);
    req.user.permissionSource = "rbac";
    permissionsCache.set(userIdStr, {
      permissions: req.user.permissions,
      permissionSource: req.user.permissionSource,
      expiresAt: Date.now() + PERMISSIONS_CACHE_TTL_MS,
    });
    next();
  } catch (error) {
    logger.error(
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
  const method = String(req.method || "GET").toUpperCase();
  const action = actionForRequest(method, segments, req.body);

  // The recycle bin spans heterogeneous tables, each owned by a different
  // resource elsewhere in the admin API. Gate restore/purge/list by the
  // underlying resource's permission instead of one coarse bin-wide grant.
  if (rawResource === "trash" || rawResource === "recycle-bin") {
    const table = resolveTrashTable(req.query?.table);
    const allowed = table
      ? hasTrashTablePermission(permissions, table, action)
      : hasAnyTrashPermission(permissions, action);
    if (allowed) return next();
    return res.status(403).json({
      success: false,
      message: "You do not have permission to perform this admin operation",
      requiredPermission: table
        ? `${trashResourceForTable(table)}:${action}`
        : `trash:${action}`,
    });
  }

  const resource = resourceForPath(effectivePath);
  if (resource === null) {
    return res.status(400).json({ error: "Invalid path" });
  }
  const isReadMethod = READ_METHODS.has(method);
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

  logger.error(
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
