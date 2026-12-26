import express from "express";
import { EntitlementService } from "../../services/EntitlementService.js";
import { protect } from "../../middleware/auth.middleware.js";
import smartRevisionService from "./smartRevision.service.js";
import {
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const invalidateSmartRevisionCache = () => {
  Promise.allSettled([invalidateResponseCache("smart-revision-due")]).catch(
    () => {},
  );
};

const router = express.Router();

router.post("/generate-plan", protect, async (req, res) => {
  try {
    const { days } = req.body;
    const result = await smartRevisionService.generateRevisionPlan(
      req.user.id,
      {
        days: parseInt(days) || 14,
        isPro: EntitlementService.isPro(req.user),
      },
    );
    invalidateSmartRevisionCache();
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/add", protect, async (req, res) => {
  try {
    const { questionId, priority } = req.body;
    if (!questionId) {
      return res
        .status(400)
        .json({ success: false, message: "questionId is required" });
    }

    const result = await smartRevisionService.addToRevisionQueue(
      req.user.id,
      questionId,
      priority || "medium",
      EntitlementService.isPro(req.user),
    );
    invalidateSmartRevisionCache();
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get(
  "/due",
  protect,
  async (req, res) => {
    try {
      res.set("Cache-Control", "private, no-store");
      const questions = await smartRevisionService.getDueRevisions(req.user.id, EntitlementService.isPro(req.user));
      res.json({ success: true, data: questions });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.post("/complete", protect, async (req, res) => {
  try {
    const { questionId, remembered } = req.body;
    if (!questionId) {
      return res
        .status(400)
        .json({ success: false, message: "questionId is required" });
    }

    const result = await smartRevisionService.completeRevision(
      req.user.id,
      questionId,
      remembered !== false,
    );
    invalidateSmartRevisionCache();
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/wrong-questions", protect, async (req, res) => {
  try {
    const questions = await smartRevisionService.getWrongQuestions(req.user.id, EntitlementService.isPro(req.user));
    res.json({ success: true, data: questions });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/mistakes/practice-session", protect, async (req, res) => {
  try {
    const { testId, subjectId, limit } = req.query;
    const questions = await smartRevisionService.getMistakePracticeQuestions(
      req.user.id,
      {
        testId,
        subjectId,
        limit: parseInt(limit, 10) || 25,
        isPro: EntitlementService.isPro(req.user),
      },
    );
    res.json({ success: true, data: questions, total: questions.length });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Consumed by frontend aiAPI.getRevisionStats() (SpacedRepetition.jsx).
// Keep this above any future '/:id' style route so it is not shadowed.
router.get("/stats", protect, async (req, res) => {
  try {
    const stats = await smartRevisionService.getRevisionStats(req.user.id);
    res.json({ success: true, data: stats });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
