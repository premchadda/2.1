import { describe, test, expect } from "@jest/globals";
import { redactUrlForLogging } from "../shared/utils/urlRedaction.js";

// Regression coverage for issue #83.
describe("redactUrlForLogging", () => {
  const jwt = [
    Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
      "base64url",
    ),
    Buffer.from(JSON.stringify({ id: 1, refreshTokenVersion: 0 })).toString(
      "base64url",
    ),
    "c2lnbmF0dXJlLXZhbHVl",
  ].join(".");

  test("masks the email-verification token path segment", () => {
    expect(redactUrlForLogging(`/api/auth/verify-email/${jwt}`)).toBe(
      "/api/auth/verify-email/[MASKED]",
    );
  });

  test("masks JWT-shaped segments on any route", () => {
    expect(redactUrlForLogging(`/api/something/${jwt}/more`)).toBe(
      "/api/something/[MASKED]/more",
    );
  });

  test("masks sensitive query values and keeps benign ones", () => {
    expect(
      redactUrlForLogging(
        "/api/auth/verify-email?token=abc&email=a%40b.com&page=2",
      ),
    ).toBe(
      "/api/auth/verify-email?token=%5BMASKED%5D&email=%5BMASKED%5D&page=2",
    );
  });

  test("leaves ordinary URLs untouched", () => {
    const url = "/api/tests/123/questions?page=2&limit=10";
    expect(redactUrlForLogging(url)).toBe(url);
  });

  test("passes through empty or non-string input", () => {
    expect(redactUrlForLogging("")).toBe("");
    expect(redactUrlForLogging(undefined)).toBeUndefined();
  });
});
