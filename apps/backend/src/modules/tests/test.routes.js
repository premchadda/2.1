import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { protect, optionalAuth } from "../../middleware/auth.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { checkAttemptLimitFromCount } from "../../shared/utils/attempt-limits.js";
import { isQueueEnabled } from "../../infrastructure/queue/queueManager.js";
import {
  analyticsService,
  leaderboardService,
  notificationService,
  recommendationService,
} from "../../services/core/index.js";
import { idsMatch } from "../../shared/utils/db-utils.js";
import { getInternalId } from "../../shared/utils/identifier-utils.js";
import { getPublicResponseId } from "../../shared/utils/public-id-response.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import {
  TestPolicyEngine,
  POLICY_ERROR_CODES,
} from "../../services/core/TestPolicyEngine.js";
import { resolveAttemptEventQuestions } from "../attempts/attemptEventBatch.js";
import { isAdaptiveAttempt } from "../attempts/attemptMode.js";
import {
  canonicalAssessmentLookup,
  canonicalStartLookup,
  readCanonicalStartTest,
  answersNormalizeLocally,
  readAssessmentPair,
  readPhysicalResumeSummary,
} from "./assessmentLookup.js";
import { findTestByIdentifier } from "../../shared/utils/test-utils.js";
import { isPypSlug } from "../../utils/slug-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { isTransientDbError } from "../../shared/utils/db-errors.js";
import testControllerRouter from "./test.controller.js";
import catalogQuizRouter, { toPublicQuizDTO } from "./catalogQuiz.routes.js";
import {
  resolveNegativeMarking,
  resolveQuestionMarks,
  scoreQuestionAnswer,
  getQuestionResponseType,
} from "../../shared/utils/scoreAttempt.js";
import {
  MAX_CUMULATIVE_PAUSE_SECONDS,
  applySectionStart,
  computeSectionDeadlines,
  deriveSectionStates,
  getTimingUnitKey,
  isOverallExpired,
  isSectionalTiming,
  resolveSectionStart,
  resolveTimingPolicy,
  validateServerSectionTimers,
} from "../../shared/utils/timingPolicy.js";
import { getTestRevisionById } from "./testRevisions.service.js";
import { artifactError } from "./revisionArtifact.js";
import * as revisionService from "./testRevisions.service.js";
import * as testContentStorage from "../../services/import/testContentStorage.js";
import {
  attemptRevisionMetadata,
  persistAttemptSnapshot,
  resolveAttemptStartRevision,
} from "./attemptRevisionContext.js";
import { isSourceSessionEvicted } from "../../services/core/sessionHandoffService.js";
import {
  SECTION_TIME_TOLERANCE,
  fetchTestQuestions,
  fetchPinnedAttemptQuestions,
  areAttemptQuestionsPinned,
  prepareAttemptQuestions,
  prepareFrozenRevisionArtifact,
  findAttemptByIdentifier,
  findSeriesByIdentifier,
  getTestSeriesId,
  normalizeSubmittedAnswers,
  publishEvent,
  enrichTestsWithBannerAssets,
  enrichQuestionsWithImageAssets,
  refreshPinnedQuestionImages,
  sanitizeQuestionForAttempt,
  normalizeOptionIndex,
  getQuestionId,
  getQuestionOptionIds,
  getQuestionCorrectOptionIds,
  getCorrectOption,
  fetchTestCommunityQuestionStats,
  getRankAndPercentile,
  buildResultPayload,
  toPublicTestDTO,
} from "./test.helpers.js";
import { isComingSoonAnnouncement, publicCatalogVisibility, publicSeriesVisibility, catalogKind, isPublicSeries, enrichAnnouncementSchedules } from "./publicCatalogCounts.js";
import { PUBLIC_ID_PATTERNS } from "../../infrastructure/database/db/constants.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

const assessmentTrace = (operation) => (req, res, next) => {
  const started = performance.now();
  const preRouteMs = Number.isSafeInteger(req.assessmentReceivedAtMs)
    ? Math.max(0, Date.now() - req.assessmentReceivedAtMs)
    : null;
  let last = started;
  const phases = {};
  let resultCode = null;
  req.assessmentTrace = {
    recordDuration(phase, durationMs) {
      phases[phase] = durationMs;
    },
    mark(phase) {
      const now = performance.now();
      phases[phase] = Math.round(now - last);
      last = now;
    },
  };
  const originalJson = res.json;
  res.json = function (body) {
    const code = body?.code;
    if (typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code))
      resultCode = code;
    return originalJson.call(this, body);
  };
  res.once("finish", () => {
    const durationMs = Math.round(performance.now() - started);
    const slowThresholdMs = operation === "autosave" ? 500 : 1000;
    if (
      res.statusCode >= 400 ||
      durationMs >= slowThresholdMs ||
      (preRouteMs ?? 0) >= slowThresholdMs
    ) {
      const requestId = req.id ?? req.requestId;
      logger.info(
        {
          operation,
          status: res.statusCode,
          durationMs,
          preRouteMs,
          resultCode:
            resultCode ??
            (res.statusCode >= 400 ? "UNCLASSIFIED_REJECTION" : null),
          phases,
          ...(typeof requestId === "string" &&
          /^[A-Za-z0-9_-]{1,128}$/.test(requestId)
            ? { requestId }
            : {}),
        },
        "[assessment] request timing",
      );
    }
  });
  next();
};

const assessmentReceivedAt = (req) =>
  new Date(
    Number.isSafeInteger(req.assessmentReceivedAtMs)
      ? req.assessmentReceivedAtMs
      : Date.now(),
  );

const traceStart = assessmentTrace("start");
const traceAutosave = assessmentTrace("autosave");
const traceSubmit = assessmentTrace("submit");

// Wire previously-unmounted test.controller.js as a sub-router (single admin tier).
// Mounted under /managed to avoid collisions with the inline handlers below.
// Registered FIRST so Express matches /managed before the `/:testId` param routes
// (otherwise `GET /managed` would be captured as testId="managed").
router.use("/managed", testControllerRouter);

export { toPublicTestDTO };

