import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import logger from "../../infrastructure/logger/logger.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { clearCache } from "../../infrastructure/cache/cacheService.js";
import { invalidateCurriculumCaches } from "../../utils/cache.js";

const router = express.Router();

router.use(protect);
router.use(admin);

const hasColumnSafe = async (table, col) => {
  if (typeof dbHelpers?.columnExists !== "function") return false;
  try {
    return await dbHelpers.columnExists(table, col);
  } catch {
    return false;
  }
};

const parseOptionalInt = (value) => {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const computeWordCount = (text) =>
  String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

// Cloze blank identities: {{blank:N}} tokens in passage content are mirrored
// into passage_blanks so blanks have stable, queryable identities (P-06).
const extractPassageBlankKeys = (...texts) => {
  const keys = [];
  const seen = new Set();
  for (const text of texts) {
    if (typeof text !== "string" || !text) continue;
    for (const match of text.matchAll(/\{\{blank:([0-9]+)\}\}/g)) {
      if (!seen.has(match[1])) {
        seen.add(match[1]);
        keys.push(match[1]);
      }
    }
  }
  return keys;
};

const syncPassageBlanks = async (passageId, ...texts) => {
  const id = Number(passageId);
  if (!Number.isInteger(id) || id <= 0) return;
  const keys = extractPassageBlankKeys(...texts);
  if (keys.length) {
    await dbHelpers.pool.query(
      `INSERT INTO passage_blanks (passage_id, blank_key)
       VALUES ${keys.map((_, i) => `($1, $${i + 2})`).join(", ")}
       ON CONFLICT (passage_id, blank_key) DO NOTHING`,
      [id, ...keys],
    );
    await dbHelpers.pool.query(
      `DELETE FROM passage_blanks
       WHERE passage_id = $1 AND blank_key <> ALL($2::text[])`,
      [id, keys],
    );
  } else {
    await dbHelpers.pool.query(
      "DELETE FROM passage_blanks WHERE passage_id = $1",
      [id],
    );
  }
};

// Immutable history for shared passage content. The live row stays the
// current version; every create/update appends a snapshot.
const recordPassageVersion = async (passage, changedBy = null) => {
  const passageId = passage?.id ?? passage?._id;
  if (!passageId) return;
  const { rows } = await dbHelpers.pool.query(
    `SELECT COALESCE(MAX(version_number), 0) + 1 AS next
     FROM passage_versions WHERE passage_id = $1`,
    [passageId],
  );
  const nextVersion = Number(rows?.[0]?.next ?? 1);
  await dbHelpers.pool.query(
    `INSERT INTO passage_versions
       (passage_id, version_number, title, content, metadata, changed_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      passageId,
      nextVersion,
      passage.title ?? null,
      passage.content,
      {
        ...(passage.metadata && typeof passage.metadata === "object"
          ? passage.metadata
          : {}),
        contentHi: passage.contentHi ?? passage.content_hi ?? null,
      },
      changedBy,
    ],
  );
};

const makeUniqueSlug = (base, fallbackPrefix = "item") => {
  const clean = String(base || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return `${clean || fallbackPrefix}-${suffix}`;
};

let curriculumSchemaEnsured = false;
const ensureCurriculumSchema = async (req, res, next) => {
  if (curriculumSchemaEnsured) return next();
  try {
    await dbHelpers.pool
      .query(
        `
      CREATE TABLE IF NOT EXISTS subject_parts (
        id SERIAL PRIMARY KEY,
        name VARCHAR(200) NOT NULL,
        slug VARCHAR(200),
        description TEXT,
        icon VARCHAR(100),
        subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
        study_material_id INTEGER REFERENCES study_materials(id) ON DELETE SET NULL,
        display_order INTEGER DEFAULT 0,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `,
      )
      .catch(() => {});
    curriculumSchemaEnsured = true;
    next();
  } catch (error) {
    logger.error("[Curriculum] Schema ensure error:", error);
    next();
  }
};
router.use(ensureCurriculumSchema);

// ===== CURRICULUM ORPHAN DETECTION (ISSUE CU-03) =====
router.get(
  "/curriculum/orphans",
  asyncHandler(async (req, res) => {
    const [
      studyMaterials,
      subjects,
      parts,
      units,
      chapters,
      topics,
      subtopics,
    ] = await Promise.all([
      dbHelpers.find("studyMaterials", { isActive: true }),
      dbHelpers.find("subjects", { isActive: true }),
      dbHelpers.find("subjectParts", { isActive: true }),
      dbHelpers.find("units", { isActive: true }),
      dbHelpers.find("chapters", { isActive: true }),
      dbHelpers.find("topics", { isActive: true }),
      dbHelpers.find("subtopics", { isActive: true }),
    ]);

    const studyMaterialIds = new Set(
      studyMaterials.map((s) => String(s._id ?? s.id)),
    );
    const subjectIds = new Set([
      ...subjects.map((s) => String(s._id ?? s.id)),
      ...studyMaterialIds,
    ]);
    const partIds = new Set(parts.map((p) => String(p._id ?? p.id)));
    const unitIds = new Set(units.map((u) => String(u._id ?? u.id)));
    const chapterIds = new Set(chapters.map((c) => String(c._id ?? c.id)));
    const topicIds = new Set(topics.map((t) => String(t._id ?? t.id)));

    const orphans = {
      parts: [],
      units: [],
      chapters: [],
      topics: [],
      subtopics: [],
    };

    // Orphaned parts: subjectId or studyMaterialId doesn't exist
    parts.forEach((part) => {
      const subjectId = String(part.subjectId || part.subject_id || "");
      const studyMaterialId = String(
        part.studyMaterialId || part.study_material_id || "",
      );
      if (subjectId && !subjectIds.has(subjectId)) {
        orphans.parts.push({
          id: part._id ?? part.id,
          name: part.name || part.title,
          orphanedReason: `Parent subject (ID: ${subjectId}) not found`,
          subjectId,
        });
      } else if (studyMaterialId && !studyMaterialIds.has(studyMaterialId)) {
        orphans.parts.push({
          id: part._id ?? part.id,
          name: part.name || part.title,
          orphanedReason: `Parent studyMaterial (ID: ${studyMaterialId}) not found`,
          studyMaterialId,
        });
      }
    });

    // Orphaned units: subjectId or partId doesn't exist
    units.forEach((unit) => {
      const subjectId = String(unit.subjectId || unit.subject_id || "");
      const partId = String(unit.partId || unit.part_id || "");
      if (subjectId && !subjectIds.has(subjectId)) {
        orphans.units.push({
          id: unit._id ?? unit.id,
          name: unit.name || unit.title,
          orphanedReason: `Parent subject (ID: ${subjectId}) not found`,
          subjectId,
        });
      } else if (partId && !partIds.has(partId)) {
        orphans.units.push({
          id: unit._id ?? unit.id,
          name: unit.name || unit.title,
          orphanedReason: `Parent part (ID: ${partId}) not found`,
          partId,
        });
      }
    });

    // Orphaned chapters: subjectId, studyMaterialId, or unitId doesn't exist
    chapters.forEach((chapter) => {
      const studyMaterialId = String(
        chapter.studyMaterialId || chapter.study_material_id || "",
      );
      const subjectId = String(chapter.subjectId || chapter.subject_id || "");
      const unitId = String(chapter.unitId || chapter.unit_id || "");
      let orphanedReason = null;

      if (subjectId && !subjectIds.has(subjectId)) {
        orphanedReason = `Parent subject (ID: ${subjectId}) not found`;
      } else if (studyMaterialId && !studyMaterialIds.has(studyMaterialId)) {
        orphanedReason = `Parent studyMaterial (ID: ${studyMaterialId}) not found`;
      } else if (unitId && !unitIds.has(unitId)) {
        orphanedReason = `Parent unit (ID: ${unitId}) not found`;
      }

      if (orphanedReason) {
        orphans.chapters.push({
          id: chapter._id ?? chapter.id,
          title: chapter.title || chapter.name,
          orphanedReason,
          subjectId,
          studyMaterialId,
          unitId,
        });
      }
    });

    // Orphaned topics: chapterId doesn't exist
    topics.forEach((topic) => {
      const chapterId = String(topic.chapterId || topic.chapter_id || "");
      if (chapterId && !chapterIds.has(chapterId)) {
        orphans.topics.push({
          id: topic.id || topic._id,
          name: topic.name || topic.title,
          orphanedReason: `Parent chapter (ID: ${chapterId}) not found`,
          chapterId,
        });
      }
    });

    // Orphaned subtopics: topicId doesn't exist
    subtopics.forEach((subtopic) => {
      const topicId = String(subtopic.topicId || subtopic.topic_id || "");
      if (topicId && !topicIds.has(topicId)) {
        orphans.subtopics.push({
          id: subtopic.id || subtopic._id,
          name: subtopic.name || subtopic.title,
          orphanedReason: `Parent topic (ID: ${topicId}) not found`,
          topicId,
        });
      }
    });

    const totalOrphans = Object.values(orphans).reduce(
      (sum, arr) => sum + arr.length,
      0,
    );

    res.json({
      success: true,
      data: {
        orphans,
        summary: {
          totalOrphans,
          orphanedParts: orphans.parts.length,
          orphanedUnits: orphans.units.length,
          orphanedChapters: orphans.chapters.length,
          orphanedTopics: orphans.topics.length,
          orphanedSubtopics: orphans.subtopics.length,
        },
      },
    });
  }),
);

// ===== TOPICS MANAGEMENT =====
// NOTE: GET /subjects intentionally lives ONLY in admin-catalog.js (the
// canonical subjects read endpoint). A duplicate GET /subjects here used to
// shadow/duplicate it because both routers are root-mounted in admin.js
// (catalog first). The response contract was identical
// ({ success: true, data: subjects }), so no caller depends on this variant.

// NOTE: POST /subjects, PUT /subjects/:id and DELETE /subjects/:id
// intentionally live ONLY in admin-catalog.js (canonical validated versions).
// Duplicate raw-passthrough write variants here were unreachable dead code
// because both routers are root-mounted in admin.js (catalog first).
// No caller depends on these variants.

// ===== SUBJECT PARTS MANAGEMENT =====
// NOTE: /subject-parts CRUD intentionally lives ONLY in admin-dynamic-content.js
// (mounted before admin-curriculum.js in admin.js) so a single validated
// handler owns subject_parts without route shadowing.

// ===== TRANSACTIONAL RECURSIVE HIERARCHY CLONING (P1-16) =====
const CLONE_NODE_TYPES = new Set([
  "subject",
  "part",
  "subjectPart",
  "unit",
  "chapter",
  "topic",
  "subtopic",
]);

async function cloneHierarchyHandler(req, res) {
  const rawType = String(req.body?.nodeType || req.body?.type || "").trim();
  const nodeType = rawType === "subjectPart" ? "part" : rawType;
  const nodeId = parseInt(req.body?.nodeId ?? req.body?.id, 10);
  const targetParentId = parseOptionalInt(
    req.body?.targetParentId ?? req.body?.parentId,
  );
  const nameSuffix =
    typeof req.body?.nameSuffix === "string" && req.body.nameSuffix.trim()
      ? req.body.nameSuffix
      : " (Copy)";

  if (
    !CLONE_NODE_TYPES.has(rawType) ||
    !Number.isInteger(nodeId) ||
    nodeId <= 0
  ) {
    return res.status(400).json({
      success: false,
      message:
        "Valid nodeType (subject, part, unit, chapter, topic, subtopic) and numeric nodeId are required",
    });
  }

  const hasUnitPartId = await hasColumnSafe("subject_units", "part_id");
  const hasPartStudyMat = await hasColumnSafe(
    "subject_parts",
    "study_material_id",
  );

  try {
    const result = await dbHelpers.withTransaction(async (client) => {
      const counts = {
        subjects: 0,
        parts: 0,
        units: 0,
        chapters: 0,
        topics: 0,
        subtopics: 0,
      };

      const cloneSubtopic = async (subtopicRow, newTopicId, isRoot = false) => {
        const name = isRoot
          ? `${subtopicRow.name}${nameSuffix}`
          : subtopicRow.name;
        const {
          rows: [inserted],
        } = await client.query(
          `INSERT INTO subject_subtopics (name, slug, topic_id, stage_ids, order_index, is_active, description, icon, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
           RETURNING *`,
          [
            name,
            makeUniqueSlug(name, "subtopic"),
            newTopicId,
            subtopicRow.stage_ids || null,
            subtopicRow.order_index ?? 0,
            subtopicRow.is_active ?? true,
            subtopicRow.description || null,
            subtopicRow.icon || null,
          ],
        );
        counts.subtopics++;
        return inserted;
      };

      const cloneTopic = async (
        topicRow,
        newChapterId,
        newSubjectId,
        newSubjectName,
        isRoot = false,
      ) => {
        const name = isRoot ? `${topicRow.name}${nameSuffix}` : topicRow.name;
        const {
          rows: [inserted],
        } = await client.query(
          `INSERT INTO subject_topics (
             name, slug, subject, subject_id, chapter_id, description, icon,
             estimated_questions, importance, frequently_asked, difficulty,
             order_index, related_chapters, exam_ids, stage_ids, is_active,
             created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, NOW(), NOW())
           RETURNING *`,
          [
            name,
            makeUniqueSlug(name, "topic"),
            newSubjectName || topicRow.subject || "General",
            newSubjectId ?? topicRow.subject_id ?? null,
            newChapterId,
            topicRow.description || null,
            topicRow.icon || null,
            topicRow.estimated_questions ?? null,
            topicRow.importance || null,
            topicRow.frequently_asked ?? false,
            topicRow.difficulty || null,
            topicRow.order_index ?? 0,
            topicRow.related_chapters
              ? JSON.stringify(topicRow.related_chapters)
              : null,
            topicRow.exam_ids || null,
            topicRow.stage_ids || null,
            topicRow.is_active ?? true,
          ],
        );
        counts.topics++;

        const { rows: childSubtopics } = await client.query(
          `SELECT * FROM subject_subtopics
           WHERE topic_id = $1 AND COALESCE(is_deleted, false) = false
           ORDER BY order_index ASC, id ASC`,
          [topicRow.id],
        );
        for (const st of childSubtopics) {
          await cloneSubtopic(st, inserted.id, false);
        }
        return inserted;
      };

      const cloneChapter = async (
        chapterRow,
        {
          unitId = chapterRow.unit_id,
          subjectId = chapterRow.subject_id,
          studyMaterialId = chapterRow.study_material_id,
          subjectName = null,
        } = {},
        isRoot = false,
      ) => {
        const title = isRoot
          ? `${chapterRow.title}${nameSuffix}`
          : chapterRow.title;
        const {
          rows: [inserted],
        } = await client.query(
          `INSERT INTO subject_chapters (
             title, slug, description, icon, study_material_id, unit_id, subject_id,
             stage_ids, duration, order_index, is_active, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), NOW())
           RETURNING *`,
          [
            title,
            makeUniqueSlug(title, "chapter"),
            chapterRow.description || null,
            chapterRow.icon || null,
            studyMaterialId ?? null,
            unitId ?? null,
            subjectId ?? null,
            chapterRow.stage_ids || null,
            chapterRow.duration ?? null,
            chapterRow.order_index ?? 0,
            chapterRow.is_active ?? true,
          ],
        );
        counts.chapters++;

        const { rows: childTopics } = await client.query(
          `SELECT * FROM subject_topics
           WHERE chapter_id = $1 AND COALESCE(is_deleted, false) = false
           ORDER BY order_index ASC, id ASC`,
          [chapterRow.id],
        );
        for (const tp of childTopics) {
          await cloneTopic(
            tp,
            inserted.id,
            inserted.subject_id,
            subjectName,
            false,
          );
        }
        return inserted;
      };

      const cloneUnit = async (
        unitRow,
        {
          partId = unitRow.part_id ?? null,
          subjectId = unitRow.subject_id,
          subjectName = null,
        } = {},
        isRoot = false,
      ) => {
        const name = isRoot ? `${unitRow.name}${nameSuffix}` : unitRow.name;
        const insertCols = [
          "name",
          "slug",
          "subject_id",
          "stage_ids",
          "order_index",
          "is_active",
          "description",
          "icon",
          ...(hasUnitPartId ? ["part_id"] : []),
        ];
        const insertVals = [
          name,
          makeUniqueSlug(name, "unit"),
          subjectId ?? null,
          unitRow.stage_ids || null,
          unitRow.order_index ?? 0,
          unitRow.is_active ?? true,
          unitRow.description || null,
          unitRow.icon || null,
          ...(hasUnitPartId ? [partId ?? null] : []),
        ];
        const placeholders = insertVals.map((_, i) => `$${i + 1}`).join(", ");
        const {
          rows: [inserted],
        } = await client.query(
          `INSERT INTO subject_units (${insertCols.join(", ")}, created_at, updated_at)
           VALUES (${placeholders}, NOW(), NOW())
           RETURNING *`,
          insertVals,
        );
        counts.units++;

        const { rows: childChapters } = await client.query(
          `SELECT * FROM subject_chapters
           WHERE unit_id = $1 AND COALESCE(is_deleted, false) = false
           ORDER BY order_index ASC, id ASC`,
          [unitRow.id],
        );
        for (const ch of childChapters) {
          await cloneChapter(
            ch,
            {
              unitId: inserted.id,
              subjectId: inserted.subject_id,
              studyMaterialId: ch.study_material_id,
              subjectName,
            },
            false,
          );
        }
        return inserted;
      };

      const clonePart = async (
        partRow,
        {
          subjectId = partRow.subject_id,
          studyMaterialId = partRow.study_material_id ?? null,
          subjectName = null,
        } = {},
        isRoot = false,
      ) => {
        const name = isRoot ? `${partRow.name}${nameSuffix}` : partRow.name;
        const insertCols = [
          "name",
          "slug",
          "description",
          "icon",
          "subject_id",
          "display_order",
          "is_active",
          ...(hasPartStudyMat ? ["study_material_id"] : []),
        ];
        const insertVals = [
          name,
          makeUniqueSlug(name, "part"),
          partRow.description || null,
          partRow.icon || null,
          subjectId ?? null,
          partRow.display_order ?? 0,
          partRow.is_active ?? true,
          ...(hasPartStudyMat ? [studyMaterialId ?? null] : []),
        ];
        const placeholders = insertVals.map((_, i) => `$${i + 1}`).join(", ");
        const {
          rows: [inserted],
        } = await client.query(
          `INSERT INTO subject_parts (${insertCols.join(", ")}, created_at, updated_at)
           VALUES (${placeholders}, NOW(), NOW())
           RETURNING *`,
          insertVals,
        );
        counts.parts++;

        if (hasUnitPartId) {
          const { rows: childUnits } = await client.query(
            `SELECT * FROM subject_units
             WHERE part_id = $1 AND COALESCE(is_deleted, false) = false
             ORDER BY order_index ASC, id ASC`,
            [partRow.id],
          );
          for (const unit of childUnits) {
            await cloneUnit(
              unit,
              {
                partId: inserted.id,
                subjectId: inserted.subject_id,
                subjectName,
              },
              false,
            );
          }
        }
        return inserted;
      };

      let clonedRoot = null;
      if (nodeType === "subject") {
        const { rows } = await client.query(
          `SELECT * FROM subjects WHERE id = $1 AND COALESCE(is_deleted, false) = false LIMIT 1`,
          [nodeId],
        );
        if (!rows.length) return null;
        const src = rows[0];
        const newName = `${src.name}${nameSuffix}`;
        const {
          rows: [insertedSubj],
        } = await client.query(
          `INSERT INTO subjects (
             name, slug, icon, color, description, is_active, sort_order,
             subject_group, exam_ids, stage_ids, parent_id, stage_id, "order",
             created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW(), NOW())
           RETURNING *`,
          [
            newName,
            makeUniqueSlug(newName, "subject"),
            src.icon || null,
            src.color || null,
            src.description || null,
            src.is_active ?? true,
            src.sort_order ?? 0,
            src.subject_group || null,
            src.exam_ids || null,
            src.stage_ids || null,
            targetParentId ?? src.parent_id ?? null,
            src.stage_id ?? null,
            src.order ?? 0,
          ],
        );
        counts.subjects++;
        clonedRoot = insertedSubj;

        const clonedPartIds = new Set();
        const { rows: childParts } = await client.query(
          `SELECT * FROM subject_parts
           WHERE subject_id = $1 AND COALESCE(is_deleted, false) = false
           ORDER BY display_order ASC, id ASC`,
          [src.id],
        );
        for (const p of childParts) {
          clonedPartIds.add(p.id);
          await clonePart(
            p,
            { subjectId: insertedSubj.id, subjectName: insertedSubj.name },
            false,
          );
        }

        const unitWhere = hasUnitPartId
          ? `subject_id = $1 AND (part_id IS NULL OR NOT (part_id = ANY($2::int[])))`
          : `subject_id = $1`;
        const unitParams = hasUnitPartId
          ? [src.id, [...clonedPartIds]]
          : [src.id];
        const { rows: directUnits } = await client.query(
          `SELECT * FROM subject_units
           WHERE ${unitWhere} AND COALESCE(is_deleted, false) = false
           ORDER BY order_index ASC, id ASC`,
          unitParams,
        );
        for (const u of directUnits) {
          await cloneUnit(
            u,
            {
              partId: null,
              subjectId: insertedSubj.id,
              subjectName: insertedSubj.name,
            },
            false,
          );
        }

        const { rows: directChapters } = await client.query(
          `SELECT * FROM subject_chapters
           WHERE subject_id = $1 AND unit_id IS NULL AND COALESCE(is_deleted, false) = false
           ORDER BY order_index ASC, id ASC`,
          [src.id],
        );
        for (const ch of directChapters) {
          await cloneChapter(
            ch,
            {
              unitId: null,
              subjectId: insertedSubj.id,
              studyMaterialId: ch.study_material_id,
              subjectName: insertedSubj.name,
            },
            false,
          );
        }
      } else if (nodeType === "part") {
        const { rows } = await client.query(
          `SELECT * FROM subject_parts WHERE id = $1 AND COALESCE(is_deleted, false) = false LIMIT 1`,
          [nodeId],
        );
        if (!rows.length) return null;
        const src = rows[0];
        clonedRoot = await clonePart(
          src,
          { subjectId: targetParentId ?? src.subject_id },
          true,
        );
      } else if (nodeType === "unit") {
        const { rows } = await client.query(
          `SELECT * FROM subject_units WHERE id = $1 AND COALESCE(is_deleted, false) = false LIMIT 1`,
          [nodeId],
        );
        if (!rows.length) return null;
        const src = rows[0];
        clonedRoot = await cloneUnit(
          src,
          {
            partId: hasUnitPartId ? src.part_id : null,
            subjectId: targetParentId ?? src.subject_id,
          },
          true,
        );
      } else if (nodeType === "chapter") {
        const { rows } = await client.query(
          `SELECT * FROM subject_chapters WHERE id = $1 AND COALESCE(is_deleted, false) = false LIMIT 1`,
          [nodeId],
        );
        if (!rows.length) return null;
        const src = rows[0];
        clonedRoot = await cloneChapter(
          src,
          {
            unitId: targetParentId ?? src.unit_id,
            subjectId: src.subject_id,
            studyMaterialId: src.study_material_id,
          },
          true,
        );
      } else if (nodeType === "topic") {
        const { rows } = await client.query(
          `SELECT * FROM subject_topics WHERE id = $1 AND COALESCE(is_deleted, false) = false LIMIT 1`,
          [nodeId],
        );
        if (!rows.length) return null;
        const src = rows[0];
        const targetChapterId = targetParentId ?? src.chapter_id;
        let resolvedSubjectId = src.subject_id;
        let resolvedSubjectName = src.subject;
        if (targetChapterId) {
          const { rows: chRows } = await client.query(
            `SELECT c.subject_id, s.name AS subject_name
             FROM subject_chapters c
             LEFT JOIN subjects s ON s.id = c.subject_id
             WHERE c.id = $1 LIMIT 1`,
            [targetChapterId],
          );
          if (chRows[0]) {
            resolvedSubjectId = chRows[0].subject_id ?? resolvedSubjectId;
            resolvedSubjectName = chRows[0].subject_name ?? resolvedSubjectName;
          }
        }
        clonedRoot = await cloneTopic(
          src,
          targetChapterId,
          resolvedSubjectId,
          resolvedSubjectName,
          true,
        );
      } else if (nodeType === "subtopic") {
        const { rows } = await client.query(
          `SELECT * FROM subject_subtopics WHERE id = $1 AND COALESCE(is_deleted, false) = false LIMIT 1`,
          [nodeId],
        );
        if (!rows.length) return null;
        const src = rows[0];
        clonedRoot = await cloneSubtopic(
          src,
          targetParentId ?? src.topic_id,
          true,
        );
      }

      return { root: dbHelpers.toCamel(clonedRoot), counts };
    });

    if (!result) {
      return res
        .status(404)
        .json({ success: false, message: `${nodeType} not found` });
    }

    await Promise.allSettled([
      clearCache("curriculum"),
      invalidateCurriculumCaches(),
    ]);
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    logger.error("[Curriculum] Hierarchy clone error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
}

router.post("/curriculum/clone", asyncHandler(cloneHierarchyHandler));
router.post("/curriculum/clone-branch", asyncHandler(cloneHierarchyHandler));

// ===== PASSAGES MANAGEMENT (P2 Passages) =====
router.get(
  "/passages",
  asyncHandler(async (req, res) => {
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 100, 1),
      500,
    );
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const search = String(req.query.search ?? req.query.q ?? "").trim();
    const subjectId = parseOptionalInt(
      req.query.subjectId ?? req.query.subject_id,
    );
    const chapterId = parseOptionalInt(
      req.query.chapterId ?? req.query.chapter_id,
    );
    const topicId = parseOptionalInt(req.query.topicId ?? req.query.topic_id);
    const difficulty = String(req.query.difficulty ?? "")
      .trim()
      .toLowerCase();

    try {
      const conditions = ["COALESCE(p.is_deleted, false) = false"];
      const params = [];

      if (
        req.query.isActive === "true" ||
        req.query.includeInactive === "false"
      ) {
        conditions.push("COALESCE(p.is_active, true) = true");
      } else if (req.query.isActive === "false") {
        conditions.push("p.is_active = false");
      }

      if (subjectId) {
        params.push(subjectId);
        conditions.push(`p.subject_id = $${params.length}`);
      }
      if (chapterId) {
        params.push(chapterId);
        conditions.push(`p.chapter_id = $${params.length}`);
      }
      if (topicId) {
        params.push(topicId);
        conditions.push(`p.topic_id = $${params.length}`);
      }
      if (difficulty && difficulty !== "all") {
        params.push(difficulty);
        conditions.push(`LOWER(p.difficulty) = $${params.length}`);
      }
      if (search) {
        params.push(`%${search}%`);
        conditions.push(
          `(p.title ILIKE $${params.length} OR p.content ILIKE $${params.length})`,
        );
      }

      const whereSql = conditions.join(" AND ");
      const countSql = `SELECT COUNT(*)::int AS total FROM passages p WHERE ${whereSql}`;
      const dataSql = `
        SELECT p.*,
          (
            SELECT COUNT(*)::int
            FROM questions q
            WHERE q.passage_id = p.id AND COALESCE(q.is_deleted, false) = false
          ) AS question_count
        FROM passages p
        WHERE ${whereSql}
        ORDER BY p.created_at DESC, p.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `;

      const [{ rows: countRows }, { rows }] = await Promise.all([
        dbHelpers.pool.query(countSql, params),
        dbHelpers.pool.query(dataSql, [...params, limit, offset]),
      ]);

      const total = countRows[0]?.total ?? rows.length;
      const data = rows.map((r) => dbHelpers.toCamel(r));
      res.json({
        success: true,
        data,
        count: data.length,
        total,
        pagination: {
          limit,
          offset,
          total,
          hasMore: offset + data.length < total,
        },
      });
    } catch (error) {
      logger.error("[Curriculum] Error listing passages:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  }),
);

router.get(
  "/passages/:id",
  asyncHandler(async (req, res) => {
    const passageId = parseInt(req.params.id, 10);
    if (!Number.isInteger(passageId) || passageId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid passage ID" });
    }

    const { rows } = await dbHelpers.pool.query(
      `SELECT p.*,
         (
           SELECT COUNT(*)::int
           FROM questions q
           WHERE q.passage_id = p.id AND COALESCE(q.is_deleted, false) = false
         ) AS question_count
       FROM passages p
       WHERE p.id = $1 AND COALESCE(p.is_deleted, false) = false
       LIMIT 1`,
      [passageId],
    );

    if (!rows.length) {
      return res
        .status(404)
        .json({ success: false, message: "Passage not found" });
    }

    const blanksRes = await dbHelpers.pool.query(
      `SELECT blank_key FROM passage_blanks
       WHERE passage_id = $1 ORDER BY blank_key::int`,
      [passageId],
    );
    res.json({
      success: true,
      data: {
        ...dbHelpers.toCamel(rows[0]),
        blanks: blanksRes.rows.map((row) => row.blank_key),
      },
    });
  }),
);

router.post(
  "/passages",
  asyncHandler(async (req, res) => {
    const b = req.body || {};
    const content = typeof b.content === "string" ? b.content.trim() : "";
    if (!content) {
      return res
        .status(400)
        .json({ success: false, message: "Passage content is required" });
    }

    const title = b.title !== undefined ? String(b.title).trim() : null;
    const difficulty = String(b.difficulty || "medium")
      .trim()
      .toLowerCase();
    const rawWordCount = b.wordCount ?? b.word_count;
    const wordCount =
      rawWordCount !== undefined && Number.isFinite(Number(rawWordCount))
        ? Math.max(0, parseInt(rawWordCount, 10))
        : computeWordCount(content);

    const contentHiRaw = b.contentHi ?? b.content_hi;
    const contentHi =
      typeof contentHiRaw === "string" && contentHiRaw.trim()
        ? contentHiRaw.trim()
        : null;

    const payload = {
      title: title || null,
      content,
      content_hi: contentHi,
      subject_id: parseOptionalInt(b.subjectId ?? b.subject_id) ?? null,
      chapter_id: parseOptionalInt(b.chapterId ?? b.chapter_id) ?? null,
      topic_id: parseOptionalInt(b.topicId ?? b.topic_id) ?? null,
      difficulty: ["easy", "medium", "hard"].includes(difficulty)
        ? difficulty
        : "medium",
      word_count: wordCount,
      image_url: b.imageUrl ?? b.image_url ?? null,
      is_active:
        b.isActive !== undefined
          ? Boolean(b.isActive)
          : b.is_active !== undefined
            ? Boolean(b.is_active)
            : true,
      metadata:
        b.metadata &&
        typeof b.metadata === "object" &&
        !Array.isArray(b.metadata)
          ? b.metadata
          : {},
      is_deleted: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const created = await dbHelpers.insertOne("passages", payload);
    await syncPassageBlanks(created.id ?? created._id, content, contentHi);
    await recordPassageVersion(created, req.user?.id ?? null);
    await invalidateCurriculumCaches();
    res.status(201).json({ success: true, data: created });
  }),
);

router.put(
  "/passages/:id",
  asyncHandler(async (req, res) => {
    const existing = await dbHelpers.findById("passages", req.params.id);
    if (!existing || existing.isDeleted || existing.is_deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Passage not found" });
    }

    const b = req.body || {};
    const updateData = { updated_at: new Date().toISOString() };

    if (b.title !== undefined) {
      updateData.title = b.title === null ? null : String(b.title).trim();
    }
    if (b.content !== undefined) {
      const content = typeof b.content === "string" ? b.content.trim() : "";
      if (!content) {
        return res
          .status(400)
          .json({ success: false, message: "Passage content cannot be empty" });
      }
      updateData.content = content;
      if (b.wordCount === undefined && b.word_count === undefined) {
        updateData.word_count = computeWordCount(content);
      }
    }
    if (b.contentHi !== undefined || b.content_hi !== undefined) {
      const rawHi = b.contentHi ?? b.content_hi;
      const hi = typeof rawHi === "string" ? rawHi.trim() : "";
      updateData.content_hi = hi ? hi : null;
    }
    if (b.wordCount !== undefined || b.word_count !== undefined) {
      const rawWc = b.wordCount ?? b.word_count;
      updateData.word_count = Number.isFinite(Number(rawWc))
        ? Math.max(0, parseInt(rawWc, 10))
        : 0;
    }
    if (b.subjectId !== undefined || b.subject_id !== undefined) {
      updateData.subject_id = parseOptionalInt(b.subjectId ?? b.subject_id);
    }
    if (b.chapterId !== undefined || b.chapter_id !== undefined) {
      updateData.chapter_id = parseOptionalInt(b.chapterId ?? b.chapter_id);
    }
    if (b.topicId !== undefined || b.topic_id !== undefined) {
      updateData.topic_id = parseOptionalInt(b.topicId ?? b.topic_id);
    }
    if (b.difficulty !== undefined) {
      const diff = String(b.difficulty).trim().toLowerCase();
      if (["easy", "medium", "hard"].includes(diff)) {
        updateData.difficulty = diff;
      }
    }
    if (b.imageUrl !== undefined || b.image_url !== undefined) {
      const img = b.imageUrl ?? b.image_url;
      updateData.image_url = img === "" ? null : img;
    }
    if (b.isActive !== undefined || b.is_active !== undefined) {
      updateData.is_active = Boolean(b.isActive ?? b.is_active);
    }
    if (
      b.metadata !== undefined &&
      b.metadata !== null &&
      typeof b.metadata === "object" &&
      !Array.isArray(b.metadata)
    ) {
      updateData.metadata = b.metadata;
    }

    const updated = await dbHelpers.updateById(
      "passages",
      req.params.id,
      updateData,
    );
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Passage not found" });
    }

    await syncPassageBlanks(
      updated.id ?? updated._id ?? req.params.id,
      updateData.content ?? existing.content,
      updateData.content_hi ??
        existing.content_hi ??
        existing.contentHi ??
        null,
    );
    await recordPassageVersion(updated, req.user?.id ?? null);
    await invalidateCurriculumCaches();
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/passages/:id",
  asyncHandler(async (req, res) => {
    const passageId = parseInt(req.params.id, 10);
    if (!Number.isInteger(passageId) || passageId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid passage ID" });
    }

    const existing = await dbHelpers.findById("passages", passageId);
    if (!existing || existing.isDeleted || existing.is_deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Passage not found" });
    }

    const refCheck = await dbHelpers.pool.query(
      `SELECT COUNT(*)::int AS cnt
       FROM questions
       WHERE passage_id = $1 AND COALESCE(is_deleted, false) = false`,
      [passageId],
    );
    const refCount = refCheck.rows[0]?.cnt || 0;
    if (refCount > 0 && req.query.force !== "true") {
      return res.status(409).json({
        success: false,
        message: `Passage is referenced by ${refCount} active question(s). Detach questions or pass ?force=true to soft-delete.`,
        referenceCount: refCount,
      });
    }

    const deleted = await dbHelpers.softDelete(
      "passages",
      passageId,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Passage not found" });
    }

    await invalidateCurriculumCaches();
    res.json({ success: true, message: "Passage moved to trash" });
  }),
);

export default router;
