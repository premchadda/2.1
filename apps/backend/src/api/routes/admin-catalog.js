import express from "express";
import multer from "multer";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { parseAssetId } from "../../shared/utils/parseAssetId.js";
import { buildAssetUrlMap } from "./admin-assets.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { invalidateStudyCaches } from "../../utils/cache.js";
import logger from "../../infrastructure/logger/logger.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { aiRateLimiter } from "../../middleware/aiRateLimiter.js";
import { callAIWithFallback } from "../../modules/ai/aiClient.js";
import { sanitizeForPrompt } from "../../modules/ai/aiMentor.service.js";
import {
  parseCSVBuffer,
  parseJSONBuffer,
  parseSpreadsheetBuffer,
} from "../../services/import/enhancedImporter.js";

const router = express.Router();

router.use(protect);
router.use(admin);

// ===== VIDEOS MANAGEMENT =====
router.get(
  "/videos",
  asyncHandler(async (req, res) => {
    const videos = await dbHelpers.find("videos", { isActive: true });
    res.json({ success: true, data: videos });
  }),
);

router.post(
  "/videos",
  asyncHandler(async (req, res) => {
    const newVideo = await dbHelpers.insertOne("videos", {
      ...req.body,
      createdAt: new Date().toISOString(),
    });
    Promise.allSettled([
      invalidateStudyCaches(),
      invalidateResponseCache("public-search-v2"),
    ]).catch(() => {});
    res.status(201).json({ success: true, data: newVideo });
  }),
);

const runQuizTransaction = async (fn) => {
  if (typeof dbHelpers.withTransaction === "function") {
    return dbHelpers.withTransaction(fn);
  }
  if (typeof dbHelpers.pool?.connect === "function") {
    let client;
    try {
      client = await dbHelpers.pool.connect();
      await client.query("BEGIN");
      const res = await fn(client);
      await client.query("COMMIT");
      return res;
    } catch (err) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }
      throw err;
    } finally {
      if (client) client.release();
    }
  }
  return fn(dbHelpers.pool);
};

const parseQuizQuestionIds = (questionIds) => {
  if (!Array.isArray(questionIds)) return [];
  return [
    ...new Set(
      questionIds
        .map((id) => (typeof id === "number" ? id : parseInt(id, 10)))
        .filter((id) => !isNaN(id) && id > 0),
    ),
  ];
};

const invalidateQuizCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("tests-tag-v2"),
    invalidateResponseCache("public-quizzes"),
    invalidateResponseCache("public-stats-v2"),
    invalidateResponseCache("tests-list-v2"),
    invalidateResponseCache("public-search-v2"),
  ]).catch(() => {});
};

const syncQuizQuestions = async (
  quizId,
  questionIds,
  existingClient = null,
  { strict = false } = {},
) => {
  if (!quizId || !Array.isArray(questionIds)) return;
  const cleanIds = parseQuizQuestionIds(questionIds);
  const exec = async (client) => {
    await client.query(
      "UPDATE quizzes SET question_ids = $1::integer[], total_questions = $2 WHERE id = $3",
      [cleanIds, cleanIds.length, quizId],
    );
    if (cleanIds.length > 0) {
      // Only claim unowned questions so shared questions are not stolen from other quizzes
      await client.query(
        "UPDATE questions SET quiz_id = $1 WHERE id = ANY($2) AND quiz_id IS NULL",
        [quizId, cleanIds],
      );
      await client.query(
        "UPDATE questions SET quiz_id = NULL WHERE quiz_id = $1 AND NOT (id = ANY($2))",
        [quizId, cleanIds],
      );
    } else {
      await client.query(
        "UPDATE questions SET quiz_id = NULL WHERE quiz_id = $1",
        [quizId],
      );
    }

    // Sync normalized quiz_questions M2M junction table when present (post-migration 170)
    try {
      const regRes = await client.query(
        "SELECT to_regclass('public.quiz_questions') IS NOT NULL AS enabled",
      );
      if (regRes?.rows?.[0]?.enabled) {
        if (cleanIds.length > 0) {
          await client.query(
            "DELETE FROM quiz_questions WHERE quiz_id = $1 AND NOT (question_id = ANY($2::int[]))",
            [quizId, cleanIds],
          );
          await client.query(
            `INSERT INTO quiz_questions (quiz_id, question_id, order_index)
             SELECT $1, u.qid, (u.ord - 1)::int
             FROM unnest($2::int[]) WITH ORDINALITY AS u(qid, ord)
             ON CONFLICT (quiz_id, question_id) DO UPDATE
               SET order_index = EXCLUDED.order_index`,
            [quizId, cleanIds],
          );
        } else {
          await client.query("DELETE FROM quiz_questions WHERE quiz_id = $1", [
            quizId,
          ]);
        }
      }
    } catch (m2mErr) {
      if (strict) throw m2mErr;
      logger.warn("[Quizzes] quiz_questions M2M sync skipped:", m2mErr.message);
    }
  };
  if (existingClient) {
    await exec(existingClient);
  } else {
    await runQuizTransaction(exec);
  }
};

