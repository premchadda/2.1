import express from "express";
import { jest, it, expect } from "@jest/globals";

let savedUser;
const updateById = jest.fn(async (_collection, _id, change) => {
  savedUser = { ...savedUser, ...change };
  return savedUser;
});
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      findById: async () => savedUser,
      updateById,
    },
    pool: {},
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 1 };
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
  analyticsService: {},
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
jest.unstable_mockModule("../shared/utils/attempt-utils.js", () => ({
  getUserAttempts: jest.fn(),
  isCompletedAttempt: jest.fn(),
  getAttemptedTestsPayload: async () => ({
    attemptedTests: {},
    attemptedTestIds: [],
  }),
}));

const { default: userRoutes } = await import("../modules/users/user.routes.js");

it("round-trips the saved category, normalizes explicit UR, and never assigns it on unrelated writes", async () => {
  savedUser = { id: 1, name: "Learner", category: "OBC" };
  updateById.mockClear();
  const app = express();
  app.use(express.json());
  app.use("/api/users", userRoutes);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  const url = `http://127.0.0.1:${server.address().port}/api/users/profile`;
  const put = (body) =>
    fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const read = async () => (await (await fetch(url)).json()).data.category;

  try {
    expect(await read()).toBe("OBC");
    expect((await put({ name: "Renamed learner" })).status).toBe(200);
    expect(updateById.mock.lastCall[2]).not.toHaveProperty("category");
    expect(await read()).toBe("OBC");
    expect((await put({ category: " general " })).status).toBe(200);
    expect(await read()).toBe("UR");
    expect((await put({ category: null })).status).toBe(200);
    expect(await read()).toBeNull();
    expect((await put({ category: "unsupported" })).status).toBe(400);
    expect(await read()).toBeNull();
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
