import express from "express";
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
import { aiRateLimiter } from "../../middleware/aiRateLimiter.js";
import { checkTokenBudget, estimateTokens } from "./aiMentor.routes.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import embeddingService from "./embeddingService.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const router = express.Router();

const adminGuard = [
  restrictAdminOrigin,
  validateAdminApiKey,
  protect,
  admin,
  loadAdminPermissions,
  requireAdminPermission,
  (req, res, next) => {
    if (req.method === "GET" && !req.path.match(/\/[^/]+\/[^/]+$/)) {
      return next();
    }
    return auditMiddleware({ includeBody: true })(req, res, next);
  },
];

/**
 * POST /api/embeddings/search
 * Search for similar content using semantic search
 */
router.post("/search", protect, aiRateLimiter, async (req, res) => {
  try {
    const { query, contentType, limit, threshold } = req.body;
    if (!query) {
      return res
        .status(400)
        .json({ success: false, message: "Query is required" });
    }
    if (!(await checkTokenBudget(req.user.id, estimateTokens(query)))) {
      return res
        .status(429)
        .json({ success: false, error: "Daily token budget exceeded." });
    }

    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);
    const parsedThreshold = parseFloat(threshold);
    const safeThreshold = Number.isFinite(parsedThreshold)
      ? Math.min(Math.max(parsedThreshold, 0.3), 1.0)
      : 0.6;

    const results = await embeddingService.searchSimilar(query, contentType, {
      limit: safeLimit,
      threshold: safeThreshold,
      canAccessPro: EntitlementService.isPro(req.user),
      isAdmin: req.user?.role === "admin",
    });
    res.json({ success: true, data: results });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * POST /api/embeddings/index
 * Index content (admin only)
 */
router.post("/index", ...adminGuard, aiRateLimiter, async (req, res) => {
  try {
    const { contentType, contentId, text } = req.body;
    if (!contentType || !contentId) {
      return res.status(400).json({
        success: false,
        message: "contentType and contentId are required",
      });
    }

    const result = await embeddingService.indexContent(
      contentType,
      parseInt(contentId),
      text,
    );
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * POST /api/embeddings/index/batch
 * Index multiple content items (admin only)
 */
router.post("/index/batch", ...adminGuard, aiRateLimiter, async (req, res) => {
  try {
    const { items } = req.body;
    if (!items || !Array.isArray(items)) {
      return res.status(400).json({
        success: false,
        message: "items array is required",
      });
    }
    // Bulk cap (18): slice to 50 with an explicit truncated flag.
    const truncated = items.length > 50;
    const capped = truncated ? items.slice(0, 50) : items;

    const results = await embeddingService.indexBatch(capped);
    res.json({ success: true, data: { ...results, truncated } });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * POST /api/embeddings/index/all-unindexed
 * Index all unindexed content of a specific type (admin only)
 */
router.post(
  "/index/all-unindexed",
  ...adminGuard,
  aiRateLimiter,
  async (req, res) => {
    try {
      const { contentType, limit, afterId, maxPages } = req.body;
      if (!contentType) {
        return res.status(400).json({
          success: false,
          message: "contentType is required",
        });
      }

      const results = await embeddingService.indexAllUnindexed(
        contentType,
        parseInt(limit) || 100,
        parseInt(maxPages) || 10,
        parseInt(afterId) || 0,
      );
      res.json({ success: true, data: results });
    } catch (error) {
      res
        .status(400)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

/**
 * GET /api/embeddings/stats
 * Get embedding statistics (admin only)
 */
router.get("/stats", ...adminGuard, aiRateLimiter, async (req, res) => {
  try {
    const stats = await embeddingService.getStats();
    const hasPgvector = await embeddingService.checkPgvector();
    res.json({ success: true, data: { ...stats, hasPgvector } });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * DELETE /api/embeddings/:contentType/:contentId
 * Delete embedding for specific content (admin only)
 */
router.delete(
  "/:contentType/:contentId",
  ...adminGuard,
  aiRateLimiter,
  async (req, res) => {
    try {
      const { contentType, contentId } = req.params;
      await embeddingService.deleteEmbedding(contentType, parseInt(contentId));
      res.json({ success: true, message: "Embedding deleted" });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

/**
 * GET /api/embeddings/:contentType/:contentId
 * Get embedding for specific content (admin only)
 */
router.get(
  "/:contentType/:contentId",
  ...adminGuard,
  aiRateLimiter,
  async (req, res) => {
    try {
      const { contentType, contentId } = req.params;
      const embedding = await embeddingService.getEmbedding(
        contentType,
        parseInt(contentId),
      );
      res.json({ success: true, data: embedding });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

export default router;
