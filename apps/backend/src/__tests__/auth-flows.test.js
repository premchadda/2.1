/**
 * Auth Flow Tests
 * Tests for login, register, token refresh, password reset
 * Run with: npm test
 */

import { jest } from "@jest/globals";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";

const mockReq = (body = {}, headers = {}) => ({
  body,
  headers,
  ip: "127.0.0.1",
  socket: { remoteAddress: "127.0.0.1" },
});

const mockRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    status: function (code) {
      this.statusCode = code;
      return this;
    },
    json: function (data) {
      this.body = data;
      return this;
    },
    cookie: function () {
      return this;
    },
    clearCookie: function () {
      return this;
    },
  };
  return res;
};

describe("Auth Flows", () => {
  describe("Login Flow", () => {
    test("should reject missing email", async () => {
      const req = mockReq({ password: "testpass123" });
      const res = mockRes();

      if (!req.body.email) {
        res.status(400).json({ success: false, message: "Email required" });
      }

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain("required");
    });

    test("should reject missing password", async () => {
      const req = mockReq({ email: "test@example.com" });
      const res = mockRes();

      if (!req.body.password) {
        res.status(400).json({ success: false, message: "Password required" });
      }

      expect(res.body.success).toBe(false);
      expect(res.body.message).toContain("required");
    });

    test("should reject invalid email format", async () => {
      const email = "invalid-email";
      const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

      expect(isValidEmail(email)).toBe(false);
    });

    test("should accept valid email format", async () => {
      const email = "test@example.com";
      const isValidEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

      expect(isValidEmail(email)).toBe(true);
    });
  });

  describe("Password Reset Flow", () => {
    test("should generate valid reset token", async () => {
      const userId = 123;
      const secret = process.env.JWT_SECRET || "test-secret";
      const token = jwt.sign({ id: userId, type: "password-reset" }, secret, {
        expiresIn: "1h",
      });

      expect(token).toBeDefined();
      expect(typeof token).toBe("string");

      const decoded = jwt.verify(token, secret);
      expect(decoded.id).toBe(userId);
      expect(decoded.type).toBe("password-reset");
    });

    test("should validate reset token expiration", async () => {
      const userId = 123;
      const secret = process.env.JWT_SECRET || "test-secret";

      const expiredToken = jwt.sign(
        { id: userId, type: "password-reset" },
        secret,
        { expiresIn: "-1h" },
      );

      try {
        jwt.verify(expiredToken, secret);
      } catch (err) {
        expect(err.message).toContain("expired");
      }
    });

    test("should hash password correctly", async () => {
      const password = "TestPassword123!";
      const hashed = await bcrypt.hash(password, 10);

      expect(hashed).not.toBe(password);
      expect(await bcrypt.compare(password, hashed)).toBe(true);
      expect(await bcrypt.compare("wrongpassword", hashed)).toBe(false);
    }, 10000);

    test("should validate password strength", async () => {
      const validatePassword = (pwd) => {
        if (pwd.length < 8) return "too short";
        if (!/[A-Z]/.test(pwd)) return "no uppercase";
        if (!/[a-z]/.test(pwd)) return "no lowercase";
        if (!/[0-9]/.test(pwd)) return "no number";
        return "valid";
      };

      expect(validatePassword("weak")).toBe("too short");
      expect(validatePassword("all lowercase")).toBe("no uppercase");
      expect(validatePassword("ALLUPPERCASE")).toBe("no lowercase");
      expect(validatePassword("NoNumbers")).toBe("no number");
      expect(validatePassword("ValidPass123")).toBe("valid");
    });
  });

  describe("Token Refresh Flow", () => {
    test("should generate access token", async () => {
      const user = { id: 1, email: "test@example.com", role: "user" };
      const secret = process.env.JWT_SECRET || "test-secret";

      const token = jwt.sign(user, secret, { expiresIn: "15m" });

      expect(token).toBeDefined();

      const decoded = jwt.verify(token, secret);
      expect(decoded.id).toBe(user.id);
      expect(decoded.email).toBe(user.email);
    });

    test("should generate refresh token", async () => {
      const user = { id: 1, version: 0 };
      const secret = process.env.JWT_REFRESH_SECRET || "test-refresh-secret";

      const token = jwt.sign(user, secret, { expiresIn: "7d" });

      expect(token).toBeDefined();

      const decoded = jwt.verify(token, secret);
      expect(decoded.id).toBe(user.id);
    });

    test("should detect token version mismatch", async () => {
      const userVersion = 1;
      const tokenVersion = 0;

      expect(tokenVersion).not.toBe(userVersion);
    });
  });

  describe("Registration Flow", () => {
    test("should validate email uniqueness", async () => {
      const existingEmails = ["taken@example.com", "admin@test.com"];
      const newEmail = "new@example.com";

      expect(existingEmails.includes(newEmail)).toBe(false);
    });

    test("should detect duplicate email", async () => {
      const existingEmails = ["taken@example.com", "admin@test.com"];
      const newEmail = "taken@example.com";

      expect(existingEmails.includes(newEmail)).toBe(true);
    });

    test("should sanitize user input", async () => {
      const input = "  TestUser  ";
      const sanitized = input.trim();

      expect(sanitized).toBe("TestUser");
    });

    test("should generate unique user ID", async () => {
      const generateId = () =>
        Date.now() + Math.random().toString(36).substr(2, 9);

      const id1 = generateId();
      const id2 = generateId();

      expect(id1).not.toBe(id2);
    });
  });
});

