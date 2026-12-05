import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import logger from "../../infrastructure/logger/logger.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";

const router = express.Router();

router.use(protect);
router.use(admin);

router.get("/exams", async (req, res) => {
  try {
    const exams = await dbHelpers.find("exams", { isActive: true });
    const categories = await dbHelpers.find("examCategories", {
      isActive: true,
    });

    const subcategories = exams
      .map((exam) => {
        const category = categories.find(
          (cat) =>
            String(cat.id) === String(exam.categoryId) ||
            String(cat.categoryId) === String(exam.categoryId),
        );
        return {
          id: exam.examId || exam.id || exam._id,
          _id: exam._id || exam.id,
          name: exam.title || exam.name,
          title: exam.title,
          fullName: exam.fullName,
          slug: exam.slug,
          description: exam.description,
          parentCategoryId: exam.categoryId,
          parentCategoryName: category?.label || "",
          parentCategoryIcon: category?.icon || "📋",
          isActive: exam.isActive !== false,
          displayOrder: exam.displayOrder || exam.display_order || 0,
          stageIds: exam.stageIds || [],
        };
      })
      .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));

    res.json({ success: true, data: subcategories });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /navigation is served by admin-navigation.js — single source of truth for
// navigation CRUD.
//
// NOTE: banners and FAQs used to be duplicated here. admin-catalog.js registers
// the same paths earlier in admin.js, so these copies were unreachable and were
// removed. Banners/FAQs are owned by admin-catalog.js.

// ===== CURRENT AFFAIRS MANAGEMENT =====
const formatCurrentAffairsRow = (article) => {
  if (!article) return article;
  const meta =
    typeof article.metadata === "object" && article.metadata !== null
      ? article.metadata
      : {};
  const publishedAt = article.publishedAt ?? article.published_at ?? null;
  const isFeatured = Boolean(
    article.isFeatured ?? article.is_featured ?? false,
  );
  return {
    ...article,
    summary: article.summary ?? article.excerpt ?? "",
    excerpt: article.excerpt ?? article.summary ?? "",
    slug: article.slug ?? "",
    isActive: article.isActive ?? article.is_active ?? true,
    examId: article.examId ?? article.exam_id ?? null,
    categoryId: article.categoryId ?? article.category_id ?? null,
    imageAssetId: article.imageAssetId ?? article.image_asset_id ?? null,
    isFeatured,
    isImportant: article.isImportant ?? isFeatured,
    publishedAt,
    date:
      article.date ??
      publishedAt ??
      article.createdAt ??
      article.created_at ??
      null,
    tags: Array.isArray(article.tags)
      ? article.tags
      : Array.isArray(meta.tags)
        ? meta.tags
        : [],
    source: article.source ?? meta.source ?? "",
    language: article.language ?? meta.language ?? "en",
  };
};

const formatCaQuizRow = (quiz) => {
  if (!quiz) return null;
  let parsedQuestions = [];
  if (Array.isArray(quiz.questions)) {
    parsedQuestions = quiz.questions;
  } else if (typeof quiz.questions === "string" && quiz.questions.trim()) {
    try {
      const p = JSON.parse(quiz.questions);
      if (Array.isArray(p)) parsedQuestions = p;
    } catch {
      parsedQuestions = [];
    }
  }
  return {
    id: quiz.id,
    caId: quiz.caId ?? quiz.ca_id,
    title: quiz.title ?? "",
    quizDate: quiz.quizDate ?? quiz.quiz_date ?? null,
    totalQuestions:
      quiz.totalQuestions ?? quiz.total_questions ?? parsedQuestions.length,
    questions: parsedQuestions,
    isActive: quiz.isActive ?? quiz.is_active ?? true,
    metadata:
      typeof quiz.metadata === "object" && quiz.metadata !== null
        ? quiz.metadata
        : {},
    createdAt: quiz.createdAt ?? quiz.created_at ?? null,
    updatedAt: quiz.updatedAt ?? quiz.updated_at ?? null,
  };
};

const invalidateCurrentAffairsCaches = () =>
  Promise.allSettled([
    invalidateResponseCache("current-affairs"),
    invalidateResponseCache("ca-quizzes"),
  ]);

const buildCurrentAffairsPayload = (
  body = {},
  existing = null,
  userId = null,
) => {
  const payload = {};
  if (body.title !== undefined) payload.title = String(body.title).trim();
  if (body.slug !== undefined) {
    payload.slug = String(body.slug).trim();
  } else if (!existing && payload.title) {
    payload.slug = `${payload.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "")}-${Date.now()}`;
  }
  if (body.content !== undefined) payload.content = body.content;
  const rawExcerpt =
    body.excerpt !== undefined
      ? body.excerpt
      : body.summary !== undefined
        ? body.summary
        : undefined;
  if (rawExcerpt !== undefined) payload.excerpt = rawExcerpt;
  if (body.category !== undefined) payload.category = body.category;

  const rawCategoryId = body.categoryId ?? body.category_id;
  if (rawCategoryId !== undefined) {
    payload.category_id =
      rawCategoryId === "" || rawCategoryId === null
        ? null
        : Number(rawCategoryId) || null;
  }
  const rawExamId = body.examId ?? body.exam_id;
  if (rawExamId !== undefined) {
    payload.exam_id =
      rawExamId === "" || rawExamId === null ? null : Number(rawExamId) || null;
  }
  const rawImageAssetId = body.imageAssetId ?? body.image_asset_id;
  if (rawImageAssetId !== undefined) {
    payload.image_asset_id =
      rawImageAssetId === "" || rawImageAssetId === null
        ? null
        : Number(rawImageAssetId) || null;
  }

  const rawDate = body.publishedAt ?? body.published_at ?? body.date;
  if (rawDate !== undefined) {
    payload.published_at = rawDate === "" ? null : rawDate;
    if (rawDate !== "" && rawDate !== null) {
      const parsed = new Date(rawDate);
      if (!Number.isNaN(parsed.getTime())) {
        payload.date = parsed.toISOString().split("T")[0];
      }
    } else if (rawDate === null || rawDate === "") {
      payload.date = null;
    }
  } else if (!existing) {
    const nowIso = new Date().toISOString();
    payload.published_at = nowIso;
    payload.date = nowIso.split("T")[0];
  }

  const rawFeatured =
    body.isFeatured ??
    body.is_featured ??
    body.isImportant ??
    body.is_important;
  if (rawFeatured !== undefined) {
    payload.is_featured = Boolean(rawFeatured);
  }

  const rawActive = body.isActive ?? body.is_active;
  if (rawActive !== undefined) {
    payload.is_active = Boolean(rawActive);
  } else if (!existing) {
    payload.is_active = true;
  }

  const existingMeta =
    existing &&
    typeof existing.metadata === "object" &&
    existing.metadata !== null
      ? existing.metadata
      : {};
  const bodyMeta =
    typeof body.metadata === "object" && body.metadata !== null
      ? body.metadata
      : {};
  const nextMeta = { ...existingMeta, ...bodyMeta };
  if (body.tags !== undefined) {
    nextMeta.tags = Array.isArray(body.tags)
      ? body.tags
      : typeof body.tags === "string"
        ? body.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
        : [];
  }
  if (body.source !== undefined) nextMeta.source = body.source;
  if (body.language !== undefined) nextMeta.language = body.language || "en";
  payload.metadata = nextMeta;

  if (!existing && userId) {
    payload.author_id = userId;
  }
  return payload;
};

router.get("/current-affairs", async (req, res) => {
  try {
    const includeInactive = req.query.includeInactive !== "false";
    const rows = await dbHelpers.find(
      "currentAffairs",
      includeInactive ? { includeInactive: true } : { isActive: true },
    );
    const articles = (rows || [])
      .filter((a) => !a.isDeleted && !a.is_deleted)
      .map(formatCurrentAffairsRow);
    res.json({ success: true, data: articles });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/current-affairs", async (req, res) => {
  try {
    const title = String(req.body?.title || "").trim();
    if (!title) {
      return res
        .status(400)
        .json({ success: false, message: "Article title is required" });
    }
    const payload = buildCurrentAffairsPayload(
      { ...req.body, title },
      null,
      req.user?.id,
    );
    if (req.body?.slug !== undefined && !payload.slug) {
      return res
        .status(400)
        .json({ success: false, message: "Article slug cannot be empty" });
    }
    if (payload.slug && pool?.query) {
      const { rows: dup } = await pool.query(
        `SELECT id FROM current_affairs
         WHERE slug = $1 AND is_deleted IS DISTINCT FROM true
         LIMIT 1`,
        [payload.slug],
      );
      if (dup.length > 0) {
        return res
          .status(409)
          .json({ success: false, message: "Article slug already exists" });
      }
    }
    payload.created_at = new Date().toISOString();
    const article = await dbHelpers.insertOne("currentAffairs", payload);
    await invalidateCurrentAffairsCaches();
    res
      .status(201)
      .json({ success: true, data: formatCurrentAffairsRow(article) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.put("/current-affairs/:id", async (req, res) => {
  try {
    if (req.body?.title !== undefined && !String(req.body.title).trim()) {
      return res
        .status(400)
        .json({ success: false, message: "Article title cannot be empty" });
    }
    const existing =
      typeof dbHelpers.findById === "function"
        ? await dbHelpers.findById("currentAffairs", req.params.id)
        : null;
    if (
      typeof dbHelpers.findById === "function" &&
      (!existing || existing.isDeleted || existing.is_deleted)
    ) {
      return res
        .status(404)
        .json({ success: false, message: "Article not found" });
    }
    const payload = buildCurrentAffairsPayload(req.body, existing);
    if (req.body?.slug !== undefined) {
      if (!payload.slug) {
        return res
          .status(400)
          .json({ success: false, message: "Article slug cannot be empty" });
      }
      if (payload.slug !== existing?.slug && pool?.query) {
        const { rows: dup } = await pool.query(
          `SELECT id FROM current_affairs
           WHERE slug = $1 AND id != $2 AND is_deleted IS DISTINCT FROM true
           LIMIT 1`,
          [payload.slug, existing?.id ?? req.params.id],
        );
        if (dup.length > 0) {
          return res
            .status(409)
            .json({ success: false, message: "Article slug already exists" });
        }
      }
    }
    payload.updated_at = new Date().toISOString();
    const updated = await dbHelpers.updateById(
      "currentAffairs",
      req.params.id,
      payload,
    );
    if (!updated)
      return res
        .status(404)
        .json({ success: false, message: "Article not found" });
    await invalidateCurrentAffairsCaches();
    res.json({ success: true, data: formatCurrentAffairsRow(updated) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.delete("/current-affairs/:id", async (req, res) => {
  try {
    const deleted = await dbHelpers.softDelete(
      "currentAffairs",
      req.params.id,
      req.user.id,
    );
    if (!deleted)
      return res
        .status(404)
        .json({ success: false, message: "Article not found" });
    await invalidateCurrentAffairsCaches();
    res.json({ success: true, message: "Article moved to trash" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// ===== ADMIN CURRENT AFFAIRS QUIZ CRUD (P2 Current Affairs) =====
router.get("/current-affairs/:id/quiz", async (req, res) => {
  try {
    const caId = parseInt(req.params.id, 10);
    if (!Number.isInteger(caId) || caId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid article ID" });
    }
    const article = await dbHelpers.findById("currentAffairs", caId);
    if (!article || article.isDeleted || article.is_deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Article not found" });
    }
    const { rows } = await pool.query(
      `SELECT * FROM ca_quizzes
       WHERE ca_id = $1 AND is_deleted IS DISTINCT FROM true
       ORDER BY id DESC
       LIMIT 1`,
      [caId],
    );
    res.json({
      success: true,
      data: rows[0] ? formatCaQuizRow(rows[0]) : null,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.put("/current-affairs/:id/quiz", async (req, res) => {
  try {
    const caId = parseInt(req.params.id, 10);
    if (!Number.isInteger(caId) || caId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid article ID" });
    }
    const article = await dbHelpers.findById("currentAffairs", caId);
    if (!article || article.isDeleted || article.is_deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Article not found" });
    }

    const b = req.body || {};
    if (!Array.isArray(b.questions)) {
      return res
        .status(400)
        .json({ success: false, message: "questions array is required" });
    }
    const normalizedQuestions = b.questions.map((q, idx) => ({
      id: q?.id ?? idx + 1,
      question: String(q?.question ?? q?.questionText ?? "").trim(),
      options: Array.isArray(q?.options) ? q.options : [],
      correctAnswer:
        q?.correctAnswer ?? q?.correct_answer ?? q?.correctOption ?? 0,
      explanation: q?.explanation ?? "",
    }));
    const isActive = b.isActive ?? b.is_active ?? true;
    if (isActive && normalizedQuestions.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Active quiz must include at least one question",
      });
    }

    const title = String(
      b.title ?? `${article.title || "Current Affairs"} Quiz`,
    ).trim();
    const rawDate =
      b.quizDate ??
      b.quiz_date ??
      article.date ??
      article.publishedAt ??
      article.published_at;
    const quizDate = rawDate
      ? new Date(rawDate).toISOString().split("T")[0]
      : new Date().toISOString().split("T")[0];
    const metadata =
      b.metadata && typeof b.metadata === "object" && !Array.isArray(b.metadata)
        ? b.metadata
        : {};

    const { rows: existingRows } = await pool.query(
      `SELECT id FROM ca_quizzes
       WHERE ca_id = $1 AND is_deleted IS DISTINCT FROM true
       ORDER BY id DESC
       LIMIT 1`,
      [caId],
    );

    let savedRow;
    if (existingRows.length > 0) {
      const { rows } = await pool.query(
        `UPDATE ca_quizzes
         SET title = $1,
             quiz_date = $2,
             total_questions = $3,
             questions = $4::jsonb,
             is_active = $5,
             metadata = $6::jsonb,
             updated_at = NOW()
         WHERE id = $7
         RETURNING *`,
        [
          title,
          quizDate,
          normalizedQuestions.length,
          JSON.stringify(normalizedQuestions),
          Boolean(isActive),
          JSON.stringify(metadata),
          existingRows[0].id,
        ],
      );
      savedRow = rows[0];
    } else {
      const { rows } = await pool.query(
        `INSERT INTO ca_quizzes (
           ca_id, title, quiz_date, total_questions, questions, is_active,
           metadata, is_deleted, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, false, NOW(), NOW())
         RETURNING *`,
        [
          caId,
          title,
          quizDate,
          normalizedQuestions.length,
          JSON.stringify(normalizedQuestions),
          Boolean(isActive),
          JSON.stringify(metadata),
        ],
      );
      savedRow = rows[0];
    }

    await invalidateCurrentAffairsCaches();
    res.json({ success: true, data: formatCaQuizRow(savedRow) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.delete("/current-affairs/:id/quiz", async (req, res) => {
  try {
    const caId = parseInt(req.params.id, 10);
    if (!Number.isInteger(caId) || caId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid article ID" });
    }
    const { rows } = await pool.query(
      `UPDATE ca_quizzes
       SET is_deleted = true,
           is_active = false,
           deleted_at = NOW(),
           deleted_by = $2,
           updated_at = NOW()
       WHERE ca_id = $1 AND is_deleted IS DISTINCT FROM true
       RETURNING id`,
      [caId, req.user?.id ?? null],
    );
    if (rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Quiz not found" });
    }
    await invalidateCurrentAffairsCaches();
    res.json({ success: true, message: "Quiz moved to trash" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// ===== COMING SOON CONFIG MANAGEMENT =====
// Single source of truth for /admin/coming-soon-config. This is the ONLY
// handler for the path — admin-dynamic-content.js and admin.js do not define
// one. The app_settings table uses a (key, value JSONB) pattern (migration
// 068); there is no `type` column.
router.get("/coming-soon-config", async (req, res) => {
  try {
    const configs = await dbHelpers.find("appSettings", {
      key: "coming_soon_config",
    });
    const stored = configs[0]?.value;
    const value = stored && typeof stored === "object" ? stored : {};
    res.json({
      success: true,
      data: {
        siteConfig: value.siteConfig || {},
        pages: Array.isArray(value.pages) ? value.pages : [],
      },
    });
  } catch (error) {
    // Surface the error — never silently return success with empty data.
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.put("/coming-soon-config", async (req, res) => {
  try {
    const { siteConfig, pages } = req.body;
    if (
      siteConfig !== undefined &&
      (siteConfig === null ||
        typeof siteConfig !== "object" ||
        Array.isArray(siteConfig))
    ) {
      return res.status(400).json({
        success: false,
        message: "siteConfig must be an object",
      });
    }

    // Merge instead of full-replace: PUTting only `pages` must not wipe a
    // previously stored siteConfig (and vice versa).
    const existing = await dbHelpers.find("appSettings", {
      key: "coming_soon_config",
    });
    const existingValue =
      existing[0]?.value && typeof existing[0].value === "object"
        ? existing[0].value
        : {};

    const value = {
      siteConfig: {
        ...(existingValue.siteConfig &&
        typeof existingValue.siteConfig === "object"
          ? existingValue.siteConfig
          : {}),
        ...(siteConfig ?? {}),
      },
      pages: Array.isArray(pages)
        ? pages
        : Array.isArray(existingValue.pages)
          ? existingValue.pages
          : [],
      updatedAt: new Date().toISOString(),
    };
    await pool.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value,
             updated_at = NOW()`,
      ["coming_soon_config", JSON.stringify(value)],
    );
    // Bidirectional sync: keep site_config.maintenance/comingSoon in lockstep
    // so GET /api/settings/public and GET /admin/settings both reflect the same
    // values regardless of which UI wrote last.
    try {
      const { syncComingSoonConfigToSiteConfig } =
        await import("../../services/SettingsService.js");
      await syncComingSoonConfigToSiteConfig();
    } catch (syncErr) {
      logger.warn(
        "[admin-extras] sync coming_soon_config→site_config failed:",
        syncErr.message,
      );
    }
    await Promise.all([
      invalidateResponseCache("public-settings"),
      invalidateResponseCache("site-settings"),
      invalidateResponseCache("admin-settings"),
    ]);
    res.json({ success: true, message: "Configuration saved successfully" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
