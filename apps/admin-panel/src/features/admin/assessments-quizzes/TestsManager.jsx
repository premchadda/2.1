import { useSeriesPagination } from "./components/useSeriesPagination.js";
import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import {
  useEffect,
  useMemo,
  useRef,
  useId,
  useState,
  useCallback,
  memo,
  lazy,
  Suspense,
} from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import { useSearchParams, Link } from "react-router-dom";
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Archive,
  Shuffle,
  Edit as _Edit,
  Edit3,
  FileText,
  Folder,
  FolderOpen,
  Layers,
  Plus,
  Shield,
  Trash2,
  Upload,
  X,
  Radio,
  BookOpen,
  History,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { adminAPI } from "../../../shared/lib/dataService";
import {
  coerceArray,
  idsEqual,
  normalizeKey,
  flattenCategories,
  getEntityId,
} from "../../../shared/utils/questionHelpers";
import {
  getCategoryLabel,
  getCategoryPath,
  getCategoryPathLabel,
  buildCategoryLevelOptions,
  getTestCategoryRecord,
  getTestStageIds,
  isTestCategoryEligible,
  resolveTestCategoryTabId,
} from "../../../shared/utils/categoryHelpers.js";
import {
  getSeriesId,
  getTestId,
  getTestSeriesIdFromTest as getTestSeriesId,
  getStageIdFromTest,
  getSectionId,
  getSectionName,
  getSeriesExamId,
  getSeriesExamCategoryId,
  buildTestCategoryPayloadFields,
  indexFirstByEntityId,
} from "./components/questionHelpers.js";
import { useExamCategories } from "../../../shared/hooks/useExamCategories";
import ExamHierarchyFilters from "./components/ExamHierarchyFilters";

const normalizeTest = (t) => ({
  id: getTestId(t),
  title: t?.title || t?.name || "",
  ...t,
});
const normalizeSectionForForm = (s) => ({
  id: getSectionId(s),
  name: getSectionName(s),
  ...s,
});
const getTestQuestionsCount = (test) =>
  Number(test?.question_count) ||
  Number(test?.linked_question_count) ||
  Number(test?.totalQuestions) ||
  Number(test?.total_questions) ||
  0;

const toIsoOrNull = (val) => {
  if (!val || !String(val).trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? String(val).trim() : d.toISOString();
};
import TestFormModal from "./components/TestFormModal";
import {
  editorErrorMessages,
  editorErrorBody,
  testLinkChanges,
} from "./components/assessmentEditorState.js";
import { sectionChangesForSave } from "./components/testSectionChanges.js";
import { isStageInSeriesScope } from "./components/seriesStageScope.js";
import TestRevisionsDrawer from "./components/TestRevisionsDrawer";
import {
  validateForm,
  testSchema,
} from "../../../shared/lib/validationSchemas.js";
// Heavy JSON import flow (hierarchy tree + preview renderer) loads on demand.
const FullTestImportModal = lazy(
  () => import("./components/FullTestImportModal"),
);
import SECTION_PRESETS, {
  buildSectionPresetPayload,
} from "../../../shared/config/sectionPresets.js";
import { EmptyState } from "../../../shared/components/ui/EmptyState.jsx";
import Pagination from "../../../shared/components/common/Pagination.jsx";

const TEST_CATEGORY_TABS = [
  { id: "mock-tests", label: "Mock Tests", icon: CheckSquare },
  { id: "pyp", label: "Previous Year Papers", icon: FileText },
  { id: "live-tests", label: "Live Tests", icon: Clock },
];

const TEST_CATEGORY_NAMES = {
  "mock-tests": "Mock Tests",
  pyp: "PYPs",
  "live-tests": "Live Tests",
};

const TEST_CATEGORY_ALIASES = {
  "mock-tests": ["mock-tests", "mock", "mock test", "mock tests", "Mock Tests"],
  pyp: [
    "pyp",
    "pyps",
    "previous-year",
    "previous year",
    "previous year papers",
    "Previous Year Papers",
    "PYPs",
  ],

  "live-tests": ["live-tests", "live", "live test", "live tests", "Live Tests"],
};

const UNASSIGNED_SUBCATEGORY_ID = "__unassigned__";

const DEFAULT_TEST_FORM = {
  title: "",
  description: "",
  slug: "",
  testSeriesId: "",
  stageId: "",
  testCategoryId: "",
  subCategoryLevel1: "",
  subCategoryLevel2: "",
  subCategoryLevel3: "",
  subCategoryLevel4: "",
  type: "mock-tests",
  status: "draft",
  duration: 60,
  passingMarks: 0,
  negativeMarking: 0.5,
  difficulty: "medium",
  hasSectionalTiming: true,
  timingMode: "",
  navigationMode: "free",
  autoSubmit: true,
  sectionTimeShared: false,
  isPro: false,
  isComingSoon: false,
  isLive: false,
  tags: "",
  stageIds: "",
  sectionIds: "",
  scheduledAt: "",
  scheduledEnd: "",
  expectedVersion: null,
};

// helpers now imported from shared/utils/questionHelpers.js

const refsFrom = (values) => {
  const refs = new Set();
  values.filter(Boolean).forEach((value) => {
    refs.add(String(value));
    refs.add(normalizeKey(value));
  });
  return refs;
};

const valueMatchesRefs = (values, refs) =>
  Boolean(refs?.size) &&
  values
    .filter((value) => value !== null && value !== undefined && value !== "")
    .some((value) => refs.has(String(value)) || refs.has(normalizeKey(value)));

const getTestCategoryValues = (item = {}) =>
  [
    item.testCategoryId,
    item.test_category_id,
    item.subCategory,
    item.sub_category,
    item.categoryId,
    item.category_id,
    item.category,
    item.categoryName,
    item.category_name,
    item.testCategory,
    item.test_category,
    item.type,
  ].filter((value) => value !== null && value !== undefined && value !== "");

const getSeriesCategoryValues = (series = {}) =>
  [
    series.testCategoryId,
    series.test_category_id,
    ...coerceArray(series.testCategoryIds || series.test_category_ids),
    ...coerceArray(series.testCategories || series.test_categories),
    series.testCategory,
    series.test_category,
  ].filter((value) => value !== null && value !== undefined && value !== "");

const buildExamCategoryRefs = (categoryId, categories = []) => {
  if (!categoryId) return new Set();
  const match = categories.find((cat) =>
    [cat.id, cat.categoryId, cat.slug, cat.label, cat.name].some((value) =>
      idsEqual(value, categoryId),
    ),
  );
  return refsFrom([
    categoryId,
    match?.id,
    match?.categoryId,
    match?.slug,
    match?.label,
    match?.name,
  ]);
};

const buildExamRefs = (examId, exams = [], examInfo = []) => {
  if (!examId) return new Set();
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
      exam.value,
    ].some((value) => idsEqual(value, examId)),
  );
  return refsFrom([
    examId,
    match?.id,
    match?._id,
    match?.examId,
    match?.exam_id,
    match?.slug,
    match?.name,
    match?.title,
    match?.value,
  ]);
};

const buildStageRefs = (stageId) => (stageId ? refsFrom([stageId]) : new Set());

const stageMatchesExam = (stage, examRefs) =>
  valueMatchesRefs(
    coerceArray(
      stage?.examIds || stage?.exam_ids || stage?.exam_id || stage?.examId,
    ),
    examRefs,
  );

const buildChildrenByParent = (flatCategories) => {
  const map = new Map();
  flatCategories.forEach((cat) => {
    const key = String(cat.parentId || cat.parent_id || "");
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(cat);
  });
  return map;
};

const buildTestCategoryRefs = (activeCategory, flatCategories = []) => {
  const refs = refsFrom([
    ...(TEST_CATEGORY_ALIASES[activeCategory] || [activeCategory]),
    TEST_CATEGORY_NAMES[activeCategory],
  ]);
  const seeds = flatCategories.filter((cat) =>
    [cat.id, cat._id, cat.slug, cat.name, cat.label, cat.categoryId]
      .filter(Boolean)
      .some(
        (value) => refs.has(String(value)) || refs.has(normalizeKey(value)),
      ),
  );
  const childrenByParent = buildChildrenByParent(flatCategories);
  const queue = [...seeds];
  let qHead = 0;
  const seen = new Set();
  while (qHead < queue.length) {
    const cat = queue[qHead++];
    const id = String(
      getEntityId(cat) || cat.categoryId || cat.slug || cat.name || "",
    );
    if (!id || seen.has(id)) continue;
    seen.add(id);
    [cat.id, cat._id, cat.slug, cat.name, cat.label, cat.categoryId]
      .filter(Boolean)
      .forEach((value) => {
        refs.add(String(value));
        refs.add(normalizeKey(value));
      });
    (childrenByParent.get(String(getEntityId(cat) || "")) || []).forEach(
      (child) => queue.push(child),
    );
  }
  return refs;
};

const buildRootTestCategoryRecord = (activeCategory, flatCategories = []) => {
  const refs = refsFrom([
    ...(TEST_CATEGORY_ALIASES[activeCategory] || [activeCategory]),
    TEST_CATEGORY_NAMES[activeCategory],
  ]);
  return (
    flatCategories.find((cat) =>
      [cat.id, cat._id, cat.slug, cat.name, cat.label, cat.categoryId]
        .filter(Boolean)
        .some(
          (value) => refs.has(String(value)) || refs.has(normalizeKey(value)),
        ),
    ) || null
  );
};

const buildCategorySelectionRefs = (categoryId, flatCategories = []) => {
  if (!categoryId) return new Set();
  const refs = refsFrom([categoryId]);
  const seed = flatCategories.find((cat) =>
    [cat.id, cat._id, cat.slug, cat.name, cat.label, cat.categoryId]
      .filter(Boolean)
      .some((value) => idsEqual(value, categoryId)),
  );
  if (!seed) return refs;
  [seed.id, seed._id, seed.slug, seed.name, seed.label, seed.categoryId]
    .filter(Boolean)
    .forEach((value) => {
      refs.add(String(value));
      refs.add(normalizeKey(value));
    });
  const childrenByParent = buildChildrenByParent(flatCategories);
  const queue = [
    ...(childrenByParent.get(String(getEntityId(seed) || "")) || []),
  ];

  let qHead = 0;
  const seen = new Set([
    String(
      getEntityId(seed) ||
        seed.categoryId ||
        seed.slug ||
        seed.name ||
        categoryId,
    ),
  ]);
  while (qHead < queue.length) {
    const cat = queue[qHead++];
    const id = String(
      getEntityId(cat) || cat.categoryId || cat.slug || cat.name || "",
    );
    if (!id || seen.has(id)) continue;
    seen.add(id);
    [cat.id, cat._id, cat.slug, cat.name, cat.label, cat.categoryId]
      .filter(Boolean)
      .forEach((value) => {
        refs.add(String(value));
        refs.add(normalizeKey(value));
      });
    (childrenByParent.get(String(getEntityId(cat) || "")) || []).forEach(
      (child) => queue.push(child),
    );
  }
  return refs;
};

const recordMatchesTestCategory = (record, refs) =>
  valueMatchesRefs(getTestCategoryValues(record), refs);
// Root membership is catalog-scoped: compute it once per tab, never per row.
export function getTestCategoryTabCounts(tests, flatTestCategories) {
  return TEST_CATEGORY_TABS.reduce((counts, { id }) => {
    const refs = buildTestCategoryRefs(id, flatTestCategories);
    let count = 0;
    for (const test of tests) {
      if (
        (id === "live-tests" && test.isLive) ||
        recordMatchesTestCategory(test, refs)
      )
        count++;
    }
    counts[id] = count;
    return counts;
  }, {});
}
const seriesMatchesTestCategory = (series, refs, testsInSeries = []) =>
  valueMatchesRefs(getSeriesCategoryValues(series), refs) ||
  testsInSeries.some((test) => recordMatchesTestCategory(test, refs));

const categoryRecordMatchesRefs = (category, refs) =>
  valueMatchesRefs(
    [
      category.id,
      category._id,
      category.slug,
      category.name,
      category.label,
      category.categoryId,
    ],

    refs,
  );

const categoryLinksSeries = (category, seriesId) =>
  coerceArray(
    category.testSeriesId ??
      category.test_series_id ??
      category.seriesId ??
      category.series_id,
  ).some((id) => idsEqual(id, seriesId));

const getCategoryId = (category) =>
  getEntityId(category) || category?.categoryId || category?.slug || null;

const getCategoryRelationshipLabels = (
  category,
  flatCategories = [],
  fallbackCategory = "Not linked",
) => {
  if (!category) {
    return {
      testCategory: fallbackCategory || "Not linked",
      testSubcategory: "Not linked",
    };
  }

  const path = getCategoryPath(getCategoryId(category), flatCategories);
  const root = path[0] || category;
  const descendants = path.slice(1);

  return {
    testCategory: getCategoryPathLabel(getCategoryId(root), flatCategories),
    testSubcategory:
      descendants.length > 0
        ? descendants.map((cat) => getCategoryLabel(cat)).join(" / ")
        : "Not linked",
  };
};

const _Badge = ({ children, tone = "gray" }) => {
  const tones = {
    gray: "bg-gray-100 text-gray-700 border-gray-200",
    green: "bg-green-50 text-green-700 border-green-200",
    blue: "bg-blue-50 text-blue-700 border-blue-200",
    amber: "bg-amber-50 text-amber-700 border-amber-200",
    indigo: "bg-indigo-50 text-indigo-700 border-indigo-100",
  };
  return (
    <span
      className={`px-2 py-0.5 text-xs font-semibold rounded-md border ${tones[tone] || tones.gray}`}
    >
      {children}
    </span>
  );
};