const resolveExistingQuizQuestionIds = async (
  quiz,
  { strict = false } = {},
) => {
  const fromArray = parseQuizQuestionIds(
    quiz?.questionIds ?? quiz?.question_ids,
  );
  if (fromArray.length > 0) return fromArray;
  const quizId = quiz?.id ?? quiz?._id;
  if (!quizId || typeof dbHelpers.pool?.query !== "function") return [];

  try {
    const regRes = await dbHelpers.pool.query(
      "SELECT to_regclass('public.quiz_questions') IS NOT NULL AS enabled",
    );
    if (regRes?.rows?.[0]?.enabled) {
      const m2mRes = await dbHelpers.pool.query(
        "SELECT question_id FROM quiz_questions WHERE quiz_id = $1 ORDER BY order_index ASC",
        [quizId],
      );
      const ids = parseQuizQuestionIds(
        (m2mRes?.rows || []).map((r) => r.question_id),
      );
      if (ids.length > 0) return ids;
    }
    const qRes = await dbHelpers.pool.query(
      "SELECT id FROM questions WHERE quiz_id = $1 AND COALESCE(is_deleted, false) = false",
      [quizId],
    );
    return parseQuizQuestionIds((qRes?.rows || []).map((r) => r.id));
  } catch (error) {
    if (strict) throw error;
    return [];
  }
};

const validateActiveQuizQuestions = async (payload) => {
  const isActiveQuiz =
    payload.is_active !== false && payload.status !== "draft";
  if (!isActiveQuiz) return null;

  const cleanIds = parseQuizQuestionIds(payload.question_ids);
  if (cleanIds.length === 0) {
    return {
      status: 400,
      message:
        "Active quizzes must include at least 1 question (save as draft to create an empty quiz).",
    };
  }

  if (typeof dbHelpers.pool?.query === "function") {
    const { rows } = await dbHelpers.pool.query(
      "SELECT id FROM questions WHERE id = ANY($1::int[]) AND is_active = false",
      [cleanIds],
    );
    if (Array.isArray(rows) && rows.length > 0) {
      return {
        status: 400,
        code: "INACTIVE_QUESTIONS",
        message:
          "Cannot attach inactive questions (e.g. unreviewed AI fallback questions) to an active quiz. Save as draft or activate the questions first.",
      };
    }
  }
  return null;
};

const handleUpdateQuiz = asyncHandler(async (req, res) => {
  const existing = await dbHelpers.findById("quizzes", req.params.id);
  if (!existing) {
    return res.status(404).json({ success: false, message: "Quiz not found" });
  }

  const expectedVersion =
    req.body?.expectedVersion ?? req.body?.expected_version;
  if (
    expectedVersion !== undefined &&
    expectedVersion !== null &&
    expectedVersion !== ""
  ) {
    const currentVersion = Number(existing.version ?? 1);
    if (Number(expectedVersion) !== currentVersion) {
      return res.status(409).json({
        success: false,
        code: "VERSION_CONFLICT",
        message: `Quiz has been modified by another user (expected version ${expectedVersion}, current version ${currentVersion})`,
        currentVersion,
      });
    }
  }

  const normalized = normalizeQuizPayload(req.body);
  // The membership writer derives count from the same ordered list.
  const changesMembership = Array.isArray(normalized.question_ids);
  if (changesMembership) {
    normalized.question_ids = parseQuizQuestionIds(normalized.question_ids);
    normalized.total_questions = normalized.question_ids.length;
  } else {
    delete normalized.total_questions;
  }
  const wasActive =
    (existing.isActive ?? existing.is_active) !== false &&
    existing.status !== "draft";
  const effectiveStatus = normalized.status ?? existing.status;
  const effectiveIsActive =
    normalized.is_active ?? existing.isActive ?? existing.is_active;
  const isActivatingOrActive =
    effectiveIsActive !== false && effectiveStatus !== "draft";

  if (isActivatingOrActive && (changesMembership || !wasActive)) {
    const effectiveQuestionIds = Array.isArray(normalized.question_ids)
      ? normalized.question_ids
      : await resolveExistingQuizQuestionIds(existing);
    const validationErr = await validateActiveQuizQuestions({
      ...normalized,
      status: effectiveStatus,
      is_active: effectiveIsActive,
      question_ids: effectiveQuestionIds,
    });
    if (validationErr) {
      return res.status(validationErr.status).json({
        success: false,
        code: validationErr.code,
        message: validationErr.message,
      });
    }
  }

  const nextVersion = Number(existing.version ?? 1) + 1;
  const updated = await runQuizTransaction(async (client) => {
    const result = await client.query(
      "SELECT version FROM quizzes WHERE id = $1 FOR UPDATE",
      [existing.id ?? existing._id],
    );
    const locked = result.rows[0];
    if (!locked) return null;
    const lockedVersion = Number(locked.version ?? 1);
    if (lockedVersion !== nextVersion - 1)
      return { conflictVersion: lockedVersion };
    const updatedQuiz = await dbHelpers.updateById(
      "quizzes",
      req.params.id,
      {
        ...normalized,
        version: nextVersion,
        updatedAt: new Date().toISOString(),
      },
      client,
    );
    if (!updatedQuiz) return null;
    if (Array.isArray(normalized.question_ids)) {
      await syncQuizQuestions(
        updatedQuiz.id || req.params.id,
        normalized.question_ids,
        client,
        { strict: true },
      );
    }
    return updatedQuiz;
  });
  if (!updated) {
    return res.status(404).json({ success: false, message: "Quiz not found" });
  }
  if (updated.conflictVersion != null) {
    return res.status(409).json({
      success: false,
      code: "VERSION_CONFLICT",
      message: "Quiz changed while saving.",
      currentVersion: updated.conflictVersion,
    });
  }
  await invalidateQuizCaches();
  res.json({ success: true, data: updated });
});

