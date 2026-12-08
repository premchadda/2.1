import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import jwt from "jsonwebtoken";
import { randomBytes } from "node:crypto";

// Regression tests for:
//   #30  Google OAuth login must honour the account 2FA (TOTP) gate.
//   #52  A verified TOTP code / 2FA temp token must be single-use at login.
//
// auth.controller.js is a god node with many imports; everything with a side
// effect is mocked so the handlers can be exercised directly.

process.env.JWT_SECRET = "test-jwt-secret";
process.env.JWT_2FA_SECRET = "test-2fa-secret";
process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
process.env.GOOGLE_CLIENT_ID = "test-google-client-id";
const nativeClientKey = randomBytes(32).toString("hex");
process.env.TRSTPREP_NATIVE_AUTH_CLIENT_KEY = nativeClientKey;
const nativeAuthHeaders = {
  "x-auth-mode": "bearer",
  "x-auth-client-key": nativeClientKey,
};

// ── mutable mock state ───────────────────────────────────────────────────────
const mockPoolQuery = jest.fn();
const mockClientQuery = jest.fn();
const mockDbFindOne = jest.fn();
const mockDbFindById = jest.fn();
const mockCaptureSession = jest.fn();
const mockGenerateToken = jest.fn((_id, _role, options = {}) =>
  options?.secret ? "refresh-token" : "access-token",
);
const mockSetAuthCookies = jest.fn();
const mockSetSessionRefreshHash = jest.fn();
const mockInvalidateSessionCache = jest.fn();
const mockInvalidateUserCache = jest.fn();
const mockConsumeTwoFactorProof = jest.fn();
const mockRecordLoginAttempt = jest.fn();
const mockClearLoginAttempts = jest.fn();
const mockVerifyIdToken = jest.fn();
const mockGetRuntimeSecuritySettings = jest.fn();
const mockPublish = jest.fn();

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  runWithRequestIdentity: (_identity, fn) => fn(),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: (...args) => mockPoolQuery(...args),
      connect: jest.fn().mockResolvedValue({
        query: (...args) => mockClientQuery(...args),
        release: jest.fn(),
      }),
    },
    dbHelpers: {
      findOne: (...args) => mockDbFindOne(...args),
      findById: (...args) => mockDbFindById(...args),
      insertOne: jest.fn(),
      updateById: jest.fn(),
      pool: { query: (...args) => mockPoolQuery(...args) },
    },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  ROLES: { USER: "user", ADMIN: "admin" },
  SESSION_IDLE_TIMEOUT_MS: 60 * 60 * 1000,
  ADMIN_IDLE_TIMEOUT_MS: 30 * 60 * 1000,
  SESSION_ABSOLUTE_TIMEOUT_MS: 30 * 24 * 60 * 60 * 1000,
  isSessionExpired: () => ({ expired: false }),
  invalidateSessionCache: (...args) => mockInvalidateSessionCache(...args),
  invalidateUserCache: (...args) => mockInvalidateUserCache(...args),
}));

jest.unstable_mockModule("../middleware/lockout.middleware.js", () => ({
  checkAccountLockout: async () => ({ locked: false }),
  recordLoginAttempt: (...args) => mockRecordLoginAttempt(...args),
  clearLoginAttempts: (...args) => mockClearLoginAttempts(...args),
}));

jest.unstable_mockModule("../middleware/audit.middleware.js", () => ({
  logAuditEvent: jest.fn(),
  AUDIT_ACTIONS: { LOGIN: "login", LOGIN_FAILED: "login_failed" },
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
  messageBroker: { publish: (...args) => mockPublish(...args) },
}));

jest.unstable_mockModule(
  "../infrastructure/websocket/websocketManager.js",
  () => ({ getIO: () => null }),
);

jest.unstable_mockModule("../shared/utils/clientIp.js", () => ({
  getClientIp: () => "127.0.0.1",
}));

