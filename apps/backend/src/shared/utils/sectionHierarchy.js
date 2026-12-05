/**
 * Pure helpers for the paper > session > section > part > module hierarchy.
 * The SQL ancestor walk lives in admin-sections.js; everything that can be
 * decided without the database lives here so it can be tested directly.
 */

export const SECTION_COMPONENT_LEVELS = [
  "paper",
  "session",
  "section",
  "part",
  "module",
];

export const SECTION_LEVEL_RANK = Object.fromEntries(
  SECTION_COMPONENT_LEVELS.map((level, index) => [level, index]),
);

/** Rows (any order) -> nested tree preserving input order for siblings. */
export const buildSectionTree = (rows = []) => {
  const nodes = new Map(
    rows.map((row) => [Number(row.id), { ...row, children: [] }]),
  );
  const roots = [];
  for (const node of nodes.values()) {
    const parent = node.parent_id ? nodes.get(Number(node.parent_id)) : null;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
};

/** Ancestor rows ordered child -> root -> "Root / Child" display path. */
export const joinSectionPath = (ancestors = []) =>
  ancestors
    .map((row) => row?.name)
    .filter(Boolean)
    .reverse()
    .join(" / ");

/** True when currentId appears among the ancestors of the proposed parent. */
export const createsSectionCycle = (ancestors = [], currentId) =>
  currentId != null &&
  ancestors.some((row) => Number(row?.id) === Number(currentId));

/**
 * Validates that a parent belongs to the same test/series/stage scope.
 * Undefined scope fields are ignored (partial updates).
 */
export const sectionScopeMismatch = (parent = {}, scope = {}) =>
  ["test_id", "test_series_id", "stage_id"].find(
    (field) =>
      scope[field] !== undefined &&
      Number(parent[field] ?? 0) !== Number(scope[field] ?? 0),
  ) ?? null;
