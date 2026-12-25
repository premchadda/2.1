import { decodeStudyHierarchy } from "./studyHierarchy.js";
// Consolidated Data Service - Barrel module re-exporting all domain APIs
import {
  mapTestSeriesToFrontend,
  mapTestToFrontend,
  mapQuestionToFrontend,
} from "../types/index.js";
import { logger } from "@trstprep/shared-config";
import {
  apiClient,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  ForbiddenError,
  getErrorStatus,
} from "./apiClient.js";
import { authAPI } from "./authAPI.js";
import { seriesAPI } from "./seriesAPI.js";
import { testsAPI } from "./testsAPI.js";
import { userAPI } from "./userAPI.js";
import { studyAPI } from "./studyAPI.js";
import { questionsAPI } from "./questionsAPI.js";
import { examAPI } from "./examAPI.js";
import { bookmarksAPI } from "./bookmarksAPI.js";

// Re-export all error classes and utilities from apiClient
export {
  DataError,
  NetworkError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  ForbiddenError,
  getErrorMessage,
  getErrorStatus,
  getErrorDetails,
  apiClient,
  fetchFromAPI,
  api,
  isCancel,
} from "./apiClient.js";

// Re-export all domain API modules
export {
  authAPI,
  seriesAPI,
  testsAPI,
  userAPI,
  studyAPI,
  questionsAPI,
  examAPI,
  bookmarksAPI,
};
export { notificationPrefAPI } from "./notificationPrefAPI.js";
export { practiceAPI } from "./practiceAPI.js";
export { aiAPI } from "./aiAPI.js";
export { adaptiveDifficultyAPI } from "./adaptiveDifficultyAPI.js";
export {
  pypAPI,
  getPypCategories,
  getPypCategoryExams,
  getPypExamPapers,
  getPypExamInsights,
} from "./pypAPI.js";

// ===== ADVANCED CACHING SERVICE =====
class CacheService {
  constructor() {
    this.cache = new Map();
    this.cacheTimeouts = new Map();
    this.defaultTTL = 30000;
    this.longTTL = 300000;
  }

  generateKey(endpoint, params = {}) {
    const paramStr = Object.keys(params)
      .sort()
      .map((key) => `${key}=${params[key]}`)
      .join("&");
    return `${endpoint}?${paramStr}`;
  }

  generateUserKey(userId, endpoint, params = {}) {
    const paramStr = Object.keys(params)
      .sort()
      .map((key) => `${key}=${params[key]}`)
      .join("&");
    return `/users/${userId}${endpoint}?${paramStr}`;
  }

  set(key, data, ttl = this.defaultTTL) {
    this.cache.set(key, {
      data,
      timestamp: Date.now(),
      expiresAt: Date.now() + ttl,
    });

    if (this.cacheTimeouts.has(key)) {
      clearTimeout(this.cacheTimeouts.get(key));
    }

    const timeoutId = setTimeout(() => {
      this.cache.delete(key);
      this.cacheTimeouts.delete(key);
    }, ttl);

    this.cacheTimeouts.set(key, timeoutId);
  }

  get(key) {
    const item = this.cache.get(key);
    if (!item) return null;

    if (Date.now() > item.expiresAt) {
      this.cache.delete(key);
      if (this.cacheTimeouts.has(key)) {
        clearTimeout(this.cacheTimeouts.get(key));
        this.cacheTimeouts.delete(key);
      }
      return null;
    }

    return item.data;
  }

  has(key) {
    return this.get(key) !== null;
  }

  delete(key) {
    this.cache.delete(key);
    if (this.cacheTimeouts.has(key)) {
      clearTimeout(this.cacheTimeouts.get(key));
      this.cacheTimeouts.delete(key);
    }
  }

  clear() {
    this.cache.clear();
    this.cacheTimeouts.forEach((timeoutId) => clearTimeout(timeoutId));
    this.cacheTimeouts.clear();
  }

  getStats() {
    return {
      size: this.cache.size,
      keys: Array.from(this.cache.keys()),
    };
  }
}

// ===== INTELLIGENT DATA SERVICE =====
class DataService {
  constructor() {
    this.cache = new CacheService();
    this.inFlight = new Map();
    this.cacheGeneration = 0;
    this.retryAttempts = new Map();
    this.maxRetries = 3;
  }

