// @vitest-environment happy-dom
import { afterEach, describe, test, expect, vi } from "vitest";
import {
  clearCsrfToken,
  getCsrfToken,
  setCsrfToken,
} from "@trstprep/shared-config";
import {
  apiClient,
  clearStoredTokens,
  isValidApiEndpoint,
  setLastRefreshTimestamp,
  fetchFromAPI,
} from "../apiClient.js";
import {
  applyAuthSession,
  clearAuthTokens,
  ADMIN_SESSION_HINT_KEY,
} from "../../providers/authSession.js";
import { isSafeImageUrl } from "../sanitizeHtml.js";
import { DataService } from "../dataService.js";

describe("Admin Panel Security & apiClient Validation", () => {
  describe("isValidApiEndpoint", () => {
    test("allows safe relative paths", () => {
      expect(isValidApiEndpoint("/admin/users")).toBe(true);
      expect(isValidApiEndpoint("/api/tests/123")).toBe(true);
      expect(isValidApiEndpoint("/study-materials?tab=curriculum")).toBe(true);
    });

    test("rejects protocol-relative URLs (SSRF / open-redirect protection)", () => {
      expect(isValidApiEndpoint("//attacker.com/api")).toBe(false);
      expect(isValidApiEndpoint("/\\attacker.com/api")).toBe(false);
      expect(isValidApiEndpoint("\\\\attacker.com/api")).toBe(false);
      expect(isValidApiEndpoint("\\/attacker.com/api")).toBe(false);
    });

    test("rejects non-leading-slash endpoints and invalid inputs", () => {
      expect(isValidApiEndpoint("admin/users")).toBe(false);
      expect(isValidApiEndpoint("https://attacker.com")).toBe(false);
      expect(isValidApiEndpoint(null)).toBe(false);
      expect(isValidApiEndpoint(undefined)).toBe(false);
      expect(isValidApiEndpoint("")).toBe(false);
    });
  });

  describe("isSafeImageUrl", () => {
    test("allows safe relative image paths", () => {
      expect(isSafeImageUrl("/uploads/avatar.png")).toBe(true);
      expect(isSafeImageUrl("./assets/logo.jpg")).toBe(true);
    });

    test("rejects protocol-relative and backslash URLs", () => {
      expect(isSafeImageUrl("//attacker.com/evil.png")).toBe(false);
      expect(isSafeImageUrl("/\\attacker.com/evil.png")).toBe(false);
      expect(isSafeImageUrl("\\\\attacker.com/evil.png")).toBe(false);
    });

    test("allows safe raster data URIs", () => {
      expect(
        isSafeImageUrl("data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=="),
      ).toBe(true);
      expect(isSafeImageUrl("data:image/jpeg;base64,/9j/4AAQSkZJRg==")).toBe(
        true,
      );
      expect(isSafeImageUrl("data:image/webp;base64,UklGR==")).toBe(true);
    });

    test("strictly blocks SVG data URIs (XSS protection)", () => {
      expect(
        isSafeImageUrl("data:image/svg+xml;utf8,<svg onload=alert(1)>"),
      ).toBe(false);
      expect(isSafeImageUrl("data:image/svg;base64,PHN2Zz4=")).toBe(false);
    });

    test("allows safe absolute http/https URLs and blocks javascript:", () => {
      expect(isSafeImageUrl("https://cdn.trstprep.com/images/banner.jpg")).toBe(
        true,
      );
      expect(isSafeImageUrl("http://cdn.trstprep.com/images/banner.jpg")).toBe(
        true,
      );
      expect(isSafeImageUrl("javascript:alert(1)")).toBe(false);
    });
  });

  describe("fetchFromAPI endpoint validation", () => {
    test("throws ValidationError for invalid/protocol-relative endpoint", async () => {
      await expect(fetchFromAPI("//attacker.com/api")).rejects.toThrow(
        "Invalid API endpoint",
      );
      await expect(fetchFromAPI("no-slash-endpoint")).rejects.toThrow(
        "Invalid API endpoint",
      );
    });
  });

  describe("admin transport policy", () => {
    const originalAdapter = apiClient.defaults.adapter;

    afterEach(() => {
      apiClient.defaults.adapter = originalAdapter;
      clearStoredTokens();
      clearAuthTokens();
      setLastRefreshTimestamp(0);
      clearCsrfToken();
    });

    test("strips a duplicated API prefix and retries a CSRF error with the rotated token", async () => {
      sessionStorage.setItem("trstprep_token", "legacy-stored-token");
      localStorage.setItem("trstprep_refresh_token", "legacy-stored-refresh");
      setCsrfToken("old-token");
      const requests = [];
      apiClient.defaults.adapter = async (config) => {
        requests.push({
          url: config.url,
          client: config.headers["X-Client-App"],
          bearer: config.headers.Authorization,
          csrf: config.headers["X-CSRF-Token"],
        });
        if (requests.length === 1) {
          throw Object.assign(new Error("CSRF expired"), {
            config,
            response: {
              status: 403,
              headers: { "x-csrf-token": "rotated-token" },
              data: { message: "CSRF expired", csrfToken: "body-token" },
            },
          });
        }
        return {
          config,
          status: 200,
          headers: {},
          data: { success: true, data: { csrfToken: "success-token" } },
        };
      };

      await expect(
        apiClient.post("/api/fixture", { value: 1 }),
      ).resolves.toMatchObject({
        status: 200,
      });
      expect(requests).toEqual([
        {
          url: "/fixture",
          client: "admin-web",
          bearer: undefined,
          csrf: "old-token",
        },
        {
          url: "/fixture",
          client: "admin-web",
          bearer: undefined,
          csrf: "rotated-token",
        },
      ]);
      expect(getCsrfToken()).toBe("success-token");
    });

    test("refreshes a remembered cookie session even without a cached admin profile", async () => {
      applyAuthSession({ rememberMe: true });
      expect(localStorage.getItem(ADMIN_SESSION_HINT_KEY)).toBe("1");
      expect(sessionStorage.getItem(ADMIN_SESSION_HINT_KEY)).toBeNull();
      let calls = 0;
      let refreshes = 0;
      apiClient.defaults.adapter = async (config) => {
        if (config.url === "/auth/refresh") {
          refreshes++;
          expect(JSON.parse(config.data)).toEqual({});
          return {
            config,
            status: 200,
            headers: {},
            data: {
              data: { token: "ignored-legacy-token", csrfToken: "new-csrf" },
            },
          };
        }
        if (++calls === 1) {
          throw Object.assign(new Error("Session access expired"), {
            config,
            response: { status: 401, headers: {}, data: {} },
          });
        }
        expect(config.headers.Authorization).toBeUndefined();
        return { config, status: 200, headers: {}, data: { success: true } };
      };
      await expect(apiClient.get("/auth/me")).resolves.toMatchObject({
        status: 200,
      });
      expect(calls).toBe(2);
      expect(refreshes).toBe(1);
      expect(getCsrfToken()).toBe("new-csrf");
    });

    test.each([
      ["/api/auth/login-history", "/auth/login-history"],
      ["/auth/register-extra", "/auth/register-extra"],
      ["api/auth/refresh-status", "/auth/refresh-status"],
      ["/api/admin/users?next=/auth/login", "/admin/users?next=/auth/login"],
      ["/admin/users#/auth/register", "/admin/users#/auth/register"],
    ])(
      "refreshes protected endpoint %s without unauthorized event",
      async (url, normalized) => {
        applyAuthSession({ rememberMe: true });
        const unauthorized = vi.fn();
        window.addEventListener("unauthorized", unauthorized);
        const adapter = vi.fn(async (config) => {
          if (config.url !== "/auth/refresh" && !config._authRefreshAttempted) {
            throw Object.assign(new Error("Access expired"), {
              config,
              response: { status: 401, headers: {}, data: {} },
            });
          }
          return { config, status: 200, headers: {}, data: { success: true } };
        });
        apiClient.defaults.adapter = adapter;
        try {
          await expect(apiClient.get(url)).resolves.toMatchObject({
            status: 200,
          });
          expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([
            normalized,
            "/auth/refresh",
            normalized,
          ]);
          expect(unauthorized).not.toHaveBeenCalled();
        } finally {
          window.removeEventListener("unauthorized", unauthorized);
        }
      },
    );

    test.each([
      ["/api/auth/login?source=app", "/auth/login?source=app"],
      ["/auth/register/", "/auth/register/"],
      ["api/auth/refresh#ignored", "/auth/refresh#ignored"],
      ["/auth/login/subroute", "/auth/login/subroute"],
    ])(
      "does not recursively refresh auth endpoint %s",
      async (url, normalized) => {
        applyAuthSession({ rememberMe: true });
        const unauthorized = vi.fn();
        window.addEventListener("unauthorized", unauthorized);
        const adapter = vi.fn(async (config) => {
          throw Object.assign(new Error("Unauthorized"), {
            config,
            response: { status: 401, headers: {}, data: {} },
          });
        });
        apiClient.defaults.adapter = adapter;
        try {
          await expect(apiClient.post(url, {})).rejects.toThrow("Unauthorized");
          expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([
            normalized,
          ]);
          expect(unauthorized).toHaveBeenCalledTimes(1);
        } finally {
          window.removeEventListener("unauthorized", unauthorized);
        }
      },
    );

    test("leaves the multipart content type and boundary to the adapter", async () => {
      const data = new FormData();
      data.append("fixture", "value");
      apiClient.defaults.adapter = async (config) => {
        expect(config.data).toBe(data);
        expect(config.headers.get("Content-Type")).not.toBe("application/json");
        return { config, status: 200, headers: {}, data: { success: true } };
      };
      await expect(apiClient.post("/api/fixture", data)).resolves.toMatchObject(
        {
          status: 200,
        },
      );
    });
  });

  describe("DataService in-flight deduplication", () => {
    test("coalesces concurrent requests to the same key into a single execution", async () => {
      const dataService = new DataService();
      let callCount = 0;
      const slowFetcher = async () => {
        callCount++;
        await new Promise((resolve) => setTimeout(resolve, 50));
        return { success: true, count: callCount };
      };

      const [res1, res2, res3] = await Promise.all([
        dataService.fetchWithCache("test_key", slowFetcher, {
          useCache: false,
        }),
        dataService.fetchWithCache("test_key", slowFetcher, {
          useCache: false,
        }),
        dataService.fetchWithCache("test_key", slowFetcher, {
          useCache: false,
        }),
      ]);

      expect(callCount).toBe(1);
      expect(res1).toEqual({ success: true, count: 1 });
      expect(res2).toEqual({ success: true, count: 1 });
      expect(res3).toEqual({ success: true, count: 1 });
    });
  });
});
