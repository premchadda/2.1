import { apiClient, ValidationError } from "./apiClient.js";

export const studyAPI = {
  getAll: (config) => apiClient.get("/api/study", config),

  getBySlug: (slug) => {
    if (!slug) throw new ValidationError("Study material slug is required");
    return apiClient.get(`/api/study/${slug}`);
  },

  getById: (slugOrId, { chapter, dedup } = {}) => {
    if (!slugOrId)
      throw new ValidationError("Study material slug or ID is required");
    return apiClient.get(`/api/study/${encodeURIComponent(slugOrId)}`, {
      params: chapter == null ? { hierarchy: "references" } : { chapter },
      ...(dedup === false ? { dedup: false } : {}),
    });
  },

  getChaptersBySlug: (slug) => {
    if (!slug) throw new ValidationError("Study material slug is required");
    return apiClient.get(`/api/study/${slug}/chapters`);
  },

  getChapters: (slugOrId) => {
    if (!slugOrId)
      throw new ValidationError("Study material slug or ID is required");
    return apiClient.get(`/api/study/${slugOrId}/chapters`);
  },

  getResource: (slug) => {
    if (!slug) throw new ValidationError("Resource slug is required");
    return apiClient.get(`/api/study/${slug}`);
  },
};
