import { apiClient } from "../apiClient.js";

const enc = (v) => encodeURIComponent(String(v));
const requireId = (id, label = "ID") => {
  if (id === undefined || id === null || String(id).trim() === "") {
    throw new Error(`${label} is required`);
  }
  return enc(id);
};

export function emitCacheInvalidation(scopes = []) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("admin:cache-invalidate", {
      detail: { scopes: Array.isArray(scopes) ? scopes : [scopes] },
    }),
  );
}

const withInvalidation = (promise, scopes) =>
  Promise.resolve(promise).then((res) => {
    emitCacheInvalidation(scopes);
    return res;
  });

export const adminAPI = {
  apiClient,
  invalidateCache: emitCacheInvalidation,
  get: (url, config) => apiClient.get(url, config),
  post: (url, data, config) => apiClient.post(url, data, config),
  put: (url, data, config) => apiClient.put(url, data, config),
  patch: (url, data, config) => apiClient.patch(url, data, config),
  delete: (url, config) => apiClient.delete(url, config),
  // Users
  getUsers: (params) => apiClient.get("/admin/users", { params }),
  updateUserProPass: (userId, data) =>
    apiClient.put(`/admin/users/${requireId(userId, "userId")}/pro-pass`, data),
  deleteUser: (userId) =>
    apiClient.delete(`/admin/users/${requireId(userId, "userId")}`),

  // Stages
  getStages: (params) =>
    apiClient.get("/admin/stages/with-test-counts", {
      params: { includeInactive: true, ...params },
    }),
  getStageDetails: (stageId) =>
    apiClient.get(`/admin/stages/${requireId(stageId, "stageId")}/details`),
  createStage: (data) =>
    withInvalidation(apiClient.post("/admin/stages", data), [
      "stages",
      "exams",
    ]),
  updateStage: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/stages/${requireId(id, "id")}`, data),
      ["stages", "exams"],
    ),
  deleteStage: (id) =>
    withInvalidation(apiClient.delete(`/admin/stages/${requireId(id, "id")}`), [
      "stages",
      "exams",
    ]),

  // Test Series
  getTestSeries: (params) =>
    apiClient.get("/admin/test-series", {
      params: { includeInactive: true, ...params },
    }),
  createTestSeries: (data) =>
    withInvalidation(apiClient.post("/admin/test-series", data), [
      "test-series",
    ]),
  updateTestSeries: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/test-series/${requireId(id, "id")}`, data),
      ["test-series"],
    ),
  deleteTestSeries: (id, permanent = false) =>
    withInvalidation(
      apiClient.delete(`/admin/test-series/${requireId(id, "id")}`, {
        params: permanent ? { permanent: true } : {},
      }),
      ["test-series", "tests"],
    ),

  // Tests
  getTests: (params) =>
    apiClient.get("/admin/tests", {
      params: { includeInactive: true, ...params },
    }),
  getTestCategories: (params, { signal } = {}) =>
    apiClient.get("/admin/test-categories", {
      params: { includeInactive: true, ...params },
      signal,
    }),
  createTest: (data) =>
    withInvalidation(apiClient.post("/admin/tests", data), [
      "tests",
      "test-series",
    ]),
  updateTest: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/tests/${requireId(id, "id")}`, data),
      ["tests", "test-series"],
    ),
  deleteTest: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/tests/${requireId(id, "id")}`, {
        timeout: 60000,
      }),
      ["tests", "test-series"],
    ),
  publishTest: (id, data = {}) =>
    withInvalidation(
      apiClient.post(`/admin/tests/${requireId(id, "id")}/publish`, data, {
        timeout: 60000,
      }),
      ["tests", "test-series", "live-tests"],
    ),
  unpublishTest: (id, data = {}) =>
    withInvalidation(
      apiClient.post(`/admin/tests/${requireId(id, "id")}/unpublish`, data, {
        timeout: 60000,
      }),
      ["tests", "test-series", "live-tests"],
    ),
  updateTestLifecycle: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/tests/${requireId(id, "id")}/lifecycle`, data, {
        timeout: 60000,
      }),
      ["tests", "test-series", "live-tests"],
    ),
  duplicateTest: (id, data = {}) =>
    withInvalidation(
      apiClient.post(`/admin/tests/${requireId(id, "id")}/duplicate`, data, {
        timeout: 60000,
      }),
      ["tests", "test-series"],
    ),
  archiveTest: (id, data = {}) =>
    withInvalidation(
      apiClient.post(`/admin/tests/${requireId(id, "id")}/archive`, data, {
        timeout: 60000,
      }),
      ["tests", "test-series", "live-tests"],
    ),
  shufflePreviewTest: (id, data = {}) =>
    apiClient.post(`/admin/tests/${requireId(id, "id")}/shuffle-preview`, data),
  getTestQuestions: (testId, params = {}) =>
    apiClient.get("/admin/questions", {
      params: { testId, includeInactive: true, ...params },
    }),
  attachTestQuestions: (testId, data) =>
    withInvalidation(
      apiClient.post(
        `/admin/tests/${requireId(testId, "testId")}/questions`,
        data,
      ),
      ["tests", "questions"],
    ),
  updateTestQuestionPlacement: (testId, questionId, data) =>
    withInvalidation(
      apiClient.put(
        `/admin/tests/${requireId(testId, "testId")}/questions/${requireId(questionId, "questionId")}`,
        data,
      ),
      ["tests", "questions"],
    ),
  detachTestQuestion: (testId, questionId) =>
    withInvalidation(
      apiClient.delete(
        `/admin/tests/${requireId(testId, "testId")}/questions/${requireId(questionId, "questionId")}`,
      ),
      ["tests", "questions"],
    ),
  bulkDeleteTests: (ids) =>
    apiClient.post("/admin/tests/bulk-delete", { ids }, { timeout: 60000 }),
  bulkStatusTests: (ids, status) =>
    withInvalidation(
      apiClient.post(
        "/admin/tests/bulk-status",
        { ids, status },
        { timeout: 60000 },
      ),
      ["tests", "test-series", "live-tests"],
    ),
  bulkUploadTests: (formData, config = {}) =>
    apiClient.post("/admin/tests/bulk", formData, {
      timeout: 300000,
      ...config,
    }),
  bulkUploadQuizzes: (formData, config = {}) =>
    apiClient.post("/admin/quizzes/bulk", formData, {
      timeout: 300000,
      ...config,
      // Backend expects multipart field name "file" for FormData uploads.
    }),
  // JSON variant (backend also accepts { quizzes: [...] }).
  bulkUploadQuizzesJson: (data, config = {}) =>
    apiClient.post(
      "/admin/quizzes/bulk",
      { quizzes: Array.isArray(data) ? data : (data?.quizzes ?? []) },
      { timeout: 300000, ...config },
    ),

  // Full Test JSON Import
  previewFullTest: (formData, config = {}) =>
    apiClient.post("/import/full-test/preview", formData, {
      timeout: 300000,
      ...config,
    }),
  importFullTest: (formData, config = {}) =>
    apiClient.post("/import/full-test/import", formData, {
      timeout: 300000,
      ...config,
    }),
  uploadFullTestJson: (formData, config = {}) =>
    apiClient.post("/import/full-test/upload", formData, {
      timeout: 300000,
      ...config,
    }),
  previewSingleTest: (index, params = {}, config = {}) =>
    apiClient.get(`/import/full-test/preview-test/${enc(index)}`, {
      params,
      timeout: 300000,
      ...config,
    }),
  finishFullTestUpload: (uploadSessionId) =>
    apiClient.post("/import/full-test/finish", { uploadSessionId }),
  importSelectedTests: (data, config = {}) =>
    apiClient.post("/import/full-test/import-selected", data, {
      timeout: 300000,
      ...config,
    }),

  // Test Categories
  createTestCategory: (data) =>
    withInvalidation(apiClient.post("/admin/test-categories", data), [
      "test-categories",
    ]),
  updateTestCategory: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/test-categories/${requireId(id, "id")}`, data),
      ["test-categories"],
    ),
  deleteTestCategory: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/test-categories/${requireId(id, "id")}`),
      ["test-categories"],
    ),

  // Exams & Exam Seasons
  getExams: (params) =>
    apiClient.get("/admin/exams", {
      params: { includeInactive: true, ...params },
    }),
  getExamInfo: (params) =>
    apiClient.get("/admin/exam-info", {
      params: { includeInactive: true, ...params },
    }),
  getExamSeasons: (params) =>
    apiClient.get("/admin/exam-seasons", {
      params: { includeInactive: true, ...params },
    }),
  createExamSeason: (data) =>
    withInvalidation(apiClient.post("/admin/exam-seasons", data), [
      "exam-seasons",
      "exams",
    ]),
  updateExamSeason: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/exam-seasons/${requireId(id, "seasonId")}`, data),
      ["exam-seasons", "exams"],
    ),
  deleteExamSeason: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/exam-seasons/${requireId(id, "seasonId")}`),
      ["exam-seasons", "exams"],
    ),
  previewSeasonRollover: (id, year) =>
    apiClient.get(`/admin/exam-seasons/${requireId(id, "seasonId")}/rollover`, {
      params: year !== undefined ? { year } : {},
    }),
  saveSeasonRollover: (id, year) =>
    withInvalidation(
      apiClient.post(
        `/admin/exam-seasons/${requireId(id, "seasonId")}/rollover`,
        {
          year,
        },
      ),
      ["exam-seasons"],
    ),
  saveSeasonConfiguration: (id, series) =>
    withInvalidation(
      apiClient.put(
        `/admin/exam-seasons/${requireId(id, "seasonId")}/configuration`,
        { series },
      ),
      ["exam-seasons"],
    ),
  publishSeasonRollover: (id, data = {}) =>
    withInvalidation(
      apiClient.post(
        `/admin/exam-seasons/${requireId(id, "seasonId")}/publish`,
        data,
      ),
      ["exam-seasons", "test-series", "tests", "exam-info"],
    ),
  materializeSeasonRollover: (id, data = {}) =>
    withInvalidation(
      apiClient.post(
        `/admin/exam-seasons/${requireId(id, "seasonId")}/materialize`,
        data,
      ),
      ["exam-seasons", "test-series", "tests", "exam-info"],
    ),

  // Payments & Monetization
  getPaymentStats: () => apiClient.get("/admin/payments/stats"),
  getTransactions: (params, config = {}) =>
    apiClient.get("/admin/payments/transactions", { ...config, params }),
  refundPayment: (id) =>
    apiClient.post(`/admin/payments/${requireId(id, "id")}/refund`),

  // Test Sections - use axios params to avoid manual URLSearchParams
  getSections: (params = {}) =>
    apiClient.get("/admin/sections", { params, timeout: 60000 }),
  getSectionsForTest: (params = {}) =>
    apiClient.get("/admin/sections/for-test", { params, timeout: 60000 }),
  createSection: (data) => apiClient.post("/admin/sections", data),
  updateSection: (id, data) =>
    apiClient.put(`/admin/sections/${requireId(id, "id")}`, data),
  deleteSection: (id) =>
    apiClient.delete(`/admin/sections/${requireId(id, "id")}`),
  applySectionPreset: (data) => apiClient.post("/admin/sections/preset", data),
  dedupSections: () => apiClient.post("/admin/sections/dedup"),
  getSectionAliases: () => apiClient.get("/admin/sections/aliases"),
  createSectionAlias: (data) => apiClient.post("/admin/sections/aliases", data),
  updateSectionAlias: (id, data) =>
    apiClient.put(`/admin/sections/aliases/${requireId(id, "id")}`, data),
  deleteSectionAlias: (id) =>
    apiClient.delete(`/admin/sections/aliases/${requireId(id, "id")}`),
  resolveSectionAlias: (name) =>
    apiClient.get(`/admin/sections/resolve/${enc(name)}`),

  // Study Materials
  getStudyMaterials: (deletedOrParams = false) => {
    const params =
      typeof deletedOrParams === "object" && deletedOrParams !== null
        ? { includeInactive: true, ...deletedOrParams }
        : {
            includeInactive: true,
            ...(deletedOrParams ? { deleted: true } : {}),
          };
    return apiClient.get("/admin/study-materials", { params });
  },
  createStudyMaterial: (data) =>
    withInvalidation(apiClient.post("/admin/study-materials", data), [
      "study-materials",
    ]),
  updateStudyMaterial: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/study-materials/${requireId(id, "id")}`, data),
      ["study-materials"],
    ),
  deleteStudyMaterial: (id, permanent = false) =>
    withInvalidation(
      apiClient.delete(`/admin/study-materials/${requireId(id, "id")}`, {
        params: permanent ? { permanent: true } : {},
      }),
      ["study-materials"],
    ),
  restoreStudyMaterial: (id) =>
    withInvalidation(
      apiClient.put(`/admin/study-materials/${requireId(id, "id")}/restore`),
      ["study-materials"],
    ),
  reorderStudyMaterials: async (orderedIds) => {
    // Batch reorder to avoid thundering herd; limit concurrency to 3
    const batchSize = 3;
    const results = [];
    for (let i = 0; i < orderedIds.length; i += batchSize) {
      const batch = orderedIds.slice(i, i + batchSize);
      const batchResults = await Promise.allSettled(
        batch.map((id, idx) =>
          apiClient.put(`/admin/study-materials/${requireId(id, "id")}`, {
            order: i + idx,
          }),
        ),
      );
      results.push(...batchResults);
    }
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length)
      throw new Error(`Reorder partially failed: ${failed.length} items`);
    emitCacheInvalidation(["study-materials"]);
    return results;
  },

  // Chapters (for study materials)
  getChapters: (studyMaterialId, params = {}) =>
    apiClient.get("/admin/chapters", {
      params: {
        includeInactive: true,
        ...(studyMaterialId ? { studyMaterialId } : {}),
        ...params,
      },
    }),
  createChapter: (data) =>
    withInvalidation(apiClient.post("/admin/chapters", data), [
      "chapters",
      "study-materials",
    ]),
  updateChapter: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/chapters/${requireId(id, "id")}`, data),
      ["chapters", "study-materials"],
    ),
  deleteChapter: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/chapters/${requireId(id, "id")}`),
      ["chapters", "study-materials"],
    ),

  // Subject Videos
  getSubjectVideos: (studyMaterialId, chapterId, params = {}) =>
    apiClient.get("/admin/subject-videos", {
      params: {
        includeInactive: true,
        ...(studyMaterialId ? { studyMaterialId } : {}),
        ...(chapterId ? { chapterId } : {}),
        ...params,
      },
    }),
  createSubjectVideo: (data) =>
    withInvalidation(apiClient.post("/admin/subject-videos", data), [
      "study-materials",
    ]),
  updateSubjectVideo: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/subject-videos/${requireId(id, "id")}`, data),
      ["study-materials"],
    ),
  deleteSubjectVideo: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/subject-videos/${requireId(id, "id")}`),
      ["study-materials"],
    ),

  // Subject PDFs
  getSubjectPdfs: (studyMaterialId, chapterId, params = {}) =>
    apiClient.get("/admin/subject-pdfs", {
      params: {
        includeInactive: true,
        ...(studyMaterialId ? { studyMaterialId } : {}),
        ...(chapterId ? { chapterId } : {}),
        ...params,
      },
    }),
  createSubjectPdf: (data) =>
    withInvalidation(apiClient.post("/admin/subject-pdfs", data), [
      "study-materials",
    ]),
  updateSubjectPdf: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/subject-pdfs/${requireId(id, "id")}`, data),
      ["study-materials"],
    ),
  deleteSubjectPdf: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/subject-pdfs/${requireId(id, "id")}`),
      ["study-materials"],
    ),

  // Topic Tests
  getTopicTests: (studyMaterialId, chapterId, params = {}) =>
    apiClient.get("/admin/topic-tests", {
      params: {
        includeInactive: true,
        ...(studyMaterialId ? { studyMaterialId } : {}),
        ...(chapterId ? { chapterId } : {}),
        ...params,
      },
    }),
  createTopicTest: (data) =>
    withInvalidation(apiClient.post("/admin/topic-tests", data), [
      "study-materials",
    ]),
  deleteTopicTest: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/topic-tests/${requireId(id, "id")}`),
      ["study-materials"],
    ),

  // Curriculum Clone & Passages
  cloneCurriculum: (data) =>
    withInvalidation(apiClient.post("/admin/curriculum/clone", data), [
      "curriculum",
      "study-materials",
      "chapters",
    ]),
  cloneCurriculumBranch: (data) =>
    withInvalidation(apiClient.post("/admin/curriculum/clone-branch", data), [
      "curriculum",
      "study-materials",
      "chapters",
    ]),
  getPassages: (params = {}) =>
    apiClient.get("/admin/passages", {
      params: { includeInactive: true, ...params },
    }),
  getPassageById: (id) =>
    apiClient.get(`/admin/passages/${requireId(id, "passageId")}`),
  createPassage: (data) =>
    withInvalidation(apiClient.post("/admin/passages", data), [
      "passages",
      "curriculum",
    ]),
  updatePassage: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/passages/${requireId(id, "passageId")}`, data),
      ["passages", "curriculum"],
    ),
  deletePassage: (id, force = false) =>
    withInvalidation(
      apiClient.delete(`/admin/passages/${requireId(id, "passageId")}`, {
        params: force ? { force: true } : {},
      }),
      ["passages", "curriculum"],
    ),

  // Current Affairs & CA Quiz
  getCurrentAffairsQuiz: (id) =>
    apiClient.get(
      `/admin/current-affairs/${requireId(id, "currentAffairsId")}/quiz`,
    ),
  upsertCurrentAffairsQuiz: (id, data) =>
    withInvalidation(
      apiClient.put(
        `/admin/current-affairs/${requireId(id, "currentAffairsId")}/quiz`,
        data,
      ),
      ["current-affairs"],
    ),
  deleteCurrentAffairsQuiz: (id) =>
    withInvalidation(
      apiClient.delete(
        `/admin/current-affairs/${requireId(id, "currentAffairsId")}/quiz`,
      ),
      ["current-affairs"],
    ),

  // Trash
  getTrash: () => apiClient.get("/admin/trash"),
  restoreTrashItem: (itemId, table) =>
    apiClient.put(`/admin/trash/${requireId(itemId, "itemId")}/restore`, null, {
      params: { table },
    }),
  deleteTrashItem: (itemId, table) =>
    apiClient.delete(`/admin/trash/${requireId(itemId, "itemId")}`, {
      params: { table },
    }),
  emptyTrash: () => apiClient.delete("/admin/trash"),

  // Users 2FA — for user (student) accounts, not admin personal (global toggle in Settings → Security)
  getUsersTwoFactorOverview: (params) =>
    apiClient.get("/admin/users/2fa-overview", { params }),
  adminDisableUserTwoFactor: (userId) =>
    apiClient.post(`/admin/users/${requireId(userId, "userId")}/2fa/disable`),

  // Questions
  getQuestions: (params) =>
    apiClient.get("/admin/questions", {
      params: { includeInactive: true, ...params },
    }),
  getQuestionCountsByTest: () =>
    apiClient.get("/admin/questions/count-by-test"),
  createQuestion: (data) =>
    withInvalidation(apiClient.post("/admin/questions", data), [
      "questions",
      "tests",
    ]),
  updateQuestion: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/questions/${requireId(id, "id")}`, data),
      ["questions", "tests"],
    ),
  deleteQuestion: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/questions/${requireId(id, "id")}`),
      ["questions", "tests"],
    ),
  bulkDeleteQuestions: (ids) =>
    withInvalidation(
      apiClient.delete("/admin/questions/bulk", { data: { ids } }),
      ["questions", "tests"],
    ),
  bulkUploadQuestions: (formData, config = {}) =>
    withInvalidation(
      apiClient.post("/admin/questions/bulk", formData, {
        timeout: 300000,
        ...config,
      }),
      ["questions", "tests"],
    ),

  // Import
  getImportHistory: (limit = 20) =>
    apiClient.get("/admin/questions/import-history", { params: { limit } }),

  // Moderation
  getModerationDoubts: (params, config = {}) =>
    apiClient.get("/admin/moderation/doubts", { ...config, params }),
  getModerationStats: () => apiClient.get("/admin/moderation/stats"),
  updateDoubtStatus: (id, status) =>
    apiClient.put(`/admin/moderation/doubts/${requireId(id, "id")}/status`, {
      status,
    }),
  deleteDoubt: (id) =>
    apiClient.delete(`/admin/moderation/doubts/${requireId(id, "id")}`),
  // alias kept for backward compat
  get deleteModerationDoubt() {
    return this.deleteDoubt;
  },

  // Exam Categories
  getExamCategories: (params) =>
    apiClient.get("/admin/exam-categories", {
      params: { includeInactive: true, ...params },
    }),
  createExamCategory: (data) =>
    withInvalidation(apiClient.post("/admin/exam-categories", data), [
      "exam-categories",
    ]),
  updateExamCategory: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/exam-categories/${requireId(id, "id")}`, data),
      ["exam-categories"],
    ),
  deleteExamCategory: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/exam-categories/${requireId(id, "id")}`),
      ["exam-categories"],
    ),

  // Leaderboards
  getLeaderboards: (params) =>
    apiClient.get("/admin/leaderboards/list", { params }),
  getLeaderboardAttempts: (params) =>
    apiClient.get("/admin/leaderboards/attempts", { params }),
  getLeaderboardStats: () => apiClient.get("/admin/leaderboards/stats"),
  createLeaderboard: (data) => apiClient.post("/admin/leaderboards", data),
  updateLeaderboard: (id, data) =>
    apiClient.put(`/admin/leaderboards/${requireId(id, "id")}`, data),
  deleteLeaderboard: (id) =>
    apiClient.delete(`/admin/leaderboards/${requireId(id, "id")}`),
  recalculateLeaderboard: (id) =>
    apiClient.post(`/admin/leaderboards/${requireId(id, "id")}/recalculate`),
  recalculateDailyLeaderboard: () =>
    apiClient.post("/admin/leaderboards/recalculate/daily"),
  recalculateWeeklyLeaderboard: () =>
    apiClient.post("/admin/leaderboards/recalculate/weekly"),
  resetLeaderboard: (id) =>
    apiClient.post(`/admin/leaderboards/${requireId(id, "id")}/reset`),
  archiveLeaderboard: (id) =>
    apiClient.post(`/admin/leaderboards/${requireId(id, "id")}/archive`),

  // Banners
  getBanners: () => apiClient.get("/admin/banners"),
  createBanner: (data) => apiClient.post("/admin/banners", data),
  updateBanner: (id, data) =>
    apiClient.put(`/admin/banners/${requireId(id, "id")}`, data),
  deleteBanner: (id) =>
    apiClient.delete(`/admin/banners/${requireId(id, "id")}`),

  // FAQs
  getFaqs: () => apiClient.get("/admin/faqs"),
  createFaq: (data) => apiClient.post("/admin/faqs", data),
  updateFaq: (id, data) =>
    apiClient.put(`/admin/faqs/${requireId(id, "id")}`, data),
  deleteFaq: (id) => apiClient.delete(`/admin/faqs/${requireId(id, "id")}`),

  // Promotions
  getPromotions: () => apiClient.get("/admin/promotions"),
  createPromotion: (data) => apiClient.post("/admin/promotions", data),
  updatePromotion: (id, data) =>
    apiClient.put(`/admin/promotions/${requireId(id, "id")}`, data),
  deletePromotion: (id) =>
    apiClient.delete(`/admin/promotions/${requireId(id, "id")}`),

  // Quizzes
  getQuizzes: (params = {}) =>
    apiClient.get("/admin/quizzes", {
      params: { includeInactive: true, ...params },
    }),
  createQuiz: (data) =>
    withInvalidation(apiClient.post("/admin/quizzes", data), ["quizzes"]),
  updateQuiz: (id, data) =>
    withInvalidation(
      apiClient.put(`/admin/quizzes/${requireId(id, "id")}`, data),
      ["quizzes"],
    ),
  deleteQuiz: (id) =>
    withInvalidation(
      apiClient.delete(`/admin/quizzes/${requireId(id, "id")}`),
      ["quizzes"],
    ),
  duplicateQuiz: (id) =>
    withInvalidation(
      apiClient.post(`/admin/quizzes/${requireId(id, "id")}/duplicate`),
      ["quizzes"],
    ),
  bulkStatusQuizzes: (idsOrPayload, statusOrOptions) => {
    const payload =
      idsOrPayload &&
      typeof idsOrPayload === "object" &&
      !Array.isArray(idsOrPayload)
        ? idsOrPayload
        : {
            ids: idsOrPayload,
            ...(typeof statusOrOptions === "string"
              ? { status: statusOrOptions }
              : statusOrOptions),
          };
    return withInvalidation(
      apiClient.post("/admin/quizzes/bulk-status", payload),
      ["quizzes"],
    );
  },

  // Live Tests
  getLiveTests: (params, signal) =>
    apiClient.get("/admin/live-tests", { params, signal }),
  createLiveTest: (data) => apiClient.post("/admin/live-tests", data),
  updateLiveTest: (id, data) =>
    apiClient.put(`/admin/live-tests/${requireId(id, "id")}`, data),
  deleteLiveTest: (id) =>
    apiClient.delete(`/admin/live-tests/${requireId(id, "id")}`),
  bulkUploadLiveTests: (data) =>
    apiClient.post("/admin/live-tests/bulk", data, { timeout: 300000 }),

  // NOTE: dead PYP admin methods (getPYPs/createPYP/updatePYP/deletePYP/
  // bulkUploadPYP) removed — grep confirmed zero in-territory callers.
  // PYP reads go through the public endpoints (/api/previous-year-papers,
  // /api/pyps) instead of a non-existent /admin/pyp route.

  // Enrollments
  getEnrollments: (params) => apiClient.get("/admin/enrollments", { params }),

  // Results & Activity
  getResults: (params) => apiClient.get("/admin/results", { params }),
  getResultDetail: (id) =>
    apiClient.get(`/admin/results/${requireId(id, "id")}`),
  getRecentActivity: () => apiClient.get("/admin/recent-activity"),
  getActivityOrder: () => apiClient.get("/admin/activity-order"),
  getActivityLogs: (params) =>
    apiClient.get("/admin/activity-logs", { params }),

  // User Analytics
  getUserAnalytics: () => apiClient.get("/users/analytics"),

  // Public Leaderboard - fixed encoding and param handling
  getLeaderboard: (seriesId) => {
    if (!seriesId) throw new Error("seriesId is required");
    return apiClient.get("/leaderboards", {
      params: { testId: String(seriesId) },
    });
  },

  // Bookmarks
  getBookmarks: () => apiClient.get("/bookmarks"),
  createBookmark: (data) => apiClient.post("/bookmarks", data),
  updateBookmark: (id, data) =>
    apiClient.put(`/bookmarks/${requireId(id, "id")}`, data),
  deleteBookmark: (id) => apiClient.delete(`/bookmarks/${requireId(id, "id")}`),
  toggleBookmark: (data) => apiClient.post("/bookmarks/toggle", data),
  checkBookmark: (itemType, itemId) =>
    apiClient.get(`/bookmarks/check/${enc(itemType)}/${enc(itemId)}`),

  // Notifications
  getNotifications: (params) => apiClient.get("/notifications", { params }),
  getUnreadCount: () => apiClient.get("/notifications/unread-count"),
  markNotificationRead: (id) =>
    apiClient.put(`/notifications/${requireId(id, "id")}/read`),
  markAllNotificationsRead: () => apiClient.put("/notifications/read-all"),
  deleteNotification: (id) =>
    apiClient.delete(`/notifications/${requireId(id, "id")}`),

  // Achievements
  getAchievements: () => apiClient.get("/achievements"),
  checkAchievements: () => apiClient.get("/achievements/check"),
  getAchievementLeaderboard: () => apiClient.get("/achievements/leaderboard"),

  // Coming Soon / Maintenance config (app_settings row `coming_soon_config`)
  // Backend: apps/backend/src/api/routes/admin-extras.js
  getComingSoonConfig: () => apiClient.get("/admin/coming-soon-config"),
  updateComingSoonConfig: (payload) =>
    apiClient.put("/admin/coming-soon-config", payload),
};

export default adminAPI;
