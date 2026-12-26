// Cookie-only admin HTTP transport. The admin-specific cross-tab lock,
// single CSRF retry, endpoint prefix behavior and error mapping stay local.
import axios from "axios";
import { API_BASE_URL } from "./apiBase.js";
import { withRefreshLock } from "./refreshLock.js";
import {
  ADMIN_USER_CACHE_KEY,
  ADMIN_SESSION_HINT_KEY,
} from "../providers/authSession.js";
import {
  attachCsrfToken,
  clearMultipartContentType,
  clearLegacyAuthStorage,
  createRefreshQueue,
  getCsrfToken,
  hasUnsafeApiUrlPrefix,
  isAuthEndpoint,
  isValidApiEndpoint,
  logger,
  readResponseCsrfToken,
  setCsrfToken,
  DataError,
  NetworkError,
  ValidationError,
  AuthenticationError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
} from "@trstprep/shared-config";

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
    ) {
      return err.message;
    }
  }
  return fallback;
}

const apiUrl = `${API_BASE_URL}/api`;

// Remove bearer credentials persisted by old bundles before any request.
clearLegacyAuthStorage();

const REFRESH_TIMESTAMP_KEY = "trstprep_admin_last_refresh_timestamp";

export const getLastRefreshTimestamp = () => {
  try {
    const ts =
      typeof localStorage !== "undefined"
        ? localStorage.getItem(REFRESH_TIMESTAMP_KEY)
        : null;
    return ts ? parseInt(ts, 10) : 0;
  } catch {
    return 0;
  }
};

export const setLastRefreshTimestamp = (ts = Date.now()) => {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(REFRESH_TIMESTAMP_KEY, String(ts));
    }
  } catch {
    // ignore storage access errors
  }
};

export { isValidApiEndpoint };

export const clearStoredTokens = clearLegacyAuthStorage;

const dropReplayAuthorization = (request) => {
  if (!request?.headers) return;
  delete request.headers.Authorization;
  delete request.headers.authorization;
};

const apiClient = axios.create({
  baseURL: apiUrl,
  // Authentication and cold-start requests must not fail just because the API
  // takes longer than an ordinary interactive request.
  timeout: 30000,
  headers: {
    "Content-Type": "application/json",
    "X-Client-App": "admin-web",
  },
  withCredentials: true,
});

let isRefreshing = false;
let authGeneration = 0;
const refreshQueue = createRefreshQueue();
const isStaleGeneration = (config) =>
  config?._csrfAuthGeneration != null &&
  config._csrfAuthGeneration !== authGeneration;
const staleSessionError = () =>
  new axios.CanceledError("Session changed — request canceled");

export const resetAuthState = () => {
  authGeneration += 1;
  isRefreshing = false;
  setLastRefreshTimestamp(0);
  refreshQueue.finish(staleSessionError());
};

