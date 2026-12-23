import express from "express";
import {
  pool,
  dbHelpers,
} from "../../infrastructure/database/postgres-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { requireFeatureAvailable } from "../../middleware/featureAvailability.middleware.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// Admin-configured availability gate (SettingsService coming-soon config).
router.use(requireFeatureAvailable("currentAffairs"));

// PERF-02: SQL-level filtering instead of loading all study materials into memory.
// @route   GET /api/current-affairs
router.get("/", async (req, res) => {
  try {
    const {
      date,
      month,
      year,
      limit = 20,
      page = 1,
      category,
      fallback,
    } = req.query;
    const parsedLimit = Math.max(
      1,
      Math.min(100, Number.parseInt(limit, 10) || 20),
    );
    const parsedPage = Math.max(1, Number.parseInt(page, 10) || 1);
    const offset = (parsedPage - 1) * parsedLimit;
    const articleDate = "COALESCE(published_at, created_at)";

    // Build WHERE clause dynamically
    const conditions = ["is_active = true", "is_deleted IS DISTINCT FROM true"];
    const params = [];
    let paramIndex = 1;

    if (category) {
      conditions.push(`category = $${paramIndex}`);
      params.push(category);
      paramIndex++;
    }

    if (date) {
      conditions.push(`DATE(${articleDate}) = $${paramIndex}::date`);
      params.push(date);
      paramIndex++;
    }

    if (month && year) {
      conditions.push(`EXTRACT(MONTH FROM ${articleDate}) = $${paramIndex}`);
      params.push(parseInt(month, 10));
      paramIndex++;
      conditions.push(`EXTRACT(YEAR FROM ${articleDate}) = $${paramIndex}`);
      params.push(parseInt(year, 10));
      paramIndex++;
    }

    const whereClause = conditions.join(" AND ");

    // The dated learner feed may opt in to the existing latest-feed fallback.
    // Restrict this behavior to the date-only first page; other API consumers
    // retain the exact requested filtering/pagination. Count and page share one
    // SQL snapshot and one network round trip (including the latest fallback).
    const allowFallback =
      fallback === "latest" &&
      Boolean(date) &&
      !category &&
      !(month && year) &&
      parsedPage === 1;
    const activeCondition =
      "is_active = true AND is_deleted IS DISTINCT FROM true";
    const listRes = await pool.query(
      `WITH matched_count AS (
         SELECT COUNT(*) AS total FROM current_affairs WHERE ${whereClause}
       ), resolved AS (
         SELECT CASE WHEN ${allowFallback ? "total = 0" : "false"}
                     THEN (SELECT COUNT(*) FROM current_affairs WHERE ${activeCondition})
                     ELSE total END AS list_total,
                ${allowFallback ? "total = 0" : "false"} AS fallback_applied
         FROM matched_count
       )
       SELECT a.*, resolved.list_total, resolved.fallback_applied
       FROM resolved
       LEFT JOIN LATERAL (
         SELECT id, slug, title, content, excerpt, category, image_asset_id,
                is_featured, published_at, ${articleDate} AS date, created_at
         FROM current_affairs
         WHERE (NOT resolved.fallback_applied AND (${whereClause}))
            OR (resolved.fallback_applied AND (${activeCondition}))
         ORDER BY ${articleDate} DESC NULLS LAST, id DESC
         LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
       ) a ON true
       ORDER BY a.date DESC NULLS LAST, a.id DESC`,
      [...params, parsedLimit, offset],
    );
    const total = parseInt(listRes.rows[0]?.list_total, 10) || 0;
    const fallbackApplied = listRes.rows[0]?.fallback_applied === true;
    const articles = listRes.rows
      .filter((row) => row.id != null)
      .map(({ list_total: _total, fallback_applied: _fallback, ...row }) =>
        dbHelpers.toCamel(row),
      );

    res.json({
      success: true,
      data: articles,
      count: articles.length,
      total,
      ...(allowFallback ? { fallbackApplied } : {}),
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        total,
        totalPages: Math.ceil(total / parsedLimit),
      },
    });
  } catch (error) {
    logger.error("Get current affairs error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
