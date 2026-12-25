import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockQuery = jest.fn();
const mockRelease = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      connect: async () => ({
        query: (...args) => mockQuery(...args),
        release: mockRelease,
      }),
      query: (...args) => mockQuery(...args),
    },
    dbHelpers: {},
  }),
);

const { default: rankingService } =
  await import("../modules/ranking/ranking.service.js");

describe("rankingService privacy", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("excludes opted-out learners from every public ranking query", async () => {
    mockQuery.mockResolvedValue({ rows: [] });

    await rankingService.getOverallRanking({});
    await rankingService.getSubjectRanking(1, {});
    await rankingService.getExamRanking(2, {});
    await rankingService.getTopPerformers({});
    await rankingService.getUserRank(3);

    expect(mockQuery).toHaveBeenCalledTimes(5);
    for (const [sql] of mockQuery.mock.calls) {
      expect(sql).toContain("showOnLeaderboard");
      expect(sql).toContain("<> 'false'");
    }
  });

  it("never publishes another learner's id, name or avatar", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          user_id: 5,
          name: "Real Person",
          avatar_url: "https://cdn.example/x.png",
          rank: 1,
          total_tests: 3,
          avg_percentage: "80.5",
          total_score: 200,
        },
      ],
    });

    const rows = await rankingService.getOverallRanking({ limit: 10 });

    expect(rows[0]).toEqual({
      rank: 1,
      total_tests: 3,
      avg_percentage: "80.5",
      total_score: 200,
      name: "Learner 1",
    });
    expect(rows[0]).not.toHaveProperty("userId");
    expect(rows[0]).not.toHaveProperty("avatarUrl");
  });

  it("drops avatar URLs from top performers", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        {
          user_id: 5,
          name: "Real Person",
          avatar_url: "https://cdn.example/x.png",
          total_tests: "2",
          total_score: "100",
          avg_percentage: "50",
        },
      ],
    });

    const rows = await rankingService.getTopPerformers({ limit: 5 });

    expect(rows[0]).not.toHaveProperty("avatarUrl");
    expect(rows[0].name).toBe("Real P.");
  });

  it("ranks completed attempts using submitted_at, never a nonexistent completion column", async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await rankingService.getRankHistory(7, { days: 30 });
    await rankingService.calculatePercentile(7, 10);
    await rankingService.getTopPerformers({ period: "week" });
    await rankingService.getTopPerformers({ period: "month" });
    expect(mockQuery).toHaveBeenCalledTimes(4);
    for (const [sql] of mockQuery.mock.calls) {
      expect(sql).toContain("submitted_at");
      expect(sql).not.toContain("completed_at");
    }
  });

  it("clamps caller-supplied paging", async () => {
    mockQuery.mockResolvedValue({ rows: [] });

    await rankingService.getOverallRanking({ limit: 9999, offset: -5 });

    const [, params] = mockQuery.mock.calls[0];
    expect(params).toEqual([100, 0]);
  });
});
