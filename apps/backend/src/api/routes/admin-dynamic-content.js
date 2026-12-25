import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import logger from "../../infrastructure/logger/logger.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { clearCache } from "../../infrastructure/cache/cacheService.js";
import {
  invalidateStudyCaches,
  invalidatePracticeCaches,
  invalidateCurriculumCaches,
} from "../../utils/cache.js";

const router = express.Router();

router.use(protect);
router.use(admin);

async function invalidateAllCurriculumRelatedCaches() {
  await Promise.allSettled([
    clearCache("curriculum"),
    invalidateStudyCaches(),
    invalidatePracticeCaches(),
    invalidateCurriculumCaches(),
    invalidateResponseCache("public-search-v2"),
  ]).catch(() => {});
}

// FIELD-WHITELIST: Prevent mass-assignment / prototype pollution
// NOTE: `orderIndex` is accepted as an alias for `order` because the GET
// endpoint returns `order_index as "orderIndex"` and the frontend sends
// `orderIndex` back on reorder. Without this alias, the field is silently
// stripped and reordering silently fails.
const ALLOWED_FIELDS = {
  studyMaterials: [
    "title",
    "description",
    "icon",
    "slug",
    "isActive",
    "is_active",
    "order",
    "orderIndex",
    "displayOrder",
    "display_order",
    "name",
    "nameHi",
    "descriptionHi",
    "color",
    "examCategory",
    "subjectId",
    "subject_id",
  ],
  subjects: [
    "name",
    "slug",
    "icon",
    "color",
    "description",
    "parentId",
    "parent_id",
    "subjectGroup",
    "subject_group",
    "isActive",
    "is_active",
    "order",
    "orderIndex",
    "sortOrder",
    "sort_order",
  ],
  subjectParts: [
    "name",
    "slug",
    "description",
    "icon",
    "subjectId",
    "subject_id",
    "studyMaterialId",
    "study_material_id",
    "order",
    "orderIndex",
    "displayOrder",
    "display_order",
    "sortOrder",
    "sort_order",
    "isActive",
    "is_active",
  ],
  units: [
    "name",
    "slug",
    "subject",
    "subjectId",
    "subject_id",
    "partId",
    "part_id",
    "description",
    "icon",
    "order",
    "orderIndex",
    "order_index",
    "sortOrder",
    "sort_order",
    "isActive",
    "is_active",
  ],
  chapters: [
    "title",
    "slug",
    "subject",
    "subjectId",
    "subject_id",
    "description",
    "icon",
    "studyMaterialId",
    "study_material_id",
    "unitId",
    "unit_id",
    "order",
    "orderIndex",
    "order_index",
    "sortOrder",
    "sort_order",
    "isActive",
    "is_active",
    "name",
    "nameHi",
    "descriptionHi",
  ],
  topics: [
    "name",
    "slug",
    "subject",
    "subjectId",
    "subject_id",
    "description",
    "icon",
    "chapterId",
    "chapter_id",
    "order",
    "orderIndex",
    "order_index",
    "sortOrder",
    "sort_order",
    "isActive",
    "is_active",
    "nameHi",
    "descriptionHi",
  ],
  subtopics: [
    "name",
    "slug",
    "subject",
    "description",
    "icon",
    "topicId",
    "topic_id",
    "parentTopic",
    "order",
    "orderIndex",
    "order_index",
    "sortOrder",
    "sort_order",
    "isActive",
    "is_active",
  ],
};

// Alias map: frontend field name → DB column name
const FIELD_ALIASES = {
  orderIndex: "order",
  sortOrder: "sort_order",
  parentTopic: "topic_id",
  partId: "part_id",
  subjectId: "subject_id",
  studyMaterialId: "study_material_id",
  unitId: "unit_id",
  chapterId: "chapter_id",
  topicId: "topic_id",
  parentId: "parent_id",
  subjectGroup: "subject_group",
  isActive: "is_active",
  displayOrder: "display_order",
  nameHi: "name_hi",
  descriptionHi: "description_hi",
  examCategory: "exam_category",
};