jest.unstable_mockModule("../services/SessionCaptureService.js", () => ({
  captureSession: (...args) => mockCaptureSession(...args),
  invalidateSession: jest.fn(),
  setSessionRefreshHash: (...args) => mockSetSessionRefreshHash(...args),
  getSessionForRefresh: async () => ({ is_active: true }),
  verifyRefreshTokenForSession: () => ({ ok: true }),
  rotateSessionRefreshHash: jest.fn(),
}));

jest.unstable_mockModule("../modules/auth/auth.service.js", () => ({
  generateToken: (...args) => mockGenerateToken(...args),
  clearAuthCookies: jest.fn(),
  validatePasswordStrength: () => ({ isValid: true, errors: [] }),
  setAuthCookies: (...args) => mockSetAuthCookies(...args),
}));

jest.unstable_mockModule("../services/SettingsService.js", () => ({
  isFeatureEnabled: async () => true,
  getFullSettings: async () => ({}),
  getRuntimeSecuritySettings: (...args) =>
    mockGetRuntimeSecuritySettings(...args),
}));

jest.unstable_mockModule("../infrastructure/email/emailService.js", () => ({
  sendVerificationEmail: jest.fn(),
}));

jest.unstable_mockModule("../services/auth/twoFactorReplay.js", () => ({
  consumeTwoFactorProof: (...args) => mockConsumeTwoFactorProof(...args),
}));

jest.unstable_mockModule("google-auth-library", () => ({
  OAuth2Client: class {
    verifyIdToken(...args) {
      return mockVerifyIdToken(...args);
    }
  },
}));

const { authController } = await import("../modules/auth/auth.controller.js");
const { twoFactorService } =
  await import("../modules/auth/twoFactor.service.js");

// ── helpers ─────────────────────────────────────────────────────────────────
const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    cookies: [],
    locals: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.body = data;
      return this;
    },
    cookie(name, value) {
      this.cookies.push({ name, value });
      return this;
    },
    clearCookie() {
      return this;
    },
  };
  return res;
};

const makeReq = (body = {}) => ({
  body,
  headers: { "user-agent": "jest" },
  ip: "127.0.0.1",
  socket: { remoteAddress: "127.0.0.1" },
});

const existingUser = {
  id: 7,
  _id: 7,
  email: "user@example.com",
  name: "Test User",
  role: "user",
  isActive: true,
  isEmailVerified: true,
  isProUser: false,
  session_limit: 1,
  password: "hashed",
};

beforeEach(() => {
  jest.clearAllMocks();
  mockPoolQuery.mockResolvedValue({ rows: [] });
  mockClientQuery.mockResolvedValue({ rows: [] });
  mockDbFindOne.mockResolvedValue(existingUser);
  mockDbFindById.mockResolvedValue(existingUser);
  mockCaptureSession.mockResolvedValue("sess-test-1");
  mockGetRuntimeSecuritySettings.mockResolvedValue({ twoFactorAuth: true });
  mockPublish.mockResolvedValue();
  mockRecordLoginAttempt.mockResolvedValue();
  mockClearLoginAttempts.mockResolvedValue();
});

