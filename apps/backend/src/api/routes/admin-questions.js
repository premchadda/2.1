import express from "express";
import {
  activeQuestionPlacementSql,
  primaryQuestionTestSql,
  listActiveQuestionPlacements,
  updateQuestionPlacementLinks,
  testQuestionPlacementFilter,
  testQuestionPlacementJoin,
  testQuestionDisplayOrder,
  getTestQuestionPlacementSql,
  appendTestQuestionPlacements,
  retireTestQuestionPlacements,
  syncTestPlacementStats,
} from "../../modules/tests/questionPlacements.js";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { Question, Test } from "../../data/models/index.js";
import { memoryUpload as bulkQuestionUpload } from "../../infrastructure/storage/upload.js";
import { resolveAssetAccessUrl } from "../../infrastructure/storage/storageProvider.js";
import { parseAssetId } from "../../shared/utils/parseAssetId.js";
import { mapBulkRowToQuestionPayload } from "../../shared/utils/bulkRowMappers.js";
import {
  parseCSVBuffer,
  parseJSONBuffer,
  parseSpreadsheetBuffer,
  extractQuestionsFromParsedJSON,
} from "../../services/import/enhancedImporter.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logger from "../../infrastructure/logger/logger.js";
import { emitBroadcastEvent } from "../../infrastructure/events/eventBus.js";

import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { invalidatePracticeCaches } from "../../utils/cache.js";
import { reviewSubmissionLimiter } from "../../middleware/reviewLimiter.js";
import { moderationService } from "../../services/core/moderationService.js";
import { predictQuestionDifficulty } from "../../modules/questions/questionDifficulty.service.js";
import questionBuilderService from "../../modules/questions/questionBuilder.service.js";
import questionControllerRouter from "../../modules/questions/question.controller.js";
import { readQuestionRelationships } from "../../modules/questions/questionRelationships.service.js";
import {
  getQuestionCorrectOptionIds,
  getQuestionOptionIds,
  reconcileQuestionAnswerIds,
  reconcileQuestionOptionIds,
} from "../../modules/questions/questionOptionIdentity.js";
import {
  getQuestionResponseType,
  getStoredResponseKey,
  isMultipleChoiceKey,
  normalizeScorerOption,
} from "../../shared/utils/scoreAttempt.js";

const router = express.Router();
router.use(protect);
router.use(admin);

const invalidateQuestionCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("admin-questions-stats"),
    invalidateResponseCache("admin-tests-list"),
    invalidateResponseCache("tests-list-v2"),
    invalidateResponseCache("public-stats-v2"),
    invalidatePracticeCaches(),
  ]).catch(() => {});
};

const checkQuestionVersionConflict = (question, rawExpectedVersion) => {
  if (
    rawExpectedVersion === undefined ||
    rawExpectedVersion === null ||
    rawExpectedVersion === ""
  ) {
    return null;
  }
  const expected = Number(rawExpectedVersion);
  const current = Number(question?.version ?? 1);
  if (!Number.isInteger(expected) || expected !== current) {
    return {
      status: 409,
      body: {
        success: false,
        code: "VERSION_CONFLICT",
        message: `Question has been modified by another user (expected version ${rawExpectedVersion}, current version ${current})`,
        expectedVersion: rawExpectedVersion,
        currentVersion: current,
      },
    };
  }
  return null;
};

const deriveSubjectIdFromTaxonomy = async (payload, existing = {}) => {
  const explicitSubjectId = payload.subjectId ?? payload.subject_id;
  if (explicitSubjectId !== undefined) {
    if (explicitSubjectId !== null && payload.subject === undefined) {
      payload.subject = explicitSubjectId;
    }
    return;
  }

  if (
    payload.subject !== undefined &&
    payload.subject !== null &&
    payload.subject !== ""
  ) {
    const numSubj = safeParseInt(payload.subject);
    if (numSubj !== null) {
      payload.subject = numSubj;
      payload.subject_id = numSubj;
      payload.subjectId = numSubj;
      return;
    }
    try {
      const { rows } = await pool.query(
        `SELECT id FROM subjects WHERE LOWER(name) = LOWER($1) OR LOWER(slug) = LOWER($1) LIMIT 1`,
        [String(payload.subject).trim()],
      );
      if (rows?.[0]?.id) {
        payload.subject = rows[0].id;
        payload.subject_id = rows[0].id;
        payload.subjectId = rows[0].id;
        return;
      }
    } catch {
      // Non-fatal in mocked or pre-schema setups
    }
  }

  const chapterId =
    payload.chapterId ??
    payload.chapter_id ??
    existing.chapterId ??
    existing.chapter_id ??
    null;
  const topicId =
    payload.topicId ??
    payload.topic_id ??
    existing.topicId ??
    existing.topic_id ??
    null;
  const subtopicId =
    payload.subtopicId ??
    payload.subtopic_id ??
    existing.subtopicId ??
    existing.subtopic_id ??
    null;

  const taxonomyProvided =
    payload.chapterId !== undefined ||
    payload.chapter_id !== undefined ||
    payload.topicId !== undefined ||
    payload.topic_id !== undefined ||
    payload.subtopicId !== undefined ||
    payload.subtopic_id !== undefined;

  if (!taxonomyProvided && (existing.subjectId || existing.subject_id)) return;
  if (!chapterId && !topicId && !subtopicId) return;

  try {
    const { rows } = await pool.query(
      `SELECT COALESCE(c.subject_id, u.subject_id, t.subject_id) AS derived_subject_id
       FROM (SELECT $1::int AS chap_id, $2::int AS top_id, $3::int AS sub_id) inp
       LEFT JOIN subject_subtopics st ON st.id = inp.sub_id
       LEFT JOIN subject_topics t ON t.id = COALESCE(inp.top_id, st.topic_id)
       LEFT JOIN subject_chapters c ON c.id = COALESCE(inp.chap_id, t.chapter_id)
       LEFT JOIN subject_units u ON u.id = c.unit_id
       LIMIT 1`,
      [
        safeParseInt(chapterId),
        safeParseInt(topicId),
        safeParseInt(subtopicId),
      ],
    );
    const derived = safeParseInt(rows?.[0]?.derived_subject_id);
    if (derived !== null) {
      payload.subject_id = derived;
      payload.subjectId = derived;
      if (payload.subject === undefined || payload.subject === null) {
        payload.subject = derived;
      }
    }
  } catch {
    // Non-fatal when mocked or table columns differ
  }
};

const runInTransaction = async (fn) => {
  if (typeof dbHelpers.withTransaction === "function") {
    return dbHelpers.withTransaction(fn);
  }
  return fn(pool);
};

const getQuestionTaxonomyError = async (payload, existing = {}) => {
  const idFields = [
    ["chapter_id", "chapterId"],
    ["topic_id", "topicId"],
    ["subtopic_id", "subtopicId"],
  ];
  if (!idFields.flat().some((key) => Object.hasOwn(payload, key))) return null;
  const [chapterId, topicId, subtopicId] = idFields.map(([snake, camel]) => {
    if (Object.hasOwn(payload, snake)) return payload[snake];
    if (Object.hasOwn(payload, camel)) return payload[camel];
    return existing[snake] ?? existing[camel] ?? null;
  });
  if (subtopicId && !topicId)
    return "Select a topic before selecting a subtopic";
  if (!topicId || (!chapterId && !subtopicId)) return null;

  const { rows } = await pool.query(
    `SELECT t.chapter_id, s.topic_id AS subtopic_parent_id
     FROM subject_topics t
     LEFT JOIN subject_subtopics s ON s.id = $2
     WHERE t.id = $1`,
    [topicId, subtopicId],
  );
  const path = rows[0];
  if (chapterId && String(path?.chapter_id) !== String(chapterId)) {
    return "The selected topic does not belong to the selected chapter";
  }
  if (subtopicId && String(path?.subtopic_parent_id) !== String(topicId)) {
    return "The selected subtopic does not belong to the selected topic";
  }
  return null;
};

// Helper: Synchronize test statistics (total_questions, total_marks)
const syncTestStats = async (testId, client = null) => {
  if (!testId) return;
  const db = client || pool;
  try {
    const statsResult = await db.query(
      `SELECT COUNT(*) as q_count, SUM(COALESCE(tq.marks, q.marks, 0)) as total_marks
       FROM questions q
       ${testQuestionPlacementJoin}
       WHERE ${testQuestionPlacementFilter}`,
      [testId],
    );

    if (statsResult.rows.length > 0) {
      const { q_count, total_marks } = statsResult.rows[0];
      await db.query(
        `UPDATE tests 
         SET total_questions = $1, total_marks = $2 
         WHERE id = $3`,
        [parseInt(q_count, 10), parseFloat(total_marks || 0), testId],
      );
      logger.info(
        `[Stats Sync] Test ${testId} updated: ${q_count} questions, ${total_marks} marks`,
      );
    } else {
      await db.query(
        "UPDATE tests SET total_questions = 0, total_marks = 0 WHERE id = $1",
        [testId],
      );
    }
  } catch (error) {
    if (client) throw error;
    logger.error(`[Stats Sync] Error updating test ${testId}:`, error.message);
  }
};

