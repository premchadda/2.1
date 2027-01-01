import { normalizeStudyPdfUrl } from "../../shared/utils/studyPdfUrl.js";
import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import {
  parsePagination,
  paginateResponse,
  invalidateStudyCaches as invalidateBaseStudyCaches,
} from "./admin-helpers.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import logger from "../../infrastructure/logger/logger.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { protect, admin } from "../../middleware/auth.middleware.js";

const invalidateStudyCaches = async () => {
  await Promise.allSettled([
    invalidateBaseStudyCaches(),
    invalidateResponseCache("public-search-v2"),
  ]).catch(() => {});
};

const router = express.Router();

// NOTE: chapters/topics CRUD used to be duplicated here. admin-dynamic-content.js
// registers the same paths earlier in admin.js, so those copies were unreachable.
// chapters/topics are owned by admin-dynamic-content.js.

router.use(protect);
router.use(admin);

async function syncStudyMaterialCounts(materialId) {
  const mid = Number(materialId);
  if (!Number.isInteger(mid) || mid <= 0 || !dbHelpers.pool?.query) return;
  try {
    await dbHelpers.pool.query("SELECT update_study_material_counts($1)", [
      mid,
    ]);
  } catch (err) {
    logger.warn(
      "[admin-content] update_study_material_counts skipped:",
      err.message,
    );
  }
}

function formatStudyMaterialRow(material) {
  if (!material) return material;
  const meta =
    material.metadata &&
    typeof material.metadata === "object" &&
    !Array.isArray(material.metadata)
      ? material.metadata
      : {};
  const content =
    material.content ??
    meta.content ??
    material.htmlContent ??
    meta.htmlContent ??
    null;
  const htmlContent =
    material.htmlContent ??
    material.html_content ??
    meta.htmlContent ??
    meta.html_content ??
    content;
  return {
    ...material,
    subjectId: material.subjectId ?? material.subject_id ?? null,
    isPro: Boolean(material.isPro ?? material.is_pro ?? false),
    ...(content !== null && content !== undefined ? { content } : {}),
    ...(htmlContent !== null && htmlContent !== undefined
      ? { htmlContent }
      : {}),
    ...(meta.author !== undefined ? { author: meta.author } : {}),
    ...(meta.readTime !== undefined ? { readTime: meta.readTime } : {}),
  };
}

async function resolveMaterialIdsForSubject(subjectId) {
  const sid = Number(subjectId);
  if (!Number.isInteger(sid) || sid <= 0 || !dbHelpers.pool?.query) return null;
  try {
    const res = await dbHelpers.pool.query(
      `SELECT id FROM study_materials
       WHERE subject_id = $1 AND COALESCE(is_deleted, false) = false`,
      [sid],
    );
    return (res?.rows || []).map((r) => Number(r.id)).filter(Boolean);
  } catch {
    return null;
  }
}

function buildAdminActiveQuery(reqQuery) {
  if (reqQuery.isActive === "true" || reqQuery.includeInactive === "false") {
    return { isActive: true };
  }
  if (reqQuery.isActive === "false") {
    return { isActive: false };
  }
  return { includeInactive: true };
}