// ── #30: Google OAuth 2FA gate ───────────────────────────────────────────────
describe("Google OAuth login (#30)", () => {
  const runGoogleLogin = async (
    body = { credential: "google-id-token" },
    headers = {},
  ) => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({
        email: "user@example.com",
        email_verified: true,
        name: "Test User",
        picture: "",
      }),
    });
    const req = makeReq(body);
    Object.assign(req.headers, headers);
    const res = makeRes();
    const next = jest.fn();
    await authController.googleLogin(req, res, next);
    return { req, res, next };
  };

  it("returns only a 2fa-pending temp token when the account has TOTP enabled", async () => {
    mockPoolQuery.mockImplementation(async (sql) =>
      /FROM two_factor_secrets/i.test(String(sql))
        ? { rows: [{ enabled: true }] }
        : { rows: [] },
    );

    const { res } = await runGoogleLogin();

    expect(res.statusCode).toBe(200);
    expect(res.body.requires2FA).toBe(true);
    const decoded = jwt.verify(
      res.body.data.tempToken,
      process.env.JWT_2FA_SECRET,
    );
    expect(decoded.type).toBe("2fa-pending");
    expect(decoded.userId).toBe(7);
    // No full session may be issued before the second factor is verified.
    expect(mockCaptureSession).not.toHaveBeenCalled();
    expect(mockGenerateToken).not.toHaveBeenCalled();
    expect(mockSetAuthCookies).not.toHaveBeenCalled();
  });

  it("issues a full session when the account has no 2FA", async () => {
    mockPoolQuery.mockResolvedValue({ rows: [] });

    const { res } = await runGoogleLogin();

    expect(res.statusCode).toBe(200);
    expect(res.body.requires2FA).toBeUndefined();
    expect(res.body.success).toBe(true);
    expect(mockCaptureSession).toHaveBeenCalled();
    expect(mockGenerateToken).toHaveBeenCalled();
    expect(mockSetAuthCookies).toHaveBeenCalled();
  });

  it("returns cookies and CSRF, not session credentials, to browsers", async () => {
    const { res } = await runGoogleLogin(undefined, {
      ...nativeAuthHeaders,
      "sec-fetch-mode": "cors",
      "x-client-app": "student-web",
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({
      csrfToken: "csrf-token",
      sessionId: "sess-test-1",
    });
    expect(res.body.data).not.toHaveProperty("token");
    expect(res.body.data).not.toHaveProperty("refreshToken");
    expect(mockSetAuthCookies).toHaveBeenCalledWith(
      res,
      expect.objectContaining({
        token: "access-token",
        refreshToken: "refresh-token",
      }),
    );
  });

  it("keeps JSON credentials for explicitly opted-in non-browser API clients", async () => {
    const { res } = await runGoogleLogin(undefined, nativeAuthHeaders);
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toMatchObject({
      token: "access-token",
      refreshToken: "refresh-token",
      csrfToken: "csrf-token",
    });
  });

  it("fails closed (no session) when the 2FA lookup errors", async () => {
    mockPoolQuery.mockRejectedValue(new Error("db unavailable"));

    const { res } = await runGoogleLogin();

    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe("TWOFA_CHECK_UNAVAILABLE");
    expect(mockCaptureSession).not.toHaveBeenCalled();
    expect(mockGenerateToken).not.toHaveBeenCalled();
    expect(mockSetAuthCookies).not.toHaveBeenCalled();
  });
});

