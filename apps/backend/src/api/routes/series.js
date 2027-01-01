import express from "express";
import { optionalAuth } from "../../middleware/auth.middleware.js";
import { idsMatch } from "../../services/core/common.js";
import {
  findEntityByIdentifier,
  getInternalId,
} from "../../shared/utils/identifier-utils.js";
import EnrollmentService from "../../services/EnrollmentService.js";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { readQuery } from "../../../config/database-replicas.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { toPublicTestDTO } from "../../modules/tests/test.routes.js";
import { isPypSlug } from "../../utils/slug-helpers.js";
import logger from "../../infrastructure/logger/logger.js";

import { catalogKind, catalogFree, publicCatalogVisibility, isPublicSeries, enrichAnnouncementSchedules } from "../../modules/tests/publicCatalogCounts.js";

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

// Aggregate equivalent published test rows in Postgres. A series with 300
// matching papers should transfer one count, not 300 JSON objects.
const SERIES_TEST_COUNTS_SQL = `
  SELECT series_id, category, sub_category, type, test_type, is_live, is_pyq, pyq_year,
         ${catalogKind("tests")} AS catalog_kind,
         COUNT(*)::int AS test_count,
         COUNT(*) FILTER (WHERE ${catalogFree("tests")})::int AS free_count
  FROM tests
  WHERE ${publicCatalogVisibility("tests")} AND NOT COALESCE(tests.is_coming_soon,false)
    AND series_id = ANY($1::int[])
  GROUP BY series_id, category, sub_category, type, test_type, is_live, is_pyq, pyq_year, catalog_kind`;

const SERIES_ENROLLMENT_COUNTS_SQL = `
  SELECT series_id, COUNT(DISTINCT user_id)::int AS count
  FROM enrollments
  WHERE is_active = true AND series_id = ANY($1::int[])
  GROUP BY series_id`;

function summarizeTests(groups) {
  const labels = new Map();
  let totalTests = 0;
  let freeTests = 0;
  let pypCount = 0;
  let liveTests = 0;
  let quizzes = 0;
  let mockTests = 0;
  let freeMockTests = 0;
  let minYear = null;
  let maxYear = null;

  const add = (label, count) =>
    labels.set(label, (labels.get(label) ?? 0) + count);

  for (const group of groups) {
    const count = Number(group.test_count);
    const category = String(group.category ?? "").trim();
    const sub = String(group.sub_category ?? "").trim();
    const type = String(group.type ?? "").trim();
    const subKey = sub.toLowerCase();
    const typeKey = type.toLowerCase();

    if (group.catalog_kind === "quiz") {
      quizzes += count;
      continue;
    }
    if (group.catalog_kind === "live") {
      liveTests += count;
      continue;
    }

    totalTests += count;
    freeTests += Number(group.free_count);
    if (group.catalog_kind === "mock") {
      mockTests += count;
      freeMockTests += Number(group.free_count);
    }
    if (group.catalog_kind === "pyp") {
      pypCount += count;
      const savedYear = String(group.pyq_year ?? sub);
      if (/^\d{4}$/.test(savedYear)) {
        const year = Number(savedYear);
        minYear = minYear === null ? year : Math.min(year, minYear);
        maxYear = maxYear === null ? year : Math.max(year, maxYear);
      }
    } else {
      const label =
        subKey.includes("full mock") || typeKey.includes("mock")
          ? "Full Mock Tests"
          : sub || category || type || "Uncategorized";
      add(label, count);
    }
  }

  const entries = [...labels].sort(([a], [b]) => a.localeCompare(b));
  if (pypCount > 0) {
    const period =
      minYear === null
        ? ""
        : minYear === maxYear
          ? ` (${minYear})`
          : ` (${minYear} - ${maxYear})`;
    entries.unshift([`Previous Year Papers${period}`, pypCount]);
  }
  const testCounts = Object.fromEntries(entries);
  return {
    totalTests,
    permanentTests: totalTests,
    allPublishedItems: totalTests + liveTests + quizzes,
    liveTests,
    quizzes,
    previousYearPapers: pypCount,
    mockTests,
    freeMockTests,
    freeTests,
    testCounts,
    testTypes: Object.keys(testCounts),
  };
}

// Cold/expired cache refreshes use the same 3 lookups per process, regardless
// of how many concurrent catalog requests need this reference data.
let cachedStaticMetadata = null;
let staticMetadataExpiry = 0;
let staticMetadataLoad = null;
const STATIC_METADATA_TTL_MS = 60 * 1000;

async function loadStaticSeriesMetadata() {
  const [stagesRes, categoriesRes, examsRes] = await Promise.all([
    readQuery("SELECT id, name FROM stages WHERE is_active = true"),
    readQuery(
      "SELECT id, category_id, label, slug FROM exam_categories WHERE is_active = true",
    ),
    readQuery(
      "SELECT id, exam_id, title, slug FROM exams WHERE is_active = true",
    ),
  ]);
  const stagesMap = new Map();
  for (const stage of stagesRes.rows) {
    if (stage.id) stagesMap.set(String(stage.id), stage.name);
  }
  const categoriesMap = new Map();
  for (const category of categoriesRes.rows) {
    for (const key of [category.id, category.category_id, category.slug]) {
      if (key) categoriesMap.set(String(key), category.label);
    }
  }
  const examsMap = new Map();
  for (const exam of examsRes.rows) {
    for (const key of [exam.id, exam.exam_id, exam.slug]) {
      if (key) examsMap.set(String(key), exam.title);
    }
  }
  const metadata = { stagesMap, categoriesMap, examsMap };
  cachedStaticMetadata = metadata;
  staticMetadataExpiry = Date.now() + STATIC_METADATA_TTL_MS;
  return metadata;
}

