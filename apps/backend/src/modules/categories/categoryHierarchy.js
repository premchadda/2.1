/**
 * Pure helpers for the recursive `test_categories` hierarchy.
 *
 * `test_categories` is a self-referencing tree (`parent_id` -> `id`). The admin
 * CRUD route used to walk it with ad-hoc recursive closures, which made cycle,
 * depth and level handling impossible to test without a database. Everything
 * that can be decided from an in-memory list of rows lives here; the route
 * loads the rows once and applies these checks.
 *
 * Levels are 0-based: a root category is level 0, its child level 1, and so on.
 * MAX_CATEGORY_DEPTH is the maximum allowed level, so a hierarchy may contain
 * at most MAX_CATEGORY_DEPTH + 1 rows on any root-to-leaf path.
 */

export const MAX_CATEGORY_DEPTH = 10;

export class CategoryHierarchyError extends Error {
  constructor(message, code = "CATEGORY_HIERARCHY_INVALID") {
    super(message);
    this.name = "CategoryHierarchyError";
    this.code = code;
    this.status = 400;
  }
}

/** Raw id of a category row (Postgres rows carry both `id` and `_id`). */
export const rawCategoryId = (node) => node?._id ?? node?.id ?? null;

/** Category id as a string so numeric/string ids compare consistently. */
export const categoryId = (node) => {
  const raw = rawCategoryId(node);
  return raw === null || raw === undefined || raw === "" ? null : String(raw);
};

/** Parent id as a string, accepting both camelCase and snake_case rows. */
export const categoryParentId = (node) => {
  const raw = node?.parentId ?? node?.parent_id ?? null;
  return raw === null || raw === undefined || raw === "" ? null : String(raw);
};

/** Stored level, defaulting malformed/missing values to 0 (root). */
export const categoryLevel = (node) => {
  const value = Number(node?.level);
  return Number.isInteger(value) && value >= 0 ? value : 0;
};

export const isCategoryDeleted = (node) =>
  node?.isDeleted === true || node?.is_deleted === true;

export const isCategoryActive = (node) =>
  !isCategoryDeleted(node) && (node?.isActive ?? node?.is_active) !== false;

/**
 * Normalizes a parent id coming from a request body.
 * - undefined stays undefined ("field not provided")
 * - null / "" / "null" / "undefined" become null ("move to root")
 * - anything else keeps its value (trimmed when it is a string)
 */
export const normalizeCategoryParentId = (value) => {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (
      trimmed === "" ||
      trimmed.toLowerCase() === "null" ||
      trimmed.toLowerCase() === "undefined"
    ) {
      return null;
    }
    return trimmed;
  }
  return value;
};

/** Copies rows into a predictable shape without mutating the originals. */
export const normalizeCategoryNodes = (categories = []) =>
  (Array.isArray(categories) ? categories : [])
    .filter((node) => node && typeof node === "object")
    .map((node) => ({
      ...node,
      id: node.id ?? node._id,
      parentId: categoryParentId(node),
      level: categoryLevel(node),
    }));

const indexCategories = (categories) => {
  const nodes = normalizeCategoryNodes(categories);
  const byId = new Map();
  const childrenByParent = new Map();

  for (const node of nodes) {
    const id = categoryId(node);
    if (id !== null && !byId.has(id)) byId.set(id, node);
  }
  for (const node of nodes) {
    const id = categoryId(node);
    const parentId = categoryParentId(node);
    if (id === null || parentId === null || parentId === id) continue;
    if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
    childrenByParent.get(parentId).push(node);
  }

  return { nodes, byId, childrenByParent };
};

const compareCategories = (a, b) =>
  Number(a.displayOrder ?? a.display_order ?? 0) -
    Number(b.displayOrder ?? b.display_order ?? 0) ||
  Number(categoryId(a) ?? 0) - Number(categoryId(b) ?? 0) ||
  String(categoryId(a)).localeCompare(String(categoryId(b)));

/**
 * Builds the nested forest (`children` arrays) from flat rows.
 *
 * Orphans (parent id missing from the input) and rows trapped in a cycle are
 * surfaced as roots instead of being silently dropped, so the admin UI never
 * loses a category because of bad data. Pass `includeOrphans: false` to keep
 * only rows reachable from real roots.
 */
