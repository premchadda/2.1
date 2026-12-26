// Centralized RBAC helpers - single source for AdminLayout + ProtectedRoute resource mapping (fixes duplication/drift)
export const RESOURCE_ALIASES = {
  system: "settings",
  settings: "system",
  user: "users",
  users: "user",
  test: "tests",
  tests: "test",
  assessment: "tests",
};

export const SEGMENT_TO_RESOURCE = {
  dashboard: "dashboard",
  "": "dashboard",
  users: "users",
  enrollments: "users",
  sessions: "users",
  roles: "roles",
  permissions: "roles",
  "roles-permissions": "users",
  "user-activity-log": "users",
  "activity-log": "users",
  tests: "tests",
  "test-series": "tests",
  "test-categories": "tests",
  questions: "tests",
  "question-builder": "tests",
  "question-intelligence": "tests",
  "ai-test-builder": "tests",
  "adaptive-exams": "content", // Existing stage2 API uses the content group.
  "test-builder": "tests",
  "test-templates": "tests",
  quizzes: "tests",
  sections: "tests",
  section: "tests",
  // COARSE-INTENT: exam taxonomy segments (stages, exam-categories,
  // exam-info, categories, tag-configs) deliberately stay under the "tests"
  // resource. They are assessment taxonomy, not standalone products, so
  // tests:view/read grants them. Split only if taxonomy gets its own team.
  stages: "tests",
  "stage-configuration": "tests",
  "exam-categories": "tests",
  "exam-categories-list": "tests",
  "exam-info": "tests",
  exams: "tests",
  "exam-seasons": "tests",
  categories: "tests",
  "tag-configs": "tests",
  ai: "tests",
  import: "tests",
  "full-test": "tests",
  "full-tests": "tests",
  settings: "settings",
  "system-settings": "settings",
  system: "settings",
  analytics: "analytics",
  backups: "settings",
  trash: "settings",
  "recycle-bin": "settings",
  "system-health": "settings",
  "coming-soon": "settings",
  "two-factor": "settings",
  navigation: "settings",
  logs: "settings",
  terminal: "settings",
  monetization: "monetization",
  payments: "monetization",
  "subscription-plans": "monetization",
  plans: "monetization",
  coupons: "monetization",
  promotions: "monetization",
  communications: "communications",
  banners: "communications",
  faqs: "communications",
  "email-templates": "communications",
  notifications: "communications",
  moderation: "moderation",
  audit: "audit",
  "audit-trail": "audit",
  "audit-logs": "audit",
  results: "audit",
  "deep-analytics": "analytics",
  "diagnostic-health": "analytics",
  leaderboards: "analytics",
  // Study / content hub segments (StudyMaterialsManager tabs + redirects)
  content: "content",
  "study-materials": "content",
  subjects: "content",
  "subject-relations": "content",
  "subject-hierarchy": "content",
  parts: "content",
  units: "content",
  chapters: "content",
  topics: "content",
  subtopics: "content",
  passages: "content",
  curriculum: "content",
  "content-management": "content",
  "current-affairs": "content",
  blogs: "content",
  blog: "content",
  // Practice + live assessment segments.
  // Backend canonical RBAC vocab has NO "live"/"proctoring" resource — all
  // live operations are enforced as "tests" server-side. These segments map
  // to "tests" here so UI gating matches backend enforcement (least-privilege
  // splits for live rooms, if needed, must be done with tests:* scoping or
  // backend vocab extension, not phantom resources).
  practice: "tests",
  "practice-questions": "tests",
  "live-monitor": "tests",
  live: "tests",
  "live-tests": "tests",
  "live-proctoring": "tests",
  proctoring: "tests",
};

export function getResourceFromSegment(segment = "content") {
  const seg = String(segment).trim().toLowerCase();
  return SEGMENT_TO_RESOURCE[seg] ?? null;
}

export function getResourceFromPath(pathname = "/") {
  const segments = String(pathname).split("/").filter(Boolean);
  if (segments.length <= 1) return "dashboard";
  return getResourceFromSegment(segments[1]);
}

