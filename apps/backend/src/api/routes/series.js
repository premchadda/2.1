import express from "express";
import { optionalAuth } from "../../middleware/auth.middleware.js";
import { idsMatch } from "../../services/core/common.js";
import {
  findEntityByIdentifier,
  getInternalId,
} from "../../shared/utils/identifier-utils.js";
import EnrollmentService from "../../services/EnrollmentService.js";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { toPublicTestDTO } from "../../modules/tests/test.routes.js";
import { isPypSlug } from "../../utils/slug-helpers.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// Helper to parse user count strings like "125.6k" to numbers for sorting
function parseUserCount(countStr) {
  if (!countStr) return 0;
  if (typeof countStr === "number") return countStr;
  const str = String(countStr).toLowerCase();
  if (str.endsWith("k")) {
    return parseFloat(str) * 1000;
  } else if (str.endsWith("m")) {
    return parseFloat(str) * 1000000;
  }
  return parseInt(str, 10) || 0;
}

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

// In-memory cache for static series reference metadata (stages, exam_categories, exams)
let cachedStaticMetadata = null;
let staticMetadataExpiry = 0;
const STATIC_METADATA_TTL_MS = 60 * 1000; // 60 seconds

async function getStaticSeriesMetadata() {
  const now = Date.now();
  if (cachedStaticMetadata && now < staticMetadataExpiry) {
    return cachedStaticMetadata;
  }
  try {
    const [stagesRes, categoriesRes, examsRes] = await Promise.all([
      dbHelpers.pool.query(
        "SELECT id, name FROM stages WHERE is_active = true",
      ),
      dbHelpers.pool.query(
        "SELECT id, category_id, label, slug FROM exam_categories WHERE is_active = true",
      ),
      dbHelpers.pool.query(
        "SELECT id, exam_id, category_id, title, slug FROM exams WHERE is_active = true",
      ),
    ]);

    const stagesMap = new Map();
    (stagesRes.rows || []).forEach((s) => {
      if (s.id) stagesMap.set(String(s.id), s.name);
      if (s._id) stagesMap.set(String(s._id), s.name);
    });

    const categoriesMap = new Map();
    (categoriesRes.rows || []).forEach((c) => {
      if (c.id) categoriesMap.set(String(c.id), c.label);
      if (c.category_id) categoriesMap.set(String(c.category_id), c.label);
      if (c.slug) categoriesMap.set(String(c.slug), c.label);
    });

    const examsMap = new Map();
    (examsRes.rows || []).forEach((e) => {
      if (e.id) examsMap.set(String(e.id), e.title);
      if (e.exam_id) examsMap.set(String(e.exam_id), e.title);
      if (e.slug) examsMap.set(String(e.slug), e.title);
    });

    const meta = { stagesMap, categoriesMap, examsMap };
    cachedStaticMetadata = meta;
    staticMetadataExpiry = now + STATIC_METADATA_TTL_MS;
    return meta;
  } catch (err) {
    logger.error("Error fetching static series metadata", err);
    return (
      cachedStaticMetadata || {
        stagesMap: new Map(),
        categoriesMap: new Map(),
        examsMap: new Map(),
      }
    );
  }
}

