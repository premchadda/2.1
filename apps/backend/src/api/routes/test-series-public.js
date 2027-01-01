import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import responseCache from "../../middleware/responseCache.js";
import { readQuery } from "../../../config/database-replicas.js";
import logger from "../../infrastructure/logger/logger.js";

import { enrichPublicSeriesCounts, publicSeriesVisibility } from "../../modules/tests/publicCatalogCounts.js";

const router = express.Router();

// @route   GET /api/test-series — paginated, cached, read-replica, projected fields
router.get(
  "/",
  responseCache({
    ttl: 60,
    prefix: "res:public:test-series:",
    userScoped: false,
  }),
  async (req, res) => {
    try {
      const { page = 1, limit = 50, isPro } = req.query;
      const parsedPage = Math.max(1, parseInt(page, 10) || 1);
      const parsedLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 50));
      const offset = (parsedPage - 1) * parsedLimit;

      const conditions = [
        publicSeriesVisibility(),
      ];
      const filterParams = [];
      if (isPro === "true" || isPro === "false") {
        filterParams.push(isPro === "true");
        conditions.push(`is_pro = $${filterParams.length}`);
      }
      const whereClause = `WHERE ${conditions.join(" AND ")}`;

      // Use read replica + projected columns + pagination (improved, backward compatible)
      const countRes = await readQuery(
        `SELECT COUNT(*) as total FROM test_series ${whereClause}`,
        filterParams,
      );
      const total = parseInt(countRes.rows[0].total, 10) || 0;

      const seriesRes = await readQuery(
        `SELECT id, title, slug, description, is_pro, is_active, price, exam_category_id, created_at, updated_at, banner_asset_id
       FROM test_series ${whereClause}
       ORDER BY created_at DESC LIMIT $${filterParams.length + 1} OFFSET $${filterParams.length + 2}`,
        [...filterParams, parsedLimit, offset],
      );
      const series = await enrichPublicSeriesCounts(
        seriesRes.rows.map((row) => dbHelpers.toCamel(row)),
        readQuery,
      );

      res.json({
        success: true,
        data: series,
        count: series.length,
        total,
        pagination: {
          page: parsedPage,
          limit: parsedLimit,
          total,
          totalPages: Math.ceil(total / parsedLimit),
        },
      });
    } catch (error) {
      logger.error("Get test series error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

export default router;
