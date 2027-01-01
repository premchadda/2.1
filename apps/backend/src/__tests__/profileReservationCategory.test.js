import express from "express";
import { jest, it, expect } from "@jest/globals";

let savedUser;
const storeUploadedAssetFile = jest.fn();
const find = jest.fn();
const query = jest.fn();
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
      find,
      pool: { query },
      withTransaction: async (callback) => callback({ query }),
      toCamel: (row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.replace(/(?!^)_([a-z])/g, (_, c) => c.toUpperCase()), value])),
      toApi: (record) => ({ ...record, id: record.publicId ?? record.id }),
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

    // Supabase object keys prepend `<epochMs>-` to the filename; replacing must delete them.
    const prefixedOldCover =
      "https://storage.example.test/storage/v1/object/public/avatars/assets/avatars/1798117219524-banner_1_1796629557711.webp";
    savedUser = { id: 1, name: "Learner", banner: prefixedOldCover };
    deleteStoredAssetFile.mockClear();
    expect((await upload(validImage)).status).toBe(200);
    expect(deleteStoredAssetFile).toHaveBeenCalledWith({
      metadata: {
        provider: "supabase",
        storageKey: "assets/avatars/1798117219524-banner_1_1796629557711.webp",
      },
    });
  } finally {
    if (previousProvider === undefined) delete process.env.STORAGE_PROVIDER;
    else process.env.STORAGE_PROVIDER = previousProvider;
    await new Promise((resolve) => server.close(resolve));
  }
});

