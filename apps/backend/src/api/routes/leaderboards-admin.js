import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  restrictAdminOrigin,
  validateAdminApiKey,
} from "../../middleware/origin.middleware.js";
import {
  loadAdminPermissions,
  requireAdminPermission,
} from "../../middleware/admin-permission.middleware.js";
import { auditMiddleware } from "../../middleware/audit.middleware.js";
import { validateCsrfToken } from "../../middleware/csrf.middleware.js";
import {
  createRateLimiter,
  adminLimiter,
} from "../../middleware/rateLimiterFactory.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import {
  recalculateDailyLeaderboard,
  recalculateWeeklyLeaderboard,
} from "../../services/core/leaderboardService.js";
import { getLeaderboardDateWindow } from "../../services/core/leaderboardDateWindow.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";

const invalidateLeaderboardCaches = () => {
  Promise.allSettled([
    invalidateResponseCache("intelligence-leaderboard"),
  ]).catch(() => {});
};

const router = express.Router();
const leaderboardResetLimiter = createRateLimiter("strict");

// PII guard for list endpoints: mask emails (detail-by-id keeps full email)
const maskEmail = () => "***@***";

// Apply full canonical admin security chain to all leaderboard admin routes
router.use(restrictAdminOrigin);
router.use(validateAdminApiKey);
router.use(protect);
router.use(admin);
router.use(adminLimiter);
router.use(validateCsrfToken);
router.use(loadAdminPermissions);
router.use(requireAdminPermission);
router.use(auditMiddleware({ includeBody: true }));

// ===== LEADERBOARD ADMIN ROUTES =====

