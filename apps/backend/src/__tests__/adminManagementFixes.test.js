import express from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";

const mockPoolQuery = jest.fn();
let actorPermissions = ["*"];
const mockFindById = jest.fn();
const mockFind = jest.fn();
const mockInsertOne = jest.fn();
const mockUpdateById = jest.fn();
const mockSoftDelete = jest.fn();
const mockColumnExists = jest.fn(async () => true);
const mockWithTransaction = jest.fn();
const mockInvalidateUserCache = jest.fn(async () => {});
const mockInvalidateSessionCache = jest.fn(async () => {});
const mockInvalidateResponseCache = jest.fn(async () => {});
const mockLoggerWarn = jest.fn();
const mockLoggerError = jest.fn();
const mockCreateTransport = jest.fn();
const mockVerify = jest.fn(async () => true);
const mockSendMail = jest.fn(async () => ({ messageId: "mid-1" }));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
    withTransaction: (...args) => mockWithTransaction(...args),
    dbHelpers: {
      pool: { query: (...args) => mockPoolQuery(...args) },
      findById: (...args) => mockFindById(...args),
      find: (...args) => mockFind(...args),
      insertOne: (...args) => mockInsertOne(...args),
      updateById: (...args) => mockUpdateById(...args),
      softDelete: (...args) => mockSoftDelete(...args),
      columnExists: (...args) => mockColumnExists(...args),
      withTransaction: (...args) => mockWithTransaction(...args),
      toCamel: (row) => row,
    },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = {
      id: 10,
      role: "admin",
      isAdmin: true,
      email: "admin@example.com",
      name: "Admin",
      permissions: actorPermissions,
    };
    next();
  },
  admin: (_req, _res, next) => next(),
  invalidateUserCache: (...args) => mockInvalidateUserCache(...args),
  invalidateSessionCache: (...args) => mockInvalidateSessionCache(...args),
}));

jest.unstable_mockModule(
  "../middleware/admin-permission.middleware.js",
  () => ({
    invalidateAdminPermissionsCache: jest.fn(),
  }),
);

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
  invalidateResponseCache: (...args) => mockInvalidateResponseCache(...args),
}));

jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: {
    warn: (...args) => mockLoggerWarn(...args),
    error: (...args) => mockLoggerError(...args),
    info: jest.fn(),
  },
}));

jest.unstable_mockModule("../services/SettingsService.js", () => ({
  getFullSettings: async () => ({
    email: {
      smtpHost: "smtp.example.com",
      smtpPort: 465,
      smtpUsername: "user",
      smtpPassword: "secret",
      fromEmail: "noreply@example.com",
    },
  }),
  saveSettings: async (s) => s,
}));

jest.unstable_mockModule("nodemailer", () => ({
  default: {
    createTransport: (...args) => {
      mockCreateTransport(...args);
      return { verify: mockVerify, sendMail: mockSendMail };
    },
  },
}));

jest.unstable_mockModule("../utils/cache.js", () => ({
  invalidateStudyCaches: jest.fn(async () => {}),
  invalidatePracticeCaches: jest.fn(async () => {}),
  invalidateCurriculumCaches: jest.fn(async () => {}),
}));

const { default: adminUsersRouter } =
  await import("../api/routes/admin-users.js");
const { default: adminPaymentsRouter } =
  await import("../api/routes/admin-payments.js");
const { default: adminCommerceRouter } =
  await import("../api/routes/admin-commerce.js");
const { default: adminEnrollmentsRouter } =
  await import("../api/routes/admin-enrollments.js");
const { default: adminRealtimeRouter } =
  await import("../api/routes/admin-realtime.js");
const { default: adminModerationRouter } =
  await import("../api/routes/admin-moderation.js");
const { default: adminSettingsRouter } =
  await import("../api/routes/admin-settings.js");
const { default: adminRecycleBinRouter } =
  await import("../api/routes/admin-recycle-bin.js");

