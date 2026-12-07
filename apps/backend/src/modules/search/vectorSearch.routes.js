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
import { checkTokenBudget, estimateTokens } from "../ai/aiMentor.routes.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import vectorSearchService from "./vectorSearch.service.js";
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

router.post("/semantic", protect, aiRateLimiter, async (req, res) => {
  try {
    const { query, difficulty, topicId, subject, limit, threshold } = req.body;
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

    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50);
    const parsedThreshold = parseFloat(threshold);
    const safeThreshold = Number.isFinite(parsedThreshold)
      ? Math.min(Math.max(parsedThreshold, 0.3), 1.0)
      : 0.6;

    const results = await vectorSearchService.semanticSearch(query, {
      difficulty,
      topicId,
      subject,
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

router.get("/similar/:questionId", protect, aiRateLimiter, async (req, res) => {
  try {
    const { limit, threshold } = req.query;
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 50);
    const parsedThreshold = parseFloat(threshold);
    const safeThreshold = Number.isFinite(parsedThreshold)
      ? Math.min(Math.max(parsedThreshold, 0.3), 1.0)
      : 0.7;

    const results = await vectorSearchService.findSimilar(
      req.params.questionId,
      {
        limit: safeLimit,
        threshold: safeThreshold,
        canAccessPro: EntitlementService.isPro(req.user),
        isAdmin: req.user?.role === "admin",
      },
    );
    res.json({ success: true, data: results });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/by-description", protect, aiRateLimiter, async (req, res) => {
  try {
    const { description, difficulty, topicId, subject, limit } = req.body;
    if (!description) {
      return res
        .status(400)
        .json({ success: false, message: "Description is required" });
    }
    if (!(await checkTokenBudget(req.user.id, estimateTokens(description)))) {
      return res
        .status(429)
        .json({ success: false, error: "Daily token budget exceeded." });
    }

    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 50);

    const results = await vectorSearchService.findByDescription(description, {
      difficulty,
      topicId,
      subject,
      limit: safeLimit,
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

router.post(
  "/index/:questionId",
  ...adminGuard,
  aiRateLimiter,
  async (req, res, next) => {
    // Registered before POST /index/batch and POST /index/all-unindexed: forward
    // those literals so they are not parsed as a question id (both were
    // unreachable — /api/search/vector/index/batch returned a 400 instead).
    if (["batch", "all-unindexed"].includes(req.params.questionId))
      return next();
    try {
      const result = await vectorSearchService.indexQuestion(
        req.params.questionId,
      );
      res.json({ success: true, data: result });
    } catch (error) {
      res
        .status(400)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.post("/index/batch", ...adminGuard, aiRateLimiter, async (req, res) => {
  try {
    const { questionIds } = req.body;
    if (!questionIds || !Array.isArray(questionIds)) {
      return res.status(400).json({
        success: false,
        message: "questionIds array is required",
      });
    }

    // Cap parity with questionSearch /index/bulk (50/page): slice oversized
    // batches and surface truncated so callers page the remainder.
    const requested = questionIds.length;
    const limit = 50;
    const truncated = requested > limit;
    const results = await vectorSearchService.indexBatch(
      truncated ? questionIds.slice(0, limit) : questionIds,
    );
    res.json({ success: true, data: { ...results, truncated } });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post(
  "/index/all-unindexed",
  ...adminGuard,
  aiRateLimiter,
  async (req, res) => {
    try {
      // Cursor params (15): afterId/maxPages passthrough to the service.
      const { limit, afterId, afterCursor, maxPages } = req.body;
      const results = await vectorSearchService.indexAllUnindexed(
        parseInt(limit) || 100,
        afterId ?? afterCursor ?? null,
        parseInt(maxPages) || 10,
      );
      res.json({ success: true, data: results });
    } catch (error) {
      res
        .status(400)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.get("/stats", ...adminGuard, aiRateLimiter, async (req, res) => {
  try {
    const stats = await vectorSearchService.getStats();
    const hasPgvector = await vectorSearchService.checkPgvector();
    res.json({ success: true, data: { ...stats, hasPgvector } });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
