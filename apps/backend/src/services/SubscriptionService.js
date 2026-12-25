import { FREE_TEST_ATTEMPT_LIMIT } from "../constants/lifecycle.constants.js";
import { pool } from "../infrastructure/database/postgres-helpers.js";
import { getReadPool, getServicePool } from "../../config/database-replicas.js";
import logger from "../infrastructure/logger/logger.js";
// Fisher-Yates moved to shared/utils/array.js (dead-code activation pass).
// Re-exported here to preserve any existing external imports.
import { fisherYatesShuffle } from "../shared/utils/array.js";
export { fisherYatesShuffle };

// Read/write split: reads via readPool (replica when DATABASE_READ_URL is set,
// else falls back to primary); writes/transactions stay on the write pool.
const getPool = () => pool;
const getRead = () => {
  try {
    return getReadPool() || pool;
  } catch {
    return pool;
  }
};

let notificationServiceInstance = null;
const getNotificationService = async () => {
  if (!notificationServiceInstance) {
    try {
      const mod = await import("./core/notificationService.js");
      notificationServiceInstance =
        mod.notificationService || mod.default || mod;
    } catch {
      // ignore
    }
  }
  return notificationServiceInstance;
};

export const SUBSCRIPTION_PLANS = {
  PRO_PASS_MONTHLY: "pro_pass_monthly",
  PRO_PASS_YEARLY: "pro_pass_yearly",
};

export const FEATURES = {
  // Test Access
  ACCESS_ALL_TESTS: "access_all_tests",
  UNLIMITED_ATTEMPTS: "unlimited_attempts",
  CHAPTER_WISE_TESTS: "chapter_wise_tests",
  SECTIONAL_TESTS: "sectional_tests",
  PREVIOUS_YEAR_PAPERS: "previous_year_papers",
  LIVE_TESTS: "live_tests",

  // Reattempt Features
  REATTEMPT_FULL: "reattempt_full",
  REATTEMPT_WRONG: "reattempt_wrong",
  REATTEMPT_UNATTEMPTED: "reattempt_unattempted",
  REATTEMPT_SLOW: "reattempt_slow",
  SMART_IMPROVEMENT: "smart_improvement",

  // Analytics Features
  ANALYTICS_DETAILED: "analytics_detailed",
  ANALYTICS_ACCURACY: "analytics_accuracy",
  ANALYTICS_TIME_SPENT: "analytics_time_spent",
  ANALYTICS_WEAK_TOPICS: "analytics_weak_topics",
  ANALYTICS_STRONG_TOPICS: "analytics_strong_topics",
  ANALYTICS_PERCENTILE: "analytics_percentile",
  ANALYTICS_PROGRESS: "analytics_progress",
  ANALYTICS_COMPARISON: "analytics_comparison",

  // Learning Features
  SOLUTIONS_DETAILED: "solutions_detailed",
  PRACTICE_MODE: "practice_mode",
  PDF_DOWNLOADS: "pdf_downloads",
  OFFLINE_ACCESS: "offline_access",

  // Support Features
  PRIORITY_SUPPORT: "priority_support",
  EARLY_ACCESS: "early_access",
};

export const FREE_LIMITS = {
  MAX_FREE_ATTEMPTS: FREE_TEST_ATTEMPT_LIMIT,
  MAX_FREE_TEST_SERIES: 1,
};

export const PLAN_DURATION_DAYS = Object.freeze({
  pro_monthly: 30,
  pro_pass_monthly: 30,
  pro_yearly: 365,
  pro_pass_yearly: 365,
  pro_lifetime: 36500,
  trial: 7,
});

class SubscriptionService {
  async getUserSubscription(userId) {
    const result = await getRead().query(
      `SELECT *,
              CASE plan_type
                WHEN 'pro_monthly' THEN 'Pro Monthly'
                WHEN 'pro_yearly' THEN 'Pro Yearly'
                WHEN 'pro_lifetime' THEN 'Pro Lifetime'
                WHEN 'trial' THEN 'Trial'
                ELSE 'Free'
              END AS plan_name
       FROM subscriptions 
       WHERE user_id = $1 AND (status = 'active' OR status = 'grace_period') AND (expiry_date IS NULL OR expiry_date > NOW() OR status = 'grace_period')
       ORDER BY created_at DESC LIMIT 1`,
      [userId],
    );
    if (!result.rows[0]) return null;
    const row = result.rows[0];
    return {
      ...row,
      inGracePeriod: row.status === "grace_period",
    };
  }

