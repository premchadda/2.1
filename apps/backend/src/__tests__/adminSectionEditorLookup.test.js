import { afterEach, expect, it, jest } from "@jest/globals";
import express from "express";
import http from "node:http";

const query = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => query(...args) },
    ensureTestSectionsSchema: jest.fn(),
    dbHelpers: {},
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) =>
    req.get("X-Admin-Test") ? next() : res.sendStatus(401),
  admin: (req, res, next) =>
    req.get("X-Admin-Test") === "admin" ? next() : res.sendStatus(403),
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (req, _res, next) => next(),
  invalidateResponseCache: jest.fn(),
}));

const { default: router } = await import("../api/routes/admin-sections.js");
const owned = {
  id: 1,
  name: "Reasoning",
  source: "test",
  canonical_key: "reasoning",
  rn: 1,
};
const template = {
  id: 2,
  name: "Maths",
  source: "series_stage",
  canonical_key: "maths",
  rn: 1,
};
const fallback = {
  id: 3,
  name: "General",
  source: "default",
  canonical_key: "general",
  rn: 1,
};
let server;

async function request(queryString, actor = "admin") {
  if (!server) {
    const app = express();
    app.use("/api/admin/sections", router);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  }
  return fetch(
    `http://127.0.0.1:${server.address().port}/api/admin/sections/for-test?${queryString}`,
    {
      headers: actor ? { "X-Admin-Test": actor } : {},
    },
  );
}

afterEach(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
  query.mockReset();
});

function fixtureQueries() {
  query.mockImplementation(async (sql, params) => {
    if (/WITH test_context AS/.test(sql))
      return { rows: [owned, template, fallback] };
    if (/FROM "tests" WHERE public_id/.test(sql))
      return { rows: params[0] === "test-42" ? [{ id: 42 }] : [] };
    return { rows: [{ aliases_exists: true, has_cols: true }] };
  });
}
const sectionQueries = () =>
  query.mock.calls.filter(([sql]) =>
    /WITH test_context AS|FROM "tests" WHERE public_id|SELECT series_id, stage_id FROM tests/.test(
      sql,
    ),
  );

it("hydrates owned and fallback links for a numeric test in one query", async () => {
  fixtureQueries();
  const response = await request("testId=42");
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.data.map(({ id }) => id)).toEqual([1, 2, 3]);
  expect(body.ownedSections.map(({ id }) => id)).toEqual([1]);
  const calls = sectionQueries();
  expect(calls).toHaveLength(1);
  expect(calls[0][1]).toEqual([42, null, null]);
  expect(calls[0][0]).toContain(
    "COALESCE($2::bigint, (SELECT series_id FROM test_context))",
  );
  expect(calls[0][0]).toContain(
    "COALESCE($3::bigint, (SELECT stage_id FROM test_context))",
  );
});

it("resolves a public test id and keeps explicit scope parameters without a context round trip", async () => {
  fixtureQueries();
  const response = await request("testId=test-42&testSeriesId=5&stageId=2");
  expect(response.status).toBe(200);
  const calls = sectionQueries();
  expect(calls).toHaveLength(2);
  expect(calls[0][1]).toEqual(["test-42"]);
  expect(calls[1][1]).toEqual([42, 5, 2]);
});

it("keeps authorization and missing public id handling unchanged", async () => {
  fixtureQueries();
  expect((await request("testId=42", "")).status).toBe(401);
  expect((await request("testId=42", "reader")).status).toBe(403);
  expect(sectionQueries()).toHaveLength(0);
  const response = await request("testId=unknown-test");
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({
    success: false,
    message: "Test not found",
  });
  expect(sectionQueries()).toHaveLength(1);
});
