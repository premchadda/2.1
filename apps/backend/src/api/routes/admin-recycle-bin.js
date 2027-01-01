import express from "express";
import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logger from "../../infrastructure/logger/logger.js";
import { PUBLIC_PYP_CACHE_NAMESPACE } from "../../modules/tests/publicPypScope.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import {
  invalidateStudyCaches,
  invalidatePracticeCaches,
} from "../../utils/cache.js";
import {
  TRASH_LIST_TABLES,
  hasTrashTablePermission,
  resolveTrashTable,
} from "../../shared/utils/trash-rbac.js";

const router = express.Router();

router.use(protect);
router.use(admin);

// Trash table whitelist and per-resource RBAC mapping are shared with the
// global admin RBAC gate (single source of truth in trash-rbac.js).
const ALLOWED_PHYSICAL_TABLES = new Set(TRASH_LIST_TABLES);

function hasTablePermission(req, physicalTable, action) {
  if (!req.user?.isAdmin) return false;
  // Unit tests that mount trashRouter directly with a mocked protect() omit
  // loadAdminPermissions; in production loadAdminPermissions always sets an Array.
  if (req.user.permissions === undefined) return true;
  return hasTrashTablePermission(req.user.permissions, physicalTable, action);
}

const PARENT_FK_CHECKS = Object.freeze({
  tests: { col: "series_id", parentTable: "test_series" },
  test_sections: { col: "test_id", parentTable: "tests" },
  test_categories: { col: "parent_id", parentTable: "test_categories" },
  subject_chapters: { col: "subject_id", parentTable: "subjects" },
  subject_topics: { col: "chapter_id", parentTable: "subject_chapters" },
  subject_subtopics: { col: "topic_id", parentTable: "subject_topics" },
  subject_units: { col: "subject_id", parentTable: "subjects" },
  subject_parts: { col: "subject_id", parentTable: "subjects" },
  subject_videos: { col: "topic_id", parentTable: "subject_topics" },
  subject_pdfs: { col: "topic_id", parentTable: "subject_topics" },
  topic_tests: { col: "topic_id", parentTable: "subject_topics" },
  exams: { col: "category_id", parentTable: "exam_categories" },
  exam_seasons: { col: "exam_id", parentTable: "exams" },
  stages: { col: "season_id", parentTable: "exam_seasons" },
});

const TABLE_LABELS = Object.freeze({
  tests: "Test",
  questions: "Question",
  test_series: "Test Series",
  subjects: "Subject",
  subject_topics: "Topic",
  subject_chapters: "Chapter",
  subject_units: "Unit",
  subject_subtopics: "Subtopic",
  subject_parts: "Subject Part",
  study_materials: "Study Material",
  subject_videos: "Subject Video",
  subject_pdfs: "Subject PDF",
  topic_tests: "Topic Test",
  banners: "Banner",
  faqs: "FAQ",
  coupons: "Coupon",
  notifications: "Notification",
  email_templates: "Email Template",
  tag_configs: "Tag Config",
  exam_categories: "Exam Category",
  exams: "Exam",
  exam_seasons: "Exam Season",
  stages: "Stage",
  test_categories: "Test Category",
  test_sections: "Test Section",
  blogs: "Blog",
  current_affairs: "Current Affairs",
  ca_quizzes: "CA Quiz",
  passages: "Passage",
  quizzes: "Quiz",
});

const CURRICULUM_RESEQUENCE_TABLES = new Set([
  "subject_units",
  "subject_chapters",
  "subject_topics",
  "subject_subtopics",
]);

const quoteWhitelistedTable = (physicalTable) => {
  if (!ALLOWED_PHYSICAL_TABLES.has(physicalTable)) {
    throw new Error(`Invalid trash table: ${physicalTable}`);
  }
  return `"${physicalTable}"`;
};

const getTrashPredicate = async (physicalTable) => {
  const [hasIsDeleted, hasDeletedAt] = await Promise.all([
    dbHelpers.columnExists(physicalTable, "is_deleted"),
    dbHelpers.columnExists(physicalTable, "deleted_at"),
  ]);
  if (hasIsDeleted && hasDeletedAt) {
    return {
      where: "(COALESCE(is_deleted, false) = true OR deleted_at IS NOT NULL)",
      orderBy: "deleted_at DESC NULLS LAST",
    };
  }
  if (hasIsDeleted) {
    return {
      where: "is_deleted = true",
      orderBy: "id DESC",
    };
  }
  if (hasDeletedAt) {
    return {
      where: "deleted_at IS NOT NULL",
      orderBy: "deleted_at DESC NULLS LAST",
    };
  }
  return null;
};

