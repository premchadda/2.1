import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createApiClient,
  clearCsrfToken,
  getCsrfToken,
  isValidApiEndpoint,
  isAuthEndpoint,
} from "@trstprep/shared-config";
import { apiClient, setSessionActive } from "../src/shared/lib/apiClient.js";

function axiosError(
  config,
  status,
  data = { success: false, message: "Unauthorized" },
) {
  const error = new Error(data.message);
  error.config = config;
  error.response = {
    status,
    statusText: String(status),
    data,
    headers: {},
    config,
  };
  return error;
}

function response(config, data = { success: true }) {
  return {
    status: 200,
    statusText: "OK",
    headers: {},
    config,
    data,
  };
}

function makeClient(adapter, onAuthFailure = vi.fn(), overrides = {}) {
  const client = createApiClient({
    // Explicit origin: an empty baseURL is the documented same-origin fallback
    // and logs a one-off warning, which is noise in a unit test.
    baseURL: "http://api.test",
    authEndpoints: [
      "/api/auth/login",
      "/api/auth/register",
      "/api/auth/refresh",
    ],
    refreshUrl: "/api/auth/refresh",
    onAuthFailure,
    ...overrides,
  });
  client.defaults.adapter = adapter;
  return { client, onAuthFailure };
}

describe("createApiClient refresh handling", () => {
  afterEach(() => {
    clearCsrfToken();
    localStorage.removeItem("trstprep_last_refresh_timestamp");
    vi.restoreAllMocks();
  });

  test("refreshes once, captures CSRF, and retries the original request", async () => {
    let protectedCalls = 0;
    let refreshCalls = 0;

    const { client, onAuthFailure } = makeClient(async (config) => {
      if (config.url === "/api/protected") {
        protectedCalls += 1;
        if (protectedCalls === 1) {
          throw axiosError(config, 401);
        }
        return response(config, { success: true, data: { value: 42 } });
      }

      if (config.url === "/api/auth/refresh") {
        refreshCalls += 1;
        return response(config, {
          success: true,
          data: { csrfToken: "csrf-after-refresh" },
        });
      }

      throw new Error(`Unexpected request: ${config.url}`);
    });

    const result = await client.get("/api/protected");

    expect(result.data.data.value).toBe(42);
    expect(protectedCalls).toBe(2);
    expect(refreshCalls).toBe(1);
    expect(getCsrfToken()).toBe("csrf-after-refresh");
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  test.each([
    "/api/protected?next=/api/auth/login",
    "/api/protected#/api/auth/register",
    "/api/auth/login-history",
    "/api/auth/register-extra",
    "/api/archive/api/auth/refresh",
  ])("refreshes protected request despite auth-like text: %s", async (url) => {
    const adapter = vi.fn(async (config) => {
      if (config.url === "/api/auth/refresh") return response(config);
      if (!config._authRefreshAttempted) throw axiosError(config, 401);
      return response(config);
    });
    const { client, onAuthFailure } = makeClient(adapter);
    await expect(client.get(url)).resolves.toMatchObject({ status: 200 });
    expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([
      url,
      "/api/auth/refresh",
      url,
    ]);
    expect(onAuthFailure).not.toHaveBeenCalled();
  });

  test.each([
    "/api/auth/login?source=app",
    "/api/auth/register/",
    "/api/auth/refresh#ignored",
    "/api/auth/login/subroute",
  ])("does not recursively refresh auth request %s", async (url) => {
    const adapter = vi.fn(async (config) => {
      throw axiosError(config, 401);
    });
    const { client, onAuthFailure } = makeClient(adapter);
    await expect(client.post(url, {})).rejects.toMatchObject({ status: 401 });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
  });

  test("normalizes actual Axios base paths without matching other origins or prefixes", () => {
    const baseURL = "https://api.test/gateway/api/";
    const endpoints = ["/auth/login", "/auth/register", "/auth/refresh"];
    for (const url of [
      "/auth/login?source=app",
      "auth/register",
      "https://api.test/gateway/api/auth/refresh/",
    ]) {
      expect(isAuthEndpoint({ url, baseURL }, endpoints, baseURL)).toBe(true);
    }
    for (const url of [
      "/auth/login-extra",
      "/api/auth/login",
      "/other/auth/login",
      "/items?next=/auth/login",
      "https://other.test/gateway/api/auth/login",
      "https://api.test/api/auth/login",
    ]) {
      expect(isAuthEndpoint({ url, baseURL }, endpoints, baseURL)).toBe(false);
    }
    expect(
      isAuthEndpoint(
        { url: "/auth/login", baseURL: "https://other.test/gateway/api" },
        endpoints,
        baseURL,
      ),
    ).toBe(false);
    expect(
      isAuthEndpoint(
        { url: "/auth/refresh", baseURL: "/api" },
        endpoints,
        "/api",
      ),
    ).toBe(true);
  });

  test("student transport refreshes a query lookalike without unauthorized event", async () => {
    const originalAdapter = apiClient.defaults.adapter;
    const unauthorized = vi.fn();
    window.addEventListener("unauthorized", unauthorized);
    sessionStorage.setItem("trstprep_has_session", "1");
    setSessionActive(true);
    const url = "/api/search/questions?next=/api/auth/login";
    const adapter = vi.fn(async (config) => {
      if (config.url === "/api/auth/refresh") return response(config);
      if (!config._authRefreshAttempted) throw axiosError(config, 419);
      return response(config);
    });
    apiClient.defaults.adapter = adapter;
    try {
      await expect(apiClient.get(url)).resolves.toMatchObject({ status: 200 });
      expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([
        url,
        "/api/auth/refresh",
        url,
      ]);
      expect(unauthorized).not.toHaveBeenCalled();
    } finally {
      apiClient.defaults.adapter = originalAdapter;
      sessionStorage.removeItem("trstprep_has_session");
      setSessionActive(false);
      window.removeEventListener("unauthorized", unauthorized);
    }
  });

  test.each([401, 419])(
    "cancels late old-generation %s without refreshing or logging out",
    async (status) => {
      let releaseOld;
      const oldGate = new Promise((resolve) => {
        releaseOld = resolve;
      });
      const adapter = vi.fn(async (config) => {
        if (config.url === "/api/old") {
          await oldGate;
          throw axiosError(config, status);
        }
        return response(config);
      });
      const { client, onAuthFailure } = makeClient(adapter);
      const old = client.get("/api/old");
      const canceled = expect(old).rejects.toMatchObject({
        code: "ERR_CANCELED",
      });
      await vi.waitFor(() => expect(adapter).toHaveBeenCalledTimes(1));
      client.resetAuthState();
      await client.post("/api/auth/login", {});
      releaseOld();
      await canceled;
      expect(adapter.mock.calls.map(([config]) => config.url)).toEqual([
        "/api/old",
        "/api/auth/login",
      ]);
      expect(onAuthFailure).not.toHaveBeenCalled();
    },
  );

  test.each(["success", "401"])(
    "old refresh settling with %s cannot alter new generation queue or token",
    async (outcome) => {
      let releaseOld, releaseNew;
      const oldGate = new Promise((resolve) => {
        releaseOld = resolve;
      });
      const newGate = new Promise((resolve) => {
        releaseNew = resolve;
      });
      const calls = [];
      let refreshes = 0;
      const { client, onAuthFailure } = makeClient(async (config) => {
        calls.push([config.url, config.headers.Authorization]);
        if (config.url === "/api/auth/refresh") {
          const refresh = ++refreshes;
          if (refresh === 1) {
            await oldGate;
            if (outcome === "401") throw axiosError(config, 401);
            return response(config, {
              data: { token: "old-fixture", csrfToken: "old-csrf" },
            });
          }
          if (refresh === 2) {
            await newGate;
            return response(config, {
              data: { token: "new-fixture", csrfToken: "new-csrf" },
            });
          }
          throw new Error("Unexpected refresh");
        }
        if (config.url === "/api/auth/login") return response(config);
        if (!config._authRefreshAttempted) throw axiosError(config, 401);
        return response(config);
      });
      // Independently exercise the per-instance state machine without relying
      // on whether this test environment implements the cross-tab Web Lock.
      const locks = { request: (_name, _options, callback) => callback() };
      const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
      Object.defineProperty(navigator, "locks", {
        configurable: true,
        value: locks,
      });
      try {
        const old = client.get("/api/old");
        const oldCanceled = expect(old).rejects.toMatchObject({
          code: "ERR_CANCELED",
        });
        await vi.waitFor(() => expect(refreshes).toBe(1));
        const oldWaiter = client.get("/api/old-waiter");
        const waiterCanceled = expect(oldWaiter).rejects.toMatchObject({
          code: "ERR_CANCELED",
        });
        await vi.waitFor(() =>
          expect(calls.some(([url]) => url === "/api/old-waiter")).toBe(true),
        );
        client.resetAuthState();
        await waiterCanceled;
        await client.post("/api/auth/login", {});
        const newLeader = client.get("/api/new");
        await vi.waitFor(() => expect(refreshes).toBe(2));
        const newWaiter = client.get("/api/new-waiter");
        const newResults = Promise.all([newLeader, newWaiter]);
        // Attach a handler immediately so a buggy early rejection is captured.
        const checked = expect(newResults).resolves.toHaveLength(2);
        await vi.waitFor(() =>
          expect(calls.some(([url]) => url === "/api/new-waiter")).toBe(true),
        );
        releaseOld();
        await oldCanceled;
        expect(refreshes).toBe(2);
        expect(getCsrfToken()).not.toBe("old-csrf");
        expect(localStorage.getItem("trstprep_last_refresh_timestamp")).toBe(
          "0",
        );
        expect(onAuthFailure).not.toHaveBeenCalled();
        const newThird = client.get("/api/new-third");
        const thirdChecked = expect(newThird).resolves.toMatchObject({
          status: 200,
        });
        await vi.waitFor(() =>
          expect(calls.some(([url]) => url === "/api/new-third")).toBe(true),
        );
        expect(refreshes).toBe(2);
        releaseNew();
        await checked;
        await thirdChecked;
        expect(getCsrfToken()).toBe("new-csrf");
        expect(
          calls
            .filter(([url]) => url.startsWith("/api/old"))
            .map(([url]) => url),
        ).toEqual(["/api/old", "/api/old-waiter"]);
        for (const url of ["/api/new", "/api/new-waiter", "/api/new-third"]) {
          expect(calls.filter(([path]) => path === url)).toEqual([
            [url, undefined],
            [url, "Bearer new-fixture"],
          ]);
        }
        expect(onAuthFailure).not.toHaveBeenCalled();
      } finally {
        releaseOld();
        releaseNew();
        if (originalLocks)
          Object.defineProperty(navigator, "locks", originalLocks);
        else delete navigator.locks;
      }
    },
  );

  test("obsolete Web Lock callback cannot start refresh after a reset", async () => {
    let acquired;
    const requests = [];
    const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: (_name, _options, callback) =>
          new Promise((resolve, reject) => {
            acquired = () =>
              Promise.resolve().then(callback).then(resolve, reject);
          }),
      },
    });
    const { client, onAuthFailure } = makeClient(async (config) => {
      requests.push(config.url);
      if (config.url === "/api/old") throw axiosError(config, 401);
      return response(config);
    });
    try {
      const old = client.get("/api/old");
      const canceled = expect(old).rejects.toMatchObject({
        code: "ERR_CANCELED",
      });
      await vi.waitFor(() => expect(acquired).toBeTypeOf("function"));
      client.resetAuthState();
      await client.post("/api/auth/login", {});
      await acquired();
      await canceled;
      expect(requests).toEqual(["/api/old", "/api/auth/login"]);
      expect(onAuthFailure).not.toHaveBeenCalled();
    } finally {
      if (originalLocks)
        Object.defineProperty(navigator, "locks", originalLocks);
      else delete navigator.locks;
    }
  });

  test("drains all queued requests after a single cookie-only refresh", async () => {
    const visits = new Map();
    let refreshCalls = 0;
    let resumeRefresh;
    const refreshGate = new Promise((resolve) => {
      resumeRefresh = resolve;
    });
    const { client } = makeClient(async (config) => {
      if (config.url === "/api/auth/refresh") {
        refreshCalls += 1;
        await refreshGate;
        return response(config);
      }
      const count = 1 + (visits.get(config.url) ?? 0);
      visits.set(config.url, count);
      if (count === 1) throw axiosError(config, 401);
      expect(config.headers.Authorization).toBeUndefined();
      return response(config);
    });

    const a = client.get("/api/fixture-a", {
      headers: { Authorization: "Bearer stale-a" },
    });
    const b = client.get("/api/fixture-b", {
      headers: { Authorization: "Bearer stale-b" },
    });
    await vi.waitFor(() => {
      expect(visits.size).toBe(2);
      expect(refreshCalls).toBe(1);
    });
    resumeRefresh();
    await Promise.all([a, b]);
    expect([...visits.values()]).toEqual([2, 2]);
    expect(refreshCalls).toBe(1);
  });

  test("browser mode ignores legacy response bearer tokens but rotates CSRF", async () => {
    let attempts = 0;
    const { client } = makeClient(
      async (config) => {
        if (config.url === "/api/auth/refresh") {
          return response(config, {
            data: { token: "legacy-token", csrfToken: "rotated-csrf" },
          });
        }
        if (++attempts === 1) throw axiosError(config, 401);
        expect(config.headers.Authorization).toBeUndefined();
        expect(config.headers["X-CSRF-Token"]).toBe("rotated-csrf");
        return response(config);
      },
      vi.fn(),
      { allowBearerRefresh: false },
    );

    await client.post(
      "/api/protected",
      {},
      { headers: { Authorization: "Bearer previous" } },
    );
    expect(attempts).toBe(2);
  });

  test("does not repeatedly refresh when the retried request is still unauthorized", async () => {
    let protectedCalls = 0;
    let refreshCalls = 0;

    const { client, onAuthFailure } = makeClient(async (config) => {
      if (config.url === "/api/protected") {
        protectedCalls += 1;
        throw axiosError(config, 401);
      }

      if (config.url === "/api/auth/refresh") {
        refreshCalls += 1;
        return response(config, {
          success: true,
          data: { csrfToken: "csrf-after-refresh" },
        });
      }

      throw new Error(`Unexpected request: ${config.url}`);
    });

    await expect(client.get("/api/protected")).rejects.toThrow("Unauthorized");

    expect(protectedCalls).toBe(2);
    expect(refreshCalls).toBe(1);
    expect(getCsrfToken()).toBe("csrf-after-refresh");
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
  });

  test("rejects protocol-relative URLs to prevent SSRF and token leakage (SEC-API-03)", async () => {
    expect(isValidApiEndpoint("//attacker.com/api")).toBe(false);
    expect(isValidApiEndpoint("/\\attacker.com/api")).toBe(false);
    expect(isValidApiEndpoint("\\\\attacker.com/api")).toBe(false);
    expect(isValidApiEndpoint("/api/protected")).toBe(true);

    const { client } = makeClient(async (config) => response(config));

    await expect(client.get("//attacker.com/api")).rejects.toThrow(
      /Invalid request URL/,
    );
    await expect(client.get("/\\attacker.com/api")).rejects.toThrow(
      /Invalid request URL/,
    );
  });

  test("guards Web Storage token by default and respects allowStorageToken opt-in (SEC-CLIENT-05)", async () => {
    sessionStorage.setItem("trstprep_token", "untrusted-storage-token");

    let capturedHeaders = null;
    const { client: defaultClient } = makeClient(async (config) => {
      capturedHeaders = config.headers;
      return response(config);
    });

    await defaultClient.get("/api/test");
    // Default client must NOT inject untrusted storage token
    expect(capturedHeaders["Authorization"]).toBeUndefined();

    // Opt-in client explicitly allows storage token
    const optInClient = createApiClient({
      baseURL: "http://api.test",
      allowStorageToken: true,
    });
    optInClient.defaults.adapter = async (config) => {
      capturedHeaders = config.headers;
      return response(config);
    };

    await optInClient.get("/api/test");
    expect(capturedHeaders["Authorization"]).toBe(
      "Bearer untrusted-storage-token",
    );

    sessionStorage.removeItem("trstprep_token");
  });

  test("reuses fresh sibling-tab refresh without re-issuing duplicate refresh request (SEC-API-01)", async () => {
    let refreshCalls = 0;
    let protectedCalls = 0;

    const { client } = makeClient(async (config) => {
      if (config.url === "/api/protected") {
        protectedCalls += 1;
        if (protectedCalls === 1) throw axiosError(config, 401);
        return response(config, { success: true, data: { value: 99 } });
      }
      if (config.url === "/api/auth/refresh") {
        refreshCalls += 1;
        return response(config, { success: true });
      }
      throw new Error(`Unexpected request: ${config.url}`);
    });

    // Simulate sibling tab having refreshed concurrently just now
    localStorage.setItem(
      "trstprep_last_refresh_timestamp",
      String(Date.now() + 100),
    );

    const result = await client.get("/api/protected");
    expect(result.data.data.value).toBe(99);
    // Refresh should have been skipped because sibling tab already refreshed
    expect(refreshCalls).toBe(0);
    expect(protectedCalls).toBe(2);

    localStorage.removeItem("trstprep_last_refresh_timestamp");
  });
});

