import express from "express";
import {
  protect,
  admin,
  optionalAuth,
} from "../../middleware/auth.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimiterFactory.js";
import liveMockService, {
  anonymizeLiveLeaderboardRows,
} from "./liveMock.service.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { EntitlementService } from "../../services/EntitlementService.js";

import {
  isComingSoonAnnouncement,
  toAnnouncementDTO,
} from "../tests/publicCatalogCounts.js";
const router = express.Router();
const livePublicDTO = (session) =>
  isComingSoonAnnouncement(session)
    ? toAnnouncementDTO({
        ...session,
        isComingSoon: true,
        isLive: true,
        type: "live-tests",
        status: session.test_status ?? session.status,
        liveTestId: session.id,
      })
    : session;

const liveTestLimiter = createRateLimiter("moderate");

const requireLiveTestEntitlement = async (req, res) => {
  const session = await liveMockService.getById(req.params.id);
  if (!session) {
    res.status(404).json({ success: false, message: "Live test not found" });
    return false;
  }
  const test = await dbHelpers.findOne("tests", { id: session.test_id });
  // Fail closed: an unresolvable test row must never skip the entitlement
  // check (that would turn a data mismatch into an authorization bypass).
  if (!test) {
    res.status(404).json({ success: false, message: "Live test not found" });
    return false;
  }
  const entitlement = EntitlementService.getTestEntitlement(req.user, test);
  if (!entitlement.canAttempt) {
    res.status(403).json({
      success: false,
      code: entitlement.reason || "PRO_REQUIRED",
      requiresPro: entitlement.requiresPro,
      message: entitlement.message || "Pro Pass required for this test",
    });
    return false;
  }
  return true;
};

router.get("/", async (req, res) => {
  try {
    const { limit } = req.query;
    const tests = await liveMockService.getUpcoming(parseInt(limit) || 20);
    res.json({ success: true, data: tests.map(livePublicDTO) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/upcoming", async (req, res) => {
  try {
    const { limit } = req.query;
    const tests = await liveMockService.getUpcoming(parseInt(limit) || 20);
    res.json({ success: true, data: tests.map(livePublicDTO) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/active", async (req, res) => {
  try {
    const test = await liveMockService.getActive();
    res.json({ success: true, data: test ? livePublicDTO(test) : null });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/registrations", protect, async (req, res) => {
  try {
    const { rows } = await dbHelpers.pool.query(
      `SELECT DISTINCT t.id, t.public_id, t.slug, a.metadata->>'liveSessionId' AS live_session_id
        FROM attempts a JOIN tests t ON t.id=a.test_id
        WHERE a.user_id=$1 AND a.is_active=true AND NOT COALESCE(a.is_deleted,false)
          AND a.metadata->>'liveSessionId' IS NOT NULL
          AND LOWER(COALESCE(a.status,'')) NOT IN ('abandoned','revoked')`,
      [req.user.id],
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ success: true, data: rows });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const test = await liveMockService.getById(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Live test not found" });
    }
    if (
      test.test_is_active === false ||
      (test.test_status &&
        !["published", "active", "scheduled", "live"].includes(
          test.test_status,
        ))
    ) {
      return res
        .status(404)
        .json({ success: false, message: "Live test not found" });
    }
    res.json({ success: true, data: livePublicDTO(test) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/", protect, admin, async (req, res) => {
  try {
    const session = await liveMockService.createSession(req.body);
    res.status(201).json({ success: true, data: session });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/:id/register", protect, liveTestLimiter, async (req, res) => {
  try {
    if (!(await requireLiveTestEntitlement(req, res))) return;
    const result = await liveMockService.register(req.user.id, req.params.id);
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/:id/start", protect, liveTestLimiter, async (req, res) => {
  try {
    if (!(await requireLiveTestEntitlement(req, res))) return;
    const result = await liveMockService.startAttempt(
      req.user.id,
      req.params.id,
      { answerProtocol: req.body?.answerProtocol },
    );
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error?.statusCode || 400).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message: sanitizeErrorMessage(error),
    });
  }
});

router.post("/:id/submit", protect, liveTestLimiter, async (req, res) => {
  try {
    if (!(await requireLiveTestEntitlement(req, res))) return;
    const { answers, attemptId, answerVersions } = req.body ?? {};
    const result = await liveMockService.submitAttempt(
      req.user.id,
      req.params.id,
      answers,
      { attemptId, answerVersions },
    );
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error?.statusCode || 400).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message: sanitizeErrorMessage(error),
    });
  }
});

// Alias for frontend attempt submission (LiveTestInterface:46)
router.post("/:id/attempt", protect, async (req, res) => {
  try {
    if (!(await requireLiveTestEntitlement(req, res))) return;
    const { answers, attemptId, answerVersions } = req.body ?? {};
    const result = await liveMockService.submitAttempt(
      req.user.id,
      req.params.id,
      answers || req.body,
      { attemptId, answerVersions },
    );
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(error?.statusCode || 400).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message: sanitizeErrorMessage(error),
    });
  }
});

// Endpoint for saving in-progress answers during live test
router.post("/:id/save-answer", protect, async (req, res) => {
  try {
    if (!(await requireLiveTestEntitlement(req, res))) return;
    const result = await liveMockService.saveAnswer(
      req.user.id,
      req.params.id,
      req.body ?? {},
    );
    if (result && result.success === false) {
      return res.status(result.statusCode || 409).json(result);
    }
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(error?.statusCode || 400).json({
      success: false,
      ...(error?.code ? { code: error.code } : {}),
      message: sanitizeErrorMessage(error),
    });
  }
});

// Endpoint for live rank updates (LiveTestInterface:31)
// Owner-only read: getResults() scopes by req.user.id, and an attempt owner
// may always reopen their own rank even after their Pro pass expires.
router.get("/:id/live-rank", protect, async (req, res) => {
  try {
    const results = await liveMockService.getResults(
      req.user.id,
      req.params.id,
    );
    if (!results) {
      return res.status(404).json({
        success: false,
        message: "Live rank is not available until you have a completed result",
      });
    }
    return res.json({ success: true, data: results });
  } catch (error) {
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:id/leaderboard", optionalAuth, async (req, res) => {
  try {
    const leaderboard = await liveMockService.getLeaderboard(req.params.id);
    res.json({
      success: true,
      data: anonymizeLiveLeaderboardRows(leaderboard, req.user?.id ?? null),
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Owner-only read: no current entitlement is required to reopen a past
// result. getResults() scopes the query to req.user.id, withholds review
// data until result_time, and returns null for a non-owner.
router.get("/:id/results", protect, async (req, res) => {
  try {
    const results = await liveMockService.getResults(
      req.user.id,
      req.params.id,
    );
    if (!results) {
      return res.status(404).json({
        success: false,
        message: "Live result not available",
      });
    }
    res.json({ success: true, data: results });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Alias for singular result (LiveTestResults:19)
router.get("/:id/result", protect, async (req, res) => {
  try {
    const results = await liveMockService.getResults(
      req.user.id,
      req.params.id,
    );
    if (!results) {
      return res.status(404).json({
        success: false,
        message: "Live result not available",
      });
    }
    res.json({ success: true, data: results });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
