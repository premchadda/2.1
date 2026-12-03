import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import logger from "../../infrastructure/logger/logger.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";
import { clearCache } from "../../infrastructure/cache/cacheService.js";

const router = express.Router();

router.use(protect);
router.use(admin);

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
    "order",
    "orderIndex",
    "name",
    "nameHi",
    "descriptionHi",
    "color",
    "examCategory",
  ],
  subjects: [
    "name",
    "slug",
    "icon",
    "color",
    "description",
    "parentId",
    "subjectGroup",
    "isActive",
    "order",
    "orderIndex",
    "sortOrder",
  ],
  units: [
    "name",
    "slug",
    "subject",
    "subjectId",
    "description",
    "icon",
    "order",
    "orderIndex",
    "isActive",
  ],
  chapters: [
    "title",
    "slug",
    "subject",
    "subjectId",
    "description",
    "icon",
    "studyMaterialId",
    "unitId",
    "order",
    "orderIndex",
    "isActive",
    "name",
    "nameHi",
    "descriptionHi",
  ],
  topics: [
    "name",
    "slug",
    "subject",
    "subjectId",
    "description",
    "icon",
    "chapterId",
    "order",
    "orderIndex",
    "isActive",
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
    "parentTopic",
    "order",
    "orderIndex",
    "isActive",
  ],
};

// Alias map: frontend field name → DB column name
const FIELD_ALIASES = {
  orderIndex: "order",
  sortOrder: "sort_order",
  parentTopic: "topic_id",
};

// Query-param filters honored by the generic GET handler
// (camelCase request param → DB column name)
const COLLECTION_FILTERS = {
  studyMaterials: { examCategory: "exam_category" },
  subjects: { examCategory: "exam_category" },
  units: { subjectId: "subject_id" },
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
  "units",
  "chapters",
  "topics",
  "subtopics",
]);

function sanitizeBody(body, allowedFields, collection) {
  const usesOrderIndex = ["units", "chapters", "topics", "subtopics"].includes(
    collection,
  );
  const sanitized = {};
  for (const field of allowedFields) {
    if (body[field] !== undefined) {
      let val = body[field];
      const isFkField =
        field === "subjectId" ||
        field === "unitId" ||
        field === "chapterId" ||
        field === "topicId" ||
        field === "parentTopic" ||
        field === "parentId";
      if (isFkField && val !== null) {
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
      // Map aliased fields to their DB column name
      let dbField = field;
      if (field === "order" || field === "orderIndex") {
        dbField = usesOrderIndex ? "order_index" : "order";
      } else if (FIELD_ALIASES[field]) {
        dbField = FIELD_ALIASES[field];
      }
      sanitized[dbField] = val;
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
      switch (collection) {
        case "studyMaterials":
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, title, description, icon, "order" as "orderIndex"`;
          break;
        case "subjects":
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, name as "title", icon, color, description, parent_id as "parentId", subject_group as "subjectGroup", sort_order as "sortOrder", "order" as "order", "order" as "orderIndex"`;
          break;
        case "subjectParts":
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, subject_id as "subjectId", order_index as "orderIndex"`;
          break;
        case "units": {
          const hasDesc = await hasColumnSafe(table, "description");
          const hasIcon = await hasColumnSafe(table, "icon");
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, subject_id as "subjectId", order_index as "orderIndex"${hasDesc ? ", description" : ""}${hasIcon ? ", icon" : ""}`;
          break;
        }
        case "chapters":
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, title, description, icon, study_material_id as "studyMaterialId", unit_id as "unitId", subject_id as "subjectId", order_index as "orderIndex"`;
          break;
        case "topics":
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, description, icon, chapter_id as "chapterId", subject_id as "subjectId", order_index as "orderIndex"`;
          break;
        case "subtopics": {
          const hasDesc = await hasColumnSafe(table, "description");
          const hasIcon = await hasColumnSafe(table, "icon");
          cols += `, id, id as "_id", id as "numericId"${publicIdCols}, name, topic_id as "topicId", order_index as "orderIndex"${hasDesc ? ", description" : ""}${hasIcon ? ", icon" : ""}`;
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
        conditions.push(`"${snakeCol}" = $${params.length}`);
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
        : req.body;
      if (!sanitized.slug && (sanitized.name || sanitized.title)) {
        sanitized.slug = (sanitized.name || sanitized.title)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "");
      }
      if (collection === "topics" && !sanitized.subject) {
        sanitized.subject = req.body.subject || "General";
      }
      const item = await dbHelpers.insertOne(collection, sanitized);
      await clearCache("curriculum").catch(() => {});
      res.status(201).json({ success: true, data: item });
    }),
  );

  router.put(
    `/${path}/:id`,
    asyncHandler(async (req, res) => {
      const allowed = ALLOWED_FIELDS[collection];
      const sanitized = allowed
        ? sanitizeBody(req.body, allowed, collection)
        : req.body;
      const item = await dbHelpers.updateById(
        collection,
        req.params.id,
        sanitized,
      );
      if (!item)
        return res.status(404).json({ success: false, message: "Not found" });
      await clearCache("curriculum").catch(() => {});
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
      await clearCache("curriculum").catch(() => {});
      res.json({ success: true, message: "Deleted" });
    }),
  );
});

export default router;
