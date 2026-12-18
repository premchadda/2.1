import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import logger from "../../infrastructure/logger/logger.js";
import { isFeatureEnabled } from "../../services/SettingsService.js";

const router = express.Router();

router.use(protect);
router.use(admin);

const requireAnalyticsEnabled = async (req, res, next) => {
  try {
    if (!(await isFeatureEnabled("analytics"))) {
      return res.status(503).json({
        success: false,
        code: "ANALYTICS_DISABLED",
        message: "Analytics is disabled by admin settings",
      });
    }
  } catch {
    // intentionally empty - fail open if feature flag check errors
  }
  next();
};
router.use(requireAnalyticsEnabled);

// ============================================
// DEEP ANALYTICS - Cohort, Funnel, Engagement
// ============================================

// User Engagement Funnel
router.get("/funnel", async (req, res) => {
  try {
    const funnel = await dbHelpers.pool.query(`
      SELECT 
        'registered' as stage, COUNT(*) as users FROM users WHERE is_active = true AND COALESCE(is_deleted, false) = false
      UNION ALL
      SELECT 
        'enrolled' as stage, COUNT(DISTINCT user_id) as users FROM enrollments
      UNION ALL
      SELECT 
        'attempted_test' as stage, COUNT(DISTINCT user_id) as users FROM attempts WHERE COALESCE(is_deleted, false) = false
      UNION ALL
      SELECT 
        'completed_test' as stage, COUNT(DISTINCT user_id) as users FROM attempts WHERE (status = 'completed' OR is_completed = true) AND COALESCE(is_deleted, false) = false
      UNION ALL
      SELECT 
        'pro_subscriber' as stage, COUNT(DISTINCT u.id) as users FROM users u
        WHERE u.is_active = true
          AND COALESCE(u.is_deleted, false) = false
          AND (
            u.is_pro_user = true
            OR EXISTS (
              SELECT 1 FROM subscriptions s
              WHERE s.user_id = u.id
                AND s.status = 'active'
                AND s.expiry_date > NOW()
            )
          )
    `);

    const funnelData = funnel.rows.reduce((acc, row) => {
      acc[row.stage] = parseInt(row.users);
      return acc;
    }, {});

    // Calculate conversion rates
    const total = funnelData.registered || 1;
    const conversionRates = {
      registered_to_enrolled: (
        ((funnelData.enrolled || 0) / total) *
        100
      ).toFixed(1),
      enrolled_to_attempted: (
        ((funnelData.attempted_test || 0) / Math.max(funnelData.enrolled, 1)) *
        100
      ).toFixed(1),
      attempted_to_completed: (
        ((funnelData.completed_test || 0) /
          Math.max(funnelData.attempted_test, 1)) *
        100
      ).toFixed(1),
      registered_to_pro: (
        ((funnelData.pro_subscriber || 0) / total) *
        100
      ).toFixed(1),
    };

    res.json({
      success: true,
      data: {
        funnel: funnelData,
        conversionRates,
        totalUsers: funnelData.registered || 0,
      },
    });
  } catch (error) {
    logger.error("Funnel analytics error:", error);
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to fetch funnel analytics",
    });
  }
});

// Cohort Analysis - User retention by registration month
router.get("/cohort", async (req, res) => {
  try {
    const cohortData = await dbHelpers.pool.query(`
      WITH user_cohorts AS (
        SELECT 
          u.id as user_id,
          TO_CHAR(u.created_at, 'YYYY-MM') as cohort_month,
          COALESCE(a.started_at, a.created_at) as activity_time,
          TO_CHAR(COALESCE(a.started_at, a.created_at), 'YYYY-MM') as activity_month
        FROM users u
        LEFT JOIN attempts a ON u.id = a.user_id
        WHERE u.is_active = true AND COALESCE(u.is_deleted, false) = false
      ),
      cohort_sizes AS (
        SELECT cohort_month, COUNT(DISTINCT user_id) as size
        FROM user_cohorts
        GROUP BY cohort_month
      )
      SELECT 
        uc.cohort_month,
        cs.size as cohort_size,
        uc.activity_month,
        COUNT(DISTINCT uc.user_id) as active_users,
        EXTRACT(MONTH FROM AGE(TO_DATE(uc.activity_month, 'YYYY-MM'), TO_DATE(uc.cohort_month, 'YYYY-MM'))) as month_number
      FROM user_cohorts uc
      JOIN cohort_sizes cs ON uc.cohort_month = cs.cohort_month
      WHERE uc.activity_month IS NOT NULL
      GROUP BY uc.cohort_month, cs.size, uc.activity_month
      ORDER BY uc.cohort_month, month_number
    `);

    // Format cohort data
    const cohorts = {};
    cohortData.rows.forEach((row) => {
      if (!cohorts[row.cohort_month]) {
        cohorts[row.cohort_month] = {
          cohortMonth: row.cohort_month,
          cohortSize: parseInt(row.cohort_size),
          retention: {},
        };
      }
      const monthNum = parseInt(row.month_number) || 0;
      cohorts[row.cohort_month].retention[`m${monthNum}`] = {
        activeUsers: parseInt(row.active_users),
        retentionRate: (
          (parseInt(row.active_users) / parseInt(row.cohort_size)) *
          100
        ).toFixed(1),
      };
    });

    res.json({
      success: true,
      data: {
        cohorts: Object.values(cohorts).slice(0, 12), // Last 12 cohorts
        totalCohorts: Object.keys(cohorts).length,
      },
    });
  } catch (error) {
    logger.error("Cohort analytics error:", error);
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to fetch cohort analytics",
    });
  }
});

