import { afterEach, beforeEach, expect, it, jest } from "@jest/globals";
import express from "express";
import { encryptPii, getPhoneLookup } from "../shared/utils/piiCrypto.js";

const query = jest.fn();
const columnExists = jest.fn();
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
    pool: { query },
    withTransaction: jest.fn(),
    dbHelpers: { pool: { query }, columnExists, toCamel },
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: bypass,
  admin: bypass,
  invalidateUserCache: jest.fn(),
}));
jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    invalidateAdminPermissionsCache: jest.fn(),
  }),
);
jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => bypass,
  invalidateResponseCache: jest.fn(),
}));
jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: {},
}));
jest.unstable_mockModule("../utils/cache.js", () => ({
  invalidateStudyCaches: jest.fn(),
  invalidatePracticeCaches: jest.fn(),
  invalidateCurriculumCaches: jest.fn(),
}));
const activityRouter = (await import("../api/routes/admin-activity.js"))
  .default;
const userRouter = (await import("../api/routes/admin-users.js")).default;
let server, baseUrl;
beforeEach(async () => {
  query.mockReset();
  columnExists.mockReset().mockResolvedValue(false);
  const app = express();
  app.use("/admin", activityRouter, userRouter);
  app.use((error, _req, res, _next) =>
    res.status(500).json({ success: false }),
  );
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/admin`;
});
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

it("uses the canonical users schema and projects only list fields, with safe encrypted-phone display", async () => {
  query.mockResolvedValueOnce({ rows: [{ total: 1 }] }).mockResolvedValueOnce({
    rows: [
      {
        id: 9,
        public_id: "usr_fixture",
        name: "Fixture",
        email: "fixture@example.invalid",
        mobile: null,
        phone_enc: encryptPii("9876543210"),
        role: "user",
        is_active: true,
        is_pro_user: true,
        session_limit: 2,
        pass_type: "pro_yearly",
      },
    ],
  });
  const response = await fetch(baseUrl + "/users?search=fixture");
  const result = await response.json();
  expect(response.status).toBe(200);
  expect(result.total).toBe(1);
  expect(result.data[0]).toMatchObject({
    id: 9,
    publicId: "usr_fixture",
    phone: "9876543210",
    mobile: "9876543210",
    name: "Fixture",
    isActive: true,
    isProUser: true,
    sessionLimit: 2,
  });
  expect(result.data[0]).not.toHaveProperty("phoneEnc");
  expect(query.mock.calls[0][0]).toContain("LOWER(mobile)");
  expect(query.mock.calls[0][0]).not.toContain("LOWER(phone)");
  expect(query.mock.calls[1][0]).not.toContain("SELECT *");
  expect(query.mock.calls[1][0]).toContain(
    "ORDER BY created_at DESC NULLS LAST, id DESC",
  );
});

it("reuses the verified exact phone lookup and supports the legacy phone column only when it exists", async () => {
  columnExists.mockResolvedValue(true);
  query.mockResolvedValueOnce({ rows: [{ total: 1 }] }).mockResolvedValueOnce({
    rows: [
      {
        id: 1,
        name: "Legacy",
        mobile: null,
        legacy_phone: "9900000000",
        phone_enc: "invalid:encrypted:fixture",
      },
    ],
  });
  const response = await fetch(baseUrl + "/users?search=9900000000");
  const result = await response.json();
  expect(response.status).toBe(200);
  expect(query.mock.calls[0][0]).toContain("LOWER(phone)");
  expect(query.mock.calls[0][0]).toContain("phone_lookup");
  expect(query.mock.calls[0][1]).toContain(getPhoneLookup("9900000000"));
  expect(result.data[0]).toMatchObject({ phone: "9900000000" });
  expect(result.data[0]).not.toHaveProperty("legacyPhone");
  expect(result.data[0]).not.toHaveProperty("phoneEnc");
});

it("does not expose an undecryptable phone shadow value", async () => {
  query
    .mockResolvedValueOnce({ rows: [{ total: 1 }] })
    .mockResolvedValueOnce({
      rows: [{ id: 1, phone_enc: "bad:encrypted:fixture" }],
    });
  const result = await (await fetch(baseUrl + "/users")).json();
  expect(result.data[0].phone).toBeNull();
  expect(result.data[0]).not.toHaveProperty("phoneEnc");
});

it("filters activity before stable newest-first pagination and uses an exact hasMore sentinel", async () => {
  query
    .mockResolvedValueOnce({
      rows: [
        { id: 7, user_id: 2 },
        { id: 6, user_id: 2 },
        { id: 5, user_id: 2 },
      ],
    })
    .mockResolvedValueOnce({
      rows: [
        { id: 5, user_id: 2 },
        { id: 4, user_id: 2 },
      ],
    });
  const first = await (
    await fetch(baseUrl + "/activity-logs?userId=2&action=target&limit=2")
  ).json();
  const second = await (
    await fetch(
      baseUrl + "/activity-logs?userId=2&action=target&limit=2&offset=2",
    )
  ).json();
  expect(first.data.map((x) => x.id)).toEqual([7, 6]);
  expect(first.pagination.hasMore).toBe(true);
  expect(second.data.map((x) => x.id)).toEqual([5, 4]);
  expect(second.pagination.hasMore).toBe(false);
  expect(second.count).toBe(2);
  expect(query.mock.calls[0][0]).toMatch(
    /WHERE is_active = true AND user_id = \$1 AND action = \$2[\s\S]*ORDER BY created_at DESC NULLS LAST, id DESC/,
  );
  expect(query.mock.calls[0][1]).toEqual([2, "target", 3, 0]);
  expect(query.mock.calls[1][1]).toEqual([2, "target", 3, 2]);
});

it("rejects malformed filter values before running SQL", async () => {
  for (const path of [
    "/users?search=a&search=b",
    "/activity-logs?userId=foo",
    "/activity-logs?action=x&action=y",
  ]) {
    expect((await fetch(baseUrl + path)).status).toBe(400);
  }
  expect(query).not.toHaveBeenCalled();
});
