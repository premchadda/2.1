import express from "express";
import {
  pool,
  dbHelpers,
} from "../../infrastructure/database/postgres-helpers.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

const optionalNumber = (value) =>
  value === null ||
  value === undefined ||
  value === "" ||
  !Number.isFinite(Number(value))
    ? null
    : Number(value);

const buildPublicStatsQuery = (usersExpr, questionsExpr) => `
        WITH catalog_tests AS (
          SELECT t.exam_id, t.is_pyq, t.tags, t.is_live,
                 LOWER(CONCAT_WS(' ', t.type, t.test_type, t.category, t.sub_category)) AS classification
          FROM tests t WHERE t.is_active = true AND NOT COALESCE(t.is_deleted, false)
            AND (t.status IS NULL OR LOWER(t.status) IN ('published', 'active'))
        ), catalog_series AS (
          SELECT s.exam_id FROM test_series s WHERE s.is_active = true
            AND NOT COALESCE(s.is_deleted, false)
        ), tests_by_exam AS (
          SELECT exam_id, COUNT(*)::int AS total FROM catalog_tests GROUP BY exam_id
        ), series_by_exam AS (
          SELECT exam_id, COUNT(*)::int AS total FROM catalog_series GROUP BY exam_id
        )
        SELECT
          ${usersExpr} AS users,
          (SELECT COUNT(*)::int FROM catalog_series) AS test_series,
          (SELECT COUNT(*)::int FROM catalog_tests) AS tests,
          (SELECT COUNT(*)::int FROM catalog_tests t
             WHERE NOT COALESCE(t.is_pyq, false) AND NOT COALESCE(t.is_live, false)
               AND NOT COALESCE(t.tags && ARRAY['pyp', 'pyq', 'previous-year', 'quiz', 'live-tests']::text[], false)
               AND t.classification ~ '(^|[^a-z])mock([^a-z]|$)'
               AND t.classification !~ '(^|[^a-z])(pyps?|pyqs?|previous[ -]year|quiz(z?es)?|live)([^a-z]|$)') AS mock_tests,
          ${questionsExpr} AS questions,
          (SELECT COUNT(*)::int FROM exam_categories ec
             WHERE (to_jsonb(ec)->>'is_active') IS DISTINCT FROM 'false'
               AND (to_jsonb(ec)->>'is_deleted') IS DISTINCT FROM 'true') AS exam_categories,
          (SELECT COUNT(*)::int FROM exams e
             WHERE (to_jsonb(e)->>'is_active') IS DISTINCT FROM 'false'
               AND (to_jsonb(e)->>'is_deleted') IS DISTINCT FROM 'true') AS exams,
          (SELECT COALESCE(jsonb_object_agg(
              COALESCE(NULLIF(to_jsonb(e)->>'exam_id', ''), NULLIF(e.slug, ''), e.id::text),
              jsonb_build_object('tests', COALESCE(te.total, 0), 'series', COALESCE(se.total, 0))
           ), '{}'::jsonb)
           FROM exams e LEFT JOIN tests_by_exam te ON te.exam_id = e.id
                        LEFT JOIN series_by_exam se ON se.exam_id::text = e.id::text
           WHERE (to_jsonb(e)->>'is_active') IS DISTINCT FROM 'false'
             AND (to_jsonb(e)->>'is_deleted') IS DISTINCT FROM 'true') AS exam_totals
      `;

const USERS_COUNT_FALLBACK_EXPR = `(SELECT COUNT(*)::int FROM users u
             WHERE (to_jsonb(u)->>'is_deleted') IS DISTINCT FROM 'true'
               AND (to_jsonb(u)->>'is_active') IS DISTINCT FROM 'false'
               AND COALESCE(to_jsonb(u)->>'role', 'user') NOT IN ('admin', 'super_admin', 'staff'))`;

const QUESTIONS_COUNT_FALLBACK_EXPR = `(SELECT COUNT(*)::int FROM questions WHERE is_active = true AND status = 'active' AND NOT COALESCE(is_deleted, false))`;

const queryPublicStats = async () => {
  try {
    return await pool.query(
      buildPublicStatsQuery(
        "public.count_active_learners()",
        "public.count_public_active_questions()",
      ),
    );
  } catch (error) {
    if (error?.code === "42883") {
      return pool.query(
        buildPublicStatsQuery(
          USERS_COUNT_FALLBACK_EXPR,
          QUESTIONS_COUNT_FALLBACK_EXPR,
        ),
      );
    }
    throw error;
  }
};

// Public counters are computed from the catalog, not from marketing estimates
// or sums of enrollments/attempts that count the same learner many times.
router.get("/", responseCache("public-stats-v2", 600), async (_req, res) => {
  try {
    const [countsRes, settingsList] = await Promise.all([
      queryPublicStats(),
      dbHelpers.find("appSettings").catch(() => []),
    ]);

    const counts = countsRes.rows[0] ?? {};
    const settings = settingsList?.[0]?.stats ?? {};
    const satisfaction = optionalNumber(settings.satisfaction);
    const successStories = optionalNumber(settings.successStories);
    res.json({
      success: true,
      data: {
        users: Number(counts.users) || 0,
        activeLearners: Number(counts.users) || 0,
        testSeries: Number(counts.test_series) || 0,
        tests: Number(counts.tests) || 0,
        mockTests: Number(counts.mock_tests) || 0,
        questions: Number(counts.questions) || 0,
        practiceQuestions: Number(counts.questions) || 0,
        examCategories: Number(counts.exam_categories) || 0,
        examsCovered: Number(counts.exams) || 0,
        examTotals: counts.exam_totals ?? {},
        successStories:
          successStories === null || successStories < 0
            ? null
            : Math.floor(successStories),
        satisfaction:
          satisfaction === null || satisfaction < 0 || satisfaction > 100
            ? null
            : Math.round(satisfaction * 10) / 10,
      },
    });
  } catch (error) {
    logger.error("Get public stats error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
