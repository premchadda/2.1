import { afterEach, beforeEach, expect, it, jest } from "@jest/globals";
import express from "express";

const query = jest.fn();
const txQuery = jest.fn();
const invalidateResponseCache = jest.fn(() => Promise.resolve());
const transactionClient = { query: txQuery };
const withTransaction = jest.fn(async (fn) => fn(transactionClient));
const toCamel = (row) =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
      value,
    ]),
  );
const bypass = (_req, _res, next) => next();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { pool: { query }, toCamel },
    withTransaction,
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, res, next) => {
    const id = Number(req.headers["x-fixture-actor"]);
    if (!id) return res.status(401).json({ success: false });
    req.user = {
      id,
      name: "Fixture Actor",
      email: "actor@example.invalid",
      role: id === 99 ? "admin" : "user",
    };
    next();
  },
}));
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => bypass,
  invalidateResponseCache,
}));
jest.unstable_mockModule("../middleware/htmlSanitizer.js", () => ({
  sanitizeUserContent: () => bypass,
}));
const router = (await import("../api/routes/doubts.js")).default;
let server, url;
beforeEach(async () => {
  query.mockReset();
  txQuery.mockReset();
  invalidateResponseCache.mockClear();
  withTransaction.mockClear();
  const app = express();
  app.use(express.json());
  app.use("/doubts", router);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  url = `http://127.0.0.1:${server.address().port}/doubts`;
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});
const req = async (path, method = "GET", actor, body) => {
  const res = await fetch(url + path, {
    method,
    headers: {
      ...(actor ? { "x-fixture-actor": String(actor) } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, body: await res.json() };
};
const parent = {
  id: 10,
  user_id: 1,
  title: "Fixture",
  description: "Body",
  is_active: true,
};
const result = (...rows) => ({ rows });

it("returns a definite created row and only the public doubt DTO", async () => {
  query.mockResolvedValueOnce(
    result({
      id: 10,
      user_id: 1,
      title: "Fixture",
      user_email: "secret",
      public_id_uuid: "private",
      is_deleted: false,
    }),
  );
  expect(
    await req("", "POST", 1, {
      title: "Fixture",
      description: "Body",
      tags: ["math"],
    }),
  ).toEqual({
    status: 201,
    body: { success: true, data: { id: 10, userId: 1, title: "Fixture" } },
  });
  expect(query.mock.calls[0][0]).toContain("INSERT INTO doubts");
  expect(query.mock.calls[0][0]).toContain("$7::jsonb");
  expect(query.mock.calls[0][1]).toEqual([
    1,
    "Fixture Actor",
    "actor@example.invalid",
    "Fixture",
    "Body",
    null,
    '["math"]',
  ]);
  query.mockResolvedValueOnce(result());
  expect(
    (await req("", "POST", 1, { title: "Fixture", description: "Body" }))
      .status,
  ).toBe(500);
  expect(invalidateResponseCache).toHaveBeenCalledTimes(3);
});

it("details resolve public IDs exactly, gate hidden/deleted parents, and sanitize accepted reply DTOs", async () => {
  query
    .mockResolvedValueOnce(result({ ...parent, user_email: "private" }))
    .mockResolvedValueOnce(
      result({
        id: 88,
        doubt_id: 10,
        is_accepted: true,
        content: "reply",
        user_email: "private",
        upvoted_by: [1, 2],
      }),
    );
  const publicId = "dbt_00000000-0000-0000-0000-000000000001";
  const response = await req("/" + publicId);
  expect(response.status).toBe(200);
  expect(response.body.data.isAnswered).toBe(true);
  expect(response.body.data).not.toHaveProperty("userEmail");
  expect(response.body.data.replies[0]).toEqual({
    id: 88,
    doubtId: 10,
    isAccepted: true,
    content: "reply",
  });
  expect(query.mock.calls[0][0]).toContain("public_id = $1");
  expect(query.mock.calls[0][0]).toContain("status IS DISTINCT FROM 'hidden'");
  expect(query.mock.calls[0][1]).toEqual([publicId]);
  expect(query.mock.calls[1][0]).toContain("ORDER BY is_accepted DESC");
  query.mockResolvedValueOnce(result());
  expect((await req("/10")).status).toBe(404);
});

it("performs a real affected-row check for owner edit and delete, preserving non-owner denial", async () => {
  query.mockResolvedValueOnce(result(parent));
  expect(
    (await req("/10", "PUT", 7, { description: "forbidden" })).status,
  ).toBe(403);
  query.mockResolvedValueOnce(result(parent)).mockResolvedValueOnce(result());
  expect((await req("/10", "PUT", 1, { description: "changed" })).status).toBe(
    404,
  );
  expect(query.mock.calls[2][0]).toContain("AND (user_id =");
  expect(query.mock.calls[2][0]).toContain("RETURNING id, public_id");
  query
    .mockResolvedValueOnce(result(parent))
    .mockResolvedValueOnce(result({ data: false }));
  expect((await req("/10", "DELETE", 1)).status).toBe(404);
  query
    .mockResolvedValueOnce(result(parent))
    .mockResolvedValueOnce(result({ data: true }));
  expect((await req("/10", "DELETE", 1)).status).toBe(200);
  expect(invalidateResponseCache).toHaveBeenCalledTimes(3);
});

it("does not write acceptance for wrong-parent reply or a non-owner", async () => {
  query.mockResolvedValueOnce(result(parent));
  expect((await req("/10/reply/88/accept", "PUT", 7)).status).toBe(403);
  query.mockResolvedValueOnce(result(parent)).mockResolvedValueOnce(result());
  expect((await req("/10/reply/88/accept", "PUT", 1)).status).toBe(404);
  expect(query.mock.calls[2][0]).toContain("doubt_id = $2");
  expect(query.mock.calls[2][1]).toEqual([88, 10]);
  expect(
    query.mock.calls
      .flat()
      .some((v) => String(v).includes("doubt_accept_reply")),
  ).toBe(false);
  expect(invalidateResponseCache).not.toHaveBeenCalled();
});

it("accepts through the narrow function and sanitizes every returned reply", async () => {
  query
    .mockResolvedValueOnce(result(parent))
    .mockResolvedValueOnce(result({ id: 88 }))
    .mockResolvedValueOnce(
      result({
        data: {
          id: 88,
          doubt_id: 10,
          is_accepted: true,
          user_email: "private",
          upvoted_by: [2],
        },
      }),
    );
  expect(await req("/10/reply/88/accept", "PUT", 1)).toEqual({
    status: 200,
    body: { success: true, data: { id: 88, doubtId: 10, isAccepted: true } },
  });
  expect(query.mock.calls[2]).toEqual([
    "SELECT public.doubt_accept_reply($1, $2) AS data",
    [10, 88],
  ]);
  expect(invalidateResponseCache).toHaveBeenCalledTimes(3);
});

it("binds a vote to its parent, handles duplicate-vote SQLSTATE and never returns voter IDs", async () => {
  query.mockResolvedValueOnce(result(parent)).mockResolvedValueOnce(result());
  expect((await req("/10/reply/88/upvote", "PUT", 7)).status).toBe(404);
  query
    .mockResolvedValueOnce(result(parent))
    .mockResolvedValueOnce(result({ id: 88 }))
    .mockRejectedValueOnce(
      Object.assign(new Error("duplicate"), { code: "23505" }),
    );
  expect((await req("/10/reply/88/upvote", "PUT", 7)).status).toBe(400);
  query
    .mockResolvedValueOnce(result(parent))
    .mockResolvedValueOnce(result({ id: 88 }))
    .mockResolvedValueOnce(
      result({
        data: { id: 88, upvotes: 1, upvoted_by: [7], user_email: "private" },
      }),
    );
  expect(await req("/10/reply/88/upvote", "PUT", 7)).toEqual({
    status: 200,
    body: { success: true, data: { id: 88, upvotes: 1 } },
  });
});

it("creates reply and validates visible parent in one transaction, even without isAnswer", async () => {
  txQuery
    .mockResolvedValueOnce(result(parent))
    .mockResolvedValueOnce(
      result({
        id: 88,
        user_id: 7,
        content: "reply",
        user_email: "private",
        upvoted_by: [],
      }),
    )
    .mockResolvedValueOnce(result({ data: true }));
  expect(await req("/10/reply", "POST", 7, { content: "reply" })).toEqual({
    status: 201,
    body: { success: true, data: { id: 88, userId: 7, content: "reply" } },
  });
  expect(txQuery.mock.calls[1][0]).toContain("INSERT INTO doubt_replies");
  expect(txQuery.mock.calls[1][1]).toEqual([
    10,
    7,
    "Fixture Actor",
    "actor@example.invalid",
    "reply",
  ]);
  expect(txQuery.mock.calls[2]).toEqual([
    "SELECT public.doubt_mark_answered($1, $2, $3) AS data",
    [10, 88, false],
  ]);
  expect(withTransaction).toHaveBeenCalledTimes(1);
  txQuery
    .mockResolvedValueOnce(result(parent))
    .mockResolvedValueOnce(result({ id: 89 }))
    .mockRejectedValueOnce(
      Object.assign(new Error("parent gone"), { code: "P0002" }),
    );
  expect(
    (await req("/10/reply", "POST", 7, { content: "reply", isAnswer: true }))
      .status,
  ).toBe(404);
  expect(txQuery.mock.calls[5][1]).toEqual([10, 89, true]);
  expect(invalidateResponseCache).toHaveBeenCalledTimes(3);
});

it("waits for the existing best-effort cache namespaces after a committed write", async () => {
  let resolve;
  const delayed = new Promise((done) => {
    resolve = done;
  });
  invalidateResponseCache.mockImplementationOnce(() => delayed);
  query.mockResolvedValueOnce(result({ id: 10, title: "Committed" }));
  const request = req("", "POST", 1, {
    title: "Committed",
    description: "Body",
  });
  let settled = false;
  request.then(() => {
    settled = true;
  });
  // Wait until mutation has entered invalidation, without tying the test to DB timing.
  for (
    let i = 0;
    i < 20 && invalidateResponseCache.mock.calls.length < 3;
    i++
  ) {
    await new Promise((done) => setTimeout(done, 5));
  }
  expect(invalidateResponseCache.mock.calls.map(([name]) => name)).toEqual([
    "doubts",
    "admin-mod-doubts",
    "admin-mod-stats",
  ]);
  expect(settled).toBe(false);
  resolve();
  expect((await request).status).toBe(201);
});
