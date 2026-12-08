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
  isValidApiEndpoint,
  logger,
  readResponseCsrfToken,
  setCsrfToken,
  DataError,
  NetworkError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
} from "@trstprep/shared-config";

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
    clearMultipartContentType(config);
    attachCsrfToken(config);
    return config;
  },
  (error) => Promise.reject(new NetworkError("Request setup failed", error)),
);

let isRefreshing = false;
const refreshQueue = createRefreshQueue();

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
    const errorResponse = error.response;
    if (errorResponse) {
      const rotatedCsrf = readResponseCsrfToken(errorResponse);
      if (rotatedCsrf) {
        setCsrfToken(rotatedCsrf);
        if (originalRequest?.headers)
          originalRequest.headers["X-CSRF-Token"] = rotatedCsrf;
      }
    }

    if (error.response?.status === 403) {
      const errorMsg = String(error.response.data?.message || "");
      if (
        errorMsg.toLowerCase().includes("csrf") &&
        originalRequest &&
        !originalRequest._csrfRetry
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
      const isAuthEndpoint = [
        "/auth/login",
        "/auth/register",
        "/auth/refresh",
      ].some((path) => originalRequest?.url?.startsWith(path));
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
      if (isAuthEndpoint || !hasAnySessionHint()) {
        if (isAuthEndpoint && typeof window !== "undefined") {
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

          const executeRefresh = async () => {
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
                },
              );
              setLastRefreshTimestamp(Date.now());
              dropReplayAuthorization(originalRequest);
              isRefreshing = false;
              refreshQueue.finish(null);
              return apiClient(originalRequest);
            } catch (refreshError) {
              isRefreshing = false;
              refreshQueue.finish(refreshError);
              const refreshStatus = refreshError?.response?.status;
              if (refreshStatus === 401 || refreshStatus === 419)
                typeof window !== "undefined"
                  ? window.dispatchEvent(new Event("unauthorized"))
                  : undefined;
              return Promise.reject(refreshError);
            }
          };

          // Cross-tab single-flight lock (Web Locks when available, a
          // localStorage lease otherwise). withRefreshLock always releases.
          return withRefreshLock(executeRefresh).catch((lockError) => {
            if (lockError?.code === "REFRESH_LOCK_TIMEOUT") {
              isRefreshing = false;
              refreshQueue.finish(lockError);
            }
            throw lockError;
          });
        }
        return refreshQueue.wait().then(() => {
          dropReplayAuthorization(originalRequest);
          return apiClient(originalRequest);
        });
      }
    }

    if (error.response) {
      const { status, data } = error.response;
      const message = data?.message || error.message || "Unknown error";
      if (status === 400)
        return Promise.reject(new ValidationError(message, data));
      if (status === 403)
        return Promise.reject(
          new AuthenticationError(message || "Access forbidden", data),
        );
      if (status === 404)
        return Promise.reject(new NotFoundError(message, data));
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
    const config = {
      url: endpoint,
      method: options.method || "GET",
      headers: options.headers || {},
      ...options,
    };
    if (options.body) {
      try {
        config.data =
          typeof options.body === "string"
            ? JSON.parse(options.body)
            : options.body;
      } catch {
        config.data = options.body;
      }
      delete config.body;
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
      error?.name === "NotFoundError"
    ) {
      throw error;
    }
    if (error.response?.data) {
      const status = error.response.status;
      const message = error.response.data.message || "Request failed";
      if (status === 400)
        throw new ValidationError(message, error.response.data);
      if (status === 401 || status === 403)
        throw new AuthenticationError(message, error.response.data);
      if (status === 404) throw new NotFoundError(message, error.response.data);
      throw new DataError(message, `HTTP_${status}`, error.response.data);
    }
    throw error;
  }
};

export { apiClient };
export default apiClient;
