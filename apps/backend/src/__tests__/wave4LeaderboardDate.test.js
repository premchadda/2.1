import { describe, it, expect, jest, beforeEach } from "@jest/globals";
import { getLeaderboardDateWindow } from "../services/core/leaderboardDateWindow.js";
const query = jest.fn();
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getServicePool: () => ({ connect: async () => ({ query: (...args) => query(...args), release: jest.fn() }) }),
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({ pool: { query }, dbHelpers: {} }),
);
const {
  getLeaderboard,
  recalculateDailyLeaderboard,
  recalculateWeeklyLeaderboard,
} = await import("../services/core/leaderboardService.js");
describe("IST calendar leaderboard binding without changing score/rank policy", () => {
  beforeEach(() => query.mockReset());
  it("India midnight and UTC midnight share correct half-open calendar bounds", () => {
    const prev = getLeaderboardDateWindow("2026-12-24T18:29:59.999Z");
    const next = getLeaderboardDateWindow("2026-12-24T18:30:00.000Z");
    const midnight = getLeaderboardDateWindow("2026-12-25T00:00:00.000Z");
    expect(prev.scopeDate).toBe("2026-12-24");
    expect(next.scopeDate).toBe("2026-12-25");
    expect(prev.endExclusive).toBe(next.start);
    expect(midnight).toEqual(next);
    expect(new Date(next.start).toISOString()).toBe("2026-12-24T18:30:00.000Z");
    expect(new Date(next.endExclusive).toISOString()).toBe(
      "2026-12-25T18:30:00.000Z",
    );
  });
  it("weekly Monday starts Sunday evening UTC, excludes exact next Monday", () => {
    const a = getLeaderboardDateWindow("2026-12-20T18:29:59.999Z", true);
    const b = getLeaderboardDateWindow("2026-12-20T18:30:00.000Z", true);
    expect(a.scopeDate).toBe("2026-12-14");
    expect(b.scopeDate).toBe("2026-12-21");
    expect(a.endExclusive).toBe(b.start);
    expect(new Date(b.endExclusive).toISOString()).toBe(
      "2026-12-27T18:30:00.000Z",
    );
  });
  it("daily and weekly API reads bind valid timestamp strings, retain original rank and exclude boundary", async () => {
    const rows = [
      {
        id: 1,
        user_id: 1,
        score: 12,
        accuracy: 100,
        time_spent: 5,
        submitted_at: "2026-12-24T18:29:59.999Z",
      },
      {
        id: 2,
        user_id: 2,
        score: 10,
        accuracy: 50,
        time_spent: 9,
        submitted_at: "2026-12-24T18:30:00.000Z",
      },
      {
        id: 3,
        user_id: 3,
        score: 15,
        accuracy: 75,
        time_spent: 7,
        submitted_at: "2026-12-25T18:29:59.999Z",
      },
      {
        id: 4,
        user_id: 4,
        score: 100,
        accuracy: 100,
        time_spent: 1,
        submitted_at: "2026-12-25T18:30:00.000Z",
      },
    ];
    query.mockResolvedValueOnce({ rows }).mockResolvedValueOnce({ rows: [] });
    const result = await getLeaderboard({ type: "daily", date: "2026-12-25" });
    expect(query.mock.calls[0][1]).toEqual([
      "2026-12-24T18:30:00.000Z",
      "2026-12-25T18:30:00.000Z",
    ]);
    expect(query.mock.calls[0][0]).toMatch(/a\.submitted_at < \$2/);
    expect(result.scopeKey).toBe("daily:2026-12-25");
    expect(
      result.entries.map(({ userId, score, rank }) => [userId, score, rank]),
    ).toEqual([
      [3, 15, 1],
      [2, 10, 2],
    ]);
    query.mockResolvedValueOnce({ rows: [] });
    const weekly = await getLeaderboard({
      type: "weekly",
      date: "2026-12-20T18:30:00.000Z",
    });
    expect(weekly.scopeKey).toBe("weekly:2026-12-21");
    expect(query.mock.calls[2][1]).toEqual([
      "2026-12-20T18:30:00.000Z",
      "2026-12-27T18:30:00.000Z",
    ]);
  });
  it("recalculation reads only matching IST window and preserves explicit legacy timestamp fallback", async () => {
    query.mockResolvedValue({ rows: [] });
    const daily = await recalculateDailyLeaderboard(
      new Date("2026-12-24T18:30:00.000Z"),
    );
    expect(daily.batchDate).toBe("2026-12-25");
    const dailyRead = query.mock.calls.find(([sql]) => sql.includes("FROM attempts a"));
    expect(dailyRead[0]).toContain(
      "COALESCE(a.submitted_at, a.updated_at, a.created_at)",
    );
    expect(dailyRead[1]).toEqual([
      "2026-12-24T18:30:00.000Z",
      "2026-12-25T18:30:00.000Z",
    ]);
    query.mockClear();
    const weekly = await recalculateWeeklyLeaderboard(
      new Date("2026-12-20T18:30:00.000Z"),
    );
    expect(weekly.scopeKey).toBe("weekly:2026-12-21");
    const weeklyRead = query.mock.calls.find(([sql]) => sql.includes("FROM attempts a"));
    expect(weeklyRead[1]).toEqual([
      "2026-12-20T18:30:00.000Z",
      "2026-12-27T18:30:00.000Z",
    ]);
  });
});
