import {
  proQuestionTestSql,
  liveQuestionTestSql,
} from "../../modules/tests/questionPlacements.js";
import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { protect } from "../../middleware/auth.middleware.js";
import rateLimit from "express-rate-limit";
import { idsMatch } from "../../services/core/common.js";
import { parseNumericId } from "../../shared/utils/db-utils.js";
import {
  findEntityByIdentifier,
  getInternalId,
} from "../../shared/utils/identifier-utils.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { deleteCacheByPrefix } from "../../infrastructure/cache/cacheService.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// Rate limiting for bookmark operations (Issue #36)
const bookmarkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 50, // Max 50 bookmark operations per 15 minutes
  message: {
    success: false,
    message: "Too many bookmark requests. Please slow down.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Looser bucket for read-only list/count/check traffic: scraping protection
// that never starves the mutation budget above.
const bookmarkListLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: {
    success: false,
    message: "Too many bookmark requests. Please slow down.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Allowed item types for bookmarks (Issue #38)
const ALLOWED_ITEM_TYPES = [
  "test",
  "question",
  "study-material",
  "chapter",
  "video",
];

const validateItemType = (itemType) => {
  if (!itemType) return { valid: false, error: "itemType is required" };
  if (!ALLOWED_ITEM_TYPES.includes(itemType)) {
    return {
      valid: false,
      error: `Invalid itemType. Allowed types: ${ALLOWED_ITEM_TYPES.join(", ")}`,
    };
  }
  return { valid: true };
};

// Sanitize input
const sanitizeInput = (input) => {
  if (typeof input !== "string") return input;
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .trim();
};

// Decode a single layer of entity-escaping (inverse of sanitizeInput).
// Stored rows were written sanitized, so READ paths decode once to avoid
// double-encoded output (e.g. "&amp;amp;"). Named entities are decoded
// before &amp; so one pass never decodes twice. Write paths are unchanged
// (POST keeps sanitize-only for back-compat; PUT decodes-then-sanitizes
// to avoid re-encoding an already-encoded value).
const decodeOnce = (input) => {
  if (typeof input !== "string") return input;
  return input
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
};

// Strip answer keys from enriched question rows (mirrors practice.js
// toSafeQuestion). Options/explanation are kept for review display.
const stripAnswerKeys = (row) => {
  if (!row || typeof row !== "object") return row;
  const {
    correctAnswer,
    correct_answer,
    correctOption,
    correct_option,
    correctOptionIds,
    correct_option_ids,
    correct,
    answer,
    isCorrect,
    is_correct,
    ...safe
  } = row;
  const sanitizeOpts = (opts) =>
    Array.isArray(opts)
      ? opts.map((opt) => {
          if (opt && typeof opt === "object" && !Array.isArray(opt)) {
            const { isCorrect: _a, is_correct: _b, correct: _c, ...rest } = opt;
            return rest;
          }
          return opt;
        })
      : opts;
  if (Array.isArray(safe.options)) safe.options = sanitizeOpts(safe.options);
  if (Array.isArray(safe.optionsHi))
    safe.optionsHi = sanitizeOpts(safe.optionsHi);
  return safe;
};

const QUESTION_PRO_SQL = `(
  COALESCE(q.tags, ARRAY[]::text[]) @> ARRAY['pro']::text[]
  OR COALESCE(q.source_config->>'isPro', 'false') = 'true'
  OR ${proQuestionTestSql("q.id")}
  OR EXISTS (SELECT 1 FROM study_materials sm_pro WHERE sm_pro.id = q.study_material_id AND sm_pro.is_pro = true)
)`;

const QUESTION_LIVE_LOCK_SQL = `${liveQuestionTestSql("q.id")}`;

const checkQuestionBookmarkAccess = async (user, questionId) => {
  const numericId = parseNumericId(questionId);
  const qRes = await dbHelpers.pool.query(
    `SELECT q.id, ${QUESTION_PRO_SQL} AS is_pro_question
     FROM questions q
     WHERE (q.id = $1 OR q.public_id = $2)
       AND COALESCE(q.is_active, true) = true
       AND COALESCE(q.is_deleted, false) = false
     LIMIT 1`,
    [numericId || -1, String(questionId)],
  );
  if (!qRes.rows.length) return { found: false };
  const isPro = Boolean(qRes.rows[0].is_pro_question);
  if (isPro && !EntitlementService.isPro(user)) {
    return { found: true, allowed: false };
  }
  return { found: true, allowed: true, id: qRes.rows[0].id };
};

const resolveBookmarkEntity = async (itemType, itemId) => {
  if (!itemId) return null;
  switch (itemType) {
    case "test":
      return findEntityByIdentifier(dbHelpers, "tests", itemId, {
        slugFields: ["slug"],
      });
    case "question": {
      const found = await findEntityByIdentifier(
        dbHelpers,
        "questions",
        itemId,
      );
      if (found) return stripAnswerKeys(found);
      try {
        const qRes = await dbHelpers.pool.query(
          `SELECT q.id, q.question_text, q.options, q.correct_answer, q.explanation, q.subject, q.topic, q.chapter, q.difficulty, q.marks, q.negative_marks, q.tags,
                  q.passage_id, q.directions, q.directions_hi, p.content AS passage, p.content_hi AS passage_hi, p.title AS passage_title
           FROM questions q
           LEFT JOIN passages p
             ON p.id = q.passage_id AND COALESCE(p.is_active, true)
           WHERE q.id::text = $1 OR q.public_id = $1 LIMIT 1`,
          [String(itemId)],
        );
        if (qRes.rows.length > 0)
          return stripAnswerKeys(dbHelpers.toCamel(qRes.rows[0]));
      } catch (e) {
        logger.warn("Direct question lookup failed:", e.message);
      }
      return null;
    }
    case "study-material":
      return findEntityByIdentifier(dbHelpers, "studyMaterials", itemId);
    case "chapter":
      return findEntityByIdentifier(dbHelpers, "chapters", itemId, {
        slugFields: ["slug"],
      });
    case "video":
      return findEntityByIdentifier(dbHelpers, "subject_videos", itemId, {
        slugFields: ["slug"],
      });
    default:
      return null;
  }
};

const batchResolveBookmarkEntities = async (
  bookmarks = [],
  { canAccessPro = false, isAdmin = false } = {},
) => {
  if (!bookmarks.length) return new Map();

  const byType = new Map();
  for (const b of bookmarks) {
    if (!b.itemType || !b.itemId) continue;
    if (!byType.has(b.itemType)) byType.set(b.itemType, new Set());
    byType.get(b.itemType).add(String(b.itemId));
  }

  const resultMap = new Map();

  await Promise.all(
    Array.from(byType.entries()).map(async ([itemType, idSet]) => {
      const ids = Array.from(idSet);
      if (!ids.length) return;

      try {
        if (itemType === "question") {
          const numericIds = ids
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0 && n <= 2147483647);
          const stringIds = ids;
          const cleanUuids = ids
            .map((id) => id.replace(/^qst_/, ""))
            .filter(Boolean);
          const allStringLookups = [
            ...new Set([
              ...stringIds,
              ...cleanUuids,
              ...cleanUuids
                .filter((id) => /^[0-9a-f-]{36}$/i.test(id))
                .map((id) => `qst_${id}`),
            ]),
          ];

          const qRes = await dbHelpers.pool.query(
            `SELECT q.id, q.public_id, q.question_text, q.question_text_hi, q.options, q.options_hi, q.correct_answer, q.explanation, q.explanation_hi,
                    q.subject, q.subject_id, s.name AS subject_name, q.topic, q.chapter, q.difficulty, q.marks, q.negative_marks, q.tags,
                    q.image AS image_url, q.image_asset_id, q.passage_id, q.directions, q.directions_hi, p.content AS passage, p.content_hi AS passage_hi, p.title AS passage_title,
                    ${QUESTION_PRO_SQL} AS is_pro_question,
                    ${QUESTION_LIVE_LOCK_SQL} AS is_live_locked
             FROM questions q
             LEFT JOIN passages p
               ON p.id = q.passage_id AND COALESCE(p.is_active, true)
             LEFT JOIN subjects s ON s.id = COALESCE(q.subject_id, q.subject)
             WHERE (q.id = ANY($1::int[]) OR q.public_id = ANY($2::text[]))
               AND COALESCE(q.is_active, true) = true
               AND (q.is_deleted = false OR q.is_deleted IS NULL)`,
            [numericIds.length ? numericIds : [-1], allStringLookups],
          );

          let questionImages = new Map();
          const visibleImageIds = qRes.rows
            .filter((row) => canAccessPro || !row.is_pro_question)
            .map((row) => Number(row.image_asset_id))
            .filter((id) => Number.isSafeInteger(id) && id > 0);
          if (visibleImageIds.length) {
            try {
              const { buildAssetMap } =
                await import("../../modules/tests/test.helpers.js");
              questionImages = await buildAssetMap(visibleImageIds);
            } catch (error) {
              logger.warn("Saved question images unavailable:", error.message);
            }
          }
          for (const row of qRes.rows) {
            let camel = stripAnswerKeys(dbHelpers.toCamel(row));
            const lockedByPro = Boolean(row.is_pro_question) && !canAccessPro;
            const lockedByLive = Boolean(row.is_live_locked) && !isAdmin;
            delete camel.isProQuestion;
            delete camel.isLiveLocked;
            if (!lockedByPro && row.image_asset_id) {
              camel.imageUrl =
                questionImages.get(Number(row.image_asset_id)) ||
                camel.imageUrl ||
                null;
            }
            if (lockedByPro) {
              camel = {
                id: camel.id,
                publicId: camel.publicId,
                subject: camel.subject,
                subjectId: camel.subjectId,
                subjectName: camel.subjectName,
                topic: camel.topic,
                difficulty: camel.difficulty,
                isLocked: true,
                requiresPro: true,
                questionText: "Pro question (upgrade required)",
                options: [],
                explanation: null,
                explanationHi: null,
                passage: null,
                passageHi: null,
              };
            } else if (lockedByLive) {
              camel = {
                ...camel,
                explanation: null,
                explanationHi: null,
                isSolutionLocked: true,
              };
            }
            resultMap.set(`question:${row.id}`, camel);
            resultMap.set(`question:${String(row.id)}`, camel);
            if (row.public_id) {
              resultMap.set(`question:${row.public_id}`, camel);
              resultMap.set(
                `question:qst_${row.public_id.replace(/^qst_/, "")}`,
                camel,
              );
              resultMap.set(
                `question:${row.public_id.replace(/^qst_/, "")}`,
                camel,
              );
            }
          }
        } else if (itemType === "test") {
          const numericIds = ids
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0 && n <= 2147483647);
          const tRes = await dbHelpers.pool.query(
            `SELECT t.id, t.public_id, t.slug, t.title, t.status, t.is_active, t.series_id, ts.slug AS series_slug, t.created_at
              FROM tests t LEFT JOIN test_series ts ON ts.id = t.series_id
              WHERE (t.id = ANY($1::int[]) OR t.slug = ANY($2::text[]) OR t.public_id = ANY($2::text[]))
                AND (t.is_deleted = false OR t.is_deleted IS NULL)`,
            [numericIds.length ? numericIds : [-1], ids],
          );
          for (const row of tRes.rows) {
            const camel = dbHelpers.toCamel(row);
            resultMap.set(`test:${row.id}`, camel);
            resultMap.set(`test:${String(row.id)}`, camel);
            if (row.slug) resultMap.set(`test:${row.slug}`, camel);
            if (row.public_id) resultMap.set(`test:${row.public_id}`, camel);
          }
        } else if (itemType === "study-material" || itemType === "chapter") {
          const numericIds = ids
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0 && n <= 2147483647);
          const smRes = await dbHelpers.pool.query(
            itemType === "chapter"
              ? `SELECT c.id, c.public_id, c.slug, c.title, c.description, c.study_material_id, sm.slug AS study_material_slug,
                        c.subject_id, c.is_active, c.created_at
                 FROM subject_chapters c LEFT JOIN study_materials sm ON sm.id = c.study_material_id
                 WHERE (c.id = ANY($1::int[]) OR c.slug = ANY($2::text[]) OR c.public_id = ANY($2::text[]))
                   AND NOT COALESCE(c.is_deleted, false)`
              : `SELECT id, public_id, slug, title, description, subject_id, chapter_id, is_active, created_at FROM study_materials
                 WHERE (id = ANY($1::int[]) OR slug = ANY($2::text[]) OR public_id = ANY($2::text[]))
                   AND NOT COALESCE(is_deleted, false)`,
            [numericIds.length ? numericIds : [-1], ids],
          );
          for (const row of smRes.rows) {
            const camel = dbHelpers.toCamel(row);
            resultMap.set(`${itemType}:${row.id}`, camel);
            resultMap.set(`${itemType}:${String(row.id)}`, camel);
            if (row.slug) resultMap.set(`${itemType}:${row.slug}`, camel);
            if (row.public_id)
              resultMap.set(`${itemType}:${row.public_id}`, camel);
          }
        } else if (itemType === "video") {
          const numericIds = ids
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0 && n <= 2147483647);
          const vRes = await dbHelpers.pool.query(
            `SELECT v.id, v.public_id, v.slug, v.title, v.description, sm.subject_id, v.chapter_id,
                    v.video_url, v.duration AS duration_sec, v.is_pro, v.created_at
             FROM subject_videos v LEFT JOIN study_materials sm ON sm.id = v.study_material_id
             WHERE (v.id = ANY($1::int[]) OR v.slug = ANY($2::text[]) OR v.public_id = ANY($2::text[]))
               AND COALESCE(v.is_active, true) = true
               AND NOT COALESCE(v.is_deleted, false)`,
            [numericIds.length ? numericIds : [-1], ids],
          );
          for (const row of vRes.rows) {
            const camel = dbHelpers.toCamel(row);
            if (Boolean(row.is_pro) && !canAccessPro) {
              camel.videoUrl = null;
              camel.video_url = null;
              camel.isLocked = true;
              camel.requiresPro = true;
            }
            resultMap.set(`video:${row.id}`, camel);
            resultMap.set(`video:${String(row.id)}`, camel);
            if (row.slug) resultMap.set(`video:${row.slug}`, camel);
            if (row.public_id) resultMap.set(`video:${row.public_id}`, camel);
          }
        }
      } catch (err) {
        logger.warn(
          `[Bookmarks Batch Enrichment] failed for ${itemType}:`,
          err.message,
        );
      }
    }),
  );

  return resultMap;
};