// ===== QUIZZES MANAGEMENT =====
// Maps the admin-panel camelCase quiz form to real quizzes columns.
// Unknown/legacy fields are dropped instead of crashing insertOne.
const normalizeQuizPayload = (body = {}) => {
  const payload = {};
  const set = (col, val) => {
    if (payload[col] === undefined && val !== undefined && val !== null)
      payload[col] = val;
  };
  // Case-insensitive header lookup for CSV/Excel imports where column names
  // vary (e.g. "Question", "Quiz Title", "Option A", "Correct Option").
  const lowerMap = {};
  for (const k of Object.keys(body))
    lowerMap[String(k).toLowerCase().trim()] = body[k];
  const pick = (...keys) => {
    for (const k of keys) {
      if (body[k] !== undefined && body[k] !== null && body[k] !== "")
        return body[k];
      const lk = String(k).toLowerCase();
      if (
        lowerMap[lk] !== undefined &&
        lowerMap[lk] !== null &&
        lowerMap[lk] !== ""
      )
        return lowerMap[lk];
    }
    return undefined;
  };
  set(
    "title",
    pick(
      "title",
      "name",
      "question",
      "q",
      "quiz title",
      "quiz_title",
      "quizTitle",
      "quiz name",
      "quiz_name",
    ),
  );
  set(
    "description",
    pick("description", "details", "detail", "desc", "explanation"),
  );
  set("subject", body.subject);
  set("chapter", body.chapter);
  set("topic", body.topic);
  const parseOptionalInt = (v) => {
    if (v === undefined || v === null || v === "") return undefined;
    const n = parseInt(v, 10);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  set("subject_id", parseOptionalInt(body.subjectId ?? body.subject_id));
  set("chapter_id", parseOptionalInt(body.chapterId ?? body.chapter_id));
  set("topic_id", parseOptionalInt(body.topicId ?? body.topic_id));
  set("category", body.category);
  set("slug", body.slug);
  set("difficulty", body.difficulty);
  set("instructions", body.instructions);
  set("status", body.status);
  set("duration", body.duration);
  set("total_marks", body.totalMarks ?? body.total_marks);
  set(
    "total_questions",
    body.totalQuestions ??
      body.total_questions ??
      body.questionCount ??
      body.question_count,
  );
  const passingVal =
    body.passingMarks ??
    body.passing_marks ??
    body.passingScore ??
    body.passing_score;
  set("passing_score", passingVal);
  set("passing_marks", passingVal);
  set("negative_marking", body.negativeMarking ?? body.negative_marking);
  set("is_pro", body.isPro ?? body.is_pro);
  set("is_public", body.isPublic ?? body.is_public);
  set("is_active", body.isActive ?? body.is_active);
  set("shuffle_questions", body.shuffleQuestions ?? body.shuffle_questions);
  set("shuffle_options", body.shuffleOptions ?? body.shuffle_options);
  set("show_answers", body.showAnswers ?? body.show_answers);
  set("created_by", body.createdBy ?? body.created_by);
  set("metadata", body.metadata);
  if (Array.isArray(body.tags)) {
    set("tags", body.tags.map((t) => String(t).trim()).filter(Boolean));
  } else if (typeof body.tags === "string") {
    set(
      "tags",
      body.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    );
  }
  // Options array from common header variants: Option(s) A-D, Option 1-4,
  // choiceA-D / choice_1-4 (case/space/underscore-insensitive).
  let quizOptions = body.options ?? lowerMap["options"];
  if (!Array.isArray(quizOptions)) {
    const buckets = [];
    for (const [rawKey, val] of Object.entries(body)) {
      if (val === undefined || val === null || String(val).trim() === "")
        continue;
      const nk = String(rawKey)
        .toLowerCase()
        .trim()
        .replace(/[\s_-]+/g, "");
      const m = nk.match(/^(options?|choice)([a-d1-4])$/);
      if (m) {
        const suffix = m[2];
        const idx = /[1-4]/.test(suffix)
          ? parseInt(suffix, 10) - 1
          : suffix.charCodeAt(0) - 97;
        buckets[idx] = val;
      }
    }
    if (buckets.filter((v) => v !== undefined).length >= 2) {
      quizOptions = buckets.filter((v) => v !== undefined);
    } else if (typeof quizOptions === "string" && quizOptions.trim() !== "") {
      const parts = String(quizOptions)
        .split(/\s*[|\n;]+\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length >= 2) quizOptions = parts;
    }
  }
  if (Array.isArray(quizOptions)) payload.options = quizOptions;
  set(
    "correct_answer",
    pick(
      "correct_answer",
      "correctAnswer",
      "answer",
      "correct",
      "correct option",
      "correct_option",
      "correctoption",
      "correct answer",
      "correctanswer",
      "ans",
      "key",
    ),
  );
  const questionIds =
    body.questionIds ?? body.question_ids ?? body.questionIdList;
  if (Array.isArray(questionIds)) payload.question_ids = questionIds;
  return payload;
};

router.get(
  "/quizzes/:id/membership",
  asyncHandler(async (req, res) => {
    const quiz = await dbHelpers.findById("quizzes", req.params.id);
    if (!quiz)
      return res
        .status(404)
        .json({ success: false, message: "Quiz not found" });
    const questionIds = await resolveExistingQuizQuestionIds(quiz, {
      strict: true,
    });
    const recordedCount = Number(
      quiz.totalQuestions ?? quiz.total_questions ?? questionIds.length,
    );
    if (recordedCount > questionIds.length) {
      return res.status(409).json({
        success: false,
        message: "Recorded quiz membership is incomplete",
      });
    }
    return res.json({
      success: true,
      data: { questionIds, version: Number(quiz.version ?? 1) },
    });
  }),
);
router.put("/quizzes/:id", handleUpdateQuiz);
router.patch("/quizzes/:id", handleUpdateQuiz);

router.post(
  "/quizzes/:id/duplicate",
  asyncHandler(async (req, res) => {
    const original = await dbHelpers.findById("quizzes", req.params.id);
    if (!original)
      return res
        .status(404)
        .json({ success: false, message: "Quiz not found" });

    const bodyQuestionIds =
      req.body?.questionIds ??
      req.body?.question_ids ??
      req.body?.questionIdList;
    const targetQuestionIds = Array.isArray(bodyQuestionIds)
      ? parseQuizQuestionIds(bodyQuestionIds)
      : parseQuizQuestionIds(original.questionIds ?? original.question_ids);

    const clone = normalizeQuizPayload(original);
    clone.title = `${original.title || original.name || "Quiz"} (Copy)`;
    if (clone.slug) clone.slug = `${clone.slug}-copy-${Date.now()}`;
    clone.status = "draft";
    clone.is_active = false;
    clone.question_ids = targetQuestionIds;
    clone.total_questions = targetQuestionIds.length;
    clone.createdAt = new Date().toISOString();
    clone.updatedAt = new Date().toISOString();

    const duplicated = await runQuizTransaction(async (client) => {
      const inserted = await dbHelpers.insertOne("quizzes", clone, client);
      if (inserted?.id && targetQuestionIds.length > 0) {
        await syncQuizQuestions(inserted.id, targetQuestionIds, client);
      }
      return inserted;
    });
    await invalidateQuizCaches();
    res.status(201).json({ success: true, data: duplicated });
  }),
);

router.put(
  "/videos/:id",
  asyncHandler(async (req, res) => {
    const updated = await dbHelpers.updateById("videos", req.params.id, {
      ...req.body,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Video not found" });
    }
    Promise.allSettled([
      invalidateStudyCaches(),
      invalidateResponseCache("public-search-v2"),
    ]).catch(() => {});
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/videos/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "videos",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Video not found" });
    }
    Promise.allSettled([
      invalidateStudyCaches(),
      invalidateResponseCache("public-search-v2"),
    ]).catch(() => {});
    res.json({ success: true, message: "Video moved to trash" });
  }),
);

// ===== SUBJECTS MANAGEMENT =====
// ===== BANNERS MANAGEMENT =====
router.get(
  "/banners",
  asyncHandler(async (req, res) => {
    const includeInactive = req.query.includeInactive === "true";
    const query = {};
    if (includeInactive) {
      if (req.query.status === "active") query.isActive = true;
      else if (req.query.status === "inactive") query.isActive = false;
    } else {
      query.isActive = true;
    }
    const banners = await dbHelpers.find("banners", query);
    res.json({ success: true, data: banners });
  }),
);

router.post(
  "/banners",
  asyncHandler(async (req, res) => {
    const newBanner = await dbHelpers.insertOne("banners", {
      ...req.body,
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ success: true, data: newBanner });
  }),
);

router.put(
  "/banners/:id",
  asyncHandler(async (req, res) => {
    const updated = await dbHelpers.updateById("banners", req.params.id, {
      ...req.body,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Banner not found" });
    }
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/banners/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "banners",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Banner not found" });
    }
    res.json({ success: true, message: "Banner moved to trash" });
  }),
);

// ===== FAQS MANAGEMENT =====
router.get(
  "/faqs",
  asyncHandler(async (req, res) => {
    const faqs = await dbHelpers.find("faqs", { isActive: true });
    res.json({ success: true, data: faqs });
  }),
);

router.post(
  "/faqs",
  asyncHandler(async (req, res) => {
    const newFaq = await dbHelpers.insertOne("faqs", {
      ...req.body,
      createdAt: new Date().toISOString(),
    });
    Promise.allSettled([invalidateResponseCache("public-faqs")]).catch(
      () => {},
    );
    res.status(201).json({ success: true, data: newFaq });
  }),
);

router.put(
  "/faqs/:id",
  asyncHandler(async (req, res) => {
    const updated = await dbHelpers.updateById("faqs", req.params.id, {
      ...req.body,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res.status(404).json({ success: false, message: "FAQ not found" });
    }
    Promise.allSettled([invalidateResponseCache("public-faqs")]).catch(
      () => {},
    );
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/faqs/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "faqs",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res.status(404).json({ success: false, message: "FAQ not found" });
    }
    Promise.allSettled([invalidateResponseCache("public-faqs")]).catch(
      () => {},
    );
    res.json({ success: true, message: "FAQ moved to trash" });
  }),
);

// ===== PROMOTIONS MANAGEMENT =====
router.get(
  "/promotions",
  asyncHandler(async (req, res) => {
    const { page = 1, limit = 50, search, type, status } = req.query;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(parseInt(limit, 10) || 50, 100);

    const query = {};
    if (status === "active") query.isActive = true;
    else if (status === "inactive") query.isActive = false;
    else query.include_inactive = true;

    let promotions = await dbHelpers.find("promotions", query);

    if (type && type !== "all") {
      promotions = promotions.filter(
        (p) => (p.type || "").toLowerCase() === type.toLowerCase(),
      );
    }

    if (search) {
      const q = search.toLowerCase();
      promotions = promotions.filter(
        (p) =>
          (p.title || p.name || "").toLowerCase().includes(q) ||
          (p.code || "").toLowerCase().includes(q),
      );
    }

    const total = promotions.length;
    const totalPages = Math.ceil(total / limitNum) || 1;
    const offset = (pageNum - 1) * limitNum;
    const paginatedPromotions = promotions.slice(offset, offset + limitNum);

    const assetMap = await buildAssetUrlMap(
      paginatedPromotions.map(
        (promotion) => promotion.bannerAssetId || promotion.banner_asset_id,
      ),
    );
    const enrichedPromotions = paginatedPromotions.map((promotion) => {
      const bannerAssetId = parseAssetId(
        promotion.bannerAssetId || promotion.banner_asset_id,
      );
      return {
        ...promotion,
        bannerAssetId,
        bannerUrl: bannerAssetId
          ? assetMap.get(bannerAssetId) || null
          : promotion.bannerUrl ||
            promotion.banner_url ||
            promotion.imageUrl ||
            promotion.image_url ||
            null,
      };
    });
    res.json({
      success: true,
      data: enrichedPromotions,
      pagination: {
        total,
        page: pageNum,
        limit: limitNum,
        pages: totalPages,
      },
    });
  }),
);

router.post(
  "/promotions",
  asyncHandler(async (req, res) => {
    const bannerAssetId = parseAssetId(
      req.body.bannerAssetId || req.body.banner_asset_id,
    );
    const newPromotion = await dbHelpers.insertOne("promotions", {
      ...req.body,
      bannerAssetId,
      createdAt: new Date().toISOString(),
    });
    res.status(201).json({ success: true, data: newPromotion });
  }),
);

router.put(
  "/promotions/:id",
  asyncHandler(async (req, res) => {
    const bannerAssetId = parseAssetId(
      req.body.bannerAssetId || req.body.banner_asset_id,
    );
    const updated = await dbHelpers.updateById("promotions", req.params.id, {
      ...req.body,
      bannerAssetId,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Promotion not found" });
    }
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/promotions/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "promotions",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Promotion not found" });
    }
    res.json({ success: true, message: "Promotion moved to trash" });
  }),
);

// ===== QUIZZES MANAGEMENT =====
router.get(
  "/quizzes",
  asyncHandler(async (req, res) => {
    const query = { include_inactive: true };
    if (req.query.active === "true") {
      delete query.include_inactive;
      query.isActive = true;
    } else if (req.query.active === "false") {
      query.isActive = false;
    }
    let quizzes = (await dbHelpers.find("quizzes", query)) || [];

    const reqSubjectId = req.query.subjectId ?? req.query.subject_id;
    const reqSubject = req.query.subject;
    if (reqSubjectId) {
      quizzes = quizzes.filter(
        (q) =>
          String(q.subjectId ?? q.subject_id ?? "") === String(reqSubjectId) ||
          String(q.subject ?? "").toLowerCase() ===
            String(reqSubjectId).toLowerCase(),
      );
    } else if (reqSubject && reqSubject !== "all") {
      const subLower = String(reqSubject).trim().toLowerCase();
      quizzes = quizzes.filter(
        (q) =>
          String(q.subject ?? "").toLowerCase() === subLower ||
          String(q.subjectId ?? q.subject_id ?? "") === String(reqSubject),
      );
    }
    if (req.query.status && req.query.status !== "all") {
      const targetSt = String(req.query.status).trim().toLowerCase();
      quizzes = quizzes.filter((q) => {
        const st = String(
          q.status || (q.isActive || q.is_active ? "active" : "draft"),
        ).toLowerCase();
        return st === targetSt;
      });
    }
    if (req.query.search) {
      const s = String(req.query.search).toLowerCase();
      quizzes = quizzes.filter(
        (q) =>
          String(q.title || "")
            .toLowerCase()
            .includes(s) ||
          String(q.topic || "")
            .toLowerCase()
            .includes(s),
      );
    }

    res.json({ success: true, data: quizzes });
  }),
);

router.post(
  "/quizzes",
  asyncHandler(async (req, res) => {
    const payload = normalizeQuizPayload(req.body);
    if (!payload.title) {
      return res
        .status(400)
        .json({ success: false, message: "Quiz title is required" });
    }
    if (payload.is_public === undefined) payload.is_public = true;
    const validationErr = await validateActiveQuizQuestions(payload);
    if (validationErr) {
      return res.status(validationErr.status).json({
        success: false,
        code: validationErr.code,
        message: validationErr.message,
      });
    }
    const newQuiz = await runQuizTransaction(async (client) => {
      const inserted = await dbHelpers.insertOne(
        "quizzes",
        {
          ...payload,
          version: 1,
          createdAt: new Date().toISOString(),
        },
        client,
      );
      if (inserted?.id && Array.isArray(payload.question_ids)) {
        await syncQuizQuestions(inserted.id, payload.question_ids, client);
      }
      return inserted;
    });
    await invalidateQuizCaches();
    res.status(201).json({ success: true, data: newQuiz });
  }),
);

// POST /api/admin/quizzes/bulk-status - Bulk activate/deactivate quizzes with empty-quiz guard (P0-08)
router.post(
  "/quizzes/bulk-status",
  asyncHandler(async (req, res) => {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids
      : Array.isArray(req.body?.quizIds)
        ? req.body.quizIds
        : [];
    if (ids.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "Quiz IDs array is required" });
    }
    const targetStatus =
      req.body?.status === "draft" || req.body?.isActive === false
        ? "draft"
        : "active";
    const isActivating = targetStatus === "active";

    const updated = [];
    const errors = [];
    for (const id of ids) {
      const existing = await dbHelpers.findById("quizzes", id);
      if (!existing) {
        errors.push({ id, message: "Quiz not found" });
        continue;
      }
      if (isActivating) {
        const qIds = await resolveExistingQuizQuestionIds(existing);
        const validationErr = await validateActiveQuizQuestions({
          ...existing,
          status: "active",
          is_active: true,
          question_ids: qIds,
        });
        if (validationErr) {
          errors.push({
            id,
            code: validationErr.code,
            message: validationErr.message,
          });
          continue;
        }
      }
      const saved = await dbHelpers.updateById("quizzes", id, {
        status: targetStatus,
        is_active: isActivating,
        version: Number(existing.version ?? 1) + 1,
        updatedAt: new Date().toISOString(),
      });
      if (saved) updated.push(saved);
    }

    if (updated.length === 0 && errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: errors[0].message,
        errors,
      });
    }
    await invalidateQuizCaches();
    res.json({
      success: true,
      updated: updated.length,
      data: updated,
      ...(errors.length > 0 ? { errors } : {}),
    });
  }),
);

