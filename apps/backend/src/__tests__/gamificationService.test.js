import { describe, it, expect, jest, beforeEach } from "@jest/globals";
const rows = new Map();
const mockQuery = jest.fn(async (sql, params) => {
  const key = JSON.stringify(params.slice(0, 2));
  const used = rows.get(key) ?? 0;
  if (sql.includes("SELECT used_count")) {
    return { rows: used ? [{ used_count: used }] : [] };
  }
  if (sql.includes("ON CONFLICT")) {
    if (used >= params[2]) return { rows: [] };
    rows.set(key, used + 1);
    return { rows: [{ used_count: used + 1 }] };
  }
  throw new Error("Unexpected SQL");
});
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockQuery(...args) },
  }),
);
const {
  calculateAttemptXP,
  calculateUserLevel,
  getStreakFreezeStatus,
  applyStreakFreeze,
  evaluateMilestoneBadges,
} = await import("../services/core/gamificationService.js");

describe("Gamification, XP & Milestone Badges Service", () => {
  describe("calculateAttemptXP", () => {
    it("calculates baseline XP from score and enforces 10 XP minimum", () => {
      expect(calculateAttemptXP({ score: 0 })).toBe(10);
      expect(calculateAttemptXP({ score: 20 })).toBe(40); // 20 * 2 = 40 XP
    });

    it("awards bonus XP for high accuracy tiers", () => {
      const xp75 = calculateAttemptXP({
        score: 50,
        accuracy: 75,
        speedSeconds: 90,
      });
      const xp90 = calculateAttemptXP({
        score: 50,
        accuracy: 90,
        speedSeconds: 90,
      });
      const xp100 = calculateAttemptXP({
        score: 50,
        accuracy: 100,
        speedSeconds: 90,
      });

      // Base: 100. Acc: 75 -> +25 (125), 90 -> +50 (150), 100 -> +100 (200)
      expect(xp75).toBe(125);
      expect(xp90).toBe(150);
      expect(xp100).toBe(200);
    });

    it("awards speed bonus when candidate solves quickly with good accuracy", () => {
      const normalSpeedXp = calculateAttemptXP({
        score: 50,
        accuracy: 80,
        speedSeconds: 80,
      });
      const fastSpeedXp = calculateAttemptXP({
        score: 50,
        accuracy: 80,
        speedSeconds: 40,
      });

      expect(fastSpeedXp).toBe(normalSpeedXp + 30);
    });

    it("awards bonus XP for daily first test and live mock participation", () => {
      const base = calculateAttemptXP({ score: 40 });
      const withFirstAndLive = calculateAttemptXP({
        score: 40,
        isFirstAttemptToday: true,
        isLiveMock: true,
      });

      // 50 (first test) + 75 (live mock) = +125
      expect(withFirstAndLive).toBe(base + 125);
    });
  });

  describe("calculateUserLevel", () => {
    it("evaluates Level 1 for brand new candidate with 0 XP", () => {
      const info = calculateUserLevel(0);
      expect(info.level).toBe(1);
      expect(info.currentLevelBaseXp).toBe(0);
      expect(info.nextLevelTargetXp).toBe(100);
      expect(info.xpNeededForNextLevel).toBe(100);
      expect(info.progressPercent).toBe(0);
    });

    it("advances to Level 2 at 100 XP", () => {
      const info = calculateUserLevel(100);
      expect(info.level).toBe(2);
      expect(info.currentLevelBaseXp).toBe(100);
      expect(info.nextLevelTargetXp).toBe(400);
      expect(info.progressPercent).toBe(0);
    });

    it("calculates mid-level progress accurately", () => {
      // Level 2 spans 100 to 400 (span = 300). At 250 XP: 150/300 = 50%
      const info = calculateUserLevel(250);
      expect(info.level).toBe(2);
      expect(info.progressPercent).toBe(50);
      expect(info.xpNeededForNextLevel).toBe(150);
    });
  });

  describe("Streak Freeze Mechanism", () => {
    beforeEach(() => {
      rows.clear();
      mockQuery.mockClear();
    });
    it("provides 1 freeze for free users and 2 freezes for Pro pass users", async () => {
      const freeStatus = await getStreakFreezeStatus(801, false);
      const proStatus = await getStreakFreezeStatus(802, true);

      expect(freeStatus.maxFreezes).toBe(1);
      expect(freeStatus.availableFreezes).toBe(1);
      expect(freeStatus.canFreeze).toBe(true);

      expect(proStatus.maxFreezes).toBe(2);
      expect(proStatus.availableFreezes).toBe(2);
      expect(proStatus.canFreeze).toBe(true);
    });

    it("consumes freeze token and preserves streak", async () => {
      const userId = 803;
      const initial = await getStreakFreezeStatus(userId, false);
      expect(initial.availableFreezes).toBe(1);

      const freezeResult = await applyStreakFreeze(userId, 14, false);
      expect(freezeResult.frozen).toBe(true);
      expect(freezeResult.preservedStreak).toBe(14);
      expect(freezeResult.availableFreezes).toBe(0);

      // Subsequent attempt in same month must fail
      const secondAttempt = await applyStreakFreeze(userId, 14, false);
      expect(secondAttempt.frozen).toBe(false);
      expect(secondAttempt.reason).toBe("NO_FREEZES_AVAILABLE");
    });
    it("uses a single conflict-guarded SQL statement per consumption", async () => {
      const results = await Promise.all(
        Array.from({ length: 8 }, () => applyStreakFreeze(900, 15, true)),
      );
      expect(results.filter((result) => result.frozen)).toHaveLength(2);
      expect(mockQuery).toHaveBeenCalledTimes(8);
      for (const [sql, params] of mockQuery.mock.calls) {
        expect(sql).toContain("ON CONFLICT (user_id, month_start) DO UPDATE");
        expect(sql).toContain("WHERE user_streak_freeze_usage.used_count < $3");
        expect(params).toEqual([
          900,
          expect.stringMatching(/^\d{4}-\d{2}-01$/),
          2,
        ]);
      }
    });

    it("does not grant a freeze when the persistent ledger fails", async () => {
      mockQuery.mockRejectedValueOnce(new Error("database unavailable"));
      await expect(applyStreakFreeze(900)).rejects.toThrow(
        "database unavailable",
      );
    });
  });

  describe("evaluateMilestoneBadges", () => {
    it("awards first-steps badge upon first completed attempt", () => {
      const unlocked = evaluateMilestoneBadges({ testsCompleted: 1 }, []);
      expect(unlocked.some((b) => b.id === "first-steps")).toBe(true);
      expect(unlocked.find((b) => b.id === "first-steps").xpReward).toBe(50);
    });

    it("awards week-warrior and precision-master for streak and accuracy", () => {
      const stats = {
        testsCompleted: 15,
        streakDays: 7,
        accuracy: 94,
      };
      const unlocked = evaluateMilestoneBadges(stats, [
        "first-steps",
        "dedicated-learner",
      ]);

      const ids = unlocked.map((b) => b.id);
      expect(ids).toContain("week-warrior");
      expect(ids).toContain("precision-master");
      expect(ids).not.toContain("first-steps"); // already earned
    });

    it("awards night-owl badge during late night hours", () => {
      const nightUnlocked = evaluateMilestoneBadges({ hourOfDay: 23 }, []);
      expect(nightUnlocked.some((b) => b.id === "night-owl")).toBe(true);

      const dayUnlocked = evaluateMilestoneBadges({ hourOfDay: 14 }, []);
      expect(dayUnlocked.some((b) => b.id === "night-owl")).toBe(false);
    });
  });
});