// Helper function to calculate actual test counts for series
async function enrichSeriesWithTestCounts(seriesList) {
  if (!seriesList || seriesList.length === 0) return seriesList;

  const seriesIds = seriesList.map((s) => getInternalId(s)).filter(Boolean);

  let testsResult = { rows: [] };
  let enrollmentsResult = { rows: [] };

  const numericSeriesIds = seriesIds
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);

  const [dynamicCounts, staticMeta] = await Promise.all([
    numericSeriesIds.length > 0
      ? Promise.all([
          dbHelpers.pool.query(
            `SELECT series_id, COUNT(*) as actual_count, 
                  SUM(CASE WHEN is_pro = false OR type ILIKE 'free' THEN 1 ELSE 0 END) as free_count,
                  json_agg(json_build_object('category', category, 'sub_category', sub_category, 'type', type, 'is_live', is_live)) as raw_tests
           FROM tests 
           WHERE is_active = true
             AND COALESCE(is_deleted, false) = false
             AND (status IN ('published', 'active') OR status IS NULL)
             AND series_id = ANY($1::int[])
           GROUP BY series_id`,
            [numericSeriesIds],
          ),
          dbHelpers.pool.query(
            `SELECT series_id, COUNT(*) as count 
           FROM enrollments 
           WHERE series_id = ANY($1::int[])
           GROUP BY series_id`,
            [numericSeriesIds],
          ),
        ]).catch((e) => {
          logger.error("Error fetching series counts", e);
          return [{ rows: [] }, { rows: [] }];
        })
      : Promise.resolve([{ rows: [] }, { rows: [] }]),
    getStaticSeriesMetadata(),
  ]);

  testsResult = dynamicCounts[0] || { rows: [] };
  enrollmentsResult = dynamicCounts[1] || { rows: [] };
  const { stagesMap, categoriesMap, examsMap } = staticMeta;

  const testRowMap = new Map();
  (testsResult.rows || []).forEach((r) => {
    testRowMap.set(String(r.series_id), r);
  });
  const enrollmentRowMap = new Map();
  (enrollmentsResult.rows || []).forEach((r) => {
    enrollmentRowMap.set(String(r.series_id), r);
  });

  return seriesList.map((series) => {
    const sId = String(getInternalId(series));
    const testRow = testRowMap.get(sId);
    const storedTotal = parseInt(series.total_tests ?? series.totalTests) || 0;
    const storedFree = parseInt(series.free_tests ?? series.freeTests) || 0;
    const actualTestCount = testRow
      ? parseInt(testRow.actual_count)
      : storedTotal;
    const freeTestCount = testRow ? parseInt(testRow.free_count) : storedFree;
    const rawTests = testRow ? testRow.raw_tests || [] : [];
    const testTypesMap = categorizeTests(rawTests);

    const enrollmentRow = enrollmentRowMap.get(sId);
    const enrollmentCount = enrollmentRow ? parseInt(enrollmentRow.count) : 0;

    // Get stage names for this series (O(1) lookups)
    const stageNames = [];
    if (series.stages && Array.isArray(series.stages)) {
      series.stages.forEach((stageId) => {
        const stageName = stagesMap.get(String(stageId));
        if (stageName) {
          stageNames.push(stageName);
        }
      });
    }

    // Get category name for this series (O(1) lookup)
    const categoryName = series.category
      ? categoriesMap.get(String(series.category)) || null
      : null;

    // Get exam name for this series (O(1) lookup)
    const examId = series.examId || series.exam_id || series.exam_id_fk;
    const examName = examId ? examsMap.get(String(examId)) || null : null;

    // Format user count as string (e.g., "1.2K", "500")
    const formatUserCount = (count) => {
      if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
      if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
      return count.toString();
    };

    const baseUsers = parseUserCount(
      series.active_users ||
        series.users ||
        series.users_count ||
        series.activeUsers ||
        0,
    );
    const finalUserCount =
      enrollmentCount > 0 ? enrollmentCount : Math.min(baseUsers || 0, 5);

    return {
      ...series,
      totalTests: actualTestCount,
      total_tests: actualTestCount,
      freeTests: freeTestCount,
      free_tests: freeTestCount,
      testCounts: testTypesMap,
      testTypes: Object.keys(testTypesMap),
      activeUsers: formatUserCount(finalUserCount),
      users: formatUserCount(finalUserCount),
      usersCount: finalUserCount,
      enrollmentCount: finalUserCount,
      stageNames: stageNames,
      categoryName: categoryName,
      examName: examName,
    };
  });
}

