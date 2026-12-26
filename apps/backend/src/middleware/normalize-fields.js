/**
 * Normalize Request Fields Middleware
 *
 * Purpose: Convert all incoming camelCase field names to snake_case before
 * they reach route handlers. This ensures consistent field naming throughout
 * the backend and eliminates the need for dual-field handling in route code.
 *
 * Also handles specific field aliasing for legacy fields (seriesId/series_id,
 * etc.) to ensure a single canonical field name.
 *
 * Usage: Apply selectively to routes that accept admin input.
 * Already exists: naming-conventions.js has toSnakeCase/toCamelCase utilities.
 * This middleware applies them at the request boundary.
 */

import { camelToSnake, snakeToCamel } from "../utils/naming-conventions.js";
import logger from "../infrastructure/logger/logger.js";

/**
 * Known legacy field name aliases that the frontend may send.
 * Maps camelCase -> snake_case canonical names.
 */
const FIELD_ALIASES = {
  // Category/exam fields
  examCategoryId: "exam_category_id",
  exam_category_id: "exam_category_id",
  testCategoryId: "test_category_id",
  test_category_id: "test_category_id",
  categoryId: "category_id",
  category_id: "category_id",

  // Series/test fields
  seriesId: "series_id",
  series_id: "series_id",
  testSeriesId: "test_series_id",
  test_series_id: "test_series_id",
  stageId: "stage_id",
  stage_id: "stage_id",
  testId: "test_id",
  test_id: "test_id",

  // Question fields
  questionText: "question_text",
  question_text: "question_text",
  questionTextHi: "question_text_hi",
  question_text_hi: "question_text_hi",
  correctOption: "correct_option",
  correct_option: "correct_option",
  optionsHi: "options_hi",
  options_hi: "options_hi",

  // User fields
  isPro: "is_pro",
  is_pro: "is_pro",
  isProUser: "is_pro_user",
  is_pro_user: "is_pro_user",
  isActive: "is_active",
  is_active: "is_active",
  isPinned: "is_pinned",
  is_pinned: "is_pinned",
  isComingSoon: "is_coming_soon",
  is_coming_soon: "is_coming_soon",
  isLive: "is_live",
  is_live: "is_live",
  createdAt: "created_at",
  created_at: "created_at",
  updatedAt: "updated_at",
  updated_at: "updated_at",

  // Content fields
  studyMaterialId: "study_material_id",
  study_material_id: "study_material_id",
  chapterId: "chapter_id",
  chapter_id: "chapter_id",
  topicId: "topic_id",
  topic_id: "topic_id",
  subjectId: "subject_id",
  subject_id: "subject_id",
  quizId: "quiz_id",
  quiz_id: "quiz_id",
  passageId: "passage_id",
  passage_id: "passage_id",
  bannerAssetId: "banner_asset_id",
  banner_asset_id: "banner_asset_id",
  imageAssetId: "image_asset_id",
  image_asset_id: "image_asset_id",
  videoAssetId: "video_asset_id",
  video_asset_id: "video_asset_id",
  thumbnailAssetId: "thumbnail_asset_id",
  thumbnail_asset_id: "thumbnail_asset_id",

  // Display/order fields
  displayOrder: "display_order",
  display_order: "display_order",
  sortOrder: "sort_order",
  sort_order: "sort_order",
  totalTests: "total_tests",
  total_tests: "total_tests",
  totalMarks: "total_marks",
  total_marks: "total_marks",
  passingMarks: "passing_marks",
  passing_marks: "passing_marks",
  negativeMarks: "negative_marks",
  negative_marks: "negative_marks",

  // Exam fields
  examId: "exam_id",
  exam_id: "exam_id",
  subCategoryId: "sub_category_id",
  sub_category_id: "sub_category_id",
  parentCategoryId: "parent_category_id",
  parent_category_id: "parent_category_id",
  ageLimit: "age_limit",
  age_limit: "age_limit",

  // Other common fields
  userId: "user_id",
  user_id: "user_id",
  attemptId: "attempt_id",
  attempt_id: "attempt_id",
  notificationType: "notification_type",
  notification_type: "notification_type",
  buttonText: "button_text",
  button_text: "button_text",
  buttonClass: "button_class",
  button_class: "button_class",
  originalPrice: "original_price",
  original_price: "original_price",
};

/**
 * Normalize a single request body object.
 * - Converts all camelCase keys to snake_case
 * - Deduplicates aliased fields (prefer existing snake_case if both exist)
 * - Preserves nested objects and arrays
 *
 * @param {Object} body - The request body to normalize
 * @returns {Object} Normalized body with snake_case keys
 */
