import express from "express";
import { jest, it, expect } from "@jest/globals";

let savedUser;
const storeUploadedAssetFile = jest.fn();
const deleteStoredAssetFile = jest.fn(async () => true);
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
    storeUploadedAssetFile,
    deleteStoredAssetFile,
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
  buildDailyAttemptActivity: jest.fn(),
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

it("keeps the previous cover if replacement validation, provider, or database save fails", async () => {
  const previousProvider = process.env.STORAGE_PROVIDER;
  process.env.STORAGE_PROVIDER = "supabase";
  const oldCover =
    "https://storage.example.test/storage/v1/object/public/profile-assets/banner_1_1.png";
  const newCover =
    "https://storage.example.test/storage/v1/object/public/profile-assets/banner_1_2.webp";
  savedUser = { id: 1, name: "Learner", banner: oldCover };
  updateById.mockClear();
  storeUploadedAssetFile.mockReset();
  deleteStoredAssetFile.mockClear();
  const app = express();
  app.use("/api/users", userRoutes);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  const url = `http://127.0.0.1:${server.address().port}/api/users/profile`;
  const upload = (banner) =>
    fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ banner }),
    });
  const validImage =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAFElEQVQImWP4v5Th/1IGEP6/lAEAMfoGke+6TYoAAAAASUVORK5CYII=";
  try {
    expect((await upload("data:image/png;base64,aW52YWxpZA==")).status).toBe(
      400,
    );
    expect(storeUploadedAssetFile).not.toHaveBeenCalled();
    expect(updateById).not.toHaveBeenCalled();
    expect(deleteStoredAssetFile).not.toHaveBeenCalled();

    storeUploadedAssetFile.mockRejectedValueOnce(
      new Error("Storage unavailable"),
    );
    expect((await upload(validImage)).status).toBe(503);
    expect(storeUploadedAssetFile).toHaveBeenCalledWith(expect.any(Object), {
      category: "avatars",
      requireRemote: true,
    });
    expect(updateById).not.toHaveBeenCalled();
    expect(deleteStoredAssetFile).not.toHaveBeenCalled();

    storeUploadedAssetFile.mockResolvedValue({
      provider: "supabase",
      publicUrl: newCover,
    });
    updateById.mockRejectedValueOnce(new Error("Database unavailable"));
    expect((await upload(validImage)).status).toBe(500);
    expect(deleteStoredAssetFile).not.toHaveBeenCalled();
    expect(savedUser.banner).toBe(oldCover);

    expect((await upload(validImage)).status).toBe(200);
    expect(savedUser.banner).toBe(newCover);
    expect(deleteStoredAssetFile).toHaveBeenCalledTimes(1);
    expect(deleteStoredAssetFile.mock.invocationCallOrder[0]).toBeGreaterThan(
      updateById.mock.invocationCallOrder.at(-1),
    );
  } finally {
    if (previousProvider === undefined) delete process.env.STORAGE_PROVIDER;
    else process.env.STORAGE_PROVIDER = previousProvider;
    await new Promise((resolve) => server.close(resolve));
  }
});