async function fetchGroupedStudyMaterialCounts(
  materialIds,
  { combined = false } = {},
) {
  const countsById = new Map();
  const numericIds = materialIds
    .map((id) => Number(id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (numericIds.length === 0) return countsById;

  for (const id of numericIds) {
    countsById.set(id, { topics: 0, videos: 0, pdf: 0, tests: 0 });
  }

  const runGroupedCount = async (sql, idsParam = numericIds) => {
    if (!idsParam.length || !dbHelpers.pool?.query) return [];
    try {
      const res = await dbHelpers.pool.query(sql, [idsParam]);
      return Array.isArray(res?.rows) ? res.rows : [];
    } catch {
      return [];
    }
  };

  const queries = [
    [
      "topics",
      `
        SELECT c.study_material_id AS mid, COUNT(t.id)::int AS cnt
        FROM subject_topics t
        INNER JOIN subject_chapters c ON t.chapter_id = c.id
        WHERE c.study_material_id = ANY($1::int[])
          AND COALESCE(t.is_active, true) = true
          AND COALESCE(t.is_deleted, false) = false
        GROUP BY c.study_material_id
      `,
    ],
    [
      "videos",
      `
        SELECT study_material_id AS mid, COUNT(*)::int AS cnt
        FROM subject_videos
        WHERE study_material_id = ANY($1::int[])
          AND COALESCE(is_active, true) = true
          AND COALESCE(is_deleted, false) = false
        GROUP BY study_material_id
      `,
    ],
    [
      "pdf",
      `
        SELECT study_material_id AS mid, COUNT(*)::int AS cnt
        FROM subject_pdfs
        WHERE study_material_id = ANY($1::int[])
          AND COALESCE(is_active, true) = true
          AND COALESCE(is_deleted, false) = false
        GROUP BY study_material_id
      `,
    ],
    [
      "tests",
      `
        SELECT mid, COUNT(DISTINCT test_id)::int AS cnt
        FROM (
          SELECT study_material_id AS mid, test_id
          FROM topic_tests
          WHERE study_material_id = ANY($1::int[])
            AND COALESCE(is_active, true) = true
            AND COALESCE(is_deleted, false) = false
          UNION
          SELECT material.id AS mid, t.id AS test_id
          FROM study_materials material
          JOIN tests t ON t.subject_id = material.subject_id
          WHERE material.id = ANY($1::int[])
            AND NOT COALESCE(material.is_deleted, false)
            AND COALESCE(t.is_active, true)
            AND NOT COALESCE(t.is_deleted, false)
        ) combined_tests
        GROUP BY mid
      `,
    ],
  ];

  const assignCount = (key, row) => {
    const entry = countsById.get(Number(row.mid));
    if (entry) entry[key] = parseInt(row.cnt, 10) || 0;
  };

  // This listing issues the same four indexed aggregates in one round trip.
  // On a partial legacy schema, keep the independent count fallbacks below.
  if (combined && dbHelpers.pool?.query) {
    try {
      const sql = queries
        .map(
          ([key, select]) =>
            `SELECT '${key}'::text AS count_kind, aggregate.* FROM (${select}) aggregate`,
        )
        .join(" UNION ALL ");
      const result = await dbHelpers.pool.query(sql, [numericIds]);
      if (Array.isArray(result?.rows)) {
        const countKinds = new Set(queries.map(([key]) => key));
        for (const row of result.rows) {
          if (countKinds.has(row.count_kind)) assignCount(row.count_kind, row);
        }
        return countsById;
      }
    } catch {
      // Isolate failures to the corresponding legacy count branch.
    }
  }

  await Promise.all(
    queries.map(async ([key, sql]) => {
      for (const row of await runGroupedCount(sql)) assignCount(key, row);
    }),
  );

  return countsById;
}

async function calculateStudyMaterialCounts(materialId) {
  try {
    const grouped = await fetchGroupedStudyMaterialCounts([materialId]);
    return (
      grouped.get(Number(materialId)) || {
        topics: 0,
        videos: 0,
        pdf: 0,
        tests: 0,
      }
    );
  } catch (error) {
    logger.error("Error calculating counts:", error);
    return { topics: 0, videos: 0, pdf: 0, tests: 0 };
  }
}

// ===== FAST SUBJECTS LIST (for dropdowns — canonical subjects table, no count calculation) =====
router.get(
  "/subjects-list",
  asyncHandler(async (req, res) => {
    const hasPagination =
      req.query.limit !== undefined || req.query.offset !== undefined;
    if (!hasPagination) {
      const subjects = await dbHelpers.find("subjects", {
        isActive: true,
      });
      subjects.sort((a, b) =>
        (a.name || a.title || "").localeCompare(b.name || b.title || ""),
      );
      return res.json({ success: true, data: subjects });
    }
    const { limit, offset } = parsePagination(req.query);
    const subjects = await dbHelpers.find(
      "subjects",
      { isActive: true },
      limit,
      offset,
    );
    res.json({ success: true, ...paginateResponse(subjects, limit, offset) });
  }),
);

router.get(
  "/study-materials",
  asyncHandler(async (req, res) => {
    const query = buildAdminActiveQuery(req.query);
    if (req.query.studyMaterialId) query.id = req.query.studyMaterialId;
    if (req.query.subjectId) query.subjectId = req.query.subjectId;
    if (req.query.chapterId) query.chapterId = req.query.chapterId;
    if (req.query.topicId) query.topicId = req.query.topicId;

    const rawMaterials = await dbHelpers.find("studyMaterials", query);
    const materials = (rawMaterials || []).filter(
      (m) => !m.isDeleted && !m.is_deleted,
    );
    const countsById = await fetchGroupedStudyMaterialCounts(
      materials.map((m) => m._id || m.id),
      { combined: true },
    );

    const materialsWithCounts = materials.map((material) => {
      const mid = Number(material._id || material.id);
      const counts = countsById.get(mid) || {
        topics: 0,
        videos: 0,
        pdf: 0,
        tests: 0,
      };
      return {
        ...formatStudyMaterialRow(material),
        topics: counts.topics,
        videos: counts.videos,
        pdf: counts.pdf,
        tests: counts.tests,
      };
    });

    res.json({ success: true, data: materialsWithCounts });
  }),
);

router.post(
  "/study-materials",
  asyncHandler(async (req, res) => {
    const {
      title,
      name,
      slug,
      description,
      icon,
      color,
      bg,
      order,
      display_order,
      displayOrder,
      isActive,
      is_active,
      isPro,
      is_pro,
      content,
      htmlContent,
      html_content,
      type,
      url,
      thumbnailUrl,
      thumbnail_url,
      author,
      readTime,
      read_time,
      chapterId,
      chapter_id,
      topicId,
      topic_id,
      subjectId,
      subject_id,
      metadata,
    } = req.body;
    const materialTitle = (title || name || "").trim();
    if (!materialTitle) {
      return res
        .status(400)
        .json({ success: false, message: "Title or name is required" });
    }
    const materialSlug = (
      slug ||
      materialTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "")
    ).trim();

    const resolvedContent = content ?? htmlContent ?? html_content ?? undefined;
    const resolvedHtml = htmlContent ?? html_content ?? undefined;
    const baseMeta =
      metadata && typeof metadata === "object" && !Array.isArray(metadata)
        ? { ...metadata }
        : {};
    if (resolvedContent !== undefined) baseMeta.content = resolvedContent;
    if (resolvedHtml !== undefined) baseMeta.htmlContent = resolvedHtml;
    if (author !== undefined) baseMeta.author = author;
    if (readTime !== undefined || read_time !== undefined) {
      baseMeta.readTime = Number(readTime ?? read_time) || 0;
    }

    const payload = {
      title: materialTitle,
      slug: materialSlug,
      description:
        description !== undefined
          ? description || null
          : resolvedContent
            ? String(resolvedContent).slice(0, 500)
            : null,
      icon: icon || null,
      color: color || null,
      bg: bg || null,
      chapter_id: (chapterId ?? chapter_id) || null,
      topic_id: (topicId ?? topic_id) || null,
      subject_id: (subjectId ?? subject_id) || null,
      order: Number(order ?? displayOrder ?? display_order ?? 0),
      display_order: Number(order ?? displayOrder ?? display_order ?? 0),
      is_active: isActive ?? is_active ?? true,
      is_pro: Boolean(isPro ?? is_pro ?? false),
      created_at: new Date().toISOString(),
    };
    if (type !== undefined) payload.type = type;
    if (url !== undefined) payload.url = url || null;
    if (thumbnailUrl !== undefined || thumbnail_url !== undefined) {
      payload.thumbnail_url = thumbnailUrl ?? thumbnail_url ?? null;
    }
    if (Object.keys(baseMeta).length > 0) {
      payload.metadata = baseMeta;
    }

    const newMaterial = await dbHelpers.insertOne("studyMaterials", payload);
    await invalidateStudyCaches();
    res.status(201).json({
      success: true,
      data: formatStudyMaterialRow(newMaterial),
    });
  }),
);

router.put(
  "/study-materials/:id",
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const restData = {};
    if (b.title !== undefined || b.name !== undefined) {
      restData.title = String(b.title ?? b.name).trim();
    }
    if (b.slug !== undefined) restData.slug = String(b.slug).trim();
    if (b.description !== undefined) restData.description = b.description;
    if (b.icon !== undefined) restData.icon = b.icon || null;
    if (b.color !== undefined) restData.color = b.color || null;
    if (b.bg !== undefined) restData.bg = b.bg || null;
    if (b.type !== undefined) restData.type = b.type;
    if (b.url !== undefined) restData.url = b.url || null;
    if (b.thumbnailUrl !== undefined || b.thumbnail_url !== undefined) {
      restData.thumbnail_url = (b.thumbnailUrl ?? b.thumbnail_url) || null;
    }
    if (b.chapterId !== undefined || b.chapter_id !== undefined) {
      const val = b.chapterId ?? b.chapter_id;
      restData.chapter_id = val === "" ? null : val;
    }
    if (b.topicId !== undefined || b.topic_id !== undefined) {
      const val = b.topicId ?? b.topic_id;
      restData.topic_id = val === "" ? null : val;
    }
    if (b.subjectId !== undefined || b.subject_id !== undefined) {
      const val = b.subjectId ?? b.subject_id;
      restData.subject_id = val === "" ? null : val;
    }
    if (b.isActive !== undefined || b.is_active !== undefined) {
      restData.is_active = Boolean(b.isActive ?? b.is_active);
    }
    if (b.isPro !== undefined || b.is_pro !== undefined) {
      restData.is_pro = Boolean(b.isPro ?? b.is_pro);
    }
    if (
      b.order !== undefined ||
      b.displayOrder !== undefined ||
      b.display_order !== undefined
    ) {
      const ord = Number(b.order ?? b.displayOrder ?? b.display_order) || 0;
      restData.order = ord;
      restData.display_order = ord;
    }
    restData.updated_at = new Date().toISOString();

    let updated = null;
    const material = await dbHelpers.findById("studyMaterials", req.params.id);

    const hasNoteMeta =
      b.content !== undefined ||
      b.htmlContent !== undefined ||
      b.html_content !== undefined ||
      b.author !== undefined ||
      b.readTime !== undefined ||
      b.read_time !== undefined ||
      (b.metadata && typeof b.metadata === "object");
    if (hasNoteMeta) {
      const existingMeta =
        material?.metadata &&
        typeof material.metadata === "object" &&
        !Array.isArray(material.metadata)
          ? material.metadata
          : {};
      const bodyMeta =
        b.metadata &&
        typeof b.metadata === "object" &&
        !Array.isArray(b.metadata)
          ? b.metadata
          : {};
      const nextMeta = { ...existingMeta, ...bodyMeta };
      if (b.content !== undefined) nextMeta.content = b.content;
      if (b.htmlContent !== undefined || b.html_content !== undefined) {
        nextMeta.htmlContent = b.htmlContent ?? b.html_content;
      }
      if (b.author !== undefined) nextMeta.author = b.author;
      if (b.readTime !== undefined || b.read_time !== undefined) {
        nextMeta.readTime = Number(b.readTime ?? b.read_time) || 0;
      }
      restData.metadata = nextMeta;
    }

    if (material && restData.order !== undefined) {
      const newOrder = Number(restData.order);
      const oldOrder = material.order ?? 0;

      if (newOrder !== oldOrder) {
        const allMaterials = await dbHelpers.find("studyMaterials", {
          isActive: true,
        });
        // Moving up shifts the rows in (oldOrder, newOrder] down by one;
        // moving down shifts the rows in [newOrder, oldOrder) up by one.
        const direction = newOrder > oldOrder ? -1 : 1;
        const shifts = allMaterials
          .filter((m) => {
            if (m.id === material.id) return false;
            const currentOrder = m.order ?? 0;
            return newOrder > oldOrder
              ? currentOrder > oldOrder && currentOrder <= newOrder
              : currentOrder >= newOrder && currentOrder < oldOrder;
          })
          .map((m) => ({ id: m.id, order: (m.order ?? 0) + direction }));
        // Rows are independent: issue the shifts together instead of awaiting
        // them one at a time. The pg pool bounds actual concurrency.
        await Promise.all(
          shifts.map(({ id, order }) =>
            dbHelpers.updateById("studyMaterials", id, { order }),
          ),
        );
        updated = await dbHelpers.updateById(
          "studyMaterials",
          material.id,
          restData,
        );
      } else {
        updated = await dbHelpers.updateById(
          "studyMaterials",
          req.params.id,
          restData,
        );
      }
    } else {
      updated = await dbHelpers.updateById(
        "studyMaterials",
        req.params.id,
        restData,
      );
    }

    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Material not found" });
    }

    await invalidateStudyCaches();
    const counts = await calculateStudyMaterialCounts(req.params.id);
    res.json({
      success: true,
      data: { ...formatStudyMaterialRow(updated), ...counts },
    });
  }),
);

