import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import jwt from "jsonwebtoken";

const mockGetPublicSettings = jest.fn();
const mockPoolQuery = jest.fn();
const mockRunWithRequestIdentity = jest.fn((identity, fn) => fn());
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  runWithRequestIdentity: (...args) => mockRunWithRequestIdentity(...args),
}));

jest.unstable_mockModule("../services/SettingsService.js", () => ({
  getPublicSettings: (...args) => mockGetPublicSettings(...args),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: (...args) => mockPoolQuery(...args),
    },
  }),
);

const { maintenanceMiddleware, invalidateMaintenanceCache } =
  await import("../middleware/maintenance.middleware.js");

const JWT_SECRET = "test-secret-jwt-key-maintenance-32-chars!";
process.env.JWT_SECRET = JWT_SECRET;

function makeMocks({
  path = "/api/tests",
  authHeader = null,
  cookies = {},
} = {}) {
  const req = {
    path,
    originalUrl: path,
    headers: authHeader ? { authorization: authHeader } : {},
    cookies,
  };
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
  };
  const next = jest.fn();
  return { req, res, next };
}

describe("maintenanceMiddleware", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    invalidateMaintenanceCache();
    mockPoolQuery.mockReset();
    mockGetPublicSettings.mockReset();
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: false,
        message: "Under maintenance",
        endTime: null,
        allowAdminAccess: true,
        estimatedDowntime: "30 minutes",
      },
    });
  });

  it("calls next() when maintenance is disabled", async () => {
    const { req, res, next } = makeMocks({ path: "/api/tests" });
    await maintenanceMiddleware(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.statusCode).toBeNull();
  });

  it("caches the strict maintenance setting until invalidation and then rechecks", async () => {
    const first = makeMocks();
    await maintenanceMiddleware(first.req, first.res, first.next);
    expect(mockGetPublicSettings).toHaveBeenCalledTimes(1);
    mockGetPublicSettings.mockResolvedValue({ maintenance: { enabled: true } });

    const cached = makeMocks();
    await maintenanceMiddleware(cached.req, cached.res, cached.next);
    expect(mockGetPublicSettings).toHaveBeenCalledTimes(1);
    expect(cached.next).toHaveBeenCalled();

    invalidateMaintenanceCache();
    const refreshed = makeMocks();
    await maintenanceMiddleware(refreshed.req, refreshed.res, refreshed.next);
    expect(mockGetPublicSettings).toHaveBeenCalledTimes(2);
    expect(refreshed.res.statusCode).toBe(503);
    expect(refreshed.next).not.toHaveBeenCalled();
  });

  it("rechecks strict settings at five seconds and fails closed if that read fails", async () => {
    const start = Date.now();
    const clock = jest.spyOn(Date, "now").mockReturnValue(start);
    try {
      const first = makeMocks();
      await maintenanceMiddleware(first.req, first.res, first.next);
      expect(first.next).toHaveBeenCalled();
      expect(mockGetPublicSettings).toHaveBeenCalledWith({ strict: true });
      clock.mockReturnValue(start + 4999);
      mockGetPublicSettings.mockRejectedValue(new Error("DB unavailable"));
      const cached = makeMocks();
      await maintenanceMiddleware(cached.req, cached.res, cached.next);
      expect(cached.next).toHaveBeenCalled();
      expect(mockGetPublicSettings).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + 5000);
      const expired = makeMocks();
      await maintenanceMiddleware(expired.req, expired.res, expired.next);
      expect(expired.next).not.toHaveBeenCalled();
      expect(expired.res.statusCode).toBe(503);
      expect(mockGetPublicSettings).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it("discards a pre-invalidation read and observes a newly enabled setting", async () => {
    let resolveOld;
    const oldSnapshot = new Promise((resolve) => { resolveOld = resolve; });
    mockGetPublicSettings.mockReturnValueOnce(oldSnapshot);
    const first = makeMocks();
    const pending = maintenanceMiddleware(first.req, first.res, first.next);
    await Promise.resolve();
    expect(mockGetPublicSettings).toHaveBeenCalledTimes(1);
    invalidateMaintenanceCache();
    mockGetPublicSettings.mockResolvedValue({ maintenance: { enabled: true } });
    resolveOld({ maintenance: { enabled: false } });
    await pending;
    expect(first.next).not.toHaveBeenCalled();
    expect(first.res.statusCode).toBe(503);
    expect(mockGetPublicSettings).toHaveBeenCalledTimes(2);
  });

  it("does not treat malformed strict settings as a disabled maintenance gate", async () => {
    mockGetPublicSettings.mockResolvedValue({ maintenance: {} });
    const { req, res, next } = makeMocks();
    await maintenanceMiddleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
  });

  it("allows whitelisted endpoints (health, public settings, login) even when maintenance is enabled", async () => {
    mockGetPublicSettings.mockResolvedValue({
      maintenance: { enabled: true, message: "Site is undergoing maintenance" },
    });

    const whitelisted = [
      "/api/health",
      "/health",
      "/api/settings/public",
      "/api/site-settings/public",
      "/api/auth/login",
      "/api/auth/me",
      "/favicon.ico",
    ];

    for (const path of whitelisted) {
      const { req, res, next } = makeMocks({ path });
      await maintenanceMiddleware(req, res, next);
      expect(next).toHaveBeenCalled();
      expect(res.statusCode).toBeNull();
    }
  });

  it("returns HTTP 503 for non-whitelisted routes when maintenance is enabled", async () => {
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: true,
        message: "System upgrade in progress",
        endTime: "2026-08-21T02:00:00Z",
        estimatedDowntime: "45 minutes",
        allowAdminAccess: true,
      },
    });

    const { req, res, next } = makeMocks({ path: "/api/tests/custom-mock" });
    await maintenanceMiddleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
    expect(res.body.code).toBe("MAINTENANCE_MODE");
    expect(res.body.message).toBe("System upgrade in progress");
    expect(res.body.estimatedDowntime).toBe("45 minutes");
  });

  it("allows authenticated admins through during maintenance when allowAdminAccess is true", async () => {
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: true,
        message: "Maintenance active",
        allowAdminAccess: true,
      },
    });

    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ role: "admin" }] })
      .mockResolvedValueOnce({ rows: [{ is_active: true }] });

    const adminToken = jwt.sign(
      { id: 1, role: "admin", isAdmin: true, sessionId: "sess-admin-1" },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const { req, res, next } = makeMocks({
      path: "/api/study/materials",
      authHeader: `Bearer ${adminToken}`,
    });

    await maintenanceMiddleware(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.statusCode).toBeNull();
    expect(mockRunWithRequestIdentity).toHaveBeenCalledWith(
      { userId: 1, isAdmin: false },
      expect.any(Function),
    );
    expect(mockPoolQuery.mock.calls[1][0]).toContain("AND user_id = $2");
    expect(mockPoolQuery.mock.calls[1][1]).toEqual(["sess-admin-1", 1]);
  });

  it("blocks an admin token whose session is missing for its own user", async () => {
    mockGetPublicSettings.mockResolvedValue({ maintenance: { enabled: true, allowAdminAccess: true } });
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ role: "admin" }] }).mockResolvedValueOnce({ rows: [] });
    const token = jwt.sign({ id: 1, role: "admin", sessionId: "other-user-session" }, JWT_SECRET);
    const { req, res, next } = makeMocks({ authHeader: `Bearer ${token}` });
    await maintenanceMiddleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
    expect(mockPoolQuery.mock.calls[1][1]).toEqual(["other-user-session", 1]);
  });

  it("blocks regular students even with valid token during maintenance", async () => {
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: true,
        message: "Maintenance active",
        allowAdminAccess: true,
      },
    });

    mockPoolQuery.mockResolvedValueOnce({ rows: [{ role: "student" }] });

    const studentToken = jwt.sign(
      { id: 2, role: "student", isAdmin: false },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const { req, res, next } = makeMocks({
      path: "/api/study/materials",
      authHeader: `Bearer ${studentToken}`,
    });

    await maintenanceMiddleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
  });

  it("allows admin role via cookie token", async () => {
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: true,
        message: "Maintenance active",
        allowAdminAccess: true,
      },
    });

    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ role: "admin" }] })
      .mockResolvedValueOnce({ rows: [{ is_active: true }] });

    const elevatedAdminToken = jwt.sign(
      { id: 1, role: "admin", isAdmin: true, sessionId: "sess-admin-elevated" },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const { req, res, next } = makeMocks({
      path: "/api/tests/custom-mock",
      cookies: { token: elevatedAdminToken },
    });

    await maintenanceMiddleware(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.statusCode).toBeNull();
  });

  it("blocks legacy tier role name (single-tier model: live role must be admin)", async () => {
    // The JWT role CLAIM is never trusted — only the live users.role row.
    // User 2 is a non-admin in the backing store, so even a legacy-tier
    // claim must not pass the maintenance gate.
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: true,
        message: "Maintenance active",
        allowAdminAccess: true,
      },
    });

    mockPoolQuery.mockResolvedValueOnce({ rows: [{ role: "student" }] });

    const legacyToken = jwt.sign(
      { id: 2, role: "legacy-tier", isAdmin: true },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const { req, res, next } = makeMocks({
      path: "/api/tests/custom-mock",
      cookies: { token: legacyToken },
    });

    await maintenanceMiddleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
  });

  it("blocks admin when allowAdminAccess is explicitly false", async () => {
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: true,
        message: "Emergency total blackout",
        allowAdminAccess: false,
      },
    });

    const adminToken = jwt.sign(
      { id: 1, role: "admin", isAdmin: true },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const { req, res, next } = makeMocks({
      path: "/api/study/materials",
      authHeader: `Bearer ${adminToken}`,
    });

    await maintenanceMiddleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
    expect(res.body.message).toBe("Emergency total blackout");
  });

  it("fails closed if getPublicSettings throws an exception", async () => {
    mockGetPublicSettings.mockRejectedValue(
      new Error("Database connection pool exhausted"),
    );

    const { req, res, next } = makeMocks({ path: "/api/tests" });
    await maintenanceMiddleware(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
  });

  it("blocks and returns 503 when admin token is expired or malformed", async () => {
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: true,
        message: "Maintenance active",
        allowAdminAccess: true,
      },
    });

    const { req, res, next } = makeMocks({
      path: "/api/study/materials",
      authHeader: "Bearer invalid.malformed.token",
    });

    await maintenanceMiddleware(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(503);
  });
});
