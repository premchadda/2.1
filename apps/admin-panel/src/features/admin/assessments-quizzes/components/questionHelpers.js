import {
  normalizeKey as _normalizeKey,
  getEntityId as _getEntityId,
  idsEqual as _idsEqual,
  coerceArray as _coerceArray,
  flattenCategories as _flattenCategories,
} from "../../../../shared/utils/questionHelpers.js";
import {
  QUESTION_CATEGORY_ALIASES,
  getQuestionCategoryId,
} from "../../../../shared/config/questionCategories.js";
import {
  getCategoryPath,
  getTestCategoryRecord,
} from "../../../../shared/utils/categoryHelpers.js";
// local aliases for internal use (re-exported below)
const normalizeKey = _normalizeKey;
const getEntityId = _getEntityId;
const idsEqual = _idsEqual;
const coerceArray = _coerceArray;
const flattenCategories = _flattenCategories;

// Category Tabs Configuration
export const QUESTION_CATEGORIES = [
  {
    id: "mock-tests",
    label: "Mock Tests",
    icon: null,
    description: "Full-length & sectional mock test questions",
    gradient: "from-indigo-500 to-blue-600",
    lightBg: "bg-indigo-50",
    lightText: "text-indigo-600",
    borderColor: "border-indigo-500",
    ringColor: "ring-indigo-200",
  },
  {
    id: "pyp",
    label: "Previous Year Papers",
    icon: null,
    description: "Questions from past exam papers",
    gradient: "from-amber-500 to-orange-600",
    lightBg: "bg-amber-50",
    lightText: "text-amber-600",
    borderColor: "border-amber-500",
    ringColor: "ring-amber-200",
  },
  {
    id: "audit",
    label: "Audit",
    icon: null,
    description: "Incomplete drafts",
    gradient: "from-rose-500 to-red-600",
    lightBg: "bg-rose-50",
    lightText: "text-rose-600",
    borderColor: "border-rose-500",
    ringColor: "ring-rose-200",
  },
];

// Re-export canonical helpers (single source of truth via shared/utils)
export { normalizeKey, getEntityId, idsEqual, coerceArray, flattenCategories };

export const getTestCategoryValues = (item = {}) =>
  [
    item.testCategoryId,
    item.test_category_id,
    item.categoryId,
    item.category_id,
    item.category,
    item.categoryName,
    item.category_name,
    item.testCategory,
    item.test_category,
    item.subCategory,
    item.sub_category,
    ...coerceArray(item.category_path_ids),
    ...coerceArray(item.category_path_names),
    ...coerceArray(item.test_category_ids || item.testCategoryIds),
  ].filter((value) => value !== null && value !== undefined && value !== "");

export const getSeriesCategoryValues = (series = {}) =>
  [
    series.testCategoryId,
    series.test_category_id,
    ...coerceArray(series.testCategoryIds || series.test_category_ids),
    ...coerceArray(series.testCategories || series.test_categories),
    series.testCategory,
    series.test_category,
  ].filter((value) => value !== null && value !== undefined && value !== "");

export const getSeriesId = (series) =>
  series?._id ?? series?.id ?? series?.public_id ?? null;
export const getTestId = (test) =>
  test?._id ?? test?.id ?? test?.public_id ?? null;
export const getQuestionId = (question) =>
  question?._id ?? question?.id ?? question?.public_id ?? null;
export const getTestSeriesIdFromTest = (test = {}) =>
  test.testSeriesId ??
  test.test_series_id ??
  test.seriesId ??
  test.series_id ??
  null;
export const getTestIdFromQuestion = (question = {}) =>
  question.testId ?? question.test_id ?? question.testid ?? null;
export const getTestSeriesIdFromQuestion = (question = {}) =>
  question.testSeriesId ??
  question.test_series_id ??
  question.seriesId ??
  question.series_id ??
  null;
export const getSeriesExamId = (series = {}) =>
  series.examId ?? series.exam_id ?? null;
export const getSeriesExamCategoryId = (series = {}) =>
  series.category ??
  series.category_id ??
  series.examCategoryId ??
  series.exam_category_id ??
  null;