router.delete(
  "/study-materials/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "studyMaterials",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Material not found" });
    }
    await invalidateStudyCaches();
    res.json({ success: true, message: "Material moved to trash" });
  }),
);

router.put(
  "/study-materials/:id/restore",
  asyncHandler(async (req, res) => {
    const restored = await dbHelpers.restoreFromTrash(req.params.id);
    if (!restored) {
      return res
        .status(404)
        .json({ success: false, message: "Material not found in trash" });
    }
    await invalidateStudyCaches();
    res.json({
      success: true,
      message: "Material restored successfully",
      data: formatStudyMaterialRow(restored),
    });
  }),
);

router.get(
  "/study-materials/:id",
  asyncHandler(async (req, res) => {
    const material = await dbHelpers.findById("studyMaterials", req.params.id);
    if (!material) {
      return res
        .status(404)
        .json({ success: false, message: "Material not found" });
    }

    const counts = await calculateStudyMaterialCounts(req.params.id);
    res.json({
      success: true,
      data: { ...formatStudyMaterialRow(material), ...counts },
    });
  }),
);

// ===== CHAPTERS MANAGEMENT =====
// ===== TOPICS LOOKUP (for Content Manager dropdowns) =====
// ===== SUBJECT VIDEOS MANAGEMENT =====
router.get(
  "/subject-videos",
  asyncHandler(async (req, res) => {
    const { studyMaterialId, subjectId, chapterId, topicId } = req.query;
    const query = buildAdminActiveQuery(req.query);
    if (studyMaterialId) {
      query.studyMaterialId = studyMaterialId;
    } else if (subjectId) {
      const materialIds = await resolveMaterialIdsForSubject(subjectId);
      if (materialIds && materialIds.length === 0) {
        return res.json({ success: true, data: [] });
      }
      if (materialIds && materialIds.length > 0) {
        query.studyMaterialId = { $in: materialIds };
      }
    }
    if (chapterId) query.chapterId = chapterId;
    if (topicId) query.topicId = topicId;

    const rawVideos = await dbHelpers.find("subjectVideos", query);
    const videos = (rawVideos || []).filter(
      (v) => !v.isDeleted && !v.is_deleted,
    );
    videos.sort(
      (a, b) =>
        (a.displayOrder ?? a.orderIndex ?? 0) -
        (b.displayOrder ?? b.orderIndex ?? 0),
    );
    res.json({ success: true, data: videos });
  }),
);

