import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import jwt from "jsonwebtoken";
import { readFileSync } from "node:fs";

/**
 * Regression test for tracker issue #61: routes mounted before
 * maintenanceMiddleware bypassed maintenance mode entirely, including all of
 * /api/auth and /api/admin.
 *
 * The middleware behaviour is covered here, and the mount order in
 * app-port5001.js is asserted so the bypass cannot silently come back.
 */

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
    pool: { query: (...args) => mockPoolQuery(...args) },
  }),
);

const { maintenanceMiddleware, invalidateMaintenanceCache } =
  await import("../middleware/maintenance.middleware.js");

const JWT_SECRET = "test-secret-jwt-key-maintenance-32-chars!";
process.env.JWT_SECRET = JWT_SECRET;

function makeMocks({ path, authHeader = null, cookies = {} } = {}) {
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

describe("maintenance coverage of /api/auth and /api/admin (#61)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    invalidateMaintenanceCache();
    mockPoolQuery.mockReset();
    mockGetPublicSettings.mockReset();
    mockGetPublicSettings.mockResolvedValue({
      maintenance: {
        enabled: true,
        message: "Maintenance active",
        allowAdminAccess: true,
      },
    });
  });

  it("blocks non-whitelisted auth and admin routes while maintenance is enabled", async () => {
    const blocked = [
      "/api/auth/register",
      "/api/auth/refresh",
      "/api/auth/forgot-password",
      "/api/admin/settings",
      "/api/admin/users",
    ];

    for (const path of blocked) {
      const { req, res, next } = makeMocks({ path });
      await maintenanceMiddleware(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(503);
      expect(res.body.code).toBe("MAINTENANCE_MODE");
    }
  });

  it("keeps the intended emergency whitelist reachable", async () => {
    const allowed = [
      "/api/health",
      "/api/settings/public",
      "/api/auth/login",
      "/api/auth/admin-login",
      "/api/auth/me",
      "/api/auth/logout",
      "/api/auth/csrf",
    ];

    for (const path of allowed) {
      const { req, res, next } = makeMocks({ path });
      await maintenanceMiddleware(req, res, next);
      expect(next).toHaveBeenCalled();
      expect(res.statusCode).toBeNull();
    }
  });

  it("lets an authenticated admin reach /api/admin/settings to disable maintenance", async () => {
    mockPoolQuery
      .mockResolvedValueOnce({ rows: [{ role: "admin" }] })
      .mockResolvedValueOnce({ rows: [{ is_active: true }] });

    const token = jwt.sign(
      { id: 1, role: "admin", isAdmin: true, sessionId: "sess-admin-1" },
      JWT_SECRET,
      { expiresIn: "1h" },
    );

    const { req, res, next } = makeMocks({
      path: "/api/admin/settings",
      authHeader: `Bearer ${token}`,
    });

    await maintenanceMiddleware(req, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.statusCode).toBeNull();
  });

  it("mounts maintenanceMiddleware before the auth and admin routers", () => {
    const source = readFileSync(
      new URL("../app-port5001.js", import.meta.url),
      "utf8",
    );
    const maintenanceAt = source.indexOf("app.use(maintenanceMiddleware)");
    expect(maintenanceAt).toBeGreaterThanOrEqual(0);

    for (const mount of ['app.use("/api/auth"', 'app.use("/api/admin"']) {
      const at = source.indexOf(mount);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(maintenanceAt).toBeLessThan(at);
    }
  });
});