// @route   GET /api/tests/quizzes
// @desc    Get published public quizzes (P1-11)
// @access  Public (Optional Auth for Pro entitlement metadata)
router.get(
  "/quizzes",
  optionalAuth,
  responseCache("public-quizzes", 60, { userScoped: true }),
  async (req, res) => {
    try {
      const {
        subject,
        subjectId,
        chapterId,
        topicId,
        difficulty,
        search,
        page,
        limit,
      } = req.query;
      const conditions = [
        "is_active = true",
        "COALESCE(is_deleted, false) = false",
        "COALESCE(is_public, true) = true",
        "(status IS NULL OR LOWER(status) IN ('active', 'published'))",
      ];
      const params = [];
      const addParam = (val) => {
        params.push(val);
        return `$${params.length}`;
      };

      if (subjectId) {
        const p = addParam(String(subjectId));
        conditions.push(
          `(subject_id::text = ${p} OR LOWER(COALESCE(subject, '')) = LOWER(${p}))`,
        );
      } else if (subject && subject !== "all") {
        const p = addParam(String(subject));
        conditions.push(`LOWER(COALESCE(subject, '')) = LOWER(${p})`);
      }
      if (chapterId) {
        conditions.push(`chapter_id::text = ${addParam(String(chapterId))}`);
      }
      if (topicId) {
        conditions.push(`topic_id::text = ${addParam(String(topicId))}`);
      }
      if (difficulty && difficulty !== "all") {
        conditions.push(
          `LOWER(COALESCE(difficulty, '')) = LOWER(${addParam(String(difficulty))})`,
        );
      }
      if (search) {
        const p = addParam(`%${String(search)}%`);
        conditions.push(
          `(title ILIKE ${p} OR COALESCE(description, '') ILIKE ${p} OR COALESCE(topic, '') ILIKE ${p})`,
        );
      }

      const currentPage = Math.max(1, parseInt(page, 10) || 1);
      const pageSize = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
      const offset = (currentPage - 1) * pageSize;
      const whereSql = conditions.join(" AND ");

      const [countRes, rowsRes] = await Promise.all([
        dbHelpers.pool.query(
          `SELECT COUNT(*)::int AS total FROM quizzes WHERE ${whereSql}`,
          params,
        ),
        dbHelpers.pool.query(
          `SELECT * FROM quizzes WHERE ${whereSql}
           ORDER BY "order" ASC NULLS LAST, created_at DESC NULLS LAST, id DESC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, pageSize, offset],
        ),
      ]);

      const total = countRes.rows[0]?.total || 0;
      const data = (rowsRes.rows || []).map((row) =>
        toPublicQuizDTO(row, req.user),
      );
      res.json({ success: true, count: data.length, total, data });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

router.use("/quizzes", catalogQuizRouter);

// @route   GET /api/tests
// @desc    Get all active AND published tests
// @access  Public
router.get("/", responseCache("tests-list-v2", 60), async (req, res) => {
  try {
    const { category, seriesId, page, limit, search } = req.query;
    const conditions = [
      publicCatalogVisibility(),
    ];
    const params = [];
    const addParam = (value) => {
      params.push(value);
      return `$${params.length}`;
    };

    if (seriesId) {
      const raw = String(seriesId);
      const numeric = Number(raw);
      conditions.push(
        /^[1-9][0-9]*$/.test(raw) && Number.isSafeInteger(numeric) && numeric <= 2147483647
          ? `series_id = ${addParam(numeric)}`
          : `series_id::text = ${addParam(raw)}`,
      );
    }
    if (category && category !== "all") {
      const categoryParam = addParam(String(category));
      conditions.push(`(
        LOWER(COALESCE(test_type, '')) = LOWER(${categoryParam})
        OR test_category_id::text = ${categoryParam}
        OR category_path_names::text ILIKE '%' || ${categoryParam} || '%'
      )`);
    }
    if (search) {
      conditions.push(`title ILIKE '%' || ${addParam(String(search))} || '%'`);
    }

    const hasPagination = page !== undefined || limit !== undefined;
    const currentPage = Math.max(1, parseInt(page, 10) || 1);
    // Keep the no-query-parameters form bounded as well. Callers still get
    // the exact total and can request later pages explicitly.
    const pageSize = Math.min(
      100,
      Math.max(1, parseInt(limit, 10) || (hasPagination ? 20 : 100)),
    );
    const offset = (currentPage - 1) * pageSize;
    const whereSql = conditions.join(" AND ");
    const [countRes, testsRes] = await Promise.all([
      dbHelpers.pool.query(
        `SELECT COUNT(*)::int AS total FROM tests WHERE ${whereSql}`,
        params,
      ),
      dbHelpers.pool.query(
        `SELECT * FROM tests WHERE ${whereSql}
         ORDER BY created_at DESC NULLS LAST, id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, pageSize, offset],
      ),
    ]);
    const allTests = testsRes.rows.map((row) => dbHelpers.toCamel(row));
    const totalCount = countRes.rows[0]?.total || 0;

    const testsWithBanners = await enrichTestsWithBannerAssets(allTests);
    const publicTests = testsWithBanners.map(toPublicTestDTO);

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

// Resolve the common exact identifier and read its test rows in one round
// trip. A left join distinguishes a real empty series (one null test row)
// from an unresolved alias (no rows). Unresolved or unusual identifiers still
// follow the legacy lookup below, including its case-insensitive fallback.
const EXACT_SERIES_LOOKUP_SQL = `
    SELECT id FROM test_series
    WHERE ${publicSeriesVisibility()} AND (
          ($1::int IS NOT NULL AND id = $1)
       OR ($2::text IS NOT NULL AND public_id = $2)
       OR ($3::text IS NOT NULL AND slug = $3))
    ORDER BY id ASC LIMIT 1
`;
const PUBLIC_SERIES_TESTS = publicCatalogVisibility("", { allowLiveStatus: true, allowScheduledStatus: true });

// Count and bounded page share the statement snapshot. The outer preserved
// row carries the count even when the requested page is out of range.
function seriesPageSql(fromSql, predicate, limitParam, offsetParam) {
  return `
    SELECT t.*, c._catalog_total
    FROM ${fromSql}
    CROSS JOIN LATERAL (
      SELECT COUNT(*)::int AS _catalog_total FROM tests WHERE ${predicate}
    ) c
    LEFT JOIN LATERAL (
      SELECT * FROM tests WHERE ${predicate}
      ORDER BY id ASC LIMIT ${limitParam} OFFSET ${offsetParam}
    ) t ON true
    ORDER BY t.id ASC
  `;
}

function parseSeriesPage(page, limit) {
  if (!page || !limit) return null; // Keep existing unpaged callers intact.
  const rawSize = parseInt(limit, 10);
  const rawPage = parseInt(page, 10);
  const size = Math.min(100, Math.max(1, Number.isSafeInteger(rawSize) && rawSize !== 0 ? rawSize : 20));
  const current = Math.max(1, Number.isSafeInteger(rawPage) ? rawPage : 1);
  return { size, offset: Math.min(Number.MAX_SAFE_INTEGER, (current - 1) * size) };
}

function seriesResult(rows, pagination) {
  const total = pagination ? Number(rows[0]?._catalog_total ?? 0) : rows.length;
  return {
    total,
    rows: rows.filter((row) => row.id != null).map(({ _catalog_total, ...row }) => row),
  };
}

async function readExactSeriesTests(seriesId, pagination) {
  const identifier = String(seriesId).trim();
  const params = [null, null, null];
  if (PUBLIC_ID_PATTERNS.test_series.test(identifier)) {
    params[1] = identifier;
  } else if (PUBLIC_ID_PATTERNS.test_series.test(`ser_${identifier}`)) {
    params[1] = `ser_${identifier}`;
  } else if (/^\d+$/.test(identifier)) {
    const numeric = Number(identifier);
    if (!Number.isSafeInteger(numeric) || numeric > 2147483647) return null;
    params[0] = numeric;
  } else if (identifier) {
    params[2] = identifier;
  } else {
    return null;
  }
  const source = `(${EXACT_SERIES_LOOKUP_SQL}) s`;
  const predicate = `${PUBLIC_SERIES_TESTS} AND series_id = s.id`;
  try {
    const sql = pagination
      ? seriesPageSql(source, predicate, "$4", "$5")
      : `SELECT t.* FROM ${source}
         LEFT JOIN LATERAL (
           SELECT * FROM tests WHERE ${predicate} ORDER BY id ASC OFFSET 0
         ) t ON true ORDER BY t.id ASC`;
    const { rows } = await dbHelpers.pool.query(sql, pagination ? [...params, pagination.size, pagination.offset] : params);
    if (!rows.length) return null;
    const result = seriesResult(rows.filter((row) => pagination || row.id != null), pagination);
    return result;
  } catch (error) {
    if (isTransientDbError(error)) throw error;
    logger.warn(
      { code: error?.code || "SERIES_CATALOG_LOOKUP_FAILED" },
      "Exact series catalog lookup deferred to legacy resolver",
    );
    return null;
  }
}

// @route   GET /api/tests/series/:seriesId
// @desc    Get published tests by series ID
// @access  Public
router.get(
  "/series/:seriesId",
  responseCache("tests-series-v3", 300, { userScoped: false }),
  async (req, res) => {
    try {
      const { seriesId } = req.params;
      const { page, limit } = req.query;
      const pagination = parseSeriesPage(page, limit);
      let result = await readExactSeriesTests(seriesId, pagination);
      if (result === null) {
        const series = await findSeriesByIdentifier(seriesId);
        if (series && !isPublicSeries(series)) {
          return res.status(404).json({ success: false, message: "Test series not found" });
        }
        const resolvedSeriesId = getInternalId(series) ?? seriesId;
        const numSeriesId = Number.parseInt(resolvedSeriesId, 10);
        let predicate;
        let params;
        if (!Number.isNaN(numSeriesId)) {
          predicate = `${PUBLIC_SERIES_TESTS} AND series_id = $1`;
          params = [numSeriesId];
        } else {
          predicate = `${PUBLIC_SERIES_TESTS} AND (series_id::text = $1 OR series_id::text = $2 OR series_id::text = $3)`;
          params = [String(resolvedSeriesId), String(seriesId), String(series?.slug || seriesId)];
        }
        const querySql = pagination
          ? seriesPageSql("(SELECT 1) s", predicate, `$${params.length + 1}`, `$${params.length + 2}`)
          : `SELECT * FROM tests WHERE ${predicate} ORDER BY id ASC`;
        const { rows } = await dbHelpers.pool.query(querySql, pagination ? [...params, pagination.size, pagination.offset] : params);
        result = seriesResult(rows, pagination);
      }

      const allTests = result.rows.map((row) => dbHelpers.toCamel(row));
      const totalCount = result.total;

      const scheduledTests = await enrichAnnouncementSchedules(allTests, (sql, params) => dbHelpers.pool.query(sql, params));
      const enrichedTests = await enrichTestsWithBannerAssets(scheduledTests);
      const publicTests = enrichedTests.map(toPublicTestDTO);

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
  },
);

// @route   GET /api/tests/tag/:tag
// @desc    Get tests by tag (live-tests, pyps, quizzes, practice)
// @access  Public
router.get(
  "/tag/:tag",
  optionalAuth,
  responseCache("tests-tag-v2", 60),
  async (req, res) => {
    try {
      const { tag } = req.params;
      const conditions = [
        publicCatalogVisibility("", { allowLiveStatus: true, allowScheduledStatus: true }),
      ];
      const params = [];
      const addParam = (value) => {
        params.push(value);
        return `$${params.length}`;
      };

      if (tag === "speed-drill") {
        conditions.push(
          "NOT COALESCE(is_deleted, false)",
          "NOT COALESCE(is_live, false)",
          "NOT COALESCE(is_coming_soon, false)",
          "series_id IS NOT NULL AND duration > 0 AND total_questions > 0",
          `EXISTS (SELECT 1 FROM unnest(COALESCE(tags, ARRAY[]::text[])) tag_value
            WHERE LOWER(tag_value) = 'speed-drill')`,
        );
      } else if (isPypSlug(tag)) {
        conditions.push(`${catalogKind()} = 'pyp'`);
      } else {
        switch (tag) {
          case "quizzes":
          case "quiz":
            conditions.push(`${catalogKind()} = 'quiz'`);
            break;
          case "live-tests":
            conditions.push(`${catalogKind()} = 'live'`);
            break;
          case "practice":
            conditions.push(`(
            LOWER(COALESCE(test_type, '')) = 'practice'
            OR EXISTS (
              SELECT 1 FROM unnest(COALESCE(tags, ARRAY[]::text[])) tag_value
              WHERE LOWER(tag_value) = 'practice'
            )
          )`);
            break;
          default:
            conditions.push(`EXISTS (
            SELECT 1 FROM unnest(COALESCE(tags, ARRAY[]::text[])) tag_value
            WHERE LOWER(tag_value) = LOWER(${addParam(String(tag))})
          )`);
        }
      }

      const requestedLimit = Math.min(
        100,
        Math.max(1, parseInt(req.query.limit, 10) || 100),
      );
      const whereSql = conditions.join(" AND ");
      const { rows } = await dbHelpers.pool.query(
        `SELECT * FROM tests WHERE ${whereSql}
       ORDER BY created_at DESC NULLS LAST, id DESC
       LIMIT $${params.length + 1}`,
        [...params, requestedLimit],
      );
      const filteredTests = rows.map((row) => dbHelpers.toCamel(row));

      // Only hydrate series referenced by this page instead of loading the full
      // series catalog for every tag request.
      const seriesIds = Array.from(
        new Set(
          filteredTests
            .map(getTestSeriesId)
            .filter((id) => id !== null && id !== undefined),
        ),
      );
      const testSeries = seriesIds.length
        ? await dbHelpers.find("testSeries", { id: { $in: seriesIds } })
        : [];
      const seriesMap = {};
      testSeries.forEach((series) => {
        const seriesKey = series._id || series.id;
        seriesMap[seriesKey] = series;
        if (series.id !== undefined) seriesMap[String(series.id)] = series;
        if (series._id !== undefined) seriesMap[String(series._id)] = series;
      });

      const testsWithSeries = filteredTests.map((test) => {
        const rawSeriesId =
          getTestSeriesId(test) || test.series_id || test.seriesId;
        const matchedSeries = rawSeriesId
          ? seriesMap[rawSeriesId] || seriesMap[String(rawSeriesId)] || null
          : null;
        const publicSeriesId = getPublicResponseId(
          dbHelpers,
          "testSeries",
          matchedSeries,
          rawSeriesId,
        );

        return {
          ...test,
          series: matchedSeries,
          testSeriesId: publicSeriesId,
          seriesId: publicSeriesId,
        };
      });

      const enrichedTests = await enrichTestsWithBannerAssets(testsWithSeries);
      const publicTests = enrichedTests.map(toPublicTestDTO);

      // Merge published public quizzes from quizzes table when tag is quizzes/quiz (P1-11)
      let mergedQuizzes = [];
      if (tag === "quizzes" || tag === "quiz") {
        try {
          const quizRes = await dbHelpers.pool.query(
            `SELECT * FROM quizzes
           WHERE is_active = true
             AND COALESCE(is_deleted, false) = false
             AND COALESCE(is_public, true) = true
             AND (status IS NULL OR LOWER(status) IN ('active', 'published'))
           ORDER BY "order" ASC NULLS LAST, created_at DESC NULLS LAST, id DESC
           LIMIT $1`,
            [requestedLimit],
          );
          const existingSlugs = new Set(
            publicTests
              .map((t) => String(t.slug || "").toLowerCase())
              .filter(Boolean),
          );
          mergedQuizzes = (quizRes.rows || [])
            .map((q) => toPublicQuizDTO(q, req.user))
            .filter(
              (q) => !existingSlugs.has(String(q.slug || "").toLowerCase()),
            );
        } catch {
          // Non-fatal in mocked or partial setups
        }
      }

      const combined = [...publicTests, ...mergedQuizzes].sort(
        (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0),
      );

      res.json({
        success: true,
        count: combined.length,
        data: combined,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// Instruction/policy pages need only status/count for this one paper, not
// every historical answer payload belonging to the learner.
// The instruction policy and the locked start handler must count the same
// completed attempts. In particular an abandoned/cancelled attempt marked
// is_completed for cleanup is not a consumed free attempt.
const COMPLETED_ATTEMPT_FOR_LIMIT_SQL = `(
  (is_completed = true OR LOWER(COALESCE(status, '')) IN ('completed', 'submitted', 'auto_submitted'))
  AND LOWER(COALESCE(status, '')) NOT IN ('not_started', 'cancelled', 'abandoned')
)`;

const getInstructionAttemptContext = async (user, test) => {
  if (!user) return { activeAttempt: null, completedAttemptsCount: 0 };
  const testId = getInternalId(test);
  if (testId == null) return { activeAttempt: null, completedAttemptsCount: 0 };
  // Preserve exact count for long histories and retrieve mode metadata only
  // from possible resumptions. The count and active rows see the same snapshot.
  const { rows } = await dbHelpers.pool.query(
    `SELECT a.id, a.test_id, a.status, a.is_completed, a.metadata,
       c.completed_count
     FROM (
       SELECT COUNT(*)::int AS completed_count FROM attempts
       WHERE user_id = $1 AND test_id = $2 AND is_active = true
         AND ${COMPLETED_ATTEMPT_FOR_LIMIT_SQL}
     ) c
     LEFT JOIN LATERAL (
       SELECT id, test_id, status, is_completed, metadata FROM attempts
       WHERE user_id = $1 AND test_id = $2 AND is_active = true
         AND status = 'in_progress' AND is_completed IS NOT TRUE
       ORDER BY id ASC
     ) a ON true
     ORDER BY a.id ASC`,
    [user.id, testId],
  );
  const count = Number(rows[0]?.completed_count);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw Object.assign(new Error("Attempt history unavailable"), { code: "DATABASE_BUSY" });
  }
  return {
    activeAttempt: rows.find((a) => a.id != null && idsMatch(a.test_id, testId) &&
      !isAdaptiveAttempt(a) && !a.is_completed && a.status === "in_progress") || null,
    completedAttemptsCount: count,
  };
};

// @route   GET /api/tests/:testId/policy
// @desc    Get resolved test access & reattempt policy
// @access  Optional Auth
router.get("/:testId/policy", optionalAuth, async (req, res) => {
  try {
    const test = await findTestByIdentifier(req.params.testId, dbHelpers);
    if (!test) {
      return res.status(404).json({
        success: false,
        message: "Test not found",
        code: "TEST_UNAVAILABLE",
      });
    }

    if (isComingSoonAnnouncement(test)) {
      if (!["published","active","scheduled"].includes(String(test.status || "").toLowerCase()) ||
          test.isActive === false || test.is_active === false || test.isDeleted || test.is_deleted) {
        return res.status(404).json({ success: false, message: "Test not available" });
      }
      return res.json({ success: true, data: { canStart: false, canAttempt: false, canViewInstructions: false, code: "TEST_COMING_SOON" } });
    }
    const context = await getInstructionAttemptContext(req.user, test);
    const policy = TestPolicyEngine.resolveTestAccess(req.user, test, context);

    res.json({
      success: true,
      data: {
        testId: getPublicResponseId(
          dbHelpers,
          "tests",
          test,
          test._id || test.id,
        ),
        ...policy,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/tests/:testId
// @desc    Get test details
// @access  Public
router.get("/:testId", optionalAuth, async (req, res) => {
  try {
    const test = await findTestByIdentifier(req.params.testId, dbHelpers);

    if (!test) {
      return res.status(404).json({
        success: false,
        message: "Test not found",
      });
    }

    // Test Lifecycle state enforcement (matches POST /:testId/start):
    const qTestStatus = String(test.status || "").toLowerCase();
    const qIsAdmin = req.user?.role === "admin" || Boolean(req.user?.isAdmin);
    if (!qIsAdmin) {
      if (qTestStatus === "draft" || qTestStatus === "review") {
        return res.status(403).json({
          success: false,
          code: "TEST_NOT_AVAILABLE",
          message:
            "This test is currently in draft or under review and cannot be accessed.",
        });
      }
      if (
        qTestStatus === "archived" ||
        test.is_active === false ||
        test.isActive === false
      ) {
        return res.status(404).json({
          success: false,
          code: "TEST_UNAVAILABLE",
          message: "This test is no longer available.",
        });
      }
    }

    if (isComingSoonAnnouncement(test)) {
      if (!["published", "active", "scheduled"].includes(qTestStatus) ||
          test.is_active === false || test.isActive === false || test.is_deleted || test.isDeleted) {
        return res.status(404).json({ success: false, message: "Test not available" });
      }
      return res.json({ success: true, data: toPublicTestDTO(test) });
    }

    const [context, series, [enrichedTest]] = await Promise.all([
      getInstructionAttemptContext(req.user, test),
      findSeriesByIdentifier(test.seriesId || test.series_id),
      enrichTestsWithBannerAssets([test]),
    ]);
    const policy = TestPolicyEngine.resolveTestAccess(req.user, test, context);
    const entitlement = EntitlementService.getTestEntitlement(
      req.user,
      test,
      series,
    );
    const hasAccess = policy.canStart;
    let sections = enrichedTest?.sections;
    let derivedMarksPerQuestion =
      enrichedTest?.marksPerQuestion ??
      enrichedTest?.marks_per_question ??
      null;
    const internalTestId = getInternalId(test);
    // Authenticated instructions may warm server-only file data. Legacy
    // files must still revalidate upstream at start; no clock or attempt here.
    if (
      req.query.prepare === "1" &&
      req.user &&
      hasAccess &&
      qTestStatus === "published" &&
      (test.contentSource ?? test.content_source) === "json-file"
    ) {
      testContentStorage.warmTestContent?.(
        test.contentPath ?? test.content_path,
        internalTestId,
      );
    }

    if (!sections || !Array.isArray(sections) || sections.length === 0) {
      try {
        const secResult = await dbHelpers.pool.query(
          `WITH placements AS (
               SELECT COALESCE(tq.section_id, q.section_id) AS section_id,
                      COALESCE(tq.marks, q.marks) AS marks
                 FROM test_questions tq JOIN questions q ON q.id = tq.question_id
                WHERE tq.test_id = $1 AND COALESCE(tq.is_active, true)
                  AND NOT COALESCE(tq.is_deleted, false)
                  AND COALESCE(q.is_active, true) AND NOT COALESCE(q.is_deleted, false)
             ), assigned AS (
               SELECT section_id, marks FROM placements
               UNION ALL
               SELECT q.section_id, q.marks FROM questions q
                WHERE q.test_id = $1 AND COALESCE(q.is_active, true)
                  AND NOT COALESCE(q.is_deleted, false) AND NOT EXISTS (SELECT 1 FROM placements)
             ), totals AS (
               SELECT section_id, COUNT(*)::int AS question_count,
                      CASE WHEN COUNT(*) = COUNT(marks) THEN SUM(marks) END AS total_marks
                 FROM assigned WHERE section_id IS NOT NULL GROUP BY section_id
             )
             SELECT s.id, s.parent_id, s.component_level, s.section_code,
                    s.path, s.is_qualifying, s.name, s.duration, s.time_limit,
                    s.display_order,
                    COALESCE(t.question_count, s.total_questions) AS question_count,
                    COALESCE(t.total_marks, s.total_marks) AS total_marks
               FROM test_sections s LEFT JOIN totals t ON t.section_id = s.id
              WHERE s.test_id = $1 ORDER BY s.display_order, s.id`,
          [internalTestId],
        );
        sections = secResult.rows.map((s) => ({
          id: s.id ?? null,
          parentId: s.parent_id ?? null,
          componentLevel: s.component_level || null,
          sectionCode: s.section_code || null,
          path: s.path || null,
          isQualifying: Boolean(s.is_qualifying),
          name: s.name,
          questionCount:
            s.question_count === null || s.question_count === undefined
              ? null
              : Number(s.question_count),
          totalMarks:
            s.total_marks === null || s.total_marks === undefined
              ? null
              : Number(s.total_marks),
          duration: s.duration ?? null,
          timeLimit: s.time_limit ?? null,
          displayOrder: s.display_order ?? 0,
        }));
      } catch (secErr) {
        logger.warn("Could not enrich sections:", secErr.message);
      }
    }

    // For json-file tests, enrich section sub-modules (from sourceConfig) and
    // uniform marksPerQuestion — and fall back to section rows if test_sections
    // has not been published yet (never exposes questions or answers).
    if (
      (test.contentSource ?? test.content_source) === "json-file" &&
      (test.contentPath ?? test.content_path) &&
      testContentStorage.readTestContentByPath &&
      (derivedMarksPerQuestion == null ||
        !Array.isArray(sections) ||
        sections.length === 0 ||
        sections.some((s) => !Array.isArray(s.modules)))
    ) {
      try {
        const fileContent = await testContentStorage.readTestContentByPath(
          test.contentPath ?? test.content_path,
          internalTestId,
        );
        if (
          Array.isArray(fileContent?.sections) &&
          fileContent.sections.length
        ) {
          // If the test row omits marksPerQuestion, derive it strictly when
          // every single question in the file shares the exact same marks value.
          if (derivedMarksPerQuestion == null) {
            const distinctMarks = new Set();
            let allHaveMarks = true;
            let qSeen = 0;
            for (const secObj of fileContent.sections) {
              for (const q of Array.isArray(secObj?.questions)
                ? secObj.questions
                : []) {
                qSeen += 1;
                const qm = Number(q?.marks);
                if (
                  q?.marks !== null &&
                  q?.marks !== undefined &&
                  q?.marks !== "" &&
                  Number.isFinite(qm)
                ) {
                  distinctMarks.add(qm);
                } else {
                  allHaveMarks = false;
                }
              }
            }
            if (qSeen > 0 && allHaveMarks && distinctMarks.size === 1) {
              derivedMarksPerQuestion = [...distinctMarks][0];
            }
          }
          const fileSections = fileContent.sections.map((s, idx) => {
            const qList = Array.isArray(s.questions) ? s.questions : [];
            const rawCount =
              s.questionCount ??
              s.question_count ??
              s.totalQuestions ??
              s.total_questions ??
              (qList.length > 0 ? qList.length : null);
            const rawMarks =
              s.totalMarks ?? s.total_marks ?? s.maxMarks ?? s.marks ?? null;
            // In json-file payloads, `s.duration` is stored in seconds (e.g. 3600, 900).
            const rawSec =
              s.timeLimit ??
              s.time_limit ??
              s.durationSeconds ??
              s.duration_seconds ??
              (Number(s.duration) > 0 ? Number(s.duration) : null);
            const rawMin =
              s.durationMinutes ??
              s.duration_minutes ??
              (rawSec !== null && Number.isFinite(Number(rawSec))
                ? Number(rawSec) / 60
                : null);

            // Derive real sub-modules from question sourceConfig.moduleName/moduleNumber
            // (authoritative in json-file imports), falling back to subjectId/subject.
            const moduleBuckets = new Map();
            for (const q of qList) {
              const sc = q?.sourceConfig ?? q?.source_config ?? null;
              const rawModuleName = String(
                sc?.moduleName ?? sc?.module_name ?? "",
              ).trim();
              const rawModuleNumber =
                sc?.moduleNumber ?? sc?.module_number ?? null;
              const parsedModuleNumber =
                rawModuleNumber !== null &&
                rawModuleNumber !== undefined &&
                rawModuleNumber !== "" &&
                Number.isFinite(Number(rawModuleNumber))
                  ? Number(rawModuleNumber)
                  : null;
              const rawSubject = String(
                q?.subjectId ?? q?.subject_id ?? q?.subject ?? "",
              ).trim();
              const bucketKey = rawModuleName
                ? `mod:${parsedModuleNumber ?? ""}:${rawModuleName.toLowerCase()}`
                : rawSubject
                  ? `subj:${rawSubject.toLowerCase()}`
                  : "other";
              if (!moduleBuckets.has(bucketKey)) {
                const label = rawModuleName
                  ? rawModuleName
                  : rawSubject
                    ? rawSubject
                        .replace(/[-_]+/g, " ")
                        .replace(/\b\w/g, (c) => c.toUpperCase())
                        .replace(/\bAnd\b/g, "&")
                    : "Other";
                moduleBuckets.set(bucketKey, {
                  moduleNumber: parsedModuleNumber,
                  subjectId: rawSubject || null,
                  name: label,
                  questionCount: 0,
                  marksSum: 0,
                  hasAllMarks: true,
                });
              }
              const bucket = moduleBuckets.get(bucketKey);
              bucket.questionCount += 1;
              const qm = Number(q?.marks);
              if (Number.isFinite(qm) && q?.marks !== null && q?.marks !== "") {
                bucket.marksSum += qm;
              } else {
                bucket.hasAllMarks = false;
              }
            }
            const derivedModules = [...moduleBuckets.values()]
              .sort((a, b) => {
                if (a.moduleNumber != null && b.moduleNumber != null) {
                  return a.moduleNumber - b.moduleNumber;
                }
                return 0;
              })
              .map((m) => ({
                moduleNumber: m.moduleNumber,
                subjectId: m.subjectId,
                name: m.name,
                questionCount: m.questionCount,
                totalMarks: m.hasAllMarks ? m.marksSum : null,
              }));

            return {
              id: s.id ?? null,
              parentId: s.parentId ?? s.parent_id ?? null,
              componentLevel: s.componentLevel ?? s.component_level ?? null,
              sectionCode: s.sectionCode ?? s.section_code ?? null,
              path: s.path || null,
              isQualifying: Boolean(
                s.isQualifying ?? s.is_qualifying ?? s.qualifying,
              ),
              name: s.name || s.section_name || s.title || `Section ${idx + 1}`,
              questionCount:
                rawCount === null || rawCount === undefined
                  ? null
                  : Number(rawCount),
              totalMarks:
                rawMarks === null || rawMarks === undefined
                  ? null
                  : Number(rawMarks),
              duration: rawMin,
              timeLimit: rawSec === null ? null : Number(rawSec),
              displayOrder: s.displayOrder ?? s.display_order ?? idx + 1,
              modules:
                derivedModules.length > 1 ||
                (derivedModules.length === 1 &&
                  derivedModules[0].subjectId &&
                  derivedModules[0].name.toLowerCase() !==
                    String(s.name || "").toLowerCase())
                  ? derivedModules
                  : [],
            };
          });
          if (!Array.isArray(sections) || sections.length === 0) {
            sections = fileSections;
          } else {
            const byName = new Map(
              fileSections.map((fs) => [
                String(fs.name || "")
                  .trim()
                  .toLowerCase(),
                fs,
              ]),
            );
            sections = sections.map((sec, idx) => {
              if (Array.isArray(sec.modules) && sec.modules.length > 0) {
                return sec;
              }
              const match =
                byName.get(
                  String(sec.name || "")
                    .trim()
                    .toLowerCase(),
                ) ?? fileSections[idx];
              return {
                ...sec,
                isQualifying: sec.isQualifying ?? match?.isQualifying ?? false,
                questionCount:
                  sec.questionCount ?? match?.questionCount ?? null,
                totalMarks: sec.totalMarks ?? match?.totalMarks ?? null,
                modules: match?.modules ?? [],
              };
            });
          }
        }
      } catch (fileSecErr) {
        logger.debug(
          "Could not enrich sections from json-file:",
          fileSecErr.message,
        );
      }
    }

    const publicTest = toPublicTestDTO({
      ...enrichedTest,
      marksPerQuestion: derivedMarksPerQuestion,
      sections: sections || enrichedTest.sections || [],
      testSeriesId: getPublicResponseId(
        dbHelpers,
        "testSeries",
        series,
        getTestSeriesId(test),
      ),
      seriesId: getPublicResponseId(
        dbHelpers,
        "testSeries",
        series,
        getTestSeriesId(test),
      ),
    });

    res.json({
      success: true,
      data: {
        ...publicTest,
        hasAccess,
        canAttempt: entitlement.canAttempt,
        // A client may make the separate bounded revision-preparation POST.
        // No content or revision identity is exposed here.
        canPrepareRevision:
          req.query.prepare === "1" &&
          Boolean(req.user && hasAccess && entitlement.canAttempt) &&
          qTestStatus === "published" &&
          (test.contentSource ?? test.content_source) !== "json-file" &&
          !(
            test.isLive ||
            test.is_live ||
            test.scheduledAt ||
            test.scheduled_at
          ),
        accessType: entitlement.accessType,
        requiresPro: entitlement.requiresPro,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

const validateOwnedTestAttempt = (attempt, user, test) => {
  if (!attempt) return { status: 404, message: "Attempt not found" };
  if (
    !idsMatch(attempt.userId ?? attempt.user_id, user.id) &&
    user.role !== "admin"
  ) {
    return { status: 403, message: "Not authorized to access this attempt" };
  }
  if (!idsMatch(attempt.testId ?? attempt.test_id, getInternalId(test))) {
    return { status: 400, message: "Attempt does not belong to this test" };
  }
  if (isAdaptiveAttempt(attempt)) {
    return {
      status: 409,
      message: "Use the adaptive assessment session for this attempt",
    };
  }
  return { attempt };
};
const resolveOwnedTestAttempt = async (identifier, user, test) =>
  validateOwnedTestAttempt(
    await findAttemptByIdentifier(identifier),
    user,
    test,
  );

// @route   GET /api/tests/:testId/questions
// @desc    Get test questions (for taking test)
// @access  Private
router.get("/:testId/questions", protect, async (req, res) => {
  try {
    const test = await findTestByIdentifier(req.params.testId, dbHelpers);

    if (!test) {
      return res.status(404).json({
        success: false,
        message: "Test not found",
      });
    }

    if (isComingSoonAnnouncement(test)) return res.status(409).json({
      success: false, code: "TEST_COMING_SOON", message: "This test is coming soon",
    });

    // Test Lifecycle state enforcement (matches POST /:testId/start):
    const qTestStatus = String(test.status || "").toLowerCase();
    const qIsAdmin = req.user?.role === "admin" || Boolean(req.user?.isAdmin);
    if (!qIsAdmin) {
      if (qTestStatus === "draft" || qTestStatus === "review") {
        return res.status(403).json({
          success: false,
          code: "TEST_NOT_AVAILABLE",
          message:
            "This test is currently in draft or under review and cannot be accessed.",
        });
      }
      if (
        qTestStatus === "archived" ||
        test.is_active === false ||
        test.isActive === false
      ) {
        return res.status(404).json({
          success: false,
          code: "TEST_UNAVAILABLE",
          message: "This test is no longer available.",
        });
      }
    }

    const series = await findSeriesByIdentifier(
      test.seriesId || test.series_id,
    );
    const entitlement = EntitlementService.getTestEntitlement(
      req.user,
      test,
      series,
    );
    if (!entitlement.canAttempt) {
      return res.status(403).json({
        success: false,
        code: entitlement.reason || "PRO_REQUIRED",
        requiresPro: entitlement.requiresPro,
        message: entitlement.message || "Pro Pass required for this test",
      });
    }

    // Check Live Test schedule rules (Authoritative Server Time Check):
    const isLiveTest = Boolean(
      test.isLive ||
      test.is_live ||
      test.type === "live-tests" ||
      test.type === "live" ||
      test.testType === "live-tests" ||
      test.testType === "live" ||
      test.scheduledAt ||
      test.scheduled_at ||
      test.startTime ||
      test.start_time ||
      test.liveSchedule ||
      test.live_schedule,
    );
    if (isLiveTest && !req.user?.isAdmin) {
      const now = new Date();
      const scheduledStart =
        test.scheduledAt ||
        test.scheduled_at ||
        test.startTime ||
        test.start_time ||
        test.scheduledStart ||
        test.scheduled_start;
      const scheduledEnd =
        test.scheduledEnd ||
        test.scheduled_end ||
        test.dateEnd ||
        test.date_end ||
        test.endTime ||
        test.end_time;

      if (scheduledStart && now < new Date(scheduledStart)) {
        return res.status(403).json({
          success: false,
          code: "LIVE_TEST_NOT_STARTED",
          message: `This live test contest has not started yet. Starts at ${new Date(scheduledStart).toLocaleString("en-IN")}.`,
        });
      }
      if (scheduledEnd && now > new Date(scheduledEnd)) {
        return res.status(403).json({
          success: false,
          code: "LIVE_TEST_ENDED",
          message: `This live test contest has already concluded.`,
        });
      }
    }

    let attempt;
    if (req.query.attemptId !== undefined) {
      if (
        typeof req.query.attemptId !== "string" ||
        !req.query.attemptId.trim()
      ) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid attempt ID" });
      }
      const resolved = await resolveOwnedTestAttempt(
        req.query.attemptId,
        req.user,
        test,
      );
      if (!resolved.attempt) {
        return res
          .status(resolved.status)
          .json({ success: false, message: resolved.message });
      }
      attempt = resolved.attempt;
    }

    let rawQuestions;
    let questionsPinned = false;
    try {
      const frozen = attempt
        ? await fetchPinnedAttemptQuestions(attempt, dbHelpers.pool, {
            deliveryOnly: true,
          })
        : [];
      questionsPinned = areAttemptQuestionsPinned(frozen);
      let pinnedRevision = null;
      if (!frozen.length && attempt) {
        const revisionId = getAttemptRevisionId(attempt);
        if (revisionId) {
          pinnedRevision = await getTestRevisionById(
            dbHelpers.pool,
            revisionId,
          );
          if (!pinnedRevision) {
            return res.status(409).json({
              success: false,
              code: "REVISION_UNAVAILABLE",
              message: "Pinned test revision is unavailable",
            });
          }
        }
      }
      rawQuestions = frozen.length
        ? frozen
        : pinnedRevision
          ? await fetchTestQuestions(test, dbHelpers.pool, {
              revision: pinnedRevision,
            })
          : await fetchTestQuestions(test);
    } catch (qErr) {
      if (qErr?.code === "REVISION_UNAVAILABLE")
        return res.status(409).json({
          success: false,
          code: qErr.code,
          message: "Pinned attempt questions are unavailable",
        });
      logger.error("Error fetching questions for test:", qErr.message);
      return res.status(404).json({
        success: false,
        code: "QUESTIONS_UNAVAILABLE",
        message: "Test questions are currently unavailable or being updated.",
      });
    }

    const questionsWithAssets = (
      questionsPinned
        ? await refreshPinnedQuestionImages(rawQuestions)
        : await enrichQuestionsWithImageAssets(rawQuestions)
    ).map(sanitizeQuestionForAttempt);

    res.json({
      success: true,
      count: questionsWithAssets.length,
      questionsPinned,
      data: questionsWithAssets,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

const isCommittedStandardAttempt = (row) =>
  !isAdaptiveAttempt(row) &&
  ["completed", "submitted"].includes(
    String(row?.status ?? "")
      .trim()
      .toLowerCase(),
  ) &&
  Boolean(row?.submittedAt ?? row?.submitted_at);

const isResumableStandardAttempt = (row) => {
  const status = String(row?.status ?? "")
    .trim()
    .toLowerCase();
  return (
    !isAdaptiveAttempt(row) &&
    !row?.isCompleted &&
    !row?.is_completed &&
    ["", "in_progress", "paused"].includes(status)
  );
};

// Explicit instruction preparation is best-effort. It may create only the
// first published revision; never a learner attempt and never a timed session.
router.post("/:testId/prepare", protect, async (req, res) => {
  try {
    const test = await findTestByIdentifier(req.params.testId, dbHelpers);
    if (
      !test ||
      isComingSoonAnnouncement(test) ||
      String(test.status || "").toLowerCase() !== "published" ||
      test.is_active === false ||
      test.isActive === false ||
      test.is_deleted === true ||
      test.isDeleted === true
    ) {
      return res
        .status(404)
        .json({ success: false, message: "Test not available" });
    }
    const isLive = Boolean(
      test.is_live ||
      test.isLive ||
      ["live", "live-tests"].includes(
        String(
          test.testType ?? test.test_type ?? test.type ?? "",
        ).toLowerCase(),
      ) ||
      test.scheduledAt ||
      test.scheduled_at ||
      test.startTime ||
      test.start_time,
    );
    if (isLive) return res.json({ success: true, prepared: false });
    const entitlement = EntitlementService.getTestEntitlement(req.user, test);
    if (!entitlement.canAttempt)
      return res
        .status(403)
        .json({ success: false, message: "Test access required" });
    const context = await getInstructionAttemptContext(req.user, test);
    if (!TestPolicyEngine.resolveTestAccess(req.user, test, context).canStart) {
      return res
        .status(403)
        .json({ success: false, message: "Test start not allowed" });
    }
    // File paths retain their separate existing versioned prewarm. A baseline
    // is built here only for database-backed tests where 3s was observed.
    if ((test.contentSource ?? test.content_source) === "json-file") {
      return res.json({ success: true, prepared: false });
    }
    const result = await revisionService.prepareInitialTestRevision(
      dbHelpers.pool,
      getInternalId(test),
      req.user.id,
      ...(process.env.TRSTPREP_REVISION_ARTIFACTS === "true"
        ? [{ prepareArtifact: prepareFrozenRevisionArtifact }]
        : []),
    );
    return res.json({ success: true, prepared: result.prepared });
  } catch (error) {
    // A failed optimization must not block the ordinary start flow.
    logger.warn(
      { code: error?.code },
      "[tests.prepare] Initial revision preparation deferred",
    );
    return res.json({ success: true, prepared: false });
  }
});

// @route   POST /api/tests/:testId/start
// @desc    Start a test attempt
// @access  Private
router.post("/:testId/start", traceStart, protect, async (req, res) => {
  req.assessmentTrace?.mark("authAndMiddlewareMs");
  let startClient = null;
  let startSettled = true;
  const finalizeStartTxn = async (commit) => {
    if (!startClient || startSettled) return;
    startSettled = true;
    const client = startClient;
    startClient = null;
    let releaseError;
    try {
      await client.query(commit ? "COMMIT" : "ROLLBACK");
    } catch (error) {
      releaseError = error;
      throw error;
    } finally {
      if (releaseError) client.release(releaseError);
      else client.release();
    }
  };
  const openStartTxn = async () => {
    startClient = await dbHelpers.pool.connect();
    startSettled = false;
    req.assessmentTrace?.mark("poolWaitMs");
    await startClient.query("BEGIN");
  };
  try {
    let test;
    let canonicalTestRead = false;
    const startKey = canonicalStartLookup(req.params.testId);
    if (startKey) {
      await openStartTxn();
      let exact;
      try {
        exact = await readCanonicalStartTest(startClient, startKey);
      } catch (error) {
        // Older test schemas could lack the generated public_id column.
        // Preserve the legacy alias fallback only for this exact case;
        // database overload/transport errors must never trigger another read.
        if (startKey.testColumn !== "public_id" || error?.code !== "42703") throw error;
      }
      if (exact) {
        test = dbHelpers.toCamel(exact);
        canonicalTestRead = true;
      } else {
        // A number-like slug or alias may exist. Do not occupy a scarce
        // transaction connection while the legacy resolver performs lookups.
        await finalizeStartTxn(false);
      }
    }
    if (!test) test = await findTestByIdentifier(req.params.testId, dbHelpers);

    if (!test) {
      await finalizeStartTxn(false);
      return res.status(404).json({
        success: false,
        message: "Test not found",
      });
    }

    if (isComingSoonAnnouncement(test)) {
      await finalizeStartTxn(false);
      return res.status(409).json({ success: false, code: "TEST_COMING_SOON", message: "This test is coming soon" });
    }

    // Test Lifecycle state enforcement (matches POST /:testId/start):
    const qTestStatus = String(test.status || "").toLowerCase();
    const qIsAdmin = req.user?.role === "admin" || Boolean(req.user?.isAdmin);
    if (!qIsAdmin) {
      if (qTestStatus === "draft" || qTestStatus === "review") {
        await finalizeStartTxn(false);
        return res.status(403).json({
          success: false,
          code: "TEST_NOT_AVAILABLE",
          message:
            "This test is currently in draft or under review and cannot be accessed.",
        });
      }
      if (
        qTestStatus === "archived" ||
        test.is_active === false ||
        test.isActive === false
      ) {
        await finalizeStartTxn(false);
        return res.status(404).json({
          success: false,
          code: "TEST_UNAVAILABLE",
          message: "This test is no longer available.",
        });
      }
    }

    // Test Lifecycle state enforcement (server-side authority):
    const testStatus = String(test.status || "").toLowerCase();
    const isAdmin = req.user?.role === "admin";
    if (!isAdmin) {
      if (testStatus === "draft" || testStatus === "review") {
        await finalizeStartTxn(false);
        return res.status(403).json({
          success: false,
          code: "TEST_NOT_AVAILABLE",
          message:
            "This test is currently in draft or under review and cannot be started.",
        });
      }
      if (
        testStatus === "archived" ||
        test.is_active === false ||
        test.isActive === false
      ) {
        await finalizeStartTxn(false);
        return res.status(404).json({
          success: false,
          code: "TEST_UNAVAILABLE",
          message: "This test is no longer available.",
        });
      }
      if (
        testStatus === "scheduled" &&
        test.scheduledAt &&
        new Date() < new Date(test.scheduledAt)
      ) {
        await finalizeStartTxn(false);
        return res.status(403).json({
          success: false,
          code: "LIVE_TEST_NOT_STARTED",
          message: `This scheduled test will start at ${new Date(test.scheduledAt).toLocaleString("en-IN")}.`,
        });
      }
    }

    const entitlement = EntitlementService.getTestEntitlement(req.user, test);
    if (!entitlement.canAttempt) {
      await finalizeStartTxn(false);
      return res.status(403).json({
        success: false,
        code: entitlement.reason || "PRO_REQUIRED",
        requiresPro: entitlement.requiresPro,
        message: entitlement.message || "Pro Pass required for this test",
      });
    }

    // Start hardening: serialize concurrent POST /start calls for this user in
    // a transaction holding a user-row lock (mirrors
    // TestAttemptController.createAttempt BEGIN + SELECT ... FOR UPDATE, and
    // the submit handler below which passes a connected client to dbHelpers).
    req.assessmentTrace?.mark("testAndEntitlementMs");
    if (!startClient) await openStartTxn();
    let startEventPayload = null;
    let attemptListChanged = false;
    let attempt = null;
    let wasResumed = false;
    let questionsPinned = false;
    let frozenForPreload = null;
    let pinnedRevision = null;
    let prefetchedFileQuestions = null;
    try {
      // patchPoolConnect() automatically applies identity GUCs on BEGIN.
      // Serialize concurrent start requests for this user without requiring
      // an UPDATE RLS policy on public.users under trstprep_app.
      await startClient.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('attempt_start:' || $1::text, 0))",
        [req.user.id],
      );

      // Scoped by test id (not the user's whole history): the in-progress
      // resume check and the free-tier limit check below are both per-test.
      // All known id forms are matched ($in) so legacy rows stored under a
      // public_id/slug form are still found. Type discipline matters: if the
      // canonical id is integer-like, only integer forms are sent (a
      // non-numeric string against an INTEGER column would 22P02 the query
      // and find() would return []); otherwise every form goes as text.
      // The idsMatch JS filter stays as a final fallback.
      const canonicalTestId = test._id ?? test.id;
      const canonicalIsInt =
        typeof canonicalTestId === "number" ||
        /^[0-9]+$/.test(String(canonicalTestId ?? ""));
      const testIdForms = [
        ...new Set(
          [test._id, test.id, test.public_id, test.publicId, test.slug]
            .filter((v) => v !== undefined && v !== null && String(v) !== "")
            .filter((v) => (canonicalIsInt ? /^[0-9]+$/.test(String(v)) : true))
            .map((v) => (canonicalIsInt ? Number(v) : String(v))),
        ),
      ];
      const testIdPredicate =
        testIdForms.length > 0 ? { $in: testIdForms } : (test._id ?? test.id);
      const resumeAttemptId = req.body?.resumeAttemptId;
      const resumeOnly =
        req.body?.resumeOnly === true || resumeAttemptId != null;

      // The lock acquisition is intentionally a separate SQL statement.
      // READ COMMITTED gets a fresh snapshot *after* any advisory lock wait.
      // For ordinary canonical starts, combine the exact history count with
      // the bounded active-row lookup. Resume-only and reattempts preserve
      // their separate read/update order (the latter may abandon a row).
      let startHistory = null;
      let existingAttempts;
      if (canonicalTestRead && !resumeOnly && !req.body?.isReattempt) {
        const { rows } = await startClient.query(
          `SELECT a.*, h.total AS _start_total, h.completed AS _start_completed
           FROM (
             SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE ${COMPLETED_ATTEMPT_FOR_LIMIT_SQL})::int AS completed
             FROM attempts WHERE user_id = $1 AND test_id = $2 AND is_active = true
           ) h
           LEFT JOIN LATERAL (
             SELECT * FROM attempts WHERE user_id = $1 AND test_id = $2
               AND is_active = true AND is_completed = false
             ORDER BY id ASC LIMIT 1000
           ) a ON true ORDER BY a.id ASC`,
          [req.user.id, canonicalTestId],
        );
        startHistory = { total: rows[0]?._start_total, completed: rows[0]?._start_completed };
        existingAttempts = rows.filter((row) => row.id != null)
          .map(({ _start_total, _start_completed, ...row }) => dbHelpers.toCamel(row));
      } else if (canonicalTestRead) {
        const { rows } = await startClient.query(
          `SELECT * FROM attempts WHERE user_id = $1 AND test_id = $2
           AND is_active = true AND is_completed = false ORDER BY id ASC LIMIT 1000`,
          [req.user.id, canonicalTestId],
        );
        existingAttempts = rows.map((row) => dbHelpers.toCamel(row));
      } else {
        existingAttempts = await dbHelpers.find(
          "attempts",
          { userId: req.user.id, testId: testIdPredicate, isCompleted: false },
          null, null, null, startClient,
        );
      }
      req.assessmentTrace?.mark("lockAndAttemptLookupMs");
      // A restored history entry or disconnected learner may only resume.
      // Do not create or switch to another attempt when its exact pin closed.
      const matchesRequestedAttempt = (a) =>
        resumeAttemptId == null ||
        [
          a.id,
          a._id,
          a.public_id,
          a.publicId,
          a.public_id_uuid,
          a.publicIdUuid,
        ].some((id) => idsMatch(id, resumeAttemptId));
      attempt = existingAttempts.find(
        (a) =>
          (idsMatch(a.testId, test._id || test.id) ||
            idsMatch(a.test_id, test._id || test.id)) &&
          isResumableStandardAttempt(a) &&
          matchesRequestedAttempt(a),
      );
      if (resumeOnly && !attempt) {
        await finalizeStartTxn(false);
        return res.status(409).json({
          success: false,
          code: "ATTEMPT_RESUME_UNAVAILABLE",
          message:
            "This attempt is no longer active. Open its result or start a new test from instructions.",
        });
      }
      if (
        !attempt &&
        existingAttempts.some(
          (a) =>
            isAdaptiveAttempt(a) &&
            !a.isCompleted &&
            !a.is_completed &&
            ["", "in_progress", "paused"].includes(
              String(a.status ?? "")
                .trim()
                .toLowerCase(),
            ),
        )
      ) {
        await finalizeStartTxn(false);
        return res.status(409).json({
          success: false,
          code: "ADAPTIVE_ATTEMPT_ACTIVE",
          message:
            "Finish your active adaptive session before starting this standard test.",
        });
      }

      // Check Live Test eligibility rules (Authoritative Server Time Check):
      const isLiveTest = Boolean(
        test.isLive ||
        test.is_live ||
        test.type === "live-tests" ||
        test.type === "live" ||
        test.testType === "live-tests" ||
        test.testType === "live" ||
        test.scheduledAt ||
        test.scheduled_at ||
        test.startTime ||
        test.start_time ||
        test.liveSchedule ||
        test.live_schedule,
      );
      if (isLiveTest) {
        const now = new Date();
        const scheduledStart =
          test.scheduledAt ||
          test.scheduled_at ||
          test.startTime ||
          test.start_time ||
          test.scheduledStart ||
          test.scheduled_start;
        const scheduledEnd =
          test.scheduledEnd ||
          test.scheduled_end ||
          test.dateEnd ||
          test.date_end ||
          test.endTime ||
          test.end_time;

        if (scheduledStart && now < new Date(scheduledStart)) {
          if (!attempt) {
            await finalizeStartTxn(false);
            return res.status(403).json({
              success: false,
              code: "LIVE_TEST_NOT_STARTED",
              message: `This live test contest has not started yet. Starts at ${new Date(scheduledStart).toLocaleString("en-IN")}.`,
            });
          }
        }

        if (scheduledEnd && now > new Date(scheduledEnd)) {
          if (!attempt) {
            await finalizeStartTxn(false);
            return res.status(403).json({
              success: false,
              code: "LIVE_TEST_EXPIRED",
              message:
                "This live test contest has ended and is no longer accepting new attempts. View your analysis & scorecard from your results section.",
            });
          }
        }
      }

      const isReattempt = !resumeOnly && Boolean(req.body?.isReattempt);
      if (isReattempt && attempt) {
        const nowIso = new Date().toISOString();
        const internalAttemptId = getInternalId(attempt);
        await dbHelpers.updateById(
          "attempts",
          internalAttemptId,
          {
            status: "abandoned",
            isCompleted: true,
            is_completed: true,
            submittedAt: nowIso,
            submitted_at: nowIso,
            updated_at: nowIso,
          },
          startClient,
        );
        attemptListChanged = true;
        attempt = null;
      }

      wasResumed = Boolean(attempt);
      const isPublishedTest =
        String(test.status || "").toLowerCase() === "published";
      let effectiveTest = test;

      if (!attempt) {
        // Count active history under the start lock, without the generic
        // helper's 1000-row cap or transferring every prior attempt status.
        // Do not let a failed read silently become an empty history.
        const history = startHistory ?? (await startClient.query(
          `SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE ${COMPLETED_ATTEMPT_FOR_LIMIT_SQL})::int AS completed
           FROM attempts WHERE user_id = $1 AND test_id = $2 AND is_active = true`,
          [req.user.id, canonicalTestId],
        )).rows[0];
        if (!history || !Number.isSafeInteger(Number(history.total)) ||
            !Number.isSafeInteger(Number(history.completed))) {
          throw Object.assign(new Error("Attempt history unavailable"), { code: "DATABASE_BUSY" });
        }
        req.assessmentTrace?.mark("attemptLimitReadMs");
        const limitCheck = checkAttemptLimitFromCount(req.user, Number(history.completed), test);

        if (limitCheck.hasReached) {
          await finalizeStartTxn(false);
          return res.status(403).json({
            success: false,
            code: "ATTEMPT_LIMIT_REACHED",
            message: limitCheck.message,
            limitReached: true,
          });
        }

        // BE-01 / BE-02: Resolve the active published revision BEFORE inserting
        // the attempt or loading questions/timing/sections so draft edits
        // cannot leak into the attempt, and published tests fail closed if
        // pinning fails.
        pinnedRevision = await resolveAttemptStartRevision(
          startClient,
          getInternalId(test),
          req.user.id,
          isPublishedTest
            ? { required: true }
            : {
                onLegacyInitializationError: (error) =>
                  logger.warn(
                    `[tests.start] Non-published revision pinning skipped for test ${getInternalId(test)}:`,
                    error?.message,
                  ),
              },
        );
        req.assessmentTrace?.mark(
          pinnedRevision?.preparedSnapshotHit
            ? "preparedRevisionReadMs"
            : "publishedRevisionReadMs",
        );
        effectiveTest = buildEffectiveTestFromRevision(test, pinnedRevision);

        // A pinned file revision with no embedded placements reads from private
        // object storage, not the transaction client. Overlap that network I/O
        // with the attempt insert while retaining the existing transaction and
        // exact revision. Capture rejection now to avoid an unhandled rejection
        // if the insert races or fails before the read finishes.
        if (
          pinnedRevision?.snapshot &&
          (effectiveTest.contentSource ?? effectiveTest.content_source) ===
            "json-file" &&
          Array.isArray(pinnedRevision.snapshot.placements) &&
          pinnedRevision.snapshot.placements.length === 0
        ) {
          prefetchedFileQuestions = fetchTestQuestions(
            effectiveTest,
            startClient,
            {
              revision: pinnedRevision,
            },
          ).then(
            (questions) => ({ questions }),
            (error) => ({ error }),
          );
        }

        // Calculate attempt number (1 for 1st attempt, 2 for 2nd attempt, etc.)
        const attemptNumber = Number(history.total) + 1;
        const nowIso = new Date().toISOString();
        const initialMeta = attemptRevisionMetadata(pinnedRevision);

        // Savepoint so a 23505 race on insert can be rolled back without
        // aborting the whole transaction (plain ROLLBACK would end it).
        await startClient.query("SAVEPOINT start_insert");
        try {
          attempt = await dbHelpers.insertOne(
            "attempts",
            {
              userId: req.user.id,
              testId: test._id || test.id,
              seriesId: effectiveTest.seriesId || effectiveTest.series_id,
              attemptNumber: attemptNumber,
              attempt_number: attemptNumber,
              status: "in_progress",
              startTime: nowIso,
              duration: effectiveTest.duration,
              answers: [],
              markedForReview: [],
              sectionTimers: {},
              currentSection: null,
              timeSpent: 0,
              isCompleted: false,
              ...(pinnedRevision
                ? {
                    testRevisionId: pinnedRevision.id,
                    test_revision_id: pinnedRevision.id,
                    metadata: initialMeta,
                  }
                : {}),
              lastActivityAt: nowIso,
              last_activity_at: nowIso,
              lastHeartbeatAt: nowIso,
              last_heartbeat_at: nowIso,
              createdAt: nowIso,
            },
            startClient,
          );

          // Emitted after COMMIT below (outside the txn) so a rolled-back
          // insert never publishes a phantom test_started event.
          attemptListChanged = true;
          startEventPayload = {
            source: "tests",
            userId: req.user.id,
            testId: test._id || test.id,
            attemptId: attempt._id || attempt.id,
            attemptNumber,
          };
        } catch (insertErr) {
          // Unique constraint violation (23505) means a concurrent request
          // already created an in-progress attempt for this user+test.
          // Return the existing attempt instead of failing.
          if (insertErr?.code === "23505") {
            await startClient.query("ROLLBACK TO SAVEPOINT start_insert");
            const retryExisting = await dbHelpers.find(
              "attempts",
              {
                userId: req.user.id,
                testId: testIdPredicate,
                isCompleted: false,
              },
              null,
              null,
              null,
              startClient,
            );
            attempt = retryExisting.find(
              (a) =>
                (idsMatch(a.testId, test._id || test.id) ||
                  idsMatch(a.test_id, test._id || test.id)) &&
                isResumableStandardAttempt(a),
            );
            if (!attempt) {
              throw insertErr; // Shouldn't happen — re-throw if no existing attempt found
            }
            startEventPayload = null;
            wasResumed = true;
            pinnedRevision = null;
            effectiveTest = test;
          } else {
            throw insertErr;
          }
        }
      }

      req.assessmentTrace?.mark("attemptInsertMs");
      if (startEventPayload) {
        const attemptDbId = getInternalId(attempt);
        let rawRevisionQuestions;
        try {
          if (prefetchedFileQuestions) {
            const prepared = await prefetchedFileQuestions;
            if (prepared.error) throw prepared.error;
            rawRevisionQuestions = prepared.questions;
          } else {
            rawRevisionQuestions = pinnedRevision
              ? await fetchTestQuestions(effectiveTest, startClient, {
                  revision: pinnedRevision,
                })
              : await fetchTestQuestions(effectiveTest, startClient);
          }
        } catch (qErr) {
          logger.error(
            `Error fetching questions on start (test ${getInternalId(effectiveTest)}): ${qErr?.message || qErr}`,
          );
          await finalizeStartTxn(false);
          return res.status(404).json({
            success: false,
            code: "QUESTIONS_UNAVAILABLE",
            message:
              "Test questions are currently unavailable or being updated.",
          });
        }
        req.assessmentTrace?.mark("questionSourceWaitMs");
        const questions = prepareAttemptQuestions(
          rawRevisionQuestions,
          effectiveTest,
          attemptDbId,
        );
        const snapshotMeta = await persistAttemptSnapshot(
          startClient,
          attemptDbId,
          questions,
          effectiveTest,
          pinnedRevision,
          {
            newlyInsertedAttempt: true,
            ...(process.env.TRSTPREP_REVISION_ARTIFACTS === "true" &&
            !isLiveTest &&
            (effectiveTest.contentSource ?? effectiveTest.content_source) !==
              "json-file"
              ? {
                  allowArtifact: true,
                  ownerId: req.user.id,
                  testId: getInternalId(effectiveTest),
                }
              : {}),
            ...(req.body?.includeQuestions === true && !isLiveTest
              ? {
                  onFreshDeliveryQuestions: (rows) => {
                    frozenForPreload = rows;
                  },
                }
              : {}),
          },
        );
        req.assessmentTrace?.mark("snapshotWriteMs");
        const { artifactHash, ...snapshotMetadata } = snapshotMeta;
        attempt.metadata = {
          ...parseAttemptMeta(attempt),
          ...snapshotMetadata,
        };
        if (artifactHash) {
          attempt.artifactHash = artifactHash;
          attempt.artifact_hash = artifactHash;
        }
        if (!isLiveTest) {
          const readyIso = new Date().toISOString();
          await dbHelpers.updateById(
            "attempts",
            attemptDbId,
            { startTime: readyIso, startedAt: readyIso },
            startClient,
          );
          Object.assign(attempt, {
            startTime: readyIso,
            start_time: readyIso,
            startedAt: readyIso,
            started_at: readyIso,
          });
        }
        if (pinnedRevision) {
          attempt.testRevisionId = pinnedRevision.id;
          attempt.test_revision_id = pinnedRevision.id;
        }
        questionsPinned = questions.length > 0;
      } else {
        const meta = parseAttemptMeta(attempt);
        const expectedCount = Number(meta.questionSnapshotCount);
        const revisionId = getAttemptRevisionId(attempt);
        const metadataOnly = req.body?.includeQuestions !== true &&
          Number.isSafeInteger(expectedCount) && expectedCount > 0 &&
          !meta.artifactSnapshot && !(attempt.artifactHash ?? attempt.artifact_hash) &&
          revisionId;
        const summary = metadataOnly
          ? await readPhysicalResumeSummary(
              startClient, getInternalId(attempt), req.user.id,
              getInternalId(test), revisionId,
            )
          : null;
        if (summary?.revision && !summary.requires_full_read) {
          if (Number(summary.question_count) !== expectedCount) throw artifactError();
          questionsPinned = true;
          pinnedRevision = summary.revision;
        } else {
          frozenForPreload = await fetchPinnedAttemptQuestions(
            attempt,
            startClient,
            { deliveryOnly: true },
          );
          questionsPinned = areAttemptQuestionsPinned(frozenForPreload);
        }
      }

      // Server timing snapshot for create/resume: deadlines + persisted section
      // states + pinned revision identity. Computed inside the txn so any
      // REVISION_UNAVAILABLE error or sectional metadata update is atomic.
      let timingInfo = {};
      let responseTest = effectiveTest;
      try {
        const ctx = await loadAttemptTimingContext(
          effectiveTest,
          attempt,
          startClient,
          pinnedRevision,
          { lightweight: wasResumed && questionsPinned },
        );
        if (isSectionalTiming(ctx.policy) && !(ctx.policy.units || []).length) {
          const err = new Error(
            "This paper is missing its published section timing configuration. Please contact support.",
          );
          err.code = "TIMING_CONFIGURATION_INVALID";
          err.status = 409;
          throw err;
        }
        responseTest = buildEffectiveTestFromRevision(
          effectiveTest,
          ctx.revision,
        );
        let metaNow = parseAttemptMeta(attempt);
        const startedAtNow = attemptStartedAtOf(attempt);
        const startPausedSeconds = getAttemptPausedSeconds(attempt, metaNow);
        if (
          startEventPayload &&
          isSectionalTiming(ctx.policy) &&
          Array.isArray(ctx.policy.units) &&
          ctx.policy.units.length > 0 &&
          Object.keys(metaNow.sectionStarts || {}).length === 0
        ) {
          const firstKey = getTimingUnitKey(ctx.policy.units[0]);
          const seededMeta = applySectionStart(
            { ...metaNow, attemptStartedAt: startedAtNow },
            ctx.policy,
            firstKey,
            startedAtNow || new Date().toISOString(),
            { pausedSeconds: startPausedSeconds },
          );
          await dbHelpers.updateById(
            "attempts",
            getInternalId(attempt),
            { metadata: seededMeta },
            startClient,
          );
          metaNow = seededMeta;
          attempt.metadata = seededMeta;
        }
        timingInfo = {
          timingPolicy: {
            mode: ctx.policy.mode,
            navigationMode: ctx.policy.navigationMode,
            units: ctx.policy.units,
          },
          deadlines: computeSectionDeadlines(
            ctx.policy,
            startedAtNow,
            metaNow.sectionStarts || {},
            new Date(),
            startPausedSeconds,
          ),
          sectionStates: deriveSectionStates(
            ctx.policy,
            { ...metaNow, attemptStartedAt: startedAtNow },
            new Date(),
            { pausedSeconds: startPausedSeconds },
          ),
          testRevisionId:
            pinnedRevision?.id ??
            ctx.revision?.id ??
            getAttemptRevisionId(attempt) ??
            null,
          testRevisionVersion:
            pinnedRevision?.version_number ??
            ctx.revision?.version_number ??
            metaNow.testRevisionVersion ??
            null,
        };
      } catch (timingErr) {
        if (
          timingErr?.code === "REVISION_UNAVAILABLE" ||
          timingErr?.code === "TIMING_CONFIGURATION_INVALID" ||
          isPublishedTest
        ) {
          throw timingErr;
        }
        logger.warn(
          "[tests.start] Timing context unavailable for legacy/unpublished test:",
          timingErr?.message,
        );
        timingInfo = {};
      }

      await finalizeStartTxn(true);
      req.assessmentTrace?.mark("snapshotTimingAndCommitMs");
      // Optional attempt-scoped preload. Keep the legacy question endpoint as
      // a fallback; refuse to expose any keys/solutions or bypass its gate.
      let preloadedQuestions;
      if (
        req.body?.includeQuestions === true &&
        questionsPinned &&
        !isLiveTest
      ) {
        try {
          // Entitlement is defined by the test and current user, not the
          // series classification. Avoid a redundant remote series query.
          const allowed = EntitlementService.getTestEntitlement(req.user, test);
          if (allowed.canAttempt) {
            const frozen =
              frozenForPreload ??
              (await fetchPinnedAttemptQuestions(attempt, dbHelpers.pool, {
                deliveryOnly: true,
              }));
            if (areAttemptQuestionsPinned(frozen)) {
              preloadedQuestions = (
                await refreshPinnedQuestionImages(frozen)
              ).map(sanitizeQuestionForAttempt);
            }
          }
        } catch {
          // The attempt is committed. The existing GET is the safe retry path.
        }
      }
      req.assessmentTrace?.mark("questionDeliveryMs");
      if (startEventPayload) {
        // Dispatch after commit without holding the start response on Redis/outbox RTT.
        void publishEvent("test_started", startEventPayload);
      }
      if (attemptListChanged) {
        Promise.allSettled([
          invalidateResponseCache("user-attempts"),
          invalidateResponseCache("user-incomplete-attempts"),
        ]).catch(() => {});
      }

      const currentAttemptNo =
        attempt.attemptNumber || attempt.attempt_number || 1;
      const effectiveDuration =
        Number(responseTest.duration ?? test.duration) || 60;

      const startTimeIso = attemptStartedAtOf(attempt);
      const startTimeMs = startTimeIso ? new Date(startTimeIso).getTime() : NaN;
      const serverEndTime = Number.isFinite(startTimeMs)
        ? new Date(
            startTimeMs +
              effectiveDuration * 60 * 1000 +
              getAttemptPausedSeconds(attempt) * 1000,
          ).toISOString()
        : null;

      res.json({
        success: true,
        action: wasResumed ? "resume" : "created",
        isResumed: wasResumed,
        data: {
          attemptId: getPublicResponseId(
            dbHelpers,
            "attempts",
            attempt,
            attempt._id || attempt.id,
          ),
          testId: getPublicResponseId(
            dbHelpers,
            "tests",
            test,
            test._id || test.id,
          ),
          action: wasResumed ? "resume" : "created",
          isResumed: wasResumed,
          attemptNo: currentAttemptNo,
          attemptNumber: currentAttemptNo,
          startTime: attempt.startTime,
          serverTime: new Date().toISOString(),
          serverStartTime: attempt.startTime,
          serverEndTime,
          duration: responseTest.duration ?? test.duration,
          timeSpent: attempt.timeSpent || 0,
          ...getAnswerSaveReceipt(attempt),
          answers: attempt.answers || [],
          markedForReview: attempt.markedForReview || [],
          sectionTimers: attempt.sectionTimers || {},
          currentSection: attempt.currentSection || null,
          questions: responseTest.totalQuestions ?? test.totalQuestions,
          questionsPinned,
          ...(preloadedQuestions ? { preloadedQuestions } : {}),
          ...timingInfo,
        },
      });
    } catch (startTxnErr) {
      await finalizeStartTxn(false);
      throw startTxnErr;
    }
  } catch (error) {
    await finalizeStartTxn(false).catch(() => {});
    if (isTransientDbError(error))
      return res.status(503).json({
        success: false,
        code: "SERVICE_UNAVAILABLE",
        message: "Service temporarily unavailable. Please try again.",
      });
    const status =
      Number.isInteger(error?.status) &&
      error.status >= 400 &&
      error.status < 600
        ? error.status
        : 500;
    res.status(status).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message:
        status === 409 &&
        ["REVISION_UNAVAILABLE", "TIMING_CONFIGURATION_INVALID"].includes(
          error?.code,
        )
          ? error.message
          : sanitizeErrorMessage(error),
    });
  }
});

const camelizeSnapshotRow = (row) => {
  if (!row || typeof row !== "object") return row;
  const out = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = value;
    const camelKey = key.replace(/(?!^)_([a-z])/g, (_, ch) => ch.toUpperCase());
    out[camelKey] = value;
  }
  return out;
};

const buildEffectiveTestFromRevision = (test, revision) => {
  const snap =
    revision?.snapshot && typeof revision.snapshot === "object"
      ? revision.snapshot
      : null;
  if (!snap?.test) return test;
  return {
    ...test,
    ...camelizeSnapshotRow(snap.test),
    id: getInternalId(test) ?? snap.test.id,
    _id: test._id ?? test.id ?? snap.test.id,
    ...(Array.isArray(snap.sections) ? { sections: snap.sections } : {}),
  };
};

const getAttemptRevisionId = (attempt) => {
  const meta = parseAttemptMeta(attempt);
  return (
    attempt?.testRevisionId ??
    attempt?.test_revision_id ??
    meta.testRevisionId ??
    null
  );
};

// Server-authoritative timing: resolve the stored policy together with
// the test's section rows so deadlines/allotments come from the server.
const loadTestTimingPolicy = async (test, client = dbHelpers.pool) => {
  const internalId = getInternalId(test);
  let sections = Array.isArray(test?.sections) ? test.sections : [];
  if (!sections.length && internalId) {
    const { rows } = await client.query(
      `SELECT id, name, parent_id, component_level, duration, time_limit, display_order
       FROM test_sections WHERE test_id = $1
       ORDER BY display_order NULLS LAST, id`,
      [internalId],
    );
    sections = rows;
  }
  return resolveTimingPolicy(test, sections);
};

// Attempt-scoped timing context: attempts pinned to a published revision
// consume that revision's timing/sections; legacy attempts without a pin
// fall back to live configuration (backward compatible). A pin pointing at
// a missing revision is an integrity error, never a silent live fallback.
const loadAttemptTimingContext = async (
  test,
  attempt,
  client = dbHelpers.pool,
  preloadedRevision = null,
  { lightweight = false } = {},
) => {
  const meta = parseAttemptMeta(attempt);
  const revisionId = getAttemptRevisionId(attempt);
  if (revisionId) {
    const revision =
      preloadedRevision &&
      String(preloadedRevision.id) === String(revisionId) &&
      preloadedRevision.snapshot &&
      typeof preloadedRevision.snapshot === "object"
        ? preloadedRevision
        : lightweight
          ? await getTestRevisionById(client, revisionId, {
              includePlacements: false,
            })
          : await getTestRevisionById(client, revisionId);
    if (!revision) {
      const err = new Error("Pinned test revision is unavailable");
      err.code = "REVISION_UNAVAILABLE";
      err.status = 409;
      throw err;
    }
    const snap =
      revision.snapshot && typeof revision.snapshot === "object"
        ? revision.snapshot
        : {};
    const policy = resolveTimingPolicy(
      snap.test || {},
      Array.isArray(snap.sections) ? snap.sections : [],
    );
    return { policy, revision, meta, source: "revision" };
  }
  const policy = await loadTestTimingPolicy(test, client);
  return { policy, revision: null, meta, source: "live" };
};

const getAttemptPausedSeconds = (attempt, meta = parseAttemptMeta(attempt)) => {
  const cumulative = Math.max(
    0,
    Number(
      attempt?.pausedSeconds ??
        attempt?.paused_seconds ??
        meta?.pausedSeconds ??
        meta?.cumulativePauseDuration ??
        0,
    ) || 0,
  );
  let ongoing = 0;
  if (String(attempt?.status ?? "").toLowerCase() === "paused") {
    const pausedAtRaw =
      attempt?.pausedAt ?? attempt?.paused_at ?? meta?.pausedAt ?? null;
    const pausedAtMs = pausedAtRaw ? new Date(pausedAtRaw).getTime() : NaN;
    if (Number.isFinite(pausedAtMs)) {
      ongoing = Math.max(0, Math.floor((Date.now() - pausedAtMs) / 1000));
    }
  }
  return Math.min(MAX_CUMULATIVE_PAUSE_SECONDS, cumulative + ongoing);
};

const sanitizeSectionTimers = (raw) => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const clean = {};
  for (const [key, value] of Object.entries(raw)) {
    if (
      value !== null &&
      value !== undefined &&
      value !== "" &&
      typeof value !== "boolean"
    ) {
      const num = Number(value);
      if (Number.isFinite(num) && num >= 0) {
        clean[key] = num;
      }
    }
  }
  return clean;
};

const applyActiveLiveContestLock = (result, test, isAdmin) => {
  if (!result || !test || isAdmin) return result;
  const isLive = Boolean(
    test.isLive ||
    test.is_live ||
    test.type === "live-tests" ||
    test.type === "live" ||
    test.testType === "live-tests" ||
    test.testType === "live",
  );
  const scheduledEnd =
    test.scheduledEnd ||
    test.scheduled_end ||
    test.dateEnd ||
    test.date_end ||
    test.endTime ||
    test.end_time;
  const isLiveContestActive =
    isLive && scheduledEnd && new Date() < new Date(scheduledEnd);
  if (!isLiveContestActive) return result;

  result.isLiveLocked = true;
  result.lockedReason = POLICY_ERROR_CODES.RESULT_LOCKED;
  result.lockedMessage = `Detailed answer keys and solutions will unlock when the contest concludes at ${new Date(scheduledEnd).toLocaleString("en-IN")}.`;
  if (Array.isArray(result.questions)) {
    result.questions = result.questions.map((q) => ({
      ...q,
      correctOption: undefined,
      correct_option: undefined,
      correctAnswer: undefined,
      correct_answer: undefined,
      correct: undefined,
      correctOptionIds: undefined,
      explanation: undefined,
      explanationHi: undefined,
      explanation_hi: undefined,
      solutions: undefined,
      isCorrect: undefined,
      is_correct: undefined,
      isWrong: undefined,
      is_wrong: undefined,
      marksObtained: undefined,
      marks_obtained: undefined,
      marksAwarded: undefined,
      marks_awarded: undefined,
    }));
  }
  if (Array.isArray(result.userAnswers)) {
    result.userAnswers = result.userAnswers.map((entry) => ({
      ...entry,
      isCorrect: undefined,
      is_correct: undefined,
      isWrong: undefined,
      is_wrong: undefined,
      marksObtained: undefined,
      marks_obtained: undefined,
      marksAwarded: undefined,
      marks_awarded: undefined,
    }));
  }
  if (Array.isArray(result.answers)) {
    result.answers = result.answers.map((entry) => ({
      ...entry,
      isCorrect: undefined,
      is_correct: undefined,
      isWrong: undefined,
      is_wrong: undefined,
      marksObtained: undefined,
      marks_obtained: undefined,
      marksAwarded: undefined,
      marks_awarded: undefined,
    }));
  }
  return result;
};

const attemptStartedAtOf = (attempt) =>
  attempt?.startedAt ||
  attempt?.started_at ||
  attempt?.startTime ||
  attempt?.start_time ||
  attempt?.createdAt ||
  attempt?.created_at ||
  null;

const parseAttemptMeta = (attempt) => {
  const meta = attempt?.metadata ?? attempt?.meta ?? {};
  if (typeof meta === "string") {
    try {
      return JSON.parse(meta) || {};
    } catch {
      return {};
    }
  }
  return meta && typeof meta === "object" ? meta : {};
};
const MAX_CLIENT_SEQ = 2_147_483_647;
const isClientSeq = (value) =>
  Number.isInteger(value) && value >= 0 && value <= MAX_CLIENT_SEQ;

function getAnswerSaveReceipt(attempt) {
  const stored = Number(attempt?.client_seq ?? attempt?.clientSeq ?? 0);
  const clientSeq = isClientSeq(stored) ? stored : 0;
  const timestamp =
    parseAttemptMeta(attempt).answerSave?.savedAt ??
    (clientSeq > 0 ? (attempt?.updated_at ?? attempt?.updatedAt) : null);
  const ms = timestamp == null ? NaN : new Date(timestamp).getTime();
  return {
    clientSeq,
    savedAt: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
  };
}

// @route   POST /api/tests/:testId/attempts/:attemptId/sections/:sectionKey/start
// @desc    Record a server-side section start (timing authority + navigation gate)
// @access  Private
router.post(
  "/:testId/attempts/:attemptId/sections/:sectionKey/start",
  assessmentTrace("section-start"),
  protect,
  async (req, res) => {
    req.assessmentTrace?.mark("authAndMiddlewareMs");
    let client;
    let settled = false;
    const settle = async (commit) => {
      if (settled || !client) return;
      settled = true;
      try {
        await client.query(commit ? "COMMIT" : "ROLLBACK");
      } finally {
        client?.release();
      }
    };
    try {
      const test = await findTestByIdentifier(req.params.testId, dbHelpers);
      if (!test) {
        return res
          .status(404)
          .json({ success: false, message: "Test not found" });
      }
      const located = await findAttemptByIdentifier(req.params.attemptId);
      if (!located) {
        return res
          .status(404)
          .json({ success: false, message: "Attempt not found" });
      }
      const internalAttemptId = getInternalId(located);

      // Finish both pool-backed lookups before reserving the write client.
      req.assessmentTrace?.mark("testAndAttemptLookupMs");
      client = await dbHelpers.pool.connect();
      req.assessmentTrace?.mark("poolWaitMs");
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT * FROM attempts WHERE id = $1 FOR UPDATE",
        [internalAttemptId],
      );
      const attempt = rows[0];
      if (!attempt) {
        await settle(false);
        return res
          .status(404)
          .json({ success: false, message: "Attempt not found" });
      }
      if (
        !idsMatch(attempt.user_id ?? attempt.userId, req.user.id) &&
        req.user.role !== "admin"
      ) {
        await settle(false);
        return res
          .status(403)
          .json({ success: false, message: "Not authorized" });
      }
      if (!idsMatch(attempt.test_id ?? attempt.testId, getInternalId(test))) {
        await settle(false);
        return res
          .status(404)
          .json({ success: false, message: "Attempt not found" });
      }
      if (
        !isResumableStandardAttempt(attempt) ||
        attempt.is_deleted ||
        attempt.isDeleted
      ) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "ATTEMPT_CLOSED",
          message: "Attempt is closed",
        });
      }
      if (
        String(attempt.status ?? "")
          .trim()
          .toLowerCase() === "paused"
      ) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "ATTEMPT_PAUSED",
          message: "Resume this attempt before changing sections",
        });
      }
      if (
        isSourceSessionEvicted(
          getInternalId(attempt) || req.params.attemptId,
          req.user?.sessionId,
        )
      ) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "SESSION_HANDED_OFF",
          message: "This attempt session was handed off to another device",
        });
      }

      req.assessmentTrace?.mark("rowLockMs");
      const ctx = await loadAttemptTimingContext(test, attempt, client);
      req.assessmentTrace?.mark("timingContextMs");
      const policy = ctx.policy;
      const meta = parseAttemptMeta(attempt);
      const pausedSeconds = getAttemptPausedSeconds(attempt, meta);
      const sectionKey = decodeURIComponent(
        String(req.params.sectionKey || ""),
      );
      const decision = resolveSectionStart(policy, meta, sectionKey);
      if (!decision.allowed) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: decision.reason || "NAVIGATION_RESTRICTED",
          message:
            "Section navigation is restricted by this test's timing policy",
        });
      }

      const unit =
        (policy.units || []).find(
          (u) =>
            getTimingUnitKey(u) === String(sectionKey) ||
            String(u.name || "").toLowerCase() === sectionKey.toLowerCase(),
        ) || null;
      const unitKey = unit ? getTimingUnitKey(unit) : sectionKey;
      const receivedAt = assessmentReceivedAt(req);
      const nowIso = receivedAt.toISOString();
      const startedAt = attemptStartedAtOf(attempt);
      if (
        isOverallExpired(policy, startedAt, { pausedSeconds, now: receivedAt })
      ) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "TEST_EXPIRED",
          message: "Test duration has expired",
        });
      }
      if (
        meta.lastSectionStartedAt &&
        new Date(meta.lastSectionStartedAt) > receivedAt
      ) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "SECTION_CHANGED",
          message: "Section changed while the request was pending",
        });
      }
      const targetDeadline = computeSectionDeadlines(
        policy,
        startedAt,
        meta.sectionStarts || {},
        receivedAt,
        pausedSeconds,
      ).find((d) => d.key === unitKey);
      if (targetDeadline?.expired) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "SECTION_EXPIRED",
          message: "Section time limit exceeded",
          sectionId: unitKey,
        });
      }
      const nextMeta = applySectionStart(
        { ...meta, attemptStartedAt: startedAt },
        policy,
        unitKey,
        nowIso,
        { pausedSeconds },
      );
      await client.query(
        "UPDATE attempts SET metadata = $1::jsonb, updated_at = NOW() WHERE id = $2",
        [JSON.stringify(nextMeta), internalAttemptId],
      );
      await settle(true);
      req.assessmentTrace?.mark("writeAndCommitMs");

      const responseNow = new Date();
      res.json({
        success: true,
        data: {
          sectionKey: unitKey,
          startedAt: nextMeta.sectionStarts[unitKey],
          deadlines: computeSectionDeadlines(
            policy,
            startedAt,
            nextMeta.sectionStarts,
            responseNow,
            pausedSeconds,
          ),
          sectionStates: nextMeta.sectionStates || {},
          revisionId: ctx.revision?.id ?? null,
          serverNow: responseNow.toISOString(),
        },
      });
    } catch (error) {
      await settle(false).catch(() => {});
      if (error.code === "REVISION_UNAVAILABLE") {
        return res.status(409).json({
          success: false,
          code: "REVISION_UNAVAILABLE",
          message: "Pinned test revision is unavailable",
        });
      }
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    } finally {
      await settle(false).catch(() => {});
    }
  },
);

