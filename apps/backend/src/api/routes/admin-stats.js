import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { analyticsService } from "../../services/core/index.js";
import logger from "../../infrastructure/logger/logger.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { swrCache } from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const router = express.Router();

router.use(protect);
router.use(admin);

// ===== DASHBOARD STATS =====
// PERF: stale-while-revalidate — serve cached stats instantly and refresh in
// the background. Admins previously waited 1-2s every 30s cache expiry.
router.get(
  "/stats",
  swrCache("admin-stats", { freshTtl: 30, staleTtl: 600 }),
  async (req, res) => {
    try {
      const timeRange = req.query.range || "7d";
      const now = new Date();
      let startDate;

      switch (timeRange) {
        case "24h":
          startDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
          break;
        case "7d":
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case "30d":
          startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          break;
        case "90d":
          startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
          break;
        case "ytd":
          startDate = new Date(now.getFullYear(), 0, 1);
          break;
        default:
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
      }

      const isoStart = startDate.toISOString();

      // PERF: Four parallel query groups instead of one sequential mega-query.
      // The old single statement ran ~24 COUNT sub-scans sequentially (the
      // questions table alone scans a 139MB heap, ~600ms) which could exceed
      // its 10s query_timeout under dashboard load, triggering an expensive
      // fallback pass and 15s+ total latency. Wall time is now bounded by the
      // slowest group (~700ms) instead of the sum of all scans.
      const zeroStats = {
        rows: [
          {
            total_users: 0,
            active_users: 0,
            pro_users: 0,
            admin_users: 0,
            test_series: 0,
            tests: 0,
            questions: 0,
            topics: 0,
            study_materials: 0,
            videos: 0,
            pdfs: 0,
            exams: 0,
            media: 0,
            test_attempts: 0,
            enrollments: 0,
            avg_attempt_seconds: null,
            error_count: 0,
            new_users: 0,
            new_tests: 0,
            new_questions: 0,
            new_media: 0,
            new_topics: 0,
            new_videos: 0,
            new_pdfs: 0,
            net_revenue: 0,
            gross_revenue: 0,
            total_refunded: 0,
          },
        ],
      };

      const degradedGroups = [];

      const usersGroup = dbHelpers.pool
        .query({
          text: `
        SELECT
          (SELECT COUNT(*)::int FROM users WHERE COALESCE(is_deleted, false) = false) as total_users,
          (SELECT COUNT(*)::int FROM users WHERE is_active = true AND COALESCE(is_deleted, false) = false) as active_users,
          (SELECT COUNT(*)::int FROM users WHERE is_pro_user = true AND COALESCE(is_deleted, false) = false) as pro_users,
          (SELECT COUNT(*)::int FROM users WHERE role = 'admin' AND COALESCE(is_deleted, false) = false) as admin_users, -- single-admin model
          (SELECT COUNT(*)::int FROM users WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false) as new_users
      `,
          values: [isoStart],
          query_timeout: 5000,
        })
        .catch((err) => {
          degradedGroups.push("users");
          logger.warn("[ADMIN-STATS] Users group failed:", err.message);
          return {
            rows: [
              {
                total_users: 0,
                active_users: 0,
                pro_users: 0,
                admin_users: 0,
                new_users: 0,
              },
            ],
          };
        });

      const contentGroup = dbHelpers.pool
        .query({
          text: `
        SELECT
          (SELECT COUNT(*)::int FROM test_series WHERE COALESCE(is_deleted, false) = false) as test_series,
          (SELECT COUNT(*)::int FROM tests WHERE COALESCE(is_deleted, false) = false) as tests,
          (SELECT COUNT(*)::int FROM questions WHERE COALESCE(is_deleted, false) = false) as questions,
          (SELECT COUNT(*)::int FROM subject_topics WHERE COALESCE(is_deleted, false) = false) as topics,
          (SELECT COUNT(*)::int FROM study_materials WHERE COALESCE(is_deleted, false) = false) as study_materials,
          (SELECT COUNT(*)::int FROM subject_videos WHERE COALESCE(is_deleted, false) = false) as videos,
          (SELECT COUNT(*)::int FROM subject_pdfs WHERE COALESCE(is_deleted, false) = false) as pdfs,
          (SELECT COUNT(*)::int FROM exams WHERE COALESCE(is_deleted, false) = false) as exams,
          (SELECT COUNT(*)::int FROM assets WHERE COALESCE(is_deleted, false) = false) as media
      `,
          query_timeout: 5000,
        })
        .catch((err) => {
          degradedGroups.push("content");
          logger.warn("[ADMIN-STATS] Content group failed:", err.message);
          return {
            rows: [
              {
                test_series: 0,
                tests: 0,
                questions: 0,
                topics: 0,
                study_materials: 0,
                videos: 0,
                pdfs: 0,
                exams: 0,
                media: 0,
              },
            ],
          };
        });

      const contentNewGroup = dbHelpers.pool
        .query({
          text: `
        SELECT
          (SELECT COUNT(*)::int FROM tests WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false) as new_tests,
          (SELECT COUNT(*)::int FROM questions WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false) as new_questions,
          (SELECT COUNT(*)::int FROM assets WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false) as new_media,
          (SELECT COUNT(*)::int FROM subject_topics WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false) as new_topics,
          (SELECT COUNT(*)::int FROM subject_videos WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false) as new_videos,
          (SELECT COUNT(*)::int FROM subject_pdfs WHERE created_at >= $1 AND COALESCE(is_deleted, false) = false) as new_pdfs
      `,
          values: [isoStart],
          query_timeout: 5000,
        })
        .catch((err) => {
          degradedGroups.push("content_new");
          logger.warn("[ADMIN-STATS] New-content group failed:", err.message);
          return {
            rows: [
              {
                new_tests: 0,
                new_questions: 0,
                new_media: 0,
                new_topics: 0,
                new_videos: 0,
                new_pdfs: 0,
              },
            ],
          };
        });

      const attemptGroup = dbHelpers.pool
        .query({
          text: `
        SELECT
          (SELECT COUNT(*)::int FROM attempts WHERE COALESCE(is_deleted, false) = false) as test_attempts,
          (SELECT COUNT(*)::int FROM enrollments) as enrollments,
          (SELECT ROUND(AVG(time_spent))::int FROM attempts WHERE is_completed = true AND time_spent > 0 AND COALESCE(is_deleted, false) = false) as avg_attempt_seconds,
          (SELECT COUNT(*)::int FROM audit_logs WHERE action LIKE '%FAIL%' OR action LIKE '%ERROR%' OR status = 'failed' OR status = 'error') as error_count
      `,
          query_timeout: 5000,
        })
        .catch((err) => {
          degradedGroups.push("attempts");
          logger.warn("[ADMIN-STATS] Attempt/audit group failed:", err.message);
          return {
            rows: [
              {
                test_attempts: 0,
                enrollments: 0,
                avg_attempt_seconds: null,
                error_count: 0,
              },
            ],
          };
        });

      const revenueGroup = dbHelpers.pool
        .query({
          text: `
        SELECT
          COALESCE(SUM(amount) FILTER (WHERE status IN ('success','paid','completed','captured','partially_refunded')), 0)::float AS gross_revenue,
          COALESCE(SUM(
            CASE
              WHEN status = 'partially_refunded'
                AND (metadata->'refund'->>'totalRefunded') ~ '^\\d+(?:\\.\\d+)?$'
                THEN (metadata->'refund'->>'totalRefunded')::numeric
              WHEN status = 'partially_refunded'
                AND (metadata->'refund'->>'refundAmount') ~ '^\\d+(?:\\.\\d+)?$'
                THEN (metadata->'refund'->>'refundAmount')::numeric
              ELSE 0
            END
          ), 0)::float AS partial_refunded,
          (
            COALESCE(SUM(amount) FILTER (WHERE status IN ('success','paid','completed','captured','partially_refunded')), 0)
            - COALESCE(SUM(
                CASE
                  WHEN status = 'partially_refunded'
                    AND (metadata->'refund'->>'totalRefunded') ~ '^\\d+(?:\\.\\d+)?$'
                    THEN (metadata->'refund'->>'totalRefunded')::numeric
                  WHEN status = 'partially_refunded'
                    AND (metadata->'refund'->>'refundAmount') ~ '^\\d+(?:\\.\\d+)?$'
                    THEN (metadata->'refund'->>'refundAmount')::numeric
                  ELSE 0
                END
              ), 0)
          )::float AS net_revenue
        FROM payments
      `,
          query_timeout: 5000,
        })
        .catch((err) => {
          degradedGroups.push("revenue");
          logger.warn("[ADMIN-STATS] Revenue group failed:", err.message);
          return {
            rows: [{ gross_revenue: 0, partial_refunded: 0, net_revenue: 0 }],
          };
        });

      const [statsResult] = await Promise.all([
        Promise.all([
          usersGroup,
          contentGroup,
          contentNewGroup,
          attemptGroup,
          revenueGroup,
        ])
          .then(([u, c, cn, a, r]) => ({
            rows: [
              {
                ...u.rows[0],
                ...c.rows[0],
                ...cn.rows[0],
                ...a.rows[0],
                ...r.rows[0],
              },
            ],
          }))
          .catch(() => {
            degradedGroups.push("all");
            return zeroStats;
          }),
      ]);

      const s = statsResult.rows[0];
      const netRevenue = Number(s.net_revenue || 0);
      const averageAttemptSeconds = s.avg_attempt_seconds;
      const avgAttemptTime = Number.isFinite(averageAttemptSeconds)
        ? averageAttemptSeconds < 60
          ? `${averageAttemptSeconds}s`
          : `${Math.round(averageAttemptSeconds / 60)}m`
        : undefined;

      // Report measured additions in the selected period. The queries do not
      // supply period-to-period changes in sessions, submissions, or revenue.
      const trends = {};
      for (const [metric, count] of [
        ["users", s.new_users],
        ["tests", s.new_tests],
        ["pdfs", s.new_pdfs],
      ]) {
        if (count > 0) trends[metric] = `+${count}`;
      }

      const isDegraded = degradedGroups.length > 0;
      const stats = {
        users: s.total_users,
        activeUsers: s.active_users,
        proUsers: s.pro_users,
        admins: s.admin_users,
        testSeries: s.test_series,
        tests: s.tests,
        questions: s.questions,
        topics: s.topics,
        videos: s.videos,
        pdfs: s.pdfs,
        studyMaterials: s.study_materials,
        exams: s.exams,
        media: s.media,
        enrollments: s.enrollments || 0,
        testAttempts: s.test_attempts || 0,
        submissions: s.test_attempts || 0,
        newUserCount: s.new_users,
        newTestCount: s.new_tests,
        newQuestionCount: s.new_questions,
        newMediaCount: s.new_media,
        newTopicCount: s.new_topics,
        newVideoCount: s.new_videos,
        newPdfCount: s.new_pdfs,
        avgAttemptTime,
        errors: s.error_count || 0,
        revenue: netRevenue,
        grossRevenue: Number(s.gross_revenue || 0),
        revenueNote: "Net revenue from payments ledger (after refunds)",
        trends,
        ...(isDegraded ? { degraded: true, degradedGroups } : {}),
      };

      res.json({ success: true, data: stats });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

// ===== ANALYTICS EXPORT =====
router.get("/analytics/export", async (req, res) => {
  try {
    const { type = "all" } = req.query;

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="analytics_export_${new Date().toISOString().split("T")[0]}.csv"`,
    );

    const BOM = "\uFEFF";
    let csv = BOM;

    if (type === "all" || type === "users") {
      csv += "\n=== USER ANALYTICS ===\n";
      csv += "Metric,Value\n";
      const usersResult = await dbHelpers.pool.query(
        `SELECT COUNT(*)::int as total, COUNT(*) FILTER (WHERE is_pro_user = true)::int as pro FROM users WHERE is_active = true AND COALESCE(is_deleted, false) = false`,
      );
      const { total: totalUsers, pro: proUsers } = usersResult.rows[0];
      csv += `Total Users,${totalUsers}\n`;
      csv += `Pro Users,${proUsers}\n`;
      csv += `Free Users,${totalUsers - proUsers}\n`;
      csv += `Pro Conversion Rate,${totalUsers > 0 ? ((proUsers / totalUsers) * 100).toFixed(1) : 0}%\n\n`;
    }

    if (type === "all" || type === "tests") {
      csv += "=== TEST ANALYTICS ===\n";
      csv += "Metric,Value\n";
      const testsResult = await dbHelpers.pool.query(
        `SELECT COUNT(*)::int as total FROM tests WHERE is_active = true AND COALESCE(is_deleted, false) = false`,
      );
      const attemptsResult = await dbHelpers.pool.query(
        `SELECT COUNT(*)::int as total, COUNT(*) FILTER (WHERE is_completed = true)::int as completed FROM attempts WHERE COALESCE(is_deleted, false) = false`,
      );
      csv += `Total Tests,${testsResult.rows[0].total}\n`;
      csv += `Total Attempts,${attemptsResult.rows[0].total}\n`;
      csv += `Completed Attempts,${attemptsResult.rows[0].completed}\n`;
      const totalAtt = attemptsResult.rows[0].total;
      csv += `Completion Rate,${totalAtt > 0 ? ((attemptsResult.rows[0].completed / totalAtt) * 100).toFixed(1) : 0}%\n\n`;
    }

    if (type === "all" || type === "revenue") {
      csv += "=== REVENUE ANALYTICS ===\n";
      csv += "Metric,Value\n";
      const [revResult, userCountResult] = await Promise.all([
        dbHelpers.pool.query(`
          SELECT
            (
              COALESCE(SUM(amount) FILTER (WHERE status IN ('success','paid','completed','captured','partially_refunded')), 0)
              - COALESCE(SUM(
                  CASE
                    WHEN status = 'partially_refunded'
                      AND (metadata->'refund'->>'totalRefunded') ~ '^\\d+(?:\\.\\d+)?$'
                      THEN (metadata->'refund'->>'totalRefunded')::numeric
                    WHEN status = 'partially_refunded'
                      AND (metadata->'refund'->>'refundAmount') ~ '^\\d+(?:\\.\\d+)?$'
                      THEN (metadata->'refund'->>'refundAmount')::numeric
                    ELSE 0
                  END
                ), 0)
            )::float AS net_revenue,
            COUNT(DISTINCT user_id) FILTER (WHERE status IN ('success','paid','completed','captured','partially_refunded'))::int AS paying_users
          FROM payments
        `),
        dbHelpers.pool.query(
          `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE is_pro_user = true)::int AS pro FROM users WHERE COALESCE(is_deleted, false) = false`,
        ),
      ]);
      const netRevenue = Number(revResult.rows[0]?.net_revenue || 0);
      const proSubscribers = Number(userCountResult.rows[0]?.pro || 0);
      const totalUsersCount = Number(userCountResult.rows[0]?.total || 0);
      csv += `Total Revenue (Net),₹${netRevenue}\n`;
      csv += `Pro Subscribers,${proSubscribers}\n`;
      csv += `Average Revenue Per User,₹${totalUsersCount > 0 ? Math.round(netRevenue / totalUsersCount) : 0}\n\n`;
    }

    res.send(csv);
  } catch (error) {
    if (!res.headersSent) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  }
});

// ===== ANALYTICS DATA =====
// PERF: stale-while-revalidate — serve cached analytics instantly and refresh
// in the background.
router.get(
  "/analytics",
  swrCache("admin-analytics", { freshTtl: 30, staleTtl: 600 }),
  async (req, res) => {
    try {
      const timeRange = req.query.range || "7d";
      const now = new Date();
      let startDate;
      let days = 7;

      switch (timeRange) {
        case "24h":
          startDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
          days = 1;
          break;
        case "7d":
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          days = 7;
          break;
        case "30d":
          startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          days = 30;
          break;
        case "90d":
          startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
          days = 90;
          break;
        default:
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          days = 7;
      }

      // FIX H2: Use concurrent SQL aggregations instead of sequential queries
      const isoStart = startDate.toISOString();
      const prevStart = new Date(
        startDate.getTime() - (now.getTime() - startDate.getTime()),
      ).toISOString();

      const [
        dailyUsersResult,
        dailyTestsResult,
        topTestsResult,
        userGrowthResult,
        previousPeriodResult,
        testPerfResult,
      ] = await Promise.all([
        dbHelpers.pool.query(
          `SELECT
           to_char(created_at AT TIME ZONE 'UTC', 'Dy') as day,
           COUNT(*) as users
         FROM users
         WHERE created_at >= $1
         GROUP BY to_char(created_at AT TIME ZONE 'UTC', 'Dy')
         ORDER BY CASE to_char(created_at AT TIME ZONE 'UTC', 'Dy')
           WHEN 'Mon' THEN 1 WHEN 'Tue' THEN 2 WHEN 'Wed' THEN 3
           WHEN 'Thu' THEN 4 WHEN 'Fri' THEN 5 WHEN 'Sat' THEN 6 WHEN 'Sun' THEN 7 END`,
          [isoStart],
        ),
        dbHelpers.pool.query(
          `SELECT
           to_char(submitted_at AT TIME ZONE 'UTC', 'Dy') as day,
           COUNT(*) as tests
         FROM attempts
         WHERE is_completed = true AND submitted_at >= $1
         GROUP BY to_char(submitted_at AT TIME ZONE 'UTC', 'Dy')
         ORDER BY CASE to_char(submitted_at AT TIME ZONE 'UTC', 'Dy')
           WHEN 'Mon' THEN 1 WHEN 'Tue' THEN 2 WHEN 'Wed' THEN 3
           WHEN 'Thu' THEN 4 WHEN 'Fri' THEN 5 WHEN 'Sat' THEN 6 WHEN 'Sun' THEN 7 END`,
          [isoStart],
        ),
        dbHelpers.pool.query(
          `SELECT 
           a.test_id,
           t.title as test_title,
           COUNT(*) as attempts,
           COUNT(CASE WHEN a.is_completed = true THEN 1 END) as completed
         FROM attempts a
         LEFT JOIN tests t ON t.id = a.test_id AND COALESCE(t.is_deleted, false) = false
         WHERE COALESCE(a.is_deleted, false) = false
         GROUP BY a.test_id, t.title
         ORDER BY attempts DESC
         LIMIT 5`,
        ),
        dbHelpers.pool.query(
          `SELECT 
           COUNT(*) as total,
           COUNT(CASE WHEN is_active = true THEN 1 END) as active,
           COUNT(CASE WHEN created_at >= $1 THEN 1 END) as current_period
         FROM users
         WHERE COALESCE(is_deleted, false) = false`,
          [isoStart],
        ),
        dbHelpers.pool.query(
          `SELECT COUNT(*) as count FROM users WHERE created_at >= $1 AND created_at < $2 AND COALESCE(is_deleted, false) = false`,
          [prevStart, isoStart],
        ),
        dbHelpers.pool.query(
          `SELECT 
           (SELECT COUNT(*)::int FROM tests WHERE COALESCE(is_deleted, false) = false) as total_tests,
           COUNT(*) as total_attempts,
           COUNT(CASE WHEN is_completed = true THEN 1 END) as completed,
           AVG(CASE WHEN is_completed = true THEN score END) as avg_score
         FROM attempts
         WHERE COALESCE(is_deleted, false) = false`,
        ),
      ]);

      const dayMap = new Map();
      dailyUsersResult.rows.forEach((row) => {
        const day = row.day;
        if (!dayMap.has(day)) dayMap.set(day, { day, users: 0, tests: 0 });
        dayMap.get(day).users = parseInt(row.users, 10);
      });
      dailyTestsResult.rows.forEach((row) => {
        const day = row.day;
        if (!dayMap.has(day)) dayMap.set(day, { day, users: 0, tests: 0 });
        dayMap.get(day).tests = parseInt(row.tests, 10);
      });

      const dailyUsers = Array.from(dayMap.values());
      if (dailyUsers.length === 0) {
        const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
        for (let i = 0; i < days && i < 7; i++) {
          dailyUsers.push({ day: dayNames[i], users: 0, tests: 0 });
        }
      }

      const topTests = topTestsResult.rows.map((row) => {
        const completionRate =
          parseInt(row.attempts, 10) > 0
            ? Math.round(
                (parseInt(row.completed, 10) / parseInt(row.attempts, 10)) *
                  100,
              )
            : 0;
        return {
          name: row.test_title || "Unknown Test",
          attempts: parseInt(row.attempts, 10),
          completion: `${completionRate}%`,
        };
      });

      const previousPeriodUsers = parseInt(
        previousPeriodResult.rows[0]?.count || 0,
        10,
      );
      const currentPeriodUsers = parseInt(
        userGrowthResult.rows[0]?.current_period || 0,
        10,
      );
      const growthRate =
        previousPeriodUsers > 0
          ? (
              ((currentPeriodUsers - previousPeriodUsers) /
                previousPeriodUsers) *
              100
            ).toFixed(1)
          : 0;

      const avgCompletionRate =
        parseInt(testPerfResult.rows[0]?.total_attempts || 0, 10) > 0
          ? Math.round(
              (parseInt(testPerfResult.rows[0]?.completed || 0, 10) /
                parseInt(testPerfResult.rows[0]?.total_attempts || 1, 10)) *
                100,
            )
          : 0;
      const avgScore = parseFloat(
        testPerfResult.rows[0]?.avg_score || 0,
      ).toFixed(1);

      // Build analytics response
      const analytics = {
        dailyUsers:
          dailyUsers.length > 0
            ? dailyUsers
            : [{ day: "Mon", users: 0, tests: 0 }],
        topTests: topTests.length > 0 ? topTests : [],
        userGrowth: {
          total: parseInt(userGrowthResult.rows[0]?.total || 0),
          growthRate: parseFloat(growthRate),
          activeUsers: parseInt(userGrowthResult.rows[0]?.active || 0),
        },
        testPerformance: {
          totalTests: parseInt(testPerfResult.rows[0]?.total_tests || 0),
          avgCompletionRate: avgCompletionRate,
          avgScore: parseFloat(avgScore),
        },
        contentEngagement: {
          totalMaterials: await dbHelpers.count("studyMaterials"),
          totalMedia: await dbHelpers.count("assets"),
          avgTimeSpent: "N/A", // Requires time tracking implementation
        },
      };

      res.json({ success: true, data: analytics });
    } catch (error) {
      logger.error("Analytics error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

// ===== QUESTION ANALYTICS DASHBOARD =====
router.get("/question-analytics", async (req, res) => {
  try {
    const { testId, subject, topic, limit = 300 } = req.query;
    const data = await analyticsService.getQuestionAnalytics({
      testId: testId || null,
      subject: subject || null,
      topic: topic || null,
      limit: Number(limit),
    });

    res.json({
      success: true,
      data,
      count: data.length,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