// User Engagement Score
router.get("/engagement", async (req, res) => {
  try {
    const engagement = await dbHelpers.pool.query(`
      SELECT 
        u.id,
        u.name,
        u.email,
        CASE
          WHEN u.is_pro_user = true
            OR EXISTS (
              SELECT 1 FROM subscriptions s
              WHERE s.user_id = u.id
                AND s.status = 'active'
                AND s.expiry_date > NOW()
            )
          THEN 'pro'
          ELSE 'free'
        END as subscription_status,
        COUNT(DISTINCT a.id) as tests_attempted,
        COUNT(DISTINCT CASE WHEN a.is_completed = true THEN a.id END) as tests_completed,
        AVG(a.score) as avg_score,
        GREATEST(MAX(a.submitted_at), MAX(a.created_at)) as last_activity,
        COUNT(DISTINCT b.id) as bookmarks,
        COUNT(DISTINCT e.id) as enrollments
      FROM users u
      LEFT JOIN attempts a ON u.id = a.user_id
      LEFT JOIN bookmarks b ON u.id = b.user_id
      LEFT JOIN enrollments e ON u.id = e.user_id
      WHERE u.is_active = true AND COALESCE(u.is_deleted, false) = false
      GROUP BY u.id
      ORDER BY tests_completed DESC
      LIMIT 100
    `);

    // Calculate engagement scores
    const users = engagement.rows.map((user) => {
      const testsCompleted = parseInt(user.tests_completed) || 0;
      const avgScore = parseFloat(user.avg_score) || 0;
      const bookmarks = parseInt(user.bookmarks) || 0;
      const enrollments = parseInt(user.enrollments) || 0;

      // Engagement score formula
      const score =
        testsCompleted * 10 + avgScore * 0.5 + bookmarks * 2 + enrollments * 5;

      let engagementLevel = "low";
      if (score > 100) engagementLevel = "highly_engaged";
      else if (score > 50) engagementLevel = "engaged";
      else if (score > 20) engagementLevel = "moderately_engaged";
      else if (score > 5) engagementLevel = "slightly_engaged";

      return {
        ...user,
        engagementScore: Math.round(score),
        engagementLevel,
        testsCompleted,
        avgScore: avgScore.toFixed(1),
      };
    });

    // Summary stats
    const summary = {
      total: users.length,
      highlyEngaged: users.filter((u) => u.engagementLevel === "highly_engaged")
        .length,
      engaged: users.filter((u) => u.engagementLevel === "engaged").length,
      moderatelyEngaged: users.filter(
        (u) => u.engagementLevel === "moderately_engaged",
      ).length,
      slightlyEngaged: users.filter(
        (u) => u.engagementLevel === "slightly_engaged",
      ).length,
      low: users.filter((u) => u.engagementLevel === "low").length,
    };

    res.json({
      success: true,
      data: {
        users: users.slice(0, 50),
        summary,
      },
    });
  } catch (error) {
    logger.error("Engagement analytics error:", error);
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to fetch engagement analytics",
    });
  }
});

/**
 * Diagnostics & Deep System Analytics
 * Calculates difficulty balance, test reliability/dropout metrics, and Practice↔Mock score correlation.
 */
