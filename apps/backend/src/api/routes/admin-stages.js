import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import Stage from "../../data/models/Stage.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { invalidateCurriculumCaches } from "../../utils/cache.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import {
  createStageSyllabus,
  createStageVersion,
  getStageOverview,
  getStageVersion,
  listStageSyllabi,
  listStageVersions,
} from "../../modules/stages/stageConfig.service.js";

const router = express.Router();

export const invalidateStageCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("admin-stages-list"),
    invalidateResponseCache("admin-stages-counts"),
    invalidateResponseCache("stages-list"),
    invalidateResponseCache("curriculum"),
    invalidateCurriculumCaches(),
  ]).catch(() => {});
};

export const parseStageIdArray = (value) => {
  if (Array.isArray(value)) {
    return value
      .map((id) => (typeof id === "number" ? id : String(id).trim()))
      .filter((id) => id !== "" && id !== null && id !== undefined);
  }
  if (typeof value === "string" && value.trim()) {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      return trimmed
        .slice(1, -1)
        .split(",")
        .map((id) => id.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parseStageIdArray(parsed);
    } catch {
      /* ignore non-JSON */
    }
  }
  return [];
};

export const syncExamsStageIds = async (stageId, examIdsInput) => {
  const targetStageId = Number(stageId);
  if (!Number.isInteger(targetStageId) || targetStageId <= 0) return 0;

  const examRefs = parseStageIdArray(examIdsInput).map((ref) => String(ref));
  const { rows: exams } = await pool.query(
    `SELECT id, exam_id, slug, stage_ids
     FROM exams
     WHERE NOT COALESCE(is_deleted, false)
       AND (
         $1 = ANY(COALESCE(stage_ids, '{}'::int[]))
         OR id::text = ANY($2::text[])
         OR exam_id = ANY($2::text[])
         OR slug = ANY($2::text[])
       )`,
    [targetStageId, examRefs],
  );

  let updatedCount = 0;
  for (const exam of exams) {
    const currentStageIds = parseStageIdArray(exam.stage_ids)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0);
    const hadStage = currentStageIds.includes(targetStageId);
    const shouldHaveStage = examRefs.some(
      (ref) =>
        ref === String(exam.id) ||
        (exam.exam_id != null && ref === String(exam.exam_id)) ||
        (exam.slug != null && ref === String(exam.slug)),
    );

    if (hadStage && !shouldHaveStage) {
      const nextStageIds = currentStageIds.filter((id) => id !== targetStageId);
      await pool.query(
        "UPDATE exams SET stage_ids = $1::int[], updated_at = NOW() WHERE id = $2",
        [nextStageIds, exam.id],
      );
      updatedCount += 1;
    } else if (!hadStage && shouldHaveStage) {
      const nextStageIds = [...new Set([...currentStageIds, targetStageId])];
      await pool.query(
        "UPDATE exams SET stage_ids = $1::int[], updated_at = NOW() WHERE id = $2",
        [nextStageIds, exam.id],
      );
      updatedCount += 1;
    }
  }
  return updatedCount;
};

