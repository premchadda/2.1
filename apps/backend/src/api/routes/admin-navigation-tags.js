import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";

const router = express.Router();

router.use(protect);
router.use(admin);

// NOTE: /navigation CRUD was removed from this router — admin-navigation.js
// is mounted first (admin-routes-index.js) and owns POST/PUT/PATCH/DELETE
// /navigation[/:id]; these handlers were permanently shadowed by it (and PUT
// /navigation/:id was routing to the WRONG table, navigationMenu). Only the
// tag-configs endpoints below remain.

const normalizeNullableText = (val) => {
  if (val === null || val === undefined) return null;
  const trimmed = String(val).trim();
  return trimmed === "" ? null : trimmed;
};

const slugifyTag = (val) => {
  const base = String(val || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "tag";
};

const invalidateTagCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("admin-tag-configs"),
    invalidateResponseCache("tag-configs"),
  ]);
};

// ===== TAG CONFIGS =====
router.get(
  "/tag-configs",
  responseCache("admin-tag-configs", 60),
  asyncHandler(async (req, res) => {
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 100, 1),
      500,
    );
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const includeInactive = req.query.includeInactive !== "false";
    const rows = await dbHelpers.find(
      "tagConfigs",
      includeInactive ? { includeInactive: true } : { isActive: true },
      limit,
      offset,
    );
    const tags = rows
      .filter((t) => !t.isDeleted && !t.is_deleted)
      .sort(
        (a, b) =>
          (a.displayOrder ?? a.display_order ?? 0) -
            (b.displayOrder ?? b.display_order ?? 0) ||
          (a.id ?? 0) - (b.id ?? 0),
      );
    res.json({ success: true, data: tags });
  }),
);

router.post(
  "/tag-configs",
  asyncHandler(async (req, res) => {
    const {
      name,
      label,
      title,
      slug,
      color,
      bgColor,
      bg_color,
      icon,
      route,
      filterKey,
      filter_key,
      filterType,
      filter_type,
      filterValue,
      filter_value,
      description,
      displayOrder,
      display_order,
      type,
      priority,
      examId,
      exam_id,
      metadata,
      isActive,
      is_active,
    } = req.body;
    const tagName = (name || label || title || "").trim();
    if (!tagName) {
      return res
        .status(400)
        .json({ success: false, message: "Tag name or label is required" });
    }

    const tagTitle = (title || label || tagName).trim();
    const tagSlug = slugifyTag(slug || tagName);

    const existingRes = await pool.query(
      "SELECT id, name, slug, is_deleted FROM tag_configs WHERE LOWER(name) = LOWER($1) OR LOWER(title) = LOWER($1) OR LOWER(slug) = LOWER($2) LIMIT 1",
      [tagName, tagSlug],
    );
    if (existingRes.rows.length > 0) {
      const existing = existingRes.rows[0];
      if (existing.is_deleted) {
        const suffix = `-deleted-${existing.id}-${Date.now()}`;
        await pool.query(
          "UPDATE tag_configs SET name = $1, slug = $2 WHERE id = $3",
          [
            `${existing.name || existing.slug}${suffix}`,
            `${existing.slug || "tag"}${suffix}`,
            existing.id,
          ],
        );
      } else {
        return res.status(409).json({
          success: false,
          message: `A tag config with name "${tagName}" already exists.`,
        });
      }
    }

    const rawFilterKey =
      filterKey !== undefined
        ? filterKey
        : filter_key !== undefined
          ? filter_key
          : filterType !== undefined
            ? filterType
            : filter_type;
    const normalizedFilterKey = normalizeNullableText(rawFilterKey);
    const rawFilterValue =
      filterValue !== undefined ? filterValue : filter_value;
    const rawExamId = examId !== undefined ? examId : exam_id;
    const parsedExamId =
      rawExamId !== undefined && rawExamId !== null && rawExamId !== ""
        ? Number(rawExamId)
        : null;

    const payload = {
      name: tagName,
      label: (label || tagTitle).trim(),
      title: tagTitle,
      slug: tagSlug,
      description: description ?? null,
      color: normalizeNullableText(color),
      bg_color: normalizeNullableText(
        bgColor !== undefined ? bgColor : bg_color,
      ),
      icon: normalizeNullableText(icon),
      route: normalizeNullableText(route),
      filter_key: normalizedFilterKey,
      filter_type: normalizedFilterKey,
      filter_value: normalizeNullableText(rawFilterValue),
      display_order: Number(displayOrder ?? display_order ?? 0),
      type: normalizeNullableText(type) || "general",
      priority: Number(priority ?? 0),
      exam_id: Number.isInteger(parsedExamId) ? parsedExamId : null,
      metadata: metadata ?? {},
      is_active: isActive ?? is_active ?? true,
      created_at: new Date().toISOString(),
    };

    try {
      const newTag = await dbHelpers.insertOne("tagConfigs", payload);
      await invalidateTagCaches();
      res.status(201).json({ success: true, data: newTag });
    } catch (err) {
      if (err?.code === "23505") {
        return res.status(409).json({
          success: false,
          message: `A tag config with name "${tagName}" already exists.`,
        });
      }
      throw err;
    }
  }),
);