router.post(
  "/subject-videos",
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const studyMaterialId = body.studyMaterialId || body.study_material_id;
    const chapterId = body.chapterId || body.chapter_id || null;
    const topicId = body.topicId || body.topic_id || null;
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const slug = (
      body.slug ||
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "")
    ).trim();
    const videoUrl = body.videoUrl || body.video_url;

    if (!studyMaterialId || !title || !slug || !videoUrl) {
      return res.status(400).json({
        success: false,
        message: "studyMaterialId, title, slug, and videoUrl are required",
      });
    }

    const orderVal = Number(
      body.displayOrder ??
        body.display_order ??
        body.orderIndex ??
        body.order_index ??
        body.order ??
        0,
    );
    const newVideo = await dbHelpers.insertOne("subjectVideos", {
      studyMaterialId,
      chapterId: chapterId || null,
      topicId: topicId || null,
      title,
      slug,
      description: body.description || "",
      videoUrl,
      thumbnail: body.thumbnail || body.thumbnail_url || "",
      duration: Number(body.duration) || 0,
      displayOrder: Number.isFinite(orderVal) ? orderVal : 0,
      orderIndex: Number.isFinite(orderVal) ? orderVal : 0,
      isPro: Boolean(body.isPro ?? body.is_pro ?? false),
      isActive:
        body.isActive !== undefined
          ? Boolean(body.isActive)
          : body.is_active !== undefined
            ? Boolean(body.is_active)
            : true,
      // FortSpy encrypted stream (migration 141). fortspyKey is write-only:
      // it is stored for server-side token issuance and never returned by
      // public endpoints.
      fortspyId: body.fortspyId || body.fortspy_id || null,
      fortspyKey: body.fortspyKey || body.fortspy_key || null,
      isEncrypted: body.isEncrypted ?? body.is_encrypted ?? false,
      encryptionType:
        body.encryptionType || body.encryption_type || "AES-256-CTR",
    });

    await syncStudyMaterialCounts(studyMaterialId);
    await invalidateStudyCaches();

    res.status(201).json({ success: true, data: newVideo });
  }),
);

