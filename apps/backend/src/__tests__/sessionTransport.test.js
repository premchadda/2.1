import {
  beforeEach,
  afterEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { randomBytes } from "node:crypto";
import {
  bearerSessionFields,
  readRefreshCredential,
} from "../modules/auth/sessionTransport.js";

describe("session transport selection", () => {
  const nativeClientKey = randomBytes(32).toString("hex");
  const managedClientHeaders = {
    "x-auth-mode": "bearer",
    "x-auth-client-key": nativeClientKey,
  };

  beforeEach(() => {
    jest.replaceProperty(process, "env", {
      ...process.env,
      TRSTPREP_NATIVE_AUTH_CLIENT_KEY: nativeClientKey,
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    { origin: "null" },
    { referer: "https://example.test/" },
    { "sec-fetch-site": "same-origin" },
    { "sec-fetch-mode": "same-origin" },
    { "sec-ch-ua": "Browser fixture" },
    { "x-client-app": "admin-web" },
    { "x-client-app": "student-web" },
  ])("keeps browser session transport cookie-only with %o", (headers) => {
    const request = {
      headers: { ...managedClientHeaders, ...headers },
      body: { refreshToken: "body-refresh" },
    };
    expect(bearerSessionFields(request, "access", "refresh")).toEqual({});
    expect(readRefreshCredential(request)).toBeUndefined();
  });

  it("does not enable body credentials from an unprovisioned transport preference", () => {
    for (const headers of [{}, { "x-auth-mode": "bearer" }]) {
      const request = { headers, body: { refreshToken: "body-refresh" } };
      expect(bearerSessionFields(request, "access", "refresh")).toEqual({});
      expect(readRefreshCredential(request)).toBeUndefined();
    }
  });

  it("keeps body credentials disabled if the backend operator did not enable them", () => {
    delete process.env.TRSTPREP_NATIVE_AUTH_CLIENT_KEY;
    const request = {
      headers: managedClientHeaders,
      body: { refreshToken: "body-refresh" },
    };
    expect(bearerSessionFields(request, "access", "refresh")).toEqual({});
    expect(readRefreshCredential(request)).toBeUndefined();
  });

  it("takes only the HttpOnly cookie for a browser refresh", () => {
    const request = {
      headers: { ...managedClientHeaders, origin: "https://example.test" },
      cookies: { refreshToken: "cookie-refresh" },
      body: { refreshToken: "body-refresh" },
    };
    expect(readRefreshCredential(request)).toBe("cookie-refresh");
    expect(bearerSessionFields(request, "access", "refresh")).toEqual({});
  });

  it("permits an explicitly provisioned non-browser machine client", () => {
    const request = {
      headers: managedClientHeaders,
      body: { refreshToken: "body-refresh" },
    };
    expect(readRefreshCredential(request)).toBe("body-refresh");
    expect(bearerSessionFields(request, "access", "refresh")).toEqual({
      token: "access",
      refreshToken: "refresh",
    });
  });

  it("rejects an unmatched provisioned client key", () => {
    const request = {
      headers: {
        ...managedClientHeaders,
        "x-auth-client-key": randomBytes(32).toString("hex"),
      },
      body: { refreshToken: "body-refresh" },
    };
    expect(readRefreshCredential(request)).toBeUndefined();
    expect(bearerSessionFields(request, "access", "refresh")).toEqual({});
  });
});
