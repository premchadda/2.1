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
    dbHelpers: { find, pool: { query }, toCamel: (row) => row },
    withTransaction: jest.fn(),
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: jest.fn(async () => {}),
}));
jest.unstable_mockModule("../middleware/htmlSanitizer.js", () => ({
  sanitizeUserContent: () => (_req, _res, next) => next(),
}));
const { default: doubts } = await import("../api/routes/doubts.js");
let server;
let base;
beforeAll(async () => {
  const app = express();
  app.use("/api/doubts", doubts);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}/api/doubts`;
});
afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});
beforeEach(() => {
  find.mockReset();
  query.mockReset();
});

it("filters and paginates in SQL before aggregating only visible active replies", async () => {
  query.mockResolvedValueOnce({
    rows: [
      {
        id: 2,
        title: "Newest",
        category: "math",
        reply_count: "3",
        is_answered: true,
      },
      {
        id: 4,
        title: "Middle",
        category: "math",
        reply_count: "0",
        is_answered: false,
      },
    ],
  });
  const res = await fetch(base + "?category=math&limit=2&search=%25_&offset=3");
  expect(res.status).toBe(200);
  const data = (await res.json()).data;
  expect(data.map((d) => [d.id, d.replyCount, d.isAnswered])).toEqual([
    [2, 3, true],
    [4, 0, false],
  ]);
  expect(data[0]).not.toHaveProperty("userEmail");
  expect(find).not.toHaveBeenCalled();
  expect(query).toHaveBeenCalledTimes(1);
  const [sql, params] = query.mock.calls[0];
  expect(sql).toMatch(
    /WITH page AS \([\s\S]*ORDER BY d.created_at DESC NULLS LAST, d.id ASC[\s\S]*LIMIT \$3 OFFSET \$4[\s\S]*LEFT JOIN LATERAL/,
  );
  expect(sql).toContain("strpos(lower(d.title), $2)");
  expect(sql).toContain(
    "r.is_active = true AND NOT COALESCE(r.is_deleted, false)",
  );
  expect(sql).not.toContain("user_email");
  expect(params).toEqual(["math", "%_", 2, 3]);
});

it("returns an empty page in one SQL roundtrip", async () => {
  query.mockResolvedValueOnce({ rows: [] });
  const res = await fetch(base + "?category=english");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ success: true, data: [], count: 0 });
  expect(query).toHaveBeenCalledTimes(1);
  expect(find).not.toHaveBeenCalled();
});

it("rejects malformed filters before SQL", async () => {
  const res = await fetch(base + "?search=x&search=y");
  expect(res.status).toBe(400);
  expect(query).not.toHaveBeenCalled();
});