export const findStageAssociations = async (stageId, stageName = null) => {
  const numericId = Number(stageId);
  if (!Number.isInteger(numericId) || numericId <= 0) return [];

  const [hasTestsTier, hasStudyMaterialsStageIds, hasPypReg] =
    await Promise.all([
      typeof dbHelpers?.columnExists === "function"
        ? dbHelpers.columnExists("tests", "tier").catch(() => false)
        : false,
      typeof dbHelpers?.columnExists === "function"
        ? dbHelpers
            .columnExists("study_materials", "stage_ids")
            .catch(() => false)
        : false,
      pool
        .query("SELECT to_regclass('public.pyp_papers') AS tbl")
        .then((r) => Boolean(r.rows[0]?.tbl))
        .catch(() => false),
    ]);

  const queries = [
    {
      label: "tests",
      sql:
        hasTestsTier && stageName
          ? `SELECT COUNT(*)::int AS cnt FROM tests WHERE is_active = true AND NOT COALESCE(is_deleted, false) AND (stage_id = $1 OR $1 = ANY(COALESCE(stage_ids, '{}'::int[])) OR tier = $2)`
          : `SELECT COUNT(*)::int AS cnt FROM tests WHERE is_active = true AND NOT COALESCE(is_deleted, false) AND (stage_id = $1 OR $1 = ANY(COALESCE(stage_ids, '{}'::int[])))`,
      params: hasTestsTier && stageName ? [numericId, stageName] : [numericId],
    },
    {
      label: "test categories",
      sql: `SELECT COUNT(*)::int AS cnt FROM test_categories WHERE is_active = true AND NOT COALESCE(is_deleted, false) AND $1 = ANY(COALESCE(stage_ids, '{}'::int[]))`,
      params: [numericId],
    },
    {
      label: "exams",
      sql: `SELECT COUNT(*)::int AS cnt FROM exams WHERE is_active = true AND NOT COALESCE(is_deleted, false) AND $1 = ANY(COALESCE(stage_ids, '{}'::int[]))`,
      params: [numericId],
    },
    {
      label: "test series",
      sql: `SELECT COUNT(*)::int AS cnt FROM test_series WHERE is_active = true AND NOT COALESCE(is_deleted, false) AND (stage_id = $1 OR $1 = ANY(COALESCE(stages, '{}'::int[])))`,
      params: [numericId],
    },
    {
      label: "subjects",
      sql: `SELECT COUNT(*)::int AS cnt FROM subjects WHERE is_active = true AND NOT COALESCE(is_deleted, false) AND (stage_id = $1 OR $1 = ANY(COALESCE(stage_ids, '{}'::int[])))`,
      params: [numericId],
    },
  ];

  if (hasStudyMaterialsStageIds) {
    queries.push({
      label: "study materials",
      sql: `SELECT COUNT(*)::int AS cnt FROM study_materials WHERE is_active = true AND NOT COALESCE(is_deleted, false) AND $1 = ANY(COALESCE(stage_ids, '{}'::int[]))`,
      params: [numericId],
    });
  }
  if (hasPypReg) {
    queries.push({
      label: "previous year papers",
      sql: `SELECT COUNT(*)::int AS cnt FROM pyp_papers WHERE is_active = true AND NOT COALESCE(is_deleted, false) AND stage_id = $1`,
      params: [numericId],
    });
  }

  const results = await Promise.all(
    queries.map(async ({ label, sql, params }) => {
      const { rows } = await pool.query(sql, params);
      return { table: label, count: Number(rows[0]?.cnt) || 0 };
    }),
  );

  return results.filter((entry) => entry.count > 0);
};

router.use(protect);
router.use(admin);

router.get(
  "/stages",
  responseCache("admin-stages-list", 120),
  asyncHandler(async (req, res) => {
    const includeInactive = req.query.includeInactive !== "false";
    const rawStages = await dbHelpers.find(
      "stages",
      includeInactive ? { includeInactive: true } : { isActive: true },
    );
    const stages = rawStages.filter((s) => !s.isDeleted && !s.is_deleted);
    res.json({ success: true, data: stages });
  }),
);

router.get(
  "/stages/with-test-counts",
  responseCache("admin-stages-counts", 120),
  asyncHandler(async (req, res) => {
    const includeInactive = req.query.includeInactive !== "false";
    const rawStages = await dbHelpers.find(
      "stages",
      includeInactive ? { includeInactive: true } : { isActive: true },
    );
    const stages = rawStages.filter((s) => !s.isDeleted && !s.is_deleted);
    const categories = await dbHelpers.find("testCategories", {
      isActive: true,
    });
    const tests = await dbHelpers.find("tests", { isActive: true });
    const testSeries = await dbHelpers.find("testSeries", { isActive: true });

    const stagesWithCounts = stages.map((stage) => {
      const agg = Stage.getAggregatesForStage(stage, {
        categories,
        tests,
        testSeries,
      });
      return {
        ...stage,
        categoryCount: agg.categoryCount,
        seriesCount: agg.seriesCount,
        testCount: agg.testCount,
      };
    });

    res.json({ success: true, data: stagesWithCounts });
  }),
);

