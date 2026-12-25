// Behavior shared by the learner client and the admin transport. Session
// identity, base URLs, auth retries and error mapping stay in their callers.
import axios from "axios";
import { getCsrfToken } from "./csrf-token-store.js";

export function hasUnsafeApiUrlPrefix(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  return (
    trimmed.startsWith("//") ||
    trimmed.startsWith("/\\") ||
    trimmed.startsWith("\\\\") ||
    trimmed.startsWith("\\/")
  );
}

export function isValidApiEndpoint(endpoint) {
  return (
    typeof endpoint === "string" &&
    endpoint.trim().startsWith("/") &&
    !hasUnsafeApiUrlPrefix(endpoint)
  );
}

// Match the actual URL Axios builds (leading slashes do not reset its
// baseURL path), not arbitrary text from a query, fragment or sibling route.
// The configured base, rather than a per-request override, scopes the auth
// endpoints. No request is issued by getUri or URL.
export function isAuthEndpoint(config, authEndpoints, baseURL = "") {
  if (typeof config?.url !== "string" || hasUnsafeApiUrlPrefix(config.url)) {
    return false;
  }
  const origin = globalThis.location?.origin;
  const parsingBase = /^https?:\/\//i.test(origin || "")
    ? origin
    : "https://api.invalid";
  const parse = (url, base, allowAbsoluteUrls) =>
    new URL(
      axios.getUri({ url, baseURL: base, allowAbsoluteUrls }),
      parsingBase,
    );
  try {
    const request = parse(
      config.url,
      config.baseURL ?? baseURL,
      config.allowAbsoluteUrls,
    );
    return authEndpoints.some((endpoint) => {
      const auth = parse(endpoint, baseURL);
      const path = auth.pathname.replace(/\/+$/, "");
      return (
        request.origin === auth.origin &&
        (request.pathname === path || request.pathname.startsWith(path + "/"))
      );
    });
  } catch {
    return false;
  }
}

export function clearMultipartContentType(config) {
  if (typeof FormData !== "undefined" && config.data instanceof FormData) {
    // Axios/browser owns the multipart boundary, not the default JSON header.
    delete config.headers["Content-Type"];
    delete config.headers["content-type"];
  }
}

export function attachCsrfToken(config) {
  if (
    ["POST", "PUT", "DELETE", "PATCH"].includes(config.method?.toUpperCase())
  ) {
    const csrfToken = getCsrfToken();
    if (csrfToken) config.headers["X-CSRF-Token"] = csrfToken;
  }
}

export function readResponseCsrfToken(response) {
  return (
    response?.headers?.["x-csrf-token"] ||
    response?.headers?.["X-CSRF-Token"] ||
    response?.data?.data?.csrfToken ||
    response?.data?.csrfToken
  );
}

export function createRefreshQueue() {
  let pending = [];
  return {
    wait: () =>
      new Promise((resolve, reject) => pending.push({ resolve, reject })),
    finish(error) {
      for (const { resolve, reject } of pending) {
        if (error) reject(error);
        else resolve();
      }
      pending = [];
    },
  };
}
