import {
  saveCategoryAssignments,
  getScopedCategoryTree,
} from "../../modules/tests/scopedCategories.js";
import express from "express";
import {
  checkScopedCategoryAncestry,
  indexScopedCategories,
} from "../../modules/categories/scopedCategoryAncestry.js";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import logger from "../../infrastructure/logger/logger.js";
import { validateSeriesStageScopes } from "../../modules/tests/categoryScope.js";
import {
  CategoryHierarchyError,
  assertNoCycle,
  assertParentAvailable,
  assertSubtreeDepth,
  buildCategoryTree,
  deriveCategoryLevel,
  normalizeCategoryParentId,
  validateDepth,
} from "../../modules/categories/categoryHierarchy.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { invalidateCurriculumCaches } from "../../utils/cache.js";

const invalidateCategoryCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("admin-test-categories"),
    invalidateResponseCache("test-categories"),
    invalidateResponseCache("test-categories-tree"),
    invalidateResponseCache("test-categories-roots"),
    invalidateResponseCache("exam-categories"),
    invalidateResponseCache("admin-test-series-list"),
    invalidateResponseCache("curriculum"),
    invalidateCurriculumCaches(),
  ]).catch(() => {});
};

// Serialize hierarchy writers so concurrent A→B and B→A moves cannot
// both pass validation against an old graph. The lock releases on commit.
const withCategoryMutation = (fn) =>
  dbHelpers.withTransaction(async (client) => {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      ["test_categories:hierarchy"],
    );
    return fn(client);
  });

class CategoryMutationError extends Error {
  constructor(status, body) {
    super(body.message);
    this.status = status;
    this.body = body;
  }
}

const rejectCategoryMutation = (status, body) => {
  throw new CategoryMutationError(status, { success: false, ...body });
};

// Send the success response and invalidate only after COMMIT (which may fail
// on deferred constraints). Validation errors throw so even preceding writes
// are rolled back rather than committed by an early response.
const categoryMutationHandler = (status, mutate) =>
  asyncHandler(async (req, res) => {
    let data;
    try {
      data = await withCategoryMutation((client) => mutate(req, client));
    } catch (error) {
      if (error instanceof CategoryMutationError)
        return res.status(error.status).json(error.body);
      if (error instanceof CategoryHierarchyError)
        return res.status(error.status).json({
          success: false,
          message: error.message,
          code: error.code,
        });
      throw error;
    }
    await invalidateCategoryCaches();
    res.status(status).json({ success: true, data });
  });

// The hierarchy is small (tens of rows), so mutations load it once and run
// every ancestor/descendant/level check in memory. This replaces the old
// per-descendant updateById loop with a single set-based query.
const CATEGORY_GRAPH_LIMIT = 10000;

const loadCategoryGraph = async (client) => {
  const { rows } = await client.query(
    `SELECT id, parent_id, is_deleted, is_active, level
     FROM test_categories ORDER BY id LIMIT $1`,
    [CATEGORY_GRAPH_LIMIT + 1],
  );
  if (rows.length > CATEGORY_GRAPH_LIMIT)
    throw new CategoryHierarchyError(
      "Category hierarchy is too large to update safely",
      "CATEGORY_GRAPH_LIMIT_EXCEEDED",
    );
  return rows;
};

const hierarchyFailure = (error) => {
  if (error instanceof CategoryHierarchyError) {
    return {
      status: error.status || 400,
      error: error.message,
      code: error.code,
    };
  }
  throw error;
};

const validateNewCategoryParent = (categories, parentId) => {
  try {
    const parent =
      parentId === null ? null : assertParentAvailable(categories, parentId);
    return { parent, level: deriveCategoryLevel(parent, { categories }) };
  } catch (error) {
    return hierarchyFailure(error);
  }
};

const validateCategoryReparent = (categories, id, parentId) => {
  try {
    assertNoCycle(categories, id, parentId);
    const parent =
      parentId === null ? null : assertParentAvailable(categories, parentId);
    const level = deriveCategoryLevel(parent, { categories });
    const subtree = assertSubtreeDepth(categories, id, level);
    return { parent, level, subtree };
  } catch (error) {
    return hierarchyFailure(error);
  }
};

// One UPDATE for the whole subtree instead of one round-trip per descendant.
const applySubtreeLevels = async (client, levels, updatedAt) => {
  const ids = [];
  const nextLevels = [];
  for (const entry of levels) {
    const rawId = entry.node?.id ?? entry.node?._id ?? entry.id;
    const numericId = Number(rawId);
    if (!Number.isInteger(numericId) || numericId <= 0) continue;
    ids.push(numericId);
    nextLevels.push(entry.level);
  }
  if (ids.length === 0) return 0;

  const { rowCount } = await client.query(
    `UPDATE test_categories AS tc
     SET level = subtree.level, updated_at = $3
     FROM unnest($1::int[], $2::int[]) AS subtree(id, level)
     WHERE tc.id = subtree.id AND tc.level IS DISTINCT FROM subtree.level`,
    [ids, nextLevels, updatedAt],
  );
  return rowCount || 0;
};

const router = express.Router();

router.use(protect);
router.use(admin);

const readScopeInput = (body) => {
  if (Object.hasOwn(body, "series_stage_scopes"))
    return body.series_stage_scopes;
  return body.seriesStageScopes;
};

