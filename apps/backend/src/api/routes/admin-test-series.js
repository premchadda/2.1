import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { TestSeries } from "../../data/models/index.js";
import {
  createSchema,
  validateBody,
} from "../../middleware/validation/inputValidation.js";
import { memoryUpload } from "../../infrastructure/storage/upload.js";
import { parseSpreadsheetBuffer } from "../../services/import/enhancedImporter.js";
import { parseAssetId } from "../../shared/utils/parseAssetId.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { PUBLIC_PYP_CACHE_NAMESPACE } from "../../modules/tests/publicPypScope.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";

const invalidateTestSeriesCaches = async (extraTags = []) => {
  await Promise.allSettled([
    invalidateResponseCache("admin-test-series-list"),
    invalidateResponseCache("series-list-v2"),
    invalidateResponseCache("series-detail"),
    invalidateResponseCache("user-enrolled-series"),
    invalidateResponseCache("tests-series-v3"),
    invalidateResponseCache("tests-list-v2"),
    invalidateResponseCache("tests-tag-v2"),
    invalidateResponseCache("res:public:test-series:"),
    invalidateResponseCache("public-stats-v2"),
    invalidateResponseCache("public-search-v2"),
    invalidateResponseCache("admin-recent-activity"),
    invalidateResponseCache(PUBLIC_PYP_CACHE_NAMESPACE),
    ...extraTags.map((tag) => invalidateResponseCache(tag)),
  ]).catch(() => {});
};

const attachTestBannerUrls = async (seriesList) => {
  return seriesList.map((s) => ({
    ...s,
    examId: s.examId || s.exam_id || null,
    bannerUrl: s.bannerAssetId
      ? `/api/admin/assets/${s.bannerAssetId}/view`
      : null,
    promotionBannerUrl: s.promotionBannerAssetId
      ? `/api/admin/assets/${s.promotionBannerAssetId}/view`
      : null,
  }));
};

const router = express.Router();

router.use(protect);
router.use(admin);

// test_series.exam_id is INTEGER REFERENCES exams(id), but the admin UI sends
// exam slugs/titles (e.g. "ssc-selection-post"). Inserting the raw string hits
// Postgres with 22P02. Resolve to the integer id first; empty → NULL.
const resolveExamId = async (raw) => {
  if (raw === undefined || raw === null || String(raw).trim() === "") {
    return null;
  }
  const text = String(raw).trim();
  if (!isNaN(Number(text))) return Number(text);
  const slugified = text.toLowerCase().replace(/\s+/g, "-");
  const { rows } = await pool.query(
    `SELECT id FROM exams
      WHERE id::text = $1 OR slug = $1 OR slug = $2 OR public_id = $1
        OR LOWER(title) = LOWER($1)
        OR LOWER(REPLACE(title, ' ', '-')) = $2
      LIMIT 1`,
    [text, slugified],
  );
  return rows.length ? rows[0].id : undefined;
};

const validateFlexibleIdOrSlug = (label) => (val) => {
  if (typeof val === "number") {
    return Number.isInteger(val) && val > 0
      ? true
      : `${label} must be a positive integer`;
  }
  if (typeof val === "string") {
    return val.trim().length <= 100
      ? true
      : `${label} must be at most 100 characters`;
  }
  return `${label} must be a valid ID or slug`;
};

