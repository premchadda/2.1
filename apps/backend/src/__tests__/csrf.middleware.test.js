import { jest } from "@jest/globals";
import {
  generateCsrfToken,
  extractCsrfToken,
  validateCsrfToken,
  csrfCleanupInterval,
  storeCsrfToken,
  csrfTokensMemory,
} from "../middleware/csrf.middleware.js";
import { dbHelpers } from "../infrastructure/database/postgres-helpers.js";

beforeAll(() => {
  jest.spyOn(dbHelpers.pool, "query").mockResolvedValue({ rows: [] });
  jest
    .spyOn(dbHelpers, "withTransaction")
    .mockImplementation((callback) => callback(dbHelpers.pool));
});

afterAll(() => {
  clearInterval(csrfCleanupInterval);
  csrfTokensMemory.clear();
  jest.restoreAllMocks();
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
      headers: { authorization: "Bearer some-token" },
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
      headers: { authorization: "Bearer some-token" },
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
    const session = "concurrent-test-session";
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
    const session = "missing-token-test-session";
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
