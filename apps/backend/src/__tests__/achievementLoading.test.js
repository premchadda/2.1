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
const query = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { find, pool: { query } },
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
const trackedCodes = [
  "first-test",
  "tests-10",
  "test-streak-7",
  "test-streak-30",
  "accuracy-90",
  "accuracy-100",
  "consistent-performer",
  "bookmark-collector",
  "speed-demon",
  "night-owl",
  "tests-50",
];
const fixtures = {
  catalog: {
    rows: trackedCodes.map((code, i) => ({
      code,
      definition_active: true,
      definition_deleted: false,
      award_id: i === 0 ? 44 : null,
      award_active: i === 0 ? true : null,
      award_deleted: i === 0 ? false : null,
      earned_at: i === 0 ? "2025-01-01T00:00:00Z" : null,
    })),
  },
  attempts: Array.from({ length: 19 }, (_, i) => ({
    accuracy: i === 18 ? "100.00" : i >= 12 ? "85.00" : "20.00",
    submittedAt: `2025-01-${String(i + 1).padStart(2, "0")}T00:00:00Z`,
  })),
  bookmarks: [{ id: 11 }, { id: 12 }],
};
beforeEach(() => {
  find
    .mockReset()
    .mockImplementation(async (name) => structuredClone(fixtures[name]));
  query.mockReset().mockResolvedValue(structuredClone(fixtures.catalog));
});
const get = (path = "", method = "GET") =>
  fetch(base + path, { method, headers: { "x-test-user": "73" } });
const badge = (body, id) => body.data.find((entry) => entry.id === id);

it("starts three narrow owner-scoped reads concurrently and keeps earned vs claimable distinct", async () => {
  const pending = {};
  let allStarted;
  const all = new Promise((resolve) => {
    allStarted = resolve;
  });
  const defer = (name) =>
    new Promise((resolve) => {
      pending[name] = resolve;
      if (Object.keys(pending).length === 3) allStarted();
    });
  find.mockImplementation(defer);
  query.mockImplementation(() => defer("catalog"));
  const response = get();
  let timer;
  try {
    expect(
      await Promise.race([
        all.then(() => true),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(false), 3000);
        }),
      ]),
    ).toBe(true);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("u.user_id = $1"),
      [73, expect.arrayContaining(trackedCodes)],
    );
    expect(find).toHaveBeenCalledTimes(2);
    expect(find).toHaveBeenCalledWith(
      "attempts",
      { userId: 73, isCompleted: true },
      null,
      null,
      ["accuracy", "correct", "wrong", "submitted_at", "created_at"],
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
    find.mockImplementation(async (name) => structuredClone(fixtures[name]));
    query.mockResolvedValue(structuredClone(fixtures.catalog));
    for (const [name, resolve] of Object.entries(pending))
      resolve(structuredClone(fixtures[name]));
  }
  const res = await response;
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(badge(body, "first-test")).toMatchObject({
    earned: true,
    claimable: false,
    currentValue: 19,
    progress: 100,
    earnedAt: "2025-01-01T00:00:00Z",
  });
  expect(badge(body, "tests-10")).toMatchObject({
    earned: false,
    claimable: true,
    currentValue: 19,
    progress: 100,
  });
  expect(badge(body, "accuracy-90")).toMatchObject({
    currentValue: 100,
    claimable: true,
    earned: false,
  });
  expect(badge(body, "accuracy-100")).toMatchObject({
    currentValue: 100,
    claimable: true,
    earned: false,
  });
  expect(badge(body, "consistent-performer")).toMatchObject({
    currentValue: 7,
    claimable: true,
    earned: false,
  });
  expect(badge(body, "test-streak-7")).toMatchObject({
    currentValue: 19,
    claimable: true,
  });
  expect(badge(body, "bookmark-collector")).toMatchObject({
    currentValue: 2,
    claimable: false,
  });
  expect(badge(body, "speed-demon")).toMatchObject({
    currentValue: null,
    progress: null,
    trackingReason: "not-tracked",
    claimable: false,
  });
  expect(body.summary).toMatchObject({
    earned: 1,
    total: 16,
    percentage: 6,
    recentAchievements: [
      { id: "first-test", earnedAt: "2025-01-01T00:00:00Z" },
    ],
  });
  expect(query).toHaveBeenCalledTimes(1);
});

