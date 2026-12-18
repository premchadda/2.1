/**
 * Test Builder Service
 *
 * Provides comprehensive test creation and management:
 * - Create tests from templates
 * - Create tests from scratch
 * - Add/remove questions to tests
 * - Configure sections and timing
 * - Preview test before publishing
 * - Clone existing tests
 */

import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import Test from "../../data/models/test/Test.js";
import TestTemplate from "../../data/models/test/TestTemplate.js";

import {
  appendTestQuestionPlacements,
  retireTestQuestionPlacements,
  syncTestPlacementStats,
  testQuestionDisplayOrder,
  testQuestionNumber,
  testQuestionPlacementFilter,
  testQuestionPlacementJoin,
  testQuestionSectionId,
} from "./questionPlacements.js";
import {
  isSectionalTiming,
  normalizeTimingPolicy,
} from "../../shared/utils/timingPolicy.js";

// Merge any accepted timing input shape (timingPolicy / timing_config /
// legacy hasSectionalTiming boolean) into one stored timing_config.
const resolveTimingConfig = (data = {}, existing = {}) => {
  const base =
    existing && typeof existing === "object" && !Array.isArray(existing)
      ? existing
      : {};
  const incoming =
    data.timingPolicy ??
    data.timing_policy ??
    data.timingConfig ??
    data.timing_config ??
    {};
  const merged = normalizeTimingPolicy({
    ...base,
    ...(incoming && typeof incoming === "object" ? incoming : {}),
    ...(data.hasSectionalTiming !== undefined ||
    data.has_sectional_timing !== undefined ||
    data.sectionalTiming !== undefined
      ? {
          hasSectionalTiming: Boolean(
            data.hasSectionalTiming ??
            data.has_sectional_timing ??
            data.sectionalTiming,
          ),
        }
      : {}),
  });
  return {
    ...base,
    ...merged,
    hasSectionalTiming: isSectionalTiming(merged),
  };
};

const hasTimingInput = (data = {}) =>
  data.timingPolicy !== undefined ||
  data.timing_policy !== undefined ||
  data.timingConfig !== undefined ||
  data.timing_config !== undefined ||
  data.hasSectionalTiming !== undefined ||
  data.has_sectional_timing !== undefined ||
  data.sectionalTiming !== undefined;

// Section columns this builder is allowed to write. Filtered against the
// live schema at runtime so older databases degrade gracefully.
const SECTION_WRITE_COLUMNS = [
  "name",
  "test_id",
  "category_id",
  "parent_id",
  "component_level",
  "code",
  "path",
  "description",
  "duration",
  "time_limit",
  "passing_marks",
  "marks_per_question",
  "negative_marks",
  "total_marks",
  "total_questions",
  "expected_questions",
  "instructions",
  "difficulty",
  "is_active",
  "is_locked",
  "allow_navigation",
  "shuffle_questions",
  "shuffle_options",
  "section_code",
  "exam_stage",
  "paper",
  "session",
  "is_qualifying",
  "subject_id",
  "display_order",
];

const SECTION_COLUMNS_CACHE_TTL_MS = 5 * 60 * 1000;
let sectionColumnsCache = null;
let sectionColumnsCacheAt = 0;

export function clearSectionColumnsCache() {
  sectionColumnsCache = null;
  sectionColumnsCacheAt = 0;
}

