import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { protect } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import {
  calculateUserLevel,
  getStreakFreezeStatus,
  applyStreakFreeze,
} from "../../services/core/gamificationService.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// All achievement routes require authentication
router.use(protect);

// Predefined achievement definitions
const ACHIEVEMENT_DEFINITIONS = [
  {
    id: "first-test",
    title: "First Steps",
    description: "Complete your first test",
    icon: "🎯",
    category: "milestone",
    requirement: { type: "tests_completed", count: 1 },
  },
  {
    id: "test-streak-7",
    title: "Week Warrior",
    description: "Complete tests for 7 consecutive days",
    icon: "🔥",
    category: "streak",
    requirement: { type: "day_streak", count: 7 },
  },
  {
    id: "test-streak-30",
    title: "Monthly Master",
    description: "Complete tests for 30 consecutive days",
    icon: "💪",
    category: "streak",
    requirement: { type: "day_streak", count: 30 },
  },
  {
    id: "tests-10",
    title: "Dedicated Learner",
    description: "Complete 10 tests",
    icon: "📚",
    category: "milestone",
    requirement: { type: "tests_completed", count: 10 },
  },
  {
    id: "tests-50",
    title: "Test Champion",
    description: "Complete 50 tests",
    icon: "🏆",
    category: "milestone",
    requirement: { type: "tests_completed", count: 50 },
  },
  {
    id: "tests-100",
    title: "Century Club",
    description: "Complete 100 tests",
    icon: "💯",
    category: "milestone",
    requirement: { type: "tests_completed", count: 100 },
  },
  {
    id: "accuracy-90",
    title: "Precision Master",
    description: "Achieve 90% accuracy in a test",
    icon: "🎯",
    category: "performance",
    requirement: { type: "accuracy", count: 90 },
  },
  {
    id: "accuracy-100",
    title: "Perfect Score",
    description: "Achieve 100% accuracy in a test",
    icon: "⭐",
    category: "performance",
    requirement: { type: "accuracy", count: 100 },
  },
  {
    id: "speed-demon",
    title: "Speed Demon",
    description: "Complete a test with 2+ minutes remaining",
    icon: "⚡",
    category: "performance",
    requirement: { type: "time_remaining", count: 120 },
  },
  {
    id: "night-owl",
    title: "Night Owl",
    description: "Complete a test between 10 PM and 6 AM",
    icon: "🦉",
    category: "special",
    requirement: { type: "night_test", count: 1 },
  },
  {
    id: "early-bird",
    title: "Early Bird",
    description: "Complete a test before 8 AM",
    icon: "🐦",
    category: "special",
    requirement: { type: "early_test", count: 1 },
  },
  {
    id: "comeback-kid",
    title: "Comeback Kid",
    description: "Improve your score by 20+ points",
    icon: "📈",
    category: "improvement",
    requirement: { type: "score_improvement", count: 20 },
  },
  {
    id: "consistent-performer",
    title: "Consistent Performer",
    description: "Achieve at least 80% accuracy in 5 consecutive tests",
    icon: "🎪",
    category: "performance",
    requirement: { type: "consistent_high_scores", count: 5 },
  },
  {
    id: "subject-expert-quant",
    title: "Quant Expert",
    description: "Complete 20 Quantitative Aptitude tests",
    icon: "🔢",
    category: "subject",
    requirement: {
      type: "subject_tests",
      subject: "Quantitative Aptitude",
      count: 20,
    },
  },
  {
    id: "subject-expert-reasoning",
    title: "Reasoning Expert",
    description: "Complete 20 Reasoning tests",
    icon: "🧩",
    category: "subject",
    requirement: { type: "subject_tests", subject: "Reasoning", count: 20 },
  },
  {
    id: "bookmark-collector",
    title: "Collector",
    description: "Save 50 bookmarks",
    icon: "🔖",
    category: "engagement",
    requirement: { type: "bookmarks", count: 50 },
  },
];

// The database's canonical achievement_definitions.code matches each
// public definition ID. user_achievements.achievement_id is an integer FK,
// not this code. Always resolve earned status from persisted owner rows.
const ACHIEVEMENT_CODES = ACHIEVEMENT_DEFINITIONS.map((def) => def.id);