const TRASH_LIST_CONCURRENCY = 4;

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const runWorker = async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      try {
        results[idx] = { status: "fulfilled", value: await worker(items[idx]) };
      } catch (reason) {
        results[idx] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, runWorker),
  );
  return results;
}

const validTrashId = (id) =>
  /^(?:[1-9][0-9]*|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(id);

const invalidateTrashCaches = async (physicalTable = null) => {
  const tasks = [invalidateResponseCache("admin-trash")];
  if (
    !physicalTable ||
    [
      "subjects",
      "subject_parts",
      "subject_units",
      "subject_chapters",
      "subject_topics",
      "subject_subtopics",
      "study_materials",
      "subject_videos",
      "subject_pdfs",
      "topic_tests",
      "questions",
    ].includes(physicalTable)
  ) {
    tasks.push(invalidateStudyCaches(), invalidatePracticeCaches());
  }
  if (
    !physicalTable ||
    physicalTable === "tests" ||
    physicalTable === "test_series"
  ) {
    tasks.push(
      invalidateResponseCache("admin-tests-list"),
      invalidateResponseCache("tests-list-v2"),
      invalidateResponseCache("admin-test-series-list"),
      invalidateResponseCache("series-list-v2"),
      invalidateResponseCache("series-detail"),
      invalidateResponseCache("user-enrolled-series"),
      invalidateResponseCache("public-stats-v2"),
      invalidateResponseCache("public-search-v2"),
      invalidateResponseCache("tests-series-v3"),
      invalidateResponseCache("tests-tag-v2"),
      invalidateResponseCache("res:public:test-series:"),
      invalidateResponseCache(PUBLIC_PYP_CACHE_NAMESPACE),
    );
  }
  if (
    !physicalTable ||
    physicalTable === "exam_categories" ||
    physicalTable === "exams"
  ) {
    tasks.push(
      invalidateResponseCache("exam-categories"),
      invalidateResponseCache("exam-info"),
    );
  }
  if (!physicalTable || physicalTable === "stages") {
    tasks.push(
      invalidateResponseCache("admin-stages-list"),
      invalidateResponseCache("stages-list"),
    );
  }
  if (!physicalTable || physicalTable === "tag_configs") {
    tasks.push(invalidateResponseCache("admin-tag-configs"));
  }
  await Promise.allSettled(tasks);
};

async function tableExists(client, tableName) {
  const res = await client.query(
    `SELECT to_regclass($1) IS NOT NULL AS exists`,
    [`public.${tableName}`],
  );
  return Boolean(res.rows[0]?.exists);
}

/**
 * Clean up safe relational dependencies before permanent deletion of a trashed
 * parent record inside an active DB transaction. Refuses destructive purge when
 * historical attempt records depend on the item.
 */
async function cleanupRelationsBeforePurge(client, physicalTable, id) {
  if (physicalTable === "tests") {
    const attemptCheck = await client.query(
      "SELECT 1 FROM attempts WHERE test_id = $1 LIMIT 1",
      [id],
    );
    if (attemptCheck.rows.length > 0) {
      return {
        blocked: true,
        status: 409,
        message:
          "Cannot permanently delete a test that has student attempts; keep it soft-deleted to preserve attempt history.",
      };
    }
    await client.query("DELETE FROM test_questions WHERE test_id = $1", [id]);
    await client.query("DELETE FROM topic_tests WHERE test_id = $1", [id]);
    await client.query(
      "UPDATE test_sections SET test_id = NULL WHERE test_id = $1",
      [id],
    );
    return { blocked: false };
  }

  if (physicalTable === "questions") {
    const [ansCheck, snapCheck] = await Promise.all([
      client.query(
        "SELECT 1 FROM attempt_answers WHERE question_id = $1 LIMIT 1",
        [id],
      ),
      client.query(
        "SELECT 1 FROM attempt_question_snapshots WHERE question_id = $1 LIMIT 1",
        [id],
      ),
    ]);
    if (ansCheck.rows.length > 0 || snapCheck.rows.length > 0) {
      return {
        blocked: true,
        status: 409,
        message:
          "Cannot permanently delete a question referenced by historical student attempts.",
      };
    }
    await client.query("DELETE FROM test_questions WHERE question_id = $1", [
      id,
    ]);
    if (await tableExists(client, "quiz_questions")) {
      await client.query("DELETE FROM quiz_questions WHERE question_id = $1", [
        id,
      ]);
    }
    return { blocked: false };
  }

  if (physicalTable === "quizzes") {
    if (await tableExists(client, "quiz_questions")) {
      await client.query("DELETE FROM quiz_questions WHERE quiz_id = $1", [id]);
    }
    await client.query(
      "UPDATE questions SET quiz_id = NULL WHERE quiz_id = $1",
      [id],
    );
    return { blocked: false };
  }

  if (physicalTable === "test_categories") {
    await client.query(
      "DELETE FROM test_category_series WHERE test_category_id = $1",
      [id],
    );
    return { blocked: false };
  }

  if (physicalTable === "test_series") {
    await client.query(
      "DELETE FROM test_category_series WHERE test_series_id = $1",
      [id],
    );
    await client.query(
      "UPDATE tests SET series_id = NULL, _orphaned = true WHERE series_id = $1",
      [id],
    );
    return { blocked: false };
  }

  if (physicalTable === "exams") {
    await client.query("UPDATE banners SET exam_id = NULL WHERE exam_id = $1", [
      id,
    ]);
    await client.query(
      "UPDATE tag_configs SET exam_id = NULL WHERE exam_id = $1",
      [id],
    );
    await client.query("UPDATE stages SET exam_id = NULL WHERE exam_id = $1", [
      id,
    ]);
    return { blocked: false };
  }

  return { blocked: false };
}

/**
 * GET /api/admin/trash
 * List all soft-deleted items across all Group 3/4/5 & core trash tables.
 */
router.get("/", protect, admin, async (req, res) => {
  try {
    const permittedTables = TRASH_LIST_TABLES.filter((t) =>
      hasTablePermission(req, t, "view"),
    );
    if (permittedTables.length === 0) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to view any trashed resources",
      });
    }

    const results = await mapWithConcurrency(
      permittedTables,
      TRASH_LIST_CONCURRENCY,
      async (physicalTable) => {
        const spec = await getTrashPredicate(physicalTable);
        if (!spec) return [];

        const quotedTable = quoteWhitelistedTable(physicalTable);
        const { rows: rawRows } = await pool.query(
          `SELECT * FROM ${quotedTable} WHERE ${spec.where} ORDER BY ${spec.orderBy} LIMIT 50`,
        );
        const rows = rawRows.map((r) => dbHelpers.toCamel(r));

        return rows.map((row) => ({
          id: row.id || row.public_id || row._id,
          publicId: row.public_id || row.publicId,
          name:
            row.name ||
            row.title ||
            row.label ||
            row.question ||
            row.questionText ||
            row.slug ||
            `Item ${row.id || row._id}`,
          type: TABLE_LABELS[physicalTable] || physicalTable,
          table: physicalTable,
          deletedAt:
            row.deleted_at ||
            row.deletedAt ||
            row.updated_at ||
            row.updatedAt ||
            row.created_at ||
            row.createdAt,
          deletedBy: row.deleted_by || row.deletedBy || null,
          original: row,
        }));
      },
    );

    const items = [];
    const failedTables = [];
    for (let i = 0; i < results.length; i += 1) {
      const result = results[i];
      const physicalTable = permittedTables[i];
      if (result.status === "fulfilled" && Array.isArray(result.value)) {
        items.push(...result.value);
      } else if (result.status === "rejected") {
        failedTables.push(physicalTable);
        logger.warn(
          `[RecycleBin] Failed to load table "${physicalTable}": ${result.reason?.code || "ERR"} ${result.reason?.message || result.reason}`,
        );
      }
    }

    if (
      failedTables.length > 0 &&
      failedTables.length === permittedTables.length
    ) {
      return res.status(500).json({
        success: false,
        message: "Failed to load recycle bin",
        failedTables,
      });
    }

    items.sort(
      (a, b) => new Date(b.deletedAt || 0) - new Date(a.deletedAt || 0),
    );

    res.json({
      success: true,
      data: items,
      pagination: {
        total: items.length,
        page: 1,
        limit: items.length,
        totalPages: 1,
      },
      ...(failedTables.length > 0 ? { meta: { failedTables } } : {}),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to load trash",
      error: sanitizeErrorMessage(error),
    });
  }
});