  async fetchWithCache(key, fetchFn, options = {}) {
    const {
      forceRefresh = false,
      ttl = this.cache.defaultTTL,
      useCache = true,
      retries = this.maxRetries,
      retryDelay = 1000,
    } = options;

    if (useCache && !forceRefresh) {
      const cached = this.cache.get(key);
      if (cached !== null) {
        return cached;
      }
    }

    if (this.inFlight.has(key)) {
      return this.inFlight.get(key);
    }

    const generation = this.cacheGeneration;
    const assertCurrentGeneration = () => {
      if (generation !== this.cacheGeneration) {
        throw new DOMException("Session cache was reset", "AbortError");
      }
    };
    const promise = (async () => {
      let lastError;
      for (let attempt = 1; attempt <= retries; attempt++) {
        try {
          assertCurrentGeneration();
          const data = await fetchFn();
          assertCurrentGeneration();

          if (useCache) {
            this.cache.set(key, data, ttl);
          }

          this.retryAttempts.delete(key);
          return data;
        } catch (error) {
          assertCurrentGeneration();
          if (
            error?.name === "AbortError" ||
            error?.name === "CanceledError" ||
            error?.code === "ERR_CANCELED"
          )
            throw error;
          lastError = error;
          logger.error(`Fetch attempt ${attempt} failed for ${key}:`, error);

          // Retry only what a retry can actually fix.
          //
          // The shared error mapper types NotFoundError / ForbiddenError as
          // DataError subclasses, so they used to fall through this guard and
          // burn 3 identical requests plus ~3s of exponential backoff before
          // the caller ever saw a 404/403 — which is deterministic. The generic
          // status-range test below covers any other unmapped 4xx.
          const status = getErrorStatus(error);
          const isClientError =
            (typeof status === "number" && status >= 400 && status < 500) ||
            error instanceof ValidationError ||
            error instanceof AuthenticationError ||
            error instanceof NotFoundError ||
            error instanceof ForbiddenError;

          if (isClientError) {
            this.retryAttempts.delete(key);
            throw error;
          }

          if (attempt === retries) {
            break;
          }

          const delay = retryDelay * Math.pow(2, attempt - 1);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }

      throw lastError;
    })();

    this.inFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      if (this.inFlight.get(key) === promise) this.inFlight.delete(key);
    }
  }

  clearCacheForEndpoint(endpointPattern) {
    const keysToDelete = [];
    for (const key of this.cache.cache.keys()) {
      if (key.includes(endpointPattern)) {
        keysToDelete.push(key);
      }
    }
    keysToDelete.forEach((key) => this.cache.delete(key));
  }

  clearCache() {
    ++this.cacheGeneration;
    this.cache.clear();
    this.inFlight.clear();
    this.retryAttempts.clear();
  }

  async getTestSeries(options = {}) {
    const key = this.cache.generateKey("/admin/test-series");
    return this.fetchWithCache(
      key,
      async () => {
        const response = await seriesAPI.getAll();
        const data = response.data?.data || response.data || [];
        return data.map(mapTestSeriesToFrontend);
      },
      {
        ttl: this.cache.longTTL,
        ...options,
      },
    );
  }

  async getUserAnalytics(options = {}) {
    const { userId, includeDaily, ...cacheOptions } = options;
    const params = includeDaily ? { daily: true } : undefined;
    // httpOnly cookie auth: no localStorage token lookup — the httpOnly cookie
    // is sent automatically via withCredentials. We attempt the fetch and let
    // the 401 handler return null for anonymous visitors instead of gating on
    // a non-existent `token` key.
    const key = this.cache.generateUserKey(
      userId || "me",
      "/users/analytics",
      params,
    );
    return this.fetchWithCache(
      key,
      async () => {
        try {
          // The upper cache/in-flight key already includes the explicit
          // account. Do not let a URL-only transport request cross that key.
          const response = await userAPI.getAnalytics(
            userId != null
              ? { ...(params ? { params } : {}), dedup: false }
              : params
                ? { params }
                : undefined,
          );
          return response.data?.data || response.data || null;
        } catch (err) {
          if (getErrorStatus(err) === 401) return null;
          throw err;
        }
      },
      {
        ttl: 60000,
        ...cacheOptions,
      },
    );
  }

  async getTests(options = {}) {
    const key = this.cache.generateKey("/admin/tests");
    return this.fetchWithCache(
      key,
      async () => {
        const response = await testsAPI.getAll();
        const data = response.data?.data || response.data || [];
        return data.map(mapTestToFrontend);
      },
      options,
    );
  }