export const getStageIdFromTest = (test = {}) =>
  test.stageId ?? test.stage_id ?? test.tierId ?? test.tier_id ?? null;
export const getSectionId = (section = {}) => section._id ?? section.id ?? null;
export const getSectionName = (section = {}) =>
  section.name || section.title || section.label || "";
export const sectionValueMatches = (section, value) => {
  if (value === null || value === undefined || value === "") return false;
  return (
    String(getSectionId(section)) === String(value) ||
    getSectionName(section) === String(value)
  );
};

export const normalizeQuestion = (q) => ({
  ...q,
  questionText: q.questionText || q.question_text || q.text?.en || q.text || "",
  questionTextHi: q.questionTextHi || q.question_text_hi || "",
  correctOption:
    q.correctOption ??
    q.correct_option ??
    q.correctAnswer ??
    q.correct_answer ??
    q.correct_option_id ??
    q.correctOptionId ??
    q.correct ??
    q.answer ??
    // BUGFIX (first-option-marked-correct): never fabricate index 0
    // (= Option A) when the real answer is unknown/null — that default
    // was persisted on save, silently rewriting questions to "first
    // option correct". Surface as null instead so the audit/missing-
    // answer guards and preview render truthful state.
    null,
  negativeMarks: q.negativeMarks ?? q.negative_marks ?? 0,
  options: Array.isArray(q.options) ? q.options : q.options?.en || [],
  optionsHi: q.optionsHi || q.options_hi || [],
  category: q.category || "mock-tests",
  section: q.section || "",
  passageId: q.passageId || q.passage_id || null,
  questionNumber: q.questionNumber || q.question_number || null,
  imageUrl: q.imageUrl || q.image_url || "",
  imageAssetId: q.imageAssetId ?? q.image_asset_id ?? null,
  testId: q.testId ?? q.test_id ?? q.testid ?? null,
  testSeriesId:
    q.testSeriesId ?? q.test_series_id ?? q.seriesId ?? q.series_id ?? null,
  subjectId: q.subjectId ?? q.subject_id ?? null,
  chapterId: q.chapterId ?? q.chapter_id ?? null,
  topicId: q.topicId ?? q.topic_id ?? null,
  subtopicId: q.subtopicId ?? q.subtopic_id ?? null,
});

export const valueMatchesRefs = (values, refs) => {
  if (!refs || refs.size === 0) return false;
  return values
    .filter((value) => value !== null && value !== undefined && value !== "")
    .some((value) => refs.has(normalizeKey(value)) || refs.has(String(value)));
};

export const buildExamCategoryRefs = (categoryId, categories = []) => {
  const refs = new Set();
  if (!categoryId) return refs;
  const match = categories.find((cat) =>
    [cat.id, cat.categoryId, cat.slug, cat.label, cat.name].some((value) =>
      idsEqual(value, categoryId),
    ),
  );
  [
    categoryId,
    match?.id,
    match?.categoryId,
    match?.slug,
    match?.label,
    match?.name,
  ]
    .filter(Boolean)
    .forEach((value) => {
      refs.add(String(value));
      refs.add(normalizeKey(value));
    });
  return refs;
};

export const buildExamRefs = (examId, exams = [], examInfo = []) => {
  const refs = new Set();
  if (!examId) return refs;
  const allExams = [...(exams || []), ...(examInfo || [])];
  const match = allExams.find((exam) =>
    [
      exam.id,
      exam._id,
      exam.examId,
      exam.exam_id,
      exam.slug,
      exam.name,
      exam.title,
    ].some((value) => idsEqual(value, examId)),
  );
  [
    examId,
    match?.id,
    match?._id,
    match?.examId,
    match?.exam_id,
    match?.slug,
    match?.name,
    match?.title,
  ]
    .filter(Boolean)
    .forEach((value) => {
      refs.add(String(value));
      refs.add(normalizeKey(value));
    });
  return refs;
};

export const buildStageRefs = (stageId) => {
  const refs = new Set();
  if (!stageId) return refs;
  refs.add(String(stageId));
  refs.add(normalizeKey(stageId));
  return refs;
};