const resolveExamCategory = async (rawCategory, rawExamCategoryId) => {
  const hasCat =
    rawCategory !== undefined &&
    rawCategory !== null &&
    String(rawCategory).trim() !== "";
  const hasEcId =
    rawExamCategoryId !== undefined &&
    rawExamCategoryId !== null &&
    String(rawExamCategoryId).trim() !== "";
  if (!hasCat && !hasEcId)
    return { category: undefined, examCategoryId: undefined };

  const allCategories = await dbHelpers.find("examCategories", {
    includeInactive: true,
  });
  const activeCategories = allCategories.filter(
    (c) => c.isActive !== false && c.is_active !== false,
  );

  const matchIn = (list, needle) => {
    const text = String(needle).trim();
    const lower = text.toLowerCase();
    return list.find(
      (c) =>
        String(c.id) === text ||
        String(c.categoryId || "").toLowerCase() === lower ||
        String(c.slug || "").toLowerCase() === lower ||
        String(c.label || "").toLowerCase() === lower,
    );
  };

  let matchedEc = null;
  if (hasEcId) {
    matchedEc =
      matchIn(activeCategories, rawExamCategoryId) ||
      matchIn(allCategories, rawExamCategoryId);
    if (!matchedEc) {
      return {
        error: `Invalid exam_category_id: "${rawExamCategoryId}". Must be a valid exam category ID or slug.`,
      };
    }
  }

  let matchedCat = null;
  if (hasCat) {
    matchedCat =
      matchIn(activeCategories, rawCategory) ||
      matchIn(allCategories, rawCategory);
    if (!matchedCat) {
      return {
        error: `Invalid category: ${rawCategory}. Must be a valid category ID or slug.`,
      };
    }
  }

  if (
    matchedEc &&
    matchedCat &&
    String(matchedEc.id) !== String(matchedCat.id)
  ) {
    return {
      error: `category "${rawCategory}" does not match exam_category_id "${rawExamCategoryId}".`,
    };
  }

  const resolved = matchedEc || matchedCat;
  return {
    category: hasCat
      ? String(rawCategory).trim()
      : String(resolved.categoryId || resolved.slug || resolved.id),
    examCategoryId: resolved.id ? Number(resolved.id) : null,
  };
};

const seasonIdFrom = (body) =>
  Object.hasOwn(body, "season_id") ? body.season_id : body.seasonId;

const resolveSeasonId = async (raw, examId) => {
  if (raw === undefined) return { provided: false, seasonId: undefined };
  if (raw === null || String(raw).trim() === "")
    return { provided: true, seasonId: null };
  if (examId == null)
    return {
      provided: true,
      error: "Choose an exam before assigning an exam cycle.",
    };
  const text = String(raw).trim();
  const { rows } = await pool.query(
    `SELECT id, exam_id FROM exam_seasons
     WHERE (id::text = $1 OR LOWER(season_slug) = LOWER($1))
       AND NOT COALESCE(is_deleted, false)
     ORDER BY (id::text = $1) DESC, id
     LIMIT 1`,
    [text],
  );
  if (!rows.length) {
    return {
      provided: true,
      error: `Invalid seasonId: "${raw}". Must be a valid exam season ID or slug.`,
    };
  }
  if (String(rows[0].exam_id) !== String(examId)) {
    return {
      provided: true,
      error: "The selected exam cycle belongs to a different exam.",
    };
  }
  return { provided: true, seasonId: rows[0].id };
};

const testSeriesSchema = createSchema()
  .field("title", {
    type: "string",
    required: true,
    minLength: 2,
    maxLength: 200,
  })
  .field("slug", { type: "string", required: false, maxLength: 200 })
  .field("description", { type: "string", required: false, maxLength: 2000 })
  .field("is_pro", { type: "boolean", required: false })
  .field("isPro", { type: "boolean", required: false })
  .field("stages", { type: "array", required: false })
  .field("category", { type: "string", required: false, maxLength: 100 })
  .field("exam_category_id", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("exam_category_id"),
  })
  .field("examCategoryId", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("examCategoryId"),
  })
  .field("season_id", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("season_id"),
  })
  .field("seasonId", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("seasonId"),
  })
  .field("exam_id", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("exam_id"),
  })
  .field("examId", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("examId"),
  })
  .field("testCategoryIds", { type: "array", required: false })
  .field("testSubCategoryIds", { type: "array", required: false })
  .field("price", { type: "number", required: false, min: 0 })
  .field("difficulty", { type: "string", required: false, maxLength: 50 })
  .field("tags", { type: "array", required: false })
  .field("is_active", { type: "boolean", required: false })
  .field("isActive", { type: "boolean", required: false })
  .field("is_pinned", { type: "boolean", required: false })
  .field("isPinned", { type: "boolean", required: false })
  .field("total_tests", { type: "integer", required: false, min: 0 })
  .field("totalTests", { type: "integer", required: false, min: 0 })
  .field("order", { type: "integer", required: false, min: 0 })
  .field("banner_asset_id", { type: "id", required: false })
  .field("bannerAssetId", { type: "id", required: false })
  .field("promotion_banner_asset_id", { type: "id", required: false })
  .field("promotionBannerAssetId", { type: "id", required: false });

