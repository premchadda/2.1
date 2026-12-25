import { jest } from "@jest/globals";
import jwt from "jsonwebtoken";
const redis = {
  get: jest.fn().mockResolvedValue(null),
  pttl: jest.fn().mockResolvedValue(-2),
  setex: jest.fn().mockResolvedValue("OK"),
  sismember: jest.fn().mockResolvedValue(0),
};
const getRedisClient = jest.fn(() => redis);
jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient,
  isRedisReady: () => true,
}));

const {
  generateCsrfToken,
  extractCsrfToken,
  validateCsrfToken,
  csrfCleanupInterval,
  storeCsrfToken,
  csrfTokensMemory,
} = await import("../middleware/csrf.middleware.js");
const { dbHelpers } =
  await import("../infrastructure/database/postgres-helpers.js");

const SECRET = "csrf-test-only-secret-not-used-outside-this-suite";
const oldSecret = process.env.JWT_SECRET;
const makeSession = (sessionId, claims = {}, options = {}, secret = SECRET) =>
  jwt.sign({ id: 123, sessionId, ...claims }, secret, {
    algorithm: "HS256",
    expiresIn: "5m",
    ...options,
  });

beforeAll(() => {
  process.env.JWT_SECRET = SECRET;
  jest.spyOn(dbHelpers.pool, "query").mockResolvedValue({ rows: [] });
  jest
    .spyOn(dbHelpers, "withTransaction")
    .mockImplementation((callback) => callback(dbHelpers.pool));
});