export const stageMatchesExam = (stage, examRefs) => {
  if (!stage || !examRefs || examRefs.size === 0) return false;
  const stageExamIds = coerceArray(
    stage.examIds || stage.exam_ids || stage.exam_id || stage.examId,
  );
  return valueMatchesRefs(stageExamIds, examRefs);
};

const MEMBERSHIP_IDS = Symbol("membership ids");

const createCategoryRefs = (legacy = []) => {
  const refs = new Set(
    legacy.flatMap((value) => [String(value), normalizeKey(value)]),
  );
  refs[MEMBERSHIP_IDS] = new Set();
  return refs;
};

export const getAssessmentCategoryRoot = (kind, flatCategories = []) => {
  const roots = flatCategories.filter(
    (cat) =>
      !(cat.parentId ?? cat.parent_id) &&
      cat.isActive !== false &&
      cat.is_active !== false,
  );
  return (
    roots.find((cat) => getQuestionCategoryId(cat.slug) === kind) ??
    roots.find(
      (cat) =>
        !cat.slug && getQuestionCategoryId(cat.name ?? cat.label) === kind,
    ) ??
    null
  );
};

const addCategoryBranch = (refs, seed, flatCategories) => {
  const queue = seed ? [seed] : [];
  const byParent = new Map();
  for (const row of flatCategories) {
    const key = String(row.parentId ?? row.parent_id ?? "");
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(row);
  }
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const category = queue[cursor];
    const id = getEntityId(category);
    if (id == null || refs[MEMBERSHIP_IDS].has(String(id))) continue;
    refs[MEMBERSHIP_IDS].add(String(id));
    for (const value of [
      id,
      category.slug,
      category.name,
      category.label,
      category.categoryId,
    ]) {
      if (value == null || value === "") continue;
      refs.add(String(value));
      refs.add(normalizeKey(value));
    }
    queue.push(...(byParent.get(String(id)) ?? []));
  }
  return refs;
};

export const buildTestCategoryRefs = (kind, flatCategories = []) =>
  addCategoryBranch(
    createCategoryRefs(QUESTION_CATEGORY_ALIASES[kind] ?? [kind]),
    getAssessmentCategoryRoot(kind, flatCategories),
    flatCategories,
  );

export const buildCategorySelectionRefs = (
  selectionId,
  flatCategories = [],
) => {
  if (selectionId == null || selectionId === "") return createCategoryRefs();
  const seed =
    flatCategories.find((cat) => idsEqual(getEntityId(cat), selectionId)) ??
    flatCategories.find((cat) => idsEqual(cat.slug, selectionId));
  const refs = addCategoryBranch(
    createCategoryRefs([selectionId]),
    seed,
    flatCategories,
  );
  if (!seed) refs[MEMBERSHIP_IDS].add(String(selectionId));
  return refs;
};

export const getCanonicalTestCategoryId = (record) =>
  record?.testCategoryId ?? record?.test_category_id ?? null;

export const recordMatchesTestCategory = (record, refs) => {
  const savedId = getCanonicalTestCategoryId(record);
  if (savedId != null && savedId !== "") {
    return refs[MEMBERSHIP_IDS]?.has(String(savedId)) ?? false;
  }
  return valueMatchesRefs(getTestCategoryValues(record), refs);
};

/**
 * Tab badge counts scan each record once. Explicit persisted category IDs
 * retain their canonical branch membership; legacy aliases may match more than
 * one tab, exactly like recordMatchesTestCategory. Live flags remain inclusive.
 */
