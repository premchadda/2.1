import express from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  expect,
  it,
  jest,
} from "@jest/globals";

const query = jest.fn();
const client = { query };
const insertMany = jest.fn(async (_table, data) => data);
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: client,
    dbHelpers: {
      pool: client,
      toCamel: (row) => row,
      insertMany,
      withTransaction: (fn) => fn(client),
    },
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
  admin: (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { error: jest.fn() },
}));
jest.unstable_mockModule("../services/SettingsService.js", () => ({
  isFeatureEnabled: async () => true,
}));
jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: { isPro: () => false },
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(),
}));
jest.unstable_mockModule("../middleware/rateLimiterFactory.js", () => ({
  createRateLimiter: () => (_req, _res, next) => next(),
}));

const { default: analytics } =
  await import("../api/routes/admin-deep-analytics.js");
const { default: commerce } = await import("../api/routes/admin-commerce.js");
const { default: navigation } =
  await import("../api/routes/admin-navigation.js");
let server;
let origin;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/analytics", analytics);
  app.use("/navigation", navigation);
  app.use("/", commerce);
  server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  origin = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  query.mockReset();
  insertMany.mockClear();
});

it("records unknown diagnostic values when there are no observations", async () => {
  query.mockResolvedValue({ rows: [] });
  const { data } = await (
    await fetch(`${origin}/analytics/diagnostics`)
  ).json();
  expect(data.difficulty).toEqual({ easy: null, medium: null, hard: null });
  expect(data.reliability.completionRate).toBeNull();
  expect(data.practiceBridge.delta).toBeNull();
  expect(query).toHaveBeenCalledTimes(3);
});

it("resolves an audience on the server and persists the whole group in batches", async () => {
  query.mockResolvedValue({
    rows: Array.from({ length: 301 }, (_, index) => ({ id: index + 1 })),
  });
  const response = await fetch(`${origin}/notifications/bulk`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      recipientGroup: "all",
      notification: {
        title: "Fixture",
        message: "Fixture message",
        type: "system",
      },
    }),
  });
  expect(response.status).toBe(201);
  expect(await response.json()).toMatchObject({ count: 301 });
  expect(
    insertMany.mock.calls.map(([, rows, adapter]) => [
      rows.length,
      adapter === client,
    ]),
  ).toEqual([
    [250, true],
    [51, true],
  ]);
});

it("paginates notifications and leaves configured delivery channels out of the sent flag", async () => {
  query.mockImplementation(async (sql) => ({
    rows: sql.includes("count(*)")
      ? [{ total: 121, sent: 3, recent: 4, scheduled: 2, read: 7 }]
      : [{ id: 121, sentVia: ["in_app"], isSent: false }],
  }));
  const { data, pagination } = await (
    await fetch(`${origin}/notifications?limit=15&offset=120&search=exam`)
  ).json();
  expect(data[0]).toMatchObject({ id: 121, isSent: false });
  expect(pagination).toMatchObject({ total: 121, offset: 120, limit: 15 });
  expect(query).toHaveBeenCalledWith(expect.stringContaining("OFFSET $3"), [
    "exam",
    15,
    120,
  ]);
});

it("swaps navigation order in one write and rejects a stale pair", async () => {
  const items = [
    { id: "one", category: "catalog", order: 1 },
    { id: "two", category: "catalog", order: 2 },
  ];
  const swap = (firstOrder) =>
    fetch(`${origin}/navigation/swap-order`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        firstId: "one",
        secondId: "two",
        firstOrder,
        secondOrder: 2,
      }),
    });
  query
    .mockResolvedValueOnce({ rows: items })
    .mockResolvedValueOnce({ rows: [] });
  expect((await swap(1)).status).toBe(200);
  expect(query.mock.calls[1]).toEqual([
    expect.stringContaining("UPDATE navigation_config"),
    ["one", "two", 1, 2],
  ]);
  query.mockClear().mockResolvedValueOnce({ rows: items });
  expect((await swap(0)).status).toBe(409);
  expect(query).toHaveBeenCalledTimes(1);
});
