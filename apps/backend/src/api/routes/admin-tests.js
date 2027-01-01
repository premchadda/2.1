import { isComingSoonAnnouncement } from "../../modules/tests/publicCatalogCounts.js";
import express from "express";
import {
  testQuestionPlacementFilter,
  testQuestionPlacementJoin,
  testQuestionNumber,
  testQuestionDisplayOrder,
  testQuestionSectionId,
  flagQuestionsOrphanedByTest,
} from "../../modules/tests/questionPlacements.js";
import { cloneTestPlacements } from "../../modules/tests/cloneTestPlacements.js";
import { getTestCategoryScopeError } from "../../modules/tests/categoryScope.js";
import { PUBLIC_PYP_CACHE_NAMESPACE } from "../../modules/tests/publicPypScope.js";
import {
  isSectionalTiming,
  normalizeTimingPolicy,
} from "../../shared/utils/timingPolicy.js";
import {
  getTestRevision,
  listTestRevisions,
  publishTestRevision,
} from "../../modules/tests/testRevisions.service.js";
import {
  getQuestionResponseType,
  getStoredResponseKey,
} from "../../shared/utils/scoreAttempt.js";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { Test } from "../../data/models/index.js";
import {
  createSchema,
  validateBody,
} from "../../middleware/validation/inputValidation.js";
import { memoryUpload as bulkQuestionUpload } from "../../infrastructure/storage/upload.js";
import { parseAssetId } from "../../shared/utils/parseAssetId.js";
import { logAuditEvent } from "../../middleware/audit.middleware.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import logger from "../../infrastructure/logger/logger.js";
import {
  parseCSVBuffer,
  parseJSONBuffer,
  parseSpreadsheetBuffer,
} from "../../services/import/enhancedImporter.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import { getClientIp } from "../../shared/utils/clientIp.js";

const invalidateTestCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("admin-tests-list"),
    invalidateResponseCache("admin-tests-orphaned"),
    invalidateResponseCache("admin-test-series-list"),
    invalidateResponseCache("tests-list-v2"),
    invalidateResponseCache("tests-tag-v2"),
    invalidateResponseCache(PUBLIC_PYP_CACHE_NAMESPACE),
    invalidateResponseCache("admin-sections-batch"),
    invalidateResponseCache("res:public:live:v2:"),
    invalidateResponseCache("res:public:test-series:"),
    invalidateResponseCache("series-list-v2"),
    invalidateResponseCache("series-detail"),
    invalidateResponseCache("user-enrolled-series"),
    invalidateResponseCache("tests-series-v3"),
    invalidateResponseCache("public-stats-v2"),
    invalidateResponseCache("public-search-v2"),
    invalidateResponseCache("test-result"),
    invalidateResponseCache("test-result-attempt"),
    invalidateResponseCache("admin-analytics-funnel"),
    invalidateResponseCache("admin-recent-activity"),
  ]).catch(() => {});
};

const checkExpectedVersionConflict = (test, rawExpectedVersion) => {
  if (
    rawExpectedVersion === undefined ||
    rawExpectedVersion === null ||
    rawExpectedVersion === ""
  ) {
    return null;
  }
  const expected = Number(rawExpectedVersion);
  const current = Number(test?.version ?? 1);
  if (!Number.isInteger(expected) || expected !== current) {
    return {
      status: 409,
      body: {
        success: false,
        code: "VERSION_CONFLICT",
        message: `Test has been modified by another user (expected version ${rawExpectedVersion}, current version ${current})`,
        expectedVersion: rawExpectedVersion,
        currentVersion: current,
      },
    };
  }
  return null;
};

// The live flag describes the test's intended format, not its publication
// state. Legacy editor saves sometimes cleared the flag on draft updates.
const hasLiveIntent = (row = {}) =>
  (row.isLive ?? row.is_live) === true ||
  [row.type, row.testType ?? row.test_type].some((value) =>
    ["live", "live-test", "live-tests"].includes(
      String(value ?? "")
        .trim()
        .toLowerCase(),
    ),
  ) ||
  Number(row.testCategoryId ?? row.test_category_id) === 20;

const syncLiveTestRow = async (client, testRow, { deleted = false } = {}) => {
  if (!client || typeof client.query !== "function" || !testRow?.id) return;
  try {
    const testId = Number(testRow.id);
    if (!Number.isInteger(testId) || testId <= 0) return;

    const status = String(testRow.status || "published").toLowerCase();
    const isLive = Boolean(testRow.isLive ?? testRow.is_live);
    const isActive =
      testRow.isActive !== false &&
      testRow.is_active !== false &&
      !deleted &&
      !testRow.isDeleted &&
      !testRow.is_deleted;
    const isPublishedOrScheduled = [
      "published",
      "scheduled",
      "active",
    ].includes(status);
    const shouldBeActive = isLive && isActive && isPublishedOrScheduled;

    if (shouldBeActive) {
      const startRaw =
        testRow.scheduledAt ??
        testRow.scheduled_at ??
        testRow.startTime ??
        testRow.start_time ??
        testRow.liveSchedule ??
        testRow.live_schedule ??
        new Date();
      const startTime = new Date(startRaw);
      const validStart = Number.isNaN(startTime.getTime())
        ? new Date()
        : startTime;
      const durationMinutes = Number(testRow.duration) || 60;
      const endRaw =
        testRow.endTime ??
        testRow.end_time ??
        testRow.availability?.scheduledEnd ??
        new Date(validStart.getTime() + durationMinutes * 60 * 1000);
      const endTimeObj = new Date(endRaw);
      const validEnd = Number.isNaN(endTimeObj.getTime())
        ? new Date(validStart.getTime() + durationMinutes * 60 * 1000)
        : endTimeObj;

      const existing = await client.query(
        `SELECT id FROM live_tests WHERE test_id = $1 ORDER BY id DESC LIMIT 1`,
        [testId],
      );
      if (existing?.rows?.length > 0) {
        await client.query(
          `UPDATE live_tests
           SET start_time = $2,
               end_time = $3,
               result_time = GREATEST(COALESCE(result_time, $3::timestamp), $3::timestamp),
               is_active = true,
               is_deleted = false,
               deleted_at = NULL,
               is_archived = false,
               name = COALESCE($4, name),
               description = COALESCE($5, description),
               category = COALESCE($6, category),
               duration_minutes = COALESCE($7, duration_minutes),
               total_questions = COALESCE($8, total_questions),
               negative_marking = COALESCE($9, negative_marking),
               status = $10,
               updated_at = NOW()
           WHERE id = $1`,
          [
            existing.rows[0].id,
            validStart.toISOString(),
            validEnd.toISOString(),
            testRow.title || testRow.name || null,
            testRow.description ?? null,
            testRow.category ?? null,
            durationMinutes,
            Number(testRow.totalQuestions ?? testRow.total_questions ?? 0) ||
              null,
            testRow.negativeMarking ?? testRow.negative_marking ?? null,
            status,
          ],
        );
      } else {
        await client.query(
          `INSERT INTO live_tests (
            test_id, start_time, end_time, result_time, is_active, is_deleted, is_archived,
            name, description, category, duration_minutes, total_questions,
            negative_marking, status, created_at, updated_at
          ) VALUES (
            $1, $2, $3, $3, true, false, false,
            $4, $5, $6, $7, $8,
            $9, $10, NOW(), NOW()
          )`,
          [
            testId,
            validStart.toISOString(),
            validEnd.toISOString(),
            testRow.title || testRow.name || `Live Test #${testId}`,
            testRow.description ?? null,
            testRow.category ?? null,
            durationMinutes,
            Number(testRow.totalQuestions ?? testRow.total_questions ?? 0) ||
              null,
            testRow.negativeMarking ?? testRow.negative_marking ?? null,
            status,
          ],
        );
      }
    } else if (deleted) {
      await client.query(
        `UPDATE live_tests
         SET is_active = false, is_deleted = true, deleted_at = NOW(), updated_at = NOW()
         WHERE test_id = $1`,
        [testId],
      );
    } else {
      await client.query(
        `UPDATE live_tests
         SET is_active = false,
             is_archived = $2,
             status = $3,
             updated_at = NOW()
         WHERE test_id = $1 AND is_active = true`,
        [testId, status === LIFECYCLE_STATES.ARCHIVED, status],
      );
    }
  } catch (err) {
    if (
      isComingSoonAnnouncement(testRow) &&
      ["published", "scheduled", "active"].includes(String(testRow.status))
    )
      throw err;
    logger.warn("[LiveTestSync] Non-fatal sync warning:", err.message);
  }
};

const runInTransaction = async (fn) => {
  if (typeof dbHelpers.withTransaction === "function") {
    return dbHelpers.withTransaction(fn);
  }
  return fn(pool);
};