const FK_FIELDS = new Set([
  "subjectId",
  "subject_id",
  "studyMaterialId",
  "study_material_id",
  "partId",
  "part_id",
  "unitId",
  "unit_id",
  "chapterId",
  "chapter_id",
  "topicId",
  "topic_id",
  "parentTopic",
  "parentId",
  "parent_id",
]);

// Query-param filters honored by the generic GET handler
// (camelCase request param → DB column name)
const COLLECTION_FILTERS = {
  studyMaterials: { examCategory: "exam_category", subjectId: "subject_id" },
  subjects: { examCategory: "exam_category" },
  subjectParts: {
    subjectId: "subject_id",
    studyMaterialId: "study_material_id",
  },
  units: { subjectId: "subject_id", partId: "part_id" },
  chapters: {
    studyMaterialId: "study_material_id",
    unitId: "unit_id",
    subjectId: "subject_id",
  },
  topics: { chapterId: "chapter_id", subjectId: "subject_id" },
  subtopics: { topicId: "topic_id" },
};

// Stable ordering per collection (order column must exist on the live table)
const COLLECTION_ORDER = {
  studyMaterials: '"order" ASC, id ASC',
  subjects: '"order" ASC, id ASC',
  subjectParts: "display_order ASC, id ASC",
  units: "order_index ASC, id ASC",
  chapters: "order_index ASC, id ASC",
  topics: "order_index ASC, id ASC",
  subtopics: "order_index ASC, id ASC",
};

// Static allow-list for SQL identifier interpolation (2nd-order injection guard).
// Every ${cols}/${table}/${orderBy} value in this module is derived from these
// constants, never from request input: `collection` is checked against the CRUD
// route table, and `cols`/`orderBy` are chosen via the switch + maps below.
// If a new collection is ever added, it MUST be entered here (and in
// ALLOWED_FIELDS / COLLECTION_FILTERS / COLLECTION_ORDER) before any route can
// reference it — the unknown-collection 404 in the GET handler enforces this.
const KNOWN_COLLECTIONS = new Set([
  "studyMaterials",
  "subjects",
  "subjectParts",
  "units",
  "chapters",
  "topics",
  "subtopics",
]);

function sanitizeBody(body, allowedFields, collection) {
  const usesOrderIndex = ["units", "chapters", "topics", "subtopics"].includes(
    collection,
  );
  const usesDisplayOrder = collection === "subjectParts";
  const sanitized = {};
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      let val = body[field];
      if (FK_FIELDS.has(field) && val !== null) {
        if (
          val === "" ||
          (typeof val === "string" &&
            (val.startsWith("subj_") || val.startsWith("unit_")))
        ) {
          val = null;
        } else if (!isNaN(val)) {
          val = parseInt(val, 10);
        }
      }
      if (field === "isActive" || field === "is_active") {
        val = Boolean(val);
      }
      // Map aliased fields to their DB column name
      let dbField = field;
      if (
        field === "order" ||
        field === "orderIndex" ||
        field === "order_index" ||
        field === "displayOrder" ||
        field === "display_order" ||
        ((usesOrderIndex || usesDisplayOrder) &&
          (field === "sortOrder" || field === "sort_order"))
      ) {
        if (usesOrderIndex) dbField = "order_index";
        else if (usesDisplayOrder) dbField = "display_order";
        else if (field === "displayOrder" || field === "display_order")
          dbField = "display_order";
        else dbField = "order";
        val = Number.isFinite(Number(val)) ? parseInt(val, 10) : 0;
      } else if (FIELD_ALIASES[field]) {
        dbField = FIELD_ALIASES[field];
      }
      sanitized[dbField] = val;
    }
  }
  return sanitized;
}

async function queryScalarSafe(sql, params) {
  if (!pool?.query) return null;
  try {
    const res = await pool.query(sql, params);
    return res?.rows?.[0] || null;
  } catch {
    return null;
  }
}

async function resolveSubjectIdFromMaterial(studyMaterialId) {
  const mid = Number(studyMaterialId);
  if (!Number.isInteger(mid) || mid <= 0) return null;
  const sm = await queryScalarSafe(
    "SELECT id, subject_id, title FROM study_materials WHERE id = $1 LIMIT 1",
    [mid],
  );
  return sm;
}