router.get(
  "/stages/:id/details",
  asyncHandler(async (req, res) => {
    const stage = await dbHelpers.findById("stages", req.params.id);
    if (!stage) {
      return res
        .status(404)
        .json({ success: false, message: "Stage not found" });
    }

    const categories = await dbHelpers.find("testCategories", {
      isActive: true,
    });
    const tests = await dbHelpers.find("tests", { isActive: true });
    const testSeries = await dbHelpers.find("testSeries", { isActive: true });
    const exams = await dbHelpers.find("exams", { isActive: true });

    const agg = Stage.getAggregatesForStage(stage, {
      categories,
      tests,
      testSeries,
    });

    const examRefs = Stage.coerceIdArray(stage.examIds);
    const linkedExams = exams
      .filter((exam) =>
        examRefs.some(
          (ref) =>
            Stage.idEquals(ref, exam.id) || Stage.idEquals(ref, exam.examId),
        ),
      )
      .map((e) => ({ id: e._id || e.id, name: e.title || e.name }));

    const linkedCategories = agg.linkedCategories.map((c) => ({
      id: c._id || c.id,
      name: c.name,
    }));
    const linkedSeries = agg.linkedSeries.map((s) => ({
      id: s._id || s.id,
      name: s.title || s.name,
    }));

    const catNameMap = {};
    categories.forEach((c) => {
      const cid = c._id ?? c.id;
      if (cid != null) catNameMap[String(cid)] = c.name;
      if (c.slug) catNameMap[c.slug] = c.name;
    });

    const testsByCategory = agg.linkedTests.reduce((acc, test) => {
      const catId = test.testCategoryId ?? test.categoryId ?? test.category;
      const catName =
        (catId != null && catNameMap[String(catId)]) ||
        (catId != null && catId !== "" ? String(catId) : null) ||
        "Uncategorized";
      acc[catName] = (acc[catName] || 0) + 1;
      return acc;
    }, {});

    res.json({
      success: true,
      data: {
        stage,
        linkedExams,
        linkedCategories,
        linkedSeries,
        tests: {
          total: agg.testCount,
          byCategory: testsByCategory,
        },
      },
    });
  }),
);