// ── #50: sessionless tokens must never survive a password reset ─────────────
describe("Refresh token session binding (#50)", () => {
  it.each([true, false])(
    "rotates the session for cookie and bearer transport (%s)",
    async (browser) => {
      const refreshToken = jwt.sign(
        {
          id: 7,
          role: "user",
          sessionId: "sess-test-1",
          refreshTokenVersion: 0,
        },
        process.env.JWT_REFRESH_SECRET,
        { expiresIn: "30d" },
      );
      const req = browser
        ? {
            ...makeReq(),
            headers: { origin: "https://fixture.test" },
            cookies: { refreshToken },
          }
        : {
            ...makeReq({ refreshToken }),
            headers: nativeAuthHeaders,
          };
      const res = makeRes();
      const next = jest.fn();
      await authController.refreshToken(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(200);
      expect(res.body.data.csrfToken).toBe("csrf-token");
      if (browser) {
        expect(res.body.data).not.toHaveProperty("token");
        expect(res.body.data).not.toHaveProperty("refreshToken");
      } else {
        expect(res.body.data).toMatchObject({
          token: "access-token",
          refreshToken: "refresh-token",
        });
      }
      expect(mockSetAuthCookies).toHaveBeenCalled();
    },
  );

  it("rejects a refresh request without a credential", async () => {
    const res = makeRes();
    const next = jest.fn();
    await authController.refreshToken(makeReq(), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
    expect(mockDbFindById).not.toHaveBeenCalled();
    expect(mockGenerateToken).not.toHaveBeenCalled();
  });

  it("rejects a sessionless refresh token before any user/session lookup", async () => {
    const refreshToken = jwt.sign(
      { id: 7, role: "user", refreshTokenVersion: 0 },
      process.env.JWT_REFRESH_SECRET,
      { expiresIn: "30d" },
    );
    const req = {
      body: { refreshToken },
      cookies: {},
      headers: nativeAuthHeaders,
    };
    const res = makeRes();

    await authController.refreshToken(req, res, jest.fn());

    expect(res.statusCode).toBe(401);
    expect(mockPoolQuery).not.toHaveBeenCalled();
    expect(mockCaptureSession).not.toHaveBeenCalled();
    expect(mockGenerateToken).not.toHaveBeenCalled();
    expect(mockSetAuthCookies).not.toHaveBeenCalled();
  });
});

// ── #52: TOTP / temp-token single use at login ───────────────────────────────
describe("2FA login verification replay (#52)", () => {
  const TOTP_SECRET = "JBSWY3DPEHPK3PXP";
  const usedTempTokens = new Set();
  const usedProofs = new Set();

  const signTempToken = () =>
    jwt.sign(
      { userId: 7, role: "user", type: "2fa-pending", rememberMe: false },
      process.env.JWT_2FA_SECRET,
      { expiresIn: "5m" },
    );

  const runLogin2FA = async (tempToken, token) => {
    const req = makeReq({ tempToken, token });
    const res = makeRes();
    const next = jest.fn();
    await authController.login2FA(req, res, next);
    return { res, next };
  };

  beforeEach(() => {
    usedTempTokens.clear();
    usedProofs.clear();
    mockConsumeTwoFactorProof.mockImplementation(
      async (userId, tempToken, proof) => {
        const tempKey = `${userId}|${tempToken}`;
        const proofKey = `${userId}|${proof}`;
        if (usedTempTokens.has(tempKey) || usedProofs.has(proofKey)) {
          return false;
        }
        usedTempTokens.add(tempKey);
        usedProofs.add(proofKey);
        return true;
      },
    );
    mockPoolQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (/FROM two_factor_secrets/i.test(s)) {
        return {
          rows: [{ secret: TOTP_SECRET, backup_codes: [], enabled: true }],
        };
      }
      return { rows: [] };
    });
  });

  it("accepts the first verification and rejects replaying the same code with the same temp token", async () => {
    const tempToken = signTempToken();
    const code = twoFactorService.generateOTP(TOTP_SECRET);

    const first = await runLogin2FA(tempToken, code);
    expect(first.res.statusCode).toBe(200);
    expect(first.res.body.success).toBe(true);
    expect(first.res.body.data).not.toHaveProperty("token");
    expect(first.res.body.data).not.toHaveProperty("refreshToken");
    expect(first.res.body.data.csrfToken).toBe("csrf-token");
    expect(mockConsumeTwoFactorProof).toHaveBeenCalledTimes(1);

    const replay = await runLogin2FA(tempToken, code);
    expect(replay.res.statusCode).toBe(401);
    expect(replay.res.body.message).toMatch(/already used/i);
    expect(mockConsumeTwoFactorProof).toHaveBeenCalledTimes(2);
  });

  it("rejects replaying the same TOTP code with a freshly issued temp token", async () => {
    const code = twoFactorService.generateOTP(TOTP_SECRET);
    const first = await runLogin2FA(signTempToken(), code);
    expect(first.res.statusCode).toBe(200);

    const replay = await runLogin2FA(signTempToken(), code);
    expect(replay.res.statusCode).toBe(401);
    expect(replay.res.body.message).toMatch(/already used/i);
  });
});
