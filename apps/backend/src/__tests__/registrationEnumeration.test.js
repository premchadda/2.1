import { jest, describe, it, expect, beforeEach } from "@jest/globals";

// Regression coverage for #73: registration must not reveal whether an email
// address already has an account. Every outcome returns the same generic 202.

process.env.JWT_SECRET = "test-jwt-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";

const mockDbFindOne = jest.fn();
const mockDbInsertOne = jest.fn();
const mockIsFeatureEnabled = jest.fn(async () => false);

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  runWithRequestIdentity: (_identity, fn) => fn(),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: jest.fn(), connect: jest.fn() },
    dbHelpers: {
      findOne: (...args) => mockDbFindOne(...args),
      insertOne: (...args) => mockDbInsertOne(...args),
      findById: jest.fn(),
      updateById: jest.fn(),
    },
  }),
);

jest.unstable_mockModule("bcrypt", () => ({
  default: {
    genSalt: async () => "test-salt",
    hash: async () => "hashed-password",
    compare: async () => true,
  },
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  ROLES: { USER: "user", ADMIN: "admin" },
  SESSION_IDLE_TIMEOUT_MS: 60 * 60 * 1000,
  ADMIN_IDLE_TIMEOUT_MS: 30 * 60 * 1000,
  SESSION_ABSOLUTE_TIMEOUT_MS: 30 * 24 * 60 * 60 * 1000,
  isSessionExpired: () => ({ expired: false }),
  invalidateSessionCache: jest.fn(),
  invalidateUserCache: jest.fn(),
}));

jest.unstable_mockModule("../middleware/lockout.middleware.js", () => ({
  checkAccountLockout: async () => ({ locked: false }),
  recordLoginAttempt: jest.fn(),
  clearLoginAttempts: jest.fn(),
}));

jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  logAuditEvent: jest.fn(),
  AUDIT_ACTIONS: {},
}));

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  invalidateResponseCache: jest.fn(),
}));

jest.unstable_mockModule("../middleware/csrf.middleware.js", () => ({
  generateCsrfToken: () => "csrf-token",
  storeCsrfToken: jest.fn(),
  setCsrfCookie: jest.fn(),
  deleteCsrfToken: jest.fn(),
}));

jest.unstable_mockModule("../infrastructure/events/messageBroker.js", () => ({
  messageBroker: { publish: jest.fn() },
}));

jest.unstable_mockModule(
  "../infrastructure/websocket/websocketManager.js",
  () => ({ getIO: () => null }),
);

jest.unstable_mockModule("../shared/utils/clientIp.js", () => ({
  getClientIp: () => "127.0.0.1",
}));

jest.unstable_mockModule("../services/SessionCaptureService.js", () => ({
  captureSession: jest.fn(),
  invalidateSession: jest.fn(),
  setSessionRefreshHash: jest.fn(),
  getSessionForRefresh: jest.fn(),
  verifyRefreshTokenForSession: jest.fn(),
  rotateSessionRefreshHash: jest.fn(),
}));

jest.unstable_mockModule("../modules/auth/auth.service.js", () => ({
  generateToken: jest.fn(),
  clearAuthCookies: jest.fn(),
  validatePasswordStrength: () => ({ isValid: true, errors: [] }),
  setAuthCookies: jest.fn(),
}));

jest.unstable_mockModule("../services/SettingsService.js", () => ({
  isFeatureEnabled: (...args) => mockIsFeatureEnabled(...args),
  getFullSettings: async () => ({}),
  getRuntimeSecuritySettings: async () => ({
    passwordMinLength: 8,
    passwordComplexity: false,
  }),
}));

jest.unstable_mockModule("../infrastructure/email/emailService.js", () => ({
  sendVerificationEmail: jest.fn(),
}));

jest.unstable_mockModule("../services/auth/twoFactorReplay.js", () => ({
  consumeTwoFactorProof: jest.fn(),
}));

jest.unstable_mockModule("google-auth-library", () => ({
  OAuth2Client: class {},
}));

const { authController } = await import("../modules/auth/auth.controller.js");

const makeRes = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(data) {
    this.body = data;
    return this;
  },
  cookie() {
    return this;
  },
  clearCookie() {
    return this;
  },
});

const register = async (email) => {
  const req = {
    body: { name: "Test User", email, password: "Str0ng!Passw0rd" },
    headers: {},
    ip: "127.0.0.1",
    socket: { remoteAddress: "127.0.0.1" },
  };
  const res = makeRes();
  const next = jest.fn();
  await authController.register(req, res, next);
  return { req, res, next };
};

const GENERIC_BODY = {
  success: true,
  message: "If verification is needed, check your email. Otherwise, sign in.",
  data: { registrationAccepted: true },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockIsFeatureEnabled.mockResolvedValue(false);
});

describe("registration email enumeration (#73)", () => {
  it("returns the same generic 202 for an existing email as for a new one", async () => {
    mockDbFindOne.mockResolvedValueOnce({ id: 7, email: "taken@example.com" });
    const existing = await register("taken@example.com");
    expect(existing.res.statusCode).toBe(202);
    expect(existing.res.body).toEqual(GENERIC_BODY);
    expect(mockDbInsertOne).not.toHaveBeenCalled();

    mockDbFindOne.mockResolvedValueOnce(null);
    mockDbInsertOne.mockResolvedValueOnce({
      id: 8,
      email: "new@example.com",
      name: "Test User",
    });
    const fresh = await register("new@example.com");
    expect(fresh.res.statusCode).toBe(202);
    expect(fresh.res.body).toEqual(existing.res.body);
  });

  it("never returns a 409 or an 'already exists' message", async () => {
    mockDbFindOne.mockResolvedValueOnce({ id: 7, email: "taken@example.com" });
    const { res } = await register("taken@example.com");
    expect(res.statusCode).not.toBe(409);
    expect(JSON.stringify(res.body)).not.toMatch(/already exists/i);
  });

  it("returns the same generic response on a unique-violation race", async () => {
    mockDbFindOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 7, email: "race@example.com" });
    mockDbInsertOne.mockRejectedValueOnce(
      Object.assign(new Error("duplicate key"), { code: "23505" }),
    );
    const { res } = await register("race@example.com");
    expect(res.statusCode).toBe(202);
    expect(res.body).toEqual(GENERIC_BODY);
  });
});