export const buildCategoryTree = (
  categories = [],
  { includeOrphans = true } = {},
) => {
  const { nodes, byId, childrenByParent } = indexCategories(categories);

  const attachChildren = (root) => {
    const visited = new Set([categoryId(root)]);
    const queue = [root];
    while (queue.length > 0) {
      const node = queue.shift();
      const nodeId = categoryId(node);
      const children = [];
      for (const child of childrenByParent.get(nodeId) ?? []) {
        const childId = categoryId(child);
        if (childId === null || visited.has(childId)) continue;
        visited.add(childId);
        children.push({ ...child, children: [] });
      }
      node.children = children;
      queue.push(...children);
    }
    return root;
  };

  const roots = [];
  const orphans = [];
  for (const node of nodes) {
    const parentId = categoryParentId(node);
    const parent = parentId === null ? null : byId.get(parentId);
    if (parentId === null || (!parent && includeOrphans)) {
      roots.push({ ...node, children: [] });
    } else if (parent === node && includeOrphans) {
      orphans.push({ ...node, children: [] });
    }
  }

  const forest = roots.map(attachChildren);

  if (includeOrphans) {
    const attached = new Set();
    const collect = (node) => {
      attached.add(categoryId(node));
      node.children.forEach(collect);
    };
    forest.forEach(collect);

    for (const orphan of orphans) {
      if (attached.has(categoryId(orphan))) continue;
      const built = attachChildren(orphan);
      forest.push(built);
      collect(built);
    }

    // Rows in a parent cycle are unreachable from any root; surface one entry
    // per cycle rather than looping forever or hiding them.
    for (const node of nodes) {
      const id = categoryId(node);
      if (id === null || attached.has(id)) continue;
      const built = attachChildren({ ...node, children: [] });
      forest.push(built);
      collect(built);
    }
  }

  const sortSiblings = (list) => {
    list.sort(compareCategories);
    for (const node of list) sortSiblings(node.children);
  };
  sortSiblings(forest);

  return forest;
};

/** Ancestor ids ordered nearest parent -> root. Cycle and orphan safe. */
export const getAncestorIds = (
  categories,
  id,
  { includeSelf = false, maxDepth = MAX_CATEGORY_DEPTH + 1 } = {},
) => {
  if (id === null || id === undefined) return [];
  const { byId } = indexCategories(categories);
  const start = String(id);
  const ancestors = [];
  const visited = new Set([start]);
  let current = byId.get(start);

  while (current && ancestors.length < maxDepth) {
    const parentId = categoryParentId(current);
    if (parentId === null || visited.has(parentId)) break;
    visited.add(parentId);
    ancestors.push(parentId);
    current = byId.get(parentId);
  }

  return includeSelf ? [start, ...ancestors] : ancestors;
};

/** Descendant ids in breadth-first order. Cycle safe. */
export const getDescendantIds = (
  categories,
  id,
  { includeSelf = false } = {},
) => {
  if (id === null || id === undefined) return [];
  const { childrenByParent } = indexCategories(categories);
  const start = String(id);
  const descendants = [];
  const visited = new Set([start]);
  const queue = [...(childrenByParent.get(start) ?? [])];

  while (queue.length > 0) {
    const node = queue.shift();
    const nodeId = categoryId(node);
    if (nodeId === null || visited.has(nodeId)) continue;
    visited.add(nodeId);
    descendants.push(nodeId);
    queue.push(...(childrenByParent.get(nodeId) ?? []));
  }

  return includeSelf ? [start, ...descendants] : descendants;
};

/**
 * Level of every node in the subtree rooted at `id`, including the root,
 * when that root sits at `baseLevel`. Used both for the depth check and for
 * the single set-based UPDATE that keeps descendants consistent.
 */
