import { describe, expect, it } from "@jest/globals";
import {
  bearerSessionFields,
  readRefreshCredential,
} from "../modules/auth/sessionTransport.js";

describe("session transport selection", () => {
  it.each([
    {},
    { origin: "null", "x-auth-mode": "bearer" },
    { referer: "https://example.test/", "x-auth-mode": "bearer" },
    { "sec-fetch-site": "same-origin", "x-auth-mode": "bearer" },
    { "sec-fetch-mode": "same-origin", "x-auth-mode": "bearer" },
    { "sec-ch-ua": "Browser fixture", "x-auth-mode": "bearer" },
    { "x-client-app": "admin-web", "x-auth-mode": "bearer" },
    { "x-client-app": "student-web", "x-auth-mode": "bearer" },
  ])(
    "does not expose or accept JSON session credentials with %o",
    (headers) => {
      const request = { headers, body: { refreshToken: "body-refresh" } };
      expect(bearerSessionFields(request, "access", "refresh")).toEqual({});
      expect(readRefreshCredential(request)).toBeUndefined();
    },
  );

  it("takes only the HttpOnly cookie for a browser refresh", () => {
    const request = {
      headers: { origin: "https://example.test", "x-auth-mode": "bearer" },
      cookies: { refreshToken: "cookie-refresh" },
      body: { refreshToken: "body-refresh" },
    };
    expect(readRefreshCredential(request)).toBe("cookie-refresh");
    expect(bearerSessionFields(request, "access", "refresh")).toEqual({});
  });

  it("keeps explicitly opted-in non-browser bearer clients working without cookies", () => {
    const request = {
      headers: { "x-auth-mode": "bearer" },
      body: { refreshToken: "body-refresh" },
    };
    expect(readRefreshCredential(request)).toBe("body-refresh");
    expect(bearerSessionFields(request, "access", "refresh")).toEqual({
      token: "access",
      refreshToken: "refresh",
    });
  });
});