it("does not turn 99.99% or a legitimate zero into a perfect-score claim", async () => {
  find.mockImplementation(async (name) =>
    name === "attempts"
      ? [
          {
            accuracy: "99.99",
            correct: 100,
            wrong: 0,
            submittedAt: "2025-01-01T00:00:00Z",
          },
          {
            accuracy: "0.00",
            correct: 100,
            wrong: 0,
            submittedAt: "2025-01-02T00:00:00Z",
          },
        ]
      : structuredClone(fixtures[name]),
  );
  const body = await (await get()).json();
  expect(badge(body, "accuracy-100")).toMatchObject({
    currentValue: 99.99,
    claimable: false,
  });
  expect(badge(body, "accuracy-90")).toMatchObject({
    currentValue: 99.99,
    claimable: true,
  });
});

it("retains test progress when bookmark loading fails; unavailable is not a false zero", async () => {
  find.mockImplementation(async (name) => {
    if (name === "bookmarks") throw new Error("bookmark read failed");
    return structuredClone(fixtures[name]);
  });
  const body = await (await get()).json();
  expect(badge(body, "tests-10").currentValue).toBe(19);
  expect(badge(body, "bookmark-collector")).toMatchObject({
    currentValue: null,
    trackingReason: "temporarily-unavailable",
    claimable: false,
  });
});

it("retains earned records and bookmark progress when attempt loading fails", async () => {
  find.mockImplementation(async (name) => {
    if (name === "attempts") throw new Error("attempt read failed");
    return structuredClone(fixtures[name]);
  });
  const body = await (await get()).json();
  expect(badge(body, "first-test")).toMatchObject({
    earned: true,
    earnedAt: "2025-01-01T00:00:00Z",
    currentValue: null,
  });
  expect(badge(body, "tests-10")).toMatchObject({
    currentValue: null,
    trackingReason: "temporarily-unavailable",
    claimable: false,
  });
  expect(badge(body, "bookmark-collector").currentValue).toBe(2);
});

it("claims only on explicit POST, uses numeric definition FK, returns only newly inserted codes", async () => {
  expect((await get("/check")).status).toBe(405);
  expect(query).not.toHaveBeenCalled();
  query
    .mockResolvedValueOnce(structuredClone(fixtures.catalog))
    .mockResolvedValueOnce({
      rows: [
        { achievement_code: "tests-10" },
        { achievement_code: "accuracy-100" },
      ],
    });
  const res = await get("/check", "POST");
  expect(res.status).toBe(200);
  expect(query).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenLastCalledWith(
    expect.stringContaining("ON CONFLICT (user_id, achievement_id) DO NOTHING"),
    [
      73,
      [
        "test-streak-7",
        "tests-10",
        "accuracy-90",
        "accuracy-100",
        "consistent-performer",
      ],
    ],
  );
  expect(query.mock.calls[1][0]).toContain("SELECT $1, d.id, d.code");
  expect((await res.json()).newAchievements.map((d) => d.id)).toEqual([
    "tests-10",
    "accuracy-100",
  ]);
});

it("fails a claim without mutating when progress could not be verified", async () => {
  find.mockRejectedValueOnce(new Error("attempt read failed"));
  expect((await get("/check", "POST")).status).toBe(500);
  expect(query).toHaveBeenCalledTimes(1);
});

it("does not access private data without authentication", async () => {
  expect((await fetch(base)).status).toBe(401);
  expect((await fetch(base + "/check", { method: "POST" })).status).toBe(401);
  expect(find).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
});