const syncTestSections = async (
  client,
  targetTestId,
  sectionIds,
  { unlinkMissing = false } = {},
) => {
  if (unlinkMissing) {
    if (sectionIds.length === 0) {
      await client.query(
        "UPDATE test_sections SET test_id = NULL, updated_at = NOW() WHERE test_id = $1 AND is_active IS NOT FALSE AND is_deleted IS NOT TRUE",
        [targetTestId],
      );
    } else {
      await client.query(
        "UPDATE test_sections SET test_id = NULL, updated_at = NOW() WHERE test_id = $1 AND is_active IS NOT FALSE AND is_deleted IS NOT TRUE AND NOT (id = ANY($2::int[]))",
        [targetTestId, sectionIds],
      );
    }
  }
  if (sectionIds.length === 0) return;

  const { rows: existingSections } = await client.query(
    "SELECT id, test_id FROM test_sections WHERE id = ANY($1::int[])",
    [sectionIds],
  );
  const unownedIds = [];
  const foreignIds = [];
  for (const sec of existingSections) {
    if (sec.test_id === null || sec.test_id === undefined) {
      unownedIds.push(sec.id);
    } else if (String(sec.test_id) !== String(targetTestId)) {
      foreignIds.push(sec.id);
    }
  }

  if (unownedIds.length > 0) {
    await client.query(
      "UPDATE test_sections SET test_id = $1, updated_at = NOW() WHERE id = ANY($2::int[]) AND test_id IS NULL",
      [targetTestId, unownedIds],
    );
  }

  if (foreignIds.length > 0) {
    const colsRes = await client.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'test_sections'
       AND column_name NOT IN ('id','_id','created_at','updated_at')
       ORDER BY ordinal_position`,
    );
    const cols = colsRes.rows.map((r) => r.column_name);
    if (cols.length > 0) {
      const selectCols = cols
        .map((c) => (c === "test_id" ? "$1 AS test_id" : c))
        .join(", ");
      await client.query(
        `INSERT INTO test_sections (${cols.join(", ")}) SELECT ${selectCols} FROM test_sections WHERE id = ANY($2::int[])`,
        [targetTestId, foreignIds],
      );
    } else {
      await client.query(
        `INSERT INTO test_sections (name, test_id, test_series_id, stage_id, description, duration, passing_marks, is_active, display_order, marks_per_question, negative_marks, time_limit, is_locked, instructions, difficulty, shuffle_questions, shuffle_options, expected_questions, total_marks, exam_stage, paper, session, section_code, is_qualifying, exam_alias)
         SELECT name, $1, test_series_id, stage_id, description, duration, passing_marks, is_active, display_order, marks_per_question, negative_marks, time_limit, is_locked, instructions, difficulty, shuffle_questions, shuffle_options, expected_questions, total_marks, exam_stage, paper, session, section_code, is_qualifying, exam_alias
         FROM test_sections WHERE id = ANY($2::int[])`,
        [targetTestId, foreignIds],
      );
    }
  }
};

const router = express.Router();
router.use(protect);
router.use(admin);

const optionalIdField = { type: "id", required: false };
const optionalIntegerField = { type: "integer", required: false };
const optionalNumberField = { type: "number", required: false };
const optionalBooleanField = { type: "boolean", required: false };
const optionalShortStringField = {
  type: "string",
  required: false,
  maxLength: 255,
};

// Validation schema for tests
const testSchema = createSchema()
  .field("title", {
    type: "string",
    required: true,
    minLength: 2,
    maxLength: 200,
  })
  .field("slug", { type: "string", required: false, maxLength: 250 })
  .field("duration", optionalIntegerField)
  .field("total_marks", optionalIntegerField)
  .field("totalMarks", optionalIntegerField)
  .field("total_questions", optionalIntegerField)
  .field("totalQuestions", optionalIntegerField)
  .field("negative_marking", optionalNumberField)
  .field("negativeMarking", optionalNumberField)
  .field("is_pro", optionalBooleanField)
  .field("isPro", optionalBooleanField)
  .field("is_coming_soon", optionalBooleanField)
  .field("isComingSoon", optionalBooleanField)
  .field("is_live", optionalBooleanField)
  .field("isLive", optionalBooleanField)
  .field("series_id", optionalIdField)
  .field("seriesId", optionalIdField)
  .field("test_series_id", optionalIdField)
  .field("testSeriesId", optionalIdField)
  .field("stage_id", optionalIdField)
  .field("stageId", optionalIdField)
  .field("test_category_id", optionalIdField)
  .field("testCategoryId", optionalIdField)
  // Exam foreign keys are positive PostgreSQL integers (the admin series API
  // returns numeric IDs). Accept decimal strings as well for existing clients.
  .field("exam_id", optionalIntegerField)
  .field("examId", optionalIntegerField)
  .field("category", optionalShortStringField)
  .field("type", optionalShortStringField)
  .field("difficulty", optionalShortStringField)
  .field("tier", optionalShortStringField)
  .field("tags", { type: "array", required: false })
  .field("stageIds", { type: "array", required: false })
  .field("sectionIds", { type: "array", required: false })
  .field("banner_asset_id", optionalIdField)
  .field("bannerAssetId", optionalIdField)
  .field("promotion_banner_asset_id", optionalIdField)
  .field("promotionBannerAssetId", optionalIdField)
  .field("status", { type: "string", required: false, maxLength: 50 });

// ===== TEST LIFECYCLE & VERSIONING CONFIGURATION =====
export const LIFECYCLE_STATES = Object.freeze({
  DRAFT: "draft",
  IN_REVIEW: "in_review",
  SCHEDULED: "scheduled",
  PUBLISHED: "published",
  ARCHIVED: "archived",
});

export const ALLOWED_TRANSITIONS = Object.freeze({
  draft: ["in_review", "archived"],
  in_review: ["draft", "scheduled", "published", "archived"],
  scheduled: ["in_review", "published", "archived"],
  published: ["archived", "draft"],
  archived: ["draft"],
});

export const validatePublicationPrerequisites = (
  test = {},
  questionCount = 0,
) => {
  const errors = [];
  const effectiveQuestions = Math.max(
    Number(test.totalQuestions || test.total_questions || 0),
    Number(questionCount || 0),
  );
  const effectiveMarks = Number(test.totalMarks || test.total_marks || 0);
  const effectiveDuration = Number(test.duration || 0);

  if (effectiveQuestions <= 0) {
    errors.push("Test must have totalQuestions > 0 before publishing");
  }
  if (effectiveMarks <= 0) {
    errors.push("Test must have totalMarks > 0 before publishing");
  }
  if (effectiveDuration <= 0) {
    errors.push("Test must have duration > 0 before publishing");
  }

  return {
    valid: errors.length === 0,
    errors,
  };
};

/**
 * Deterministic Pseudo-Random Number Generator (Mulberry32)
 * Ensures reproducible pseudo-random numbers from a given integer seed.
 */
export const mulberry32 = (seed) => {
  let a = Number.isInteger(seed)
    ? seed
    : Math.floor(Math.abs(Number(seed)) || 1);
  if (isNaN(a) || a === 0) a = 123456789;
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * Deterministically shuffles an array of questions using Fisher-Yates with a seeded PRNG.
 * Given identical questions and identical seed, the resulting array order is 100% reproducible.
 */
export const shuffleQuestionsWithSeed = (questions = [], seed = 42) => {
  if (!Array.isArray(questions) || questions.length <= 1) {
    return Array.isArray(questions) ? [...questions] : [];
  }
  const numericSeed =
    typeof seed === "string"
      ? seed
          .split("")
          .reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) | 0, 0)
      : Number(seed) || 42;

  const rng = mulberry32(numericSeed);
  const result = [...questions];

  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const temp = result[i];
    result[i] = result[j];
    result[j] = temp;
  }

  return result;
};

// Helper to parse asset IDs is imported from shared utils

const getTestSeriesId = (source = {}) =>
  source.testSeriesId ??
  source.test_series_id ??
  source.seriesId ??
  source.series_id ??
  null;

const normalizeTestPayloadForDb = (data = {}, options = {}) => {
  const { defaultStatus } = options;
  const payload = { ...data };
  const testSeriesId = getTestSeriesId(payload);

  delete payload.testSeriesId;
  delete payload.test_series_id;
  delete payload.sectionIds;
  delete payload.section_ids;
  delete payload.maxParticipants;
  delete payload.max_participants;

  if (
    "testSeriesId" in data ||
    "test_series_id" in data ||
    "seriesId" in data ||
    "series_id" in data
  ) {
    if (
      testSeriesId !== null &&
      testSeriesId !== undefined &&
      testSeriesId !== ""
    ) {
      payload.seriesId = testSeriesId;
      payload.series_id = testSeriesId;
    } else if (testSeriesId === null || testSeriesId === "") {
      payload.seriesId = null;
      payload.series_id = null;
    }
  }

  // Handle examId / exam_id (INTEGER column in DB)
  const rawExamId = payload.examId ?? payload.exam_id;
  if (rawExamId !== null && rawExamId !== undefined && rawExamId !== "") {
    const parsedInt = parseInt(rawExamId, 10);
    if (!isNaN(parsedInt) && String(parsedInt) === String(rawExamId).trim()) {
      payload.exam_id = parsedInt;
      payload.examId = parsedInt;
    } else {
      delete payload.exam_id;
      delete payload.examId;
    }
  }

  // Handle testCategoryId / test_category_id
  if ("testCategoryId" in data || "test_category_id" in data) {
    const rawCatId = payload.testCategoryId ?? payload.test_category_id;
    if (rawCatId === null || rawCatId === "") {
      payload.test_category_id = null;
      payload.testCategoryId = null;
    } else if (rawCatId !== undefined) {
      const parsedInt = parseInt(rawCatId, 10);
      if (!isNaN(parsedInt) && String(parsedInt) === String(rawCatId).trim()) {
        payload.test_category_id = parsedInt;
        payload.testCategoryId = parsedInt;
      } else {
        delete payload.test_category_id;
        delete payload.testCategoryId;
      }
    }
  }

  // Handle scheduledEnd / scheduled_end: map to end_time column & availability JSONB to avoid DB column error
  // Explicitly allow null / "" to clear end_time & availability.scheduledEnd
  if ("scheduledEnd" in payload || "scheduled_end" in payload) {
    const endVal = payload.scheduledEnd ?? payload.scheduled_end ?? null;
    delete payload.scheduledEnd;
    delete payload.scheduled_end;

    const cleared = endVal === null || endVal === "";
    payload.end_time = cleared ? null : endVal;

    let existingAvailability = {};
    if (
      typeof payload.availability === "object" &&
      payload.availability !== null
    ) {
      existingAvailability = { ...payload.availability };
    }
    if (cleared) {
      delete existingAvailability.scheduledEnd;
    } else {
      existingAvailability.scheduledEnd = endVal;
    }
    payload.availability = existingAvailability;
  }

  // Timing policy lives in timing_config JSONB (the only timing column).
  // Accept a policy object and/or the legacy boolean and normalize both.
  const timingPolicyInput =
    payload.timingPolicy ??
    payload.timing_policy ??
    (typeof payload.timingConfig === "object" && payload.timingConfig
      ? payload.timingConfig
      : undefined);
  const hasTimingInput =
    timingPolicyInput !== undefined ||
    payload.hasSectionalTiming !== undefined ||
    payload.has_sectional_timing !== undefined ||
    payload.sectionalTiming !== undefined ||
    payload.navigationMode !== undefined ||
    payload.autoSubmit !== undefined ||
    payload.autoMoveNextSection !== undefined ||
    payload.sectionTimeShared !== undefined;
  if (hasTimingInput) {
    const existingTimingConfig =
      typeof payload.timing_config === "object" && payload.timing_config
        ? payload.timing_config
        : {};
    const merged = normalizeTimingPolicy({
      ...existingTimingConfig,
      ...(timingPolicyInput && typeof timingPolicyInput === "object"
        ? timingPolicyInput
        : {}),
      ...(payload.hasSectionalTiming !== undefined ||
      payload.has_sectional_timing !== undefined ||
      payload.sectionalTiming !== undefined
        ? {
            hasSectionalTiming: Boolean(
              payload.hasSectionalTiming ??
              payload.has_sectional_timing ??
              payload.sectionalTiming,
            ),
          }
        : {}),
      ...(payload.navigationMode !== undefined
        ? { navigationMode: payload.navigationMode }
        : {}),
      ...(payload.autoSubmit !== undefined
        ? { autoSubmit: payload.autoSubmit }
        : {}),
      ...(payload.autoMoveNextSection !== undefined
        ? { autoMoveNextSection: payload.autoMoveNextSection }
        : {}),
      ...(payload.sectionTimeShared !== undefined
        ? { sectionTimeShared: payload.sectionTimeShared }
        : {}),
    });
    payload.timing_config = {
      ...existingTimingConfig,
      ...merged,
      hasSectionalTiming: isSectionalTiming(merged),
    };
    for (const key of [
      "timingPolicy",
      "timing_policy",
      "timingConfig",
      "hasSectionalTiming",
      "has_sectional_timing",
      "sectionalTiming",
      "navigationMode",
      "autoSubmit",
      "autoMoveNextSection",
      "sectionTimeShared",
    ]) {
      delete payload[key];
    }
  }

  // Handle year & pyq_year normalization
  const rawYear = payload.year ?? payload.pyq_year ?? payload.pyqYear;
  let parsedYear = rawYear ? parseInt(rawYear, 10) : null;
  if (!parsedYear || isNaN(parsedYear)) {
    const extractedYear = payload.title
      ? (String(payload.title).match(/\b(19\d\d|20\d\d)\b/) || [])[0]
      : null;
    if (extractedYear) parsedYear = parseInt(extractedYear, 10);
  }
  if (parsedYear && !isNaN(parsedYear)) {
    payload.year = parsedYear;
  }

  const isExplicitMock =
    payload.category === "Mock Tests" ||
    (payload.title &&
      /\b(mock|live test)\b/i.test(payload.title) &&
      !/\b(previous year|pyp|pyq)\b/i.test(payload.title));

  const isExplicitPyp =
    payload.category === "PYPs" ||
    payload.is_pyq === true ||
    (Array.isArray(payload.tags) &&
      payload.tags.some((t) => /pyp|previous/i.test(String(t)))) ||
    (payload.title &&
      /\b(previous year|pyp|pyq|shift\s*\d)\b/i.test(payload.title));

  if (isExplicitPyp && !isExplicitMock) {
    payload.is_pyq = true;
    if (parsedYear) {
      payload.pyq_year = parsedYear;
      payload.pyqYear = parsedYear;
    }
  } else if (isExplicitMock) {
    payload.is_pyq = false;
    payload.pyq_year = null;
    payload.pyqYear = null;
  }

  // Handle status defaulting without silently promoting drafts on update
  if (payload.status === "active") {
    payload.status = "published";
  } else if (
    (payload.status === undefined ||
      payload.status === null ||
      payload.status === "") &&
    defaultStatus !== undefined
  ) {
    payload.status = defaultStatus;
  } else if (payload.status === "") {
    delete payload.status;
  }

  // Handle category default (keep sub_category independent of IDs/year)
  if (
    parsedYear &&
    (!payload.category ||
      payload.category === "ssc" ||
      payload.category === "all") &&
    isExplicitPyp
  ) {
    payload.category = "PYPs";
  }

  return payload;
};

const withTestSeriesAliases = (test) => {
  if (!test) return test;
  const testSeriesId = getTestSeriesId(test);
  const scheduledEnd =
    test.scheduledEnd ||
    test.scheduled_end ||
    test.end_time ||
    test.availability?.scheduledEnd ||
    null;
  const scheduledAt =
    test.scheduledAt ||
    test.scheduled_at ||
    test.start_time ||
    test.live_schedule ||
    null;
  const hasSectionalTiming =
    test.hasSectionalTiming ??
    test.has_sectional_timing ??
    test.timing_config?.hasSectionalTiming ??
    true;
  const yearVal =
    test.year ||
    test.pyq_year ||
    test.pyqYear ||
    (test.title
      ? (String(test.title).match(/\b(19\d\d|20\d\d)\b/) || [])[0]
      : null);

  return {
    ...test,
    testSeriesId,
    seriesId: test.seriesId ?? test.series_id ?? testSeriesId ?? null,
    stageId: test.stageId || test.stage_id || null,
    testCategoryId: test.testCategoryId || test.test_category_id || null,
    test_category_id: test.testCategoryId || test.test_category_id || null,
    subCategory: test.subCategory || test.sub_category || null,
    sub_category: test.sub_category || test.subCategory || null,
    year: yearVal ? Number(yearVal) : null,
    pyqYear: yearVal ? Number(yearVal) : null,
    pyq_year: yearVal ? Number(yearVal) : null,
    scheduledAt,
    scheduled_at: scheduledAt,
    scheduledEnd,
    scheduled_end: scheduledEnd,
    hasSectionalTiming,
    has_sectional_timing: hasSectionalTiming,
    timingPolicy: normalizeTimingPolicy(test.timing_config),
  };
};

// Helper to attach banner URLs to tests
const attachTestBannerUrls = async (testList) => {
  return testList.map((t) => ({
    ...withTestSeriesAliases(t),
    bannerUrl: t.bannerAssetId
      ? `/api/admin/assets/${t.bannerAssetId}/view`
      : null,
    promotionBannerUrl: t.promotionBannerAssetId
      ? `/api/admin/assets/${t.promotionBannerAssetId}/view`
      : null,
  }));
};

// Map bulk row to test payload
const mapBulkRowToTestPayload = (row, config) => {
  const title = row.title || row.name || row.test_title || "";
  if (!title.trim()) return null;

  return {
    title: title.trim(),
    slug:
      row.slug ||
      title
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-"),
    duration: Number(row.duration) || config.duration || 60,
    totalQuestions: Number(row.totalQuestions) || config.totalQuestions || 0,
    totalMarks: Number(row.totalMarks) || config.totalMarks || 0,
    negativeMarking:
      row.negativeMarking != null
        ? Number(row.negativeMarking)
        : (config.negativeMarking ?? 0.5),
    difficulty: row.difficulty || config.difficulty || "Medium",
    isPro: row.isPro === "true" || row.isPro === true || config.isPro,
    isComingSoon:
      row.isComingSoon === "true" ||
      row.isComingSoon === true ||
      config.isComingSoon,
    isLive: row.isLive === "true" || row.isLive === true || config.isLive,
    testSeriesId:
      row.testSeriesId ||
      row.test_series_id ||
      row.seriesId ||
      row.series_id ||
      config.testSeriesId ||
      config.seriesId ||
      null,
    stageId: row.stageId || row.stage_id || config.stageId || null,
    testCategoryId:
      row.testCategoryId ||
      row.test_category_id ||
      config.testCategoryId ||
      null,
    category: row.category || config.category || "",
    subCategory:
      row.subCategory || row.sub_category || config.subCategory || "",
    examId: row.examId || row.exam_id || config.examId || null,
    stageIds: row.stageIds
      ? typeof row.stageIds === "string"
        ? row.stageIds.split(",").map((s) => s.trim())
        : row.stageIds
      : row.stage_ids
        ? typeof row.stage_ids === "string"
          ? row.stage_ids.split(",").map((s) => s.trim())
          : row.stage_ids
        : config.stageIds,
    tags: row.tags
      ? typeof row.tags === "string"
        ? row.tags.split(",").map((t) => t.trim())
        : row.tags
      : config.tags,
    languages: row.languages
      ? typeof row.languages === "string"
        ? row.languages.split(",").map((l) => l.trim())
        : row.languages
      : config.languages,
    bannerAssetId: parseAssetId(row.bannerAssetId || config.bannerAssetId),
    promotionBannerAssetId: parseAssetId(
      row.promotionBannerAssetId || config.promotionBannerAssetId,
    ),
    subjectId: row.subjectId || config.subjectId || null,
    isActive: true,
  };
};

// ===== TESTS MANAGEMENT =====

// GET /api/admin/tests/orphaned - List orphaned tests
// NOTE: Must be defined BEFORE /tests/:id to avoid being matched by the param route
router.get(
  "/tests/orphaned",
  responseCache("admin-tests-orphaned", 60),
  asyncHandler(async (req, res) => {
    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const limit = Math.min(
      Math.max(Number.isFinite(rawLimit) ? rawLimit : 1000, 1),
      2000,
    );
    const offset = Math.max(Number.isFinite(rawOffset) ? rawOffset : 0, 0);

    const [countRows, tests] = await Promise.all([
      pool.query(
        "SELECT COUNT(*)::int AS c FROM tests WHERE _orphaned = true AND is_active = true AND COALESCE(is_deleted, false) = false",
      ),
      dbHelpers.find(
        "tests",
        { _orphaned: true, isActive: true, isDeleted: false },
        limit,
        offset,
      ),
    ]);
    const total = countRows.rows[0]?.c ?? 0;
    const normalized = tests.map(withTestSeriesAliases);

    res.json({ success: true, data: normalized, total, limit, offset });
  }),
);
router.get(
  "/tests",
  responseCache("admin-tests-list", 30),
  asyncHandler(async (req, res) => {
    if (req.query.statusSummary === "true") {
      const { rows } = await pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE status = 'draft')::int AS draft,
          COUNT(*) FILTER (WHERE status = 'in_review')::int AS in_review,
          COUNT(*) FILTER (WHERE status = 'scheduled')::int AS scheduled,
          COUNT(*) FILTER (WHERE status = 'published')::int AS published
        FROM tests
        WHERE is_active = true AND COALESCE(is_deleted, false) = false
      `);
      return res.json({ success: true, data: { statusSummary: rows[0] } });
    }

    const rawLimit = Number(req.query.limit);
    const rawOffset = Number(req.query.offset);
    const limit = Math.min(
      Math.max(Number.isFinite(rawLimit) ? rawLimit : 1000, 1),
      2000,
    );
    const offset = Math.max(Number.isFinite(rawOffset) ? rawOffset : 0, 0);

    const filters = { isActive: true, isDeleted: false };
    const countConds = [
      "is_active = true",
      "COALESCE(is_deleted, false) = false",
    ];
    const countParams = [];

    const queryTestSeriesId = getTestSeriesId(req.query);
    if (queryTestSeriesId) {
      filters.seriesId = queryTestSeriesId;
      countParams.push(queryTestSeriesId);
      countConds.push(`series_id = $${countParams.length}`);
    }
    if (req.query.stageId) {
      filters.stageId = req.query.stageId;
      countParams.push(req.query.stageId);
      countConds.push(`stage_id = $${countParams.length}`);
    }
    if (req.query.testCategoryId) {
      filters.testCategoryId = req.query.testCategoryId;
      countParams.push(req.query.testCategoryId);
      countConds.push(`test_category_id = $${countParams.length}`);
    }
    if (req.query.categoryId) {
      filters.categoryId = req.query.categoryId;
      countParams.push(req.query.categoryId);
      countConds.push(`exam_category_id = $${countParams.length}`);
    }
    if (req.query._orphaned === "true") {
      filters._orphaned = true;
      countConds.push(`_orphaned = true`);
    }
    if (req.query.status && req.query.status !== "all") {
      filters.status = req.query.status;
      countParams.push(req.query.status);
      countConds.push(`status = $${countParams.length}`);
    }

    const [countRows, tests] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS c FROM tests WHERE ${countConds.join(" AND ")}`,
        countParams,
      ),
      dbHelpers.find("tests", filters, limit, offset),
    ]);
    const total = countRows.rows[0]?.c ?? 0;

    // Normalize fields
    const normalized = tests.map(withTestSeriesAliases);

    res.json({
      success: true,
      data: normalized,
      total,
      limit,
      offset,
    });
  }),
);

// GET /api/admin/tests/export - Export tests to CSV
// NOTE: Must be defined BEFORE /tests/:id to avoid being matched by the param route
router.get("/tests/export", async (req, res) => {
  try {
    const BOM = "\uFEFF";
    const headers = [
      "id",
      "title",
      "slug",
      "test_series_id",
      "category",
      "sub_category",
      "type",
      "duration",
      "total_questions",
      "total_marks",
      "negative_marking",
      "difficulty",
      "is_pro",
      "is_coming_soon",
      "is_live",
      "tags",
      "created_at",
    ];

    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="tests_export_${Date.now()}.csv"`,
    );
    res.write(BOM + headers.join(",") + "\n");

    const series = await dbHelpers.find("testSeries", { isActive: true });
    const seriesById = new Map();
    const seriesByUuid = new Map();
    series.forEach((s) => {
      seriesById.set(String(s.id), s);
      if (s._id) seriesByUuid.set(String(s._id), s);
    });

    const BATCH_SIZE = 1000;
    let offset = 0;
    let hasMore = true;

    while (hasMore) {
      const tests = await dbHelpers.find(
        "tests",
        { isActive: true },
        BATCH_SIZE,
        offset,
      );
      if (tests.length === 0) {
        hasMore = false;
        break;
      }

      const escapeCsvCell = (value) => {
        if (value === null || value === undefined) return "";
        let str = String(value);
        // CWE-1236: guard spreadsheet formula injection on string cells
        if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) {
          str = `'${str}`;
        }
        if (/[",\r\n]/.test(str)) {
          return `"${str.replace(/"/g, '""')}"`;
        }
        return str;
      };

      const csvRows = [];
      for (const t of tests) {
        const tSeriesId = String(getTestSeriesId(t) || "");
        const seriesItem =
          seriesById.get(tSeriesId) || seriesByUuid.get(tSeriesId);
        const row = [
          escapeCsvCell(t.id || t._id || ""),
          escapeCsvCell(t.title || ""),
          escapeCsvCell(t.slug || ""),
          escapeCsvCell(
            seriesItem
              ? seriesItem.id || seriesItem._id || ""
              : getTestSeriesId(t) || "",
          ),
          escapeCsvCell(t.category || ""),
          escapeCsvCell(t.subCategory || t.sub_category || ""),
          escapeCsvCell(t.type || "mock"),
          escapeCsvCell(t.duration ?? ""),
          escapeCsvCell(t.totalQuestions ?? t.total_questions ?? 0),
          escapeCsvCell(t.totalMarks ?? t.total_marks ?? 0),
          escapeCsvCell(t.negativeMarking ?? t.negative_marking ?? 0),
          escapeCsvCell(t.difficulty || ""),
          escapeCsvCell(t.isPro ?? t.is_pro ?? false),
          escapeCsvCell(t.isComingSoon ?? t.is_coming_soon ?? false),
          escapeCsvCell(t.isLive ?? t.is_live ?? false),
          escapeCsvCell(
            Array.isArray(t.tags)
              ? t.tags.join("+")
              : typeof t.tags === "string"
                ? t.tags
                : "",
          ),
          escapeCsvCell(t.createdAt || t.created_at || ""),
        ];
        csvRows.push(row.join(","));
      }

      res.write(csvRows.join("\n") + "\n");
      offset += BATCH_SIZE;
    }

    res.end();
  } catch (error) {
    if (!res.headersSent) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    } else {
      logger.error("Export tests error during stream:", error);
      res.end();
    }
  }
});