// @route   GET /api/tests/:testId/attempts/:attemptId/deadlines
// @desc    Server-computed section deadlines and expiry state for an attempt
// @access  Private
router.get(
  "/:testId/attempts/:attemptId/deadlines",
  protect,
  async (req, res) => {
    try {
      const test = await findTestByIdentifier(req.params.testId, dbHelpers);
      if (!test) {
        return res
          .status(404)
          .json({ success: false, message: "Test not found" });
      }
      const attempt = await findAttemptByIdentifier(req.params.attemptId);
      if (!attempt) {
        return res
          .status(404)
          .json({ success: false, message: "Attempt not found" });
      }
      const resolved = validateOwnedTestAttempt(attempt, req.user, test);
      if (!resolved.attempt)
        return res.status(resolved.status).json({
          success: false,
          message: resolved.message,
        });

      const ctx = await loadAttemptTimingContext(test, attempt);
      const policy = ctx.policy;
      const meta = parseAttemptMeta(attempt);
      const startedAt = attemptStartedAtOf(attempt);
      const pausedSeconds = getAttemptPausedSeconds(attempt, meta);
      const nowDate = new Date();
      const deadlines = computeSectionDeadlines(
        policy,
        startedAt,
        meta.sectionStarts || {},
        nowDate,
        pausedSeconds,
      );
      res.json({
        success: true,
        data: {
          policy: {
            mode: policy.mode,
            navigationMode: policy.navigationMode,
            autoSubmit: policy.autoSubmit,
            units: policy.units,
          },
          deadlines,
          sectionStates: deriveSectionStates(
            policy,
            { ...meta, attemptStartedAt: startedAt },
            nowDate,
            {
              completed: Boolean(attempt.isCompleted || attempt.is_completed),
              pausedSeconds,
            },
          ),
          expiredSections: deadlines.filter((d) => d.expired).map((d) => d.key),
          revisionId: ctx.revision?.id ?? null,
          revisionVersion: ctx.revision?.version_number ?? null,
          serverNow: new Date().toISOString(),
        },
      });
    } catch (error) {
      if (error.code === "REVISION_UNAVAILABLE") {
        return res.status(409).json({
          success: false,
          code: "REVISION_UNAVAILABLE",
          message: "Pinned test revision is unavailable",
        });
      }
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

const normalizeAnswerSignature = (entry) => {
  if (!entry || typeof entry !== "object") return "";
  return JSON.stringify({
    selectedOption: entry.selectedOption ?? entry.answer ?? null,
    selectedOptions: Array.isArray(entry.selectedOptions)
      ? [...entry.selectedOptions].sort()
      : null,
    textAnswer: entry.textAnswer ?? null,
    numericalAnswer: entry.numericalAnswer ?? null,
  });
};

const findSealedSectionMutation = (
  policy,
  meta,
  startedAt,
  existingAnswers,
  incomingAnswers,
  questions,
  nowDate = new Date(),
  pausedSeconds = 0,
) => {
  const units = Array.isArray(policy?.units) ? policy.units : [];
  if (
    units.length === 0 ||
    !Array.isArray(questions) ||
    questions.length === 0
  ) {
    return null;
  }
  const starts = meta?.sectionStarts || {};
  const navMode = policy?.navigationMode || "free";
  const deadlines = computeSectionDeadlines(
    policy,
    startedAt,
    starts,
    nowDate,
    pausedSeconds,
  );
  const expiredKeys = new Set(
    deadlines.filter((d) => d.expired).map((d) => String(d.key)),
  );
  const startedIndexes = units
    .map((u, i) => i)
    .filter((i) =>
      Boolean(starts[getTimingUnitKey(units[i])] || starts[units[i].name]),
    );
  const maxStarted = startedIndexes.length ? Math.max(...startedIndexes) : -1;

  const sealedUnitKeys = new Set(expiredKeys);
  if (navMode === "forward_only" || navMode === "locked") {
    for (let i = 0; i < maxStarted; i++) {
      sealedUnitKeys.add(String(getTimingUnitKey(units[i])));
    }
  }
  if (sealedUnitKeys.size === 0) return null;

  const unitKeyByLabel = new Map();
  for (const u of units) {
    const key = String(getTimingUnitKey(u));
    unitKeyByLabel.set(key.toLowerCase(), key);
    if (u.name) unitKeyByLabel.set(String(u.name).toLowerCase(), key);
  }

  const questionSectionMap = new Map();
  for (const q of questions) {
    const qid = String(q.id ?? q._id ?? "");
    if (!qid) continue;
    const rawSec = q.section_id ?? q.sectionId ?? q.section ?? q.subject ?? "";
    const resolvedKey = unitKeyByLabel.get(String(rawSec).toLowerCase());
    if (resolvedKey) questionSectionMap.set(qid, resolvedKey);
  }

  const existingMap = new Map();
  if (Array.isArray(existingAnswers)) {
    for (const a of existingAnswers) {
      const qid = String(a?.questionId ?? a?.question_id ?? "");
      if (qid) existingMap.set(qid, normalizeAnswerSignature(a));
    }
  }
  const incomingMap = new Map();
  if (Array.isArray(incomingAnswers)) {
    for (const a of incomingAnswers) {
      const qid = String(a?.questionId ?? a?.question_id ?? "");
      if (qid) incomingMap.set(qid, normalizeAnswerSignature(a));
    }
  }

  for (const [qid, secKey] of questionSectionMap.entries()) {
    if (!sealedUnitKeys.has(secKey)) continue;
    const prevSig = existingMap.get(qid) || "";
    const nextSig = incomingMap.get(qid) || "";
    if (prevSig !== nextSig) {
      const isExpired = expiredKeys.has(secKey);
      return {
        code: isExpired ? "SECTION_EXPIRED" : "SECTION_LOCKED",
        sectionId: secKey,
        message: isExpired
          ? "Cannot modify answers in an expired section"
          : "Cannot modify answers in a locked or previous section",
      };
    }
  }
  return null;
};

// @route   PUT /api/tests/:testId/autosave
// @desc    Autosave test attempt
// @access  Private
router.put("/:testId/autosave", traceAutosave, protect, async (req, res) => {
  req.assessmentTrace?.mark("authAndMiddlewareMs");
  let client;
  let settled = false;
  const settle = async (commit) => {
    if (settled || !client) return;
    settled = true;
    let releaseError;
    try {
      await client.query(commit ? "COMMIT" : "ROLLBACK");
    } catch (error) {
      releaseError = error;
      throw error;
    } finally {
      if (releaseError) client?.release(releaseError);
      else client?.release();
    }
  };
  try {
    const {
      attemptId,
      answers,
      timeSpent,
      markedForReview,
      sectionTimers,
      currentSection,
      clientSeq,
      baseClientSeq,
      transitionSection,
    } = req.body;
    if (!attemptId) {
      return res.status(400).json({
        success: false,
        code: "ATTEMPT_ID_REQUIRED",
        message: "Attempt ID required",
      });
    }

    if (
      typeof timeSpent !== "number" ||
      !Number.isFinite(timeSpent) ||
      timeSpent < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "timeSpent (seconds, number) is required to submit a test.",
        code: "TIMESPENT_REQUIRED",
      });
    }

    const hasBase = baseClientSeq !== undefined;
    const incomingClientSeq = clientSeq == null ? null : clientSeq;
    if (
      (incomingClientSeq !== null &&
        (!isClientSeq(incomingClientSeq) || incomingClientSeq === 0)) ||
      (hasBase &&
        (!isClientSeq(baseClientSeq) ||
          incomingClientSeq === null ||
          incomingClientSeq <= baseClientSeq))
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_ANSWER_SAVE_REVISION",
        message: "Invalid answer save revision",
      });
    }

    if (
      transitionSection === true &&
      (!hasBase ||
        incomingClientSeq === null ||
        typeof currentSection !== "string" ||
        !currentSection.trim())
    ) {
      return res.status(400).json({
        success: false,
        code: "INVALID_SECTION_TRANSITION",
        message: "Section transition requires a target and answer revision",
      });
    }
    req.assessmentTrace?.mark("validationMs");
    const lookupKey = canonicalAssessmentLookup(req.params.testId, attemptId);
    const useLockedPair = Boolean(lookupKey);
    let test;
    let internalAttemptId;
    let attempt;
    let lockedRevision = null;
    if (!useLockedPair) {
      const [located, locatedTest] = await Promise.all([
        findAttemptByIdentifier(attemptId),
        findTestByIdentifier(req.params.testId, dbHelpers),
      ]);
      if (!located) {
        return res
          .status(404)
          .json({ success: false, message: "Attempt not found" });
      }
      if (
        !idsMatch(located.user_id ?? located.userId, req.user.id) &&
        req.user.role !== "admin"
      ) {
        return res
          .status(403)
          .json({ success: false, message: "Not authorized" });
      }
      if (!locatedTest) {
        return res
          .status(404)
          .json({ success: false, message: "Test not found" });
      }
      test = locatedTest;
      internalAttemptId = getInternalId(located);
    }
    // Legacy callers preserve the existing pre-lock resolver. Canonical
    // attempts use the locked revision to distinguish file-local identities
    // from global bank aliases, avoiding speculative bank queries.
    let normalizedAnswers = useLockedPair
      ? null
      : await normalizeSubmittedAnswers(answers);
    req.assessmentTrace?.mark("testAndAttemptLookupMs");
    client = await dbHelpers.pool.connect();
    req.assessmentTrace?.mark("poolWaitMs");
    await client.query("BEGIN");
    if (useLockedPair) {
      const pair = await readAssessmentPair(client, lookupKey, {
        lock: true,
        user: req.user,
      });
      attempt = pair?.attempt;
      test = pair?.test ? dbHelpers.toCamel(pair.test) : null;
      internalAttemptId = getInternalId(attempt);
      lockedRevision = pair?.revision ?? null;
    } else {
      // Retain the legacy locked read after resolving aliases outside the txn.
      const { rows } = await client.query(
        "SELECT * FROM attempts WHERE id = $1 FOR UPDATE",
        [internalAttemptId],
      );
      attempt = rows[0];
    }
    if (!attempt) {
      await settle(false);
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }
    if (
      !idsMatch(attempt.user_id ?? attempt.userId, req.user.id) &&
      req.user.role !== "admin"
    ) {
      await settle(false);
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }
    if (!idsMatch(attempt.test_id ?? attempt.testId, getInternalId(test))) {
      await settle(false);
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }
    if (isAdaptiveAttempt(attempt)) {
      await settle(false);
      return res.status(409).json({
        success: false,
        code: "ADAPTIVE_ATTEMPT",
        message: "Use the adaptive assessment session for this attempt",
      });
    }
    if (
      attempt.is_completed ||
      attempt.isCompleted ||
      attempt.is_deleted ||
      ["completed", "submitted", "abandoned", "expired", "revoked"].includes(
        String(attempt.status ?? "").toLowerCase(),
      )
    ) {
      await settle(false);
      return res
        .status(400)
        .json({ success: false, message: "Test already submitted" });
    }
    if (String(attempt.status ?? "").toLowerCase() === "paused") {
      await settle(false);
      return res.status(409).json({
        success: false,
        code: "ATTEMPT_PAUSED",
        message: "Resume this attempt before saving answers",
      });
    }
    if (
      isSourceSessionEvicted(
        getInternalId(attempt) || attemptId,
        req.user?.sessionId,
      )
    ) {
      await settle(false);
      return res.status(409).json({
        success: false,
        code: "SESSION_HANDED_OFF",
        message: "This attempt session was handed off to another device",
      });
    }

    // Authoritative timing context (pinned revision when present).
    // Fail closed: timing policy that cannot be loaded must not silently
    // accept answers.
    let ctx;
    try {
      req.assessmentTrace?.mark("rowLockMs");
      const modernSnapshot =
        Number(parseAttemptMeta(attempt).questionSnapshotCount) > 0;
      ctx = await loadAttemptTimingContext(
        test,
        attempt,
        client,
        modernSnapshot ? lockedRevision : null,
        { lightweight: modernSnapshot },
      );
      req.assessmentTrace?.mark("timingContextMs");
    } catch (ctxErr) {
      await settle(false);
      if (ctxErr.code === "REVISION_UNAVAILABLE") {
        return res.status(409).json({
          success: false,
          code: "REVISION_UNAVAILABLE",
          message: "Pinned test revision is unavailable",
        });
      }
      return res.status(503).json({
        success: false,
        code: "TIMING_VALIDATION_UNAVAILABLE",
        message: "Timing validation is unavailable; autosave was not accepted",
      });
    }
    const policy = ctx.policy;
    const meta = parseAttemptMeta(attempt);
    const startedAt = attemptStartedAtOf(attempt);
    const pausedSeconds = getAttemptPausedSeconds(attempt, meta);
    const nowDate = assessmentReceivedAt(req);

    if (isOverallExpired(policy, startedAt, { pausedSeconds, now: nowDate })) {
      await settle(false);
      return res.status(409).json({
        success: false,
        code: "TEST_EXPIRED",
        message: "Test duration has expired",
      });
    }

    let currentUnitKey = null;
    if (typeof currentSection === "string" && currentSection) {
      const decision = resolveSectionStart(policy, meta, currentSection);
      if (!decision.allowed) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: decision.reason || "NAVIGATION_RESTRICTED",
          message:
            "Section navigation is restricted by this test's timing policy",
        });
      }
      const unit =
        (policy.units || []).find(
          (u) =>
            getTimingUnitKey(u) === String(currentSection) ||
            String(u.name || "").toLowerCase() ===
              String(currentSection).toLowerCase(),
        ) || null;
      if (transitionSection === true && !unit) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "INVALID_SECTION_TRANSITION",
          message: "Unknown target section",
        });
      }
      if (
        meta.lastSectionStartedAt &&
        new Date(meta.lastSectionStartedAt) > nowDate
      ) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "SECTION_CHANGED",
          message: "Section changed while the request was pending",
        });
      }
      currentUnitKey = unit ? getTimingUnitKey(unit) : currentSection;
      const deadlinesNow = computeSectionDeadlines(
        policy,
        startedAt,
        meta.sectionStarts || {},
        nowDate,
        pausedSeconds,
      );
      const currentDeadline = deadlinesNow.find(
        (d) => d.key === currentUnitKey || d.name === currentSection,
      );
      if (currentDeadline?.expired) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: "SECTION_EXPIRED",
          message: "Section time limit exceeded",
          sectionId: currentDeadline.key,
        });
      }
    }

    // The base revision prevents a second tab from overwriting answers saved
    // after it last loaded, even when it proposes a larger next sequence.
    const receipt = getAnswerSaveReceipt(attempt);
    if (
      (hasBase && baseClientSeq !== receipt.clientSeq) ||
      (incomingClientSeq !== null && incomingClientSeq <= receipt.clientSeq)
    ) {
      await settle(false);
      return res.json({
        success: true,
        skipped: "stale_autosave",
        ...receipt,
      });
    }

    let pinnedAnswerQuestions = null;
    if (useLockedPair) {
      const effectiveTest = buildEffectiveTestFromRevision(test, ctx.revision);
      const isFileContent =
        (effectiveTest.contentSource ?? effectiveTest.content_source) ===
        "json-file";
      if (isFileContent) {
        // The immutable snapshot stores file-local IDs (including UUIDs).
        // They are not global question-bank identifiers. Submit already
        // uses these raw identities; autosave must use the same semantics.
        normalizedAnswers = Array.isArray(answers) ? answers : [];
      } else if (answersNormalizeLocally(answers)) {
        normalizedAnswers = await normalizeSubmittedAnswers(answers);
      } else {
        // Resolve all remaining aliases on the same locked transaction using
        // immutable attempt snapshots (legacy bank fallback only when no
        // snapshots exist). Never acquire a second pool connection here.
        const entries = Array.isArray(answers) ? answers : [];
        pinnedAnswerQuestions = await fetchPinnedAttemptQuestions(
          attempt,
          client,
          { gradingOnly: true },
        );
        if (pinnedAnswerQuestions.length) {
          // Identical canonical mapping to submit, including historical rows
          // whose aliases are recovered through the existing bank join.
          normalizedAnswers = await normalizeSubmittedAnswers(
            entries,
            pinnedAnswerQuestions,
          );
        } else {
          const aliasMap = await resolveAttemptEventQuestions(
            client,
            internalAttemptId,
            entries.map((entry) => entry?.questionId),
          );
          normalizedAnswers = await Promise.all(
            entries.map(async (entry) => {
              if (answersNormalizeLocally([entry])) {
                const [normalized] = await normalizeSubmittedAnswers([entry]);
                return normalized;
              }
              return {
                ...entry,
                questionId:
                  aliasMap.get(String(entry.questionId).trim()) ??
                  entry.questionId,
              };
            }),
          );
        }
      }
      req.assessmentTrace?.mark("answerIdentityMs");
    }

    if (
      !pinnedAnswerQuestions &&
      ((attempt.artifactHash ?? attempt.artifact_hash) ||
        meta.artifactSnapshot === true)
    )
      pinnedAnswerQuestions = await fetchPinnedAttemptQuestions(
        attempt,
        client,
        { gradingOnly: true },
      );
    if (
      isSectionalTiming(policy) ||
      policy?.navigationMode === "forward_only" ||
      policy?.navigationMode === "locked"
    ) {
      const pinnedQs =
        pinnedAnswerQuestions ??
        (await fetchPinnedAttemptQuestions(attempt, client, {
          gradingOnly: true,
        }));
      const qList = pinnedQs.length
        ? pinnedQs
        : ctx.revision
          ? await fetchTestQuestions(test, client, { revision: ctx.revision })
          : await fetchTestQuestions(test, client);
      const sealedViolation = findSealedSectionMutation(
        policy,
        meta,
        startedAt,
        attempt.answers,
        normalizedAnswers,
        qList,
        nowDate,
        pausedSeconds,
      );
      if (sealedViolation) {
        await settle(false);
        return res.status(409).json({
          success: false,
          code: sealedViolation.code,
          message: sealedViolation.message,
          sectionId: sealedViolation.sectionId,
        });
      }
    }
    const nowIso = new Date().toISOString();
    const nextMeta = currentUnitKey
      ? applySectionStart(
          { ...meta, attemptStartedAt: startedAt },
          policy,
          currentUnitKey,
          nowDate.toISOString(),
          { pausedSeconds },
        )
      : {
          ...meta,
          sectionStates: deriveSectionStates(
            policy,
            { ...meta, attemptStartedAt: startedAt },
            nowDate,
            { pausedSeconds },
          ),
        };

    const updated = await dbHelpers.updateById(
      "attempts",
      internalAttemptId,
      {
        answers: normalizedAnswers,
        timeSpent: Number(timeSpent || 0),
        markedForReview: Array.isArray(markedForReview) ? markedForReview : [],
        sectionTimers: sanitizeSectionTimers(sectionTimers),
        currentSection:
          typeof currentSection === "string" ? currentSection : null,
        metadata: { ...nextMeta, answerSave: { savedAt: nowIso } },
        ...(incomingClientSeq !== null
          ? { clientSeq: incomingClientSeq, client_seq: incomingClientSeq }
          : {}),
        lastActivityAt: nowIso,
        last_activity_at: nowIso,
        lastHeartbeatAt: nowIso,
        last_heartbeat_at: nowIso,
        updatedAt: nowIso,
        updated_at: nowIso,
      },
      client,
    );
    if (!updated) {
      await settle(false);
      return res.status(409).json({
        success: false,
        code: "ANSWER_SAVE_NOT_CONFIRMED",
        message: "Answer save was not confirmed",
      });
    }
    await settle(true);
    req.assessmentTrace?.mark("writeAndCommitMs");
    // Completed history is now a fresh, uncached read. Autosave changes
    // progress only; don't scan/delete its obsolete namespace on every save.

    const responseNow = new Date();
    res.json({
      success: true,
      data: (() => {
        const { artifactHash: _hash, artifact_hash: _snake, ...safe } = updated;
        return safe;
      })(),
      ...(transitionSection === true && currentUnitKey
        ? {
            transition: {
              sectionKey: currentUnitKey,
              startedAt: nextMeta.sectionStarts[currentUnitKey],
              deadlines: computeSectionDeadlines(
                policy,
                startedAt,
                nextMeta.sectionStarts,
                responseNow,
                pausedSeconds,
              ),
              sectionStates: nextMeta.sectionStates || {},
              revisionId: ctx.revision?.id ?? null,
              serverNow: responseNow.toISOString(),
            },
          }
        : {}),
      clientSeq: incomingClientSeq ?? receipt.clientSeq,
      savedAt: nowIso,
    });
  } catch (error) {
    await settle(false).catch(() => {});
    if (error?.code === "REVISION_UNAVAILABLE")
      return res.status(409).json({
        success: false,
        code: "REVISION_UNAVAILABLE",
        message: "Pinned attempt questions are unavailable",
      });
    if (isTransientDbError(error))
      return res.status(503).json({ success: false, code: "SERVICE_UNAVAILABLE",
        message: "Service temporarily unavailable. Please try again." });
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  } finally {
    await settle(false).catch(() => {});
  }
});