const testSeriesUpdateSchema = createSchema()
  .field("title", {
    type: "string",
    required: false,
    minLength: 2,
    maxLength: 200,
  })
  .field("slug", { type: "string", required: false, maxLength: 200 })
  .field("description", { type: "string", required: false, maxLength: 2000 })
  .field("is_pro", { type: "boolean", required: false })
  .field("isPro", { type: "boolean", required: false })
  .field("stages", { type: "array", required: false })
  .field("category", { type: "string", required: false, maxLength: 100 })
  .field("exam_category_id", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("exam_category_id"),
  })
  .field("examCategoryId", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("examCategoryId"),
  })
  .field("season_id", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("season_id"),
  })
  .field("seasonId", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("seasonId"),
  })
  .field("exam_id", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("exam_id"),
  })
  .field("examId", {
    type: "mixed",
    required: false,
    custom: validateFlexibleIdOrSlug("examId"),
  })
  .field("testCategoryIds", { type: "array", required: false })
  .field("testSubCategoryIds", { type: "array", required: false })
  .field("price", { type: "number", required: false, min: 0 })
  .field("difficulty", { type: "string", required: false, maxLength: 50 })
  .field("tags", { type: "array", required: false })
  .field("is_active", { type: "boolean", required: false })
  .field("isActive", { type: "boolean", required: false })
  .field("is_pinned", { type: "boolean", required: false })
  .field("isPinned", { type: "boolean", required: false })
  .field("total_tests", { type: "integer", required: false, min: 0 })
  .field("totalTests", { type: "integer", required: false, min: 0 })
  .field("order", { type: "integer", required: false, min: 0 })
  .field("banner_asset_id", { type: "id", required: false })
  .field("bannerAssetId", { type: "id", required: false })
  .field("promotion_banner_asset_id", { type: "id", required: false })
  .field("promotionBannerAssetId", { type: "id", required: false });
function categorizeTests(rawTests = []) {
  const pypYears = [];
  let pypCount = 0;
  let liveCount = 0;
  let fullMockCount = 0;
  let quizCount = 0;
  const otherCounts = {};

  rawTests.forEach((t) => {
    const cat = String(t.category || "");
    const sub = String(t.sub_category || "");
    const type = String(t.type || "");
    const isLive = Boolean(t.is_live);

    if (cat.toLowerCase() === "pyps" || /^\d{4}$/.test(sub.trim())) {
      pypCount++;
      const year = parseInt(sub.trim(), 10);
      if (year && !isNaN(year)) pypYears.push(year);
    } else if (
      type.toLowerCase() === "quiz" ||
      sub.toLowerCase().includes("quiz") ||
      cat.toLowerCase().includes("quiz")
    ) {
      quizCount++;
    } else if (isLive || sub.toLowerCase().includes("live")) {
      liveCount++;
    } else if (
      sub.toLowerCase().includes("full mock") ||
      type.toLowerCase().includes("mock")
    ) {
      fullMockCount++;
    } else {
      const label = sub || cat || type || "Mock Tests";
      otherCounts[label] = (otherCounts[label] || 0) + 1;
    }
  });

  const testTypesMap = {};
  if (pypCount > 0) {
    if (pypYears.length > 0) {
      const minYear = Math.min(...pypYears);
      const maxYear = Math.max(...pypYears);
      const label =
        minYear === maxYear
          ? `Previous Year Papers (${minYear})`
          : `Previous Year Papers (${minYear} - ${maxYear})`;
      testTypesMap[label] = pypCount;
    } else {
      testTypesMap["Previous Year Papers"] = pypCount;
    }
  }

  if (liveCount > 0) testTypesMap["Live Tests"] = liveCount;
  if (fullMockCount > 0) testTypesMap["Full Mock Tests"] = fullMockCount;
  if (quizCount > 0) testTypesMap["Speed & Topic Quizzes"] = quizCount;
  Object.entries(otherCounts).forEach(([k, v]) => {
    testTypesMap[k] = v;
  });

  return testTypesMap;
}

// ===== TEST SERIES MANAGEMENT =====

