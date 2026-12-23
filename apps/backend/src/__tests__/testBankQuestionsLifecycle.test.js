import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import express from "express";

// #58: GET /api/tests/:testId/questions must not serve the question bank of
// draft / review tests (or archived/inactive ones), and must not serve a live
// contest before its scheduled start. Published tests keep working.

const mockFindTest = jest.fn();
const mockFetchTestQuestions = jest.fn();
const mockEnrichQuestionsWithImageAssets = jest.fn(
  async (questions) => questions,
);
const mockSanitizeQuestionForAttempt = jest.fn((question) => question);

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      pool: { query: jest.fn(), connect: jest.fn() },
      find: jest.fn(async () => []),
    },
    pool: { query: jest.fn(), connect: jest.fn() },
  }),
);

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  applyIdentityGucs: jest.fn(),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
  optionalAuth: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(),
}));

jest.unstable_mockModule("../shared/utils/attempt-limits.js", () => ({
  checkAttemptLimit: jest.fn(async () => ({ allowed: true })),
}));

jest.unstable_mockModule("../infrastructure/queue/queueManager.js", () => ({
  isQueueEnabled: jest.fn(() => false),
}));

jest.unstable_mockModule("../services/core/index.js", () => ({
  analyticsService: {},
  leaderboardService: {},
  notificationService: {},
  recommendationService: {},
}));

jest.unstable_mockModule("../shared/utils/public-id-response.js", () => ({
  getPublicResponseId: (_db, _collection, _row, fallback) => fallback,
}));

jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: {
    getTestEntitlement: jest.fn(() => ({ canAttempt: true })),
  },
}));

jest.unstable_mockModule("../shared/utils/test-utils.js", () => ({
  findTestByIdentifier: (...args) => mockFindTest(...args),
}));

const mockControllerRouter = express.Router();
const mockCatalogQuizRouter = express.Router();

jest.unstable_mockModule("../modules/tests/test.controller.js", () => ({
  default: mockControllerRouter,
}));

jest.unstable_mockModule("../modules/tests/catalogQuiz.routes.js", () => ({
  default: mockCatalogQuizRouter,
  toPublicQuizDTO: (quiz) => quiz,
}));

jest.unstable_mockModule("../modules/tests/testRevisions.service.js", () => ({
  ensureInitialRevision: jest.fn(),
  getTestRevisionById: jest.fn(),
}));

jest.unstable_mockModule("../services/core/sessionHandoffService.js", () => ({
  isSourceSessionEvicted: jest.fn(() => false),
}));

jest.unstable_mockModule("../modules/tests/test.helpers.js", () => ({
  SECTION_TIME_TOLERANCE: 10,
  fetchTestQuestions: (...args) => mockFetchTestQuestions(...args),
  fetchPinnedAttemptQuestions: jest.fn(async () => []),
  areAttemptQuestionsPinned: jest.fn(() => false),
  saveAttemptQuestionSnapshots: jest.fn(),
  prepareAttemptQuestions: jest.fn(),
  prepareFrozenRevisionArtifact: jest.fn(async () => null),
  findAttemptByIdentifier: jest.fn(),
  findSeriesByIdentifier: jest.fn(async () => null),
  getTestSeriesId: jest.fn(() => null),
  normalizeSubmittedAnswers: jest.fn(),
  publishEvent: jest.fn(),
  enrichTestsWithBannerAssets: jest.fn(async (tests) => tests),
  enrichQuestionsWithImageAssets: (...args) =>
    mockEnrichQuestionsWithImageAssets(...args),
  refreshPinnedQuestionImages: jest.fn(),
  sanitizeQuestionForAttempt: (...args) =>
    mockSanitizeQuestionForAttempt(...args),
  normalizeOptionIndex: jest.fn(),
  getQuestionId: jest.fn(),
  getQuestionOptionIds: jest.fn(),
  getQuestionCorrectOptionIds: jest.fn(),
  getCorrectOption: jest.fn(),
  fetchTestCommunityQuestionStats: jest.fn(),
  getRankAndPercentile: jest.fn(),
  buildResultPayload: jest.fn(),
  toPublicTestDTO: jest.fn((test) => test),
}));

const { default: testRouter } = await import("../modules/tests/test.routes.js");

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
    user: { id: 5, role: "student" },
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

const getTestBank = (test, reqOverrides = {}) => {
  mockFindTest.mockResolvedValue(test);
  return invokeFinalHandler(testRouter, "GET", "/:testId/questions", {
    params: { testId: "1" },
    ...reqOverrides,
  });
};

describe("test-bank questions lifecycle guard (#58)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchTestQuestions.mockResolvedValue([]);
  });

  it.each(["draft", "review"])("denies %s tests", async (status) => {
    const { statusCode, body } = await getTestBank({
      id: 1,
      status,
      isActive: true,
    });

    expect(statusCode).toBe(403);
    expect(body.code).toBe("TEST_NOT_AVAILABLE");
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it.each(["archived"])("returns 404 for %s tests", async (status) => {
    const { statusCode, body } = await getTestBank({
      id: 1,
      status,
      isActive: true,
    });

    expect(statusCode).toBe(404);
    expect(body.code).toBe("TEST_UNAVAILABLE");
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("returns 404 for inactive tests", async () => {
    const { statusCode } = await getTestBank({
      id: 1,
      status: "published",
      isActive: false,
    });

    expect(statusCode).toBe(404);
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("denies a live contest before its scheduled start", async () => {
    const { statusCode, body } = await getTestBank({
      id: 1,
      status: "scheduled",
      type: "live-tests",
      isActive: true,
      scheduledAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });

    expect(statusCode).toBe(403);
    expect(body.code).toBe("LIVE_TEST_NOT_STARTED");
    expect(mockFetchTestQuestions).not.toHaveBeenCalled();
  });

  it("allows a published test and keeps the response shape", async () => {
    const { statusCode, body } = await getTestBank({
      id: 1,
      status: "published",
      type: "mock-tests",
      isActive: true,
    });

    expect(statusCode).toBe(200);
    expect(body).toEqual({
      success: true,
      count: 0,
      questionsPinned: false,
      data: [],
    });
    expect(mockFetchTestQuestions).toHaveBeenCalledTimes(1);
  });

  it("allows a legacy test with no status", async () => {
    const { statusCode } = await getTestBank({ id: 1, isActive: true });

    expect(statusCode).toBe(200);
  });

  it("allows admins to inspect draft tests", async () => {
    const { statusCode } = await getTestBank(
      { id: 1, status: "draft", isActive: true },
      { user: { id: 1, role: "admin" } },
    );

    expect(statusCode).toBe(200);
  });
});