// Multer for POST /quizzes/bulk: accepts an optional multipart file alongside
// the legacy JSON body (mirrors the admin-questions bulk upload pattern).
// The extension is validated in the handler — not in fileFilter — so that
// unsupported types return a clean 400 JSON error instead of a multer error.
const quizBulkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

router.post(
  "/quizzes/bulk",
  quizBulkUpload.single("file"),
  asyncHandler(async (req, res) => {
    // Accept BOTH legacy JSON bodies and multipart FormData file uploads.
    // JSON callers are unaffected: multer passes non-multipart requests through
    // untouched, and the no-file branch preserves the original body handling.
    let items;
    if (req.file?.buffer) {
      const filename = (req.file.originalname || "").toLowerCase();
      const ext = filename.slice(filename.lastIndexOf("."));
      if (ext === ".json") {
        const parsed = parseJSONBuffer(req.file.buffer);
        items = Array.isArray(parsed)
          ? parsed
          : (parsed?.quizzes ?? parsed?.items ?? parsed?.data ?? []);
        if (!Array.isArray(items)) items = items ? [items] : [];
      } else if (ext === ".csv") {
        items = parseCSVBuffer(req.file.buffer);
      } else if (ext === ".xlsx" || ext === ".xls") {
        try {
          items = await parseSpreadsheetBuffer(req.file.buffer);
        } catch (parseErr) {
          return res.status(400).json({
            success: false,
            message: `Could not parse spreadsheet upload: ${parseErr.message}`,
          });
        }
      } else {
        return res.status(400).json({
          success: false,
          message: `Unsupported bulk upload type "${ext || "unknown"}". Upload .json, .csv, .xlsx/.xls, or send a JSON body.`,
        });
      }
    } else if (Array.isArray(req.body)) {
      items = req.body;
    } else {
      // Legacy JSON shapes, plus multipart text fields (FormData stringifies
      // arrays, so a "quizzes" JSON string is parsed back here).
      const raw = req.body?.quizzes ?? req.body?.items ?? req.body;
      if (typeof raw === "string") {
        try {
          const parsed = JSON.parse(raw);
          items = Array.isArray(parsed) ? parsed : [parsed];
        } catch {
          return res.status(400).json({
            success: false,
            message: "Invalid JSON in 'quizzes' field",
          });
        }
      } else if (Array.isArray(raw)) {
        items = raw;
      } else if (raw && typeof raw === "object") {
        items = [raw];
      } else {
        items = [];
      }
    }
    const inserted = [];
    const skipped = [];
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      const payload = normalizeQuizPayload(item || {});
      if (!payload.title) {
        skipped.push({
          row: index + 1,
          reason: `Missing title/name (received: ${Object.keys(item || {}).join(", ")})`,
        });
        continue;
      }
      if (payload.is_public === undefined) payload.is_public = true;
      const validationErr = await validateActiveQuizQuestions(payload);
      if (validationErr) {
        skipped.push({
          row: index + 1,
          code: validationErr.code,
          reason: validationErr.message,
        });
        continue;
      }
      inserted.push(payload);
    }
    if (inserted.length === 0 && skipped.length > 0) {
      return res.status(400).json({
        success: false,
        message: skipped[0].reason || "No valid quizzes to import",
        skipped: skipped.length,
        skipDetails: skipped,
      });
    }
    const results = await runQuizTransaction(async (client) => {
      const saved = [];
      for (const payload of inserted) {
        const q = await dbHelpers.insertOne(
          "quizzes",
          {
            ...payload,
            version: 1,
            createdAt: new Date().toISOString(),
          },
          client,
        );
        if (q?.id && Array.isArray(payload.question_ids)) {
          await syncQuizQuestions(q.id, payload.question_ids, client);
        }
        saved.push(q);
      }
      return saved;
    });
    await invalidateQuizCaches();
    res.status(201).json({
      success: true,
      count: results.length,
      data: results,
      skipped: skipped.length,
      skipDetails: skipped.length > 0 ? skipped : undefined,
    });
  }),
);

