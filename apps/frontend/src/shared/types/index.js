import { profileMediaFrom } from "../utils/profileMedia.js";
// Frontend Type Definitions for Data Models
import { getNormalizedEnrolledSeries } from "../lib/enrollment.js";
import {
  decodeHtmlEntities,
  cleanHtmlWrapper,
  extractBilingualContent,
} from "../lib/htmlSanitizer.js";
import { parseLanguageList } from "../lib/language.js";
import { getAttemptQuestionType } from "../utils/attemptAnswers.js";

/**
 * User data structure
 * @typedef {Object} User
 * @property {string} id - User ID
 * @property {string} name - User's full name
 * @property {string} email - User's email address
 * @property {string} [mobile] - User's mobile number
 * @property {string} [role] - User role (user/admin)
 * @property {boolean} isProUser - Whether user has Pro Pass
 * @property {string|null} proPassExpiry - Expiry date of Pro Pass
 * @property {string[]} [enrolledSeries] - Array of enrolled series IDs
 * @property {Object} [attemptedTests] - Map of seriesId to attempt count
 * @property {string} [createdAt] - Creation timestamp
 */

/**
 * Test Series data structure
 * @typedef {Object} TestSeries
 * @property {string} id - Series ID (mapped from slug)
 * @property {string} slug - URL-friendly identifier
 * @property {string} title - Series title
 * @property {string} category - Category (SSC, Railway, etc.)
 * @property {string} [examId] - Exam ID (replaces legacy subcategory)
 * @property {string} [description] - Series description
 * @property {string} [image] - Image URL
 * @property {string} [thumbnail] - Thumbnail URL
 * @property {string} [icon] - Emoji or icon
 * @property {number} totalTests - Total number of tests
 * @property {number} freeTests - Number of free tests
 * @property {string} users - Active users count (formatted string)
 * @property {string} [activeUsers] - Active users count
 * @property {number} rating - Average rating (0-5)
 * @property {string[]} [tags] - Series tags
 * @property {string[]} [testTypes] - Available test types
 * @property {boolean} isActive - Whether series is active
 * @property {boolean} isPro - Whether series requires Pro Pass
 * @property {number} price - Price if paid
 * @property {string} difficulty - Difficulty level
 * @property {string[]} [stageNames] - Stage names (e.g., ["Tier 1", "Tier 2"])
 * @property {string} [createdAt] - Creation timestamp
 * @property {string} [updatedAt] - Last update timestamp
 */

/**
 * Test data structure
 * @typedef {Object} Test
 * @property {string} id - Test ID
 * @property {string} title - Test title
 * @property {string} category - Test category
 * @property {string} subCategory - Test sub-category
 * @property {string} type - Test type (Free/Pro)
 * @property {number} questions - Number of questions
 * @property {number} duration - Duration in minutes
 * @property {number} marks - Total marks
 * @property {string[]} tags - Test tags
 * @property {string} seriesId - Parent series ID
 * @property {string} [createdAt] - Creation timestamp
 */

/**
 * Question data structure
 * @typedef {Object} Question
 * @property {string} id - Question ID
 * @property {Object} text - Question text in different languages
 * @property {Object} options - Answer options in different languages
 * @property {number} correct - Index of correct answer
 * @property {string} section - Subject section
 * @property {string} explanation - Explanation text
 * @property {string} testId - Parent test ID
 */

/**
 * Study Material data structure
 * @typedef {Object} StudyMaterial
 * @property {string} id - Material ID
 * @property {string} title - Material title
 * @property {string} icon - Icon name
 * @property {number} topics - Number of topics
 * @property {number} videos - Number of videos
 * @property {number} pdf - Number of PDFs
 * @property {number} tests - Number of tests
 * @property {string} color - Text color class
 * @property {string} bg - Background color class
 * @property {Array} chapters - Array of chapters
 */

/**
 * Chapter data structure
 * @typedef {Object} Chapter
 * @property {number} id - Chapter ID
 * @property {string} title - Chapter title
 * @property {string} desc - Chapter description
 * @property {number} videos - Number of videos
 * @property {number} pdf - Number of PDFs
 * @property {string} duration - Total duration
 * @property {number} progress - Progress percentage
 */

// Data mapping functions

/**
 * Maps backend User model to frontend User type
 * @param {Object} backendUser - User object from backend
 * @returns {User} Frontend user object
 */
/**
 * Check if Pro Pass is active (not expired)
 * @param {boolean} isProUser - Whether user has Pro Pass
 * @param {string|null} expiryDate - Expiry date of Pro Pass
 * @returns {boolean} Whether Pro Pass is currently active
 */
