import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import logger from "../../infrastructure/logger/logger.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { PUBLIC_PYP_CACHE_NAMESPACE } from "../../modules/tests/publicPypScope.js";
import {
  appendTestQuestionPlacements,
  retireTestQuestionPlacements,
  syncTestPlacementStats,
  activeQuestionPlacementSql,
  testQuestionPlacementFilter,
  testQuestionPlacementJoin,
} from "../../modules/tests/questionPlacements.js";

const router = express.Router();

router.use(protect);
router.use(admin);

const MAX_BULK_IDS = 200;
const isInternalId = (value) =>
  Number.isInteger(value) && value > 0 && value <= 2147483647;
const invalidatePlacementCaches = () =>
  Promise.allSettled([
    invalidateResponseCache("admin-questions-stats"),
    invalidateResponseCache("admin-tests-list"),
    invalidateResponseCache("tests-list-v2"),
    invalidateResponseCache("public-stats-v2"),
    invalidateResponseCache(PUBLIC_PYP_CACHE_NAMESPACE),
  ]).catch(() => {});

const invalidateLearnerSeriesCounts = () =>
  Promise.allSettled([
    "series-list-v2", "series-detail", "user-enrolled-series",
    "public-stats-v2", "public-search-v2", "tests-tag-v2",
    PUBLIC_PYP_CACHE_NAMESPACE,
  ].map((namespace) => invalidateResponseCache(namespace)));

const TEST_SERIES_ALLOWED_UPDATE_FIELDS = new Set([
  "name",
  "title",
  "description",
  "slug",
  "isActive",
  "isPro",
  "stages",
  "orderIndex",
  "sortOrder",
  "category",
  "tags",
]);

const filterBulkAllowed = (body, allowed) =>
  Object.fromEntries(Object.entries(body).filter(([k]) => allowed.has(k)));

// Read-modify-write for a batch of series rows. Reads and writes are each
// dispatched as a single wave (the pg pool bounds concurrency) instead of
// being awaited row by row; each row's update stays independent.
const mutateSeriesBatch = async (ids, buildUpdate) => {
  const seriesList = await Promise.all(
    ids.map((id) => dbHelpers.findById("testSeries", id)),
  );
  const updates = seriesList
    .map((series, index) =>
      series ? { id: ids[index], data: buildUpdate(series) } : null,
    )
    .filter(Boolean);
  await Promise.all(
    updates.map(({ id, data }) => dbHelpers.updateById("testSeries", id, data)),
  );
  return updates.length;
};