async function readAchievementCatalog(userId) {
  const { rows } = await dbHelpers.pool.query(
    `SELECT d.code, d.is_active AS definition_active, d.is_deleted AS definition_deleted,
            u.id AS award_id, u.is_active AS award_active, u.is_deleted AS award_deleted,
            u.earned_at
     FROM achievement_definitions d
     LEFT JOIN user_achievements u
       ON u.achievement_id = d.id AND u.user_id = $1
     WHERE d.code = ANY($2::text[])
     ORDER BY d.id`,
    [userId, ACHIEVEMENT_CODES],
  );
  const catalog = new Map();
  for (const row of rows) {
    const entry = catalog.get(row.code) || {
      configured: false,
      existing: false,
      earned: false,
      earnedAt: null,
    };
    if (row.definition_active === true && row.definition_deleted === false)
      entry.configured = true;
    if (row.award_id != null) {
      // Do not resurrect inactive/deleted awards, or replace immutable earned timestamps.
      entry.existing = true;
      if (row.award_active === true && row.award_deleted !== true) {
        entry.earned = true;
        if (
          row.earned_at &&
          (!entry.earnedAt ||
            new Date(row.earned_at) < new Date(entry.earnedAt))
        ) {
          entry.earnedAt = row.earned_at;
        }
      }
    }
    catalog.set(row.code, entry);
  }
  return catalog;
}

function achievementStatus(def, stats, catalog) {
  const entry = catalog.get(def.id);
  const value = getCurrentValue(def, stats);
  const trackingReason =
    value === null
      ? [
          "tests_completed",
          "day_streak",
          "accuracy",
          "bookmarks",
          "consistent_high_scores",
        ].includes(def.requirement.type)
        ? "temporarily-unavailable"
        : "not-tracked"
      : null;
  const progress =
    value === null
      ? null
      : Math.min(100, (value / def.requirement.count) * 100);
  return {
    ...def,
    earned: entry?.earned === true,
    earnedAt: entry?.earnedAt ?? null,
    progress,
    currentValue: value,
    trackingReason,
    claimable:
      progress === 100 && entry?.configured === true && !entry.existing,
  };
}

