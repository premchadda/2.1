import { ValidationError } from "@trstprep/shared-config";
import { apiClient } from "../apiClient.js";
import { emitCacheInvalidation } from "./adminAPI.js";

const enc = (v) => encodeURIComponent(String(v));
const requireQuestionId = (id) => {
  if (id === undefined || id === null || String(id).trim() === "") {
    throw new ValidationError("Question ID is required");
  }
  return enc(id);
};

export const questionsAPI = {
  getAll: async ({
    page = 1,
    limit = 20,
    search,
    testId,
    category,
    seriesId,
    status,
    subjectId,
    chapterId,
    topicId,
    subtopicId,
    excludeTestId,
    isPractice,
    includeInactive = true,
  } = {}) => {
    const params = {
      limit: Math.min(Math.max(Number(limit) || 20, 1), 100),
      page: Math.max(Number(page) || 1, 1),
      includeInactive,
    };
    if (search) params.search = String(search).trim();
    if (testId) params.testId = String(testId);
    if (category) params.category = category;
    if (seriesId) params.seriesId = seriesId;
    if (status) params.status = status;
    if (subjectId) params.subjectId = subjectId;
    if (chapterId) params.chapterId = chapterId;
    if (topicId) params.topicId = topicId;
    if (subtopicId) params.subtopicId = subtopicId;
    if (excludeTestId) params.excludeTestId = excludeTestId;
    if (isPractice !== undefined) params.isPractice = isPractice;
    return apiClient.get("/admin/questions", { params });
  },
  getByTestId: (testId, params = {}) => {
    if (testId === undefined || testId === null || String(testId).trim() === "")
      throw new ValidationError("Test ID is required");
    return apiClient.get("/admin/questions", {
      params: {
        testId: String(testId),
        limit: 100,
        includeInactive: true,
        ...params,
      },
    });
  },
  create: (data) => {
    if (!data || typeof data !== "object") {
      throw new ValidationError("Question payload is required");
    }
    const stem = data.questionText ?? data.question_text ?? data.text ?? "";
    if (!String(stem).trim()) {
      throw new ValidationError("Question text is required");
    }
    const qType = String(data.type || "mcq").toLowerCase();
    const isChoiceType = !["numeric", "numerical", "descriptive"].includes(
      qType,
    );
    if (isChoiceType) {
      if (!Array.isArray(data.options) || data.options.length < 2) {
        throw new ValidationError("At least 2 options are required");
      }
      const rawCorrect =
        data.correctOption ??
        data.correct_option ??
        data.correctAnswer ??
        data.correct_answer ??
        data.correct;
      const rawCorrectMulti = data.correctOptions ?? data.correct_options;
      if (qType === "msq" && Array.isArray(rawCorrectMulti)) {
        if (
          rawCorrectMulti.length === 0 ||
          rawCorrectMulti.some((idx) => {
            const n = Number(idx);
            return !Number.isInteger(n) || n < 0 || n >= data.options.length;
          })
        ) {
          throw new ValidationError("Invalid correct answer options");
        }
      } else if (
        rawCorrect === undefined ||
        rawCorrect === null ||
        rawCorrect === ""
      ) {
        throw new ValidationError("correct answer is required");
      } else if (
        typeof rawCorrect === "string" &&
        /^[A-Za-z]$/.test(rawCorrect.trim())
      ) {
        const letterIdx = rawCorrect.trim().toUpperCase().charCodeAt(0) - 65;
        if (letterIdx < 0 || letterIdx >= data.options.length) {
          throw new ValidationError("Invalid correct answer index");
        }
      } else {
        const correctIdx = Number(rawCorrect);
        if (
          !Number.isInteger(correctIdx) ||
          correctIdx < 0 ||
          correctIdx >= data.options.length
        ) {
          throw new ValidationError("Invalid correct answer index");
        }
      }
    }
    return apiClient.post("/admin/questions", data).then((res) => {
      emitCacheInvalidation(["questions", "tests"]);
      return res;
    });
  },
  update: (id, data) => {
    return apiClient
      .put(`/admin/questions/${requireQuestionId(id)}`, data)
      .then((res) => {
        emitCacheInvalidation(["questions", "tests"]);
        return res;
      });
  },
  delete: (id) => {
    return apiClient
      .delete(`/admin/questions/${requireQuestionId(id)}`)
      .then((res) => {
        emitCacheInvalidation(["questions", "tests"]);
        return res;
      });
  },
  duplicate: (id) => {
    return apiClient
      .post(`/admin/questions/${requireQuestionId(id)}/duplicate`)
      .then((res) => {
        emitCacheInvalidation(["questions", "tests"]);
        return res;
      });
  },
  restore: (id) => {
    return apiClient
      .put(`/admin/questions/${requireQuestionId(id)}/restore`)
      .then((res) => {
        emitCacheInvalidation(["questions", "tests"]);
        return res;
      });
  },
  reorder: (data) => {
    return apiClient.put("/admin/questions/reorder", data).then((res) => {
      emitCacheInvalidation(["questions", "tests"]);
      return res;
    });
  },
  bulkUpload: (data) => {
    if (!data || !Array.isArray(data.questions)) {
      throw new ValidationError("Questions array is required");
    }
    if (data.questions.length === 0) {
      throw new ValidationError("At least one question is required");
    }
    return apiClient.post("/admin/questions/bulk", data).then((res) => {
      emitCacheInvalidation(["questions", "tests"]);
      return res;
    });
  },
};

export default questionsAPI;