function isProPassActive(isProUser, expiryDate) {
  if (!isProUser) return false;

  if (expiryDate) {
    const expiry = new Date(expiryDate);
    const now = new Date();
    return expiry > now;
  }

  // If isProUser is true but no expiry date, assume active
  return true;
}

export function mapUserToFrontend(backendUser) {
  // Read ONLY the backend-derived Pro flag. The backend computes it exactly
  // once, canonically, in `isProUserHelper(decryptedUser) || isAdmin`
  // (apps/backend/src/middleware/auth.middleware.js:658-665). There is no
  // `users.is_pro` column, so preferring that raw name contradicted the
  // backend's documented invariant AND shadowed the derived value — every Pro
  // gate (AuthProvider.hasProPass() trusts this field) inherited the bug.
  const isProUser = backendUser.isProUser ?? backendUser.is_pro_user ?? false;
  const proPassExpiry =
    backendUser.pro_expiry ||
    backendUser.proExpiry ||
    backendUser.proPassExpiry ||
    null;
  // Handle both camelCase and snake_case for enrolledSeries (PostgreSQL returns snake_case)
  const enrolledSeries =
    backendUser.enrolledSeries || backendUser.enrolled_series || [];
  return {
    id: backendUser.id || backendUser._id,
    name: backendUser.name,
    email: backendUser.email,
    mobile: backendUser.mobile,
    phone: backendUser.phone || backendUser.mobile,
    ...profileMediaFrom(backendUser),
    role: backendUser.role,
    isProUser,
    proPassExpiry,
    passType: backendUser.pass_type || backendUser.passType || "free",
    subscriptionPlan:
      backendUser.subscriptionPlan ?? backendUser.subscription_plan ?? null,
    subscription_plan:
      backendUser.subscription_plan ?? backendUser.subscriptionPlan ?? null,
    subscriptionTier:
      backendUser.subscriptionTier ?? backendUser.subscription_tier ?? null,
    subscription_tier:
      backendUser.subscription_tier ?? backendUser.subscriptionTier ?? null,
    plan: backendUser.plan ?? null,
    hasProPass: isProPassActive(isProUser, proPassExpiry),
    enrolledSeries: getNormalizedEnrolledSeries(enrolledSeries),
    attemptedTests: backendUser.attemptedTests || {},
    attemptedTestIds: backendUser.attemptedTestIds || [],
    dateOfBirth: backendUser.dateOfBirth || backendUser.date_of_birth,
    location: backendUser.location,
    education: backendUser.education,
    bio: backendUser.bio,
    notificationPreferences:
      backendUser.notificationPreferences ||
      backendUser.notification_preferences,
    privacy: backendUser.privacy,
    examPreferences:
      backendUser.examPreferences || backendUser.exam_preferences,
    createdAt: backendUser.created_at || backendUser.createdAt,
  };
}

/**
 * Maps backend TestSeries model to frontend TestSeries type
 * @param {Object} backendSeries - TestSeries object from backend
 * @returns {TestSeries} Frontend test series object
 */
const catalogCount = (...values) => {
  for (const value of values) {
    if (
      typeof value !== "number" &&
      (typeof value !== "string" || !value.trim())
    )
      continue;
    const count = Number(value);
    if (Number.isSafeInteger(count) && count >= 0) return count;
  }
  return undefined;
};

