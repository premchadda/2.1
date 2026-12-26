import express from "express";
import subscriptionService, {
  FEATURES,
  FREE_LIMITS,
} from "../../services/SubscriptionService.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  restrictAdminOrigin,
  validateAdminApiKey,
} from "../../middleware/origin.middleware.js";
import { validateCsrfToken } from "../../middleware/csrf.middleware.js";
import {
  loadAdminPermissions,
  requireAdminPermission,
} from "../../middleware/admin-permission.middleware.js";
import { auditMiddleware } from "../../middleware/audit.middleware.js";
import { adminLimiter } from "../../middleware/rateLimiterFactory.js";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { findTestByIdentifier } from "../../shared/utils/test-utils.js";
import { getInternalId } from "../../shared/utils/identifier-utils.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

const analyticsTestPk = (identifier) => {
  const raw = String(identifier ?? "").trim();
  if (!/^[1-9][0-9]*$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null;
};

// Get all subscription plans
router.get("/plans", async (req, res) => {
  try {
    const plans = await subscriptionService.getSubscriptionPlans();

    const formattedPlans = plans.map((plan) => ({
      id: plan.plan_id,
      name: plan.name,
      price: parseFloat(plan.price),
      originalPrice: parseFloat(plan.original_price),
      period: plan.period,
      features: plan.features,
      buttonText: plan.button_text,
      buttonClass: plan.button_class,
      popular: plan.popular,
      savings: plan.savings,
    }));

    res.json({
      plans: formattedPlans,
      policy: { freeAttemptsPerTest: FREE_LIMITS.MAX_FREE_ATTEMPTS },
    });
  } catch (error) {
    logger.error("Error fetching plans:", error);
    res.status(500).json({ error: "Failed to fetch plans" });
  }
});

// Get user's subscription status
router.get("/status", protect, async (req, res) => {
  try {
    const userId = req.user.id;
    const [subscription, userResult] = await Promise.all([
      subscriptionService.getUserSubscription(userId),
      pool.query("SELECT pro_expiry, is_pro_user FROM users WHERE id = $1", [
        userId,
      ]),
    ]);
    const hasPro = subscription
      ? subscriptionService.isProPlanSubscription(subscription)
      : false;
    const features = subscription
      ? await subscriptionService.getFeaturesForPlan(subscription.plan_type)
      : {};

    const legacyPro = Boolean(
      userResult.rows[0]?.is_pro_user &&
      userResult.rows[0]?.pro_expiry &&
      new Date(userResult.rows[0].pro_expiry) > new Date(),
    );

    res.json({
      isProUser: hasPro || legacyPro,
      subscription: subscription,
      features: features,
      proExpiry: subscription?.expiry_date || userResult.rows[0]?.pro_expiry,
    });
  } catch (error) {
    logger.error("Error fetching subscription status:", error);
    res.status(500).json({ error: "Failed to fetch subscription status" });
  }
});

// Check if user can attempt a test
router.get("/can-attempt/:testId", protect, async (req, res) => {
  try {
    const userId = req.user.id;
    const { testId } = req.params;

    const result = await subscriptionService.canAttemptTest(userId, testId);
    res.json(result);
  } catch (error) {
    logger.error("Error checking attempt permission:", error);
    res.status(500).json({ error: "Failed to check permission" });
  }
});

// Check feature access
router.get("/has-feature/:feature", protect, async (req, res) => {
  try {
    const userId = req.user.id;
    const { feature } = req.params;

    const hasFeature = await subscriptionService.hasFeature(userId, feature);
    res.json({ hasFeature, feature });
  } catch (error) {
    logger.error("Error checking feature:", error);
    res.status(500).json({ error: "Failed to check feature" });
  }
});

// Create subscription (Admin-only manual provisioning; student activations flow through /api/payments/verify)
router.post(
  "/create",
  restrictAdminOrigin,
  validateAdminApiKey,
  protect,
  admin,
  adminLimiter,
  validateCsrfToken,
  loadAdminPermissions,
  requireAdminPermission,
  auditMiddleware({ includeBody: true }),
  async (req, res) => {
    try {
      const targetUserId = req.body.userId || req.user.id;
      // Client-supplied expiryDate is IGNORED for duration: expiry is computed
      // server-side from the plan mapping below (30/365 days, capped at 366,
      // never in the past). The raw client value is only used to detect plan
      // mismatches, never trusted for access duration.
      const { planType, paymentDetails } = req.body;

      const subscription = await subscriptionService.createSubscription(
        targetUserId,
        planType,
        undefined,
        paymentDetails,
      );

      res.json({ success: true, subscription });
    } catch (error) {
      logger.error("Error creating subscription:", error);
      res.status(500).json({ error: "Failed to create subscription" });
    }
  },
);

// Cancel subscription
router.post("/cancel/:subscriptionId", protect, async (req, res) => {
  try {
    const { subscriptionId } = req.params;

    // Ownership enforced: cancelSubscription verifies user_id = req.user.id
    // so one user can never cancel another's subscription by id guessing.
    await subscriptionService.cancelSubscription(subscriptionId, req.user.id);

    res.json({ success: true, message: "Subscription cancelled" });
  } catch (error) {
    logger.error("Error cancelling subscription:", error);
    // MED cancel 404: service throws status 404 when rowCount===0.
    if (error?.status === 404 || error?.code === "SUBSCRIPTION_NOT_FOUND") {
      return res.status(404).json({ error: "Subscription not found" });
    }
    res.status(500).json({ error: "Failed to cancel subscription" });
  }
});

// Get attempt history for a test
router.get("/attempt-history/:testId", protect, async (req, res) => {
  try {
    const userId = req.user.id;
    const { testId } = req.params;

    const history = await subscriptionService.getAttemptHistory(userId, testId);

    // Calculate improvement trend
    const scores = history.map((h) => parseFloat(h.percentage || 0));
    const trend = scores.length > 1 ? scores[0] - scores[scores.length - 1] : 0;

    res.json({
      history,
      totalAttempts: history.length,
      trend: trend,
      // LOW bestScore clamp: Math.max(...[]) is -Infinity — clamp to 0.
      bestScore: scores.length > 0 ? Math.max(0, ...scores) : 0,
      latestScore: scores[0] ?? 0,
    });
  } catch (error) {
    logger.error("Error fetching attempt history:", error);
    res.status(500).json({ error: "Failed to fetch attempt history" });
  }
});

// Create reattempt
router.post("/reattempt", protect, async (req, res) => {
  try {
    const userId = req.user.id;
    const { attemptId, reattemptType } = req.body;

    // Check if user has access to this reattempt type
    const featureMap = {
      full: FEATURES.REATTEMPT_FULL,
      wrong: FEATURES.REATTEMPT_WRONG,
      unattempted: FEATURES.REATTEMPT_UNATTEMPTED,
      slow: FEATURES.REATTEMPT_SLOW,
      smart: FEATURES.SMART_IMPROVEMENT,
      smart_improvement: FEATURES.SMART_IMPROVEMENT,
    };

    const normalizedType = String(reattemptType || "")
      .trim()
      .toLowerCase();
    const requiredFeature = featureMap[normalizedType];
    if (!requiredFeature) {
      return res.status(400).json({ error: "Invalid reattemptType" });
    }
    const hasFeature = await subscriptionService.hasFeature(
      userId,
      requiredFeature,
    );
    if (!hasFeature) {
      const isPro = await subscriptionService.hasActiveProPass(userId);
      if (!isPro) {
        return res.status(403).json({
          error: "Pro Pass required",
          upgradeRequired: true,
          feature: requiredFeature,
        });
      }
    }

    const result = await subscriptionService.createReattempt(
      userId,
      attemptId,
      normalizedType,
    );

    res.json({
      success: true,
      attempt: result.attempt,
      questionCount: result.questions.length,
      questions: result.questions.map((q) => ({
        id: q.id,
        questionText: q.question_text,
        options: q.options,
        difficulty: q.difficulty,
      })),
    });
  } catch (error) {
    logger.error("Error creating reattempt:", error);
    const status = error?.status || (error?.code === "FORBIDDEN" ? 403 : 500);
    res.status(status).json({
      error: sanitizeErrorMessage(error) || "Failed to create reattempt",
    });
  }
});

// Get weak topics for a user (array paths are compatible with both Express 4 and Express 5)
router.get(
  ["/weak-topics", "/weak-topics/:testId"],
  protect,
  async (req, res) => {
    try {
      const userId = req.user.id;
      const { testId } = req.params;

      const weakTopics = await subscriptionService.getWeakTopics(
        userId,
        testId || null,
      );

      res.json({ weakTopics });
    } catch (error) {
      logger.error("Error fetching weak topics:", error);
      res.status(500).json({ error: "Failed to fetch weak topics" });
    }
  },
);

// Get analytics data (array paths are compatible with both Express 4 and Express 5)
router.get(["/analytics", "/analytics/:testId"], protect, async (req, res) => {
  try {
    const userId = req.user.id;
    const { testId } = req.params;

    // Check if user has analytics access
    const hasAnalytics = await subscriptionService.hasFeature(
      userId,
      FEATURES.ANALYTICS_DETAILED,
    );
    const isPro = await subscriptionService.hasActiveProPass(userId);

    if (!hasAnalytics && !isPro) {
      return res.status(403).json({
        error: "Pro Pass required for analytics",
        upgradeRequired: true,
      });
    }

    // Get basic stats
    let query = `
      SELECT 
        COUNT(DISTINCT test_id) as tests_taken,
        COUNT(*) as total_attempts,
        SUM(COALESCE(correct, 0)) as total_correct,
        SUM(COALESCE(wrong, 0)) as total_wrong,
        SUM(COALESCE(unattempted, 0)) as total_unattempted,
        AVG(CASE WHEN COALESCE(total_marks, 0) > 0 THEN (COALESCE(score, 0)::numeric / total_marks) * 100 ELSE 0 END) as avg_score,
        AVG(COALESCE(accuracy, 0)) as avg_accuracy,
        SUM(GREATEST(COALESCE(time_spent, 0), COALESCE(total_time_spent, 0), 0)) as total_time
      FROM attempts 
      WHERE user_id = $1 AND is_deleted IS NOT TRUE
    `;
    const params = [userId];

    if (testId != null) {
      let internalTestId = analyticsTestPk(testId);
      // Public IDs/slugs are supported at the API boundary, but the attempts
      // FK is an integer. Never pass a nonnumeric identifier straight to SQL.
      // Obvious malformed/overflow numeric inputs need not hit the database.
      if (
        internalTestId == null &&
        typeof testId === "string" &&
        testId.trim() &&
        !/^[+-]?[0-9]+$/.test(testId.trim())
      ) {
        const resolvedTest = await findTestByIdentifier(
          testId.trim(),
          dbHelpers,
        );
        if (
          resolvedTest &&
          resolvedTest.is_deleted !== true &&
          resolvedTest.isDeleted !== true
        ) {
          internalTestId = analyticsTestPk(getInternalId(resolvedTest));
        }
      }
      if (internalTestId == null) {
        return res.status(400).json({ error: "Invalid or unknown testId" });
      }
      query += ` AND test_id = $2`;
      params.push(internalTestId);
    }

    const stats = await pool.query(query, params);
    const statsRow = stats.rows[0];

    res.json({
      testsTaken: parseInt(statsRow.tests_taken) || 0,
      totalAttempts: parseInt(statsRow.total_attempts) || 0,
      totalCorrect: parseInt(statsRow.total_correct) || 0,
      totalWrong: parseInt(statsRow.total_wrong) || 0,
      totalUnattempted: parseInt(statsRow.total_unattempted) || 0,
      avgScore: parseFloat(statsRow.avg_score) || 0,
      avgAccuracy: parseFloat(statsRow.avg_accuracy) || 0,
      totalTimeSpent: parseInt(statsRow.total_time) || 0,
      hasAdvancedAnalytics: hasAnalytics || isPro,
    });
  } catch (error) {
    logger.error("Error fetching analytics:", error);
    res.status(500).json({ error: "Failed to fetch analytics" });
  }
});

export default router;
