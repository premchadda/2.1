import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import express from "express";
import http from "node:http";

const query = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query },
    dbHelpers: { pool: { query }, toCamel: (row) => row },
  }),
);
jest.unstable_mockModule(
  "../middleware/featureAvailability.middleware.js",
  () => ({
    requireFeatureAvailable: () => (_req, _res, next) => next(),
  }),
);
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 73 };
    next();
  },
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(async () => {}),
}));
jest.unstable_mockModule("../infrastructure/cache/cacheService.js", () => ({
  deleteCacheByPrefix: jest.fn(),
}));
jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: { isPro: () => false },
}));

const { default: currentAffairs } =
  await import("../api/routes/current-affairs-public.js");
const { default: bookmarks } = await import("../api/routes/bookmarks.js");
let server;
let base;
beforeAll(async () => {
  const app = express();
  app.use("/api/current-affairs", currentAffairs);
  app.use("/api/bookmarks", bookmarks);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => query.mockReset());
const read = async (path) => {
  const res = await fetch(base + path);
  expect(res.status).toBe(200);
  return res.json();
};

describe("secondary page request paths", () => {
  it("returns a date fallback and matching pagination in one database statement", async () => {
    query.mockResolvedValueOnce({
      rows: [
        { id: 8, title: "Recent", list_total: "5", fallback_applied: true },
      ],
    });
    const body = await read(
      "/api/current-affairs?date=2026-12-23&fallback=latest",
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("LEFT JOIN LATERAL"),
      ["2026-12-23", 20, 0],
    );
    expect(body).toEqual({
      success: true,
      data: [{ id: 8, title: "Recent" }],
      count: 1,
      total: 5,
      fallbackApplied: true,
      pagination: { page: 1, limit: 20, total: 5, totalPages: 1 },
    });
  });
  it("retains the count even for an empty later page and refuses fallback on that page", async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: null, list_total: "2", fallback_applied: false }],
    });
    const body = await read(
      "/api/current-affairs?date=2026-12-23&fallback=latest&page=2",
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(expect.any(String), [
      "2026-12-23",
      20,
      20,
    ]);
    expect(body).toMatchObject({ data: [], count: 0, total: 2 });
    expect(body).not.toHaveProperty("fallbackApplied");
  });
  it("returns an enriched bookmark empty page with exact owner-scoped count in one statement", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: null, bookmark_total: "21" }] });
    const body = await read(
      "/api/bookmarks?page=3&limit=20&includeDetails=true",
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("WHERE user_id = $1 AND is_active = true"),
      [73, 20, 40],
    );
    expect(body).toEqual({
      success: true,
      data: [],
      count: 0,
      total: 21,
      limit: 20,
      page: 3,
    });
  });
  it("uses the returned enriched page size for offsets, leaving no gap", async () => {
    query.mockResolvedValueOnce({ rows: [{ id: null, bookmark_total: "120" }] });
    const body = await read("/api/bookmarks?page=2&limit=100&includeDetails=true");
    expect(query).toHaveBeenCalledWith(expect.any(String), [73, 20, 20]);
    expect(body).toMatchObject({ page: 2, limit: 20, total: 120 });
  });
  it("keeps lightweight bookmark reads count-free", async () => {
    query.mockResolvedValueOnce({
      rows: [{ id: 5, user_id: 73, title: "saved" }],
    });
    const body = await read(
      "/api/bookmarks?page=1&limit=50&includeDetails=false",
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).not.toContain("COUNT");
    expect(body).not.toHaveProperty("total");
    expect(body.data[0].id).toBe(5);
  });
});