export function mapTestSeriesToFrontend(backendSeries) {
  if (!backendSeries) return null;
  const publicId =
    backendSeries.publicId ||
    backendSeries.public_id ||
    (typeof backendSeries.id === "string" && backendSeries.id.startsWith("ser_")
      ? backendSeries.id
      : null);
  const resolvedId = publicId || backendSeries.slug || backendSeries.id;
  const rawUsersCount =
    backendSeries.usersCount ??
    backendSeries.enrollmentCount ??
    backendSeries.users_count ??
    backendSeries.enrollment_count ??
    (typeof backendSeries.users === "number" ? backendSeries.users : null);
  const numericUsersCount =
    rawUsersCount !== null &&
    rawUsersCount !== undefined &&
    rawUsersCount !== "" &&
    Number.isFinite(Number(rawUsersCount))
      ? Number(rawUsersCount)
      : null;
  const rawEnrollmentCount =
    backendSeries.enrollmentCount ?? backendSeries.enrollment_count ?? null;
  const numericEnrollmentCount =
    rawEnrollmentCount !== null &&
    rawEnrollmentCount !== undefined &&
    rawEnrollmentCount !== "" &&
    Number.isFinite(Number(rawEnrollmentCount))
      ? Number(rawEnrollmentCount)
      : numericUsersCount;
  return {
    id: resolvedId,
    _id: backendSeries._id || backendSeries.id,
    dbId: backendSeries._id || backendSeries.id,
    public_id: publicId,
    publicId: publicId,
    slug: backendSeries.slug,
    title: backendSeries.title,
    category: backendSeries.category,
    examId: backendSeries.examId || backendSeries.exam_id || null,
    exam_id: backendSeries.examId || backendSeries.exam_id || null,
    examSlug:
      backendSeries.examSlug ||
      backendSeries.exam_slug ||
      backendSeries.examCategory ||
      backendSeries.exam_category ||
      null,
    exam_slug:
      backendSeries.exam_slug ||
      backendSeries.examSlug ||
      backendSeries.examCategory ||
      backendSeries.exam_category ||
      null,
    examCategory:
      backendSeries.examCategory ||
      backendSeries.exam_category ||
      backendSeries.examSlug ||
      backendSeries.exam_slug ||
      null,
    // Provide labels separately if they exist in the backend response
    categoryName:
      backendSeries.category_name || backendSeries.categoryName || null,
    examName: backendSeries.exam_name || backendSeries.examName || null,
    stageName: backendSeries.stage_name || backendSeries.stageName || null,
    stageNames: backendSeries.stageNames || backendSeries.stage_names || null,
    description: backendSeries.description,
    image:
      backendSeries.image ||
      backendSeries.thumbnail ||
      backendSeries.banner_url,
    thumbnail: backendSeries.thumbnail,
    icon: backendSeries.icon,
    totalTests: catalogCount(
      backendSeries.permanentTests,
      backendSeries.permanent_tests,
      backendSeries.totalTests,
      backendSeries.total_tests,
    ),
    permanentTests: catalogCount(
      backendSeries.permanentTests,
      backendSeries.permanent_tests,
    ),
    permanentCompletedTests: catalogCount(
      backendSeries.permanentCompletedTests,
      backendSeries.permanent_completed_tests,
    ),
    allPublishedItems: catalogCount(
      backendSeries.allPublishedItems,
      backendSeries.all_published_items,
    ),
    liveTests: catalogCount(backendSeries.liveTests, backendSeries.live_tests),
    quizzes: catalogCount(backendSeries.quizzes),
    freeTests: catalogCount(backendSeries.freeTests, backendSeries.free_tests),
    isDeleted:
      backendSeries.isDeleted === true || backendSeries.is_deleted === true,
    users:
      backendSeries.users ??
      (numericUsersCount !== null ? String(numericUsersCount) : null) ??
      backendSeries.activeUsers ??
      "0",
    usersCount: numericUsersCount ?? 0,
    enrollmentCount: numericEnrollmentCount ?? 0,
    activeUsers: backendSeries.activeUsers,
    // No invented rating: consumers already hide the badge when falsy.
    rating: backendSeries.rating ?? backendSeries.avgRating ?? null,
    tags: backendSeries.tags || [],
    testTypes: backendSeries.testTypes || backendSeries.test_types || [],
    testCounts: backendSeries.testCounts || backendSeries.test_counts || {},
    isActive:
      backendSeries.is_active !== undefined
        ? backendSeries.is_active
        : backendSeries.isActive !== false,
    status:
      backendSeries.status === "disabled"
        ? "archived"
        : backendSeries.status || "draft",
    isPro:
      backendSeries.is_pro !== undefined
        ? backendSeries.is_pro
        : backendSeries.isPro || false,
    price: backendSeries.price,
    difficulty: (
      backendSeries.difficulty ||
      backendSeries.difficulty_level ||
      "medium"
    ).toLowerCase(),
    isComingSoon:
      backendSeries.is_coming_soon || backendSeries.isComingSoon || false,
    stages: backendSeries.stages || [],
    // Added missing fields for card display and ordering
    languages: parseLanguageList(backendSeries.languages, ["English", "Hindi"]),
    order: backendSeries.order || 0,
    isPinned: backendSeries.is_pinned || backendSeries.isPinned || false,
    colourHex: backendSeries.colour_hex || backendSeries.colourHex || null,
    createdAt: backendSeries.createdAt || backendSeries.created_at,
    updatedAt: backendSeries.updatedAt || backendSeries.updated_at,
  };
}