// Practice bridge (read-only): unified bookmarked question ids for a user.
// Unions legacy `question_bookmarks` rows with generic `bookmarks` rows
// (item_type='question', question_id mapped from the canonical int form of
// item_id), deduped by question_id. Write paths are untouched.
// NOTE: wiring this into practice.js mode=bookmark / /bookmarks read paths
// lives outside this file's territory — see return notes for the patch.
export const getUnifiedBookmarkedQuestionIds = async (userId) => {
  const ids = new Set();
  try {
    const r1 = await dbHelpers.pool.query(
      `SELECT question_id FROM question_bookmarks WHERE user_id = $1`,
      [userId],
    );
    for (const r of r1.rows) {
      const n = Number(r.question_id);
      if (Number.isInteger(n) && n > 0) ids.add(n);
    }
  } catch (e) {
    logger.warn(
      "[Bookmarks bridge] question_bookmarks read failed:",
      e.message,
    );
  }
  try {
    const r2 = await dbHelpers.pool.query(
      `SELECT item_id FROM bookmarks
        WHERE user_id = $1 AND item_type = 'question' AND is_active = true`,
      [userId],
    );
    for (const r of r2.rows) {
      const raw = String(r.item_id ?? "").replace(/^qst_/, "");
      const n = parseNumericId(raw) ?? Number(raw);
      if (Number.isInteger(n) && n > 0) ids.add(n);
    }
  } catch (e) {
    logger.warn("[Bookmarks bridge] bookmarks read failed:", e.message);
  }
  return [...ids];
};

