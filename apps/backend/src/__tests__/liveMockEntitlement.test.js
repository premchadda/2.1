import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterAll,
} from "@jest/globals";
import express from "express";
import http from "http";

const liveService = {
  getById: jest.fn(),
  register: jest.fn(),
  startAttempt: jest.fn(),
  submitAttempt: jest.fn(),
  saveAnswer: jest.fn(),
  getResults: jest.fn(),
};
const mockFindOne = jest.fn();
const mockGetTestEntitlement = jest.fn(() => entitlement);
let entitlement = { canAttempt: true };
let authUser = { id: 7, role: "user" };

jest.unstable_mockModule("../modules/live/liveMock.service.js", () => ({
  default: liveService,
  // liveMock.routes.js imports this named export; this suite does not
  // exercise the leaderboard, so a pass-through stand-in is enough.
  anonymizeLiveLeaderboardRows: jest.fn((rows) => rows),
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { findOne: (...args) => mockFindOne(...args) },
    pool: { connect: jest.fn() },
  }),
);
jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: {
    getTestEntitlement: (...args) => mockGetTestEntitlement(...args),
  },
}));
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = authUser;
    next();
  },
  admin: (_req, _res, next) => next(),
  optionalAuth: (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../middleware/rateLimiterFactory.js", () => ({
  createRateLimiter: () => (_req, _res, next) => next(),
}));

const { default: liveRoutes } =
  await import("../modules/live/liveMock.routes.js");

let server;
let baseUrl;

beforeEach(async () => {
  jest.clearAllMocks();
  entitlement = { canAttempt: true };
  authUser = { id: 7, role: "user" };
  liveService.getById.mockResolvedValue({ id: 3, test_id: 5 });
  mockFindOne.mockResolvedValue({ id: 5, title: "Live Mock", is_pro: true });
  liveService.register.mockResolvedValue({
    action: "registered",
    attemptId: 1,
  });
  liveService.startAttempt.mockResolvedValue({ attemptId: 1 });
  liveService.submitAttempt.mockResolvedValue({ attemptId: 1, score: 0 });
  liveService.saveAnswer.mockResolvedValue({ success: true });
  liveService.getResults.mockImplementation(async (userId) =>
    userId === 7 ? { id: 1, rank: 1 } : null,
  );
  if (!server) {
    const app = express();
    app.use(express.json());
    app.use("/api/live-mock", liveRoutes);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/live-mock`;
  }
});

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

const post = (path, body = {}) =>
  fetch(baseUrl + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

describe("live test entitlement applies to every attempt entry point", () => {
  it.each([
    ["register", "/3/register"],
    ["start", "/3/start"],
    ["submit", "/3/submit"],
    ["attempt", "/3/attempt"],
    ["save-answer", "/3/save-answer"],
  ])("blocks %s when the learner is not entitled", async (_name, path) => {
    entitlement = {
      canAttempt: false,
      reason: "PRO_REQUIRED",
      requiresPro: true,
      message: "Pro Pass is required",
    };
    const res = await post(path, { questionId: 1, selectedOption: 0 });
    expect(res.status).toBe(403);
    expect(liveService.register).not.toHaveBeenCalled();
    expect(liveService.startAttempt).not.toHaveBeenCalled();
    expect(liveService.submitAttempt).not.toHaveBeenCalled();
    expect(liveService.saveAnswer).not.toHaveBeenCalled();
  });

  it("lets the attempt owner read results and rank without a current entitlement", async () => {
    entitlement = {
      canAttempt: false,
      reason: "PRO_REQUIRED",
      requiresPro: true,
      message: "Pro Pass is required",
    };
    for (const path of ["/3/results", "/3/result", "/3/live-rank"]) {
      const res = await fetch(baseUrl + path);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.data).toEqual({ id: 1, rank: 1 });
    }
    expect(liveService.getResults).toHaveBeenCalledTimes(3);
    expect(liveService.getResults).toHaveBeenCalledWith(7, "3");
    // Reopening a past result is an ownership read, not an entitlement read.
    expect(mockGetTestEntitlement).not.toHaveBeenCalled();
  });

  it("never returns a result to a non-owner", async () => {
    authUser = { id: 8, role: "user" };
    for (const path of ["/3/results", "/3/result", "/3/live-rank"]) {
      const res = await fetch(baseUrl + path);
      expect(res.status).toBe(404);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(body.data).toBeUndefined();
    }
    expect(liveService.getResults).toHaveBeenCalledWith(8, "3");
  });

  it("allows entitled learners through register and start", async () => {
    const reg = await post("/3/register");
    expect(reg.status).toBe(200);
    const start = await post("/3/start");
    expect(start.status).toBe(200);
    expect(liveService.register).toHaveBeenCalledWith(7, "3");
    expect(liveService.startAttempt).toHaveBeenCalledWith(7, "3", {
      answerProtocol: undefined,
    });
  });

  it("fails closed when the underlying test row cannot be resolved", async () => {
    mockFindOne.mockResolvedValue(null);
    const res = await post("/3/start");
    expect(res.status).toBe(404);
    expect(liveService.startAttempt).not.toHaveBeenCalled();
  });
});