export function mapTestToFrontend(backendTest) {
  if (!backendTest) return null;
  const bannerAssetId =
    backendTest.bannerAssetId || backendTest.banner_asset_id || null;
  const promotionBannerAssetId =
    backendTest.promotionBannerAssetId ||
    backendTest.promotion_banner_asset_id ||
    null;
  const resolvedId =
    backendTest.public_id ||
    backendTest.public_id_uuid ||
    backendTest.uuid ||
    (backendTest.id !== undefined && backendTest.id !== null
      ? String(backendTest.id)
      : null) ||
    (backendTest._id !== undefined && backendTest._id !== null
      ? String(backendTest._id)
      : null) ||
    backendTest.slug;

  const subCat =
    backendTest.subcategory ||
    backendTest.subCategory ||
    backendTest.sub_category ||
    null;
  // `tests.test_category_id` is the only category FK on the tests table. The
  // backend DTO also emits `categoryId`/`category_id`, but it sources them from
  // a `tests.category_id` column that no longer exists in the live schema, so
  // they always arrive null. Reading them as a fallback just made an id-shaped
  // field look populated on reconstructions that still carry the old column.
  const testCatId =
    backendTest.test_category_id ?? backendTest.testCategoryId ?? null;
  const subCatId =
    backendTest.sub_category_id || backendTest.subCategoryId || null;
  // exam_id is an integer FK on tests. It must NOT fall back to `subCat`, which
  // is a free-text category NAME — that put strings like "Full Mock Tests"
  // into the examId field for any test imported without an exam.
  const examId = backendTest.exam_id ?? backendTest.examId ?? null;

  const toNumericOrNull = (value) => {
    if (
      typeof value !== "number" &&
      !(typeof value === "string" && value.trim() !== "")
    ) {
      return null;
    }
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  };
  const rawNegativeMarking =
    backendTest.negativeMarking ?? backendTest.negative_marking;
  const negativeMarks =
    toNumericOrNull(backendTest.negativeMarks ?? backendTest.negative_marks) ??
    toNumericOrNull(rawNegativeMarking) ??
    (rawNegativeMarking === false ? 0 : null);

  return {
    id: resolvedId,
    _id: backendTest.id || backendTest._id,
    public_id:
      backendTest.public_id || backendTest.public_id_uuid || resolvedId,
    slug: backendTest.slug,
    title: backendTest.title,
    category: backendTest.category,
    subCategory: subCat,
    subcategory: subCat,
    sub_category: subCat,
    examId: examId,
    exam_id: examId,
    testCategoryId: testCatId,
    test_category_id: testCatId,
    subCategoryId: subCatId,
    sub_category_id: subCatId,
    testCategoryName:
      backendTest.test_category_name || backendTest.testCategoryName || null,
    categoryName: backendTest.category_name || backendTest.categoryName || null,
    categorySlug: backendTest.category_slug || backendTest.categorySlug || null,
    category_slug:
      backendTest.category_slug || backendTest.categorySlug || null,
    subCategorySlug:
      backendTest.sub_category_slug || backendTest.subCategorySlug || null,
    sub_category_slug:
      backendTest.sub_category_slug || backendTest.subCategorySlug || null,
    categoryPathIds:
      backendTest.category_path_ids || backendTest.categoryPathIds || [],
    category_path_ids:
      backendTest.category_path_ids || backendTest.categoryPathIds || [],
    categoryPathNames:
      backendTest.category_path_names || backendTest.categoryPathNames || [],
    category_path_names:
      backendTest.category_path_names || backendTest.categoryPathNames || [],
    type:
      backendTest.type ||
      (backendTest.is_pro || backendTest.isPro ? "Pro" : "Free"),
    testType: backendTest.testType ?? backendTest.test_type ?? null,
    catalogKind: backendTest.catalogKind ?? backendTest.catalog_kind ?? null,
    eventWindow: backendTest.eventWindow ?? backendTest.event_window ?? null,
    announcementSchedule: backendTest.announcementSchedule ?? null,
    liveTestId: backendTest.liveTestId ?? backendTest.live_test_id ?? null,
    isLive: backendTest.isLive === true || backendTest.is_live === true,
    isQuiz: backendTest.isQuiz === true || backendTest.is_quiz === true,
    isDeleted:
      backendTest.isDeleted === true || backendTest.is_deleted === true,
    isFree: backendTest.isFree === true || backendTest.is_free === true,
    isPublic: backendTest.isPublic ?? backendTest.is_public,
    startTime: backendTest.startTime ?? backendTest.start_time ?? null,
    endTime: backendTest.endTime ?? backendTest.end_time ?? null,
    scheduledAt: backendTest.scheduledAt ?? backendTest.scheduled_at ?? null,
    liveSchedule: backendTest.liveSchedule ?? backendTest.live_schedule ?? null,
    isPro:
      backendTest.is_pro !== undefined
        ? backendTest.is_pro
        : backendTest.isPro || false,
    totalQuestions:
      backendTest.total_questions || backendTest.totalQuestions || 0,
    totalMarks: toNumericOrNull(
      backendTest.total_marks ?? backendTest.totalMarks ?? backendTest.marks,
    ),
    questions:
      backendTest.questions ||
      backendTest.total_questions ||
      backendTest.totalQuestions ||
      0,
    duration: toNumericOrNull(backendTest.duration),
    year:
      backendTest.year || backendTest.pyq_year || backendTest.pyqYear || null,
    recruitmentYear: backendTest.pyq_year ?? backendTest.pyqYear ?? null,
    pyqYear:
      backendTest.pyq_year || backendTest.pyqYear || backendTest.year || null,
    pyq_year:
      backendTest.pyq_year || backendTest.pyqYear || backendTest.year || null,
    isPyq:
      backendTest.is_pyq !== undefined
        ? backendTest.is_pyq
        : backendTest.isPyq || false,
    is_pyq:
      backendTest.is_pyq !== undefined
        ? backendTest.is_pyq
        : backendTest.isPyq || false,
    tags: backendTest.tags || [],
    languages: parseLanguageList(backendTest.languages, []),
    isComingSoon:
      backendTest.is_coming_soon !== undefined
        ? backendTest.is_coming_soon
        : backendTest.isComingSoon || false,
    comingSoonDate:
      backendTest.coming_soon_date || backendTest.comingSoonDate || null,
    testSeriesId:
      backendTest.test_series_id ||
      backendTest.testSeriesId ||
      backendTest.series_id ||
      backendTest.seriesId,
    seriesId:
      backendTest.test_series_id ||
      backendTest.testSeriesId ||
      backendTest.series_id ||
      backendTest.seriesId,
    bannerAssetId,
    promotionBannerAssetId,
    bannerUrl:
      backendTest.bannerUrl ||
      backendTest.banner_url ||
      backendTest.bannerImageUrl ||
      backendTest.banner_image_url ||
      null,
    promotionBannerUrl:
      backendTest.promotionBannerUrl ||
      backendTest.promotion_banner_url ||
      null,
    isActive:
      backendTest.is_active !== undefined
        ? backendTest.is_active
        : backendTest.isActive !== false,
    difficulty: (
      backendTest.difficulty ||
      backendTest.difficulty_level ||
      "medium"
    ).toLowerCase(),
    stageId: backendTest.stage_id || backendTest.stageId,
    stage_id: backendTest.stage_id || backendTest.stageId,
    stageIds: backendTest.stage_ids || backendTest.stageIds || [],
    stage_ids: backendTest.stage_ids || backendTest.stageIds || [],
    tier: backendTest.tier || null,
    status:
      backendTest.status === "disabled"
        ? "archived"
        : backendTest.status ||
          (backendTest.is_active !== false && backendTest.isActive !== false
            ? "published"
            : "draft"),
    marksPerQuestion: toNumericOrNull(
      backendTest.marksPerQuestion ?? backendTest.marks_per_question,
    ),
    negativeMarking:
      typeof rawNegativeMarking === "boolean"
        ? rawNegativeMarking
        : negativeMarks === null
          ? null
          : negativeMarks !== 0,
    negativeMarks,
    passingMarks: toNumericOrNull(
      backendTest.passingMarks ?? backendTest.passing_marks,
    ),
    sections: Array.isArray(backendTest.sections) ? backendTest.sections : [],
    testSections: backendTest.testSections || backendTest.test_sections || null,
    instructions: backendTest.instructions || null,
    timingPolicy: backendTest.timingPolicy || null,
    hasSectionalTiming: Boolean(
      backendTest.hasSectionalTiming ||
      backendTest.has_sectional_timing ||
      backendTest.sectionalTiming ||
      backendTest.enableSectionalTiming ||
      backendTest.timingConfig?.hasSectionalTiming ||
      backendTest.timing_config?.hasSectionalTiming ||
      ["sectional", "part", "module", "session", "mixed", "custom"].includes(
        backendTest.timingPolicy?.mode,
      ),
    ),
    createdAt: backendTest.created_at || backendTest.createdAt,
    updatedAt: backendTest.updated_at || backendTest.updatedAt,
  };
}