router.post(
  "/ai/generate-questions",
  aiRateLimiter,
  asyncHandler(async (req, res) => {
    const {
      topic,
      subject,
      count = 5,
      difficulty = "medium",
      isPractice = false,
    } = req.body;
    const questionCount = Math.min(Math.max(parseInt(count, 10) || 3, 1), 15);
    const sub = subject || "General";
    const top = topic || "General Aptitude";
    const diff = ["easy", "medium", "hard"].includes(
      String(difficulty).toLowerCase(),
    )
      ? String(difficulty).toLowerCase()
      : "medium";

    let generatedQuestions = [];

    if (process.env.AI_API_KEY || process.env.OPENROUTER_API_KEY) {
      try {
        const prompt = `You are an expert exam question creator. Generate exactly ${questionCount} multiple-choice questions for the subject "${sanitizeForPrompt(sub)}" on topic "${sanitizeForPrompt(top)}" at ${diff} difficulty level.
Return ONLY a valid JSON array of objects. Each object must have:
- "questionText": string
- "options": array of 4 distinct string choices
- "correctAnswer": string (must exactly match one of the options)
- "explanation": string (clear educational reasoning)
- "difficulty": "${sanitizeForPrompt(diff)}"
- "subject": "${sanitizeForPrompt(sub)}"
- "topic": "${sanitizeForPrompt(top)}"
Do not include markdown codeblocks or other commentary.`;

        const response = await callAIWithFallback(
          [
            {
              role: "system",
              content:
                "You are an expert educational assessment system that outputs raw JSON arrays only.",
            },
            { role: "user", content: prompt },
          ],
          { temperature: 0.6 },
        );

        if (response?.text) {
          let cleaned = response.text.trim();
          if (cleaned.startsWith("```json")) {
            cleaned = cleaned.replace(/^```json\s*/, "").replace(/\s*```$/, "");
          } else if (cleaned.startsWith("```")) {
            cleaned = cleaned.replace(/^```\s*/, "").replace(/\s*```$/, "");
          }
          const parsed = JSON.parse(cleaned);
          if (Array.isArray(parsed) && parsed.length > 0) {
            generatedQuestions = parsed.map((q, idx) => {
              // Placeholder stand-ins must never be persisted as real options:
              // a missing/short options array is an invalid AI answer, not a
              // cue to fabricate choices.
              if (!Array.isArray(q.options) || q.options.length < 2) {
                const placeholderErr = new Error(
                  `AI answer invalid: question ${idx + 1} returned unusable options`,
                );
                placeholderErr.status = 400;
                placeholderErr.code = "INVALID_AI_ANSWER";
                throw placeholderErr;
              }
              const opts = q.options;
              // The answer MUST reference an existing option — an LLM
              // paraphrase that matches nothing breaks scoring silently, so a
              // miss is a 400, never a silent pick of opts[0].
              const rawAns = q.correctAnswer ?? q.correct_answer;
              const trimmedOptions = opts.map((o) => String(o).trim());
              const matched = trimmedOptions.find(
                (o) =>
                  o.toLowerCase() ===
                  String(rawAns ?? "")
                    .trim()
                    .toLowerCase(),
              );
              if (!matched) {
                const answerErr = new Error(
                  `AI answer invalid: question ${idx + 1} correctAnswer matches no option`,
                );
                answerErr.status = 400;
                answerErr.code = "INVALID_AI_ANSWER";
                throw answerErr;
              }
              return {
                questionText:
                  q.questionText || q.question || `Question ${idx + 1}`,
                question_text:
                  q.questionText || q.question || `Question ${idx + 1}`,
                options: opts,
                correctAnswer: matched,
                correct_answer: matched,
                explanation: q.explanation || "No explanation provided.",
                difficulty: q.difficulty || diff,
                subject: q.subject || sub,
                topic: q.topic || top,
                is_practice: Boolean(isPractice),
                status: "active",
                // AI-path quarantine flags (symmetric with the
                // template-fallback flags below): attributable + reviewable.
                generated_by: "ai",
                generatedBy: "ai",
                is_active: true,
                isActive: true,
              };
            });
          }
        }
      } catch (aiErr) {
        // Moderation refusals must never be masked by the template fallback
        // nor persisted — rethrow to surface 500/451.
        if (/moderation/i.test(aiErr?.message || "")) {
          throw aiErr;
        }
        // Invalid-AI-answer throws from validation below must bypass the
        // fallback so the client gets a 400 instead of persisted rows.
        if (aiErr?.code === "INVALID_AI_ANSWER" || aiErr?.status === 400) {
          throw aiErr;
        }
        logger.warn(
          `[AI] Question generation error: ${aiErr.message}. No template questions will be saved.`,
        );
      }
    }

    if (!generatedQuestions.length) {
      return res.status(503).json({
        success: false,
        message:
          "Question generation is unavailable. No template questions were saved.",
      });
    }

    // Persist: only real DB rows are returned as usable questions — a
    // fabricated Date.now() "id" would become a dangling questionId
    // reference when admins attach generated questions to quizzes.
    const results = [];
    const failed = [];
    for (let i = 0; i < generatedQuestions.length; i++) {
      const q = generatedQuestions[i];
      try {
        const inserted = await dbHelpers.insertOne("questions", {
          ...q,
          question_number: i + 1,
          createdAt: new Date().toISOString(),
          created_at: new Date().toISOString(),
        });
        if (inserted?.id || inserted?._id) {
          results.push(inserted);
        } else {
          failed.push({
            questionText: q.questionText,
            error: "insert returned no id",
          });
        }
      } catch (insertErr) {
        logger.error(
          `[AI] Generated question insert failed: ${insertErr.message}`,
        );
        failed.push({
          questionText: q.questionText,
          error: insertErr.message,
        });
      }
    }

    res.status(results.length > 0 ? 201 : 500).json({
      success: results.length > 0,
      count: results.length,
      data: results,
      generatedBy: "ai",
      ...(failed.length > 0 ? { failedCount: failed.length, failed } : {}),
    });
  }),
);

router.delete(
  "/quizzes/:id",
  asyncHandler(async (req, res) => {
    const deleted = await runQuizTransaction(async (client) => {
      const removed = await dbHelpers.softDelete(
        "quizzes",
        req.params.id,
        req.user.id,
        client,
      );
      if (!removed) return null;
      await syncQuizQuestions(req.params.id, [], client);
      return removed;
    });
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Quiz not found" });
    }
    await invalidateQuizCaches();
    res.json({ success: true, message: "Quiz moved to trash" });
  }),
);

export default router;