router.post(
  "/stages",
  asyncHandler(async (req, res) => {
    const name = String(req.body.name || "").trim();
    const slug = String(req.body.slug || "").trim();
    const { description, icon } = req.body;
    const rawOrder =
      req.body.order ??
      req.body.displayOrder ??
      req.body.display_order ??
      req.body.orderIndex ??
      req.body.order_index;
    const order = Number.isFinite(Number(rawOrder)) ? Number(rawOrder) : 0;
    const rawIsActive = req.body.isActive ?? req.body.is_active;
    const examIds = parseStageIdArray(req.body.examIds ?? req.body.exam_ids);
    const categoryIds = parseStageIdArray(
      req.body.categoryIds ?? req.body.category_ids,
    );

    if (!name || !slug) {
      return res
        .status(400)
        .json({ success: false, message: "Name and slug are required" });
    }

    const { rows: existingSlug } = await pool.query(
      "SELECT id, is_deleted FROM stages WHERE slug = $1 LIMIT 1",
      [slug],
    );
    if (existingSlug.length > 0 && !existingSlug[0].is_deleted) {
      return res.status(409).json({
        success: false,
        message: "Stage with this slug already exists",
      });
    }

    const newStage = await dbHelpers.insertOne("stages", {
      name,
      slug,
      description: description || "",
      icon: icon || "",
      order,
      examIds,
      categoryIds,
      isActive: rawIsActive !== undefined ? Boolean(rawIsActive) : true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    if (newStage?.id && examIds.length > 0) {
      await syncExamsStageIds(newStage.id, examIds);
    }

    await invalidateStageCaches();
    res.status(201).json({ success: true, data: newStage });
  }),
);

router.put(
  "/stages/:id",
  asyncHandler(async (req, res) => {
    const updateData = { updatedAt: new Date().toISOString() };

    if (req.body.name !== undefined) {
      const trimmedName = String(req.body.name).trim();
      if (!trimmedName) {
        return res
          .status(400)
          .json({ success: false, message: "Stage name cannot be empty" });
      }
      updateData.name = trimmedName;
    }
    if (req.body.slug !== undefined) {
      const trimmedSlug = String(req.body.slug).trim();
      if (!trimmedSlug) {
        return res
          .status(400)
          .json({ success: false, message: "Stage slug cannot be empty" });
      }
      const { rows: dupRows } = await pool.query(
        "SELECT id FROM stages WHERE slug = $1 AND id != $2 AND NOT COALESCE(is_deleted, false) LIMIT 1",
        [trimmedSlug, req.params.id],
      );
      if (dupRows.length > 0) {
        return res.status(409).json({
          success: false,
          message: "Stage with this slug already exists",
        });
      }
      updateData.slug = trimmedSlug;
    }
    if (req.body.description !== undefined) {
      updateData.description = req.body.description ?? "";
    }
    if (req.body.icon !== undefined) {
      updateData.icon = req.body.icon ?? "";
    }
    const rawOrder =
      req.body.order ??
      req.body.displayOrder ??
      req.body.display_order ??
      req.body.orderIndex ??
      req.body.order_index;
    if (rawOrder !== undefined) {
      const parsedOrder = Number(rawOrder);
      updateData.order = Number.isFinite(parsedOrder) ? parsedOrder : 0;
    }
    const rawExamId = req.body.examId ?? req.body.exam_id;
    if (rawExamId !== undefined) {
      updateData.examId = rawExamId === "" ? null : rawExamId;
    }
    const rawExamIds = req.body.examIds ?? req.body.exam_ids;
    if (rawExamIds !== undefined) {
      updateData.examIds = parseStageIdArray(rawExamIds);
    }
    const rawCategoryIds = req.body.categoryIds ?? req.body.category_ids;
    if (rawCategoryIds !== undefined) {
      updateData.categoryIds = parseStageIdArray(rawCategoryIds);
    }
    const rawIsActive = req.body.isActive ?? req.body.is_active;
    if (rawIsActive !== undefined) {
      updateData.isActive = Boolean(rawIsActive);
    }

    const updated = await dbHelpers.updateById(
      "stages",
      req.params.id,
      updateData,
    );

    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Stage not found" });
    }

    if (rawExamIds !== undefined) {
      await syncExamsStageIds(updated.id ?? req.params.id, updateData.examIds);
    }

    await invalidateStageCaches();
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/stages/:id",
  asyncHandler(async (req, res) => {
    const stageId = req.params.id;
    const stage = await dbHelpers.findById("stages", stageId);
    if (!stage || stage.isDeleted || stage.is_deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Stage not found" });
    }

    const associations = await findStageAssociations(
      stage.id ?? stageId,
      stage.name,
    );
    if (associations.length > 0) {
      const details = associations
        .map((a) => `${a.count} ${a.label}`)
        .join(", ");
      return res.status(400).json({
        success: false,
        message: `Cannot delete stage. It is referenced by: ${details}. Please reassign or remove them first.`,
      });
    }

    const deleted = await dbHelpers.softDelete("stages", stageId, req.user.id);
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Stage not found" });
    }
    await invalidateStageCaches();
    res.json({ success: true, message: "Stage moved to trash" });
  }),
);

router.put(
  "/stages/:id/reorder",
  asyncHandler(async (req, res) => {
    const rawOrder = req.body.newOrder ?? req.body.order;
    if (typeof rawOrder !== "number" || !Number.isFinite(rawOrder)) {
      return res.status(400).json({
        success: false,
        message: "newOrder must be a number",
      });
    }
    const updated = await dbHelpers.updateById("stages", req.params.id, {
      order: rawOrder,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Stage not found" });
    }
    await invalidateStageCaches();
    res.json({ success: true, message: "Stage order updated", data: updated });
  }),
);

router.post(
  "/stages/sync-exam-ids",
  asyncHandler(async (req, res) => {
    const rawStages = await dbHelpers.find("stages", { isActive: true });
    const stages = rawStages.filter((s) => !s.isDeleted && !s.is_deleted);
    let updatedCount = 0;
    for (const stage of stages) {
      updatedCount += await syncExamsStageIds(
        stage.id,
        stage.examIds ?? stage.exam_ids,
      );
    }
    await invalidateStageCaches();
    res.json({
      success: true,
      message: `Synced exam stage_ids. Updated ${updatedCount} exam(s).`,
      updatedCount,
    });
  }),
);

router.put(
  "/stages/:id/categories",
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const categoryIds = req.body.category_ids ?? req.body.categoryIds;
    const { operation = "replace" } = req.body;

    const stage = await dbHelpers.findById("stages", id);
    if (!stage) {
      return res
        .status(404)
        .json({ success: false, message: "Stage not found" });
    }

    const existingCategoryIds = Array.isArray(stage.categoryIds)
      ? stage.categoryIds
      : [];

    let newCategoryIds;
    switch (operation) {
      case "add":
        newCategoryIds = [
          ...new Set([...existingCategoryIds, ...(categoryIds || [])]),
        ];
        break;
      case "remove":
        newCategoryIds = existingCategoryIds.filter(
          (c) => !(categoryIds || []).includes(c),
        );
        break;
      case "replace":
      default:
        newCategoryIds = categoryIds || [];
        break;
    }

    const updated = await dbHelpers.updateById("stages", id, {
      categoryIds: newCategoryIds,
      updatedAt: new Date().toISOString(),
    });

    await invalidateStageCaches();
    res.json({
      success: true,
      message: `Stage categories ${operation}ed`,
      data: { ...updated, categoryIds: newCategoryIds },
    });
  }),
);

// ===== Stage Configuration workspace =====

const parseStageParam = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

// GET /stages/:id/config - aggregated configuration for one stage
router.get(
  "/stages/:id/config",
  protect,
  admin,
  asyncHandler(async (req, res) => {
    const stageId = parseStageParam(req.params.id);
    if (!stageId) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid stage ID" });
    }
    const overview = await getStageOverview(pool, stageId);
    if (!overview) {
      return res
        .status(404)
        .json({ success: false, message: "Stage not found" });
    }
    res.json({ success: true, data: overview });
  }),
);