/**
 * Maps backend Question model to frontend Question type
 * Handles PostgreSQL column naming (snake_case) and converts to frontend format
 * @param {Object} backendQuestion - Question object from backend
 * @returns {Question} Frontend question object
 */
export function mapQuestionToFrontend(backendQuestion) {
  // 1. Process question text & bilingual spans
  const textFormatted = { en: "", hi: "" };
  const rawText =
    backendQuestion.questionText ||
    backendQuestion.question_text ||
    backendQuestion.text ||
    backendQuestion.question ||
    "";
  const rawTextHi =
    backendQuestion.questionTextHi ||
    backendQuestion.question_text_hi ||
    backendQuestion.questionHi ||
    backendQuestion.question_hi ||
    "";

  if (typeof rawText === "string") {
    const extracted = extractBilingualContent(rawText);
    textFormatted.en = extracted.en;
    textFormatted.hi = rawTextHi
      ? cleanHtmlWrapper(decodeHtmlEntities(rawTextHi))
      : extracted.hi;
  } else if (typeof rawText === "object" && rawText !== null) {
    textFormatted.en = cleanHtmlWrapper(
      decodeHtmlEntities(rawText.en || rawText.text || ""),
    );
    textFormatted.hi = cleanHtmlWrapper(
      decodeHtmlEntities(rawText.hi || rawTextHi || ""),
    );
  }

  // 2. Process options & bilingual options
  const optionsFormatted = { en: [], hi: [] };
  const rawOptions = backendQuestion.options;
  let rawOptionsHi = backendQuestion.optionsHi || backendQuestion.options_hi;
  if (typeof rawOptionsHi === "string" && rawOptionsHi.trim().startsWith("[")) {
    try {
      rawOptionsHi = JSON.parse(rawOptionsHi);
    } catch {
      // keep as string
    }
  }

  if (Array.isArray(rawOptions)) {
    const enOpts = [];
    const hiOpts = [];
    rawOptions.forEach((opt) => {
      if (typeof opt === "string") {
        const extracted = extractBilingualContent(opt);
        enOpts.push(extracted.en);
        if (extracted.hi) hiOpts.push(extracted.hi);
      } else if (typeof opt === "object" && opt !== null) {
        enOpts.push(
          cleanHtmlWrapper(
            decodeHtmlEntities(opt.en || opt.text || opt.value || String(opt)),
          ),
        );
        if (opt.hi) hiOpts.push(cleanHtmlWrapper(decodeHtmlEntities(opt.hi)));
      } else {
        enOpts.push(cleanHtmlWrapper(decodeHtmlEntities(String(opt))));
      }
    });

    optionsFormatted.en = enOpts;
    if (Array.isArray(rawOptionsHi) && rawOptionsHi.length > 0) {
      optionsFormatted.hi = rawOptionsHi.map((o) =>
        cleanHtmlWrapper(
          decodeHtmlEntities(
            typeof o === "string" ? o : o?.hi || o?.text || String(o),
          ),
        ),
      );
    } else if (hiOpts.length === enOpts.length) {
      optionsFormatted.hi = hiOpts;
    }
  } else if (typeof rawOptions === "object" && rawOptions !== null) {
    optionsFormatted.en = Array.isArray(rawOptions.en)
      ? rawOptions.en.map((o) =>
          cleanHtmlWrapper(decodeHtmlEntities(String(o))),
        )
      : [];
    optionsFormatted.hi = Array.isArray(rawOptions.hi)
      ? rawOptions.hi.map((o) =>
          cleanHtmlWrapper(decodeHtmlEntities(String(o))),
        )
      : Array.isArray(rawOptionsHi)
        ? rawOptionsHi.map((o) =>
            cleanHtmlWrapper(decodeHtmlEntities(String(o))),
          )
        : [];
  }

  // 3. Process explanation & bilingual explanation
  const explanationFormatted = { en: "", hi: "" };
  const rawExplanation =
    backendQuestion.explanation || backendQuestion.solution || "";
  const rawExplanationHi =
    backendQuestion.explanationHi ||
    backendQuestion.explanation_hi ||
    backendQuestion.solutionHi ||
    backendQuestion.solution_hi ||
    "";

  if (typeof rawExplanation === "string") {
    const extracted = extractBilingualContent(rawExplanation);
    explanationFormatted.en = extracted.en;
    explanationFormatted.hi = rawExplanationHi
      ? cleanHtmlWrapper(decodeHtmlEntities(rawExplanationHi))
      : extracted.hi;
  } else if (typeof rawExplanation === "object" && rawExplanation !== null) {
    explanationFormatted.en = cleanHtmlWrapper(
      decodeHtmlEntities(rawExplanation.en || rawExplanation.text || ""),
    );
    explanationFormatted.hi = cleanHtmlWrapper(
      decodeHtmlEntities(rawExplanation.hi || rawExplanationHi || ""),
    );
  }

  const resolvedCorrect =
    backendQuestion.correctOption !== undefined
      ? backendQuestion.correctOption
      : backendQuestion.correct_option !== undefined
        ? backendQuestion.correct_option
        : backendQuestion.correct_option_id !== undefined
          ? backendQuestion.correct_option_id
          : backendQuestion.correctOptionId !== undefined
            ? backendQuestion.correctOptionId
            : backendQuestion.correctAnswer !== undefined
              ? backendQuestion.correctAnswer
              : backendQuestion.correct_answer !== undefined
                ? backendQuestion.correct_answer
                : backendQuestion.correct !== undefined
                  ? backendQuestion.correct
                  : backendQuestion.answer;

  return {
    id:
      backendQuestion.public_id ||
      String(backendQuestion.id || backendQuestion._id),
    // The API may rewrite id to a public alias while retaining the pinned
    // numeric _id. Preserve it so autosave need not resolve every alias again.
    _id: backendQuestion._id ?? backendQuestion.id,
    public_id: backendQuestion.public_id,
    text: textFormatted,
    options: optionsFormatted,
    optionIds: backendQuestion.optionIds ?? [],
    type: getAttemptQuestionType(backendQuestion),
    questionNumber:
      backendQuestion.questionNumber ?? backendQuestion.question_number,
    orderIndex: backendQuestion.orderIndex ?? backendQuestion.order_index,
    correct: resolvedCorrect,
    correctOption: resolvedCorrect,
    correctAnswer: resolvedCorrect,
    correct_option: resolvedCorrect,
    correctOptionId:
      backendQuestion.correctOptionId ?? backendQuestion.correct_option_id,
    correct_option_id:
      backendQuestion.correct_option_id ?? backendQuestion.correctOptionId,
    correctOptionIds:
      backendQuestion.correctOptionIds ?? backendQuestion.correct_option_ids,
    selectedOptionId:
      backendQuestion.selectedOptionId ?? backendQuestion.selected_option_id,
    selectedOptionIds:
      backendQuestion.selectedOptionIds ?? backendQuestion.selected_option_ids,
    sectionPath:
      backendQuestion.sectionPath ?? backendQuestion.section_path ?? null,
    section_path:
      backendQuestion.section_path ?? backendQuestion.sectionPath ?? null,
    moduleName:
      backendQuestion.moduleName ??
      backendQuestion.module_name ??
      backendQuestion.sourceConfig?.moduleName ??
      backendQuestion.source_config?.moduleName ??
      null,
    moduleNumber:
      backendQuestion.moduleNumber ??
      backendQuestion.module_number ??
      backendQuestion.sourceConfig?.moduleNumber ??
      backendQuestion.source_config?.moduleNumber ??
      null,
    communityStats:
      backendQuestion.communityStats ?? backendQuestion.community_stats ?? null,
    passage: backendQuestion.passage ?? backendQuestion.passageText ?? null,
    passageHi: backendQuestion.passageHi ?? backendQuestion.passage_hi ?? null,
    passageTitle:
      backendQuestion.passageTitle ?? backendQuestion.passage_title ?? null,
    passageId: backendQuestion.passageId ?? backendQuestion.passage_id ?? null,
    directions: backendQuestion.directions ?? null,
    directionsHi:
      backendQuestion.directionsHi ?? backendQuestion.directions_hi ?? null,
    avgTime:
      backendQuestion.avgTime ??
      backendQuestion.avg_time ??
      backendQuestion.averageTime ??
      null,
    isPartial:
      backendQuestion.isPartial ??
      backendQuestion.is_partial ??
      backendQuestion.partiallyCorrect,
    marksAwarded: backendQuestion.marksAwarded ?? backendQuestion.marks_awarded,
    marksObtained:
      backendQuestion.marksObtained ?? backendQuestion.marks_obtained,
    isCorrect: backendQuestion.isCorrect ?? backendQuestion.is_correct,
    isWrong: backendQuestion.isWrong ?? backendQuestion.is_wrong,
    isUnattempted:
      backendQuestion.isUnattempted ?? backendQuestion.is_unattempted,
    timeSpent: backendQuestion.timeSpent ?? backendQuestion.time_spent,
    timeTaken: backendQuestion.timeTaken ?? backendQuestion.time_taken,
    targetSeconds:
      backendQuestion.targetSeconds ?? backendQuestion.target_seconds ?? null,
    speedTip: backendQuestion.speedTip ?? backendQuestion.speed_tip ?? null,
    predictedWeight:
      backendQuestion.predictedWeight ??
      backendQuestion.predicted_weight ??
      null,
    method: backendQuestion.method ?? null,
    trap: backendQuestion.trap ?? null,
    explanation: explanationFormatted,
    section: backendQuestion.section || backendQuestion.subject || "General",
    subject: backendQuestion.subject,
    topic: backendQuestion.topic || backendQuestion.topicName || null,
    chapter: backendQuestion.chapter || backendQuestion.chapterName || null,
    subtopic: backendQuestion.subtopic || null,
    testId: backendQuestion.testId || backendQuestion.test_id,
    // REMOVED duplicate: test_id - use testId instead
    imageAssetId:
      backendQuestion.imageAssetId || backendQuestion.image_asset_id || null,
    imageUrl:
      backendQuestion.imageUrl ||
      backendQuestion.image_url ||
      backendQuestion.questionImageUrl ||
      backendQuestion.question_image_url ||
      backendQuestion.image ||
      null,
    questionImageUrl:
      backendQuestion.imageUrl ||
      backendQuestion.image_url ||
      backendQuestion.questionImageUrl ||
      backendQuestion.question_image_url ||
      backendQuestion.image ||
      null,
    marks: Number.isFinite(parseFloat(backendQuestion.marks))
      ? parseFloat(backendQuestion.marks)
      : Number.isFinite(
            parseFloat(
              backendQuestion.positiveMarks ?? backendQuestion.positive_marks,
            ),
          )
        ? parseFloat(
            backendQuestion.positiveMarks ?? backendQuestion.positive_marks,
          )
        : undefined,
    negativeMarks: Number.isFinite(parseFloat(backendQuestion.negativeMarks))
      ? parseFloat(backendQuestion.negativeMarks)
      : Number.isFinite(parseFloat(backendQuestion.negative_marks))
        ? parseFloat(backendQuestion.negative_marks)
        : undefined,
    difficulty: backendQuestion.difficulty || "Medium",
    createdAt: backendQuestion.createdAt || backendQuestion.created_at,
    updatedAt: backendQuestion.updatedAt || backendQuestion.updated_at,
  };
}