async function getSectionWriteColumns(client) {
  const now = Date.now();
  if (
    sectionColumnsCache &&
    now - sectionColumnsCacheAt < SECTION_COLUMNS_CACHE_TTL_MS
  ) {
    return sectionColumnsCache;
  }
  const { rows } = await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'test_sections'`,
  );
  const available = new Set(rows.map((row) => row.column_name));
  sectionColumnsCache = SECTION_WRITE_COLUMNS.filter((c) => available.has(c));
  sectionColumnsCacheAt = now;
  return sectionColumnsCache;
}

function buildSectionRow(client, testId, section, fallbackOrder) {
  return getSectionWriteColumns(client).then((columns) => {
    const values = {
      name: section.name,
      test_id: testId,
      category_id: section.categoryId ?? section.category_id ?? null,
      parent_id: null,
      component_level:
        section.componentLevel ?? section.component_level ?? "section",
      code: section.code ?? null,
      path: section.name,
      description: section.description || null,
      duration: section.duration ?? 60,
      time_limit:
        section.timeLimit ??
        section.time_limit ??
        (section.duration ? section.duration * 60 : null),
      passing_marks: section.passingMarks ?? section.passing_marks ?? 0,
      marks_per_question:
        section.marksPerQuestion ?? section.marks_per_question ?? 2,
      negative_marks: section.negativeMarks ?? section.negative_marks ?? 0,
      total_marks: section.totalMarks ?? section.total_marks ?? 0,
      total_questions: section.totalQuestions ?? section.total_questions ?? 0,
      expected_questions:
        section.expectedQuestions ?? section.expected_questions ?? 0,
      instructions: section.instructions || null,
      difficulty: section.difficulty || null,
      is_active: true,
      is_locked: section.isLocked ?? section.is_locked ?? false,
      allow_navigation:
        section.allowNavigation ?? section.allow_navigation ?? true,
      shuffle_questions:
        section.shuffleQuestions ?? section.shuffle_questions ?? false,
      shuffle_options:
        section.shuffleOptions ?? section.shuffle_options ?? false,
      section_code: section.sectionCode ?? section.section_code ?? null,
      exam_stage: section.examStage ?? section.exam_stage ?? null,
      paper: section.paper ?? null,
      session: section.session ?? null,
      is_qualifying: section.isQualifying ?? section.is_qualifying ?? false,
      subject_id: section.subjectId ?? section.subject_id ?? null,
      display_order:
        section.displayOrder ?? section.display_order ?? fallbackOrder,
    };
    const cols = columns.filter((c) => c in values);
    return { cols, vals: cols.map((c) => values[c]) };
  });
}

// Second pass: link parents (by existing id, batch index, or batch name)
// and write denormalized paths now that every section row exists.
async function linkSectionHierarchy(client, created) {
  const byIndex = new Map(created.map((entry, i) => [i, entry]));
  const byName = new Map(
    created.map((entry) => [entry.name.toLowerCase(), entry]),
  );
  const resolveParent = (raw) => {
    if (!raw) return null;
    if (raw.parentId ?? raw.parent_id) {
      const pid = Number(raw.parentId ?? raw.parent_id);
      if (Number.isInteger(pid) && pid > 0) return { dbId: pid, name: null };
    }
    if (Number.isInteger(raw.parentIndex)) {
      return byIndex.get(raw.parentIndex) || null;
    }
    const parentName = raw.parentName ?? raw.parent_name ?? raw.parentSection;
    if (parentName) {
      return byName.get(String(parentName).toLowerCase()) || null;
    }
    return null;
  };
  const pathOf = (entry, seen = new Set()) => {
    if (!entry || seen.has(entry.dbId)) return entry?.name || "";
    seen.add(entry.dbId);
    const parent = resolveParent(entry.raw);
    if (
      !parent?.name &&
      !(parent && "dbId" in parent && parent.name === null)
    ) {
      return entry.name;
    }
    const parentPath = parent.name ? pathOf(parent, seen) : "";
    return parentPath ? `${parentPath} / ${entry.name}` : entry.name;
  };
  for (const entry of created) {
    const parent = resolveParent(entry.raw);
    if (!parent) continue;
    const parentDbId = parent.dbId;
    if (!parentDbId || parentDbId === entry.dbId) continue;
    const path = pathOf(entry);
    await client.query(
      `UPDATE test_sections
       SET parent_id = $1, path = $2, updated_at = NOW()
       WHERE id = $3`,
      [parentDbId, path, entry.dbId],
    );
  }
}

const testBuilderService = {
  /**
   * Create a new test from scratch.
   */
  async create(data) {
    const validation = this.validate(data);
    if (!validation.valid) {
      throw new Error(`Validation failed: ${validation.errors.join(", ")}`);
    }

    const slug = data.slug || this.generateSlug(data.title);

    const testData = {
      title: data.title,
      slug,
      description: data.description || null,
      duration: data.duration || 60,
      totalMarks: data.totalMarks || data.total_marks || 0,
      totalQuestions: data.totalQuestions || data.total_questions || 0,
      negativeMarking: data.negativeMarking ?? data.negative_marking ?? 0.5,
      passingMarks: data.passingMarks ?? data.passing_marks ?? 0,
      difficulty: data.difficulty || "Medium",
      isPro: data.isPro !== undefined ? data.isPro : true,
      isActive: data.isActive !== undefined ? data.isActive : true,
      status: "draft",
      category: data.category || null,
      subcategory: data.subcategory || null,
      tags: data.tags || [],
      languages: data.languages || ["en"],
      stageIds: data.stageIds || data.stage_ids || [],
      seriesId: data.seriesId || data.series_id || null,
      stageId: data.stageId || data.stage_id || null,
      subjectId: data.subjectId || data.subject_id || null,
      testCategoryId: data.testCategoryId || data.test_category_id || null,
      examId: data.examId || data.exam_id || null,
      instructions: data.instructions || null,
      testType: data.testType || data.test_type || null,
      shuffleQuestions:
        data.shuffleQuestions || data.shuffle_questions || false,
      shuffleOptions: data.shuffleOptions || data.shuffle_options || false,
      allowReview: data.allowReview !== undefined ? data.allowReview : true,
      maxAttempts: data.maxAttempts || data.max_attempts || 0,
      aiExplanationEnabled:
        data.aiExplanationEnabled ?? data.ai_explanation_enabled ?? true,
      timing_config: resolveTimingConfig(data),
    };

    const test = await Test.create(testData);

    // Create sections if provided (two-pass so nested hierarchies link
    // regardless of declaration order)
    if (data.sections && Array.isArray(data.sections)) {
      const createdSections = [];
      for (const section of data.sections) {
        const row = await this.createSection(test.id, section, {
          allowNonDraft: true,
        });
        if (row?.id) {
          createdSections.push({
            dbId: row.id,
            name: section.name,
            raw: section,
          });
        }
      }
      if (createdSections.length) {
        const { pool } =
          await import("../../infrastructure/database/postgres-helpers.js");
        let client;
        try {
          client = await pool.connect();
          await linkSectionHierarchy(client, createdSections);
        } finally {
          if (client) client.release();
        }
      }
    }

    // Link questions if provided
    if (data.questionIds && Array.isArray(data.questionIds)) {
      await this.linkQuestions(test.id, data.questionIds);
    }

    return this.getById(test.id);
  },

  /**
   * Create a test from a template.
   */
  async createFromTemplate(templateId, data = {}) {
    const template = await TestTemplate.findByIdentifier(templateId);
    if (!template) throw new Error("Template not found");

    const config = template.configJson || {};

    const testData = {
      title: data.title || `Test from ${template.name}`,
      description: data.description || template.description,
      duration: config.duration || template.duration || 60,
      totalMarks: config.totalMarks || template.totalMarks || 0,
      negativeMarking: config.negativeMarking ?? 0.5,
      difficulty: config.difficulty || template.difficulty || "Medium",
      category: data.category || null,
      tags: data.tags || [],
      seriesId: data.seriesId || data.series_id || null,
      stageId: data.stageId || data.stage_id || template.stageId || null,
      subjectId:
        data.subjectId || data.subject_id || template.subjectId || null,
      examId: data.examId || data.exam_id || template.examId || null,
      shuffleQuestions: config.shuffleQuestions || false,
      shuffleOptions: config.shuffleOptions || false,
      testCategoryId:
        data.testCategoryId ||
        data.test_category_id ||
        template.testCategoryId ||
        template.test_category_id ||
        null,
      timingConfig: config.timingConfig || config.timing_config || null,
      hasSectionalTiming:
        config.hasSectionalTiming ?? config.timingConfig?.hasSectionalTiming,
      sections: config.sections || [],
    };

    // Increment template usage
    await TestTemplate.incrementUsageCount(template.id);

    return this.create(testData);
  },

  /**
   * List tests with optional filters.
   * @param {object} query - { status, difficulty, seriesId, limit, offset }
   */
  async list(query = {}) {
    const { Test } = await import("../../data/models/test/Test.js").catch(
      () => ({}),
    );
    // Fall back to dbHelpers.find if Test model isn't available
    if (!Test || typeof Test.find !== "function") {
      const filter = {};
      if (query.status) filter.status = query.status;
      if (query.difficulty) filter.difficulty = query.difficulty;
      if (query.seriesId) filter.seriesId = query.seriesId;
      const limit = Math.min(200, Number(query.limit) || 50);
      const offset = Math.max(0, Number(query.offset) || 0);
      const results = await dbHelpers.find("tests", filter);
      return results.slice(offset, offset + limit);
    }
    return Test.find(query);
  },

  /**
   * Get test with all details.
   */
  async getById(id) {
    const test = await Test.findByIdentifier(id);
    if (!test) {
      const err = new Error("Test not found");
      err.statusCode = 404;
      throw err;
    }

    const seriesId = test.seriesId || test.series_id;

    const [sections, questionCount, seriesResult] = await Promise.all([
      dbHelpers.pool.query(
        `SELECT id, name, category_id, parent_id, component_level, code, path, description, duration, time_limit, passing_marks, marks_per_question, negative_marks, total_marks, total_questions, expected_questions, instructions, difficulty, is_active, is_locked, allow_navigation, shuffle_questions, shuffle_options, section_code, exam_stage, paper, session, is_qualifying, subject_id, display_order, created_at, updated_at FROM test_sections WHERE test_id = $1 ORDER BY display_order`,
        [test.id],
      ),
      dbHelpers.pool.query(
        `SELECT COUNT(*) as count FROM questions q
         ${testQuestionPlacementJoin} WHERE ${testQuestionPlacementFilter}`,
        [test.id],
      ),
      seriesId
        ? dbHelpers.pool.query(
            // Intentional SELECT * — the full series row is returned to the
            // client as part of the test payload. Restricting columns here would
            // silently drop fields the frontend depends on.
            `SELECT * FROM test_series WHERE id = $1`,
            [seriesId],
          )
        : Promise.resolve({ rows: [] }),
    ]);

    return {
      ...test,
      sections: sections.rows,
      questionCount: parseInt(questionCount.rows[0]?.count ?? 0, 10),
      series: seriesResult.rows[0] || null,
    };
  },

  /**
   * Update test configuration.
   */
  async update(id, data) {
    const existing = await Test.findByIdentifier(id);
    if (!existing) throw new Error("Test not found");

    const updateData = {
      title: data.title,
      description: data.description,
      duration: data.duration,
      totalMarks: data.totalMarks ?? data.total_marks,
      negativeMarking: data.negativeMarking ?? data.negative_marking,
      passingMarks: data.passingMarks ?? data.passing_marks,
      difficulty: data.difficulty,
      category: data.category,
      subcategory: data.subcategory,
      tags: data.tags,
      languages: data.languages,
      instructions: data.instructions,
      testType: data.testType ?? data.test_type,
      shuffleQuestions: data.shuffleQuestions ?? data.shuffle_questions,
      shuffleOptions: data.shuffleOptions ?? data.shuffle_options,
      allowReview: data.allowReview,
      maxAttempts: data.maxAttempts ?? data.max_attempts,
      aiExplanationEnabled:
        data.aiExplanationEnabled ?? data.ai_explanation_enabled,
      ...(hasTimingInput(data)
        ? {
            timing_config: resolveTimingConfig(data, {
              ...(existing.timingConfig || existing.timing_config || {}),
            }),
          }
        : {}),
    };

    // Filter out undefined values
    const filteredData = Object.fromEntries(
      Object.entries(updateData).filter(([_, v]) => v !== undefined),
    );

    if (Object.keys(filteredData).length > 0) {
      await Test.updateById(existing.id, filteredData);
    }

    // Update sections if provided
    if (data.sections && Array.isArray(data.sections)) {
      await this.updateSections(existing.id, data.sections);
    }

    return this.getById(existing.id);
  },

  /**
   * Create a section for a test.
   */
  async createSection(testId, data, { allowNonDraft = false } = {}) {
    const test = await Test.findByIdentifier(testId);
    if (!test) {
      const err = new Error("Test not found");
      err.statusCode = 404;
      throw err;
    }

    const status = String(test.status || "").toLowerCase();
    if (!allowNonDraft && status !== "draft") {
      const err = new Error("Sections can only be added to draft tests");
      err.statusCode = 409;
      throw err;
    }

    const resolvedTestId = test.id;
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();

      // Resolve and validate optional parent within the same test before inserting
      const parentRef =
        data.parentName ?? data.parent_name ?? data.parentSection ?? null;
      let parentId = data.parentId ?? data.parent_id ?? null;
      let parentPath = "";

      if (parentId !== null && parentId !== undefined && parentId !== "") {
        const parsedParentId = Number(parentId);
        if (!Number.isInteger(parsedParentId) || parsedParentId <= 0) {
          const err = new Error("Invalid parentId");
          err.statusCode = 400;
          throw err;
        }
        const parentRes = await client.query(
          `SELECT id, name, path FROM test_sections WHERE id = $1 AND test_id = $2`,
          [parsedParentId, resolvedTestId],
        );
        if (!parentRes.rows.length) {
          const err = new Error("Parent section not found in this test");
          err.statusCode = 400;
          throw err;
        }
        parentId = parentRes.rows[0].id;
        parentPath = parentRes.rows[0].path || parentRes.rows[0].name || "";
      } else if (parentRef) {
        const parentRes = await client.query(
          `SELECT id, name, path FROM test_sections
           WHERE test_id = $1 AND LOWER(name) = LOWER($2)
           ORDER BY display_order NULLS LAST, id LIMIT 1`,
          [resolvedTestId, parentRef],
        );
        if (parentRes.rows.length) {
          parentId = parentRes.rows[0].id;
          parentPath = parentRes.rows[0].path || parentRes.rows[0].name || "";
        }
      }

      const { cols, vals } = await buildSectionRow(
        client,
        resolvedTestId,
        data,
        data.displayOrder ?? data.display_order ?? 0,
      );
      const placeholders = cols.map((_, i) => `$${i + 1}`);
      const result = await client.query(
        `INSERT INTO test_sections (${cols
          .map((c) => `"${c}"`)
          .join(", ")}) VALUES (${placeholders.join(", ")}) RETURNING *`,
        vals,
      );
      const created = result.rows[0];

      if (parentId && created?.id) {
        const path = parentPath
          ? `${parentPath} / ${created.name}`
          : created.name;
        await client.query(
          `UPDATE test_sections SET parent_id = $1, path = $2, updated_at = NOW() WHERE id = $3 AND test_id = $4 RETURNING *`,
          [parentId, path, created.id, resolvedTestId],
        );
        return { ...created, parent_id: parentId, path };
      }

      return created;
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Update sections for a test.
   */
  async updateSections(testId, sections, { allowNonDraft = false } = {}) {
    if (!Array.isArray(sections)) {
      const err = new Error("sections array is required");
      err.statusCode = 400;
      throw err;
    }

    const test = await Test.findByIdentifier(testId);
    if (!test) {
      const err = new Error("Test not found");
      err.statusCode = 404;
      throw err;
    }

    const status = String(test.status || "").toLowerCase();
    if (!allowNonDraft && status !== "draft") {
      const err = new Error("Sections can only be updated on draft tests");
      err.statusCode = 409;
      throw err;
    }

    const resolvedTestId = test.id;
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    let client;

    try {
      client = await pool.connect();
      await client.query("BEGIN");

      // Remove existing sections
      await client.query(`DELETE FROM test_sections WHERE test_id = $1`, [
        resolvedTestId,
      ]);

      // Create new sections, then link parents in a second pass so nested
      // hierarchies work regardless of declaration order.
      const created = [];
      for (let i = 0; i < sections.length; i++) {
        const section = sections[i];
        const { cols, vals } = await buildSectionRow(
          client,
          resolvedTestId,
          section,
          i + 1,
        );
        const placeholders = cols.map((_, idx) => `$${idx + 1}`);
        const result = await client.query(
          `INSERT INTO test_sections (${cols
            .map((c) => `"${c}"`)
            .join(
              ", ",
            )}) VALUES (${placeholders.join(", ")}) RETURNING id, name`,
          vals,
        );
        created.push({
          dbId: result.rows[0].id,
          name: section.name,
          raw: section,
        });
      }

      await linkSectionHierarchy(client, created);

      await client.query("COMMIT");
    } catch (err) {
      if (client) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Preserve the primary error.
        }
      }
      throw err;
    } finally {
      if (client) client.release();
    }
  },

  /**
   * Link questions to a test.
   */
  async linkQuestions(testId, questionIds) {
    const id = (await Test.findByIdentifier(testId))?.id;
    if (!id) throw new Error("Test not found");

    await dbHelpers.withTransaction(async (client) => {
      await appendTestQuestionPlacements(client, id, questionIds);
      await syncTestPlacementStats(client, id);
    });
  },

  /**
   * Unlink questions from a test.
   */
  async unlinkQuestions(testId, questionIds = null) {
    const id = (await Test.findByIdentifier(testId))?.id;
    if (!id) throw new Error("Test not found");

    await dbHelpers.withTransaction(async (client) => {
      await retireTestQuestionPlacements(client, id, questionIds);
      await syncTestPlacementStats(client, id);
    });
  },

  /**
   * Get questions for a test.
   */
  async getQuestions(testId) {
    const id = (await Test.findByIdentifier(testId))?.id;
    if (!id) throw new Error("Test not found");

    const { rows } = await dbHelpers.pool.query(
      `SELECT q.*, ${testQuestionNumber} AS question_number,
              ${testQuestionDisplayOrder} AS order_index,
              ${testQuestionSectionId} AS section_id,
              COALESCE(tq.marks, q.marks) AS marks,
              COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks,
              tq.marks AS junction_marks, ts.name AS section_name
       FROM questions q
       ${testQuestionPlacementJoin}
       LEFT JOIN test_sections ts ON ts.id = ${testQuestionSectionId}
         AND (ts.test_id IS NULL OR ts.test_id = $1)
       WHERE ${testQuestionPlacementFilter}
       ORDER BY ${testQuestionDisplayOrder} NULLS LAST, q.id`,
      [id],
    );
    return rows;
  },

  /**
   * Clone a test with all its configuration.
   */
  async clone(id, data = {}) {
    const existing = await this.getById(id);
    if (!existing) throw new Error("Test not found");

    const sectionIndexById = new Map(
      (existing.sections || []).map((section, idx) => [section.id, idx]),
    );
    const clonedSections = (existing.sections || []).map((section) => {
      const { id: _id, parent_id, parentId, ...rest } = section;
      const oldParentId = parent_id ?? parentId;
      const parentIndex =
        oldParentId != null ? sectionIndexById.get(oldParentId) : undefined;
      return parentIndex !== undefined ? { ...rest, parentIndex } : rest;
    });

    const cloneData = {
      title: data.title || `${existing.title} (Copy)`,
      description: existing.description,
      duration: existing.duration,
      totalMarks: existing.totalMarks,
      negativeMarking: existing.negativeMarking,
      passingMarks: existing.passingMarks,
      difficulty: existing.difficulty,
      category: existing.category,
      subcategory: existing.subcategory,
      tags: existing.tags,
      languages: existing.languages,
      instructions: existing.instructions,
      testType: existing.testType,
      shuffleQuestions: existing.shuffleQuestions,
      shuffleOptions: existing.shuffleOptions,
      allowReview: existing.allowReview,
      maxAttempts: existing.maxAttempts,
      aiExplanationEnabled: existing.aiExplanationEnabled,
      seriesId: existing.seriesId,
      stageId: existing.stageId,
      stageIds: existing.stageIds || existing.stage_ids || [],
      subjectId: existing.subjectId,
      examId: existing.examId,
      testCategoryId: existing.testCategoryId || existing.test_category_id,
      timingConfig: existing.timingConfig || existing.timing_config || null,
      sections: clonedSections,
      status: "draft",
    };

    const newTest = await this.create(cloneData);

    // Clone questions
    const questions = await this.getQuestions(id);
    if (questions.length > 0) {
      await this.linkQuestions(
        newTest.id,
        questions.map((q) => q.id),
      );
    }

    return this.getById(newTest.id);
  },

  /**
   * Validate test data.
   */
  validate(data) {
    const errors = [];

    if (!data.title) {
      errors.push("Title is required");
    }

    if (
      data.duration !== undefined &&
      (data.duration < 1 || data.duration > 600)
    ) {
      errors.push("Duration must be between 1 and 600 minutes");
    }

    if (data.totalMarks !== undefined && data.totalMarks < 0) {
      errors.push("Total marks cannot be negative");
    }

    const rawMarksPerQ = Number(
      data.marksPerQuestion ?? data.marks_per_question ?? 0,
    );
    const maxNegativeMarking =
      Number.isFinite(rawMarksPerQ) && rawMarksPerQ > 0 ? rawMarksPerQ : 10;
    if (
      data.negativeMarking !== undefined &&
      (typeof data.negativeMarking === "boolean"
        ? false
        : !Number.isFinite(Number(data.negativeMarking)) ||
          Number(data.negativeMarking) < 0 ||
          Number(data.negativeMarking) > maxNegativeMarking)
    ) {
      errors.push(
        `Negative marking must be between 0 and ${maxNegativeMarking}`,
      );
    }

    const validDifficulties = ["Easy", "Medium", "Hard", "Very Hard"];
    if (data.difficulty && !validDifficulties.includes(data.difficulty)) {
      errors.push(`Difficulty must be one of: ${validDifficulties.join(", ")}`);
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  },

  /**
   * Generate a URL-friendly slug from title.
   */
  generateSlug(title) {
    return (
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") +
      "-" +
      Date.now()
    );
  },
};

export default testBuilderService;