let server;
let baseUrl;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/users-mgmt", adminUsersRouter);
  app.use("/payments", adminPaymentsRouter);
  app.use("/commerce", adminCommerceRouter);
  app.use("/enrollments", adminEnrollmentsRouter);
  app.use("/realtime", adminRealtimeRouter);
  app.use("/moderation", adminModerationRouter);
  app.use("/settings-mgmt", adminSettingsRouter);
  app.use("/trash", adminRecycleBinRouter);
  server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  actorPermissions = ["*"];
  mockPoolQuery.mockReset();
  mockFindById.mockReset();
  mockFind.mockReset();
  mockInsertOne.mockReset();
  mockUpdateById.mockReset();
  mockSoftDelete.mockReset();
  mockColumnExists.mockReset().mockResolvedValue(true);
  mockWithTransaction.mockReset();
  mockInvalidateUserCache.mockReset().mockResolvedValue(undefined);
  mockInvalidateSessionCache.mockReset().mockResolvedValue(undefined);
  mockInvalidateResponseCache.mockReset().mockResolvedValue(undefined);
  mockLoggerWarn.mockReset();
  mockLoggerError.mockReset();
  mockCreateTransport.mockReset();
  mockVerify.mockReset().mockResolvedValue(true);
  mockSendMail.mockReset().mockResolvedValue({ messageId: "mid-1" });
});