const StatCard = ({ icon: Icon, value, label, title, tone, compact }) => {
  const displayLabel = label || title || "";
  const tones = {
    indigo:
      "bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 border-indigo-100 dark:border-indigo-800",
    green:
      "bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 border-emerald-100 dark:border-emerald-800",
    amber:
      "bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 border-amber-100 dark:border-amber-800",
    blue: "bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 border-blue-100 dark:border-blue-800",
  };
  if (compact) {
    return (
      <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-xs flex items-center gap-2.5 p-2.5 min-w-0">
        <div
          className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${tones[tone] || tones.indigo}`}
        >
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-base sm:text-lg font-black text-gray-900 dark:text-white leading-tight">
            {value}
          </p>
          <p
            className="text-[10px] sm:text-xs font-semibold text-gray-500 dark:text-gray-400 leading-tight truncate"
            title={displayLabel}
          >
            {displayLabel}
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="bg-white dark:bg-gray-800 rounded-xl p-4 border border-gray-200 dark:border-gray-700 shadow-xs flex items-center gap-3">
      <div
        className={`w-10 h-10 rounded-lg flex items-center justify-center border ${tones[tone] || tones.indigo}`}
      >
        <Icon className="w-5 h-5" />
      </div>
      <div>
        <p className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white">
          {value}
        </p>
        <p className="text-xs font-medium text-gray-500 dark:text-gray-400">
          {displayLabel}
        </p>
      </div>
    </div>
  );
};

const BulkUploadModal = ({
  isOpen,
  onClose,
  onUpload,
  onValidate,
  contextLabel,
  linkingInfo,
}) => {
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState(null);

  if (!isOpen) return null;

  const handleFileChange = (e) => {
    setFile(e.target.files?.[0] || null);
    setValidationResult(null);
  };

  const handleValidate = async () => {
    if (!file) {
      toast.error("Please select a file first");
      return;
    }
    setValidating(true);
    try {
      const result = await onValidate(file);
      setValidationResult(result);
    } catch (error) {
      toast.error(error.message || "Validation failed");
    } finally {
      setValidating(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!file) {
      toast.error("Please select a file");
      return;
    }
    if (!validationResult?.isValid) {
      toast.error(
        "Please validate the file and resolve any issues before uploading",
      );
      return;
    }
    setUploading(true);
    try {
      await onUpload(file);
      setFile(null);
      setValidationResult(null);
      onClose();
    } catch (error) {
      toast.error(error.message || "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const modalContent = (
    <DialogSurface
      label="Bulk Create Tests"
      onDismiss={onClose}
      dismissDisabled={uploading || validating}
      aria-busy={uploading || validating}
      closeOnBackdrop

      className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
    >
      <div className="bg-white dark:bg-gray-800 rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[94vh] sm:max-h-[90vh] overflow-hidden flex flex-col shadow-2xl border border-gray-200 dark:border-gray-700">
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50/75 dark:bg-gray-800/75 shrink-0">
          <div>
            <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white">
              Bulk Create Tests
            </h2>
            {contextLabel && (
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate max-w-xs">
                {contextLabel}
              </p>
            )}
          </div>
          <button
            aria-label="Close dialog"
            disabled={uploading || validating}
            type="button"
            onClick={(event) => {
              if (!(uploading || validating)) onClose(event);
            }}
            className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-500 dark:text-gray-400"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <form
          onSubmit={handleSubmit}
          className="flex-1 flex flex-col min-h-0 overflow-hidden"
        >
          <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
            {linkingInfo && (
              <div className="bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-200 dark:border-indigo-800 rounded-xl p-3.5 sm:p-4">
                <p className="text-xs sm:text-sm font-semibold text-indigo-800 dark:text-indigo-200 mb-2">
                  Tests will be linked to:
                </p>
                <div className="space-y-1 text-xs text-indigo-700 dark:text-indigo-300">
                  {linkingInfo.seriesName && (
                    <p>
                      <span className="font-medium">Series:</span>{" "}
                      {linkingInfo.seriesName}
                    </p>
                  )}
                  {linkingInfo.examName && (
                    <p>
                      <span className="font-medium">Exam:</span>{" "}
                      {linkingInfo.examName}
                    </p>
                  )}
                  {linkingInfo.stageName && (
                    <p>
                      <span className="font-medium">Stage:</span>{" "}
                      {linkingInfo.stageName}
                    </p>
                  )}
                  {linkingInfo.categoryName && (
                    <p>
                      <span className="font-medium">Category:</span>{" "}
                      {linkingInfo.categoryName}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div
              onDragOver={(e) => e.preventDefault()}
              onDragEnter={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const droppedFile = e.dataTransfer?.files?.[0];
                if (droppedFile) {
                  setFile(droppedFile);
                  setValidationResult(null);
                }
              }}
            >
              <label
                htmlFor="upload-file"
                className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5"
              >
                Upload File
              </label>
              <input
                id="upload-file"
                type="file"
                accept=".csv,.xlsx,.xls,.json"
                onChange={handleFileChange}
                className="w-full px-3 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 text-xs sm:text-sm bg-white dark:bg-gray-900 dark:text-white min-h-[40px] sm:min-h-0"
              />

              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 leading-relaxed">
                Supported columns include title, duration, totalQuestions,
                totalMarks, difficulty, type, and tags.
              </p>
            </div>

            {validationResult && (
              <div
                className={`p-3.5 sm:p-4 rounded-xl ${validationResult.isValid ? "bg-green-50 dark:bg-green-950/20 border border-green-200 dark:border-green-800" : "bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800"}`}
              >
                <p
                  className={`font-semibold text-xs sm:text-sm ${validationResult.isValid ? "text-green-800 dark:text-green-300" : "text-amber-800 dark:text-amber-300"}`}
                >
                  {validationResult.isValid
                    ? "✓ Validation passed"
                    : "⚠ Validation found issues"}
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                  {validationResult.validRows} valid rows out of{" "}
                  {validationResult.totalRows}
                </p>
                {!validationResult.isValid && (
                  <div className="mt-2 max-h-32 overflow-y-auto space-y-1">
                    {validationResult.errors.slice(0, 5).map((err) => (
                      <p
                        key={
                          err.row ??
                          err.title ??
                          validationResult.errors.indexOf(err)
                        }
                        className="text-[11px] text-amber-700 dark:text-amber-400"
                      >
                        Row {err.row}: {err.reason}{" "}
                        {err.title ? `("${err.title}")` : ""}
                      </p>
                    ))}
                    {validationResult.errors.length > 5 && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                        ...and {validationResult.errors.length - 5} more
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="px-4 py-3 sm:px-6 bg-gray-50/90 dark:bg-gray-800/90 border-t border-gray-200 dark:border-gray-700 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={(event) => {
                if (!(uploading || validating)) onClose(event);
              }}
              disabled={uploading}
              className="w-full sm:w-auto px-4 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 text-xs sm:text-sm font-semibold text-center text-gray-700 dark:text-gray-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleValidate}
              disabled={uploading || !file || validating}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 text-xs sm:text-sm font-semibold text-gray-700 dark:text-gray-300"
            >
              {validating ? "Validating..." : "Validate"}
            </button>
            <button
              type="submit"
              disabled={uploading || !file || !validationResult?.isValid}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 sm:py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 text-xs sm:text-sm font-semibold shadow-sm"
              title={
                !file
                  ? "Please select a file"
                  : !validationResult
                    ? "Please validate the file before uploading"
                    : !validationResult.isValid
                      ? "Validation failed - resolve issues to upload"
                      : "Upload validated tests"
              }
            >
              <Upload className="w-4 h-4" />
              {uploading ? "Uploading..." : "Upload"}
            </button>
          </div>
        </form>
      </div>
    </DialogSurface>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
};

function TestsManager() {
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkAppliedRef = useRef(false);
  const {
    categories: examCategories,
    exams: examsFromHook = [],
    examInfo,
    getExamsByCategory,
    loading: examFiltersLoading,
  } = useExamCategories();

  const [tests, setTests] = useState([]);
  const [seriesList, setSeriesList] = useState([]);
  const [stages, setStages] = useState([]);
  const [testCategories, setTestCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showFullTestImport, setShowFullTestImport] = useState(false);
  const getInitialTab = () => {
    const urlTab = searchParams.get("tab");
    return urlTab && TEST_CATEGORY_TABS.some((t) => t.id === urlTab)
      ? urlTab
      : "mock-tests";
  };
  const [activeTestCategory, setActiveTestCategory] = useState(getInitialTab);
  const [activeExamCategoryId, setActiveExamCategoryId] = useState("");
  const [activeExamId, setActiveExamId] = useState("");
  const [activeStageId, setActiveStageId] = useState("");
  const [selectedSeries, setSelectedSeries] = useState(null);
  const [selectedTestSubCategoryId, setSelectedTestSubCategoryId] =
    useState("all");
  // Cascading subcategory path (arbitrary depth; level1..4 are derived
  // views kept for the many existing consumers in this file).
  const [subCategoryPath, setSubCategoryPath] = useState([]);
  const subCategoryLevel1 = subCategoryPath[0] || "";
  const subCategoryLevel2 = subCategoryPath[1] || "";
  const subCategoryLevel3 = subCategoryPath[2] || "";
  const subCategoryLevel4 = subCategoryPath[3] || "";
  const setSubCategoryLevel1 = useCallback((value) => {
    setSubCategoryPath(value ? [String(value)] : []);
  }, []);
  const setSubCategoryLevel2 = useCallback((value) => {
    setSubCategoryPath((prev) =>
      value ? [...prev.slice(0, 1), String(value)] : prev.slice(0, 1),
    );
  }, []);
  const setSubCategoryLevel3 = useCallback((value) => {
    setSubCategoryPath((prev) =>
      value ? [...prev.slice(0, 2), String(value)] : prev.slice(0, 2),
    );
  }, []);
  const setSubCategoryLevel4 = useCallback((value) => {
    setSubCategoryPath((prev) =>
      value ? [...prev.slice(0, 3), String(value)] : prev.slice(0, 3),
    );
  }, []);
  const handleCategoryLevelSelect = useCallback(
    (levelIndex, catId, isSelected) => {
      const nextPath = isSelected
        ? subCategoryPath.slice(0, levelIndex)
        : [...subCategoryPath.slice(0, levelIndex), String(catId)];
      setSubCategoryPath(nextPath);
      setSelectedTestSubCategoryId(nextPath[nextPath.length - 1] || "all");
    },
    [subCategoryPath],
  );
  const [showForm, setShowForm] = useState(false);
  const [saveIssues, setSaveIssues] = useState([]);
  const [publicationIssue, setPublicationIssue] = useState(null);
  const savedTestForm = useRef(null);
  const [revisionsTest, setRevisionsTest] = useState(null);
  const [showBulkUpload, setShowBulkUpload] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState(DEFAULT_TEST_FORM);
  const [editingRelationshipSummary, setEditingRelationshipSummary] =
    useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingTest, setDeletingTest] = useState(false);
  const deleteActionRef = useRef(false);
  const deleteDescriptionId = useId();
  const bulkDeleteDescriptionId = useId();
  const [errors, setErrors] = useState({});
  const [selectedPresetId, setSelectedPresetId] = useState(
    SECTION_PRESETS[0]?.id || "",
  );
  const [scopedSections, setScopedSections] = useState([]);
  const [scopedSectionsLoading, setScopedSectionsLoading] = useState(false);
  const [selectedTestIds, setSelectedTestIds] = useState([]);
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [subcatCompactView, setSubcatCompactView] = useState(false);
  const [inlineEditId, setInlineEditId] = useState(null);
  const [inlineForm, setInlineForm] = useState({
    title: "",
    accessType: "Pro",
    difficulty: "medium",
    duration: 60,
  });
  const [bulkProcessing, setBulkProcessing] = useState(false);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [showSelectDropdown, setShowSelectDropdown] = useState(false);
  const [workspacePage, setWorkspacePage] = useState(1);
  const [workspacePageSize, setWorkspacePageSize] = useState(20);
  const [highlightedTestId, setHighlightedTestId] = useState(null);
  const [shufflePreview, setShufflePreview] = useState({
    open: false,
    test: null,
    seed: "42",
    loading: false,
    data: null,
  });
  const [actionBusyId, setActionBusyId] = useState(null);

  const fetchData = async (signal = null) => {
    try {
      setLoading(true);
      setErrors({});
      const [testsRes, seriesRes, stagesRes, catsRes] =
        await Promise.allSettled([
          adminAPI.apiClient.get("/admin/tests", {
            ...(signal ? { signal } : {}),
          }),
          adminAPI.apiClient.get("/admin/test-series", {
            ...(signal ? { signal } : {}),
          }),
          adminAPI.apiClient.get("/admin/stages", {
            ...(signal ? { signal } : {}),
          }),
          adminAPI.apiClient.get("/admin/test-categories", {
            ...(signal ? { signal } : {}),
          }),
        ]);

      if (signal?.aborted) return;

      const isCanceled = (res) => {
        if (!res || res.status === "fulfilled") return false;
        const reason = res.reason;
        return (
          reason?.name === "CanceledError" ||
          reason?.name === "AbortError" ||
          reason?.code === "ERR_CANCELED"
        );
      };

      const newErrors = {};

      if (testsRes.status === "fulfilled" && testsRes.value.data?.data) {
        setTests(testsRes.value.data.data.map(normalizeTest));
      } else if (!isCanceled(testsRes)) {
        newErrors.tests = "Failed to load tests";
      }

      if (seriesRes.status === "fulfilled" && seriesRes.value.data?.data) {
        setSeriesList(seriesRes.value.data.data);
      } else if (!isCanceled(seriesRes)) {
        newErrors.series = "Failed to load test series";
      }

      if (stagesRes.status === "fulfilled" && stagesRes.value.data?.data) {
        setStages(stagesRes.value.data.data);
      } else if (!isCanceled(stagesRes)) {
        newErrors.stages = "Failed to load stages";
      }

      if (catsRes.status === "fulfilled" && catsRes.value.data?.data) {
        setTestCategories(catsRes.value.data.data);
      } else if (!isCanceled(catsRes)) {
        newErrors.categories = "Failed to load categories";
      }

      if (!signal?.aborted && Object.keys(newErrors).length > 0) {
        setErrors(newErrors);
        const errorCount = Object.keys(newErrors).length;
        toast.error(
          `Failed to load ${errorCount} data source${errorCount > 1 ? "s" : ""}`,
        );
      }
    } catch (error) {
      if (signal?.aborted) return;
      logger.error("Tests fetch error:", error);
      toast.error("Failed to load tests");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    fetchData(controller.signal);
    return () => controller.abort();
  }, []);

  const loadScopedSections = useCallback(
    async (
      testIdOverride = editingId,
      seriesOverride = selectedSeries,
      isCurrent = () => true,
    ) => {
      const seriesId = seriesOverride ? getSeriesId(seriesOverride) : null;
      const params = {};
      if (testIdOverride) params.testId = testIdOverride;
      else if (seriesId) params.testSeriesId = seriesId;
      if (activeStageId) params.stageId = activeStageId;
      if (activeExamId) params.examId = activeExamId;
      const res = await adminAPI.getSectionsForTest(params);
      const rows = res?.data?.data || [];
      const owned = res?.data?.ownedSections;
      if (testIdOverride && !Array.isArray(owned)) {
        throw new Error("Could not verify saved section links");
      }
      if (!isCurrent()) return;
      setScopedSections(
        [
          ...new Map(
            [...(owned || []), ...rows].map((row) => [String(row.id), row]),
          ).values(),
        ].map(normalizeSectionForForm),
      );
      if (testIdOverride) {
        setFormData((previous) => ({
          ...previous,
          sectionIds: previous.sectionsEdited
            ? previous.sectionIds
            : owned.map((row) => row.id).join(", "),
          sectionsLoaded: true,
        }));
        setEditingRelationshipSummary(
          (previous) =>
            previous && {
              ...previous,
              sections: owned.map((row) => row.name).join(", ") || "Not linked",
            },
        );
      }
    },
    [editingId, selectedSeries, activeStageId, activeExamId],
  );

  // Auto-fetch sections scoped to the currently selected series+stage when
  // the test form is open. Falls back through test_id → series+stage → defaults.
  useEffect(() => {
    if (!showForm) return;
    let cancelled = false;
    setScopedSectionsLoading(true);
    loadScopedSections(undefined, undefined, () => !cancelled)
      .catch((err) => {
        logger.error("Failed to load scoped sections:", err);
        if (!cancelled) {
          setScopedSections([]);
          setFormData((previous) => ({ ...previous, sectionsLoaded: false }));
        }
      })
      .finally(() => {
        if (!cancelled) setScopedSectionsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [showForm, loadScopedSections]);

  // Keep URL in sync with the active tab (?tab=...)
  useEffect(() => {
    const urlTab = searchParams.get("tab");
    const validTab =
      urlTab && TEST_CATEGORY_TABS.some((t) => t.id === urlTab)
        ? urlTab
        : "mock-tests";
    if (urlTab && urlTab !== activeTestCategory) {
      setActiveTestCategory(validTab);
      setSelectedSeries(null);
    } else if (!urlTab && activeTestCategory !== "mock-tests") {
      const next = new URLSearchParams(searchParams);
      next.set("tab", "mock-tests");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, activeTestCategory, setSearchParams]);

  const handleTabChange = (tabId) => {
    setActiveTestCategory(tabId);
    setSelectedSeries(null);
    setSelectedTestSubCategoryId("all");
    setSubCategoryLevel1("");
    setSubCategoryLevel2("");
    setSubCategoryLevel3("");
    setSubCategoryLevel4("");
    const next = new URLSearchParams(searchParams);
    next.set("tab", tabId);
    setSearchParams(next, { replace: true });
  };

  const flatTestCategories = useMemo(
    () => flattenCategories(testCategories),
    [testCategories],
  );
  const activeTestCategoryRefs = useMemo(
    () => buildTestCategoryRefs(activeTestCategory, flatTestCategories),
    [activeTestCategory, flatTestCategories],
  );
  const activeTestCategoryRecord = useMemo(
    () => buildRootTestCategoryRecord(activeTestCategory, flatTestCategories),
    [activeTestCategory, flatTestCategories],
  );
  const activeCatLabel =
    TEST_CATEGORY_TABS.find((tab) => tab.id === activeTestCategory)?.label ||
    TEST_CATEGORY_NAMES[activeTestCategory] ||
    activeTestCategory;

  const activeTestSubCategories = useMemo(() => {
    if (!activeTestCategoryRecord) return [];
    const rootId = String(getEntityId(activeTestCategoryRecord) || "");
    // Build children map for quick lookup
    const childrenByParent = new Map();
    flatTestCategories.forEach((cat) => {
      const pid = String(cat.parentId || cat.parent_id || "");
      if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
      childrenByParent.get(pid).push(cat);
    });
    // DFS to get all descendants with depth
    const result = [];
    const visited = new Set();
    const processChildren = (parentId, depth) => {
      const children = (childrenByParent.get(parentId) || [])
        .filter((cat) => cat.isActive !== false)
        .sort(
          (a, b) =>
            (a.displayOrder || a.display_order || 0) -
            (b.displayOrder || b.display_order || 0),
        );
      children.forEach((child) => {
        const childId = String(getEntityId(child) || "");
        if (visited.has(childId)) return;
        visited.add(childId);
        result.push({ ...child, _depth: depth });
        processChildren(childId, depth + 1);
      });
    };
    processChildren(rootId, 1);
    if (activeTestCategory === "live-tests") {
      const mockRoot = buildRootTestCategoryRecord(
        "mock-tests",
        flatTestCategories,
      );
      if (mockRoot) processChildren(String(getEntityId(mockRoot)), 1);
    }
    return result;
  }, [activeTestCategoryRecord, activeTestCategory, flatTestCategories]);

  const modalSubCategories = useMemo(() => {
    const targetType =
      resolveTestCategoryTabId(
        {
          type: formData.type,
          isLive: formData.isLive,
          categoryId: formData.testCategoryId,
        },
        flatTestCategories,
      ) || activeTestCategory;
    const targetRecord = buildRootTestCategoryRecord(
      targetType,
      flatTestCategories,
    );
    if (!targetRecord) return activeTestSubCategories;
    const rootId = String(getEntityId(targetRecord) || "");
    const childrenByParent = new Map();
    flatTestCategories.forEach((cat) => {
      const pid = String(cat.parentId || cat.parent_id || "");
      if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
      childrenByParent.get(pid).push(cat);
    });
    const result = [];
    const visited = new Set();
    const processChildren = (parentId, depth) => {
      const children = (childrenByParent.get(parentId) || [])
        .filter((cat) => cat.isActive !== false)
        .sort(
          (a, b) =>
            (a.displayOrder || a.display_order || 0) -
            (b.displayOrder || b.display_order || 0),
        );
      children.forEach((child) => {
        const childId = String(getEntityId(child) || "");
        if (visited.has(childId)) return;
        visited.add(childId);
        result.push({ ...child, _depth: depth });
        processChildren(childId, depth + 1);
      });
    };
    processChildren(rootId, 1);
    // A live delivery can use the existing permanent-paper format taxonomy.
    // Retain legacy live-specific children alongside Full/Sectional/Mini.
    if (targetType === "live-tests") {
      const mockRoot = buildRootTestCategoryRecord(
        "mock-tests",
        flatTestCategories,
      );
      if (mockRoot) processChildren(String(getEntityId(mockRoot)), 1);
    }
    return result.length > 0 ? result : activeTestSubCategories;
  }, [
    formData.isLive,
    formData.type,
    formData.testCategoryId,
    activeTestCategory,
    flatTestCategories,
    activeTestSubCategories,
  ]);

  // Cascading subcategory dropdowns - get children for each level
  const categoryLevelOptions = useMemo(() => {
    if (!activeTestCategoryRecord) return [];
    const rootId = String(getEntityId(activeTestCategoryRecord) || "");
    return buildCategoryLevelOptions(
      flatTestCategories,
      rootId,
      subCategoryPath,
    );
  }, [activeTestCategoryRecord, flatTestCategories, subCategoryPath]);

  const subCategoryOptionsLevel1 = categoryLevelOptions[0] || [];
  const subCategoryOptionsLevel2 = categoryLevelOptions[1] || [];
  const subCategoryOptionsLevel3 = categoryLevelOptions[2] || [];
  const subCategoryOptionsLevel4 = categoryLevelOptions[3] || [];

  // Compute the final selectedTestSubCategoryId from cascading levels
  const _cascadingSelectedSubCategoryId = useMemo(() => {
    return subCategoryPath[subCategoryPath.length - 1] || "all";
  }, [subCategoryPath]);

  // Sync cascading selection with selectedTestSubCategoryId
  useEffect(() => {
    if (selectedTestSubCategoryId === "all") {
      setSubCategoryPath([]);
    } else if (selectedTestSubCategoryId) {
      // Find the category and build its path
      const cat = flatTestCategories.find((c) =>
        [c.id, c._id, c.categoryId, c.slug].some((value) =>
          idsEqual(value, selectedTestSubCategoryId),
        ),
      );
      if (cat) {
        const path = getCategoryPath(
          selectedTestSubCategoryId,
          flatTestCategories,
        );
        setSubCategoryPath(
          path.map((node) => String(getEntityId(node) || "")).filter(Boolean),
        );
      }
    }
  }, [selectedTestSubCategoryId, flatTestCategories]);

  const editingTest = useMemo(
    () => tests.find((test) => idsEqual(getTestId(test), editingId)) || null,
    [tests, editingId],
  );

  const examsForActiveCategory = useMemo(() => {
    if (!activeExamCategoryId) return [];
    return getExamsByCategory(activeExamCategoryId) || [];
  }, [activeExamCategoryId, getExamsByCategory]);

  const activeExamCategoryRefs = useMemo(
    () => buildExamCategoryRefs(activeExamCategoryId, examCategories),
    [activeExamCategoryId, examCategories],
  );
  const activeExamRefs = useMemo(
    () => buildExamRefs(activeExamId, examsFromHook, examInfo),
    [activeExamId, examsFromHook, examInfo],
  );
  const activeStageRefs = useMemo(
    () => buildStageRefs(activeStageId),
    [activeStageId],
  );

  const stagesForActiveExam = useMemo(() => {
    if (!activeExamId || activeExamRefs.size === 0) return [];
    const linked = stages.filter((stage) =>
      stageMatchesExam(stage, activeExamRefs),
    );
    return linked.length > 0 ? linked : stages;
  }, [activeExamId, activeExamRefs, stages]);

  useEffect(() => {
    const hasPendingDeepLink =
      !deepLinkAppliedRef.current &&
      (searchParams.get("seriesId") ||
        searchParams.get("stageId") ||
        searchParams.get("testId"));
    if (
      !activeExamCategoryId &&
      examCategories.length > 0 &&
      !hasPendingDeepLink
    ) {
      const first = examCategories[0];
      setActiveExamCategoryId(first.categoryId || first.slug || first.id);
    }
  }, [activeExamCategoryId, examCategories, searchParams]);

  useEffect(() => {
    const hasPendingDeepLink =
      !deepLinkAppliedRef.current &&
      (searchParams.get("seriesId") ||
        searchParams.get("stageId") ||
        searchParams.get("testId"));
    if (hasPendingDeepLink) return;
    if (!activeExamCategoryId) {
      setActiveExamId("");
      return;
    }
    if (examsForActiveCategory.length === 0) return;
    const stillValid = examsForActiveCategory.some((exam) =>
      idsEqual(exam.value, activeExamId),
    );
    if (!stillValid) setActiveExamId(examsForActiveCategory[0].value);
  }, [
    activeExamCategoryId,
    examsForActiveCategory,
    activeExamId,
    searchParams,
  ]);

  useEffect(() => {
    const hasPendingDeepLink =
      !deepLinkAppliedRef.current &&
      (searchParams.get("seriesId") ||
        searchParams.get("stageId") ||
        searchParams.get("testId"));
    if (hasPendingDeepLink) return;
    if (stagesForActiveExam.length === 0) {
      if (activeStageId) setActiveStageId("");
      return;
    }
    const stillValid = stagesForActiveExam.some((stage) =>
      idsEqual(getEntityId(stage), activeStageId),
    );
    if (!stillValid) {
      setActiveStageId(getEntityId(stagesForActiveExam[0]));
    }
  }, [stagesForActiveExam, activeStageId, searchParams]);

  useEffect(() => {
    if (searchParams.get("seriesId") || searchParams.get("testId")) return;
    setSelectedSeries(null);
    setSelectedTestSubCategoryId("all");
  }, [
    activeTestCategory,
    activeExamCategoryId,
    activeExamId,
    activeStageId,
    searchParams,
  ]);

  const [pendingAssignTest, setPendingAssignTest] = useState(null);

  useEffect(() => {
    if (deepLinkAppliedRef.current || loading) return;
    const testIdParam = searchParams.get("testId");
    const shouldEdit =
      searchParams.get("assignMode") === "true" ||
      searchParams.get("edit") === "true";
    const seriesId = searchParams.get("seriesId");
    const stageId = searchParams.get("stageId");
    if (!testIdParam && !seriesId && !stageId) return;

    if (testIdParam) {
      let cancelled = false;
      const hydrateFromTest = (targetTest) => {
        if (!targetTest || cancelled) return;
        const normalizedTarget = normalizeTest(targetTest);
        const resolvedTestId = getTestId(normalizedTarget);
        const targetSeriesId = getTestSeriesId(normalizedTarget);
        const linkedSeries = seriesList.find((item) =>
          idsEqual(getSeriesId(item), targetSeriesId),
        );
        const tabId =
          resolveTestCategoryTabId(
            {
              type: normalizedTarget.type,
              isLive: normalizedTarget.isLive ?? normalizedTarget.is_live,
              categoryId:
                normalizedTarget.testCategoryId ||
                normalizedTarget.test_category_id,
            },
            flatTestCategories,
          ) || activeTestCategory;
        const categoryId =
          (linkedSeries && getSeriesExamCategoryId(linkedSeries)) ||
          normalizedTarget.examCategoryId ||
          normalizedTarget.category;
        const examId =
          (linkedSeries && getSeriesExamId(linkedSeries)) ||
          normalizedTarget.examId ||
          normalizedTarget.exam_id;
        const resolvedStageId =
          getStageIdFromTest(normalizedTarget) || stageId || "";

        if (tabId) setActiveTestCategory(tabId);
        if (categoryId) setActiveExamCategoryId(String(categoryId));
        if (examId) setActiveExamId(String(examId));
        if (resolvedStageId) setActiveStageId(String(resolvedStageId));
        if (linkedSeries) setSelectedSeries(linkedSeries);
        setHighlightedTestId(resolvedTestId);
        deepLinkAppliedRef.current = true;
        if (shouldEdit) {
          setPendingAssignTest(normalizedTarget);
          setSearchParams(
            (previous) => {
              const next = new URLSearchParams(previous);
              if (tabId) next.set("tab", tabId);
              next.delete("edit");
              return next;
            },
            { replace: true },
          );
        }
      };

      const foundLocal = tests.find((t) => idsEqual(getTestId(t), testIdParam));
      if (foundLocal) {
        hydrateFromTest(foundLocal);
        return;
      }

      adminAPI.apiClient
        .get(`/admin/tests/${encodeURIComponent(testIdParam)}`)
        .then((res) => {
          const testData = res.data?.data || res.data;
          if (testData && !cancelled) {
            hydrateFromTest(testData);
          } else {
            deepLinkAppliedRef.current = true;
          }
        })
        .catch((err) => {
          logger.error("Failed to hydrate testId deep link:", err);
          if (!cancelled) {
            deepLinkAppliedRef.current = true;
            if (shouldEdit) toast.error("Could not open the assessment.");
          }
        });

      return () => {
        cancelled = true;
      };
    }

    if (seriesId) {
      const series = seriesList.find((item) =>
        idsEqual(getSeriesId(item), seriesId),
      );
      if (series) {
        const categoryId = getSeriesExamCategoryId(series);
        const examId = getSeriesExamId(series);
        if (categoryId) setActiveExamCategoryId(String(categoryId));
        if (examId) setActiveExamId(String(examId));
        setSelectedSeries(series);
        if (stageId) setActiveStageId(stageId);
        deepLinkAppliedRef.current = true;
      }
      return;
    }
    if (stageId) {
      setActiveStageId(String(stageId));
      deepLinkAppliedRef.current = true;
    }
  }, [
    loading,
    tests,
    seriesList,
    searchParams,
    setSearchParams,
    flatTestCategories,
    activeTestCategory,
  ]);

  const testsBySeriesId = useMemo(() => {
    const map = new Map();
    tests.forEach((test) => {
      const seriesId = String(getTestSeriesId(test) || "");
      if (!seriesId) return;
      if (!map.has(seriesId)) map.set(seriesId, []);
      map.get(seriesId).push(test);
    });
    return map;
  }, [tests]);

  // Precomputed stats map to eliminate O(series * tests) filtering during card render
  const seriesLinkedTestsStatsMap = useMemo(() => {
    const map = new Map();
    for (const [seriesIdKey, testsInSeries] of testsBySeriesId.entries()) {
      const linkedTests = testsInSeries.filter(
        (test) =>
          recordMatchesTestCategory(test, activeTestCategoryRefs) &&
          (activeStageRefs.size === 0 ||
            valueMatchesRefs([getStageIdFromTest(test)], activeStageRefs)),
      );
      const totalQuestions = linkedTests.reduce(
        (sum, test) => sum + getTestQuestionsCount(test),
        0,
      );
      map.set(seriesIdKey, {
        linkedTests,
        count: linkedTests.length,
        totalQuestions,
      });
    }
    return map;
  }, [testsBySeriesId, activeTestCategoryRefs, activeStageRefs]);

  const filteredSeriesList = useMemo(() => {
    if (!activeExamCategoryId || !activeExamId) return [];
    return seriesList.filter((series) => {
      const seriesId = String(getSeriesId(series) || "");
      const testsInSeries = testsBySeriesId.get(seriesId) || [];

      // 1. Must match the selected exam category
      if (
        activeExamCategoryRefs.size > 0 &&
        !valueMatchesRefs(
          [getSeriesExamCategoryId(series)],
          activeExamCategoryRefs,
        )
      )
        return false;

      // 2. Must match the selected exam
      if (
        activeExamRefs.size > 0 &&
        !valueMatchesRefs([getSeriesExamId(series)], activeExamRefs)
      )
        return false;

      // 3. Stage filter (only when a specific stage is selected)
      if (activeStageRefs.size > 0) {
        const seriesStages = coerceArray(
          series.stages || series.stageIds || series.stage_ids,
        );
        const seriesHasStage = valueMatchesRefs(seriesStages, activeStageRefs);
        const testHasStage = testsInSeries.some((test) =>
          valueMatchesRefs([getStageIdFromTest(test)], activeStageRefs),
        );
        if (!seriesHasStage && !testHasStage) return false;
      }

      // 4. Test-category filter — SOFT: only exclude when we have explicit
      //    category metadata that actively contradicts the active tab.
      //    Series without any testCategory metadata are always included
      //    (the tab filters which tests show inside, not the series list itself).
      const seriesCatValues = getSeriesCategoryValues(series);
      const hasExplicitCategoryMeta = seriesCatValues.length > 0;
      const linkedFromCategory = flatTestCategories.some(
        (category) =>
          categoryRecordMatchesRefs(category, activeTestCategoryRefs) &&
          categoryLinksSeries(category, seriesId),
      );
      if (hasExplicitCategoryMeta || linkedFromCategory) {
        // Series has metadata — only include if it actually matches
        const matchesByMeta =
          linkedFromCategory ||
          seriesMatchesTestCategory(
            series,
            activeTestCategoryRefs,
            testsInSeries,
          );
        if (!matchesByMeta) return false;
      }
      // If no category metadata at all → include (soft pass)

      return true;
    });
  }, [
    seriesList,
    testsBySeriesId,
    activeExamCategoryRefs,
    activeExamRefs,
    activeStageRefs,
    activeTestCategoryRefs,
    activeExamCategoryId,
    activeExamId,
    flatTestCategories,
  ]);

  const seriesPagination = useSeriesPagination(
    filteredSeriesList,
    JSON.stringify([
      activeTestCategory,
      activeExamCategoryId,
      activeExamId,
      activeStageId,
    ]),
  );

  const seriesTests = useMemo(() => {
    if (!selectedSeries) return [];
    const seriesId = String(getSeriesId(selectedSeries) || "");
    return tests
      .filter((test) => {
        if (!idsEqual(getTestSeriesId(test), seriesId)) return false;
        if (activeTestCategory === "live-tests") {
          if (
            !test.isLive &&
            !recordMatchesTestCategory(test, activeTestCategoryRefs)
          )
            return false;
        } else {
          if (!recordMatchesTestCategory(test, activeTestCategoryRefs))
            return false;
        }
        if (
          activeStageRefs.size > 0 &&
          !valueMatchesRefs([getStageIdFromTest(test)], activeStageRefs)
        )
          return false;
        return true;
      })
      .sort((a, b) => {
        const aOrder = a.orderIndex ?? a.order_index ?? a.order ?? 0;
        const bOrder = b.orderIndex ?? b.order_index ?? b.order ?? 0;
        return (
          aOrder - bOrder ||
          String(a.title || a.name || "").localeCompare(
            String(b.title || b.name || ""),
          )
        );
      });
  }, [
    selectedSeries,
    tests,
    activeTestCategoryRefs,
    activeStageRefs,
    activeTestCategory,
  ]);

  // Resolve a selected branch once per taxonomy snapshot, not once per test.
  const testMatchesSubCategory = useMemo(() => {
    const refsById = new Map();
    const matchBranch = (test, categoryId) => {
      if (!refsById.has(categoryId)) {
        refsById.set(
          categoryId,
          buildCategorySelectionRefs(categoryId, flatTestCategories),
        );
      }
      return recordMatchesTestCategory(test, refsById.get(categoryId));
    };
    return (test, selectedId) => {
      if (!selectedId || selectedId === "all") return true;
      if (selectedId === UNASSIGNED_SUBCATEGORY_ID) {
        return !activeTestSubCategories.some((category) => {
          const categoryId = getEntityId(category);
          return categoryId && matchBranch(test, categoryId);
        });
      }
      return matchBranch(test, selectedId);
    };
  }, [activeTestSubCategories, flatTestCategories]);

  // Get test count for a category (including its descendants)
  // NOTE: Must count from seriesTests (pre-subcategory filter), not workspaceTests,
  // to avoid a circular dependency where the selected subcategory zeroes out all sibling counts.
  const getCategoryTestCount = (categoryId) => {
    if (!categoryId || categoryId === "all") return seriesTests.length;
    if (categoryId === UNASSIGNED_SUBCATEGORY_ID) {
      return seriesTests.filter((test) =>
        testMatchesSubCategory(test, UNASSIGNED_SUBCATEGORY_ID),
      ).length;
    }
    const refs = buildCategorySelectionRefs(categoryId, flatTestCategories);
    return seriesTests.filter((test) => recordMatchesTestCategory(test, refs))
      .length;
  };

  const workspaceTests = useMemo(() => {
    if (!selectedTestSubCategoryId || selectedTestSubCategoryId === "all")
      return seriesTests;
    return seriesTests.filter((test) =>
      testMatchesSubCategory(test, selectedTestSubCategoryId),
    );
  }, [seriesTests, selectedTestSubCategoryId, testMatchesSubCategory]);
  // Client-side pagination over the already-fetched workspaceTests list
  // (backend has no server pagination for this manager; server pagination
  // is still future work). Bulk selection/count logic below intentionally
  // keeps operating on the full filtered workspaceTests list.
  const selectedSeriesId = String(getSeriesId(selectedSeries) || "");
  const workspaceTotalPages = Math.max(
    1,
    Math.ceil(workspaceTests.length / workspacePageSize) || 1,
  );
  const clampedWorkspacePage = Math.min(workspacePage, workspaceTotalPages);
  const pagedWorkspaceTests = useMemo(() => {
    const start = (clampedWorkspacePage - 1) * workspacePageSize;
    return workspaceTests.slice(start, start + workspacePageSize);
  }, [workspaceTests, clampedWorkspacePage, workspacePageSize]);
  // Reset to page 1 when filters/search/series change.
  useEffect(() => {
    setWorkspacePage(1);
  }, [
    selectedSeriesId,
    activeTestCategory,
    activeExamCategoryId,
    activeExamId,
    activeStageId,
    selectedTestSubCategoryId,
  ]);
  // Clamp page when the list shrinks (e.g. after delete/filter).
  useEffect(() => {
    if (workspacePage > workspaceTotalPages)
      setWorkspacePage(workspaceTotalPages);
  }, [workspacePage, workspaceTotalPages]);
  const selectedExamCategoryLabel =
    examCategories.find((category) =>
      idsEqual(
        category.categoryId || category.slug || category.id,
        activeExamCategoryId,
      ),
    )?.label ||
    activeExamCategoryId ||
    "Select exam category";
  const selectedExamLabel =
    examsForActiveCategory.find((exam) => idsEqual(exam.value, activeExamId))
      ?.label ||
    activeExamId ||
    "Select exam";
  const selectedStageLabel = activeStageId
    ? stages.find((stage) => idsEqual(getEntityId(stage), activeStageId))
        ?.name || activeStageId
    : "No stage selected";
  const selectedTestSubCategoryLabel =
    selectedTestSubCategoryId === "all"
      ? "All test subcategories"
      : selectedTestSubCategoryId === UNASSIGNED_SUBCATEGORY_ID
        ? "Unassigned test subcategory"
        : getCategoryPathLabel(selectedTestSubCategoryId, flatTestCategories);
  const contextSubCategoryLabel =
    selectedTestSubCategoryId !== "all"
      ? selectedTestSubCategoryId === UNASSIGNED_SUBCATEGORY_ID
        ? "Unassigned test subcategory"
        : getCategoryPathLabel(selectedTestSubCategoryId, flatTestCategories)
      : "All test subcategories";
  const contextLabel = `${selectedSeries?.title || selectedSeries?.name || "Select series"} / ${selectedStageLabel} / ${activeCatLabel} / ${contextSubCategoryLabel}`;

  const linkingInfo = {
    seriesName: selectedSeries?.title || selectedSeries?.name || null,
    examName: activeExamId
      ? examsForActiveCategory.find((e) => idsEqual(e.value, activeExamId))
          ?.label || activeExamId
      : null,
    stageName: activeStageId
      ? stages.find((s) => idsEqual(getEntityId(s), activeStageId))?.name ||
        null
      : null,
    categoryName: activeCatLabel || null,
  };

  const categoryCounts = useMemo(
    () => getTestCategoryTabCounts(tests, flatTestCategories),
    [tests, flatTestCategories],
  );

  // Stats further scoped by exam category / exam / stage / selected series.
  // This is what the user sees in the four top cards.
  const lookupSeries = useMemo(
    () => indexFirstByEntityId(seriesList, getSeriesId),
    [seriesList],
  );
  const filteredScopeStats = useMemo(() => {
    const scopedTests = tests.filter((test) => {
      // tab
      if (activeTestCategory === "live-tests") {
        if (
          !test.isLive &&
          !recordMatchesTestCategory(test, activeTestCategoryRefs)
        )
          return false;
      } else if (!recordMatchesTestCategory(test, activeTestCategoryRefs)) {
        return false;
      }
      // exam category (tests may carry their own copy of examCategory/categoryId)
      if (activeExamCategoryRefs.size > 0) {
        const testCat = test.category || test.examCategoryId || test.categoryId;
        if (!valueMatchesRefs([testCat], activeExamCategoryRefs)) {
          // Fallback: derive from the linked series
          const seriesId = String(getTestSeriesId(test) || "");
          const linkedSeries = lookupSeries(seriesId);
          if (
            !linkedSeries ||
            !valueMatchesRefs(
              [getSeriesExamCategoryId(linkedSeries)],
              activeExamCategoryRefs,
            )
          )
            return false;
        }
      }
      // exam
      if (activeExamRefs.size > 0) {
        const testExam = test.examId || test.exam_id;
        if (!valueMatchesRefs([testExam], activeExamRefs)) {
          const seriesId = String(getTestSeriesId(test) || "");
          const linkedSeries = lookupSeries(seriesId);
          if (
            !linkedSeries ||
            !valueMatchesRefs([getSeriesExamId(linkedSeries)], activeExamRefs)
          )
            return false;
        }
      }
      // stage
      if (
        activeStageRefs.size > 0 &&
        !valueMatchesRefs([getStageIdFromTest(test)], activeStageRefs)
      )
        return false;
      // selected series
      if (
        selectedSeries &&
        !idsEqual(getTestSeriesId(test), getSeriesId(selectedSeries))
      )
        return false;
      return true;
    });

    const scopedSeries = seriesList.filter((series) => {
      if (!(series.isActive !== false && series.is_active !== false))
        return false;
      const seriesId = String(getSeriesId(series) || "");
      const testsInSeries = testsBySeriesId.get(seriesId) || [];
      if (
        !seriesMatchesTestCategory(
          series,
          activeTestCategoryRefs,
          testsInSeries,
        )
      )
        return false;
      if (
        activeExamCategoryRefs.size > 0 &&
        !valueMatchesRefs(
          [getSeriesExamCategoryId(series)],
          activeExamCategoryRefs,
        )
      )
        return false;
      if (
        activeExamRefs.size > 0 &&
        !valueMatchesRefs([getSeriesExamId(series)], activeExamRefs)
      )
        return false;
      if (activeStageRefs.size > 0) {
        const seriesStages = coerceArray(
          series.stages || series.stageIds || series.stage_ids,
        );
        const seriesHasStage = valueMatchesRefs(seriesStages, activeStageRefs);
        const testHasStage = testsInSeries.some((test) =>
          valueMatchesRefs([getStageIdFromTest(test)], activeStageRefs),
        );
        if (!seriesHasStage && !testHasStage) return false;
      }
      if (
        selectedSeries &&
        !idsEqual(getSeriesId(series), getSeriesId(selectedSeries))
      )
        return false;
      return true;
    });

    // Test categories that are actually used in this scope
    const scopedCategoryIds = new Set();
    scopedTests.forEach((test) => {
      getTestCategoryValues(test).forEach((v) => {
        if (v) scopedCategoryIds.add(String(v));
      });
    });
    scopedSeries.forEach((series) => {
      getSeriesCategoryValues(series).forEach((v) => {
        if (v) scopedCategoryIds.add(String(v));
      });
      flatTestCategories.forEach((cat) => {
        if (categoryLinksSeries(cat, getSeriesId(series)))
          scopedCategoryIds.add(String(getEntityId(cat) || ""));
      });
    });

    return {
      totalTests: scopedTests.length,
      activeSeries: scopedSeries.length,
      testCategories: scopedCategoryIds.size,
      publishedTests: scopedTests.filter((t) => t.status === "published")
        .length,
    };
  }, [
    tests,
    seriesList,
    lookupSeries,
    testsBySeriesId,
    flatTestCategories,
    activeTestCategory,
    activeTestCategoryRefs,
    activeExamCategoryRefs,
    activeExamRefs,
    activeStageRefs,
    selectedSeries,
  ]);

  const closeForm = () => {
    setSaveIssues([]);
    setShowForm(false);
    setEditingId(null);
    setEditingRelationshipSummary(null);
    setFormData(DEFAULT_TEST_FORM);
  };

  const openCreateForm = ({ seriesId, stageId, categoryId } = {}) => {
    const type =
      activeTestCategory === "pyp"
        ? "pyp"
        : activeTestCategory === "practice"
          ? "practice"
          : activeTestCategory === "live-tests"
            ? "live-tests"
            : "mock-tests";
    const selectedCategory = categoryId ?? selectedTestSubCategoryId;
    const hasCategory =
      selectedCategory &&
      selectedCategory !== "all" &&
      selectedCategory !== UNASSIGNED_SUBCATEGORY_ID;
    let l1 = "",
      l2 = "",
      l3 = "",
      l4 = "";
    if (hasCategory) {
      const path = getCategoryPath(selectedCategory, flatTestCategories);
      const subPath = path.length > 1 ? path.slice(1) : path;
      if (subPath.length >= 1) l1 = String(getEntityId(subPath[0]) || "");
      if (subPath.length >= 2) l2 = String(getEntityId(subPath[1]) || "");
      if (subPath.length >= 3) l3 = String(getEntityId(subPath[2]) || "");
      if (subPath.length >= 4) l4 = String(getEntityId(subPath[3]) || "");
    }
    setFormData({
      ...DEFAULT_TEST_FORM,
      testSeriesId: seriesId ?? String(getSeriesId(selectedSeries) ?? ""),
      stageId: stageId ?? String(activeStageId || ""),
      type,
      status: "draft",
      isLive: activeTestCategory === "live-tests",
      testCategoryId: hasCategory ? selectedCategory : "",
      subCategoryLevel1: l1,
      subCategoryLevel2: l2,
      subCategoryLevel3: l3,
      subCategoryLevel4: l4,
    });
    setEditingId(null);
    setEditingRelationshipSummary(null);
    setShowForm(true);
  };

  useEffect(() => {
    if (loading || searchParams.get("create") !== "true") return;
    openCreateForm({
      seriesId: searchParams.get("seriesId"),
      stageId: searchParams.get("stageId"),
      categoryId: searchParams.get("categoryId"),
    });
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        next.delete("create");
        next.delete("categoryId");
        return next;
      },
      { replace: true },
    );
    // The URL flag is consumed once when the assessment data is ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, searchParams, setSearchParams]);

  const applySectionPreset = async () => {
    const testId = editingId;
    if (!testId) {
      toast.error("Save the test first, then apply an exam scheme");
      return;
    }
    const preset = SECTION_PRESETS.find((p) => p.id === selectedPresetId);
    if (!preset) return;
    try {
      setSaving(true);
      const res = await adminAPI.applySectionPreset({
        testId,
        sections: buildSectionPresetPayload(preset),
      });
      if (res.data?.success) {
        const { linked, created, skipped } = res.data.data;
        const parts = [];
        if (created.length) parts.push(`${created.length} created`);
        if (linked.length) parts.push(`${linked.length} linked`);
        if (skipped.length) parts.push(`${skipped.length} already linked`);
        toast.success(`Scheme applied: ${parts.join(", ")}`);
        await loadScopedSections(testId);
      }
    } catch (error) {
      logger.error("Preset error:", error);
      toast.error(error.response?.data?.message || "Failed to apply scheme");
    } finally {
      setSaving(false);
    }
  };

  const openEditForm = (test) => {
    setSaveIssues([]);
    const linkedSeries = seriesList.find((item) =>
      idsEqual(getSeriesId(item), getTestSeriesId(test)),
    );
    const linkedStage = stages.find((item) =>
      idsEqual(getEntityId(item), getStageIdFromTest(test)),
    );

    // Prioritize exact relational test_category_id, then leaf sub_category, then category string fallback
    const testCatId = test.test_category_id || test.testCategoryId;
    let linkedTestCategory = null;
    if (testCatId) {
      linkedTestCategory =
        flatTestCategories.find((c) =>
          idsEqual(getEntityId(c) || c.categoryId, testCatId),
        ) || null;
    }
    if (
      !testCatId &&
      !linkedTestCategory &&
      (test.sub_category || test.subCategory)
    ) {
      const subVal = test.sub_category || test.subCategory;
      linkedTestCategory =
        flatTestCategories.find((c) =>
          [c.id, c._id, c.categoryId, c.slug, c.name, c.label].some((v) =>
            idsEqual(v, subVal),
          ),
        ) || null;
    }
    if (!testCatId && !linkedTestCategory && test.category) {
      linkedTestCategory =
        flatTestCategories.find((c) =>
          [c.id, c._id, c.categoryId, c.slug, c.name, c.label].some((v) =>
            idsEqual(v, test.category),
          ),
        ) || null;
    }

    let l1 = "",
      l2 = "",
      l3 = "",
      l4 = "";
    if (linkedTestCategory) {
      const path = getCategoryPath(
        getEntityId(linkedTestCategory),
        flatTestCategories,
      );
      const subPath = path.length > 1 ? path.slice(1) : path;
      if (subPath.length >= 1) l1 = String(getEntityId(subPath[0]) || "");
      if (subPath.length >= 2) l2 = String(getEntityId(subPath[1]) || "");
      if (subPath.length >= 3) l3 = String(getEntityId(subPath[2]) || "");
      if (subPath.length >= 4) l4 = String(getEntityId(subPath[3]) || "");
    }

    const initialForm = {
      ...DEFAULT_TEST_FORM,
      title: test.title || test.name || "",
      description: test.description || "",
      slug: test.slug || "",
      testSeriesId: getTestSeriesId(test) ?? "",
      stageId: getStageIdFromTest(test) ? String(getStageIdFromTest(test)) : "",
      testCategoryId: linkedTestCategory
        ? getEntityId(linkedTestCategory) || ""
        : test.testCategoryId ||
          test.test_category_id ||
          test.subCategory ||
          test.sub_category ||
          "",
      subCategoryLevel1: l1,
      subCategoryLevel2: l2,
      subCategoryLevel3: l3,
      subCategoryLevel4: l4,
      type:
        test.type ||
        (activeTestCategory === "pyp"
          ? "pyp"
          : activeTestCategory === "practice"
            ? "practice"
            : "mock-tests"),
      status: test.status || "draft",
      duration: test.duration || test.time_limit || 60,
      totalQuestions: test.totalQuestions ?? test.total_questions ?? 0,
      totalMarks: test.totalMarks ?? test.total_marks ?? 0,
      passingMarks: test.passingMarks ?? test.passing_marks ?? 0,
      negativeMarking: test.negativeMarking ?? test.negative_marking ?? 0.5,
      expectedVersion: test.version ?? 1,
      difficulty: test.difficulty || "medium",
      hasSectionalTiming: Boolean(
        test.hasSectionalTiming ??
        test.has_sectional_timing ??
        test.sectionalTiming ??
        true,
      ),
      timingMode: test.timingPolicy?.mode || test.timing_config?.mode || "",
      navigationMode:
        test.timingPolicy?.navigationMode ||
        test.timing_config?.navigationMode ||
        "free",
      autoSubmit:
        test.timingPolicy?.autoSubmit ?? test.timing_config?.autoSubmit ?? true,
      sectionTimeShared: Boolean(
        test.timingPolicy?.sectionTimeShared ??
        test.timing_config?.sectionTimeShared,
      ),
      isPro: Boolean(test.isPro || test.is_pro),
      isComingSoon: Boolean(test.isComingSoon || test.is_coming_soon),
      isLive: Boolean(
        test.isLive ||
        test.is_live ||
        ["live", "live-test", "live-tests"].includes(
          String(
            test.type || test.testType || test.test_type || "",
          ).toLowerCase(),
        ) ||
        Number(test.testCategoryId ?? test.test_category_id) === 20,
      ),
      scheduledAt:
        test.scheduledAt ||
        test.scheduled_at ||
        test.startTime ||
        test.start_time ||
        test.liveSchedule ||
        test.live_schedule ||
        "",
      scheduledEnd:
        test.scheduledEnd ||
        test.scheduled_end ||
        test.endTime ||
        test.end_time ||
        test.availability?.scheduledEnd ||
        test.dateEnd ||
        test.date_end ||
        "",
      tags: Array.isArray(test.tags) ? test.tags.join(", ") : test.tags || "",
      stageIds: Array.isArray(test.stage_ids || test.stageIds)
        ? (test.stage_ids || test.stageIds).join(", ")
        : "",
      sectionIds: "",
      sectionsLoaded: false,
      sectionsEdited: false,
    };
    savedTestForm.current = initialForm;
    setFormData(initialForm);

    const categoryLabels = getCategoryRelationshipLabels(
      linkedTestCategory,
      flatTestCategories,
      testCatId
        ? `Saved category #${testCatId} (unavailable)`
        : test.category || "Not linked",
    );

    const resolvedSubCategoryLabel =
      categoryLabels.testSubcategory !== "Not linked"
        ? categoryLabels.testSubcategory
        : test.sub_category || test.subCategory || "Not linked";

    setEditingRelationshipSummary({
      series:
        linkedSeries?.title ||
        linkedSeries?.name ||
        linkedSeries?.slug ||
        linkedSeries?.public_id ||
        getTestSeriesId(test) ||
        "Not linked",
      stage:
        linkedStage?.name ||
        linkedStage?.title ||
        linkedStage?.slug ||
        getStageIdFromTest(test) ||
        "Not linked",
      testCategory: categoryLabels.testCategory,
      testSubcategory: resolvedSubCategoryLabel,
      sections: "Loading saved sections…",
    });
    setEditingId(getTestId(test));
    setShowForm(true);
  };

  useEffect(() => {
    if (!pendingAssignTest) return;
    openEditForm(pendingAssignTest);
    setPendingAssignTest(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingAssignTest]);

  const handleSubmit = async (data) => {
    setSaveIssues([]);
    const changes = testLinkChanges(
      editingId ? savedTestForm.current : null,
      data,
    );
    const scopeChanged = changes.series || changes.stages || changes.category;
    const original = editingId ? savedTestForm.current : null;
    const typeChanged =
      !original ||
      data.type !== original.type ||
      data.isLive !== original.isLive;
    const statusChanged = !original || data.status !== original.status;
    const slugChanged = !original || data.slug !== original.slug;
    if (!data.title?.trim()) {
      toast.error("Test title is required");
      return;
    }
    // Schema validation (blocks submit on failure; surfaces field errors).
    const testFormSchema = testSchema.omit({ totalQuestions: true });
    const schemaCheck = validateForm(testFormSchema, {
      title: data.title?.trim(),
      description: data.description,
      duration: Number(data.duration),
      totalMarks: Number(data.totalMarks) || 0,
      passingMarks: Number(data.passingMarks) || 0,
      negativeMarking: Number(data.negativeMarking) || 0,
      difficulty: data.difficulty,
      type: typeChanged ? data.type : undefined,
      status: statusChanged ? data.status : undefined,
      isPro: Boolean(data.isPro),
    });
    if (!schemaCheck.success) {
      const details = Object.entries(schemaCheck.errors).map(
        ([field, messages]) => `${field}: ${messages.join(", ")}`,
      );
      setSaveIssues(details);
      const firstErr = Object.entries(schemaCheck.errors)[0];
      toast.error(
        firstErr
          ? `${firstErr[0]}: ${firstErr[1].join(", ")}`
          : "Test data failed validation",
      );
      return;
    }
    // Explicit duration/slug/difficulty checks — never silently coerce to 60.
    const parsedDuration = Number(data.duration);
    if (!Number.isFinite(parsedDuration) || parsedDuration <= 0) {
      toast.error("Duration must be a positive number of minutes");
      return;
    }
    if (slugChanged && data.slug && !/^[a-z0-9-]+$/.test(data.slug)) {
      toast.error("Slug must be lowercase letters, numbers, and hyphens");
      return;
    }
    if (
      data.difficulty &&
      !["easy", "medium", "hard"].includes(data.difficulty)
    ) {
      toast.error("Difficulty must be easy, medium, or hard");
      return;
    }
    const targetSeriesId =
      data.testSeriesId ||
      (editingId
        ? getTestSeriesId(editingTest ?? savedTestForm.current ?? {}) || null
        : selectedSeries
          ? getSeriesId(selectedSeries)
          : null);
    if (!targetSeriesId && !editingId) {
      toast.error("Select a test series first");
      return;
    }
    const currentSeries =
      seriesList.find((s) => idsEqual(getSeriesId(s), targetSeriesId)) ||
      (idsEqual(getSeriesId(selectedSeries), targetSeriesId)
        ? selectedSeries
        : null);
    try {
      setSaving(true);
      const baseSlug = (data.title || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const targetStageId =
        data.stageId !== undefined
          ? data.stageId || null
          : editingTest
            ? getStageIdFromTest(editingTest ?? {}) || null
            : activeStageId || null;
      const stageScopeSeries =
        seriesList.find((s) => idsEqual(getSeriesId(s), targetSeriesId)) ||
        (idsEqual(getSeriesId(selectedSeries), targetSeriesId)
          ? selectedSeries
          : null);
      if (
        scopeChanged &&
        targetStageId &&
        stageScopeSeries &&
        !isStageInSeriesScope(stageScopeSeries, targetStageId, stages)
      ) {
        toast.error(
          "The selected stage does not belong to the selected test series. Pick a valid stage or choose 'No specific stage'.",
        );
        return;
      }
      const liveCatRecord = flatTestCategories.find(
        (c) => c.slug === "live-tests" || c.name === "Live Tests",
      );
      const defaultLiveId = liveCatRecord
        ? getEntityId(liveCatRecord)
        : "live-tests";

      const chosenTestCategoryId =
        data.testCategoryId !== undefined && data.testCategoryId !== ""
          ? data.testCategoryId
          : data.testCategoryId === ""
            ? data.isLive && !editingTest
              ? defaultLiveId
              : null
            : data.isLive && !editingTest
              ? defaultLiveId
              : null;
      const chosenStageIds = getTestStageIds(targetStageId, data.stageIds);
      const chosenTestCategory = getTestCategoryRecord(
        chosenTestCategoryId,
        flatTestCategories,
      );
      // Relationship id and descriptive label are derived separately: the
      // deepest selected category stays the relationship, subCategory only
      // carries the child picked below the first cascade level (never an id
      // copy), so the backend cannot mistake it for the category itself.
      const { testCategoryId: resolvedTestCategoryId, subCategory } =
        buildTestCategoryPayloadFields(
          { ...data, testCategoryId: chosenTestCategoryId },
          flatTestCategories,
        );
      if (
        scopeChanged &&
        !isTestCategoryEligible(
          chosenTestCategory,
          targetSeriesId,
          chosenStageIds,
          flatTestCategories,
        )
      ) {
        toast.error(
          "The test category is unavailable for the selected series and stages",
        );
        return;
      }

      const parsedDuration = schemaCheck.data.duration;
      const isoScheduledAt = data.isLive ? toIsoOrNull(data.scheduledAt) : null;
      const isoScheduledEnd = data.isLive
        ? toIsoOrNull(data.scheduledEnd)
        : null;
      const payload = {
        title: data.title.trim(),
        description: data.description ?? "",
        ...(slugChanged
          ? {
              slug:
                data.slug ||
                (editingId ? undefined : `${baseSlug}-${Date.now()}`),
            }
          : {}),
        ...(changes.series
          ? {
              testSeriesId: targetSeriesId,
              category:
                getSeriesExamCategoryId(currentSeries ?? {}) ||
                (!editingId ? activeExamCategoryId : "") ||
                "",
            }
          : {}),
        ...(changes.stages
          ? { stageId: targetStageId, stageIds: chosenStageIds }
          : {}),
        ...(changes.category
          ? { testCategoryId: resolvedTestCategoryId, subCategory }
          : {}),
        ...(typeChanged
          ? { type: data.isLive ? "live-tests" : data.type || "mock-tests" }
          : {}),
        ...(statusChanged
          ? { status: data.status || editingTest?.status || "draft" }
          : {}),
        duration: parsedDuration,
        passingMarks: Number(data.passingMarks) || 0,
        negativeMarking: Number(data.negativeMarking) || 0,
        difficulty: data.difficulty,
        hasSectionalTiming:
          data.timingMode === "overall" || data.timingMode === "untimed"
            ? false
            : Boolean(data.hasSectionalTiming),
        timingPolicy: {
          ...(data.timingMode ? { mode: data.timingMode } : {}),
          navigationMode: data.navigationMode || "free",
          autoSubmit: data.autoSubmit !== false,
          sectionTimeShared: Boolean(data.sectionTimeShared),
        },
        isPro: Boolean(data.isPro),
        isComingSoon: Boolean(data.isComingSoon),
        isLive: Boolean(data.isLive),
        ...sectionChangesForSave(data, editingId),

        ...(isoScheduledAt ? { scheduledAt: isoScheduledAt } : {}),
        ...(data.isLive || editingId ? { scheduledEnd: isoScheduledEnd } : {}),
        ...(editingId && (data.expectedVersion ?? editingTest?.version) != null
          ? {
              expectedVersion: Number(
                data.expectedVersion ?? editingTest?.version,
              ),
            }
          : {}),
        ...(typeof data.tags === "string"
          ? {
              tags: data.tags
                .split(",")
                .map((tag) => tag.trim())
                .filter(Boolean),
            }
          : {}),
      };

      // Only include examId if it has a valid value
      const examId =
        getSeriesExamId(currentSeries ?? {}) ||
        (!editingId ? activeExamId : null);
      if (changes.series && examId) payload.examId = String(examId);

      // Remove undefined and null values for optional ID and string fields to avoid validation errors
      // Preserve explicit null on edit for clearable relational fields (testCategoryId, subCategory, stageId, scheduledEnd)
      Object.keys(payload).forEach((key) => {
        if (
          payload[key] === null &&
          (key === "scheduledEnd" ||
            (editingId &&
              (key === "testCategoryId" ||
                key === "subCategory" ||
                key === "stageId")))
        ) {
          return;
        }
        if (
          (key === "slug" ||
            key.endsWith("Id") ||
            key.endsWith("_id") ||
            key === "category" ||
            key === "type" ||
            key === "difficulty") &&
          (payload[key] === undefined ||
            payload[key] === null ||
            payload[key] === "")
        ) {
          delete payload[key];
        }
      });

      if (editingId) {
        const result = await adminAPI.updateTest(editingId, payload);
        const updated = result.data?.data;
        if (updated)
          setTests((prev) =>
            prev.map((row) =>
              idsEqual(getTestId(row), editingId)
                ? { ...row, ...normalizeTest(updated) }
                : row,
            ),
          );
        toast.success(
          data.isLive && (updated?.status ?? data.status) === "draft"
            ? "Live test draft saved. Add questions and publish to make it visible."
            : "Test updated successfully",
        );
      } else {
        const result = await adminAPI.createTest(payload);
        toast.success(
          data.isLive &&
            (result.data?.data?.status ?? data.status ?? "draft") === "draft"
            ? "Live test draft saved. Add questions and publish to make it visible."
            : "Test created successfully",
        );
      }
      closeForm();
      void fetchData().catch(() =>
        toast.error("Test saved. Refresh to see the latest list."),
      );
    } catch (error) {
      logger.error("Failed to save test:", error);
      setSaveIssues(
        editorErrorMessages(
          error,
          "Could not save the test. Your edits are still here.",
        ),
      );
      if (
        error.response?.status === 409 ||
        error.response?.data?.code === "VERSION_CONFLICT"
      ) {
        toast.error(
          error.response?.data?.message ||
            "Version conflict: this test was updated elsewhere. Refreshing latest data...",
        );
        await fetchData();
      } else {
        toast.error(error.response?.data?.message || "Failed to save test");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleBulkUpload = async (file, options = {}) => {
    if (!selectedSeries) throw new Error("Select a test series first");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("testSeriesId", String(getSeriesId(selectedSeries)));
    fd.append(
      "category",
      String(
        getSeriesExamCategoryId(selectedSeries) || activeExamCategoryId || "",
      ),
    );

    const examId = getSeriesExamId(selectedSeries) || activeExamId;
    if (examId) fd.append("examId", String(examId));

    if (activeStageId) fd.append("stageId", String(activeStageId));

    if (options.validateOnly) {
      fd.append("validateOnly", "true");
    }

    const response = await adminAPI.bulkUploadTests(fd);

    if (options.validateOnly) {
      return response.data;
    }

    const count = response.data?.data?.length || response.data?.count || 0;
    const skipped = response.data?.skipped || 0;

    if (skipped > 0) {
      toast.success(
        `${count} tests uploaded, ${skipped} skipped (duplicates/invalid)`,
      );
    } else {
      toast.success(
        response.data?.message || `${count} tests uploaded successfully`,
      );
    }

    await fetchData();
  };

  const validateBulkUpload = async (file) => {
    if (!selectedSeries) throw new Error("Select a test series first");

    const existingTitles = new Set(
      tests.map((t) => t.title?.toLowerCase().trim()).filter(Boolean),
    );
    const duplicateErrors = [];

    const fd = new FormData();
    fd.append("file", file);
    fd.append("testSeriesId", String(getSeriesId(selectedSeries)));
    fd.append(
      "category",
      String(
        getSeriesExamCategoryId(selectedSeries) || activeExamCategoryId || "",
      ),
    );
    const vExamId = getSeriesExamId(selectedSeries) || activeExamId;
    if (vExamId) fd.append("examId", String(vExamId));
    if (activeStageId) fd.append("stageId", String(activeStageId));
    fd.append("validateOnly", "true");

    try {
      const response = await adminAPI.bulkUploadTests(fd);
      const validationResult = response.data;

      if (validationResult?.validation) {
        const rows = validationResult.validation;
        rows.forEach((row, idx) => {
          if (
            existingTitles.has(
              String(row.title || "")
                .toLowerCase()
                .trim(),
            )
          ) {
            duplicateErrors.push({
              row: idx + 1,
              title: row.title,
              reason: "Duplicate test title",
            });
          }
          if (!row.title || String(row.title).trim().length < 2) {
            duplicateErrors.push({
              row: idx + 1,
              title: row.title || "Unknown",
              reason: "Missing/invalid title",
            });
          }
        });
      }

      return {
        isValid: duplicateErrors.length === 0,
        errors: duplicateErrors,
        totalRows: validationResult?.totalRows || 0,
        validRows: validationResult?.validRows || 0,
      };
    } catch (error) {
      return {
        isValid: false,
        errors: [{ row: 0, title: "", reason: error.message }],
        totalRows: 0,
        validRows: 0,
      };
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || deleteActionRef.current) return;
    deleteActionRef.current = true;
    setDeletingTest(true);
    try {
      await adminAPI.deleteTest(deleteTarget.id);
      setTests((prev) =>
        prev.filter((test) => !idsEqual(getTestId(test), deleteTarget.id)),
      );
      toast.success("Test deleted successfully");
      setDeleteTarget(null);
    } catch (error) {
      logger.error("Failed to delete test:", error);
      toast.error("Failed to delete test");
    } finally {
      deleteActionRef.current = false;
      setDeletingTest(false);
    }
  };

  const handleVersionConflict = async (error, fallbackMsg) => {
    const body = editorErrorBody(error);
    if (
      error.response?.status === 409 ||
      error.code === "HTTP_409" ||
      body?.code === "VERSION_CONFLICT"
    ) {
      toast.error(
        body?.message ||
          "Version conflict: test was modified elsewhere. Refreshing...",
      );
      await fetchData();
      return true;
    }
    toast.error(body?.message || fallbackMsg);
    return false;
  };

  const handlePublish = async (test) => {
    const testId = getTestId(test);
    // The server checks the stored question source. List counters may be stale,
    // particularly for tests saved as a JSON file.
    setPublicationIssue(null);
    try {
      setActionBusyId(testId);
      const response = await adminAPI.publishTest(testId, {
        ...(test.version != null ? { expectedVersion: test.version } : {}),
      });
      let updatedRow = response.data?.data;
      if (
        response.data?.success !== true ||
        updatedRow?.status !== "published"
      ) {
        // Do not claim success from an ambiguous acknowledgement.
        const confirmation = await adminAPI.get(
          `/admin/tests/${encodeURIComponent(String(testId))}`,
        );
        updatedRow = confirmation.data?.data;
        if (updatedRow?.status !== "published") {
          const error = new Error("Publication not confirmed");
          error.details = response.data;
          throw error;
        }
      }
      setTests((prev) =>
        prev.map((t) =>
          idsEqual(getTestId(t), testId)
            ? {
                ...t,
                ...(updatedRow ? normalizeTest(updatedRow) : {}),
                status: "published",
                isActive: true,
                total_questions:
                  updatedRow?.total_questions ?? t.total_questions,
                total_marks: updatedRow?.total_marks ?? t.total_marks,
                version: updatedRow?.version ?? Number(t.version ?? 1) + 1,
              }
            : t,
        ),
      );
      toast.success(
        updatedRow?.isComingSoon || updatedRow?.is_coming_soon
          ? "Coming Soon announcement published. Paper details remain hidden."
          : "Test published successfully",
      );
    } catch (error) {
      logger.error("Failed to publish test:", error);
      setPublicationIssue({
        title: test.title || "Test",
        messages: editorErrorMessages(
          error,
          "Could not confirm publication. Refresh the test and try again.",
        ),
      });
      const backendErrors = editorErrorBody(error)?.errors;
      if (Array.isArray(backendErrors) && backendErrors.length > 0) {
        editorErrorMessages(error, "Publication failed").forEach((message) =>
          toast.error(message),
        );
      } else {
        await handleVersionConflict(error, "Failed to publish test");
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleUnpublish = async (test) => {
    const testId = getTestId(test);
    try {
      setActionBusyId(testId);
      const response = await adminAPI.unpublishTest(testId, {
        ...(test.version != null ? { expectedVersion: test.version } : {}),
      });
      const updatedRow = response.data?.data;
      setTests((prev) =>
        prev.map((t) =>
          idsEqual(getTestId(t), testId)
            ? {
                ...t,
                ...(updatedRow ? normalizeTest(updatedRow) : {}),
                status: "draft",
                isActive: updatedRow?.isActive ?? updatedRow?.is_active ?? true,
                is_active:
                  updatedRow?.is_active ?? updatedRow?.isActive ?? true,
                isLive:
                  updatedRow?.isLive ??
                  updatedRow?.is_live ??
                  t.isLive ??
                  t.is_live ??
                  false,
                is_live:
                  updatedRow?.is_live ??
                  updatedRow?.isLive ??
                  t.is_live ??
                  t.isLive ??
                  false,
                version: updatedRow?.version ?? Number(t.version ?? 1) + 1,
              }
            : t,
        ),
      );
      toast.success("Test unpublished (reverted to draft)");
    } catch (error) {
      logger.error("Failed to unpublish test:", error);
      await handleVersionConflict(error, "Failed to unpublish test");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleLifecycleTransition = async (test, targetStatus) => {
    const testId = getTestId(test);
    if (!targetStatus || targetStatus === test.status) return;
    const payload = {
      status: targetStatus,
      ...(test.version != null ? { expectedVersion: test.version } : {}),
    };
    if (targetStatus === "scheduled") {
      const sched =
        test.scheduledAt ||
        test.scheduled_at ||
        new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      payload.scheduledAt = sched;
    }
    try {
      setActionBusyId(testId);
      const response = await adminAPI.updateTestLifecycle(testId, payload);
      const updatedRow = response.data?.data;
      setTests((prev) =>
        prev.map((t) =>
          idsEqual(getTestId(t), testId)
            ? {
                ...t,
                ...(updatedRow ? normalizeTest(updatedRow) : {}),
                status: response.data?.status || targetStatus,
                isActive: targetStatus !== "archived",
                version:
                  response.data?.version ?? updatedRow?.version ?? t.version,
              }
            : t,
        ),
      );
      toast.success(`Test moved to ${targetStatus.replace("_", " ")}`);
    } catch (error) {
      logger.error("Lifecycle transition failed:", error);
      const errs = error.response?.data?.errors;
      if (Array.isArray(errs) && errs.length > 0) {
        toast.error(errs[0]);
      } else {
        await handleVersionConflict(
          error,
          `Failed to move test to ${targetStatus}`,
        );
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleArchive = async (test) => {
    const testId = getTestId(test);
    try {
      setActionBusyId(testId);
      const response = await adminAPI.archiveTest(testId, {
        ...(test.version != null ? { expectedVersion: test.version } : {}),
      });
      const updatedRow = response.data?.data;
      setTests((prev) =>
        prev.map((t) =>
          idsEqual(getTestId(t), testId)
            ? {
                ...t,
                ...(updatedRow ? normalizeTest(updatedRow) : {}),
                status: "archived",
                isActive: false,
                version: updatedRow?.version ?? t.version,
              }
            : t,
        ),
      );
      toast.success("Test archived");
    } catch (error) {
      logger.error("Archive test failed:", error);
      await handleVersionConflict(error, "Failed to archive test");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDuplicate = async (test) => {
    const testId = getTestId(test);
    try {
      setActionBusyId(testId);
      await adminAPI.duplicateTest(testId, {});
      toast.success("Test duplicated");
      await fetchData();
    } catch (error) {
      logger.error("Duplicate test failed:", error);
      toast.error(error.response?.data?.message || "Failed to duplicate test");
    } finally {
      setActionBusyId(null);
    }
  };

  const handleOpenShufflePreview = async (test) => {
    const seed = String(test.shuffleSeed ?? test.shuffle_seed ?? 42);
    setShufflePreview({
      open: true,
      test,
      seed,
      loading: true,
      data: null,
    });
    try {
      const res = await adminAPI.shufflePreviewTest(getTestId(test), { seed });
      setShufflePreview((prev) => ({
        ...prev,
        loading: false,
        data: res.data || null,
      }));
    } catch (error) {
      logger.error("Shuffle preview failed:", error);
      toast.error(
        error.response?.data?.message || "Failed to generate shuffle preview",
      );
      setShufflePreview((prev) => ({ ...prev, loading: false }));
    }
  };

  const handleRunShufflePreview = async () => {
    if (!shufflePreview.test) return;
    setShufflePreview((prev) => ({ ...prev, loading: true }));
    try {
      const res = await adminAPI.shufflePreviewTest(
        getTestId(shufflePreview.test),
        { seed: shufflePreview.seed },
      );
      setShufflePreview((prev) => ({
        ...prev,
        loading: false,
        data: res.data || null,
      }));
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Failed to generate shuffle preview",
      );
      setShufflePreview((prev) => ({ ...prev, loading: false }));
    }
  };

  const handleStartQuickEdit = (test) => {
    const testId = getTestId(test);
    if (inlineEditId === testId) {
      setInlineEditId(null);
    } else {
      setInlineEditId(testId);
      setInlineForm({
        title: test.title || test.name || "",
        accessType:
          test.isPro !== false && test.is_pro !== false ? "Pro" : "Free",
        difficulty: test.difficulty || "medium",
        duration:
          Math.round(
            (test.duration || test.time_limit || 3600) /
              (Number(test.duration) > 180 ? 60 : 1),
          ) || 60,
      });
    }
  };

  const handleQuickEditSave = async (testId) => {
    try {
      const existingTest = tests.find((t) => idsEqual(getTestId(t), testId));
      const payload = {
        title: inlineForm.title,
        isPro: inlineForm.accessType === "Pro",
        difficulty: inlineForm.difficulty,
        duration: Number(inlineForm.duration) || 60,
        ...(existingTest?.status ? { status: existingTest.status } : {}),
        ...(existingTest?.version != null
          ? { expectedVersion: existingTest.version }
          : {}),
      };
      const res = await adminAPI.updateTest(testId, payload);
      const updatedRow = res.data?.data;
      setTests((prev) =>
        prev.map((t) =>
          idsEqual(getTestId(t), testId)
            ? {
                ...t,
                ...payload,
                ...(updatedRow ? normalizeTest(updatedRow) : {}),
                is_pro: payload.isPro,
                name: payload.title,
                version: updatedRow?.version ?? Number(t.version ?? 1) + 1,
              }
            : t,
        ),
      );
      toast.success("Test updated successfully");
      setInlineEditId(null);
    } catch (error) {
      logger.error("Failed to quick edit test:", error);
      await handleVersionConflict(
        error,
        error.message || "Failed to update test",
      );
    }
  };

  const handleExport = async () => {
    try {
      const response = await adminAPI.apiClient.get("/admin/tests/export", {
        responseType: "blob",
      });
      const blob = new Blob([response.data], { type: "text/csv" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `tests_export_${Date.now()}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      toast.success("Tests exported successfully");
    } catch (error) {
      logger.error("Export failed:", error);
      toast.error("Failed to export tests");
    }
  };

  const toggleSelectMode = () => {
    setIsSelectMode((prev) => {
      const next = !prev;
      if (!next) setSelectedTestIds([]);
      return next;
    });
    setShowSelectDropdown(false);
  };

  const toggleSelectTest = (testId) => {
    const idStr = String(testId);
    setSelectedTestIds((prev) => {
      const exists = prev.some((id) => String(id) === idStr);
      if (exists) {
        return prev.filter((id) => String(id) !== idStr);
      } else {
        return [...prev, testId];
      }
    });
  };

  const handleSelectAll = () => {
    const allIds = workspaceTests.map((t) => getTestId(t));
    if (selectedTestIds.length === allIds.length && allIds.length > 0) {
      setSelectedTestIds([]);
    } else {
      setSelectedTestIds(allIds);
      setIsSelectMode(true);
    }
    setShowSelectDropdown(false);
  };

  const handleSelectPublished = () => {
    const publishedIds = workspaceTests
      .filter((t) => t.status === "published" || t.status === "active")
      .map((t) => getTestId(t));
    setSelectedTestIds(publishedIds);
    setIsSelectMode(true);
    setShowSelectDropdown(false);
  };

  const handleSelectDrafts = () => {
    const draftIds = workspaceTests
      .filter((t) => t.status !== "published" && t.status !== "active")
      .map((t) => getTestId(t));
    setSelectedTestIds(draftIds);
    setIsSelectMode(true);
    setShowSelectDropdown(false);
  };

  const handleDeselectAll = () => {
    setSelectedTestIds([]);
    setShowSelectDropdown(false);
  };

  const handleBulkStatusSelected = async (status) => {
    if (bulkProcessing || deleteActionRef.current) return;
    if (!selectedTestIds.length) {
      toast.error("No tests selected");
      return;
    }
    // Freeze the selected IDs before the request. The server increments each
    // current revision; the list's prior version may already be stale.
    const ids = [...selectedTestIds];
    const publishing = status === "published";
    deleteActionRef.current = true;
    setBulkProcessing(true);
    setPublicationIssue(null);
    try {
      const response = await adminAPI.bulkStatusTests(ids, status);
      const body = response.data;
      if (!body?.success)
        throw new Error(body?.message || "Status update was not confirmed");
      const confirmed = body.updated;
      // The bulk endpoint returns a count, not updated rows. Read back just
      // the test list (catalogue, stages and categories did not change).
      try {
        const refresh = await adminAPI.apiClient.get("/admin/tests");
        if (!Array.isArray(refresh.data?.data))
          throw new Error("Missing test list");
        setTests(refresh.data.data.map(normalizeTest));
      } catch (error) {
        const message =
          "The server accepted the status update, but the list could not refresh. Refresh before editing or publishing again.";
        setPublicationIssue({ title: "Bulk status", messages: [message] });
        toast.error(message);
        setSelectedTestIds([]);
        return;
      }
      setSelectedTestIds([]);
      if (confirmed !== ids.length) {
        toast.error(
          `Server confirmed ${confirmed ?? "an unknown number of"} of ${ids.length} updates. Review the refreshed list.`,
        );
        return;
      }
      toast.success(
        `${publishing ? "Published" : "Unpublished"} ${confirmed} test(s)`,
      );
    } catch (error) {
      logger.error("Bulk status error:", error);
      const data = error.details ?? error.response?.data;
      const first = data?.errors?.[0];
      const reason = first?.errors?.[0]?.message;
      const message = reason
        ? `Test #${first.testId}: ${reason} (${data.errors.length} affected)`
        : data?.message || error.message || "Failed to update selected tests";
      setPublicationIssue({ title: "Bulk status", messages: [message] });
      toast.error(message);
    } finally {
      deleteActionRef.current = false;
      setBulkProcessing(false);
    }
  };
  const handleBulkPublishSelected = () => handleBulkStatusSelected("published");
  const handleBulkUnpublishSelected = () => handleBulkStatusSelected("draft");

  const handleBulkDeleteConfirm = async () => {
    if (
      selectedTestIds.length === 0 ||
      bulkProcessing ||
      deleteActionRef.current
    )
      return;
    deleteActionRef.current = true;
    try {
      setBulkProcessing(true);
      await adminAPI.bulkDeleteTests(selectedTestIds);
      setTests((prev) =>
        prev.filter(
          (t) => !selectedTestIds.some((id) => idsEqual(id, getTestId(t))),
        ),
      );
      toast.success(`Deleted ${selectedTestIds.length} test(s) successfully`);
      setSelectedTestIds([]);
      setShowBulkDeleteConfirm(false);
    } catch (error) {
      logger.error("Bulk delete error:", error);
      toast.error(
        error.response?.data?.message || "Failed to delete selected tests",
      );
    } finally {
      deleteActionRef.current = false;
      setBulkProcessing(false);
    }
  };

  const isLoading = loading || examFiltersLoading;
  const hasErrors = Object.keys(errors).length > 0;
  const hasNoTests = tests.length === 0 && !hasErrors && !isLoading;

  if (isLoading && tests.length === 0) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading tests and resources"
        className="p-3 space-y-3.5 sm:space-y-4 pb-24 sm:pb-8"
      >
        <span className="sr-only">Loading tests and resources...</span>

        {/* Category Tabs Bar Skeleton */}
        <div
          aria-hidden="true"
          className="p-1.5 rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-xs flex items-center gap-1.5 overflow-hidden"
        >
          {[0, 1, 2, 3, 4].map((tabIdx) => (
            <div
              key={tabIdx}
              className="skeleton-enhanced h-9 flex-1 min-w-[100px] rounded-xl"
            />
          ))}
        </div>

        {/* 4 Stats Cards Skeleton */}
        <div
          aria-hidden="true"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5"
        >
          {[0, 1, 2, 3].map((statIdx) => (
            <div
              key={statIdx}
              className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200/80 dark:border-gray-800 p-3 flex items-center gap-3"
            >
              <div className="skeleton-enhanced w-9 h-9 rounded-xl shrink-0" />
              <div className="flex-1 space-y-1.5">
                <div className="skeleton-enhanced h-5 w-14 rounded" />
                <div className="skeleton-enhanced h-3 w-24 rounded" />
              </div>
            </div>
          ))}
        </div>

        {/* Exam Hierarchy Filters Skeleton */}
        <div
          aria-hidden="true"
          className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200/80 dark:border-gray-800 p-3.5 space-y-3"
        >
          <div className="skeleton-enhanced h-4 w-44 rounded" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="skeleton-enhanced h-10 rounded-xl" />
            <div className="skeleton-enhanced h-10 rounded-xl" />
            <div className="skeleton-enhanced h-10 rounded-xl" />
          </div>
        </div>

        {/* Series Section Header */}
        <div
          aria-hidden="true"
          className="flex items-center justify-between gap-2.5"
        >
          <div className="space-y-1.5">
            <div className="skeleton-enhanced h-5 w-28 rounded" />
            <div className="skeleton-enhanced h-3.5 w-48 rounded" />
          </div>
          <div className="skeleton-enhanced h-8 w-24 rounded-xl" />
        </div>

        {/* Series Cards Skeleton */}
        <div aria-hidden="true" className="flex flex-col gap-2.5">
          {[0, 1, 2, 3].map((cardIdx) => (
            <div
              key={cardIdx}
              className="p-4 rounded-2xl border border-gray-200/90 dark:border-gray-800 bg-white dark:bg-gray-900 space-y-3"
            >
              <div className="flex items-start gap-3">
                <div className="skeleton-enhanced w-11 h-11 rounded-2xl shrink-0" />
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center gap-1.5">
                    <div className="skeleton-enhanced h-4 w-20 rounded-full" />
                    <div className="skeleton-enhanced h-4 w-24 rounded-full" />
                    <div className="skeleton-enhanced h-4 w-14 rounded-full" />
                  </div>
                  <div className="skeleton-enhanced h-5 w-3/5 rounded" />
                  <div className="skeleton-enhanced h-3.5 w-4/5 rounded" />
                </div>
              </div>
              <div className="pt-3 border-t border-gray-100 dark:border-gray-800/90 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="skeleton-enhanced h-3.5 w-16 rounded" />
                  <div className="skeleton-enhanced h-3.5 w-16 rounded" />
                  <div className="skeleton-enhanced h-3.5 w-20 rounded" />
                </div>
                <div className="skeleton-enhanced h-4 w-16 rounded" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (hasErrors && !isLoading && tests.length === 0) {
    return (
      <div className="p-6">
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-6">
          <p className="text-red-800 dark:text-red-200 font-medium">
            Failed to load tests
          </p>
          <ul className="mt-2 text-sm text-red-600 dark:text-red-400">
            {Object.entries(errors).map(([key, value]) => (
              <li key={key}>
                • {key}: {value}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => fetchData()}
            className="mt-4 px-4 py-2 bg-red-600 text-white rounded-lg text-sm font-semibold hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 space-y-3.5 sm:space-y-4 pb-24 sm:pb-8">
      {publicationIssue && (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100"
        >
          <div className="flex items-start justify-between gap-3">
            <strong>Publication not confirmed: {publicationIssue.title}</strong>
            <button
              type="button"
              className="shrink-0 underline"
              onClick={() => setPublicationIssue(null)}
            >
              Dismiss
            </button>
          </div>
          <ul className="mt-1 list-disc pl-5">
            {publicationIssue.messages.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      )}
      {/* Category Tabs Bar */}
      <div className="p-1 rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-xs flex items-center overflow-x-auto scrollbar-none gap-1 sm:gap-1.5">
        {TEST_CATEGORY_TABS.map((tab) => {
          const isActive = activeTestCategory === tab.id;
          const Icon = tab.icon;
          const count = categoryCounts[tab.id];
          return (
            <button
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={`flex-1 py-2 sm:py-2.5 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap transition-all flex items-center justify-center gap-1.5 sm:gap-2 cursor-pointer shrink-0 tap-feedback ${
                isActive
                  ? "bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/60 font-bold shadow-xs"
                  : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800/50"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {typeof count === "number" && count > 0 && (
                <span
                  className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${
                    isActive
                      ? "bg-indigo-100 dark:bg-indigo-800/60 text-indigo-700 dark:text-indigo-300"
                      : "bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400"
                  }`}
                >
                  {count > 999 ? `${(count / 1000).toFixed(1)}k` : count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
        <StatCard
          icon={CheckSquare}
          value={filteredScopeStats.totalTests}
          title={`Total ${activeCatLabel}`}
          tone="indigo"
          compact
        />

        <StatCard
          icon={Layers}
          value={filteredScopeStats.activeSeries}
          title="Active Test Series"
          tone="green"
          compact
        />

        <StatCard
          icon={FileText}
          value={filteredScopeStats.testCategories}
          title="Test Categories"
          tone="amber"
          compact
        />

        <StatCard
          icon={Shield}
          value={filteredScopeStats.publishedTests}
          title="Published Tests"
          tone="blue"
          compact
        />
      </div>

      <ExamHierarchyFilters
        examCategories={examCategories}
        activeExamCategoryId={activeExamCategoryId}
        onSelectExamCategory={(categoryValue) => {
          setActiveExamCategoryId(categoryValue);
          setActiveExamId("");
          setActiveStageId("");
        }}
        examsForActiveCategory={examsForActiveCategory}
        activeExamId={activeExamId}
        onSelectExam={(examValue) => {
          setActiveExamId(examValue);
          setActiveStageId("");
        }}
        stagesForActiveExam={stagesForActiveExam}
        activeStageId={activeStageId}
        onSelectStage={setActiveStageId}
        examFiltersLoading={false}
        selectedExamCategoryLabel={selectedExamCategoryLabel}
        selectedExamLabel={selectedExamLabel}
        selectedStageLabel={selectedStageLabel}
        selectedSeries={selectedSeries}
        activeCatLabel={activeCatLabel}
        selectedTestSubCategoryId={selectedTestSubCategoryId}
        selectedTestSubCategoryRecord={{ name: selectedTestSubCategoryLabel }}
      />

      {hasNoTests && (
        <div className="p-4 sm:p-6">
          <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-2xl p-4 sm:p-6 text-center">
            <p className="text-xs sm:text-sm font-bold text-amber-800 dark:text-amber-200">
              No tests found. Select a test series above, then use “Create
              Test”, “Bulk Create”, or “Import JSON or TRST” to add your first
              test.
            </p>
          </div>
        </div>
      )}

      <div className="mb-3 flex items-center justify-between gap-2.5 flex-wrap">
        <div>
          <h2 className="text-base sm:text-lg font-black text-gray-900 dark:text-white">
            Test Series
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 font-medium">
            {filteredSeriesList.length} series match current filters.
          </p>
        </div>
        <button
          type="button"
          onClick={handleExport}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-800 shadow-xs tap-feedback"
        >
          <FileText className="w-3.5 h-3.5" /> Export
        </button>
      </div>

      <div className="flex flex-col gap-2.5">
        {!activeExamCategoryId || !activeExamId ? (
          <EmptyState
            icon={Layers}
            title="Select Exam Category & Exam"
            description="Choose an exam category and exam from the filters above to view test series."
          />
        ) : filteredSeriesList.length === 0 ? (
          <EmptyState
            icon={FolderOpen}
            title="No Test Series Found"
            description={
              activeStageId
                ? "No test series are linked to this stage. Try selecting 'All Stages', or link a series in the Test Series Manager."
                : "No test series match the current filters. Create or link a test series to this exam category."
            }
          />
        ) : (
          seriesPagination.rows.map((series) => {
            const seriesId = getSeriesId(series);
            const seriesStats = seriesLinkedTestsStatsMap.get(
              String(seriesId || ""),
            ) || { count: 0, totalQuestions: 0 };
            const totalQuestions = seriesStats.totalQuestions;
            const seriesTitle =
              series.title || series.name || "Untitled Series";
            const isInactive =
              series.isActive === false || series.is_active === false;

            return (
              <div
                key={seriesId}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedSeries(series)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    setSelectedSeries(series);
                  }
                }}
                className="relative overflow-hidden group p-4 rounded-2xl border border-gray-200/90 dark:border-gray-800 hover:border-indigo-400 dark:hover:border-indigo-500/60 shadow-xs hover:shadow-md transition-all cursor-pointer bg-white dark:bg-gray-900"
              >
                <div className="flex items-start gap-3">
                  <div className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border border-indigo-100 dark:border-indigo-500/30">
                    <Folder className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 dark:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300">
                        {activeCatLabel}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-500/20 text-blue-700 dark:text-blue-300">
                        {selectedExamLabel}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          isInactive
                            ? "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400"
                            : "bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                        }`}
                      >
                        {isInactive ? "Inactive" : "Active"}
                      </span>
                    </div>
                    <h3
                      className="text-sm sm:text-base font-extrabold mt-1 text-gray-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors leading-snug truncate"
                      title={seriesTitle}
                    >
                      {seriesTitle}
                    </h3>
                    <p
                      className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2 leading-relaxed"
                      title={series.description || "No description available"}
                    >
                      {series.description || "No description available"}
                    </p>
                  </div>
                </div>

                <div className="mt-3.5 pt-3 border-t border-gray-100 dark:border-gray-800/90 flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
                  <div className="flex items-center gap-3 font-semibold">
                    <span className="flex items-center gap-1 text-gray-800 dark:text-gray-200">
                      <FileText className="w-3.5 h-3.5 text-gray-400" />
                      {seriesStats.count} Tests
                    </span>
                    <span className="flex items-center gap-1 text-gray-800 dark:text-gray-200">
                      <CheckSquare className="w-3.5 h-3.5 text-gray-400" />
                      {totalQuestions.toLocaleString()} Qs
                    </span>
                    <span className="flex items-center gap-1 text-gray-600 dark:text-gray-400">
                      <Clock className="w-3.5 h-3.5 text-gray-400" />
                      {selectedStageLabel}
                    </span>
                  </div>
                  <span className="text-indigo-600 dark:text-indigo-400 font-bold text-xs flex items-center gap-0.5 group-hover:translate-x-0.5 transition-transform">
                    Manage →
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {filteredSeriesList.length > Math.min(20, seriesPagination.limit) && (
        <Pagination
          page={seriesPagination.page}
          limit={seriesPagination.limit}
          total={seriesPagination.total}
          onPageChange={seriesPagination.onPageChange}
          onLimitChange={seriesPagination.onLimitChange}
          className="mt-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900"
        />
      )}

      {selectedSeries &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            label="Test Series workspace"
            onDismiss={() => {
              setSelectedSeries(null);
              setSelectedTestSubCategoryId("all");
              closeForm();
            }}
            className="fixed inset-0 z-[9999] flex items-center justify-center p-2 sm:p-4 animate-fade-in"
          >
            {/* Backdrop Overlay */}
            <div
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs cursor-pointer"
              onClick={() => {
                setSelectedSeries(null);
                setSelectedTestSubCategoryId("all");
                closeForm();
              }}
            />

            {/* REDESIGNED MODAL SHEET */}
            <div className="relative z-10 bg-white dark:bg-gray-900 w-full max-w-5xl h-[88vh] sm:h-auto sm:max-h-[90vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden border border-gray-200/90 dark:border-gray-800">
              {/* Top Drag Handle for mobile */}
              <div className="w-full pt-2.5 pb-1 flex justify-center shrink-0 sm:hidden">
                <div className="w-10 h-1 rounded-full bg-gray-300 dark:bg-gray-700" />
              </div>

              {/* 1. STICKY MODAL HEADER + COMPACT SCROLLABLE BREADCRUMBS */}
              <div className="px-4 sm:px-6 pt-2 pb-3.5 border-b border-gray-100 dark:border-gray-800 shrink-0">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-base sm:text-xl font-bold text-gray-900 dark:text-white tracking-tight truncate">
                      {selectedSeries.title ||
                        selectedSeries.name ||
                        "Test Series"}
                    </h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      Manage subcategory hierarchy & linked test papers
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSeries(null);
                      setSelectedTestSubCategoryId("all");
                      closeForm();
                    }}
                    aria-label="Close modal"
                    className="p-2 rounded-xl border transition shrink-0 cursor-pointer bg-gray-50 dark:bg-gray-800 border-gray-200/80 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Single-Line Scrollable Breadcrumb Trail */}
                <div className="mt-3 flex items-center gap-1.5 overflow-x-auto scrollbar-none py-0.5">
                  {[
                    selectedExamCategoryLabel,
                    selectedExamLabel,
                    selectedStageLabel,
                    activeCatLabel,
                  ].map((label, index, arr) => (
                    <span
                      key={`${label}-${index}`}
                      className="inline-flex items-center gap-1.5 shrink-0"
                    >
                      <span
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap border ${
                          index === arr.length - 1
                            ? "bg-indigo-50 dark:bg-indigo-900/40 border-indigo-200/80 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 font-bold"
                            : "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"
                        }`}
                      >
                        {label}
                      </span>
                      {index < arr.length - 1 && (
                        <ChevronRight className="w-3.5 h-3.5 text-gray-400 dark:text-gray-600 shrink-0" />
                      )}
                    </span>
                  ))}
                </div>
              </div>

              {/* 2. UNIFIED TEST SUBCATEGORY SELECTOR */}
              <div className="border-b border-gray-100 dark:border-gray-800 p-3 sm:p-4 space-y-2.5 bg-gray-50/50 dark:bg-gray-900/40 shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    <span className="text-[11px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                      Test Subcategory
                    </span>
                  </div>

                  {/* Segmented Grid / Scroll Toggle: shown only on mobile */}
                  <div className="flex items-center p-0.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 text-[11px] font-semibold sm:hidden">
                    <button
                      type="button"
                      onClick={() => setSubcatCompactView(false)}
                      className={`px-2 py-0.5 rounded-lg transition cursor-pointer ${
                        !subcatCompactView
                          ? "bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-xs font-bold"
                          : "text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                      }`}
                    >
                      Grid
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubcatCompactView(true)}
                      className={`px-2 py-0.5 rounded-lg transition cursor-pointer ${
                        subcatCompactView
                          ? "bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-300 shadow-xs font-bold"
                          : "text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                      }`}
                    >
                      Scroll
                    </button>
                  </div>
                </div>

                {activeStageId ? (
                  <div className="space-y-2">
                    {/* Level 1 Subcategories: on mobile grid/scroll; on PC always one row */}
                    <div
                      className={
                        subcatCompactView
                          ? "flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none pb-1 flex-nowrap"
                          : "grid grid-cols-2 sm:flex sm:items-center sm:flex-nowrap sm:overflow-x-auto sm:scrollbar-none gap-1.5 sm:gap-2"
                      }
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSubCategoryLevel1("");
                          setSubCategoryLevel2("");
                          setSubCategoryLevel3("");
                          setSubCategoryLevel4("");
                          setSelectedTestSubCategoryId("all");
                        }}
                        className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-all flex items-center justify-center gap-1.5 ${
                          !subCategoryLevel1
                            ? "bg-gray-900 dark:bg-white text-white dark:text-gray-900 border-gray-900 dark:border-white font-bold shadow-xs"
                            : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-750"
                        }`}
                      >
                        <span>All</span>
                        <span className="opacity-75">
                          ({seriesTests.length})
                        </span>
                      </button>
                      {subCategoryOptionsLevel1.map((cat) => {
                        const catId = getEntityId(cat) || "";
                        const isSelected = subCategoryLevel1 === catId;
                        const count = getCategoryTestCount(catId);
                        return (
                          <button
                            key={catId}
                            type="button"
                            onClick={() => {
                              const newVal = isSelected ? "" : catId;
                              setSubCategoryLevel1(newVal);
                              setSubCategoryLevel2("");
                              setSubCategoryLevel3("");
                              setSubCategoryLevel4("");
                              setSelectedTestSubCategoryId(newVal || "all");
                            }}
                            className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-all flex items-center justify-between sm:justify-center gap-1.5 ${
                              isSelected
                                ? "bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600 dark:border-indigo-500 font-bold shadow-xs"
                                : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-750"
                            }`}
                          >
                            <span className="truncate">
                              {getCategoryLabel(cat)}
                            </span>
                            <span className="text-[11px] opacity-75 shrink-0">
                              ({count})
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Level 2 Subcategories */}
                    {subCategoryLevel1 &&
                      subCategoryOptionsLevel2.length > 0 && (
                        <div
                          className={
                            subcatCompactView
                              ? "flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none pb-1 flex-nowrap"
                              : "grid grid-cols-2 sm:flex sm:items-center sm:flex-nowrap sm:overflow-x-auto sm:scrollbar-none gap-1.5 sm:gap-2 pt-1.5 border-t border-gray-100 dark:border-gray-800"
                          }
                        >
                          {subCategoryOptionsLevel2.map((cat) => {
                            const catId = getEntityId(cat) || "";
                            const isSelected = subCategoryLevel2 === catId;
                            const count = getCategoryTestCount(catId);
                            return (
                              <button
                                key={catId}
                                type="button"
                                onClick={() => {
                                  const newVal = isSelected ? "" : catId;
                                  setSubCategoryLevel2(newVal);
                                  setSubCategoryLevel3("");
                                  setSubCategoryLevel4("");
                                  setSelectedTestSubCategoryId(
                                    newVal || subCategoryLevel1 || "all",
                                  );
                                }}
                                className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-all flex items-center justify-between sm:justify-center gap-1.5 ${
                                  isSelected
                                    ? "bg-indigo-600 dark:bg-indigo-500 text-white border-indigo-600 dark:border-indigo-500 font-bold shadow-xs"
                                    : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-750"
                                }`}
                              >
                                <span className="truncate">
                                  {getCategoryLabel(cat)}
                                </span>
                                <span className="text-[11px] opacity-75 shrink-0">
                                  ({count})
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                    {/* Level 3 Subcategories */}
                    {subCategoryLevel2 &&
                      subCategoryOptionsLevel3.length > 0 && (
                        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none pb-1 flex-nowrap pt-1.5 border-t border-gray-100 dark:border-gray-800">
                          {subCategoryOptionsLevel3.map((cat) => {
                            const catId = getEntityId(cat) || "";
                            const isSelected = subCategoryLevel3 === catId;
                            const count = getCategoryTestCount(catId);
                            return (
                              <button
                                key={catId}
                                type="button"
                                onClick={() => {
                                  const newVal = isSelected ? "" : catId;
                                  setSubCategoryLevel3(newVal);
                                  setSubCategoryLevel4("");
                                  setSelectedTestSubCategoryId(
                                    newVal ||
                                      subCategoryLevel2 ||
                                      subCategoryLevel1 ||
                                      "all",
                                  );
                                }}
                                className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-all ${
                                  isSelected
                                    ? "bg-indigo-600 text-white font-bold"
                                    : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                                }`}
                              >
                                {getCategoryLabel(cat)} ({count})
                              </button>
                            );
                          })}
                        </div>
                      )}

                    {/* Level 4 Subcategories */}
                    {subCategoryLevel3 &&
                      subCategoryOptionsLevel4.length > 0 && (
                        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none pb-1 flex-nowrap pt-1.5 border-t border-gray-100 dark:border-gray-800">
                          {subCategoryOptionsLevel4.map((cat) => {
                            const catId = getEntityId(cat) || "";
                            const isSelected = subCategoryLevel4 === catId;
                            const count = getCategoryTestCount(catId);
                            return (
                              <button
                                key={catId}
                                type="button"
                                onClick={() => {
                                  const newVal = isSelected ? "" : catId;
                                  setSubCategoryLevel4(newVal);
                                  setSelectedTestSubCategoryId(
                                    newVal ||
                                      subCategoryLevel3 ||
                                      subCategoryLevel2 ||
                                      subCategoryLevel1 ||
                                      "all",
                                  );
                                }}
                                className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-all ${
                                  isSelected
                                    ? "bg-indigo-600 text-white font-bold"
                                    : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                                }`}
                              >
                                {getCategoryLabel(cat)} ({count})
                              </button>
                            );
                          })}
                        </div>
                      )}

                    {/* Deeper levels (5 and beyond) */}
                    {categoryLevelOptions.slice(4).map((options, offset) => {
                      const levelIndex = offset + 4;
                      if (!options.length) return null;
                      return (
                        <div
                          key={levelIndex}
                          className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none pb-1 flex-nowrap pt-1.5 border-t border-gray-100 dark:border-gray-800"
                        >
                          {options.map((cat) => {
                            const catId = getEntityId(cat) || "";
                            const isSelected =
                              String(subCategoryPath[levelIndex] || "") ===
                              String(catId);
                            const count = getCategoryTestCount(catId);
                            return (
                              <button
                                key={catId}
                                type="button"
                                onClick={() =>
                                  handleCategoryLevelSelect(
                                    levelIndex,
                                    catId,
                                    isSelected,
                                  )
                                }
                                className={`px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-all ${
                                  isSelected
                                    ? "bg-indigo-600 text-white font-bold"
                                    : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700"
                                }`}
                              >
                                {getCategoryLabel(cat)} ({count})
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <span className="text-xs sm:text-sm font-medium text-amber-600 dark:text-amber-400 px-2">
                    Please select a stage to view subcategories
                  </span>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 bg-gray-50/50 dark:bg-gray-900/40 pb-24 sm:pb-8 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-extrabold text-base text-gray-900 dark:text-white">
                        Tests
                      </h3>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300">
                        {workspaceTests.length}
                      </span>
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      {workspaceTests.length} tests linked to selected
                      subcategory
                    </p>
                  </div>

                  {/* Bulk Select Dropdown Button */}
                  <div className="relative inline-block text-left shrink-0">
                    <div className="inline-flex rounded-xl shadow-xs">
                      <button
                        type="button"
                        onClick={toggleSelectMode}
                        className={`px-3 py-1.5 sm:py-2 border rounded-l-xl text-xs sm:text-sm font-medium flex items-center gap-1.5 transition-colors ${
                          isSelectMode || selectedTestIds.length > 0
                            ? "bg-indigo-50 dark:bg-indigo-900/40 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 font-bold"
                            : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
                        }`}
                      >
                        <CheckSquare className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-600 dark:text-indigo-400" />
                        <span>
                          {isSelectMode
                            ? `Select (${selectedTestIds.length})`
                            : "Select"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowSelectDropdown((prev) => !prev)}
                        className={`px-2 py-1.5 sm:py-2 border-y border-r rounded-r-xl text-xs sm:text-sm transition-colors ${
                          isSelectMode || selectedTestIds.length > 0
                            ? "bg-indigo-50 dark:bg-indigo-900/40 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300"
                            : "bg-white dark:bg-gray-800 border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"
                        }`}
                        title="Selection options"
                      >
                        <ChevronDown className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                      </button>
                    </div>

                    {showSelectDropdown && (
                      <div className="origin-top-right absolute right-0 mt-2 w-52 rounded-xl shadow-xl bg-white dark:bg-gray-800 ring-1 ring-black/10 dark:ring-white/10 z-30 py-1 text-xs divide-y divide-gray-100 dark:divide-gray-700 animate-fade-in">
                        <div className="py-1">
                          <button
                            type="button"
                            onClick={handleSelectAll}
                            className="w-full text-left px-4 py-2.5 text-gray-700 dark:text-gray-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center justify-between transition-colors"
                          >
                            <span className="font-bold">Select All</span>
                            <span className="bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300 px-2 py-0.5 rounded-full font-black text-[10px]">
                              {workspaceTests.length}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={handleSelectPublished}
                            className="w-full text-left px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center justify-between transition-colors"
                          >
                            <span>Select Published</span>
                            <span className="text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/30 px-2 py-0.5 rounded-full font-bold text-[10px]">
                              {
                                workspaceTests.filter(
                                  (t) =>
                                    t.status === "published" ||
                                    t.status === "active",
                                ).length
                              }
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={handleSelectDrafts}
                            className="w-full text-left px-4 py-2 text-gray-700 dark:text-gray-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center justify-between transition-colors"
                          >
                            <span>Select Drafts</span>
                            <span className="text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/30 px-2 py-0.5 rounded-full font-bold text-[10px]">
                              {
                                workspaceTests.filter(
                                  (t) =>
                                    t.status !== "published" &&
                                    t.status !== "active",
                                ).length
                              }
                            </span>
                          </button>
                        </div>
                        {selectedTestIds.length > 0 && (
                          <div className="py-1">
                            <button
                              type="button"
                              onClick={handleDeselectAll}
                              className="w-full text-left px-4 py-2 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 font-semibold transition-colors"
                            >
                              Deselect All
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Single-Row 3-Column Action Toolbar */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => openCreateForm()}
                    className="py-2.5 px-2 rounded-xl text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Create Test</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowBulkUpload(true)}
                    className="py-2.5 px-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span>Bulk Create</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowFullTestImport(true)}
                    className="py-2.5 px-2 rounded-xl text-xs font-semibold border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span>Import JSON or TRST</span>
                  </button>
                </div>

                {/* Bulk Actions Floating Bar */}
                {(isSelectMode || selectedTestIds.length > 0) &&
                  workspaceTests.length > 0 && (
                    <div className="mb-4 bg-indigo-50/95 dark:bg-indigo-950/80 border border-indigo-200 dark:border-indigo-800 rounded-xl p-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs shadow-sm animate-fade-in">
                      <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-start">
                        <label className="flex items-center gap-2 cursor-pointer font-bold text-indigo-950 dark:text-indigo-200 select-none">
                          <input
                            type="checkbox"
                            checked={
                              selectedTestIds.length > 0 &&
                              selectedTestIds.length === workspaceTests.length
                            }
                            ref={(el) => {
                              if (el) {
                                el.indeterminate =
                                  selectedTestIds.length > 0 &&
                                  selectedTestIds.length <
                                    workspaceTests.length;
                              }
                            }}
                            onChange={handleSelectAll}
                            className="rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer"
                          />

                          <span>
                            {selectedTestIds.length} of {workspaceTests.length}{" "}
                            tests selected
                          </span>
                        </label>

                        <div className="flex items-center gap-2 border-l border-indigo-200 dark:border-indigo-800 pl-3">
                          <button
                            type="button"
                            onClick={handleSelectAll}
                            className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-900 dark:hover:text-indigo-200 font-semibold underline underline-offset-2"
                          >
                            {selectedTestIds.length === workspaceTests.length
                              ? "Deselect All"
                              : "Select All"}
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 w-full sm:w-auto justify-end flex-wrap">
                        <button
                          type="button"
                          disabled={
                            bulkProcessing || selectedTestIds.length === 0
                          }
                          onClick={handleBulkPublishSelected}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow-sm transition disabled:opacity-50 flex items-center gap-1.5"
                        >
                          <span>Publish ({selectedTestIds.length})</span>
                        </button>
                        <button
                          type="button"
                          disabled={
                            bulkProcessing || selectedTestIds.length === 0
                          }
                          onClick={handleBulkUnpublishSelected}
                          className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-lg shadow-sm transition disabled:opacity-50 flex items-center gap-1.5"
                        >
                          <span>Set Draft ({selectedTestIds.length})</span>
                        </button>
                        <button
                          type="button"
                          disabled={
                            bulkProcessing || selectedTestIds.length === 0
                          }
                          onClick={() => setShowBulkDeleteConfirm(true)}
                          className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg shadow-sm transition disabled:opacity-50 flex items-center gap-1.5"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete ({selectedTestIds.length})</span>
                        </button>
                        <button
                          type="button"
                          onClick={toggleSelectMode}
                          className="px-2.5 py-1.5 text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-200/60 dark:hover:bg-gray-700/60 rounded-lg font-medium"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  )}

                {isLoading ? (
                  <div
                    role="status"
                    aria-busy="true"
                    aria-label="Loading tests and categories"
                    className="flex flex-col gap-3 my-2"
                  >
                    <span className="sr-only">
                      Loading tests and categories...
                    </span>
                    {[0, 1, 2, 3].map((cardIdx) => (
                      <div
                        key={cardIdx}
                        aria-hidden="true"
                        className="p-3.5 sm:p-4 rounded-2xl border border-gray-200/90 dark:border-gray-800 bg-white dark:bg-gray-900 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1 space-y-2">
                            <div className="flex items-center gap-1.5">
                              <div className="skeleton-enhanced h-4 w-16 rounded-full" />
                              <div className="skeleton-enhanced h-4 w-24 rounded-full" />
                              <div className="skeleton-enhanced h-4 w-20 rounded-full" />
                            </div>
                            <div className="skeleton-enhanced h-5 w-2/3 rounded" />
                            <div className="skeleton-enhanced h-3.5 w-1/2 rounded" />
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="skeleton-enhanced w-7 h-7 rounded-lg" />
                            <div className="skeleton-enhanced w-7 h-7 rounded-lg" />
                            <div className="skeleton-enhanced w-7 h-7 rounded-lg" />
                          </div>
                        </div>
                        <div className="flex items-center gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
                          <div className="skeleton-enhanced h-3.5 w-16 rounded" />
                          <div className="skeleton-enhanced h-3.5 w-20 rounded" />
                          <div className="skeleton-enhanced h-3.5 w-24 rounded" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : workspaceTests.length === 0 ? (
                  <EmptyState
                    icon={FileText}
                    title="No Tests Linked"
                    description="Create a test or bulk upload tests for this series and selected test subcategory."
                  />
                ) : (
                  <>
                    <div className="flex flex-col gap-3">
                      {pagedWorkspaceTests.map((test) => {
                        const testId = getTestId(test);
                        const qCount = getTestQuestionsCount(test);
                        const expectedQuestions =
                          test.totalQuestions || test.total_questions || 0;
                        const isQuestionCountBalanced =
                          expectedQuestions > 0
                            ? qCount >= expectedQuestions
                            : qCount > 0;
                        const isSelected = selectedTestIds.some((id) =>
                          idsEqual(id, testId),
                        );
                        const isPublished =
                          test.status === "published" ||
                          test.status === "active";
                        const isArchived = test.status === "archived";
                        const isHighlighted = idsEqual(
                          highlightedTestId,
                          testId,
                        );
                        const statusText = String(test.status || "draft");
                        const lifecycleOptions =
                          {
                            draft: ["in_review", "archived"],
                            in_review: [
                              "draft",
                              "scheduled",
                              "published",
                              "archived",
                            ],
                            scheduled: ["in_review", "published", "archived"],
                            published: ["archived", "draft"],
                            archived: ["draft"],
                          }[statusText.toLowerCase()] || [];
                        const isInlineEditing = idsEqual(inlineEditId, testId);

                        return (
                          <div
                            key={testId}
                            onClick={(e) => {
                              if (isSelectMode) {
                                if (
                                  e.target.closest("button") ||
                                  e.target.closest("a") ||
                                  e.target.closest("input") ||
                                  e.target.closest("select")
                                )
                                  return;
                                toggleSelectTest(testId);
                              }
                            }}
                            className={`relative overflow-hidden group p-3.5 sm:p-4 rounded-2xl border transition-all duration-300 ${
                              isSelected || isHighlighted
                                ? "bg-gradient-to-br from-indigo-50/80 via-white to-indigo-100/40 dark:from-indigo-950/40 dark:via-gray-900 dark:to-indigo-900/30 border-indigo-400 dark:border-indigo-500 shadow-md shadow-indigo-100/50 dark:shadow-indigo-950/30 ring-2 ring-indigo-400/40"
                                : "bg-gradient-to-br from-white via-slate-50/90 to-indigo-50/30 dark:from-gray-900/90 dark:via-gray-900/70 dark:to-indigo-950/20 border-gray-200/90 dark:border-gray-800 hover:border-indigo-300 dark:hover:border-indigo-700 hover:shadow-md"
                            } ${isSelectMode ? "cursor-pointer" : ""}`}
                          >
                            {/* Ambient Card Background Glow Effects */}
                            <div
                              className={`absolute -right-8 -top-8 w-28 h-28 rounded-full blur-2xl pointer-events-none transition-all duration-500 group-hover:scale-125 ${
                                isPublished
                                  ? "bg-emerald-500/10 dark:bg-emerald-400/15"
                                  : "bg-amber-500/10 dark:bg-amber-400/15"
                              }`}
                            />
                            <div className="absolute -left-6 -bottom-6 w-24 h-24 bg-indigo-500/10 dark:bg-indigo-500/15 rounded-full blur-xl pointer-events-none" />
                            <div className="absolute top-0 inset-x-0 h-[2px] bg-gradient-to-r from-transparent via-indigo-500/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300 pointer-events-none" />

                            <div className="relative z-10 space-y-3">
                              {/* Top Row: Selection Checkbox (Conditional) + Badges + Quick Edit */}
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center flex-wrap gap-1.5">
                                  {/* Selection checkbox only shows when select mode is active */}
                                  {isSelectMode && (
                                    <input
                                      type="checkbox"
                                      aria-label={`Select test ${test.title || testId}`}
                                      checked={isSelected}
                                      onChange={() => toggleSelectTest(testId)}
                                      className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-indigo-600 focus:ring-indigo-500 cursor-pointer mr-0.5 animate-in fade-in duration-200"
                                    />
                                  )}

                                  {/* Lifecycle Status Badge */}
                                  <span
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border capitalize ${
                                      isPublished
                                        ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30"
                                        : isArchived
                                          ? "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 border-gray-300 dark:border-gray-700"
                                          : "bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30"
                                    }`}
                                  >
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        isPublished
                                          ? "bg-emerald-500"
                                          : isArchived
                                            ? "bg-gray-400"
                                            : "bg-amber-500"
                                      }`}
                                    />
                                    {statusText.replace("_", " ")}
                                  </span>

                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-700">
                                    v{test.version ?? 1}
                                  </span>

                                  {/* Pro / Free Badge */}
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                      test.isPro !== false &&
                                      test.is_pro !== false
                                        ? "bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-500/30"
                                        : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-600"
                                    }`}
                                  >
                                    {test.isPro !== false &&
                                    test.is_pro !== false
                                      ? "Pro"
                                      : "Free"}
                                  </span>

                                  {/* Difficulty Badge */}
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold border bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/30 capitalize">
                                    {test.difficulty || "medium"}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleStartQuickEdit(test);
                                  }}
                                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-lg transition cursor-pointer ${
                                    isInlineEditing
                                      ? "bg-indigo-600 text-white"
                                      : "text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-gray-800"
                                  }`}
                                >
                                  {isInlineEditing ? "Done" : "Quick Edit"}
                                </button>
                              </div>

                              {/* Inline Quick Edit Drawer OR Standard Title */}
                              {isInlineEditing ? (
                                <div
                                  className="p-3 rounded-xl border space-y-2.5 bg-gray-50 dark:bg-gray-850 border-gray-200/90 dark:border-gray-700"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div>
                                    <label className="block text-[10px] font-bold uppercase text-gray-500 dark:text-gray-400 mb-1">
                                      Test Title
                                    </label>
                                    <input
                                      type="text"
                                      value={inlineForm.title}
                                      onChange={(e) =>
                                        setInlineForm((prev) => ({
                                          ...prev,
                                          title: e.target.value,
                                        }))
                                      }
                                      className="w-full px-2.5 py-1.5 rounded-lg text-xs font-bold border bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white"
                                    />
                                  </div>
                                  <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 [&>div]:min-w-0">
                                    <div>
                                      <label className="block text-[10px] font-bold uppercase text-gray-500 dark:text-gray-400 mb-1">
                                        Access
                                      </label>
                                      <select
                                        value={inlineForm.accessType}
                                        onChange={(e) =>
                                          setInlineForm((prev) => ({
                                            ...prev,
                                            accessType: e.target.value,
                                          }))
                                        }
                                        className="w-full px-2 py-1.5 rounded-lg text-xs font-semibold border bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white"
                                      >
                                        <option value="Pro">Pro</option>
                                        <option value="Free">Free</option>
                                      </select>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-bold uppercase text-gray-500 dark:text-gray-400 mb-1">
                                        Difficulty
                                      </label>
                                      <select
                                        value={inlineForm.difficulty}
                                        onChange={(e) =>
                                          setInlineForm((prev) => ({
                                            ...prev,
                                            difficulty: e.target.value,
                                          }))
                                        }
                                        className="w-full px-2 py-1.5 rounded-lg text-xs font-semibold border bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white"
                                      >
                                        <option value="easy">easy</option>
                                        <option value="medium">medium</option>
                                        <option value="hard">hard</option>
                                      </select>
                                    </div>
                                    <div>
                                      <label className="block text-[10px] font-bold uppercase text-gray-500 dark:text-gray-400 mb-1">
                                        Duration (m)
                                      </label>
                                      <input
                                        type="number"
                                        value={inlineForm.duration}
                                        onChange={(e) =>
                                          setInlineForm((prev) => ({
                                            ...prev,
                                            duration: e.target.value,
                                          }))
                                        }
                                        className="w-full px-2 py-1.5 rounded-lg text-xs font-semibold border bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-900 dark:text-white"
                                      />
                                    </div>
                                  </div>
                                  <div className="flex items-center justify-end gap-2 pt-1">
                                    <button
                                      type="button"
                                      onClick={() => setInlineEditId(null)}
                                      className="px-2.5 py-1 text-xs rounded-lg text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700 font-medium cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleQuickEditSave(testId)
                                      }
                                      className="px-3 py-1 text-xs rounded-lg bg-indigo-600 text-white font-bold hover:bg-indigo-700 shadow-xs cursor-pointer"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div
                                  onClick={() => openEditForm(test)}
                                  className="group/title min-w-0 cursor-pointer [overflow-wrap:anywhere]"
                                >
                                  <h4 className="text-sm font-extrabold leading-snug text-gray-900 dark:text-white group-hover/title:text-indigo-600 dark:group-hover/title:text-indigo-400 transition">
                                    {test.title || test.name || "Untitled Test"}
                                  </h4>
                                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">
                                    {test.description || "No description"}
                                  </p>
                                </div>
                              )}

                              {/* Metrics Row: 60 min | 100/100 Qs | 200 Marks */}
                              <div className="flex items-center flex-wrap gap-2 text-xs">
                                <span className="inline-flex items-center gap-1 font-medium text-gray-600 dark:text-gray-300">
                                  <Clock className="w-3.5 h-3.5 opacity-70" />
                                  {test.duration || test.time_limit
                                    ? Math.round(
                                        (test.duration || test.time_limit) /
                                          (Number(test.duration) > 180
                                            ? 60
                                            : 1),
                                      )
                                    : 60}{" "}
                                  min
                                </span>

                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-bold border ${
                                    isQuestionCountBalanced
                                      ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30"
                                      : "bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30"
                                  }`}
                                >
                                  <FileText className="w-3 h-3" />
                                  {expectedQuestions > 0
                                    ? `${qCount}/${expectedQuestions} Qs`
                                    : `${qCount} Qs`}
                                </span>

                                {(test.totalMarks || test.total_marks) && (
                                  <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[11px] font-bold bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-200">
                                    {test.totalMarks || test.total_marks} Marks
                                  </span>
                                )}
                              </div>

                              {/* Single-Row Card Actions Footer */}
                              <div className="flex min-w-0 flex-col gap-2 border-t border-gray-100 pt-2.5 dark:border-gray-800 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5 [&>a]:min-h-9 [&>button]:min-h-9 [&>select]:min-h-9 [&>select]:max-w-full">
                                  <Link
                                    to={`/admin/questions?testId=${testId}`}
                                    className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition cursor-pointer shrink-0 bg-indigo-50/90 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25"
                                    title="Open Question Bank for this Test"
                                  >
                                    <BookOpen className="w-3.5 h-3.5" />
                                    <span>Questions</span>
                                  </Link>

                                  {(test.isLive ||
                                    activeTestCategory === "live-tests") && (
                                    <>
                                      <Link
                                        to={`/admin/live-monitor?testId=${testId}`}
                                        className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition cursor-pointer shrink-0 bg-cyan-50 dark:bg-cyan-900/40 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800 hover:bg-cyan-100"
                                        title="Monitor live candidates for this test"
                                      >
                                        <Radio className="w-3.5 h-3.5 text-cyan-600" />
                                        <span>Monitor</span>
                                      </Link>
                                      <Link
                                        to={`/admin/live-proctoring/${testId}`}
                                        className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 transition cursor-pointer shrink-0 bg-rose-50 dark:bg-rose-900/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-100"
                                        title="Open Live Proctoring Console"
                                      >
                                        <Shield className="w-3.5 h-3.5 text-rose-600" />
                                        <span>Proctoring</span>
                                      </Link>
                                    </>
                                  )}

                                  {isPublished ? (
                                    <button
                                      type="button"
                                      disabled={actionBusyId === testId}
                                      onClick={() => handleUnpublish(test)}
                                      className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200/90 dark:border-amber-500/30 hover:bg-amber-100/80 dark:hover:bg-amber-500/25 disabled:opacity-50"
                                    >
                                      Unpublish
                                    </button>
                                  ) : !isArchived ? (
                                    <button
                                      type="button"
                                      disabled={actionBusyId === testId}
                                      onClick={() => handlePublish(test)}
                                      className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30 hover:bg-emerald-100 disabled:opacity-50"
                                    >
                                      Publish
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={actionBusyId === testId}
                                      onClick={() =>
                                        handleLifecycleTransition(test, "draft")
                                      }
                                      className="px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer shrink-0 bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30 hover:bg-indigo-100 disabled:opacity-50"
                                    >
                                      Restore Draft
                                    </button>
                                  )}

                                  {lifecycleOptions.length > 0 && (
                                    <select
                                      aria-label={`Change lifecycle state for ${test.title || testId}`}
                                      value=""
                                      disabled={actionBusyId === testId}
                                      onChange={(e) => {
                                        if (e.target.value) {
                                          handleLifecycleTransition(
                                            test,
                                            e.target.value,
                                          );
                                        }
                                      }}
                                      className="px-2 py-1.5 rounded-xl text-xs font-semibold border bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 cursor-pointer disabled:opacity-50"
                                    >
                                      <option value="">Lifecycle…</option>
                                      {lifecycleOptions.map((opt) => (
                                        <option key={opt} value={opt}>
                                          → {opt.replace("_", " ")}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* Right Icon Actions: Shuffle, Duplicate, Archive, Edit3 & Trash2 */}
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-gray-100 pt-2 dark:border-gray-800 [&>button]:min-h-10 [&>button]:min-w-10 lg:border-0 lg:pt-0">
                                  <button
                                    type="button"
                                    onClick={() => setRevisionsTest(test)}
                                    title="Revision History"
                                    aria-label={`Open revision history for ${test.title || testId}`}
                                    className="p-2 rounded-xl border transition cursor-pointer bg-gray-50 dark:bg-gray-800 border-gray-200/80 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 hover:text-indigo-600 dark:hover:text-indigo-400"
                                  >
                                    <History className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusyId === testId}
                                    onClick={() =>
                                      handleOpenShufflePreview(test)
                                    }
                                    title="Shuffle Seed Preview"
                                    className="p-2 rounded-xl border transition cursor-pointer bg-gray-50 dark:bg-gray-800 border-gray-200/80 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-purple-50 dark:hover:bg-purple-950/40 hover:text-purple-600 dark:hover:text-purple-400 disabled:opacity-50"
                                  >
                                    <Shuffle className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusyId === testId}
                                    onClick={() => handleDuplicate(test)}
                                    title="Duplicate Test"
                                    className="p-2 rounded-xl border transition cursor-pointer bg-gray-50 dark:bg-gray-800 border-gray-200/80 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 hover:text-indigo-600 dark:hover:text-indigo-400 disabled:opacity-50"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                  </button>
                                  {!isArchived && (
                                    <button
                                      type="button"
                                      disabled={actionBusyId === testId}
                                      onClick={() => handleArchive(test)}
                                      title="Archive Test"
                                      className="p-2 rounded-xl border transition cursor-pointer bg-gray-50 dark:bg-gray-800 border-gray-200/80 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 hover:text-amber-600 dark:hover:text-amber-400 disabled:opacity-50"
                                    >
                                      <Archive className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openEditForm(test)}
                                    title="Full Edit Form"
                                    className="p-2 rounded-xl border transition cursor-pointer bg-gray-50 dark:bg-gray-800 border-gray-200/80 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-indigo-600 dark:hover:text-indigo-400"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setDeleteTarget({
                                        id: testId,
                                        title:
                                          test.title ||
                                          test.name ||
                                          "Untitled Test",
                                      })
                                    }
                                    title="Delete Test"
                                    className="p-2 rounded-xl border transition cursor-pointer bg-gray-50 dark:bg-gray-800 border-gray-200/80 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-200 dark:border-rose-800"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {workspaceTotalPages > 1 && (
                      <Pagination
                        page={clampedWorkspacePage}
                        limit={workspacePageSize}
                        total={workspaceTests.length}
                        onPageChange={setWorkspacePage}
                        onLimitChange={(next) => {
                          setWorkspacePageSize(next);
                          setWorkspacePage(1);
                        }}
                      />
                    )}
                  </>
                )}
              </div>
            </div>
          </DialogSurface>,
          document.body,
        )}

      <TestFormModal
        key={
          editingId ||
          `create-${getSeriesId(selectedSeries) || "none"}-${activeStageId || "all"}-${selectedTestSubCategoryId}`
        }
        isOpen={showForm}
        onClose={closeForm}
        onSubmit={handleSubmit}
        formData={formData}
        setFormData={setFormData}
        editingId={editingId}
        contextLabel={contextLabel}
        saving={saving}
        saveIssues={saveIssues}
        savedEditorForm={editingId ? savedTestForm.current : null}
        relationshipSummary={editingRelationshipSummary}
        availableSections={scopedSections}
        sectionsLoading={scopedSectionsLoading}
        allSubCategories={modalSubCategories}
        flatTestCategories={flatTestCategories}
        selectedPresetId={selectedPresetId}
        setSelectedPresetId={setSelectedPresetId}
        applySectionPreset={applySectionPreset}
        seriesList={seriesList}
        selectedSeries={selectedSeries}
        stages={stages}
      />

      <BulkUploadModal
        isOpen={showBulkUpload}
        onClose={() => setShowBulkUpload(false)}
        onUpload={handleBulkUpload}
        onValidate={validateBulkUpload}
        contextLabel={contextLabel}
        linkingInfo={linkingInfo}
      />

      <Suspense fallback={null}>
        <FullTestImportModal
          isOpen={showFullTestImport}
          onClose={() => setShowFullTestImport(false)}
          onImported={fetchData}
        />
      </Suspense>

      {revisionsTest && (
        <TestRevisionsDrawer
          test={revisionsTest}
          onClose={() => setRevisionsTest(null)}
        />
      )}

      {deleteTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            label="Delete Test"
            describedBy={deleteDescriptionId}
            onDismiss={() => {
              if (!deleteActionRef.current) setDeleteTarget(null);
            }}
            dismissDisabled={deletingTest}
            closeOnBackdrop
            aria-busy={deletingTest}
            className="fixed inset-0 z-[10050] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-t-2xl sm:rounded-2xl w-full max-w-md p-5 sm:p-6 shadow-2xl border border-gray-200 dark:border-gray-700 space-y-4">
              <h3 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white">
                Delete Test
              </h3>
              <p
                id={deleteDescriptionId}
                className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 leading-relaxed"
              >
                Are you sure you want to delete "
                <strong className="text-gray-900 dark:text-white">
                  {deleteTarget.title}
                </strong>
                "?
              </p>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 sm:gap-3 pt-2">
                <button
                  type="button"
                  data-dialog-initial-focus
                  disabled={deletingTest}
                  onClick={() => {
                    if (!deleteActionRef.current) setDeleteTarget(null);
                  }}
                  className="w-full sm:w-auto px-4 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-xs sm:text-sm font-semibold text-center text-gray-700 dark:text-gray-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  disabled={deletingTest}
                  className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 text-xs sm:text-sm font-bold shadow-sm text-center"
                >
                  {deletingTest ? "Deleting..." : "Delete"}
                </button>
              </div>
            </div>
          </DialogSurface>,
          document.body,
        )}

      {showBulkDeleteConfirm &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            label="Bulk Delete Tests"
            describedBy={bulkDeleteDescriptionId}
            onDismiss={() => {
              if (!deleteActionRef.current) setShowBulkDeleteConfirm(false);
            }}
            dismissDisabled={bulkProcessing}
            closeOnBackdrop
            aria-busy={bulkProcessing}
            className="fixed inset-0 z-[10050] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-t-2xl sm:rounded-2xl w-full max-w-md p-5 sm:p-6 shadow-2xl border border-gray-200 dark:border-gray-700 space-y-4">
              <h3 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white">
                Bulk Delete Tests
              </h3>
              <p
                id={bulkDeleteDescriptionId}
                className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 leading-relaxed"
              >
                Are you sure you want to delete{" "}
                <strong className="text-rose-600 font-bold">
                  {selectedTestIds.length} selected tests
                </strong>
                ? This will move them to trash.
              </p>
              <div className="bg-gray-50 dark:bg-gray-900/60 rounded-xl p-3 max-h-36 overflow-y-auto text-xs text-gray-600 dark:text-gray-300 space-y-1.5 border border-gray-200 dark:border-gray-700">
                {workspaceTests
                  .filter((t) =>
                    selectedTestIds.some((id) => idsEqual(id, getTestId(t))),
                  )
                  .slice(0, 6)
                  .map((t) => (
                    <p
                      key={getTestId(t) ?? t.id ?? t._id ?? t.title}
                      className="truncate"
                    >
                      • {t.title || t.name}
                    </p>
                  ))}
                {selectedTestIds.length > 6 && (
                  <p className="text-gray-400 font-semibold pl-2">
                    ...and {selectedTestIds.length - 6} more tests
                  </p>
                )}
              </div>
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 sm:gap-3 pt-2">
                <button
                  type="button"
                  data-dialog-initial-focus
                  onClick={() => {
                    if (!deleteActionRef.current)
                      setShowBulkDeleteConfirm(false);
                  }}
                  disabled={bulkProcessing}
                  className="w-full sm:w-auto px-4 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 text-xs sm:text-sm font-semibold text-center text-gray-700 dark:text-gray-300"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleBulkDeleteConfirm}
                  disabled={bulkProcessing}
                  className="w-full sm:w-auto px-4 py-2.5 sm:py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 text-xs sm:text-sm font-bold shadow-sm text-center"
                >
                  {bulkProcessing
                    ? "Deleting..."
                    : `Delete ${selectedTestIds.length} Tests`}
                </button>
              </div>
            </div>
          </DialogSurface>,
          document.body,
        )}

      {shufflePreview.open &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            labelledBy="shuffle-preview-title"
            onDismiss={() =>
              setShufflePreview({
                open: false,
                test: null,
                seed: "42",
                loading: false,
                data: null,
              })
            }
            closeOnBackdrop

            className="fixed inset-0 z-[10050] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-700">
              <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50 dark:bg-gray-900/60">
                <div>
                  <h3
                    id="shuffle-preview-title"
                    className="text-base font-bold text-gray-900 dark:text-white flex items-center gap-2"
                  >
                    <Shuffle className="w-4 h-4 text-purple-600" />
                    Deterministic Shuffle Preview
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate max-w-md">
                    {shufflePreview.test?.title || shufflePreview.test?.name}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setShufflePreview({
                      open: false,
                      test: null,
                      seed: "42",
                      loading: false,
                      data: null,
                    })
                  }
                  aria-label="Close shuffle preview"
                  className="p-1.5 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 border-b border-gray-100 dark:border-gray-700 flex items-center gap-2">
                <label
                  htmlFor="shuffle-seed-input"
                  className="text-xs font-semibold text-gray-700 dark:text-gray-300 shrink-0"
                >
                  Seed:
                </label>
                <input
                  id="shuffle-seed-input"
                  type="text"
                  value={shufflePreview.seed}
                  onChange={(e) =>
                    setShufflePreview((prev) => ({
                      ...prev,
                      seed: e.target.value,
                    }))
                  }
                  className="w-32 px-3 py-1.5 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-xs font-mono text-gray-900 dark:text-white"
                />
                <button
                  type="button"
                  disabled={shufflePreview.loading}
                  onClick={handleRunShufflePreview}
                  className="px-3.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold disabled:opacity-50"
                >
                  {shufflePreview.loading ? "Running..." : "Preview Order"}
                </button>
                {shufflePreview.data && (
                  <span className="ml-auto text-xs text-gray-500 dark:text-gray-400 font-medium">
                    {shufflePreview.data.totalQuestions || 0} questions
                  </span>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-2">
                {shufflePreview.loading ? (
                  <div role="status" aria-busy="true" className="space-y-2">
                    {[0, 1, 2, 3].map((i) => (
                      <div
                        key={i}
                        className="skeleton-enhanced h-10 rounded-xl"
                      />
                    ))}
                  </div>
                ) : !shufflePreview.data?.shuffledOrder?.length ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400 text-center py-8">
                    No linked questions to preview.
                  </p>
                ) : (
                  shufflePreview.data.shuffledOrder.map((row) => (
                    <div
                      key={`${row.position}-${row.questionId}`}
                      className="px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/50 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-md bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 font-mono font-bold flex items-center justify-center shrink-0">
                          #{row.position}
                        </span>
                        <span className="font-mono text-gray-700 dark:text-gray-300">
                          Q#{row.questionId}
                        </span>
                        {row.topic && (
                          <span className="text-gray-500 dark:text-gray-400 truncate">
                            • {row.topic}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {row.difficulty && (
                          <span className="px-2 py-0.5 rounded bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 capitalize text-[11px] font-semibold">
                            {row.difficulty}
                          </span>
                        )}
                        {row.marks != null && (
                          <span className="px-2 py-0.5 rounded bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold">
                            +{row.marks}
                          </span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </DialogSurface>,
          document.body,
        )}
    </div>
  );
}

export default memo(TestsManager);