router.get(
  "/test-series",
  responseCache("admin-test-series-list", 60),
  asyncHandler(async (req, res) => {
    // Admin needs to see all series (active + inactive) by default. Support query filters:
    // ?status=all|active|inactive or ?isActive=true|false or ?includeInactive=true
    const filter = { includeInactive: true };
    const status = String(req.query.status || "").toLowerCase();
    const includeInactive = String(
      req.query.includeInactive || "",
    ).toLowerCase();
    if (status === "active") filter.isActive = true;
    else if (status === "inactive") filter.isActive = false;
    else if (req.query.isActive !== undefined && req.query.isActive !== "") {
      filter.isActive = String(req.query.isActive).toLowerCase() === "true";
    } else if (includeInactive === "false") {
      filter.isActive = true;
    }
    if (req.query.examCategoryId || req.query.exam_category_id) {
      filter.examCategoryId =
        req.query.examCategoryId || req.query.exam_category_id;
    }

    if (req.query.countOnly === "true") {
      const count = await dbHelpers.count("testSeries", filter);
      return res.json({ success: true, count, data: { count } });
    }

    let series = [];
    const [seriesResult, resCount] = await Promise.all([
      dbHelpers.find("testSeries", filter),
      pool.query(
        `SELECT 
           series_id, 
           COUNT(*) FILTER (WHERE COALESCE(is_live, false) = false) as actual_count,
           COUNT(*) FILTER (WHERE is_live = true) as live_count,
           SUM(CASE WHEN COALESCE(is_live, false) = false AND (COALESCE(is_pro, false) = false OR type ILIKE 'free') THEN 1 ELSE 0 END) as free_count,
           json_agg(json_build_object('category', category, 'sub_category', sub_category, 'type', type, 'is_live', is_live)) as raw_tests
         FROM tests 
         WHERE is_active = true AND COALESCE(is_deleted, false) = false
         GROUP BY series_id`,
      ),
    ]);

    series = seriesResult || [];
    const countsMap = {};
    resCount.rows.forEach((r) => {
      countsMap[String(r.series_id)] = r;
    });

    series = series.map((s) => {
      const sid = String(s._id || s.id);
      const metrics = countsMap[sid];
      const rawTests = metrics ? metrics.raw_tests || [] : [];
      const testTypesMap = categorizeTests(rawTests);

      const totalTests = metrics ? parseInt(metrics.actual_count, 10) : 0;
      const liveTests = metrics ? parseInt(metrics.live_count, 10) : 0;
      const freeTests = metrics ? parseInt(metrics.free_count, 10) : 0;

      return {
        ...s,
        examId: s.examId || s.exam_id || null,
        totalTests,
        liveTests,
        freeTests,
        testTypes: Object.keys(testTypesMap),
        testCounts: testTypesMap,
      };
    });

    res.json({ success: true, count: series.length, data: series });
  }),
);

router.get(
  "/test-series/:id",
  asyncHandler(async (req, res) => {
    const series = await TestSeries.findByIdentifier(req.params.id);
    if (!series) {
      return res
        .status(404)
        .json({ success: false, message: "Test series not found" });
    }
    const seriesWithBanners = await attachTestBannerUrls([series]);
    res.json({ success: true, data: seriesWithBanners[0] });
  }),
);

router.post(
  "/test-series",
  validateBody(testSeriesSchema),
  asyncHandler(async (req, res) => {
    const allSeries = await dbHelpers.find("testSeries");
    const maxOrder = allSeries.reduce(
      (max, s) => Math.max(max, s.order ?? 0),
      0,
    );

    const body = req.validatedBody || req.body;
    const examInput = body.exam_id ?? body.examId ?? "";
    const resolvedExamId = await resolveExamId(examInput);
    if (resolvedExamId === undefined) {
      return res.status(400).json({
        success: false,
        message: `Invalid exam_id: "${examInput}". Must be a valid exam ID, slug, or title.`,
      });
    }

    const rawEcId = body.exam_category_id ?? body.examCategoryId;
    const catResolution = await resolveExamCategory(body.category, rawEcId);
    if (catResolution.error) {
      return res.status(400).json({
        success: false,
        message: catResolution.error,
      });
    }

    const rawSeason = seasonIdFrom(req.body);
    const seasonResolution = await resolveSeasonId(rawSeason, resolvedExamId);
    if (seasonResolution.error) {
      return res.status(400).json({
        success: false,
        message: seasonResolution.error,
      });
    }

    const payload = {
      ...Object.fromEntries(Object.entries(body).filter(([_, v]) => v != null)),
      bannerAssetId: parseAssetId(body.bannerAssetId || body.banner_asset_id),
      promotionBannerAssetId: parseAssetId(
        body.promotionBannerAssetId || body.promotion_banner_asset_id,
      ),
      order: body.order ?? maxOrder + 1,
      exam_id: resolvedExamId,
      examId: resolvedExamId,
    };
    if (catResolution.category !== undefined) {
      payload.category = catResolution.category;
    }
    if (catResolution.examCategoryId !== undefined) {
      payload.exam_category_id = catResolution.examCategoryId;
      payload.examCategoryId = catResolution.examCategoryId;
    }
    if (seasonResolution.provided) {
      payload.season_id = seasonResolution.seasonId;
      payload.seasonId = seasonResolution.seasonId;
    }

    const newSeries = await dbHelpers.insertOne("testSeries", payload);
    await invalidateTestSeriesCaches();
    res.status(201).json({ success: true, data: newSeries });
  }),
);