router.put(
  "/tag-configs/:id",
  asyncHandler(async (req, res) => {
    const {
      name,
      label,
      title,
      slug,
      color,
      bgColor,
      bg_color,
      icon,
      route,
      filterKey,
      filter_key,
      filterType,
      filter_type,
      filterValue,
      filter_value,
      description,
      displayOrder,
      display_order,
      type,
      priority,
      examId,
      exam_id,
      metadata,
      isActive,
      is_active,
    } = req.body;
    const payload = {};
    if (name !== undefined || label !== undefined || title !== undefined) {
      const tagName = (name || label || title || "").trim();
      if (!tagName) {
        return res
          .status(400)
          .json({ success: false, message: "Tag name cannot be empty" });
      }
      const existingRes = await pool.query(
        "SELECT id FROM tag_configs WHERE (LOWER(name) = LOWER($1) OR LOWER(title) = LOWER($1)) AND id != $2 AND (is_deleted = false OR is_deleted IS NULL) LIMIT 1",
        [tagName, req.params.id],
      );
      if (existingRes.rows.length > 0) {
        return res.status(409).json({
          success: false,
          message: `A tag config with name "${tagName}" already exists.`,
        });
      }
      payload.name = tagName;
      payload.label = (label || title || tagName).trim();
      payload.title = (title || label || tagName).trim();
    }
    if (slug !== undefined) {
      const trimmedSlug = String(slug || "").trim();
      if (!trimmedSlug) {
        return res
          .status(400)
          .json({ success: false, message: "Tag slug cannot be empty" });
      }
      const tagSlug = slugifyTag(trimmedSlug);
      const existingSlugRes = await pool.query(
        "SELECT id FROM tag_configs WHERE LOWER(slug) = LOWER($1) AND id != $2 AND (is_deleted = false OR is_deleted IS NULL) LIMIT 1",
        [tagSlug, req.params.id],
      );
      if (existingSlugRes.rows.length > 0) {
        return res.status(409).json({
          success: false,
          message: `A tag config with slug "${tagSlug}" already exists.`,
        });
      }
      payload.slug = tagSlug;
    }
    if (description !== undefined) payload.description = description;
    if (color !== undefined) payload.color = normalizeNullableText(color);
    if (bgColor !== undefined || bg_color !== undefined) {
      payload.bg_color = normalizeNullableText(
        bgColor !== undefined ? bgColor : bg_color,
      );
    }
    if (icon !== undefined) payload.icon = normalizeNullableText(icon);
    if (route !== undefined) payload.route = normalizeNullableText(route);
    if (
      filterKey !== undefined ||
      filter_key !== undefined ||
      filterType !== undefined ||
      filter_type !== undefined
    ) {
      const rawFilterKey =
        filterKey !== undefined
          ? filterKey
          : filter_key !== undefined
            ? filter_key
            : filterType !== undefined
              ? filterType
              : filter_type;
      const normalizedFilterKey = normalizeNullableText(rawFilterKey);
      // Keep filter_key and filter_type synchronized so clearing either to null
      // is not overwritten by the sync_tag_configs_contract trigger.
      payload.filter_key = normalizedFilterKey;
      payload.filter_type = normalizedFilterKey;
    }
    if (filterValue !== undefined || filter_value !== undefined) {
      const rawFilterValue =
        filterValue !== undefined ? filterValue : filter_value;
      payload.filter_value = normalizeNullableText(rawFilterValue);
    }
    if (displayOrder !== undefined || display_order !== undefined)
      payload.display_order = Number(displayOrder ?? display_order ?? 0);
    if (type !== undefined) payload.type = normalizeNullableText(type);
    if (priority !== undefined) payload.priority = Number(priority ?? 0);
    if (examId !== undefined || exam_id !== undefined) {
      const rawExamId = examId !== undefined ? examId : exam_id;
      if (rawExamId === null || rawExamId === "") {
        payload.exam_id = null;
      } else {
        const parsedExamId = Number(rawExamId);
        if (Number.isInteger(parsedExamId) && parsedExamId > 0) {
          payload.exam_id = parsedExamId;
        }
      }
    }
    if (metadata !== undefined) payload.metadata = metadata ?? {};
    if (isActive !== undefined || is_active !== undefined)
      payload.is_active = Boolean(isActive ?? is_active);
    payload.updated_at = new Date().toISOString();

    try {
      const updated = await dbHelpers.updateById(
        "tagConfigs",
        req.params.id,
        payload,
      );
      if (!updated) {
        return res
          .status(404)
          .json({ success: false, message: "Tag config not found" });
      }
      await invalidateTagCaches();
      res.json({ success: true, data: updated });
    } catch (err) {
      if (err?.code === "23505") {
        return res.status(409).json({
          success: false,
          message: "A tag config with this name already exists.",
        });
      }
      throw err;
    }
  }),
);

router.delete(
  "/tag-configs/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "tagConfigs",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Tag config not found" });
    }
    await invalidateTagCaches();
    res.json({ success: true, message: "Tag config moved to trash" });
  }),
);

export default router;
