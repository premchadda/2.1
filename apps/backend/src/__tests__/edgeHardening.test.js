import { jest, describe, it, expect } from "@jest/globals";
import {
  buildHttpsRedirectLocation,
  createHttpsRedirectMiddleware,
  parseCanonicalApiOrigin,
} from "../middleware/httpsRedirect.middleware.js";
import {
  DEFAULT_UPLOAD_RATE_LIMIT_MAX,
  UPLOAD_RATE_LIMIT_WINDOW_MS,
  getUploadRateLimitConfig,
} from "../middleware/uploadRateLimit.js";

describe("HTTPS redirect canonical origin (#123)", () => {
  const ORIGIN = "https://api.trstprep.com";

  it("ignores a poisoned Host / X-Forwarded-Host header", () => {
    const middleware = createHttpsRedirectMiddleware(ORIGIN);
    const req = {
      secure: false,
      originalUrl: "/api/tests?limit=5",
      headers: {
        host: "evil.example",
        "x-forwarded-host": "evil.example",
      },
    };
    const res = { redirect: jest.fn() };
    const next = jest.fn();

    middleware(req, res, next);

    expect(res.redirect).toHaveBeenCalledWith(
      308,
      "https://api.trstprep.com/api/tests?limit=5",
    );
    expect(next).not.toHaveBeenCalled();
  });

  it("preserves the path and every query parameter", () => {
    expect(
      buildHttpsRedirectLocation(
        ORIGIN,
        "/api/import/classx?a=1&b=two%20words",
      ),
    ).toBe("https://api.trstprep.com/api/import/classx?a=1&b=two%20words");
  });

  it("does not redirect an already-secure request", () => {
    const middleware = createHttpsRedirectMiddleware(ORIGIN);
    const res = { redirect: jest.fn() };
    const next = jest.fn();
    middleware({ secure: true, headers: {}, originalUrl: "/" }, res, next);
    expect(next).toHaveBeenCalled();
    expect(res.redirect).not.toHaveBeenCalled();
  });

  it("rejects non-HTTPS, credentialed, or path-bearing canonical origins", () => {
    expect(() => parseCanonicalApiOrigin(undefined)).toThrow(/required/);
    expect(() => parseCanonicalApiOrigin("not a url")).toThrow(/valid/);
    expect(() => parseCanonicalApiOrigin("http://api.trstprep.com")).toThrow(
      /HTTPS origin/,
    );
    expect(() =>
      parseCanonicalApiOrigin("https://user:pass@api.trstprep.com"),
    ).toThrow(/HTTPS origin/);
    expect(() =>
      parseCanonicalApiOrigin("https://api.trstprep.com/v1"),
    ).toThrow(/HTTPS origin/);
    expect(() =>
      parseCanonicalApiOrigin("https://api.trstprep.com?x=1"),
    ).toThrow(/HTTPS origin/);
  });
});

describe("Upload rate limit (#96)", () => {
  it("keeps the strict 10-per-15-minutes baseline by default", () => {
    expect(getUploadRateLimitConfig({})).toEqual({
      windowMs: UPLOAD_RATE_LIMIT_WINDOW_MS,
      max: DEFAULT_UPLOAD_RATE_LIMIT_MAX,
    });
    expect(DEFAULT_UPLOAD_RATE_LIMIT_MAX).toBe(10);
    expect(UPLOAD_RATE_LIMIT_WINDOW_MS).toBe(15 * 60 * 1000);
  });

  it("honours an explicit deployment override", () => {
    expect(getUploadRateLimitConfig({ UPLOAD_RATE_LIMIT_MAX: "25" }).max).toBe(
      25,
    );
  });

  it("falls back to the strict default for garbage, zero or negative values", () => {
    for (const value of ["abc", "0", "-5", ""]) {
      expect(
        getUploadRateLimitConfig({ UPLOAD_RATE_LIMIT_MAX: value }).max,
      ).toBe(DEFAULT_UPLOAD_RATE_LIMIT_MAX);
    }
  });
});
