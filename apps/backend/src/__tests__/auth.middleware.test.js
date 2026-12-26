import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";

// TEST-01: Comprehensive auth middleware tests covering all edge cases.

// Mock dependencies
const mockFindById = jest.fn();
const mockPoolQuery = jest.fn();
const mockRedisGet = jest.fn();
const mockRedisSet = jest.fn();
const mockRedisEval = jest.fn().mockResolvedValue(1);
const mockRedisDel = jest.fn().mockResolvedValue(1);

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: (...args) => mockPoolQuery(...args),
      connect: jest
        .fn()
        .mockResolvedValue({ query: jest.fn(), release: jest.fn() }),
    },
    dbHelpers: {
      findById: (...args) => mockFindById(...args),
      pool: { query: (...args) => mockPoolQuery(...args) },
    },
  }),
);

jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () => ({
    get: (...args) => mockRedisGet(...args),
    set: (...args) => mockRedisSet(...args),
    del: (...args) => mockRedisDel(...args),
    eval: (...args) => mockRedisEval(...args),
  }),
  isRedisReady: () => true,
}));

// Import after mocks
const {
  protect,
  optionalAuth,
  requireImageAuth,
  isSessionExpired,
  admin,
  isUserAdminRequest,
  authRateLimiter,
  setCachedSession,
  setCachedUser,
  invalidateSessionCache,
  invalidateUserCache,
  clearAuthCaches,
} = await import("../middleware/auth.middleware.js");

const JWT_SECRET = randomBytes(32).toString("hex");

function makeRes() {
  const res = {
    statusCode: null,
    body: null,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(data) {
      res.body = data;
      return res;
    },
  };
  return res;
}

function makeReq(overrides = {}) {
  return {
    headers: {},
    cookies: {},
    ...overrides,
  };
}

function signToken(payload, options = {}) {
  return jwt.sign(
    { sessionId: `test-session-${payload.id}`, ...payload },
    JWT_SECRET,
    options,
  );
}