router.put(
  "/subject-videos/:id",
  asyncHandler(async (req, res) => {
    const existing =
      typeof dbHelpers.findById === "function"
        ? await dbHelpers.findById("subjectVideos", req.params.id)
        : null;
    const b = req.body || {};
    const updateData = { updatedAt: new Date().toISOString() };
    if (b.studyMaterialId !== undefined || b.study_material_id !== undefined) {
      const val = b.studyMaterialId ?? b.study_material_id;
      updateData.studyMaterialId = val === "" ? null : val;
    }
    if (b.chapterId !== undefined || b.chapter_id !== undefined) {
      const val = b.chapterId ?? b.chapter_id;
      updateData.chapterId = val === "" ? null : val;
    }
    if (b.topicId !== undefined || b.topic_id !== undefined) {
      const val = b.topicId ?? b.topic_id;
      updateData.topicId = val === "" ? null : val;
    }
    if (b.title !== undefined) updateData.title = b.title;
    if (b.slug !== undefined) updateData.slug = b.slug;
    if (b.description !== undefined) updateData.description = b.description;
    if (b.videoUrl !== undefined || b.video_url !== undefined) {
      updateData.videoUrl = b.videoUrl ?? b.video_url;
    }
    if (b.thumbnail !== undefined || b.thumbnail_url !== undefined) {
      updateData.thumbnail = b.thumbnail ?? b.thumbnail_url;
    }
    if (b.duration !== undefined) {
      updateData.duration = Number(b.duration) || 0;
    }
    if (b.isPro !== undefined || b.is_pro !== undefined) {
      updateData.isPro = Boolean(b.isPro ?? b.is_pro);
    }
    if (b.isActive !== undefined || b.is_active !== undefined) {
      updateData.isActive = Boolean(b.isActive ?? b.is_active);
    }
    if (
      b.displayOrder !== undefined ||
      b.display_order !== undefined ||
      b.orderIndex !== undefined ||
      b.order_index !== undefined ||
      b.order !== undefined
    ) {
      const ord =
        Number(
          b.displayOrder ??
            b.display_order ??
            b.orderIndex ??
            b.order_index ??
            b.order,
        ) || 0;
      updateData.displayOrder = ord;
      updateData.orderIndex = ord;
    }
    if (b.fortspyId !== undefined || b.fortspy_id !== undefined) {
      updateData.fortspyId = (b.fortspyId ?? b.fortspy_id) || null;
    }
    if (b.fortspyKey !== undefined || b.fortspy_key !== undefined) {
      updateData.fortspyKey = (b.fortspyKey ?? b.fortspy_key) || null;
    }
    if (b.isEncrypted !== undefined || b.is_encrypted !== undefined) {
      updateData.isEncrypted = Boolean(b.isEncrypted ?? b.is_encrypted);
    }
    if (b.encryptionType !== undefined || b.encryption_type !== undefined) {
      updateData.encryptionType = b.encryptionType ?? b.encryption_type;
    }

    const updated = await dbHelpers.updateById(
      "subjectVideos",
      req.params.id,
      updateData,
    );
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Video not found" });
    }

    const oldMid = existing?.studyMaterialId ?? existing?.study_material_id;
    const newMid = updated.studyMaterialId ?? updated.study_material_id;
    await syncStudyMaterialCounts(newMid);
    if (oldMid && String(oldMid) !== String(newMid ?? "")) {
      await syncStudyMaterialCounts(oldMid);
    }
    await invalidateStudyCaches();

    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/subject-videos/:id",
  asyncHandler(async (req, res) => {
    const video = await dbHelpers.findById("subjectVideos", req.params.id);
    if (!video) {
      return res
        .status(404)
        .json({ success: false, message: "Video not found" });
    }

    const deleted = await dbHelpers.softDelete(
      "subjectVideos",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Video not found" });
    }

    await syncStudyMaterialCounts(
      video.studyMaterialId ?? video.study_material_id,
    );
    await invalidateStudyCaches();

    res.json({ success: true, message: "Video moved to trash" });
  }),
);

router.put(
  "/subject-videos/:id/reorder",
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const rawOrder =
      b.displayOrder ??
      b.display_order ??
      b.sortOrder ??
      b.sort_order ??
      b.orderIndex ??
      b.order_index ??
      b.order;
    const targetOrder = Number.isFinite(Number(rawOrder))
      ? Number(rawOrder)
      : 0;
    const updated = await dbHelpers.updateById("subjectVideos", req.params.id, {
      displayOrder: targetOrder,
      orderIndex: targetOrder,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Video not found" });
    }
    await invalidateStudyCaches();
    res.json({ success: true, data: updated });
  }),
);

