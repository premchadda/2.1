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
import aiExplanationService from "./aiExplanation.service.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const router = express.Router();

router.use(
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
);

router.post(
  "/generate/:questionId",
  protect,
  admin,
  aiRateLimiter,
  async (req, res) => {
    try {
      const result = await aiExplanationService.generateExplanation(
        req.params.questionId,
        {
          ...req.body,
          userId: req.user.id,
        },
      );
      res.json({ success: true, data: result });
    } catch (error) {
      res
        .status(400)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.post(
  "/generate-bulk",
  protect,
  admin,
  aiRateLimiter,
  async (req, res) => {
    try {
      const { questionIds, options } = req.body;
      if (!questionIds || !Array.isArray(questionIds)) {
        return res.status(400).json({
          success: false,
          message: "questionIds array is required",
        });
      }

      const result = await aiExplanationService.generateBulk(questionIds, {
        ...options,
        userId: req.user.id,
      });
      res.json({ success: true, data: result });
    } catch (error) {
      // Cost-bomb guard surfaces its estimate so the caller can confirm.
      if (error?.code === "BULK_CONFIRM_REQUIRED") {
        return res.status(400).json({
          success: false,
          code: error.code,
          message: sanitizeErrorMessage(error),
          estimatedTokens: error.estimatedTokens,
          estimatedCostUsd: error.estimatedCostUsd,
        });
      }
      res
        .status(400)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.post(
  "/improve/:questionId",
  protect,
  admin,
  aiRateLimiter,
  async (req, res) => {
    try {
      const result = await aiExplanationService.improveExplanation(
        req.params.questionId,
        req.body.instructions,
        { ...req.body, userId: req.user.id },
      );
      res.json({ success: true, data: result });
    } catch (error) {
      res
        .status(400)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.post(
  "/generate-hindi/:questionId",
  protect,
  admin,
  aiRateLimiter,
  async (req, res) => {
    try {
      const result = await aiExplanationService.generateHindiExplanation(
        req.params.questionId,
        {
          ...req.body,
          userId: req.user.id,
        },
      );
      res.json({ success: true, data: result });
    } catch (error) {
      res
        .status(400)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.get("/stats", protect, admin, aiRateLimiter, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const stats = await aiExplanationService.getUsageStats(startDate, endDate);
    res.json({ success: true, data: stats });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/model-stats", protect, admin, aiRateLimiter, async (req, res) => {
  try {
    const stats = await aiExplanationService.getModelStats();
    res.json({ success: true, data: stats });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