export function countQuestionCategoryTabs(
  tests,
  questions,
  flatCategories,
  kinds,
) {
  const legacyIndex = new Map();
  const canonicalIndex = new Map();
  const add = (map, key, bit) => map.set(key, (map.get(key) || 0) | bit);
  const liveIndex = kinds.indexOf("live-tests");
  const liveBit = liveIndex >= 0 ? 1 << liveIndex : 0;
  kinds.forEach((kind, index) => {
    const refs = buildTestCategoryRefs(kind, flatCategories);
    const bit = 1 << index;
    for (const ref of refs) add(legacyIndex, ref, bit);
    for (const id of refs[MEMBERSHIP_IDS] || []) add(canonicalIndex, id, bit);
  });
  const matchingMask = (record) => {
    const savedId = getCanonicalTestCategoryId(record);
    let mask = record.isLive ? liveBit : 0;
    if (savedId != null && savedId !== "") {
      return mask | (canonicalIndex.get(String(savedId)) || 0);
    }
    for (const value of getTestCategoryValues(record)) {
      mask |=
        (legacyIndex.get(normalizeKey(value)) || 0) |
        (legacyIndex.get(String(value)) || 0);
    }
    return mask;
  };
  const sums = kinds.map(() => 0);
  for (const test of tests) {
    const mask = matchingMask(test);
    const raw =
      test.totalQuestions ||
      test.total_questions ||
      test.linked_question_count ||
      test.questions ||
      0;
    const count = Array.isArray(raw) ? raw.length : Number(raw);
    for (let index = 0; index < kinds.length; index++) {
      if (mask & (1 << index))
        sums[index] += Number.isFinite(count) && count > 0 ? count : 0;
    }
  }
  const fallback = kinds.map(() => 0);
  if (sums.some((count) => count === 0)) {
    for (const question of questions) {
      const mask = matchingMask(question);
      for (let index = 0; index < kinds.length; index++) {
        if (sums[index] === 0 && mask & (1 << index)) fallback[index]++;
      }
    }
  }
  return Object.fromEntries(
    kinds.map((kind, index) => [kind, sums[index] || fallback[index]]),
  );
}

// First-match semantics mirror idsEqual, including legacy padded numerics.
const legacyIdKey = (value) => {
  if (value === null || value === undefined || value === "") return value;
  const trimmed = String(value).trim();
  return /^-?\d+$/.test(trimmed)
    ? `number:${Number(trimmed)}`
    : `text:${trimmed}`;
};

export function indexFirstByEntityId(items, getId) {
  const byId = new Map();
  for (const item of items) {
    const key = legacyIdKey(getId(item));
    if (!byId.has(key)) byId.set(key, item);
  }
  return (id) => byId.get(legacyIdKey(id));
}

/**
 * When the API provides an authoritative positive count, keep it. For tests
 * with no reported count (including legacy imported rows), count every loaded
 * linked question exactly once. This fixes the old fallback which stopped
 * accumulating after the first question because totalCount was no longer zero.
 */
export function buildTestQuestionStats(tests, questions) {
  const stats = new Map();
  const authoritative = new Set();
  for (const test of tests) {
    const id = String(getTestId(test) ?? "");
    if (!id) continue;
    const reported = Number(
      test.totalQuestions ??
        test.total_questions ??
        test.linked_question_count ??
        test.questionsCount ??
        test.questions_count ??
        test.question_count ??
        0,
    );
    const totalCount = Number.isFinite(reported) && reported > 0 ? reported : 0;
    if (totalCount > 0) authoritative.add(id);
    else authoritative.delete(id);
    stats.set(id, { totalCount, activeCount: totalCount });
  }
  for (const question of questions) {
    const id = String(getTestIdFromQuestion(question) ?? "");
    if (!id || authoritative.has(id)) continue;
    if (!stats.has(id)) stats.set(id, { totalCount: 0, activeCount: 0 });
    const stat = stats.get(id);
    stat.totalCount++;
    if (question.status === "active") stat.activeCount++;
  }
  return stats;
}

export const categoryLinksSeries = (category, seriesId) =>
  coerceArray(
    category?.testSeriesId ??
      category?.test_series_id ??
      category?.test_series_ids ??
      category?.seriesId ??
      category?.series_id,
  ).some((id) => idsEqual(id, seriesId));

export const categoryRecordMatchesRefs = (category, refs) =>
  valueMatchesRefs(
    [
      category?.id,
      category?._id,
      category?.slug,
      category?.name,
      category?.label,
      category?.categoryId,
    ],
    refs,
  );

export const seriesMatchesTestCategory = (series, refs, testsInSeries = []) => {
  if (valueMatchesRefs(getSeriesCategoryValues(series), refs)) return true;
  return testsInSeries.some((test) => recordMatchesTestCategory(test, refs));
};