export function hasPermission(userPerms = [], requiredPerm, isSuper = false) {
  if (isSuper) return true;
  const [resource, action] = String(requiredPerm).split(":");
  if (resource === "dashboard") return true;
  if (userPerms.includes("*") || userPerms.includes(requiredPerm)) return true;
  if (!resource || !action) return false;
  // "manage" is UI-gating-only wildcard for a resource (view+create+edit+
  // delete). Backend has no "manage" action — it enforces canonical
  // view|create|edit|delete (+ read/write/update aliases, resource:*).
  if (action === "manage") {
    return (
      userPerms.includes(`${resource}:view`) ||
      userPerms.includes(`${resource}:read`) ||
      userPerms.includes(`${resource}:create`) ||
      userPerms.includes(`${resource}:edit`) ||
      userPerms.includes(`${resource}:write`) ||
      userPerms.includes(`${resource}:*`)
    );
  }
  if (
    userPerms.includes(`${resource}:manage`) ||
    userPerms.includes(`${resource}:*`)
  )
    return true;
  const aliasActions =
    action === "view"
      ? ["read"]
      : action === "read"
        ? ["view"]
        : action === "create"
          ? ["write"]
          : action === "edit"
            ? ["write", "update"]
            : action === "update"
              ? ["edit", "write"]
              : action === "write"
                ? ["create", "edit", "update"]
                : [];
  if (aliasActions.some((act) => userPerms.includes(`${resource}:${act}`)))
    return true;
  if (resource === "system" || resource === "settings") {
    const alt = resource === "system" ? "settings" : "system";
    if (
      userPerms.includes(`${alt}:${action}`) ||
      aliasActions.some((act) => userPerms.includes(`${alt}:${act}`)) ||
      userPerms.includes(`${alt}:*`)
    )
      return true;
  }
  // alias resource
  const aliasRes = RESOURCE_ALIASES[resource];
  if (
    aliasRes &&
    (userPerms.includes(`${aliasRes}:${action}`) ||
      aliasActions.some((act) => userPerms.includes(`${aliasRes}:${act}`)) ||
      userPerms.includes(`${aliasRes}:*`))
  )
    return true;
  return false;
}

/**
 * Shared section/navigation access check matching ProtectedRoute parity:
 * view/read/create/edit/write/manage/* all grant entry to the resource's section.
 */
export function canAccessResource(userPerms = [], resource, isSuper = false) {
  if (isSuper) return true;
  if (!resource) return false;
  if (resource === "dashboard") return true;
  return (
    hasPermission(userPerms, `${resource}:view`, false) ||
    hasPermission(userPerms, `${resource}:read`, false) ||
    hasPermission(userPerms, `${resource}:create`, false) ||
    hasPermission(userPerms, `${resource}:edit`, false) ||
    hasPermission(userPerms, `${resource}:write`, false) ||
    hasPermission(userPerms, `${resource}:manage`, false) ||
    hasPermission(userPerms, `${resource}:*`, false)
  );
}

/**
 * Match requireAdminPermission for these API families, including their
 * raw resource grants. Unlike generic UI hasPermission, manage does not
 * imply a mutation grant. The only special manage fallback is content GET.
 */
export function hasScopedApiPermission(permissions = [], rawResource, action) {
  if (permissions.includes("*")) return true;
  const grouped = rawResource === "moderation" ? "moderation" : "content";
  const actions =
    {
      view: ["view", "read"],
      create: ["create", "write"],
      edit: ["edit", "write", "update"],
      delete: ["delete"],
    }[action] || [];
  if (
    !actions.length ||
    !["stage2", "practice", "moderation"].includes(rawResource)
  )
    return false;
  if (
    grouped === "content" &&
    action === "view" &&
    permissions.includes("content:manage")
  )
    return true;
  return [...new Set([grouped, rawResource])].some(
    (resource) =>
      permissions.includes(`${resource}:*`) ||
      actions.some((verb) => permissions.includes(`${resource}:${verb}`)),
  );
}

export function scopedAdminPageResource(pathname) {
  const path = String(pathname ?? "")
    .split(/[?#]/)[0]
    .replace(/\/+$/, "");
  if (path === "/admin/adaptive-exams") return "stage2";
  if (path === "/admin/moderation") return "moderation";
  return null;
}
