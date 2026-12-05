import { ValidationError } from "@trstprep/shared-config";
import { apiClient } from "../apiClient.js";
import { emitCacheInvalidation } from "./adminAPI.js";

const enc = (v) => encodeURIComponent(String(v));
const need = (v, msg) => {
  if (v === undefined || v === null || String(v).trim() === "")
    throw new ValidationError(msg);
};
export const testsAPI = {
  getAll: (params = {}) =>
    apiClient.get("/admin/tests", {
      params: { includeInactive: true, ...params },
    }),
  getById: (id) => {
    need(id, "Test ID is required");
    return apiClient.get(`/admin/tests/${enc(id)}`);
  },
  getByTag: (tag, params = {}) => {
    need(tag, "Tag is required");
    return apiClient.get("/admin/tests", {
      params: { tag, includeInactive: true, ...params },
    });
  },
  getBySeriesId: (seriesId, params = {}) => {
    need(seriesId, "Test Series ID is required");
    return apiClient.get("/admin/tests", {
      params: { seriesId, includeInactive: true, ...params },
    });
  },
  getQuestions: (testId, params = {}) => {
    need(testId, "Test ID is required");
    return apiClient.get("/admin/questions", {
      params: { testId, limit: 1000, includeInactive: true, ...params },
    });
  },
  create: (data) => {
    if (!data?.title || !String(data.title).trim()) {
      throw new ValidationError("title is required");
    }
    if (!data.testSeriesId && !data.seriesId) {
      throw new ValidationError("testSeriesId is required");
    }
    return apiClient.post("/admin/tests", data).then((res) => {
      emitCacheInvalidation(["tests", "test-series"]);
      return res;
    });
  },
  update: (id, data) => {
    need(id, "Test ID is required");
    return apiClient.put(`/admin/tests/${enc(id)}`, data).then((res) => {
      emitCacheInvalidation(["tests", "test-series", "live-tests"]);
      return res;
    });
  },
  delete: (id) => {
    need(id, "Test ID is required");
    return apiClient.delete(`/admin/tests/${enc(id)}`).then((res) => {
      emitCacheInvalidation(["tests", "test-series", "live-tests"]);
      return res;
    });
  },
  updateLifecycle: (id, data) => {
    need(id, "Test ID is required");
    return apiClient
      .put(`/admin/tests/${enc(id)}/lifecycle`, data)
      .then((res) => {
        emitCacheInvalidation(["tests", "test-series", "live-tests"]);
        return res;
      });
  },
  duplicate: (id, data = {}) => {
    need(id, "Test ID is required");
    return apiClient
      .post(`/admin/tests/${enc(id)}/duplicate`, data)
      .then((res) => {
        emitCacheInvalidation(["tests", "test-series"]);
        return res;
      });
  },
  archive: (id, data = {}) => {
    need(id, "Test ID is required");
    return apiClient
      .post(`/admin/tests/${enc(id)}/archive`, data)
      .then((res) => {
        emitCacheInvalidation(["tests", "test-series", "live-tests"]);
        return res;
      });
  },
  shufflePreview: (id, data = {}) => {
    need(id, "Test ID is required");
    return apiClient.post(`/admin/tests/${enc(id)}/shuffle-preview`, data);
  },
  getRevisions: (id) => {
    need(id, "Test ID is required");
    return apiClient.get(`/admin/tests/${enc(id)}/revisions`);
  },
  getRevision: (id, revisionId) => {
    need(id, "Test ID is required");
    need(revisionId, "Revision ID is required");
    return apiClient.get(
      `/admin/tests/${enc(id)}/revisions/${enc(revisionId)}`,
    );
  },
  createRevision: (id) => {
    need(id, "Test ID is required");
    return apiClient.post(`/admin/tests/${enc(id)}/revisions`, {});
  },
  attachQuestions: (testId, data) => {
    need(testId, "Test ID is required");
    return apiClient
      .post(`/admin/tests/${enc(testId)}/questions`, data)
      .then((res) => {
        emitCacheInvalidation(["tests", "questions"]);
        return res;
      });
  },
  updateQuestionPlacement: (testId, questionId, data) => {
    need(testId, "Test ID is required");
    need(questionId, "Question ID is required");
    return apiClient
      .put(`/admin/tests/${enc(testId)}/questions/${enc(questionId)}`, data)
      .then((res) => {
        emitCacheInvalidation(["tests", "questions"]);
        return res;
      });
  },
  detachQuestion: (testId, questionId) => {
    need(testId, "Test ID is required");
    need(questionId, "Question ID is required");
    return apiClient
      .delete(`/admin/tests/${enc(testId)}/questions/${enc(questionId)}`)
      .then((res) => {
        emitCacheInvalidation(["tests", "questions"]);
        return res;
      });
  },
};

export default testsAPI;