// DELETE /api/admin/tests/bulk - Bulk delete multiple tests
router.delete("/tests/bulk", async (req, res) => {
  try {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "No test IDs provided" });
    }

    const deletedIds = [];
    for (const id of ids) {
      try {
        await runInTransaction(async (client) => {
          await dbHelpers.softDelete("tests", id, req.user?.id, client);
          await syncLiveTestRow(client, { id }, { deleted: true });
        });
        deletedIds.push(id);
      } catch (e) {
        logger.error(`Failed to delete test ${id}:`, e);
      }
    }

    await invalidateTestCaches();
    res.json({ success: true, deleted: deletedIds.length, ids: deletedIds });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests/bulk-delete - Bulk delete multiple tests
router.post("/tests/bulk-delete", async (req, res) => {
  try {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "No test IDs provided" });
    }

    const deletedIds = [];
    for (const id of ids) {
      try {
        await runInTransaction(async (client) => {
          await dbHelpers.softDelete("tests", id, req.user?.id, client);
          await syncLiveTestRow(client, { id }, { deleted: true });
        });
        deletedIds.push(id);
      } catch (e) {
        logger.error(`Failed to delete test ${id}:`, e);
      }
    }

    await invalidateTestCaches();
    res.json({ success: true, deleted: deletedIds.length, ids: deletedIds });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

