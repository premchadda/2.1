import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  it,
  jest,
} from "@jest/globals";
import express from "express";
import http from "node:http";

const find = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { find },
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => {
    if (req.headers["x-test-user"] !== "73") return res.sendStatus(401);
    req.user = { id: 73 };
    next();
  },
}));
jest.unstable_mockModule("../services/core/gamificationService.js", () => ({
  calculateUserLevel: jest.fn(),
  getStreakFreezeStatus: jest.fn(),
  applyStreakFreeze: jest.fn(),
}));
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { error: jest.fn() },
}));
const { default: achievements } = await import("../api/routes/achievements.js");
let server;
let base;
beforeAll(async () => {
  const app = express();
  app.use("/api/achievements", achievements);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}/api/achievements`;
});
afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => find.mockReset());
const fixtures = {
  userAchievements: [
    { achievementId: "first-test", earnedAt: "2025-01-01T00:00:00Z" },
  ],
  attempts: [
    {
      accuracy: "85.00",
      score: "85",
      totalMarks: "100",
      submittedAt: "2025-01-03T00:00:00Z",
    },
    {
      accuracy: "95.00",
      score: "95",
      totalMarks: "100",
      submittedAt: "2025-01-02T00:00:00Z",
    },
    {
      accuracy: "0.00",
      score: "95",
      totalMarks: "100",
      createdAt: "2025-01-01T00:00:00Z",
    },
  ],
  bookmarks: [{ id: 11 }, { id: 12 }],
};
const get = () => fetch(base, { headers: { "x-test-user": "73" } });
const badge = (body, id) => body.data.find((entry) => entry.id === id);

it("starts three narrow owner-scoped reads without waiting for unrelated data and preserves progress", async () => {
  const pending = {};
  let allStarted;
  const all = new Promise((resolve) => {
    allStarted = resolve;
  });
  find.mockImplementation(
    (name) =>
      new Promise((resolve) => {
        pending[name] = resolve;
        if (Object.keys(pending).length === 3) allStarted();
      }),
  );
  const response = get();
  let started = false;
  let timer;
  try {
    started = await Promise.race([
      all.then(() => true),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(false), 3000);
      }),
    ]);
    expect(started).toBe(true);
    expect(find).toHaveBeenCalledTimes(3);
    expect(find).toHaveBeenCalledWith(
      "userAchievements",
      { userId: 73, isActive: true },
      null,
      null,
      ["achievement_id", "earned_at"],
    );
    expect(find).toHaveBeenCalledWith(
      "attempts",
      { userId: 73, isCompleted: true },
      null,
      null,
      ["accuracy", "score", "total_marks", "submitted_at", "created_at"],
    );
    expect(find).toHaveBeenCalledWith(
      "bookmarks",
      { userId: 73, isActive: true },
      null,
      null,
      ["id"],
    );
  } finally {
    clearTimeout(timer);
    // Unblock all requests even if a future regression serializes reads,
    // so failure diagnoses the regression rather than hanging the HTTP test.
    find.mockImplementation(async (name) => structuredClone(fixtures[name]));
    for (const [name, resolve] of Object.entries(pending))
      resolve(structuredClone(fixtures[name]));
  }
  const res = await response;
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(badge(body, "first-test")).toMatchObject({
    earned: true,
    currentValue: 3,
    progress: 100,
  });
  expect(badge(body, "accuracy-90")).toMatchObject({ currentValue: 60 });
  expect(badge(body, "consistent-performer")).toMatchObject({
    currentValue: 2,
  });
  expect(badge(body, "bookmark-collector")).toMatchObject({ currentValue: 2 });
  expect(body.summary).toMatchObject({
    earned: 1,
    total: 16,
    percentage: 6,
    recentAchievements: [
      { id: "first-test", earnedAt: "2025-01-01T00:00:00Z" },
    ],
  });
});

it("retains test progress if only bookmark loading fails", async () => {
  find.mockImplementation(async (name) => {
    if (name === "bookmarks") throw new Error("bookmark read failed");
    return structuredClone(fixtures[name]);
  });
  const res = await get();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(badge(body, "tests-10").currentValue).toBe(3);
  expect(badge(body, "bookmark-collector").currentValue).toBe(0);
});

it("retains the existing zero-stat fallback on attempt read failure", async () => {
  find.mockImplementation(async (name) => {
    if (name === "attempts") throw new Error("attempt read failed");
    return structuredClone(fixtures[name]);
  });
  const res = await get();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(badge(body, "tests-10").currentValue).toBe(0);
  expect(badge(body, "bookmark-collector").currentValue).toBe(0);
});

it("does not access private data without authentication", async () => {
  const res = await fetch(base);
  expect(res.status).toBe(401);
  expect(find).not.toHaveBeenCalled();
});
