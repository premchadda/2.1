// Behavior shared by the learner client and the admin transport. Session
// identity, base URLs, auth retries and error mapping stay in their callers.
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
