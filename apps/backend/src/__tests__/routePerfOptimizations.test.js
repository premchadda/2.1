import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockPoolQuery = jest.fn();
const mockReadQuery = jest.fn((...args) => mockPoolQuery(...args));

// Public catalog reads now use the replica abstraction. Keep these tests
// isolated and exercise the same SQL and error propagation as before.
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  readQuery: (...args) => mockReadQuery(...args),
  runWithRequestIdentity: (_identity, callback) => callback(),
  getReadPool: () => ({ query: (...args) => mockReadQuery(...args) }),
  getWritePool: () => ({ query: (...args) => mockPoolQuery(...args) }),
  getServicePool: () => ({ query: (...args) => mockPoolQuery(...args) }),
  applyIdentityGucs: jest.fn(),
  applyServiceGucs: jest.fn(),
}));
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

const { toPublicTestDTO } = await import("../modules/tests/test.helpers.js");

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

  it("notifications GET / fetches rows, exact filtered total and unread count in one query and joins test_series", async () => {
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
              _unread_count: 1,
            },
          ],
        };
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
    // Counts + page in one query and a bounded slug join.
    expect(sqlLog).toHaveLength(2);
    expect(sqlLog[0].sql).toContain("COUNT(*) FILTER (WHERE");
    expect(sqlLog[0].sql).toContain("LEFT JOIN page_rows ON true");
    expect(sqlLog[1].sql).toContain("INNER JOIN test_series ts");
  });

  it("coalesces cold series metadata requests and reports actual published catalog counts", async () => {
    const sqlLog = [];
    const series = {
      id: 33,
      slug: "ssc-cgl-2026-tier-2",
      title: "SSC CGL 2026 Tier 2",
      category: "cat-1",
      examId: "exam-1",
      isActive: true,
      totalTests: 999,
      freeTests: 999,
      users: "125k",
      sections: [{ name: "Stale section", freeTestCount: 999 }],
    };
    mockDbHelpers.findOne.mockResolvedValue(series);
    mockDbHelpers.find.mockResolvedValue([series, { ...series, id: 55 }]);
    mockPoolQuery.mockImplementation(async (sql, params) => {
      sqlLog.push({ sql, params });
      if (/FROM tests/i.test(sql)) {
        return {
          rows: [
            { series_id: 33, category: "PYPs", is_pyq: true, catalog_kind: "pyp", pyq_year: 2022, test_count: 8, free_count: 2 },
            { series_id: 33, category: "PYPs", is_pyq: true, catalog_kind: "pyp", pyq_year: 2025, test_count: 4, free_count: 0 },
            { series_id: 33, is_live: true, catalog_kind: "live", test_count: 7, free_count: 7 },
            { series_id: 33, test_type: "quiz", catalog_kind: "quiz", test_count: 3, free_count: 3 },
          ],
        };
      }
      if (/FROM enrollments/i.test(sql)) {
        return { rows: [{ series_id: 33, count: 45 }] };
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

    const requests = Array.from({ length: 12 }, () =>
      invokeFinalHandler(seriesRouter, "GET", "/:slug", {
        params: { slug: series.slug },
      }),
    );
    const [first, ...rest] = await Promise.all(requests);
    expect(first.statusCode).toBe(200);
    expect(rest.every((res) => res.statusCode === 200)).toBe(true);
    expect(first.body.data).toMatchObject({
      totalTests: 12,
      permanentTests: 12,
      allPublishedItems: 22,
      liveTests: 7,
      quizzes: 3,
      previousYearPapers: 12,
      freeTests: 2,
      enrollmentCount: 45,
      categoryName: "SSC",
      examName: "SSC CGL",
      testCounts: {
        "Previous Year Papers (2022 - 2025)": 12,
      },
    });
    // A series's visible category breakdown never exposes period-only items.
    expect(first.body.data.testTypes).toEqual(["Previous Year Papers (2022 - 2025)"]);
    expect(Object.values(first.body.data.testCounts).reduce((a, b) => a + b, 0)).toBe(first.body.data.permanentTests);
    const metadataQueries = sqlLog.filter((q) =>
      /FROM (stages|exams|exam_categories)/i.test(q.sql),
    );
    expect(metadataQueries).toHaveLength(3);
    expect(mockReadQuery).toHaveBeenCalledWith(
      "SELECT id, name FROM stages WHERE is_active = true",
    );
    expect(sqlLog.every((q) => !q.sql.includes("series_id::text"))).toBe(true);
    expect(sqlLog.find((q) => /FROM tests/i.test(q.sql)).sql).toContain(
      "GROUP BY series_id, category",
    );
    expect(sqlLog.find((q) => /FROM enrollments/i.test(q.sql)).sql).toContain(
      "WHERE is_active = true",
    );

    sqlLog.length = 0;
    const list = await invokeFinalHandler(seriesRouter, "GET", "/");
    expect(list.statusCode).toBe(200);
    expect(list.body.data).toEqual([
      expect.objectContaining({ id: 33, totalTests: 12, freeTests: 2, enrollmentCount: 45 }),
      expect.objectContaining({ id: 55, totalTests: 0, freeTests: 0, enrollmentCount: 0, testCounts: {} }),
    ]);
    expect(sqlLog).toHaveLength(2);
  });

  it("does not publish legacy counters as actual counts when the catalog database query fails", async () => {
    mockDbHelpers.find.mockResolvedValue([{ id: 33, totalTests: 999 }]);
    mockPoolQuery.mockRejectedValue(new Error("Catalog lookup failed"));
    const { statusCode, body } = await invokeFinalHandler(seriesRouter, "GET", "/");
    expect(statusCode).toBe(500);
    expect(body.success).toBe(false);
    expect(body.data).toBeUndefined();
  });

  it("keeps absent assessment metadata unknown and reports saved zero and numeric penalties", () => {
    expect(toPublicTestDTO({ id: 1 })).toMatchObject({
      rating: null,
      duration: null,
      marks: null,
      totalMarks: null,
      marksPerQuestion: null,
      passingMarks: null,
      negativeMarks: null,
      negativeMarking: null,
      timingPolicy: null,
    });
    expect(toPublicTestDTO({
      id: 2,
      duration: 15,
      total_marks: 0,
      marks_per_question: "0",
      passing_marks: 0,
      negative_marking: "0",
      rating: 0,
      is_pyq: true,
      pyq_year: 2025,
    })).toMatchObject({
      duration: 15,
      totalMarks: 0,
      marksPerQuestion: 0,
      passingMarks: 0,
      negativeMarks: 0,
      negativeMarking: false,
      rating: 0,
      isPyq: true,
      pyqYear: 2025,
      timingPolicy: { durationSeconds: 900 },
    });
    expect(toPublicTestDTO({ negative_marking: "0.33" })).toMatchObject({
      negativeMarking: true,
      negativeMarks: 0.33,
    });
    expect(toPublicTestDTO({ negative_marking: true })).toMatchObject({
      negativeMarking: true,
      negativeMarks: null,
    });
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