const validateScopeInput = async (body, client) => {
  const input = readScopeInput(body);
  if (input === undefined) return {};
  const { rows } = await client.query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'test_categories'
       AND column_name = 'series_stage_scopes'
       AND to_regclass('public.series_stage_categories') IS NOT NULL`,
  );
  if (!rows.length) {
    return {
      status: 409,
      error: "Exact series and stage scope is not available in this database",
    };
  }
  const result = await validateSeriesStageScopes(client, input);
  return result.error ? { ...result, status: 400 } : result;
};

router.get(
  "/test-categories/scoped",
  asyncHandler(async (req, res) => {
    const seriesId = Number(req.query.seriesId),
      stageId = Number(req.query.stageId);
    if (
      !Number.isSafeInteger(seriesId) ||
      seriesId <= 0 ||
      !Number.isSafeInteger(stageId) ||
      stageId <= 0
    )
      return res
        .status(400)
        .json({ success: false, message: "seriesId and stageId are required" });
    const data = await getScopedCategoryTree(pool, seriesId, stageId);
    res.json({ success: true, data });
  }),
);
router.put(
  "/test-categories/:id/scoped",
  asyncHandler(async (req, res) => {
    const seriesId = Number(req.body.seriesId ?? req.body.series_id),
      stageId = Number(req.body.stageId ?? req.body.stage_id);
    const categoryId = Number(req.params.id);
    if (!Number.isSafeInteger(categoryId) || categoryId <= 0)
      return res
        .status(400)
        .json({ success: false, message: "Invalid category" });
    const parentId =
      req.body.parentCategoryId ?? req.body.parent_category_id ?? null;
    if (
      parentId !== null &&
      (!Number.isSafeInteger(Number(parentId)) ||
        Number(parentId) <= 0 ||
        Number(parentId) === categoryId)
    )
      return res
        .status(400)
        .json({ success: false, message: "Invalid scoped parent" });
    const localLabel = req.body.localLabel ?? req.body.local_label ?? null;
    const visible = req.body.isVisible ?? req.body.is_visible ?? true;
    const sortOrder = req.body.sortOrder ?? req.body.sort_order ?? 0;
    if (
      (localLabel !== null &&
        (typeof localLabel !== "string" || localLabel.length > 255)) ||
      typeof visible !== "boolean" ||
      !Number.isSafeInteger(sortOrder)
    )
      return res.status(400).json({
        success: false,
        message: "Invalid scoped label, visibility or order",
      });
    await withCategoryMutation(async (client) => {
      const valid = await validateSeriesStageScopes(client, [
        { seriesId, stageId },
      ]);
      if (valid.error) {
        const e = new Error(valid.error);
        e.statusCode = 400;
        throw e;
      }
      const tree = await getScopedCategoryTree(client, seriesId, stageId);
      const stageNodes =
        indexScopedCategories(tree).get(String(stageId)) ?? new Map();
      stageNodes.set(String(categoryId), {
        parent_id: parentId,
        is_visible: visible,
      });
      if (
        !checkScopedCategoryAncestry(stageNodes, categoryId, {
          requireVisible: false,
        })
      ) {
        const e = new Error("Scoped parent is missing or cyclic");
        e.statusCode = 400;
        throw e;
      }
      await client.query(
        `INSERT INTO series_stage_categories(series_id,stage_id,category_id,local_label,parent_category_id,is_visible,sort_order)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(series_id,stage_id,category_id) DO UPDATE
      SET local_label=$4,parent_category_id=$5,is_visible=$6,sort_order=$7`,
        [
          seriesId,
          stageId,
          categoryId,
          localLabel,
          parentId,
          visible,
          sortOrder,
        ],
      );
    });
    await invalidateCategoryCaches();
    res.json({ success: true });
  }),
);

// ===== TEST CATEGORIES MANAGEMENT (Hierarchical) =====
// ===== Category templates (reusable subtrees) =====

router.get(
  "/test-categories/templates",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, description, created_at, updated_at
       FROM category_templates ORDER BY created_at DESC`,
    );
    res.json({ success: true, data: rows });
  }),
);

