/**
 * tests/e2e/harness/apiClient.js
 * Opaque-box HTTP client agent supporting role-based identities, JWT headers, and CSRF protection.
 */

import {
  TEST_JWT_SECRET,
  TEST_STUDENT_USER,
  TEST_PRO_USER,
  TEST_ADMIN_USER,
  TEST_SUPER_ADMIN_USER,
  signJwt,
} from "../fixtures/authTokens.js";
import { sessionIdForUser } from "./authFixture.js";

function mintFixtureToken(baseUser, overrides = null) {
  const merged = overrides ? { ...baseUser, ...overrides } : { ...baseUser };
  if (!merged.sessionId && merged.id !== undefined && merged.id !== null) {
    merged.sessionId = sessionIdForUser(merged.id);
  }
  // Always read JWT_SECRET dynamically so tokens match env loaded after import
  const secret = process.env.JWT_SECRET || TEST_JWT_SECRET;
  return signJwt(merged, secret);
}

export let DEFAULT_API_BASE =
  process.env.API_BASE_URL || "http://127.0.0.1:5001";

export class ApiClient {
  constructor(options = {}) {
    this.baseUrl = options.baseUrl || DEFAULT_API_BASE;
    this.token = options.token || null;
    this.csrfToken = options.csrfToken || "test-csrf-token-12345";
    this.customHeaders = options.headers || {};
  }

  setBaseUrl(url) {
    this.baseUrl = url;
    DEFAULT_API_BASE = url;
  }

  withToken(token) {
    return new ApiClient({
      baseUrl: this.baseUrl,
      token,
      csrfToken: this.csrfToken,
      headers: { ...this.customHeaders },
    });
  }

  withHeaders(headers) {
    return new ApiClient({
      baseUrl: this.baseUrl,
      token: this.token,
      csrfToken: this.csrfToken,
      headers: { ...this.customHeaders, ...headers },
    });
  }

  asAnonymous() {
    return new ApiClient({
      baseUrl: this.baseUrl,
      token: null,
      csrfToken: null,
      headers: { ...this.customHeaders },
    });
  }

  asStudent(overrides = null) {
    return this.withToken(mintFixtureToken(TEST_STUDENT_USER, overrides));
  }

  asProUser(overrides = null) {
    return this.withToken(
      mintFixtureToken(TEST_PRO_USER, { is_pro: true, ...overrides }),
    );
  }

  asAdmin(overrides = null) {
    return this.withToken(mintFixtureToken(TEST_ADMIN_USER, overrides));
  }

  asSuperAdmin(overrides = null) {
    return this.withToken(mintFixtureToken(TEST_SUPER_ADMIN_USER, overrides));
  }

  async request(method, path, options = {}) {
    const url = new URL(
      path.startsWith("http") ? path : `${this.baseUrl}${path}`,
    );
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        if (value !== undefined && value !== null) {
          url.searchParams.append(key, String(value));
        }
      }
    }

    const headers = {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...this.customHeaders,
      ...options.headers,
    };

    if (this.token) {
      headers["Authorization"] = `Bearer ${this.token}`;
    }
    const hasExplicitCsrf = Object.keys(headers).some(
      (k) => k.toLowerCase() === "x-csrf-token",
    );
    if (
      !hasExplicitCsrf &&
      this.csrfToken &&
      ["POST", "PUT", "DELETE", "PATCH"].includes(method.toUpperCase())
    ) {
      headers["x-csrf-token"] = this.csrfToken;
    }

    const fetchOptions = {
      method: method.toUpperCase(),
      headers,
    };

    if (
      options.body &&
      ["POST", "PUT", "DELETE", "PATCH"].includes(method.toUpperCase())
    ) {
      fetchOptions.body =
        typeof options.body === "string"
          ? options.body
          : JSON.stringify(options.body);
    }

    try {
      const response = await fetch(url.toString(), fetchOptions);
      const text = await response.text();
      let body;
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }

      return {
        status: response.status,
        ok: response.ok,
        headers: response.headers,
        body,
        data: body?.data !== undefined ? body.data : body,
      };
    } catch (networkError) {
      throw new Error(
        `[apiClient] Network request failed (${method} ${path}): ${networkError.message}`,
      );
    }
  }

  get(path, options = {}) {
    return this.request("GET", path, options);
  }

  post(path, body = null, options = {}) {
    return this.request("POST", path, { ...options, body });
  }

  put(path, body = null, options = {}) {
    return this.request("PUT", path, { ...options, body });
  }

  delete(path, options = {}) {
    return this.request("DELETE", path, options);
  }
}

export const apiClient = new ApiClient();
