import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
import express from "express";
import http from "http";

const mockFindById = jest.fn();
const mockUpdate = jest.fn();
const mockSaveAnswers = jest.fn();
const mockLogEvent = jest.fn();

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  // Authenticated student; the managed router runs after protect().
  protect: (req, _res, next) => {
    req.user = { id: 1, role: "user" };
    next();
  },
}));

jest.unstable_mockModule("../modules/attempts/attempt.repository.js", () => ({
  AttemptRepository: jest.fn().mockImplementation(() => ({
    findById: (...args) => mockFindById(...args),
    update: (...args) => mockUpdate(...args),
    saveAnswers: (...args) => mockSaveAnswers(...args),
    logEvent: (...args) => mockLogEvent(...args),
  })),
}));

jest.unstable_mockModule("../modules/tests/test.repository.js", () => ({
  TestRepository: jest.fn().mockImplementation(() => ({
    findByIdentifier: jest.fn(),
  })),
}));

jest.unstable_mockModule("../infrastructure/events/eventBus.js", () => ({
  emitDomainEvent: jest.fn(),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: jest.fn(), connect: jest.fn() },
    dbHelpers: {},
  }),
);

const { default: managedAttemptRouter } =
  await import("../modules/attempts/attempt.controller.js");

let server;
let baseUrl;

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use("/api/attempt/managed", managedAttemptRouter);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl =
    "http://127.0.0.1:" + server.address().port + "/api/attempt/managed";
}

async function stopServer() {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
}

const post = async (path, body) => {
  const response = await fetch(baseUrl + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
};

describe("managed attempt sub-router closed-attempt guards", () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    mockFindById.mockResolvedValue({
      id: 50,
      userId: 1,
      status: "in_progress",
      isCompleted: false,
    });
    mockUpdate.mockResolvedValue({ id: 50, status: "paused" });
    mockSaveAnswers.mockResolvedValue(undefined);
    mockLogEvent.mockResolvedValue(undefined);
    await startServer();
  });

  afterEach(async () => {
    await stopServer();
  });

  it("rejects save-progress on a submitted attempt with 409", async () => {
    mockFindById.mockResolvedValue({
      id: 50,
      userId: 1,
      status: "submitted",
    });

    const { status, body } = await post("/save-progress", {
      attemptId: 50,
      answers: [{ questionId: 101, selectedOption: 1 }],
    });

    expect(status).toBe(409);
    expect(body.code).toBe("ATTEMPT_CLOSED");
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockSaveAnswers).not.toHaveBeenCalled();
  });

  it("rejects pause on a completed attempt with 409", async () => {
    mockFindById.mockResolvedValue({
      id: 50,
      userId: 1,
      status: "completed",
    });

    const { status, body } = await post("/pause", { attemptId: 50 });

    expect(status).toBe(409);
    expect(body.code).toBe("ATTEMPT_CLOSED");
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("rejects resume on an attempt closed by is_completed with 409", async () => {
    mockFindById.mockResolvedValue({
      id: 50,
      userId: 1,
      status: "in_progress",
      isCompleted: true,
    });

    const { status } = await post("/resume", { attemptId: 50 });

    expect(status).toBe(409);
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it("rejects event logging on a revoked attempt with 409", async () => {
    mockFindById.mockResolvedValue({
      id: 50,
      userId: 1,
      status: "revoked",
    });

    const { status, body } = await post("/50/event", {
      eventType: "tab_switch",
    });

    expect(status).toBe(409);
    expect(body.code).toBe("ATTEMPT_CLOSED");
    expect(mockLogEvent).not.toHaveBeenCalled();
  });

  it("still saves progress for a live attempt", async () => {
    const { status, body } = await post("/save-progress", {
      attemptId: 50,
      answers: [{ questionId: 101, selectedOption: 2 }],
      timeSpent: 30,
    });

    expect(status).toBe(200);
    expect(body.success).toBe(true);
    expect(mockUpdate).toHaveBeenCalledWith(
      50,
      expect.objectContaining({
        answers: [{ questionId: 101, selectedOption: 2 }],
      }),
    );
    expect(mockSaveAnswers).toHaveBeenCalledWith(50, [
      { questionId: 101, selectedOption: 2 },
    ]);
  });
});