async function getStaticSeriesMetadata() {
  if (cachedStaticMetadata && Date.now() < staticMetadataExpiry) {
    return cachedStaticMetadata;
  }
  if (!staticMetadataLoad) {
    staticMetadataLoad = loadStaticSeriesMetadata()
      .catch((error) => {
        logger.error("Error fetching static series metadata", error);
        return (
          cachedStaticMetadata || {
            stagesMap: new Map(),
            categoriesMap: new Map(),
            examsMap: new Map(),
          }
        );
      })
      .finally(() => {
        staticMetadataLoad = null;
      });
  }
  return staticMetadataLoad;
}

function formatUserCount(count) {
  if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
  if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
  return String(count);
}

async function enrichSeriesWithTestCounts(seriesList) {
  seriesList = (seriesList ?? []).filter(isPublicSeries);
  if (!seriesList.length) return [];

  const seriesIds = [
    ...new Set(seriesList.map((series) => Number(getInternalId(series)))),
  ].filter((id) => Number.isInteger(id) && id > 0);

  const [testRows, enrollmentRows, staticMeta] = await Promise.all([
    seriesIds.length
      ? readQuery(SERIES_TEST_COUNTS_SQL, [seriesIds])
      : { rows: [] },
    seriesIds.length
      ? readQuery(SERIES_ENROLLMENT_COUNTS_SQL, [seriesIds])
      : { rows: [] },
    getStaticSeriesMetadata(),
  ]);

  const groupsBySeries = new Map();
  for (const group of testRows.rows) {
    const id = Number(group.series_id);
    if (!groupsBySeries.has(id)) groupsBySeries.set(id, []);
    groupsBySeries.get(id).push(group);
  }
  const enrollmentsBySeries = new Map(
    enrollmentRows.rows.map((row) => [
      Number(row.series_id),
      Number(row.count),
    ]),
  );

  return seriesList.map((series) => {
    const id = Number(getInternalId(series));
    const counts = summarizeTests(groupsBySeries.get(id) ?? []);
    const { totalTests, freeTests } = counts;
    const enrollmentCount = enrollmentsBySeries.get(id) ?? 0;
    const category = series.category;
    const examId = series.examId || series.exam_id || series.exam_id_fk;
    const stages = Array.isArray(series.stages) ? series.stages : [];

    return {
      ...series,
      ...counts,
      total_tests: totalTests,
      free_tests: freeTests,
      activeUsers: formatUserCount(enrollmentCount),
      users: formatUserCount(enrollmentCount),
      usersCount: enrollmentCount,
      enrollmentCount,
      stageNames: stages
        .map((stageId) => staticMeta.stagesMap.get(String(stageId)))
        .filter(Boolean),
      categoryName: staticMeta.categoriesMap.get(String(category)) ?? null,
      examName: staticMeta.examsMap.get(String(examId)) ?? null,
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
  optionalAuth,
  responseCache("series-detail", 60, { userScoped: true }),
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

      if (!isPublicSeries(series)) {
        return res.status(404).json({
          success: false,
          message: "Test series not found",
        });
      }

      const [[enrichedSeries], dbEnrolled] = await Promise.all([
        enrichSeriesWithTestCounts([series]),
        req.user
          ? EnrollmentService.isEnrolledInSeries(
              dbHelpers,
              req.user.id,
              getInternalId(series),
            ).catch(() => false)
          : false,
      ]);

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

      res.json({
        success: true,
        data: { ...enrichedSeries, isEnrolled },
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

    if (!isPublicSeries(series)) {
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
          `SELECT id, series_id, slug, title, description, category, sub_category, type, total_questions, total_marks, duration, passing_marks, negative_marking, tags, is_live, live_schedule, scheduled_at, difficulty, is_active, created_at, updated_at, subject_id, is_pro, stage_id, banner_asset_id, promotion_banner_asset_id, is_coming_soon, public_id_uuid, public_id, category_path_ids, category_path_names, languages, coming_soon_date, test_category_id, stage_ids, section_id, status, year, is_deleted, deleted_by, deleted_at, _orphaned, _deleted_series_id, orphaned_at, cutoff_marks, published_at, live_at, expired_at, archived_at, state_updated_by, moderation_status, reviewed_by, reviewed_at, review_notes, instructions, test_type, start_time, end_time, shuffle_questions, shuffle_options, allow_review, max_attempts, version, attempt_count, imported_from, source_test_id, ai_explanation_enabled, _deleted_test_id, short_title, question_language_mode, is_pyq, pyq_year, show_config, timing_config, optional_section_config, attempt_rules, analysis_config, access_config, availability, is_featured, seo, exam_category_id, proctoring, adaptive, features, shift, pdf_asset_id, content_source, content_path, exam_id, COUNT(*) OVER()::int AS _base_total_count FROM tests WHERE ${publicCatalogVisibility("tests", { allowLiveStatus: true, allowScheduledStatus: true })} AND series_id = $1 ORDER BY id ASC LIMIT 2000`,
          [numericSeriesId],
        );
        baseTotalCount =
          result.rows[0]?._base_total_count ?? result.rows.length;
        tests = result.rows.map(({ _base_total_count, ...row }) =>
          dbHelpers.toCamel(row),
        );
      } catch (e) {
        logger.error(e);
        return res.status(503).json({
          success: false,
          message: "Test catalog temporarily unavailable",
        });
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

    const scheduledTests = await enrichAnnouncementSchedules(tests, (sql, params) => dbHelpers.pool.query(sql, params));
    const publicTests = scheduledTests.map(toPublicTestDTO);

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
      await enrichSeriesWithTestCounts(await dbHelpers.find("testSeries", {
        category: categoryQuery,
        isActive: true,
      }))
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