  async getStudyMaterials(options = {}) {
    const { viewerScope, ...cacheOptions } = options;
    const key = this.cache.generateKey("/study", {
      viewer: encodeURIComponent(viewerScope ?? "unscoped"),
    });
    return this.fetchWithCache(
      key,
      async () => {
        const response = await studyAPI.getAll(
          viewerScope == null ? undefined : { dedup: false },
        );
        return response.data?.data || response.data || [];
      },
      {
        ttl: this.cache.longTTL,
        ...cacheOptions,
      },
    );
  }

  async getExamCategories(options = {}) {
    const key = this.cache.generateKey("/exam-categories");
    return this.fetchWithCache(
      key,
      async () => {
        const response = await examAPI.getCategories();
        return response.data?.data || response.data || [];
      },
      {
        ttl: this.cache.longTTL,
        ...options,
      },
    );
  }

  async getExams(options = {}) {
    const key = this.cache.generateKey("/exams");
    return this.fetchWithCache(
      key,
      async () => {
        const response = await examAPI.getExams();
        return response.data?.data || response.data || [];
      },
      {
        ttl: this.cache.longTTL,
        ...options,
      },
    );
  }

  async getTestCategories(options = {}) {
    const key = this.cache.generateKey("/test-categories");
    return this.fetchWithCache(
      key,
      async () => {
        const response = await apiClient.get("/api/test-categories");
        return response.data?.data || response.data || [];
      },
      {
        ttl: this.cache.longTTL,
        ...options,
      },
    );
  }

  async search(query, type = "all", options = {}) {
    const { signal, limit, ...cacheOptions } = options;
    const params = { q: query, type, ...(limit == null ? {} : { limit }) };
    // An abortable palette request has one owner. Sharing its outer promise
    // would make a rapid close/reopen join the previously cancelled request.
    if (signal) {
      const response = await apiClient.get("/api/search", { params, signal });
      return response.data?.data || response.data || [];
    }
    const key = this.cache.generateKey("/search", params);
    return this.fetchWithCache(
      key,
      async () => {
        const response = await apiClient.get("/api/search", {
          params,
        });
        return response.data?.data || response.data || [];
      },
      {
        ttl: 60000,
        ...cacheOptions,
      },
    );
  }

  async getTestSeriesById(id, options = {}) {
    if (!id) throw new ValidationError("Test Series ID is required");
    const key = this.cache.generateKey(`/admin/test-series/${id}`);
    return this.fetchWithCache(
      key,
      async () => {
        try {
          const response = await seriesAPI.getById(id);
          const data = response.data?.data || response.data;
          if (data) return mapTestSeriesToFrontend(data);
        } catch (error) {
          if (
            getErrorStatus(error) !== 404 &&
            !(error instanceof NotFoundError)
          ) {
            throw error;
          }
          const allSeries = await this.getTestSeries(options);
          const idLower = String(id).toLowerCase().trim();
          return (
            allSeries.find((series) =>
              [
                series.id,
                series.slug,
                series.public_id,
                series.publicId,
                series._id,
                series.dbId,
              ].some((value) => String(value ?? "").toLowerCase() === idLower),
            ) ?? null
          );
        }
        return null;
      },
      {
        ttl: this.cache.longTTL,
        ...options,
      },
    );
  }

  async getTestsBySeriesId(seriesId, options = {}) {
    if (!seriesId) throw new ValidationError("Test Series ID is required");

    const key = this.cache.generateKey(`/tests/series/${seriesId}`);
    return this.fetchWithCache(
      key,
      async () => {
        const response = await testsAPI.getBySeriesId(seriesId);
        const data = response.data?.data || response.data || [];
        const tests = Array.isArray(data) ? data.map(mapTestToFrontend) : [];

        return tests;
      },
      options,
    );
  }

  async getTestById(id, options = {}) {
    if (!id) throw new ValidationError("Test ID is required");

    const key = this.cache.generateKey(`/tests/${id}`);
    return this.fetchWithCache(
      key,
      async () => {
        try {
          const response = await testsAPI.getById(id);
          const data = response.data?.data || response.data;
          if (data) return mapTestToFrontend(data);
        } catch (err) {
          // Fall back to searching the cached list below.
          if (import.meta.env.DEV)
            logger.warn(
              `[DataService] Direct fetch failed for test "${id}", falling back to cached list:`,
              err,
            );
        }

        const allTests = await this.getTests(options);
        const idStr = String(id).toLowerCase();
        const idNum = Number(id);

        const found = allTests.find((t) => {
          if (!t) return false;
          const tIdStr = String(t.id || "").toLowerCase();
          const tDbIdStr = String(t._id || "").toLowerCase();
          const tPubIdStr = String(
            t.public_id || t.publicId || "",
          ).toLowerCase();
          const tSlugStr = String(t.slug || "").toLowerCase();
          const tUuidStr = String(
            t.public_id_uuid || t.uuid || "",
          ).toLowerCase();

          return (
            tIdStr === idStr ||
            tDbIdStr === idStr ||
            tPubIdStr === idStr ||
            tSlugStr === idStr ||
            tUuidStr === idStr ||
            (!isNaN(idNum) && (t._id === idNum || t.id === idNum))
          );
        });

        if (!found) return null;
        return found;
      },
      options,
    );
  }

