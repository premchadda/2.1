import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockPoolQuery = jest.fn();
const mockDbHelpers = {
  pool: { query: (...args) => mockPoolQuery(...args) },
  getTableName: jest.fn((collection) =>
    collection === "testSeries" ? "test_series" : collection,
  ),
  isValidPublicId: jest.fn(
    (value, table) =>
      typeof value === "string" &&
      ((table === "tests" && value.startsWith("tst_")) ||
        (table === "test_series" && value.startsWith("ser_"))),
  ),
  findByPublicId: jest.fn(),
  find: jest.fn(),
  findById: jest.fn(),
  findOne: jest.fn(),
  toCamel: jest.fn((row) => row),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
    dbHelpers: mockDbHelpers,
    PostgresHelpers: {
      pool: { query: (...args) => mockPoolQuery(...args) },
    },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => next(),
  admin: (req, res, next) => next(),
  optionalAuth: (req, res, next) => next(),
}));

const { default: leaderboardsRouter } =
  await import("../api/routes/leaderboards-public.js");
const {
  fetchTestCommunityQuestionStats,
  getRankAndPercentile,
  buildResultPayload,
} = await import("../modules/tests/test.helpers.js");

const invokeRouteHandler = async (router, method, path, reqOverrides = {}) => {
  const layer = router.stack.find(
    (entry) =>
      entry.route &&
      entry.route.path === path &&
      entry.route.methods?.[method.toLowerCase()],
  );
  if (!layer) {
    throw new Error(`Route ${method.toUpperCase()} ${path} not found`);
  }

  // Invoke the final route handler directly so cache middleware does not interfere between test cases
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
  let jsonBody = null;
  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(payload) {
      jsonBody = payload;
      return res;
    },
    setHeader: jest.fn(),
  };

  await handler(req, res, (err) => {
    if (err) throw err;
  });

  return { statusCode, body: jsonBody };
};

