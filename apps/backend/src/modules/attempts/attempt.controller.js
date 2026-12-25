import express from "express";
import { attemptService } from "./attempt.service.js";
import { isAdaptiveAttempt } from "./attemptMode.js";
import { protect } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const router = express.Router();

// Preserve the service-layer status (409 for closed/expired attempts) instead
// of collapsing every failure into a 500, matching the canonical attempt routes.
const sendServiceError = (res, error) => {
  const status = error?.statusCode || error?.status || 500;
  res.status(status).json({
    success: false,
    ...(error?.code ? { code: error.code } : {}),
    message: sanitizeErrorMessage(error),
  });
};

router.post("/start", protect, (req, res) => {
  res.status(410).json({
    success: false,
    code: "ENDPOINT_DEPRECATED",
    message:
      "POST /api/attempt/start is deprecated. Use POST /api/tests/:testId/start instead.",
  });
});

router.post("/save-progress", protect, async (req, res) => {
  try {
    await attemptService.saveProgress(
      req.user.id,
      req.body.attemptId,
      req.body,
    );
    res.json({ success: true, message: "Progress saved" });
  } catch (error) {
    sendServiceError(res, error);
  }
});

router.post("/pause", protect, async (req, res) => {
  try {
    await attemptService.pause(req.user.id, req.body.attemptId);
    res.json({ success: true, message: "Attempt paused" });
  } catch (error) {
    sendServiceError(res, error);
  }
});

router.post("/resume", protect, async (req, res) => {
  try {
    await attemptService.resume(req.user.id, req.body.attemptId);
    res.json({ success: true, message: "Attempt resumed" });
  } catch (error) {
    sendServiceError(res, error);
  }
});

router.get("/:attemptId/state", protect, async (req, res) => {
  try {
    const state = await attemptService.getState(req.params.attemptId);
    if (!state || (state.userId !== req.user.id && req.user.role !== "admin")) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }
    res.json({ success: true, data: state });
  } catch (error) {
    sendServiceError(res, error);
  }
});

router.post("/:attemptId/event", protect, async (req, res) => {
  try {
    const state = await attemptService.getState(req.params.attemptId);
    if (!state || state.userId !== req.user.id) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }
    if (isAdaptiveAttempt(state)) {
      return res.status(409).json({
        success: false,
        code: "ADAPTIVE_ATTEMPT",
        message: "Adaptive sessions must use the adaptive assessment endpoints",
      });
    }
    // Same integrity gate as the canonical POST /api/attempt/:id/event:
    // revoked/expired attempts are under administrative control and accept no
    // further client events (submitted/completed still allow a final flush).
    const eventStatus = String(state.status || "").toLowerCase();
    if (["revoked", "expired"].includes(eventStatus)) {
      return res.status(409).json({
        success: false,
        code: "ATTEMPT_CLOSED",
        message: "Attempt is closed and no longer accepts events",
      });
    }
    await attemptService.logEvent(
      req.params.attemptId,
      req.body.eventType,
      req.body.eventData,
    );
    res.json({ success: true, message: "Event logged" });
  } catch (error) {
    sendServiceError(res, error);
  }
});

export default router;