  async getQuestionsByTestId(testId, options = {}) {
    if (!testId) throw new ValidationError("Test ID is required");
    const key = this.cache.generateKey(`/questions/test/${testId}`);
    return this.fetchWithCache(
      key,
      async () => {
        // NOTE: Do NOT fall back to getQuestions() / questionsAPI.getAll() here.
        // That method calls /api/admin/questions — an admin-only route that the
        // student-facing frontend must never hit. Errors from getByTestId must
        // surface to the caller so it can show a proper empty/error state.
        const response = await questionsAPI.getByTestId(testId);
        const questions = response.data?.data || response.data || [];
        return questions.map(mapQuestionToFrontend);
      },
      options,
    );
  }

  async getStudyMaterialById(id, options = {}) {
    if (!id) throw new ValidationError("Study material ID is required");

    const { chapter, viewerScope, ...cacheOptions } = options;
    const key = this.cache.generateKey(`/study/${id}`, {
      chapter: encodeURIComponent(chapter ?? ""),
      viewer: encodeURIComponent(viewerScope ?? "unscoped"),
    });
    return this.fetchWithCache(
      key,
      async () => {
        const response = await studyAPI.getById(id, {
          chapter,
          ...(viewerScope == null ? {} : { dedup: false }),
        });
        return decodeStudyHierarchy(
          response.data?.data || response.data || null,
        );
      },
      {
        ttl: this.cache.defaultTTL,
        ...cacheOptions,
      },
    );
  }

  async refreshData(dataType) {
    const refreshMap = {
      testSeries: () => this.getTestSeries({ forceRefresh: true }),
      tests: () => this.getTests({ forceRefresh: true }),
      // NOTE: 'questions' deliberately omitted — getQuestions() calls /api/admin/questions
      // which is an admin-only route not accessible by student frontend users.
      studyMaterials: () => this.getStudyMaterials({ forceRefresh: true }),
      examCategories: () => this.getExamCategories({ forceRefresh: true }),
      exams: () => this.getExams({ forceRefresh: true }),
    };

    if (refreshMap[dataType]) {
      return await refreshMap[dataType]();
    }

    throw new ValidationError(`Unknown data type: ${dataType}`);
  }

  async forceRefreshAll() {
    this.clearCache();
    await Promise.allSettled([
      this.getTestSeries({ forceRefresh: true }),
      this.getTests({ forceRefresh: true }),
      // NOTE: getQuestions() omitted — it calls /api/admin/questions which is admin-only.
      this.getStudyMaterials({ forceRefresh: true }),
      this.getExamCategories({ forceRefresh: true }),
      this.getExams({ forceRefresh: true }),
    ]);
  }

  async handleMutation(mutationFn, affectedEndpoints = []) {
    try {
      const result = await mutationFn();

      affectedEndpoints.forEach((endpoint) => {
        this.clearCacheForEndpoint(endpoint);
      });

      this.clearCacheForEndpoint("/admin/");
      this.clearCacheForEndpoint("/study");

      return result;
    } catch (error) {
      logger.error("Mutation failed:", error);
      throw error;
    }
  }
}

const dataService = new DataService();

export { dataService };

// Convenience methods from dataService
export const getTestSeries = (...args) => dataService.getTestSeries(...args);
export const getTests = (...args) => dataService.getTests(...args);
// NOTE: there is deliberately NO `getQuestions` export. It called
// /api/admin/questions — an admin-only route — and its `isAdmin` guard read
// localStorage keys ("trstprep_user", "user", "trstprep_auth_user") that this
// app never writes (the profile is stored under USER_CACHE_KEY =
// "trstprep_user_profile", see providers/authSession.js). So it threw for
// EVERYONE including a real admin, and had it ever passed it would have put the
// student app on an admin-only route. The student app uses
// getQuestionsByTestId(); admin callers live in apps/admin-panel.
export const getStudyMaterials = (...args) =>
  dataService.getStudyMaterials(...args);
export const getExamCategories = (...args) =>
  dataService.getExamCategories(...args);
export const getTestCategories = (...args) =>
  dataService.getTestCategories(...args);