const handleGetDiagnostics = async (req, res) => {
  try {
    // 1. Difficulty balance from questions table
    const diffResult = await dbHelpers.pool.query(`
      SELECT 
        LOWER(COALESCE(difficulty, 'medium')) as diff_level,
        COUNT(*)::int as count
      FROM questions
      WHERE is_active = true
      GROUP BY LOWER(COALESCE(difficulty, 'medium'))
    `);

    let easyCount = 0;
    let medCount = 0;
    let hardCount = 0;
    diffResult.rows.forEach((r) => {
      const level = String(r.diff_level).toLowerCase();
      if (level === "easy") easyCount += r.count;
      else if (level === "hard") hardCount += r.count;
      else medCount += r.count;
    });

    const totalQuestions = easyCount + medCount + hardCount;
    const difficulty = {
      easy:
        totalQuestions > 0
          ? Math.round((easyCount / totalQuestions) * 1000) / 10
          : null,
      medium:
        totalQuestions > 0
          ? Math.round((medCount / totalQuestions) * 1000) / 10
          : null,
      hard:
        totalQuestions > 0
          ? Math.round((hardCount / totalQuestions) * 1000) / 10
          : null,
    };

    // 2. Reliability from recent attempts (last 100 sessions)
    const attemptsResult = await dbHelpers.pool.query(`
      SELECT 
        id,
        status,
        is_completed,
        COALESCE(time_spent, 0)::int as time_spent,
        COALESCE(score, 0)::numeric as score
      FROM attempts
      ORDER BY created_at DESC
      LIMIT 100
    `);

    const recentSessions = attemptsResult.rows;
    const totalRecentSessions = recentSessions.length;
    const completedSessions = recentSessions.filter(
      (a) => a.status === "completed" || a.is_completed === true,
    );
    const anomalousDropouts = recentSessions.filter(
      (a) =>
        a.status !== "completed" &&
        !a.is_completed &&
        (a.time_spent < 60 || Number(a.score) === 0),
    ).length;

    const completionRate =
      totalRecentSessions > 0
        ? Math.round((completedSessions.length / totalRecentSessions) * 1000) /
          10
        : null;

    const reliability = {
      completionRate,
      anomalousDropouts,
      totalRecentSessions,
    };

    // 3. Practice bridge: comparing attempts scores of users with vs without practice_sessions
    const bridgeResult = await dbHelpers.pool.query(`
      WITH user_practice AS (
        SELECT DISTINCT user_id FROM practice_sessions
      ),
      user_attempt_scores AS (
        SELECT 
          a.user_id,
          AVG(a.score::numeric * 100 / NULLIF(a.total_marks, 0)) as avg_score,
          CASE WHEN up.user_id IS NOT NULL THEN true ELSE false END as has_practice
        FROM attempts a
        LEFT JOIN user_practice up ON a.user_id = up.user_id
        WHERE (a.status = 'completed' OR a.is_completed = true)
          AND a.score IS NOT NULL AND a.total_marks > 0
        GROUP BY a.user_id, (up.user_id IS NOT NULL)
      )
      SELECT 
        has_practice,
        ROUND(AVG(avg_score), 2) as group_avg
      FROM user_attempt_scores
      GROUP BY has_practice
    `);

    let practiceActiveAvgScore = null;
    let mockOnlyAvgScore = null;

    bridgeResult.rows.forEach((r) => {
      if (r.has_practice) {
        practiceActiveAvgScore = parseFloat(r.group_avg);
      } else {
        mockOnlyAvgScore = parseFloat(r.group_avg);
      }
    });

    const delta =
      practiceActiveAvgScore === null || mockOnlyAvgScore === null
        ? null
        : Math.round((practiceActiveAvgScore - mockOnlyAvgScore) * 10) / 10;

    const practiceBridge = {
      practiceActiveAvgScore,
      mockOnlyAvgScore,
      delta,
    };

    res.json({
      success: true,
      data: {
        difficulty,
        reliability,
        practiceBridge,
      },
    });
  } catch (error) {
    logger.error("GET /diagnostics error:", error);
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to calculate deep diagnostics",
    });
  }
};

router.get("/diagnostics", handleGetDiagnostics);
router.get("/deep/diagnostics", handleGetDiagnostics);

const handleGetSectionPaths = async (req, res) => {
  try {
    const testId = Number(req.query.testId);
    const hasTestFilter = Number.isInteger(testId) && testId > 0;
    const { rows } = await dbHelpers.pool.query(
      `
      SELECT COALESCE(NULLIF(aqs.metadata->>'sectionPath', ''), aqs.section, 'General') AS path,
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE aa.is_correct)::int AS correct,
             COUNT(*) FILTER (WHERE aa.id IS NULL OR aa.is_unattempted)::int AS skipped
      FROM attempt_question_snapshots aqs
      JOIN attempts a ON a.id = aqs.attempt_id
      LEFT JOIN attempt_answers aa
        ON aa.attempt_id = aqs.attempt_id AND aa.question_id = aqs.question_id
      WHERE (a.is_completed = true OR a.status = 'completed')
        ${hasTestFilter ? "AND a.test_id = $1" : ""}
      GROUP BY 1
      ORDER BY total DESC
      LIMIT 5000`,
      hasTestFilter ? [testId] : [],
    );

    // Roll every full path up through its prefixes (paper / part / module),
    // mirroring the student-side buildSectionPathRollup semantics.
    const byPath = new Map();
    const ensure = (path, depth) => {
      if (!byPath.has(path)) {
        byPath.set(path, {
          path,
          label: path.split(" / ")[depth],
          depth,
          total: 0,
          correct: 0,
          wrong: 0,
          skipped: 0,
          accuracy: 0,
        });
      }
      return byPath.get(path);
    };
    for (const row of rows) {
      const segments = String(row.path || "General")
        .split(" / ")
        .map((s) => s.trim())
        .filter(Boolean);
      const parts = segments.length ? segments : ["General"];
      for (let i = 0; i < parts.length; i++) {
        const node = ensure(parts.slice(0, i + 1).join(" / "), i);
        node.total += row.total;
        node.correct += row.correct;
        node.skipped += row.skipped;
        node.wrong += Math.max(0, row.total - row.correct - row.skipped);
      }
    }
    const data = [...byPath.values()].map((node) => {
      const attempted = node.correct + node.wrong;
      return {
        ...node,
        accuracy:
          attempted > 0 ? Math.round((node.correct / attempted) * 100) : 0,
      };
    });

    res.json({
      success: true,
      data: { testId: hasTestFilter ? testId : null, rows: data },
    });
  } catch (error) {
    logger.error("GET /section-paths error:", error);
    res.status(500).json({
      success: false,
      message: error?.message || "Failed to calculate section path analytics",
    });
  }
};