/**
 * Maps frontend TestSeries type to backend TestSeries model
 * @param {TestSeries} frontendSeries - Frontend test series object
 * @returns {Object} Backend test series object
 */
export function mapTestSeriesToBackend(frontendSeries) {
  return {
    slug: frontendSeries.id || frontendSeries.slug,
    title: frontendSeries.title,
    category: frontendSeries.category,
    examId: frontendSeries.examId || frontendSeries.exam_id || null,
    exam_id: frontendSeries.examId || frontendSeries.exam_id || null,
    description: frontendSeries.description,
    image: frontendSeries.image,
    thumbnail: frontendSeries.thumbnail,
    icon: frontendSeries.icon,
    freeTests: frontendSeries.freeTests,
    users: frontendSeries.users,
    activeUsers: frontendSeries.activeUsers,
    rating: frontendSeries.rating,
    tags: frontendSeries.tags,
    testTypes: frontendSeries.testTypes,
    isActive: frontendSeries.isActive,
    isPro: frontendSeries.isPro,
    price: frontendSeries.price,
    difficulty: frontendSeries.difficulty,
    isComingSoon: frontendSeries.isComingSoon,
    stages: frontendSeries.stages,
    languages: frontendSeries.languages,
    order: frontendSeries.order,
    isPinned: frontendSeries.isPinned,
    colourHex: frontendSeries.colourHex,
  };
}