router.post(
  "/test-categories/templates",
  asyncHandler(async (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (!name) {
      return res
        .status(400)
        .json({ success: false, message: "Template name is required" });
    }
    const rootId = req.body?.rootId ?? req.body?.root_id ?? null;
    const graph = await loadCategoryGraph();
    const forest = buildCategoryTree(graph);
    let rootNode = null;
    const findNode = (nodes) => {
      for (const node of nodes) {
        if (rootId != null && String(node.id ?? node._id) === String(rootId)) {
          rootNode = node;
          return true;
        }
        if (findNode(node.children || [])) return true;
      }
      return false;
    };
    findNode(forest);
    rootNode = rootNode || forest[0] || null;
    if (!rootNode) {
      return res.status(400).json({
        success: false,
        message: "No category tree found to save as template",
      });
    }
    const serialize = (node) => ({
      name: node.name,
      slug: node.slug || null,
      icon: node.icon || "",
      description: node.description || "",
      children: (node.children || []).map(serialize),
    });
    const { rows } = await pool.query(
      `INSERT INTO category_templates (name, description, tree, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [
        name,
        req.body?.description ? String(req.body.description) : null,
        JSON.stringify(serialize(rootNode)),
        req.user?.id ?? null,
      ],
    );
    res.status(201).json({ success: true, data: rows[0] });
  }),
);

router.post(
  "/test-categories/templates/:id/apply",
  categoryMutationHandler(200, async (req, client) => {
    const { rows: templateRows } = await client.query(
      "SELECT * FROM category_templates WHERE id = $1",
      [req.params.id],
    );
    if (!templateRows.length)
      rejectCategoryMutation(404, { message: "Template not found" });

    const tree =
      typeof templateRows[0].tree === "string"
        ? JSON.parse(templateRows[0].tree)
        : templateRows[0].tree;
    const parentId =
      normalizeCategoryParentId(req.body?.parentId ?? req.body?.parent_id) ??
      null;
    const stageIds = Array.isArray(req.body?.stageIds)
      ? req.body.stageIds
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0)
      : [];
    const scope = await validateScopeInput(req.body ?? {}, client);
    if (scope.error)
      rejectCategoryMutation(scope.status, { message: scope.error });
    const scopedFields =
      scope.scopes === undefined
        ? {}
        : {
            seriesStageScopes:
              scope.scopes === null ? null : JSON.stringify(scope.scopes),
          };
    const conflictMode = ["skip", "overwrite", "fail"].includes(
      req.body?.conflictMode,
    )
      ? req.body.conflictMode
      : "skip";

    const graph = parentId === null ? [] : await loadCategoryGraph(client);
    const validation = validateNewCategoryParent(graph, parentId);
    if (validation.error)
      rejectCategoryMutation(validation.status, {
        message: validation.error,
        code: validation.code,
      });

    let createdCount = 0;
    let skippedCount = 0;
    let updatedCount = 0;
    const applyNode = async (node, currentParentId, level) => {
      validateDepth(level);
      let nodeId = null;
      if (node.slug) {
        const existing = await client.query(
          `SELECT id FROM test_categories
             WHERE parent_id IS NOT DISTINCT FROM $1 AND slug = $2
               AND NOT COALESCE(is_deleted, false) LIMIT 1`,
          [currentParentId, node.slug],
        );
        nodeId = existing.rows[0]?.id ?? null;
      }
      let changed = false;
      const detail = {
        name: node.name,
        icon: node.icon || "",
        description: node.description || "",
        ...scopedFields,
      };
      if (nodeId !== null) {
        if (conflictMode === "fail")
          rejectCategoryMutation(409, {
            message: `Category slug ${node.slug} already exists under the target parent`,
            code: "TEMPLATE_CONFLICT",
          });
        if (conflictMode === "overwrite") {
          await dbHelpers.updateById(
            "testCategories",
            nodeId,
            { ...detail, ...(stageIds.length ? { stageIds } : {}) },
            client,
          );
          changed = true;
          updatedCount++;
        } else {
          skippedCount++;
        }
      } else {
        const created = await dbHelpers.insertOne(
          "testCategories",
          {
            ...detail,
            slug: node.slug || undefined,
            parentId: currentParentId,
            level,
            stageIds,
          },
          client,
        );
        nodeId = created?.id ?? created?._id;
        changed = true;
        createdCount++;
      }
      if (changed && scope.scopes !== undefined)
        await saveCategoryAssignments(client, nodeId, scope.scopes);
      for (const child of node.children || [])
        await applyNode(child, nodeId, level + 1);
    };
    await applyNode(tree, parentId, validation.level);
    return {
      createdCount,
      skippedCount,
      updatedCount,
      warnings: [],
      conflictMode,
    };
  }),
);

router.post(
  "/test-categories/templates/:id/clone",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      "SELECT * FROM category_templates WHERE id = $1",
      [req.params.id],
    );
    if (!rows.length) {
      return res
        .status(404)
        .json({ success: false, message: "Template not found" });
    }
    const source = rows[0];
    const name = String(req.body?.name || `${source.name} (Copy)`).trim();
    const { rows: inserted } = await pool.query(
      `INSERT INTO category_templates (name, description, tree, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [
        name,
        source.description,
        JSON.stringify(source.tree),
        req.user?.id ?? null,
      ],
    );
    res.status(201).json({ success: true, data: inserted[0] });
  }),
);

router.delete(
  "/test-categories/templates/:id",
  asyncHandler(async (req, res) => {
    const { rowCount } = await pool.query(
      "DELETE FROM category_templates WHERE id = $1",
      [req.params.id],
    );
    if (!rowCount) {
      return res
        .status(404)
        .json({ success: false, message: "Template not found" });
    }
    res.json({ success: true, message: "Template deleted" });
  }),
);

router.get(
  "/test-categories",
  responseCache("admin-test-categories", 60),
  asyncHandler(async (req, res) => {
    const { parentId, includeInactive } = req.query;
    const query = {};

    const shouldIncludeInactive =
      includeInactive === "true" || includeInactive === true;

    if (shouldIncludeInactive) {
      query.includeInactive = true;
    } else {
      query.isActive = true;
    }

    if (parentId !== undefined) {
      query.parentId = parentId === "null" || parentId === "" ? null : parentId;
    }

    const categories = await dbHelpers.find("testCategories", query);

    if (categories.length > 0) {
      const ids = categories.map((c) => c._id || c.id);
      const catTable = dbHelpers.getTableName("testCategories");
      const [countRes, relationsRes] = await Promise.all([
        pool.query(
          `SELECT parent_id, COUNT(*) as count FROM "${catTable}" WHERE parent_id = ANY($1) AND COALESCE(is_deleted, false) = false ${shouldIncludeInactive ? "" : "AND is_active = true"} GROUP BY parent_id`,
          [ids],
        ),
        pool.query(
          `SELECT test_category_id, test_series_id FROM test_category_series WHERE test_category_id = ANY($1)`,
          [ids],
        ),
      ]);

      const countsMap = {};
      countRes.rows.forEach((row) => {
        countsMap[row.parent_id] = parseInt(row.count, 10);
      });

      const relationsMap = {};
      relationsRes.rows.forEach((row) => {
        const catId = row.test_category_id;
        if (!relationsMap[catId]) relationsMap[catId] = [];
        relationsMap[catId].push(row.test_series_id);
      });

      categories.forEach((cat) => {
        const catId = cat._id || cat.id;
        cat.childCount = countsMap[catId] || 0;
        cat.testSeriesId = relationsMap[catId] || [];
        cat.test_series_ids = cat.testSeriesId;
        cat.seriesStageScopes =
          cat.seriesStageScopes ?? cat.series_stage_scopes ?? null;
      });
    }

    res.json({ success: true, data: categories, count: categories.length });
  }),
);

router.post(
  "/test-categories",
  categoryMutationHandler(201, async (req, client) => {
    const scope = await validateScopeInput(req.body, client);
    if (scope.error) {
      rejectCategoryMutation(scope.status, { message: scope.error });
    }
    const parentId =
      normalizeCategoryParentId(
        req.body.parentId !== undefined
          ? req.body.parentId
          : req.body.parent_id,
      ) ?? null;

    let level = 0;
    if (parentId !== null) {
      const categories = await loadCategoryGraph(client);
      const validation = validateNewCategoryParent(categories, parentId);
      if (validation.error) {
        rejectCategoryMutation(validation.status, {
          message: validation.error,
          error: { code: validation.code },
        });
      }
      level = validation.level;
    }

    const name = (req.body.name || req.body.label || "").trim();
    if (!name) {
      rejectCategoryMutation(400, { message: "Category name is required" });
    }

    let slug = (req.body.slug || "").trim();
    if (!slug && name) {
      slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
    }

    if (slug) {
      const existingCat = await client.query(
        "SELECT id, name, slug, is_deleted, is_active FROM test_categories WHERE slug = $1 LIMIT 1",
        [slug],
      );
      if (existingCat.rows.length > 0) {
        const existing = existingCat.rows[0];
        if (existing.is_deleted) {
          // Free up the slug from the soft-deleted record so it can be reused
          await client.query(
            "UPDATE test_categories SET slug = $1 WHERE id = $2",
            [
              `${existing.slug}-deleted-${existing.id}-${Date.now()}`,
              existing.id,
            ],
          );
        } else {
          rejectCategoryMutation(409, {
            message: `A category with the slug "${slug}" already exists (Name: "${existing.name}"). Please choose a different name or slug.`,
            error: {
              code: "DUPLICATE_SLUG",
              field: "slug",
              message: `Category slug "${slug}" already exists.`,
            },
          });
        }
      }
    }

    const rawStageIds = req.body.stageIds ?? req.body.stage_ids;
    const hasExactScopes = Array.isArray(scope.scopes);
    const stageIds = hasExactScopes
      ? [
          ...new Set(
            scope.scopes
              .map((pair) => Number(pair.stageId))
              .filter((n) => Number.isSafeInteger(n) && n > 0),
          ),
        ]
      : Array.isArray(rawStageIds)
        ? rawStageIds
            .filter((id) => typeof id === "number" || /^\d+$/.test(String(id)))
            .map(Number)
        : [];

    let testSeriesId = [];
    if (hasExactScopes) {
      testSeriesId = [
        ...new Set(
          scope.scopes
            .map((pair) => Number(pair.seriesId))
            .filter((n) => Number.isSafeInteger(n) && n > 0),
        ),
      ];
    } else {
      const testSeriesInput =
        req.body.testSeriesId ?? req.body.test_series_id ?? req.body.series_id;
      if (Array.isArray(testSeriesInput)) {
        testSeriesId = testSeriesInput
          .map(Number)
          .filter((n) => !isNaN(n) && n > 0);
      } else if (
        testSeriesInput !== null &&
        testSeriesInput !== undefined &&
        testSeriesInput !== ""
      ) {
        const numId = Number(testSeriesInput);
        if (!isNaN(numId) && numId > 0) {
          testSeriesId = [numId];
        }
      }
    }

    const rawExamCatId = req.body.examCategoryId ?? req.body.exam_category_id;
    const examCategoryId =
      rawExamCatId && String(rawExamCatId).trim() !== ""
        ? String(rawExamCatId).trim()
        : null;

    const rawDisplayOrder = req.body.displayOrder ?? req.body.display_order;
    const displayOrder =
      rawDisplayOrder != null && !isNaN(Number(rawDisplayOrder))
        ? Number(rawDisplayOrder)
        : 0;

    const rawIsActive = req.body.isActive ?? req.body.is_active;
    const isActive = rawIsActive !== undefined ? Boolean(rawIsActive) : true;

    const newCategory = await dbHelpers.insertOne(
      "testCategories",
      {
        name,
        slug,
        icon: req.body.icon || "",
        description: req.body.description || "",
        parentId: parentId ?? null,
        level,
        examCategoryId,
        stageIds,
        ...(scope.scopes !== undefined
          ? {
              seriesStageScopes:
                scope.scopes === null ? null : JSON.stringify(scope.scopes),
            }
          : {}),
        displayOrder,
        isActive,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      client,
    );

    if (testSeriesId.length > 0) {
      const categoryId = newCategory._id || newCategory.id;
      // Batch the junction inserts into one statement (was N round-trips).
      const placeholders = testSeriesId
        .map((_, i) => `($1, $${i + 2})`)
        .join(", ");
      await client.query(
        `INSERT INTO test_category_series (test_category_id, test_series_id)
         VALUES ${placeholders} ON CONFLICT DO NOTHING`,
        [categoryId, ...testSeriesId],
      );
    }

    if (scope.scopes !== undefined)
      await saveCategoryAssignments(
        client,
        newCategory._id || newCategory.id,
        scope.scopes,
      );
    return newCategory;
  }),
);

router.put(
  "/test-categories/:id",
  categoryMutationHandler(200, async (req, client) => {
    const { id } = req.params;
    const scope = await validateScopeInput(req.body, client);
    if (scope.error) {
      rejectCategoryMutation(scope.status, { message: scope.error });
    }
    const updateData = { ...req.body, updatedAt: new Date().toISOString() };
    delete updateData.level; // Always derived from the validated tree.
    delete updateData.seriesStageScopes;
    delete updateData.series_stage_scopes;
    delete updateData.test_series_ids;
    delete updateData.childCount;
    delete updateData.child_count;
    if (scope.scopes !== undefined) {
      updateData.seriesStageScopes =
        scope.scopes === null ? null : JSON.stringify(scope.scopes);
    }

    if (updateData.slug) {
      updateData.slug = String(updateData.slug).trim();
      const existingSlug = await client.query(
        "SELECT id, name, is_deleted FROM test_categories WHERE slug = $1 AND id != $2 LIMIT 1",
        [updateData.slug, id],
      );
      if (existingSlug.rows.length > 0) {
        const existing = existingSlug.rows[0];
        if (existing.is_deleted) {
          await client.query(
            "UPDATE test_categories SET slug = $1 WHERE id = $2",
            [
              `${existing.slug}-deleted-${existing.id}-${Date.now()}`,
              existing.id,
            ],
          );
        } else {
          rejectCategoryMutation(409, {
            message: `A category with the slug "${updateData.slug}" already exists (Name: "${existing.name}"). Please choose a different slug.`,
            error: {
              code: "DUPLICATE_SLUG",
              field: "slug",
              message: `Category slug "${updateData.slug}" already exists.`,
            },
          });
        }
      }
    }

    // Server-side hierarchy validation: no cycles, an existing active parent,
    // and a level derived from the parent's real depth.
    const requestedParentId =
      updateData.parentId !== undefined
        ? updateData.parentId
        : updateData.parent_id !== undefined
          ? updateData.parent_id
          : undefined;

    let reparentedSubtree = null;
    if (requestedParentId !== undefined) {
      const allCategoriesForReparent = await loadCategoryGraph(client);
      const cleanParentId = normalizeCategoryParentId(requestedParentId);
      const validation = validateCategoryReparent(
        allCategoriesForReparent,
        id,
        cleanParentId,
      );
      if (validation.error) {
        rejectCategoryMutation(validation.status, {
          message: validation.error,
          error: { code: validation.code },
        });
      }

      updateData.parentId = cleanParentId;
      updateData.parent_id = cleanParentId;
      updateData.level = validation.level;
      reparentedSubtree = validation.subtree;
    }

    const rawExamCatId =
      updateData.examCategoryId !== undefined
        ? updateData.examCategoryId
        : updateData.exam_category_id !== undefined
          ? updateData.exam_category_id
          : undefined;

    if (rawExamCatId !== undefined) {
      const cleanExamCatId =
        rawExamCatId && String(rawExamCatId).trim() !== ""
          ? String(rawExamCatId).trim()
          : null;
      updateData.examCategoryId = cleanExamCatId;
      updateData.exam_category_id = cleanExamCatId;
    }

    const hasExactScopes = Array.isArray(scope.scopes);
    const rawStageIds =
      updateData.stageIds !== undefined
        ? updateData.stageIds
        : updateData.stage_ids !== undefined
          ? updateData.stage_ids
          : undefined;

    if (hasExactScopes) {
      const derivedStageIds = [
        ...new Set(
          scope.scopes
            .map((pair) => Number(pair.stageId))
            .filter((n) => Number.isSafeInteger(n) && n > 0),
        ),
      ];
      updateData.stageIds = derivedStageIds;
      updateData.stage_ids = derivedStageIds;
    } else if (rawStageIds !== undefined) {
      const stageIds = Array.isArray(rawStageIds)
        ? rawStageIds
            .filter((id) => typeof id === "number" || /^\d+$/.test(String(id)))
            .map(Number)
        : [];
      updateData.stageIds = stageIds;
      updateData.stage_ids = stageIds;
    }

    const rawDisplayOrder =
      updateData.displayOrder !== undefined
        ? updateData.displayOrder
        : updateData.display_order !== undefined
          ? updateData.display_order
          : undefined;

    if (rawDisplayOrder !== undefined) {
      const displayOrder =
        rawDisplayOrder != null && !isNaN(Number(rawDisplayOrder))
          ? Number(rawDisplayOrder)
          : 0;
      updateData.displayOrder = displayOrder;
      updateData.display_order = displayOrder;
    }

    const rawIsActive =
      updateData.isActive !== undefined
        ? updateData.isActive
        : updateData.is_active !== undefined
          ? updateData.is_active
          : undefined;

    if (rawIsActive !== undefined) {
      const isActive = Boolean(rawIsActive);
      updateData.isActive = isActive;
      updateData.is_active = isActive;
    }

    const hasExplicitSeriesMutation =
      hasExactScopes ||
      Object.hasOwn(req.body, "testSeriesId") ||
      Object.hasOwn(req.body, "test_series_id") ||
      Object.hasOwn(req.body, "series_id");
    let testSeriesIdArray = null;
    if (hasExactScopes) {
      testSeriesIdArray = [
        ...new Set(
          scope.scopes
            .map((pair) => Number(pair.seriesId))
            .filter((n) => Number.isSafeInteger(n) && n > 0),
        ),
      ];
    } else if (hasExplicitSeriesMutation) {
      const testSeriesInput =
        updateData.testSeriesId ??
        updateData.test_series_id ??
        updateData.series_id;

      if (Array.isArray(testSeriesInput)) {
        testSeriesIdArray = testSeriesInput
          .map(Number)
          .filter((n) => !isNaN(n) && n > 0);
      } else if (
        testSeriesInput !== undefined &&
        testSeriesInput !== null &&
        testSeriesInput !== ""
      ) {
        const numId = Number(testSeriesInput);
        if (!isNaN(numId) && numId > 0) {
          testSeriesIdArray = [numId];
        }
      }
    }

    delete updateData.testSeriesId;
    delete updateData.test_series_id;
    delete updateData.series_id;

    const updated = await dbHelpers.updateById(
      "testCategories",
      id,
      updateData,
      client,
    );

    if (!updated) {
      rejectCategoryMutation(404, { message: "Category not found" });
    }

    // Recalculate descendant levels when reparented (single set-based UPDATE
    // using the levels computed during validation; the root row was already
    // updated above, so only descendants actually change here).
    if (requestedParentId !== undefined && Array.isArray(reparentedSubtree)) {
      await applySubtreeLevels(client, reparentedSubtree, updateData.updatedAt);
    }

    if (testSeriesIdArray !== null) {
      await client.query(
        "DELETE FROM test_category_series WHERE test_category_id = $1",
        [id],
      );

      if (testSeriesIdArray.length > 0) {
        const placeholders = testSeriesIdArray
          .map((_, i) => `($1, $${i + 2})`)
          .join(", ");
        await client.query(
          `INSERT INTO test_category_series (test_category_id, test_series_id)
             VALUES ${placeholders} ON CONFLICT DO NOTHING`,
          [id, ...testSeriesIdArray],
        );
      }
    }

    if (scope.scopes !== undefined)
      await saveCategoryAssignments(client, id, scope.scopes);
    return updated;
  }),
);

router.delete(
  "/test-categories/:id",
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const userId = req.user?.id || null;
    const isPermanent =
      req.query.permanent === "true" ||
      req.query.permanent === true ||
      req.body?.permanent === true;

    const result = await withCategoryMutation(async (client) => {
      const allCategories = await loadCategoryGraph(client);

      const collectDescendantIds = (parentId, visited = new Set()) => {
        const ids = [];
        if (visited.has(String(parentId))) return ids;
        visited.add(String(parentId));
        const children = allCategories.filter(
          (cat) => String(cat.parentId || cat.parent_id) === String(parentId),
        );
        for (const child of children) {
          const cid = child._id || child.id;
          if (!visited.has(String(cid))) {
            ids.push(cid);
            ids.push(...collectDescendantIds(cid, visited));
          }
        }
        return ids;
      };

      const descendantIds = collectDescendantIds(id);
      const allIdsToDelete = [id, ...descendantIds].map((x) =>
        typeof x === "number" || /^\d+$/.test(String(x)) ? Number(x) : x,
      );
      const targetId =
        typeof id === "number" || /^\d+$/.test(String(id)) ? Number(id) : id;

      if (
        !allCategories.some(
          (category) => String(category.id ?? category._id) === String(id),
        )
      )
        return null;
      // Clean up active junction rows inside the transaction while preserving
      // series_stage_scopes on soft-deleted test_categories rows for auditability.
      await client.query(
        `DELETE FROM test_category_series WHERE test_category_id = ANY($1)`,
        [allIdsToDelete],
      );

      if (isPermanent) {
        const { rowCount } = await client.query(
          `DELETE FROM test_categories WHERE id = ANY($1::int[])`,
          [
            allIdsToDelete
              .filter((x) => Number.isInteger(Number(x)))
              .map(Number),
          ],
        );
        return rowCount > 0 ? descendantIds.length : null;
      }

      for (const childId of descendantIds) {
        await dbHelpers.softDelete("testCategories", childId, userId, client);
      }

      const deleted = await dbHelpers.softDelete(
        "testCategories",
        targetId,
        userId,
        client,
      );
      if (!deleted)
        throw new Error("Test category disappeared during deletion");
      return descendantIds.length;
    });

    if (result === null) {
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    }

    logger.info(
      `[Categories] ${isPermanent ? "Permanently deleted" : "Soft-deleted"} test category ${id} (${result} descendants)`,
    );

    await invalidateCategoryCaches();

    res.json({
      success: true,
      message: isPermanent
        ? "Category and children permanently deleted"
        : "Category and children moved to trash",
    });
  }),
);

