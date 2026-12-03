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
    const tags = rows.filter((t) => !t.isDeleted && !t.is_deleted);
    res.json({ success: true, data: tags });
  }),
);

router.post(
  "/tag-configs",
  asyncHandler(async (req, res) => {
    const {
      name,
      label,
      color,
      icon,
      route,
      filterKey,
      filter_key,
      filterValue,
      filter_value,
      description,
      displayOrder,
      display_order,
      isActive,
      is_active,
    } = req.body;
    const tagName = (name || label || "").trim();
    if (!tagName) {
      return res
        .status(400)
        .json({ success: false, message: "Tag name or label is required" });
    }

    const existingRes = await pool.query(
      "SELECT id, name, is_deleted FROM tag_configs WHERE LOWER(name) = LOWER($1) LIMIT 1",
      [tagName],
    );
    if (existingRes.rows.length > 0) {
      const existing = existingRes.rows[0];
      if (existing.is_deleted) {
        await pool.query("UPDATE tag_configs SET name = $1 WHERE id = $2", [
          `${existing.name}-deleted-${existing.id}-${Date.now()}`,
          existing.id,
        ]);
      } else {
        return res.status(409).json({
          success: false,
          message: `A tag config with name "${tagName}" already exists.`,
        });
      }
    }

    const rawFilterKey = filterKey !== undefined ? filterKey : filter_key;
    const rawFilterValue =
      filterValue !== undefined ? filterValue : filter_value;

    const payload = {
      name: tagName,
      label: (label || tagName).trim(),
      description: description ?? null,
      color: normalizeNullableText(color),
      icon: normalizeNullableText(icon),
      route: normalizeNullableText(route),
      filter_key: normalizeNullableText(rawFilterKey),
      filter_value:
        rawFilterValue === "" || rawFilterValue === undefined
          ? null
          : rawFilterValue,
      display_order: Number(displayOrder ?? display_order ?? 0),
      is_active: isActive ?? is_active ?? true,
      created_at: new Date().toISOString(),
    };

    try {
      const newTag = await dbHelpers.insertOne("tagConfigs", payload);
      await invalidateResponseCache("admin-tag-configs");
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
      color,
      icon,
      route,
      filterKey,
      filter_key,
      filterValue,
      filter_value,
      description,
      displayOrder,
      display_order,
      isActive,
      is_active,
    } = req.body;
    const payload = {};
    if (name !== undefined || label !== undefined) {
      const tagName = (name || label || "").trim();
      if (!tagName) {
        return res
          .status(400)
          .json({ success: false, message: "Tag name cannot be empty" });
      }
      const existingRes = await pool.query(
        "SELECT id FROM tag_configs WHERE LOWER(name) = LOWER($1) AND id != $2 AND (is_deleted = false OR is_deleted IS NULL) LIMIT 1",
        [tagName, req.params.id],
      );
      if (existingRes.rows.length > 0) {
        return res.status(409).json({
          success: false,
          message: `A tag config with name "${tagName}" already exists.`,
        });
      }
      payload.name = tagName;
      payload.label = (label || tagName).trim();
    }
    if (description !== undefined) payload.description = description;
    if (color !== undefined) payload.color = normalizeNullableText(color);
    if (icon !== undefined) payload.icon = normalizeNullableText(icon);
    if (route !== undefined) payload.route = normalizeNullableText(route);
    if (filterKey !== undefined || filter_key !== undefined) {
      const rawFilterKey = filterKey !== undefined ? filterKey : filter_key;
      payload.filter_key = normalizeNullableText(rawFilterKey);
    }
    if (filterValue !== undefined || filter_value !== undefined) {
      const rawFilterValue =
        filterValue !== undefined ? filterValue : filter_value;
      payload.filter_value =
        rawFilterValue === "" || rawFilterValue === undefined
          ? null
          : rawFilterValue;
    }
    if (displayOrder !== undefined || display_order !== undefined)
      payload.display_order = Number(displayOrder ?? display_order ?? 0);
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
      await invalidateResponseCache("admin-tag-configs");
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
    await invalidateResponseCache("admin-tag-configs");
    res.json({ success: true, message: "Tag config moved to trash" });
  }),
);

export default router;