const normalizeBulkTestIds = (ids) => {
  if (!Array.isArray(ids) || ids.length === 0) return null;
  const parsed = ids.map((id) => {
    if (typeof id !== "number" && typeof id !== "string") return NaN;
    if (typeof id === "string" && !/^[0-9]+$/.test(id.trim())) return NaN;
    return Number(id);
  });
  if (
    parsed.some((id) => !Number.isSafeInteger(id) || id <= 0 || id > 2147483647)
  )
    return null;
  return [...new Set(parsed)];
};

const updateBulkTestStatus = async (testIds, status, update) =>
  runInTransaction(async (client) => {
    if (status === "published") {
      const { rows: tests } = await client.query(
        "SELECT * FROM tests WHERE id = ANY($1::int[]) AND is_deleted IS NOT TRUE ORDER BY id FOR UPDATE",
        [testIds],
      );
      const foundIds = new Set(tests.map((test) => Number(test.id)));
      const errors = testIds
        .filter((id) => !foundIds.has(id))
        .map((testId) => ({
          testId,
          errors: [{ field: "testId", message: "Test is missing or deleted" }],
        }));
      for (const test of tests) {
        const { errors: validationErrors } = await getPublicationValidation(
          test,
          client,
        );
        if (validationErrors.length) {
          errors.push({ testId: test.id, errors: validationErrors });
        }
      }
      if (errors.length) return { errors };
    }
    return update(client);
  });

const sendPublicationErrors = (res, errors) =>
  res.status(400).json({
    success: false,
    message: "Cannot publish: validation failed",
    code: "VALIDATION_FAILED",
    errors,
  });

// POST /api/admin/tests/bulk-status - Bulk update test status
router.post("/tests/bulk-status", async (req, res) => {
  try {
    const { ids, status } = req.body;
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "No test IDs provided" });
    }
    if (!["published", "active", "draft"].includes(status)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid bulk test status" });
    }
    const targetStatus =
      status === "published" || status === "active" ? "published" : "draft";
    // Keep is_active = true when reverting to draft (mirrors POST /tests/:id/unpublish)
    const isActive = true;

    // Validate ids are positive integers
    const validIds = normalizeBulkTestIds(ids);
    if (!validIds) {
      return res
        .status(400)
        .json({ success: false, message: "No valid test IDs provided" });
    }

    const result = await updateBulkTestStatus(
      validIds,
      targetStatus,
      async (client) => {
        const resUpdate = await client.query(
          `UPDATE tests SET status = $1::varchar, is_active = $2,
             version = COALESCE(version, 1) + 1, updated_at = NOW()
           WHERE id = ANY($3::int[]) AND is_deleted IS NOT TRUE`,
          [targetStatus, isActive, validIds],
        );
        if (targetStatus === "draft") {
          await client.query(
            `UPDATE live_tests SET is_active = false, status = 'draft', updated_at = NOW() WHERE test_id = ANY($1) AND is_active = true`,
            [validIds],
          );
        }
        return resUpdate;
      },
    );
    if (result.errors) return sendPublicationErrors(res, result.errors);

    await invalidateTestCaches();
    res.json({ success: true, updated: result.rowCount, status: targetStatus });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /api/admin/tests/:id - Get single test
