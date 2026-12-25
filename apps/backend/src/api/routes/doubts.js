import express from "express";
import { protect } from "../../middleware/auth.middleware.js";
import rateLimit from "express-rate-limit";
import { idsMatch } from "../../services/core/common.js";
import {
  dbHelpers,
  withTransaction,
} from "../../infrastructure/database/postgres-helpers.js";
import { parseNumericId } from "../../shared/utils/db-utils.js";
import { PUBLIC_ID_PATTERNS } from "../../infrastructure/database/db/constants.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";

const invalidateDoubtsCache = async () => {
  // Purge existing learner and moderation namespaces after commit. Give the
  // existing invalidator a bounded chance to finish, but never report a
  // persisted write as failed just because Redis is unavailable.
  let timer;
  try {
    await Promise.race([
      Promise.allSettled([
        invalidateResponseCache("doubts"),
        invalidateResponseCache("admin-mod-doubts"),
        invalidateResponseCache("admin-mod-stats"),
      ]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 500);
        timer.unref?.();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { sanitizeUserContent } from "../../middleware/htmlSanitizer.js";

const router = express.Router();

// Rate limiting for content creation (Issue #36)
const contentCreationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // Max 20 content creations per 15 minutes
  message: { success: false, message: "Too many requests. Please slow down." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Sanitize user input to prevent XSS (Issue #37)
const sanitizeInput = (input) => {
  if (typeof input !== "string") return input;
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;")
    .replace(/\//g, "&#x2F;")
    .trim();
};

const sanitizeDoubtInput = (data) => {
  const sanitized = {};
  if (data.title)
    sanitized.title = sanitizeInput(String(data.title)).substring(0, 200);
  if (data.description)
    sanitized.description = sanitizeInput(String(data.description)).substring(
      0,
      5000,
    );
  if (data.category)
    sanitized.category = sanitizeInput(String(data.category)).substring(0, 50);
  if (data.tags && Array.isArray(data.tags)) {
    sanitized.tags = data.tags
      .slice(0, 10)
      .map((tag) => sanitizeInput(String(tag)).substring(0, 50));
  }
  return sanitized;
};

const DOUBT_PUBLIC_COLUMNS = `id, public_id, user_id, user_name, title, description,
  category, tags, status, views, is_active, is_resolved, upvotes, created_at, updated_at`;
const REPLY_PUBLIC_COLUMNS = `id, public_id, doubt_id, user_id, user_name,
  content, is_accepted, is_active, upvotes, created_at, updated_at`;

const dtoKeys = (columns) =>
  new Set([
    "_id",
    ...columns
      .split(",")
      .map((key) =>
        key.trim().replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()),
      ),
  ]);
const doubtKeys = dtoKeys(DOUBT_PUBLIC_COLUMNS);
const replyKeys = dtoKeys(REPLY_PUBLIC_COLUMNS);
const publicFields = (record, keys) =>
  record
    ? Object.fromEntries(
        Object.entries(record).filter(([key]) => keys.has(key)),
      )
    : null;
const sanitizeDoubt = (doubt) => publicFields(doubt, doubtKeys);
const sanitizeReply = (reply) => publicFields(reply, replyKeys);

const identifier = (value, entity) => {
  const numeric = parseNumericId(value);
  if (Number.isSafeInteger(numeric) && numeric > 0 && numeric <= 2147483647) {
    return { column: "id", value: numeric };
  }
  if (
    typeof value === "string" &&
    PUBLIC_ID_PATTERNS[entity].test(value.trim())
  ) {
    return { column: "public_id", value: value.trim() };
  }
  return null;
};

const findActiveDoubt = async (id, client = dbHelpers.pool) => {
  const key = identifier(id, "doubts");
  if (!key) return null;
  const { rows } = await client.query(
    `SELECT ${DOUBT_PUBLIC_COLUMNS} FROM doubts
      WHERE ${key.column} = $1 AND is_active = true AND NOT COALESCE(is_deleted, false)
        AND status IS DISTINCT FROM 'hidden'`,
    [key.value],
  );
  return rows[0] ? dbHelpers.toCamel(rows[0]) : null;
};

const findActiveReplyId = async (id, doubtId) => {
  const key = identifier(id, "doubt_replies");
  if (!key) return null;
  const { rows } = await dbHelpers.pool.query(
    `SELECT id FROM doubt_replies WHERE ${key.column} = $1
      AND doubt_id = $2 AND is_active = true AND NOT COALESCE(is_deleted, false)`,
    [key.value, doubtId],
  );
  return rows[0]?.id ?? null;
};

const ownsDoubt = (doubt, user) =>
  idsMatch(doubt.userId, user.id) || user.role === "admin";

const notFound = (res, message = "Doubt not found") =>
  res.status(404).json({ success: false, message });
const forbidden = (res) =>
  res.status(403).json({ success: false, message: "Not authorized" });

const mutationError = (error, res, { vote = false } = {}) => {
  if (error?.code === "P0002") return notFound(res);
  if (error?.code === "42501") return forbidden(res);
  if (vote && error?.code === "23505") {
    return res
      .status(400)
      .json({ success: false, message: "You have already upvoted this reply" });
  }
  return res
    .status(500)
    .json({ success: false, message: sanitizeErrorMessage(error) });
};

// @route   GET /api/doubts
// @desc    Get all doubts/questions
// @access  Public (can filter by auth)
router.get("/", responseCache("doubts", 60), async (req, res) => {
  try {
    const { category, status, limit = 20, offset = 0, search } = req.query;
    const safeLimit = Math.min(
      100,
      Math.max(1, Number.parseInt(limit, 10) || 20),
    );
    const safeOffset = Math.max(0, Number.parseInt(offset, 10) || 0);

    if (
      !Number.isSafeInteger(safeOffset) ||
      [category, status, search].some(
        (value) => value !== undefined && typeof value !== "string",
      )
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid filters" });
    }
    const conditions = [
      "d.is_active = true",
      "NOT COALESCE(d.is_deleted, false)",
      "d.status IS DISTINCT FROM 'hidden'",
    ];
    const params = [];
    if (category && category !== "all") {
      conditions.push(`d.category = $${params.push(category)}`);
    }
    if (status && status !== "all") {
      conditions.push(`d.status = $${params.push(status)}`);
    }
    if (search) {
      const term = params.push(search.toLowerCase());
      // Literal substring matching, including % and _, as in the old JS search.
      conditions.push(
        `(strpos(lower(d.title), $${term}) > 0 OR strpos(lower(d.description), $${term}) > 0)`,
      );
    }
    const limitParam = params.push(safeLimit);
    const offsetParam = params.push(safeOffset);

    // Limit in SQL before loading reply aggregates. Never read author emails
    // or moderation/deletion internals for the public card/discussion list.
    const { rows } = await dbHelpers.pool.query(
      `WITH page AS (
         SELECT d.id, d.public_id, d.user_id, d.user_name, d.title, d.description,
                d.category, d.tags, d.status, d.views, d.is_active,
                d.created_at, d.updated_at, d.is_resolved, d.upvotes
           FROM doubts d WHERE ${conditions.join(" AND ")}
          ORDER BY d.created_at DESC NULLS LAST, d.id ASC
          LIMIT $${limitParam} OFFSET $${offsetParam}
       )
       SELECT page.*, COALESCE(replies.reply_count, 0) AS reply_count,
              COALESCE(replies.is_answered, false) AS is_answered
         FROM page
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS reply_count, BOOL_OR(r.is_accepted) AS is_answered
             FROM doubt_replies r WHERE r.doubt_id = page.id
               AND r.is_active = true AND NOT COALESCE(r.is_deleted, false)
         ) replies ON true
         ORDER BY page.created_at DESC NULLS LAST, page.id ASC`,
      params,
    );
    const doubtsWithCounts = rows.map(
      ({ reply_count, is_answered, ...row }) => ({
        ...dbHelpers.toCamel(row),
        replyCount: Number(reply_count || 0),
        isAnswered: is_answered === true,
      }),
    );

    res.json({
      success: true,
      data: doubtsWithCounts,
      count: doubtsWithCounts.length,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/doubts/:id
// @desc    Get single doubt with replies
// @access  Public
router.get("/:id", async (req, res, next) => {
  try {
    const { id } = req.params;
    if (id === "categories") return next();

    const doubt = await findActiveDoubt(id);
    if (!doubt) return notFound(res);

    // Match list visibility and put accepted active answers first before LIMIT.
    // The public detail response never includes reply emails or voter identities.
    const { rows } = await dbHelpers.pool.query(
      `SELECT ${REPLY_PUBLIC_COLUMNS} FROM doubt_replies
        WHERE doubt_id = $1 AND is_active = true AND NOT COALESCE(is_deleted, false)
        ORDER BY is_accepted DESC NULLS LAST, created_at DESC NULLS LAST, id ASC
        LIMIT 1000`,
      [doubt.id],
    );
    const replies = rows.map((row) => sanitizeReply(dbHelpers.toCamel(row)));
    res.json({
      success: true,
      data: {
        ...sanitizeDoubt(doubt),
        isAnswered: replies.some((reply) => reply.isAccepted === true),
        replies,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/doubts
// @desc    Create a new doubt/question
// @access  Private
// Doubt titles/bodies/replies are user-authored rich text. Sanitize AFTER protect().
router.post(
  "/",
  protect,
  contentCreationLimiter,
  sanitizeUserContent(),
  async (req, res) => {
    try {
      const { title, description, category, tags } = req.body;

      if (
        typeof title !== "string" ||
        !title.trim() ||
        typeof description !== "string" ||
        !description.trim()
      ) {
        return res
          .status(400)
          .json({ success: false, message: "Title and description required" });
      }

      // Sanitize input (Issue #37)
      const sanitizedData = sanitizeDoubtInput({
        title,
        description,
        category,
        tags,
      });

      const { rows } = await dbHelpers.pool.query(
        `INSERT INTO doubts (user_id, user_name, user_email, title, description,
          category, tags, status, views, is_active)
          VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, 'open', 0, true)
          RETURNING ${DOUBT_PUBLIC_COLUMNS}`,
        [
          req.user.id,
          req.user.name,
          req.user.email,
          sanitizedData.title,
          sanitizedData.description,
          sanitizedData.category ?? null,
          JSON.stringify(sanitizedData.tags ?? []),
        ],
      );
      if (!rows[0]?.id) throw new Error("Doubt creation returned no row");
      const doubt = dbHelpers.toCamel(rows[0]);
      await invalidateDoubtsCache();
      res.status(201).json({ success: true, data: sanitizeDoubt(doubt) });
    } catch (error) {
      return mutationError(error, res);
    }
  },
);

// @route   PUT /api/doubts/:id
// @desc    Update a doubt
// @access  Private (owner only)
router.put("/:id", protect, sanitizeUserContent(), async (req, res) => {
  try {
    const { id } = req.params;
    const { title, description, category, tags, status } = req.body;
    const doubt = await findActiveDoubt(id);
    if (!doubt) return notFound(res);
    if (!ownsDoubt(doubt, req.user)) return forbidden(res);

    const fields = [];
    for (const [name, value, max] of [
      ["title", title, 200],
      ["description", description, 5000],
      ["category", category, 50],
      ["status", status, 20],
    ]) {
      if (value === undefined) continue;
      if (typeof value !== "string" || !value.trim()) {
        return res
          .status(400)
          .json({ success: false, message: `Invalid ${name}` });
      }
      const normalized = value.trim().slice(0, max);
      if (
        name === "status" &&
        normalized.toLowerCase() === "hidden" &&
        req.user.role !== "admin"
      ) {
        return forbidden(res);
      }
      fields.push([
        name,
        name === "status" ? normalized.toLowerCase() : normalized,
      ]);
    }
    if (tags !== undefined) {
      if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string")) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid tags" });
      }
      fields.push([
        "tags",
        JSON.stringify(tags.slice(0, 10).map((tag) => tag.slice(0, 50))),
      ]);
    }
    if (!fields.length) {
      return res
        .status(400)
        .json({ success: false, message: "No changes supplied" });
    }

    const params = fields.map(([, value]) => value);
    const assignment = fields
      .map(([name], index) => `${name} = $${index + 1}`)
      .join(", ");
    const doubtParam = params.push(doubt.id);
    const actorParam = params.push(req.user.id);
    const adminParam = params.push(req.user.role === "admin");
    // Recheck active state and actor in the same write even on owner-role DBs.
    const { rows } = await dbHelpers.pool.query(
      `UPDATE doubts SET ${assignment}, updated_at = NOW()
        WHERE id = $${doubtParam} AND is_active = true AND NOT COALESCE(is_deleted, false)
          AND status IS DISTINCT FROM 'hidden'
          AND (user_id = $${actorParam} OR $${adminParam}::boolean)
        RETURNING ${DOUBT_PUBLIC_COLUMNS}`,
      params,
    );
    if (!rows[0]) return notFound(res);
    await invalidateDoubtsCache();
    res.json({
      success: true,
      data: sanitizeDoubt(dbHelpers.toCamel(rows[0])),
    });
  } catch (error) {
    return mutationError(error, res);
  }
});

// @route   DELETE /api/doubts/:id
// @desc    Delete a doubt
// @access  Private (owner only)
router.delete("/:id", protect, async (req, res) => {
  try {
    const doubt = await findActiveDoubt(req.params.id);
    if (!doubt) return notFound(res);
    if (!ownsDoubt(doubt, req.user)) return forbidden(res);

    // The narrow DB function applies owner/admin checks atomically and avoids
    // RETURNING a soft-deleted row through a public active-only SELECT policy.
    const { rows } = await dbHelpers.pool.query(
      "SELECT public.doubt_soft_delete($1) AS data",
      [doubt.id],
    );
    if (rows[0]?.data !== true) return notFound(res);
    await invalidateDoubtsCache();
    res.json({ success: true, message: "Doubt deleted" });
  } catch (error) {
    return mutationError(error, res);
  }
});

// @route   POST /api/doubts/:id/reply
// @desc    Add a reply/answer to a doubt
// @access  Private
router.post("/:id/reply", protect, sanitizeUserContent(), async (req, res) => {
  try {
    const { id } = req.params;
    const { content, isAnswer } = req.body;
    if (typeof content !== "string" || !content.trim()) {
      return res
        .status(400)
        .json({ success: false, message: "Content required" });
    }

    const reply = await withTransaction(async (client) => {
      const doubt = await findActiveDoubt(id, client);
      if (!doubt) return null;
      const { rows: inserted } = await client.query(
        `INSERT INTO doubt_replies (doubt_id, user_id, user_name, user_email,
          content, is_accepted, is_active, upvotes)
          VALUES ($1, $2, $3, $4, $5, false, true, 0)
          RETURNING ${REPLY_PUBLIC_COLUMNS}`,
        [doubt.id, req.user.id, req.user.name, req.user.email, content],
      );
      if (!inserted[0]?.id) throw new Error("Reply creation returned no row");
      const created = dbHelpers.toCamel(inserted[0]);

      // The actor-bound final check locks the visible parent in this same
      // transaction. Legacy isAnswer only marks an open/pending question
      // answered; it does not accept a reply or override moderation.
      const { rows } = await client.query(
        "SELECT public.doubt_mark_answered($1, $2, $3) AS data",
        [doubt.id, created.id || created._id, isAnswer === true],
      );
      if (rows[0]?.data !== true)
        throw new Error("Reply status update did not complete");
      return created;
    });
    if (!reply) return notFound(res);
    await invalidateDoubtsCache();
    res.status(201).json({ success: true, data: sanitizeReply(reply) });
  } catch (error) {
    return mutationError(error, res);
  }
});

// @route   PUT /api/doubts/:id/reply/:replyId/accept
// @desc    Accept an answer
// @access  Private (doubt owner only)
router.put("/:id/reply/:replyId/accept", protect, async (req, res) => {
  try {
    const doubt = await findActiveDoubt(req.params.id);
    if (!doubt) return notFound(res);
    if (!ownsDoubt(doubt, req.user)) return forbidden(res);
    const replyId = await findActiveReplyId(req.params.replyId, doubt.id);
    if (!replyId) return notFound(res, "Reply not found for this doubt");

    // The function locks the parent and validates this target again before
    // clearing any other acceptance or changing the question's status.
    const { rows } = await dbHelpers.pool.query(
      "SELECT public.doubt_accept_reply($1, $2) AS data",
      [doubt.id, replyId],
    );
    if (!rows[0]?.data?.id) throw new Error("Accept returned no reply");
    await invalidateDoubtsCache();
    res.json({
      success: true,
      data: sanitizeReply(dbHelpers.toCamel(rows[0].data)),
    });
  } catch (error) {
    return mutationError(error, res);
  }
});

// @route   PUT /api/doubts/:id/reply/:replyId/upvote
// @desc    Upvote a reply
// @access  Private
router.put("/:id/reply/:replyId/upvote", protect, async (req, res) => {
  try {
    const doubt = await findActiveDoubt(req.params.id);
    if (!doubt) return notFound(res);
    const replyId = await findActiveReplyId(req.params.replyId, doubt.id);
    if (!replyId) return notFound(res, "Reply not found for this doubt");

    // One actor may vote once; the DB function validates the visible parent,
    // locks the row and updates existing voter set and count together.
    const { rows } = await dbHelpers.pool.query(
      "SELECT public.doubt_upvote_reply($1, $2) AS data",
      [doubt.id, replyId],
    );
    if (!rows[0]?.data?.id) throw new Error("Upvote returned no reply");
    await invalidateDoubtsCache();
    res.json({
      success: true,
      data: sanitizeReply(dbHelpers.toCamel(rows[0].data)),
    });
  } catch (error) {
    return mutationError(error, res, { vote: true });
  }
});

// @route   GET /api/doubts/categories
// @desc    Get doubt categories
// @access  Public
router.get("/categories", async (req, res) => {
  try {
    const categories = [
      { id: "general", name: "General", icon: "💬" },
      { id: "mathematics", name: "Mathematics", icon: "🔢" },
      { id: "english", name: "English", icon: "📝" },
      { id: "reasoning", name: "Reasoning", icon: "🧠" },
      { id: "gk", name: "General Knowledge", icon: "📚" },
      { id: "current-affairs", name: "Current Affairs", icon: "📰" },
      { id: "technical", name: "Technical", icon: "⚙️" },
    ];

    res.json({ success: true, data: categories });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
