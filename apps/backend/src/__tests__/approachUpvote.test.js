import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  beforeAll,
  afterAll,
} from "@jest/globals";
import express from "express";
import http from "http";

const mockPoolQuery = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
    dbHelpers: { toCamel: (row) => row },
  }),
);
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  readQuery: jest.fn(),
}));
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 7, role: "user" };
    next();
  },
  admin: (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: { isPro: () => false, isTestPro: () => false },
}));
jest.unstable_mockModule("../middleware/origin.middleware.js", () => ({
  restrictAdminOrigin: (_req, _res, next) => next(),
  validateAdminApiKey: (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  auditMiddleware: () => (_req, _res, next) => next(),
}));
jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    loadAdminPermissions: (_req, _res, next) => next(),
    requireAdminPermission: (_req, _res, next) => next(),
  }),
);
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(async () => {}),
}));
jest.unstable_mockModule("../middleware/rateLimiterFactory.js", () => ({
  createRateLimiter: () => (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../services/core/analyticsService.js", () => ({
  recordPracticeAnalytics: jest.fn(),
}));
jest.unstable_mockModule("../utils/sanitizeError.js", () => ({
  sanitizeErrorMessage: (err) => err?.message || "Internal server error",
}));
jest.unstable_mockModule("../api/routes/bookmarks.js", () => ({
  getUnifiedBookmarkedQuestionIds: jest.fn(async () => []),
}));
jest.unstable_mockModule("../utils/cache.js", () => ({
  registerPracticeCacheReset: jest.fn(),
  invalidatePracticeCaches: jest.fn(),
}));

const { default: practiceRouter } = await import("../api/routes/practice.js");

// Regression coverage for issue #79: approach upvotes are one-per-user,
// recorded against the voter, and can never be inflated by repeat requests.
describe("POST /questions/:id/approaches/:approachId/upvote", () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/practice", practiceRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/practice`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    mockPoolQuery.mockReset();
  });

  const upvote = (questionId = 11, approachId = 22) =>
    fetch(
      `${baseUrl}/questions/${questionId}/approaches/${approachId}/upvote`,
      { method: "POST" },
    );

  it("records the vote against the voter and increments only on a new vote", async () => {
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ upvotes: 3 }] });

    const res = await upvote();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, upvotes: 3 });

    const [sql, params] = mockPoolQuery.mock.calls[0];
    // Identity-bound, unique vote record (PK approach_id + user_id).
    expect(sql).toContain("INSERT INTO practice_approach_votes");
    expect(sql).toContain("ON CONFLICT (approach_id, user_id) DO NOTHING");
    // Authors cannot upvote their own approach.
    expect(sql).toContain("user_id <> $3");
    // Counter only grows by the number of rows actually inserted.
    expect(sql).toMatch(
      /upvotes = COALESCE\(upvotes, 0\) \+ \(SELECT COUNT\(\*\)::int FROM vote\)/,
    );
    // Fully parameterized: approach, question, voter.
    expect(sql).not.toContain("22");
    expect(params).toEqual([22, 11, 7]);
  });

  it("returns the unchanged count when the same user votes again", async () => {
    // DB behaviour: the ON CONFLICT insert returns no row, so the update adds 0.
    mockPoolQuery.mockResolvedValue({ rows: [{ upvotes: 3 }] });

    const first = await (await upvote()).json();
    const second = await (await upvote()).json();

    expect(first.upvotes).toBe(3);
    expect(second.upvotes).toBe(3);
    expect(mockPoolQuery).toHaveBeenCalledTimes(2);
  });

  it("returns 404 instead of incrementing for a self-vote or unknown approach", async () => {
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });

    const res = await upvote();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: "Approach not found",
    });
  });

  it("rejects invalid ids before touching the database", async () => {
    const res = await upvote("not-a-number", 22);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      error: "Invalid question ID",
    });
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });
});