describe("admin-users fixes", () => {
  it("filters is_active = false when status=inactive", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await fetch(`${baseUrl}/users-mgmt/users?status=inactive`);
    expect(res.status).toBe(200);
    expect(mockPoolQuery.mock.calls[0][0]).toContain("is_active = $1");
    expect(mockPoolQuery.mock.calls[0][1]).toEqual([false]);
  });

  it("writes canonical pro_expiry and invalidates user cache on pro-pass update", async () => {
    mockFindById.mockResolvedValue({ id: 22, isProUser: false });
    mockUpdateById.mockResolvedValue({ id: 22, isProUser: true });

    const res = await fetch(`${baseUrl}/users-mgmt/users/22/pro-pass`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        isProUser: true,
        proPassExpiry: "2027-01-01T00:00:00.000Z",
      }),
    });

    expect(res.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "users",
      "22",
      expect.objectContaining({
        is_pro_user: true,
        pro_expiry: "2027-01-01T00:00:00.000Z",
        pro_pass_expiry: "2027-01-01T00:00:00.000Z",
      }),
    );
    expect(mockInvalidateUserCache).toHaveBeenCalledWith(22);
  });

  it("applies 2FA search filter before LIMIT in SQL and computes full summary counts", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 12, enabled_count: 5 }] });
    const res = await fetch(
      `${baseUrl}/users-mgmt/users/2fa-overview?search=alice&limit=10`,
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(mockPoolQuery).toHaveBeenCalledTimes(2);
    const [listSql, listParams] = mockPoolQuery.mock.calls[0];
    expect(listSql).toMatch(/WHERE[\s\S]*LIKE \$1[\s\S]*LIMIT \$2/);
    expect(listParams).toEqual(["%alice%", 10]);
    const [countSql, countParams] = mockPoolQuery.mock.calls[1];
    expect(countSql).toMatch(/COUNT\(\*\)::int AS total[\s\S]*LIKE \$1/);
    expect(countParams).toEqual(["%alice%"]);
    expect(body.meta).toEqual({
      total: 12,
      enabledCount: 5,
      disabledCount: 7,
    });
  });

  it("blocks admin self-deactivation on PUT /users/:id/status", async () => {
    mockFindById.mockResolvedValue({ id: 10, role: "admin" });
    const res = await fetch(`${baseUrl}/users-mgmt/users/10/status`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ isActive: false }),
    });
    expect(res.status).toBe(400);
    expect(mockUpdateById).not.toHaveBeenCalled();
  });

  it("rejects invalid sessionLimit values before SQL", async () => {
    mockFindById.mockResolvedValue({ id: 22 });
    for (const bad of ["abc", -1, 1.5, "2.5", "Infinity"]) {
      const res = await fetch(`${baseUrl}/users-mgmt/users/22/session-limit`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionLimit: bad }),
      });
      expect(res.status).toBe(400);
    }
    expect(mockPoolQuery).not.toHaveBeenCalled();

    mockPoolQuery.mockResolvedValue({ rows: [{ id: 22 }] });
    const clearRes = await fetch(
      `${baseUrl}/users-mgmt/users/22/session-limit`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionLimit: null }),
      },
    );
    expect(clearRes.status).toBe(200);
    expect(mockPoolQuery).toHaveBeenCalledWith(
      expect.stringContaining("SET session_limit = $1"),
      [null, 22],
    );
  });

  const request = (path, method, body) =>
    fetch(`${baseUrl}/users-mgmt${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

  it("does not update a malformed or missing user session-limit target", async () => {
    mockFindById.mockResolvedValue(null);
    for (const id of ["22junk", "999999"]) {
      expect(
        (
          await request(`/users/${id}/session-limit`, "PUT", {
            sessionLimit: 2,
          })
        ).status,
      ).toBe(404);
    }
    expect(mockPoolQuery).not.toHaveBeenCalled();
    mockFindById.mockResolvedValue({ id: 22, role: "user" });
    expect((await request("/users/22/session-limit", "PUT", {})).status).toBe(
      400,
    );
    expect(
      (
        await request("/users/22/session-limit", "PUT", {
          sessionLimit: 2147483648,
        })
      ).status,
    ).toBe(400);
    expect(mockPoolQuery).not.toHaveBeenCalled();
    mockPoolQuery.mockResolvedValue({ rows: [] });
    expect(
      (await request("/users/22/session-limit", "PUT", { sessionLimit: 2 }))
        .status,
    ).toBe(404);
    expect(mockInvalidateUserCache).not.toHaveBeenCalled();
  });

  it("uses canonical IDs for 2FA disable and blocks public-ID self bypass", async () => {
    const publicId = "usr_11111111-1111-4111-8111-111111111111";
    mockFindById.mockResolvedValue({ id: 10, role: "admin" });
    expect(
      (await request(`/users/${publicId}/2fa/disable`, "POST")).status,
    ).toBe(400);
    expect(mockPoolQuery).not.toHaveBeenCalled();
    mockFindById.mockResolvedValue({ id: 22, role: "user" });
    mockPoolQuery.mockResolvedValue({ rows: [] });
    expect(
      (await request(`/users/${publicId}/2fa/disable`, "POST")).status,
    ).toBe(200);
    expect(mockPoolQuery).toHaveBeenCalledWith(
      "DELETE FROM two_factor_secrets WHERE user_id = $1",
      [22],
    );
  });

  it("prevents limited user administrators bypassing privileged account protections", async () => {
    mockFindById.mockResolvedValue({ id: 22, role: "admin" });
    actorPermissions = ["users:*"];
    expect(
      (await request("/users/22/status", "PUT", { isActive: false })).status,
    ).toBe(403);
    expect((await request("/users/22", "DELETE")).status).toBe(403);
    expect((await request("/users/22/2fa/disable", "POST")).status).toBe(403);
    expect(mockUpdateById).not.toHaveBeenCalled();
    expect(mockSoftDelete).not.toHaveBeenCalled();
    expect(mockPoolQuery).not.toHaveBeenCalled();
    actorPermissions = ["users:*", "roles:edit"];
    mockPoolQuery.mockResolvedValue({ rows: [{ id: 1 }] });
    expect((await request("/users/22/2fa/disable", "POST")).status).toBe(403);
    expect(mockPoolQuery).not.toHaveBeenCalledWith(
      expect.stringContaining("DELETE FROM two_factor_secrets"),
      expect.anything(),
    );
    actorPermissions = ["*"];
    expect((await request("/users/22/2fa/disable", "POST")).status).toBe(200);
    expect(mockPoolQuery).toHaveBeenCalledWith(
      "DELETE FROM two_factor_secrets WHERE user_id = $1",
      [22],
    );
  });

  it("grants monthly pass for 30 days instead of one year, rejects string boolean", async () => {
    mockFindById.mockResolvedValue({
      id: 22,
      role: "user",
      isProUser: false,
      passType: "free",
      proExpiry: "2000-01-01",
    });
    mockUpdateById.mockResolvedValue({ id: 22, isProUser: true });
    expect(
      (await request("/users/22/pro-pass", "PUT", { isProUser: "false" }))
        .status,
    ).toBe(400);
    expect(mockUpdateById).not.toHaveBeenCalled();
    const started = Date.now();
    expect(
      (
        await request("/users/22/pro-pass", "PUT", {
          isProUser: true,
          passType: "pro_monthly",
        })
      ).status,
    ).toBe(200);
    const update = mockUpdateById.mock.calls[0][2];
    expect(update.pass_type).toBe("pro_monthly");
    expect(Date.parse(update.pro_expiry)).toBeGreaterThanOrEqual(
      started + 30 * 86400000,
    );
    expect(Date.parse(update.pro_expiry)).toBeLessThanOrEqual(
      Date.now() + 30 * 86400000,
    );
  });

  it("includes examName on synthetic exam enrollments", async () => {
    mockFindById.mockResolvedValue({
      id: 22,
      enrolledSeries: [],
      enrolledStudyMaterials: [],
      enrolledExams: [7],
      createdAt: "2026-01-01T00:00:00Z",
    });
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [] }) // enrollments
      .mockResolvedValueOnce({ rows: [{ id: 7, name: "SSC CGL" }] }); // exams

    const res = await fetch(`${baseUrl}/users-mgmt/enrollments/user/22`);
    const body = await res.json();
    expect(res.status).toBe(200);
    const examRow = body.data.find((d) => d.id === "exam-7");
    expect(examRow).toMatchObject({ examId: 7, examName: "SSC CGL" });
  });
});

describe("admin-payments fixes", () => {
  it("clears pass_type and invalidates user cache on full refund", async () => {
    const payment = {
      id: 5,
      status: "success",
      amount: "499.00",
      user_id: 22,
      gateway: "mock",
      gateway_payment_id: "pay_mock_123",
      metadata: { isMock: true },
    };
    const client = {
      query: jest.fn(async (sql) => {
        if (sql.includes("SELECT 1 FROM payments WHERE user_id")) {
          return { rows: [] };
        }
        if (sql.startsWith("UPDATE payments")) {
          return { rows: [{ ...payment, status: "refunded" }] };
        }
        return { rows: [payment] };
      }),
    };
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ "?column?": 1 }] }) // ensurePaymentsTable
      .mockResolvedValueOnce({ rows: [payment] });
    mockWithTransaction.mockImplementation((fn) => fn(client));
    mockUpdateById.mockResolvedValue({ id: 22 });

    const res = await fetch(`${baseUrl}/payments/5/refund`, { method: "POST" });
    expect(res.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "users",
      22,
      { isProUser: false, proExpiry: null, pass_type: null },
      client,
    );
    expect(mockInvalidateUserCache).toHaveBeenCalledWith(22);
  });

  it("includes partially_refunded and net revenue in /stats", async () => {
    mockPoolQuery.mockResolvedValueOnce({
      rows: [
        {
          total_revenue: 800,
          partially_refunded: 1,
          refunded: 2,
        },
      ],
    });
    const res = await fetch(`${baseUrl}/payments/stats`);
    expect(res.status).toBe(200);
    const [sql] = mockPoolQuery.mock.calls[0];
    expect(sql).toContain("partially_refunded");
    expect(sql).toContain("totalRefunded");
    expect(sql).toContain("total_revenue");
  });
});

describe("admin-commerce fixes", () => {
  it("normalizes active alias to isActive on plan update and passes includeInactive:true", async () => {
    mockUpdateById.mockResolvedValue({ id: 3, isActive: false });
    const putRes = await fetch(`${baseUrl}/commerce/subscription-plans/3`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ active: false }),
    });
    expect(putRes.status).toBe(200);
    expect(mockUpdateById).toHaveBeenCalledWith(
      "subscriptionPlans",
      "3",
      expect.objectContaining({ isActive: false }),
    );
    expect(mockUpdateById.mock.calls[0][2]).not.toHaveProperty("active");

    mockFind.mockResolvedValue([]);
    await fetch(`${baseUrl}/commerce/subscription-plans?includeInactive=true`);
    expect(mockFind).toHaveBeenCalledWith("subscriptionPlans", {
      includeInactive: true,
    });
  });
});

describe("admin-enrollments fixes", () => {
  it("parses date-only to=YYYY-MM-DD as end-of-day UTC and uses 0.5 pass/fail threshold", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await fetch(
      `${baseUrl}/enrollments/results?status=passed&to=2026-05-10`,
    );
    expect(res.status).toBe(200);
    const [sql, params] = mockPoolQuery.mock.calls[0];
    expect(sql).toContain(">= 0.5");
    expect(sql).not.toContain(">= 0.4");
    expect(params).toContain("2026-05-10T23:59:59.999Z");
  });
});

describe("admin-realtime fixes", () => {
  it("reports unhealthy when database returns no rows", async () => {
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });
    const res = await fetch(`${baseUrl}/realtime/system-health`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.database).toBe("disconnected");
    expect(body.data.status).toBe("unhealthy");
  });
});

describe("admin-moderation fixes", () => {
  it("filters soft-deleted doubts and invalidates response caches on status/delete", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({
        rows: [
          { column_name: "id" },
          { column_name: "status" },
          { column_name: "is_active" },
          { column_name: "is_deleted" },
        ],
      })
      .mockResolvedValueOnce({
        rows: [{ total: 1, open: 1, resolved: 0, flagged: 0, hidden: 0 }],
      })
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const statsRes = await fetch(`${baseUrl}/moderation/stats`);
    expect(statsRes.status).toBe(200);
    expect(mockPoolQuery.mock.calls[1][0]).toContain(
      "COALESCE(is_deleted, false) = false",
    );

    const listRes = await fetch(`${baseUrl}/moderation/doubts`);
    expect(listRes.status).toBe(200);
    expect(mockPoolQuery.mock.calls[2][0]).toContain(
      "COALESCE(d.is_deleted, false) = false",
    );

    mockFindById.mockResolvedValue({ id: 9, status: "open" });
    mockUpdateById.mockResolvedValue({ id: 9, status: "resolved" });
    const putRes = await fetch(`${baseUrl}/moderation/doubts/9/status`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "resolved" }),
    });
    expect(putRes.status).toBe(200);
    expect(mockInvalidateResponseCache).toHaveBeenCalledWith("admin-mod-stats");
    expect(mockInvalidateResponseCache).toHaveBeenCalledWith(
      "admin-mod-doubts",
    );

    mockInvalidateResponseCache.mockClear();
    mockSoftDelete.mockResolvedValue(true);
    const delRes = await fetch(`${baseUrl}/moderation/doubts/9`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    expect(mockInvalidateResponseCache).toHaveBeenCalledWith("admin-mod-stats");
    expect(mockInvalidateResponseCache).toHaveBeenCalledWith(
      "admin-mod-doubts",
    );
  });
});

describe("admin-settings fixes", () => {
  it("sets secure: true when SMTP port is 465", async () => {
    const res = await fetch(`${baseUrl}/settings-mgmt/settings/test-email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ smtpPort: 465, testTo: "to@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(mockCreateTransport).toHaveBeenCalledWith(
      expect.objectContaining({ port: 465, secure: true }),
    );
  });

  it("sets secure: false when SMTP port is 587", async () => {
    const res = await fetch(`${baseUrl}/settings-mgmt/settings/test-email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ smtpPort: 587, testTo: "to@example.com" }),
    });
    expect(res.status).toBe(200);
    expect(mockCreateTransport).toHaveBeenCalledWith(
      expect.objectContaining({ port: 587, secure: false }),
    );
  });
});

describe("admin-recycle-bin fixes", () => {
  it("logs table-level errors in purgeAllTrash instead of swallowing silently", async () => {
    mockWithTransaction.mockRejectedValue(new Error("boom table error"));
    const res = await fetch(`${baseUrl}/trash/empty`, { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(mockLoggerWarn).toHaveBeenCalledWith(
      expect.stringContaining("[RecycleBin] Failed to purge table"),
      "boom table error",
    );
  });
});