// ===== TEST SERIES BULK OPERATIONS =====
router.post("/test-series/bulk-operation", async (req, res) => {
  try {
    const { operation, ...payload } = req.body || {};
    const seriesIds = req.body?.series_ids ?? req.body?.seriesIds;

    if (!Array.isArray(seriesIds) || seriesIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "seriesIds array is required",
      });
    }

    if (seriesIds.length > MAX_BULK_IDS) {
      return res.status(400).json({
        success: false,
        message: `Cannot operate on more than ${MAX_BULK_IDS} series at once`,
      });
    }

    const filteredPayload = filterBulkAllowed(
      payload,
      TEST_SERIES_ALLOWED_UPDATE_FIELDS,
    );

    let updatedCount = 0;

    switch (operation) {
      case "bulk-update": {
        // Rows are independent: dispatch every update together and let the
        // pg pool bound concurrency instead of awaiting them one at a time.
        const updateResults = await Promise.all(
          seriesIds.map((id) =>
            dbHelpers.updateById("testSeries", id, filteredPayload),
          ),
        );
        updatedCount = updateResults.filter(Boolean).length;
        await Promise.allSettled([
          invalidateResponseCache("admin-test-series-list"),
          invalidateResponseCache("tests-series-v3"),
          invalidateResponseCache("tests-list-v2"),
          invalidateResponseCache("res:public:test-series:"),
        ]).catch(() => {});
        break;
      }

      case "bulk-delete": {
        const runTx =
          typeof dbHelpers.withTransaction === "function"
            ? dbHelpers.withTransaction.bind(dbHelpers)
            : async (cb) => cb(dbHelpers.pool);
        updatedCount = await runTx(async (client) => {
          // Soft-delete every series first (one wave on the shared client),
          // then orphan their tests in a second wave. Both stay inside the
          // same transaction, so a failure still rolls the whole batch back.
          const deletedRows = await Promise.all(
            seriesIds.map((id) =>
              dbHelpers.softDelete("testSeries", id, req.user?.id, client),
            ),
          );
          const resolvedIds = deletedRows
            .map((deleted, index) =>
              deleted
                ? Number(deleted._id ?? deleted.id ?? seriesIds[index])
                : null,
            )
            .filter(
              (resolvedId) => Number.isInteger(resolvedId) && resolvedId > 0,
            );
          await Promise.all(
            resolvedIds.map((resolvedId) =>
              client.query(
                `UPDATE tests
                 SET _orphaned = true,
                     _deleted_series_id = $1,
                     orphaned_at = NOW(),
                     status = 'draft',
                     is_live = false,
                     updated_at = NOW()
                 WHERE series_id = $1 AND is_active = true`,
                [resolvedId],
              ),
            ),
          );
          return deletedRows.filter(Boolean).length;
        });
        await Promise.allSettled([
          invalidateResponseCache("admin-test-series-list"),
          invalidateResponseCache("admin-tests-orphaned"),
          invalidateResponseCache("admin-tests-list"),
          invalidateResponseCache("tests-list-v2"),
          invalidateResponseCache("tests-tag-v2"),
          invalidateResponseCache("tests-series-v3"),
          invalidateResponseCache("res:public:test-series:"),
          invalidateResponseCache("public-stats-v2"),
          invalidateResponseCache(PUBLIC_PYP_CACHE_NAMESPACE),
        ]).catch(() => {});
        break;
      }

      case "bulk-toggle-active":
        updatedCount = await mutateSeriesBatch(seriesIds, (series) => ({
          isActive: !series.isActive,
        }));
        await Promise.allSettled([
          invalidateResponseCache("admin-test-series-list"),
          invalidateResponseCache("tests-series-v3"),
          invalidateResponseCache("res:public:test-series:"),
        ]).catch(() => {});
        break;

      case "bulk-toggle-pro":
        updatedCount = await mutateSeriesBatch(seriesIds, (series) => ({
          isPro: !series.isPro,
        }));
        await Promise.allSettled([
          invalidateResponseCache("admin-test-series-list"),
          invalidateResponseCache("tests-series-v3"),
          invalidateResponseCache("res:public:test-series:"),
        ]).catch(() => {});
        break;

      case "bulk-add-stages": {
        const stagesToAdd = payload.stages || [];
        updatedCount = await mutateSeriesBatch(seriesIds, (series) => {
          const existingStages = Array.isArray(series.stages)
            ? series.stages
            : [];
          return { stages: [...new Set([...existingStages, ...stagesToAdd])] };
        });
        await Promise.allSettled([
          invalidateResponseCache("admin-test-series-list"),
          invalidateResponseCache("tests-series-v3"),
          invalidateResponseCache("res:public:test-series:"),
        ]).catch(() => {});
        break;
      }

      case "bulk-remove-stages": {
        const stagesToRemove = payload.stages || [];
        updatedCount = await mutateSeriesBatch(seriesIds, (series) => {
          const existingStages = Array.isArray(series.stages)
            ? series.stages
            : [];
          return {
            stages: existingStages.filter((s) => !stagesToRemove.includes(s)),
          };
        });
        await Promise.allSettled([
          invalidateResponseCache("admin-test-series-list"),
          invalidateResponseCache("tests-series-v3"),
          invalidateResponseCache("res:public:test-series:"),
        ]).catch(() => {});
        break;
      }

      default:
        return res.status(400).json({
          success: false,
          message: `Unknown operation: ${operation}. Supported: bulk-update, bulk-delete, bulk-toggle-active, bulk-toggle-pro, bulk-add-stages, bulk-remove-stages`,
        });
    }

    await invalidateLearnerSeriesCounts();
    res.json({
      success: true,
      message: `${operation} completed for ${updatedCount}/${seriesIds.length} series`,
      data: { updatedCount, totalCount: seriesIds.length },
    });
  } catch (error) {
    logger.error("Test series bulk operation error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// ===== TESTS BULK REASSIGN =====
router.post("/tests/bulk-reassign", async (req, res) => {
  try {
    const { testIds, stageId, testCategoryId, categoryId, subCategory } =
      req.body;
    const testSeriesId =
      req.body.testSeriesId ??
      req.body.test_series_id ??
      req.body.seriesId ??
      req.body.series_id;

    if (!Array.isArray(testIds) || testIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "testIds array is required",
      });
    }

    if (testIds.length > MAX_BULK_IDS) {
      return res.status(400).json({
        success: false,
        message: `Cannot operate on more than ${MAX_BULK_IDS} tests at once`,
      });
    }

    // Validate target references if provided
    if (testSeriesId) {
      const existingSeries = await dbHelpers.findById(
        "testSeries",
        testSeriesId,
      );
      if (!existingSeries) {
        return res.status(400).json({
          success: false,
          message: "Target test series not found",
        });
      }
    }

    if (stageId) {
      const existingStage = await dbHelpers.findById("stages", stageId);
      if (!existingStage) {
        return res.status(400).json({
          success: false,
          message: "Target stage not found",
        });
      }
    }

    if (testCategoryId) {
      const existingCat = await dbHelpers.findById(
        "testCategories",
        testCategoryId,
      );
      if (!existingCat) {
        return res.status(400).json({
          success: false,
          message: "Target test category not found",
        });
      }
    }

    const updateData = {};
    if (testSeriesId !== undefined) updateData.seriesId = testSeriesId;
    if (stageId !== undefined) updateData.stageId = stageId;
    if (testCategoryId !== undefined)
      updateData.testCategoryId = testCategoryId;
    if (categoryId !== undefined) updateData.category = categoryId;
    if (subCategory !== undefined) updateData.subCategory = subCategory;

    // Rows are independent: dispatch every update together and let the pg
    // pool bound concurrency instead of awaiting them one at a time.
    const updateResults = await Promise.all(
      testIds.map((testId) =>
        dbHelpers.updateById("tests", testId, updateData),
      ),
    );
    const updatedCount = updateResults.filter(Boolean).length;

    await Promise.allSettled([
      invalidateResponseCache("admin-tests-list"),
      invalidateResponseCache("admin-test-series-list"),
      invalidateResponseCache("tests-list-v2"),
      invalidateResponseCache("tests-series-v3"),
      invalidateResponseCache("res:public:test-series:"),
      invalidateResponseCache(PUBLIC_PYP_CACHE_NAMESPACE),
    ]).catch(() => {});

    await invalidateLearnerSeriesCounts();
    res.json({
      success: true,
      message: `Reassigned ${updatedCount}/${testIds.length} tests`,
      data: { updatedCount, totalCount: testIds.length, updateData },
    });
  } catch (error) {
    logger.error("Tests bulk reassign error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// ===== QUESTIONS BULK REORDER =====
router.post("/questions/bulk-reorder", async (req, res) => {
  try {
    const testId = req.body?.test_id ?? req.body?.testId;
    const questionOrder = req.body?.question_order ?? req.body?.questionOrder;

    if (!Array.isArray(questionOrder) || questionOrder.length === 0) {
      return res.status(400).json({
        success: false,
        message: "questionOrder array is required",
      });
    }

    if (questionOrder.length > MAX_BULK_IDS) {
      return res.status(400).json({
        success: false,
        message: `Cannot reorder more than ${MAX_BULK_IDS} questions at once`,
      });
    }

    const questionIds = questionOrder.map((item) =>
      Number(item?.questionId ?? item?.id),
    );
    const positions = questionOrder.map((item, index) =>
      Number(item?.orderIndex ?? item?.order ?? index + 1),
    );
    const targetTest = testId == null ? null : Number(testId);
    if (
      !questionIds.every(isInternalId) ||
      new Set(questionIds).size !== questionIds.length ||
      !positions.every(
        (position) =>
          Number.isInteger(position) && position >= 0 && position < 2147483647,
      ) ||
      new Set(positions).size !== positions.length ||
      (targetTest !== null && !isInternalId(targetTest))
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid question IDs, test ID or order positions",
      });
    }

    const invalidIds = await dbHelpers.withTransaction(async (client) => {
      if (targetTest !== null) {
        await client.query("SELECT id FROM tests WHERE id = $1 FOR UPDATE", [
          targetTest,
        ]);
      }
      const { rows } =
        targetTest === null
          ? await client.query(
              `SELECT q.id FROM questions q WHERE q.id = ANY($1::int[])
             AND q.is_active AND NOT COALESCE(q.is_deleted, false)
             AND NOT EXISTS (SELECT 1 FROM test_questions tq WHERE tq.question_id = q.id AND ${activeQuestionPlacementSql()})`,
              [questionIds],
            )
          : await client.query(
              `SELECT q.id FROM questions q ${testQuestionPlacementJoin}
           WHERE q.id = ANY($2::int[]) AND ${testQuestionPlacementFilter}`,
              [targetTest, questionIds],
            );
      const present = new Set(rows.map(({ id }) => id));
      const missing = questionIds.filter((id) => !present.has(id));
      if (missing.length) return missing;

      if (targetTest === null) {
        await client.query(
          `UPDATE questions q SET question_number = ordering.position
           FROM unnest($1::int[], $2::int[]) AS ordering(id, position) WHERE q.id = ordering.id`,
          [questionIds, positions],
        );
      } else {
        await client.query(
          `UPDATE test_questions tq
           SET order_index = ordering.position, question_number = ordering.position
           FROM unnest($2::int[], $3::int[]) AS ordering(id, position)
           WHERE tq.test_id = $1 AND tq.question_id = ordering.id AND ${activeQuestionPlacementSql()}`,
          [
            targetTest,
            questionIds,
            positions.includes(0)
              ? positions.map((position) => position + 1)
              : positions,
          ],
        );
      }
      return [];
    });
    if (invalidIds.length) {
      return res.status(400).json({
        success: false,
        message: `${invalidIds.length} questions do not belong to the selected scope`,
        data: { invalidIds },
      });
    }

    await invalidatePlacementCaches();
    res.json({
      success: true,
      message: `Reordered ${questionOrder.length} questions`,
      data: { reorderedCount: questionOrder.length },
    });
  } catch (error) {
    logger.error("Questions bulk reorder error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// ===== QUESTION CONVERSION (Practice ↔ Test) =====
router.post("/questions/:id/convert", async (req, res) => {
  try {
    const { id } = req.params;
    const toPractice = req.body?.to_practice ?? req.body?.toPractice;
    const toTest = req.body?.to_test ?? req.body?.toTest;
    const testId = req.body?.test_id ?? req.body?.testId;

    // Determine target state
    const shouldBePractice = toPractice === true || toTest === false;

    const questionId = Number(id);
    const targetTest = testId == null ? null : Number(testId);
    if (
      !isInternalId(questionId) ||
      (targetTest !== null && !isInternalId(targetTest))
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid question or test ID" });
    }

    const result = await dbHelpers.withTransaction(async (client) => {
      if (targetTest !== null) {
        const target = await client.query(
          "SELECT id FROM tests WHERE id = $1 AND NOT COALESCE(is_deleted, false) FOR UPDATE",
          [targetTest],
        );
        if (!target.rows.length) return null;
      }
      const {
        rows: [question],
      } = await client.query(
        `UPDATE questions SET is_practice = $1, updated_at = NOW()
         WHERE id = $2 AND NOT COALESCE(is_deleted, false) RETURNING *`,
        [shouldBePractice, questionId],
      );
      if (!question || targetTest === null) return question;
      const write = shouldBePractice
        ? retireTestQuestionPlacements
        : appendTestQuestionPlacements;
      await write(client, targetTest, [questionId]);
      await syncTestPlacementStats(client, targetTest);
      return question;
    });

    if (!result) {
      return res
        .status(404)
        .json({ success: false, message: "Question or test not found" });
    }

    await invalidatePlacementCaches();
    res.json({
      success: true,
      message: `Question converted to ${shouldBePractice ? "practice" : "test"} question`,
      data: result,
    });
  } catch (error) {
    logger.error("Question conversion error:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to convert question" });
  }
});

// Bulk convert practice/test questions
router.post("/questions/bulk-convert", async (req, res) => {
  try {
    const questionIds = req.body?.question_ids ?? req.body?.questionIds;
    const toPractice = req.body?.to_practice ?? req.body?.toPractice;

    if (!Array.isArray(questionIds) || questionIds.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "questionIds array is required" });
    }

    if (questionIds.length > MAX_BULK_IDS) {
      return res.status(400).json({
        success: false,
        message: `Cannot convert more than ${MAX_BULK_IDS} questions at once`,
      });
    }

    const isPractice = toPractice === true;
    const placeholders = questionIds.map((_, i) => `$${i + 1}`).join(",");

    await dbHelpers.pool.query(
      `UPDATE questions SET is_practice = $${questionIds.length + 1} WHERE id IN (${placeholders})`,
      [...questionIds, isPractice],
    );

    await invalidatePlacementCaches();

    res.json({
      success: true,
      message: `Converted ${questionIds.length} questions to ${isPractice ? "practice" : "test"} questions`,
      data: { converted: questionIds.length },
    });
  } catch (error) {
    logger.error("Bulk conversion error:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to convert questions" });
  }
});

// ===== UNIFIED CONTENT VIEW: Chapter Resources =====
router.get("/chapters/:id/resources", async (req, res) => {
  try {
    const chapterId = parseInt(req.params.id, 10);
    if (!Number.isInteger(chapterId) || chapterId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid chapter ID" });
    }

    // Fetch chapter from physical table subject_chapters
    const chapterResult = await dbHelpers.pool.query(
      `SELECT id, study_material_id, title, slug, description, icon, video_count,
              pdf_count, test_count, duration, order_index, is_active, created_at,
              updated_at, unit_id, stage_ids, public_id_uuid, public_id, is_deleted,
              deleted_by, deleted_at, subject_id, _orphaned
       FROM subject_chapters
       WHERE id = $1 AND COALESCE(is_deleted, false) = false`,
      [chapterId],
    );

    if (chapterResult.rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Chapter not found" });
    }

    // Fetch ALL topics belonging to this chapter
    const topicsResult = await dbHelpers.pool.query(
      `SELECT id, name
       FROM subject_topics
       WHERE chapter_id = $1 AND COALESCE(is_deleted, false) = false
       ORDER BY order_index ASC, id ASC`,
      [chapterId],
    );
    const topicIds = (topicsResult.rows || [])
      .map((t) => Number(t.id))
      .filter((tid) => Number.isInteger(tid) && tid > 0);
    const topicNamesLower = [
      ...new Set(
        (topicsResult.rows || [])
          .map((t) =>
            String(t.name || "")
              .trim()
              .toLowerCase(),
          )
          .filter(Boolean),
      ),
    ];

    // Fetch videos, PDFs, and topic tests belonging to this chapter or any of its topics
    const [videosResult, pdfsResult, testsResult] = await Promise.all([
      dbHelpers.pool.query(
        `SELECT id, study_material_id, chapter_id, title, slug, description, video_url,
                thumbnail, duration, order_index, is_pro, is_active, created_at, updated_at,
                display_order, topic_id, is_deleted, deleted_at, deleted_by, public_id_uuid, public_id
         FROM subject_videos
         WHERE COALESCE(is_deleted, false) = false
           AND (chapter_id = $1 OR (cardinality($2::int[]) > 0 AND topic_id = ANY($2::int[])))
         ORDER BY COALESCE(display_order, order_index, 0) ASC, created_at DESC`,
        [chapterId, topicIds],
      ),
      dbHelpers.pool.query(
        `SELECT id, study_material_id, chapter_id, title, slug, description, pdf_url,
                file_size, pages, order_index, is_pro, is_active, created_at, updated_at,
                display_order, topic_id, is_deleted, deleted_at, deleted_by, thumbnail
         FROM subject_pdfs
         WHERE COALESCE(is_deleted, false) = false
           AND (chapter_id = $1 OR (cardinality($2::int[]) > 0 AND topic_id = ANY($2::int[])))
         ORDER BY COALESCE(display_order, order_index, 0) ASC, created_at DESC`,
        [chapterId, topicIds],
      ),
      dbHelpers.pool.query(
        `SELECT id, study_material_id, chapter_id, test_id, test_type, order_index,
                is_active, created_at, display_order, topic_id, updated_at, is_deleted,
                deleted_at, deleted_by
         FROM topic_tests
         WHERE COALESCE(is_deleted, false) = false
           AND (chapter_id = $1 OR (cardinality($2::int[]) > 0 AND topic_id = ANY($2::int[])))
         ORDER BY COALESCE(display_order, order_index, 0) ASC, created_at DESC`,
        [chapterId, topicIds],
      ),
    ]);

    // Fetch quizzes linked via chapter_id, topic_id IN (...), or ALL topic names in this chapter
    const hasQuizChapterId =
      typeof dbHelpers.columnExists === "function"
        ? await dbHelpers
            .columnExists("quizzes", "chapter_id")
            .catch(() => false)
        : false;
    const hasQuizTopicId =
      typeof dbHelpers.columnExists === "function"
        ? await dbHelpers.columnExists("quizzes", "topic_id").catch(() => false)
        : false;

    const quizOrConditions = [];
    const quizParams = [];
    if (hasQuizChapterId) {
      quizParams.push(chapterId);
      quizOrConditions.push(`chapter_id = $${quizParams.length}`);
    }
    if (hasQuizTopicId && topicIds.length > 0) {
      quizParams.push(topicIds);
      quizOrConditions.push(`topic_id = ANY($${quizParams.length}::int[])`);
    }
    if (topicNamesLower.length > 0) {
      quizParams.push(topicNamesLower);
      quizOrConditions.push(
        `LOWER(TRIM(COALESCE(topic, ''))) = ANY($${quizParams.length}::text[])`,
      );
    }

    const quizzesResult =
      quizOrConditions.length > 0
        ? await dbHelpers.pool.query(
            `SELECT id, title, description, subject, topic, difficulty, question_ids,
                    duration, passing_score, is_pro, is_active, "order", instructions,
                    is_public, shuffle_questions, show_answers, created_by, deleted_at,
                    created_at, updated_at, public_id_uuid, public_id, slug, category,
                    total_questions, total_marks, status, metadata, question_count,
                    is_deleted, deleted_by
             FROM quizzes
             WHERE COALESCE(is_deleted, false) = false
               AND (${quizOrConditions.join(" OR ")})
             ORDER BY COALESCE("order", 0) ASC, id DESC
             LIMIT 100`,
            quizParams,
          )
        : { rows: [] };

    // Notes are PDFs with type='note' or keywords match
    const noteKeywords = [
      "note",
      "notes",
      "handout",
      "class note",
      "lecture note",
    ];
    const notesResult = pdfsResult.rows.filter((pdf) => {
      const pdfType = (
        pdf.type ||
        pdf.pdf_type ||
        pdf.file_type ||
        ""
      ).toLowerCase();
      if (["note", "notes", "handout"].includes(pdfType)) return true;
      const hay =
        `${pdf.title || ""} ${pdf.description || ""} ${pdf.slug || ""}`.toLowerCase();
      return noteKeywords.some((kw) => hay.includes(kw));
    });

    res.json({
      success: true,
      data: {
        chapter: chapterResult.rows[0],
        resources: {
          videos: videosResult.rows,
          pdfs: pdfsResult.rows,
          notes: notesResult,
          tests: testsResult.rows,
          quizzes: quizzesResult.rows,
        },
        counts: {
          videos: videosResult.rows.length,
          pdfs: pdfsResult.rows.length,
          notes: notesResult.length,
          tests: testsResult.rows.length,
          quizzes: quizzesResult.rows.length,
        },
      },
    });
  } catch (error) {
    logger.error("Chapter resources error:", error);
    res
      .status(500)
      .json({ success: false, message: "Failed to fetch chapter resources" });
  }
});

export default router;