// @route   GET /api/achievements
// @desc    Get all achievements with user progress (read-only)
// @access  Private
router.get("/", async (req, res) => {
  try {
    const [catalog, userStats] = await Promise.all([
      readAchievementCatalog(req.user.id),
      calculateUserStats(req.user.id),
    ]);
    const achievements = ACHIEVEMENT_DEFINITIONS.map((def) =>
      achievementStatus(def, userStats, catalog),
    );
    const earned = achievements.filter((a) => a.earned);
    res.json({
      success: true,
      data: achievements,
      summary: {
        earned: earned.length,
        total: achievements.length,
        percentage: Math.round((earned.length / achievements.length) * 100),
        recentAchievements: earned
          .sort((a, b) => new Date(b.earnedAt) - new Date(a.earnedAt))
          .slice(0, 5),
      },
    });
  } catch (error) {
    logger.error("Get achievements error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Old clients used a state-changing GET without CSRF protection. Never grant
// a badge on retrieval/prefetch; the explicit button now POSTs through the
// existing app-level CSRF middleware.
router.get("/check", (_req, res) => {
  res.set("Allow", "POST").status(405).json({
    success: false,
    message: "Use POST to check and claim achievements",
  });
});

router.post("/check", async (req, res) => {
  try {
    const newAchievements = await checkAndAwardAchievements(req.user.id);
    res.json({ success: true, newAchievements, count: newAchievements.length });
  } catch (error) {
    logger.error("Check achievements error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/achievements/leaderboard
// @desc    Get top users by achievement count
// @access  Private
router.get("/leaderboard", async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    // Get all user achievements
    const allAchievements = await dbHelpers.find("userAchievements", {
      isActive: true,
    });

    // Group by user and count
    const userCounts = {};
    allAchievements.forEach((ua) => {
      if (!userCounts[ua.userId]) {
        userCounts[ua.userId] = { count: 0, achievements: [] };
      }
      userCounts[ua.userId].count++;
      userCounts[ua.userId].achievements.push(ua.achievementId);
    });

    // Get user details
    const topUsers = await Promise.all(
      Object.entries(userCounts)
        .sort((a, b) => b[1].count - a[1].count)
        .slice(0, limit)
        .map(async ([userId, data]) => {
          const user = await dbHelpers.findById("users", userId);
          return {
            userId,
            name: user?.name || "Anonymous",
            achievementCount: data.count,
            rank: 0, // Will be assigned below
          };
        }),
    );

    // Assign ranks
    topUsers.forEach((user, index) => {
      user.rank = index + 1;
    });

    res.json({
      success: true,
      data: topUsers,
    });
  } catch (error) {
    logger.error("Get achievement leaderboard error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// Helper function to calculate user stats
async function calculateUserStats(userId) {
  const stats = {
    testsCompleted: 0,
    bestAccuracy: null,
    dayStreak: 0,
    attemptsAvailable: false,
    bookmarksAvailable: false,
    bookmarks: 0,
    subjectTests: {},
    lastTestDate: null,
    consecutiveHighScores: 0,
  };

  try {
    // The full attempt row includes every saved answer, solution, timer and
    // question-result blob. Achievement progress only reads accuracy,
    // answer counts and timestamps. Keep the existing helper's owner/active predicates,
    // ID order and default limit; don't transfer any of the unused blobs.
    //
    // Await both outcomes independently: if one source fails, report its
    // progress unavailable without hiding confirmed data from the other.
    const [attemptRead, bookmarkRead] = await Promise.allSettled([
      dbHelpers.find("attempts", { userId, isCompleted: true }, null, null, [
        "accuracy",
        "correct",
        "wrong",
        "submitted_at",
        "created_at",
      ]),
      dbHelpers.find("bookmarks", { userId, isActive: true }, null, null, [
        "id",
      ]),
    ]);
    if (bookmarkRead.status === "fulfilled") {
      stats.bookmarks = bookmarkRead.value.length;
      stats.bookmarksAvailable = true;
    } else {
      logger.error("Error reading achievement bookmarks:", bookmarkRead.reason);
    }
    if (attemptRead.status === "rejected") throw attemptRead.reason;
    const attempts = attemptRead.value;
    stats.attemptsAvailable = true;
    stats.testsCompleted = attempts.length;

    // Accuracy badges promise one test, not the average across many. Zero
    // accuracy is a real value and must not fall through to score/total marks.
    const accuracies = attempts
      .map(getAttemptAccuracy)
      .filter((acc) => acc !== null);
    stats.bestAccuracy =
      attempts.length === 0
        ? 0
        : accuracies.length
          ? Math.max(...accuracies)
          : null;

    if (attempts.length > 0) {
      // Get last test date for streak calculation
      const sortedAttempts = attempts.sort(
        (a, b) =>
          new Date(b.submittedAt || b.createdAt) -
          new Date(a.submittedAt || a.createdAt),
      );
      stats.lastTestDate =
        sortedAttempts[0]?.submittedAt || sortedAttempts[0]?.createdAt;

      // Calculate day streak
      stats.dayStreak = calculateDayStreak(
        sortedAttempts.map((a) => a.submittedAt || a.createdAt),
      );

      // Count high scores (80%+ accuracy)
      let consecutiveHigh = 0;
      let maxConsecutiveHigh = 0;
      sortedAttempts.forEach((a) => {
        const acc = getAttemptAccuracy(a);
        if (acc !== null && acc >= 80) {
          consecutiveHigh++;
          maxConsecutiveHigh = Math.max(maxConsecutiveHigh, consecutiveHigh);
        } else {
          consecutiveHigh = 0;
        }
      });
      stats.consecutiveHighScores = maxConsecutiveHigh;
    }
  } catch (error) {
    logger.error("Error calculating user stats:", error);
  }

  return stats;
}

function getAttemptAccuracy(attempt) {
  const value = attempt.accuracy;
  if (value !== null && value !== undefined && value !== "") {
    const accuracy = Number(value);
    if (Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 100)
      return accuracy;
  }
  // Fallback only to actual correct/wrong counts, never marks percentage.
  if (attempt.correct == null || attempt.wrong == null) return null;
  const correct = Number(attempt.correct);
  const wrong = Number(attempt.wrong);
  if (
    !Number.isFinite(correct) ||
    !Number.isFinite(wrong) ||
    correct < 0 ||
    wrong < 0
  )
    return null;
  return correct + wrong > 0 ? (correct / (correct + wrong)) * 100 : 0;
}

function getCurrentValue(definition, stats) {
  const req = definition.requirement;
  switch (req.type) {
    case "tests_completed":
      return stats.attemptsAvailable ? stats.testsCompleted : null;
    case "day_streak":
      return stats.attemptsAvailable ? stats.dayStreak : null;
    case "accuracy":
      return stats.attemptsAvailable ? stats.bestAccuracy : null;
    case "bookmarks":
      return stats.bookmarksAvailable ? stats.bookmarks : null;
    case "consistent_high_scores":
      return stats.attemptsAvailable && stats.bestAccuracy !== null
        ? stats.consecutiveHighScores
        : null;
    default:
      // Remaining timer, night/early local timezone, comparable score
      // improvement and historical subject membership aren't validated here.
      // Don't advertise a made-up zero or award an untracked achievement.
      return null;
  }
}

// A consecutive-day badge stays claimable after the historical streak ends.
// Keep calendar-day semantics (as before); epoch day numbers also avoid
// treating a daylight-saving boundary as a broken sequence.
function calculateDayStreak(dates) {
  const days = [
    ...new Set(
      dates
        .filter((d) => d != null)
        .map((d) => {
          const date = new Date(d);
          return (
            Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) /
            86400000
          );
        })
        .filter(Number.isFinite),
    ),
  ].sort((a, b) => a - b);
  let best = 0;
  let run = 0;
  for (let i = 0; i < days.length; i++) {
    run = i > 0 && days[i] === days[i - 1] + 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  return best;
}

// Explicit, retry-safe claim. The database enforces numeric FK and unique
// (user_id, achievement_id). ON CONFLICT DO NOTHING preserves earned timestamps
// even if concurrent requests attempt to claim the same badge.
async function checkAndAwardAchievements(userId) {
  const [catalog, stats] = await Promise.all([
    readAchievementCatalog(userId),
    calculateUserStats(userId),
  ]);
  if (!stats.attemptsAvailable || !stats.bookmarksAvailable) {
    throw new Error("Achievement progress is temporarily unavailable");
  }
  if (catalog.size === 0)
    throw new Error("Achievement catalog is not configured");
  const eligible = ACHIEVEMENT_DEFINITIONS.filter(
    (def) => achievementStatus(def, stats, catalog).claimable,
  ).map((def) => def.id);
  if (eligible.length === 0) return [];
  const { rows } = await dbHelpers.pool.query(
    `INSERT INTO user_achievements
       (user_id, achievement_id, achievement_code, earned_at, is_active,
        is_unlocked, unlocked_at, progress, progress_target)
     SELECT $1, d.id, d.code, NOW(), true, true, NOW(), 100, 100
     FROM achievement_definitions d
     WHERE d.code = ANY($2::text[]) AND d.is_active = true AND d.is_deleted = false
     ORDER BY d.id
     ON CONFLICT (user_id, achievement_id) DO NOTHING
     RETURNING achievement_code`,
    [userId, eligible],
  );
  const claimed = new Set(rows.map((row) => row.achievement_code));
  return ACHIEVEMENT_DEFINITIONS.filter((def) => claimed.has(def.id));
}

// @route   GET /api/achievements/xp-summary
// @desc    Get candidate XP points, level progression, and streak freeze status
// @access  Protected
router.get("/xp-summary", async (req, res) => {
  try {
    const userId = req.user.id;
    const isPro = !!(req.user.is_pro_user || req.user.isPro);

    // Fetch user achievements for cumulative badge XP
    const userAchievements = await dbHelpers
      .find("userAchievements", {
        userId,
        isActive: true,
      })
      .catch(() => []);

    const badgeXp = userAchievements.length * 100;
    const attempts = await dbHelpers
      .find("attempts", { userId })
      .catch(() => []);
    const attemptXp = attempts.length * 50;

    const totalXp = (req.user.xp || 0) + badgeXp + attemptXp;
    const levelInfo = calculateUserLevel(totalXp);
    const freezeInfo = await getStreakFreezeStatus(userId, isPro);

    res.json({
      success: true,
      data: {
        ...levelInfo,
        freeze: freezeInfo,
        badgesCount: userAchievements.length,
      },
    });
  } catch (error) {
    logger.error("Error fetching XP summary:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/achievements/streak-freeze
// @desc    Apply streak freeze to preserve broken study streak
// @access  Protected
router.post("/streak-freeze", async (req, res) => {
  try {
    const userId = req.user.id;
    const isPro = !!(req.user.is_pro_user || req.user.isPro);
    const { currentStreak = 1 } = req.body;

    const result = await applyStreakFreeze(userId, currentStreak, isPro);

    if (!result.frozen) {
      return res.status(400).json({
        success: false,
        message: "No streak freezes available for this month",
        data: result,
      });
    }

    res.json({
      success: true,
      message:
        "Streak freeze successfully activated! Your study streak is preserved.",
      data: result,
    });
  } catch (error) {
    logger.error("Error applying streak freeze:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
