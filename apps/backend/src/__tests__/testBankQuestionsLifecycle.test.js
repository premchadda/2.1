import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import express from "express";

// #58: GET /api/tests/:testId/questions must not serve the question bank of
// draft / review tests (or archived/inactive ones), and must not serve a live
// contest before its scheduled start. Published tests keep working.

const mockFindTest = jest.fn();
const mockSeriesLookup = jest.fn(async () => null);
const mockSeriesQuery = jest.fn();
const mockFetchTestQuestions = jest.fn();
const mockEnrichQuestionsWithImageAssets = jest.fn(
  async (questions) => questions,
);
const mockSanitizeQuestionForAttempt = jest.fn((question) => question);

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      pool: {
        query: (...args) => mockSeriesQuery(...args),
        connect: jest.fn(),
      },
      toCamel: (row) => row,
      find: jest.fn(async () => []),
    },
    pool: { query: jest.fn(), connect: jest.fn() },
  }),
);

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  applyIdentityGucs: jest.fn(),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
  optionalAuth: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(),
}));

jest.unstable_mockModule("../shared/utils/attempt-limits.js", () => ({
  checkAttemptLimitFromCount: jest.fn(async () => ({ allowed: true })),
}));

jest.unstable_mockModule("../infrastructure/queue/queueManager.js", () => ({
  isQueueEnabled: jest.fn(() => false),
}));

jest.unstable_mockModule("../services/core/index.js", () => ({
  analyticsService: {},
  leaderboardService: {},
  notificationService: {},
  recommendationService: {},
}));

jest.unstable_mockModule("../shared/utils/public-id-response.js", () => ({
  getPublicResponseId: (_db, _collection, _row, fallback) => fallback,
}));

jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: {
    getTestEntitlement: jest.fn(() => ({ canAttempt: true })),
  },
}));

jest.unstable_mockModule("../shared/utils/test-utils.js", () => ({
  findTestByIdentifier: (...args) => mockFindTest(...args),
}));

const mockControllerRouter = express.Router();
const mockCatalogQuizRouter = express.Router();

jest.unstable_mockModule("../modules/tests/test.controller.js", () => ({
  default: mockControllerRouter,
}));

jest.unstable_mockModule("../modules/tests/catalogQuiz.routes.js", () => ({
  default: mockCatalogQuizRouter,
  toPublicQuizDTO: (quiz) => quiz,
}));

jest.unstable_mockModule("../modules/tests/testRevisions.service.js", () => ({
  ensureInitialRevision: jest.fn(),
  getTestRevisionById: jest.fn(),
}));

jest.unstable_mockModule("../services/core/sessionHandoffService.js", () => ({
  isSourceSessionEvicted: jest.fn(() => false),
}));

jest.unstable_mockModule("../modules/tests/test.helpers.js", () => ({
  SECTION_TIME_TOLERANCE: 10,
  fetchTestQuestions: (...args) => mockFetchTestQuestions(...args),
  fetchPinnedAttemptQuestions: jest.fn(async () => []),
  areAttemptQuestionsPinned: jest.fn(() => false),
  saveAttemptQuestionSnapshots: jest.fn(),
  prepareAttemptQuestions: jest.fn(),
  prepareFrozenRevisionArtifact: jest.fn(async () => null),
  findAttemptByIdentifier: jest.fn(),
  findSeriesByIdentifier: (...args) => mockSeriesLookup(...args),
  getTestSeriesId: jest.fn(() => null),
  normalizeSubmittedAnswers: jest.fn(),
  publishEvent: jest.fn(),
  enrichTestsWithBannerAssets: jest.fn(async (tests) => tests),
  enrichQuestionsWithImageAssets: (...args) =>
    mockEnrichQuestionsWithImageAssets(...args),
  refreshPinnedQuestionImages: jest.fn(),
  sanitizeQuestionForAttempt: (...args) =>
    mockSanitizeQuestionForAttempt(...args),
  normalizeOptionIndex: jest.fn(),
  getQuestionId: jest.fn(),
  getQuestionOptionIds: jest.fn(),
  getQuestionCorrectOptionIds: jest.fn(),
  getCorrectOption: jest.fn(),
  fetchTestCommunityQuestionStats: jest.fn(),
  getRankAndPercentile: jest.fn(),
  buildResultPayload: jest.fn(),
  toPublicTestDTO: jest.fn((test) => test),
}));

const { default: testRouter } = await import("../modules/tests/test.routes.js");

const invokeFinalHandler = async (router, method, path, reqOverrides = {}) => {
  const layer = router.stack.find(
    (entry) =>
      entry.route &&
      entry.route.path === path &&
      entry.route.methods?.[method.toLowerCase()],
  );
  if (!layer) throw new Error(`Route ${method} ${path} not found`);
  const handlers = layer.route.stack.map((s) => s.handle);
  const handler = handlers[handlers.length - 1];

  const req = {
    method: method.toUpperCase(),
    path,
    query: {},
    params: {},
    body: {},
    headers: {},
    user: { id: 5, role: "student" },
    ...reqOverrides,
  };
  let statusCode = 200;
  let body = null;
  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      body = payload;
      return res;
    },
    setHeader: jest.fn(),
    set: jest.fn(),
  };

  await handler(req, res, (err) => {
    if (err) throw err;
  });

  return { statusCode, body };
};