// Helper: Synchronize test_questions junction table (propagates DB errors so callers/transactions roll back)
const syncTestQuestionsJunction = async (
  testId,
  questionId,
  payload = {},
  client = null,
) => {
  if (!testId || !questionId) return;
  const db = client || pool;
  const marks = payload.marks ?? payload.points ?? null;
  const negativeMarks = payload.negative_marks ?? payload.negativeMarks ?? null;
  const sectionSpecified =
    Object.hasOwn(payload, "section_id") || Object.hasOwn(payload, "sectionId");
  const sectionId = payload.section_id ?? payload.sectionId ?? null;
  const existing = await db.query(
    "SELECT id FROM test_questions WHERE test_id = $1 AND question_id = $2",
    [testId, questionId],
  );
  if (existing.rows.length > 0) {
    if (marks !== null || negativeMarks !== null || sectionSpecified) {
      await db.query(
        `UPDATE test_questions
         SET marks = COALESCE($3, marks),
             negative_marks = COALESCE($4, negative_marks),
             section_id = CASE WHEN $5 THEN $6 ELSE section_id END
         WHERE test_id = $1 AND question_id = $2`,
        [testId, questionId, marks, negativeMarks, sectionSpecified, sectionId],
      );
    }
  } else {
    const maxOrder = await db.query(
      `SELECT COALESCE(MAX(${testQuestionDisplayOrder}), 0) AS max_idx
       FROM questions q ${testQuestionPlacementJoin}
       WHERE ${testQuestionPlacementFilter} AND q.id <> $2`,
      [testId, questionId],
    );
    const nextIdx = parseInt(maxOrder.rows[0]?.max_idx || 0, 10) + 1;
    await db.query(
      `INSERT INTO test_questions (
        test_id, question_id, order_index, question_number, marks, negative_marks, section_id
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        testId,
        questionId,
        nextIdx,
        nextIdx,
        marks ?? 2,
        negativeMarks ?? 0.5,
        sectionId,
      ],
    );
  }
};

// Valid fields for question updates
const VALID_QUESTION_FIELDS = new Set([
  "subtopicId",
  "subtopic_id",
  "sectionId",
  "section_id",
  "questionText",
  "question_text",
  "questionTextHi",
  "question_text_hi",
  "directions",
  "directions_hi",
  "directionsHi",
  "questionFormat",
  "question_format",
  "explanation",
  "explanationHi",
  "explanation_hi",
  "hint",
  "options",
  "optionsHi",
  "options_hi",
  "option_ids",
  "correct_option_ids",
  "correctAnswer",
  "correct_answer",
  "correctOption",
  "correct_option",
  "marks",
  "negativeMarks",
  "negative_marks",
  "difficulty",
  "section",
  "topic",
  "type",
  "status",
  "category",
  "tags",
  "chapter",
  "image",
  "imageUrl",
  "testId",
  "test_id",
  "testid",
  "categoryId",
  "category_id",
  "subCategoryId",
  "sub_category_id",
  "seriesId",
  "series_id",
  "testSeriesId",
  "test_series_id",
  "studyMaterialId",
  "study_material_id",
  "chapterId",
  "chapter_id",
  "topicId",
  "topic_id",
  "quizId",
  "quiz_id",
  "subject",
  "subjectId",
  "subject_id",
  "imageAssetId",
  "image_asset_id",
  "passageId",
  "passage_id",
  "isActive",
  "is_active",
  "isPractice",
  "is_practice",
  "questionNumber",
  "question_number",
  "order",
  "orderIndex",
  "order_index",
  "createdBy",
  "created_by",
]);

const INTEGER_FIELDS = new Set([
  "subtopicId",
  "subtopic_id",
  "sectionId",
  "section_id",
  "testId",
  "test_id",
  "testid",
  "categoryId",
  "category_id",
  "subCategoryId",
  "sub_category_id",
  "seriesId",
  "series_id",
  "testSeriesId",
  "test_series_id",
  "studyMaterialId",
  "study_material_id",
  "chapterId",
  "chapter_id",
  "topicId",
  "topic_id",
  "quizId",
  "quiz_id",
  "subjectId",
  "subject_id",
  "imageAssetId",
  "image_asset_id",
  "passageId",
  "passage_id",
  "questionNumber",
  "question_number",
  "order",
  "orderIndex",
  "order_index",
  "createdBy",
  "created_by",
]);

const FLOAT_FIELDS = new Set(["marks", "negativeMarks", "negative_marks"]);

const safeParseInt = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isNaN(parsed) ? null : parsed;
};

const safeParseFloat = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number.parseFloat(value);
  return Number.isNaN(parsed) ? null : parsed;
};

const getTestSeriesId = (source = {}) =>
  source.testSeriesId ??
  source.test_series_id ??
  source.seriesId ??
  source.series_id ??
  null;

const normalizeQuestionPayloadForDb = (data = {}, index = 0) => {
  const payload = { ...data };
  const testSeriesId = getTestSeriesId(payload);

  delete payload.testSeriesId;
  delete payload.test_series_id;

  if (
    testSeriesId !== null &&
    testSeriesId !== undefined &&
    testSeriesId !== ""
  ) {
    payload.seriesId = testSeriesId;
    payload.series_id = testSeriesId;
  }

  // Sync subject & subject_id cleanly (P0-05)
  const rawSubjectId = Object.hasOwn(payload, "subject_id")
    ? payload.subject_id
    : Object.hasOwn(payload, "subjectId")
      ? payload.subjectId
      : undefined;
  if (rawSubjectId !== undefined) {
    payload.subject_id = rawSubjectId;
    if (!Object.hasOwn(payload, "subject") || payload.subject === undefined) {
      payload.subject = rawSubjectId;
    }
  } else if (
    Object.hasOwn(payload, "subject") &&
    payload.subject !== undefined
  ) {
    const parsedSubj = safeParseInt(payload.subject);
    if (parsedSubj !== null) {
      payload.subject = parsedSubj;
      payload.subject_id = parsedSubj;
    } else if (payload.subject === null) {
      payload.subject_id = null;
    } else {
      delete payload.subject;
    }
  }
  delete payload.subjectId;

  // Ensure question_number is an integer (satisfying NOT NULL constraint on questions.question_number)
  const rawQNum =
    payload.question_number ??
    payload.questionNumber ??
    payload.q_order ??
    payload.id;
  const qNum = Number(rawQNum);
  payload.question_number =
    Number.isFinite(qNum) && qNum > 0 ? Math.floor(qNum) : index + 1;
  delete payload.questionNumber;

  // Normalize correct_option for MCQ (integer), MSQ (array), or numerical (string/number)
  const rawCorrOpt = Object.hasOwn(payload, "correct_option")
    ? payload.correct_option
    : payload.correctOption;
  if (Array.isArray(rawCorrOpt)) {
    payload.correct_option = rawCorrOpt;
  } else if (
    typeof rawCorrOpt === "string" &&
    (rawCorrOpt.includes(",") ||
      rawCorrOpt.includes("-") ||
      isNaN(Number(rawCorrOpt)))
  ) {
    payload.correct_option = rawCorrOpt;
  } else if (rawCorrOpt === null) {
    // BUGFIX (first-option-marked-correct): persist an explicit NULL so the
    // DB DEFAULT 0 cannot fabricate "Option A is correct" for unknown answers.
    payload.correct_option = null;
  } else if (rawCorrOpt !== undefined) {
    const corrOpt = Number(rawCorrOpt);
    // Numeric/descriptive answers may legitimately be negative; option
    // indices cannot. BUGFIX: unknown/invalid values became 0 (Option A)
    // here — store NULL instead so the audit module can flag them.
    const isOptionIndex =
      payload.type !== "numeric" && payload.type !== "descriptive";
    payload.correct_option =
      Number.isFinite(corrOpt) && (!isOptionIndex || corrOpt >= 0)
        ? corrOpt
        : null;
  }
  delete payload.correctOption;

  // Normalize question_text
  if (!payload.question_text && payload.questionText) {
    payload.question_text = payload.questionText;
  }
  delete payload.questionText;

  return payload;
};

const withOptionIds = (question) => {
  const storedKey = getStoredResponseKey(question);
  return {
    ...question,
    ...(storedKey != null
      ? { correctOption: storedKey, correct_option: storedKey }
      : {}),
    optionIds: getQuestionOptionIds(question),
    correctOptionIds: getQuestionCorrectOptionIds(question),
  };
};

const setOptionIdentity = (previous, payload, submittedIds) => {
  const oldSource = previous.sourceConfig ?? previous.source_config;
  const source = {
    ...(oldSource && typeof oldSource === "object" && !Array.isArray(oldSource)
      ? oldSource
      : {}),
  };
  let changed = false;

  if (
    submittedIds !== undefined ||
    ["options", "optionsHi", "options_hi"].some((key) =>
      Object.hasOwn(payload, key),
    )
  ) {
    const updated = {
      options: payload.options ?? previous.options,
      optionsHi:
        payload.optionsHi ??
        payload.options_hi ??
        previous.optionsHi ??
        previous.options_hi,
    };
    const { ids, error } = reconcileQuestionOptionIds(
      previous,
      updated,
      submittedIds,
    );
    if (error) return error;
    source.questionOptionIdentity = { version: 1, ids };
    payload.option_ids = ids;
    changed = true;
  }

  const answerField = [
    "correct_option",
    "correctOption",
    "correct_answer",
    "correctAnswer",
  ].find((key) => Object.hasOwn(payload, key));
  const responseQuestion = {
    questionType:
      payload.questionType ??
      payload.question_type ??
      payload.type ??
      previous.questionType ??
      previous.question_type,
    type:
      payload.type ??
      payload.questionType ??
      payload.question_type ??
      previous.type,
    options: payload.options ?? previous.options,
    optionsHi:
      payload.optionsHi ??
      payload.options_hi ??
      previous.optionsHi ??
      previous.options_hi,
  };
  const responseType = getQuestionResponseType(responseQuestion);
  const multiAnswer = isMultipleChoiceKey(responseQuestion);
  if (answerField && (responseType !== "choice" || multiAnswer)) {
    const answer = multiAnswer
      ? normalizeScorerOption(payload[answerField])
      : payload[answerField];
    if (
      answer != null &&
      !["number", "string"].includes(typeof answer) &&
      !(responseType === "boolean" && typeof answer === "boolean") &&
      !(multiAnswer && Array.isArray(answer))
    ) {
      return "The answer must be a single value of the expected response type";
    }
    source.correctAnswerValue = answer;
    payload.correct_option =
      Number.isInteger(answer) && answer >= -2147483648 && answer <= 2147483647
        ? answer
        : null;
    delete payload.correctAnswer;
    delete payload.correct_answer;
    changed = true;
  } else if (
    responseType === "choice" &&
    !multiAnswer &&
    Object.hasOwn(source, "correctAnswerValue")
  ) {
    delete source.correctAnswerValue;
    changed = true;
  }
  if (responseType === "choice") {
    const answerSource = { ...source };
    delete answerSource.questionAnswerIdentity;
    const answerQuestion = {
      ...responseQuestion,
      correctOption:
        payload.correct_option ??
        previous.correctOption ??
        previous.correct_option,
      correctAnswer:
        payload.correctAnswer ??
        previous.correctAnswer ??
        previous.correct_answer,
      sourceConfig: answerSource,
    };
    const { ids: answerIds, error: answerError } = reconcileQuestionAnswerIds(
      answerQuestion,
      payload.correct_option_ids,
    );
    if (answerError) return answerError;
    payload.correct_option_ids = answerIds.length
      ? multiAnswer
        ? answerIds
        : answerIds.slice(0, 1)
      : null;
    if (payload.correct_option_ids) {
      source.questionAnswerIdentity = {
        version: 1,
        ids: payload.correct_option_ids,
      };
    } else {
      delete source.questionAnswerIdentity;
    }
    changed = true;
  } else if (Object.hasOwn(payload, "correct_option_ids")) {
    delete payload.correct_option_ids;
  }
  if (changed) payload.source_config = source;
  return null;
};

// Map bulk row to question payload is imported from shared utils

// Fetch questions with relations (JOINs for asset URLs and subject names)
const fetchQuestionsWithRelations = async (
  filters = {},
  limit = 1000,
  offset = 0,
) => {
  try {
    const whereClauses = ["COALESCE(q.is_deleted, false) = false"];
    if (filters.status && filters.status !== "all") {
      if (filters.status === "inactive") {
        whereClauses.push("q.is_active = false");
      } else if (filters.status === "active") {
        whereClauses.push("q.is_active = true");
      } else {
        whereClauses.push(`LOWER(COALESCE(q.status, '')) = $${1}`);
      }
    } else if (!filters.includeInactive) {
      whereClauses.push("q.is_active = true");
    }
    const params = [];
    if (
      filters.status &&
      !["all", "inactive", "active"].includes(filters.status)
    ) {
      params.push(String(filters.status).toLowerCase());
    }
    let paramIndex = params.length + 1;

    if (filters._orphaned) {
      whereClauses.push("q._orphaned = true");
    }
    if (filters.isPractice === true) {
      whereClauses.push("q.is_practice = true");
    } else if (filters.isPractice === false) {
      whereClauses.push("(q.is_practice = false OR q.is_practice IS NULL)");
    }
    if (filters.testId) {
      whereClauses.push(`EXISTS (
        SELECT 1 FROM test_questions link WHERE link.question_id = q.id
          AND link.test_id = $${paramIndex} AND ${activeQuestionPlacementSql("link")}
      )`);
      params.push(filters.testId);
      paramIndex++;
    }
    if (filters.categoryId) {
      whereClauses.push(`q.category_id = $${paramIndex}`);
      params.push(filters.categoryId);
      paramIndex++;
    }

    const whereSql = whereClauses.join(" AND ");

    const query = `
      SELECT q.*, t.id AS test_id,
             s.name as subjectName,
             t.title as testTitle,
             a.url as imageUrl
      FROM questions q
      LEFT JOIN subjects s ON (
        s.id = q.subject_id
        OR (q.subject IS NOT NULL AND q.subject::text ~ '^[0-9]+$' AND s.id = q.subject::text::int)
        OR (q.subject IS NOT NULL AND NOT (q.subject::text ~ '^[0-9]+$') AND LOWER(s.name) = LOWER(q.subject::text))
      )
      LEFT JOIN tests t ON t.id = ${primaryQuestionTestSql()}
      LEFT JOIN assets a ON q.image_asset_id = a.id AND a.is_active = true
      WHERE ${whereSql}
      ORDER BY q.question_number ASC, q.id ASC
      LIMIT $${paramIndex} OFFSET $${paramIndex + 1}
    `;

    params.push(limit, offset);
    const result = await pool.query(query, params);
    return result.rows;
  } catch (error) {
    logger.error("[Questions] Error fetching with relations:", error.message);
    return [];
  }
};

// ===== QUESTIONS MANAGEMENT =====

// GET /api/admin/questions/stats - Aggregated question bank statistics
router.get(
  "/questions/stats",
  responseCache("admin-questions-stats", 60),
  async (req, res) => {
    try {
      const [statsResult, categoryBreakdown] = await Promise.all([
        pool.query(`
        SELECT 
          COUNT(*)::int AS total_questions,
          COUNT(*) FILTER (WHERE is_active = true)::int AS active_questions,
          COUNT(*) FILTER (WHERE is_active = false OR status = 'draft')::int AS draft_questions,
          COUNT(*) FILTER (WHERE type = 'mcq')::int AS mcq_questions,
          COUNT(*) FILTER (WHERE is_practice = true)::int AS practice_questions,
          COUNT(*) FILTER (WHERE _orphaned = true)::int AS orphaned_questions
        FROM questions
        WHERE COALESCE(is_deleted, false) = false
      `),
        pool.query(`
        SELECT 
          COALESCE(tc.name, q.category, 'Uncategorized') AS category_name,
          COUNT(*)::int AS count
        FROM questions q
        LEFT JOIN tests t ON t.id = ${primaryQuestionTestSql()}
          AND COALESCE(t.is_deleted, false) = false
          AND COALESCE(t.is_active, true) = true
        LEFT JOIN test_categories tc ON t.test_category_id = tc.id
        WHERE q.is_active = true AND COALESCE(q.is_deleted, false) = false
        GROUP BY 1
        ORDER BY 2 DESC
      `),
      ]);

      res.json({
        success: true,
        data: {
          overview: statsResult.rows[0] || {},
          categories: categoryBreakdown.rows || [],
        },
      });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

// GET /api/admin/questions - List questions with server-side pagination
router.get("/questions", async (req, res) => {
  try {
    const page = parseInt(req.query.page, 10) || 1;
    const isTargetedQuery =
      req.query.export === "true" ||
      !!(req.query.quizId || req.query.quiz_id || req.query.ids);
    const maxLimit = isTargetedQuery ? 1000 : 100;
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 50, 1),
      maxLimit,
    );
    const offset = (page - 1) * limit;
    const search = req.query.search || "";

    const includeInactive =
      String(
        req.query.includeInactive ?? req.query.include_inactive ?? "",
      ).toLowerCase() === "true";
    const statusFilter = req.query.status
      ? String(req.query.status).trim().toLowerCase()
      : "";

    const whereClauses = ["COALESCE(q.is_deleted, false) = false"];
    const params = [];
    let paramIdx = 1;

    if (statusFilter && statusFilter !== "all") {
      if (statusFilter === "inactive") {
        whereClauses.push("q.is_active = false");
      } else if (statusFilter === "active") {
        whereClauses.push("q.is_active = true");
      } else if (statusFilter === "draft") {
        whereClauses.push(
          "(q.is_active = false OR LOWER(COALESCE(q.status, '')) = 'draft')",
        );
      } else {
        whereClauses.push(`LOWER(COALESCE(q.status, '')) = $${paramIdx}`);
        params.push(statusFilter);
        paramIdx++;
      }
    } else if (!includeInactive) {
      whereClauses.push("q.is_active = true");
    }

    const isPracticeFilter =
      req.query.isPractice ??
      (req.query.category === "practice" ? "true" : undefined);
    if (isPracticeFilter === "true") {
      whereClauses.push("q.is_practice = true");
    } else if (isPracticeFilter === "false") {
      whereClauses.push("(q.is_practice = false OR q.is_practice IS NULL)");
    }

    if (req.query.category && req.query.category !== "practice") {
      whereClauses.push(`q.category = $${paramIdx}`);
      params.push(req.query.category);
      paramIdx++;
    }

    const reqSubjectId = safeParseInt(
      req.query.subjectId ?? req.query.subject_id,
    );
    if (reqSubjectId !== null) {
      whereClauses.push(
        `(q.subject_id = $${paramIdx} OR (q.subject IS NOT NULL AND q.subject::text ~ '^[0-9]+$' AND q.subject::text::int = $${paramIdx}))`,
      );
      params.push(reqSubjectId);
      paramIdx++;
    }
    const reqChapterId = safeParseInt(
      req.query.chapterId ?? req.query.chapter_id,
    );
    if (reqChapterId !== null) {
      whereClauses.push(`q.chapter_id = $${paramIdx}`);
      params.push(reqChapterId);
      paramIdx++;
    }
    const reqTopicId = safeParseInt(req.query.topicId ?? req.query.topic_id);
    if (reqTopicId !== null) {
      whereClauses.push(`q.topic_id = $${paramIdx}`);
      params.push(reqTopicId);
      paramIdx++;
    }
    const reqSubtopicId = safeParseInt(
      req.query.subtopicId ?? req.query.subtopic_id,
    );
    if (reqSubtopicId !== null) {
      whereClauses.push(`q.subtopic_id = $${paramIdx}`);
      params.push(reqSubtopicId);
      paramIdx++;
    }
    if (req.query.difficulty && req.query.difficulty !== "all") {
      whereClauses.push(`LOWER(COALESCE(q.difficulty, '')) = $${paramIdx}`);
      params.push(String(req.query.difficulty).trim().toLowerCase());
      paramIdx++;
    }
    if (req.query.type && req.query.type !== "all") {
      whereClauses.push(`LOWER(COALESCE(q.type, '')) = $${paramIdx}`);
      params.push(String(req.query.type).trim().toLowerCase());
      paramIdx++;
    }

    const reqTestId = req.query.testId || req.query.test_id;
    let placement = null;
    let placementTestRef = null;
    if (reqTestId) {
      let numericTestId = reqTestId;
      if (!/^\d+$/.test(String(reqTestId))) {
        const { rows } = await pool.query(
          "SELECT id FROM tests WHERE public_id = $1 LIMIT 1",
          [reqTestId],
        );
        if (!rows[0]) {
          return res.json({
            success: true,
            data: [],
            pagination: { page, limit, totalCount: 0, totalPages: 0 },
          });
        }
        numericTestId = rows[0].id;
      }
      placementTestRef = `$${paramIdx}`;
      placement = getTestQuestionPlacementSql(placementTestRef, {
        includeInactive:
          includeInactive || Boolean(statusFilter && statusFilter !== "active"),
      });
      whereClauses.push(placement.filter);
      params.push(numericTestId);
      paramIdx++;
    }

    const excludeTestId = safeParseInt(
      req.query.excludeTestId ?? req.query.exclude_test_id,
    );
    if (excludeTestId !== null) {
      whereClauses.push(
        `NOT EXISTS (
          SELECT 1 FROM test_questions tqe
          WHERE tqe.question_id = q.id AND tqe.test_id = $${paramIdx}
            AND COALESCE(tqe.is_active, true) AND NOT COALESCE(tqe.is_deleted, false)
        )`,
      );
      params.push(excludeTestId);
      paramIdx++;
    }

    const reqSeriesId =
      req.query.testSeriesId ||
      req.query.seriesId ||
      req.query.test_series_id ||
      req.query.series_id;
    if (reqSeriesId) {
      let numericSeriesId = reqSeriesId;
      if (!/^\d+$/.test(String(reqSeriesId))) {
        const { rows } = await pool.query(
          "SELECT id FROM test_series WHERE public_id = $1 LIMIT 1",
          [reqSeriesId],
        );
        if (rows[0]) numericSeriesId = rows[0].id;
      }
      whereClauses.push(
        `(q.series_id = $${paramIdx} OR q.test_series_id = $${paramIdx})`,
      );
      params.push(numericSeriesId);
      paramIdx++;
    }

    const reqQuizId = req.query.quizId || req.query.quiz_id;
    if (reqQuizId) {
      let numericQuizId = reqQuizId;
      if (!/^\d+$/.test(String(reqQuizId))) {
        const { rows } = await pool.query(
          "SELECT id FROM quizzes WHERE public_id = $1 LIMIT 1",
          [reqQuizId],
        );
        if (rows[0]) numericQuizId = rows[0].id;
      }
      whereClauses.push(
        `(q.quiz_id = $${paramIdx} OR EXISTS (SELECT 1 FROM quizzes qz WHERE qz.id = $${paramIdx} AND q.id = ANY(COALESCE(qz.question_ids, ARRAY[]::integer[]))))`,
      );
      params.push(numericQuizId);
      paramIdx++;
    }

    if (req.query.ids) {
      const idList = String(req.query.ids)
        .split(",")
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => !isNaN(n));
      if (idList.length > 0) {
        whereClauses.push(`q.id = ANY($${paramIdx})`);
        params.push(idList);
        paramIdx++;
      }
    }

    if (search) {
      whereClauses.push(
        `(q.question_text ILIKE $${paramIdx} OR q.explanation ILIKE $${paramIdx})`,
      );
      params.push(`%${search}%`);
      paramIdx++;
    }

    const whereSql = whereClauses.join(" AND ");

    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS c FROM questions q ${placement?.join ?? ""} WHERE ${whereSql}`,
      params,
    );
    const totalCount = countResult.rows[0]?.c ?? 0;

    const includeFamily = req.query.includeFamily === "true";
    const orderByClause = placement
      ? `${placement.order} NULLS LAST, q.id`
      : "q.id DESC";

    const query = `
      SELECT q.*,
             ${
               placement
                 ? `
               ${placementTestRef}::int AS test_id,
               ${placement.number} AS question_number,
               ${placement.order} AS order_index,
               ${placement.sectionId} AS section_id,
               COALESCE(tq.marks, q.marks) AS marks,
               COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks,
             `
                 : "t.id AS test_id,"
             }
             ${includeFamily ? "qv.family_id AS family_id," : ""}
             s.name as subjectName,
             t.title as testTitle,
             a.url as imageUrl
      FROM questions q
      ${placement?.join ?? ""}
      ${includeFamily ? "LEFT JOIN LATERAL (SELECT family_id FROM question_variants WHERE question_id = q.id ORDER BY id LIMIT 1) qv ON true" : ""}
      LEFT JOIN subjects s ON (
        s.id = q.subject_id
        OR (q.subject IS NOT NULL AND q.subject::text ~ '^[0-9]+$' AND s.id = q.subject::text::int)
        OR (q.subject IS NOT NULL AND NOT (q.subject::text ~ '^[0-9]+$') AND LOWER(s.name) = LOWER(q.subject::text))
      )
      LEFT JOIN tests t ON ${placementTestRef ?? primaryQuestionTestSql()} = t.id
      LEFT JOIN assets a ON q.image_asset_id = a.id AND a.is_active = true
      WHERE ${whereSql}
      ORDER BY ${orderByClause}
      LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
    `;
    params.push(limit, offset);
    const result = await pool.query(query, params);

    const normalized = result.rows.map((q) => ({
      ...withOptionIds(q),
      testSeriesId: getTestSeriesId(q),
      isPractice: q.isPractice ?? q.is_practice ?? false,
    }));

    res.json({
      success: true,
      data: normalized,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit),
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Admin-only read-only preview for tests whose authoritative questions are
// immutable JSON objects. Never invent database question IDs or placements.
router.get("/questions/file-preview/:testId", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const test = await Test.findByIdentifier(req.params.testId);
    if (!test || test.isDeleted === true || test.is_deleted === true) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    if ((test.contentSource ?? test.content_source) !== "json-file") {
      return res.status(409).json({
        success: false,
        message: "This test uses the database question bank.",
      });
    }

    const testId = test.id ?? test._id;
    const storedPath = test.contentPath ?? test.content_path ?? "";
    const legacyPath = /^(?:storage\/)?tests\/([1-9]\d*)\.json$/.exec(
      storedPath,
    );
    if (legacyPath && String(testId) !== legacyPath[1]) {
      throw new Error("Stored test identity mismatch");
    }
    const { fetchQuestionsFromJsonFile } =
      await import("../../modules/tests/test.helpers.js");
    const questions = await fetchQuestionsFromJsonFile(test);
    if (
      questions.some(
        (question) =>
          question.testId != null && String(question.testId) !== String(testId),
      )
    ) {
      throw new Error("Stored question identity mismatch");
    }
    const declaredCount = Number(
      test.totalQuestions ?? test.total_questions ?? 0,
    );
    if (declaredCount > 0 && questions.length === 0) {
      return res.status(503).json({
        success: false,
        message: "The saved JSON returned no questions. Check test storage.",
      });
    }

    const pageParam = Number(req.query.page ?? 1);
    const limitParam = Number(req.query.limit ?? 20);
    const page =
      Number.isSafeInteger(pageParam) && pageParam > 0 ? pageParam : 1;
    const limit = Number.isSafeInteger(limitParam)
      ? Math.min(Math.max(limitParam, 1), 100)
      : 20;
    const sectionFilter =
      typeof req.query.section === "string" ? req.query.section : "";
    const sections = new Map();
    const rows = questions.map((question, index) => {
      const section = question.section || "General";
      sections.set(section, (sections.get(section) || 0) + 1);
      // Keep the file-local preview identity separate from DB question IDs.
      // Only display fields are returned; no storage paths or source metadata.
      return {
        previewKey: `file:${index + 1}`,
        readOnly: true,
        contentSource: "json-file",
        section,
        questionNumber: question.questionNumber ?? index + 1,
        questionText: question.questionText ?? "",
        questionTextHi: question.questionTextHi ?? "",
        options: question.options ?? [],
        optionsHi: question.optionsHi ?? [],
        optionIds: question.optionIds ?? null,
        correctOption: question.correctOption ?? null,
        correctOptionIds: question.correctOptionIds ?? null,
        explanation: question.explanation ?? "",
        explanationHi: question.explanationHi ?? "",
        directions: question.directions ?? null,
        directionsHi: question.directionsHi ?? null,
        passage: question.passage ?? null,
        passageHi: question.passageHi ?? null,
        passageTitle: question.passageTitle ?? null,
        questionFormat: question.questionFormat ?? null,
        type: question.type,
        difficulty: question.difficulty,
        marks: question.marks,
        negativeMarks: question.negativeMarks,
        imageUrl: question.imageUrl ?? null,
      };
    });
    const matching = sectionFilter
      ? rows.filter((row) => row.section === sectionFilter)
      : rows;
    const totalCount = matching.length;
    const start = (page - 1) * limit;
    return res.json({
      success: true,
      data: matching.slice(start, start + limit),
      totalQuestions: questions.length,
      declaredQuestions: declaredCount,
      sections: [...sections].map(([name, count]) => ({ name, count })),
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit),
      },
    });
  } catch (error) {
    // Avoid returning storage keys, credentials or raw provider errors.
    logger.warn(
      { code: error.code },
      "Could not read JSON test question preview",
    );
    return res.status(503).json({
      success: false,
      message: "Could not read the saved JSON. Retry or check test storage.",
    });
  }
});