// @route   GET /api/leaderboards/admin/attempts or /api/admin/leaderboards/attempts
// @desc    Get leaderboard data directly from attempts (no leaderboard config needed)
// @access  Private/Admin
router.get(["/admin/attempts", "/attempts"], async (req, res) => {
  try {
    const { testId, seriesId, limit = 50 } = req.query;
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);

    const conditions = [
      "a.is_completed = true",
      "NOT COALESCE(a.is_deleted, false)",
    ];
    const params = [];
    if (testId) {
      params.push(String(testId));
      conditions.push(`a.test_id::text = $${params.length}`);
    }
    if (seriesId) {
      params.push(String(seriesId));
      conditions.push(`t.series_id::text = $${params.length}`);
    }
    const whereSql = conditions.join(" AND ");

    const [summaryRes, rankingsRes] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total_attempts,
                COUNT(DISTINCT a.user_id)::int AS unique_users
           FROM attempts a
           LEFT JOIN tests t ON t.id = a.test_id
          WHERE ${whereSql} AND a.user_id IS NOT NULL`,
        params,
      ),
      pool.query(
        `WITH user_agg AS (
           SELECT
             a.user_id,
             COUNT(*)::int AS total_attempts,
             (ARRAY_AGG(COALESCE(a.score::float, 0) ORDER BY COALESCE(a.score::float, 0) DESC, COALESCE(a.time_spent, 0) ASC, a.id ASC))[1] AS score,
             (ARRAY_AGG(COALESCE(a.time_spent, 0) ORDER BY COALESCE(a.score::float, 0) DESC, COALESCE(a.time_spent, 0) ASC, a.id ASC))[1] AS time_spent,
             (ARRAY_AGG(a.test_id ORDER BY COALESCE(a.score::float, 0) DESC, COALESCE(a.time_spent, 0) ASC, a.id ASC))[1] AS test_id,
             (ARRAY_AGG(t.series_id ORDER BY COALESCE(a.score::float, 0) DESC, COALESCE(a.time_spent, 0) ASC, a.id ASC))[1] AS series_id,
             (ARRAY_AGG(COALESCE(a.submitted_at, a.created_at) ORDER BY COALESCE(a.score::float, 0) DESC, COALESCE(a.time_spent, 0) ASC, a.id ASC))[1] AS last_attempt
           FROM attempts a
           LEFT JOIN tests t ON t.id = a.test_id
          WHERE ${whereSql} AND a.user_id IS NOT NULL
          GROUP BY a.user_id
         )
         SELECT
           ua.*,
           u.name AS user_name,
           (u.email IS NOT NULL AND u.email <> '') AS has_email
         FROM user_agg ua
         LEFT JOIN users u ON u.id = ua.user_id
         ORDER BY ua.score DESC, ua.time_spent ASC, ua.user_id ASC
         LIMIT $${params.length + 1}`,
        [...params, safeLimit],
      ),
    ]);

    const total = rankingsRes.rows.length || 1;
    const rankings = rankingsRes.rows.map((row, index) => ({
      userId: row.user_id,
      score: Number(row.score) || 0,
      totalAttempts: Number(row.total_attempts) || 0,
      timeSpent: Number(row.time_spent) || 0,
      testId: row.test_id,
      seriesId: row.series_id,
      lastAttempt: row.last_attempt,
      rank: index + 1,
      userName: row.user_name || `User #${row.user_id}`,
      // PII: mask email without fetching raw email column over the wire
      userEmail: row.has_email ? maskEmail() : "",
      percentile: (((total - index) / total) * 100).toFixed(1),
    }));

    res.json({
      success: true,
      data: rankings,
      summary: {
        totalAttempts: Number(summaryRes.rows[0]?.total_attempts) || 0,
        uniqueUsers: Number(summaryRes.rows[0]?.unique_users) || 0,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/leaderboards/admin/list or /api/admin/leaderboards/list
// @desc    Get all leaderboards (including inactive) with stats - Admin
// @access  Private/Admin
router.get(["/admin/list", "/list"], async (req, res) => {
  try {
    const { page = 1, limit = 20, isActive, type } = req.query;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const offset = (pageNum - 1) * limitNum;

    const conditions = ["NOT COALESCE(is_deleted, false)"];
    const params = [];
    if (isActive !== undefined) {
      params.push(isActive === "true");
      conditions.push(`is_active = $${params.length}`);
    }
    if (type && type !== "all") {
      params.push(String(type));
      conditions.push(`type = $${params.length}`);
    }
    const whereSql = conditions.join(" AND ");

    const [countRes, pageRes] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total FROM leaderboards WHERE ${whereSql}`,
        params,
      ),
      pool.query(
        `SELECT * FROM leaderboards
          WHERE ${whereSql}
          ORDER BY created_at DESC NULLS LAST, id DESC
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limitNum, offset],
      ),
    ]);

    const total = Number(countRes.rows[0]?.total) || 0;
    const paginated = pageRes.rows.map((row) => dbHelpers.toCamel(row));

    res.json({
      success: true,
      data: paginated,
      count: paginated.length,
      total,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/leaderboards
// @desc    Create a new leaderboard - Admin
// @access  Private/Admin
router.post("/", async (req, res) => {
  try {
    const {
      name,
      description,
      type,
      scope,
      period,
      scopeId,
      scope_id,
      startDate,
      start_date,
      endDate,
      end_date,
      rankingCriteria,
      ranking_criteria,
      isPublished,
      is_published,
      showOnHomepage,
      show_on_homepage,
      maxRankings,
      max_rankings,
    } = req.body;

    if (!name) {
      return res.status(400).json({
        success: false,
        message: "Name is required",
      });
    }

    const newLeaderboard = await dbHelpers.insertOne("leaderboards", {
      name,
      description: description || "",
      type: type || "test",
      scope: scope || "global",
      scope_id: scopeId ?? scope_id ?? null,
      period: period || "all-time",
      start_date: startDate ?? start_date ?? null,
      end_date: endDate ?? end_date ?? null,
      ranking_criteria: rankingCriteria ??
        ranking_criteria ?? ["score", "timeTaken"],
      is_published: isPublished ?? is_published ?? false,
      show_on_homepage: showOnHomepage ?? show_on_homepage ?? false,
      max_rankings: maxRankings ?? max_rankings ?? 100,
      rankings: [],
      total_participants: 0,
      is_active: true,
      created_by: req.user.id,
    });

    invalidateLeaderboardCaches();
    res.status(201).json({
      success: true,
      data: newLeaderboard,
      message: "Leaderboard created successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   PUT /api/leaderboards/:id
// @desc    Update a leaderboard - Admin
// @access  Private/Admin
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const {
      name,
      description,
      type,
      scope,
      period,
      scopeId,
      scope_id,
      startDate,
      start_date,
      endDate,
      end_date,
      rankingCriteria,
      ranking_criteria,
      isPublished,
      is_published,
      showOnHomepage,
      show_on_homepage,
      maxRankings,
      max_rankings,
      isActive,
      is_active,
    } = req.body;

    const leaderboard = await dbHelpers.findById("leaderboards", id);
    if (!leaderboard) {
      return res.status(404).json({
        success: false,
        message: "Leaderboard not found",
      });
    }

    const updateData = { updatedAt: new Date().toISOString() };

    if (name !== undefined) updateData.name = name;
    if (description !== undefined) updateData.description = description;
    if (type !== undefined) updateData.type = type;
    if (scope !== undefined) updateData.scope = scope;
    const resolvedScopeId = scopeId ?? scope_id;
    if (resolvedScopeId !== undefined) updateData.scope_id = resolvedScopeId;
    if (period !== undefined) updateData.period = period;
    const resolvedStartDate = startDate ?? start_date;
    if (resolvedStartDate !== undefined)
      updateData.start_date = resolvedStartDate;
    const resolvedEndDate = endDate ?? end_date;
    if (resolvedEndDate !== undefined) updateData.end_date = resolvedEndDate;
    const resolvedRankingCriteria = rankingCriteria ?? ranking_criteria;
    if (resolvedRankingCriteria !== undefined)
      updateData.ranking_criteria = resolvedRankingCriteria;
    const resolvedIsPublished = isPublished ?? is_published;
    if (resolvedIsPublished !== undefined)
      updateData.is_published = resolvedIsPublished;
    const resolvedShowOnHomepage = showOnHomepage ?? show_on_homepage;
    if (resolvedShowOnHomepage !== undefined)
      updateData.show_on_homepage = resolvedShowOnHomepage;
    const resolvedMaxRankings = maxRankings ?? max_rankings;
    if (resolvedMaxRankings !== undefined)
      updateData.max_rankings = resolvedMaxRankings;
    const resolvedIsActive = isActive ?? is_active;
    if (resolvedIsActive !== undefined) updateData.is_active = resolvedIsActive;

    const updated = await dbHelpers.updateById("leaderboards", id, updateData);

    invalidateLeaderboardCaches();
    res.json({
      success: true,
      data: updated,
      message: "Leaderboard updated successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   DELETE /api/leaderboards/:id
// @desc    Delete a leaderboard - Admin
// @access  Private/Admin
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const leaderboard = await dbHelpers.findById("leaderboards", id);
    if (!leaderboard) {
      return res.status(404).json({
        success: false,
        message: "Leaderboard not found",
      });
    }

    await dbHelpers.softDelete("leaderboards", id, req.user.id);

    invalidateLeaderboardCaches();
    res.json({
      success: true,
      message: "Leaderboard moved to trash",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/leaderboards/recalculate/daily
// @desc    Recalculate daily global leaderboard - Admin
// @access  Private/Admin
router.post("/recalculate/daily", async (req, res) => {
  try {
    const result = await recalculateDailyLeaderboard(
      req.body?.date ? new Date(req.body.date) : new Date(),
    );
    invalidateLeaderboardCaches();
    res.json({
      success: true,
      data: result,
      message: "Daily leaderboard recalculated successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/leaderboards/recalculate/weekly
// @desc    Recalculate weekly global leaderboard - Admin
// @access  Private/Admin
router.post("/recalculate/weekly", async (req, res) => {
  try {
    const result = await recalculateWeeklyLeaderboard(
      req.body?.date ? new Date(req.body.date) : new Date(),
    );
    invalidateLeaderboardCaches();
    res.json({
      success: true,
      data: result,
      message: "Weekly leaderboard recalculated successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/leaderboards/:id/recalculate
// @desc    Recalculate leaderboard rankings - Admin
// @access  Private/Admin
router.post("/:id/recalculate", async (req, res) => {
  try {
    const { id } = req.params;

    const leaderboard = await dbHelpers.findById("leaderboards", id);
    if (!leaderboard) {
      return res.status(404).json({
        success: false,
        message: "Leaderboard not found",
      });
    }

    // Push scope + period filtering + aggregation to SQL so tables > 1,000 rows
    // are never truncated and Date timestamps are compared natively (IST for daily).
    const conditions = [
      "a.is_completed = true",
      "NOT COALESCE(a.is_deleted, false)",
      "a.user_id IS NOT NULL",
    ];
    const params = [];
    if (leaderboard.scope === "test" && leaderboard.scopeId) {
      params.push(String(leaderboard.scopeId));
      conditions.push(`a.test_id::text = $${params.length}`);
    } else if (leaderboard.scope === "series" && leaderboard.scopeId) {
      params.push(String(leaderboard.scopeId));
      conditions.push(`t.series_id::text = $${params.length}`);
    } else if (leaderboard.scope === "exam" && leaderboard.scopeId) {
      params.push(String(leaderboard.scopeId));
      conditions.push(`t.exam_id::text = $${params.length}`);
    }

    if (leaderboard.period === "daily") {
      const { start, endExclusive } = getLeaderboardDateWindow(new Date());
      params.push(start, endExclusive);
      conditions.push(
        `COALESCE(a.submitted_at, a.created_at) >= $${params.length - 1} AND COALESCE(a.submitted_at, a.created_at) < $${params.length}`,
      );
    } else if (leaderboard.period === "weekly") {
      params.push(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString());
      conditions.push(`a.created_at >= $${params.length}`);
    } else if (leaderboard.period === "monthly") {
      params.push(
        new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(),
      );
      conditions.push(`a.created_at >= $${params.length}`);
    } else if (leaderboard.period === "yearly") {
      params.push(
        new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString(),
      );
      conditions.push(`a.created_at >= $${params.length}`);
    }

    const criteria = Array.isArray(leaderboard.rankingCriteria)
      ? leaderboard.rankingCriteria
      : ["score", "timeTaken"];
    const orderParts = [];
    for (const criterion of criteria) {
      if (criterion === "bestScore" || criterion === "score") {
        orderParts.push("best_score DESC");
      } else if (criterion === "totalScore") {
        orderParts.push("total_score DESC");
      } else if (criterion === "totalAttempts") {
        orderParts.push("total_attempts DESC");
      }
    }
    if (orderParts.length === 0) orderParts.push("best_score DESC");
    orderParts.push("user_id ASC");

    const maxRankings = Math.min(
      Math.max(parseInt(leaderboard.maxRankings, 10) || 100, 1),
      1000,
    );
    const whereSql = conditions.join(" AND ");
    const [countRes, topRes] = await Promise.all([
      pool.query(
        `SELECT COUNT(DISTINCT a.user_id)::int AS participants
           FROM attempts a
           LEFT JOIN tests t ON t.id = a.test_id
          WHERE ${whereSql}`,
        params,
      ),
      pool.query(
        `SELECT
           a.user_id,
           SUM(COALESCE(a.score::float, 0))::float AS total_score,
           COUNT(*)::int AS total_attempts,
           MAX(COALESCE(a.score::float, 0))::float AS best_score,
           MAX(COALESCE(a.submitted_at, a.created_at)) AS last_attempt
         FROM attempts a
         LEFT JOIN tests t ON t.id = a.test_id
        WHERE ${whereSql}
        GROUP BY a.user_id
        ORDER BY ${orderParts.join(", ")}
        LIMIT $${params.length + 1}`,
        [...params, maxRankings],
      ),
    ]);

    const totalParticipants = Number(countRes.rows[0]?.participants) || 0;
    const rankedPoolSize = totalParticipants || 1;
    const useBestScore = criteria.includes("bestScore");
    const rankings = topRes.rows.map((user, index) => ({
      rank: index + 1,
      userId: user.user_id,
      name: "",
      score: Number(useBestScore ? user.best_score : user.total_score) || 0,
      totalAttempts: Number(user.total_attempts) || 0,
      accuracy: 0,
      percentile: (((rankedPoolSize - index) / rankedPoolSize) * 100).toFixed(
        1,
      ),
      isPro: false,
    }));

    // Update leaderboard with new rankings
    const updated = await dbHelpers.updateById("leaderboards", id, {
      rankings,
      totalParticipants,
      lastCalculatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    invalidateLeaderboardCaches();
    res.json({
      success: true,
      data: updated,
      message: `Leaderboard recalculated with ${totalParticipants} participants`,
      participantsCount: totalParticipants,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/leaderboards/:id/reset
// @desc    Reset leaderboard rankings - Admin
// @access  Private/Admin
router.post("/:id/reset", leaderboardResetLimiter, async (req, res) => {
  try {
    const { id } = req.params;

    const leaderboard = await dbHelpers.findById("leaderboards", id);
    if (!leaderboard) {
      return res.status(404).json({
        success: false,
        message: "Leaderboard not found",
      });
    }

    await dbHelpers.updateById("leaderboards", id, {
      rankings: [],
      totalParticipants: 0,
      resetAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    invalidateLeaderboardCaches();
    res.json({
      success: true,
      message: "Leaderboard reset successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/leaderboards/:id/archived
// @desc    Archive/unarchive a leaderboard - Admin
// @access  Private/Admin
router.post("/:id/archive", async (req, res) => {
  try {
    const { id } = req.params;
    const { archive } = req.body;

    const leaderboard = await dbHelpers.findById("leaderboards", id);
    if (!leaderboard) {
      return res.status(404).json({
        success: false,
        message: "Leaderboard not found",
      });
    }

    await dbHelpers.updateById("leaderboards", id, {
      isArchived: archive !== false,
      updatedAt: new Date().toISOString(),
    });

    invalidateLeaderboardCaches();
    res.json({
      success: true,
      message:
        archive !== false ? "Leaderboard archived" : "Leaderboard unarchived",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/leaderboards/admin/stats or /api/admin/leaderboards/stats
// @desc    Get leaderboard statistics - Admin
// @access  Private/Admin
router.get(["/admin/stats", "/stats"], async (req, res) => {
  try {
    const [totalsRes, byTypeRes, byPeriodRes] = await Promise.all([
      pool.query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE is_active IS NOT FALSE)::int AS active,
           COUNT(*) FILTER (WHERE is_published IS TRUE)::int AS published,
           COUNT(*) FILTER (WHERE is_archived IS TRUE)::int AS archived,
           COALESCE(SUM(total_participants), 0)::int AS total_participants
         FROM leaderboards
        WHERE NOT COALESCE(is_deleted, false)`,
      ),
      pool.query(
        `SELECT COALESCE(type, 'unknown') AS key, COUNT(*)::int AS cnt
           FROM leaderboards
          WHERE NOT COALESCE(is_deleted, false)
          GROUP BY 1`,
      ),
      pool.query(
        `SELECT COALESCE(period, 'all-time') AS key, COUNT(*)::int AS cnt
           FROM leaderboards
          WHERE NOT COALESCE(is_deleted, false)
          GROUP BY 1`,
      ),
    ]);

    const t = totalsRes.rows[0] || {};
    const stats = {
      total: Number(t.total) || 0,
      active: Number(t.active) || 0,
      published: Number(t.published) || 0,
      archived: Number(t.archived) || 0,
      totalParticipants: Number(t.total_participants) || 0,
      byType: Object.fromEntries(byTypeRes.rows.map((r) => [r.key, r.cnt])),
      byPeriod: Object.fromEntries(byPeriodRes.rows.map((r) => [r.key, r.cnt])),
    };

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
