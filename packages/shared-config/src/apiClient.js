/**
 * Framework-agnostic API client factory.
 *
 * Builds an axios instance pre-wired with:
 *   - CSRF interceptor (uses the shared getCsrfToken/setCsrfToken store)
 *   - a response interceptor mapping errors to the shared error classes
 *   - 401/419 token-refresh handling with a request queue
 *   - isCancel pass-through
 *
 * @param {object} [options]
 * @param {string} [options.baseURL=""] - API base URL. Empty string keeps
 *   same-origin relative requests (warns once via console so misconfigured
 *   envs are visible without breaking same-origin deploys).
 * @param {boolean} [options.captureCsrfOnError=true] - Capture rotated CSRF
 *   tokens from error responses (rotation capture is strictly beneficial;
 *   worst case an extra setCsrfToken). Defaults to true.
 */
import axios from "axios";
import {
  DataError,
  NetworkError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  ForbiddenError,
  RateLimitError,
} from "./errors.js";
import { setCsrfToken } from "./csrf-token-store.js";
import {
  attachCsrfToken,
  clearMultipartContentType,
  createRefreshQueue,
  hasUnsafeApiUrlPrefix,
  isAuthEndpoint,
  readResponseCsrfToken,
} from "./apiTransport.js";
export { isValidApiEndpoint } from "./apiTransport.js";
export {
  DataError,
  NetworkError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  ForbiddenError,
  RateLimitError,
};
export const isCancel = axios.isCancel;

// Safe storage access — typeof-guarded + try/catch so SSR/Node (no
// localStorage/sessionStorage globals) degrades to undefined instead of
// throwing a ReferenceError.
function safeStorageGet(store, key) {
  try {
    if (typeof store === "undefined" || store == null) return undefined;
    return store.getItem(key);
  } catch {
    return undefined;
  }
}
function safeStorageSet(store, key, value) {
  try {
    if (typeof store === "undefined" || store == null) return;
    store.setItem(key, value);
  } catch {
    // ignore quota / blocked-storage failures
  }
}
function getSessionStore() {
  return typeof sessionStorage !== "undefined" ? sessionStorage : undefined;
}
function getLocalStore() {
  return typeof localStorage !== "undefined" ? localStorage : undefined;
}

// SEC-API-01: Cross-tab refresh synchronization constants and helpers
const REFRESH_LOCK_NAME = "trstprep_auth_refresh";
const REFRESH_TIMESTAMP_KEY = "trstprep_last_refresh_timestamp";
const REFRESH_GRACE_WINDOW_MS = 10000; // 10s grace window for sibling tab refresh

function getLastRefreshTimestamp() {
  const ts = safeStorageGet(getLocalStore(), REFRESH_TIMESTAMP_KEY);
  return ts ? parseInt(ts, 10) : 0;
}

function setLastRefreshTimestamp(ts = Date.now()) {
  safeStorageSet(getLocalStore(), REFRESH_TIMESTAMP_KEY, String(ts));
}

// Extract a human-readable message from an error response body.
//
// The backend is not consistent about the key it uses. Most routes answer
// with `{ success: false, error: "<message>" }` — api/routes/practice.js uses
// `error:` 121 times vs `message:` 3 times — while a minority use
// `{ message: "..." }`, and the documented error envelope is
// `{ success: false, error: { message, code, field } }`.
//
// Preference order: `message` → string `error` → `error.message` → the
// transport-level fallback (axios' own message). Without the `error` key every
// real backend failure degrades to "Request failed with status code 4xx".
// Object-shaped `error` values are unwrapped to `.message` so a message is
// never rendered as "[object Object]".
function extractErrorMessage(data, fallback) {
  if (data && typeof data === "object") {
    if (typeof data.message === "string" && data.message) return data.message;
    const err = data.error;
    if (typeof err === "string" && err) return err;
    if (
      err &&
      typeof err === "object" &&
      typeof err.message === "string" &&
      err.message
    )
      return err.message;
  }
  return fallback;
}

