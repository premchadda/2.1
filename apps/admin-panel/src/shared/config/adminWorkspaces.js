import adminNavConfig, {
  getNavItemByPath,
  matchesNavPath,
} from "./adminNavConfig";

export const MANAGEMENT = "management";
export const CONTENT_BUILDER = "content-builder";

export const WORKSPACE_LABELS = {
  [MANAGEMENT]: "Management",
  [CONTENT_BUILDER]: "Content Builder",
};

const contentGroups = new Set([
  "exams-categories",
  "assessments-quizzes",
  "study-materials",
]);
const itemOwners = {
  "live-monitor": MANAGEMENT,
  faq: MANAGEMENT,
};

const mobileShortcuts = {
  [MANAGEMENT]: [
    ["Home", ["dashboard"]],
    ["Reports", ["analytics", "results"]],
    ["Users", ["users-permissions", "enrollments"]],
    ["Site", ["banners", "navigation", "faq"]],
    ["System", ["system-health", "settings", "backups"]],
  ],
  [CONTENT_BUILDER]: [
    ["Home", ["dashboard"]],
    [
      "Exams",
      [
        "exam-info",
        "exam-categories",
        "exam-seasons",
        "stages",
        "categories",
        "sections",
      ],
    ],
    ["Tests", ["tests", "ai-test-builder", "test-series"]],
    ["Bank", ["questions", "question-intelligence"]],
    [
      "Content",
      [
        "study-materials-manager",
        "content-management",
        "blogs",
        "diagnostic-health",
      ],
    ],
  ],
};

export function workspaceHome(mode) {
  return mode === CONTENT_BUILDER
    ? "/admin?workspace=content-builder"
    : "/admin";
}

export function workspaceForLocation({ pathname, search }) {
  if (matchesNavPath("/admin", pathname)) {
    return new URLSearchParams(search).get("workspace") === CONTENT_BUILDER
      ? CONTENT_BUILDER
      : MANAGEMENT;
  }

  const item = getNavItemByPath(pathname);
  if (!item) return MANAGEMENT;
  if (matchesNavPath("/admin/diagnostic-health", pathname))
    return CONTENT_BUILDER;

  const group = adminNavConfig.categories.find(({ items }) =>
    items.some(({ id }) => id === item.id),
  );
  return (
    itemOwners[item.id] ??
    (contentGroups.has(group?.id) ? CONTENT_BUILDER : MANAGEMENT)
  );
}

// Use the existing permission-filtered groups as our only source of links.
export function categoriesForWorkspace(categories, mode) {
  const grouped = [];
  const moved = [];
  for (const group of categories) {
    const items = [];
    for (const item of group.items) {
      if (item.id === "dashboard") {
        items.push({ ...item, path: workspaceHome(mode) });
        continue;
      }
      const owner =
        itemOwners[item.id] ??
        (contentGroups.has(group.id) ? CONTENT_BUILDER : MANAGEMENT);
      if (item.id === "system-health") {
        const diagnostic = item.views.find(
          (view) => view.id === "diagnostic-health",
        );
        if (mode === CONTENT_BUILDER && diagnostic) {
          moved.push({
            ...group,
            id: "content-quality",
            name: "Content Quality",
            isTopLevel: true,
            items: [{ ...diagnostic, views: [] }],
          });
        } else if (mode === MANAGEMENT) {
          const views = item.views.filter(
            (view) => view.id !== "diagnostic-health",
          );
          if (views.length) items.push({ ...item, path: views[0].path, views });
        }
        continue;
      }
      if (owner !== mode) continue;
      if (item.id === "live-monitor" || item.id === "faq") {
        moved.push({
          ...group,
          id: item.id,
          name: item.name,
          isTopLevel: true,
          items: [item],
        });
      } else {
        items.push(item);
      }
    }
    if (items.length) grouped.push({ ...group, items });
  }
  return [...grouped, ...moved];
}

export function mobileWorkspaceLinks(categories, mode) {
  const items = categories.flatMap((group) => group.items);
  return mobileShortcuts[mode].flatMap(([label, ids]) => {
    const candidates = items.filter((item) => ids.includes(item.id));
    const destination = ids
      .map((id) => candidates.find((item) => item.id === id))
      .find(Boolean);
    return destination
      ? [{ ...destination, label, activeIds: candidates.map(({ id }) => id) }]
      : [];
  });
}

export function workspaceCanRestore(categories, route) {
  if (typeof route !== "string" || !route.startsWith("/admin")) return false;
  const pathname = route.split(/[?#]/, 1)[0];
  return categories.some(({ items }) =>
    items.some(
      ({ path, views }) =>
        matchesNavPath(path.split("?")[0], pathname) ||
        views.some((view) => matchesNavPath(view.path, pathname)),
    ),
  );
}
