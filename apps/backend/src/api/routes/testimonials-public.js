import express from "express";
import {
  pool,
  dbHelpers,
} from "../../infrastructure/database/postgres-helpers.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// @route   GET /api/testimonials
router.get("/", async (req, res) => {
  try {
    const parsedLimit = Number.parseInt(req.query?.limit, 10);
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(20, Math.max(1, parsedLimit))
      : 10;
    const result = await pool.query(
      "SELECT id, name, role, avatar, content, rating, is_active, display_order, created_at, updated_at, public_id FROM testimonials WHERE is_active = true AND COALESCE(is_deleted, false) = false ORDER BY display_order NULLS LAST, created_at DESC LIMIT $1",
      [limit],
    );
    const testimonials = result.rows.map((row) => dbHelpers.toCamel(row));
    res.json({ success: true, data: testimonials });
  } catch (err) {
    logger.error("Testimonials fetch error:", err);
    res.json({ success: true, data: [] });
  }
});

export default router;
