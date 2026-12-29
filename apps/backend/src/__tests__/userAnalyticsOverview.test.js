import express from "express";
import { jest, it, expect } from "@jest/globals";

const query = jest.fn();
const find = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      pool: { query },
      find,
      toCamel: (row) =>
        Object.fromEntries(
          Object.entries(row).map(([key, value]) => [
            key.replace(/(?!^)_([a-z])/g, (_, c) => c.toUpperCase()),
            value,
          ]),
        ),
      toApi: (record) => ({ ...record, id: record.publicId ?? record.id }),
    },
    pool: {},
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 17 };
    next();
  },
  invalidateUserCache: async () => {},
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: async () => {},
}));
jest.unstable_mockModule(
  "../infrastructure/storage/storageProvider.js",
  () => ({
    storeUploadedAssetFile: jest.fn(),
    deleteStoredAssetFile: jest.fn(),
  }),
);
jest.unstable_mockModule("../services/core/index.js", () => ({
  analyticsService: {
    calculateUserRank: jest.fn(async () => 23),
    getStudyStreak: jest.fn(async () => ({ currentStreak: 1, bestStreak: 3 })),
  },
}));
jest.unstable_mockModule("../services/EnrollmentService.js", () => ({
  default: { getEnrolledSeriesIds: async () => [] },
}));
jest.unstable_mockModule("../services/SessionCaptureService.js", () => ({
  invalidateSession: jest.fn(),
  getUserSessions: jest.fn(),
}));
jest.unstable_mockModule("../middleware/rateLimiterFactory.js", () => ({
  createRateLimiter: () => (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../shared/utils/user-utils.js", () => ({
  sanitizeUser: (user) => user,
  getSubjectIcon: jest.fn(),
  mapEnrolledSeriesIdsForResponse: async () => [],
}));

const { default: userRoutes } = await import("../modules/users/user.routes.js");

it("serves owner-scoped, uncapped canonical header totals and focus / daily metrics in one analytics response", async () => {
  const date = new Date().toISOString();
  const headers = Array.from({ length: 1005 }, (_, index) => ({
    id: index + 1,
    status: "completed",
    is_completed: true,
    is_active: true,
    score: 2,
    total_marks: 8,
    correct: 2,
    wrong: 3,
    unattempted: 1,
    total_questions: 6,
    time_spent: 0,
    total_time_spent: 180,
    test_title: "Fixture test",
    submitted_at: date,
  }));
  const inactiveHeaders = [false, null].map((is_active, index) => ({
    ...headers[0],
    id: 1006 + index,
    is_active,
  }));
  const allHeaders = [...headers, ...inactiveHeaders];
  query.mockImplementation(async (sql, params) => {
    expect(params).toEqual([17]);
    if (sql.includes("WITH graded")) {
      expect(sql).toContain("a.is_deleted IS NOT TRUE AND a.is_active IS TRUE");
      return { rows: [] };
    }
    expect(sql).toContain(
      "WHERE user_id = $1 AND is_deleted IS NOT TRUE AND is_active IS TRUE",
    );
    expect(sql).not.toMatch(/\bLIMIT\b/i);
    // Model the predicate explicitly: SQL IS TRUE excludes false and NULL.
    return { rows: allHeaders.filter((row) => row.is_active === true) };
  });
  const app = express();
  app.use("/api/users", userRoutes);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/users/analytics?daily=true`,
    );
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toMatchObject({
      totalTests: 1005,
      totalQuestions: 6030,
      correct: 2010,
      wrong: 3015,
      skipped: 1005,
      avgAccuracy: 40,
      overview: {
        totalAttempts: 1005,
        averageScorePercent: 25,
        scoredAttempts: 1005,
        totalTimeSeconds: 180900,
        timedAttempts: 1005,
        undatedAttempts: 0,
      },
    });
    expect(data.dailyActivity.at(-1)).toMatchObject({
      attempts: 1005,
      accuracy: 40,
      questions: 5025,
      timeSeconds: 180900,
    });
    expect(
      data.overview.focusBuckets.reduce((sum, row) => sum + row.attempts, 0),
    ).toBe(1005);
    expect(data.recentTests).toHaveLength(10);
    expect(query).toHaveBeenCalledTimes(2);
    expect(find).not.toHaveBeenCalled();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