export function normalizeRequestBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return body;
  }

  const result = {};
  // Tracks which raw input key won each canonical slot, so normalization
  // collisions are deterministic AND visible (key names only — never values).
  const winners = {};

  for (const [key, value] of Object.entries(body)) {
    // Determine the canonical snake_case name for this field
    const canonicalKey = FIELD_ALIASES[key] || camelToSnake(key);

    // On collision prefer the explicit snake_case form (already canonical);
    // otherwise first-writer wins. Either way, record it for the warn below.
    if (canonicalKey in result) {
      const prevKey = winners[canonicalKey];
      const keyIsCanonical = key === canonicalKey;
      const prevIsCanonical = prevKey === canonicalKey;
      if (keyIsCanonical && !prevIsCanonical) {
        let normalizedValue;
        if (
          value &&
          typeof value === "object" &&
          !Array.isArray(value) &&
          !(value instanceof Date)
        ) {
          normalizedValue = normalizeRequestBody(value);
        } else if (Array.isArray(value)) {
          normalizedValue = value.map((item) =>
            item && typeof item === "object" && !Array.isArray(item)
              ? normalizeRequestBody(item)
              : item,
          );
        } else {
          normalizedValue = value;
        }

        result[canonicalKey] = normalizedValue;
        winners[canonicalKey] = key;

        // Synchronize camelCase alias and previous alias with the overriding canonical value
        const camelKey = snakeToCamel(canonicalKey);
        if (camelKey && camelKey !== canonicalKey) {
          result[camelKey] = normalizedValue;
        }
        if (prevKey && prevKey !== canonicalKey) {
          result[prevKey] = normalizedValue;
        }
      }
      if (typeof console !== "undefined" && process.env.NODE_ENV !== "test") {
        logger.warn(
          `[normalizeFields] colliding keys "${prevKey}" and "${key}" both map to "${canonicalKey}" — kept "${winners[canonicalKey]}"`,
        );
      }
      continue;
    }
    winners[canonicalKey] = key;

    // Recursively normalize nested objects/arrays
    let normalizedValue;
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      !(value instanceof Date)
    ) {
      normalizedValue = normalizeRequestBody(value);
    } else if (Array.isArray(value)) {
      normalizedValue = value.map((item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? normalizeRequestBody(item)
          : item,
      );
    } else {
      normalizedValue = value;
    }

    result[canonicalKey] = normalizedValue;

    // Dual-alias: preserve original camelCase key and snakeToCamel(canonicalKey)
    // so existing route handlers expecting camelCase (e.g. stageIds, examIds, isActive)
    // are not starved by normalization.
    const camelKey = snakeToCamel(canonicalKey);
    if (camelKey && camelKey !== canonicalKey && !(camelKey in result)) {
      result[camelKey] = normalizedValue;
    }
    if (key !== canonicalKey && !(key in result)) {
      result[key] = normalizedValue;
    }
  }

  return result;
}

/**
 * Express middleware factory.
 * Applies body normalization to selected HTTP methods.
 *
 * @param {Object} options
 * @param {string[]} options.methods - HTTP methods to normalize (default: ['POST', 'PUT', 'PATCH'])
 * @param {boolean} options.normalizeQuery - Also normalize query params (default: false)
 * @returns {Function} Express middleware
 */
export function normalizeFields(options = {}) {
  const { methods = ["POST", "PUT", "PATCH"], normalizeQuery = false } =
    options;

  const upperMethods = methods.map((m) => m.toUpperCase());

  return (req, res, next) => {
    if (!upperMethods.includes(req.method)) {
      return next();
    }

    // Normalize request body
    if (req.body && typeof req.body === "object") {
      const normalized = normalizeRequestBody(req.body);
      req.body = normalized;
    }

    // Optionally normalize query params (Express 5 exposes req.query as a
    // getter-only prototype property, so shadow it via defineProperty instead
    // of assigning directly when not an own writable data property).
    if (normalizeQuery && req.query && typeof req.query === "object") {
      const normalizedQuery = normalizeRequestBody(req.query);
      const ownDesc = Object.getOwnPropertyDescriptor(req, "query");
      if (ownDesc && ownDesc.writable) {
        req.query = normalizedQuery;
      } else {
        Object.defineProperty(req, "query", {
          value: normalizedQuery,
          configurable: true,
          enumerable: true,
          writable: true,
        });
      }
    }

    next();
  };
}

export default normalizeFields;
