import {
  afterAll, beforeAll, beforeEach, describe, it, expect, jest,
} from "@jest/globals";
import express from "express";

const mockQuery = jest.fn();
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  readQuery: mockQuery,
}));
jest.unstable_mockModule("../infrastructure/database/postgres-helpers.js", () => ({
  pool: { query: mockQuery },
  dbHelpers: { toCamel: (row) => row, find: async () => [] },
}));
jest.unstable_mockModule("../middleware/responseCache.js", () => ({
  default: () => (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
}));
const { default: publicStatsRouter } = await import("../api/routes/public-stats.js");
const { default: legacySeriesRouter } = await import("../api/routes/test-series-public.js");
const { classifyCatalogTest, enrichPublicSeriesCounts, publicCatalogVisibility, enrichAnnouncementSchedules, toAnnouncementDTO } =
  await import("../modules/tests/publicCatalogCounts.js");

const mixedCounts = {
  all_published_items: 5,
  permanent_tests: 3,
  live_tests: 1,
  quizzes: 1,
  previous_year_papers: 1,
  mock_tests: 2,
  free_tests: 1,
  free_mock_tests: 1,
};
const expected = {
  allPublishedItems: 5,
  permanentTests: 3,
  liveTests: 1,
  quizzes: 1,
  previousYearPapers: 1,
  mockTests: 2,
  freeTests: 1,
  freeMockTests: 1,
};

let server, base;
beforeAll(async () => {
  const app = express();
  app.use("/api/public-stats", publicStatsRouter);
  app.use("/api/test-series", legacySeriesRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => mockQuery.mockReset());

describe("Public catalog count policy", () => {
  it("uses one selected live session across announcement cards, never paper internals", async () => {
    const announced = { id: 1036, isComingSoon: true, isLive: true, type: "live-tests", scheduledAt: "2099-01-01T00:00:00Z", duration: 135, totalMarks: 390, totalQuestions: 145 };
    const ordinary = { id: 7, isComingSoon: true, type: "mock", scheduledAt: "2099-01-01T00:00:00Z", duration: 60 };
    const query = jest.fn().mockResolvedValue({ rows: [{ test_id: 1036, live_test_id: 8, start_time: "2099-01-02T05:57:00Z", end_time: "2099-01-02T08:12:00Z" }] });
    const rows = await enrichAnnouncementSchedules([announced, ordinary], query);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("DISTINCT ON (l.test_id)"), [[1036]]);
    expect(toAnnouncementDTO(rows[0])).toMatchObject({ liveTestId: 8, canAttempt: false, announcementSchedule: { startsAt: "2099-01-02T05:57:00.000Z", endsAt: "2099-01-02T08:12:00.000Z" } });
    expect(toAnnouncementDTO(rows[0])).not.toHaveProperty("duration");
    expect(toAnnouncementDTO(rows[0])).not.toHaveProperty("totalMarks");
    expect(toAnnouncementDTO(rows[1])).not.toHaveProperty("announcementSchedule");
    expect(toAnnouncementDTO({ ...announced, scheduledAt: null, duration: null })).not.toHaveProperty("announcementSchedule");
    await enrichAnnouncementSchedules([ordinary], query);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ type: "Pro", category: "Mock Tests", content_source: "json" }, "mock"],
    [{ type: "Pro", tags: ["  LIVE-TESTS "] }, "live"],
    [{ testCategoryId: 20, type: "Pro" }, "live"],
    [{ type: "Pro", test_type: "Quizzes", is_live: true }, "quiz"],
    [{ testType: "live-tests", tags: ["PYP"] }, "live"],
    [{ testType: "MOCK", tags: [" Quiz "] }, "quiz"],
    [{ category: "PYPs", test_type: "full-length", type: "Pro" }, "pyp"],
    [{ type: "Pro", tags: ["previous-year"] }, "pyp"],
    [{ category: "Mock Tests", title: "CGL Live Test 2" }, "live"],
    [{ category: "Practice", title: "Regular assessment" }, "other"],
  ])("classifies legacy %j as %s", (test, kind) => {
    expect(classifyCatalogTest(test)).toBe(kind);
  });

  it("requires active, nondeleted, nonorphaned published rows and visible parent if present", () => {
    const scope = publicCatalogVisibility("t");
    expect(scope).toContain("t.is_active = true");
    expect(scope).toContain("COALESCE(t.is_deleted, false) = false");
    expect(scope).toContain("COALESCE(t._orphaned, false) = false");
    expect(scope).toContain("IN ('published', 'active')");
    expect(scope).toContain("LOWER(BTRIM(COALESCE(t.status, '')))");
    expect(scope).toContain("t.series_id IS NULL");
    expect(scope).toContain("catalog_parent.is_active = true");
    expect(scope).toContain("COALESCE(catalog_parent.is_deleted, false) = false");
    expect(scope).not.toContain("content_source");
  });

  it("keeps all published count backward compatible while separating permanent and transient", async () => {
    mockQuery.mockResolvedValue({
      rows: [{ ...mixedCounts, tests: 5, test_series: 1, standalone_quizzes: 0,
        users: 1, questions: 20, exam_totals: { example: { tests: 5, series: 1 } } }],
    });
    const response = await fetch(base + "/api/public-stats");
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({
      tests: 5, testSeries: 1, standaloneQuizzes: 0, ...expected,
    });
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toContain(publicCatalogVisibility("t"));
    expect(sql).toContain("catalog_kind NOT IN ('live', 'quiz')");
    expect(sql).toContain("q.status IS NULL OR LOWER(BTRIM(q.status)) IN ('active', 'published')");
    expect(sql).not.toMatch(/FROM (questions|test_questions)\s+.*GROUP BY series_id/);
  });

  it("uses the same live counts for the paginated legacy series route, including true zero", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ total: "2" }] })
      .mockResolvedValueOnce({ rows: [{ id: 33, title: "Mixed" }, { id: 44, title: "Empty" }] })
      .mockResolvedValueOnce({ rows: [{ ...mixedCounts, series_id: 33 }] });
    const response = await fetch(base + "/api/test-series");
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.total).toBe(2);
    expect(payload.data).toEqual([
      expect.objectContaining({ id: 33, totalTests: 3, total_tests: 3, ...expected }),
      expect.objectContaining({ id: 44, totalTests: 0, total_tests: 0, allPublishedItems: 0 }),
    ]);
    expect(mockQuery).toHaveBeenCalledTimes(3);
    expect(mockQuery.mock.calls[2][1]).toEqual([[33, 44]]);
    expect(mockQuery.mock.calls[1][0]).not.toContain("total_tests");
    expect(mockQuery.mock.calls[2][0]).toContain(publicCatalogVisibility("t"));
  });

  it("scopes completed permanent tests to the owner without counting repeat attempts", async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [{ ...mixedCounts, series_id: 33, permanent_completed_tests: 2 }],
    });
    const result = await enrichPublicSeriesCounts([
      { id: 33, totalTests: 999 },
      { id: 44, totalTests: 999 },
    ], query, 17);
    expect(result[0]).toMatchObject({ id: 33, totalTests: 3, permanentCompletedTests: 2 });
    expect(result[1]).toMatchObject({ id: 44, totalTests: 0, permanentCompletedTests: 0 });
    const [sql, params] = query.mock.calls[0];
    expect(params).toEqual([[33, 44], 17]);
    expect(sql).toContain("EXISTS (SELECT 1 FROM attempts a");
    expect(sql).toContain("a.user_id = $2 AND a.test_id = t.id");
    expect(sql).toContain("a.is_active = true AND NOT COALESCE(a.is_deleted, false)");
    expect(sql).toContain("catalog_kind NOT IN ('live', 'quiz') AND completed");
  });
});
