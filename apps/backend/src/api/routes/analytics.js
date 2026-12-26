import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { sanitizeUser } from "../../shared/utils/user-utils.js";

const router = express.Router();

const buildDateSeries = (days, now, rowMap, valueKey) => {
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    d.setUTCHours(0, 0, 0, 0);
    const key = d.toISOString().split("T")[0];
    series.push({ date: key, [valueKey]: rowMap.get(key) ?? 0 });
  }
  return series;
};

const toDayMap = (rows, col = "cnt") => {
  const map = new Map();
  for (const r of rows) {
    const key =
      r.day instanceof Date
        ? r.day.toISOString().split("T")[0]
        : String(r.day || "").slice(0, 10);
    map.set(key, Number(r[col]) || 0);
  }
  return map;
};

// ===== ANALYTICS MODULE =====
// All analytics routes are admin-only for security

// @route   GET /api/analytics/dashboard
// @desc    Get main dashboard analytics (user growth, tests, revenue)
// @access  Private/Admin
router.get("/dashboard", protect, admin, async (req, res) => {
  try {
    const { period = "30d" } = req.query;
    const now = new Date();
    const days =
      period === "7d" ? 7 : period === "90d" ? 90 : period === "1y" ? 365 : 30;
    const startDate = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
    const startIso = startDate.toISOString();

    const [
      usersAgg,
      testsCountRes,
      seriesCountRes,
      attemptsAgg,
      topTestsRes,
      subsAgg,
      materialsByTypeRes,
      dailyUsersRes,
      dailyAttemptsRes,
    ] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*)::int AS all_users,
           COUNT(*) FILTER (WHERE is_active IS NOT FALSE)::int AS active_total,
           COUNT(*) FILTER (WHERE created_at >= $1)::int AS new_in_period,
           COUNT(*) FILTER (WHERE COALESCE(updated_at, created_at) >= $1)::int AS active_in_period
         FROM users
        WHERE COALESCE(is_deleted, false) = false`,
        [startIso],
      ),
      pool.query(
        `SELECT COUNT(*)::int AS cnt FROM tests WHERE is_active = true AND COALESCE(is_deleted, false) = false`,
      ),
      pool.query(
        `SELECT COUNT(*)::int AS cnt FROM test_series WHERE is_active = true AND COALESCE(is_deleted, false) = false`,
      ),
      pool.query(
        `SELECT
           COUNT(*)::int AS attempts_in_period,
           COUNT(*) FILTER (WHERE is_completed IS TRUE)::int AS completions_in_period,
           COALESCE(AVG(score::float) FILTER (WHERE is_completed IS TRUE), 0)::float AS avg_score,
           COALESCE(AVG(time_spent::float) FILTER (WHERE is_completed IS TRUE), 0)::float AS avg_time_sec
         FROM attempts
        WHERE COALESCE(created_at, started_at) >= $1
          AND COALESCE(is_deleted, false) = false`,
        [startIso],
      ),
      pool.query(
        `SELECT
           a.test_id,
           COALESCE(t.title, 'Unknown Test') AS test_name,
           COUNT(*)::int AS total_attempts,
           COUNT(*) FILTER (WHERE a.is_completed IS TRUE)::int AS completed_attempts
         FROM attempts a
         LEFT JOIN tests t ON t.id = a.test_id
        WHERE COALESCE(a.created_at, a.started_at) >= $1
          AND a.test_id IS NOT NULL
          AND COALESCE(a.is_deleted, false) = false
        GROUP BY a.test_id, t.title
        ORDER BY total_attempts DESC
        LIMIT 10`,
        [startIso],
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'active')::int AS active_subscriptions,
           COALESCE(SUM(amount_paid::float) FILTER (WHERE created_at >= $1 AND amount_paid IS NOT NULL), 0)::float AS revenue_in_period,
           COALESCE(SUM(amount_paid::float) FILTER (WHERE amount_paid IS NOT NULL), 0)::float AS total_revenue
         FROM subscriptions
        WHERE COALESCE(is_deleted, false) = false`,
        [startIso],
      ),
      pool.query(
        `SELECT COALESCE(type, 'other') AS type, COUNT(*)::int AS cnt
           FROM study_materials
          WHERE is_active = true AND COALESCE(is_deleted, false) = false
          GROUP BY 1`,
      ),
      pool.query(
        `SELECT DATE_TRUNC('day', created_at AT TIME ZONE 'UTC') AS day, COUNT(*)::int AS cnt
           FROM users
          WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false
          GROUP BY 1`,
        [startIso],
      ),
      pool.query(
        `SELECT DATE_TRUNC('day', COALESCE(created_at, started_at) AT TIME ZONE 'UTC') AS day, COUNT(*)::int AS cnt
           FROM attempts
          WHERE COALESCE(created_at, started_at) >= $1 AND COALESCE(is_deleted, false) = false
          GROUP BY 1`,
        [startIso],
      ),
    ]);

    const u = usersAgg.rows[0] || {};
    const a = attemptsAgg.rows[0] || {};
    const s = subsAgg.rows[0] || {};
    const allUsersCount = Number(u.all_users) || 0;
    const newInPeriod = Number(u.new_in_period) || 0;
    const topTests = topTestsRes.rows.map((r) => ({
      testId: r.test_id,
      testName: r.test_name,
      totalAttempts: Number(r.total_attempts) || 0,
      completionRate:
        r.total_attempts > 0
          ? ((r.completed_attempts / r.total_attempts) * 100).toFixed(1)
          : 0,
    }));

    const userDayMap = toDayMap(dailyUsersRes.rows);
    const attemptDayMap = toDayMap(dailyAttemptsRes.rows);
    const dailyActivity = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
      d.setUTCHours(0, 0, 0, 0);
      const key = d.toISOString().split("T")[0];
      dailyActivity.push({
        date: key,
        newUsers: userDayMap.get(key) ?? 0,
        attempts: attemptDayMap.get(key) ?? 0,
      });
    }

    const studyMaterialsByType = Object.fromEntries(
      materialsByTypeRes.rows.map((r) => [r.type, Number(r.cnt) || 0]),
    );
    const totalStudyMaterials = Object.values(studyMaterialsByType).reduce(
      (sum, c) => sum + c,
      0,
    );

    res.json({
      success: true,
      data: {
        users: {
          total: Number(u.active_total) || 0,
          newInPeriod,
          activeInPeriod: Number(u.active_in_period) || 0,
          growthRate:
            days > 0
              ? ((newInPeriod / (allUsersCount || 1)) * 100).toFixed(1)
              : 0,
        },
        tests: {
          totalTests: Number(testsCountRes.rows[0]?.cnt) || 0,
          totalSeries: Number(seriesCountRes.rows[0]?.cnt) || 0,
          attemptsInPeriod: Number(a.attempts_in_period) || 0,
          completionsInPeriod: Number(a.completions_in_period) || 0,
          avgScore: Number(Number(a.avg_score || 0).toFixed(2)),
          avgCompletionTime: Number(
            (Number(a.avg_time_sec || 0) / 60).toFixed(1),
          ),
          topTests,
        },
        revenue: {
          activeSubscriptions: Number(s.active_subscriptions) || 0,
          revenueInPeriod: Number(s.revenue_in_period) || 0,
          totalRevenue: Number(s.total_revenue) || 0,
        },
        content: {
          totalStudyMaterials,
          byType: studyMaterialsByType,
        },
        dailyActivity,
        period,
        generatedAt: now.toISOString(),
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/analytics/users
// @desc    Get detailed user analytics
// @access  Private/Admin
router.get("/users", protect, admin, async (req, res) => {
  try {
    const { period = "30d" } = req.query;
    const now = new Date();
    const days = period === "7d" ? 7 : period === "90d" ? 90 : 30;
    const startIso = new Date(
      now.getTime() - days * 24 * 60 * 60 * 1000,
    ).toISOString();

    const [totalsRes, byRoleRes, trendRes] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*)::int AS total_users,
           COUNT(*) FILTER (WHERE is_active IS NOT FALSE)::int AS active_users,
           COUNT(*) FILTER (WHERE is_active IS FALSE)::int AS inactive_users,
           COUNT(*) FILTER (WHERE is_pro_user IS TRUE)::int AS pro_users,
           COUNT(*) FILTER (WHERE COALESCE(updated_at, created_at) >= $1)::int AS recent_active_users
         FROM users
        WHERE COALESCE(is_deleted, false) = false`,
        [startIso],
      ),
      pool.query(
        `SELECT COALESCE(role, 'user') AS role, COUNT(*)::int AS cnt
           FROM users
          WHERE COALESCE(is_deleted, false) = false
          GROUP BY 1`,
      ),
      pool.query(
        `SELECT DATE_TRUNC('day', created_at AT TIME ZONE 'UTC') AS day, COUNT(*)::int AS cnt
           FROM users
          WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false
          GROUP BY 1`,
        [startIso],
      ),
    ]);

    const t = totalsRes.rows[0] || {};
    res.json({
      success: true,
      data: {
        totalUsers: Number(t.total_users) || 0,
        activeUsers: Number(t.active_users) || 0,
        inactiveUsers: Number(t.inactive_users) || 0,
        proUsers: Number(t.pro_users) || 0,
        byRole: Object.fromEntries(
          byRoleRes.rows.map((r) => [r.role, Number(r.cnt) || 0]),
        ),
        recentActiveUsers: Number(t.recent_active_users) || 0,
        registrationTrend: buildDateSeries(
          days,
          now,
          toDayMap(trendRes.rows),
          "count",
        ),
        period,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/analytics/tests
// @desc    Get detailed test analytics
// @access  Private/Admin
router.get("/tests", protect, admin, async (req, res) => {
  try {
    const [totalsRes, seriesStatsRes, difficultyRes] = await Promise.all([
      pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM tests WHERE is_active = true AND COALESCE(is_deleted, false) = false) AS total_tests,
           (SELECT COUNT(*)::int FROM test_series WHERE is_active = true AND COALESCE(is_deleted, false) = false) AS total_series,
           (SELECT COUNT(*)::int FROM questions WHERE is_active = true AND COALESCE(is_deleted, false) = false) AS total_questions`,
      ),
      pool.query(
        `SELECT
           ts.id AS series_id,
           COALESCE(ts.name, ts.title) AS series_name,
           COUNT(DISTINCT t.id)::int AS total_tests,
           COUNT(a.id)::int AS total_attempts,
           COUNT(a.id) FILTER (WHERE a.is_completed IS NOT TRUE)::int AS active_attempts,
           COUNT(a.id) FILTER (WHERE a.is_completed IS TRUE)::int AS completed_attempts,
           COALESCE(AVG(a.score::float) FILTER (WHERE a.is_completed IS TRUE), 0)::float AS avg_score
         FROM test_series ts
         LEFT JOIN tests t ON t.series_id = ts.id AND t.is_active = true AND COALESCE(t.is_deleted, false) = false
         LEFT JOIN attempts a ON a.test_id = t.id AND COALESCE(a.is_deleted, false) = false
        WHERE ts.is_active = true AND COALESCE(ts.is_deleted, false) = false
        GROUP BY ts.id, ts.name, ts.title
        ORDER BY ts.id ASC`,
      ),
      pool.query(
        `SELECT COALESCE(difficulty, 'medium') AS difficulty, COUNT(*)::int AS cnt
           FROM questions
          WHERE is_active = true AND COALESCE(is_deleted, false) = false
          GROUP BY 1`,
      ),
    ]);

    const t = totalsRes.rows[0] || {};
    const seriesStats = seriesStatsRes.rows.map((r) => ({
      seriesId: r.series_id,
      seriesName: r.series_name,
      totalTests: Number(r.total_tests) || 0,
      totalAttempts: Number(r.total_attempts) || 0,
      activeAttempts: Number(r.active_attempts) || 0,
      completedAttempts: Number(r.completed_attempts) || 0,
      avgScore:
        r.completed_attempts > 0 ? Number(r.avg_score || 0).toFixed(2) : 0,
    }));

    res.json({
      success: true,
      data: {
        totalTests: Number(t.total_tests) || 0,
        totalSeries: Number(t.total_series) || 0,
        totalQuestions: Number(t.total_questions) || 0,
        questionsByDifficulty: Object.fromEntries(
          difficultyRes.rows.map((r) => [r.difficulty, Number(r.cnt) || 0]),
        ),
        seriesStats,
        testsWithAttempts: seriesStats.filter((s) => s.totalAttempts > 0),
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/analytics/revenue
// @desc    Get revenue analytics
// @access  Private/Admin
router.get("/revenue", protect, admin, async (req, res) => {
  try {
    const { period = "90d" } = req.query;
    const now = new Date();
    const days =
      period === "7d" ? 7 : period === "30d" ? 30 : period === "1y" ? 365 : 90;
    const startIso = new Date(
      now.getTime() - days * 24 * 60 * 60 * 1000,
    ).toISOString();

    const [subsRes, usersRes, byPlanRes, trendRes] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE status = 'active' AND expiry_date > NOW())::int AS active_subscriptions,
           COALESCE(SUM(amount_paid::float) FILTER (WHERE amount_paid IS NOT NULL), 0)::float AS total_revenue
         FROM subscriptions
        WHERE COALESCE(is_deleted, false) = false`,
      ),
      pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE is_active IS NOT FALSE)::int AS active_users,
           COUNT(*) FILTER (WHERE is_pro_user IS TRUE AND is_active IS NOT FALSE)::int AS pro_users
         FROM users
        WHERE COALESCE(is_deleted, false) = false`,
      ),
      pool.query(
        `SELECT COALESCE(plan_type, 'unknown') AS plan,
                COALESCE(SUM(amount_paid::float), 0)::float AS revenue
           FROM subscriptions
          WHERE amount_paid IS NOT NULL AND COALESCE(is_deleted, false) = false
          GROUP BY 1`,
      ),
      pool.query(
        `SELECT DATE_TRUNC('day', created_at AT TIME ZONE 'UTC') AS day,
                COALESCE(SUM(amount_paid::float), 0)::float AS revenue
           FROM subscriptions
          WHERE created_at >= $1 AND amount_paid IS NOT NULL AND COALESCE(is_deleted, false) = false
          GROUP BY 1`,
        [startIso],
      ),
    ]);

    const activeUsers = Number(usersRes.rows[0]?.active_users) || 0;
    const proUsers = Number(usersRes.rows[0]?.pro_users) || 0;

    res.json({
      success: true,
      data: {
        totalRevenue: Number(subsRes.rows[0]?.total_revenue) || 0,
        activeSubscriptions: Number(subsRes.rows[0]?.active_subscriptions) || 0,
        totalProUsers: proUsers,
        conversionRate:
          activeUsers > 0 ? ((proUsers / activeUsers) * 100).toFixed(2) : 0,
        revenueByPlan: Object.fromEntries(
          byPlanRes.rows.map((r) => [r.plan, Number(r.revenue) || 0]),
        ),
        revenueTrend: buildDateSeries(
          days,
          now,
          toDayMap(trendRes.rows, "revenue"),
          "revenue",
        ),
        period,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/analytics/content
// @desc    Get content analytics
// @access  Private/Admin
router.get("/content", protect, admin, async (req, res) => {
  try {
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 100),
    );
    const [countsRes, materialsRes, videosRes, pdfsRes] = await Promise.all([
      pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM study_materials WHERE is_active = true AND COALESCE(is_deleted, false) = false) AS study_materials,
           (SELECT COUNT(*)::int FROM subject_videos WHERE is_active = true AND COALESCE(is_deleted, false) = false) AS subject_videos,
           (SELECT COUNT(*)::int FROM subject_pdfs WHERE is_active = true AND COALESCE(is_deleted, false) = false) AS subject_pdfs,
           (SELECT COUNT(*)::int FROM questions WHERE is_active = true AND COALESCE(is_deleted, false) = false) AS questions,
           (SELECT COUNT(*)::int FROM blogs WHERE is_active = true AND COALESCE(is_deleted, false) = false) AS blogs`,
      ),
      pool.query(
        `SELECT id, COALESCE(title, name) AS title, created_at
           FROM study_materials WHERE is_active = true AND COALESCE(is_deleted, false) = false
          ORDER BY created_at DESC NULLS LAST, id DESC LIMIT $1`,
        [limit],
      ),
      pool.query(
        `SELECT id, title, study_material_id, created_at
           FROM subject_videos WHERE is_active = true AND COALESCE(is_deleted, false) = false
          ORDER BY created_at DESC NULLS LAST, id DESC LIMIT $1`,
        [limit],
      ),
      pool.query(
        `SELECT id, title, study_material_id, created_at
           FROM subject_pdfs WHERE is_active = true AND COALESCE(is_deleted, false) = false
          ORDER BY created_at DESC NULLS LAST, id DESC LIMIT $1`,
        [limit],
      ),
    ]);

    const c = countsRes.rows[0] || {};
    const contentByType = {
      studyMaterials: Number(c.study_materials) || 0,
      subjectVideos: Number(c.subject_videos) || 0,
      subjectPdfs: Number(c.subject_pdfs) || 0,
      questions: Number(c.questions) || 0,
      blogs: Number(c.blogs) || 0,
    };

    res.json({
      success: true,
      data: {
        totalContent:
          contentByType.studyMaterials +
          contentByType.subjectVideos +
          contentByType.subjectPdfs +
          contentByType.questions +
          contentByType.blogs,
        byType: contentByType,
        materials: materialsRes.rows.map((m) => ({
          id: m.id,
          title: m.title,
          createdAt: m.created_at,
        })),
        videos: videosRes.rows.map((v) => ({
          id: v.id,
          title: v.title,
          studyMaterialId: v.study_material_id,
          createdAt: v.created_at,
        })),
        pdfs: pdfsRes.rows.map((p) => ({
          id: p.id,
          title: p.title,
          studyMaterialId: p.study_material_id,
          createdAt: p.created_at,
        })),
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/analytics/export
// @desc    Generate export data for selected metrics
// @access  Private/Admin
// NOTE: only the JSON representation is produced. A `format` query param used
// to be read here and never applied, so it was removed rather than left
// implying CSV/XLSX support that does not exist.
router.get("/export", protect, admin, async (req, res) => {
  try {
    const { type = "users" } = req.query;
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 100),
    );
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);

    let exportData;
    switch (type) {
      case "users": {
        const rawUsers = await dbHelpers.find(
          "users",
          { isDeleted: false },
          limit,
          offset,
        );
        exportData = rawUsers.map((u) => sanitizeUser(u));
        break;
      }
      case "tests":
        exportData = await dbHelpers.find(
          "tests",
          { isActive: true, isDeleted: false },
          limit,
          offset,
        );
        break;
      case "subscriptions":
        exportData = await dbHelpers.find(
          "subscriptions",
          { isDeleted: false },
          limit,
          offset,
        );
        break;
      default:
        return res.status(400).json({
          success: false,
          message: "Invalid export type",
        });
    }

    res.json({
      success: true,
      data: exportData,
      count: exportData.length,
      limit,
      offset,
      exportedAt: new Date().toISOString(),
      type,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