export const getExams = (...args) => dataService.getExams(...args);
export const searchAll = (...args) => dataService.search(...args);
export const getTestSeriesById = (...args) =>
  dataService.getTestSeriesById(...args);
export const getTestsBySeriesId = (...args) =>
  dataService.getTestsBySeriesId(...args);
export const getTestById = (...args) => dataService.getTestById(...args);
export async function getAttemptQuestions(testId, attemptId, { signal } = {}) {
  if (!attemptId) throw new ValidationError("Attempt ID is required");
  const { data } = await testsAPI.getQuestions(testId, { attemptId, signal });
  return {
    questions: (data?.data ?? []).map(mapQuestionToFrontend),
    questionsPinned: data?.questionsPinned === true,
  };
}
export const getQuestionsByTestId = (...args) =>
  dataService.getQuestionsByTestId(...args);
export const getStudyMaterialById = (...args) =>
  dataService.getStudyMaterialById(...args);
export const clearCache = () => dataService.clearCache();
export const forceRefreshAll = () => dataService.forceRefreshAll();
export const handleMutation = (...args) => dataService.handleMutation(...args);
export const refreshData = (...args) => dataService.refreshData(...args);

// Achievement functions
export const getAchievements = (config) =>
  apiClient.get("/api/achievements", config);
export const checkAchievements = (config) =>
  apiClient.post("/api/achievements/check", undefined, config);

// User Analytics
export const getUserAnalytics = (...args) =>
  dataService.getUserAnalytics(...args);

// Bookmark functions
export const getBookmarks = (page, limit) => bookmarksAPI.getAll(page, limit);
export const deleteBookmark = (id) => bookmarksAPI.remove(id);
export const getBookmarksCount = () => bookmarksAPI.getCount();
export const addBookmark = (data) => bookmarksAPI.add(data);
export const toggleBookmark = (data) => bookmarksAPI.toggle(data);

// Public Data functions
export const getExamUpdates = examAPI.getExamUpdates;
export const getExamYearlyData = examAPI.getExamYearlyData;
export const getPublicStats = async () => {
  const response = await examAPI.getPublicStats();
  return response.data?.data || response.data;
};
export const getTestimonials = () => examAPI.getTestimonials();
export const getPromotions = () => examAPI.getPromotions();

// Notification functions
export const getNotifications = (params, config = {}) =>
  apiClient.get("/api/notifications", { ...config, params });
export const markNotificationRead = (id) =>
  apiClient.put(`/api/notifications/${id}/read`);
export const markAllNotificationsRead = () =>
  apiClient.put("/api/notifications/read-all");
export const deleteNotification = (id) =>
  apiClient.delete(`/api/notifications/${id}`);
export const clearAllNotifications = () =>
  apiClient.delete("/api/notifications/clear-all");

// Leaderboard functions
export const getLeaderboard = async (seriesId, timeFilter) => {
  const params = new URLSearchParams({ seriesId });
  // Optional time window ("all" | "week" | "month" | "today") — the
  // backend ignores unknown values, so "all"/undefined is a plain fetch.
  if (timeFilter && timeFilter !== "all") {
    params.set("timeFilter", timeFilter);
  }
  const response = await apiClient.get(
    `/api/leaderboards?${params.toString()}`,
  );
  const rankings = response.data?.data;
  return Array.isArray(rankings) ? rankings : [];
};

// Intelligence Leaderboard - Multiple ranking categories
export const getIntelligenceLeaderboard = async (params = {}) => {
  const queryParams = new URLSearchParams();
  const { type = "overall", testId, seriesId, page, limit, date } = params;

  queryParams.append("type", type);
  if (testId) queryParams.append("testId", testId);
  if (seriesId) queryParams.append("seriesId", seriesId);
  if (page) queryParams.append("page", page);
  if (limit) queryParams.append("limit", limit);
  if (date) queryParams.append("date", date);

  return apiClient.get(
    `/api/intelligence/leaderboard?${queryParams.toString()}`,
  );
};

// User streak data
export const getUserStreak = (config) =>
  apiClient.get("/api/intelligence/streak", config);

// Top performers across all tests — single implementation, aliased for backward compat
export const getTopPerformers = (limit = 10, seriesId = null) => {
  const url = `/api/intelligence/top-performers?limit=${limit}${seriesId ? `&seriesId=${seriesId}` : ""}`;
  return apiClient.get(url);
};
export const getTopPerformersLeaderboard = getTopPerformers;

// SEC-CLIENT-07: adminAPI export removed from student frontend client bundle

export default apiClient;