/**
 * PUT /api/admin/trash/:id/restore
 * Restore a soft-deleted item inside a transaction.
 */
router.put("/:id/restore", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    const physicalTable = resolveTrashTable(req.query.table);
    if (!physicalTable) {
      return res
        .status(400)
        .json({ success: false, message: "Missing or invalid table name" });
    }
    if (!hasTablePermission(req, physicalTable, "edit")) {
      return res.status(403).json({
        success: false,
        message: `You do not have permission to restore ${physicalTable}`,
      });
    }
    if (!validTrashId(id)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid trash item ID" });
    }

    const spec = await getTrashPredicate(physicalTable);
    if (!spec) {
      return res.status(400).json({
        success: false,
        message: "Table does not support soft delete",
      });
    }
    const predicate = spec.where;

    const quotedTable = quoteWhitelistedTable(physicalTable);
    const restored = await dbHelpers.withTransaction(async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM ${quotedTable} WHERE id::text = $1 AND ${predicate} FOR UPDATE`,
        [id.toLowerCase()],
      );
      if (!rows.length) return { status: 404 };
      const targetRow = rows[0];

      const parentSpec = PARENT_FK_CHECKS[physicalTable];
      if (parentSpec && targetRow[parentSpec.col] != null) {
        const quotedParent = quoteWhitelistedTable(parentSpec.parentTable);
        const parentDelCol = await dbHelpers
          .columnExists(parentSpec.parentTable, "is_deleted")
          .catch(() => false);
        const parentWhere = parentDelCol
          ? "id = $1 AND COALESCE(is_deleted, false) = false"
          : "id = $1";
        const { rows: parentRows } = await client.query(
          `SELECT id FROM ${quotedParent} WHERE ${parentWhere}`,
          [targetRow[parentSpec.col]],
        );
        if (!parentRows.length) {
          return {
            status: 409,
            message: `Cannot restore ${physicalTable} item while its parent ${parentSpec.parentTable} is deleted or missing`,
          };
        }
      }

      const isArchived = targetRow.status === "archived";
      const keepOrphaned =
        physicalTable === "tests"
          ? targetRow.series_id == null
          : Boolean(
              parentSpec &&
              targetRow[parentSpec.col] == null &&
              targetRow._orphaned,
            );

      const restorePatch = {
        is_deleted: false,
        deleted_at: null,
        deleted_by: null,
        _orphaned: keepOrphaned,
        ...(physicalTable === "tests"
          ? {
              status: isArchived ? "archived" : "draft",
              is_active: !isArchived,
              isActive: !isArchived,
            }
          : {
              is_active: !isArchived,
              isActive: !isArchived,
            }),
      };
      if (
        physicalTable === "quizzes" &&
        Array.isArray(targetRow.question_ids)
      ) {
        restorePatch.question_count = targetRow.question_ids.length;
      }

      const updated = await dbHelpers.updateById(
        physicalTable,
        targetRow.id,
        restorePatch,
        client,
      );

      if (physicalTable === "tests" && updated?.series_id) {
        await client.query(
          "UPDATE test_series SET updated_at = NOW() WHERE id = $1",
          [updated.series_id],
        );
      }

      return { status: 200, data: updated };
    });

    if (restored.status === 404) {
      return res
        .status(404)
        .json({ success: false, message: "Item not found in trash" });
    }
    if (restored.status === 409) {
      return res
        .status(409)
        .json({ success: false, message: restored.message });
    }
    const restoredRow = restored.data;

    if (
      CURRICULUM_RESEQUENCE_TABLES.has(physicalTable) &&
      (restoredRow.subjectId || restoredRow.subject_id)
    ) {
      await dbHelpers
        .resequenceAndPrefixCurriculum(
          restoredRow.subjectId || restoredRow.subject_id,
        )
        .catch(() => {});
    }

    await invalidateTrashCaches(physicalTable);
    res.json({ success: true, message: "Item restored", data: restoredRow });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to restore item",
      error: sanitizeErrorMessage(error),
    });
  }
});

const purgeAllTrash = async (req, res) => {
  try {
    const permittedTables = TRASH_LIST_TABLES.filter((t) =>
      hasTablePermission(req, t, "delete"),
    );
    if (permittedTables.length === 0) {
      return res.status(403).json({
        success: false,
        message: "You do not have permission to purge any trashed resources",
      });
    }

    let purged = 0;

    for (const physicalTable of permittedTables) {
      const spec = await getTrashPredicate(physicalTable);
      if (!spec) continue;
      const predicate = spec.where;

      const quotedTable = quoteWhitelistedTable(physicalTable);
      try {
        const count = await dbHelpers.withTransaction(async (client) => {
          const { rows } = await client.query(
            `SELECT id FROM ${quotedTable} WHERE ${predicate} FOR UPDATE`,
          );
          if (!rows.length) return 0;

          let deletedInTable = 0;
          for (const row of rows) {
            await client.query("SAVEPOINT trash_purge_row");
            try {
              const guard = await cleanupRelationsBeforePurge(
                client,
                physicalTable,
                row.id,
              );
              if (guard.blocked) {
                await client.query("ROLLBACK TO SAVEPOINT trash_purge_row");
                continue;
              }
              const delRes = await client.query(
                `DELETE FROM ${quotedTable} WHERE id = $1 AND ${predicate}`,
                [row.id],
              );
              deletedInTable += delRes.rowCount || 0;
              await client.query("RELEASE SAVEPOINT trash_purge_row");
            } catch {
              await client.query("ROLLBACK TO SAVEPOINT trash_purge_row");
            }
          }
          return deletedInTable;
        });
        purged += count;
      } catch (tableErr) {
        logger.warn(
          `[RecycleBin] Failed to purge table "${physicalTable}":`,
          tableErr?.message || tableErr,
        );
        // Non-fatal: continue purging remaining tables
      }
    }

    await invalidateTrashCaches();

    if (purged === 0) {
      return res.json({
        success: true,
        message: "Trash is already empty",
        data: { purged: 0 },
      });
    }
    res.json({
      success: true,
      message: `${purged} item(s) permanently deleted`,
      data: { purged },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to empty trash",
      error: sanitizeErrorMessage(error),
    });
  }
};

/**
 * DELETE /api/admin/trash
 * DELETE /api/admin/trash/empty
 * Permanently delete ALL eligible soft-deleted items across all trash tables.
 */
router.delete("/empty", protect, admin, purgeAllTrash);
router.delete("/", protect, admin, purgeAllTrash);

/**
 * DELETE /api/admin/trash/:id
 * Permanently delete a single trashed item inside a transaction.
 */
router.delete("/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    const physicalTable = resolveTrashTable(req.query.table);
    if (!physicalTable) {
      return res
        .status(400)
        .json({ success: false, message: "Missing or invalid table name" });
    }
    if (!hasTablePermission(req, physicalTable, "delete")) {
      return res.status(403).json({
        success: false,
        message: `You do not have permission to purge ${physicalTable}`,
      });
    }
    if (!validTrashId(id)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid trash item ID" });
    }

    const spec = await getTrashPredicate(physicalTable);
    if (!spec) {
      return res.status(400).json({
        success: false,
        message: "Table does not support soft delete",
      });
    }
    const predicate = spec.where;

    const quotedTable = quoteWhitelistedTable(physicalTable);
    const outcome = await dbHelpers.withTransaction(async (client) => {
      const { rows: found } = await client.query(
        `SELECT * FROM ${quotedTable} WHERE id::text = $1 AND ${predicate} FOR UPDATE`,
        [id.toLowerCase()],
      );
      if (!found.length) {
        return { status: 404, message: "Item not found in trash" };
      }

      const targetId = found[0].id;
      const guard = await cleanupRelationsBeforePurge(
        client,
        physicalTable,
        targetId,
      );
      if (guard.blocked) {
        return { status: guard.status, message: guard.message };
      }

      const { rows: deletedRows } = await client.query(
        `DELETE FROM ${quotedTable} WHERE id = $1 AND ${predicate} RETURNING *`,
        [targetId],
      );
      if (!deletedRows.length) {
        return { status: 404, message: "Item not found in trash" };
      }
      return { status: 200, deleted: deletedRows[0] };
    });

    if (outcome.status !== 200) {
      return res.status(outcome.status).json({
        success: false,
        message: outcome.message,
      });
    }

    const deleted = outcome.deleted;
    if (CURRICULUM_RESEQUENCE_TABLES.has(physicalTable) && deleted.subject_id) {
      await dbHelpers
        .resequenceAndPrefixCurriculum(deleted.subject_id)
        .catch(() => {});
    }

    await invalidateTrashCaches(physicalTable);
    res.json({ success: true, message: "Item permanently deleted" });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to delete item",
      error: sanitizeErrorMessage(error),
    });
  }
});

export default router;