router.get(
  "/test-categories/:id/path",
  asyncHandler(async (req, res) => {
    const categories = await dbHelpers.find("testCategories");
    const path = [];
    const visited = new Set();
    const targetId = req.params.id;

    let current = categories.find(
      (c) => String(c._id || c.id) === String(targetId),
    );
    while (current && path.length < 20) {
      const id = String(current._id || current.id);
      if (visited.has(id)) break;
      visited.add(id);
      path.unshift(current);
      current = current.parentId
        ? categories.find(
            (c) => String(c._id || c.id) === String(current.parentId),
          )
        : null;
    }

    res.json({ success: true, data: path });
  }),
);

// ===== EXAM CATEGORIES =====
router.get(
  "/exam-categories-list",
  asyncHandler(async (req, res) => {
    const includeInactive =
      req.query.includeInactive === "true" ||
      req.query.includeInactive === true;
    const rawCategories = await dbHelpers.find(
      "examCategories",
      includeInactive ? { includeInactive: true } : { isActive: true },
    );
    const categories = rawCategories.filter(
      (c) => !c.isDeleted && !c.is_deleted,
    );
    const sortedCategories = categories.sort(
      (a, b) =>
        (a.display_order ?? a.displayOrder ?? a.order ?? 0) -
        (b.display_order ?? b.displayOrder ?? b.order ?? 0),
    );
    res.json({ success: true, data: sortedCategories });
  }),
);

