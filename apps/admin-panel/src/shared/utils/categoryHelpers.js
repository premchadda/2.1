/**
 * Category Helper Utilities for Admin Panel
 * Centralized helpers for category labels, hierarchy path resolution, and dropdown formatting.
 */
import {
  coerceArray,
  getEntityId,
  idsEqual,
  normalizeKey,
} from "./questionHelpers.js";

/**
 * Returns a human-readable label for a category object.
 * @param {Object} category
 * @returns {string}
 */
export const getCategoryLabel = (category) =>
  category?.label ||
  category?.name ||
  category?.slug ||
  category?.categoryId ||
  category?.id ||
  "Not linked";

/**
 * Traverses parent categories to construct an ancestor path array.
 * @param {string|number} categoryId
 * @param {Array} flatCategories
 * @returns {Array}
 */
export const getCategoryPath = (categoryId, flatCategories = []) => {
  const path = [];
  const visited = new Set();
  let current = flatCategories.find((cat) =>
    [cat.id, cat._id, cat.slug, cat.categoryId].some((value) =>
      idsEqual(value, categoryId),
    ),
  );
  while (current && path.length < 10) {
    const id = String(getEntityId(current) || "");
    if (visited.has(id)) break;
    visited.add(id);
    path.unshift(current);
    const parentId = current.parentId || current.parent_id;
    if (!parentId) break;
    current = flatCategories.find(
      (cat) => idsEqual(cat.id, parentId) || idsEqual(cat._id, parentId),
    );
  }
  return path;
};

/**
 * Returns a slash-delimited ancestor path string (e.g., "Parent / Child").
 * @param {string|number} categoryId
 * @param {Array} flatCategories
 * @returns {string}
 */
export const getCategoryPathLabel = (categoryId, flatCategories = []) => {
  const path = getCategoryPath(categoryId, flatCategories);
  return path.map((cat) => getCategoryLabel(cat)).join(" / ") || "Not linked";
};

/** Maximum drill-down depth rendered by category cascades. */
export const MAX_CATEGORY_CASCADE_DEPTH = 10;

/** Sorted active children of parentId in a flat category list. */
export const getCategoryChildren = (flatCategories = [], parentId) => {
  if (parentId === null || parentId === undefined || parentId === "") return [];
  return (Array.isArray(flatCategories) ? flatCategories : [])
    .filter(
      (cat) =>
        String(cat.parentId || cat.parent_id || "") === String(parentId) &&
        cat.isActive !== false,
    )
    .sort(
      (a, b) =>
        (a.displayOrder || a.display_order || a.order || 0) -
        (b.displayOrder || b.display_order || b.order || 0),
    );
};

/**
 * Options for every visible drill level under rootId, following the
 * selected path. Level 0 is the children of the root; level N is the
 * children of selectedPath[N-1]. Stops at the first empty level or the
 * cascade depth cap, so arbitrarily deep trees render as many rows as
 * the selected branch actually has.
 */
export const buildCategoryLevelOptions = (
  flatCategories = [],
  rootId,
  selectedPath = [],
) => {
  const levels = [];
  let parentId = rootId;
  for (let depth = 0; depth < MAX_CATEGORY_CASCADE_DEPTH; depth++) {
    if (parentId === null || parentId === undefined || parentId === "") break;
    const options = getCategoryChildren(flatCategories, parentId);
    if (!options.length) break;
    levels.push(options);
    parentId = selectedPath[depth];
  }
  return levels;
};

export const getSeriesStageScopes = (category) =>
  category?.seriesStageScopes !== undefined
    ? category.seriesStageScopes
    : (category?.series_stage_scopes ?? null);

export const getTestCategoryRecord = (categoryId, categories) =>
  categoryId == null || categoryId === ""
    ? undefined
    : categories.find((category) =>
        [category.id, category._id, category.slug, category.categoryId].some(
          (id) => idsEqual(id, categoryId),
        ),
      );

const scopeIds = (value) =>
  typeof value === "string" && /^\d+$/.test(value.trim())
    ? [value]
    : coerceArray(value);

export const getTestStageIds = (stageId, stageIds) => [
  ...new Set(
    [stageId, ...scopeIds(stageIds)]
      .map(Number)
      .filter((id) => Number.isSafeInteger(id) && id > 0),
  ),
];

const isExactScopeMatch = (scopes, seriesId, stageIds) =>
  Boolean(seriesId) &&
  stageIds.length > 0 &&
  stageIds.every((stageId) =>
    scopes.some(
      (pair) =>
        idsEqual(pair.seriesId ?? pair.series_id, seriesId) &&
        idsEqual(pair.stageId ?? pair.stage_id, stageId),
    ),
  );

export const isTestCategoryEligible = (
  category,
  seriesId,
  stageIds,
  categories = [],
) => {
  if (!category) return true;
  const selectedScopes = getSeriesStageScopes(category);
  if (!Array.isArray(selectedScopes)) {
    const legacySeries = scopeIds(
      category.testSeriesId ??
        category.test_series_id ??
        category.test_series_ids,
    );
    const legacyStages = scopeIds(category.stageIds ?? category.stage_ids);
    if (
      legacySeries.length &&
      !legacySeries.some((id) => idsEqual(id, seriesId))
    )
      return false;
    if (
      legacyStages.length &&
      (!stageIds.length ||
        !stageIds.every((id) =>
          legacyStages.some((stageId) => idsEqual(stageId, id)),
        ))
    )
      return false;
  }

  const seen = new Set();
  let current = category;
  while (current) {
    const id = String(getEntityId(current));
    if (
      seen.has(id) ||
      current.isActive === false ||
      current.is_active === false ||
      current.isDeleted ||
      current.is_deleted ||
      current.deletedAt ||
      current.deleted_at
    )
      return false;
    seen.add(id);
    const scopes = getSeriesStageScopes(current);
    if (Array.isArray(scopes) && !isExactScopeMatch(scopes, seriesId, stageIds))
      return false;
    const parentId = current.parentId ?? current.parent_id;
    if (!parentId) return true;
    current = categories.find((parent) =>
      idsEqual(getEntityId(parent), parentId),
    );
  }
  return false;
};