// Retain only bounded correlation metadata when Axios errors are replaced.
const diagnosticCodes = new Set([
  "INVALID_CSRF_TOKEN",
  "PRO_REQUIRED",
  "AUTH_REQUIRED",
  "TEST_NOT_FOUND",
  "TIMING_CONFIGURATION_INVALID",
  "SECTION_CHANGED",
  "NAVIGATION_RESTRICTED",
  "INVALID_SECTION_TRANSITION",
  "TEST_NOT_AVAILABLE",
  "TEST_UNAVAILABLE",
  "SESSION_HANDED_OFF",
  "ATTEMPT_CLOSED",
  "ATTEMPT_PAUSED",
  "TEST_EXPIRED",
  "ATTEMPT_ID_REQUIRED",
  "TIMESPENT_REQUIRED",
  "REVISION_UNAVAILABLE",
  "TIMING_VALIDATION_UNAVAILABLE",
  "SECTION_NOT_STARTED",
  "SECTION_EXPIRED",
  "ATTEMPT_LIMIT_REACHED",
  "LIVE_TEST_NOT_STARTED",
  "LIVE_TEST_EXPIRED",
]);
function responseDiagnostics(response) {
  const headers = response?.headers;
  const header = (key) =>
    headers?.get?.(key) ??
    Object.entries(headers || {}).find(
      ([name]) => name.toLowerCase() === key,
    )?.[1];
  const identifier = (value) =>
    typeof value === "string" && /^[A-Za-z0-9:_-]{1,128}$/.test(value)
      ? value
      : undefined;
  const code = response?.data?.code ?? response?.data?.error?.code;
  const vercelError = header("x-vercel-error");
  return {
    ...(Number.isInteger(response?.status) &&
    response.status >= 100 &&
    response.status <= 599
      ? { status: response.status }
      : {}),
    ...(diagnosticCodes.has(code) ? { code } : {}),
    ...(identifier(header("x-request-id"))
      ? { requestId: identifier(header("x-request-id")) }
      : {}),
    ...(identifier(header("x-vercel-id"))
      ? { vercelId: identifier(header("x-vercel-id")) }
      : {}),
    ...(typeof vercelError === "string" && /^[A-Z0-9_]{1,64}$/.test(vercelError)
      ? { vercelError }
      : {}),
  };
}

// Warn-once flag for the empty-baseURL same-origin fallback (see JSDoc).
let warnedEmptyBaseURL = false;
function warnEmptyBaseURLOnce() {
  if (warnedEmptyBaseURL) return;
  warnedEmptyBaseURL = true;
  try {
    if (typeof console !== "undefined" && console.warn) {
      console.warn(
        "createApiClient: baseURL is empty — using same-origin relative requests. " +
          "Set baseURL (VITE_API_URL) if the API lives on a different origin.",
      );
    }
  } catch {
    // ignore console failures
  }
}

