import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { optionalAuth } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { findTestByIdentifier } from "../../shared/utils/test-utils.js";
import { findSeriesByIdentifier } from "../../modules/tests/test.helpers.js";
import { getInternalId } from "../../shared/utils/identifier-utils.js";
import { parseNumericId } from "../../shared/utils/db-utils.js";

const router = express.Router();

// SEC-08: Public leaderboards endpoint - anonymize user data to prevent PII exposure
// @route   GET /api/leaderboards
router.get("/", optionalAuth, async (req, res) => {
  try {
    const { testId, seriesId, examId, limit = 50 } = req.query;
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    const currentUserId = req.user ? String(req.user.id) : null;

    // Resolve external identifiers (public_id like tst_... or slug like ssc-cgl-2026-tier-2)
    // to internal integer PKs before querying PostgreSQL INTEGER FK columns.
    const [resolvedTest, resolvedSeries] = await Promise.all([
      testId
        ? findTestByIdentifier(String(testId), dbHelpers)
        : Promise.resolve(null),
      seriesId
        ? findSeriesByIdentifier(String(seriesId))
        : Promise.resolve(null),
    ]);

    const resolvedTestId = testId
      ? parseNumericId(getInternalId(resolvedTest) ?? testId)
      : null;
    const resolvedSeriesId = seriesId
      ? parseNumericId(getInternalId(resolvedSeries) ?? seriesId)
      : null;
    const resolvedExamId = examId ? parseNumericId(examId) : null;

    // If a filter identifier was explicitly passed but doesn't resolve to a valid record,
    // return an empty result cleanly instead of passing non-integer strings to Postgres.
    if (
      (testId && !resolvedTestId) ||
      (seriesId && !resolvedSeriesId) ||
      (examId && !resolvedExamId)
    ) {
      return res.json({ success: true, data: [], count: 0, source: "empty" });
    }

    // 1. Check for an explicit admin-curated leaderboard config row (non-empty rankings JSONB)
    if (resolvedTestId && !resolvedSeriesId) {
      try {
        const { rows: configRows } = await pool.query(
          `SELECT id, rankings
           FROM leaderboards
           WHERE test_id = $1
             AND user_id IS NULL
             AND COALESCE(is_active, true) = true
             AND COALESCE(is_deleted, false) = false
             AND jsonb_array_length(COALESCE(rankings, '[]'::jsonb)) > 0
           ORDER BY id DESC
           LIMIT 1`,
          [resolvedTestId],
        );

        if (configRows.length > 0 && Array.isArray(configRows[0].rankings)) {
          const rawRankings = configRows[0].rankings;
          const anonymizedRankings = [...rawRankings]
            .sort((a, b) => (a.rank || 0) - (b.rank || 0))
            .slice(0, parsedLimit)
            .map((r, idx) => {
              const rank = r.rank || idx + 1;
              const isCurrentUser = Boolean(
                currentUserId && String(r.userId) === currentUserId,
              );
              return {
                rank,
                name: isCurrentUser && r.name ? r.name : `Student #${rank}`,
                score: r.score,
                percentile: r.percentile,
                testsCompleted: r.testsCompleted,
                accuracy: r.accuracy,
                isPro: Boolean(r.isPro),
                isCurrentUser,
              };
            });

          return res.json({
            success: true,
            data: anonymizedRankings,
            count: anonymizedRankings.length,
            totalParticipants: rawRankings.length,
            source: "curated",
          });
        }
      } catch {
        // Non-fatal: fall through to attempt-based ranking calculation
      }
    }

    // 2. Compute rankings from completed attempts with one indexed JOIN query
    // (avoids heavy `results` view, JSONB `answers` blobs, and N+1 user lookups).
    const conditions = [
      `(a.is_completed = true OR a.submitted_at IS NOT NULL OR a.status IN ('completed', 'submitted', 'Completed', 'Submitted'))`,
    ];
    const params = [];

    if (resolvedTestId) {
      params.push(resolvedTestId);
      conditions.push(`a.test_id = $${params.length}`);
    }
    if (resolvedSeriesId) {
      params.push(resolvedSeriesId);
      conditions.push(`t.series_id = $${params.length}`);
    }
    if (resolvedExamId) {
      params.push(resolvedExamId);
      conditions.push(`t.exam_id = $${params.length}`);
    }

    const { rows: attemptRows } = await pool.query(
      `SELECT
         a.user_id,
         COALESCE(a.score, 0)::numeric AS score,
         COALESCE(a.accuracy, 0)::numeric AS accuracy,
         COALESCE(a.time_spent, a.total_time_spent) AS time_spent,
         u.name AS user_name,
         COALESCE(
           NULLIF(to_jsonb(u)->>'is_pro', '')::boolean,
           NULLIF(to_jsonb(u)->>'is_pro_user', '')::boolean,
           false
         ) AS is_pro
       FROM attempts a
       LEFT JOIN tests t ON t.id = a.test_id
       LEFT JOIN users u ON u.id = a.user_id
       WHERE ${conditions.join(" AND ")}
         AND a.user_id IS NOT NULL
       ORDER BY COALESCE(a.score, 0)::numeric DESC,
                COALESCE(a.time_spent, a.total_time_spent, 999999) ASC
       LIMIT 2000`,
      params,
    );

    if (!attemptRows || attemptRows.length === 0) {
      return res.json({ success: true, data: [], count: 0, source: "empty" });
    }

    // Deduplicate to each user's best attempt (or count completed tests)
    const userBestMap = new Map();
    for (const row of attemptRows) {
      const uid = String(row.user_id);
      const score = parseFloat(row.score) || 0;
      const accuracy = parseFloat(row.accuracy) || 0;
      const timeVal =
        row.time_spent !== null &&
        row.time_spent !== undefined &&
        !Number.isNaN(Number(row.time_spent))
          ? Number(row.time_spent)
          : Infinity;

      const existing = userBestMap.get(uid);
      if (!existing) {
        userBestMap.set(uid, {
          userId: uid,
          name: row.user_name || null,
          isPro: Boolean(row.is_pro),
          score,
          accuracy,
          timeSpent: timeVal,
          testsCompleted: 1,
        });
      } else {
        existing.testsCompleted += 1;
        if (
          score > existing.score ||
          (score === existing.score && timeVal < existing.timeSpent)
        ) {
          existing.score = score;
          existing.accuracy = accuracy;
          existing.timeSpent = timeVal;
        }
      }
    }

    const sortedBest = Array.from(userBestMap.values()).sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.timeSpent - b.timeSpent;
    });

    const totalParticipants = sortedBest.length;
    const rankings = sortedBest.slice(0, parsedLimit).map((entry, index) => {
      const rank = index + 1;
      const participantsBelow = totalParticipants - rank;
      const realPercentile =
        totalParticipants > 1
          ? ((participantsBelow / totalParticipants) * 100).toFixed(1)
          : "100.0";
      const isCurrentUser = Boolean(
        currentUserId && entry.userId === currentUserId,
      );

      return {
        rank,
        name: isCurrentUser && entry.name ? entry.name : `Student #${rank}`,
        score: entry.score.toFixed(2),
        percentile: realPercentile,
        testsCompleted: entry.testsCompleted,
        accuracy: Math.round(entry.accuracy),
        isPro: entry.isPro,
        isCurrentUser,
      };
    });

    return res.json({
      success: true,
      data: rankings,
      count: rankings.length,
      totalParticipants,
      source: "calculated",
    });
  } catch (error) {
    console.error("Get leaderboards error:", error);
    return res
      .status(500)
      .json({ success: false, message: "Internal server error" });
  }
});

// @route   GET /api/leaderboards/:id
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { page = 1, limit = 50 } = req.query;
    const numericId = parseNumericId(id);

    if (!numericId) {
      return res
        .status(404)
        .json({ success: false, message: "Leaderboard not found" });
    }

    const leaderboard = await dbHelpers.findById("leaderboards", numericId);

    if (!leaderboard || leaderboard.isActive === false) {
      return res
        .status(404)
        .json({ success: false, message: "Leaderboard not found" });
    }

    const rankings = leaderboard.rankings || [];
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(Math.max(1, parseInt(limit, 10) || 50), 200);
    const startIndex = (pageNum - 1) * limitNum;
    const endIndex = startIndex + limitNum;
    const paginatedRankings = [...rankings]
      .sort((a, b) => (a.rank || 0) - (b.rank || 0))
      .slice(startIndex, endIndex);

    return res.json({
      success: true,
      data: {
        ...leaderboard,
        rankings: paginatedRankings,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total: rankings.length,
          totalPages: Math.ceil(rankings.length / limitNum),
        },
      },
    });
  } catch (error) {
    console.error("Get leaderboard error:", error);
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