router.get(
  "/exam-categories",
  asyncHandler(async (req, res) => {
    const shouldIncludeInactive = req.query.includeInactive !== "false";
    const rawCategories = await dbHelpers.find(
      "examCategories",
      shouldIncludeInactive ? { includeInactive: true } : { isActive: true },
    );
    const rawExams = await dbHelpers.find(
      "exams",
      shouldIncludeInactive ? { includeInactive: true } : { isActive: true },
    );
    const categories = rawCategories.filter(
      (c) => !c.isDeleted && !c.is_deleted,
    );
    const exams = rawExams.filter((e) => !e.isDeleted && !e.is_deleted);

    const sortedCategories = categories.sort(
      (a, b) =>
        (a.display_order ?? a.displayOrder ?? a.order ?? 0) -
        (b.display_order ?? b.displayOrder ?? b.order ?? 0),
    );

    const categoriesWithExams = sortedCategories.map((category) => ({
      ...category,
      displayOrder: category.displayOrder ?? category.display_order ?? 0,
      isActive: (category.isActive ?? category.is_active) !== false,
      exams: exams
        .filter((exam) => {
          const examCat = exam.categoryId ?? exam.category_id;
          if (examCat == null) return false;
          return (
            String(examCat) === String(category.id) ||
            (category.categoryId != null &&
              String(examCat) === String(category.categoryId)) ||
            (category.category_id != null &&
              String(examCat) === String(category.category_id)) ||
            (category.slug && String(examCat) === String(category.slug))
          );
        })
        .sort(
          (a, b) =>
            (a.displayOrder ?? a.display_order ?? 0) -
            (b.displayOrder ?? b.display_order ?? 0),
        )
        .map((exam) => ({
          id: exam.examId,
          examId: exam.examId,
          title: exam.title,
          fullName: exam.fullName,
          description: exam.description,
          desc: exam.description,
          notification: exam.notification,
          eligibility: exam.eligibility,
          ageLimit: exam.ageLimit,
          syllabus: exam.syllabus,
          seriesId: exam.seriesId,
          isActive: (exam.isActive ?? exam.is_active) !== false,
        })),
    }));

    res.json({ success: true, data: categoriesWithExams });
  }),
);