// GET /stages/:id/versions - version history
router.get(
  "/stages/:id/versions",
  protect,
  admin,
  asyncHandler(async (req, res) => {
    const stageId = parseStageParam(req.params.id);
    if (!stageId) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid stage ID" });
    }
    const versions = await listStageVersions(pool, stageId);
    res.json({ success: true, data: versions });
  }),
);

// POST /stages/:id/versions - snapshot the current configuration
router.post(
  "/stages/:id/versions",
  protect,
  admin,
  asyncHandler(async (req, res) => {
    const stageId = parseStageParam(req.params.id);
    if (!stageId) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid stage ID" });
    }
    try {
      const version = await createStageVersion(
        pool,
        stageId,
        req.body || {},
        req.user?.id ?? null,
      );
      if (!version) {
        return res
          .status(404)
          .json({ success: false, message: "Stage not found" });
      }
      res.status(201).json({ success: true, data: version });
    } catch (error) {
      if (error.status) {
        return res
          .status(error.status)
          .json({ success: false, message: error.message });
      }
      throw error;
    }
  }),
);

// GET /stages/:id/versions/:versionId - full stored snapshot
router.get(
  "/stages/:id/versions/:versionId",
  protect,
  admin,
  asyncHandler(async (req, res) => {
    const stageId = parseStageParam(req.params.id);
    if (!stageId) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid stage ID" });
    }
    const version = await getStageVersion(pool, stageId, req.params.versionId);
    if (!version) {
      return res
        .status(404)
        .json({ success: false, message: "Version not found" });
    }
    res.json({ success: true, data: version });
  }),
);

// GET /stages/:id/syllabus - per-stage syllabus entries (latest per subject)
router.get(
  "/stages/:id/syllabus",
  protect,
  admin,
  asyncHandler(async (req, res) => {
    const stageId = parseStageParam(req.params.id);
    if (!stageId) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid stage ID" });
    }
    const syllabi = await listStageSyllabi(pool, stageId, {
      year: req.query.year,
      examId: req.query.examId,
      history: req.query.history === "true",
    });
    res.json({ success: true, data: syllabi });
  }),
);

// POST /stages/:id/syllabus - add a new version of a stage syllabus entry
router.post(
  "/stages/:id/syllabus",
  protect,
  admin,
  asyncHandler(async (req, res) => {
    const stageId = parseStageParam(req.params.id);
    if (!stageId) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid stage ID" });
    }
    try {
      const entry = await createStageSyllabus(
        pool,
        stageId,
        req.body || {},
        req.user?.id ?? null,
      );
      res.status(201).json({ success: true, data: entry });
    } catch (error) {
      if (error.status) {
        return res
          .status(error.status)
          .json({ success: false, message: error.message });
      }
      throw error;
    }
  }),
);

export default router;