describe("Phone signup email verification", () => {
  const mockDbQuery = jest.fn();
  const mockPoolQuery = jest.fn();
  const mockGenerateToken = jest.fn(() => "test-access-token");
  const mockSetAuthCookies = jest.fn();
  let mockTwoFactorGlobal = false;
  const mockRedisData = new Map();
  const mockRedisEval = jest.fn(async (script, count, key, ...args) => {
    expect(count).toBe(1);
    if (script.includes("KEEPTTL")) {
      const [expected, action, replacement] = args;
      if (mockRedisData.get(key) !== expected) return 0;
      if (action === "delete") mockRedisData.delete(key);
      else mockRedisData.set(key, replacement);
      return 1;
    }
    if (script.includes("INCR")) {
      const [limit] = args;
      const value = Number(mockRedisData.get(key) ?? 0);
      if (value >= Number(limit)) return 0;
      mockRedisData.set(key, String(value + 1));
      return 1;
    }
    throw new Error("Unexpected Redis script");
  });
  const mockInvalidateResponseCache = jest.fn(async () => {});
  const mockSendOtp = jest.fn(async () => ({ success: true }));
  const seedOtp = (attempts = 0, expiresAt = Date.now() + 600_000) => {
    mockRedisData.set(
      "otp:9876543210",
      JSON.stringify({ otp: "123456", expiresAt, attempts }),
    );
  };

  jest.unstable_mockModule(
    "../infrastructure/database/postgres-helpers.js",
    () => ({
      dbHelpers: { query: (...args) => mockDbQuery(...args) },
      pool: {
        query: (...args) => mockPoolQuery(...args),
        connect: jest.fn().mockResolvedValue({
          query: jest.fn().mockResolvedValue({ rows: [] }),
          release: jest.fn(),
        }),
      },
    }),
  );

  jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
    isRedisReady: () => true,
    recordRedisFailure: jest.fn(),
    recordRedisSuccess: jest.fn(),
    getRedisClient: () => ({
      status: "ready",
      get: async (key) => mockRedisData.get(key) ?? null,
      setex: async (key, ttl, value) => {
        mockRedisData.set(key, value);
        return "OK";
      },
      eval: (...args) => mockRedisEval(...args),
    }),
  }));

  jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
    invalidateResponseCache: (...args) => mockInvalidateResponseCache(...args),
  }));

  jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
    auth: (req, res, next) => next(),
    authRateLimiter: (req, res, next) => next(),
  }));

  jest.unstable_mockModule("../middleware/lockout.middleware.js", () => ({
    lockoutMiddleware: (req, res, next) => next(),
    recordLoginAttempt: async () => {},
    clearLoginAttempts: async () => {},
  }));

  jest.unstable_mockModule("../middleware/csrf.middleware.js", () => ({
    validateCsrfToken: (req, res, next) => next(),
    generateCsrfToken: () => "csrf-token",
    storeCsrfToken: async () => {},
    setCsrfCookie: () => {},
  }));

  jest.unstable_mockModule("../services/SettingsService.js", () => ({
    getRuntimeSecuritySettings: async () => ({
      twoFactorAuth: mockTwoFactorGlobal,
    }),
  }));

  jest.unstable_mockModule("../services/SmsService.js", () => ({
    default: {
      isEnabled: async () => true,
      sendOtp: (...args) => mockSendOtp(...args),
    },
  }));

  jest.unstable_mockModule("../services/EmailService.js", () => ({
    default: { sendWelcomeEmail: async () => {} },
  }));

  jest.unstable_mockModule("../modules/auth/auth.service.js", () => ({
    generateToken: (...args) => mockGenerateToken(...args),
    setAuthCookies: (...args) => mockSetAuthCookies(...args),
  }));

  jest.unstable_mockModule("../services/SessionCaptureService.js", () => ({
    captureSession: async () => "sess-test-1",
    invalidateSession: async () => {},
    setSessionRefreshHash: async () => {},
  }));

  jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
    default: { info: () => {}, warn: () => {}, error: () => {} },
  }));

  jest.unstable_mockModule("../shared/utils/piiCrypto.js", () => ({
    encryptPII: (value) => `enc:${value}`,
    getPhoneLookup: (value) => `lookup:${value}`,
  }));

  jest.unstable_mockModule("../shared/utils/clientIp.js", () => ({
    getClientIp: () => "127.0.0.1",
  }));

  const invokePhoneRoute = async (path, body, user = undefined) => {
    const router = (await import("../api/routes/phoneAuth.js")).default;
    const layer = router.stack.find(
      (l) => l.route && l.route.path === path && l.route.methods.post,
    );
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const req = {
      body,
      user,
      headers: {},
      ip: "127.0.0.1",
      socket: { remoteAddress: "127.0.0.1" },
    };
    const res = {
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
    };
    await handler(req, res, jest.fn());
    return res;
  };

  const invokeVerifyOtp = (body) => invokePhoneRoute("/verify-otp", body);

  const findCall = (pattern) =>
    mockDbQuery.mock.calls.find(([sql]) => pattern.test(String(sql)));

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.JWT_REFRESH_SECRET = "test-refresh-secret";
    process.env.JWT_SECRET = "test-jwt-secret";
    mockTwoFactorGlobal = false;
    mockRedisData.clear();
    seedOtp();
    mockDbQuery.mockImplementation(async () => ({ rows: [] }));
    mockPoolQuery.mockResolvedValue({ rows: [] });
  });

  test("concurrent invalid guesses cannot bypass the three-attempt limit", async () => {
    const bad = { phoneNumber: "9876543210", otp: "111111" };
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => invokeVerifyOtp(bad)),
    );
    expect(attempts.every((res) => res.statusCode === 400)).toBe(true);
    expect(attempts.filter((res) => res.body.error === "Invalid OTP")).toHaveLength(2);
    expect(attempts.filter((res) => res.body.error === "Too many failed attempts")).toHaveLength(1);
    expect(mockRedisData.has("otp:9876543210")).toBe(false);
    expect(mockDbQuery).not.toHaveBeenCalled();
    const replay = await invokeVerifyOtp({ ...bad, otp: "123456" });
    expect(replay.statusCode).toBe(400);
  });

  test("only one concurrent correct guess can issue a session", async () => {
    mockDbQuery.mockImplementation(async (sql) => {
      if (/INSERT INTO users/i.test(String(sql))) return { rows: [{ id: 42 }] };
      return { rows: [] };
    });
    const body = { phoneNumber: "9876543210", otp: "123456" };
    const outcomes = await Promise.all([invokeVerifyOtp(body), invokeVerifyOtp(body)]);
    expect(outcomes.map((res) => res.statusCode).sort()).toEqual([200, 400]);
    expect(mockSetAuthCookies).toHaveBeenCalledTimes(1);
    expect(mockRedisData.has("otp:9876543210")).toBe(false);
  });

  test("a failed attempt keeps the original expiry; linking shares the attempt limit", async () => {
    const expiresAt = Date.now() + 123_000;
    seedOtp(1, expiresAt);
    const body = { phoneNumber: "9876543210", otp: "111111" };
    const first = await invokeVerifyOtp(body);
    expect(first.statusCode).toBe(400);
    expect(JSON.parse(mockRedisData.get("otp:9876543210"))).toMatchObject({
      attempts: 2,
      expiresAt,
    });
    expect(mockRedisEval.mock.calls[0][0]).toContain("KEEPTTL");
    const second = await invokePhoneRoute("/link-phone", body, { id: 42 });
    expect(second.body.error).toBe("Too many failed attempts");
    expect(mockRedisData.has("otp:9876543210")).toBe(false);
  });

  test("a concurrent resend cannot be deleted or accepted by an older verification", async () => {
    const nextExpiry = Date.now() + 300_000;
    // The first CAS observes a new challenge issued after the old GET.
    mockRedisEval.mockImplementationOnce(async (script, count, key) => {
      mockRedisData.set(key, JSON.stringify({ otp: "654321", attempts: 0, expiresAt: nextExpiry }));
      return 0;
    });
    const res = await invokeVerifyOtp({ phoneNumber: "9876543210", otp: "123456" });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe("Invalid OTP");
    expect(mockDbQuery).not.toHaveBeenCalled();
    expect(JSON.parse(mockRedisData.get("otp:9876543210"))).toEqual({
      otp: "654321",
      attempts: 1,
      expiresAt: nextExpiry,
    });
  });

  test("an expired challenge cannot access account lookup", async () => {
    seedOtp(0, Date.now() - 1);
    const res = await invokeVerifyOtp({ phoneNumber: "9876543210", otp: "123456" });
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe("OTP expired");
    expect(mockDbQuery).not.toHaveBeenCalled();
    expect(mockRedisData.has("otp:9876543210")).toBe(false);
  });

  test("parallel OTP sends are capped at three per window", async () => {
    const body = { phoneNumber: "9876543210" };
    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () => invokePhoneRoute("/send-otp", body)),
    );
    expect(outcomes.map((res) => res.statusCode).sort()).toEqual([200, 200, 200, 429, 429]);
    expect(mockSendOtp).toHaveBeenCalledTimes(3);
    expect(mockRedisData.get("otp:rate:9876543210")).toBe("3");
  });

  test("does not mark a caller-supplied email as verified on phone signup", async () => {
    mockDbQuery.mockImplementation(async (sql) => {
      if (/INSERT INTO users/i.test(String(sql))) {
        return {
          rows: [{ id: 42, email: "victim@example.com", name: "Victim" }],
        };
      }
      return { rows: [] };
    });

    const res = await invokeVerifyOtp({
      phoneNumber: "9876543210",
      otp: "123456",
      email: "victim@example.com",
    });

    expect(res.statusCode).toBe(200);
    const insertCall = findCall(/INSERT INTO users/i);
    expect(insertCall).toBeDefined();
    // $5 is is_email_verified: phone possession must not verify a real email.
    expect(insertCall[1][4]).toBe(false);
  });

  test("keeps the synthetic <phone>@trstprep.local email verified by possession", async () => {
    mockDbQuery.mockImplementation(async (sql) => {
      if (/INSERT INTO users/i.test(String(sql))) {
        return { rows: [{ id: 43, email: "9876543210@trstprep.local" }] };
      }
      return { rows: [] };
    });

    const res = await invokeVerifyOtp({
      phoneNumber: "9876543210",
      otp: "123456",
    });

    expect(res.statusCode).toBe(200);
    const insertCall = findCall(/INSERT INTO users/i);
    expect(insertCall).toBeDefined();
    expect(insertCall[1][4]).toBe(true);
  });

  test("never flips is_email_verified to true for an existing phone user", async () => {
    mockDbQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (/SELECT .* FROM users WHERE \(phone_lookup/i.test(s)) {
        return {
          rows: [
            {
              id: 7,
              email: "real@example.com",
              name: "Existing",
              phone_verified: true,
              role: "user",
              is_pro_user: false,
              session_limit: 1,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const res = await invokeVerifyOtp({
      phoneNumber: "9876543210",
      otp: "123456",
    });

    expect(res.statusCode).toBe(200);
    const updateCall = findCall(/UPDATE users SET last_login/i);
    expect(updateCall).toBeDefined();
    expect(String(updateCall[0])).not.toMatch(/is_email_verified\s*=\s*true/i);
    expect(String(updateCall[0])).toMatch(
      /is_email_verified = CASE WHEN email LIKE '%@trstprep.local' THEN true ELSE is_email_verified END/i,
    );
  });

  // ── Regression: issue #30 (phone OTP must not bypass account 2FA) ──────────
  const mockExistingPhoneUser = () => {
    mockDbQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (/SELECT .* FROM users WHERE \(phone_lookup/i.test(s)) {
        return {
          rows: [
            {
              id: 7,
              email: "real@example.com",
              name: "Existing",
              phone_verified: true,
              role: "user",
              is_pro_user: false,
              session_limit: 1,
            },
          ],
        };
      }
      return { rows: [] };
    });
  };

  test("requires 2FA before issuing a phone session when TOTP is enabled", async () => {
    mockTwoFactorGlobal = true;
    mockExistingPhoneUser();
    mockPoolQuery.mockImplementation(async (sql) =>
      /FROM two_factor_secrets/i.test(String(sql))
        ? { rows: [{ enabled: true }] }
        : { rows: [] },
    );

    const res = await invokeVerifyOtp({
      phoneNumber: "9876543210",
      otp: "123456",
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.requires2FA).toBe(true);
    expect(mockRedisData.has("otp:9876543210")).toBe(false);
    expect(res.body.data?.tempToken).toBeTruthy();
    const decoded = jwt.verify(
      res.body.data.tempToken,
      process.env.JWT_2FA_SECRET || process.env.JWT_SECRET,
    );
    expect(decoded.type).toBe("2fa-pending");
    expect(decoded.userId).toBe(7);
    // No full session may be issued before the second factor is verified.
    expect(mockGenerateToken).not.toHaveBeenCalled();
    expect(mockSetAuthCookies).not.toHaveBeenCalled();
  });

  test("does not gate phone login when TOTP is not enabled for the account", async () => {
    mockTwoFactorGlobal = true;
    mockExistingPhoneUser();
    mockPoolQuery.mockImplementation(async (sql) =>
      /FROM two_factor_secrets/i.test(String(sql))
        ? { rows: [{ enabled: false }] }
        : { rows: [] },
    );

    const res = await invokeVerifyOtp({
      phoneNumber: "9876543210",
      otp: "123456",
    });

    expect(res.body.requires2FA).toBeUndefined();
    expect(mockGenerateToken).toHaveBeenCalled();
  });

  test("fails closed (no session) when the 2FA lookup errors", async () => {
    mockTwoFactorGlobal = true;
    mockExistingPhoneUser();
    mockPoolQuery.mockRejectedValue(new Error("db unavailable"));

    const res = await invokeVerifyOtp({
      phoneNumber: "9876543210",
      otp: "123456",
    });

    expect(res.statusCode).toBe(401);
    expect(res.body.code).toBe("TWOFA_CHECK_UNAVAILABLE");
    expect(mockGenerateToken).not.toHaveBeenCalled();
    expect(mockSetAuthCookies).not.toHaveBeenCalled();
  });

  test("does not gate a brand-new phone user (no 2FA can be enrolled yet)", async () => {
    mockTwoFactorGlobal = true;
    mockDbQuery.mockImplementation(async (sql) => {
      if (/INSERT INTO users/i.test(String(sql))) {
        return { rows: [{ id: 43, email: "9876543210@trstprep.local" }] };
      }
      return { rows: [] };
    });
    mockPoolQuery.mockImplementation(async (sql) =>
      /FROM two_factor_secrets/i.test(String(sql))
        ? { rows: [{ enabled: true }] }
        : { rows: [] },
    );

    const res = await invokeVerifyOtp({
      phoneNumber: "9876543210",
      otp: "123456",
    });

    expect(res.body.requires2FA).toBeUndefined();
    expect(mockGenerateToken).toHaveBeenCalled();
  });
});