router.post(
  "/exam-categories",
  asyncHandler(async (req, res) => {
    const label = (req.body.label || req.body.name || "").trim();
    if (!label) {
      return res.status(400).json({
        success: false,
        message: "Category label or name is required",
      });
    }

    let categoryId = String(
      req.body.category_id ?? req.body.categoryId ?? req.body.id ?? "",
    ).trim();

    let slug = String(req.body.slug || "").trim();
    if (!slug && categoryId) {
      slug = categoryId
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
    }
    if (!slug && label) {
      slug = label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "");
    }
    if (!categoryId && slug) {
      categoryId = slug;
    }

    const existingCheck = await pool.query(
      "SELECT id, label, slug, category_id, is_deleted FROM exam_categories WHERE slug = $1 OR category_id = $2 LIMIT 1",
      [slug, categoryId],
    );
    if (existingCheck.rows.length > 0) {
      const existing = existingCheck.rows[0];
      if (existing.is_deleted) {
        const suffix = `-deleted-${existing.id}-${Date.now()}`;
        await pool.query(
          "UPDATE exam_categories SET slug = $1, category_id = $2 WHERE id = $3",
          [
            `${existing.slug || "cat"}${suffix}`,
            `${existing.category_id || "cat"}${suffix}`,
            existing.id,
          ],
        );
      } else {
        return res.status(409).json({
          success: false,
          message: `An exam category with slug "${slug}" or categoryId "${categoryId}" already exists.`,
          error: { code: "DUPLICATE_SLUG", field: "slug" },
        });
      }
    }

    const rawDisplayOrder = req.body.display_order ?? req.body.displayOrder;
    const displayOrder =
      rawDisplayOrder != null && !isNaN(Number(rawDisplayOrder))
        ? Number(rawDisplayOrder)
        : 0;

    const rawIsActive = req.body.is_active ?? req.body.isActive;
    const isActive = rawIsActive !== undefined ? Boolean(rawIsActive) : true;

    const newCategory = await dbHelpers.insertOne("examCategories", {
      category_id: categoryId,
      categoryId,
      label,
      name: label,
      slug,
      icon: req.body.icon || "",
      description: req.body.description || "",
      display_order: displayOrder,
      displayOrder,
      order: displayOrder,
      is_active: isActive,
      isActive,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    await invalidateCategoryCaches();

    res.status(201).json({ success: true, data: newCategory });
  }),
);

router.put(
  "/exam-categories/:id",
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const updateData = { ...req.body, updatedAt: new Date().toISOString() };

    const label = (updateData.label || updateData.name || "").trim();
    if (label) {
      updateData.label = label;
      updateData.name = label;
    }

    if (
      updateData.slug !== undefined ||
      updateData.category_id !== undefined ||
      updateData.categoryId !== undefined
    ) {
      const slug =
        updateData.slug !== undefined ? String(updateData.slug).trim() : "";
      const catId = String(
        updateData.category_id ?? updateData.categoryId ?? "",
      ).trim();

      if (updateData.slug !== undefined && !slug) {
        return res.status(400).json({
          success: false,
          message: "Exam category slug cannot be empty.",
        });
      }

      const matchClauses = [];
      const matchParams = [];
      if (slug) {
        matchParams.push(slug);
        matchClauses.push(`slug = $${matchParams.length}`);
      }
      if (catId) {
        matchParams.push(catId);
        matchClauses.push(`category_id = $${matchParams.length}`);
      }
      if (matchClauses.length > 0) {
        matchParams.push(id);
        const existingSlug = await pool.query(
          `SELECT id, label, slug, category_id, is_deleted FROM exam_categories WHERE (${matchClauses.join(" OR ")}) AND id != $${matchParams.length} LIMIT 1`,
          matchParams,
        );
        if (existingSlug.rows.length > 0) {
          const existing = existingSlug.rows[0];
          if (existing.is_deleted) {
            const suffix = `-deleted-${existing.id}-${Date.now()}`;
            await pool.query(
              "UPDATE exam_categories SET slug = $1, category_id = $2 WHERE id = $3",
              [
                `${existing.slug || "cat"}${suffix}`,
                `${existing.category_id || "cat"}${suffix}`,
                existing.id,
              ],
            );
          } else {
            return res.status(409).json({
              success: false,
              message:
                "An exam category with this slug or categoryId already exists.",
              error: { code: "DUPLICATE_SLUG", field: "slug" },
            });
          }
        }
      }
    }

    const rawDisplayOrder = updateData.display_order ?? updateData.displayOrder;
    if (rawDisplayOrder !== undefined) {
      const displayOrder = Number(rawDisplayOrder) || 0;
      updateData.display_order = displayOrder;
      updateData.displayOrder = displayOrder;
      updateData.order = displayOrder;
    }

    const rawIsActive = updateData.is_active ?? updateData.isActive;
    if (rawIsActive !== undefined) {
      const isActive = Boolean(rawIsActive);
      updateData.is_active = isActive;
      updateData.isActive = isActive;
    }

    const updated = await dbHelpers.updateById(
      "examCategories",
      id,
      updateData,
    );

    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    }

    await invalidateCategoryCaches();

    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/exam-categories/:id",
  asyncHandler(async (req, res) => {
    const categoryId = req.params.id;
    const runTx =
      typeof dbHelpers.withTransaction === "function"
        ? dbHelpers.withTransaction.bind(dbHelpers)
        : async (cb) => cb(pool);

    const deleted = await runTx(async (client) => {
      const targetCat = await dbHelpers.findById(
        "examCategories",
        categoryId,
        null,
        client,
      );
      if (!targetCat) {
        return null;
      }

      const catSlug =
        targetCat.slug ||
        targetCat.category_id ||
        targetCat.categoryId ||
        categoryId;
      const numericCatId = targetCat.id ?? (Number(categoryId) || 0);

      await client.query(
        `UPDATE test_series SET _orphaned = true, orphaned_at = NOW(), is_active = false
         WHERE (exam_category_id = $1 OR category = $2 OR category = $3) AND is_active = true`,
        [Number(numericCatId) || 0, String(catSlug), String(categoryId)],
      );
      logger.info(
        `[Cascade] Flagged test series as orphaned from exam category ${categoryId}`,
      );

      return dbHelpers.softDelete(
        "examCategories",
        categoryId,
        req.user?.id,
        client,
      );
    });

    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    }

    await invalidateCategoryCaches();

    res.json({ success: true, message: "Category moved to trash" });
  }),
);

export default router;