// ===== SUBJECT PDFS MANAGEMENT =====
router.get(
  "/subject-pdfs",
  asyncHandler(async (req, res) => {
    const { studyMaterialId, subjectId, chapterId, topicId } = req.query;
    const query = buildAdminActiveQuery(req.query);
    if (studyMaterialId) {
      query.studyMaterialId = studyMaterialId;
    } else if (subjectId) {
      const materialIds = await resolveMaterialIdsForSubject(subjectId);
      if (materialIds && materialIds.length === 0) {
        return res.json({ success: true, data: [] });
      }
      if (materialIds && materialIds.length > 0) {
        query.studyMaterialId = { $in: materialIds };
      }
    }
    if (chapterId) query.chapterId = chapterId;
    if (topicId) query.topicId = topicId;

    const rawPdfs = await dbHelpers.find("subjectPdfs", query);
    const pdfs = (rawPdfs || []).filter((p) => !p.isDeleted && !p.is_deleted);
    pdfs.sort(
      (a, b) =>
        (a.displayOrder ?? a.orderIndex ?? 0) -
        (b.displayOrder ?? b.orderIndex ?? 0),
    );
    res.json({ success: true, data: pdfs });
  }),
);

router.post(
  "/subject-pdfs",
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const studyMaterialId = body.studyMaterialId || body.study_material_id;
    const chapterId = body.chapterId || body.chapter_id || null;
    const topicId = body.topicId || body.topic_id || null;
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const slug = (
      body.slug ||
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "")
    ).trim();
    const pdfUrl = normalizeStudyPdfUrl(body.pdfUrl || body.pdf_url);

    if (!studyMaterialId || !title || !slug || !pdfUrl) {
      return res.status(400).json({
        success: false,
        message: "studyMaterialId, title, slug, and pdfUrl are required",
      });
    }

    const orderVal = Number(
      body.displayOrder ??
        body.display_order ??
        body.orderIndex ??
        body.order_index ??
        body.order ??
        0,
    );
    const newPdf = await dbHelpers.insertOne("subjectPdfs", {
      studyMaterialId,
      chapterId: chapterId || null,
      topicId: topicId || null,
      title,
      slug,
      description: body.description || "",
      pdfUrl,
      fileSize: Number(body.fileSize ?? body.file_size ?? 0) || 0,
      pages: Number(body.pages) || 0,
      displayOrder: Number.isFinite(orderVal) ? orderVal : 0,
      orderIndex: Number.isFinite(orderVal) ? orderVal : 0,
      isPro: Boolean(body.isPro ?? body.is_pro ?? false),
      isActive:
        body.isActive !== undefined
          ? Boolean(body.isActive)
          : body.is_active !== undefined
            ? Boolean(body.is_active)
            : true,
    });

    await syncStudyMaterialCounts(studyMaterialId);
    await invalidateStudyCaches();

    res.status(201).json({ success: true, data: newPdf });
  }),
);

