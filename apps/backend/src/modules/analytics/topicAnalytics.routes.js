import express from "express";
import { protect, admin } from "../../middleware/auth.middleware.js";
import topicAnalyticsService from "./topicAnalytics.service.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const router = express.Router();

// Global topic engagement & comparative analytics are admin-only
router.use(protect, admin);

router.get("/:topicId/overview", protect, async (req, res) => {
  try {
    const overview = await topicAnalyticsService.getTopicOverview(
      req.params.topicId,
    );
    if (!overview) {
      return res
        .status(404)
        .json({ success: false, message: "Topic not found" });
    }
    res.json({ success: true, data: overview });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:topicId/questions", protect, async (req, res) => {
  try {
    const analytics = await topicAnalyticsService.getQuestionAnalytics(
      req.params.topicId,
    );
    res.json({ success: true, data: analytics });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:topicId/engagement", protect, async (req, res) => {
  try {
    const engagement = await topicAnalyticsService.getUserEngagement(
      req.params.topicId,
    );
    res.json({ success: true, data: engagement });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:topicId/difficulty", protect, async (req, res) => {
  try {
    const distribution = await topicAnalyticsService.getDifficultyDistribution(
      req.params.topicId,
    );
    res.json({ success: true, data: distribution });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:topicId/trends", protect, async (req, res) => {
  try {
    const parsedDays = parseInt(req.query.days, 10);
    const days = Number.isFinite(parsedDays)
      ? Math.min(365, Math.max(1, parsedDays))
      : 30;
    const trends = await topicAnalyticsService.getPerformanceTrends(
      req.params.topicId,
      days,
    );
    res.json({ success: true, data: trends });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:topicId/dashboard", protect, async (req, res) => {
  try {
    const summary = await topicAnalyticsService.getDashboardSummary(
      req.params.topicId,
    );
    res.json({ success: true, data: summary });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/comparative", protect, async (req, res) => {
  try {
    const { topicIds } = req.body;
    if (!topicIds || !Array.isArray(topicIds) || topicIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "topicIds array is required",
      });
    }
    if (topicIds.length > 50) {
      return res.status(400).json({
        success: false,
        message: "topicIds array is capped at 50 entries",
      });
    }
    const validIds = topicIds
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (validIds.length !== topicIds.length) {
      return res.status(400).json({
        success: false,
        message: "topicIds must contain positive integers",
      });
    }
    const analytics =
      await topicAnalyticsService.getComparativeAnalytics(validIds);
    res.json({ success: true, data: analytics });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
