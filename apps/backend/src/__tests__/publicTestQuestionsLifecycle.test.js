import { jest, describe, it, expect, beforeEach } from "@jest/globals";

// #38: GET /api/questions/test/:testId must not serve the question bank of
// draft / review / not-yet-started scheduled tests (or soft-deleted/inactive
// ones), while published tests keep their existing response shape.

const mockFindEntity = jest.fn();
const mockFetchTestQuestions = jest.fn();
const mockGetPublicResponseId = jest.fn(
  (_db, _collection, _row, fallback) => fallback,
);

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      pool: { query: jest.fn() },
      find: jest.fn(async () => []),
    },
    pool: { query: jest.fn(), connect: jest.fn() },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
  optionalAuth: (req, _res, next) => next(),
  admin: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/htmlSanitizer.js", () => ({
  sanitizeUserContent: () => (_req, _res, next) => next(),
}));

jest.unstable_mockModule(
  "../infrastructure/storage/storageProvider.js",
  () => ({ resolveAssetAccessUrl: jest.fn(() => null) }),
);

jest.unstable_mockModule("../shared/utils/identifier-utils.js", () => ({
  findEntityByIdentifier: (...args) => mockFindEntity(...args),
}));

jest.unstable_mockModule("../shared/utils/public-id-response.js", () => ({
  getPublicResponseId: (...args) => mockGetPublicResponseId(...args),
}));

jest.unstable_mockModule("../modules/tests/test.helpers.js", () => ({
  fetchTestQuestions: (...args) => mockFetchTestQuestions(...args),
}));

const { default: questionsRouter } = await import("../api/routes/questions.js");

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
    user: null,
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

const getTestQuestions = (test) => {
  mockFindEntity.mockResolvedValue(test);
  return invokeFinalHandler(questionsRouter, "GET", "/test/:testId", {
    params: { testId: "1" },
  });
};

describe("public test questions lifecycle guard (#38)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchTestQuestions.mockResolvedValue([]);
  });

  it.each(["draft", "review", "archived", "inactive-unknown"])(
    "denies %s tests",
    async (status) => {
      const { statusCode, body } = await getTestQuestions({
        id: 1,
        isActive: true,
        status,
      });

      expect(statusCode).toBe(404);
      expect(body).toEqual({ success: false, message: "Test not found" });
      expect(mockFetchTestQuestions).not.toHaveBeenCalled();
    },
  );

  it("denies a scheduled test that has not started yet", async () => {
    const { statusCode } = await getTestQuestions({
      id: 1,
      isActive: true,
      status: "scheduled",
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });

    expect(statusCode).toBe(404);
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("denies a scheduled test without a start time", async () => {
    const { statusCode } = await getTestQuestions({
      id: 1,
      isActive: true,
      status: "scheduled",
    });

    expect(statusCode).toBe(404);
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("denies soft-deleted and inactive tests", async () => {
    for (const test of [
      { id: 1, isActive: false, status: "published" },
      { id: 1, isActive: true, status: "published", isDeleted: true },
      { id: 1, isActive: true, status: "published", is_deleted: true },
    ]) {
      const { statusCode } = await getTestQuestions(test);
      expect(statusCode).toBe(404);
    }
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("allows a published test and keeps the sanitized response shape", async () => {
    mockFetchTestQuestions.mockResolvedValue([
      {
        id: 11,
        questionNumber: 1,
        questionText: "What is 2 + 2?",
        options: [
          { text: "4", isCorrect: true },
          { text: "5", is_correct: false },
        ],
        marks: 2,
        negativeMarks: 0.5,
      },
    ]);

    const { statusCode, body } = await getTestQuestions({
      id: 1,
      isActive: true,
      status: "published",
    });

    expect(statusCode).toBe(200);
    expect(body.success).toBe(true);
    expect(body.count).toBe(1);
    expect(body.data[0].questionText).toBe("What is 2 + 2?");
    expect(body.data[0].options[0]).toEqual({ text: "4" });
    expect(body.data[0].options[1]).toEqual({ text: "5" });
    expect(mockFetchTestQuestions).toHaveBeenCalledTimes(1);
  });

  it("allows a legacy test with no status (treated as published)", async () => {
    const { statusCode } = await getTestQuestions({ id: 1, isActive: true });

    expect(statusCode).toBe(200);
    expect(mockFetchTestQuestions).toHaveBeenCalledTimes(1);
  });

  it("allows an already-started scheduled test", async () => {
    const { statusCode } = await getTestQuestions({
      id: 1,
      isActive: true,
      status: "scheduled",
      scheduledAt: new Date(Date.now() - 60 * 1000).toISOString(),
    });

    expect(statusCode).toBe(200);
    expect(mockFetchTestQuestions).toHaveBeenCalledTimes(1);
  });
});