async function resolveSubjectIdFromPart(partId) {
  const pid = Number(partId);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const part = await queryScalarSafe(
    "SELECT id, subject_id, study_material_id FROM subject_parts WHERE id = $1 LIMIT 1",
    [pid],
  );
  if (!part) return null;
  if (part.subject_id) return Number(part.subject_id);
  if (part.study_material_id) {
    const sm = await resolveSubjectIdFromMaterial(part.study_material_id);
    if (sm?.subject_id) return Number(sm.subject_id);
  }
  return null;
}

async function resolveSubjectIdFromUnit(unitId) {
  const uid = Number(unitId);
  if (!Number.isInteger(uid) || uid <= 0) return null;
  const hasPartId = await hasColumnSafe("subject_units", "part_id");
  const unit = await queryScalarSafe(
    hasPartId
      ? "SELECT id, subject_id, part_id FROM subject_units WHERE id = $1 LIMIT 1"
      : "SELECT id, subject_id FROM subject_units WHERE id = $1 LIMIT 1",
    [uid],
  );
  if (!unit) return null;
  if (unit.subject_id) return Number(unit.subject_id);
  if (unit.part_id) return resolveSubjectIdFromPart(unit.part_id);
  return null;
}

async function resolveTopicSubjectContext(chapterId, explicitSubjectId) {
  let subjectId =
    explicitSubjectId && Number.isInteger(Number(explicitSubjectId))
      ? Number(explicitSubjectId)
      : null;
  let fallbackTitle = null;

  if (!subjectId && chapterId && Number.isInteger(Number(chapterId))) {
    const ch = await queryScalarSafe(
      "SELECT id, subject_id, unit_id, study_material_id FROM subject_chapters WHERE id = $1 LIMIT 1",
      [Number(chapterId)],
    );
    if (ch) {
      if (ch.subject_id) {
        subjectId = Number(ch.subject_id);
      } else if (ch.unit_id) {
        subjectId = await resolveSubjectIdFromUnit(ch.unit_id);
      }
      if (!subjectId && ch.study_material_id) {
        const sm = await resolveSubjectIdFromMaterial(ch.study_material_id);
        if (sm?.subject_id) subjectId = Number(sm.subject_id);
        else if (sm?.title) fallbackTitle = sm.title;
      }
    }
  }

  let subjectName = null;
  if (subjectId) {
    const subj = await queryScalarSafe(
      "SELECT id, name FROM subjects WHERE id = $1 LIMIT 1",
      [subjectId],
    );
    if (subj?.name) subjectName = subj.name;
  }

  return {
    subjectId,
    subjectName: subjectName || fallbackTitle,
  };
}

async function enrichHierarchyWritePayload(
  collection,
  sanitized,
  rawBody,
  { isCreate = false } = {},
) {
  if (collection === "subjectParts") {
    if (sanitized.study_material_id && !sanitized.subject_id) {
      const sm = await resolveSubjectIdFromMaterial(
        sanitized.study_material_id,
      );
      if (sm?.subject_id) sanitized.subject_id = Number(sm.subject_id);
    } else if (
      sanitized.subject_id &&
      sanitized.study_material_id === undefined
    ) {
      const subj = await queryScalarSafe(
        "SELECT id FROM subjects WHERE id = $1 LIMIT 1",
        [Number(sanitized.subject_id)],
      );
      if (!subj) {
        const sm = await resolveSubjectIdFromMaterial(sanitized.subject_id);
        if (sm) {
          sanitized.study_material_id = Number(sm.id);
          sanitized.subject_id = sm.subject_id ? Number(sm.subject_id) : null;
        }
      }
    }
  } else if (collection === "units") {
    if (sanitized.part_id && !sanitized.subject_id) {
      const derived = await resolveSubjectIdFromPart(sanitized.part_id);
      if (derived) sanitized.subject_id = derived;
    }
  } else if (collection === "chapters") {
    if (!sanitized.subject_id && sanitized.unit_id) {
      const derived = await resolveSubjectIdFromUnit(sanitized.unit_id);
      if (derived) sanitized.subject_id = derived;
    }
    if (!sanitized.subject_id && sanitized.study_material_id) {
      const sm = await resolveSubjectIdFromMaterial(
        sanitized.study_material_id,
      );
      if (sm?.subject_id) sanitized.subject_id = Number(sm.subject_id);
    }
  } else if (collection === "topics") {
    const hasChapterOrSubject =
      sanitized.chapter_id !== undefined || sanitized.subject_id !== undefined;
    if (isCreate || hasChapterOrSubject) {
      const ctx = await resolveTopicSubjectContext(
        sanitized.chapter_id,
        sanitized.subject_id,
      );
      if (ctx.subjectId && !sanitized.subject_id) {
        sanitized.subject_id = ctx.subjectId;
      }
      if (!sanitized.subject) {
        if (ctx.subjectName) {
          sanitized.subject = ctx.subjectName;
        } else if (isCreate) {
          sanitized.subject = rawBody?.subject || "General";
        }
      }
    }
  }
  return sanitized;
}