  isProPlanSubscription(sub) {
    if (!sub?.plan_type) return false;
    return (
      sub.plan_type.includes("pro_pass") ||
      sub.plan_type.startsWith("pro_") ||
      sub.plan_type === "pro_monthly" ||
      sub.plan_type === "pro_yearly" ||
      sub.plan_type === "pro_lifetime"
    );
  }

  async hasActiveProPass(userId) {
    const sub = await this.getUserSubscription(userId);
    if (!sub) {
      // Also check legacy pro_expiry field
      const userResult = await getRead().query(
        "SELECT pro_expiry, is_pro_user FROM users WHERE id = $1",
        [userId],
      );
      if (userResult.rows[0]?.is_pro_user && userResult.rows[0]?.pro_expiry) {
        return new Date(userResult.rows[0].pro_expiry) > new Date();
      }
      return false;
    }
    return this.isProPlanSubscription(sub);
  }

  async hasFeature(userId, feature) {
    const sub = await this.getUserSubscription(userId);
    if (!sub) {
      return false;
    }

    const featureResult = await getRead().query(
      `SELECT is_enabled FROM subscription_features 
       WHERE plan_type = $1 AND feature_key = $2`,
      [sub.plan_type, feature],
    );

    return featureResult.rows[0]?.is_enabled || false;
  }

  async getFeaturesForPlan(planType) {
    if (!planType) return {};
    const featuresResult = await getRead().query(
      `SELECT feature_key, is_enabled, limit_value 
       FROM subscription_features WHERE plan_type = $1`,
      [planType],
    );

    const features = {};
    featuresResult.rows.forEach((f) => {
      features[f.feature_key] = f.is_enabled;
    });

    return features;
  }

  async getUserFeatures(userId) {
    const sub = await this.getUserSubscription(userId);
    if (!sub) {
      return {};
    }
    return this.getFeaturesForPlan(sub.plan_type);
  }

  async getAttemptCount(userId, testId) {
    // LIMIT-ENFORCEMENT READ — must go to the PRIMARY pool: with a read
    // replica configured, replication lag can hide a just-created attempt
    // and let users exceed reattempt/free-attempt limits. Display-only reads
    // stay on the read pool.
    const result = await getPool().query(
      `SELECT COUNT(*) as count FROM attempts
       WHERE user_id = $1 AND test_id = $2`,
      [userId, testId],
    );
    return Number.parseInt(result.rows[0]?.count, 10) || 0;
  }

  async canAttemptTest(userId, testId) {
    const isPro = await this.hasActiveProPass(userId);

    if (isPro) {
      return { allowed: true, reason: "pro_user", unlimited: true };
    }

    const attemptCount = await this.getAttemptCount(userId, testId);

    if (attemptCount >= FREE_LIMITS.MAX_FREE_ATTEMPTS) {
      return {
        allowed: false,
        reason: "limit_exceeded",
        currentAttempts: attemptCount,
        maxAttempts: FREE_LIMITS.MAX_FREE_ATTEMPTS,
        upgradeUrl: "/pro-pass",
      };
    }

    return {
      allowed: true,
      reason: "free_user",
      remaining: FREE_LIMITS.MAX_FREE_ATTEMPTS - attemptCount,
    };
  }

  // Server-side duration map: client-supplied expiry is never trusted for
  // access duration. Monthly = 30 days, yearly = 365, capped at 366, never
  // in the past. Unknown plan types are rejected.
  // Canonical map lives in exported PLAN_DURATION_DAYS above (shared with
  // payments.js); static kept as alias for backwards-compat imports.
  static PLAN_DURATION_DAYS = PLAN_DURATION_DAYS;