// @route   PUT /api/tests/:testId/submit
// @desc    Submit test answers
// @access  Private
router.put("/:testId/submit", traceSubmit, protect, async (req, res) => {
  req.assessmentTrace?.mark("authAndMiddlewareMs");
  const receivedAtMs = assessmentReceivedAt(req).getTime();
  const submittedRequestStart = performance.now();
  let lastPhaseAt = submittedRequestStart;
  const submitPhases = {};
  const markSubmitPhase = (phase) => {
    const now = performance.now();
    submitPhases[phase] = Math.round(now - lastPhaseAt);
    req.assessmentTrace?.mark(phase);
    lastPhaseAt = now;
  };
  const timeSubmitStep = async (phase, run) => {
    const began = performance.now();
    try {
      return await run();
    } finally {
      const duration = Math.round(performance.now() - began);
      submitPhases[phase] = duration;
      req.assessmentTrace?.recordDuration?.(phase, duration);
    }
  };
  try {
    const {
      answers,
      timeSpent,
      answeringTimeSeconds,
      attemptId,
      markedForReview,
      sectionTimers,
      // Client-supplied sectional flag is accepted for compatibility but
      // ignored: the resumed policy (pinned revision or live) is authoritative.
      sectionalTimerEnabled: _sectionalTimerEnabled,
      currentSection,
    } = req.body;

    // SECURITY: Require attemptId — without it, the handler creates a new
    // completed attempt with no check for existing attempts, allowing unlimited
    // duplicate submissions that pollute rank/leaderboard data.
    if (!attemptId) {
      return res.status(400).json({
        success: false,
        message:
          "attemptId is required to submit a test. Start an attempt first via POST /api/tests/:testId/start.",
        code: "ATTEMPT_ID_REQUIRED",
      });
    }

    if (
      typeof timeSpent !== "number" ||
      !Number.isFinite(timeSpent) ||
      timeSpent < 0
    ) {
      return res.status(400).json({
        success: false,
        message: "timeSpent (seconds, number) is required to submit a test.",
        code: "TIMESPENT_REQUIRED",
      });
    }

    const pairKey = canonicalAssessmentLookup(req.params.testId, attemptId);
    const pair = pairKey
      ? await timeSubmitStep("pairLookupMs", async () => {
          try {
            return await readAssessmentPair(dbHelpers.pool, pairKey, {
              user: req.user, includeAntiCheat: true,
            });
          } catch (error) {
            // Old or restricted telemetry schema must not block grading.
            // Retry only explicit optional-relation/column/privilege errors;
            // overload/transport faults keep the existing 503 behavior.
            if (!["42P01", "42703", "42501"].includes(error?.code)) throw error;
            return readAssessmentPair(dbHelpers.pool, pairKey, { user: req.user });
          }
        })
      : null;
    const [test, locatedAttempt] =
      pair?.test && pair?.attempt
        ? [dbHelpers.toCamel(pair.test), dbHelpers.toCamel(pair.attempt)]
        : await timeSubmitStep("fallbackLookupMs", () =>
            Promise.all([
              findTestByIdentifier(req.params.testId, dbHelpers),
              findAttemptByIdentifier(attemptId),
            ]),
          );

    if (!test) {
      return res.status(404).json({
        success: false,
        message: "Test not found",
      });
    }

    // Test Lifecycle state enforcement (matches POST /:testId/start):
    const qTestStatus = String(test.status || "").toLowerCase();
    const qIsAdmin = req.user?.role === "admin" || Boolean(req.user?.isAdmin);
    if (!qIsAdmin) {
      if (qTestStatus === "draft" || qTestStatus === "review") {
        return res.status(403).json({
          success: false,
          code: "TEST_NOT_AVAILABLE",
          message:
            "This test is currently in draft or under review and cannot be accessed.",
        });
      }
      if (
        qTestStatus === "archived" ||
        test.is_active === false ||
        test.isActive === false
      ) {
        return res.status(404).json({
          success: false,
          code: "TEST_UNAVAILABLE",
          message: "This test is no longer available.",
        });
      }
    }

    const entitlement = EntitlementService.getTestEntitlement(req.user, test);
    if (!entitlement.canAttempt) {
      return res.status(403).json({
        success: false,
        code: entitlement.reason || "PRO_REQUIRED",
        requiresPro: entitlement.requiresPro,
        message: entitlement.message || "Pro Pass required for this test",
      });
    }

    // Resolve the attempt first: timing and marking come from the pinned
    // published revision when present, never silently from live config.
    const resolved = validateOwnedTestAttempt(locatedAttempt, req.user, test);
    if (!resolved.attempt) {
      return res.status(resolved.status).json({
        success: false,
        message: resolved.message,
      });
    }
    const attemptRow = resolved.attempt;
    if (
      isSourceSessionEvicted(
        getInternalId(attemptRow) || attemptId,
        req.user?.sessionId,
      )
    ) {
      return res.status(409).json({
        success: false,
        code: "SESSION_HANDED_OFF",
        message: "This attempt session was handed off to another device",
      });
    }
    if (isCommittedStandardAttempt(attemptRow)) {
      return res.json({
        success: true,
        data: {
          attemptId: getPublicResponseId(
            dbHelpers,
            "attempts",
            attemptRow,
            attemptId,
          ),
          status: "already_submitted",
        },
      });
    }
    if (!isResumableStandardAttempt(attemptRow)) {
      return res.status(409).json({
        success: false,
        code: "ATTEMPT_CLOSED",
        message: "This attempt is closed. Start a new attempt.",
      });
    }
    if (
      String(attemptRow.status ?? "")
        .trim()
        .toLowerCase() === "paused"
    ) {
      return res.status(409).json({
        success: false,
        code: "ATTEMPT_PAUSED",
        message: "Resume this attempt before submitting",
      });
    }
    const attemptMeta = parseAttemptMeta(attemptRow);
    const attemptStartedAt = attemptStartedAtOf(attemptRow);
    const pausedSeconds = getAttemptPausedSeconds(attemptRow, attemptMeta);

    const attemptInternalId = getInternalId(attemptRow);
    const hasPinnedSnapshot = Number(attemptMeta.questionSnapshotCount) > 0;
    const joinedAntiCheat = pair?.anti_cheat;
    const antiCheatPromise = joinedAntiCheat &&
        Number.isFinite(Number(joinedAntiCheat.tabSwitches)) &&
        Number.isFinite(Number(joinedAntiCheat.windowBlurs))
      ? Promise.resolve({
          tabSwitches: Number(joinedAntiCheat.tabSwitches),
          windowBlurs: Number(joinedAntiCheat.windowBlurs),
          flagged: Number(joinedAntiCheat.tabSwitches) + Number(joinedAntiCheat.windowBlurs) > 10,
        })
      : attemptInternalId
      ? timeSubmitStep("antiCheatReadMs", () =>
          dbHelpers.pool.query(
            `SELECT event_type, COUNT(*) as count
             FROM attempt_events
             WHERE attempt_id = $1 AND event_type IN ('tab_switch', 'window_blur', 'visibility_hidden')
             GROUP BY event_type`,
            [attemptInternalId],
          ),
        )
          .then(({ rows: events = [] }) => {
            const tabSwitches = events
              .filter(
                (e) =>
                  e.event_type === "tab_switch" ||
                  e.event_type === "visibility_hidden",
              )
              .reduce((sum, e) => sum + Number(e.count || 0), 0);
            const windowBlurs = events
              .filter((e) => e.event_type === "window_blur")
              .reduce((sum, e) => sum + Number(e.count || 0), 0);
            return {
              tabSwitches,
              windowBlurs,
              flagged: tabSwitches + windowBlurs > 10,
            };
          })
          .catch((acErr) => {
            logger.error(`Anti-cheat check error: ${acErr.message}`);
            return { tabSwitches: 0, windowBlurs: 0, flagged: false };
          })
      : Promise.resolve({ tabSwitches: 0, windowBlurs: 0, flagged: false });

    const frozenPromise = timeSubmitStep("gradingSnapshotReadMs", () =>
      fetchPinnedAttemptQuestions(resolved.attempt, dbHelpers.pool, {
        gradingOnly: hasPinnedSnapshot,
      }),
    );

    const [timingOutcome, frozenOutcome] = await Promise.allSettled([
      timeSubmitStep("timingContextReadMs", () =>
        loadAttemptTimingContext(
          test,
          attemptRow,
          dbHelpers.pool,
          hasPinnedSnapshot ? pair?.revision : null,
          { lightweight: hasPinnedSnapshot },
        ),
      ),
      frozenPromise,
    ]);

    if (timingOutcome.status === "rejected") {
      const timingCtxErr = timingOutcome.reason;
      if (timingCtxErr?.code === "REVISION_UNAVAILABLE") {
        return res.status(409).json({
          success: false,
          code: "REVISION_UNAVAILABLE",
          message: "Pinned test revision is unavailable",
        });
      }
      return res.status(503).json({
        success: false,
        code: "TIMING_VALIDATION_UNAVAILABLE",
        message:
          "Timing validation is unavailable; submission was not accepted",
      });
    }
    const timingCtx = timingOutcome.value;
    const timingPolicy = timingCtx.policy;
    const scoringTest = buildEffectiveTestFromRevision(
      test,
      timingCtx.revision,
    );
    const tolerance = 30; // 30 second tolerance for network latency
    const testDurationSeconds =
      timingPolicy.durationSeconds || (test.duration || 60) * 60;

    if (
      timingPolicy.mode !== "untimed" &&
      attemptStartedAt &&
      isOverallExpired(timingPolicy, attemptStartedAt, {
        pausedSeconds,
        toleranceSeconds: tolerance,
        now: new Date(receivedAtMs),
      })
    ) {
      return res.status(409).json({
        success: false,
        code: "TEST_EXPIRED",
        message: "Test duration has expired",
      });
    }

    if (timeSpent > testDurationSeconds + tolerance) {
      return res.status(400).json({
        success: false,
        message: `Time spent (${timeSpent}s) exceeds test duration (${testDurationSeconds}s)`,
      });
    }

    const clampedTimeSpent = Math.min(
      timeSpent,
      testDurationSeconds + tolerance,
    );

    // Sectional validation is fail-closed: when a sectional policy is in
    // force, timing that cannot be verified rejects with 503 instead of
    // silently accepting unverified answers.
    let timingSource = "none";
    if (isSectionalTiming(timingPolicy)) {
      const serverStarts = attemptMeta.sectionStarts;
      const hasServerStarts =
        serverStarts && Object.keys(serverStarts).length > 0;
      if (!hasServerStarts) {
        return res.status(409).json({
          success: false,
          code: "SECTION_NOT_STARTED",
          message: "Server section timing state required",
        });
      }
      try {
        const violation = validateServerSectionTimers(
          timingPolicy,
          serverStarts,
          SECTION_TIME_TOLERANCE,
          new Date(receivedAtMs),
          pausedSeconds,
        );
        if (violation) {
          logger.warn(
            `[test-submit] Server section time limit exceeded: testId=${req.params.testId} section=${violation.sectionId} elapsed=${violation.elapsed}s allowed=${violation.allowed}s`,
          );
          return res.status(400).json({
            success: false,
            code: "SECTION_EXPIRED",
            message: "Section time limit exceeded",
            sectionId: violation.sectionId,
          });
        }
        timingSource = "server";
      } catch (timingValidationErr) {
        logger.warn(
          "[test-submit] Section timing validation failed:",
          timingValidationErr?.message,
        );
        return res.status(503).json({
          success: false,
          code: "TIMING_VALIDATION_UNAVAILABLE",
          message: "Section timing validation is unavailable",
        });
      }
    }

    markSubmitPhase("attemptAndTimingMs");
    if (frozenOutcome.status === "rejected") {
      throw frozenOutcome.reason;
    }
    const frozen = frozenOutcome.value;
    const questions = frozen.length
      ? frozen
      : timingCtx.revision
        ? await fetchTestQuestions(scoringTest, dbHelpers.pool, {
            revision: timingCtx.revision,
          })
        : await fetchTestQuestions(test);
    const jsonContent =
      (scoringTest.contentSource ?? scoringTest.content_source) === "json-file";
    const submittedAnswers = jsonContent
      ? Array.isArray(answers)
        ? answers
        : []
      : await normalizeSubmittedAnswers(answers, questions);

    if (
      isSectionalTiming(timingPolicy) ||
      timingPolicy?.navigationMode === "forward_only" ||
      timingPolicy?.navigationMode === "locked"
    ) {
      const sealedViolation = findSealedSectionMutation(
        timingPolicy,
        attemptMeta,
        attemptStartedAtOf(resolved.attempt),
        resolved.attempt.answers,
        submittedAnswers,
        questions,
        new Date(receivedAtMs),
        pausedSeconds,
      );
      if (sealedViolation) {
        return res.status(409).json({
          success: false,
          code: sealedViolation.code,
          message: sealedViolation.message,
          sectionId: sealedViolation.sectionId,
        });
      }
    }

    markSubmitPhase("questionsAndAnswersMs");
    let correct = 0;
    let wrong = 0;
    let unattempted = 0;

    const totalQuestions =
      questions.length ||
      Number(
        scoringTest.totalQuestions ??
          scoringTest.total_questions ??
          test.totalQuestions ??
          test.total_questions ??
          0,
      );

    // In SSC and standard test prep: default is 2 marks per question, negative mark is 0.5 per question (0.25 of marksPerQuestion)
    const testMarksPerQ = Number(
      scoringTest.marksPerQuestion ??
        scoringTest.positiveMarks ??
        scoringTest.positive_marks ??
        scoringTest.marks_per_question ??
        0,
    );
    const marksPerQuestion =
      testMarksPerQ > 0
        ? testMarksPerQ
        : Number(scoringTest.totalMarks ?? scoringTest.total_marks) > 0 &&
            totalQuestions > 0
          ? Number(scoringTest.totalMarks ?? scoringTest.total_marks) /
            totalQuestions
          : 2;
    const totalMarks =
      questions.length > 0
        ? questions.reduce(
            (sum, question) =>
              sum +
              resolveQuestionMarks(question, { marksPerQuestion }).positive,
            0,
          )
        : Number(
            scoringTest.totalMarks ??
              scoringTest.total_marks ??
              totalQuestions * marksPerQuestion,
          );

    const testNeg = resolveNegativeMarking(scoringTest, undefined);

    let calculatedTotalScore = 0;

    // Pre-index submitted answers in O(N) instead of scanning twice per question (O(N^2)).
    const answerByQuestionId = new Map();
    const answerByQuestionIndex = new Map();
    for (const entry of submittedAnswers) {
      if (!entry || typeof entry !== "object") continue;
      if (entry.questionId !== undefined && entry.questionId !== null) {
        const key = String(entry.questionId).trim();
        if (!answerByQuestionId.has(key)) {
          answerByQuestionId.set(key, entry);
        }
        const lowerKey = key.toLowerCase();
        if (!answerByQuestionId.has(lowerKey)) {
          answerByQuestionId.set(lowerKey, entry);
        }
      } else if (entry.questionIndex !== undefined) {
        const idxKey = Number(entry.questionIndex);
        if (!answerByQuestionIndex.has(idxKey)) {
          answerByQuestionIndex.set(idxKey, entry);
        }
      }
    }

    questions.forEach((question, idx) => {
      const qId = getQuestionId(question);
      let answer;
      if (qId !== undefined && qId !== null) {
        const qIdKey = String(qId).trim();
        answer =
          answerByQuestionId.get(qIdKey) ??
          answerByQuestionId.get(qIdKey.toLowerCase());
      }
      if (!answer) {
        answer = answerByQuestionIndex.get(idx);
      }
      let selectedOption = answer?.selectedOption;
      let selectedOptionIds = answer?.selectedOptionIds;
      const correctOption = getCorrectOption(question);
      let correctOptionIds;
      if (getQuestionResponseType(question) === "choice") {
        const optionIds = getQuestionOptionIds(question);
        selectedOption = normalizeOptionIndex(selectedOption);
        if (Array.isArray(answer?.selectedOptionIds)) {
          if (optionIds.length > 0) {
            const matchedIds = answer.selectedOptionIds.filter(
              (id) => typeof id === "string" && optionIds.indexOf(id) >= 0,
            );
            selectedOptionIds = matchedIds;
            selectedOption =
              matchedIds.length > 0
                ? matchedIds.map((id) => optionIds.indexOf(id))
                : null;
          } else {
            selectedOptionIds = answer.selectedOptionIds;
          }
        } else if (typeof answer?.selectedOptionId === "string") {
          if (optionIds.length > 0) {
            const position = optionIds.indexOf(answer.selectedOptionId);
            if (position >= 0) {
              selectedOptionIds = [answer.selectedOptionId];
              selectedOption = position;
            } else {
              selectedOptionIds = [];
              selectedOption = null;
            }
          } else {
            selectedOptionIds = [answer.selectedOptionId];
          }
        }
        correctOptionIds = getQuestionCorrectOptionIds(question);
      }

      const { positive, negative } = resolveQuestionMarks(question, {
        marksPerQuestion,
        negativeMarking: testNeg,
      });

      const scored = scoreQuestionAnswer({
        question,
        selectedOption,
        correctOption,
        selectedOptionIds,
        correctOptionIds,
        positive,
        negative,
      });

      if (answer) {
        answer.selectedOption = selectedOption ?? null;
        answer.isCorrect = scored.isCorrect;
        answer.isWrong = scored.isWrong;
        answer.isUnattempted = Boolean(scored.unattempted);
        answer.marksObtained = scored.delta;
        const rawQTime =
          answer.timeSpent ??
          answer.timeTaken ??
          answer.time_spent ??
          answer.time_taken;
        if (
          rawQTime !== undefined &&
          rawQTime !== null &&
          rawQTime !== "" &&
          typeof rawQTime !== "boolean" &&
          Number.isFinite(Number(rawQTime)) &&
          Number(rawQTime) >= 0
        ) {
          answer.timeSpent = Math.floor(Number(rawQTime));
        }
      }
      correct += scored.correct;
      wrong += scored.wrong;
      unattempted += scored.unattempted;
      calculatedTotalScore += scored.delta;
    });

    const score = Number(calculatedTotalScore.toFixed(2));
    const accuracy =
      correct + wrong > 0 ? (correct / (correct + wrong)) * 100 : 0;

    const resolvedRevisionId =
      timingCtx.revision?.id ?? getAttemptRevisionId(attemptRow) ?? null;
    const attemptData = {
      userId: req.user.id,
      testId: test._id || test.id,
      testTitle: scoringTest.title || test.title || null,
      seriesId:
        scoringTest.seriesId ||
        scoringTest.series_id ||
        test.seriesId ||
        test.series_id,
      totalQuestions,
      score: score, // Preserves negative scores (e.g. -3.0 when 6 questions attempted and all wrong)
      totalMarks,
      correct,
      wrong,
      unattempted,
      accuracy: Number(accuracy.toFixed(1)),
      timeSpent: Number(clampedTimeSpent ?? 0),
      answers: submittedAnswers,
      markedForReview: Array.isArray(markedForReview) ? markedForReview : [],
      sectionTimers: sanitizeSectionTimers(sectionTimers),
      currentSection:
        typeof currentSection === "string" ? currentSection : null,
      ...(resolvedRevisionId
        ? {
            testRevisionId: resolvedRevisionId,
            test_revision_id: resolvedRevisionId,
          }
        : {}),
      metadata: {
        ...attemptMeta,
        testRevisionId: resolvedRevisionId,
        testRevisionVersion:
          timingCtx.revision?.version_number ??
          attemptMeta.testRevisionVersion ??
          null,
        timingValidation: { source: timingSource, mode: timingPolicy.mode },
        sectionStates: deriveSectionStates(
          timingPolicy,
          { ...attemptMeta, attemptStartedAt },
          new Date(),
          { completed: true, pausedSeconds },
        ),
      },
      status: "completed",
      isCompleted: true,
      submittedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const antiCheat = await antiCheatPromise;
    if (antiCheat.flagged) {
      attemptData.flagged = true;
      attemptData.flag_reason = `Anti-cheat: ${antiCheat.tabSwitches} tab switches, ${antiCheat.windowBlurs} window blurs`;
    }

    markSubmitPhase("gradingMs");
    let result;
    let existingAttempt;
    let client;
    try {
      client = await dbHelpers.pool.connect();
      markSubmitPhase("poolWaitMs");
      await timeSubmitStep("beginAndIdentityMs", () => client.query("BEGIN"));
      // patchPoolConnect() automatically applies identity GUCs on BEGIN.

      if (attemptId) {
        let attemptQuery = "SELECT * FROM attempts WHERE public_id = $1";
        const numericId = parseInt(attemptId, 10);
        const params = [String(attemptId)];
        if (
          !isNaN(numericId) &&
          String(numericId) === String(attemptId).trim()
        ) {
          attemptQuery = "SELECT * FROM attempts WHERE id = $1";
          params[0] = numericId;
        } else if (
          String(attemptId).includes("-") &&
          String(attemptId).length === 36
        ) {
          attemptQuery =
            "SELECT * FROM attempts WHERE public_id_uuid = $1::uuid OR public_id = $1";
        }
        attemptQuery += " FOR UPDATE";
        const { rows: attemptRows } = await timeSubmitStep(
          "attemptLockMs",
          () => client.query(attemptQuery, params),
        );
        existingAttempt = attemptRows[0];
        if (!existingAttempt) {
          await client?.query("ROLLBACK");
          return res.status(404).json({
            success: false,
            message: "Attempt not found",
          });
        }
        if (
          !idsMatch(
            existingAttempt.user_id || existingAttempt.userId,
            req.user.id,
          ) &&
          req.user.role !== "admin"
        ) {
          await client?.query("ROLLBACK");
          return res.status(403).json({
            success: false,
            message: "Not authorized to submit this attempt",
          });
        }
        if (
          !idsMatch(
            existingAttempt.test_id || existingAttempt.testId,
            test._id || test.id,
          )
        ) {
          await client?.query("ROLLBACK");
          return res.status(400).json({
            success: false,
            message: "Attempt does not belong to this test",
          });
        }
        if (isCommittedStandardAttempt(existingAttempt)) {
          await client.query("ROLLBACK");
          return res.json({
            success: true,
            message: "This attempt has already been submitted",
            data: {
              attemptId: getPublicResponseId(
                dbHelpers,
                "attempts",
                existingAttempt,
                attemptId,
              ),
              status: "already_submitted",
            },
          });
        }
        if (!isResumableStandardAttempt(existingAttempt)) {
          await client.query("ROLLBACK");
          return res.status(409).json({
            success: false,
            code: "ATTEMPT_CLOSED",
            message: "This attempt is closed. Start a new attempt.",
          });
        }
        if (
          String(existingAttempt.status ?? "")
            .trim()
            .toLowerCase() === "paused"
        ) {
          await client.query("ROLLBACK");
          return res.status(409).json({
            success: false,
            code: "ATTEMPT_PAUSED",
            message: "Resume this attempt before submitting",
          });
        }
        if (
          isSourceSessionEvicted(
            getInternalId(existingAttempt) || attemptId,
            req.user?.sessionId,
          )
        ) {
          await client.query("ROLLBACK");
          return res.status(409).json({
            success: false,
            code: "SESSION_HANDED_OFF",
            message: "This attempt session was handed off to another device",
          });
        }
        // Autosave/section transition might have committed while submit was grading.
        // Recheck sealed answers against the locked row, and preserve its latest metadata.
        const lockedMeta = parseAttemptMeta(existingAttempt);
        if (
          isSectionalTiming(timingPolicy) ||
          ["forward_only", "locked"].includes(timingPolicy?.navigationMode)
        ) {
          const sealed = findSealedSectionMutation(
            timingPolicy,
            lockedMeta,
            attemptStartedAtOf(existingAttempt),
            existingAttempt.answers,
            submittedAnswers,
            questions,
            new Date(receivedAtMs),
            getAttemptPausedSeconds(existingAttempt, lockedMeta),
          );
          if (sealed) {
            await client.query("ROLLBACK");
            return res.status(409).json({
              success: false,
              code: sealed.code,
              message: sealed.message,
              sectionId: sealed.sectionId,
            });
          }
        }
        attemptData.metadata = {
          ...lockedMeta,
          testRevisionId: attemptData.metadata.testRevisionId,
          testRevisionVersion: attemptData.metadata.testRevisionVersion,
          timingValidation: attemptData.metadata.timingValidation,
          sectionStates: deriveSectionStates(
            timingPolicy,
            {
              ...lockedMeta,
              attemptStartedAt: attemptStartedAtOf(existingAttempt),
            },
            new Date(receivedAtMs),
            {
              completed: true,
              pausedSeconds: getAttemptPausedSeconds(
                existingAttempt,
                lockedMeta,
              ),
            },
          ),
        };
        const existingSectionTimers =
          existingAttempt.section_timers || existingAttempt.sectionTimers || {};

        // VULN-CLIENT-04: Enforce authoritative server-side duration to prevent client time manipulation
        const attemptStartTime =
          existingAttempt.started_at ||
          existingAttempt.start_time ||
          existingAttempt.created_at ||
          existingAttempt.createdAt;
        let authoritativeTimeSpent = clampedTimeSpent;
        if (attemptStartTime) {
          const serverWallClockSeconds = Math.max(
            0,
            Math.floor(
              (receivedAtMs - new Date(attemptStartTime).getTime()) / 1000,
            ),
          );
          const pausedSeconds = getAttemptPausedSeconds(existingAttempt);
          const serverNetSeconds = Math.max(
            0,
            serverWallClockSeconds - pausedSeconds,
          );
          authoritativeTimeSpent = Math.min(
            testDurationSeconds + tolerance,
            Math.max(clampedTimeSpent, serverNetSeconds),
          );
        }

        // Use the saved attempt duration in the submit receipt and linked
        // results row too. Don't count the server's grading/transaction time.
        attemptData.timeSpent = Number(
          authoritativeTimeSpent ?? clampedTimeSpent ?? 0,
        );
        // Client-reported, display-only. Ranking, deadlines and analytics
        // continue using the authoritative timeSpent above.
        attemptData.metadata.answeringTimeSeconds =
          Number.isSafeInteger(answeringTimeSeconds) &&
          answeringTimeSeconds >= 0 &&
          answeringTimeSeconds <= attemptData.timeSpent
            ? answeringTimeSeconds
            : null;
        // Anti-cheat summary was already fetched concurrently outside the lock,
        // avoiding 3 extra SAVEPOINT/SELECT/RELEASE round-trips inside BEGIN.
        result = await timeSubmitStep("attemptUpdateMs", () =>
          dbHelpers.updateById(
            "attempts",
            existingAttempt.id,
            {
              ...attemptData,
              sectionTimers:
                Object.keys(attemptData.sectionTimers).length > 0
                  ? attemptData.sectionTimers
                  : existingSectionTimers,
            },
            client,
          ),
        );
      } else {
        result = await dbHelpers.insertOne("attempts", attemptData, client);
      }

      const targetAttemptId = result?.id || existingAttempt?.id;
      if (targetAttemptId && !areAttemptQuestionsPinned(frozen)) {
        await persistAttemptSnapshot(
          client,
          targetAttemptId,
          questions,
          scoringTest,
          timingCtx.revision,
        );
      }

      // Persist to results table for analytics, public leaderboards, and
      // streak tracking — inside the same txn/client so a crash between
      // COMMIT and a post-commit write can never leave an attempt without
      // its results row. Savepoint-guarded: results has no UNIQUE on
      // attempt_id (plain idx only), so this keeps the idempotent
      // SELECT-then-UPDATE/INSERT shape; a results failure warns instead of
      // failing the submit.
      try {
        await timeSubmitStep("resultsSavepointMs", () =>
          client.query("SAVEPOINT results_persist"),
        );
        const resolvedAttemptDbId = targetAttemptId;
        const percentageScore =
          attemptData.totalMarks > 0
            ? Number(
                ((attemptData.score / attemptData.totalMarks) * 100).toFixed(2),
              )
            : 0;

        if (resolvedAttemptDbId) {
          // The attempt row lock serializes submits for this ID. Keep the
          // update-or-insert behavior (no UNIQUE on results.attempt_id) in one
          // round trip, including updating every legacy matching result.
          await timeSubmitStep("resultsWriteMs", () =>
            client.query(
              `WITH existing AS (
               UPDATE results
               SET score = $5, total_marks = $6, percentage = $7,
                   time_taken = $8, submitted_at = NOW()
               WHERE attempt_id = $1
               RETURNING id
             )
             INSERT INTO results (
               attempt_id, user_id, test_id, series_id, score, total_marks,
               percentage, time_taken, submitted_at, created_at
             )
             SELECT $1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW()
             WHERE NOT EXISTS (SELECT 1 FROM existing)`,
              [
                resolvedAttemptDbId,
                req.user.id,
                test._id || test.id,
                test.seriesId || test.series_id || null,
                attemptData.score,
                attemptData.totalMarks,
                percentageScore,
                attemptData.timeSpent,
              ],
            ),
          );
        }
        // COMMIT releases this savepoint; no additional network round trip
        // is needed on the successful path.
      } catch (resErr) {
        try {
          await client.query("ROLLBACK TO SAVEPOINT results_persist");
        } catch {
          // rollback best-effort; the warn below is what matters
        }
        logger.warn(
          "[tests.submit] Failed to persist to results table:",
          resErr.message,
        );
      }

      await timeSubmitStep("commitMs", () => client.query("COMMIT"));
    } catch (err) {
      await client?.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client?.release();
    }

    markSubmitPhase("writeAndCommitMs");

    const resolvedAttemptInternalId =
      result?._id || result?.id || attemptId || null;
    const submitEventPayload = {
      source: "tests",
      userId: req.user.id,
      testId: test._id || test.id,
      attemptId: resolvedAttemptInternalId,
      score: attemptData.score,
      totalMarks: attemptData.totalMarks,
    };

    // The user just completed a test — drop the cached /api/auth/me (which
    // carries attemptedTests/attemptedTestIds used by TestCard to render the
    // "Result" CTA instead of "Start Now"). The frontend calls refreshUser()
    // right after submit; without this it would serve the stale 120s cache.
    invalidateResponseCache("auth-me").catch(() => {});
    Promise.allSettled([
      invalidateResponseCache("smart-revision-due"),
      invalidateResponseCache("test-result"),
      invalidateResponseCache("test-result-attempt"),
      invalidateResponseCache("user-attempts"),
      invalidateResponseCache("user-enrolled-series"),
      invalidateResponseCache("user-incomplete-attempts"),
      invalidateResponseCache("intelligence-top-performers"),
      invalidateResponseCache("intelligence-weak-topics"),
      invalidateResponseCache("intelligence-recommendations"),
      invalidateResponseCache("intelligence-streak"),
      invalidateResponseCache("admin-analytics-cohort"),
      invalidateResponseCache("admin-analytics-engagement"),
    ]).catch(() => {});

    // Dispatch post-commit side effects without holding the HTTP response open
    // on remote Redis/BullMQ RTT or synchronous fallback recomputations.
    void (async () => {
      await publishEvent("test_submitted", submitEventPayload);
      if (!isQueueEnabled()) {
        try {
          const seriesSlug =
            test.seriesSlug || test.series_slug || "ssc-cgl-2026";
          const actionUrl = `/${seriesSlug}/tests/${test._id || test.id}/result${resolvedAttemptInternalId ? `?attemptId=${resolvedAttemptInternalId}` : ""}`;
          await Promise.allSettled([
            analyticsService.processTestSubmissionAnalytics({
              userId: req.user.id,
              testId: test._id || test.id,
              attemptId: resolvedAttemptInternalId,
            }),
            leaderboardService.recalculateLeaderboards({
              testId: test._id || test.id,
            }),
            recommendationService.refreshRecommendationsFromEvent({
              userId: req.user.id,
              testId: test._id || test.id,
            }),
            notificationService.dispatchNotification(req.user.id, {
              title: "Test result available",
              message: `Your result for ${test.title || "test"} is now available.`,
              type: "result_declared",
              actionUrl,
              metadata: {
                testId: test._id || test.id,
                attemptId: resolvedAttemptInternalId,
                seriesSlug,
                link: actionUrl,
                testTitle: test.title,
              },
            }),
          ]);
        } catch (backgroundError) {
          logger.warn(
            "[tests.submit] Background post-submit processing failed:",
            backgroundError.message,
          );
        }
      }
    })();

    markSubmitPhase("postCommitDispatchMs");
    const submitHandlerMs = Math.round(
      performance.now() - submittedRequestStart,
    );
    if (submitHandlerMs >= 1000) {
      logger.info(
        { submitHandlerMs, ...submitPhases },
        "[tests.submit] Slow submit phases",
      );
    }

    res.json({
      success: true,
      data: {
        attemptId: getPublicResponseId(
          dbHelpers,
          "attempts",
          result,
          attemptId || result?._id || result?.id || null,
        ),
        ...(req.body?.receiptOnly === true
          ? {
              userId: attemptData.userId,
              testId: attemptData.testId,
              testTitle: attemptData.testTitle,
              status: attemptData.status,
              isCompleted: attemptData.isCompleted,
              score: attemptData.score,
              totalMarks: attemptData.totalMarks,
              totalQuestions: attemptData.totalQuestions,
              correct: attemptData.correct,
              wrong: attemptData.wrong,
              unattempted: attemptData.unattempted,
              accuracy: attemptData.accuracy,
              timeSpent: attemptData.timeSpent,
              answeringTimeSeconds:
                attemptData.metadata?.answeringTimeSeconds ?? null,
              submittedAt: attemptData.submittedAt,
            }
          : attemptData),
        rank: null,
        antiCheat,
      },
    });
  } catch (error) {
    if (res.headersSent) {
      logger.error("[test-submit error after headers sent]:", error);
      return;
    }
    if (isTransientDbError(error))
      return res.status(503).json({
        success: false,
        code: "SERVICE_UNAVAILABLE",
        message: "Service temporarily unavailable. Please try again.",
      });
    if (error?.code === "REVISION_UNAVAILABLE")
      return res.status(409).json({
        success: false,
        code: "REVISION_UNAVAILABLE",
        message: "Pinned attempt questions are unavailable",
      });
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/tests/:testId/result/:attemptId
// @desc    Get test result by attempt ID
router.get(
  "/:testId/result/:attemptId",
  assessmentTrace("result"),
  protect,
  // Nested namespace invalidates with the existing test-result-attempt prefix,
  // but never reuses older payloads produced before adaptive result isolation.
  responseCache("test-result-attempt:standard-v2", 300),
  async (req, res) => {
    try {
      req.assessmentTrace?.mark("authAndMiddlewareMs");
      const pairKey = canonicalAssessmentLookup(
        req.params.testId,
        req.params.attemptId,
      );
      const pair = pairKey
        ? await readAssessmentPair(dbHelpers.pool, pairKey, { user: req.user })
        : null;
      const attempt = pair?.attempt
        ? dbHelpers.toCamel(pair.attempt)
        : await findAttemptByIdentifier(req.params.attemptId);

      if (!attempt) {
        return res.status(404).json({
          success: false,
          message: "Attempt not found",
        });
      }

      if (!idsMatch(attempt.userId, req.user.id) && req.user.role !== "admin") {
        return res.status(403).json({
          success: false,
          message: "Not authorized to view this attempt",
        });
      }

      // Adaptive sessions can finish without a full standard assessment.
      // Never fall back to today's complete question bank for such an attempt.
      if (isAdaptiveAttempt(attempt)) {
        return res.status(409).json({
          success: false,
          code: "ADAPTIVE_ATTEMPT",
          message: "Use adaptive assessment history for this attempt",
        });
      }

      const status = String(attempt.status ?? "").toLowerCase();
      const completed =
        ["completed", "submitted"].includes(status) ||
        ((attempt.isCompleted ?? attempt.is_completed) === true &&
          !["abandoned", "in_progress"].includes(status));
      if (!completed && req.user.role !== "admin") {
        return res.status(403).json({
          success: false,
          message: "Complete this attempt before viewing its results",
        });
      }

      // Resolve the test from URL param (could be numeric ID, _id, or slug)
      const testFromUrl = pair?.test
        ? dbHelpers.toCamel(pair.test)
        : await findTestByIdentifier(req.params.testId, dbHelpers);

      // Compare attempt's testId with the resolved test's ID
      // The attempt.testId is numeric, so we need to compare with test.id or test._id
      const resolvedTestId = testFromUrl
        ? testFromUrl.id || testFromUrl._id
        : req.params.testId;

      if (
        !idsMatch(attempt.testId, resolvedTestId) &&
        !idsMatch(attempt.testId, req.params.testId)
      ) {
        // Also try direct comparison in case testFromUrl is null but IDs match directly
        return res.status(400).json({
          success: false,
          message: "Attempt does not belong to this test",
        });
      }

      const test =
        testFromUrl || (await findTestByIdentifier(attempt.testId, dbHelpers));

      req.assessmentTrace?.mark("attemptAndTestLookupMs");
      // Community aggregation depends only on the validated test ID, not
      // on snapshot delivery. Start it alongside immutable snapshot reads.
      const communityStatsPromise = fetchTestCommunityQuestionStats(
        resolvedTestId || test._id || test.id || req.params.testId,
      );
      // Observe an early rejection if a different prerequisite fails.
      void communityStatsPromise.catch(() => {});
      const revisionId = getAttemptRevisionId(attempt);
      // For modern attempts, the persisted snapshot count tells us the
      // revision's placements are not needed. Load independent immutable
      // metadata and question rows together, retaining the legacy fallback.
      const expectsPinned =
        Number(parseAttemptMeta(attempt).questionSnapshotCount) > 0;
      let snapshotQuestions;
      let resultRevision = null;
      if (revisionId && expectsPinned) {
        [snapshotQuestions, resultRevision] = await Promise.all([
          fetchPinnedAttemptQuestions(attempt),
          pair?.revision?.id &&
          String(pair.revision.id) === String(revisionId) &&
          pair.revision.snapshot
            ? Promise.resolve(pair.revision)
            : getTestRevisionById(dbHelpers.pool, revisionId, {
                includePlacements: false,
              }),
        ]);
        if (!snapshotQuestions.length) {
          resultRevision = await getTestRevisionById(
            dbHelpers.pool,
            revisionId,
          );
        }
      } else {
        snapshotQuestions = await fetchPinnedAttemptQuestions(attempt);
        if (revisionId) {
          resultRevision = await getTestRevisionById(
            dbHelpers.pool,
            revisionId,
            {
              includePlacements: snapshotQuestions.length === 0,
            },
          );
        }
      }
      req.assessmentTrace?.mark("snapshotAndRevisionReadMs");
      const effectiveResultTest = buildEffectiveTestFromRevision(
        test,
        resultRevision,
      );
      const isAdmin = req.user?.role === "admin";

      // Ranking, community stats and series resolution do not depend on image
      // URL refresh. Keep the exact snapshot and ownership checks, but remove
      // this artificial sequential wait from the result critical path.
      const [questions, rankData, communityStats, series] = await Promise.all([
        snapshotQuestions.length > 0
          ? refreshPinnedQuestionImages(snapshotQuestions)
          : resultRevision
            ? fetchTestQuestions(effectiveResultTest, dbHelpers.pool, {
                revision: resultRevision,
              })
            : fetchTestQuestions(test),
        getRankAndPercentile(
          resolvedTestId || test._id || test.id || req.params.testId,
          attempt,
          effectiveResultTest,
          req.user?.category ?? null,
        ),
        communityStatsPromise,
        findSeriesByIdentifier(
          effectiveResultTest.seriesId ||
            effectiveResultTest.series_id ||
            test.seriesId ||
            test.series_id,
        ),
      ]);
      req.assessmentTrace?.mark("imageRankCommunityAndSeriesMs");
      const result = buildResultPayload(
        effectiveResultTest,
        attempt,
        questions,
        req.params.testId,
        rankData,
        communityStats,
      );
      result.questionsPinned = areAttemptQuestionsPinned(snapshotQuestions);
      result.isCompleted = isCommittedStandardAttempt(attempt);
      result.seriesId = getPublicResponseId(
        dbHelpers,
        "testSeries",
        series,
        result.seriesId,
      );

      applyActiveLiveContestLock(result, effectiveResultTest, isAdmin);

      req.assessmentTrace?.mark("payloadBuildMs");
      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      if (error?.code === "REVISION_UNAVAILABLE")
        return res.status(409).json({
          success: false,
          code: "REVISION_UNAVAILABLE",
          message: "Pinned attempt questions are unavailable",
        });
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/tests/:testId/result
// @desc    Get latest test result for current user
router.get(
  "/:testId/result",
  protect,
  responseCache("test-result:standard-v2", 300),
  async (req, res) => {
    try {
      // Resolve the test from URL param (could be numeric ID, _id, or slug)
      const test = await findTestByIdentifier(req.params.testId, dbHelpers);
      if (!test) {
        return res.status(404).json({
          success: false,
          message: "Test not found",
        });
      }

      // Get the numeric test ID for matching with attempts
      const numericTestId = test.id || test._id;

      // The resolved test has a canonical database ID. Use it in the query so
      // this endpoint does not scan every completed attempt/result for the user.
      // Keep the full-scan fallback for legacy test records without a numeric ID.
      const canonicalTestIds = [test.id, test._id]
        .filter(
          (id) => id !== undefined && id !== null && /^\d+$/.test(String(id)),
        )
        .map(Number)
        .filter((id, index, ids) => ids.indexOf(id) === index);
      let attempt = null;
      const isOwnedCompletedStandardResult = (candidate) => {
        const status = String(candidate?.status ?? "").toLowerCase();
        return (
          Boolean(candidate) &&
          !isAdaptiveAttempt(candidate) &&
          idsMatch(candidate.userId ?? candidate.user_id, req.user.id) &&
          idsMatch(candidate.testId ?? candidate.test_id, numericTestId) &&
          candidate.isDeleted !== true &&
          candidate.is_deleted !== true &&
          ![
            "abandoned",
            "expired",
            "revoked",
            "in_progress",
            "paused",
          ].includes(status) &&
          (["completed", "submitted"].includes(status) ||
            (candidate.isCompleted ?? candidate.is_completed) === true)
        );
      };

      // Fast path: exclude adaptive rows before LIMIT 1 so a newer adaptive
      // completion does not hide an older completed standard assessment.
      // COALESCE preserves historical standard rows with absent/null metadata.
      if (
        canonicalTestIds.length > 0 &&
        typeof dbHelpers.pool?.query === "function"
      ) {
        try {
          const { rows } = await dbHelpers.pool.query(
            `SELECT *
             FROM attempts
             WHERE user_id = $1
               AND test_id = $2
               AND is_deleted IS NOT TRUE
               AND (is_completed = true OR status IN ('completed', 'submitted', 'Completed', 'Submitted'))
               AND COALESCE(lower(status), '') NOT IN ('abandoned', 'expired', 'revoked', 'in_progress', 'paused')
               AND NOT COALESCE((
                 metadata->>'adaptiveSession' = 'true' OR (
                   metadata ? 'startingDifficulty' AND
                   jsonb_typeof(metadata->'questionHistory') = 'array' AND
                   jsonb_typeof(metadata->'difficultyHistory') = 'array'
                 )
               ), false)
             ORDER BY COALESCE(submitted_at, created_at) DESC NULLS LAST, id DESC
             LIMIT 1`,
            [req.user.id, canonicalTestIds[0]],
          );
          if (rows && rows.length > 0) {
            const candidate = dbHelpers.toCamel(rows[0]);
            if (isOwnedCompletedStandardResult(candidate)) attempt = candidate;
          }
        } catch {
          // Fall through to legacy dbHelpers path below
        }
      }

      if (!attempt) {
        const attemptFilters = {
          userId: req.user.id,
          isCompleted: true,
          ...(canonicalTestIds.length ? { testId: canonicalTestIds[0] } : {}),
        };
        const [resultRows, attemptRows] = await Promise.all([
          dbHelpers.find("results", attemptFilters, 25),
          dbHelpers.find("attempts", attemptFilters, 25),
        ]);
        // Match against both the URL param and the resolved numeric ID
        const matchingResults = resultRows.filter(
          (row) =>
            idsMatch(row.testId, req.params.testId) ||
            idsMatch(row.testId, numericTestId),
        );

        // Match against both the URL param and the resolved numeric ID
        const matchingAttempts = attemptRows.filter(
          (row) =>
            idsMatch(row.testId, req.params.testId) ||
            idsMatch(row.testId, numericTestId),
        );

        const rowDate = (row) =>
          new Date(
            row.submittedAt ??
              row.submitted_at ??
              row.createdAt ??
              row.created_at ??
              0,
          ).getTime();
        const combined = [...matchingResults, ...matchingAttempts].sort(
          (a, b) => rowDate(b) - rowDate(a),
        );
        // Resolve legacy result links back to their actual attempt. A results
        // row may not carry metadata; filtering just that row is insufficient.
        // Continue past invalid/adaptive links instead of hiding older standard
        // attempts. Cache link lookups inside this bounded candidate set.
        const resolvedLinks = new Map();
        for (const candidate of combined) {
          const linkedAttemptId = candidate.attemptId ?? candidate.attempt_id;
          let actual = matchingAttempts.find(
            (row) =>
              row === candidate ||
              (linkedAttemptId != null && idsMatch(row.id, linkedAttemptId)),
          );
          if (!actual && linkedAttemptId != null) {
            const key = String(linkedAttemptId);
            if (!resolvedLinks.has(key)) {
              resolvedLinks.set(
                key,
                await findAttemptByIdentifier(linkedAttemptId),
              );
            }
            actual = resolvedLinks.get(key);
          }
          if (isOwnedCompletedStandardResult(actual)) {
            attempt = actual;
            break;
          }
        }
      }

      if (!isOwnedCompletedStandardResult(attempt)) {
        return res.status(404).json({
          success: false,
          message: "No completed attempt found for this test",
        });
      }

      const snapshotQuestions = await fetchPinnedAttemptQuestions(attempt);
      const latestRevisionId = getAttemptRevisionId(attempt);
      const [latestResultRevision, communityStats] = await Promise.all([
        latestRevisionId
          ? getTestRevisionById(dbHelpers.pool, latestRevisionId, {
              includePlacements: snapshotQuestions.length === 0,
            })
          : Promise.resolve(null),
        fetchTestCommunityQuestionStats(
          numericTestId || test._id || test.id || req.params.testId,
        ),
      ]);
      const effectiveLatestTest = buildEffectiveTestFromRevision(
        test,
        latestResultRevision,
      );
      const [rankData, series, questions] = await Promise.all([
        getRankAndPercentile(
          numericTestId || test._id || test.id || req.params.testId,
          attempt,
          effectiveLatestTest,
          req.user?.category ?? null,
        ),
        findSeriesByIdentifier(
          effectiveLatestTest.seriesId ||
            effectiveLatestTest.series_id ||
            test.seriesId ||
            test.series_id,
        ),
        snapshotQuestions.length
          ? refreshPinnedQuestionImages(snapshotQuestions)
          : latestResultRevision
            ? fetchTestQuestions(effectiveLatestTest, dbHelpers.pool, {
                revision: latestResultRevision,
              })
            : fetchTestQuestions(test),
      ]);
      const result = buildResultPayload(
        effectiveLatestTest,
        attempt,
        questions,
        req.params.testId,
        rankData,
        communityStats,
      );
      result.questionsPinned = areAttemptQuestionsPinned(snapshotQuestions);
      result.seriesId = getPublicResponseId(
        dbHelpers,
        "testSeries",
        series,
        result.seriesId,
      );
      applyActiveLiveContestLock(
        result,
        effectiveLatestTest,
        req.user?.role === "admin",
      );

      res.json({
        success: true,
        data: result,
      });
    } catch (error) {
      if (error?.code === "REVISION_UNAVAILABLE")
        return res.status(409).json({
          success: false,
          code: "REVISION_UNAVAILABLE",
          message: "Pinned attempt questions are unavailable",
        });
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

export default router;
