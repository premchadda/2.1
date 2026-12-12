import { jest } from "@jest/globals";
import cacheControl from "../middleware/cacheControl.js";

describe("CacheControl Middleware", () => {
  let mockReq;
  let mockRes;
  let nextFunction;
  let headers;

  beforeEach(() => {
    headers = {};
    mockReq = {
      path: "/",
      method: "GET",
      headers: {},
    };
    mockRes = {
      set: jest.fn((key, value) => {
        headers[key] = value;
      }),
    };
    nextFunction = jest.fn();
  });

  test("should set immutable caching on hashed assets", () => {
    mockReq.path = "/assets/vendor-123.js";
    cacheControl(mockReq, mockRes, nextFunction);

    expect(headers["Cache-Control"]).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(nextFunction).toHaveBeenCalled();
  });

  test("should set no-store private on user-specific endpoints", () => {
    mockReq.path = "/api/me";
    cacheControl(mockReq, mockRes, nextFunction);

    expect(headers["Cache-Control"]).toBe(
      "no-store, no-cache, must-revalidate, private",
    );
    expect(nextFunction).toHaveBeenCalled();
  });

  test("should set public cache and Vary header on static public endpoints", () => {
    mockReq.path = "/api/public-stats";
    cacheControl(mockReq, mockRes, nextFunction);

    expect(headers["Cache-Control"]).toBe("public, max-age=300");
    expect(headers["Vary"]).toBe(
      "Accept-Encoding, Cookie, Authorization, Origin",
    );
    expect(nextFunction).toHaveBeenCalled();
  });

  test.each([
    "/api/test-series/ssc-cgl",
    "/api/videos/1/progress",
    "/api/study/videos/hierarchical",
    "/api/exam-categories/private-view",
    "/api/pyps/categories",
  ])("never shares personalized or unknown nested API path %s", (path) => {
    mockReq.path = path;
    cacheControl(mockReq, mockRes, nextFunction);
    expect(headers["Cache-Control"]).toMatch(/no-store.*private/);
  });

  test("credentials and write methods never receive the public cache policy", () => {
    mockReq.path = "/api/public-stats";
    mockReq.headers = { authorization: "Bearer fixture" };
    cacheControl(mockReq, mockRes, nextFunction);
    expect(headers["Cache-Control"]).toMatch(/no-store.*private/);

    mockReq.headers = {};
    mockReq.method = "POST";
    cacheControl(mockReq, mockRes, nextFunction);
    expect(headers["Cache-Control"]).toMatch(/no-store.*private/);
  });

  test("should fallback to strict no-store private on unlisted /api/ endpoints (SEC-EDGE-07)", () => {
    mockReq.path = "/api/tests/123/questions";
    cacheControl(mockReq, mockRes, nextFunction);

    expect(headers["Cache-Control"]).toBe(
      "no-store, no-cache, must-revalidate, private",
    );
    expect(nextFunction).toHaveBeenCalled();
  });

  test("should fallback to strict no-store private on /api/health", () => {
    mockReq.path = "/api/health";
    cacheControl(mockReq, mockRes, nextFunction);

    expect(headers["Cache-Control"]).toBe(
      "no-store, no-cache, must-revalidate, private",
    );
    expect(nextFunction).toHaveBeenCalled();
  });
});
