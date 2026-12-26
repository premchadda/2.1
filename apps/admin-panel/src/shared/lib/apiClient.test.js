import { describe, it, expect, vi, beforeEach } from "vitest";
import { apiClient, resetAuthState } from "./apiClient.js";

describe("admin apiClient hardening (FE-10)", () => {
  beforeEach(() => {
    resetAuthState();
  });

  it("maps 403 to ForbiddenError, 422 to ValidationError, 429 to RateLimitError and reads data.error", async () => {
    const adapter = vi.fn();
    const prevAdapter = apiClient.defaults.adapter;
    apiClient.defaults.adapter = adapter;

    try {
      adapter.mockRejectedValueOnce({
        config: { url: "/admin/x", method: "get", headers: {} },
        response: {
          status: 403,
          data: { error: "Denied by RBAC" },
          headers: {},
        },
      });
      await expect(apiClient.get("/admin/x")).rejects.toMatchObject({
        name: "ForbiddenError",
        message: "Denied by RBAC",
      });

      adapter.mockRejectedValueOnce({
        config: { url: "/admin/y", method: "post", headers: {} },
        response: {
          status: 422,
          data: { error: "Invalid payload" },
          headers: {},
        },
      });
      await expect(apiClient.post("/admin/y", {})).rejects.toMatchObject({
        name: "ValidationError",
        message: "Invalid payload",
      });

      adapter.mockRejectedValueOnce({
        config: { url: "/admin/z", method: "get", headers: {} },
        response: {
          status: 429,
          data: { error: "Too many requests" },
          headers: { "retry-after": "30" },
        },
      });
      await expect(apiClient.get("/admin/z")).rejects.toMatchObject({
        name: "RateLimitError",
        message: "Too many requests",
        retryAfter: "30",
      });
    } finally {
      apiClient.defaults.adapter = prevAdapter;
    }
  });

  it("retries mutating request once on INVALID_CSRF_TOKEN code", async () => {
    const prevAdapter = apiClient.defaults.adapter;
    let calls = 0;
    apiClient.defaults.adapter = async (config) => {
      calls += 1;
      if (calls === 1) {
        throw {
          config,
          response: {
            status: 403,
            data: { code: "INVALID_CSRF_TOKEN", error: "Bad token" },
            headers: { "x-csrf-token": "fresh-token-123" },
          },
        };
      }
      return {
        data: { success: true },
        status: 200,
        statusText: "OK",
        headers: {},
        config,
      };
    };

    try {
      const res = await apiClient.post("/admin/test", { a: 1 });
      expect(res.data).toEqual({ success: true });
      expect(calls).toBe(2);
    } finally {
      apiClient.defaults.adapter = prevAdapter;
    }
  });
});
