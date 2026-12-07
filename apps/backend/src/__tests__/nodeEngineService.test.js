import { describe, it, expect } from "@jest/globals";
import { NodeEngineService } from "../services/core/NodeEngineService.js";

describe("NodeEngine Spaced Repetition & Recommendation Service", () => {
  const service = new NodeEngineService();

  describe("calculateMastery", () => {
    it("returns 0.0 for zero or invalid total attempts", () => {
      expect(service.calculateMastery(0, 0)).toBe(0.0);
      expect(service.calculateMastery(5, 0)).toBe(0.0);
      expect(service.calculateMastery(0, -1)).toBe(0.0);
    });

    it("calculates full mastery for 100% accuracy within optimal time", () => {
      expect(service.calculateMastery(10, 10, 50)).toBe(1.0);
      expect(service.calculateMastery(10, 10, 60)).toBe(1.0);
    });

    it("scales mastery with accuracy", () => {
      expect(service.calculateMastery(5, 10, 60)).toBe(0.5);
      expect(service.calculateMastery(8, 10, 60)).toBe(0.8);
    });

    it("penalizes mastery for excessively slow completion times", () => {
      const normalMastery = service.calculateMastery(10, 10, 60);
      const slowMastery = service.calculateMastery(10, 10, 120);
      expect(slowMastery).toBeLessThan(normalMastery);
      expect(slowMastery).toBe(0.5); // 1.0 * (60 / 120)
    });
  });

  describe("getTimeDecay (Forgetting Curve)", () => {
    it("returns 1.0 for never-attempted nodes", () => {
      expect(service.getTimeDecay(null)).toBe(1.0);
      expect(service.getTimeDecay(undefined)).toBe(1.0);
    });

    it("returns near-zero decay for attempts completed just now", () => {
      const justNow = new Date().toISOString();
      expect(service.getTimeDecay(justNow)).toBeLessThanOrEqual(0.01);
    });

    it("returns near-maximum decay for attempts completed 30 or more days ago", () => {
      const thirtyOneDaysAgo = new Date(
        Date.now() - 31 * 24 * 60 * 60 * 1000,
      ).toISOString();
      // Exponential forgetting curve: staleness asymptotically approaches 1.0.
      expect(service.getTimeDecay(thirtyOneDaysAgo)).toBeGreaterThanOrEqual(
        0.99,
      );
      expect(service.getTimeDecay(thirtyOneDaysAgo)).toBeLessThanOrEqual(1.0);

      const twoYearsAgo = new Date(
        Date.now() - 730 * 24 * 60 * 60 * 1000,
      ).toISOString();
      expect(service.getTimeDecay(twoYearsAgo)).toBe(1.0);
    });

    it("decays slower for items with higher ease factor", () => {
      const tenDaysAgo = new Date(
        Date.now() - 10 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const lowEase = service.getTimeDecay(tenDaysAgo, null, 1.3);
      const highEase = service.getTimeDecay(tenDaysAgo, null, 3.0);
      expect(highEase).toBeLessThan(lowEase);
    });

    it("dampens staleness when next review date is in the future", () => {
      const tenDaysAgo = new Date(
        Date.now() - 10 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const inFiveDays = new Date(
        Date.now() + 5 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const dueLater = service.getTimeDecay(tenDaysAgo, inFiveDays);
      const dueNow = service.getTimeDecay(tenDaysAgo, null);
      expect(dueLater).toBeLessThan(dueNow);
    });
  });

  describe("getRecommendationScore", () => {
    it("scores low-mastery, high-difficulty, stale nodes with highest priority", () => {
      const hardNode = { ai_meta: { difficulty_score: 0.9 } };
      const weakSkill = { mastery_score: 0.1, last_attempted_at: null };

      const easyNode = { ai_meta: { difficulty_score: 0.2 } };
      const strongSkill = {
        mastery_score: 0.9,
        last_attempted_at: new Date().toISOString(),
      };

      const weakPriority = service.getRecommendationScore(hardNode, weakSkill);
      const strongPriority = service.getRecommendationScore(
        easyNode,
        strongSkill,
      );

      expect(weakPriority).toBeGreaterThan(strongPriority);
      expect(weakPriority).toBeGreaterThan(0.7);
      expect(strongPriority).toBeLessThan(0.3);
    });
  });

  describe("shouldRevise (Ebbinghaus Threshold Check)", () => {
    it("requires revision if node has never been attempted", () => {
      expect(service.shouldRevise(null)).toBe(true);
      expect(service.shouldRevise({})).toBe(true);
    });

    it("triggers revision when time elapsed exceeds mastery threshold", () => {
      // 6 days ago (exceeds threshold of 5 days for mastery 0.1)
      const sixDaysAgo = new Date(
        Date.now() - 6 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const lowMasterySkill = {
        mastery_score: 0.1,
        last_attempted_at: sixDaysAgo,
      };

      expect(service.shouldRevise(lowMasterySkill)).toBe(true);

      // 1 hour ago (well below threshold of 5 days)
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const recentSkill = { mastery_score: 0.1, last_attempted_at: oneHourAgo };

      expect(service.shouldRevise(recentSkill)).toBe(false);
    });
  });

  describe("recordAttempt (per-user isolation)", () => {
    const makeDb = (handler) => {
      const calls = [];
      const client = {
        query: async (sql, params) => {
          calls.push({ sql: String(sql), params });
          return handler(String(sql), params) || { rows: [] };
        },
        release: () => {},
      };
      return { db: { connect: async () => client }, calls };
    };

    it("updates only the caller's user_node_skill and never shared nodes.ai_meta", async () => {
      const { db, calls } = makeDb((sql) => {
        if (/SELECT ai_meta FROM nodes/i.test(sql)) {
          return { rows: [{ ai_meta: { difficulty_score: 0.5 } }] };
        }
        if (/SELECT \* FROM user_node_skill/i.test(sql)) {
          return { rows: [{ attempt_count: 1, correct_count: 1 }] };
        }
        return { rows: [] };
      });
      const isolated = new NodeEngineService(db);

      const result = await isolated.recordAttempt(7, 42, true, 60);

      expect(result.success).toBe(true);
      const skillUpdate = calls.find((c) =>
        /UPDATE user_node_skill/i.test(c.sql),
      );
      expect(skillUpdate).toBeDefined();
      expect(skillUpdate.params).toEqual(expect.arrayContaining([7, 42]));
      expect(skillUpdate.sql).toMatch(/WHERE user_id = \$4 AND node_id = \$5/);

      // The shared difficulty signal must stay read-only: one learner's
      // self-reported answer can never move every other learner's ranking.
      expect(calls.some((c) => /UPDATE\s+nodes\b/i.test(c.sql))).toBe(false);
      expect(calls.some((c) => /ai_meta\s*=/i.test(c.sql))).toBe(false);
    });

    it("inserts a new skill row scoped to the caller", async () => {
      const { db, calls } = makeDb((sql) => {
        if (/SELECT ai_meta FROM nodes/i.test(sql)) {
          return { rows: [{ ai_meta: {} }] };
        }
        if (/SELECT \* FROM user_node_skill/i.test(sql)) {
          return { rows: [] };
        }
        return { rows: [] };
      });
      const isolated = new NodeEngineService(db);

      await isolated.recordAttempt(9, 3, false, 30);

      const insert = calls.find((c) =>
        /INSERT INTO user_node_skill/i.test(c.sql),
      );
      expect(insert).toBeDefined();
      expect(insert.params[0]).toBe(9);
      expect(insert.params[1]).toBe(3);
      expect(calls.some((c) => /UPDATE\s+nodes\b/i.test(c.sql))).toBe(false);
    });

    it("rejects invalid node ids without touching the database", async () => {
      const db = {
        connect: async () => {
          throw new Error("must not connect");
        },
      };
      const isolated = new NodeEngineService(db);

      await expect(
        isolated.recordAttempt(7, "topic-name", true),
      ).resolves.toEqual({
        success: false,
        skipped: true,
        reason: "invalid_node_id",
      });
    });
  });
});