router.put(
  "/test-series/:id",
  validateBody(testSeriesUpdateSchema),
  asyncHandler(async (req, res) => {
    const series = await TestSeries.findByIdentifier(req.params.id);
    if (!series) {
      return res
        .status(404)
        .json({ success: false, message: "Test series not found" });
    }

    const body = req.validatedBody || req.body;
    if (body.slug && body.slug !== series.slug) {
      const existingSlug = await dbHelpers.findOne("testSeries", {
        slug: body.slug,
      });
      if (
        existingSlug &&
        String(existingSlug.id || existingSlug._id) !==
          String(series.id || series._id)
      ) {
        return res.status(400).json({
          success: false,
          message: "A test series with this slug already exists",
        });
      }
    }

    const examInput =
      "exam_id" in req.body || "examId" in req.body
        ? (body.exam_id ?? body.examId ?? "")
        : undefined;
    const payload = {
      ...Object.fromEntries(Object.entries(body).filter(([_, v]) => v != null)),
    };
    if ("bannerAssetId" in req.body || "banner_asset_id" in req.body) {
      payload.bannerAssetId = parseAssetId(
        req.body.bannerAssetId ?? req.body.banner_asset_id,
      );
    }
    if (
      "promotionBannerAssetId" in req.body ||
      "promotion_banner_asset_id" in req.body
    ) {
      payload.promotionBannerAssetId = parseAssetId(
        req.body.promotionBannerAssetId ?? req.body.promotion_banner_asset_id,
      );
    }
    if (examInput !== undefined) {
      const resolvedExamId = await resolveExamId(examInput);
      if (resolvedExamId === undefined) {
        return res.status(400).json({
          success: false,
          message: `Invalid exam_id: "${examInput}". Must be a valid exam ID, slug, or title.`,
        });
      }
      payload.exam_id = resolvedExamId;
      payload.examId = resolvedExamId;
    } else {
      delete payload.exam_id;
      delete payload.examId;
    }

    const hasCatInReq = "category" in req.body;
    const hasEcInReq =
      "exam_category_id" in req.body || "examCategoryId" in req.body;
    if (hasCatInReq || hasEcInReq) {
      const rawEc = req.body.exam_category_id ?? req.body.examCategoryId;
      const rawCat = req.body.category;
      const clearingEc =
        hasEcInReq && (rawEc === null || String(rawEc).trim() === "");
      const catResolution = await resolveExamCategory(
        hasCatInReq ? rawCat : undefined,
        hasEcInReq && !clearingEc ? rawEc : undefined,
      );
      if (catResolution.error) {
        return res.status(400).json({
          success: false,
          message: catResolution.error,
        });
      }
      if (catResolution.category !== undefined) {
        payload.category = catResolution.category;
      }
      if (clearingEc) {
        payload.exam_category_id = null;
        payload.examCategoryId = null;
      } else if (catResolution.examCategoryId !== undefined) {
        payload.exam_category_id = catResolution.examCategoryId;
        payload.examCategoryId = catResolution.examCategoryId;
      }
    }

    const hasSeasonInput = "season_id" in req.body || "seasonId" in req.body;
    const existingSeasonId = series.seasonId ?? series.season_id;
    const effectiveExamId =
      examInput === undefined
        ? (series.examId ?? series.exam_id ?? null)
        : payload.exam_id;
    // Changing the exam must not leave a now-mismatched existing cycle.
    if (
      hasSeasonInput ||
      (examInput !== undefined && existingSeasonId != null)
    ) {
      const rawSeason = hasSeasonInput
        ? seasonIdFrom(req.body)
        : existingSeasonId;
      const seasonResolution = await resolveSeasonId(
        rawSeason,
        effectiveExamId,
      );
      if (seasonResolution.error) {
        return res
          .status(400)
          .json({ success: false, message: seasonResolution.error });
      }
      payload.season_id = seasonResolution.seasonId;
      payload.seasonId = seasonResolution.seasonId;
    }

    if (body.isActive != null) payload.is_active = body.isActive;
    if (body.isPinned != null) payload.is_pinned = body.isPinned;
    if (body.isPro != null) payload.is_pro = body.isPro;
    if (body.totalTests != null) payload.total_tests = body.totalTests;

    const updated = await dbHelpers.updateById(
      "testSeries",
      series._id || series.id,
      payload,
    );
    await invalidateTestSeriesCaches();
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/test-series/:id",
  asyncHandler(async (req, res) => {
    const series = await TestSeries.findByIdentifier(req.params.id);
    if (!series) {
      return res
        .status(404)
        .json({ success: false, message: "Test series not found" });
    }

    const seriesId = series._id || series.id;
    const runTx =
      typeof dbHelpers.withTransaction === "function"
        ? dbHelpers.withTransaction.bind(dbHelpers)
        : async (cb) => cb(pool);

    const deleted = await runTx(async (client) => {
      await client.query(
        `UPDATE tests
         SET _orphaned = true,
             _deleted_series_id = $1,
             orphaned_at = NOW(),
             status = 'draft',
             is_live = false,
             updated_at = NOW()
         WHERE series_id = $1 AND is_active = true`,
        [seriesId],
      );

      return dbHelpers.softDelete("testSeries", seriesId, req.user?.id, client);
    });

    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Test series not found" });
    }
    await invalidateTestSeriesCaches([
      "admin-tests-orphaned",
      "admin-tests-list",
      "tests-list-v2",
      "tests-tag-v2",
      "tests-series-v3",
    ]);
    res.json({ success: true, message: "Test series deleted" });
  }),
);

router.post(
  "/test-series/bulk-upload",
  memoryUpload.single("file"),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      return res
        .status(400)
        .json({ success: false, message: "No file uploaded" });
    }

    const rawData = await parseSpreadsheetBuffer(req.file.buffer);

    if (rawData.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "No data found in file" });
    }

    const inserted = [];
    const errors = [];

    for (let i = 0; i < rawData.length; i++) {
      const row = rawData[i];
      try {
        const seriesTitle = String(row.title || row.name || "").trim();
        if (!seriesTitle) {
          errors.push({
            row: i + 2,
            error: "Missing required field: title or name",
          });
          continue;
        }

        const bulkExamId = await resolveExamId(row.examId || row.exam_id || "");
        if (bulkExamId === undefined) {
          errors.push({
            row: i + 2,
            error: `Invalid exam_id: "${row.examId || row.exam_id}". Must be a valid exam ID, slug, or title.`,
          });
          continue;
        }

        const payload = {
          name: String(row.name || seriesTitle).trim(),
          title: seriesTitle,
          slug:
            row.slug?.trim() ||
            seriesTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
          description: row.description?.trim() || "",
          is_pro: row.is_pro === "true" || row.is_pro === true || false,
          category: row.category?.trim() || "",
          exam_id: bulkExamId,
          examId: bulkExamId,
          price: parseInt(row.price) || 0,
          difficulty: row.difficulty?.trim() || "medium",
          is_active: row.is_active !== "false" && row.is_active !== false,
        };

        const newSeries = await dbHelpers.insertOne("testSeries", payload);
        inserted.push(newSeries);
      } catch (err) {
        errors.push({ row: i + 2, error: err.message });
      }
    }

    if (inserted.length > 0) await invalidateTestSeriesCaches();
    res.status(201).json({
      success: true,
      data: inserted,
      count: inserted.length,
      errors: errors.length > 0 ? errors : undefined,
    });
  }),
);

export default router;
