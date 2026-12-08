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
    const { date, month, year, limit = 20, page = 1, category } = req.query;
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

    // Get total count
    const countRes = await pool.query(
      `SELECT COUNT(*) as total FROM current_affairs WHERE ${whereClause}`,
      params,
    );
    const total = parseInt(countRes.rows[0].total, 10) || 0;

    // Fetch paginated results sorted by date descending
    const articlesRes = await pool.query(
      `SELECT id, slug, title, content, excerpt, category, image_asset_id,
              is_featured, published_at, ${articleDate} AS date, created_at
       FROM current_affairs WHERE ${whereClause}
       ORDER BY ${articleDate} DESC NULLS LAST, id DESC
       LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, parsedLimit, offset],
    );

    const articles = articlesRes.rows.map((row) => dbHelpers.toCamel(row));

    res.json({
      success: true,
      data: articles,
      count: articles.length,
      total,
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