export const getSubtreeLevels = (categories, id, baseLevel = 0) => {
  if (id === null || id === undefined) return [];
  const { byId, childrenByParent } = indexCategories(categories);
  const start = String(id);
  const numericBase = Number(baseLevel);
  const startLevel =
    Number.isInteger(numericBase) && numericBase >= 0 ? numericBase : 0;
  const levels = [];
  const visited = new Set([start]);
  const queue = [
    { id: start, node: byId.get(start) ?? { id: start }, level: startLevel },
  ];

  while (queue.length > 0) {
    const entry = queue.shift();
    levels.push(entry);
    for (const child of childrenByParent.get(entry.id) ?? []) {
      const childId = categoryId(child);
      if (childId === null || visited.has(childId)) continue;
      visited.add(childId);
      queue.push({ id: childId, node: child, level: entry.level + 1 });
    }
  }

  return levels;
};

/** Validates a level against the single depth cap. Returns the number. */
export const validateDepth = (
  level,
  { maxDepth = MAX_CATEGORY_DEPTH } = {},
) => {
  const value = Number(level);
  if (!Number.isInteger(value) || value < 0) {
    throw new CategoryHierarchyError(
      "Category level must be a non-negative integer",
      "CATEGORY_LEVEL_INVALID",
    );
  }
  if (value > maxDepth) {
    throw new CategoryHierarchyError(
      `Category hierarchy cannot be deeper than ${maxDepth} levels`,
      "CATEGORY_DEPTH_EXCEEDED",
    );
  }
  return value;
};

/**
 * Level for a child of `parent` (0 when there is no parent).
 *
 * When the full graph is supplied the parent's REAL depth is used instead of
 * its stored `level`, so a stale level on the parent cannot be copied down.
 */
export const deriveCategoryLevel = (
  parent,
  { categories = null, maxDepth = MAX_CATEGORY_DEPTH } = {},
) => {
  if (parent === null || parent === undefined) {
    return validateDepth(0, { maxDepth });
  }
  const parentId = categoryId(parent);
  const parentIsIndexed =
    parentId !== null &&
    Array.isArray(categories) &&
    categories.some((node) => categoryId(node) === parentId);
  const level = parentIsIndexed
    ? getAncestorIds(categories, parentId).length + 1
    : categoryLevel(parent) + 1;
  return validateDepth(level, { maxDepth });
};

/** Throws when `parentId` is the node itself or one of its descendants. */
export const assertNoCycle = (categories, id, parentId) => {
  if (parentId === null || parentId === undefined || parentId === "") {
    return true;
  }
  const nodeId = String(id);
  const target = String(parentId);
  if (target === nodeId) {
    throw new CategoryHierarchyError(
      "Cannot set a category as its own parent",
      "CATEGORY_SELF_PARENT",
    );
  }
  if (getDescendantIds(categories, nodeId).includes(target)) {
    throw new CategoryHierarchyError(
      "Cannot set a descendant category as parent (circular reference)",
      "CATEGORY_CYCLE",
    );
  }
  return true;
};

/** Throws unless the parent exists and is active (unless explicitly allowed). */
export const assertParentAvailable = (
  categories,
  parentId,
  { allowDeleted = false, allowInactive = false } = {},
) => {
  const target = String(parentId);
  const parent = normalizeCategoryNodes(categories).find(
    (node) => categoryId(node) === target,
  );
  if (!parent) {
    throw new CategoryHierarchyError(
      "Parent category not found",
      "CATEGORY_PARENT_NOT_FOUND",
    );
  }

  const deleted = isCategoryDeleted(parent);
  const active = (parent.isActive ?? parent.is_active) !== false;
  if (
    (deleted && !allowDeleted) ||
    (!active && !allowInactive && !allowDeleted)
  ) {
    throw new CategoryHierarchyError(
      "Parent category is inactive or has been deleted",
      "CATEGORY_PARENT_UNAVAILABLE",
    );
  }
  return parent;
};

/**
 * Ensures moving the subtree rooted at `id` to `level` keeps every descendant
 * within the cap. Returns the computed [{ id, node, level }] entries.
 */
export const assertSubtreeDepth = (
  categories,
  id,
  level,
  { maxDepth = MAX_CATEGORY_DEPTH } = {},
) => {
  const levels = getSubtreeLevels(
    categories,
    id,
    validateDepth(level, { maxDepth }),
  );
  const deepest = levels.reduce((max, entry) => Math.max(max, entry.level), 0);
  validateDepth(deepest, { maxDepth });
  return levels;
};