// ==========================================
// Curriculum Hierarchy Admin CRUD Generate
// Canonical subtopic endpoint: /api/admin/subtopics (uses topicId; parentTopic accepted as alias)
// ==========================================
const curriculumCrudRoutes = [
  { path: "subjects", collection: "subjects" },
  { path: "subject-parts", collection: "subjectParts" },
  { path: "units", collection: "units" },
  { path: "chapters", collection: "chapters" },
  { path: "topics", collection: "topics" },
  { path: "subtopics", collection: "subtopics" },
];

const hasColumnSafe = async (table, col) => {
  if (typeof dbHelpers?.columnExists !== "function") return false;
  try {
    return await dbHelpers.columnExists(table, col);
  } catch {
    return false;
  }
};

curriculumCrudRoutes.forEach(({ path, collection }) => {
  router.get(`/${path}`, responseCache("curriculum", 60), async (req, res) => {
    try {
      // Defense in depth: collection comes from this module's static route
      // table, but if anyone ever parameterises the path we still refuse
      // unknown values before they can reach SQL interpolation.
      if (!KNOWN_COLLECTIONS.has(collection)) {
        return res
          .status(404)
          .json({ success: false, message: "Unknown collection" });
      }
      const table = dbHelpers.tableMap[collection] || collection;
      const hasPublicId = await hasColumnSafe(table, "public_id");
      const publicIdCols = hasPublicId
        ? ', public_id, public_id as "publicId"'
        : "";

      // Return consistent numeric `id` (and `_id` / `numericId`) alongside `public_id`
      // so integer FK comparisons (chapterId, topicId, unitId, subjectId) match reliably.
      let cols = 'slug, is_active as "isActive"';
      let subjectFilterSql = '"subject_id"';
      switch (collection) {
        case "studyMaterials":
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, title, description, icon, "order" as "orderIndex"`;
          break;
        case "subjects":
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, name as "title", icon, color, description, parent_id as "parentId", subject_group as "subjectGroup", sort_order as "sortOrder", "order" as "order", "order" as "orderIndex"`;
          break;
        case "subjectParts": {
          const hasStudyMaterialId = await hasColumnSafe(
            table,
            "study_material_id",
          );
          const hasDesc = await hasColumnSafe(table, "description");
          const hasIcon = await hasColumnSafe(table, "icon");
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, subject_id as "subjectId"${hasStudyMaterialId ? ', study_material_id as "studyMaterialId"' : ""}, display_order as "orderIndex", display_order as "displayOrder"${hasDesc ? ", description" : ""}${hasIcon ? ", icon" : ""}`;
          break;
        }
        case "units": {
          const hasPartId = await hasColumnSafe(table, "part_id");
          const hasDesc = await hasColumnSafe(table, "description");
          const hasIcon = await hasColumnSafe(table, "icon");
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, subject_id as "subjectId"${hasPartId ? ', part_id as "partId"' : ""}, order_index as "orderIndex", order_index as "sortOrder"${hasDesc ? ", description" : ""}${hasIcon ? ", icon" : ""}`;
          break;
        }
        case "chapters": {
          const hasMaterialSubject = await hasColumnSafe(
            "study_materials",
            "subject_id",
          );
          // The bridge is a real foreign relationship, never an equality of
          // sequence-generated IDs from two independent tables.
          const canonicalSubject = hasMaterialSubject
            ? `COALESCE(subject_id, (SELECT m.subject_id FROM study_materials m
                 WHERE m.id = subject_chapters.study_material_id AND NOT COALESCE(m.is_deleted, false)))`
            : "subject_id";
          subjectFilterSql = canonicalSubject;
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, title, description, icon, study_material_id as "studyMaterialId", unit_id as "unitId", ${canonicalSubject} as "subjectId", order_index as "orderIndex", order_index as "sortOrder"`;
          break;
        }
        case "topics":
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, subject, description, icon, chapter_id as "chapterId", subject_id as "subjectId", order_index as "orderIndex", order_index as "sortOrder"`;
          break;
        case "subtopics": {
          const hasDesc = await hasColumnSafe(table, "description");
          const hasIcon = await hasColumnSafe(table, "icon");
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, topic_id as "topicId", order_index as "orderIndex", order_index as "sortOrder"${hasDesc ? ", description" : ""}${hasIcon ? ", icon" : ""}`;
          break;
        }
      }

      const filterMap = COLLECTION_FILTERS[collection] || {};
      const conditions = ["(is_deleted = false OR is_deleted IS NULL)"];
      if (
        req.query.isActive === "true" ||
        req.query.includeInactive === "false"
      ) {
        conditions.push("is_active = true");
      } else if (req.query.isActive === "false") {
        conditions.push("is_active = false");
      }
      const params = [];
      for (const [paramKey, snakeCol] of Object.entries(filterMap)) {
        const raw =
          req.query[paramKey] ??
          (paramKey === "topicId" ? req.query.parentTopic : undefined);
        if (raw === undefined || raw === null || raw === "") continue;
        // Column may be absent on some schemas (e.g. exam_category) — degrade
        // to an unfiltered query instead of 500ing
        if (!(await hasColumnSafe(table, snakeCol))) continue;
        if (snakeCol.endsWith("_id")) {
          if (isNaN(raw)) continue;
          params.push(parseInt(raw, 10));
        } else {
          params.push(raw);
        }
        conditions.push(
          `${snakeCol === "subject_id" ? subjectFilterSql : `"${snakeCol}"`} = $${params.length}`,
        );
      }

      const orderBy = COLLECTION_ORDER[collection] || "id ASC";
      const sql = `SELECT ${cols} FROM ${table} WHERE ${conditions.join(" AND ")} ORDER BY ${orderBy}`;
      const result = await pool.query(sql, params);
      res.json({ success: true, count: result.rows.length, data: result.rows });
    } catch (error) {
      // Safe Fallback: honor query filters and isActive/includeInactive properly
      logger.error(`Error in Curriculum fast GET for ${path}:`, error.message);
      try {
        const fallbackQuery = {};
        if (
          req.query.isActive === "true" ||
          req.query.includeInactive === "false"
        ) {
          fallbackQuery.isActive = true;
        } else if (req.query.isActive === "false") {
          fallbackQuery.isActive = false;
        } else {
          fallbackQuery.includeInactive = true;
        }

        const filterMap = COLLECTION_FILTERS[collection] || {};
        const activeFilters = [];
        for (const [paramKey] of Object.entries(filterMap)) {
          const raw =
            req.query[paramKey] ??
            (paramKey === "topicId" ? req.query.parentTopic : undefined);
          if (raw === undefined || raw === null || raw === "") continue;
          const val =
            paramKey.endsWith("Id") && !isNaN(raw) ? parseInt(raw, 10) : raw;
          fallbackQuery[paramKey] = val;
          activeFilters.push([paramKey, val]);
        }

        const rawItems = await dbHelpers.find(collection, fallbackQuery);
        const filtered = (rawItems || [])
          .filter((item) => !item.isDeleted && !item.is_deleted)
          .filter((item) => {
            if (
              req.query.isActive === "true" ||
              req.query.includeInactive === "false"
            ) {
              if ((item.isActive ?? item.is_active) === false) return false;
            } else if (req.query.isActive === "false") {
              if ((item.isActive ?? item.is_active) !== false) return false;
            }
            return activeFilters.every(([paramKey, val]) => {
              const snakeKey = filterMap[paramKey];
              const itemVal = item[paramKey] ?? item[snakeKey];
              return String(itemVal ?? "") === String(val);
            });
          })
          .map((item) => {
            const numericId = item._id ?? item.numericId ?? item.id;
            const resolvedPublicId =
              item.public_id ||
              item.publicId ||
              (typeof item.id === "string" && !/^\d+$/.test(item.id)
                ? item.id
                : null);
            return {
              ...item,
              id: /^\d+$/.test(String(numericId)) ? Number(numericId) : item.id,
              _id: item._id ?? numericId,
              numericId: /^\d+$/.test(String(numericId))
                ? Number(numericId)
                : (item.numericId ?? null),
              ...(resolvedPublicId
                ? {
                    public_id: resolvedPublicId,
                    publicId: resolvedPublicId,
                  }
                : {}),
            };
          });

        res.json({
          success: true,
          count: filtered.length,
          data: filtered,
        });
      } catch (err) {
        res
          .status(500)
          .json({ success: false, message: sanitizeErrorMessage(err) });
      }
    }
  });

  router.post(
    `/${path}`,
    asyncHandler(async (req, res) => {
      const allowed = ALLOWED_FIELDS[collection];
      const sanitized = allowed
        ? sanitizeBody(req.body, allowed, collection)
        : { ...req.body };
      if (!sanitized.slug && (sanitized.name || sanitized.title)) {
        sanitized.slug = (sanitized.name || sanitized.title)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "");
      }
      if (sanitized.is_active === undefined) {
        sanitized.is_active = true;
      }
      await enrichHierarchyWritePayload(collection, sanitized, req.body, {
        isCreate: true,
      });
      const item = await dbHelpers.insertOne(collection, sanitized);
      await invalidateAllCurriculumRelatedCaches();
      res.status(201).json({ success: true, data: item });
    }),
  );

  router.put(
    `/${path}/:id`,
    asyncHandler(async (req, res) => {
      const allowed = ALLOWED_FIELDS[collection];
      const sanitized = allowed
        ? sanitizeBody(req.body, allowed, collection)
        : { ...req.body };
      await enrichHierarchyWritePayload(collection, sanitized, req.body, {
        isCreate: false,
      });
      const item = await dbHelpers.updateById(
        collection,
        req.params.id,
        sanitized,
      );
      if (!item)
        return res.status(404).json({ success: false, message: "Not found" });
      await invalidateAllCurriculumRelatedCaches();
      res.json({ success: true, data: item });
    }),
  );

  router.delete(
    `/${path}/:id`,
    asyncHandler(async (req, res) => {
      if (collection === "subjects") {
        const allSubjects = await dbHelpers.find("subjects", {
          includeInactive: true,
        });
        const queue = [String(req.params.id)];
        const visited = new Set(queue);
        const childIds = [];
        while (queue.length > 0) {
          const curId = queue.shift();
          for (const s of allSubjects || []) {
            const sid = String(s._id ?? s.id);
            const pid = String(s.parentId ?? s.parent_id ?? "");
            if (pid === curId && !visited.has(sid)) {
              visited.add(sid);
              childIds.push(s._id ?? s.id);
              queue.push(sid);
            }
          }
        }
        for (const cid of childIds) {
          await dbHelpers.softDelete("subjects", cid, req.user.id);
        }
      }
      const deleted = await dbHelpers.softDelete(
        collection,
        req.params.id,
        req.user.id,
      );
      if (!deleted)
        return res.status(404).json({ success: false, message: "Not found" });
      await invalidateAllCurriculumRelatedCaches();
      res.json({ success: true, message: "Deleted" });
    }),
  );
});

export default router;