describe("CSRF recovery retry", () => {
  afterEach(() => {
    clearCsrfToken();
    vi.restoreAllMocks();
  });
  function csrfError(config, code = "INVALID_CSRF_TOKEN") {
    const err = axiosError(config, 403, {
      success: false,
      code,
      message: "Invalid CSRF token",
    });
    err.response.headers["x-csrf-token"] = "recovered-session-token";
    return err;
  }

  test("retries only the explicitly rejected request once with the fresh CSRF token", async () => {
    let calls = 0;
    const { client } = makeClient(async (config) => {
      calls++;
      if (calls === 1) throw csrfError(config);
      expect(config.headers["X-CSRF-Token"]).toBe("recovered-session-token");
      return response(config);
    });
    await expect(
      client.put("/api/tests/973/autosave", { clientSeq: 1 }),
    ).resolves.toBeDefined();
    expect(calls).toBe(2);
  });

  test("retains only bounded correlation metadata on a generic 403 and does not retry", async () => {
    let calls = 0;
    const { client } = makeClient(async (config) => {
      calls++;
      const error = axiosError(config, 403, {
        message: "sensitive response body",
        code: "UNRECOGNIZED_SECRET",
      });
      error.response.headers = {
        "X-Request-Id": "request-abc-123",
        "x-vercel-id": "bom1::abc-123",
        "x-vercel-error": "EDGE_FUNCTION_INVOCATION_FAILED",
        "x-csrf-token": "secret-csrf",
        "set-cookie": "session=secret",
      };
      throw error;
    });
    await expect(client.put("/api/tests/994/submit", {})).rejects.toMatchObject(
      {
        status: 403,
        diagnostics: {
          status: 403,
          requestId: "request-abc-123",
          vercelId: "bom1::abc-123",
          vercelError: "EDGE_FUNCTION_INVOCATION_FAILED",
        },
      },
    );
    expect(calls).toBe(1);
  });

  test("drops unsafe diagnostic header values and accepts known backend codes", async () => {
    const { client } = makeClient(async (config) => {
      const error = axiosError(config, 403, { code: "PRO_REQUIRED" });
      error.response.headers = {
        "x-request-id": "x".repeat(129),
        "x-vercel-id": "bad/header",
        "x-vercel-error": "<html>response</html>",
      };
      throw error;
    });
    try {
      await client.put("/api/tests/994/submit", {});
      throw new Error("unexpected success");
    } catch (error) {
      expect(error.diagnostics).toEqual({ status: 403, code: "PRO_REQUIRED" });
    }
  });

  test("does not retry repeated CSRF rejection or unrelated forbidden responses", async () => {
    for (const [code, expected] of [
      ["INVALID_CSRF_TOKEN", 2],
      ["PRO_REQUIRED", 1],
    ]) {
      let calls = 0;
      const { client } = makeClient(async (config) => {
        calls++;
        throw csrfError(config, code);
      });
      await expect(
        client.put("/api/tests/973/autosave", {}),
      ).rejects.toBeDefined();
      expect(calls).toBe(expected);
    }
  });

  test("does not replay after session generation changes", async () => {
    let calls = 0;
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const { client } = makeClient(async (config) => {
      calls++;
      await gate;
      throw csrfError(config);
    });
    const pending = client.put("/api/tests/973/autosave", {});
    const checked = expect(pending).rejects.toBeDefined();
    await vi.waitFor(() => expect(calls).toBe(1));
    client.resetAuthState();
    release();
    await checked;
    expect(calls).toBe(1);
  });
});
