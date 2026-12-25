import { jest, describe, test, expect, beforeEach } from "@jest/globals";
import {
  validateOrigin,
  restrictAdminOrigin,
  validateAdminApiKey,
} from "../middleware/origin.middleware.js";

describe("Origin Validation Middleware", () => {
  let mockReq;
  let mockRes;
  let nextFunction;

  beforeEach(() => {
    mockReq = {
      method: "POST",
      path: "/api/auth/login",
      headers: {},
    };
    mockRes = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    nextFunction = jest.fn();
    process.env.NODE_ENV = "development";
  });

  test("should allow GET requests without checks", () => {
    mockReq.method = "GET";
    validateOrigin(mockReq, mockRes, nextFunction);
    expect(nextFunction).toHaveBeenCalled();
  });

  test("should allow requests with no origin header", () => {
    validateOrigin(mockReq, mockRes, nextFunction);
    expect(nextFunction).toHaveBeenCalled();
  });

  test("should allow same-origin requests", () => {
    mockReq.headers.origin = "http://localhost:5001";
    mockReq.headers.host = "localhost:5001";
    validateOrigin(mockReq, mockRes, nextFunction);
    expect(nextFunction).toHaveBeenCalled();
  });

  test("should allow loopback origin with ports in development", () => {
    mockReq.headers.origin = "http://localhost:3000";
    mockReq.headers.host = "localhost:5001";
    validateOrigin(mockReq, mockRes, nextFunction);
    expect(nextFunction).toHaveBeenCalled();
  });

  test("should block loopback origin with ports in production", () => {
    process.env.NODE_ENV = "production";
    mockReq.headers.origin = "http://localhost:3000";
    mockReq.headers.host = "localhost:5001";
    validateOrigin(mockReq, mockRes, nextFunction);
    expect(mockRes.status).toHaveBeenCalledWith(403);
    expect(mockRes.json).toHaveBeenCalledWith(
      expect.objectContaining({
        code: "CSRF_ORIGIN",
      }),
    );
  });

  test("should block non-loopback cross-origin requests", () => {
    mockReq.headers.origin = "http://malicious.com";
    mockReq.headers.host = "localhost:5001";
    validateOrigin(mockReq, mockRes, nextFunction);
    expect(mockRes.status).toHaveBeenCalledWith(403);
  });

  describe("restrictAdminOrigin", () => {
    test("should allow requests from admin vercel allowlist", () => {
      mockReq.headers.origin = "https://trstprep-admin.vercel.app";
      mockReq.headers.host = "api.trstprep.com";
      restrictAdminOrigin(mockReq, mockRes, nextFunction);
      expect(nextFunction).toHaveBeenCalled();
    });

    test("should block requests from student frontend vercel allowlist", () => {
      process.env.NODE_ENV = "production";
      mockReq.headers.origin = "https://trstprep.vercel.app";
      mockReq.headers.host = "api.trstprep.com";
      restrictAdminOrigin(mockReq, mockRes, nextFunction);
      expect(mockRes.status).toHaveBeenCalledWith(403);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          code: "ADMIN_ORIGIN",
        }),
      );
    });

    test("should allow configured ADMIN_PANEL_URL", () => {
      process.env.NODE_ENV = "production";
      process.env.ADMIN_PANEL_URL = "https://admin.trstprep.com";
      mockReq.headers.origin = "https://admin.trstprep.com";
      mockReq.headers.host = "api.trstprep.com";
      restrictAdminOrigin(mockReq, mockRes, nextFunction);
      expect(nextFunction).toHaveBeenCalled();
    });
  });

  describe("validateAdminApiKey", () => {
    const prevKey = process.env.ADMIN_API_KEY;
    const prevAllowed = process.env.ADMIN_ALLOWED_ORIGINS;

    beforeEach(() => {
      process.env.NODE_ENV = "production";
      process.env.ADMIN_API_KEY = "super-secret-admin-key";
      delete process.env.ADMIN_ALLOWED_ORIGINS;
    });

    afterEach(() => {
      if (prevKey === undefined) delete process.env.ADMIN_API_KEY;
      else process.env.ADMIN_API_KEY = prevKey;
      if (prevAllowed === undefined) delete process.env.ADMIN_ALLOWED_ORIGINS;
      else process.env.ADMIN_ALLOWED_ORIGINS = prevAllowed;
    });

    test("rejects spoofed x-forwarded-host matching attacker origin", () => {
      mockReq.headers.origin = "https://evil.example.com";
      mockReq.headers.host = "api.trstprep.com";
      mockReq.headers["x-forwarded-host"] = "evil.example.com";
      validateAdminApiKey(mockReq, mockRes, nextFunction);
      expect(nextFunction).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: "ADMIN_API_KEY" }),
      );
    });

    test("allows same-origin request using normalized origin and protocol", () => {
      mockReq.headers.origin = "https://trstprep-admin.vercel.app";
      mockReq.headers.host = "api.trstprep.com";
      mockReq.headers["x-forwarded-host"] = "trstprep-admin.vercel.app";
      mockReq.headers["x-forwarded-proto"] = "https";
      mockReq.headers.cookie = "token=mock-session";
      validateAdminApiKey(mockReq, mockRes, nextFunction);
      expect(nextFunction).toHaveBeenCalled();
    });

    test("allows same-origin host match when origin matches canonical host and protocol", () => {
      mockReq.headers.origin = "https://api.trstprep.com";
      mockReq.headers.host = "api.trstprep.com";
      mockReq.headers["x-forwarded-proto"] = "https";
      mockReq.headers.authorization = "Bearer mock-session";
      validateAdminApiKey(mockReq, mockRes, nextFunction);
      expect(nextFunction).toHaveBeenCalled();
    });

    test("rejects spoofed allowlisted origin without session credentials in production", () => {
      mockReq.headers.origin = "https://trstprep-admin.vercel.app";
      mockReq.headers.host = "api.trstprep.com";
      mockReq.headers["x-forwarded-proto"] = "https";
      validateAdminApiKey(mockReq, mockRes, nextFunction);
      expect(nextFunction).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({ code: "ADMIN_API_KEY" }),
      );
    });

    test("rejects same-origin host match with scheme downgrade in production", () => {
      mockReq.headers.origin = "http://api.trstprep.com";
      mockReq.headers.host = "api.trstprep.com";
      mockReq.headers["x-forwarded-proto"] = "https";
      validateAdminApiKey(mockReq, mockRes, nextFunction);
      expect(nextFunction).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(403);
    });

    test("normalizes Referer with path before checking ADMIN_VERCEL_ALLOWLIST", () => {
      mockReq.headers.referer = "https://trstprep-admin.vercel.app/users/123";
      mockReq.headers.host = "api.trstprep.com";
      mockReq.headers.cookie = "token=mock-session";
      validateAdminApiKey(mockReq, mockRes, nextFunction);
      expect(nextFunction).toHaveBeenCalled();
    });
  });
});