export const getEligibleCategoryBranches = (
  options,
  categories,
  seriesId,
  stageIds,
) => {
  const visible = new Set();
  for (const category of options) {
    if (!isTestCategoryEligible(category, seriesId, stageIds, categories))
      continue;
    for (const node of getCategoryPath(getEntityId(category), categories)) {
      visible.add(String(getEntityId(node)));
    }
  }
  return options.filter((category) =>
    visible.has(String(getEntityId(category))),
  );
};

export const TEST_CATEGORY_TAB_IDS = ["mock-tests", "pyp", "live-tests"];

/**
 * Determines whether a category is a Top-level / Test Category or Subcategory.
 * @param {Object} category
 * @returns {"top" | "sub"}
 */
export const getCategoryKind = (category) => {
  const parentId = category?.parentId ?? category?.parent_id;
  const level = Number(category?.level ?? 0);
  return !parentId || parentId === "" || parentId === 0 || level === 0
    ? "top"
    : "sub";
};

/**
 * Returns a display prefix tag: "[T]" for Top category, "[S]" (or "[S2]", etc.) for Subcategory.
 * @param {Object} category
 * @param {number} [depth]
 * @returns {string}
 */
export const getCategoryPrefixTag = (category, depth) => {
  const d =
    depth !== undefined
      ? depth
      : Number(category?.level) ||
        (getCategoryKind(category) === "top" ? 0 : 1);
  if (d === 0) return "[T]";
  return d > 1 ? `[S${d}]` : "[S]";
};

/**
 * Normalized aliases of the three top-level test-category roots, used to map a
 * linked category row back to its tab group.
 */
const TEST_CATEGORY_ROOT_ALIASES = {
  "mock-tests": ["mock-tests", "mock", "mock-test", "mocks", "mocks-tests"],
  pyp: [
    "pyp",
    "pyps",
    "pyq",
    "pyqs",
    "previous-year",
    "previous-year-paper",
    "previous-year-papers",
    "previous-year-questions",
  ],
  "live-tests": ["live-tests", "live", "live-test", "live-mock", "live-mocks"],
};

/**
 * Resolves the top-level group (Mock Tests / Previous Year Papers / Live Tests)
 * a test belongs to.
 *
 * `tests.type` is deliberately NOT trusted: it is a legacy column that stores an
 * access tier ("Pro"/"Free") on most rows, so it is only honoured when it already
 * holds one of the group ids. Otherwise the linked test-category root decides,
 * which is what the list tabs, the subcategory cascade and the Linked
 * Relationships panel already key off. Returns null when neither resolves, so
 * callers can fall back instead of guessing.
 *
 * @param {{type?: string, isLive?: boolean, categoryId?: string|number}} test
 * @param {Array} flatCategories
 * @returns {"mock-tests"|"pyp"|"live-tests"|null}
 */
export const resolveTestCategoryTabId = (
  { type, isLive, categoryId } = {},
  flatCategories = [],
) => {
  if (isLive) return "live-tests";
  const normalizedType = normalizeKey(type);
  if (TEST_CATEGORY_TAB_IDS.includes(normalizedType)) return normalizedType;
  if (categoryId === null || categoryId === undefined || categoryId === "") {
    return null;
  }
  const [root] = getCategoryPath(categoryId, flatCategories);
  if (!root) return null;
  const rootKeys = [
    root.id,
    root._id,
    root.slug,
    root.categoryId,
    root.name,
    root.label,
  ]
    .filter(Boolean)
    .map(normalizeKey);
  return (
    TEST_CATEGORY_TAB_IDS.find((tabId) =>
      rootKeys.some((key) => TEST_CATEGORY_ROOT_ALIASES[tabId].includes(key)),
    ) || null
  );
};

export default {
  getCategoryLabel,
  getCategoryPath,
  getCategoryPathLabel,
  resolveTestCategoryTabId,
  getCategoryKind,
  getCategoryPrefixTag,
  TEST_CATEGORY_TAB_IDS,
};

const comparableIds = (items = []) => [...new Set(items.map(String))].sort();
const comparablePairs = (pairs) =>
  Array.isArray(pairs)
    ? comparableIds(
        pairs.map(
          (pair) =>
            `${pair.seriesId ?? pair.series_id}:${pair.stageId ?? pair.stage_id}`,
        ),
      )
    : null;
const sameValues = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function getChangedCategoryLinks(initial, current) {
  const changes = {};
  const parentKey = (id) => String(id ?? "");
  if (parentKey(current.parentId) !== parentKey(initial.parentId)) {
    changes.parentId = current.parentId || null;
  }
  if (
    !sameValues(
      comparablePairs(initial.seriesStageScopes),
      comparablePairs(current.seriesStageScopes),
    )
  ) {
    changes.seriesStageScopes = current.seriesStageScopes;
  }
  if (!Array.isArray(current.seriesStageScopes)) {
    for (const field of ["stageIds", "testSeriesId"]) {
      if (!sameValues(comparableIds(initial[field]), comparableIds(current[field]))) {
        changes[field] = current[field];
      }
    }
  }
  return changes;
}