// @route   GET /api/series
// @desc    Get all test series
// @access  Public
router.get(
  "/",
  responseCache("series-list-v2", 600, { userScoped: false }),
  async (req, res) => {
    try {
      const { category, search, sort = "popular" } = req.query;

      const query = { isActive: true };

      if (category && category !== "all") {
        query.category = category;
      }

      if (search) {
        // For lowdb we needed find then filter, but let's stick to what was there and fix slowly
        const allSeries = await dbHelpers.find("testSeries", query);
        const filtered = allSeries.filter(
          (series) =>
            series.title &&
            series.title.toLowerCase().includes(search.toLowerCase()),
        );
        const enrichedSeries = await enrichSeriesWithTestCounts(filtered);
        return res.json({
          success: true,
          count: enrichedSeries.length,
          data: enrichedSeries,
        });
      }

      const series = await dbHelpers.find("testSeries", query);

      // Enrich with actual test counts
      const enrichedSeries = await enrichSeriesWithTestCounts(series);

      // Sort logic
      const sortedSeries = [...enrichedSeries];
      sortedSeries.sort((a, b) => {
        // Pinned series always come first
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        // If both are pinned, sort by manual order
        if (a.isPinned && b.isPinned) return (a.order || 0) - (b.order || 0);

        // Otherwise applies the requested activity-based sorting (or default popular)
        switch (sort) {
          case "rating":
            return (b.rating || 0) - (a.rating || 0);
          case "tests":
            return (b.totalTests || 0) - (a.totalTests || 0);
          case "newest":
            return new Date(b.createdAt) - new Date(a.createdAt);
          default: {
            const aUserCount = parseUserCount(
              a.activeUsers || a.usersCount || "0",
            );
            const bUserCount = parseUserCount(
              b.activeUsers || b.usersCount || "0",
            );
            return bUserCount - aUserCount;
          }
        }
      });

      res.json({
        success: true,
        count: sortedSeries.length,
        data: sortedSeries,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/series/:slug
// @desc    Get single test series by slug
// @access  Public
router.get(
  "/:slug",
  responseCache("series-detail", 60, { userScoped: true }),
  optionalAuth,
  async (req, res) => {
    try {
      const series = await findEntityByIdentifier(
        dbHelpers,
        "testSeries",
        req.params.slug,
        {
          slugFields: ["slug"],
        },
      );

      if (!series || series.isActive === false) {
        return res.status(404).json({
          success: false,
          message: "Test series not found",
        });
      }

      const sId = String(getInternalId(series));
      const numericSeriesId = Number(sId);
      const hasNumericSeriesId =
        Number.isInteger(numericSeriesId) && numericSeriesId > 0;

      // Run all independent series detail queries in ONE parallel wave & reuse 60s cached static metadata
      const [testsResult, dbEnrolled, staticMeta, enrollResult] =
        await Promise.all([
          hasNumericSeriesId
            ? dbHelpers.pool
                .query(
                  `SELECT COUNT(*) as actual_count,
                          SUM(CASE WHEN is_pro = false OR type ILIKE 'free' THEN 1 ELSE 0 END) as free_count,
                          json_agg(json_build_object('category', category, 'sub_category', sub_category, 'type', type, 'is_live', is_live)) as raw_tests
                   FROM tests
                   WHERE is_active = true
                     AND COALESCE(is_deleted, false) = false
                     AND (status IN ('published', 'active') OR status IS NULL)
                     AND series_id = $1`,
                  [numericSeriesId],
                )
                .catch((e) => {
                  logger.error(e);
                  return { rows: [] };
                })
            : Promise.resolve({ rows: [] }),
          req.user
            ? EnrollmentService.isEnrolledInSeries(
                dbHelpers,
                req.user.id,
                getInternalId(series),
              ).catch(() => false)
            : Promise.resolve(false),
          getStaticSeriesMetadata(),
          hasNumericSeriesId
            ? dbHelpers.pool
                .query(
                  `SELECT COUNT(DISTINCT user_id) as count FROM enrollments WHERE series_id = $1 AND is_active = true`,
                  [numericSeriesId],
                )
                .catch(() => ({ rows: [] }))
            : Promise.resolve({ rows: [] }),
        ]);

      let actualTestCount = 0;
      let freeTestCount = 0;
      let rawPublishedTests = [];
      if (testsResult?.rows?.length > 0) {
        actualTestCount = parseInt(testsResult.rows[0].actual_count, 10) || 0;
        freeTestCount = parseInt(testsResult.rows[0].free_count, 10) || 0;
        rawPublishedTests = Array.isArray(testsResult.rows[0].raw_tests)
          ? testsResult.rows[0].raw_tests.filter(Boolean)
          : [];
      }

      // Check if user is enrolled - primary: enrollments table, fallback: legacy enrolledSeries
      let isEnrolled = Boolean(dbEnrolled);
      if (req.user && !isEnrolled) {
        const userSeries = Array.isArray(req.user.enrolledSeries)
          ? req.user.enrolledSeries
          : [];
        const seriesId = getInternalId(series);
        isEnrolled = userSeries.some(
          (entry) =>
            idsMatch(entry, series._id) ||
            idsMatch(entry, series.id) ||
            idsMatch(entry, seriesId),
        );
      }

      const { categoriesMap, examsMap } = staticMeta;
      const catId = series.category;
      const categoryName = catId
        ? categoriesMap.get(String(catId)) || null
        : null;
      const examId = series.examId || series.exam_id || series.exam_id_fk;
      const examName = examId ? examsMap.get(String(examId)) || null : null;

      // Calculate section breakdown counts if available in series.sections, else from published tests
      let sectionTotalTests = 0;
      let sectionFreeTests = 0;
      const testCounts = {};
      if (Array.isArray(series.sections) && series.sections.length > 0) {
        series.sections.forEach((sec) => {
          const free = Number(sec.freeTestCount) || 0;
          const paid = Number(sec.paidTestCount) || 0;
          const total = free + paid;
          if (total > 0) {
            sectionTotalTests += total;
            sectionFreeTests += free;
            testCounts[sec.name] = total;
          }
        });
      } else if (rawPublishedTests.length > 0) {
        Object.assign(testCounts, categorizeTests(rawPublishedTests));
      }

      const dbTotalTests =
        parseInt(series.total_tests || series.totalTests) || 0;
      const finalTotalTests = Math.max(
        actualTestCount,
        dbTotalTests,
        sectionTotalTests,
      );
      const dbFreeTests = parseInt(series.free_tests || series.freeTests) || 0;
      const finalFreeTests =
        freeTestCount > 0
          ? freeTestCount
          : sectionFreeTests > 0
            ? sectionFreeTests
            : dbFreeTests;

      // Calculate real user enrollments (already fetched in parallel wave above)
      const enrollmentCount =
        enrollResult?.rows?.length > 0
          ? parseInt(enrollResult.rows[0].count, 10) || 0
          : 0;

      const finalUserCount =
        enrollmentCount > 0
          ? enrollmentCount
          : Math.min(
              parseInt(series.users_count || series.usersCount || 0) || 0,
              5,
            );

      const formatUserCount = (count) => {
        if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
        if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
        return count.toString();
      };

      res.json({
        success: true,
        data: {
          ...series,
          totalTests: finalTotalTests,
          total_tests: finalTotalTests,
          freeTests: finalFreeTests,
          free_tests: finalFreeTests,
          testCounts:
            Object.keys(testCounts).length > 0
              ? testCounts
              : series.testCounts || series.test_counts || {},
          testTypes:
            Object.keys(testCounts).length > 0
              ? Object.keys(testCounts)
              : series.testTypes || series.test_types || [],
          activeUsers: formatUserCount(finalUserCount),
          users: formatUserCount(finalUserCount),
          usersCount: finalUserCount,
          enrollmentCount: finalUserCount,
          isEnrolled,
          categoryName,
          examName,
        },
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/series/:slug/tests
// @desc    Get tests in a series
// @access  Public
router.get("/:slug/tests", optionalAuth, async (req, res) => {
  try {
    const series = await findEntityByIdentifier(
      dbHelpers,
      "testSeries",
      req.params.slug,
      {
        slugFields: ["slug"],
      },
    );

    if (!series || series.isActive === false) {
      return res.status(404).json({
        success: false,
        message: "Test series not found",
      });
    }

    const { category, subCategory, type, page, limit } = req.query;
    const sId = String(getInternalId(series));

    let tests = [];
    let baseTotalCount = 0;
    const numericSeriesId = Number(sId);
    if (Number.isInteger(numericSeriesId) && numericSeriesId > 0) {
      try {
        const result = await dbHelpers.pool.query(
          // Single query combining rows + total count via window function and indexed series_id predicate
          `SELECT id, series_id, slug, title, description, category, sub_category, type, total_questions, total_marks, duration, passing_marks, negative_marking, tags, is_live, live_schedule, scheduled_at, difficulty, is_active, created_at, updated_at, subject_id, is_pro, stage_id, banner_asset_id, promotion_banner_asset_id, is_coming_soon, public_id_uuid, public_id, category_path_ids, category_path_names, languages, coming_soon_date, test_category_id, stage_ids, section_id, status, year, is_deleted, deleted_by, deleted_at, _orphaned, _deleted_series_id, orphaned_at, cutoff_marks, published_at, live_at, expired_at, archived_at, state_updated_by, moderation_status, reviewed_by, reviewed_at, review_notes, instructions, test_type, start_time, end_time, shuffle_questions, shuffle_options, allow_review, max_attempts, version, attempt_count, imported_from, source_test_id, ai_explanation_enabled, _deleted_test_id, short_title, question_language_mode, is_pyq, pyq_year, show_config, timing_config, optional_section_config, attempt_rules, analysis_config, access_config, availability, is_featured, seo, exam_category_id, proctoring, adaptive, features, shift, pdf_asset_id, content_source, content_path, exam_id, COUNT(*) OVER()::int AS _base_total_count FROM tests WHERE is_active = true AND COALESCE(is_deleted, false) = false AND (status IN ('published', 'active') OR status IS NULL) AND series_id = $1 LIMIT 2000`,
          [numericSeriesId],
        );
        baseTotalCount =
          result.rows[0]?._base_total_count ?? result.rows.length;
        tests = result.rows.map(({ _base_total_count, ...row }) =>
          dbHelpers.toCamel(row),
        );
      } catch (e) {
        logger.error(e);
      }
    }

    const hasExtraFilters =
      (category && category !== "all") ||
      (subCategory && subCategory !== "all") ||
      (type && type !== "all");

    // Apply additional filters
    if (category && category !== "all") {
      tests = tests.filter(
        (t) =>
          t.category &&
          t.category.toLowerCase().includes(category.toLowerCase()),
      );
    }
    if (subCategory && subCategory !== "all") {
      tests = tests.filter(
        (t) =>
          t.subCategory &&
          t.subCategory.toLowerCase().includes(subCategory.toLowerCase()),
      );
    }
    if (type && type !== "all") {
      tests = tests.filter(
        (t) => t.type && t.type.toLowerCase() === type.toLowerCase(),
      );
    }

    const totalCount = hasExtraFilters ? tests.length : baseTotalCount;
    if (page && limit) {
      const p = Math.max(1, parseInt(page) || 1);
      const l = Math.min(100, Math.max(1, parseInt(limit) || 20));
      tests = tests.slice((p - 1) * l, p * l);
    }

    const publicTests = tests.map(toPublicTestDTO);

    res.json({
      success: true,
      count: publicTests.length,
      total: totalCount,
      data: publicTests,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/series/category/:category
// @desc    Get series by category
// @access  Public
router.get("/category/:category", async (req, res) => {
  try {
    const categoryQuery = isPypSlug(req.params.category)
      ? "PYPs"
      : req.params.category;
    const series = (
      await dbHelpers.find("testSeries", {
        category: categoryQuery,
        isActive: true,
      })
    ).sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (a.isPinned && b.isPinned) return (a.order || 0) - (b.order || 0);
      const aUserCount = parseUserCount(a.activeUsers || a.usersCount || "0");
      const bUserCount = parseUserCount(b.activeUsers || b.usersCount || "0");
      return bUserCount - aUserCount;
    });

    res.json({
      success: true,
      count: series.length,
      data: series,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

export default router;