router.get("/tests/:id", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    const testsWithBanners = await attachTestBannerUrls([test]);
    res.json({ success: true, data: testsWithBanners[0] });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests - Create test
router.post("/tests", validateBody(testSchema), async (req, res) => {
  try {
    if (req.body.type === "mock") req.body.type = "mock-tests";
    if (req.body.slug) {
      const existingSlug = await dbHelpers.findOne("tests", {
        slug: req.body.slug,
      });
      if (existingSlug) {
        return res.status(400).json({
          success: false,
          message: "A test with this slug already exists",
        });
      }
    }
    const testSeriesId = getTestSeriesId(req.body);
    if (testSeriesId) {
      const existingSeries = await dbHelpers.findById(
        "testSeries",
        testSeriesId,
      );
      if (!existingSeries) {
        return res.status(400).json({
          success: false,
          message: "The specified test series does not exist",
        });
      }
    }
    const testCategoryId = req.body.testCategoryId || req.body.test_category_id;
    if (testCategoryId) {
      const existingCat = await dbHelpers.findById(
        "testCategories",
        testCategoryId,
      );
      if (!existingCat) {
        return res.status(400).json({
          success: false,
          message: "The specified test category does not exist",
        });
      }
    }

    // FIX: Unify stage linking — prefer stageIds[] array, deprecate tier string matching
    const rawStageIds = req.body.stageIds ?? req.body.stage_ids;
    const stageIds = Array.isArray(rawStageIds) ? rawStageIds : [];
    if (req.body.tier && !stageIds.length) {
      const matchedStages = await dbHelpers.find("stages", {
        name: req.body.tier,
      });
      if (matchedStages.length > 0) {
        stageIds.push(matchedStages[0]._id || matchedStages[0].id);
      }
    }

    const stageId =
      req.body.stageId ||
      req.body.stage_id ||
      (stageIds.length === 1 ? stageIds[0] : null);

    const categoryError = await getTestCategoryScopeError(
      pool,
      testCategoryId,
      testSeriesId,
      [stageId, ...stageIds],
    );
    if (categoryError)
      return res.status(400).json({ success: false, message: categoryError });

    const payload = normalizeTestPayloadForDb({
      ...req.body,
      slug:
        req.body.slug ||
        `${(req.body.title || "test")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")}-${Date.now()}`,
      bannerAssetId: parseAssetId(
        req.body.bannerAssetId || req.body.banner_asset_id,
      ),
      promotionBannerAssetId: parseAssetId(
        req.body.promotionBannerAssetId || req.body.promotion_banner_asset_id,
      ),
      stageIds,
      stage_ids: stageIds,
      stage_id: stageId,
      stageId,
      status: req.body.status || "draft",
    });

    if (req.body.tier && stageIds.length > 0) {
      logger.warn(
        `[DEPRECATION] Test created with tier="${req.body.tier}" — prefer using stageIds[] instead.`,
      );
    }

    if (
      [LIFECYCLE_STATES.PUBLISHED, LIFECYCLE_STATES.SCHEDULED].includes(
        payload.status,
      )
    ) {
      const { errors } = await getPublicationValidation({ ...payload, id: 0 });
      if (errors.length) return sendPublicationErrors(res, errors);
    }

    const sectionIds = Array.isArray(req.body.sectionIds)
      ? req.body.sectionIds
          .map((id) => Number.parseInt(id, 10))
          .filter(Number.isInteger)
      : [];

    const newTest = await runInTransaction(async (client) => {
      const inserted = await dbHelpers.insertOne("tests", payload, client);
      if (sectionIds.length > 0 && inserted?.id) {
        await syncTestSections(client, inserted.id, sectionIds);
      }
      if (
        inserted &&
        Boolean(
          inserted.isLive ??
          inserted.is_live ??
          payload.isLive ??
          payload.is_live,
        )
      ) {
        await syncLiveTestRow(client, { ...payload, ...inserted });
      }
      return inserted;
    });

    await invalidateTestCaches();
    res.status(201).json({ success: true, data: newTest });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// PUT /api/admin/tests/:id - Update test
router.put("/tests/:id", validateBody(testSchema), async (req, res) => {
  try {
    if (req.body.type === "mock") req.body.type = "mock-tests";
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }

    const expectedVersion =
      req.body.expectedVersion ?? req.body.expected_version;
    const versionConflict = checkExpectedVersionConflict(test, expectedVersion);
    if (versionConflict) {
      return res.status(versionConflict.status).json(versionConflict.body);
    }

    if (req.body.slug && req.body.slug !== test.slug) {
      const existingSlug = await dbHelpers.findOne("tests", {
        slug: req.body.slug,
      });
      if (
        existingSlug &&
        String(existingSlug.id || existingSlug._id) !==
          String(test.id || test._id)
      ) {
        return res.status(400).json({
          success: false,
          message: "A test with this slug already exists",
        });
      }
    }

    const testCategoryId = req.body.testCategoryId || req.body.test_category_id;
    if (testCategoryId) {
      const existingCat = await dbHelpers.findById(
        "testCategories",
        testCategoryId,
      );
      if (!existingCat) {
        return res.status(400).json({
          success: false,
          message: "The specified test category does not exist",
        });
      }
    }

    // FIX BUG [T-MEDIUM]: Apply stage resolution logic on PUT (same as POST)
    const existingStageIds = Array.isArray(test.stageIds)
      ? test.stageIds
      : Array.isArray(test.stage_ids)
        ? test.stage_ids
        : [];
    const rawStageIds = req.body.stageIds ?? req.body.stage_ids;
    const stageIds = Array.isArray(rawStageIds)
      ? rawStageIds
      : existingStageIds;
    if (req.body.tier && stageIds.length === existingStageIds.length) {
      const matchedStages = await dbHelpers.find("stages", {
        name: req.body.tier,
      });
      if (matchedStages.length > 0) {
        const matchedId = matchedStages[0]._id || matchedStages[0].id;
        if (!stageIds.includes(matchedId)) {
          stageIds.push(matchedId);
        }
      }
    }

    const suppliedStage = Object.hasOwn(req.body, "stage_id")
      ? req.body.stage_id
      : req.body.stageId;
    const stageId =
      suppliedStage !== undefined
        ? suppliedStage || null
        : Array.isArray(rawStageIds)
          ? stageIds.length === 1
            ? stageIds[0]
            : null
          : req.body.tier && stageIds.length === 1
            ? stageIds[0]
            : (test.stageId ?? test.stage_id ?? null);

    const hasCategoryUpdate = ["testCategoryId", "test_category_id"].some(
      (key) => Object.hasOwn(req.body, key),
    );
    const hasSeriesUpdate = [
      "testSeriesId",
      "test_series_id",
      "seriesId",
      "series_id",
    ].some((key) => Object.hasOwn(req.body, key));
    const hasStageUpdate = [
      "stageId",
      "stage_id",
      "stageIds",
      "stage_ids",
      "tier",
    ].some((key) => Object.hasOwn(req.body, key));
    if (hasCategoryUpdate || hasSeriesUpdate || hasStageUpdate) {
      const categoryError = await getTestCategoryScopeError(
        pool,
        hasCategoryUpdate
          ? testCategoryId
          : (test.testCategoryId ?? test.test_category_id),
        hasSeriesUpdate ? getTestSeriesId(req.body) : getTestSeriesId(test),
        [stageId, ...stageIds],
      );
      if (categoryError)
        return res.status(400).json({ success: false, message: categoryError });
    }

    const currentStatus = String(test.status || "draft").toLowerCase();
    const rawRequestedStatus =
      req.body.status !== undefined && req.body.status !== ""
        ? String(req.body.status).trim().toLowerCase()
        : null;
    const targetStatus =
      rawRequestedStatus === "active"
        ? LIFECYCLE_STATES.PUBLISHED
        : rawRequestedStatus || currentStatus;

    if (!Object.values(LIFECYCLE_STATES).includes(targetStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid target status '${req.body.status}'. Allowed states: ${Object.values(LIFECYCLE_STATES).join(", ")}`,
      });
    }

    if (targetStatus !== currentStatus) {
      const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
      const allowDirectPublishFromDraft =
        currentStatus === LIFECYCLE_STATES.DRAFT &&
        targetStatus === LIFECYCLE_STATES.PUBLISHED;
      if (!allowed.includes(targetStatus) && !allowDirectPublishFromDraft) {
        return res.status(400).json({
          success: false,
          message: `Invalid transition from '${currentStatus}' to '${targetStatus}'. Allowed transitions: ${allowed.join(", ") || "none"}`,
        });
      }
    }

    const updateInput = {
      ...req.body,
      stageIds,
      stage_ids: stageIds,
      stage_id: stageId,
      stageId,
      status: targetStatus,
      version: Number(test.version ?? 1) + 1,
    };
    delete updateInput.expectedVersion;
    delete updateInput.expected_version;

    if (
      ("scheduledEnd" in req.body || "scheduled_end" in req.body) &&
      updateInput.availability === undefined &&
      test.availability &&
      typeof test.availability === "object"
    ) {
      updateInput.availability = { ...test.availability };
    }

    if (
      targetStatus === LIFECYCLE_STATES.PUBLISHED &&
      currentStatus !== LIFECYCLE_STATES.PUBLISHED
    ) {
      updateInput.publishedAt = new Date().toISOString();
      updateInput.published_at = updateInput.publishedAt;
    } else if (targetStatus === LIFECYCLE_STATES.ARCHIVED) {
      updateInput.archivedAt = new Date().toISOString();
      updateInput.archived_at = updateInput.archivedAt;
      updateInput.isActive = false;
      updateInput.is_active = false;
      updateInput.isLive = false;
      updateInput.is_live = false;
    }
    if (
      targetStatus !== LIFECYCLE_STATES.ARCHIVED &&
      hasLiveIntent({
        ...test,
        ...updateInput,
        isLive:
          req.body.isLive ?? req.body.is_live ?? test.isLive ?? test.is_live,
      })
    ) {
      updateInput.isLive = true;
      updateInput.is_live = true;
    }

    if ("bannerAssetId" in req.body || "banner_asset_id" in req.body) {
      updateInput.bannerAssetId = parseAssetId(
        req.body.bannerAssetId ?? req.body.banner_asset_id,
      );
    }
    if (
      "promotionBannerAssetId" in req.body ||
      "promotion_banner_asset_id" in req.body
    ) {
      updateInput.promotionBannerAssetId = parseAssetId(
        req.body.promotionBannerAssetId ?? req.body.promotion_banner_asset_id,
      );
    }

    const incomingComingSoon = req.body.isComingSoon ?? req.body.is_coming_soon;
    if (incomingComingSoon !== undefined) {
      updateInput.isComingSoon = incomingComingSoon === true;
      updateInput.is_coming_soon = incomingComingSoon === true;
    }
    const payload = normalizeTestPayloadForDb(updateInput);
    const effectiveTest = {
      ...test,
      ...payload,
      ...(incomingComingSoon !== undefined
        ? {
            isComingSoon: incomingComingSoon === true,
            is_coming_soon: incomingComingSoon === true,
          }
        : {}),
      id: test.id,
    };
    const releasesAnnouncement =
      isComingSoonAnnouncement(test) &&
      !isComingSoonAnnouncement(effectiveTest) &&
      [LIFECYCLE_STATES.PUBLISHED, LIFECYCLE_STATES.SCHEDULED].includes(
        payload.status,
      );

    if (req.body.tier && stageIds.length > existingStageIds.length) {
      logger.warn(
        `[DEPRECATION] Test updated with tier="${req.body.tier}" — prefer using stageIds[] instead.`,
      );
    }

    if (
      [LIFECYCLE_STATES.PUBLISHED, LIFECYCLE_STATES.SCHEDULED].includes(
        payload.status,
      ) &&
      (test.status !== payload.status || releasesAnnouncement)
    ) {
      const { errors } = await getPublicationValidation(effectiveTest);
      if (errors.length) return sendPublicationErrors(res, errors);
    }

    const hasSectionIds = req.body.sectionIds !== undefined;
    const sectionIds =
      hasSectionIds && Array.isArray(req.body.sectionIds)
        ? req.body.sectionIds
            .map((id) => Number.parseInt(id, 10))
            .filter(Number.isInteger)
        : [];
    const liveTouched =
      "isLive" in req.body ||
      "is_live" in req.body ||
      Boolean(test.isLive ?? test.is_live) ||
      Boolean(payload.isLive ?? payload.is_live);

    const updated = await runInTransaction(async (client) => {
      if (
        expectedVersion !== undefined &&
        expectedVersion !== null &&
        expectedVersion !== ""
      ) {
        const lockRes = await client.query(
          "SELECT version FROM tests WHERE id = $1 FOR UPDATE",
          [test.id],
        );
        const dbVer = lockRes?.rows?.[0]?.version;
        if (dbVer !== undefined && Number(dbVer) !== Number(expectedVersion)) {
          const err = new Error(
            `Test has been modified by another user (expected version ${expectedVersion}, current version ${dbVer})`,
          );
          err.statusCode = 409;
          err.code = "VERSION_CONFLICT";
          err.currentVersion = Number(dbVer);
          throw err;
        }
      }
      const updatedRow = await dbHelpers.updateById(
        "tests",
        test.id,
        payload,
        client,
      );
      if (hasSectionIds) {
        await syncTestSections(client, test.id, sectionIds, {
          unlinkMissing: true,
        });
      }
      if (releasesAnnouncement) {
        await publishTestRevision(client, test.id, req.user?.id ?? null);
      }
      if (liveTouched) {
        await syncLiveTestRow(client, {
          ...test,
          ...payload,
          ...(updatedRow || {}),
          id: test.id,
        });
      }
      return updatedRow;
    });

    await invalidateTestCaches();
    res.json({ success: true, data: updated });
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

// PUT /api/admin/tests/:id/lifecycle - State machine transition with versioning & audit
router.put("/tests/:id/lifecycle", async (req, res) => {
  try {
    const body = req.body || {};
    const status = body.status;
    const scheduledAt = body.scheduled_at ?? body.scheduledAt;
    const note = body.note;
    const shuffleSeed = body.shuffle_seed ?? body.shuffleSeed;
    if (!status || typeof status !== "string") {
      return res.status(400).json({
        success: false,
        message: "A valid target status string is required",
      });
    }

    const targetStatus = status.trim().toLowerCase();
    const validStates = Object.values(LIFECYCLE_STATES);
    if (!validStates.includes(targetStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid target status '${status}'. Allowed states: ${validStates.join(", ")}`,
      });
    }

    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }

    const expectedVersion =
      req.body.expectedVersion ?? req.body.expected_version;
    const versionConflict = checkExpectedVersionConflict(test, expectedVersion);
    if (versionConflict) {
      return res.status(versionConflict.status).json(versionConflict.body);
    }

    const currentStatus = String(test.status || "draft").toLowerCase();

    if (currentStatus === targetStatus) {
      return res.json({
        success: true,
        message: `Test is already in '${targetStatus}' status`,
        data: test,
        status: targetStatus,
        previousStatus: currentStatus,
      });
    }

    const allowed = ALLOWED_TRANSITIONS[currentStatus] || [];
    if (!allowed.includes(targetStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid transition from '${currentStatus}' to '${targetStatus}'. Allowed transitions: ${allowed.join(", ") || "none"}`,
      });
    }

    // Publication / Scheduling prerequisite checks
    if (
      targetStatus === LIFECYCLE_STATES.PUBLISHED ||
      targetStatus === LIFECYCLE_STATES.SCHEDULED
    ) {
      const { errors: detailedErrors } = await getPublicationValidation(
        {
          ...test,
          isLive: body.isLive ?? body.is_live ?? hasLiveIntent(test),
          ...(scheduledAt ? { scheduledAt, scheduled_at: scheduledAt } : {}),
        },
        pool,
        {
          checkAnswers:
            targetStatus === LIFECYCLE_STATES.PUBLISHED ||
            (targetStatus === LIFECYCLE_STATES.SCHEDULED &&
              (body.isLive ?? body.is_live ?? hasLiveIntent(test)) === true),
        },
      );
      if (detailedErrors.length > 0) {
        return res.status(400).json({
          success: false,
          message: "Publication prerequisite checks failed",
          errors: detailedErrors.map(({ message }) => message),
          detailedErrors,
        });
      }

      if (targetStatus === LIFECYCLE_STATES.SCHEDULED) {
        if (!scheduledAt || isNaN(new Date(scheduledAt).getTime())) {
          return res.status(400).json({
            success: false,
            message: "Scheduled tests require a valid future scheduledAt date",
          });
        }
        if (new Date(scheduledAt) <= new Date()) {
          return res.status(400).json({
            success: false,
            message: "scheduledAt date must be in the future",
          });
        }
      }
    }

    const newVersion =
      targetStatus === LIFECYCLE_STATES.PUBLISHED
        ? Number(test.version || 1) + 1
        : Number(test.version || 1);

    const updatePayload = {
      status: targetStatus,
      isActive: targetStatus !== LIFECYCLE_STATES.ARCHIVED,
      is_active: targetStatus !== LIFECYCLE_STATES.ARCHIVED,
      version: newVersion,
    };

    const explicitIsLive = body.isLive ?? body.is_live;
    const intendedLive = explicitIsLive ?? hasLiveIntent(test);
    if (targetStatus === LIFECYCLE_STATES.SCHEDULED) {
      updatePayload.scheduledAt = new Date(scheduledAt).toISOString();
      updatePayload.scheduled_at = new Date(scheduledAt).toISOString();
      if (explicitIsLive !== undefined || intendedLive) {
        updatePayload.isLive = Boolean(intendedLive);
        updatePayload.is_live = Boolean(intendedLive);
      }
    } else if (targetStatus === LIFECYCLE_STATES.PUBLISHED) {
      updatePayload.publishedAt = new Date().toISOString();
      updatePayload.published_at = new Date().toISOString();
      if (explicitIsLive !== undefined || intendedLive) {
        updatePayload.isLive = Boolean(intendedLive);
        updatePayload.is_live = Boolean(intendedLive);
      }
    } else if (targetStatus === LIFECYCLE_STATES.ARCHIVED) {
      updatePayload.archivedAt = new Date().toISOString();
      updatePayload.archived_at = new Date().toISOString();
      updatePayload.isLive = false;
      updatePayload.is_live = false;
    } else if (targetStatus === LIFECYCLE_STATES.DRAFT && intendedLive) {
      updatePayload.isLive = true;
      updatePayload.is_live = true;
    }

    if (shuffleSeed !== undefined && shuffleSeed !== null) {
      updatePayload.shuffleSeed = String(shuffleSeed);
      updatePayload.shuffle_seed = String(shuffleSeed);
    }

    const liveTouched =
      explicitIsLive !== undefined ||
      Boolean(test.isLive ?? test.is_live) ||
      Boolean(updatePayload.isLive ?? updatePayload.is_live);

    const updated = await runInTransaction(async (client) => {
      const updatedRow = await dbHelpers.updateById(
        "tests",
        test.id,
        normalizeTestPayloadForDb(updatePayload),
      );
      if (liveTouched) {
        await syncLiveTestRow(client, {
          ...test,
          ...updatePayload,
          ...(updatedRow || {}),
          id: test.id,
        });
      }
      return updatedRow;
    });

    try {
      await logAuditEvent({
        userId: req.user?.id,
        action: "TEST_LIFECYCLE_TRANSITION",
        resourceType: "test",
        resourceId: test.id,
        details: {
          previousStatus: currentStatus,
          status: targetStatus,
          version: newVersion,
          note: note || null,
          scheduledAt: updatePayload.scheduled_at || null,
          shuffleSeed: updatePayload.shuffle_seed || null,
        },
      });
    } catch (auditErr) {
      logger.warn(
        "Failed to write audit log for test lifecycle transition:",
        auditErr.message,
      );
    }

    await invalidateTestCaches();
    res.json({
      success: true,
      data: updated,
      previousStatus: currentStatus,
      status: targetStatus,
      version: newVersion,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests/:id/shuffle-preview - Deterministic question bank shuffle preview
router.post("/tests/:id/shuffle-preview", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }

    const seed =
      req.body?.seed ??
      req.query?.seed ??
      test.shuffleSeed ??
      test.shuffle_seed ??
      42;

    const result = await pool.query(
      `SELECT q.id, q.question_text, COALESCE(tq.marks, q.marks) AS marks,
              q.difficulty, q.topic, tq.section_id AS section_id
       FROM questions q ${testQuestionPlacementJoin}
       WHERE ${testQuestionPlacementFilter} ORDER BY q.id ASC`,
      [Number(test.id)],
    );

    const questions = result.rows.map((r) => dbHelpers.toCamel(r));
    const shuffled = shuffleQuestionsWithSeed(questions, seed);

    res.json({
      success: true,
      testId: test.id,
      seed,
      totalQuestions: questions.length,
      shuffledOrder: shuffled.map((q, idx) => ({
        position: idx + 1,
        questionId: q.id || q._id,
        topic: q.topic,
        marks: q.marks,
        difficulty: q.difficulty,
      })),
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests/:id/duplicate - Duplicate test (copies the test row
// and its sections, then re-links the SAME question bank rows via
// test_questions with the duplicated section placement; never clones questions)
router.post("/tests/:id/duplicate", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }

    const sourceTestId = test.id || test._id;
    const baseSlug = test.slug || `test-${Date.now()}`;
    const duplicateSlug = `${baseSlug}-copy-${Date.now()}`;
    const newTitle = `${test.title || test.name || "Untitled"} (Copy)`;

    const result = await dbHelpers.withTransaction(async (client) => {
      const getCopyColumns = async (table, excluded) => {
        const { rows } = await client.query(
          `SELECT column_name FROM information_schema.columns
           WHERE table_schema = current_schema() AND table_name = $1
             AND is_generated = 'NEVER' AND is_identity = 'NO'
             AND NOT (column_name = ANY($2::text[]))
           ORDER BY ordinal_position`,
          [
            table,
            [
              "id",
              "_id",
              "public_id",
              "public_id_uuid",
              "created_at",
              "updated_at",
              ...excluded,
            ],
          ],
        );
        return rows.map(({ column_name }) => column_name);
      };

      const copyRow = async (table, columns, sourceId, overrides) => {
        const params = [];
        const quoted = (name) => `"${name.replaceAll('"', '""')}"`;
        const projections = columns.map((column) => {
          if (!Object.hasOwn(overrides, column)) return quoted(column);
          return `$${params.push(overrides[column])}`;
        });
        params.push(sourceId);
        const { rows } = await client.query(
          `INSERT INTO ${table} (${columns.map(quoted).join(", ")})
           SELECT ${projections.join(", ")} FROM ${table} WHERE id = $${params.length}
           RETURNING id`,
          params,
        );
        return rows[0].id;
      };

      const testColumns = await getCopyColumns("tests", [
        "published_at",
        "live_at",
        "archived_at",
        "expired_at",
        "attempt_count",
        "scheduled_at",
        "deleted_at",
        "deleted_by",
        "is_deleted",
        "source_test_id",
      ]);
      const testSource =
        test.metadata && typeof test.metadata === "object"
          ? { ...test.metadata }
          : {};
      for (const key of [
        "officialPaperId",
        "officialRevision",
        "previousTestId",
        "importFingerprint",
      ]) {
        delete testSource[key];
      }
      const newTestId = await copyRow("tests", testColumns, sourceTestId, {
        title: newTitle,
        slug: duplicateSlug,
        status: "draft",
        is_active: false,
        is_live: false,
        is_coming_soon: false,
        version: 1,
        metadata: { ...testSource, duplicatedFromTestId: sourceTestId },
      });

      const sectionColumns = await getCopyColumns("test_sections", [
        "deleted_at",
        "deleted_by",
      ]);
      const { rows: sections } = await client.query(
        "SELECT id FROM test_sections WHERE test_id = $1 ORDER BY id",
        [sourceTestId],
      );
      const sectionIds = new Map();
      for (const { id } of sections) {
        sectionIds.set(
          id,
          await copyRow("test_sections", sectionColumns, id, {
            test_id: newTestId,
          }),
        );
      }

      const { rows: placements } = await client.query(
        `SELECT q.id,
                ${testQuestionNumber} AS placement_number,
                ${testQuestionDisplayOrder} AS placement_order,
                ${testQuestionSectionId} AS placement_section_id,
                COALESCE(tq.marks, q.marks) AS placement_marks,
                COALESCE(tq.negative_marks, q.negative_marks) AS placement_negative_marks
         FROM questions q ${testQuestionPlacementJoin}
         WHERE ${testQuestionPlacementFilter}
         ORDER BY placement_order, q.id`,
        [sourceTestId],
      );
      await cloneTestPlacements(client, newTestId, placements, sectionIds);

      return { newTestId, newTitle };
    });

    await logAuditEvent({
      action: "create",
      resource: "tests",
      resourceId: String(result.newTestId),
      adminId: req.user?.id,
      adminEmail: req.user?.email,
      adminName: req.user?.name,
      ipAddress: getClientIp(req),
      userAgent: req.headers["user-agent"],
      details: {
        duplicatedFrom: String(sourceTestId),
        newTitle: result.newTitle,
        slug: duplicateSlug,
      },
      status: "success",
      requestMethod: req.method,
      requestPath: req.originalUrl,
      description: `Duplicated test ${sourceTestId} -> ${result.newTestId}`,
    });

    await invalidateTestCaches();
    res.status(201).json({
      success: true,
      data: { newTestId: result.newTestId, newTitle: result.newTitle },
    });
  } catch (error) {
    logger.error("[Tests] Error duplicating test:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

const getPublicationValidation = async (
  test,
  db = pool,
  { checkAnswers = true } = {},
) => {
  const testId = Number(test.id);
  const validationErrors = [];
  if (hasLiveIntent(test)) {
    const startRaw =
      test.scheduledAt ??
      test.scheduled_at ??
      test.startTime ??
      test.start_time ??
      test.liveSchedule ??
      test.live_schedule;
    const endRaw =
      test.endTime ??
      test.end_time ??
      test.scheduledEnd ??
      test.scheduled_end ??
      test.availability?.scheduledEnd;
    const start = startRaw ? new Date(startRaw).getTime() : NaN;
    const duration = Number(test.duration);
    const end = endRaw
      ? new Date(endRaw).getTime()
      : Number.isFinite(duration) && duration > 0
        ? start + duration * 60_000
        : NaN;
    if (!Number.isFinite(start))
      validationErrors.push({
        field: "scheduledAt",
        message:
          "Live tests require a valid scheduled start time before publishing",
      });
    else if (!Number.isFinite(end) || end <= start)
      validationErrors.push({
        field: "scheduledEnd",
        message: "Live test end must be after its scheduled start",
      });
    else if (!isComingSoonAnnouncement(test) && end <= Date.now())
      validationErrors.push({
        field: "scheduledEnd",
        message: "Reschedule the ended live event before enabling attempts",
      });
  }
  if (isComingSoonAnnouncement(test)) {
    return {
      errors: validationErrors,
      questionCount:
        Number(test.totalQuestions ?? test.total_questions ?? 0) || 0,
    };
  }
  let fileQuestions;
  let questionCount;
  if ((test.contentSource ?? test.content_source) === "json-file") {
    const { fetchQuestionsFromJsonFile } =
      await import("../../modules/tests/test.helpers.js");
    try {
      fileQuestions = await fetchQuestionsFromJsonFile(test);
    } catch (error) {
      logger.error("[Tests] Cannot read publication content", {
        testId,
        code: error.code,
      });
      return {
        errors: [
          {
            field: "contentPath",
            message:
              "Cannot read the saved JSON. Check storage before publishing.",
          },
        ],
        questionCount: 0,
      };
    }
    questionCount = fileQuestions.length;
  } else {
    const questionsResult = await db.query(
      `SELECT COUNT(*)::int as c FROM questions q ${testQuestionPlacementJoin} WHERE ${testQuestionPlacementFilter}`,
      [testId],
    );
    questionCount =
      questionsResult.rows[0]?.c ?? questionsResult.rows[0]?.count ?? 0;
  }

  const prereqCheck = validatePublicationPrerequisites(
    { ...test, totalQuestions: questionCount, total_questions: questionCount },
    questionCount,
  );
  if (!prereqCheck.valid) {
    for (const msg of prereqCheck.errors) {
      validationErrors.push({
        field: msg.includes("duration")
          ? "duration"
          : msg.includes("totalMarks")
            ? "totalMarks"
            : "totalQuestions",
        message: msg,
      });
    }
  }

  if (checkAnswers && questionCount > 0) {
    const questionsCheckResult = fileQuestions
      ? { rows: fileQuestions }
      : await db.query(
          `SELECT q.id, q.question_number, q.correct_option, q.correct_answer,
                  q.options, q.options_hi, q.type, q.question_type, q.source_config
       FROM questions q
       ${testQuestionPlacementJoin}
       WHERE ${testQuestionPlacementFilter}`,
          [testId],
        );

    const missingAnswers = [];
    const invalidOptions = [];

    for (const q of questionsCheckResult?.rows || []) {
      const qType = getQuestionResponseType(q);
      const effectiveAnswer =
        getStoredResponseKey(q) ??
        q.correct_option ??
        q.correctOption ??
        q.correct_answer ??
        q.correctAnswer;
      if (
        qType !== "descriptive" &&
        (effectiveAnswer === null ||
          effectiveAnswer === undefined ||
          effectiveAnswer === "")
      ) {
        missingAnswers.push(q.question_number || q.id);
      }
      const options = q.options?.length
        ? q.options
        : (q.optionsHi ?? q.options_hi);
      if (
        qType === "choice" &&
        (!Array.isArray(options) || options.length < 2)
      ) {
        invalidOptions.push(q.question_number || q.id);
      }
    }

    if (missingAnswers.length > 0) {
      validationErrors.push({
        field: "correctOption",
        message: `${missingAnswers.length} question(s) missing correct answer: #${missingAnswers.slice(0, 5).join(", ")}${missingAnswers.length > 5 ? "..." : ""}`,
      });
    }

    if (invalidOptions.length > 0) {
      validationErrors.push({
        field: "options",
        message: `${invalidOptions.length} question(s) need at least 2 options: #${invalidOptions.slice(0, 5).join(", ")}${invalidOptions.length > 5 ? "..." : ""}`,
      });
    }
  }
  return { errors: validationErrors, questionCount };
};

// POST /api/admin/tests/:id/publish - Publish test (validate then mark as ready)
// GET /api/admin/tests/:id/revisions - list immutable published revisions
router.get("/tests/:id/revisions", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    const revisions = await listTestRevisions(pool, test.id);
    res.json({ success: true, data: revisions });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /api/admin/tests/:id/revisions/:revisionId - full frozen snapshot
router.get("/tests/:id/revisions/:revisionId", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    const revision = await getTestRevision(
      pool,
      test.id,
      req.params.revisionId,
    );
    if (!revision) {
      return res
        .status(404)
        .json({ success: false, message: "Revision not found" });
    }
    res.json({ success: true, data: revision });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests/:id/revisions - freeze current config as a new revision
router.post("/tests/:id/revisions", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    const revision = await runInTransaction((client) =>
      publishTestRevision(client, test.id, req.user?.id ?? null),
    );
    await invalidateTestCaches();
    res.status(201).json({ success: true, data: revision });
  } catch (error) {
    if (error?.code === "TIMING_CONFIGURATION_INVALID") {
      return res
        .status(409)
        .json({ success: false, code: error.code, message: error.message });
    }
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});
router.post("/tests/:id/publish", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }

    const expectedVersion =
      req.body?.expectedVersion ?? req.body?.expected_version;
    const versionConflict = checkExpectedVersionConflict(test, expectedVersion);
    if (versionConflict) {
      return res.status(versionConflict.status).json(versionConflict.body);
    }

    const currentStatus = String(test.status || "draft").toLowerCase();
    if (currentStatus === LIFECYCLE_STATES.ARCHIVED) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid transition from 'archived' to 'published'. Restore test to draft first.",
      });
    }

    const { errors: validationErrors, questionCount } =
      await getPublicationValidation(test);

    if (validationErrors.length > 0) {
      return res.status(400).json({
        success: false,
        message: "Cannot publish: validation failed",
        code: "VALIDATION_FAILED",
        errors: validationErrors,
      });
    }

    const totalMarks = test.total_marks || test.totalMarks || questionCount * 2;
    const nextVersion = Number(test.version ?? 1) + 1;
    const explicitIsLive = req.body?.isLive ?? req.body?.is_live;
    const publishPayload = {
      status: "published",
      publishedAt: new Date().toISOString(),
      published_at: new Date().toISOString(),
      isActive: true,
      is_active: true,
      total_questions: questionCount,
      total_marks: totalMarks,
      version: nextVersion,
    };
    const intendedLive = explicitIsLive ?? hasLiveIntent(test);
    if (explicitIsLive !== undefined || intendedLive) {
      publishPayload.isLive = Boolean(intendedLive);
      publishPayload.is_live = Boolean(intendedLive);
    }

    const liveTouched = explicitIsLive !== undefined || hasLiveIntent(test);

    let publishedRevision = null;
    const updated = await runInTransaction(async (client) => {
      const updatedRow = await dbHelpers.updateById(
        "tests",
        test.id,
        publishPayload,
        client,
      );
      // Freeze an immutable revision of the just-published configuration.
      if (!isComingSoonAnnouncement(test)) {
        publishedRevision = await publishTestRevision(
          client,
          test.id,
          req.user?.id ?? null,
        );
      }
      if (liveTouched) {
        await syncLiveTestRow(client, {
          ...test,
          ...publishPayload,
          ...(updatedRow || {}),
          id: test.id,
        });
      }
      return updatedRow;
    });

    await invalidateTestCaches();

    res.json({
      success: true,
      message: "Test published successfully",
      data: {
        ...updated,
        status: "published",
        version: nextVersion,
        revisionId: publishedRevision?.id ?? null,
        revisionVersion: publishedRevision?.version_number ?? null,
        total_questions: questionCount,
        total_marks: totalMarks,
      },
    });
  } catch (error) {
    if (error?.code === "TIMING_CONFIGURATION_INVALID") {
      return res
        .status(409)
        .json({ success: false, code: error.code, message: error.message });
    }
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests/:id/unpublish - Unpublish test (revert to draft)
router.post("/tests/:id/unpublish", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }

    const expectedVersion =
      req.body?.expectedVersion ?? req.body?.expected_version;
    const versionConflict = checkExpectedVersionConflict(test, expectedVersion);
    if (versionConflict) {
      return res.status(versionConflict.status).json(versionConflict.body);
    }

    const nextVersion = Number(test.version ?? 1) + 1;
    const unpublishPayload = {
      status: "draft",
      isActive: true,
      isLive: hasLiveIntent(test),
      is_live: hasLiveIntent(test),
      version: nextVersion,
    };

    const updated = await runInTransaction(async (client) => {
      const updatedRow = await dbHelpers.updateById(
        "tests",
        test.id,
        unpublishPayload,
      );
      if (hasLiveIntent(test)) {
        await syncLiveTestRow(client, {
          ...test,
          ...unpublishPayload,
          ...(updatedRow || {}),
          id: test.id,
        });
      }
      return updatedRow;
    });

    await invalidateTestCaches();
    res.json({
      success: true,
      message: "Test unpublished successfully",
      data: { ...updated, status: "draft", version: nextVersion },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests/:id/archive - Archive test (transition to archived)
router.post("/tests/:id/archive", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }

    const expectedVersion =
      req.body?.expectedVersion ?? req.body?.expected_version;
    const versionConflict = checkExpectedVersionConflict(test, expectedVersion);
    if (versionConflict) {
      return res.status(versionConflict.status).json(versionConflict.body);
    }

    const nextVersion = Number(test.version ?? 1) + 1;
    const archivePayload = {
      status: "archived",
      archivedAt: new Date().toISOString(),
      isActive: false,
      isLive: false,
      is_live: false,
      version: nextVersion,
    };

    const updated = await runInTransaction(async (client) => {
      const updatedRow = await dbHelpers.updateById(
        "tests",
        test.id,
        archivePayload,
      );
      if (test.isLive ?? test.is_live) {
        await syncLiveTestRow(client, {
          ...test,
          ...archivePayload,
          ...(updatedRow || {}),
          id: test.id,
        });
      }
      return updatedRow;
    });

    await invalidateTestCaches();
    res.json({
      success: true,
      message: "Test archived successfully",
      data: {
        ...updated,
        status: "archived",
        isActive: false,
        version: nextVersion,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// DELETE /api/admin/tests/:id - Delete test (cascade orphan questions)
router.delete("/tests/:id", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }

    const testId = test.id;

    const deleted = await dbHelpers.withTransaction(async (client) => {
      const deletedTest = await dbHelpers.softDelete(
        "tests",
        testId,
        req.user.id,
        client,
      );
      if (deletedTest) {
        await flagQuestionsOrphanedByTest(client, testId);
        await syncLiveTestRow(client, { id: testId }, { deleted: true });
      }
      return deletedTest;
    });
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    await invalidateTestCaches();
    res.json({ success: true, message: "Test moved to trash" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// PUT /api/admin/tests/:id/reassign - Reassign orphaned test
router.put("/tests/:id/reassign", async (req, res) => {
  try {
    const test = await Test.findByIdentifier(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Test not found" });
    }
    if (!(test._orphaned ?? test.Orphaned)) {
      return res
        .status(400)
        .json({ success: false, message: "Test is not orphaned" });
    }

    const { testCategoryId } = req.body;
    const testSeriesId = getTestSeriesId(req.body);
    const updateData = {
      _orphaned: false,
      _deletedSeriesId: null,
      orphanedAt: null,
    };

    if (testSeriesId) {
      const existingSeries = await dbHelpers.findById(
        "testSeries",
        testSeriesId,
      );
      if (!existingSeries) {
        return res.status(400).json({
          success: false,
          message: "The specified test series does not exist",
        });
      }
      updateData.seriesId = testSeriesId;
      updateData.series_id = testSeriesId;
    }

    if (testCategoryId) {
      const existingCat = await dbHelpers.findById(
        "testCategories",
        testCategoryId,
      );
      if (!existingCat) {
        return res.status(400).json({
          success: false,
          message: "The specified test category does not exist",
        });
      }
      updateData.testCategoryId = testCategoryId;
      updateData.test_category_id = testCategoryId;
    }

    const priorStages = test.stageIds ?? test.stage_ids;
    const categoryError = await getTestCategoryScopeError(
      pool,
      testCategoryId ?? test.testCategoryId ?? test.test_category_id,
      testSeriesId ?? getTestSeriesId(test),
      [
        test.stageId ?? test.stage_id,
        ...(Array.isArray(priorStages) ? priorStages : []),
      ],
    );
    if (categoryError)
      return res.status(400).json({ success: false, message: categoryError });

    const updated = await dbHelpers.updateById("tests", test.id, updateData);
    await invalidateTestCaches();
    res.json({ success: true, data: updated });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests/bulk-publish - Bulk publish/unpublish tests
router.post("/tests/bulk-publish", async (req, res) => {
  try {
    const testIds = normalizeBulkTestIds(
      req.body?.test_ids ?? req.body?.testIds,
    );
    const active =
      typeof req.body?.active === "boolean"
        ? req.body.active
        : typeof req.body?.is_active === "boolean"
          ? req.body.is_active
          : req.body?.isActive;
    if (!testIds) {
      return res
        .status(400)
        .json({ success: false, message: "testIds array is required" });
    }
    if (typeof active !== "boolean") {
      return res
        .status(400)
        .json({ success: false, message: "active boolean is required" });
    }

    const targetStatus = active ? "published" : "draft";
    // Keep is_active = true when unpublishing to draft (mirrors POST /tests/:id/unpublish)
    const result = await updateBulkTestStatus(testIds, targetStatus, (client) =>
      client.query(
        `UPDATE tests SET is_active = true, status = $2, updated_at = NOW()
         WHERE id = ANY($1::int[]) AND is_deleted IS NOT TRUE AND (status IS DISTINCT FROM $2 OR is_active != true)`,
        [testIds, targetStatus],
      ),
    );
    if (result.errors) return sendPublicationErrors(res, result.errors);

    await invalidateTestCaches();

    await logAuditEvent({
      action: "update",
      resource: "tests",
      resourceId: `bulk:${testIds.length}`,
      adminId: req.user?.id,
      adminEmail: req.user?.email,
      adminName: req.user?.name,
      ipAddress: getClientIp(req),
      userAgent: req.headers["user-agent"],
      details: { testIds, active, updatedCount: result.rowCount },
      status: "success",
      requestMethod: req.method,
      requestPath: req.originalUrl,
      description: `Bulk ${active ? "published" : "unpublished"} ${result.rowCount} tests`,
    });

    res.json({ success: true, updated: result.rowCount });
  } catch (error) {
    logger.error("[Tests] Error bulk publishing:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/tests/bulk - Bulk upload tests
router.post(
  "/tests/bulk",
  bulkQuestionUpload.single("file"),
  async (req, res) => {
    const startTime = new Date().toISOString();
    try {
      let normalizedRows = [];

      if (req.file?.buffer) {
        const extension = req.file.originalname
          .toLowerCase()
          .slice(req.file.originalname.lastIndexOf("."));
        if (extension === ".csv") {
          normalizedRows = parseCSVBuffer(req.file.buffer);
        } else if (extension === ".json") {
          const data = parseJSONBuffer(req.file.buffer);
          normalizedRows = Array.isArray(data) ? data : data.tests || [];
        } else {
          normalizedRows = await parseSpreadsheetBuffer(req.file.buffer);
        }
      } else if (Array.isArray(req.body?.tests)) {
        normalizedRows = req.body.tests;
      }

      if (!Array.isArray(normalizedRows) || normalizedRows.length === 0) {
        return res.status(400).json({
          success: false,
          message: "No valid test rows found in upload",
        });
      }

      const config = {
        testSeriesId: getTestSeriesId(req.body) || "",
        seriesId: req.body.seriesId || req.body.series_id || "",
        stageId: req.body.stageId ?? req.body.stage_id ?? "",
        categoryPathIds: req.body.categoryPathIds
          ? JSON.parse(req.body.categoryPathIds)
          : [],
        categoryPathNames: req.body.categoryPathNames
          ? JSON.parse(req.body.categoryPathNames)
          : [],
        category: req.body.category || "",
        examId: req.body.examId || req.body.exam_id || "",
        subCategory: req.body.subCategory || req.body.sub_category || "",
        testCategoryId:
          req.body.testCategoryId || req.body.test_category_id || "",
        isPro: req.body.isPro === "true" || req.body.isPro === true,
        isComingSoon:
          req.body.isComingSoon === "true" || req.body.isComingSoon === true,
        comingSoonDate: req.body.comingSoonDate || null,
        duration: Number(req.body.duration) || 60,
        totalQuestions: Number(req.body.totalQuestions) || 0,
        totalMarks: Number(req.body.totalMarks) || 0,
        passingMarks: Number(req.body.passingMarks) || 0,
        negativeMarking:
          req.body.negativeMarking != null
            ? Number(req.body.negativeMarking)
            : 0.5,
        difficulty: req.body.difficulty || "Medium",
        languages: (() => {
          if (!req.body.languages) return [];
          if (typeof req.body.languages === "string") {
            try {
              return JSON.parse(req.body.languages);
            } catch {
              return req.body.languages
                .split(",")
                .map((t) => t.trim())
                .filter(Boolean);
            }
          }
          if (Array.isArray(req.body.languages)) return req.body.languages;
          return [];
        })(),
        tags: (() => {
          if (!req.body.tags) return [];
          if (typeof req.body.tags === "string")
            return req.body.tags
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean);
          if (Array.isArray(req.body.tags)) return req.body.tags;
          return [];
        })(),
        bannerAssetId: parseAssetId(req.body.bannerAssetId),
        promotionBannerAssetId: parseAssetId(req.body.promotionBannerAssetId),
        isLive: req.body.isLive === "true" || req.body.isLive === true,
        subjectId: req.body.subjectId || "",
      };

      const skipDetails = [];
      const validTestCategoryIds = new Set();
      try {
        const testCats = await dbHelpers.find("testCategories", {
          isActive: true,
        });
        testCats.forEach((c) =>
          validTestCategoryIds.add(String(c.id || c._id)),
        );
      } catch {
        /* ignore */
      }

      const mapped = [];
      for (const [index, row] of normalizedRows.entries()) {
        const payload = mapBulkRowToTestPayload(row, config);
        if (!payload) {
          skipDetails.push({
            row: index + 1,
            reason: "Missing required field: title/name",
            rawData: { title: "(empty)" },
          });
          continue;
        }
        if (
          payload.testCategoryId &&
          validTestCategoryIds.size > 0 &&
          !validTestCategoryIds.has(String(payload.testCategoryId))
        ) {
          skipDetails.push({
            row: index + 1,
            reason: `Invalid testCategoryId: ${payload.testCategoryId}`,
            rawData: { testCategoryId: payload.testCategoryId },
          });
          continue;
        }
        if (!getTestSeriesId(payload)) {
          logger.warn(
            `[BulkUpload] Row ${index + 1} ("${payload.title}") has no testSeriesId`,
          );
        }
        const categoryError = await getTestCategoryScopeError(
          pool,
          payload.testCategoryId,
          getTestSeriesId(payload),
          [
            payload.stageId,
            ...(Array.isArray(payload.stageIds) ? payload.stageIds : []),
          ],
        );
        if (categoryError) {
          skipDetails.push({ row: index + 1, reason: categoryError });
          continue;
        }
        mapped.push(payload);
      }

      const validateOnly =
        req.body.validateOnly === "true" ||
        req.body.validateOnly === true ||
        req.body.validateOnly === "1";
      if (validateOnly) {
        return res.json({
          success: true,
          validateOnly: true,
          validation: mapped.map((p) => ({
            title: p.title,
            duration: p.duration,
            totalQuestions: p.totalQuestions,
            totalMarks: p.totalMarks,
            difficulty: p.difficulty,
            category: p.category,
            testSeriesId: getTestSeriesId(p),
          })),
          totalRows: normalizedRows.length,
          validRows: mapped.length,
          skipped: skipDetails.length,
          skipDetails: skipDetails.length > 0 ? skipDetails : undefined,
        });
      }

      if (mapped.length === 0) {
        return res.status(400).json({
          success: false,
          message: "All rows failed validation.",
          skipped: skipDetails.length,
          skipDetails,
        });
      }

      const CHUNK_SIZE = 500;
      let allInserted = [];
      for (let i = 0; i < mapped.length; i += CHUNK_SIZE) {
        const chunk = mapped.slice(i, i + CHUNK_SIZE);
        const inserted = await dbHelpers.insertMany(
          "tests",
          chunk.map((row) =>
            normalizeTestPayloadForDb({
              ...row,
              status: LIFECYCLE_STATES.DRAFT,
            }),
          ),
        );
        allInserted = allInserted.concat(inserted);
      }

      await invalidateTestCaches();

      try {
        await dbHelpers.insertOne("import_logs", {
          source: "admin-tests-bulk",
          file_name: req.file?.originalname || "unknown",
          total_records: normalizedRows?.length || 0,
          imported: allInserted.length || 0,
          skipped: skipDetails.length || 0,
          failed: Math.max(
            0,
            (normalizedRows?.length || 0) -
              allInserted.length -
              skipDetails.length,
          ),
          imported_by: req.user?.id || null,
          metadata: {
            started_at: startTime,
            completed_at: new Date().toISOString(),
            status: "completed",
          },
        });
      } catch (logErr) {
        logger.error("Import log error:", logErr);
      }

      res.status(201).json({
        success: true,
        data: allInserted,
        count: allInserted.length,
        skipped: skipDetails.length,
        skipDetails: skipDetails.length > 0 ? skipDetails : undefined,
      });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

export default router;
