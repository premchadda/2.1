/**
 * Logic for checking attempt limits based on user pass type
 */

import { FREE_TEST_ATTEMPT_LIMIT } from "../../constants/lifecycle.constants.js";

export const PASS_TYPES = {
  FREE: "free",
  TEST_SERIES: "test_series",
  PRO_MONTHLY: "pro_monthly",
  PRO_YEARLY: "pro_yearly",
  PRO: "pro",
};

export const LIMITS = {
  [PASS_TYPES.FREE]: {
    total_attempts: FREE_TEST_ATTEMPT_LIMIT,
    mock_tests: "limited",
    chapter_tests: "limited",
    pyq_papers: "limited",
    live_tests: false,
  },
  [PASS_TYPES.TEST_SERIES]: {
    total_attempts: "unlimited",
    mock_tests: "unlimited",
    chapter_tests: "unlimited",
    pyq_papers: "unlimited",
    live_tests: false,
  },
};

/**
 * Check if a user has exceeded their attempt limit
 * @param {Object} user - User object from DB
 * @param {Array} attempts - List of user's attempts
 * @param {Object} test - Test object
 * @returns {Object} { hasReached: boolean, message: string }
 */
export function checkAttemptLimit(user, attempts, test) {
  const testIdStr = String(test._id || test.id);
  const count = attempts.filter((a) => {
    if (String(a.test_id || a.testId) !== testIdStr) return false;
    const status = String(a.status || "").toLowerCase();
    return (
      (a.is_completed === true || a.isCompleted === true ||
        ["completed", "submitted", "auto_submitted"].includes(status)) &&
      !["not_started", "cancelled", "abandoned"].includes(status)
    );
  }).length;
  return checkAttemptLimitFromCount(user, count, test);
}

/** Same entitlement rules when the database has counted active history exactly. */
export function checkAttemptLimitFromCount(user, completedCount, test) {
  const passType = String(user.pass_type || "free").toLowerCase();
  const isAdmin = user.role === "admin";
  const isPro =
    passType.includes("pro") ||
    passType.includes("yearly") ||
    passType.includes("monthly");

  // Admins and Pro users have no limits on standard tests
  if (isAdmin || isPro) return { hasReached: false };

  const testType = String(test.type || "").toLowerCase();
  const isLiveTest =
    test.isLive ||
    test.is_live ||
    testType === "live" ||
    test.tags?.some((t) => String(t).toLowerCase() === "live");

  // 1. Live Tests are restricted to Pro users only
  if (isLiveTest) {
    return {
      hasReached: true,
      message:
        "Live Tests are only available for Pro Monthly and Pro Yearly subscribers. Please upgrade to access.",
    };
  }

  // 2. Check total attempts cap for free users (Per Test)
  if (passType === "free") {
    if (completedCount >= FREE_TEST_ATTEMPT_LIMIT) {
      return {
        hasReached: true,
        message: `You have reached the free limit of ${FREE_TEST_ATTEMPT_LIMIT} completed test attempts. Upgrade to a Test Series or Pro Pass for unlimited access.`,
      };
    }
  }

  return { hasReached: false };
}
