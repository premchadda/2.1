import { ValidationError } from "@trstprep/shared-config";
import { apiClient } from "../apiClient.js";

// Admin study API uses /admin/study-materials and /admin/chapters (including inactive records).
export const studyAPI = {
  getAll: (params = {}) =>
    apiClient.get("/admin/study-materials", {
      params: { includeInactive: true, ...params },
    }),

  getBySlug: (slug, params = {}) => {
    if (!slug || String(slug).trim() === "")
      throw new ValidationError("Study material slug is required");
    return apiClient.get("/admin/study-materials", {
      params: { slug: String(slug), includeInactive: true, ...params },
    });
  },

  getById: (id) => {
    if (id === undefined || id === null || String(id).trim() === "")
      throw new ValidationError("Study material slug or ID is required");
    return apiClient.get(
      `/admin/study-materials/${encodeURIComponent(String(id))}`,
    );
  },

  getChaptersBySlug: (slug, params = {}) => {
    if (!slug || String(slug).trim() === "")
      throw new ValidationError("Study material slug is required");
    return apiClient.get("/admin/chapters", {
      params: { slug: String(slug), includeInactive: true, ...params },
    });
  },

  getChapters: (studyMaterialId, params = {}) => {
    if (
      studyMaterialId === undefined ||
      studyMaterialId === null ||
      String(studyMaterialId).trim() === ""
    )
      throw new ValidationError("Study material slug or ID is required");
    return apiClient.get("/admin/chapters", {
      params: {
        studyMaterialId: String(studyMaterialId),
        includeInactive: true,
        ...params,
      },
    });
  },

  getResource: (id) => {
    if (id === undefined || id === null || String(id).trim() === "")
      throw new ValidationError("Resource ID is required");
    return apiClient.get(
      `/admin/study-materials/${encodeURIComponent(String(id))}`,
    );
  },
};

export default studyAPI;
