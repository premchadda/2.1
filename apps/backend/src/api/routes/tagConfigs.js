import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";

const router = express.Router();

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

const formatTagRow = (row) =>
  typeof dbHelpers?.toCamel === "function" ? dbHelpers.toCamel(row) : row;

const invalidateTagCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("admin-tag-configs"),
    invalidateResponseCache("tag-configs"),
  ]);
};

// ===== PUBLIC ENDPOINTS =====
// Get all active tag configs (public endpoint)
router.get("/", async (req, res) => {
  try {
    const rows = await dbHelpers.find("tagConfigs", { isActive: true });
    const tagConfigs = (rows || [])
      .filter((t) => !t.isDeleted && !t.is_deleted)
      .sort(
        (a, b) =>
          (a.displayOrder ?? a.display_order ?? a.priority ?? 0) -
          (b.displayOrder ?? b.display_order ?? b.priority ?? 0),
      );
    res.json({ success: true, data: tagConfigs });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// ===== TAG CONFIGS ADMIN CRUD OPERATIONS =====
// @route   GET /api/tag-configs/admin/list
// @desc    Get all tag configs (including inactive) - Admin
// @access  Private/Admin
router.get("/admin/list", protect, admin, async (req, res) => {
  try {
    const { page = 1, limit = 20, isActive, type } = req.query;
    const tagConfigs = await dbHelpers.find("tagConfigs", {
      includeInactive: true,
    });

    let filtered = (tagConfigs || []).filter(
      (t) => !t.isDeleted && !t.is_deleted,
    );
    if (isActive !== undefined) {
      const isActiveBool = isActive === "true";
      filtered = filtered.filter(
        (t) => (t.isActive ?? t.is_active) === isActiveBool,
      );
    }
    if (type && type !== "all") {
      filtered = filtered.filter((t) => t.type === type);
    }

    filtered.sort(
      (a, b) =>
        new Date(b.createdAt ?? b.created_at ?? 0) -
        new Date(a.createdAt ?? a.created_at ?? 0),
    );

    const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 500);
    const offset = (parsedPage - 1) * parsedLimit;
    const paginated = filtered.slice(offset, offset + parsedLimit);

    res.json({
      success: true,
      data: paginated,
      count: paginated.length,
      total: filtered.length,
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        total: filtered.length,
        totalPages: Math.ceil(filtered.length / parsedLimit),
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Get single tag config by slug/name/title or numeric ID
router.get("/:tag", async (req, res) => {
  try {
    const { tag } = req.params;
    const isNumeric = /^\d+$/.test(tag);
    const { rows } = isNumeric
      ? await pool.query(
          `SELECT * FROM tag_configs
           WHERE id = $1 AND is_active = true AND NOT COALESCE(is_deleted, false)
           LIMIT 1`,
          [parseInt(tag, 10)],
        )
      : await pool.query(
          `SELECT * FROM tag_configs
           WHERE (LOWER(slug) = LOWER($1) OR LOWER(name) = LOWER($1) OR LOWER(title) = LOWER($1))
             AND is_active = true
             AND NOT COALESCE(is_deleted, false)
           LIMIT 1`,
          [tag],
        );

    if (rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Tag config not found" });
    }
    res.json({ success: true, data: formatTagRow(rows[0]) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/tag-configs
// @desc    Create a new tag config - Admin
// @access  Private/Admin
router.post("/", protect, admin, async (req, res) => {
  try {
    const {
      tag,
      slug,
      name,
      label,
      title,
      description,
      type,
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
      displayOrder,
      display_order,
      priority,
      examId,
      exam_id,
      isActive,
      is_active,
      metadata,
    } = req.body;

    const resolvedName = (name || label || title || tag || "").trim();
    const resolvedTitle = (title || label || resolvedName).trim();
    const resolvedSlug = slugifyTag(slug || tag || resolvedName);

    if (!resolvedName) {
      return res.status(400).json({
        success: false,
        message: "Tag name, slug, or title is required",
      });
    }

    const { rows: existingRows } = await pool.query(
      `SELECT id, is_deleted FROM tag_configs
       WHERE LOWER(slug) = LOWER($1) OR LOWER(name) = LOWER($2) OR LOWER(title) = LOWER($2)
       LIMIT 1`,
      [resolvedSlug, resolvedName],
    );
    if (existingRows.length > 0 && !existingRows[0].is_deleted) {
      return res.status(409).json({
        success: false,
        message: "A tag config with this tag already exists",
      });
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

    const newTagConfig = await dbHelpers.insertOne("tagConfigs", {
      slug: resolvedSlug,
      title: resolvedTitle,
      name: resolvedName,
      label: (label || resolvedTitle).trim(),
      description: description || "",
      type: normalizeNullableText(type) || "general",
      color: normalizeNullableText(color) || "#000000",
      bg_color: normalizeNullableText(
        bgColor !== undefined ? bgColor : bg_color,
      ),
      icon: normalizeNullableText(icon) || "",
      route: normalizeNullableText(route),
      filter_key: normalizedFilterKey,
      filter_type: normalizedFilterKey,
      filter_value: normalizeNullableText(rawFilterValue),
      display_order: Number(displayOrder ?? display_order ?? 0),
      priority: Number(priority ?? 0),
      exam_id: Number.isInteger(parsedExamId) ? parsedExamId : null,
      is_active: (isActive ?? is_active) !== false,
      metadata: metadata || {},
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    await invalidateTagCaches();
    res.status(201).json({
      success: true,
      data: newTagConfig,
      message: "Tag config created successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   PUT /api/tag-configs/:id
// @desc    Update a tag config - Admin
// @access  Private/Admin
router.put("/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    const {
      tag,
      slug,
      name,
      label,
      title,
      description,
      type,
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
      displayOrder,
      display_order,
      priority,
      examId,
      exam_id,
      isActive,
      is_active,
      metadata,
    } = req.body;

    const tagConfig = await dbHelpers.findById("tagConfigs", id);
    if (!tagConfig || tagConfig.isDeleted || tagConfig.is_deleted) {
      return res.status(404).json({
        success: false,
        message: "Tag config not found",
      });
    }

    const updateData = { updated_at: new Date().toISOString() };

    if (
      name !== undefined ||
      label !== undefined ||
      title !== undefined ||
      tag !== undefined
    ) {
      const resolvedName = (name || label || title || tag || "").trim();
      if (!resolvedName) {
        return res.status(400).json({
          success: false,
          message: "Tag name cannot be empty",
        });
      }
      const { rows: dupRows } = await pool.query(
        `SELECT id FROM tag_configs
         WHERE (LOWER(name) = LOWER($1) OR LOWER(title) = LOWER($1))
           AND id != $2
           AND NOT COALESCE(is_deleted, false)
         LIMIT 1`,
        [resolvedName, id],
      );
      if (dupRows.length > 0) {
        return res.status(409).json({
          success: false,
          message: "A tag config with this tag already exists",
        });
      }
      updateData.name = resolvedName;
      updateData.label = (label || title || resolvedName).trim();
      updateData.title = (title || label || resolvedName).trim();
    }

    if (slug !== undefined || tag !== undefined) {
      const candidateSlug = slug !== undefined ? slug : tag;
      if (String(candidateSlug || "").trim()) {
        const resolvedSlug = slugifyTag(candidateSlug);
        const { rows: dupSlug } = await pool.query(
          `SELECT id FROM tag_configs
           WHERE LOWER(slug) = LOWER($1)
             AND id != $2
             AND NOT COALESCE(is_deleted, false)
           LIMIT 1`,
          [resolvedSlug, id],
        );
        if (dupSlug.length > 0) {
          return res.status(409).json({
            success: false,
            message: "A tag config with this slug already exists",
          });
        }
        updateData.slug = resolvedSlug;
      }
    }

    if (description !== undefined) updateData.description = description;
    if (type !== undefined) updateData.type = normalizeNullableText(type);
    if (color !== undefined) updateData.color = normalizeNullableText(color);
    if (bgColor !== undefined || bg_color !== undefined) {
      updateData.bg_color = normalizeNullableText(
        bgColor !== undefined ? bgColor : bg_color,
      );
    }
    if (icon !== undefined) updateData.icon = normalizeNullableText(icon);
    if (route !== undefined) updateData.route = normalizeNullableText(route);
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
      updateData.filter_key = normalizedFilterKey;
      updateData.filter_type = normalizedFilterKey;
    }
    if (filterValue !== undefined || filter_value !== undefined) {
      const rawFilterValue =
        filterValue !== undefined ? filterValue : filter_value;
      updateData.filter_value = normalizeNullableText(rawFilterValue);
    }
    if (displayOrder !== undefined || display_order !== undefined) {
      updateData.display_order = Number(displayOrder ?? display_order ?? 0);
    }
    if (priority !== undefined) updateData.priority = Number(priority ?? 0);
    if (examId !== undefined || exam_id !== undefined) {
      const rawExamId = examId !== undefined ? examId : exam_id;
      if (rawExamId === null || rawExamId === "") {
        updateData.exam_id = null;
      } else {
        const parsedExamId = Number(rawExamId);
        if (Number.isInteger(parsedExamId) && parsedExamId > 0) {
          updateData.exam_id = parsedExamId;
        }
      }
    }
    if (isActive !== undefined || is_active !== undefined) {
      updateData.is_active = Boolean(isActive ?? is_active);
    }
    if (metadata !== undefined) updateData.metadata = metadata ?? {};

    const updated = await dbHelpers.updateById("tagConfigs", id, updateData);
    await invalidateTagCaches();

    res.json({
      success: true,
      data: updated,
      message: "Tag config updated successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   DELETE /api/tag-configs/:id
// @desc    Delete a tag config - Admin
// @access  Private/Admin
router.delete("/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;

    const tagConfig = await dbHelpers.findById("tagConfigs", id);
    if (!tagConfig) {
      return res.status(404).json({
        success: false,
        message: "Tag config not found",
      });
    }

    await dbHelpers.softDelete("tagConfigs", id, req.user.id);
    await invalidateTagCaches();

    res.json({
      success: true,
      message: "Tag config moved to trash",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