// All bookmark routes require authentication
router.use(protect);

// @route   GET /api/bookmarks/count
// @desc    Get total count of active bookmarks for logged in user
// @access  Private
router.get("/count", bookmarkListLimiter, async (req, res) => {
  try {
    const count = await dbHelpers.count("bookmarks", {
      userId: req.user.id,
      isActive: true,
    });
    res.json({
      success: true,
      data: { count },
    });
  } catch (error) {
    logger.error("Get bookmarks count error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// Private saved-items catalog: filter before pagination, and calculate the
// global category/subject facets from the same owner-scoped snapshot. Never
// search answer/explanation fields. Re-evaluate the current entitlement and
// live-test restrictions on every response rather than caching solutions.
router.get("/catalog", bookmarkListLimiter, async (req, res) => {
  try {
    const str = (value, max) =>
      typeof value === "string" ? value.trim().slice(0, max) : "";
    const page = Math.min(
      Math.max(Number.parseInt(str(req.query.page, 10), 10) || 1, 1),
      100000,
    );
    const limit = Math.min(
      Math.max(Number.parseInt(str(req.query.limit, 3), 10) || 20, 1),
      20,
    );
    const itemType = str(req.query.itemType, 50);
    const subject = str(req.query.subject, 100);
    const search = str(req.query.q, 200);
    const difficulty = str(req.query.difficulty, 20).toLowerCase();
    const bookmark = str(req.query.bookmarkId, 80);
    const notesOnly = req.query.hasNotes === "true";
    if (
      (itemType &&
        itemType !== "other" &&
        !ALLOWED_ITEM_TYPES.includes(itemType)) ||
      (subject && subject !== "unclassified" && !/^\d+$/.test(subject)) ||
      (difficulty && !["easy", "medium", "hard"].includes(difficulty)) ||
      (bookmark && !/^\d+$/.test(bookmark))
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid catalog filter" });
    }

    const canAccessPro = EntitlementService.isPro(req.user);
    const isAdmin = req.user?.role === "admin" || req.user?.isAdmin === true;
    const { rows } = await dbHelpers.pool.query(
      `WITH owned AS MATERIALIZED (
          SELECT b.id, b.user_id, b.item_id, b.item_type, b.title, b.notes,
                 b.is_active, b.created_at, b.updated_at,
                 COALESCE(s.id::text, 'unclassified') AS subject_key,
                 COALESCE(NULLIF(trim(s.name), ''), 'Unclassified') AS subject_name,
                 lower(q.difficulty) AS difficulty,
                 CASE
                   WHEN $4::text = '' THEN ''
                   WHEN q.id IS NOT NULL AND (
                     (NOT $9::boolean AND ${QUESTION_PRO_SQL})
                     OR (NOT $11::boolean AND ${QUESTION_LIVE_LOCK_SQL})
                   ) THEN ''
                   ELSE concat_ws(' ', b.title, b.notes, q.question_text, q.question_text_hi, q.topic, q.chapter, s.name)
                 END AS search_document
          FROM bookmarks b
          LEFT JOIN LATERAL (
            SELECT q.id, q.subject, q.subject_id, q.difficulty, q.question_text, q.question_text_hi,
                   q.topic, q.chapter, q.tags, q.source_config, q.study_material_id
            FROM questions q
            WHERE b.item_type = 'question'
              AND (q.id = CASE WHEN b.item_id ~ '^[0-9]{1,10}$' THEN CASE WHEN b.item_id::bigint <= 2147483647 THEN b.item_id::integer END END
                OR q.public_id = b.item_id OR q.public_id = 'qst_' || b.item_id)
              AND COALESCE(q.is_active, true) AND NOT COALESCE(q.is_deleted, false)
            ORDER BY q.id LIMIT 1
          ) q ON true
          LEFT JOIN subjects s ON s.id = COALESCE(q.subject_id, q.subject)
          WHERE b.user_id = $1 AND b.is_active = true
        ), filtered AS MATERIALIZED (
          SELECT * FROM owned
          WHERE ($2::text = '' OR item_type = $2 OR ($2 = 'other' AND item_type <> 'question'))
            AND ($3::text = '' OR (item_type = 'question' AND subject_key = $3))
            AND ($4::text = '' OR strpos(lower(search_document), lower($4)) > 0)
            AND ($5::text = '' OR difficulty = $5)
            AND (NOT $6::boolean OR NULLIF(trim(notes), '') IS NOT NULL)
            AND ($7::text = '' OR id::text = $7)
        )
        SELECT (SELECT COUNT(*) FROM owned) AS total_saved,
               (SELECT COUNT(*) FROM filtered) AS bookmark_total,
               COALESCE((SELECT jsonb_object_agg(item_type, n)
                         FROM (SELECT item_type, COUNT(*) AS n FROM owned GROUP BY item_type) counts), '{}'::jsonb) AS type_counts,
               COALESCE((SELECT jsonb_agg(jsonb_build_object('id', subject_key, 'label', subject_name, 'count', n)
                              ORDER BY n DESC, subject_name, subject_key)
                         FROM (SELECT subject_key, subject_name, COUNT(*) AS n FROM owned WHERE item_type = 'question'
                               GROUP BY subject_key, subject_name) subjects), '[]'::jsonb) AS subjects,
               COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC, p.id DESC)
                         FROM (SELECT id, user_id, item_id, item_type, title, notes, is_active, created_at, updated_at,
                                      subject_key, subject_name
                               FROM filtered ORDER BY created_at DESC, id DESC LIMIT $8 OFFSET $10) p), '[]'::jsonb) AS items`,
      [
        req.user.id,
        itemType,
        subject,
        search,
        difficulty,
        notesOnly,
        bookmark,
        limit,
        canAccessPro,
        (page - 1) * limit,
        isAdmin,
      ],
    );
    const result = rows[0] || {};
    const bookmarks = (result.items || []).map((row) => {
      const b = dbHelpers.toCamel(row);
      b.title = decodeOnce(b.title);
      b.notes = decodeOnce(b.notes);
      return b;
    });
    const entities = await batchResolveBookmarkEntities(bookmarks, {
      canAccessPro,
      isAdmin,
    });
    const data = bookmarks.map((b) => ({
      ...b,
      item: entities.get(`${b.itemType}:${b.itemId}`) || null,
    }));
    res.set("Cache-Control", "private, no-store");
    return res.json({
      success: true,
      data,
      count: data.length,
      total: Number(result.bookmark_total || 0),
      page,
      limit,
      facets: {
        totalSaved: Number(result.total_saved || 0),
        types: result.type_counts || {},
        subjects: result.subjects || [],
      },
    });
  } catch (error) {
    logger.error("Get saved-items catalog error:", error);
    return res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/bookmarks
// @desc    Get paginated bookmarks for logged in user
// @access  Private
router.get(
  "/",
  bookmarkListLimiter,
  responseCache("bookmarks-list", 30, { userScoped: true }),
  async (req, res) => {
    try {
      const parsedPage = parseInt(req.query.page, 10);
      const page =
        Number.isSafeInteger(parsedPage) && parsedPage > 0
          ? Math.min(100000, parsedPage)
          : 1;
      const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 20, 1),
        100,
      );
      // Default lightweight when paginating wide: includeDetails=false when
      // limit>20 unless explicitly requested (avoids expensive JOINs).
      const rawInclude = req.query.includeDetails;
      const includeDetails =
        rawInclude === undefined ? limit <= 20 : rawInclude !== "false";

      // Deterministic newest-first pagination: dbHelpers.find() takes no ORDER
      // BY, so an explicit query keeps pages stable (created_at DESC, id DESC
      // tiebreak) instead of relying on heap order.
      // Enriched (includeDetails) path is capped at 20 rows: each row fans out
      // to entity batch resolution, so unbounded enriched pages are the slow
      // path observed in production (5s+ at limit=100). Paginate wide with
      // includeDetails=false; fetch details per page instead.
      const effectiveLimit = includeDetails ? Math.min(limit, 20) : limit;
      const offset = (page - 1) * effectiveLimit;
      const pageSql = `SELECT id, user_id, item_id, item_type, title, notes, is_active, created_at, updated_at
       FROM bookmarks
       WHERE user_id = $1 AND is_active = true
       ORDER BY created_at DESC, id DESC
       LIMIT $2 OFFSET $3`;
      // Enriched pages already promise an exact total. Return it with the
      // page using a single statement, even when the requested page is empty.
      // Lightweight saved-state callers still skip the count entirely.
      const listRes = await dbHelpers.pool.query(
        includeDetails
          ? `SELECT page.*, tally.bookmark_total
             FROM (SELECT COUNT(*) AS bookmark_total FROM bookmarks WHERE user_id = $1 AND is_active = true) tally
             LEFT JOIN LATERAL (${pageSql}) page ON true
             ORDER BY page.created_at DESC, page.id DESC`
          : pageSql,
        [req.user.id, effectiveLimit, offset],
      );
      const total = includeDetails
        ? Number(listRes.rows[0]?.bookmark_total || 0)
        : 0;
      const bookmarks = listRes.rows
        .filter((r) => r.id != null)
        .map(({ bookmark_total: _total, ...r }) => {
          const b = dbHelpers.toCamel(r);
          // Stored title/notes were written sanitized: decode once on READ so
          // clients never see double-encoded entities. Write shape unchanged.
          if (typeof b.title === "string") b.title = decodeOnce(b.title);
          if (typeof b.notes === "string") b.notes = decodeOnce(b.notes);
          return b;
        });

      // Test interfaces only need item IDs to paint saved-state controls. Avoid
      // one entity lookup per bookmark when callers explicitly opt out of details.
      if (!includeDetails) {
        return res.json({
          success: true,
          data: bookmarks,
          count: bookmarks.length,
          page,
          limit,
        });
      }

      // Batch enrich bookmark data with actual item details in 1-2 queries total
      const resultMap = await batchResolveBookmarkEntities(bookmarks, {
        canAccessPro: EntitlementService.isPro(req.user),
        isAdmin: req.user?.role === "admin" || req.user?.isAdmin === true,
      });

      const enrichedBookmarks = bookmarks.map((bookmark) => ({
        ...bookmark,
        item:
          resultMap.get(`${bookmark.itemType}:${bookmark.itemId}`) ||
          resultMap.get(`${bookmark.itemType}:${String(bookmark.itemId)}`) ||
          null,
      }));

      res.json({
        success: true,
        data: enrichedBookmarks,
        count: enrichedBookmarks.length,
        page,
        limit: effectiveLimit,
        total,
      });
    } catch (error) {
      logger.error("Get bookmarks error:", error);
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   POST /api/bookmarks
// @desc    Create a new bookmark
// @access  Private
router.post("/", bookmarkLimiter, async (req, res) => {
  try {
    const { itemId, itemType, title, notes } = req.body;

    if (!itemId || !itemType) {
      return res.status(400).json({
        success: false,
        message: "itemId and itemType are required",
      });
    }

    // Validate itemType (Issue #38)
    const typeValidation = validateItemType(itemType);
    if (!typeValidation.valid) {
      return res.status(400).json({
        success: false,
        message: typeValidation.error,
      });
    }

    const resolvedEntity = await resolveBookmarkEntity(itemType, itemId);
    const canonicalItemId = getInternalId(resolvedEntity);

    if (canonicalItemId === null || canonicalItemId === undefined) {
      return res.status(404).json({
        success: false,
        message: "Bookmark item not found",
      });
    }

    const canAccessPro = EntitlementService.isPro(req.user);
    if (itemType === "question") {
      const access = await checkQuestionBookmarkAccess(
        req.user,
        canonicalItemId,
      );
      if (!access.found) {
        return res.status(404).json({
          success: false,
          message: "Bookmark item not found",
        });
      }
      if (!access.allowed) {
        return res.status(403).json({
          success: false,
          message: "Pro Pass is required to bookmark this question",
          requiresPro: true,
        });
      }
    } else if (
      Boolean(resolvedEntity?.isPro ?? resolvedEntity?.is_pro) &&
      !canAccessPro
    ) {
      return res.status(403).json({
        success: false,
        message: "Pro Pass is required to bookmark this item",
        requiresPro: true,
      });
    }

    // Duplicate check: single indexed existence probe (no full-table scan)
    const dupCheck = await dbHelpers.pool.query(
      `SELECT 1 FROM bookmarks WHERE user_id = $1 AND item_type = $2 AND item_id::text = $3::text AND is_active = true LIMIT 1`,
      [req.user.id, itemType, String(canonicalItemId)],
    );

    if (dupCheck.rows.length > 0) {
      return res.status(400).json({
        success: false,
        message: "Item already bookmarked",
      });
    }

    // Sanitize input
    const sanitizedTitle = title
      ? sanitizeInput(String(title).substring(0, 200))
      : "";
    const sanitizedNotes = notes
      ? sanitizeInput(String(notes).substring(0, 1000))
      : "";

    const bookmark = await dbHelpers.insertOne("bookmarks", {
      userId: req.user.id,
      itemId: canonicalItemId,
      itemType,
      title: sanitizedTitle,
      notes: sanitizedNotes,
      isActive: true,
      createdAt: new Date().toISOString(),
    });

    // Namespace the scope as the *prefix* so the SCAN pattern resolves to
    // `bookmarks-list:u:<id>*`. Passing it as subPrefix duplicated the
    // namespace (`bookmarks-list:bookmarks-list:u:<id>*`) and never matched
    // the key responseCache.middleware actually stores
    // (`bookmarks-list:u:<id>:/api/bookmarks?...`).
    await deleteCacheByPrefix("bookmarks-list", `u:${req.user.id}`);
    Promise.allSettled([invalidateResponseCache("bookmarks-list")]).catch(
      () => {},
    );

    res.status(201).json({
      success: true,
      data: bookmark,
      message: "Bookmark created successfully",
    });
  } catch (error) {
    logger.error("Create bookmark error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   PUT /api/bookmarks/:id
// @desc    Update bookmark (notes, etc.)
// @access  Private
router.put("/:id", bookmarkLimiter, async (req, res) => {
  try {
    const { notes, title } = req.body;

    // Verify bookmark belongs to user
    const bookmark = await findEntityByIdentifier(
      dbHelpers,
      "bookmarks",
      req.params.id,
    );
    if (!bookmark || !idsMatch(bookmark.userId, req.user.id)) {
      return res.status(404).json({
        success: false,
        message: "Bookmark not found",
      });
    }

    // Decode-then-sanitize: stored values are already encoded, so decoding
    // first prevents double-encoding on update. POST keeps sanitize-only
    // for back-compat with existing rows.
    const updated = await dbHelpers.updateById(
      "bookmarks",
      getInternalId(bookmark),
      {
        notes:
          notes !== undefined
            ? sanitizeInput(decodeOnce(String(notes).substring(0, 1000)))
            : bookmark.notes,
        title:
          title !== undefined
            ? sanitizeInput(decodeOnce(String(title).substring(0, 200)))
            : bookmark.title,
        updatedAt: new Date().toISOString(),
      },
    );

    // Namespace the scope as the *prefix* so the SCAN pattern resolves to
    // `bookmarks-list:u:<id>*`. Passing it as subPrefix duplicated the
    // namespace (`bookmarks-list:bookmarks-list:u:<id>*`) and never matched
    // the key responseCache.middleware actually stores
    // (`bookmarks-list:u:<id>:/api/bookmarks?...`).
    await deleteCacheByPrefix("bookmarks-list", `u:${req.user.id}`);
    Promise.allSettled([invalidateResponseCache("bookmarks-list")]).catch(
      () => {},
    );

    res.json({
      success: true,
      data: updated,
      message: "Bookmark updated successfully",
    });
  } catch (error) {
    logger.error("Update bookmark error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   DELETE /api/bookmarks/:id
// @desc    Delete bookmark (soft delete)
// @access  Private
router.delete("/:id", bookmarkLimiter, async (req, res) => {
  try {
    // Verify bookmark belongs to user
    const bookmark = await findEntityByIdentifier(
      dbHelpers,
      "bookmarks",
      req.params.id,
    );
    if (!bookmark || !idsMatch(bookmark.userId, req.user.id)) {
      return res.status(404).json({
        success: false,
        message: "Bookmark not found",
      });
    }

    await dbHelpers.updateById("bookmarks", getInternalId(bookmark), {
      isActive: false,
      deletedAt: new Date().toISOString(),
    });

    // Namespace the scope as the *prefix* so the SCAN pattern resolves to
    // `bookmarks-list:u:<id>*`. Passing it as subPrefix duplicated the
    // namespace (`bookmarks-list:bookmarks-list:u:<id>*`) and never matched
    // the key responseCache.middleware actually stores
    // (`bookmarks-list:u:<id>:/api/bookmarks?...`).
    await deleteCacheByPrefix("bookmarks-list", `u:${req.user.id}`);
    Promise.allSettled([invalidateResponseCache("bookmarks-list")]).catch(
      () => {},
    );

    res.json({
      success: true,
      message: "Bookmark removed successfully",
    });
  } catch (error) {
    logger.error("Delete bookmark error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/bookmarks/check/:itemType/:itemId
// @desc    Check if item is bookmarked by user
// @access  Private
router.get(
  "/check/:itemType/:itemId",
  bookmarkListLimiter,
  async (req, res) => {
    try {
      const { itemType, itemId } = req.params;

      // Targeted existence probe (no full-table scan): canonicalize first so
      // slug / numeric / prefixed forms all match the stored canonical id.
      const resolved = await resolveBookmarkEntity(itemType, itemId);
      const canonical = getInternalId(resolved) ?? parseNumericId(itemId);
      let bookmark = null;
      if (canonical !== null && canonical !== undefined) {
        const probe = await dbHelpers.pool.query(
          `SELECT id FROM bookmarks WHERE user_id = $1 AND item_type = $2 AND item_id::text = $3::text AND is_active = true LIMIT 1`,
          [req.user.id, itemType, String(canonical)],
        );
        if (probe.rows.length) bookmark = { _id: probe.rows[0].id };
      }

      res.json({
        success: true,
        isBookmarked: !!bookmark,
        bookmarkId: bookmark?._id || null,
      });
    } catch (error) {
      logger.error("Check bookmark error:", error);
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   POST /api/bookmarks/toggle
// @desc    Toggle bookmark (add if not exists, remove if exists)
// @access  Private
router.post("/toggle", bookmarkLimiter, async (req, res) => {
  try {
    const { itemId, itemType, title } = req.body;

    if (!itemId || !itemType) {
      return res.status(400).json({
        success: false,
        message: "itemId and itemType are required",
      });
    }

    // Validate itemType (Issue #38)
    const typeValidation = validateItemType(itemType);
    if (!typeValidation.valid) {
      return res.status(400).json({
        success: false,
        message: typeValidation.error,
      });
    }

    // Canonicalize through the same resolver as POST so slug / numeric /
    // prefixed id forms never create duplicate rows for the same entity.
    const resolvedEntity = await resolveBookmarkEntity(itemType, itemId);
    const canonicalItemId = getInternalId(resolvedEntity);
    if (canonicalItemId === null || canonicalItemId === undefined) {
      return res.status(404).json({
        success: false,
        message: "Bookmark item not found",
      });
    }

    const canAccessPro = EntitlementService.isPro(req.user);
    if (itemType === "question") {
      const access = await checkQuestionBookmarkAccess(
        req.user,
        canonicalItemId,
      );
      if (!access.found) {
        return res.status(404).json({
          success: false,
          message: "Bookmark item not found",
        });
      }
      if (!access.allowed) {
        return res.status(403).json({
          success: false,
          message: "Pro Pass is required to bookmark this question",
          requiresPro: true,
        });
      }
    } else if (
      Boolean(resolvedEntity?.isPro ?? resolvedEntity?.is_pro) &&
      !canAccessPro
    ) {
      return res.status(403).json({
        success: false,
        message: "Pro Pass is required to bookmark this item",
        requiresPro: true,
      });
    }

    // Targeted existence probe (no full-table scan).
    const existingProbe = await dbHelpers.pool.query(
      `SELECT id FROM bookmarks WHERE user_id = $1 AND item_type = $2 AND item_id::text = $3::text AND is_active = true LIMIT 1`,
      [req.user.id, itemType, String(canonicalItemId)],
    );

    if (existingProbe.rows.length) {
      // Remove bookmark
      const existingId = existingProbe.rows[0].id;
      await dbHelpers.updateById("bookmarks", existingId, {
        isActive: false,
        deletedAt: new Date().toISOString(),
      });

      await deleteCacheByPrefix("bookmarks-list", `u:${req.user.id}`);
      Promise.allSettled([invalidateResponseCache("bookmarks-list")]).catch(
        () => {},
      );

      res.json({
        success: true,
        isBookmarked: false,
        message: "Bookmark removed",
      });
    } else {
      // Sanitize input
      const sanitizedTitle = title
        ? sanitizeInput(String(title).substring(0, 200))
        : "";

      // Add bookmark (canonical id — same form POST stores)
      const bookmark = await dbHelpers.insertOne("bookmarks", {
        userId: req.user.id,
        itemId: canonicalItemId,
        itemType,
        title: sanitizedTitle,
        notes: "",
        isActive: true,
        createdAt: new Date().toISOString(),
      });

      await deleteCacheByPrefix("bookmarks-list", `u:${req.user.id}`);
      Promise.allSettled([invalidateResponseCache("bookmarks-list")]).catch(
        () => {},
      );

      res.status(201).json({
        success: true,
        isBookmarked: true,
        bookmarkId: bookmark._id || bookmark.id,
        message: "Bookmark added",
      });
    }
  } catch (error) {
    logger.error("Toggle bookmark error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

export default router;