router.put(
  "/subject-pdfs/:id",
  asyncHandler(async (req, res) => {
    const existing =
      typeof dbHelpers.findById === "function"
        ? await dbHelpers.findById("subjectPdfs", req.params.id)
        : null;
    const b = req.body || {};
    const updateData = { updatedAt: new Date().toISOString() };
    if (b.studyMaterialId !== undefined || b.study_material_id !== undefined) {
      const val = b.studyMaterialId ?? b.study_material_id;
      updateData.studyMaterialId = val === "" ? null : val;
    }
    if (b.chapterId !== undefined || b.chapter_id !== undefined) {
      const val = b.chapterId ?? b.chapter_id;
      updateData.chapterId = val === "" ? null : val;
    }
    if (b.topicId !== undefined || b.topic_id !== undefined) {
      const val = b.topicId ?? b.topic_id;
      updateData.topicId = val === "" ? null : val;
    }
    if (b.title !== undefined) updateData.title = b.title;
    if (b.slug !== undefined) updateData.slug = b.slug;
    if (b.description !== undefined) updateData.description = b.description;
    if (b.pdfUrl !== undefined || b.pdf_url !== undefined) {
      const originalUrl = b.pdfUrl ?? b.pdf_url;
      const pdfUrl = normalizeStudyPdfUrl(originalUrl);
      if (originalUrl && !pdfUrl) {
        return res.status(400).json({
          success: false,
          message: "Invalid local PDF URL",
        });
      }
      updateData.pdfUrl = pdfUrl;
    }
    if (b.fileSize !== undefined || b.file_size !== undefined) {
      updateData.fileSize = Number(b.fileSize ?? b.file_size ?? 0) || 0;
    }
    if (b.pages !== undefined) {
      updateData.pages = Number(b.pages) || 0;
    }
    if (b.isPro !== undefined || b.is_pro !== undefined) {
      updateData.isPro = Boolean(b.isPro ?? b.is_pro);
    }
    if (b.isActive !== undefined || b.is_active !== undefined) {
      updateData.isActive = Boolean(b.isActive ?? b.is_active);
    }
    if (
      b.displayOrder !== undefined ||
      b.display_order !== undefined ||
      b.orderIndex !== undefined ||
      b.order_index !== undefined ||
      b.order !== undefined
    ) {
      const ord =
        Number(
          b.displayOrder ??
            b.display_order ??
            b.orderIndex ??
            b.order_index ??
            b.order,
        ) || 0;
      updateData.displayOrder = ord;
      updateData.orderIndex = ord;
    }

    const updated = await dbHelpers.updateById(
      "subjectPdfs",
      req.params.id,
      updateData,
    );
    if (!updated) {
      return res.status(404).json({ success: false, message: "PDF not found" });
    }

    const oldMid = existing?.studyMaterialId ?? existing?.study_material_id;
    const newMid = updated.studyMaterialId ?? updated.study_material_id;
    await syncStudyMaterialCounts(newMid);
    if (oldMid && String(oldMid) !== String(newMid ?? "")) {
      await syncStudyMaterialCounts(oldMid);
    }
    await invalidateStudyCaches();

    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/subject-pdfs/:id",
  asyncHandler(async (req, res) => {
    const pdf = await dbHelpers.findById("subjectPdfs", req.params.id);
    if (!pdf) {
      return res.status(404).json({ success: false, message: "PDF not found" });
    }

    const deleted = await dbHelpers.softDelete(
      "subjectPdfs",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res.status(404).json({ success: false, message: "PDF not found" });
    }

    await syncStudyMaterialCounts(pdf.studyMaterialId ?? pdf.study_material_id);
    await invalidateStudyCaches();

    res.json({ success: true, message: "PDF moved to trash" });
  }),
);

router.put(
  "/subject-pdfs/:id/reorder",
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const rawOrder =
      b.displayOrder ??
      b.display_order ??
      b.sortOrder ??
      b.sort_order ??
      b.orderIndex ??
      b.order_index ??
      b.order;
    const targetOrder = Number.isFinite(Number(rawOrder))
      ? Number(rawOrder)
      : 0;
    const updated = await dbHelpers.updateById("subjectPdfs", req.params.id, {
      displayOrder: targetOrder,
      orderIndex: targetOrder,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res.status(404).json({ success: false, message: "PDF not found" });
    }
    await invalidateStudyCaches();
    res.json({ success: true, data: updated });
  }),
);

// ===== TOPIC TESTS MANAGEMENT =====
router.get(
  "/topic-tests",
  asyncHandler(async (req, res) => {
    const { studyMaterialId, subjectId, chapterId, topicId } = req.query;
    const query = buildAdminActiveQuery(req.query);
    if (studyMaterialId) {
      query.studyMaterialId = studyMaterialId;
    } else if (subjectId) {
      const materialIds = await resolveMaterialIdsForSubject(subjectId);
      if (materialIds && materialIds.length === 0) {
        return res.json({ success: true, data: [] });
      }
      if (materialIds && materialIds.length > 0) {
        query.studyMaterialId = { $in: materialIds };
      }
    }
    if (chapterId) query.chapterId = chapterId;
    if (topicId) query.topicId = topicId;

    const rawTopicTests = await dbHelpers.find("topicTests", query);
    const topicTests = (rawTopicTests || []).filter(
      (tt) => !tt.isDeleted && !tt.is_deleted,
    );
    topicTests.sort(
      (a, b) =>
        (a.displayOrder ?? a.orderIndex ?? 0) -
        (b.displayOrder ?? b.orderIndex ?? 0),
    );

    const testIds = [];
    const quizIds = [];
    for (const tt of topicTests) {
      const tid = Number(tt.testId ?? tt.test_id);
      if (!Number.isInteger(tid) || tid <= 0) continue;
      const tType = String(tt.testType ?? tt.test_type ?? "").toLowerCase();
      if (tType === "quiz") {
        if (!quizIds.includes(tid)) quizIds.push(tid);
      } else {
        if (!testIds.includes(tid)) testIds.push(tid);
      }
    }

    const testTitleMap = new Map();
    const quizTitleMap = new Map();
    if (dbHelpers.pool?.query) {
      await Promise.all([
        testIds.length > 0
          ? dbHelpers.pool
              .query("SELECT id, title FROM tests WHERE id = ANY($1::int[])", [
                testIds,
              ])
              .then((tRes) => {
                for (const r of tRes?.rows || []) {
                  testTitleMap.set(Number(r.id), r.title);
                }
              })
              .catch(() => {})
          : Promise.resolve(),
        quizIds.length > 0
          ? dbHelpers.pool
              .query(
                "SELECT id, title FROM quizzes WHERE id = ANY($1::int[])",
                [quizIds],
              )
              .then((qRes) => {
                for (const r of qRes?.rows || []) {
                  quizTitleMap.set(Number(r.id), r.title);
                }
              })
              .catch(() => {})
          : Promise.resolve(),
      ]);
    }

    const enriched = topicTests.map((tt) => {
      const tid = Number(tt.testId ?? tt.test_id);
      const tType = String(tt.testType ?? tt.test_type ?? "").toLowerCase();
      const linkedTitle =
        tType === "quiz" ? quizTitleMap.get(tid) : testTitleMap.get(tid);
      return {
        ...tt,
        title: tt.title || linkedTitle || undefined,
      };
    });

    res.json({ success: true, data: enriched });
  }),
);

router.post(
  "/topic-tests",
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const studyMaterialId = body.studyMaterialId || body.study_material_id;
    const testId = body.testId || body.test_id;

    if (!studyMaterialId || !testId) {
      return res.status(400).json({
        success: false,
        message: "studyMaterialId and testId are required",
      });
    }

    const orderVal = Number(
      body.displayOrder ??
        body.display_order ??
        body.orderIndex ??
        body.order_index ??
        body.order ??
        0,
    );
    const payload = {
      studyMaterialId,
      chapterId: body.chapterId || body.chapter_id || null,
      topicId: body.topicId || body.topic_id || null,
      testId,
      testType: body.testType || body.test_type || "practice",
      displayOrder: Number.isFinite(orderVal) ? orderVal : 0,
      orderIndex: Number.isFinite(orderVal) ? orderVal : 0,
      isActive:
        body.isActive !== undefined
          ? Boolean(body.isActive)
          : body.is_active !== undefined
            ? Boolean(body.is_active)
            : true,
    };
    if (body.title !== undefined) payload.title = body.title;
    if (body.description !== undefined) payload.description = body.description;

    const newTopicTest = await dbHelpers.insertOne("topicTests", payload);

    await syncStudyMaterialCounts(studyMaterialId);
    await invalidateStudyCaches();

    res.status(201).json({ success: true, data: newTopicTest });
  }),
);

