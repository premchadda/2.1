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

it("aggregates only filtered visible-page active replies, not full reply bodies", async () => {
  find.mockResolvedValueOnce([
    { id: 1, title: "Old", createdAt: "2026-11-01", category: "math" },
    {
      id: 2,
      title: "Newest",
      createdAt: "2026-12-04",
      category: "math",
      userEmail: "private@example.test",
    },
    {
      id: 3,
      title: "Other category",
      createdAt: "2026-12-22",
      category: "english",
    },
    { id: 4, title: "Middle", createdAt: "2026-12-01", category: "math" },
  ]);
  query.mockResolvedValueOnce({
    rows: [{ doubt_id: 2, reply_count: "3", is_answered: true }],
  });
  const res = await fetch(base + "?category=math&limit=2");
  expect(res.status).toBe(200);
  const data = (await res.json()).data;
  expect(data.map((d) => [d.id, d.replyCount, d.isAnswered])).toEqual([
    [2, 3, true],
    [4, 0, false],
  ]);
  expect(data[0]).not.toHaveProperty("userEmail");
  expect(find).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("AND is_active = true"),
    [[2, 4]],
  );
});

it("does not query replies when filtering yields an empty page", async () => {
  find.mockResolvedValueOnce([{ id: 1, category: "math" }]);
  const res = await fetch(base + "?category=english");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ success: true, data: [], count: 0 });
  expect(query).not.toHaveBeenCalled();
});