describe("protect middleware", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearAuthCaches(); // Prevent cross-test cache pollution
    process.env.JWT_SECRET = JWT_SECRET;
    mockRedisGet.mockResolvedValue(null);
    mockRedisSet.mockResolvedValue("OK");
    mockPoolQuery.mockResolvedValue({ rows: [{ is_active: true }] });
  });

  afterEach(() => {
    delete process.env.JWT_SECRET;
  });

  it("returns 401 when no token is provided", async () => {
    const req = makeReq();
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain("no token");
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 401 for an expired token", async () => {
    const token = signToken({ id: 1 }, { expiresIn: "-1s" });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.message).toContain("token failed");
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 401 for a tampered/invalid token", async () => {
    const req = makeReq({
      headers: { authorization: "Bearer invalid.token.here" },
    });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a sessionless access token (fail closed, no server-side session to revoke)", async () => {
    // Regression (#50): a valid JWT without a sessionId used to skip every
    // session check and survive a password reset. It must never authenticate.
    const token = jwt.sign({ id: 1, role: "user" }, JWT_SECRET);
    mockFindById.mockResolvedValue({
      id: 1,
      isActive: true,
      isEmailVerified: true,
      role: "user",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.message).toMatch(/device session/i);
    expect(next).not.toHaveBeenCalled();
    // Rejected before the user lookup / session lookup.
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it("rejects a sessionless token even after a password reset revoked all sessions", async () => {
    // Regression (#50): password reset deactivates user_sessions rows, but a
    // sessionless token has no row to deactivate. It must still be rejected.
    const token = jwt.sign({ id: 1, role: "user" }, JWT_SECRET);
    mockPoolQuery.mockResolvedValue({ rows: [{ is_active: false }] });
    mockFindById.mockResolvedValue({
      id: 1,
      isActive: true,
      isEmailVerified: true,
      role: "user",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("rejects a 2fa-pending temp token as an access token", async () => {
    // Regression (#52/#30): the short-lived 2FA temp token must only be usable
    // on /api/auth/login/2fa, never as a session token.
    const token = jwt.sign(
      { id: 1, userId: 1, type: "2fa-pending" },
      JWT_SECRET,
      { expiresIn: "5m" },
    );
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.message).toMatch(/invalid token type/i);
    expect(next).not.toHaveBeenCalled();
  });

  it("returns 401 when user is not found", async () => {
    const token = signToken({ id: 999 });
    mockFindById.mockResolvedValue(null);
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.message).toContain("no longer exists");
  });

  it("returns 403 when user is inactive", async () => {
    const token = signToken({ id: 1 });
    mockFindById.mockResolvedValue({ id: 1, isActive: false, role: "user" });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(403);
    expect(res.body.message).toContain("deactivated");
  });

  it("returns 401 when session is revoked (Redis cache hit)", async () => {
    const token = signToken({ id: 1, sessionId: "sess-123" });
    mockRedisGet.mockResolvedValue(JSON.stringify({ isActive: false }));
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.message).toContain("revoked");
  });

  it("returns 401 when session is revoked (DB fallback)", async () => {
    const token = signToken({ id: 1, sessionId: "sess-456" });
    mockRedisGet.mockResolvedValue(null);
    mockPoolQuery.mockResolvedValue({ rows: [{ is_active: false }] });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.message).toContain("revoked");
  });

  it("fails closed (returns 401) when the session row is missing after DB query", async () => {
    const token = signToken({ id: 1, sessionId: "sess-789" });
    mockRedisGet.mockResolvedValue(null);
    mockPoolQuery.mockResolvedValue({ rows: [] });
    mockFindById.mockResolvedValue({
      id: 1,
      isActive: true,
      isEmailVerified: true,
      role: "user",
      password: "x",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(res.statusCode).toBe(401);
    expect(res.body.message).toContain("expired");
  });

  it("fails closed (503) in production when the user_sessions table is missing (42P01)", async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      const token = signToken({ id: 1, sessionId: "sess-no-table" });
      mockRedisGet.mockResolvedValue(null);
      // Only the session check fails with 42P01; the later expiry lookup would
      // succeed. This ensures the test catches a regressed provisional pass.
      mockPoolQuery
        .mockRejectedValueOnce(
          Object.assign(new Error('relation "user_sessions" does not exist'), {
            code: "42P01",
          }),
        )
        .mockResolvedValue({
          rows: [{ created_at: new Date(), last_active: new Date() }],
        });
      mockFindById.mockResolvedValue({
        id: 1,
        isActive: true,
        isEmailVerified: true,
        role: "user",
        password: "x",
      });
      const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
      const res = makeRes();
      const next = jest.fn();

      await protect(req, res, next);

      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(503);
      expect(res.body.code).toBe("SERVICE_UNAVAILABLE");
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
    }
  });

  it.each(["session", "user"])(
    "returns retryable 503 for pool saturation during %s lookup",
    async (source) => {
      const token = signToken({ id: 1, sessionId: "sess-pool-busy" });
      const busy = Object.assign(
        new Error("Database busy. Please try again."),
        { code: "DATABASE_BUSY", statusCode: 503 },
      );
      mockRedisGet.mockResolvedValue(null);
      mockPoolQuery.mockResolvedValue({
        rows: [
          { is_active: true, created_at: new Date(), last_active: new Date() },
        ],
      });
      mockFindById.mockResolvedValue({ id: 1, isActive: true, role: "user" });
      if (source === "session") mockPoolQuery.mockRejectedValueOnce(busy);
      else mockFindById.mockRejectedValueOnce(busy);
      const res = makeRes(),
        next = jest.fn();
      await protect(
        makeReq({ headers: { authorization: `Bearer ${token}` } }),
        res,
        next,
      );
      expect(res.statusCode).toBe(503);
      expect(res.body.code).toBe("SERVICE_UNAVAILABLE");
      expect(next).not.toHaveBeenCalled();
    },
  );

  it("allows a provisional pass outside production when the user_sessions table is missing (42P01)", async () => {
    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "test";
    try {
      const token = signToken({ id: 1, sessionId: "sess-no-table-dev" });
      mockRedisGet.mockResolvedValue(null);
      mockPoolQuery
        .mockRejectedValueOnce(
          Object.assign(new Error('relation "user_sessions" does not exist'), {
            code: "42P01",
          }),
        )
        .mockResolvedValue({
          rows: [{ created_at: new Date(), last_active: new Date() }],
        });
      mockFindById.mockResolvedValue({
        id: 1,
        isActive: true,
        isEmailVerified: true,
        role: "user",
        password: "x",
      });
      const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
      const res = makeRes();
      const next = jest.fn();

      await protect(req, res, next);

      expect(next).toHaveBeenCalled();
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
    }
  });

  it("attaches user to req and calls next on valid token", async () => {
    const token = signToken({ id: 1 });
    mockFindById.mockResolvedValue({
      id: 1,
      name: "Test User",
      email: "test@example.com",
      isActive: true,
      isEmailVerified: true,
      role: "user",
      password: "hashed",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toBeDefined();
    expect(req.user.id).toBe(1);
    expect(req.user.password).toBeUndefined();
    expect(req.user.isAdmin).toBe(false);
  });

  it("exposes the request DB identity (RLS GUCs) to downstream handlers", async () => {
    const { getRequestIdentity } =
      await import("../../config/database-replicas.js");
    const token = signToken({ id: 7 });
    mockFindById.mockResolvedValue({
      id: 7,
      isActive: true,
      isEmailVerified: true,
      role: "user",
      password: "x",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    let seen = "unset";
    const next = jest.fn(() => {
      seen = getRequestIdentity();
    });

    await protect(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(seen).toEqual({ userId: "7", isAdmin: "false" });
    expect(getRequestIdentity()).toBeNull();
  });

  it("reads token from cookies when header is absent", async () => {
    const token = signToken({ id: 1 });
    mockFindById.mockResolvedValue({
      id: 1,
      isActive: true,
      isEmailVerified: true,
      role: "user",
      password: "x",
    });
    const req = makeReq({ cookies: { token } });
    const res = makeRes();
    const next = jest.fn();

    await protect(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user.id).toBe(1);
  });
});

describe("optionalAuth middleware", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearAuthCaches(); // Prevent cross-test cache pollution
    process.env.JWT_SECRET = JWT_SECRET;
    mockRedisGet.mockResolvedValue(null);
    mockPoolQuery.mockResolvedValue({ rows: [{ is_active: true }] });
  });

  it("calls next without user when no token is present", async () => {
    const req = makeReq();
    const res = makeRes();
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toBeUndefined();
  });

  it('sets req.authError = "token_expired" for expired tokens (SEC-03)', async () => {
    const token = signToken({ id: 1 }, { expiresIn: "-1s" });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.authError).toBe("token_expired");
    expect(req.user).toBeUndefined();
  });

  it('sets req.authError = "invalid_token" for tampered tokens (SEC-03)', async () => {
    const req = makeReq({
      headers: { authorization: "Bearer tampered.invalid.token" },
    });
    const res = makeRes();
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.authError).toBe("invalid_token");
  });

  it("never attaches a user for a sessionless token (missing_session)", async () => {
    // Regression (#50): optionalAuth must mirror protect() and treat a
    // sessionless token as anonymous, even on public routes.
    const token = jwt.sign({ id: 1, role: "user" }, JWT_SECRET);
    mockFindById.mockResolvedValue({
      id: 1,
      isActive: true,
      emailVerified: true,
      role: "user",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const next = jest.fn();

    await optionalAuth(req, makeRes(), next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toBeUndefined();
    expect(req.authError).toBe("missing_session");
    expect(mockFindById).not.toHaveBeenCalled();
  });

  it("attaches user on valid token", async () => {
    const token = signToken({ id: 1 });
    mockFindById.mockResolvedValue({
      id: 1,
      isActive: true,
      emailVerified: true,
      role: "user",
      password: "x",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const res = makeRes();
    const next = jest.fn();

    await optionalAuth(req, res, next);

    expect(next).toHaveBeenCalled();
    expect(req.user).toBeDefined();
    expect(req.user.id).toBe(1);
  });

  it("exposes the request DB identity on valid token, none when anonymous", async () => {
    const { getRequestIdentity } =
      await import("../../config/database-replicas.js");
    const token = signToken({ id: 3 });
    mockFindById.mockResolvedValue({
      id: 3,
      isActive: true,
      emailVerified: true,
      role: "user",
      password: "x",
    });
    const authedReq = makeReq({
      headers: { authorization: `Bearer ${token}` },
    });
    let seenAuthed = "unset";
    await optionalAuth(
      authedReq,
      makeRes(),
      jest.fn(() => {
        seenAuthed = getRequestIdentity();
      }),
    );
    expect(seenAuthed).toEqual({ userId: "3", isAdmin: "false" });

    const anonReq = makeReq();
    let seenAnon = "unset";
    await optionalAuth(
      anonReq,
      makeRes(),
      jest.fn(() => {
        seenAnon = getRequestIdentity();
      }),
    );
    expect(seenAnon).toBeNull();
  });
});

describe("admin middleware", () => {
  it("returns 403 when user is not admin", () => {
    const req = makeReq({ user: { isAdmin: false } });
    const res = makeRes();
    const next = jest.fn();

    admin(req, res, next);

    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("calls next when user is admin", () => {
    const req = makeReq({ user: { isAdmin: true } });
    const res = makeRes();
    const next = jest.fn();

    admin(req, res, next);

    expect(next).toHaveBeenCalled();
  });
});

describe("isUserAdminRequest (BE-06 fail-closed admin exemption)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearAuthCaches();
    process.env.JWT_SECRET = JWT_SECRET;
    mockRedisGet.mockResolvedValue(null);
    mockRedisSet.mockResolvedValue("OK");
    mockPoolQuery.mockResolvedValue({ rows: [{ is_active: true }] });
  });

  afterEach(() => {
    delete process.env.JWT_SECRET;
  });

  it("fails closed for an admin JWT when protect() has not hydrated current session/user state", () => {
    const token = signToken({
      id: 42,
      sessionId: "sess-cold-42",
      isAdmin: true,
      role: "admin",
      type: "session",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });

    expect(isUserAdminRequest(req)).toBe(false);
  });

  it("fails closed for a sessionless admin JWT even if user cache exists", async () => {
    await setCachedUser(42, {
      id: 42,
      isActive: true,
      isEmailVerified: true,
      isAdmin: true,
      role: "admin",
    });
    const sessionlessToken = jwt.sign(
      { id: 42, isAdmin: true, role: "admin", type: "session" },
      JWT_SECRET,
      { algorithm: "HS256" },
    );
    const req = makeReq({
      headers: { authorization: `Bearer ${sessionlessToken}` },
    });

    expect(isUserAdminRequest(req)).toBe(false);
  });

  it("grants early exemption only when both session and current admin user state are active, and revokes immediately", async () => {
    const token = signToken({
      id: 42,
      sessionId: "sess-admin-42",
      isAdmin: true,
      role: "admin",
      type: "session",
    });
    mockFindById.mockResolvedValue({
      id: 42,
      isActive: true,
      isEmailVerified: true,
      isAdmin: true,
      role: "admin",
      password: "x",
    });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });

    // Cold cache before protect(): fail closed
    expect(isUserAdminRequest(req)).toBe(false);

    // protect() verifies DB/Redis and hydrates current session + admin user
    await protect(
      makeReq({ headers: { authorization: `Bearer ${token}` } }),
      makeRes(),
      jest.fn(),
    );
    expect(isUserAdminRequest(req)).toBe(true);

    // Demoting or deactivating the cached user revokes the exemption immediately
    await setCachedUser(42, {
      id: 42,
      isActive: true,
      isEmailVerified: true,
      isAdmin: false,
      role: "user",
    });
    expect(isUserAdminRequest(req)).toBe(false);

    // Restore admin, then revoke session
    await setCachedUser(42, {
      id: 42,
      isActive: true,
      isEmailVerified: true,
      isAdmin: true,
      role: "admin",
    });
    expect(isUserAdminRequest(req)).toBe(true);

    await invalidateSessionCache("sess-admin-42");
    expect(isUserAdminRequest(req)).toBe(false);

    // Re-hydrate session, then invalidate user cache -> fails closed
    await setCachedSession("sess-admin-42", { isActive: true, userId: 42 });
    expect(isUserAdminRequest(req)).toBe(true);
    await invalidateUserCache(42);
    expect(isUserAdminRequest(req)).toBe(false);
  });

  it("reuses only request-scoped signature proof, not admin/session state", async () => {
    const token = signToken({
      id: 42,
      sessionId: "sess-proof",
      role: "admin",
      type: "session",
    });
    await setCachedSession("sess-proof", { isActive: true, userId: 42 });
    await setCachedUser(42, { id: 42, isActive: true, role: "admin" });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    const verify = jest.spyOn(jwt, "verify");
    try {
      expect(isUserAdminRequest(req)).toBe(true);
      expect(isUserAdminRequest(req)).toBe(true);
      expect(isUserAdminRequest(req)).toBe(true);
      expect(verify).toHaveBeenCalledTimes(1);
      await invalidateSessionCache("sess-proof");
      expect(isUserAdminRequest(req)).toBe(false);
      expect(verify).toHaveBeenCalledTimes(1);
      await setCachedSession("sess-proof", { isActive: true, userId: 42 });
      expect(isUserAdminRequest(req)).toBe(true);
      const otherReq = makeReq({
        headers: { authorization: `Bearer ${token}` },
      });
      expect(isUserAdminRequest(otherReq)).toBe(true);
      expect(verify).toHaveBeenCalledTimes(2);
      req.headers.authorization = "Bearer invalid-token";
      expect(isUserAdminRequest(req)).toBe(false);
      expect(verify).toHaveBeenCalledTimes(3);
    } finally {
      verify.mockRestore();
    }
  });

  it("re-verifies after the request proof's expiration or secret changes", async () => {
    const now = Math.floor(Date.now() / 1000);
    const clock = jest.spyOn(Date, "now").mockReturnValue(now * 1000);
    const token = jwt.sign(
      {
        id: 42,
        sessionId: "sess-proof-expiry",
        role: "admin",
        type: "session",
        exp: now + 2,
      },
      JWT_SECRET,
      { algorithm: "HS256" },
    );
    await setCachedSession("sess-proof-expiry", { isActive: true, userId: 42 });
    await setCachedUser(42, { id: 42, isActive: true, role: "admin" });
    const req = makeReq({ headers: { authorization: `Bearer ${token}` } });
    try {
      expect(isUserAdminRequest(req)).toBe(true);
      process.env.JWT_SECRET = JWT_SECRET + "-rotated";
      expect(isUserAdminRequest(req)).toBe(false);
      process.env.JWT_SECRET = JWT_SECRET;
      clock.mockReturnValue((now + 3) * 1000);
      expect(isUserAdminRequest(req)).toBe(false);
    } finally {
      clock.mockRestore();
    }
  });

  it("rejects deactivated req.user or non-session token types", async () => {
    expect(
      isUserAdminRequest(
        makeReq({ user: { id: 1, isAdmin: true, isActive: false } }),
      ),
    ).toBe(false);

    await setCachedSession("sess-2fa", { isActive: true, userId: 42 });
    await setCachedUser(42, { id: 42, isActive: true, role: "admin" });
    const resetToken = signToken({
      id: 42,
      sessionId: "sess-2fa",
      isAdmin: true,
      role: "admin",
      type: "2fa-pending",
    });
    expect(
      isUserAdminRequest(
        makeReq({ headers: { authorization: `Bearer ${resetToken}` } }),
      ),
    ).toBe(false);
    expect(authRateLimiter).toBeDefined();
  });
});

describe("bounded, owner-verified auth cache", () => {
  const store = new Map();
  let clock;
  let now;
  let userRow;
  let sessionExpiry;
  const userId = 42;
  const sessionId = "bounded-cache-session";
  const base = () => ({ id: userId, isActive: true, isEmailVerified: true, role: "user" });
  const request = async (middleware) => {
    const req = makeReq({ headers: { authorization: "Bearer " + signToken({ id: userId, sessionId }) } });
    const res = makeRes();
    const next = jest.fn();
    await middleware(req, res, next);
    return { req, res, next };
  };
  beforeEach(() => {
    jest.clearAllMocks();
    clearAuthCaches();
    store.clear();
    process.env.JWT_SECRET = JWT_SECRET;
    now = Date.now();
    sessionExpiry = now + 3_600_000;
    clock = jest.spyOn(Date, "now").mockImplementation(() => now);
    userRow = { ...base(), email: "fixture@example.invalid", name: "Fixture", password: "hash-only-fixture", resetPasswordToken: "reset-fixture", twoFactorSecret: "secret-fixture", isProUser: false };
    mockFindById.mockImplementation(async () => ({ ...userRow }));
    mockRedisGet.mockImplementation(async (key) => store.get(key) ?? null);
    mockRedisSet.mockImplementation(async (key, value) => {
      store.set(key, value);
      return "OK";
    });
    mockRedisEval.mockImplementation(async (script, _keyCount, key, value) => {
      if (script.includes('redis.call("SET"')) {
        store.set(key, value);
        return 1;
      }
      return store.delete(key) ? 1 : 0;
    });
    mockPoolQuery.mockImplementation(async (sql) => {
      if (sql.includes("SELECT id, is_active")) return { rows: now < sessionExpiry ? [{
        id: "primary-row-id", is_active: true, expires_at_ms: sessionExpiry,
        created_at: new Date(now - 1000), last_activity: new Date(now - 500),
      }] : [] };
      return { rows: [] };
    });
  });
  afterEach(() => {
    clock.mockRestore();
    delete process.env.JWT_SECRET;
    mockRedisEval.mockReset().mockResolvedValue(1);
    mockRedisGet.mockReset().mockResolvedValue(null);
    mockRedisSet.mockReset().mockResolvedValue("OK");
    mockFindById.mockReset();
    mockPoolQuery.mockReset();
    clearAuthCaches();
  });

  it("fills once across protect, optional and image requests; retains profile and entitlement fields but strips credentials", async () => {
    for (const middleware of [protect, optionalAuth, requireImageAuth, protect]) {
      const { req, next } = await request(middleware);
      expect(next).toHaveBeenCalledTimes(1);
      expect(req.user).toMatchObject({ id: userId, email: userRow.email, name: userRow.name, isProUser: false });
      expect(req.user).not.toHaveProperty("password");
      expect(req.user).not.toHaveProperty("resetPasswordToken");
      expect(req.user).not.toHaveProperty("twoFactorSecret");
    }
    expect(mockFindById).toHaveBeenCalledTimes(1);
    const writes = mockRedisSet.mock.calls.filter(([key]) => key === "user:cache:v2:42");
    expect(writes).toHaveLength(1);
    const cached = JSON.parse(writes[0][1]);
    expect(cached.expiresAt).toBe(now + 60_000);
    expect(cached.user).not.toHaveProperty("password");
    expect(cached.user).not.toHaveProperty("resetPasswordToken");
    expect(cached.user).not.toHaveProperty("twoFactorSecret");
    const activity = mockPoolQuery.mock.calls.filter(([sql]) => sql.includes("UPDATE user_sessions SET last_active"));
    expect(activity).toHaveLength(1);
    expect(activity[0][0]).toContain("last_activity = NOW()");
    expect(activity[0][0]).toContain("WHERE id = $1 AND user_id = $2");
    expect(activity[0][1]).toEqual(["primary-row-id", userId]);
  });

  it("does not extend a user snapshot when Redis hydrates L1, and re-reads changed entitlement when its original expiry passes", async () => {
    expect((await request(protect)).req.user.isProUser).toBe(false);
    const original = JSON.parse(store.get("user:cache:v2:42"));
    userRow.isProUser = true;
    now += 59_000;
    clearAuthCaches();
    expect((await request(protect)).req.user.isProUser).toBe(false);
    expect(mockFindById).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.get("user:cache:v2:42")).expiresAt).toBe(original.expiresAt);
    now += 1001;
    expect((await request(protect)).req.user.isProUser).toBe(true);
    expect(mockFindById).toHaveBeenCalledTimes(2);
  });

  it("never allows a session cache hit to extend the actual DB expiry, including image and optional paths", async () => {
    sessionExpiry = now + 1500;
    expect((await request(protect)).next).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.get("session:" + sessionId)).validUntil).toBe(sessionExpiry);
    now += 1501;
    const guarded = await request(protect);
    expect(guarded.res.statusCode).toBe(401);
    expect(guarded.req.authVerified).not.toBe(true);
    expect((await request(requireImageAuth)).res.statusCode).toBe(401);
    const optional = await request(optionalAuth);
    expect(optional.req.user).toBeUndefined();
    expect(optional.req.authError).toBe("session_revoked");
  });

  it("uses the latest activity from either migrated or legacy column", () => {
    expect(isSessionExpired({
      created_at: new Date(now - 100_000),
      last_activity: new Date(now - 10_000),
      last_active: new Date(now - 100),
    }, 1000, 1_000_000, now)).toEqual({ expired: false });
  });
});
