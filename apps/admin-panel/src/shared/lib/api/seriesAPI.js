import { ValidationError } from "@trstprep/shared-config";
import { apiClient } from "../apiClient.js";
import { emitCacheInvalidation } from "./adminAPI.js";

export const seriesAPI = {
  getAll: (params = {}) =>
    apiClient.get("/admin/test-series", {
      params: { includeInactive: true, ...params },
    }),
  getById: (id) => {
    if (id === undefined || id === null || String(id).trim() === "")
      throw new ValidationError("Test Series ID is required");
    return apiClient.get(
      `/admin/test-series/${encodeURIComponent(String(id))}`,
    );
  },
  create: (data) => {
    if (!data.title || !data.category) {
      throw new ValidationError("Title and category are required");
    }
    return apiClient.post("/admin/test-series", data).then((res) => {
      emitCacheInvalidation(["test-series"]);
      return res;
    });
  },
  update: (id, data) => {
    if (id === undefined || id === null || String(id).trim() === "")
      throw new ValidationError("Test Series ID is required");
    return apiClient
      .put(`/admin/test-series/${encodeURIComponent(String(id))}`, data)
      .then((res) => {
        emitCacheInvalidation(["test-series"]);
        return res;
      });
  },
  delete: (id) => {
    if (id === undefined || id === null || String(id).trim() === "")
      throw new ValidationError("Test Series ID is required");
    return apiClient
      .delete(`/admin/test-series/${encodeURIComponent(String(id))}`)
      .then((res) => {
        emitCacheInvalidation(["test-series", "tests"]);
        return res;
      });
  },
  getByCategory: (category, params = {}) => {
    if (
      category === undefined ||
      category === null ||
      String(category).trim() === ""
    )
      throw new ValidationError("Category is required");
    return apiClient.get("/admin/test-series", {
      params: { category, includeInactive: true, ...params },
    });
  },
  getTests: (seriesId, params = {}) => {
    if (
      seriesId === undefined ||
      seriesId === null ||
      String(seriesId).trim() === ""
    )
      throw new ValidationError("Test Series ID is required");
    return apiClient.get("/admin/tests", {
      params: { seriesId, includeInactive: true, ...params },
    });
  },
};

export default seriesAPI;
