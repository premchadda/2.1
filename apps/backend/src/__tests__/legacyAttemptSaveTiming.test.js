import { jest, it, expect, beforeEach, afterEach } from "@jest/globals";
import express from "express";
const query = jest.fn();
const lookup = jest.fn();
const update = jest.fn();
const withTransaction = jest.fn(async (fn) => fn({ query }));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
    dbHelpers: {
      withTransaction,
      updateById: update,
      insertOne: jest.fn(async () => {}),
    },
    withTransaction,
  }),
);
jest.unstable_mockModule("../shared/utils/identifier-utils.js", () => ({
  findEntityByIdentifier: lookup,
  getInternalId: (r) => r?.id,
}));
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 1, role: "user" };
    next();
  },
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  invalidateResponseCache: jest.fn(async () => {}),
}));
jest.unstable_mockModule(
  "../infrastructure/websocket/websocketManager.js",
  () => ({ getIO: () => null }),
);
jest.unstable_mockModule("../services/core/proctoringService.js", () => ({
  ingestProctoringTelemetry: jest.fn(),
  getAttemptProctoringReport: jest.fn(),
}));
jest.unstable_mockModule("../services/core/sessionHandoffService.js", () => ({
  createHandoffSession: jest.fn(),
  claimHandoffSession: jest.fn(),
  getHandoffStatus: jest.fn(),
  revokeHandoff: jest.fn(),
  isSourceSessionEvicted: jest.fn(),
}));
jest.unstable_mockModule("../services/core/syncReplayService.js", () => ({
  processSyncReplay: jest.fn(),
}));
jest.unstable_mockModule("../modules/attempts/attempt.controller.js", () => ({
  default: express.Router(),
}));
const router = (await import("../modules/attempts/attempt.routes.js")).default;
let server, url;
beforeEach(async () => {
  jest.clearAllMocks();
  lookup.mockResolvedValue({
    id: 50,
    userId: 1,
    status: "in_progress",
    duration: 10,
    remainingTimeSeconds: 500,
    totalTimeSpent: 10,
    lastActivityAt: new Date(Date.now() - 20000),
  });
  update.mockResolvedValue({
    id: 50,
    remainingTimeSeconds: 300,
    lastActivityAt: new Date(),
  });
  const app = express();
  app.use(express.json());
  app.use("/attempt", router);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  url = "http://127.0.0.1:" + server.address().port + "/attempt/save-progress";
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});
const send = (remainingTime) =>
  fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ attemptId: 50, answers: [], remainingTime }),
  });
const locked = () => ({
  id: 50,
  user_id: 1,
  status: "in_progress",
  duration: 10,
  remaining_time_seconds: 300,
  total_time_spent: 40,
  last_activity_at: new Date(Date.now() - 3000),
});
it("rejects a stale request that would increase the committed timer", async () => {
  query.mockResolvedValueOnce({ rows: [locked()] });
  const r = await send(400);
  expect(r.status).toBe(400);
  expect(update).not.toHaveBeenCalled();
});
it("uses latest committed spent time and activity when saving without increasing time", async () => {
  query.mockResolvedValueOnce({ rows: [locked()] });
  const r = await send(250);
  expect(r.status).toBe(200);
  const data = update.mock.calls[0][2];
  expect(data.remainingTimeSeconds).toBe(250);
  expect(data.totalTimeSpent).toBeGreaterThanOrEqual(43);
  expect(data.totalTimeSpent).toBeLessThan(46);
});
it("does not accrue paused time when a pause wins the lock", async () => {
  query.mockResolvedValueOnce({ rows: [{ ...locked(), status: "paused" }] });
  const r = await send(250);
  expect(r.status).toBe(200);
  expect(update.mock.calls[0][2].totalTimeSpent).toBe(40);
});