router.get("/section-paths", handleGetSectionPaths);
router.get("/deep/section-paths", handleGetSectionPaths);

const handleGetSectionPathSubjects = async (req, res) => {
  try {
    const testId = Number(req.query.testId);
    const hasTestFilter = Number.isInteger(testId) && testId > 0;
    const { rows } = await dbHelpers.pool.query(
      `
      SELECT COALESCE(NULLIF(aqs.metadata->>'sectionPath', ''), aqs.section, 'General') AS path,
             aqs.metadata->'provenance'->'taxonomy'->>'subject' AS taxonomy_subject,
             q.subject_id AS question_subject_id,
             s.name AS subject_name,
             COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE aa.is_correct)::int AS correct,
             COUNT(*) FILTER (WHERE aa.id IS NULL OR aa.is_unattempted)::int AS skipped
      FROM attempt_question_snapshots aqs
      JOIN attempts a ON a.id = aqs.attempt_id
      LEFT JOIN attempt_answers aa
        ON aa.attempt_id = aqs.attempt_id AND aa.question_id = aqs.question_id
      LEFT JOIN questions q ON q.id = aqs.question_id
      LEFT JOIN subjects s ON s.id = q.subject_id
      WHERE (a.is_completed = true OR a.status = 'completed')
        ${hasTestFilter ? "AND a.test_id = $1" : ""}
      GROUP BY 1, 2, 3, 4
      ORDER BY total DESC
      LIMIT 5000`,
      hasTestFilter ? [testId] : [],
    );

    // Roll up through path prefixes per academic subject, so assessment
    // hierarchy (paper/part/section) and academic taxonomy (subject) read
    // from one consistent aggregation.
    const byKey = new Map();
    for (const row of rows) {
      const subjectKey = String(
        row.taxonomy_subject ?? row.question_subject_id ?? "General",
      );
      const subjectName =
        row.subject_name && String(row.question_subject_id) === subjectKey
          ? row.subject_name
          : subjectKey === "General"
            ? "General"
            : `Subject ${subjectKey}`;
      const segments = String(row.path || "General")
        .split(" / ")
        .map((s) => s.trim())
        .filter(Boolean);
      const parts = segments.length ? segments : ["General"];
      for (let i = 0; i < parts.length; i++) {
        const prefix = parts.slice(0, i + 1).join(" / ");
        const key = prefix + "::" + subjectKey;
        if (!byKey.has(key)) {
          byKey.set(key, {
            path: prefix,
            label: parts[i],
            depth: i,
            subjectId: subjectKey,
            subject: subjectName,
            total: 0,
            correct: 0,
            wrong: 0,
            skipped: 0,
            accuracy: 0,
          });
        }
        const node = byKey.get(key);
        node.total += row.total;
        node.correct += row.correct;
        node.skipped += row.skipped;
        node.wrong += Math.max(0, row.total - row.correct - row.skipped);
      }
    }
    const data = [...byKey.values()].map((node) => {
      const attempted = node.correct + node.wrong;
      return {
        ...node,
        accuracy:
          attempted > 0 ? Math.round((node.correct / attempted) * 100) : 0,
      };
    });

    res.json({
      success: true,
      data: { testId: hasTestFilter ? testId : null, rows: data },
    });
  } catch (error) {
    logger.error("GET /section-paths/subjects error:", error);
    res.status(500).json({
      success: false,
      message:
        error?.message || "Failed to calculate section-by-subject analytics",
    });
  }
};

router.get("/section-paths/subjects", handleGetSectionPathSubjects);
router.get("/deep/section-paths/subjects", handleGetSectionPathSubjects);

export default router;