apiClient.interceptors.request.use(
  (config) => {
    // Validate request URL against protocol-relative / backslash SSRF vectors
    if (config.url && typeof config.url === "string") {
      if (hasUnsafeApiUrlPrefix(config.url)) {
        return Promise.reject(
          new ValidationError(`Invalid request URL: ${config.url}`, {
            url: config.url,
          }),
        );
      }
      // Safeguard: normalize leading "/api/" or "api/" to prevent double-prefix hazard
      // when endpoints or utilities are shared or copied between frontend and admin-panel
      config.url = config.url.replace(/^\/?api\//, "/");
    }
    if (isStaleGeneration(config)) return Promise.reject(staleSessionError());
    config._csrfAuthGeneration ??= authGeneration;
    clearMultipartContentType(config);
    attachCsrfToken(config);
    return config;
  },
  (error) => Promise.reject(new NetworkError("Request setup failed", error)),
);

apiClient.interceptors.response.use(
  (response) => {
    const csrfToken = readResponseCsrfToken(response);
    if (csrfToken) setCsrfToken(csrfToken);
    return response;
  },
  async (error) => {
    if (
      axios.isCancel(error) ||
      error?.code === "ERR_CANCELED" ||
      error?.name === "CanceledError"
    )
      return Promise.reject(error);
    const originalRequest = error.config;
    if (isStaleGeneration(originalRequest ?? error.response?.config)) {
      return Promise.reject(staleSessionError());
    }
    const errorResponse = error.response;
    if (errorResponse) {
      const rotatedCsrf = readResponseCsrfToken(errorResponse);
      if (rotatedCsrf && !isStaleGeneration(originalRequest)) {
        setCsrfToken(rotatedCsrf);
        if (originalRequest?.headers)
          originalRequest.headers["X-CSRF-Token"] = rotatedCsrf;
      }
    }

    if (error.response?.status === 403 && originalRequest) {
      const errorCode =
        error.response.data?.code ?? error.response.data?.error?.code;
      const errorMsg = extractErrorMessage(error.response.data, "");
      const isCsrfError =
        errorCode === "INVALID_CSRF_TOKEN" ||
        errorMsg.toLowerCase().includes("csrf");
      const isMutating = /^(post|put|patch|delete)$/i.test(
        originalRequest.method || "",
      );
      if (
        isCsrfError &&
        isMutating &&
        !originalRequest._csrfRetry &&
        !originalRequest.signal?.aborted &&
        originalRequest._csrfAuthGeneration === authGeneration
      ) {
        originalRequest._csrfRetry = true;
        const freshCsrf =
          readResponseCsrfToken(error.response) || getCsrfToken();
        if (freshCsrf) {
          setCsrfToken(freshCsrf);
          originalRequest.headers = originalRequest.headers || {};
          originalRequest.headers["X-CSRF-Token"] = freshCsrf;
        }
        return apiClient(originalRequest);
      }
    }

    if (
      error.response &&
      (error.response.status === 401 || error.response.status === 419)
    ) {
      const authRequest = isAuthEndpoint(
        originalRequest,
        ["/auth/login", "/auth/register", "/auth/refresh"],
        apiUrl,
      );
      const hasAnySessionHint = () => {
        try {
          return Boolean(
            sessionStorage.getItem(ADMIN_SESSION_HINT_KEY) ||
            localStorage.getItem(ADMIN_SESSION_HINT_KEY) ||
            sessionStorage.getItem(ADMIN_USER_CACHE_KEY) ||
            localStorage.getItem(ADMIN_USER_CACHE_KEY),
          );
        } catch {
          return true;
        }
      };
      if (authRequest || !hasAnySessionHint()) {
        if (authRequest && typeof window !== "undefined") {
          window.dispatchEvent(new Event("unauthorized"));
        }
        return Promise.reject(
          new AuthenticationError(
            error.response.data?.message || error.message,
            error.response.data,
          ),
        );
      }
      if (!originalRequest?._authRefreshAttempted) {
        originalRequest._authRefreshAttempted = true;
        const requestTimestamp = Date.now();
        if (!isRefreshing) {
          isRefreshing = true;
          const refreshGeneration = authGeneration;

          const executeRefresh = async () => {
            if (authGeneration !== refreshGeneration) {
              return Promise.reject(staleSessionError());
            }
            // After taking the lock, let a sibling tab's recent cookie
            // rotation satisfy this request without refreshing again.
            const lastRefresh = getLastRefreshTimestamp();
            if (lastRefresh && lastRefresh >= requestTimestamp) {
              isRefreshing = false;
              refreshQueue.finish(null);
              dropReplayAuthorization(originalRequest);
              return apiClient(originalRequest);
            }
            try {
              await apiClient.post(
                "/auth/refresh",
                {},
                {
                  _authRefreshAttempted: true,
                  _csrfAuthGeneration: refreshGeneration,
                },
              );
              if (authGeneration !== refreshGeneration) {
                return Promise.reject(staleSessionError());
              }
              setLastRefreshTimestamp(Date.now());
              dropReplayAuthorization(originalRequest);
              isRefreshing = false;
              refreshQueue.finish(null);
              return apiClient(originalRequest);
            } catch (refreshError) {
              if (authGeneration !== refreshGeneration) {
                return Promise.reject(staleSessionError());
              }
              isRefreshing = false;
              refreshQueue.finish(refreshError);
              const refreshStatus = refreshError?.response?.status;
              if (refreshStatus === 401 || refreshStatus === 419) {
                if (typeof window !== "undefined") {
                  window.dispatchEvent(new Event("unauthorized"));
                }
              }
              return Promise.reject(refreshError);
            }
          };

          // Cross-tab single-flight lock (Web Locks when available, a
          // localStorage lease otherwise). Clear isRefreshing on ANY lock error
          // so a rejected lock never deadlocks subsequent 401 refreshes.
          let lockEntered = false;
          return withRefreshLock(() => {
            lockEntered = true;
            return executeRefresh();
          }).catch((lockError) => {
            if (
              !lockEntered &&
              authGeneration === refreshGeneration &&
              isRefreshing
            ) {
              isRefreshing = false;
              refreshQueue.finish(lockError);
            }
            throw lockError;
          });
        }
        return refreshQueue.wait().then(() => {
          if (isStaleGeneration(originalRequest)) {
            return Promise.reject(staleSessionError());
          }
          dropReplayAuthorization(originalRequest);
          return apiClient(originalRequest);
        });
      }
    }

    if (error.response) {
      const { status, data } = error.response;
      const message = extractErrorMessage(
        data,
        error.message || "Unknown error",
      );
      if (status === 400 || status === 422)
        return Promise.reject(new ValidationError(message, data));
      if (status === 403)
        return Promise.reject(
          new ForbiddenError(message || "Access forbidden", data),
        );
      if (status === 404)
        return Promise.reject(new NotFoundError(message, data));
      if (status === 429) {
        const retryAfter =
          error.response?.headers?.["retry-after"] ??
          error.response?.headers?.["Retry-After"] ??
          null;
        return Promise.reject(new RateLimitError(message, data, retryAfter));
      }
      if (status >= 500)
        return Promise.reject(
          new DataError(
            status === 500 ? "Server error" : "Backend unreachable",
            "SERVER_ERROR",
            data,
          ),
        );
      return Promise.reject(new DataError(message, `HTTP_${status}`, data));
    }
    if (error.code === "ECONNABORTED" || error.message?.includes("timeout"))
      return Promise.reject(
        new NetworkError(
          "Request timed out — backend may be slow or down",
          error,
        ),
      );
    if (error.request)
      return Promise.reject(
        new NetworkError(
          "Cannot reach API — check that the backend is running",
          error.request,
        ),
      );
    return Promise.reject(
      new NetworkError(error.message || "Request failed", error),
    );
  },
);

export const fetchFromAPI = async (endpoint, options = {}) => {
  if (!isValidApiEndpoint(endpoint)) {
    throw new ValidationError(`Invalid API endpoint: ${endpoint}`, {
      endpoint,
    });
  }
  try {
    const { body, headers, method, params, signal, timeout } = options;
    const config = {
      url: endpoint,
      method: method || "GET",
      headers: headers || {},
      params,
      signal,
      timeout,
    };
    if (body !== undefined) {
      try {
        config.data = typeof body === "string" ? JSON.parse(body) : body;
      } catch {
        config.data = body;
      }
    }
    const response = await apiClient(config);
    return response.data;
  } catch (error) {
    if (import.meta.env.DEV) logger.error(`API Error (${endpoint}):`, error);
    if (
      error instanceof DataError ||
      error instanceof NetworkError ||
      error?.name === "ValidationError" ||
      error?.name === "AuthenticationError" ||
      error?.name === "ForbiddenError" ||
      error?.name === "RateLimitError" ||
      error?.name === "NotFoundError"
    ) {
      throw error;
    }
    if (error.response?.data) {
      const status = error.response.status;
      const message = extractErrorMessage(
        error.response.data,
        "Request failed",
      );
      if (status === 400 || status === 422)
        throw new ValidationError(message, error.response.data);
      if (status === 401)
        throw new AuthenticationError(message, error.response.data);
      if (status === 403)
        throw new ForbiddenError(message, error.response.data);
      if (status === 404) throw new NotFoundError(message, error.response.data);
      if (status === 429) {
        const retryAfter =
          error.response?.headers?.["retry-after"] ??
          error.response?.headers?.["Retry-After"] ??
          null;
        throw new RateLimitError(message, error.response.data, retryAfter);
      }
      throw new DataError(message, `HTTP_${status}`, error.response.data);
    }
    throw error;
  }
};

export { apiClient };
export default apiClient;