router.put(
  "/topic-tests/:id",
  asyncHandler(async (req, res) => {
    const existing =
      typeof dbHelpers.findById === "function"
        ? await dbHelpers.findById("topicTests", req.params.id)
        : null;
    const b = req.body || {};
    const updateData = { updatedAt: new Date().toISOString() };
    if (b.studyMaterialId !== undefined || b.study_material_id !== undefined) {
      const val = b.studyMaterialId ?? b.study_material_id;
      updateData.studyMaterialId = val === "" ? null : val;
    }
    if (b.chapterId !== undefined || b.chapter_id !== undefined) {
      const val = b.chapterId ?? b.chapter_id;
      updateData.chapterId = val === "" ? null : val;
    }
    if (b.topicId !== undefined || b.topic_id !== undefined) {
      const val = b.topicId ?? b.topic_id;
      updateData.topicId = val === "" ? null : val;
    }
    if (b.testId !== undefined || b.test_id !== undefined) {
      const val = b.testId ?? b.test_id;
      updateData.testId = val === "" ? null : val;
    }
    if (b.testType !== undefined || b.test_type !== undefined) {
      updateData.testType = b.testType ?? b.test_type;
    }
    if (b.title !== undefined) updateData.title = b.title;
    if (b.description !== undefined) updateData.description = b.description;
    if (b.isActive !== undefined || b.is_active !== undefined) {
      updateData.isActive = Boolean(b.isActive ?? b.is_active);
    }
    if (
      b.displayOrder !== undefined ||
      b.display_order !== undefined ||
      b.orderIndex !== undefined ||
      b.order_index !== undefined ||
      b.order !== undefined
    ) {
      const ord =
        Number(
          b.displayOrder ??
            b.display_order ??
            b.orderIndex ??
            b.order_index ??
            b.order,
        ) || 0;
      updateData.displayOrder = ord;
      updateData.orderIndex = ord;
    }
    if (b.sortOrder !== undefined || b.sort_order !== undefined) {
      updateData.sortOrder = Number(b.sortOrder ?? b.sort_order) || 0;
    }

    const updated = await dbHelpers.updateById(
      "topicTests",
      req.params.id,
      updateData,
    );
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Topic test not found" });
    }

    const oldMid = existing?.studyMaterialId ?? existing?.study_material_id;
    const newMid = updated.studyMaterialId ?? updated.study_material_id;
    await syncStudyMaterialCounts(newMid);
    if (oldMid && String(oldMid) !== String(newMid ?? "")) {
      await syncStudyMaterialCounts(oldMid);
    }
    await invalidateStudyCaches();

    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/topic-tests/:id",
  asyncHandler(async (req, res) => {
    const topicTest = await dbHelpers.findById("topicTests", req.params.id);
    if (!topicTest) {
      return res
        .status(404)
        .json({ success: false, message: "Topic test not found" });
    }

    const deleted = await dbHelpers.softDelete(
      "topicTests",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Topic test not found" });
    }

    await syncStudyMaterialCounts(
      topicTest.studyMaterialId ?? topicTest.study_material_id,
    );
    await invalidateStudyCaches();

    res.json({ success: true, message: "Topic test moved to trash" });
  }),
);

router.put(
  "/topic-tests/:id/reorder",
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const rawOrder =
      b.displayOrder ??
      b.display_order ??
      b.sortOrder ??
      b.sort_order ??
      b.orderIndex ??
      b.order_index ??
      b.order;
    const targetOrder = Number.isFinite(Number(rawOrder))
      ? Number(rawOrder)
      : 0;
    const updated = await dbHelpers.updateById("topicTests", req.params.id, {
      displayOrder: targetOrder,
      orderIndex: targetOrder,
      sortOrder: targetOrder,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Topic test not found" });
    }
    await invalidateStudyCaches();
    res.json({ success: true, data: updated });
  }),
);

export default router;