  async createSubscription(userId, planType, expiryDate, paymentDetails = {}) {
    const days = PLAN_DURATION_DAYS[planType];
    if (!days) {
      throw new Error(`Unknown plan type: ${planType}`);
    }
    // Compute expiry server-side: max(now, +plan days), hard-capped at 366
    // days out (lifetime plans excepted). Any client expiryDate is ignored.
    const cappedDays = planType === "pro_lifetime" ? days : Math.min(days, 366);
    let client;
    try {
      client = await getPool().connect();
      await client.query("BEGIN");

      // MED createSubscription max: extend from existing expiry (no lost days).
      // Lock the user row so concurrent activations cannot overwrite each other.
      const curRes = await client.query(
        `SELECT pro_expiry FROM users WHERE id = $1 FOR UPDATE`,
        [userId],
      );
      const existingRaw = curRes.rows[0]?.pro_expiry || null;
      const existingDate = existingRaw ? new Date(existingRaw) : null;
      const now = new Date();
      const base =
        existingDate &&
        !Number.isNaN(existingDate.getTime()) &&
        existingDate > now
          ? existingDate
          : now;
      const serverExpiry = new Date(base.getTime() + cappedDays * 86400000);
      if (serverExpiry <= new Date()) {
        throw new Error("Computed subscription expiry is in the past");
      }

      const result = await client.query(
        `INSERT INTO subscriptions (user_id, plan_type, start_date, expiry_date, status, auto_renew, payment_method, transaction_id, amount_paid)
         VALUES ($1, $2, NOW(), $3, 'active', $4, $5, $6, $7)
         RETURNING *`,
        [
          userId,
          planType,
          serverExpiry,
          paymentDetails.auto_renew || false,
          paymentDetails.payment_method,
          paymentDetails.transaction_id,
          paymentDetails.amount_paid,
        ],
      );

      // Update user pro status — in the SAME transaction so a failure here
      // rolls back the subscription insert (user pays but gets no access).
      await client.query(
        `UPDATE users SET is_pro_user = true, pro_expiry = $1, pass_type = $2 WHERE id = $3`,
        [serverExpiry, planType, userId],
      );

      await client.query("COMMIT");
      return result.rows[0];
    } catch (err) {
      if (client) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Preserve original error if connection dropped before rollback.
        }
      }
      throw err;
    } finally {
      if (client) client.release();
    }
  }

  async cancelSubscription(subscriptionId, userId = null) {
    // If userId is provided, verify ownership before cancelling.
    // Prevents any caller who knows a subscription ID from cancelling
    // someone else's subscription.
    const whereClause = userId
      ? "WHERE id = $1 AND user_id = $2"
      : "WHERE id = $1";
    const params = userId ? [subscriptionId, userId] : [subscriptionId];
    const result = await getPool().query(
      `UPDATE subscriptions SET status = 'cancelled', updated_at = NOW() ${whereClause} RETURNING *`,
      params,
    );
    // MED cancel 404: signal not-found when no row matched (ownership or id).
    if (result.rowCount === 0) {
      const err = new Error("Subscription not found");
      err.status = 404;
      err.code = "SUBSCRIPTION_NOT_FOUND";
      throw err;
    }
    return result.rows?.[0] || null;
  }

  async getSubscriptionPlans() {
    const result = await getRead().query(
      `SELECT plan_id, name, price, original_price, period, features, button_text, button_class, popular, savings, is_active, sort_order, created_at, updated_at FROM subscription_plans WHERE is_active = true ORDER BY sort_order`,
    );
    return result.rows;
  }

  async getWeakTopics(userId, testId = null) {
    let query = `
      SELECT q.topic, q.subject, 
             COUNT(*) as total,
             SUM(CASE WHEN aa.is_correct = false THEN 1 ELSE 0 END) as wrong_count,
             ROUND(SUM(CASE WHEN aa.is_correct = false THEN 1 ELSE 0 END)::numeric / COUNT(*)::numeric * 100, 2) as wrong_percentage
      FROM attempt_answers aa
      JOIN attempts ta ON ta.id = aa.attempt_id
      JOIN questions q ON q.id = aa.question_id
      WHERE ta.user_id = $1
    `;
    const params = [userId];

    if (testId) {
      query += ` AND ta.test_id = $2`;
      params.push(testId);
    }

    query += ` GROUP BY q.topic, q.subject
               HAVING SUM(CASE WHEN aa.is_correct = false THEN 1 ELSE 0 END)::numeric / COUNT(*)::numeric > 0.5
               ORDER BY wrong_percentage DESC`;

    const result = await getRead().query(query, params);
    return result.rows;
  }

  async createReattempt(userId, parentAttemptId, reattemptType) {
    if (!userId) {
      const err = new Error("User authentication is required");
      err.status = 401;
      throw err;
    }
    if (!parentAttemptId) {
      const err = new Error("Parent attempt ID is required");
      err.status = 400;
      throw err;
    }

    const { attemptService } =
      await import("../modules/attempts/attempt.service.js");
    // Primary pool: this existence/ownership check gates a write (attempt creation) —
    // replica lag must not influence it.
    const parentAttempt = await getPool().query(
      `SELECT user_id FROM attempts WHERE id = $1`,
      [parentAttemptId],
    );
    if (!parentAttempt.rows[0]) {
      const err = new Error(
        `Parent attempt not found with ID: ${parentAttemptId}. Please ensure the attempt exists and try again.`,
      );
      err.status = 404;
      throw err;
    }
    if (String(parentAttempt.rows[0].user_id) !== String(userId)) {
      const err = new Error(
        "You do not have permission to reattempt this attempt",
      );
      err.status = 403;
      err.code = "FORBIDDEN";
      throw err;
    }

    const res = await attemptService.createReattempt(
      userId,
      parentAttemptId,
      reattemptType,
    );

    return {
      attempt: res.attempt,
      mainAttempt: res.attempt,
      questions: res.questions,
    };
  }

  async getAttemptHistory(userId, testId) {
    let numericTestId = parseInt(testId, 10);
    if (
      isNaN(numericTestId) ||
      String(numericTestId) !== String(testId).trim()
    ) {
      const testRes = await getRead().query(
        `SELECT id FROM tests WHERE (public_id = $1 OR public_id_uuid::text = $1 OR slug = $1) AND (is_deleted = false OR is_deleted IS NULL) LIMIT 1`,
        [testId],
      );
      if (testRes.rows.length === 0) return [];
      numericTestId = testRes.rows[0].id;
    }
    const result = await getRead().query(
      `SELECT id,
              ROW_NUMBER() OVER (ORDER BY created_at DESC) AS attempt_number,
              score, total_marks,
              CASE WHEN total_marks > 0 THEN ROUND((score / total_marks) * 100, 1) ELSE 0 END AS percentage,
              accuracy, correct, wrong, unattempted, total_time_spent,
              start_time, submitted_at, is_reattempt, reattempt_type
       FROM attempts
       WHERE user_id = $1 AND test_id = $2
       ORDER BY created_at DESC`,
      [userId, numericTestId],
    );
    return result.rows;
  }

  async processExpiredSubscriptions({
    gracePeriodHours = 48,
    notify = true,
  } = {}) {
    // Guard: ensure gracePeriodHours is a finite, bounded positive number to prevent mass expiry
    const rawGrace = Number(gracePeriodHours);
    gracePeriodHours =
      Number.isFinite(rawGrace) && rawGrace > 0
        ? Math.min(720, Math.max(1, rawGrace))
        : 48;
    const pool =
      (typeof getServicePool === "function" ? getServicePool() : null) ||
      getPool();
    let inGracePeriod = [];
    let downgradedToFree = [];
    let notifiedUsers = 0;

    try {
      // 1. Move active subscriptions that expired within the grace period into 'grace_period'
      const graceResult = await pool.query(
        `UPDATE subscriptions
         SET status = 'grace_period', updated_at = NOW()
         WHERE status = 'active'
           AND expiry_date IS NOT NULL
           AND expiry_date <= NOW()
           AND expiry_date > NOW() - ($1::text || ' hours')::interval
         RETURNING id, user_id, plan_type, expiry_date`,
        [gracePeriodHours],
      );
      inGracePeriod = graceResult.rows || [];

      // 2. Final expiry: Subscriptions expired beyond the grace period
      const expiryResult = await pool.query(
        `UPDATE subscriptions
         SET status = 'expired', updated_at = NOW()
         WHERE status IN ('active', 'grace_period')
           AND expiry_date IS NOT NULL
           AND expiry_date <= NOW() - ($1::text || ' hours')::interval
         RETURNING id, user_id, plan_type, expiry_date`,
        [gracePeriodHours],
      );
      downgradedToFree = expiryResult.rows || [];

      // 3. Auto-downgrade users without remaining active or grace_period subscriptions to Free tier (is_pro_user = false)
      if (downgradedToFree.length > 0) {
        const userIds = Array.from(
          new Set(downgradedToFree.map((s) => s.user_id)),
        );
        await pool.query(
          `UPDATE users
           SET is_pro_user = false, updated_at = NOW()
           WHERE id = ANY($1::int[])
             AND id NOT IN (
               SELECT user_id FROM subscriptions
               WHERE status IN ('active', 'grace_period')
                 AND (expiry_date IS NULL OR expiry_date > NOW())
             )`,
          [userIds],
        );
      }

      // Also reset legacy pro_expiry users if expired past grace — but never
      // users holding a live subscriptions row (same guard as step 3 above).
      const legacyResult = await pool.query(
        `UPDATE users
         SET is_pro_user = false, updated_at = NOW()
         WHERE is_pro_user = true
           AND pro_expiry IS NOT NULL
           AND pro_expiry <= NOW() - ($1::text || ' hours')::interval
           AND id NOT IN (
             SELECT user_id FROM subscriptions
             WHERE status IN ('active', 'grace_period')
               AND (expiry_date IS NULL OR expiry_date > NOW())
           )
         RETURNING id`,
        [gracePeriodHours],
      );

      // 4. Dispatch candidate notifications
      if (notify) {
        const notifier = await getNotificationService();
        if (notifier && typeof notifier.dispatchNotification === "function") {
          // Grace period alert
          for (const sub of inGracePeriod) {
            try {
              await notifier.dispatchNotification({
                userId: sub.user_id,
                type: "subscription_grace_period",
                title: "Pro Pass Grace Period Active",
                message: `Your Pro Pass subscription has expired. You have ${gracePeriodHours} hours of grace period to renew before your access is downgraded to Free.`,
                data: {
                  subscriptionId: sub.id,
                  planType: sub.plan_type,
                  expiryDate: sub.expiry_date,
                  gracePeriodHours,
                },
                priority: "high",
              });
              notifiedUsers++;
            } catch (notifyErr) {
              logger.warn(
                { err: notifyErr, subscriptionId: sub.id },
                "[SubscriptionExpiry] Grace notice failed",
              );
            }
          }

          // Full expiration notice
          for (const sub of downgradedToFree) {
            try {
              await notifier.dispatchNotification({
                userId: sub.user_id,
                type: "subscription_expired",
                title: "Pro Pass Expired — Switched to Free",
                message:
                  "Your Pro Pass grace period has ended. Your account has been switched to the Free plan. Upgrade anytime to restore unlimited test access.",
                data: {
                  subscriptionId: sub.id,
                  planType: sub.plan_type,
                  downgradedTo: "Free",
                },
                priority: "high",
              });
              notifiedUsers++;
            } catch (notifyErr) {
              logger.warn(
                { err: notifyErr, subscriptionId: sub.id },
                "[SubscriptionExpiry] Expiry notice failed",
              );
            }
          }
        }
      }

      const totalDowngraded =
        downgradedToFree.length + (legacyResult.rowCount || 0);

      if (inGracePeriod.length > 0 || totalDowngraded > 0) {
        logger.info(
          {
            inGracePeriod: inGracePeriod.length,
            downgraded: totalDowngraded,
          },
          "[SubscriptionExpiry] Renewal window processed",
        );
      }

      return {
        success: true,
        gracePeriodHours,
        inGracePeriodCount: inGracePeriod.length,
        downgradedCount: downgradedToFree.length,
        legacyExpiredCount: legacyResult.rowCount || 0,
        expiredSubscriptions: downgradedToFree.length,
        expiredUsers: totalDowngraded,
        notifiedUsers,
        inGracePeriod,
        downgradedToFree,
      };
    } catch (err) {
      logger.error({ err }, "[SubscriptionExpiry] Worker error");
      return {
        success: false,
        error: err.message,
        inGracePeriodCount: 0,
        downgradedCount: 0,
        legacyExpiredCount: 0,
        expiredSubscriptions: 0,
        expiredUsers: 0,
        notifiedUsers: 0,
      };
    }
  }
}

export default new SubscriptionService();