it("projects only resume-card fields while preserving order, ownership and legacy answer counts", async () => {
  const row = (id, status, answers, testId = 7, userId = 1) => ({
    id,
    _id: id,
    publicId: "att_" + id,
    testId,
    seriesId: 4,
    status,
    answers,
    isCompleted: status === "COMPLETED",
    userId,
    createdAt: new Date(id * 1000),
    totalTimeSpent: 60,
    remainingTimeSeconds: 20,
    totalQuestions: 0,
    testTitle: "Old name",
    questionResults: [{ large: "x".repeat(256) }],
    solutions: ["y".repeat(256)],
  });
  const rows = [
    row(50, "COMPLETED", []),
    row(51, "paused", [{ selectedOption: 0 }, { selectedOption: -1 }]),
    row(52, "in_progress", []),
    row(53, "in_progress", { q: { selectedOption: 2 } }, 8),
    row(54, "PAUSED", JSON.stringify([{ selected_option: 3 }]), 8),
    row(55, "PAUSED", [], 8, 2),
  ];
  const toCamel = (k) => k.replace(/_([a-z])/g, (_m, c) => c.toUpperCase());
  find.mockReset();
  query.mockReset();
  find.mockImplementation(
    async (collection, filters, _limit, _offset, cols) => {
      if (collection === "attempts") {
        expect(filters).toEqual({ userId: 1 });
        const own = rows.filter((r) => r.userId === filters.userId);
        if (!cols) return own;
        const fields = cols.map(toCamel);
        return own.map((r) => ({
          ...Object.fromEntries(
            Object.entries(r).filter(([k]) => fields.includes(k)),
          ),
          _id: r.id,
        }));
      }
      if (collection === "tests")
        return [
          { id: 7, slug: "mock", seriesId: 4, duration: 20, totalQuestions: 0 },
          {
            id: 8,
            slug: "pyp",
            seriesId: 4,
            duration: 15,
            totalQuestions: 100,
          },
        ];
      if (collection === "testSeries")
        return [{ id: 4, title: "Series", slug: "series" }];
      return [];
    },
  );
  query.mockResolvedValue({ rows: [{ test_id: 7, question_count: 200 }] });
  const app = express();
  app.use("/api/users", userRoutes);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/users/attempts/incomplete`,
    );
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.success).toBe(true);
    expect(
      payload.data.map((r) => [
        r.attemptId,
        r.answeredQuestions,
        r.totalQuestions,
      ]),
    ).toEqual([
      ["att_54", 1, 100],
      ["att_53", 1, 100],
      ["att_51", 1, 200],
    ]);
    expect(
      payload.data.every(
        (r) =>
          r.timeSpentSeconds === 60 &&
          r.remainingTimeSeconds === 20 &&
          r.lastQuestionIndex === 0,
      ),
    ).toBe(true);
    const columns = find.mock.calls.find(
      ([collection]) => collection === "attempts",
    )[4];
    expect(columns).toEqual(
      expect.arrayContaining([
        "id",
        "public_id",
        "answers",
        "last_activity_at",
      ]),
    );
    expect(columns).not.toEqual(expect.arrayContaining(["question_results"]));
    expect(columns).not.toContain("solutions");
    expect(columns).not.toContain("metadata");
    expect(query).toHaveBeenCalledWith(expect.stringContaining("COUNT(*)"), [
      [7],
    ]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

it("paginates merged attempt and created-quiz history with exact total and stable SQL order", async () => {
  find.mockReset();
  query.mockReset();
  const timestamp = new Date("2020-01-02T00:00:00.000Z");
  query.mockResolvedValueOnce({ rows: [
    { _source: 1, id: 45, _history_total: 1208, _completed_attempt_total: 1200, quiz_title: "Created quiz", quiz_question_count: 3, quiz_created_at: timestamp, slug: "quiz" },
    { _source: 0, id: 82, public_id: "att_82", _history_total: 1208, _completed_attempt_total: 1200, test_id: 7, series_id: 4, test_title: "Original title", score: 40, total_marks: 100, submitted_at: timestamp, status: "completed", is_completed: true },
  ] }).mockResolvedValueOnce({ rows: [{ _source: null, id: null, _history_total: 1208, _completed_attempt_total: 1200 }] });
  find.mockImplementation(async (collection) => collection === "tests" ? [{id: 7, title: "Current title", seriesId: 4}] : collection === "testSeries" ? [{id: 4,title: "Series"}] : []);
  const app = express();
  app.use("/api/users", userRoutes);
  const server = await new Promise((resolve) => {
    const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/users/attempts`;
    const result = await fetch(url + "?page=2&limit=2");
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    const payload = await result.json();
    expect(payload.pagination).toEqual({page: 2,limit: 2,total: 1208,totalPages: 604});
    expect(payload.completedAttemptTotal).toBe(1200);
    expect(query.mock.calls[0][0]).toContain("COUNT(*) FILTER (WHERE source = 0)");
    expect(query.mock.calls[0][0]).toContain("NOT COALESCE(is_deleted, false)");
    expect(payload.data).toMatchObject([
      {id:45,title:"Created quiz",totalMarks:3,date:timestamp.toISOString(),score:null},
      {id:"att_82",title:"Original title",score:40,totalMarks:100},
    ]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("ORDER BY activity_at DESC, source ASC, id ASC"),[1,2,2]);
    expect(query.mock.calls[0][0]).toContain("user_id = $1 AND is_active = true");
    expect(query.mock.calls[0][0]).toContain("created_by = $1 AND is_active = true");
    expect(find.mock.calls.every(([collection]) => ["tests","testSeries"].includes(collection))).toBe(true);
    const empty = await (await fetch(url+"?page=999&limit=2")).json();
    expect(empty).toMatchObject({success:true,total:1208,completedAttemptTotal:1200,data:[],pagination:{page:999,limit:2,total:1208,totalPages:604}});
    query.mockResolvedValueOnce({ rows: [{ _source: null, id: null, _history_total: 1209, _completed_attempt_total: 1201 }] });
    const refreshed = await (await fetch(url+"?page=999&limit=2")).json();
    expect(refreshed.total).toBe(1209);
    expect(refreshed.completedAttemptTotal).toBe(1201);
    expect(query).toHaveBeenCalledTimes(3);
    query.mockResolvedValueOnce({ rows: [{ _source: null, id: null, _history_total: 1209, _completed_attempt_total: 1201 }] });
    const malformed = await (await fetch(url+"?page="+ "9".repeat(400) +"&limit=1000")).json();
    expect(malformed.pagination).toMatchObject({page:1,limit:100,total:1209});
    expect(query.mock.lastCall[1]).toEqual([1,100,0]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