export function createApiClient(options = {}) {
  const {
    baseURL = "",
    timeout = 30000,
    headers,
    withCredentials = true,
    authEndpoints = ["/auth/login", "/auth/register", "/auth/refresh"],
    refreshUrl = "/auth/refresh",
    // Optional predicate: when it returns false there is no session evidence,
    // so a 401 must not trigger a pointless refresh round-trip (guest visits).
    shouldAttemptRefresh = null,
    captureCsrfOnError = true,
    onAuthFailure = null,
    // When true, queued 401-retries replay without the stale bearer token
    // (cookie session is used instead), matching the admin apiClient fix.
    // Set to false to preserve legacy replay behaviour.
    stripAuthOnQueuedReplay = true,
    // SEC-CLIENT-05: Reading unvalidated bearer token from Web Storage is disabled by
    // default so httpOnly cookies remain primary and cannot be overridden by rogue scripts.
    allowStorageToken = false,
    // Web apps opt out even when rolling out against an older backend that
    // still includes a token in its refresh JSON response.
    allowBearerRefresh = true,
  } = options;
  const baseHeaders = headers || { "Content-Type": "application/json" };
  // Empty baseURL keeps same-origin relative requests (documented default);
  // warn once so a missing env is visible without breaking same-origin deploys.
  if (!baseURL) warnEmptyBaseURLOnce();
  const instance = axios.create({
    baseURL,
    timeout,
    headers: baseHeaders,
    withCredentials,
  });

  instance.interceptors.request.use(
    (config) => {
      if (hasUnsafeApiUrlPrefix(config.url)) {
        return Promise.reject(
          new ValidationError(`Invalid request URL: ${config.url}`, {
            url: config.url,
          }),
        );
      }

      // A retry carries the generation captured by its original request.
      // Never overwrite it: a reset between scheduling and dispatch must
      // cancel the old request instead of sending it as the new account.
      if (isStaleGeneration(config)) return Promise.reject(staleSessionError());
      config._csrfAuthGeneration ??= authGeneration;

      clearMultipartContentType(config);
      if (!config.headers["X-Client-App"] && !config.headers["x-client-app"]) {
        config.headers["X-Client-App"] =
          headers?.["X-Client-App"] ||
          headers?.["x-client-app"] ||
          "trstprep-web";
      }
      // SEC-CLIENT-05: Only read bearer token from Web Storage if explicitly opted-in.
      // In cookie-first auth, httpOnly cookies are authoritative and reading untrusted
      // Web Storage tokens risks token injection / hijacking.
      if (
        allowStorageToken &&
        !config.headers["Authorization"] &&
        !config.headers["authorization"]
      ) {
        const token =
          safeStorageGet(getSessionStore(), "trstprep_token") ||
          safeStorageGet(getSessionStore(), "trstprep_auth_token") ||
          safeStorageGet(getLocalStore(), "trstprep_token") ||
          safeStorageGet(getLocalStore(), "trstprep_auth_token");
        if (token) config.headers["Authorization"] = `Bearer ${token}`;
      }
      attachCsrfToken(config);
      return config;
    },
    (error) => Promise.reject(new NetworkError("Request setup failed", error)),
  );

  // ---- Refresh queue (shared by concurrent 401/419s) ----
  let isRefreshing = false;
  const refreshQueue = createRefreshQueue();
  // Last successfully rotated bearer token — applied to queued replays so
  // they do not retry with the expired token that triggered the 401.
  let lastRefreshedToken = null;
  // Bumped by resetAuthState(). An in-flight refresh compares the generation it
  // started with against the current one, so a refresh that completes *after*
  // a logout / account switch discards its rotated token instead of replaying
  // the previous session's bearer.
  let authGeneration = 0;
  const isStaleGeneration = (config) =>
    config?._csrfAuthGeneration != null &&
    config._csrfAuthGeneration !== authGeneration;
  // Session replacement is cancellation, not an authentication failure.
  // Callers must not interpret an obsolete request as a 401 on the new
  // session (e.g. the provider's explicit refresh tears down on 401/419).
  const staleSessionError = () =>
    new axios.CanceledError("Session changed — request canceled");

  /**
   * Clears every piece of per-instance auth state held by this client:
   * the cached rotated bearer token, the in-flight refresh flag, the
   * generation counter, and anything parked on the refresh queue.
   *
   * WHY this exists — the backend prefers the `Authorization` header over the
   * httpOnly session cookie (see apps/backend/src/middleware/auth.middleware.js),
   * so a bearer token retained from a *previous* login wins over the cookie of
   * the account that just signed in. Without an explicit reset, a queued
   * 401-replay triggered after a logout re-injects the old account's token:
   * a cross-account stale-token leak. Call this on logout and before any
   * login / account switch.
   *
   * Fully optional and non-breaking: consumers that never call it keep the
   * previous behaviour exactly. Pending queued replays are rejected (not
   * orphaned) so no promise is left hanging forever.
   */
  const resetAuthState = () => {
    authGeneration += 1;
    lastRefreshedToken = null;
    isRefreshing = false;
    setLastRefreshTimestamp(0);
    refreshQueue.finish(staleSessionError());
  };

  const applyReplayAuth = (requestConfig) => {
    requestConfig.headers = requestConfig.headers || {};
    if (lastRefreshedToken) {
      requestConfig.headers["Authorization"] = `Bearer ${lastRefreshedToken}`;
    } else if (stripAuthOnQueuedReplay && requestConfig.headers) {
      // Cookie-only refresh returns no bearer token. Do not replay an
      // expired bearer token — drop it so the httpOnly cookie session is used.
      delete requestConfig.headers["Authorization"];
      delete requestConfig.headers["authorization"];
    }
  };
  const captureRotatedCsrf = (response) => {
    if (
      !response ||
      (response.config?._csrfAuthGeneration != null &&
        response.config._csrfAuthGeneration !== authGeneration)
    )
      return;
    const csrfToken = readResponseCsrfToken(response);
    if (csrfToken) setCsrfToken(csrfToken);
  };

  instance.interceptors.response.use(
    (response) => {
      if (isStaleGeneration(response.config))
        return Promise.reject(staleSessionError());
      captureRotatedCsrf(response);
      return response;
    },
    async (error) => {
      if (axios.isCancel(error)) return Promise.reject(error);
      if (error instanceof DataError || error instanceof NetworkError) {
        return Promise.reject(error);
      }
      const originalRequest = error.config;
      if (isStaleGeneration(originalRequest ?? error.response?.config))
        return Promise.reject(staleSessionError());
      if (captureCsrfOnError) captureRotatedCsrf(error.response);
      const status = error.response?.status;
      const url = originalRequest?.url;

      // The server rejected this mutation BEFORE running its handler. Retry
      // exactly once with the recovery header, never an arbitrary 403 or a
      // response from another account generation.
      const recoveryCsrf =
        error.response?.headers?.["x-csrf-token"] ||
        error.response?.headers?.["X-CSRF-Token"];
      if (
        status === 403 &&
        error.response?.data?.code === "INVALID_CSRF_TOKEN" &&
        recoveryCsrf &&
        originalRequest?._csrfAuthGeneration === authGeneration &&
        !originalRequest._csrfRetry &&
        !originalRequest.signal?.aborted &&
        originalRequest.baseURL === baseURL &&
        typeof url === "string" &&
        url.startsWith("/") &&
        !hasUnsafeApiUrlPrefix(url) &&
        /^(post|put|patch|delete)$/i.test(originalRequest.method || "")
      ) {
        originalRequest._csrfRetry = true;
        setCsrfToken(recoveryCsrf);
        return instance(originalRequest);
      }

      const toAuthError = (err) => {
        // Mirror the refresh-failure typing: 401/419 surfaces as
        // AuthenticationError (carries .status) instead of the raw axios error.
        const st = err?.response?.status ?? status;
        const typed = new AuthenticationError(
          extractErrorMessage(
            err?.response?.data,
            err?.message || "Session expired — please sign in again",
          ),
          err?.response?.data ?? null,
        );
        if (typed.status === undefined && st) typed.status = st;
        typed.diagnostics = responseDiagnostics(err?.response);
        return typed;
      };

      if (status === 401 || status === 419) {
        const authRequest = isAuthEndpoint(
          originalRequest,
          authEndpoints,
          baseURL,
        );
        if (
          !authRequest &&
          typeof shouldAttemptRefresh === "function" &&
          !shouldAttemptRefresh()
        ) {
          const typed = toAuthError(error);
          onAuthFailure?.(typed, { isRefreshFailure: false });
          return Promise.reject(typed);
        }
        if (authRequest) {
          const typed = toAuthError(error);
          onAuthFailure?.(typed, { isRefreshFailure: false });
          return Promise.reject(typed);
        }
        if (originalRequest?._authRefreshAttempted) {
          const typed = toAuthError(error);
          onAuthFailure?.(typed, { isRefreshFailure: false });
          return Promise.reject(typed);
        }
        originalRequest._authRefreshAttempted = true;
        const requestTimestamp = Date.now();
        if (!isRefreshing) {
          isRefreshing = true;
          const refreshGeneration = authGeneration;

          const executeRefresh = async () => {
            // A previously queued Web Lock can be acquired after logout.
            // The new generation owns the queue/flag; the obsolete task
            // may neither initiate refresh nor change them.
            if (authGeneration !== refreshGeneration)
              return Promise.reject(staleSessionError());
            // SEC-API-01: Check if sibling tab already completed refresh while this tab
            // was queued or waiting to acquire the Web Lock.
            const lastRefresh = getLastRefreshTimestamp();
            if (lastRefresh && lastRefresh >= requestTimestamp) {
              isRefreshing = false;
              refreshQueue.finish(null);
              applyReplayAuth(originalRequest);
              return instance(originalRequest);
            }

            try {
              const refreshRes = await instance.post(
                refreshUrl,
                {},
                {
                  _authRefreshAttempted: true,
                  _csrfAuthGeneration: refreshGeneration,
                },
              );
              // resetAuthState() ran while this refresh was in flight (logout /
              // account switch). The rotated token belongs to the previous
              // session — discard it rather than replaying a stale bearer, and
              // let the caller establish the new session instead.
              if (authGeneration !== refreshGeneration)
                return Promise.reject(staleSessionError());
              // Mark successful refresh time for sibling tabs
              setLastRefreshTimestamp(Date.now());

              const newAccessToken = allowBearerRefresh
                ? refreshRes?.data?.data?.token || refreshRes?.data?.token
                : null;
              lastRefreshedToken = newAccessToken || null;
              if (newAccessToken) {
                originalRequest.headers = originalRequest.headers || {};
                originalRequest.headers["Authorization"] =
                  `Bearer ${newAccessToken}`;
              } else if (originalRequest.headers) {
                // Cookie-only refresh returns no bearer token. Do not replay an expired bearer token.
                delete originalRequest.headers["Authorization"];
                delete originalRequest.headers["authorization"];
              }
              isRefreshing = false;
              refreshQueue.finish(null);
              return instance(originalRequest);
            } catch (refreshError) {
              // A reset during the in-flight refresh already cleared the auth
              // state; do not clobber the *new* session's refresh flag or queue.
              if (authGeneration !== refreshGeneration)
                return Promise.reject(staleSessionError());
              isRefreshing = false;
              // The rotated token (if any) failed — drop it so later auth
              // state reads fall back to the cookie session / re-login.
              lastRefreshedToken = null;
              const refreshStatus = refreshError?.response?.status;
              const typedRefreshError =
                refreshStatus === 401 || refreshStatus === 419
                  ? new AuthenticationError(
                      extractErrorMessage(
                        refreshError?.response?.data,
                        refreshError?.message ||
                          "Session expired — please sign in again",
                      ),
                      refreshError?.response?.data ?? null,
                    )
                  : refreshError;
              if (typedRefreshError.status === undefined && refreshStatus)
                typedRefreshError.status = refreshStatus;
              refreshQueue.finish(typedRefreshError);
              if (refreshStatus === 401 || refreshStatus === 419)
                onAuthFailure?.(typedRefreshError, { isRefreshFailure: true });
              return Promise.reject(typedRefreshError);
            }
          };

          // Web Locks API coordination (SEC-API-01)
          if (
            typeof navigator !== "undefined" &&
            navigator?.locks &&
            typeof navigator.locks.request === "function"
          ) {
            let lockEntered = false;
            return navigator.locks
              .request(REFRESH_LOCK_NAME, { mode: "exclusive" }, () => {
                lockEntered = true;
                return executeRefresh();
              })
              .catch((lockError) => {
                // Only acquisition failures belong to this catch; the
                // callback handles its own refresh and replay lifecycle.
                if (
                  !lockEntered &&
                  authGeneration === refreshGeneration &&
                  isRefreshing
                ) {
                  isRefreshing = false;
                  refreshQueue.finish(lockError);
                }
                return Promise.reject(lockError);
              });
          }

          return executeRefresh();
        }
        return refreshQueue.wait().then(() => {
          if (isStaleGeneration(originalRequest))
            return Promise.reject(staleSessionError());
          applyReplayAuth(originalRequest);
          return instance(originalRequest);
        });
      }

      if (error.response) {
        const { status: st, data } = error.response;
        // Backend answers with `error:` (not `message:`) in most routes — read
        // both so the real reason surfaces instead of axios' generic text.
        const message = extractErrorMessage(
          data,
          error.message || "Unknown error",
        );
        let mappedError;
        switch (st) {
          case 400:
          case 422:
            mappedError = new ValidationError(message, data);
            break;
          case 401:
            mappedError = new AuthenticationError(message, data);
            break;
          case 403:
            mappedError = new ForbiddenError(message, data);
            break;
          case 404:
            mappedError = new NotFoundError(message, data);
            break;
          case 429: {
            const retryAfter =
              error.response?.headers?.["retry-after"] ??
              error.response?.headers?.["Retry-After"] ??
              null;
            mappedError = new RateLimitError(message, data, retryAfter);
            break;
          }
          case 500:
            mappedError = new DataError("Server error", "SERVER_ERROR", data);
            break;
          default:
            mappedError = new DataError(message, `HTTP_${st}`, data);
        }
        mappedError.status = st;
        mappedError.diagnostics = responseDiagnostics(error.response);
        return Promise.reject(mappedError);
      }
      if (error.request)
        return Promise.reject(
          new NetworkError(
            "Network error - please check your connection",
            error.request,
          ),
        );
      return Promise.reject(new NetworkError("Request failed", error.message));
    },
  );
  // Opt-in escape hatch for logout / account switch: forget the rotated
  // bearer token, the in-flight refresh flag and the queued replays so a
  // previous account's Authorization header can never outrank the new
  // session's cookie. Consumers that don't call it are unaffected.
  instance.resetAuthState = resetAuthState;
  return instance;
}
export default createApiClient;