/**
 * Resolves the category relationship fields for a test save payload.
 *
 * `testCategoryId` stays the canonical relationship to the selected category
 * (the deepest id picked in the cascade). `subCategory` is only the
 * descriptive label of the child picked below the first cascade level: it is
 * derived from the form's level state, is never a copy of the relationship
 * id, and is `null` when the selection has no subcategory.
 *
 * @param {Object} formData
 * @param {Array} flatTestCategories
 * @returns {{ testCategoryId: string|number|null, subCategory: string|null }}
 */
export const buildTestCategoryPayloadFields = (
  formData = {},
  flatTestCategories = [],
) => {
  const rawId = formData?.testCategoryId;
  const testCategoryId =
    rawId === undefined || rawId === null || rawId === "" ? null : rawId;

  if (testCategoryId === null) {
    return { testCategoryId: null, subCategory: null };
  }

  const levels = [
    formData?.subCategoryLevel1,
    formData?.subCategoryLevel2,
    formData?.subCategoryLevel3,
    formData?.subCategoryLevel4,
  ]
    .filter((value) => value !== undefined && value !== null && value !== "")
    .map((value) => String(value));

  // The selected node is only a "subcategory" when it sits below the first
  // cascade level. Without level state, fall back to the category path and
  // require at least two ancestors below the root.
  let selectedId = "";
  if (levels.length > 1) {
    selectedId = levels[levels.length - 1];
  } else if (levels.length === 0) {
    const path = getCategoryPath(testCategoryId, flatTestCategories);
    if (path.length > 2) {
      selectedId = String(getEntityId(path[path.length - 1]) || "");
    }
  }

  const record = selectedId
    ? getTestCategoryRecord(selectedId, flatTestCategories)
    : undefined;
  const label = record?.label || record?.name || record?.slug || "";
  const subCategory =
    label && !idsEqual(label, testCategoryId) ? String(label) : null;

  return { testCategoryId, subCategory };
};

// Constants
export const QUESTION_TYPES = [
  { value: "mcq", label: "MCQ", description: "Single correct answer" },
  { value: "msq", label: "MSQ", description: "Multiple correct answers" },
  { value: "numeric", label: "Numeric", description: "Number answer" },
  {
    value: "true-false",
    label: "True/False",
    description: "True or false answer",
  },
  { value: "match", label: "Match", description: "Match the following" },
  {
    value: "comprehension",
    label: "Comprehension",
    description: "Reading comprehension",
  },
  { value: "descriptive", label: "Descriptive", description: "Text answer" },
];

// QUESTION ENGINE FIX #3 (LOW): difficulty taxonomy now sourced from a single
// shared config (see src/shared/config/difficultyConfig.js) so it is configurable.
export { DIFFICULTY_LEVELS } from "../../../../shared/config/difficultyConfig.js";

export const STATUS_OPTIONS = [
  { value: "active", label: "Active", color: "bg-green-100 text-green-700" },
  { value: "draft", label: "Draft", color: "bg-gray-100 text-gray-700" },
  { value: "archived", label: "Archived", color: "bg-red-100 text-red-700" },
];

export const DEFAULT_FORM_DATA = {
  questionText: "",
  questionTextHi: "",
  type: "mcq",
  category: "mock-tests",
  subject: "",
  chapter: "",
  topic: "",
  section: "",
  difficulty: "medium",
  marks: 2,
  negativeMarks: 0.5,
  options: ["", "", "", ""],
  optionsHi: [],
  // BUGFIX: was 0 — forced Option A unless the author actively changed it,
  // and forgotten saves persisted that silently. Guard now requires an
  // explicit choice.
  correctOption: null,
  explanation: "",
  status: "draft",
  tags: [],
  imageAssetId: null,
  imageUrl: "",
  passageId: null,
  questionNumber: null,
  testId: null,
  testSeriesId: null,
};

export const DEFAULT_TEST_FORM = {
  title: "",
  description: "",
  duration: 60,
  totalQuestions: 0,
  totalMarks: 100,
  passingMarks: 33,
  negativeMarking: 0.5,
  difficulty: "medium",
  type: "mock",
  tags: "",
  isPro: false,
  isComingSoon: false,
  isLive: false,
};