afterAll(() => {
  clearInterval(csrfCleanupInterval);
  csrfTokensMemory.clear();
  jest.restoreAllMocks();
  if (oldSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = oldSecret;
});

test("scopes persisted CSRF rows to the server-derived token hash", async () => {
  dbHelpers.pool.query.mockClear();
  const csrfToken = generateCsrfToken();
  await expect(
    storeCsrfToken("fixture-session-token", csrfToken),
  ).resolves.toBe(true);
  expect(dbHelpers.pool.query).toHaveBeenNthCalledWith(
    1,
    "SELECT set_config('app.csrf_token_hash', $1, true)",
    [expect.stringMatching(/^[a-f0-9]{64}$/)],
  );
  const [, [hash]] = dbHelpers.pool.query.mock.calls[0];
  expect(dbHelpers.pool.query).toHaveBeenNthCalledWith(
    2,
    expect.stringContaining("INSERT INTO csrf_tokens"),
    [hash, csrfToken, expect.any(String), expect.any(String)],
  );
});

describe("CSRF token generator", () => {
  test("should generate a 64-character hex string", () => {
    const token = generateCsrfToken();
    expect(typeof token).toBe("string");
    expect(token).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("CSRF Token Extraction & Bypass Neutralization", () => {
  test("should extract token from x-csrf-token header", () => {
    const req = { headers: { "x-csrf-token": "valid-token-123" } };
    expect(extractCsrfToken(req)).toBe("valid-token-123");
  });

  test("should extract token from x-xsrf-token header", () => {
    const req = { headers: { "x-xsrf-token": "valid-xsrf-456" } };
    expect(extractCsrfToken(req)).toBe("valid-xsrf-456");
  });

  test("should NOT extract token from req.cookies['XSRF-TOKEN'] (neutralize cookie bypass)", () => {
    const req = {
      headers: {},
      cookies: { "XSRF-TOKEN": "forged-cookie-token" },
    };
    expect(extractCsrfToken(req)).toBeUndefined();
  });

  test("should extract token from req.body._csrf when headers absent", () => {
    const req = {
      headers: {},
      body: { _csrf: "body-token" },
    };
    expect(extractCsrfToken(req)).toBe("body-token");
  });
});

describe("CSRF Exemption Relative Path Matching", () => {
  test("should allow legitimate exempt route without CSRF token", async () => {
    const req = {
      method: "POST",
      originalUrl: "/api/auth/login",
      headers: {},
    };
    const res = {};
    let nextCalled = false;
    const next = () => {
      nextCalled = true;
    };
    await validateCsrfToken(req, res, next);
    expect(nextCalled).toBe(true);
  });

  test("should reject path traversal attempting to exploit exemption prefix", async () => {
    let statusCode = null;
    let jsonPayload = null;
    const req = {
      method: "POST",
      originalUrl: "/api/auth/login/../../api/tests/1/submit",
      headers: { authorization: `Bearer ${makeSession("exemption-check")}` },
    };
    const res = {
      status: (code) => {
        statusCode = code;
        return {
          json: (data) => {
            jsonPayload = data;
          },
        };
      },
      set: () => {},
      cookie: () => {},
    };
    let nextCalled = false;
    const next = () => {
      nextCalled = true;
    };
    await validateCsrfToken(req, res, next);
    expect(nextCalled).toBe(false);
    expect(statusCode).toBe(403);
    expect(jsonPayload?.message).toBe("Invalid CSRF token");
  });

  test("should reject relative prefix collision like /api/auth/login-evil", async () => {
    let statusCode = null;
    let jsonPayload = null;
    const req = {
      method: "POST",
      originalUrl: "/api/auth/login-evil",
      headers: { authorization: `Bearer ${makeSession("exemption-check")}` },
    };
    const res = {
      status: (code) => {
        statusCode = code;
        return {
          json: (data) => {
            jsonPayload = data;
          },
        };
      },
      set: () => {},
      cookie: () => {},
    };
    let nextCalled = false;
    const next = () => {
      nextCalled = true;
    };
    await validateCsrfToken(req, res, next);
    expect(nextCalled).toBe(false);
    expect(statusCode).toBe(403);
    expect(jsonPayload?.message).toBe("Invalid CSRF token");
  });
});

describe("Session-bound CSRF mutation fast path", () => {
  const request = (authToken, csrfToken) => ({
    method: "PUT",
    originalUrl: "/api/tests/973/autosave",
    headers: {
      authorization: `Bearer ${authToken}`,
      ...(csrfToken ? { "x-csrf-token": csrfToken } : {}),
    },
  });
  const response = () => {
    const res = { set: jest.fn(), cookie: jest.fn(), json: jest.fn() };
    res.status = jest.fn(() => res);
    return res;
  };

  test("accepts concurrent matching writes without rotating or querying storage", async () => {
    const token = generateCsrfToken();
    const session = makeSession("concurrent-test-session");
    await storeCsrfToken(session, token);
    dbHelpers.pool.query.mockClear();
    const results = await Promise.all(
      Array.from({ length: 30 }, async () => {
        const next = jest.fn();
        const res = response();
        await validateCsrfToken(request(session, token), res, next);
        return { next, res };
      }),
    );
    for (const { next, res } of results) {
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    }
    expect(dbHelpers.pool.query).not.toHaveBeenCalled();
    const next = jest.fn();
    await validateCsrfToken(request(session, token), response(), next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  test("rejects missing and mismatched tokens without entering the handler", async () => {
    const token = generateCsrfToken();
    const session = makeSession("missing-token-test-session");
    await storeCsrfToken(session, token);
    for (const supplied of [undefined, generateCsrfToken()]) {
      const next = jest.fn();
      const res = response();
      const req = request(session, supplied);
      req.cookies = { _csrf_token: token }; // Cookies alone do not authorize writes.
      await validateCsrfToken(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: "INVALID_CSRF_TOKEN" }),
      );
      expect(res.set).toHaveBeenCalledWith("X-CSRF-Token", token);
    }
  });
});


describe("Pre-authentication storage allocation gate", () => {
  const response = () => {
    const res = { set: jest.fn(), cookie: jest.fn(), json: jest.fn() };
    res.status = jest.fn(() => res);
    return res;
  };
  const request = (method, headers = {}, cookies = {}) => ({
    method,
    originalUrl: "/api/tests",
    headers,
    cookies,
  });
  const call = async (req) => {
    const res = response();
    const next = jest.fn();
    await validateCsrfToken(req, res, next);
    return { res, next };
  };
  beforeEach(() => {
    csrfTokensMemory.clear();
    dbHelpers.pool.query.mockClear();
    getRedisClient.mockClear();
    for (const mock of Object.values(redis)) mock.mockClear();
  });

  test("unsigned, invalid and non-access credentials never touch CSRF storage", async () => {
    const credentials = [
      ...Array.from({ length: 100 }, (_, i) => `arbitrary-token-${i}`),
      makeSession("invalid-signature", {}, {}, "wrong-key"),
      makeSession("expired", {}, { expiresIn: -1 }),
      makeSession("not-active-yet", {}, { notBefore: "1m" }),
      makeSession("other-alg", {}, { algorithm: "HS384" }),
      makeSession("refresh", {}, {}, "refresh-only-test-secret"),
      ...["2fa-pending", "password-reset", "email-verification", "refresh", "fortspy-stream"].map(
        (type) => makeSession(type, { type }),
      ),
      makeSession(undefined),
      makeSession("missing-user", { id: undefined }),
      makeSession("", { id: 123 }),
      makeSession("invalid-id", { id: {} }),
      { malformed: true },
    ];
    for (const token of credentials) {
      for (const method of ["GET", "HEAD", "OPTIONS", "POST", "PUT"]) {
        // Exercise both credential transports; a malformed cookie can also
        // be an object because cookie-parser decodes JSON cookies.
        for (const req of [
          request(method, { authorization: `Bearer ${token}` }),
          request(method, {}, { token }),
        ]) {
          const { res, next } = await call(req);
          if (["GET", "HEAD", "OPTIONS"].includes(method)) {
            expect(next).toHaveBeenCalledTimes(1);
            expect(res.status).not.toHaveBeenCalled();
          } else {
            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(401);
          }
          expect(res.set).not.toHaveBeenCalled();
          expect(res.cookie).not.toHaveBeenCalled();
        }
      }
    }
    expect(dbHelpers.pool.query).not.toHaveBeenCalled();
    expect(getRedisClient).not.toHaveBeenCalled();
    for (const mock of Object.values(redis)) expect(mock).not.toHaveBeenCalled();
    expect(csrfTokensMemory.size).toBe(0);
  });

  test.each([undefined, "session", "web", "phone"])(
    "valid %s access identity can bootstrap and reuse one token",
    async (type) => {
      const auth = makeSession(`valid-${type}`, { type });
      const results = await Promise.all(
        Array.from({ length: 12 }, () => call(request("GET", {}, { token: auth }))),
      );
      const csrf = results[0].res.set.mock.calls[0][1];
      expect(csrf).toMatch(/^[a-f0-9]{64}$/);
      for (const { res, next } of results) {
        expect(next).toHaveBeenCalledTimes(1);
        expect(res.set).toHaveBeenCalledWith("X-CSRF-Token", csrf);
        expect(res.cookie).toHaveBeenCalledWith("_csrf_token", csrf, expect.any(Object));
      }
      expect(
        dbHelpers.pool.query.mock.calls.filter(([sql]) => sql.includes("INSERT INTO csrf_tokens")),
      ).toHaveLength(1);
      const accepted = await call(request("POST", { "x-csrf-token": csrf }, { token: auth }));
      expect(accepted.next).toHaveBeenCalledTimes(1);
      const denied = await call(request("POST", {}, { token: auth, _csrf_token: csrf }));
      expect(denied.next).not.toHaveBeenCalled();
      expect(denied.res.status).toHaveBeenCalledWith(403);
      expect(denied.res.set).toHaveBeenCalledWith("X-CSRF-Token", csrf);
    },
  );

  test("first mutation recovers for valid credentials but does not invoke the handler", async () => {
    const auth = makeSession("first-mutation");
    const req = request("POST", { authorization: `Bearer ${auth}` });
    const denied = await call(req);
    const token = denied.res.set.mock.calls[0][1];
    expect(denied.res.status).toHaveBeenCalledWith(403);
    expect(denied.res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "INVALID_CSRF_TOKEN" }));
    expect(denied.next).not.toHaveBeenCalled();
    const retry = await call({ ...req, headers: { ...req.headers, "x-csrf-token": token } });
    expect(retry.next).toHaveBeenCalledTimes(1);
    // A cryptographically valid JWT is not proof of active account/session.
    expect(req.authVerified).toBeUndefined();
    expect(req.user).toBeUndefined();
  });

  test("Bearer precedence and cookie fallback match protect", async () => {
    const bearer = makeSession("bearer-session");
    const cookie = makeSession("cookie-session");
    const bearerCsrf = generateCsrfToken();
    const cookieCsrf = generateCsrfToken();
    await storeCsrfToken(bearer, bearerCsrf);
    await storeCsrfToken(cookie, cookieCsrf);
    const mixed = request("POST", { authorization: `Bearer ${bearer}`, "x-csrf-token": cookieCsrf }, { token: cookie });
    const wrong = await call(mixed);
    expect(wrong.res.status).toHaveBeenCalledWith(403);
    expect(wrong.res.set).toHaveBeenCalledWith("X-CSRF-Token", bearerCsrf);
    expect(wrong.next).not.toHaveBeenCalled();
    const accepted = await call(request("POST", { authorization: "Basic ignored", "x-csrf-token": cookieCsrf }, { token: cookie }));
    expect(accepted.next).toHaveBeenCalledTimes(1);
    const invalidBearer = await call(request("POST", { authorization: "Bearer not-signed", "x-csrf-token": cookieCsrf }, { token: cookie }));
    expect(invalidBearer.res.status).toHaveBeenCalledWith(401);
    expect(invalidBearer.next).not.toHaveBeenCalled();
  });

  test("already protected requests use verified upstream identity; user alone cannot bypass", async () => {
    const auth = makeSession("protected-session");
    const req = {
      ...request("GET", { authorization: "Bearer unrelated" }),
      user: { id: 123 },
      authToken: auth,
      authVerified: true,
    };
    const result = await call(req);
    expect(result.res.set).toHaveBeenCalledWith("X-CSRF-Token", expect.stringMatching(/^[a-f0-9]{64}$/));
    const unverified = await call({ ...req, authVerified: false, method: "POST" });
    expect(unverified.res.status).toHaveBeenCalledWith(401);
    expect(unverified.next).not.toHaveBeenCalled();
  });

  test("production storage outage rejects the mutation with no fallback token", async () => {
    const oldEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    dbHelpers.pool.query.mockRejectedValue(new Error("fake DB outage"));
    redis.setex.mockRejectedValue(new Error("fake Redis outage"));
    try {
      const result = await call(request("POST", { authorization: `Bearer ${makeSession("outage")}` }));
      expect(result.next).not.toHaveBeenCalled();
      expect(result.res.status).toHaveBeenCalledWith(503);
      expect(result.res.json).toHaveBeenCalledWith(expect.objectContaining({ code: "CSRF_STORAGE_UNAVAILABLE" }));
      expect(result.res.set).not.toHaveBeenCalled();
      expect(result.res.cookie).not.toHaveBeenCalled();
      expect(csrfTokensMemory.size).toBe(0);
    } finally {
      process.env.NODE_ENV = oldEnv;
      dbHelpers.pool.query.mockResolvedValue({ rows: [] });
      redis.setex.mockResolvedValue("OK");
    }
  });

  test("anonymous public request and existing exemptions retain their behavior", async () => {
    for (const req of [
      request("GET"),
      request("POST"),
      { ...request("POST", { authorization: "Bearer arbitrary" }), originalUrl: "/api/auth/login" },
    ]) {
      const { next, res } = await call(req);
      expect(next).toHaveBeenCalledTimes(1);
      expect(res.status).not.toHaveBeenCalled();
    }
    expect(dbHelpers.pool.query).not.toHaveBeenCalled();
    expect(getRedisClient).not.toHaveBeenCalled();
  });
});