const getTestBank = (test, reqOverrides = {}) => {
  mockFindTest.mockResolvedValue(test);
  return invokeFinalHandler(testRouter, "GET", "/:testId/questions", {
    params: { testId: "1" },
    ...reqOverrides,
  });
};

describe("test-bank questions lifecycle guard (#58)", () => {
  it("never loads published Coming Soon questions even when the hidden start is past", async () => {
    mockFetchTestQuestions.mockClear();
    const { statusCode, body } = await getTestBank({
      id: 1,
      status: "published",
      isActive: true,
      isComingSoon: true,
      isLive: true,
      scheduledAt: "2020-01-01T00:00:00Z",
      totalQuestions: 100,
    });
    expect(statusCode).toBe(409);
    expect(body.code).toBe("TEST_COMING_SOON");
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchTestQuestions.mockResolvedValue([]);
  });

  it.each(["draft", "review"])("denies %s tests", async (status) => {
    const { statusCode, body } = await getTestBank({
      id: 1,
      status,
      isActive: true,
    });

    expect(statusCode).toBe(403);
    expect(body.code).toBe("TEST_NOT_AVAILABLE");
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it.each(["archived"])("returns 404 for %s tests", async (status) => {
    const { statusCode, body } = await getTestBank({
      id: 1,
      status,
      isActive: true,
    });

    expect(statusCode).toBe(404);
    expect(body.code).toBe("TEST_UNAVAILABLE");
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("returns 404 for inactive tests", async () => {
    const { statusCode } = await getTestBank({
      id: 1,
      status: "published",
      isActive: false,
    });

    expect(statusCode).toBe(404);
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("denies a live contest before its scheduled start", async () => {
    const { statusCode, body } = await getTestBank({
      id: 1,
      status: "scheduled",
      type: "live-tests",
      isActive: true,
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });

    expect(statusCode).toBe(403);
    expect(body.code).toBe("LIVE_TEST_NOT_STARTED");
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("allows a published test and keeps the response shape", async () => {
    const { statusCode, body } = await getTestBank({
      id: 1,
      status: "published",
      type: "mock-tests",
      isActive: true,
    });

    expect(statusCode).toBe(200);
    expect(body).toEqual({
      success: true,
      count: 0,
      questionsPinned: false,
      data: [],
    });
    expect(mockFetchTestQuestions).toHaveBeenCalledTimes(1);
  });

  it("allows a legacy test with no status", async () => {
    const { statusCode } = await getTestBank({ id: 1, isActive: true });

    expect(statusCode).toBe(200);
  });

  it("allows admins to inspect draft tests", async () => {
    const { statusCode } = await getTestBank(
      { id: 1, status: "draft", isActive: true },
      { user: { id: 1, role: "admin" } },
    );

    expect(statusCode).toBe(200);
  });
});

it("starts result community stats during snapshot loading, only for the owner", async () => {
  const h = await import("../modules/tests/test.helpers.js");
  const attempt = {
    id: 8,
    userId: 5,
    testId: 10,
    status: "completed",
    submittedAt: "2026-12-23T00:00:00Z",
  };
  const questions = [{ id: 42, text: "Pinned question" }];
  const rank = { rank: 1 };
  const stats = { 42: { attempts: 3 } };
  const order = [];
  h.findAttemptByIdentifier.mockResolvedValue(attempt);
  mockFindTest.mockResolvedValue({ id: 10, seriesId: 7 });
  h.fetchPinnedAttemptQuestions.mockImplementationOnce(async () => {
    order.push("snapshot-start");
    await Promise.resolve();
    order.push("snapshot-end");
    return questions;
  });
  h.refreshPinnedQuestionImages.mockResolvedValueOnce(questions);
  h.areAttemptQuestionsPinned.mockReturnValueOnce(true);
  h.getRankAndPercentile.mockResolvedValueOnce(rank);
  h.fetchTestCommunityQuestionStats.mockImplementationOnce(async () => {
    order.push("community-start");
    return stats;
  });
  h.buildResultPayload.mockImplementationOnce((_test, a, q, _id, r, c) => ({
    attemptId: a.id,
    questions: q,
    rank: r.rank,
    communityStats: c,
    seriesId: 7,
  }));
  const app = express();
  app.use((req, _res, next) => {
    req.user = { id: Number(req.get("x-fixture-viewer")), role: "student" };
    next();
  });
  app.use("/api/tests", testRouter);
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const url = `http://127.0.0.1:${server.address().port}/api/tests/10/result/8`;
    const denied = await fetch(url, { headers: { "x-fixture-viewer": "6" } });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ success: false });
    expect(order).toEqual([]);
    const allowed = await fetch(url, { headers: { "x-fixture-viewer": "5" } });
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({
      success: true,
      data: {
        attemptId: 8,
        questions,
        rank: 1,
        communityStats: stats,
        seriesId: 7,
        questionsPinned: true,
        isCompleted: true,
      },
    });
    expect(order).toEqual([
      "community-start",
      "snapshot-start",
      "snapshot-end",
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("public series catalog exact lookup", () => {
  const uuid = "36430bc2-3c15-44db-baed-d6d0ede73588";
  const publicId = `ser_${uuid}`;
  const papers = [
    { id: 21, title: "One" },
    { id: 22, title: "Two" },
  ];
  const serve = (seriesId, query = {}) =>
    invokeFinalHandler(testRouter, "GET", "/series/:seriesId", {
      params: { seriesId },
      query,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    mockSeriesLookup.mockResolvedValue(null);
    mockSeriesQuery.mockReset();
  });

  it.each([
    [publicId, [null, publicId, null]],
    [uuid, [null, publicId, null]],
    ["42", [42, null, null]],
    ["0042", [42, null, null]],
    ["ssc-cgl-2026-tier-2", [null, null, "ssc-cgl-2026-tier-2"]],
  ])(
    "reads exact %s with one bounded SQL page and exact total",
    async (identifier, params) => {
      mockSeriesQuery.mockResolvedValue({
        rows: [{ ...papers[1], _catalog_total: 2 }],
      });
      const result = await serve(identifier, { page: "2", limit: "1" });
      expect(result.statusCode).toBe(200);
      expect(result.body).toEqual({
        success: true,
        count: 1,
        total: 2,
        data: [papers[1]],
      });
      expect(mockSeriesQuery).toHaveBeenCalledTimes(1);
      expect(mockSeriesQuery).toHaveBeenCalledWith(
        expect.stringContaining("LEFT JOIN LATERAL"),
        [...params, 1, 1],
      );
      expect(mockSeriesLookup).not.toHaveBeenCalled();
      expect(mockSeriesQuery.mock.calls[0][0]).toContain(
        "IN ('published', 'active')",
      );
      expect(mockSeriesQuery.mock.calls[0][0]).toContain("LIMIT $4 OFFSET $5");
    },
  );

  it("retains the exact total on an out-of-range paginated request", async () => {
    mockSeriesQuery.mockResolvedValue({
      rows: [{ id: null, _catalog_total: 2 }],
    });
    expect((await serve(publicId, { page: "99", limit: "1" })).body).toEqual({
      success: true,
      count: 0,
      total: 2,
      data: [],
    });
    expect(mockSeriesQuery).toHaveBeenCalledTimes(1);
    expect(mockSeriesLookup).not.toHaveBeenCalled();
  });

  it("bounded legacy alias fallback keeps an empty page and its exact total", async () => {
    mockSeriesQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: null, _catalog_total: 2 }] });
    mockSeriesLookup.mockResolvedValue({ id: 42 });
    expect(
      (await serve("SSC-CGL-2026-TIER-2", { page: "99", limit: "1" })).body,
    ).toEqual({ success: true, count: 0, total: 2, data: [] });
    expect(mockSeriesQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("LIMIT $2 OFFSET $3"),
      [42, 1, 98],
    );
  });

  it("returns a genuinely empty exact series without fallback", async () => {
    mockSeriesQuery.mockResolvedValue({ rows: [{ id: null, title: null }] });
    expect((await serve(publicId)).body).toEqual({
      success: true,
      count: 0,
      total: 0,
      data: [],
    });
    expect(mockSeriesQuery).toHaveBeenCalledTimes(1);
    expect(mockSeriesLookup).not.toHaveBeenCalled();
  });

  it("preserves case-insensitive or other legacy alias resolution after a miss", async () => {
    mockSeriesQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: papers });
    mockSeriesLookup.mockResolvedValue({ id: 42 });
    expect((await serve("SSC-CGL-2026-TIER-2")).body).toEqual({
      success: true,
      count: 2,
      total: 2,
      data: papers,
    });
    expect(mockSeriesLookup).toHaveBeenCalledWith("SSC-CGL-2026-TIER-2");
    expect(mockSeriesQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("AND series_id = $1"),
      [42],
    );
  });

  it("keeps numeric orphan fallback if no exact series resolves", async () => {
    mockSeriesQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: papers });
    expect((await serve("42")).body).toMatchObject({ total: 2, data: papers });
    expect(mockSeriesQuery).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("AND series_id = $1"),
      [42],
    );
  });

  it("falls back safely on unsupported schema", async () => {
    mockSeriesQuery
      .mockRejectedValueOnce(
        Object.assign(new Error("column missing"), { code: "42703" }),
      )
      .mockResolvedValueOnce({ rows: papers });
    mockSeriesLookup.mockResolvedValue({ id: 42 });
    expect((await serve(publicId)).body).toMatchObject({
      total: 2,
      data: papers,
    });
    expect(mockSeriesLookup).toHaveBeenCalledWith(publicId);
  });
});