describe("leaderboards-public identifier resolution & query safety", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("resolves tst_ public testId to numeric ID without passing string IDs to integer columns", async () => {
    const seenQueries = [];
    mockDbHelpers.findByPublicId.mockImplementation(async (table, publicId) => {
      if (
        table === "tests" &&
        publicId === "tst_ec9c605f-66bb-4413-b7e7-8a08ce231785"
      ) {
        return {
          id: 42,
          publicId: "tst_ec9c605f-66bb-4413-b7e7-8a08ce231785",
          title: "SSC Mock 1",
        };
      }
      return null;
    });
    mockPoolQuery.mockImplementation(async (sql, params = []) => {
      seenQueries.push({ sql, params });
      if (/FROM\s+tests\b/i.test(sql)) {
        return {
          rows: [
            {
              id: 42,
              public_id: "tst_ec9c605f-66bb-4413-b7e7-8a08ce231785",
              title: "SSC Mock 1",
            },
          ],
        };
      }
      if (/FROM\s+leaderboards\b/i.test(sql)) {
        return { rows: [] };
      }
      if (/FROM\s+attempts\b/i.test(sql)) {
        return {
          rows: [
            {
              user_id: 7,
              score: "152.5",
              time_spent: 1800,
              time_spent_seconds: 1800,
              submitted_at: "2026-12-04T10:00:00Z",
              test_id: 42,
              test_title: "SSC Mock 1",
              user_name: "Current Student",
              user_avatar: "https://example.com/a.png",
              is_pro: true,
            },
            {
              user_id: 9,
              score: "140",
              time_spent: 2100,
              time_spent_seconds: 2100,
              submitted_at: "2026-12-04T10:05:00Z",
              test_id: 42,
              test_title: "SSC Mock 1",
              user_name: "Other Real Name",
              user_avatar: "https://example.com/b.png",
              is_pro: false,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const { statusCode, body } = await invokeRouteHandler(
      leaderboardsRouter,
      "GET",
      "/",
      {
        query: {
          testId: "tst_ec9c605f-66bb-4413-b7e7-8a08ce231785",
          limit: "25",
        },
        user: { id: 7 },
      },
    );

    expect(statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.source).toBe("calculated");
    expect(body.data).toHaveLength(2);
    expect(body.data[0]).toMatchObject({
      rank: 1,
      name: "Current Student",
      isCurrentUser: true,
      isPro: true,
      score: "152.50",
      testsCompleted: 1,
    });
    expect(body.data[1]).toMatchObject({
      rank: 2,
      isCurrentUser: false,
      isPro: false,
      score: "140.00",
    });
    expect(body.data[1].name).toBe("Student #2");

    const attemptQuery = seenQueries.find((q) =>
      /FROM\s+attempts\b/i.test(q.sql),
    );
    expect(attemptQuery).toBeDefined();
    expect(attemptQuery.params[0]).toBe(42);
    expect(seenQueries.every((q) => !q.sql.includes("LOWER("))).toBe(true);
    expect(attemptQuery.sql).not.toContain("time_spent_seconds");
    expect(attemptQuery.sql).toContain("a.total_time_spent");

    // Ensure no query passed the raw tst_ string to leaderboards or attempts integer columns
    for (const q of seenQueries) {
      if (/FROM\s+(leaderboards|attempts)\b/i.test(q.sql)) {
        expect(q.params).not.toContain(
          "tst_ec9c605f-66bb-4413-b7e7-8a08ce231785",
        );
      }
    }
  });

  it("resolves series slug to numeric series_id and avoids querying non-existent leaderboards.series_id", async () => {
    const seenQueries = [];
    mockDbHelpers.findByPublicId.mockResolvedValue(null);
    mockDbHelpers.findOne.mockImplementation(async (table, filter) => {
      if (table === "testSeries" && filter?.slug === "ssc-cgl-2026-tier-2") {
        return {
          id: 15,
          slug: "ssc-cgl-2026-tier-2",
          title: "SSC CGL 2026 Tier 2",
        };
      }
      return null;
    });
    mockPoolQuery.mockImplementation(async (sql, params = []) => {
      seenQueries.push({ sql, params });
      if (/FROM\s+test_series\b/i.test(sql)) {
        return {
          rows: [
            {
              id: 15,
              slug: "ssc-cgl-2026-tier-2",
              title: "SSC CGL 2026 Tier 2",
            },
          ],
        };
      }
      if (/FROM\s+attempts\b/i.test(sql)) {
        return {
          rows: [
            {
              user_id: 21,
              score: "110",
              time_spent: 900,
              submitted_at: "2026-12-03T10:00:00Z",
              test_id: 501,
              user_name: "Private User",
              is_pro: false,
            },
            {
              user_id: 21,
              score: "165",
              time_spent: 1100,
              submitted_at: "2026-12-04T10:00:00Z",
              test_id: 502,
              user_name: "Private User",
              is_pro: false,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const { statusCode, body } = await invokeRouteHandler(
      leaderboardsRouter,
      "GET",
      "/",
      {
        query: { seriesId: "ssc-cgl-2026-tier-2", limit: "20" },
      },
    );

    expect(statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.source).toBe("calculated");
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({
      rank: 1,
      name: "Student #1",
      score: "165.00",
      testsCompleted: 2,
      isCurrentUser: false,
    });

    for (const q of seenQueries) {
      if (/FROM\s+leaderboards\b/i.test(q.sql)) {
        expect(q.sql).not.toContain("series_id");
      }
      if (/FROM\s+attempts\b/i.test(q.sql)) {
        expect(q.sql).toContain("t.series_id = $1");
        expect(q.params[0]).toBe(15);
      }
    }
  });

  it("excludes opted-out learners and never publishes user ids or real names", async () => {
    const seenQueries = [];
    mockDbHelpers.findByPublicId.mockResolvedValue(null);
    mockDbHelpers.findOne.mockResolvedValue(null);
    mockPoolQuery.mockImplementation(async (sql, params = []) => {
      seenQueries.push({ sql, params });
      if (/FROM\s+leaderboards\b/i.test(sql)) return { rows: [] };
      if (/FROM\s+attempts\b/i.test(sql)) {
        return {
          rows: [
            {
              user_id: 7,
              score: "120",
              accuracy: "80",
              time_spent: 900,
              user_name: "Real Name",
              is_pro: false,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const { statusCode, body } = await invokeRouteHandler(
      leaderboardsRouter,
      "GET",
      "/",
      { query: { limit: "10" } },
    );

    expect(statusCode).toBe(200);
    expect(body.data).toHaveLength(1);
    expect(body.data[0].name).toBe("Student #1");
    expect(body.data[0]).not.toHaveProperty("userId");
    expect(JSON.stringify(body.data)).not.toContain("Real Name");

    const attemptQuery = seenQueries.find((q) =>
      /FROM\s+attempts\b/i.test(q.sql),
    );
    expect(attemptQuery.sql).toContain("showOnLeaderboard");
    expect(attemptQuery.sql).toContain("<> 'false'");
  });

  it("filters curated leaderboard rankings by the visibility opt-out", async () => {
    mockDbHelpers.findByPublicId.mockImplementation(async (table) =>
      table === "tests" ? { id: 42 } : null,
    );
    mockDbHelpers.findOne.mockResolvedValue(null);
    mockPoolQuery.mockImplementation(async (sql) => {
      if (/FROM\s+leaderboards\b/i.test(sql)) {
        return {
          rows: [
            {
              id: 1,
              rankings: [
                { rank: 1, userId: 7, name: "Keep Me", score: 100 },
                { rank: 2, userId: 8, name: "Opted Out", score: 90 },
              ],
            },
          ],
        };
      }
      if (/FROM\s+users\b/i.test(sql)) return { rows: [{ id: 8 }] };
      return { rows: [] };
    });

    const { statusCode, body } = await invokeRouteHandler(
      leaderboardsRouter,
      "GET",
      "/",
      { query: { testId: "tst_abc", limit: "10" } },
    );

    expect(statusCode).toBe(200);
    expect(body.source).toBe("curated");
    expect(body.data).toHaveLength(1);
    expect(body.data[0].name).toBe("Student #1");
    expect(body.totalParticipants).toBe(1);
  });

  it("anonymizes leaderboard detail rankings and drops opted-out users", async () => {
    mockDbHelpers.findById.mockResolvedValue({
      id: 5,
      name: "Public Board",
      isActive: true,
      rankings: [
        {
          rank: 1,
          userId: 7,
          name: "Visible Real Name",
          score: 100,
          percentile: 100,
        },
        {
          rank: 2,
          userId: 8,
          name: "Opted Out Name",
          score: 90,
          percentile: 50,
          avatarUrl: "https://cdn.example/a.png",
        },
      ],
    });
    mockPoolQuery.mockImplementation(async (sql) => {
      if (/FROM\s+users\b/i.test(sql)) return { rows: [{ id: 8 }] };
      return { rows: [] };
    });

    const { statusCode, body } = await invokeRouteHandler(
      leaderboardsRouter,
      "GET",
      "/:id",
      { params: { id: "5" } },
    );

    expect(statusCode).toBe(200);
    expect(body.data.rankings).toHaveLength(1);
    expect(body.data.rankings[0]).toMatchObject({
      rank: 1,
      name: "Student #1",
      isCurrentUser: false,
    });
    expect(body.data.rankings[0]).not.toHaveProperty("userId");
    expect(body.data.pagination.total).toBe(1);
    expect(JSON.stringify(body.data.rankings)).not.toContain(
      "Visible Real Name",
    );
  });

  it("returns empty leaderboard cleanly when testId does not resolve, and 404 for non-numeric /:id", async () => {
    mockDbHelpers.findByPublicId.mockResolvedValue(null);
    mockDbHelpers.findOne.mockResolvedValue(null);
    mockDbHelpers.findById.mockResolvedValue(null);
    mockDbHelpers.find.mockResolvedValue([]);
    mockPoolQuery.mockResolvedValue({ rows: [] });

    const missingRes = await invokeRouteHandler(
      leaderboardsRouter,
      "GET",
      "/",
      {
        query: { testId: "tst_does-not-exist" },
      },
    );
    expect(missingRes.statusCode).toBe(200);
    expect(missingRes.body).toEqual({
      success: true,
      data: [],
      count: 0,
      source: "empty",
    });
    expect(
      mockPoolQuery.mock.calls.some(([sql]) => /FROM\s+attempts\b/i.test(sql)),
    ).toBe(false);

    mockPoolQuery.mockClear();
    const badIdRes = await invokeRouteHandler(
      leaderboardsRouter,
      "GET",
      "/:id",
      {
        params: { id: "tst_invalid-route-param" },
      },
    );
    expect(badIdRes.statusCode).toBe(404);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });
});

describe("test.helpers result performance helpers", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("bounds community question stats to LIMIT 120 without LOWER(status) and does not leak cache in tests", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            answers: [
              {
                questionId: 101,
                isCorrect: true,
                timeSpent: 30,
                selectedOption: 0,
              },
              {
                questionId: 102,
                isCorrect: false,
                timeSpent: 60,
                selectedOption: 1,
              },
            ],
          },
          {
            answers: [
              {
                questionId: 101,
                isCorrect: false,
                timeSpent: 50,
                selectedOption: 2,
              },
              { questionId: 102, isUnattempted: true },
            ],
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            answers: [
              {
                questionId: 101,
                isCorrect: true,
                timeSpent: 20,
                selectedOption: 0,
              },
            ],
          },
        ],
      });

    const stats1 = await fetchTestCommunityQuestionStats(42);
    expect(stats1["101"]).toEqual({
      attempts: 2,
      correct: 1,
      correctPercentage: 50,
      averageTimeSeconds: 40,
    });
    expect(stats1["102"]).toEqual({
      attempts: 1,
      correct: 0,
      correctPercentage: 0,
      averageTimeSeconds: 60,
    });

    const [sql] = mockPoolQuery.mock.calls[0];
    expect(sql).toContain("LIMIT 120");
    expect(sql).toContain(
      "status IN ('completed', 'submitted', 'Completed', 'Submitted')",
    );
    expect(sql).not.toContain("LOWER(");

    // Second call in Jest test env bypasses TTL cache so sequential mocked tests remain isolated
    const stats2 = await fetchTestCommunityQuestionStats(42);
    expect(mockPoolQuery).toHaveBeenCalledTimes(2);
    expect(stats2["101"]).toEqual({
      attempts: 1,
      correct: 1,
      correctPercentage: 100,
      averageTimeSeconds: 20,
    });
  });

  it("does not place an unset learner or unclassified cohort member in UR", async () => {
    const participants = [
      {
        id: 1,
        user_id: 10,
        test_id: 42,
        score: 180,
        time_spent: 100,
        user_category: null,
      },
      {
        id: 2,
        user_id: 11,
        test_id: 42,
        score: 145,
        time_spent: 120,
        user_category: "UR",
      },
      {
        id: 3,
        user_id: 13,
        test_id: 42,
        score: 130,
        time_spent: 80,
        user_category: "OBC",
      },
    ];
    mockPoolQuery.mockResolvedValue({ rows: participants });
    const attempt = {
      id: 4,
      userId: 99,
      score: 160,
      timeSpent: 90,
      category: "UR",
    };
    const meta = { category_cutoffs: { UR: 165, obc: 150 }, totalMarks: 200 };
    const none = await getRankAndPercentile(42, attempt, meta, null);
    expect(none.rank).toBe(2);
    expect(none.cutoffData).toMatchObject({
      userCategory: null,
      categoryCutoff: null,
      categoryRank: null,
      categoryParticipants: null,
    });
    const ur = await getRankAndPercentile(42, attempt, meta, "UR");
    expect(ur.cutoffData).toMatchObject({
      userCategory: "UR",
      categoryCutoff: 165,
      categoryRank: 1,
      categoryParticipants: 2,
    });
    const obc = await getRankAndPercentile(42, attempt, meta, " obc ");
    expect(obc.cutoffData).toMatchObject({
      userCategory: "OBC",
      categoryCutoff: 150,
      categoryRank: 1,
      categoryParticipants: 2,
    });
  });

  it("computes rank & percentile with index-friendly status predicate and bypasses cohort cache in test env", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            user_id: 10,
            test_id: 42,
            score: 180,
            time_spent: 1500,
            user_category: "UR",
          },
          {
            id: 2,
            user_id: 11,
            test_id: 42,
            score: 150,
            time_spent: 1600,
            user_category: "OBC",
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 1,
            user_id: 10,
            test_id: 42,
            score: 180,
            time_spent: 1500,
            user_category: "UR",
          },
        ],
      });

    const rank1 = await getRankAndPercentile(
      42,
      {
        id: 3,
        userId: 12,
        score: 160,
        timeSpent: 1400,
        correct: 80,
        wrong: 5,
        accuracy: 94.1,
      },
      { totalMarks: 200 },
      "UR",
    );
    expect(rank1.rank).toBe(2);
    expect(rank1.totalParticipants).toBe(3);
    expect(rank1.comparisonStats).toBeDefined();
    expect(rank1.comparisonStats.topper.score).toBe(180);
    expect(rank1.comparisonStats.average.score).toBe(163.3);
    expect(rank1.rankPredictor).toMatchObject({
      totalMarks: 200,
      cohortSize: 3,
    });

    const [cohortSql] = mockPoolQuery.mock.calls[0];
    expect(cohortSql).toContain(
      "a.status IN ('completed', 'submitted', 'Completed', 'Submitted')",
    );
    expect(cohortSql).not.toContain("LOWER(");
    expect(cohortSql).not.toContain("time_spent_seconds");
    expect(cohortSql).toContain("a.total_time_spent");

    const rank2 = await getRankAndPercentile(
      42,
      { id: 3, userId: 12, score: 160, timeSpent: 1400 },
      { totalMarks: 200 },
      "UR",
    );
    expect(mockPoolQuery).toHaveBeenCalledTimes(2);
    expect(rank2.rank).toBe(2);
    expect(rank2.totalParticipants).toBe(2);
  });

  it.each([
    [26, 26],
    [0, 0],
    [undefined, null],
  ])(
    "keeps display-only answering time %s separate from ranking time",
    (saved, expected) => {
      const payload = buildResultPayload(
        { id: 42 },
        {
          id: 9,
          testId: 42,
          timeSpent: 58,
          metadata: { answeringTimeSeconds: saved },
        },
        [],
        42,
        { rank: 2 },
      );

      expect(payload).toMatchObject({
        timeSpent: 58,
        answeringTimeSeconds: expected,
        rank: 2,
      });
    },
  );

  it("buildResultPayload preserves topic/chapter tags and comparisonStats/rankPredictor", () => {
    const payload = buildResultPayload(
      { id: 42, title: "SSC Mock", totalMarks: 200 },
      { id: 9, testId: 42, score: 160, correct: 80, wrong: 5, answers: [] },
      [
        {
          id: 1,
          questionText: "Q1",
          options: ["A", "B", "C", "D"],
          correctAnswer: 0,
          section: "Polity",
          subject: "General Awareness",
          topic: "Fundamental Rights",
          chapter: "Indian Constitution",
        },
      ],
      42,
      {
        rank: 2,
        totalParticipants: 3,
        percentile: 75,
        isCalibrated: true,
        comparisonStats: { topper: { score: 180 }, average: { score: 150 } },
        rankPredictor: { predictedAllIndiaRank: 5000 },
      },
    );

    expect(payload.questions[0]).toMatchObject({
      topic: "Fundamental Rights",
      chapter: "Indian Constitution",
    });
    expect(payload.comparisonStats).toEqual({
      topper: { score: 180 },
      average: { score: 150 },
    });
    expect(payload.rankPredictor).toEqual({ predictedAllIndiaRank: 5000 });
  });
});
