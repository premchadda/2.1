import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockPoolQuery = jest.fn();
const mockDbHelpers = {
  pool: { query: (...args) => mockPoolQuery(...args) },
  getTableName: jest.fn((c) => (c === "testSeries" ? "test_series" : c)),
  find: jest.fn(),
  findOne: jest.fn(),
  findById: jest.fn(),
  findByPublicId: jest.fn(),
  isValidPublicId: jest.fn(() => false),
  toCamel: jest.fn((row) => row),
  withTransaction: jest.fn(async (callback) =>
    callback({ query: (...args) => mockPoolQuery(...args) }),
  ),
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
    dbHelpers: mockDbHelpers,
    PostgresHelpers: { pool: { query: (...args) => mockPoolQuery(...args) } },
    withTransaction: mockDbHelpers.withTransaction,
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  ROLES: { ADMIN: "admin", USER: "user" },
  protect: (req, _res, next) => next(),
  auth: (req, _res, next) => next(),
  admin: (_req, _res, next) => next(),
  optionalAuth: (_req, _res, next) => next(),
  requireRole: () => (_req, _res, next) => next(),
  proPass: (_req, _res, next) => next(),
  requireImageAuth: (_req, _res, next) => next(),
  authRateLimiter: (_req, _res, next) => next(),
  isUserAdminRequest: jest.fn(() => false),
  isHigherRole: jest.fn(() => false),
  invalidateUserCache: jest.fn(),
  invalidateSessionCache: jest.fn(),
  setCachedSession: jest.fn(),
  clearAuthCaches: jest.fn(),
}));

const { default: notificationsRouter } =
  await import("../api/routes/notifications.js");
const { default: seriesRouter } = await import("../api/routes/series.js");
const { getAttemptedTestsPayload } =
  await import("../shared/utils/attempt-utils.js");
const { getEnrolledSeriesIds } =
  await import("../services/EnrollmentService.js");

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
    headers: {},
    user: null,
    ...reqOverrides,
  };
  let statusCode = 200;
  let body = null;
  const res = {
    status(c) {
      statusCode = c;
      return res;
    },
    json(p) {
      body = p;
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

describe("Backend hot-path response-time optimizations", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("notifications GET / fetches rows + total in one query (plus parallel unreadCount) and joins test_series", async () => {
    const sqlLog = [];
    mockPoolQuery.mockImplementation(async (sql, params) => {
      sqlLog.push({ sql, params });
      if (/FROM notifications[\s\S]*LIMIT/i.test(sql)) {
        return {
          rows: [
            {
              id: 1,
              title: "Score ready",
              message: "Check rank",
              type: "result",
              is_read: false,
              created_at: new Date().toISOString(),
              link_url: null,
              metadata: { testId: 46 },
              _total_count: 1,
            },
          ],
        };
      }
      if (/is_read = false/i.test(sql)) {
        return { rows: [{ count: 1 }] };
      }
      if (/INNER JOIN test_series ts/i.test(sql)) {
        return { rows: [{ test_id: 46, series_slug: "ssc-cgl-2026" }] };
      }
      return { rows: [] };
    });

    const { statusCode, body } = await invokeFinalHandler(
      notificationsRouter,
      "GET",
      "/",
      { user: { id: 7 }, query: { limit: "10", page: "1" } },
    );

    expect(statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.unreadCount).toBe(1);
    expect(body.pagination.total).toBe(1);
    expect(body.data[0].link).toBe("/ssc-cgl-2026/tests/46/result");
    expect(body.data[0]._total_count).toBeUndefined();
    // Window-function query + unreadCount + 1 joined slug query = 3 total queries (down from 5 sequential)
    expect(sqlLog).toHaveLength(3);
    expect(sqlLog[0].sql).toContain("COUNT(*) OVER()::int AS _total_count");
    expect(sqlLog[2].sql).toContain("INNER JOIN test_series ts");
  });

  it("series GET /:slug avoids series_id::text casts and reuses cached static metadata", async () => {
    const sqlLog = [];
    mockDbHelpers.findOne.mockResolvedValue({
      id: 33,
      slug: "ssc-cgl-2026-tier-2",
      title: "SSC CGL 2026 Tier 2",
      category: "cat-1",
      examId: "exam-1",
      isActive: true,
    });
    mockPoolQuery.mockImplementation(async (sql, params) => {
      sqlLog.push({ sql, params });
      if (/FROM tests/i.test(sql)) {
        return { rows: [{ actual_count: "12", free_count: "2" }] };
      }
      if (/FROM enrollments/i.test(sql)) {
        return { rows: [{ count: "45" }] };
      }
      if (/FROM stages/i.test(sql)) {
        return { rows: [{ id: 1, name: "Tier 2" }] };
      }
      if (/FROM exam_categories/i.test(sql)) {
        return { rows: [{ id: 1, category_id: "cat-1", label: "SSC" }] };
      }
      if (/FROM exams/i.test(sql)) {
        return { rows: [{ id: 1, exam_id: "exam-1", title: "SSC CGL" }] };
      }
      return { rows: [] };
    });

    const first = await invokeFinalHandler(seriesRouter, "GET", "/:slug", {
      params: { slug: "ssc-cgl-2026-tier-2" },
    });
    expect(first.statusCode).toBe(200);
    expect(first.body.data.totalTests).toBe(12);
    expect(first.body.data.categoryName).toBe("SSC");
    expect(first.body.data.examName).toBe("SSC CGL");
    expect(sqlLog.every((q) => !q.sql.includes("series_id::text"))).toBe(true);

    // Second request uses 60s cached static metadata (no exam_categories/exams/stages queries)
    sqlLog.length = 0;
    const second = await invokeFinalHandler(seriesRouter, "GET", "/:slug", {
      params: { slug: "ssc-cgl-2026-tier-2" },
    });
    expect(second.statusCode).toBe(200);
    expect(sqlLog.some((q) => /FROM exam_categories/i.test(q.sql))).toBe(false);
    expect(sqlLog.some((q) => /FROM exams/i.test(q.sql))).toBe(false);
  });

  it("getAttemptedTestsPayload uses single 1-RTT JOIN query when Postgres pool is available", async () => {
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        {
          series_id: 1,
          test_id: 46,
          is_reattempt: false,
          resolved_series_id: "ser_1",
          resolved_test_id: "tst_46",
        },
        {
          series_id: 1,
          test_id: 46,
          is_reattempt: true,
          resolved_series_id: "ser_1",
          resolved_test_id: "tst_46",
        },
      ],
    });

    const payload = await getAttemptedTestsPayload(7, mockDbHelpers);
    expect(mockPoolQuery).toHaveBeenCalledTimes(1);
    expect(mockDbHelpers.find).not.toHaveBeenCalled();
    expect(payload).toEqual({
      attemptedTests: { ser_1: 1 },
      attemptedTestIds: ["tst_46"],
    });
  });

  it("getEnrolledSeriesIds projects series_id and reuses fallbackUser without extra DB findById", async () => {
    mockDbHelpers.find.mockResolvedValueOnce([]);
    const ids = await getEnrolledSeriesIds(mockDbHelpers, 7, {
      id: 7,
      enrolledSeries: [5, 9],
    });
    expect(ids).toEqual([5, 9]);
    expect(mockDbHelpers.find).toHaveBeenCalledWith(
      "enrollments",
      { userId: 7, isActive: true },
      null,
      null,
      ["series_id"],
    );
    expect(mockDbHelpers.findById).not.toHaveBeenCalled();
  });
});
