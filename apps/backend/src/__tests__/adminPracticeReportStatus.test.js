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
    req.user = { id: 1, role: "admin", isAdmin: true };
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

describe("PUT /api/practice/reports/admin/:id/status", () => {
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

  it.each(["pending", "resolved", "rejected", "dismissed"])(
    "accepts status %s",
    async (status) => {
      mockPoolQuery.mockResolvedValueOnce({ rows: [{ id: 12, status }] });
      const res = await fetch(`${baseUrl}/reports/admin/12/status`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status }),
      });
      expect(res.status).toBe(200);
      expect(mockPoolQuery).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE question_reports"),
        [status, null, 12],
      );
    },
  );

  it("rejects unknown status values with 400", async () => {
    const res = await fetch(`${baseUrl}/reports/admin/12/status`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "bogus" }),
    });
    expect(res.status).toBe(400);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });
});