// GET /api/admin/questions/orphaned - List orphaned questions
router.get("/questions/orphaned", async (req, res) => {
  try {
    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const limit = Math.min(
      Math.max(Number.isFinite(rawLimit) ? rawLimit : 1000, 1),
      2000,
    );
    const offset = Math.max(Number.isFinite(rawOffset) ? rawOffset : 0, 0);

    const countRows = await pool.query(
      "SELECT COUNT(*)::int AS c FROM questions WHERE _orphaned = true AND is_active = true AND COALESCE(is_deleted, false) = false",
    );
    const total = countRows.rows[0]?.c ?? 0;

    const questions = await fetchQuestionsWithRelations(
      { _orphaned: true, isActive: true, isDeleted: false },
      limit,
      offset,
    );

    res.json({
      success: true,
      data: questions.map(withOptionIds),
      total,
      limit,
      offset,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Keep placement history for any attempt or future restore, while updating every test's totals.
const moveQuestionToTrash = (questionId, userId) =>
  runInTransaction(async (client) => {
    const deleted = await dbHelpers.softDelete(
      "questions",
      questionId,
      userId,
      client,
    );
    if (!deleted) return null;
    const { rows } = await client.query(
      `SELECT tq.test_id FROM test_questions tq
       WHERE tq.question_id = $1 AND ${activeQuestionPlacementSql()}
       ORDER BY tq.test_id`,
      [deleted.id ?? deleted._id],
    );
    for (const { test_id: testId } of rows)
      await syncTestPlacementStats(client, testId);
    return deleted;
  });

// DELETE /api/admin/questions/bulk - Bulk delete multiple questions (canonical)
const handleBulkDeleteQuestions = async (req, res) => {
  try {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "No question IDs provided" });
    }
    if (ids.length > 200) {
      return res.status(400).json({
        success: false,
        message: "Cannot delete more than 200 questions at once",
      });
    }

    const deletedIds = [];
    for (const id of ids) {
      try {
        if (await moveQuestionToTrash(id, req.user.id)) deletedIds.push(id);
      } catch (e) {
        logger.error(`Failed to delete question ${id}:`, e.message);
      }
    }

    await invalidateQuestionCaches();
    res.json({ success: true, deleted: deletedIds.length, ids: deletedIds });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
};
router.delete("/questions/bulk", handleBulkDeleteQuestions);
// POST /api/admin/questions/bulk-delete - Alias for clients (e.g. admin-panel)
// that issue bulk deletes via POST; delegates to the canonical DELETE handler.
router.post("/questions/bulk-delete", handleBulkDeleteQuestions);

// GET /api/admin/questions/practice - List practice questions only
router.get("/questions/practice", async (req, res) => {
  try {
    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const limit = Math.min(
      Math.max(Number.isFinite(rawLimit) ? rawLimit : 1000, 1),
      2000,
    );
    const offset = Math.max(Number.isFinite(rawOffset) ? rawOffset : 0, 0);
    const includeInactive =
      String(
        req.query.includeInactive ?? req.query.include_inactive ?? "",
      ).toLowerCase() === "true";
    const statusFilter = req.query.status
      ? String(req.query.status).trim().toLowerCase()
      : "";

    const countConds = [
      "is_practice = true",
      "COALESCE(is_deleted, false) = false",
    ];
    const countParams = [];
    if (statusFilter && statusFilter !== "all") {
      if (statusFilter === "inactive") countConds.push("is_active = false");
      else if (statusFilter === "active") countConds.push("is_active = true");
      else {
        countParams.push(statusFilter);
        countConds.push(`LOWER(COALESCE(status, '')) = $${countParams.length}`);
      }
    } else if (!includeInactive) {
      countConds.push("is_active = true");
    }

    const countRows = await pool.query(
      `SELECT COUNT(*)::int AS c FROM questions WHERE ${countConds.join(" AND ")}`,
      countParams,
    );
    const total = countRows.rows[0]?.c ?? 0;

    const questions = await fetchQuestionsWithRelations(
      { isPractice: true, includeInactive, status: statusFilter || undefined },
      limit,
      offset,
    );
    const normalized = questions.map((q) => ({
      ...withOptionIds(q),
      testSeriesId: getTestSeriesId(q),
      isPractice: q.isPractice ?? q.is_practice ?? false,
    }));

    res.json({ success: true, data: normalized, total, limit, offset });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /api/admin/questions/count-by-test - Get question counts per test
router.get("/questions/count-by-test", async (req, res) => {
  try {
    const result = await pool.query(`
      WITH effective_placements AS (
        SELECT j.test_id, j.question_id FROM test_questions j
        WHERE COALESCE(j.is_active, true) AND COALESCE(j.is_deleted, false) = false

      )
      SELECT t.id as test_id, t.title as test_title, COUNT(q.id) as question_count
      FROM tests t
      LEFT JOIN effective_placements ep ON ep.test_id = t.id
      LEFT JOIN questions q ON q.id = ep.question_id AND q.is_active = true
        AND COALESCE(q.is_deleted, false) = false
      WHERE t.is_active = true AND COALESCE(t.is_deleted, false) = false
      GROUP BY t.id, t.title
      ORDER BY t.title
    `);
    res.json({ success: true, data: result.rows });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /api/admin/questions/export - Export questions to CSV
router.get("/questions/export", async (req, res) => {
  try {
    const { testId, category, difficulty } = req.query;
    const query = { isActive: true };
    if (testId) query.testId = testId;
    if (category) query.category = category;
    if (difficulty) query.difficulty = difficulty;

    const subjects = await dbHelpers.find("subjects");
    const headers = [
      "id",
      "question_text",
      "options",
      "correct_option",
      "explanation",
      "marks",
      "negative_marks",
      "difficulty",
      "type",
      "status",
      "category",
      "tags",
      "test_id",
      "subject",
      "chapter",
      "topic",
      "section",
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="questions_export_${Date.now()}.csv"`,
    );
    const BOM = "\uFEFF";
    res.write(BOM + headers.join(",") + "\n");

    const BATCH_SIZE = 1000;
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const questions = await dbHelpers.find(
        "questions",
        query,
        BATCH_SIZE,
        offset,
      );
      if (questions.length === 0) {
        hasMore = false;
        break;
      }

      const csvRows = [];
      for (const q of questions) {
        const subject = subjects.find(
          (s) => String(s.id) === String(q.subject),
        );
        const row = [
          q._id || q.id,
          `"${(q.questionText || q.question_text || "").replace(/"/g, '""')}"`,
          `"${Array.isArray(q.options) ? q.options.join("|") : ""}"`,
          q.correctOption ?? q.correct_option ?? "",
          `"${(q.explanation || "").replace(/"/g, '""')}"`,
          q.marks ?? "",
          q.negativeMarks ?? q.negative_marks ?? "",
          q.difficulty || "",
          q.type || "mcq",
          q.status || (q.isActive ? "active" : "draft"),
          q.category === "mock" ? "mock-tests" : q.category || "mock-tests",
          Array.isArray(q.tags) ? q.tags.join("+").replace(/"/g, '""') : "",
          q.testId || q.test_id || "",
          subject?.name || "",
          q.chapter || "",
          q.topic || "",
          q.section || "",
        ];
        csvRows.push(row.join(","));
      }
      res.write(csvRows.join("\n") + "\n");
      offset += BATCH_SIZE;
    }
    res.end();
  } catch (error) {
    if (!res.headersSent)
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    else {
      logger.error("Export questions error:", error);
      res.end();
    }
  }
});

// ── Reviewer / Approval (Question Lifecycle) ───────────────────────────────
// FIX (2026-07-11): reviewer/approval logic existed in moderationService +
// an unmounted question.controller.js but was never exposed for questions.
// These routes close that gap using the existing moderationService.

// Reviewer queue: list questions pending review
router.get("/questions/review-queue", async (req, res) => {
  try {
    const pending = await moderationService.listPending("question");
    res.json({ success: true, count: pending.length, data: pending });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post(
  "/questions/:id/submit-for-review",
  reviewSubmissionLimiter,
  async (req, res) => {
    try {
      const result = await moderationService.submitForReview(
        "question",
        req.params.id,
        req.user.id,
      );
      if (result.error)
        return res.status(400).json({ success: false, message: result.error });
      res.json({ success: true, data: result });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

router.put("/questions/:id/review", async (req, res) => {
  try {
    const { decision, notes } = req.body;
    const result = await moderationService.review(
      "question",
      req.params.id,
      decision,
      req.user.id,
      notes,
    );
    if (result.error)
      return res.status(400).json({ success: false, message: result.error });
    await invalidateQuestionCaches();
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// ── Difficulty Prediction (Question Lifecycle) ──────────────────────────────
// FIX (2026-07-11): difficulty was manual + static taxonomy only. This adds a
// heuristic predictor (feature-based + topic historical accuracy) and endpoints to
// preview/apply a predicted difficulty per question.

router.post("/questions/bulk/predict-difficulty", async (req, res) => {
  try {
    const { ids = [], apply = false } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "ids array required" });
    }
    if (ids.length > 200) {
      return res.status(400).json({
        success: false,
        message: "Cannot process more than 200 questions at once",
      });
    }
    // Prefetch numeric question IDs in one query instead of N+1 sequential reads
    const numericIds = [
      ...new Set(
        ids
          .map((id) => (/^\d+$/.test(String(id)) ? Number(id) : null))
          .filter((id) => Number.isInteger(id) && id > 0),
      ),
    ];
    const prefetched = new Map();
    if (numericIds.length > 0) {
      const { rows } = await pool.query(
        "SELECT * FROM questions WHERE id = ANY($1::int[]) AND NOT COALESCE(is_deleted, false)",
        [numericIds],
      );
      for (const row of rows) {
        prefetched.set(String(row.id), dbHelpers.toCamel(row));
      }
    }
    const results = await Promise.all(
      ids.map(async (id) => {
        try {
          const question =
            prefetched.get(String(id)) ||
            (await dbHelpers.findById("questions", id));
          if (!question) return { id, error: "not found" };
          const prediction = await predictQuestionDifficulty(question);
          if (apply) {
            await dbHelpers.updateById("questions", id, {
              difficulty: prediction.level,
            });
          }
          return { id, ...prediction, applied: !!apply };
        } catch (e) {
          return { id, error: sanitizeErrorMessage(e) };
        }
      }),
    );
    if (apply) await invalidateQuestionCaches();
    res.json({ success: true, data: results });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/questions/:id/predict-difficulty", async (req, res) => {
  try {
    const question = await dbHelpers.findById("questions", req.params.id);
    if (!question)
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    const prediction = await predictQuestionDifficulty(question);
    if (req.query.apply === "true" || req.body?.apply) {
      await dbHelpers.updateById("questions", req.params.id, {
        difficulty: prediction.level,
      });
      prediction.applied = true;
      await invalidateQuestionCaches();
    }
    res.json({ success: true, data: prediction });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * GET /api/admin/questions/import-history
 * GET /api/admin/import-history
 * Returns unified question import history from audit_logs and import_logs.
 * Registered BEFORE /questions/:id to avoid parameter shadowing.
 */
const handleGetImportHistory = async (req, res) => {
  try {
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 20, 1),
      100,
    );

    const query = `
      SELECT * FROM (
        SELECT
          a.id::text as id,
          COALESCE(a.action, 'question_import') as action,
          COALESCE(a.details::text, a.description, '') as details,
          a.created_at as "timestamp",
          COALESCE(a.admin_name, a.admin_email, u.email, u.name, 'Admin') as "adminUser"
        FROM audit_logs a
        LEFT JOIN users u ON a.user_id = u.id
        WHERE a.action ILIKE '%import%' OR a.resource ILIKE '%import%' OR a.details::text ILIKE '%import%'
        
        UNION ALL
        
        SELECT
          ('import_' || il.id::text) as id,
          ('import_' || il.source) as action,
          json_build_object(
            'fileName', il.file_name,
            'totalRecords', il.total_records,
            'imported', il.imported,
            'skipped', il.skipped,
            'failed', il.failed,
            'errors', il.errors,
            'metadata', il.metadata
          )::text as details,
          il.created_at as "timestamp",
          COALESCE(u.email, u.name, 'System') as "adminUser"
        FROM import_logs il
        LEFT JOIN users u ON il.imported_by = u.id
      ) unified_history
      ORDER BY "timestamp" DESC
      LIMIT $1
    `;

    let result;
    try {
      result = await pool.query(query, [limit]);
    } catch (dbErr) {
      logger.warn(
        "Import history UNION query failed, falling back to audit_logs only:",
        dbErr?.message,
      );
      const fallbackQuery = `
        SELECT
          a.id::text as id,
          COALESCE(a.action, 'question_import') as action,
          COALESCE(a.details::text, a.description, '') as details,
          a.created_at as "timestamp",
          COALESCE(a.admin_name, a.admin_email, u.email, u.name, 'Admin') as "adminUser"
        FROM audit_logs a
        LEFT JOIN users u ON a.user_id = u.id
        WHERE a.action ILIKE '%import%' OR a.resource ILIKE '%import%' OR a.details::text ILIKE '%import%'
        ORDER BY a.created_at DESC
        LIMIT $1
      `;
      result = await pool.query(fallbackQuery, [limit]);
    }

    res.json({
      success: true,
      data: result.rows,
    });
  } catch (error) {
    logger.error("GET /questions/import-history error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
};

router.get("/questions/import-history", handleGetImportHistory);
router.get("/import-history", handleGetImportHistory);

router.get("/questions/:id/relationships", async (req, res) => {
  try {
    const question = await Question.findByIdentifier(req.params.id);
    if (!question) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    }
    const relationships = await readQuestionRelationships(pool, question);
    res.json({ success: true, data: relationships });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /api/admin/questions/:id - Get single question
router.get("/questions/:id", async (req, res) => {
  try {
    const question = await Question.findByIdentifier(req.params.id);
    if (!question) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    }

    const imageAssetId = parseAssetId(
      question.imageAssetId || question.image_asset_id,
    );
    let imageUrl = null;
    if (imageAssetId) {
      const asset = await dbHelpers.findById("assets", imageAssetId);
      if (asset && asset.isActive !== false) {
        imageUrl = resolveAssetAccessUrl(asset) || asset.url || null;
      }
    }

    let subjectName = null;
    if (question.subject) {
      const subject = await dbHelpers.findById("subjects", question.subject);
      if (subject) subjectName = subject.name || null;
    }

    let passage = null;
    const passageId = question.passageId ?? question.passage_id;
    if (passageId) {
      const row = await dbHelpers.findById("passages", passageId);
      if (row && row.isActive !== false && !row.isDeleted) {
        passage = {
          title: row.title ?? null,
          content: row.content ?? null,
          contentHi: row.contentHi ?? row.content_hi ?? null,
        };
      }
    }

    const placementList = await listActiveQuestionPlacements(
      pool,
      question.id ?? question._id,
    );
    const testIds = placementList.map(({ test_id }) => test_id);
    const primaryTestId = testIds.length === 1 ? testIds[0] : null;
    res.json({
      success: true,
      data: {
        ...withOptionIds(question),
        test_id: primaryTestId,
        testId: primaryTestId,
        testIds,
        imageAssetId,
        imageUrl: imageUrl || question.imageUrl || question.image_url || null,
        subjectName,
        passage: passage?.content ?? null,
        passageHi: passage?.contentHi ?? null,
        passageTitle: passage?.title ?? null,
        isPractice: question.isPractice ?? question.is_practice ?? false,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/questions - Create question
router.post("/questions", async (req, res) => {
  try {
    const filteredBody = {};
    for (const [key, value] of Object.entries(req.body)) {
      if (!VALID_QUESTION_FIELDS.has(key)) continue;
      if (INTEGER_FIELDS.has(key)) {
        filteredBody[key] = safeParseInt(value);
      } else if (FLOAT_FIELDS.has(key)) {
        filteredBody[key] = safeParseFloat(value);
      } else {
        filteredBody[key] = value;
      }
    }
    const payload = {
      ...filteredBody,
      imageAssetId: parseAssetId(
        req.body.imageAssetId || req.body.image_asset_id,
      ),
    };

    const testId = payload.testId || payload.test_id || null;
    if (testId) {
      const existingTest = await dbHelpers.findById("tests", testId);
      if (!existingTest) {
        return res.status(400).json({
          success: false,
          message: "The specified test does not exist",
        });
      }
      const sid = getTestSeriesId(existingTest);
      if (sid != null && sid !== "" && !getTestSeriesId(payload)) {
        payload.testSeriesId = sid;
      }
    }

    if (!payload.questionNumber && !payload.question_number) {
      const qTestId = payload.testId || payload.test_id || null;
      if (qTestId) {
        const maxResult = await pool.query(
          `SELECT COALESCE(MAX(${testQuestionDisplayOrder}), 0) AS max_num
           FROM questions q ${testQuestionPlacementJoin} WHERE ${testQuestionPlacementFilter}`,
          [qTestId],
        );
        payload.questionNumber = parseInt(maxResult.rows[0].max_num, 10) + 1;
      } else {
        const maxResult = await pool.query(
          "SELECT COALESCE(MAX(question_number), 0) as max_num FROM questions WHERE is_active = true",
        );
        payload.questionNumber = parseInt(maxResult.rows[0].max_num, 10) + 1;
      }
    }

    if (payload.status) {
      payload.isActive = payload.status === "active";
    } else if (payload.isActive !== undefined) {
      payload.status = payload.isActive ? "active" : "draft";
    }

    if (payload.category && !payload.category_id) {
      const parsedCatId = parseInt(payload.category, 10);
      if (
        !isNaN(parsedCatId) &&
        String(parsedCatId) === String(payload.category).trim()
      ) {
        payload.category_id = parsedCatId;
      }
    }

    // FIX BUG [Q-MEDIUM]: Only auto-set isPractice if explicitly provided or category is 'practice'
    if (payload.isPractice !== undefined) {
      payload.is_practice = payload.isPractice;
    } else if (payload.category === "practice") {
      payload.isPractice = true;
      payload.is_practice = true;
    } else {
      payload.isPractice = false;
      payload.is_practice = false;
    }

    const taxonomyError = await getQuestionTaxonomyError(payload);
    if (taxonomyError) {
      return res.status(400).json({ success: false, message: taxonomyError });
    }
    await deriveSubjectIdFromTaxonomy(payload);
    const optionError = setOptionIdentity({}, payload, req.body.optionIds);
    if (optionError) {
      return res.status(400).json({ success: false, message: optionError });
    }
    const newQuestion = await runInTransaction(async (client) => {
      const created = await dbHelpers.insertOne(
        "questions",
        normalizeQuestionPayloadForDb(payload),
        client,
      );
      if (testId && created) {
        await syncTestQuestionsJunction(
          testId,
          created.id || created._id,
          payload,
          client,
        );
        await syncTestStats(testId, client);
      }
      return created;
    });
    await invalidateQuestionCaches();
    try {
      emitBroadcastEvent("content:updated", {
        type: "question",
        action: "created",
        questionId: newQuestion.id ?? newQuestion._id,
      });
    } catch {
      /* broadcast non-critical */
    }
    res.status(201).json({ success: true, data: withOptionIds(newQuestion) });
  } catch (error) {
    logger.error("[Questions] Error creating question:", error.message);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/questions/practice - Create practice question (isPractice=true)
router.post("/questions/practice", async (req, res) => {
  try {
    const filteredBody = {};
    for (const [key, value] of Object.entries(req.body)) {
      if (!VALID_QUESTION_FIELDS.has(key)) continue;
      if (INTEGER_FIELDS.has(key)) {
        filteredBody[key] = safeParseInt(value);
      } else if (FLOAT_FIELDS.has(key)) {
        filteredBody[key] = safeParseFloat(value);
      } else {
        filteredBody[key] = value;
      }
    }
    const payload = {
      ...filteredBody,
      imageAssetId: parseAssetId(
        req.body.imageAssetId || req.body.image_asset_id,
      ),
      isPractice: true,
      is_practice: true,
    };

    if (!payload.questionNumber && !payload.question_number) {
      const maxResult = await pool.query(
        "SELECT COALESCE(MAX(question_number), 0) as max_num FROM questions WHERE is_active = true AND is_practice = true",
      );
      payload.questionNumber = parseInt(maxResult.rows[0].max_num, 10) + 1;
    }

    const taxonomyError = await getQuestionTaxonomyError(payload);
    if (taxonomyError) {
      return res.status(400).json({ success: false, message: taxonomyError });
    }
    await deriveSubjectIdFromTaxonomy(payload);
    const optionError = setOptionIdentity({}, payload, req.body.optionIds);
    if (optionError) {
      return res.status(400).json({ success: false, message: optionError });
    }
    const newQuestion = await runInTransaction(async (client) => {
      const created = await dbHelpers.insertOne(
        "questions",
        normalizeQuestionPayloadForDb(payload),
        client,
      );
      const testId = created?.testId || created?.test_id;
      if (testId) {
        await syncTestQuestionsJunction(
          testId,
          created.id || created._id,
          payload,
          client,
        );
        await syncTestStats(testId, client);
      }
      return created;
    });
    await invalidateQuestionCaches();
    res.status(201).json({ success: true, data: withOptionIds(newQuestion) });
  } catch (error) {
    logger.error(
      "[Practice Questions] Error creating question:",
      error.message,
    );
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// PUT /api/admin/questions/reorder - Reorder questions
router.put("/questions/reorder", async (req, res) => {
  try {
    const questionId = req.body.questionId ?? req.body.question_id;
    const fromPosition = req.body.fromPosition ?? req.body.from_position;
    const toPosition = req.body.toPosition ?? req.body.to_position;
    if (!questionId || fromPosition === undefined || toPosition === undefined) {
      return res
        .status(400)
        .json({ success: false, message: "Missing required fields" });
    }

    const from = Number(fromPosition);
    const to = Number(toPosition);
    if (
      !Number.isInteger(from) ||
      !Number.isInteger(to) ||
      from < 0 ||
      to < 0
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid positions" });
    }
    const question = await dbHelpers.findById("questions", questionId);
    if (!question) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    }
    let testId = req.body.testId ?? req.body.test_id;
    if (!testId) {
      const { rows } = await pool.query(
        `SELECT t.test_id FROM test_questions t
         WHERE t.question_id = $1 AND ${activeQuestionPlacementSql("t")}
         ORDER BY t.test_id LIMIT 2`,
        [question.id],
      );
      if (rows.length === 1) testId = rows[0].test_id;
    }
    if (!testId) {
      return res.status(400).json({
        success: false,
        message: "Test ID is required for reordering",
      });
    }

    const reordered = await runInTransaction(async (client) => {
      await client.query("SELECT id FROM tests WHERE id = $1 FOR UPDATE", [
        testId,
      ]);
      const { rows } = await client.query(
        `SELECT q.id FROM questions q ${testQuestionPlacementJoin}
         WHERE ${testQuestionPlacementFilter}
         ORDER BY ${testQuestionDisplayOrder} NULLS LAST, q.id`,
        [testId],
      );
      if (
        from >= rows.length ||
        to >= rows.length ||
        String(rows[from].id) !== String(question.id)
      ) {
        return false;
      }
      const order = rows.map(({ id }) => id);
      const [moved] = order.splice(from, 1);
      order.splice(to, 0, moved);
      await client.query(
        `UPDATE test_questions tq
         SET order_index = ordering.position, question_number = ordering.position
         FROM unnest($2::int[]) WITH ORDINALITY AS ordering(question_id, position)
         WHERE tq.test_id = $1 AND tq.question_id = ordering.question_id
           AND ${activeQuestionPlacementSql()}`,
        [testId, order],
      );
      return true;
    });
    if (!reordered)
      return res
        .status(400)
        .json({ success: false, message: "Invalid positions" });
    await invalidateQuestionCaches();
    res.json({ success: true, message: "Questions reordered successfully" });
  } catch (error) {
    logger.error("[Questions] Error reordering questions:", error.message);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// PUT /api/admin/questions/:id - Update question
router.put("/questions/:id", async (req, res) => {
  try {
    const filteredBody = {};
    for (const [key, value] of Object.entries(req.body)) {
      if (!VALID_QUESTION_FIELDS.has(key)) continue;
      if (INTEGER_FIELDS.has(key)) {
        filteredBody[key] = safeParseInt(value);
      } else if (FLOAT_FIELDS.has(key)) {
        filteredBody[key] = safeParseFloat(value);
      } else {
        filteredBody[key] = value;
      }
    }

    const payload = {
      ...filteredBody,
      imageAssetId: parseAssetId(
        req.body.imageAssetId || req.body.image_asset_id,
      ),
    };

    const FK_FIELDS = [
      "subtopicId",
      "subtopic_id",
      "sectionId",
      "section_id",
      "testId",
      "test_id",
      "passageId",
      "passage_id",
      "categoryId",
      "category_id",
      "chapterId",
      "chapter_id",
      "topicId",
      "topic_id",
      "subject",
      "subjectId",
      "subject_id",
    ];
    Object.keys(payload).forEach((key) => {
      if (payload[key] === undefined) delete payload[key];
      else if (payload[key] === null && !FK_FIELDS.includes(key))
        delete payload[key];
    });

    const existingQuestion = await dbHelpers.findById(
      "questions",
      req.params.id,
    );
    if (!existingQuestion) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    }
    const expectedVersion =
      req.body.expectedVersion ?? req.body.expected_version;
    const versionConflict = checkQuestionVersionConflict(
      existingQuestion,
      expectedVersion,
    );
    if (versionConflict) {
      return res.status(versionConflict.status).json(versionConflict.body);
    }

    const taxonomyError = await getQuestionTaxonomyError(
      payload,
      existingQuestion,
    );
    if (taxonomyError) {
      return res.status(400).json({ success: false, message: taxonomyError });
    }
    await deriveSubjectIdFromTaxonomy(payload, existingQuestion);
    const optionError = setOptionIdentity(
      existingQuestion,
      payload,
      req.body.optionIds,
    );
    if (optionError) {
      return res.status(400).json({ success: false, message: optionError });
    }
    if (
      payload.questionNumber === undefined &&
      payload.question_number === undefined
    ) {
      payload.question_number =
        existingQuestion.questionNumber ?? existingQuestion.question_number;
    }
    payload.version = Number(existingQuestion.version ?? 1) + 1;
    const hasPlacementInput =
      Object.hasOwn(payload, "testId") || Object.hasOwn(payload, "test_id");

    const updated = await runInTransaction(async (client) => {
      if (
        expectedVersion !== undefined &&
        expectedVersion !== null &&
        expectedVersion !== ""
      ) {
        const lockRes = await client.query(
          "SELECT version FROM questions WHERE id = $1 FOR UPDATE",
          [existingQuestion.id ?? req.params.id],
        );
        const dbVer = lockRes?.rows?.[0]?.version;
        if (dbVer !== undefined && Number(dbVer) !== Number(expectedVersion)) {
          const err = new Error(
            `Question has been modified by another user (expected version ${expectedVersion}, current version ${dbVer})`,
          );
          err.statusCode = 409;
          err.code = "VERSION_CONFLICT";
          err.currentVersion = Number(dbVer);
          throw err;
        }
      }
      const updatedRow = await dbHelpers.updateById(
        "questions",
        req.params.id,
        normalizeQuestionPayloadForDb(payload),
        client,
      );
      if (!updatedRow) return null;

      const qId = updatedRow.id || req.params.id;
      const placements = await listActiveQuestionPlacements(client, qId);
      const requestedTestId = updatedRow.testId ?? updatedRow.test_id ?? null;
      const placementTestId = hasPlacementInput
        ? requestedTestId
        : placements.length === 1
          ? placements[0].test_id
          : null;
      const affected = hasPlacementInput
        ? await updateQuestionPlacementLinks(
            client,
            qId,
            placements,
            requestedTestId,
            req.body.placementSourceTestId ?? req.body.placement_source_test_id,
          )
        : placements.map(({ test_id }) => test_id);
      if (placementTestId) {
        await syncTestQuestionsJunction(placementTestId, qId, payload, client);
      }
      for (const testId of affected) await syncTestStats(testId, client);
      await questionBuilderService.createVersion(
        qId,
        updatedRow,
        req.user?.id,
        client,
      );
      return updatedRow;
    });

    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    }

    await invalidateQuestionCaches();
    try {
      emitBroadcastEvent("content:updated", {
        type: "question",
        action: "updated",
        questionId: updated.id ?? updated._id ?? req.params.id,
      });
    } catch {
      /* broadcast non-critical */
    }
    res.json({ success: true, data: withOptionIds(updated) });
  } catch (error) {
    if (error.statusCode === 409) {
      return res.status(409).json({
        success: false,
        code: error.code || "VERSION_CONFLICT",
        message: error.message,
        currentVersion: error.currentVersion,
      });
    }
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// DELETE /api/admin/questions/:id - Delete question
router.delete("/questions/:id", async (req, res) => {
  try {
    const deleted = await moveQuestionToTrash(req.params.id, req.user.id);
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    }
    await invalidateQuestionCaches();
    try {
      emitBroadcastEvent("content:updated", {
        type: "question",
        action: "deleted",
      });
    } catch {
      /* broadcast non-critical */
    }
    res.json({ success: true, message: "Question moved to trash" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/questions/:id/duplicate - Duplicate question
router.post("/questions/:id/duplicate", async (req, res) => {
  try {
    const question = await dbHelpers.findById("questions", req.params.id);
    if (!question) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found" });
    }

    const maxResult = await pool.query(
      "SELECT COALESCE(MAX(question_number), 0) as max_num FROM questions WHERE is_active = true",
    );
    const nextNumber = parseInt(maxResult.rows[0].max_num, 10) + 1;

    const clone = {
      ...question,
      questionNumber: nextNumber,
      question_number: nextNumber,
      status: "draft",
      questionText: `${question.questionText || question.question_text || ""} (Copy)`,
      question_text: `${question.questionText || question.question_text || ""} (Copy)`,
    };
    delete clone._id;
    delete clone.id;
    delete clone.created_at;
    delete clone.updated_at;
    delete clone.testId;
    delete clone.test_id;
    delete clone.sectionId;
    delete clone.section_id;

    delete clone.public_id;
    delete clone.publicId;
    delete clone.public_id_uuid;
    delete clone.publicIdUuid;
    delete clone.sourceConfig;
    const source = question.sourceConfig ?? question.source_config;
    const cloneSource =
      source && typeof source === "object" && !Array.isArray(source)
        ? { ...source }
        : {};
    delete cloneSource.officialPaperId;
    delete cloneSource.officialQuestionId;
    delete cloneSource.officialRevision;
    delete cloneSource.questionOptionIdentity;
    delete cloneSource.questionAnswerIdentity;
    delete cloneSource.correct_option_ids;
    delete cloneSource.correctOptionIds;
    clone.version = 1;
    clone.source_config = {
      ...cloneSource,
      copiedFromQuestionId: question.id ?? question._id,
    };
    setOptionIdentity({}, clone);

    const newQuestion = await dbHelpers.insertOne("questions", clone);
    await invalidateQuestionCaches();
    res.status(201).json({ success: true, data: withOptionIds(newQuestion) });
  } catch (error) {
    logger.error("[Questions] Error duplicating question:", error.message);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// PUT /api/admin/questions/:id/restore - Restore from trash (questions table only)
router.put("/questions/:id/restore", async (req, res) => {
  try {
    const existing = await dbHelpers.findById("questions", req.params.id);
    if (
      !existing ||
      (!existing.is_deleted &&
        !existing.isDeleted &&
        existing.is_active !== false &&
        existing.isActive !== false)
    ) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found in trash" });
    }
    const restored = await runInTransaction(async (client) => {
      const question = await dbHelpers.updateById(
        "questions",
        existing.id,
        {
          is_deleted: false,
          is_active: true,
          isActive: true,
          deleted_by: null,
          deleted_at: null,
        },
        client,
      );
      if (!question) return null;
      const placements = await listActiveQuestionPlacements(
        client,
        existing.id,
      );
      for (const { test_id } of placements)
        await syncTestPlacementStats(client, test_id);
      return question;
    });
    if (!restored) {
      return res
        .status(404)
        .json({ success: false, message: "Question not found in trash" });
    }
    await invalidateQuestionCaches();
    res.json({
      success: true,
      message: "Question restored successfully",
      data: restored,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/questions/bulk - Bulk upload questions
router.post(
  "/questions/bulk",
  bulkQuestionUpload.single("file"),
  async (req, res) => {
    const startTime = new Date().toISOString();
    try {
      const contentType = req.headers["content-type"] || "none";
      const bodyKeys = Object.keys(req.body || {});
      const fileInfo = req.file
        ? {
            originalname: req.file.originalname,
            mimetype: req.file.mimetype,
            size: req.file.size,
          }
        : null;

      logger.info("[Questions Bulk Debug] Incoming request", {
        contentType,
        fileAttached: !!req.file,
        fileInfo,
        bodyKeys,
        questionsType: typeof req.body?.questions,
        isQuestionsArray: Array.isArray(req.body?.questions),
      });

      let normalizedRows = [];
      if (req.file?.buffer) {
        const extension = req.file.originalname
          .toLowerCase()
          .slice(req.file.originalname.lastIndexOf("."));
        if (extension === ".csv") {
          normalizedRows = parseCSVBuffer(req.file.buffer);
        } else if (
          extension === ".json" ||
          req.file.mimetype?.includes("json")
        ) {
          const data = parseJSONBuffer(req.file.buffer);
          normalizedRows = extractQuestionsFromParsedJSON(data);
        } else {
          try {
            const data = parseJSONBuffer(req.file.buffer);
            normalizedRows = extractQuestionsFromParsedJSON(data);
            if (!Array.isArray(normalizedRows) || normalizedRows.length === 0) {
              normalizedRows = await parseSpreadsheetBuffer(req.file.buffer);
            }
          } catch {
            normalizedRows = await parseSpreadsheetBuffer(req.file.buffer);
          }
        }
      } else if (Array.isArray(req.body?.questions)) {
        normalizedRows = req.body.questions;
      } else if (typeof req.body?.questions === "string") {
        try {
          const parsed = JSON.parse(req.body.questions);
          normalizedRows = extractQuestionsFromParsedJSON(parsed);
        } catch (parseErr) {
          logger.warn(
            "[Questions Bulk Debug] Failed to parse stringified req.body.questions JSON:",
            parseErr.message,
          );
        }
      } else if (Array.isArray(req.body)) {
        normalizedRows = req.body;
      }

      if (!Array.isArray(normalizedRows) || normalizedRows.length === 0) {
        const debugInfo = {
          contentType,
          fileAttached: !!req.file,
          fileInfo,
          bodyKeys,
          bodyQuestionsType: typeof req.body?.questions,
          receivedBody: req.body,
        };
        logger.warn(
          `[Questions Bulk Debug] No valid question rows found: ${JSON.stringify(debugInfo)}`,
        );
        return res.status(400).json({
          success: false,
          message: "No valid question rows found",
          debug: debugInfo,
        });
      }

      logger.info(
        `[Questions Bulk Debug] Found ${normalizedRows.length} question rows to process`,
      );

      const config = {
        testId: req.body.testId || null,
        sectionId: req.body.sectionId ?? req.body.section_id ?? null,
        category: req.body.category || null,
        categoryId: req.body.categoryId || req.body.category_id || null,
        isPractice:
          req.body.isPractice === "true" ||
          req.body.isPractice === true ||
          req.body.category === "practice",
        section: req.body.section || req.body.section_name || "",
        subject:
          req.body.subject ?? req.body.subjectId ?? req.body.subject_id ?? null,
        subjectId: req.body.subjectId ?? req.body.subject_id ?? null,
        testSeriesId: getTestSeriesId(req.body) || null,
        seriesId: req.body.seriesId || req.body.series_id || null,
        studyMaterialId:
          req.body.studyMaterialId ?? req.body.study_material_id ?? null,
        chapterId: req.body.chapterId ?? req.body.chapter_id ?? null,
        topicId: req.body.topicId ?? req.body.topic_id ?? null,
        subtopicId: req.body.subtopicId ?? req.body.subtopic_id ?? null,
        marks: Number(req.body.marks) || 1,
        negativeMarks:
          Number(req.body.negativeMarks ?? req.body.negative_marks) || 0,
      };

      const questionSkipDetails = [];
      const validTestIds = new Set();
      const mappedWithValidation = (
        await Promise.all(
          normalizedRows.map(async (row, index) => {
            const payload = await mapBulkRowToQuestionPayload(row, config);
            if (
              !payload ||
              !payload.questionText ||
              payload.options.filter(Boolean).length < 2
            ) {
              questionSkipDetails.push({
                row: index + 1,
                reason: "Missing question text or fewer than 2 options",
                sample: row,
              });
              return null;
            }
            if (payload.testId && !validTestIds.has(payload.testId))
              validTestIds.add(payload.testId);
            return { payload, rowIndex: index + 1 };
          }),
        )
      ).filter(Boolean);

      const invalidTestIds = [];
      if (validTestIds.size > 0) {
        const numericTestIds = Array.from(validTestIds)
          .map((id) => parseInt(id, 10))
          .filter((id) => !isNaN(id));

        if (numericTestIds.length > 0) {
          const existingTests = await pool.query(
            "SELECT id FROM tests WHERE id = ANY($1::int[])",
            [numericTestIds],
          );
          const existingTestIds = new Set(
            existingTests.rows.map((r) => Number(r.id)),
          );
          for (const tid of validTestIds) {
            const numId = parseInt(tid, 10);
            if (isNaN(numId) || !existingTestIds.has(numId)) {
              invalidTestIds.push(String(tid));
            }
          }
        }
      }

      const mapped = mappedWithValidation.map(({ payload }) => {
        const currentTestId = payload.testId || payload.test_id;
        if (currentTestId && invalidTestIds.includes(String(currentTestId))) {
          questionSkipDetails.push({
            row: payload.rowIndex,
            reason: `Invalid testId: ${currentTestId}`,
          });
          payload.testId = null;
          payload.test_id = null;
        } else if (currentTestId) {
          const numId = parseInt(currentTestId, 10);
          if (!isNaN(numId)) {
            payload.testId = numId;
            payload.test_id = numId;
          }
        }
        return payload;
      });

      if (mapped.length === 0) {
        logger.warn("[Questions Bulk Debug] All rows failed validation", {
          skipDetails: questionSkipDetails,
        });
        return res.status(400).json({
          success: false,
          message: "All rows failed validation",
          skipped: questionSkipDetails.length,
          skipDetails: questionSkipDetails,
        });
      }

      const CHUNK_SIZE = 500;
      let allInserted = [];
      const defaultSectionId = safeParseInt(config.sectionId);
      await runInTransaction(async (client) => {
        for (let i = 0; i < mapped.length; i += CHUNK_SIZE) {
          const chunk = mapped.slice(i, i + CHUNK_SIZE);
          const preparedChunk = chunk.map((q, idx) => {
            const normalized = normalizeQuestionPayloadForDb(q, i + idx);
            if (
              Array.isArray(normalized.options) &&
              normalized.options.length > 0
            ) {
              setOptionIdentity({}, normalized);
            }
            return normalized;
          });
          const inserted = await dbHelpers.insertMany(
            "questions",
            preparedChunk,
            client,
          );
          allInserted = allInserted.concat(inserted);
        }

        const questionsByTest = new Map();
        for (const question of allInserted) {
          const testId = Number(question.testId ?? question.test_id);
          if (!Number.isInteger(testId) || testId <= 0) continue;
          if (!questionsByTest.has(testId)) questionsByTest.set(testId, []);
          questionsByTest.get(testId).push(question.id ?? question._id);
        }
        for (const testId of [...questionsByTest.keys()].sort(
          (a, b) => a - b,
        )) {
          await appendTestQuestionPlacements(
            client,
            testId,
            questionsByTest.get(testId),
            defaultSectionId,
          );
          await syncTestPlacementStats(client, testId);
        }
      });
      await invalidateQuestionCaches();

      try {
        await dbHelpers.insertOne("import_logs", {
          source: "admin-questions-bulk",
          file_name: req.file?.originalname || "unknown",
          total_records: normalizedRows?.length || 0,
          imported: allInserted.length || 0,
          skipped: normalizedRows.length - mapped.length,
          failed: (normalizedRows?.length || 0) - allInserted.length,
          imported_by: req.user?.id || null,
          metadata: {
            started_at: startTime,
            completed_at: new Date().toISOString(),
          },
        });
      } catch (logErr) {
        logger.error("Import log error:", logErr.message);
      }

      try {
        emitBroadcastEvent("content:updated", {
          type: "question",
          action: "created",
          count: allInserted.length,
        });
      } catch {
        /* broadcast non-critical */
      }
      res.status(201).json({
        success: true,
        count: allInserted.length,
        ids: allInserted.map((q) => q.id),
        skipped: normalizedRows.length - mapped.length,
        skipDetails: questionSkipDetails,
      });
    } catch (error) {
      logger.error("[Questions Bulk Debug] Error processing request:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

// POST /api/admin/tests/:id/questions - Attach existing bank question(s) to a test (P2 Questions)
router.post("/tests/:id/questions", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    const testId = Number(test.id);
    const rawIds = Array.isArray(req.body?.questionIds)
      ? req.body.questionIds
      : Array.isArray(req.body?.question_ids)
        ? req.body.question_ids
        : req.body?.questionId || req.body?.question_id
          ? [req.body.questionId ?? req.body.question_id]
          : [];
    const questionIds = [
      ...new Set(
        rawIds.map((v) => safeParseInt(v)).filter((n) => n !== null && n > 0),
      ),
    ];
    if (questionIds.length === 0) {
      return res.status(400).json({
        success: false,
        message:
          "At least one valid questionId or questionIds array is required",
      });
    }

    const sectionId = safeParseInt(req.body?.sectionId ?? req.body?.section_id);
    const marks = safeParseFloat(req.body?.marks);
    const negativeMarks = safeParseFloat(
      req.body?.negativeMarks ?? req.body?.negative_marks,
    );

    const attached = await runInTransaction(async (client) => {
      await appendTestQuestionPlacements(
        client,
        testId,
        questionIds,
        sectionId,
      );
      if (marks !== null || negativeMarks !== null || sectionId !== null) {
        await client.query(
          `UPDATE test_questions
           SET marks = COALESCE($3, marks),
               negative_marks = COALESCE($4, negative_marks),
               section_id = COALESCE($5, section_id)
           WHERE test_id = $1 AND question_id = ANY($2::int[])
             AND COALESCE(is_deleted, false) = false`,
          [testId, questionIds, marks, negativeMarks, sectionId],
        );
      }
      await syncTestPlacementStats(client, testId);
      const { rows } = await client.query(
        `SELECT question_id, section_id, question_number, order_index, marks, negative_marks
         FROM test_questions
         WHERE test_id = $1 AND question_id = ANY($2::int[]) AND COALESCE(is_deleted, false) = false
         ORDER BY order_index ASC, id ASC`,
        [testId, questionIds],
      );
      return rows;
    });

    await invalidateQuestionCaches();
    res.status(201).json({
      success: true,
      message: `Attached ${attached.length} question(s) to test`,
      data: attached,
    });
  } catch (error) {
    logger.error("[Questions] Error attaching questions to test:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// PUT /api/admin/tests/:id/questions/:questionId - Update per-test placement (sectionId, marks, negativeMarks)
router.put("/tests/:id/questions/:questionId", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    const testId = Number(test.id);
    const questionId = safeParseInt(req.params.questionId);
    if (!questionId) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid question ID" });
    }

    const sectionSpecified =
      Object.hasOwn(req.body || {}, "sectionId") ||
      Object.hasOwn(req.body || {}, "section_id");
    const sectionId = sectionSpecified
      ? safeParseInt(req.body?.sectionId ?? req.body?.section_id)
      : null;
    const marks = safeParseFloat(req.body?.marks);
    const negativeMarks = safeParseFloat(
      req.body?.negativeMarks ?? req.body?.negative_marks,
    );
    const orderIndex = safeParseInt(
      req.body?.orderIndex ?? req.body?.order_index,
    );

    const updated = await runInTransaction(async (client) => {
      await appendTestQuestionPlacements(
        client,
        testId,
        [questionId],
        sectionId,
      );
      const { rows } = await client.query(
        `UPDATE test_questions
         SET section_id = CASE WHEN $3 THEN $4 ELSE section_id END,
             marks = COALESCE($5, marks),
             negative_marks = COALESCE($6, negative_marks),
             order_index = COALESCE($7, order_index),
             question_number = COALESCE($7, question_number)
         WHERE test_id = $1 AND question_id = $2 AND COALESCE(is_deleted, false) = false
         RETURNING *`,
        [
          testId,
          questionId,
          sectionSpecified,
          sectionId,
          marks,
          negativeMarks,
          orderIndex,
        ],
      );
      await syncTestPlacementStats(client, testId);
      return rows[0] || null;
    });

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: "Question placement not found in test",
      });
    }
    await invalidateQuestionCaches();
    res.json({ success: true, data: dbHelpers.toCamel(updated) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// DELETE /api/admin/tests/:id/questions/:questionId - Detach question from test without global soft-delete
router.delete("/tests/:id/questions/:questionId", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    const testId = Number(test.id);
    const questionId = safeParseInt(req.params.questionId);
    if (!questionId) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid question ID" });
    }

    await runInTransaction(async (client) => {
      await retireTestQuestionPlacements(client, testId, [questionId]);
      await syncTestPlacementStats(client, testId);
    });

    await invalidateQuestionCaches();
    res.json({
      success: true,
      message: "Question detached from test",
      data: { testId, questionId },
    });
  } catch (error) {
    logger.error("[Questions] Error detaching question from test:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Wire previously-unmounted modules/questions/question.controller.js as a sub-router.
// The controller carries its own restrictAdminOrigin -> validateAdminApiKey ->
// protect -> admin -> auditMiddleware chain; this parent router already enforces
// protect -> admin upstream (protect fast-paths via req.authVerified).
router.use("/managed", questionControllerRouter);

export default router;