// Validation functions

/**
 * Validates User object structure
 * @param {Object} user - User object to validate
 * @returns {boolean} Whether user object is valid
 */
export function validateUser(user) {
  return (
    user &&
    typeof user.name === "string" &&
    typeof user.email === "string" &&
    typeof user.isProUser === "boolean"
  );
}

/**
 * Validates TestSeries object structure
 * @param {Object} series - TestSeries object to validate
 * @returns {boolean} Whether test series object is valid
 */
export function validateTestSeries(series) {
  return (
    series &&
    typeof series.title === "string" &&
    typeof series.category === "string" &&
    typeof series.totalTests === "number"
  );
}

// Default objects

export const DEFAULT_USER = {
  id: "",
  name: "",
  email: "",
  mobile: "",
  role: "user",
  isProUser: false,
  proPassExpiry: null,
  enrolledSeries: [],
  attemptedTests: {},
  createdAt: "",
};

export const DEFAULT_TEST_SERIES = {
  id: "",
  slug: "",
  title: "",
  category: "",
  examId: "",
  exam_id: "",
  description: "",
  image: "",
  thumbnail: "",
  icon: "📝",
  totalTests: 0,
  freeTests: 0,
  users: "0",
  activeUsers: "0",
  rating: null,
  tags: [],
  testTypes: [],
  isActive: true,
  isPro: false,
  price: 0,
  difficulty: "Medium",
  createdAt: "",
  updatedAt: "",
};

export default {
  mapUserToFrontend,
  mapTestToFrontend,
  mapQuestionToFrontend,
  mapTestSeriesToFrontend,
  mapTestSeriesToBackend,
  validateUser,
  validateTestSeries,
  DEFAULT_USER,
  DEFAULT_TEST_SERIES,
};
