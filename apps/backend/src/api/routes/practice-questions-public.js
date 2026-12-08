import {
  proQuestionTestSql,
  liveQuestionTestSql,
} from "../../modules/tests/questionPlacements.js";
import express from "express";
import {
  pool,
  dbHelpers,
} from "../../infrastructure/database/postgres-helpers.js";
import { optionalAuth } from "../../middleware/auth.middleware.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// PERF-02: SQL-level filtering instead of loading all questions into memory.
// @route   GET /api/practice-questions
router.get("/", optionalAuth, async (req, res) => {
  try {
    const {
      category,
      subject,
      subjectId,
      subject_id,
      topic,
      topicId,
      topic_id,
      limit = 50,
      page = 1,
    } = req.query;
    const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (Math.max(1, parseInt(page, 10) || 1) - 1) * parsedLimit;
    const isProUser = EntitlementService.isPro(req.user);

    // Build WHERE clause dynamically
    const conditions = [
      "is_active = true",
      "COALESCE(is_deleted, false) = false",
      "(tags @> ARRAY['practice']::text[] OR is_practice = true OR LOWER(COALESCE(category, '')) = 'practice')",
      `NOT ${liveQuestionTestSql("questions.id")}`,
    ];
    if (!isProUser) {
      conditions.push(`(
        NOT (COALESCE(tags, ARRAY[]::text[]) @> ARRAY['pro']::text[])
        AND COALESCE(source_config->>'isPro', 'false') <> 'true'
        AND NOT ${proQuestionTestSql("questions.id")}
        AND NOT EXISTS (SELECT 1 FROM study_materials sm_pro WHERE sm_pro.id = questions.study_material_id AND sm_pro.is_pro = true)
      )`);
    }
    const params = [];
    let paramIndex = 1;

    if (category) {
      conditions.push(`LOWER(category) = LOWER($${paramIndex})`);
      params.push(category);
      paramIndex++;
    }
    const subjectFilter = subjectId ?? subject_id ?? subject;
    if (
      subjectFilter !== undefined &&
      subjectFilter !== null &&
      String(subjectFilter).trim() !== ""
    ) {
      const trimmedSubj = String(subjectFilter).trim();
      if (/^\d+$/.test(trimmedSubj)) {
        conditions.push(
          `(subject_id = $${paramIndex} OR subject = $${paramIndex})`,
        );
        params.push(parseInt(trimmedSubj, 10));
      } else {
        conditions.push(`(
          subject_id IN (SELECT id FROM subjects WHERE LOWER(slug) = LOWER($${paramIndex}) OR LOWER(name) = LOWER($${paramIndex}))
          OR subject IN (SELECT id FROM subjects WHERE LOWER(slug) = LOWER($${paramIndex}) OR LOWER(name) = LOWER($${paramIndex}))
          OR LOWER(COALESCE(subject::text, '')) = LOWER($${paramIndex})
        )`);
        params.push(trimmedSubj);
      }
      paramIndex++;
    }
    const topicFilter = topicId ?? topic_id ?? topic;
    if (
      topicFilter !== undefined &&
      topicFilter !== null &&
      String(topicFilter).trim() !== ""
    ) {
      const trimmedTopic = String(topicFilter).trim();
      if (/^\d+$/.test(trimmedTopic)) {
        conditions.push(`topic_id = $${paramIndex}`);
        params.push(parseInt(trimmedTopic, 10));
      } else {
        conditions.push(`LOWER(COALESCE(topic, '')) = LOWER($${paramIndex})`);
        params.push(trimmedTopic);
      }
      paramIndex++;
    }

    const whereClause = conditions.join(" AND ");

    // Get total count
    const countRes = await pool.query(
      `SELECT COUNT(*) as total FROM questions WHERE ${whereClause}`,
      params,
    );
    const total = parseInt(countRes.rows[0].total, 10) || 0;

    // Fetch paginated results with random ordering
    const questionsRes = await pool.query(
      `SELECT id, test_id, question_number, question_text, question_text_hi, options, options_hi, correct_option, marks, negative_marks, section, explanation, difficulty, image, is_active, created_at, updated_at, subject, chapter_id, topic, image_asset_id, series_id, category_id, sub_category_id, study_material_id, topic_id, quiz_id, public_id_uuid, public_id, category, type, status, tags, passage_id, chapter, is_practice, is_deleted, deleted_by, deleted_at, _orphaned, orphaned_at, _deleted_test_id, moderation_status, reviewed_by, reviewed_at, review_notes, submitted_for_review_at, submitted_by, external_question_id, language, solution_image_url, source, imported_from, section_id, subtopic_id, subject_id, estimated_time, explanation_hi, source_config, exam_category_ids, exam_ids, question_stage_ids, concept_ids, skill_ids, ai_generated, _deleted_series_id, created_by, correct_answer, question_type FROM questions WHERE ${whereClause} ORDER BY RANDOM() LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
      [...params, parsedLimit, offset],
    );

    // Attach shared passage context without joining inside the filtered query
    // (passages and questions share column names such as difficulty/is_active).
    const passageIds = [
      ...new Set(
        questionsRes.rows
          .map((row) => row.passage_id)
          .filter((id) => Number.isInteger(id) && id > 0),
      ),
    ];
    const passageMap = new Map();
    if (passageIds.length) {
      const passageRes = await pool.query(
        `SELECT id, title, content FROM passages
         WHERE id = ANY($1::int[]) AND COALESCE(is_active, true)`,
        [passageIds],
      );
      for (const passage of passageRes.rows) {
        passageMap.set(passage.id, passage);
      }
    }

    // Strip answer/solution fields for practice mode. The SELECT still
    // fetches explanation_hi and solution_image_url, and toCamel() renames
    // them to explanationHi / solutionImageUrl, so every alias is removed.
    const sanitizeOptions = (options) => {
      if (!Array.isArray(options)) return options;
      return options.map((option) => {
        if (!option || typeof option !== "object") return option;
        const { isCorrect, is_correct, correct, ...safeOption } = option;
        return safeOption;
      });
    };
    const sanitized = questionsRes.rows.map((row) => {
      const q = dbHelpers.toCamel(row);
      const {
        correctAnswer,
        correct_answer,
        correct_option,
        correctOption,
        correctOptionIds,
        correct_option_ids,
        correct,
        answer,
        isCorrect,
        is_correct,
        explanation,
        explanation_hi,
        explanationHi,
        solution_image_url,
        solutionImageUrl,
        ...safe
      } = q;
      // Defence in depth for any explanation/solution column added later.
      for (const key of Object.keys(safe)) {
        if (/^(explanation|solution)/i.test(key)) delete safe[key];
      }
      if (safe.options !== undefined) {
        safe.options = sanitizeOptions(safe.options);
      }
      if (safe.optionsHi !== undefined) {
        safe.optionsHi = sanitizeOptions(safe.optionsHi);
      }
      const passage = passageMap.get(row.passage_id);
      return passage
        ? {
            ...safe,
            passage: passage.content,
            passageTitle: passage.title,
          }
        : safe;
    });

    res.json({
      success: true,
      data: sanitized,
      count: sanitized.length,
      total,
      pagination: {
        page: Math.max(1, parseInt(page, 10) || 1),
        limit: parsedLimit,
        total,
        totalPages: Math.ceil(total / parsedLimit),
      },
    });
  } catch (error) {
    logger.error("Get practice questions error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
