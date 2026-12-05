import { useState, useEffect, useMemo, useRef, useCallback, memo } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  Trash2,
  Save,
  FileText,
  CheckCircle,
  Hash,
  Clock,
  History,
  ShieldAlert,
  ListFilter,
  Download,
  BookOpen,
} from "lucide-react";

import { adminAPI, questionsAPI } from "../../../shared/lib/dataService";
import { useExamCategories } from "../../../shared/hooks/useExamCategories";
import { toast } from "react-hot-toast";
import {
  idsEqual,
  getEntityId,
  coerceArray,
  flattenCategories,
  normalizeKey,
  buildCategorySelectionRefs,
} from "../../../shared/utils/questionHelpers";
import {
  getCategoryLabel,
  buildCategoryLevelOptions,
} from "../../../shared/utils/categoryHelpers.js";

import { confirmOnce } from "../../../shared/components/common/ConfirmModal";

import {
  AssessmentCatalogSkeleton,
  AuditViewSkeleton,
} from "./components/LoadingSpinner";
import { CategoryTabBar } from "./components/CategoryTabBar";
import { BulkImportModal } from "./components/BulkImportModal";
import { StatsCard } from "./components/StatsCard";
import QuestionForm from "./components/QuestionForm";
import {
  alignOptionTranslations,
  getChoiceOptionIds,
} from "./components/questionOptionEdits";
import ActivityLogModal from "./components/ActivityLogModal";
import SimpleTestModal from "./components/SimpleTestModal";
import QuestionPreviewDrawer from "./components/QuestionPreviewDrawer";
import QuestionVersionHistoryModal from "./components/QuestionVersionHistoryModal";
import TestPreviewDrawer from "./components/TestPreviewDrawer";
import ExamHierarchyFilters from "./components/ExamHierarchyFilters";
import SeriesDrillGrid from "./components/SeriesDrillGrid";
import TestListingDrill from "./components/TestListingDrill";
import QuestionDetailList from "./components/QuestionDetailList";
import SeriesWorkspaceModal from "./components/SeriesWorkspaceModal";
import AuditQuestionsView from "./components/AuditQuestionsView";
import ImportHistoryModal from "./components/ImportHistoryModal";
import PassagesModal from "./components/PassagesModal";
import {
  getTestCategoryRecord,
  getTestStageIds,
  isTestCategoryEligible,
  resolveTestCategoryTabId,
} from "../../../shared/utils/categoryHelpers.js";

import {
  QUESTION_CATEGORIES,
  QUESTION_CAT_TO_TEST_CAT_MAP,
  QUESTION_CATEGORY_ALIASES,
} from "../../../shared/config/questionCategories.js";

import {
  getSeriesId,
  getTestId,
  getQuestionId,
  getTestSeriesIdFromTest,
  getTestIdFromQuestion,
  getSeriesExamId,
  getSeriesExamCategoryId,
  getStageIdFromTest,
  normalizeQuestion,
  valueMatchesRefs,
  buildExamCategoryRefs,
  buildExamRefs,
  buildStageRefs,
  stageMatchesExam,
  buildTestCategoryRefs,
  recordMatchesTestCategory,
  categoryLinksSeries,
  categoryRecordMatchesRefs,
  seriesMatchesTestCategory,
} from "./components/questionHelpers";

const DEFAULT_FORM_DATA = {
  questionText: "",
  questionTextHi: "",
  directions: "",
  directionsHi: "",
  questionFormat: "",
  type: "mcq",
  category: "mock-tests",
  subject: "",
  subjectId: null,
  chapter: "",
  chapterId: null,
  topic: "",
  topicId: null,
  subtopicId: null,
  section: "",
  sectionId: null,
  difficulty: "medium",
  marks: 2,
  negativeMarks: 0.5,
  options: ["", "", "", ""],
  optionsHi: [],
  // BUGFIX: null (not 0) — requires an explicit correct-option choice;
  // save is blocked otherwise. See handle-save guard.
  correctOption: null,
  explanation: "",
  explanationHi: "",
  hint: "",
  status: "draft",
  tags: [],
  imageAssetId: null,
  imageUrl: "",
  passageId: null,
  questionNumber: null,
  testId: null,
  testSeriesId: null,
  expectedVersion: null,
};

const DEFAULT_TEST_FORM = {
  title: "",
  description: "",
  duration: 60,
  totalQuestions: 0,
  totalMarks: 100,
  passingMarks: 33,
  negativeMarking: 0.5,
  difficulty: "medium",
  type: "mock",
  status: "draft",
  tags: "",
  isPro: false,
  isComingSoon: false,
  isLive: false,
};

function QuestionsManager() {
  const {
    categories: examCategories,
    exams: examsFromHook,
    examInfo,
    getExamsByCategory,
    loading: examFiltersLoading,
  } = useExamCategories();
  const [searchParams, setSearchParams] = useSearchParams();
  const [questions, setQuestions] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [topics, setTopics] = useState([]);
  const [passages, setPassages] = useState([]);
  const [sections, setSections] = useState([]);
  const [stages, setStages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [activeCategory, setActiveCategory] = useState(
    searchParams.get("tab") || "mock-tests",
  );
  const [activeExamCategoryId, setActiveExamCategoryId] = useState(
    searchParams.get("examCategoryId") || "",
  );
  const [activeExamId, setActiveExamId] = useState(
    searchParams.get("examId") || "",
  );
  const [activeStageId, setActiveStageId] = useState(
    searchParams.get("stageId") || "",
  );
  const [selectedSection, setSelectedSection] = useState(
    searchParams.get("section") || "all",
  );
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formData, setFormData] = useState(DEFAULT_FORM_DATA);

  // Hierarchical drill-down state
  const [testSeriesList, setTestSeriesList] = useState([]);
  const [testsList, setTestsList] = useState([]);
  const [selectedSeries, setSelectedSeries] = useState(null);
  const [selectedTest, setSelectedTest] = useState(null);
  const [selectedTestSubCategoryId, setSelectedTestSubCategoryId] =
    useState("all");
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
  const handleCategoryPathChange = useCallback((nextPath) => {
    const clean = (Array.isArray(nextPath) ? nextPath : [])
      .map(String)
      .filter(Boolean);
    setSubCategoryPath(clean);
    setSelectedTestSubCategoryId(clean[clean.length - 1] || "all");
  }, []);
  const [showTestForm, setShowTestForm] = useState(false);
  const [editingTestId, setEditingTestId] = useState(null);
  const [testFormData, setTestFormData] = useState(DEFAULT_TEST_FORM);
  const [testSaving, setTestSaving] = useState(false);
  const [showTestBulkUpload, setShowTestBulkUpload] = useState(false);
  const [_errors, setErrors] = useState({});
  const [testQuestionsLoading, setTestQuestionsLoading] = useState(false);

  const deleteTimeoutRef = useRef(null);
  useEffect(() => {
    return () => {
      if (deleteTimeoutRef.current) clearTimeout(deleteTimeoutRef.current);
    };
  }, []);

  const [currentPage, setCurrentPage] = useState(1);
  const QUESTIONS_PER_PAGE = 20;

  const [page, _setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [searchTerm, _setSearchTerm] = useState("");

  // Previews state (NF-02)
  const [previewQuestion, setPreviewQuestion] = useState(null);
  // QUESTION ENGINE FIX #2 (MEDIUM): version history modal state.
  const [versionHistory, setVersionHistory] = useState({
    open: false,
    questionId: null,
    data: null,
    loading: false,
    error: null,
  });
  const [previewTest, setPreviewTest] = useState(null);

  const handleQuestionPreview = (q) => {
    setPreviewQuestion(normalizeQuestion(q));
  };

  // QUESTION ENGINE FIX #2 (MEDIUM): open the version-history modal and load
  // the version list from the question-builder endpoint (which already records
  // a snapshot on every admin edit).
  const openVersionHistory = async (questionId) => {
    if (!questionId) return;
    setVersionHistory({
      open: true,
      questionId,
      data: null,
      loading: true,
      error: null,
    });
    try {
      const res = await adminAPI.apiClient.get(
        `/question-builder/${questionId}`,
      );
      setVersionHistory((prev) => ({
        ...prev,
        loading: false,
        data: res.data?.data || null,
      }));
    } catch (err) {
      setVersionHistory((prev) => ({
        ...prev,
        loading: false,
        error: err?.response?.data?.message || "Failed to load versions",
      }));
    }
  };

  const closeVersionHistory = () => {
    setVersionHistory({
      open: false,
      questionId: null,
      data: null,
      loading: false,
      error: null,
    });
  };

  const restoreVersion = async (versionNumber) => {
    const { questionId } = versionHistory;
    try {
      await adminAPI.apiClient.post(
        `/question-builder/${questionId}/versions/${versionNumber}/restore`,
      );
      toast.success(`Restored to version ${versionNumber}`);
      // Reload the version list so the newly snapshotted "current" appears.
      const res = await adminAPI.apiClient.get(
        `/question-builder/${questionId}`,
      );
      setVersionHistory((prev) => ({ ...prev, data: res.data?.data || null }));
      // Refresh test questions / question list so restored content renders immediately
      if (selectedTest) {
        const testId =
          getTestId(selectedTest) || selectedTest.id || selectedTest._id;
        const qRes = await questionsAPI.getAll({ testId, limit: 100 });
        if (qRes.data?.success) {
          const loadedQs = (qRes.data.data || []).map(normalizeQuestion);
          setQuestions((prev) => {
            const loadedIds = new Set(
              loadedQs.map((q) => String(q.id || q._id)),
            );
            const remaining = prev.filter(
              (q) => !loadedIds.has(String(q.id || q._id)),
            );
            return [...remaining, ...loadedQs];
          });
        }
      } else {
        const qRes = await questionsAPI.getAll({ page: 1, limit: 50 });
        if (qRes.data?.success && Array.isArray(qRes.data.data)) {
          const loadedQs = qRes.data.data.map(normalizeQuestion);
          setQuestions((prev) => {
            const map = new Map(prev.map((q) => [String(q._id || q.id), q]));
            for (const nq of loadedQs) map.set(String(nq._id || nq.id), nq);
            return Array.from(map.values());
          });
        }
      }
    } catch (err) {
      toast.error(err?.response?.data?.message || "Restore failed");
    }
  };

  const handleTestPreview = (t) => {
    setPreviewTest(t);
  };

  // URL Persistence effects (NF-06)
  useEffect(() => {
    const params = {};
    if (activeCategory !== "mock-tests") params.tab = activeCategory;
    if (activeExamCategoryId) params.examCategoryId = activeExamCategoryId;
    if (activeExamId) params.examId = activeExamId;
    if (activeStageId) params.stageId = activeStageId;
    if (selectedSection !== "all") params.section = selectedSection;
    if (selectedSeries) params.seriesId = getSeriesId(selectedSeries);
    if (selectedTest) params.testId = getTestId(selectedTest);
    setSearchParams(params);
  }, [
    activeCategory,
    activeExamCategoryId,
    activeExamId,
    activeStageId,
    selectedSection,
    selectedSeries,
    selectedTest,
    setSearchParams,
  ]);

  const initialUrlSeriesIdRef = useRef(searchParams.get("seriesId"));
  const initialUrlTestIdRef = useRef(searchParams.get("testId"));
  const pendingUrlHydrationRef = useRef(
    Boolean(searchParams.get("testId") || searchParams.get("seriesId")),
  );
  const initialHydratedRef = useRef({ series: false, test: false });
  const prevFilterSignatureRef = useRef(null);

  useEffect(() => {
    if (initialHydratedRef.current.series) return;
    const initialSeriesId = initialUrlSeriesIdRef.current;
    if (!initialSeriesId) {
      initialHydratedRef.current.series = true;
      return;
    }
    if (testSeriesList.length > 0 && !selectedSeries) {
      initialHydratedRef.current.series = true;
      const found = testSeriesList.find(
        (s) => String(getSeriesId(s)) === initialSeriesId,
      );
      if (found) setSelectedSeries(found);
      if (!initialUrlTestIdRef.current) {
        pendingUrlHydrationRef.current = false;
      }
    }
  }, [testSeriesList, selectedSeries]);

  useEffect(() => {
    if (initialHydratedRef.current.test) return;
    const initialTestId = initialUrlTestIdRef.current;
    if (!initialTestId) {
      initialHydratedRef.current.test = true;
      return;
    }
    if (loading) return;

    const applyHydratedTest = (testData) => {
      if (!testData) {
        pendingUrlHydrationRef.current = false;
        return;
      }
      const tabId = resolveTestCategoryTabId(
        {
          type: testData.type,
          isLive: testData.isLive ?? testData.is_live,
          categoryId: testData.testCategoryId || testData.test_category_id,
        },
        flattenCategories(allTestCategories),
      );
      if (tabId) setActiveCategory(tabId);
      const linkedSeries = testSeriesList.find((s) =>
        idsEqual(getSeriesId(s), getTestSeriesIdFromTest(testData)),
      );
      if (linkedSeries) {
        setSelectedSeries(linkedSeries);
        const ecId = getSeriesExamCategoryId(linkedSeries);
        const exId = getSeriesExamId(linkedSeries);
        if (ecId) setActiveExamCategoryId(String(ecId));
        if (exId) setActiveExamId(String(exId));
      }
      const stId = getStageIdFromTest(testData);
      if (stId) setActiveStageId(String(stId));
      setSelectedTest(testData);
      setTimeout(() => {
        pendingUrlHydrationRef.current = false;
      }, 0);
    };

    if (!selectedTest) {
      initialHydratedRef.current.test = true;
      if (testsList.length > 0) {
        const found = testsList.find(
          (t) => String(getTestId(t)) === initialTestId,
        );
        if (found) {
          applyHydratedTest(found);
          return;
        }
      }
      adminAPI.apiClient
        .get(`/admin/tests/${encodeURIComponent(initialTestId)}`)
        .then((res) => {
          const testData = res.data?.data || res.data;
          applyHydratedTest(testData);
        })
        .catch((err) => {
          logger.error("Failed to load test from URL param:", err);
          pendingUrlHydrationRef.current = false;
        });
    }
  }, [loading, testsList, testSeriesList, allTestCategories, selectedTest]);

  const handleBackToTests = () => {
    setSelectedTest(null);
    setSelectedSection("all");
    setSelectedIds([]);
  };

  const resetForm = useCallback(() => {
    setFormData({
      ...DEFAULT_FORM_DATA,
      category: activeCategory,
      section: selectedSection !== "all" ? selectedSection : "",
    });
    setEditingId(null);
    setShowForm(false);
  }, [activeCategory, selectedSection]);

  useEffect(() => {
    if (searchParams.get("create") === "true") {
      resetForm();
      setShowForm(true);
      // Remove create trigger from URL
      const params = Object.fromEntries(searchParams.entries());
      delete params.create;
      setSearchParams(params);
    }
  }, [searchParams, resetForm, setSearchParams]);

  // Bulk import state
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [showImportHistory, setShowImportHistory] = useState(false);
  const [showPassagesModal, setShowPassagesModal] = useState(false);
  const [activeViewMode, setActiveViewMode] = useState("questions"); // "questions" | "audit"
  const [showActivityLog, setShowActivityLog] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [statusFilter, setStatusFilter] = useState("all");

  // Trash view state
  const [showTrash, setShowTrash] = useState(false);
  const [allTestCategories, setAllTestCategories] = useState([]);
  const [trashedQuestions, setTrashedQuestions] = useState([]);
  const [questionStats, setQuestionStats] = useState(null);

  // Category counts for tab badges
  const categoryCounts = useMemo(() => {
    const flatCategories = flattenCategories(allTestCategories);
    return QUESTION_CATEGORIES.reduce((acc, category) => {
      const refs = buildTestCategoryRefs(category.id, flatCategories);
      const matchingTests = testsList.filter((test) => {
        if (category.id === "live-tests") {
          return test.isLive || recordMatchesTestCategory(test, refs);
        }
        return recordMatchesTestCategory(test, refs);
      });
      const testsQuestionSum = matchingTests.reduce(
        (sum, t) =>
          sum +
          (t.totalQuestions ||
            t.total_questions ||
            t.linked_question_count ||
            t.questions ||
            0),
        0,
      );

      acc[category.id] =
        testsQuestionSum > 0
          ? testsQuestionSum
          : questions.filter((question) => {
              if (category.id === "live-tests") {
                return (
                  question.isLive || recordMatchesTestCategory(question, refs)
                );
              }
              return recordMatchesTestCategory(question, refs);
            }).length;
      return acc;
    }, {});
  }, [questions, testsList, allTestCategories]);

  // Fetch questions with server-side pagination (merging so test questions are never wiped)
  const fetchQuestionsPage = useCallback(
    async (pageNum, search) => {
      try {
        const res = await questionsAPI.getAll({
          page: pageNum,
          limit: 50,
          search,
          includeInactive: true,
          ...(statusFilter !== "all" ? { status: statusFilter } : {}),
        });
        if (res.data?.success) {
          const rawQuestions = res.data.data || [];
          const normalized = rawQuestions.map(normalizeQuestion);
          setQuestions((prev) => {
            const map = new Map(prev.map((q) => [String(q._id || q.id), q]));
            for (const nq of normalized) map.set(String(nq._id || nq.id), nq);
            return Array.from(map.values());
          });
          const pag = res.data.pagination;
          if (pag) {
            setTotalCount(pag.totalCount || 0);
          }
        }
      } catch (error) {
        logger.error("Failed to fetch questions page:", error);
      }
    },
    [statusFilter],
  );

  const reloadSelectedTestQuestions = useCallback(
    async (testOverride = selectedTest) => {
      if (!testOverride) return;
      const testId =
        getTestId(testOverride) || testOverride.id || testOverride._id;
      const res = await questionsAPI.getAll({
        testId,
        limit: 100,
        includeInactive: true,
        ...(statusFilter !== "all" ? { status: statusFilter } : {}),
      });
      if (res.data?.success) {
        const loadedQs = (res.data.data || []).map(normalizeQuestion);
        setQuestions((prev) => {
          const remaining = prev.filter(
            (q) => !idsEqual(getTestIdFromQuestion(q), testId),
          );
          return [...remaining, ...loadedQs];
        });
      }
    },
    [selectedTest, statusFilter],
  );

  // Load questions for selected test on demand
  useEffect(() => {
    if (!selectedTest) return;

    let isMounted = true;
    const loadTestQuestions = async () => {
      try {
        setTestQuestionsLoading(true);
        const testId =
          getTestId(selectedTest) || selectedTest.id || selectedTest._id;
        const res = await questionsAPI.getAll({
          testId,
          limit: 100,
          includeInactive: true,
          ...(statusFilter !== "all" ? { status: statusFilter } : {}),
        });
        if (res.data?.success && isMounted) {
          const loadedQs = (res.data.data || []).map(normalizeQuestion);
          setQuestions((prev) => {
            const remaining = prev.filter(
              (q) => !idsEqual(getTestIdFromQuestion(q), testId),
            );
            return [...remaining, ...loadedQs];
          });
        }
      } catch (err) {
        logger.error("Failed to load questions for test:", err);
      } finally {
        if (isMounted) setTestQuestionsLoading(false);
      }
    };

    loadTestQuestions();
    return () => {
      isMounted = false;
    };
  }, [selectedTest, statusFilter]);

  // Fetch initial core data (lightweight, cached)
  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        setErrors({});
        const [seriesRes, testsRes, categoriesRes, stagesRes, statsRes] =
          await Promise.allSettled([
            adminAPI.getTestSeries(),
            adminAPI.getTests(),
            adminAPI.getTestCategories(),
            adminAPI.apiClient.get("/admin/stages"),
            adminAPI.apiClient.get("/admin/questions/stats"),
          ]);

        const extractArray = (res) => {
          if (!res || res.status !== "fulfilled") return null;
          const payload = res.value?.data;
          if (Array.isArray(payload)) return payload;
          if (Array.isArray(payload?.data)) return payload.data;
          if (payload?.success && Array.isArray(payload?.data))
            return payload.data;
          return [];
        };

        const newErrors = {};
        if (seriesRes.status !== "fulfilled")
          newErrors.series = "Failed to load test series";
        if (testsRes.status !== "fulfilled")
          newErrors.tests = "Failed to load tests";
        if (categoriesRes.status !== "fulfilled")
          newErrors.categories = "Failed to load categories";
        if (stagesRes.status !== "fulfilled")
          newErrors.stages = "Failed to load stages";
        if (statsRes.status !== "fulfilled")
          newErrors.stats = "Failed to load stats";

        if (statsRes.status === "fulfilled") {
          const statsPayload =
            statsRes.value?.data?.data || statsRes.value?.data;
          if (statsPayload) setQuestionStats(statsPayload);
        }

        const seriesData = extractArray(seriesRes);
        if (seriesData !== null) setTestSeriesList(seriesData);
        else if (seriesRes.status === "fulfilled") setTestSeriesList([]);

        const testsData = extractArray(testsRes);
        if (testsData !== null) setTestsList(testsData);
        else if (testsRes.status === "fulfilled") setTestsList([]);

        const categoriesData = extractArray(categoriesRes);
        if (categoriesData !== null) setAllTestCategories(categoriesData);
        else if (categoriesRes.status === "fulfilled") setAllTestCategories([]);

        const stagesData = extractArray(stagesRes);
        if (stagesData !== null) setStages(stagesData);
        else if (stagesRes.status === "fulfilled") setStages([]);

        if (Object.keys(newErrors).length > 0) {
          setErrors(newErrors);
          const errorCount = Object.keys(newErrors).length;
          toast.error(
            `Failed to load ${errorCount} data source${errorCount > 1 ? "s" : ""}`,
          );
        }
      } catch (error) {
        logger.error("Failed to fetch data:", error);
        toast.error("Failed to load data");
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, []);

  // Lazy-load taxonomy data (subjects, chapters, topics, passages, sections) only when question form or test drill-down is opened
  const taxonomiesLoadedRef = useRef(false);
  useEffect(() => {
    if ((!showForm && !selectedTest) || taxonomiesLoadedRef.current) return;
    taxonomiesLoadedRef.current = true;

    const loadTaxonomies = async () => {
      try {
        const [subjectsRes, chaptersRes, topicsRes, passagesRes, sectionsRes] =
          await Promise.allSettled([
            adminAPI.apiClient.get("/admin/subjects"),
            adminAPI.apiClient.get("/admin/chapters"),
            adminAPI.apiClient.get("/admin/topics"),
            adminAPI.apiClient.get("/admin/passages"),
            adminAPI.apiClient.get("/admin/sections"),
          ]);

        const extractArray = (res) => {
          if (!res || res.status !== "fulfilled") return null;
          const payload = res.value?.data;
          if (Array.isArray(payload)) return payload;
          if (Array.isArray(payload?.data)) return payload.data;
          if (payload?.success && Array.isArray(payload?.data))
            return payload.data;
          return [];
        };

        const subjectsData = extractArray(subjectsRes);
        if (subjectsData !== null) setSubjects(subjectsData);

        const chaptersData = extractArray(chaptersRes);
        if (chaptersData !== null) setChapters(chaptersData);

        const topicsData = extractArray(topicsRes);
        if (topicsData !== null) setTopics(topicsData);

        const passagesData = extractArray(passagesRes);
        if (passagesData !== null) setPassages(passagesData);

        const sectionsData = extractArray(sectionsRes);
        if (sectionsData !== null) setSections(sectionsData);
      } catch (err) {
        logger.error("Failed to load taxonomies:", err);
      }
    };

    loadTaxonomies();
  }, [showForm, selectedTest]);

  const refreshPassages = useCallback(async () => {
    try {
      const res = await adminAPI.getPassages({ limit: 100 });
      const rows = res.data?.data;
      if (Array.isArray(rows)) setPassages(rows);
    } catch (err) {
      logger.error("Failed to refresh passages:", err);
    }
  }, []);

  // Refetch questions when page, searchTerm, or statusFilter changes (skip overwriting when a test is open)
  useEffect(() => {
    if (!loading && !selectedTest && !pendingUrlHydrationRef.current) {
      fetchQuestionsPage(page, searchTerm);
    }
  }, [page, searchTerm, loading, selectedTest, fetchQuestionsPage]);

  const flatTestCategories = useMemo(
    () => flattenCategories(allTestCategories),
    [allTestCategories],
  );

  const activeTestCategoryRefs = useMemo(
    () => buildTestCategoryRefs(activeCategory, flatTestCategories),
    [activeCategory, flatTestCategories],
  );

  const activeTestCategoryRecord = useMemo(() => {
    const rootRefs = new Set();
    [
      ...(QUESTION_CATEGORY_ALIASES[activeCategory] || [activeCategory]),
      QUESTION_CAT_TO_TEST_CAT_MAP[activeCategory],
    ]
      .filter(Boolean)
      .forEach((value) => {
        rootRefs.add(String(value));
        rootRefs.add(normalizeKey(value));
      });
    return (
      flatTestCategories.find((cat) =>
        [cat.id, cat._id, cat.slug, cat.name, cat.label, cat.categoryId]
          .filter(Boolean)
          .some(
            (value) =>
              rootRefs.has(String(value)) || rootRefs.has(normalizeKey(value)),
          ),
      ) || null
    );
  }, [flatTestCategories, activeCategory]);

  const activeTestSubCategories = useMemo(() => {
    if (!activeTestCategoryRecord) return [];
    const parentId = String(getEntityId(activeTestCategoryRecord) || "");
    return flatTestCategories
      .filter(
        (cat) =>
          String(cat.parentId || cat.parent_id || "") === parentId &&
          cat.isActive !== false,
      )
      .sort(
        (a, b) =>
          (a.displayOrder || a.display_order || 0) -
          (b.displayOrder || b.display_order || 0),
      );
  }, [activeTestCategoryRecord, flatTestCategories]);

  const categoryLevelOptions = useMemo(() => {
    if (!activeTestCategoryRecord) return [];
    const rootId = String(getEntityId(activeTestCategoryRecord) || "");
    return buildCategoryLevelOptions(
      flatTestCategories,
      rootId,
      subCategoryPath,
    );
  }, [activeTestCategoryRecord, flatTestCategories, subCategoryPath]);

  const subCategoryOptionsLevel1 = useMemo(
    () => categoryLevelOptions[0] || [],
    [categoryLevelOptions],
  );
  const subCategoryOptionsLevel2 = categoryLevelOptions[1] || [];
  const subCategoryOptionsLevel3 = categoryLevelOptions[2] || [];
  const subCategoryOptionsLevel4 = categoryLevelOptions[3] || [];

  useEffect(() => {
    if (subCategoryOptionsLevel1.length === 1 && !subCategoryLevel1) {
      const singleId = String(getEntityId(subCategoryOptionsLevel1[0]) || "");
      setSubCategoryLevel1(singleId);
    }
  }, [subCategoryOptionsLevel1, subCategoryLevel1, setSubCategoryLevel1]);

  const getCategoryTestCount = (categoryId) => {
    if (!categoryId || categoryId === "all") return seriesTests.length;
    const refs = buildCategorySelectionRefs(categoryId, flatTestCategories);
    return seriesTests.filter((test) => recordMatchesTestCategory(test, refs))
      .length;
  };

  const selectedTestSubCategoryRecord = useMemo(() => {
    if (selectedTestSubCategoryId === "all") return null;
    return (
      flatTestCategories.find((cat) =>
        [cat.id, cat._id, cat.categoryId, cat.slug].some((value) =>
          idsEqual(value, selectedTestSubCategoryId),
        ),
      ) || null
    );
  }, [selectedTestSubCategoryId, flatTestCategories]);

  const selectedTestSubCategoryRefs = useMemo(() => {
    if (selectedTestSubCategoryId === "all") return activeTestCategoryRefs;
    return buildCategorySelectionRefs(
      selectedTestSubCategoryId,
      flatTestCategories,
    );
  }, [selectedTestSubCategoryId, activeTestCategoryRefs, flatTestCategories]);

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
    return stages.filter((stage) => stageMatchesExam(stage, activeExamRefs));
  }, [activeExamId, activeExamRefs, stages]);

  // Precomputed stats maps to eliminate nested O(N*M) scans during card rendering
  const seriesStatsMap = useMemo(() => {
    const map = new Map();
    const testToSeriesMap = new Map();
    for (const t of testsList) {
      const tId = String(getTestId(t) ?? "");
      const sId = String(getTestSeriesIdFromTest(t) ?? "");
      const testQCount = Number(
        t.totalQuestions ??
          t.total_questions ??
          t.linked_question_count ??
          t.questionsCount ??
          t.questions_count ??
          t.question_count ??
          0,
      );
      if (tId) testToSeriesMap.set(tId, sId);
      if (sId) {
        if (!map.has(sId)) map.set(sId, { testsCount: 0, questionsCount: 0 });
        const stat = map.get(sId);
        stat.testsCount += 1;
        stat.questionsCount += testQCount;
      }
    }
    return map;
  }, [testsList]);

  const testStatsMap = useMemo(() => {
    const map = new Map();
    for (const t of testsList) {
      const tId = String(getTestId(t) ?? "");
      if (tId) {
        const testQCount = Number(
          t.totalQuestions ??
            t.total_questions ??
            t.linked_question_count ??
            t.questionsCount ??
            t.questions_count ??
            t.question_count ??
            0,
        );
        map.set(tId, { totalCount: testQCount, activeCount: testQCount });
      }
    }
    for (const q of questions) {
      const tId = String(getTestIdFromQuestion(q) ?? "");
      if (!tId) continue;
      if (!map.has(tId)) {
        map.set(tId, { totalCount: 0, activeCount: 0 });
      }
      const stat = map.get(tId);
      if (stat.totalCount === 0) {
        stat.totalCount += 1;
        if (q.status === "active") stat.activeCount += 1;
      }
    }
    return map;
  }, [testsList, questions]);

  useEffect(() => {
    if (pendingUrlHydrationRef.current) return;
    if (!activeExamCategoryId && examCategories.length > 0) {
      const first = examCategories[0];
      setActiveExamCategoryId(first.categoryId || first.slug || first.id);
    }
  }, [activeExamCategoryId, examCategories]);

  useEffect(() => {
    if (pendingUrlHydrationRef.current) return;
    if (!activeExamCategoryId) {
      setActiveExamId("");
      return;
    }
    if (examsForActiveCategory.length === 0) {
      setActiveExamId("");
      return;
    }
    const stillValid = examsForActiveCategory.some((exam) =>
      idsEqual(exam.value, activeExamId),
    );
    if (!stillValid) {
      setActiveExamId(examsForActiveCategory[0].value);
    }
  }, [activeExamCategoryId, examsForActiveCategory, activeExamId]);

  useEffect(() => {
    const signature = `${activeCategory}|${activeExamCategoryId}|${activeExamId}|${activeStageId}`;
    if (pendingUrlHydrationRef.current) {
      prevFilterSignatureRef.current = signature;
      return;
    }
    if (prevFilterSignatureRef.current === null) {
      prevFilterSignatureRef.current = signature;
      return;
    }
    if (prevFilterSignatureRef.current === signature) return;
    prevFilterSignatureRef.current = signature;
    setSelectedSeries(null);
    setSelectedTest(null);
    setCurrentPage(1);
    setSelectedSection("all");
    setSelectedIds([]);
  }, [activeCategory, activeExamCategoryId, activeExamId, activeStageId]);

  // Auto-select first stage when exam changes and no stage is selected
  useEffect(() => {
    if (pendingUrlHydrationRef.current) return;
    if (!activeExamId) {
      setActiveStageId("");
      return;
    }
    if (stagesForActiveExam.length === 0) {
      setActiveStageId("");
      return;
    }
    const stillValid = stagesForActiveExam.some((stage) =>
      idsEqual(getEntityId(stage), activeStageId),
    );
    if (!stillValid) {
      setActiveStageId(getEntityId(stagesForActiveExam[0]));
    }
  }, [activeExamId, stagesForActiveExam, activeStageId]);

  useEffect(() => {
    setSelectedSection("all");
    setCurrentPage(1);
    setSelectedIds([]);
  }, [selectedTest]);

  useEffect(() => {
    setSelectedTestSubCategoryId("all");
    setSubCategoryLevel1("");
    setSubCategoryLevel2("");
    setSubCategoryLevel3("");
    setSubCategoryLevel4("");
    if (!pendingUrlHydrationRef.current) {
      setSelectedTest((prevTest) => {
        if (
          prevTest &&
          selectedSeries &&
          idsEqual(
            getTestSeriesIdFromTest(prevTest),
            getSeriesId(selectedSeries),
          )
        ) {
          return prevTest;
        }
        return null;
      });
    }
    setSelectedIds([]);
    resetTestForm();
    setShowTestBulkUpload(false);
  }, [
    selectedSeries,
    activeCategory,
    setSubCategoryLevel1,
    setSubCategoryLevel2,
    setSubCategoryLevel3,
    setSubCategoryLevel4,
  ]);

  const testsBySeriesId = useMemo(() => {
    const map = new Map();
    testsList.forEach((test) => {
      const seriesId = String(getTestSeriesIdFromTest(test) || "");
      if (!seriesId) return;
      if (!map.has(seriesId)) map.set(seriesId, []);
      map.get(seriesId).push(test);
    });
    return map;
  }, [testsList]);

  const editingTest = useMemo(
    () =>
      testsList.find((test) => idsEqual(getTestId(test), editingTestId)) ||
      null,
    [testsList, editingTestId],
  );

  useEffect(() => {
    if (!showTestForm || !editingTestId) return;
    if (!editingTest) {
      resetTestForm();
      return;
    }
    if (
      selectedSeries &&
      !idsEqual(
        getSeriesId(selectedSeries),
        getTestSeriesIdFromTest(editingTest),
      )
    ) {
      resetTestForm();
    }
  }, [showTestForm, editingTestId, editingTest, selectedSeries]);

  const filteredSeriesList = useMemo(() => {
    return testSeriesList.filter((series) => {
      const seriesId = String(getSeriesId(series) || "");
      const testsInSeries = testsBySeriesId.get(seriesId) || [];

      if (
        activeExamCategoryRefs.size > 0 &&
        !valueMatchesRefs(
          [getSeriesExamCategoryId(series)],
          activeExamCategoryRefs,
        )
      ) {
        return false;
      }

      if (
        activeExamRefs.size > 0 &&
        !valueMatchesRefs([getSeriesExamId(series)], activeExamRefs)
      ) {
        return false;
      }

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

      const linkedFromCategory = flatTestCategories.some(
        (category) =>
          categoryRecordMatchesRefs(category, activeTestCategoryRefs) &&
          categoryLinksSeries(category, seriesId),
      );
      return (
        linkedFromCategory ||
        seriesMatchesTestCategory(series, activeTestCategoryRefs, testsInSeries)
      );
    });
  }, [
    testSeriesList,
    testsBySeriesId,
    activeExamCategoryRefs,
    activeExamRefs,
    activeStageRefs,
    activeTestCategoryRefs,
    flatTestCategories,
  ]);

  const seriesTests = useMemo(() => {
    if (!selectedSeries) return [];
    const seriesId = String(getSeriesId(selectedSeries) || "");
    return testsList
      .filter((test) => {
        if (!idsEqual(getTestSeriesIdFromTest(test), seriesId)) return false;
        if (!recordMatchesTestCategory(test, activeTestCategoryRefs))
          return false;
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
          String(a.title || "").localeCompare(String(b.title || ""))
        );
      });
  }, [selectedSeries, testsList, activeTestCategoryRefs, activeStageRefs]);

  const testMatchesSubCategory = useCallback(
    (test, category, refs) => {
      if (recordMatchesTestCategory(test, refs)) return true;
      const seriesId = getSeriesId(selectedSeries);
      if (!category || !seriesId || !categoryLinksSeries(category, seriesId))
        return false;
      const matchesExplicitChild = activeTestSubCategories.some((child) =>
        recordMatchesTestCategory(
          test,
          buildCategorySelectionRefs(getEntityId(child), flatTestCategories),
        ),
      );
      return !matchesExplicitChild;
    },
    [selectedSeries, activeTestSubCategories, flatTestCategories],
  );

  const workspaceTests = useMemo(() => {
    if (selectedTestSubCategoryId === "all") return seriesTests;
    return seriesTests.filter((test) =>
      testMatchesSubCategory(
        test,
        selectedTestSubCategoryRecord,
        selectedTestSubCategoryRefs,
      ),
    );
  }, [
    seriesTests,
    selectedTestSubCategoryId,
    selectedTestSubCategoryRecord,
    selectedTestSubCategoryRefs,
    testMatchesSubCategory,
  ]);

  const testQuestions = useMemo(() => {
    if (!selectedTest) return [];
    const testId = String(getTestId(selectedTest) || "");
    const testDbId = String(selectedTest._id || selectedTest.id || "");
    const testPublicId = String(
      selectedTest.public_id || selectedTest.publicId || "",
    );

    return questions
      .filter((q) => {
        const qTestId = String(getTestIdFromQuestion(q) || "");
        const qRawTestId = String(q.testId || q.test_id || "");
        return (
          idsEqual(qTestId, testId) ||
          idsEqual(qTestId, testDbId) ||
          idsEqual(qTestId, testPublicId) ||
          idsEqual(qRawTestId, testId) ||
          idsEqual(qRawTestId, testDbId) ||
          idsEqual(qRawTestId, testPublicId)
        );
      })
      .sort((a, b) => {
        const aNumber = Number(a.questionNumber || a.question_number || 0);
        const bNumber = Number(b.questionNumber || b.question_number || 0);
        return (
          aNumber - bNumber ||
          String(getQuestionId(a) || "").localeCompare(
            String(getQuestionId(b) || ""),
          )
        );
      });
  }, [selectedTest, questions]);

  const sectionCounts = useMemo(() => {
    const counts = new Map();
    testQuestions.forEach((question) => {
      const section = question.section || "General";
      counts.set(section, (counts.get(section) || 0) + 1);
    });
    return counts;
  }, [testQuestions]);

  const filteredTestQuestions = useMemo(() => {
    if (selectedSection === "all") return testQuestions;
    return testQuestions.filter(
      (q) => (q.section || "General") === selectedSection,
    );
  }, [testQuestions, selectedSection]);

  // FIX BUG-011: Implement question pagination
  const paginatedQuestions = useMemo(() => {
    const start = (currentPage - 1) * QUESTIONS_PER_PAGE;
    return filteredTestQuestions.slice(start, start + QUESTIONS_PER_PAGE);
  }, [filteredTestQuestions, currentPage]);
  const totalPages = Math.ceil(
    filteredTestQuestions.length / QUESTIONS_PER_PAGE,
  );

  // Stats scoped to the active category
  const categoryStats = useMemo(() => {
    const matchingTests = testsList.filter((test) => {
      if (activeCategory === "live-tests") {
        return (
          test.isLive || recordMatchesTestCategory(test, activeTestCategoryRefs)
        );
      }
      return recordMatchesTestCategory(test, activeTestCategoryRefs);
    });
    const testsQuestionSum = matchingTests.reduce(
      (sum, t) =>
        sum +
        (t.totalQuestions ||
          t.total_questions ||
          t.linked_question_count ||
          t.questions ||
          0),
      0,
    );

    const total =
      testsQuestionSum > 0
        ? testsQuestionSum
        : questionStats?.overview?.total_questions ||
          totalCount ||
          questions.length;
    const active =
      matchingTests
        .filter(
          (t) =>
            t.status === "active" ||
            t.status === "published" ||
            t.isActive !== false,
        )
        .reduce(
          (sum, t) =>
            sum +
            (t.totalQuestions ||
              t.total_questions ||
              t.linked_question_count ||
              t.questions ||
              0),
          0,
        ) || total;
    const draft = matchingTests
      .filter((t) => t.status === "draft" || t.isActive === false)
      .reduce(
        (sum, t) => sum + (t.totalQuestions || t.total_questions || 0),
        0,
      );
    const mcq = total;

    return {
      total,
      active,
      draft,
      mcq,
    };
  }, [
    questions,
    testsList,
    activeTestCategoryRefs,
    activeCategory,
    totalCount,
    questionStats,
  ]);

  // Computed sections for Test Configuration Preview drawer
  const previewTestSections = useMemo(() => {
    if (!previewTest) return [];
    const previewTestId = previewTest.id || previewTest._id;
    const previewTestDbId = previewTest._id || previewTest.id;

    // 1. Direct sections array on test object
    if (
      Array.isArray(previewTest.sections) &&
      previewTest.sections.length > 0
    ) {
      return previewTest.sections.map((s) => ({
        name: s.name || s.title || s.subject || "General",
        questions:
          s.questions ||
          s.questionCount ||
          s.question_count ||
          s.expected_questions ||
          25,
      }));
    }

    // 2. Sections loaded from test_sections table
    const fromSectionsList = sections.filter(
      (s) =>
        idsEqual(s.test_id, previewTestId) ||
        idsEqual(s.testId, previewTestId) ||
        idsEqual(s.test_id, previewTestDbId) ||
        idsEqual(s.testId, previewTestDbId),
    );
    if (fromSectionsList.length > 0) {
      return fromSectionsList
        .sort(
          (a, b) =>
            (a.display_order || a.displayOrder || 0) -
            (b.display_order || b.displayOrder || 0),
        )
        .map((sec) => ({
          name: sec.name || sec.title || "General",
          questions:
            sec.question_count ||
            sec.questionCount ||
            sec.expected_questions ||
            sec.expectedQuestions ||
            25,
        }));
    }

    // 3. Aggregate directly from loaded questions
    const testQs = questions.filter(
      (q) =>
        idsEqual(q.testId || q.test_id, previewTestId) ||
        idsEqual(q.testId || q.test_id, previewTestDbId),
    );
    if (testQs.length > 0) {
      const secMap = {};
      testQs.forEach((q) => {
        const sec = q.section || q.subject || "General";
        secMap[sec] = (secMap[sec] || 0) + 1;
      });
      return Object.entries(secMap).map(([name, count]) => ({
        name,
        questions: count,
      }));
    }

    // 4. Default 4-section curriculum for standard SSC CGL / 100-question tier 1 tests
    const titleLower = String(
      previewTest.title || previewTest.name || "",
    ).toLowerCase();
    const totalQ =
      previewTest.totalQuestions || previewTest.total_questions || 100;
    if (
      totalQ === 100 ||
      titleLower.includes("cgl") ||
      titleLower.includes("tier 1") ||
      titleLower.includes("tier-1")
    ) {
      return [
        { name: "General Intelligence & Reasoning", questions: 25 },
        { name: "General Awareness", questions: 25 },
        { name: "Quantitative Aptitude", questions: 25 },
        { name: "English Comprehension", questions: 25 },
      ];
    }

    return [];
  }, [previewTest, sections, questions]);

  // Handlers
  const handleEdit = (question) => {
    const normalizedQ = normalizeQuestion(question);
    const questionOptions = Array.isArray(normalizedQ.options)
      ? normalizedQ.options
      : [];
    const paddedOptions =
      questionOptions.length > 0 ? questionOptions : ["", "", "", ""];
    const testId = normalizedQ.testId || normalizedQ.test_id || null;
    const testSeriesId =
      normalizedQ.testSeriesId || normalizedQ.test_series_id || null;
    setFormData({
      ...DEFAULT_FORM_DATA,
      ...normalizedQ,
      questionTextHi: normalizedQ.questionTextHi || "",
      directions: normalizedQ.directions || "",
      directionsHi: normalizedQ.directionsHi ?? normalizedQ.directions_hi ?? "",
      questionFormat:
        normalizedQ.questionFormat ?? normalizedQ.question_format ?? "",
      options: paddedOptions,
      optionsHi: normalizedQ.optionsHi || [],
      optionIds: getChoiceOptionIds(normalizedQ),
      explanationHi:
        normalizedQ.explanationHi ?? normalizedQ.explanation_hi ?? "",
      tags: normalizedQ.tags || [],
      subject: normalizedQ.subject || normalizedQ.subjectId || "",
      subjectId:
        normalizedQ.subjectId ??
        normalizedQ.subject_id ??
        (normalizedQ.subject && /^\d+$/.test(String(normalizedQ.subject))
          ? Number(normalizedQ.subject)
          : null),
      chapter:
        normalizedQ.chapter ||
        (normalizedQ.chapterId != null ? String(normalizedQ.chapterId) : ""),
      chapterId: normalizedQ.chapterId ?? null,
      topic:
        normalizedQ.topic ||
        (normalizedQ.topicId != null ? String(normalizedQ.topicId) : ""),
      topicId: normalizedQ.topicId ?? null,
      subtopicId: normalizedQ.subtopicId ?? null,
      section: normalizedQ.section || "",
      sectionId: normalizedQ.sectionId ?? normalizedQ.section_id ?? null,
      hint: normalizedQ.hint ?? "",
      expectedVersion: normalizedQ.version ?? 1,
      imageAssetId:
        normalizedQ.imageAssetId ?? normalizedQ.image_asset_id ?? null,
      imageUrl: normalizedQ.imageUrl || "",
      passageId: normalizedQ.passageId || null,
      questionNumber: normalizedQ.questionNumber || null,
      testId: testId,
      testSeriesId: testSeriesId,
    });
    setEditingId(normalizedQ._id || normalizedQ.id);
    setShowForm(true);
  };

  const handleSubmit = async (data) => {
    try {
      setSaving(true);
      const rawSubjectVal = String(data.subjectId ?? data.subject ?? "").trim();
      const matchedSubject = subjects.find((s) =>
        [s.id, s._id, s.slug, s.name, s.label]
          .filter((v) => v !== null && v !== undefined && v !== "")
          .some((v) => String(v).toLowerCase() === rawSubjectVal.toLowerCase()),
      );
      const resolvedSubjectId =
        data.subjectId ??
        (matchedSubject
          ? /^\d+$/.test(String(matchedSubject._id || matchedSubject.id))
            ? Number(matchedSubject._id || matchedSubject.id)
            : matchedSubject._id || matchedSubject.id
          : /^\d+$/.test(rawSubjectVal)
            ? Number(rawSubjectVal)
            : null);
      const resolvedSubjectLabel =
        matchedSubject?.name || matchedSubject?.label || data.subject || "";

      const resolvedSectionName =
        data.section || (selectedSection !== "all" ? selectedSection : "");
      const matchedSection = sections.find(
        (s) =>
          (data.sectionId != null &&
            String(s.id ?? s._id) === String(data.sectionId)) ||
          String(s.name || s.title || "").toLowerCase() ===
            String(resolvedSectionName).toLowerCase(),
      );
      const resolvedSectionId =
        data.sectionId ??
        (matchedSection
          ? /^\d+$/.test(String(matchedSection.id ?? matchedSection._id))
            ? Number(matchedSection.id ?? matchedSection._id)
            : (matchedSection.id ?? matchedSection._id)
          : null);

      const resolvedChapterId =
        data.chapterId ??
        (data.chapter && /^\d+$/.test(String(data.chapter))
          ? Number(data.chapter)
          : data.chapter || null);
      const resolvedTopicId =
        data.topicId ??
        (data.topic && /^\d+$/.test(String(data.topic))
          ? Number(data.topic)
          : data.topic || null);
      const resolvedCorrectOption =
        data.type === "msq"
          ? data.correctOption
          : data.type === "descriptive"
            ? (data.correctOption ?? null)
            : data.type === "numeric"
              ? data.correctOption != null &&
                String(data.correctOption).trim() !== ""
                ? String(data.correctOption).trim()
                : null
              : Number(data.correctOption);

      // Map frontend field names to backend - FIX BUG-016: No duplicate fields
      const payload = {
        questionText: data.questionText,
        questionTextHi: data.questionTextHi || "",
        directions: data.directions || "",
        directionsHi: data.directionsHi || "",
        questionFormat: data.questionFormat || "",
        type: data.type,
        category: data.category || activeCategory,
        categoryId: activeTestCategoryRecord
          ? getEntityId(activeTestCategoryRecord)
          : null,
        subject: resolvedSubjectLabel,
        subjectId: resolvedSubjectId,
        chapter: data.chapter,
        chapterId: resolvedChapterId,
        topic: data.topic,
        topicId: resolvedTopicId,
        subtopicId: data.subtopicId ?? null,
        section: resolvedSectionName,
        sectionId: resolvedSectionId,
        difficulty: data.difficulty,
        marks: data.marks,
        negativeMarks: data.negativeMarks,
        options: data.options,
        optionsHi: alignOptionTranslations(data.options || [], data.optionsHi),
        ...(editingId &&
          Array.isArray(data.optionIds) && {
            optionIds: (data.options || []).map(
              (_, index) => data.optionIds[index] ?? null,
            ),
          }),
        correctOption: resolvedCorrectOption,
        explanation: data.explanation,
        explanationHi: data.explanationHi ?? "",
        hint: data.hint ?? "",
        status: data.status,
        tags: data.tags,
        imageAssetId: data.imageAssetId || null,
        imageUrl: data.imageUrl || "",
        passageId: data.passageId || null,
        questionNumber: data.questionNumber || null,
        ...(editingId && data.expectedVersion != null
          ? { expectedVersion: Number(data.expectedVersion) }
          : {}),
      };

      // BUGFIX (first-option-marked-correct): reject saves where no correct
      // option is actually selected instead of coercing null/"" into index 0.
      // Descriptive questions allow optional model answer.
      if (
        data.type !== "msq" &&
        data.type !== "descriptive" &&
        (data.correctOption === null ||
          data.correctOption === undefined ||
          String(data.correctOption).trim() === "")
      ) {
        toast.error(
          data.type === "numeric"
            ? "Enter the numerical answer before saving"
            : "Select the correct option before saving",
        );
        setSaving(false);
        return;
      }

      // If editing, preserve existing test association from form data
      if (editingId) {
        if (data.testId) {
          payload.testId = data.testId;
        }
        if (data.testSeriesId) {
          payload.testSeriesId = data.testSeriesId;
        }
      }
      // If creating from a test drill-down view, associate with that test (+ series for reporting) (Q2)
      else if (selectedTest) {
        const testId = getTestId(selectedTest);
        payload.testId = testId;
        const sid =
          selectedTest.testSeriesId ??
          selectedTest.test_series_id ??
          selectedTest.seriesId ??
          selectedTest.series_id;
        if (sid != null && sid !== "") {
          payload.testSeriesId = sid;
        }
      }

      if (editingId) {
        await adminAPI.updateQuestion(editingId, payload);
        toast.success("Question updated successfully!");
      } else {
        await adminAPI.createQuestion(payload);
        toast.success("Question created successfully!");
      }

      if (selectedTest) {
        await reloadSelectedTestQuestions();
        await refreshTests();
      } else {
        await fetchQuestionsPage(page, searchTerm);
      }

      setShowForm(false);
      setEditingId(null);
      setFormData(DEFAULT_FORM_DATA);
    } catch (error) {
      logger.error("Failed to save question:", error);
      if (
        error.response?.status === 409 ||
        error.response?.data?.code === "VERSION_CONFLICT"
      ) {
        toast.error(
          error.response?.data?.message ||
            "Version conflict: this question was modified elsewhere. Refreshing...",
        );
        if (selectedTest) await reloadSelectedTestQuestions();
        else await fetchQuestionsPage(page, searchTerm);
      } else {
        toast.error(error.response?.data?.message || "Failed to save question");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    let undoClicked = false;
    const deletedQuestion = questions.find((q) => (q._id || q.id) === id);
    if (!deletedQuestion) return;
    const deletedIndex = questions.findIndex((q) => (q._id || q.id) === id);

    // Optimistically remove from UI
    setQuestions((prev) => prev.filter((q) => (q._id || q.id) !== id));

    // Show a toast with an Undo button and a 5-second timer
    const _toastId = toast(
      (t) => (
        <div className="flex items-center justify-between gap-4 py-1">
          <div className="flex flex-col text-left">
            <span className="text-sm font-semibold text-gray-900">
              Question moved to trash
            </span>
            <span className="text-xs text-gray-500">
              You can undo this within 5 seconds
            </span>
          </div>
          <button
            onClick={() => {
              undoClicked = true;
              toast.dismiss(t.id);
              // Restore back to UI at the original position
              setQuestions((prev) => {
                const next = [...prev];
                next.splice(
                  Math.min(deletedIndex, next.length),
                  0,
                  deletedQuestion,
                );
                return next;
              });
            }}
            className="px-2.5 py-1 text-xs font-bold text-indigo-600 hover:text-indigo-800 bg-indigo-50 hover:bg-indigo-100 rounded-md transition-colors shrink-0"
          >
            UNDO
          </button>
        </div>
      ),

      {
        duration: 5000,
        position: "bottom-right",
      },
    );

    deleteTimeoutRef.current = setTimeout(async () => {
      if (undoClicked) return;
      try {
        await adminAPI.deleteQuestion(id);
      } catch (error) {
        logger.error("Failed to delete question:", error);
        setQuestions((prev) => [...prev, deletedQuestion]);
        toast.error("Failed to delete question from server");
      }
    }, 5000);
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    const confirmed = await confirmOnce({
      title: "Confirm",
      message: `Delete ${selectedIds.length} selected questions?`,
      danger: true,
    });
    if (!confirmed) return;

    try {
      await adminAPI.bulkDeleteQuestions(selectedIds);
      setQuestions((prev) =>
        prev.filter((q) => !selectedIds.includes(q._id || q.id)),
      );
      setSelectedIds([]);
      toast.success(`${selectedIds.length} questions deleted`);
    } catch (error) {
      logger.error("Bulk delete failed:", error);
      toast.error("Failed to delete questions");
    }
  };

  const handleBulkDifficulty = async (newDifficulty) => {
    if (selectedIds.length === 0) return;
    const results = await Promise.allSettled(
      selectedIds.map((id) =>
        adminAPI.updateQuestion(id, { difficulty: newDifficulty }),
      ),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    const succeeded = results.length - failed;
    if (succeeded > 0) {
      setQuestions((prev) =>
        prev.map((q) =>
          selectedIds.includes(q._id || q.id)
            ? { ...q, difficulty: newDifficulty }
            : q,
        ),
      );
    }
    if (failed === 0) {
      const count = selectedIds.length;
      setSelectedIds([]);
      toast.success(
        `Updated difficulty to "${newDifficulty}" for ${count} questions`,
      );
    } else if (failed === results.length) {
      toast.error(`Failed to update ${failed} question(s)`);
    } else {
      toast.success(`${succeeded} updated, ${failed} failed`);
      setSelectedIds([]);
    }
    if (failed > 0) logger.error("Bulk difficulty partial failure:", results);
  };

  const handleToggleStatus = async (question) => {
    const newStatus = question.status === "active" ? "draft" : "active";

    try {
      await adminAPI.updateQuestion(question._id || question.id, {
        status: newStatus,
      });
      setQuestions((prev) =>
        prev.map((q) =>
          (q._id || q.id) === (question._id || question.id)
            ? { ...q, status: newStatus }
            : q,
        ),
      );
      toast.success(
        `Question ${newStatus === "active" ? "activated" : "deactivated"}!`,
      );
    } catch (error) {
      logger.error("Failed to toggle status:", error);
      toast.error("Failed to update status");
    }
  };

  const refreshTests = async () => {
    try {
      const testsRes = await adminAPI.getTests();
      const testsData = testsRes.data?.data || testsRes.data || [];
      setTestsList(Array.isArray(testsData) ? testsData : []);
    } catch (err) {
      logger.error("Failed to refresh tests list:", err);
    }
  };

  const getLinkedTestCategoryId = () => {
    if (selectedTestSubCategoryId !== "all") return selectedTestSubCategoryId;
    return activeTestCategoryRecord
      ? getEntityId(activeTestCategoryRecord)
      : null;
  };

  const resetTestForm = () => {
    setTestFormData(DEFAULT_TEST_FORM);
    setEditingTestId(null);
    setShowTestForm(false);
  };

  const openCreateTestForm = () => {
    const type =
      activeCategory === "pyp"
        ? "pyp"
        : activeCategory === "practice"
          ? "practice"
          : "mock";
    setTestFormData({ ...DEFAULT_TEST_FORM, type });
    setEditingTestId(null);
    setShowTestForm(true);
  };

  const openEditTestForm = (test) => {
    setTestFormData({
      ...DEFAULT_TEST_FORM,
      title: test.title || test.name || "",
      description: test.description || "",
      duration: test.duration || test.time_limit || 60,
      totalQuestions: test.totalQuestions || test.total_questions || 0,
      totalMarks: test.totalMarks || test.total_marks || 100,
      passingMarks: test.passingMarks || test.passing_marks || 33,
      negativeMarking: test.negativeMarking ?? test.negative_marking ?? 0.5,
      difficulty: test.difficulty || "medium",
      status: test.status || "draft",
      type:
        test.type ||
        (activeCategory === "pyp"
          ? "pyp"
          : activeCategory === "practice"
            ? "practice"
            : "mock"),
      tags: Array.isArray(test.tags) ? test.tags.join(", ") : test.tags || "",
      isPro: Boolean(test.isPro || test.is_pro),
      isComingSoon: Boolean(test.isComingSoon || test.is_coming_soon),
      isLive: Boolean(test.isLive || test.is_live),
    });
    setEditingTestId(getTestId(test));
    setShowTestForm(true);
  };

  const handleTestSubmit = async (event) => {
    event.preventDefault();
    if (!selectedSeries) return;
    try {
      setTestSaving(true);
      const seriesId = editingTest
        ? getTestSeriesIdFromTest(editingTest) || getSeriesId(selectedSeries)
        : getSeriesId(selectedSeries);
      const testCategoryId = editingTest
        ? (editingTest.testCategoryId ?? editingTest.test_category_id)
        : getLinkedTestCategoryId();
      const stageId = editingTest
        ? getStageIdFromTest(editingTest) || activeStageId || null
        : activeStageId || null;
      if (
        !isTestCategoryEligible(
          getTestCategoryRecord(testCategoryId, flatTestCategories),
          seriesId,
          getTestStageIds(
            stageId,
            editingTest?.stageIds ?? editingTest?.stage_ids,
          ),
          flatTestCategories,
        )
      ) {
        toast.error(
          "The test category is unavailable for the selected series and stages. Use Assessments to change the category or stage.",
        );
        return;
      }
      const baseSlug = (testFormData.title || "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      const payload = {
        title: testFormData.title,
        description: testFormData.description,
        slug: editingTestId ? undefined : `${baseSlug}-${Date.now()}`,
        test_series_id: seriesId,
        stage_id: stageId,
        category:
          getSeriesExamCategoryId(selectedSeries) || activeExamCategoryId || "",
        exam_id: getSeriesExamId(selectedSeries) || activeExamId || null,
        test_category_id: testCategoryId,
        type: testFormData.type,
        duration: Number(testFormData.duration) || 60,
        total_questions: Number(testFormData.totalQuestions) || 0,
        total_marks: Number(testFormData.totalMarks) || 0,
        passing_marks: Number(testFormData.passingMarks) || 0,
        negative_marking: Number(testFormData.negativeMarking) || 0,
        difficulty: testFormData.difficulty,
        status: testFormData.status || editingTest?.status || "draft",
        is_pro: Boolean(testFormData.isPro),
        is_coming_soon: Boolean(testFormData.isComingSoon),
        is_live: Boolean(testFormData.isLive),
        tags: testFormData.tags
          ? testFormData.tags
              .split(",")
              .map((tag) => tag.trim())
              .filter(Boolean)
          : [],
      };
      // Preserve explicit null on edit for clearable nullable FKs (stage_id, exam_id, test_category_id)
      Object.keys(payload).forEach((key) => {
        if (
          editingTestId &&
          payload[key] === null &&
          (key === "stage_id" ||
            key === "exam_id" ||
            key === "test_category_id")
        ) {
          return;
        }
        if (
          (key === "slug" || key.endsWith("_id") || key === "category") &&
          (payload[key] === undefined ||
            payload[key] === null ||
            payload[key] === "")
        ) {
          delete payload[key];
        }
      });

      if (editingTestId) {
        await adminAPI.updateTest(editingTestId, payload);
        toast.success("Test updated successfully");
      } else {
        await adminAPI.createTest(payload);
        toast.success("Test created successfully");
      }
      resetTestForm();
      await refreshTests();
    } catch (error) {
      logger.error("Failed to save test:", error);

      // Extract validation errors if present
      const validationErrors = error.response?.data?.error?.errors;
      if (
        validationErrors &&
        Array.isArray(validationErrors) &&
        validationErrors.length > 0
      ) {
        const errorMessages = validationErrors
          .map((e) => `${e.field}: ${e.message}`)
          .join(", ");
        toast.error(`Validation error: ${errorMessages}`);
      } else {
        toast.error(
          error.response?.data?.message ||
            error.message ||
            "Failed to save test",
        );
      }
    } finally {
      setTestSaving(false);
    }
  };

  const handleTestBulkUpload = async (file) => {
    if (!selectedSeries) return;
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("testSeriesId", String(getSeriesId(selectedSeries)));
      formData.append(
        "category",
        String(
          getSeriesExamCategoryId(selectedSeries) || activeExamCategoryId || "",
        ),
      );
      const bulkExamId = getSeriesExamId(selectedSeries) || activeExamId;
      if (bulkExamId) formData.append("examId", String(bulkExamId));
      if (activeStageId) formData.append("stageId", String(activeStageId));
      const testCategoryId = getLinkedTestCategoryId();
      if (testCategoryId)
        formData.append("testCategoryId", String(testCategoryId));
      const response = await adminAPI.bulkUploadTests(formData);
      const count = response.data?.data?.length || response.data?.count || 0;
      const skipped = response.data?.skipped || 0;
      toast.success(
        `${count} tests uploaded successfully${skipped > 0 ? `, ${skipped} skipped` : ""}`,
      );
      setShowTestBulkUpload(false);
      await refreshTests();
    } catch (error) {
      logger.error("Bulk test upload failed:", error);
      toast.error(error.response?.data?.message || "Failed to upload tests");
    }
  };

  // Bulk Import handler
  const handleBulkImport = async (file) => {
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("category", activeCategory);
      if (activeTestCategoryRecord) {
        formData.append(
          "categoryId",
          String(getEntityId(activeTestCategoryRecord)),
        );
      }
      if (selectedTest) {
        const testId = getTestId(selectedTest);
        formData.append("testId", String(testId));
        const sid = getTestSeriesIdFromTest(selectedTest);
        if (sid) formData.append("testSeriesId", String(sid));
      } else if (selectedSeries) {
        const sid = getSeriesId(selectedSeries);
        if (sid) formData.append("testSeriesId", String(sid));
      }
      if (selectedSection !== "all") {
        formData.append("section", selectedSection);
      }

      const response = await adminAPI.bulkUploadQuestions(formData);
      const count = response.data?.data?.length || response.data?.count || 0;
      const skipped = response.data?.skipped || 0;

      toast.success(
        `${count} questions uploaded successfully! ${skipped > 0 ? `${skipped} rows skipped.` : ""}`,
      );
      setShowBulkImport(false);

      // Refresh questions (paginated to avoid OOM)
      const res = await questionsAPI.getAll({ page: 1, limit: 50 });
      if (res.data?.success || Array.isArray(res.data?.data)) {
        const rawQuestions = res.data.data || res.data || [];
        setQuestions((prev) => {
          const map = new Map(prev.map((q) => [String(q._id || q.id), q]));
          (Array.isArray(rawQuestions) ? rawQuestions : []).forEach((r) => {
            const nq = normalizeQuestion(r);
            map.set(String(nq._id || nq.id), nq);
          });
          return Array.from(map.values());
        });
      }
    } catch (err) {
      logger.error("Bulk import failed:", err);
      const customErr = new Error(
        err.response?.data?.message || err.message || "Import failed",
      );
      customErr.skipDetails =
        err.response?.data?.skipDetails ||
        err.response?.data?.errors ||
        err.response?.data?.data?.errors;
      throw customErr;
    }
  };

  // Export handler (CSV or JSON)
  const handleExport = async (format = "csv") => {
    try {
      if (format === "json") {
        const res = await questionsAPI.getAll({
          page: 1,
          limit: 100,
          includeInactive: true,
          ...(selectedTest
            ? { testId: getTestId(selectedTest) }
            : { category: activeCategory }),
          ...(statusFilter !== "all" ? { status: statusFilter } : {}),
        });
        const rows = res.data?.data || [];
        const blob = new Blob([JSON.stringify(rows, null, 2)], {
          type: "application/json;charset=utf-8",
        });
        const url = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `questions_export_${Date.now()}.json`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.URL.revokeObjectURL(url);
        toast.success(`Exported ${rows.length} questions as JSON`);
        return;
      }

      const params = new URLSearchParams();
      if (selectedTest)
        params.append("testId", selectedTest._id || selectedTest.id);
      params.append("category", activeCategory);
      const response = await adminAPI.apiClient.get(
        `/admin/questions/export?${params.toString()}`,
        {
          responseType: "blob",
        },
      );

      const blob = new Blob([response.data], {
        type: "text/csv;charset=utf-8",
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `questions_export_${Date.now()}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      toast.success("Questions exported successfully!");
    } catch (err) {
      logger.error("Export failed:", err);
      toast.error("Failed to export questions");
    }
  };

  // Test-level placement handlers (Attach from Bank, Reorder, Detach without global delete)
  const handleAttachQuestions = async (questionIds) => {
    if (!selectedTest || !questionIds?.length) return;
    const testId = getTestId(selectedTest);
    try {
      await adminAPI.attachTestQuestions(testId, { questionIds });
      toast.success(`Attached ${questionIds.length} question(s) to test`);
      await reloadSelectedTestQuestions();
      await refreshTests();
    } catch (err) {
      logger.error("Failed to attach questions:", err);
      toast.error(err.response?.data?.message || "Failed to attach questions");
    }
  };

  const handleReorderQuestion = async (question, fromPosition, toPosition) => {
    if (!selectedTest) return;
    const testId = getTestId(selectedTest);
    const questionId = getQuestionId(question);
    try {
      await adminAPI.apiClient.put("/admin/questions/reorder", {
        testId,
        questionId,
        fromPosition,
        toPosition,
      });
      toast.success("Question order updated");
      await reloadSelectedTestQuestions();
    } catch (err) {
      logger.error("Failed to reorder question:", err);
      toast.error(err.response?.data?.message || "Failed to reorder question");
    }
  };

  const handleDetachQuestion = async (questionId) => {
    if (!selectedTest || !questionId) return;
    const confirmed = await confirmOnce({
      title: "Detach Question from Test",
      message:
        "Detach this question from the test? The question will remain in the question bank.",
      confirmText: "Detach",
    });
    if (!confirmed) return;
    const testId = getTestId(selectedTest);
    try {
      await adminAPI.detachTestQuestion(testId, questionId);
      toast.success("Question detached from test");
      await reloadSelectedTestQuestions();
      await refreshTests();
    } catch (err) {
      logger.error("Failed to detach question:", err);
      toast.error(err.response?.data?.message || "Failed to detach question");
    }
  };

  // Load trashed questions
  const loadTrashedQuestions = async () => {
    try {
      const res = await adminAPI.apiClient.get("/admin/trash", {
        params: { table: "questions" },
      });
      if (res.data?.success) {
        const items = res.data.data || [];
        setTrashedQuestions(
          items.filter(
            (item) =>
              item.table === "questions" ||
              item.collection === "questions" ||
              item.table_name === "questions",
          ),
        );
      }
    } catch (err) {
      logger.error("Failed to load trash:", err);
      toast.error("Failed to load trashed questions");
    }
  };

  // Restore question from trash
  const handleRestoreQuestion = async (id) => {
    try {
      await adminAPI.restoreTrashItem(id, "questions");
      toast.success("Question restored!");
      await loadTrashedQuestions();
      if (selectedTest) {
        await reloadSelectedTestQuestions();
      } else {
        await fetchQuestionsPage(page, searchTerm);
      }
    } catch (err) {
      logger.error("Restore failed:", err);
      toast.error(err.response?.data?.message || "Failed to restore question");
    }
  };

  const handleCategoryChange = (categoryId) => {
    setActiveCategory(categoryId);
    setSelectedSeries(null);
    setSelectedTest(null);
    setSelectedSection("all");
    setSelectedIds([]);
  };

  if (loading) {
    return <AssessmentCatalogSkeleton />;
  }

  // Breadcrumb labels
  const activeCatLabel =
    QUESTION_CATEGORIES.find((c) => c.id === activeCategory)?.label ||
    "Questions";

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
    examsForActiveCategory.find((exam) => idsEqual(exam.value, activeExamId))
      ?.fullName ||
    "Select exam";
  const selectedStageLabel =
    stages.find((stage) => idsEqual(getEntityId(stage), activeStageId))?.name ||
    "All Stages";

  const drillLevel = selectedTest
    ? "questions"
    : selectedSeries
      ? "tests"
      : "series";

  return (
    <div className="p-3 space-y-3.5 sm:space-y-4 pb-24 sm:pb-8">
      {/* Top bar: tabs */}
      {!showTrash && (
        <CategoryTabBar
          activeCategory={activeCategory}
          onCategoryChange={handleCategoryChange}
          categoryCounts={categoryCounts}
        />
      )}

      {/* Stats */}
      {!showTrash && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
          <StatsCard
            icon={FileText}
            label="Total Questions"
            value={categoryStats.total.toLocaleString()}
            color="indigo"
          />

          <StatsCard
            icon={CheckCircle}
            label="Active"
            value={categoryStats.active.toLocaleString()}
            color="green"
          />

          <StatsCard
            icon={Clock}
            label="Drafts"
            value={categoryStats.draft.toLocaleString()}
            color="yellow"
          />

          <StatsCard
            icon={Hash}
            label="MCQ Questions"
            value={categoryStats.mcq.toLocaleString()}
            color="purple"
          />
        </div>
      )}

      {/* Main Content */}
      <div className="w-full">
        {showTrash && (
          <div className="mb-6 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                  Trashed Questions
                </h2>
                <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                  {trashedQuestions.length} questions in trash
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTrash(false)}
                className="px-3 py-1.5 text-xs font-semibold border border-gray-300 dark:border-gray-600 rounded-lg text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
              >
                Back to Questions
              </button>
            </div>
            {trashedQuestions.length === 0 ? (
              <div className="p-8 text-center text-gray-500 dark:text-gray-400">
                <Trash2 className="w-12 h-12 mx-auto mb-3 text-gray-300 dark:text-gray-600" />
                <p className="font-medium">Trash is empty</p>
              </div>
            ) : (
              <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {trashedQuestions.map((item, idx) => {
                  const orig = item.original || item.data || {};
                  const titleText =
                    orig.questionText ||
                    orig.question_text ||
                    item.name ||
                    `Question #${item.id}`;
                  return (
                    <div
                      key={item.id || idx}
                      className="px-6 py-4 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p
                          className="text-sm font-medium text-gray-900 dark:text-white truncate max-w-md"
                          title={titleText}
                        >
                          {titleText}
                        </p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                          Deleted:{" "}
                          {item.deletedAt
                            ? new Date(item.deletedAt).toLocaleDateString()
                            : "Unknown"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRestoreQuestion(item.id)}
                        className="flex items-center gap-2 px-3 py-1.5 text-sm bg-green-50 dark:bg-green-950/30 text-green-700 dark:text-green-300 border border-green-200 dark:border-green-800 rounded-lg hover:bg-green-100 transition-colors cursor-pointer shrink-0"
                      >
                        <Save className="w-3.5 h-3.5" />
                        Restore
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Exam hierarchy filters */}
        {!showTrash && (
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
            examFiltersLoading={examFiltersLoading}
            selectedExamCategoryLabel={selectedExamCategoryLabel}
            selectedExamLabel={selectedExamLabel}
            selectedStageLabel={selectedStageLabel}
            selectedSeries={selectedSeries}
            activeCatLabel={activeCatLabel}
            selectedTestSubCategoryId={selectedTestSubCategoryId}
            selectedTestSubCategoryRecord={selectedTestSubCategoryRecord}
          />
        )}

        {!showTrash && (
          <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-xl border border-gray-200 shadow-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveViewMode("questions")}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                  activeViewMode === "questions"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-gray-600 hover:bg-gray-100"
                }`}
              >
                <ListFilter className="w-3.5 h-3.5" />
                Question Catalog
              </button>
              <button
                type="button"
                onClick={() => setActiveViewMode("audit")}
                className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                  activeViewMode === "audit"
                    ? "bg-rose-600 text-white shadow-xs"
                    : "text-gray-600 hover:bg-gray-100"
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                Audit & QA
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <select
                aria-label="Filter questions by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300"
              >
                <option value="all">Status: All (incl. Drafts)</option>
                <option value="active">Active</option>
                <option value="draft">Draft</option>
                <option value="archived">Archived</option>
              </select>
              <button
                type="button"
                onClick={() => setShowPassagesModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-colors cursor-pointer"
                title="Manage reading passages"
              >
                <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
                Passages
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowTrash(true);
                  loadTrashedQuestions();
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-colors cursor-pointer"
                title="View trashed questions"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                Trash
              </button>
              <button
                type="button"
                onClick={() => handleExport("csv")}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-colors cursor-pointer"
                title="Export questions as CSV"
              >
                <Download className="w-3.5 h-3.5 text-gray-500" />
                CSV
              </button>
              <button
                type="button"
                onClick={() => handleExport("json")}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-colors cursor-pointer"
                title="Export questions as JSON"
              >
                <Download className="w-3.5 h-3.5 text-gray-500" />
                JSON
              </button>
              <button
                type="button"
                onClick={() => setShowImportHistory(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-gray-200 dark:border-gray-700 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-300 transition-colors cursor-pointer"
                title="View import history and validation logs"
              >
                <History className="w-3.5 h-3.5 text-gray-500" />
                Import History
              </button>
              <button
                type="button"
                onClick={() => setShowBulkImport(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg transition-colors cursor-pointer"
              >
                Bulk Import
              </button>
            </div>
          </div>
        )}

        {/* Audit Mode Inspector */}
        {!showTrash && activeViewMode === "audit" && (
          <div className="mb-6">
            {testQuestionsLoading ? (
              <AuditViewSkeleton />
            ) : (
              <AuditQuestionsView
                questions={testQuestions.length > 0 ? testQuestions : questions}
                onEditQuestion={handleEdit}
              />
            )}
          </div>
        )}

        {/* ===== LEVEL 1: Test Series Grid (filtered by active category) ===== */}
        {!showTrash &&
          activeViewMode === "questions" &&
          drillLevel === "series" && (
            <SeriesDrillGrid
              seriesList={filteredSeriesList}
              seriesStatsMap={seriesStatsMap}
              onSelectSeries={setSelectedSeries}
            />
          )}

        {/* ===== LEVEL 2: Test Listing ===== */}
        {activeViewMode === "questions" && drillLevel === "tests" && (
          <TestListingDrill
            subCategoryOptionsLevel1={subCategoryOptionsLevel1}
            subCategoryOptionsLevel2={subCategoryOptionsLevel2}
            subCategoryOptionsLevel3={subCategoryOptionsLevel3}
            subCategoryLevel1={subCategoryLevel1}
            subCategoryLevel2={subCategoryLevel2}
            subCategoryLevel3={subCategoryLevel3}
            setSubCategoryLevel1={setSubCategoryLevel1}
            setSubCategoryLevel2={setSubCategoryLevel2}
            setSubCategoryLevel3={setSubCategoryLevel3}
            setSubCategoryLevel4={setSubCategoryLevel4}
            categoryLevelOptions={categoryLevelOptions}
            categoryPath={subCategoryPath}
            onCategoryPathChange={handleCategoryPathChange}
            setSelectedTestSubCategoryId={setSelectedTestSubCategoryId}
            seriesTests={seriesTests}
            getCategoryTestCount={getCategoryTestCount}
            getCategoryLabel={getCategoryLabel}
            workspaceTests={workspaceTests}
            testStatsMap={testStatsMap}
            onSelectTest={setSelectedTest}
            selectedSeries={selectedSeries}
          />
        )}

        {/* ===== LEVEL 3: Question Detail Cards ===== */}
        {activeViewMode === "questions" && drillLevel === "questions" && (
          <QuestionDetailList
            testQuestions={testQuestions}
            filteredTestQuestions={filteredTestQuestions}
            paginatedQuestions={paginatedQuestions}
            selectedSection={selectedSection}
            setSelectedSection={setSelectedSection}
            sectionCounts={sectionCounts}
            currentPage={currentPage}
            setCurrentPage={setCurrentPage}
            totalPages={totalPages}
            questionsPerPage={QUESTIONS_PER_PAGE}
            testQuestionsLoading={testQuestionsLoading}
            selectedIds={selectedIds}
            setSelectedIds={setSelectedIds}
            onBulkDifficulty={handleBulkDifficulty}
            onBulkDelete={handleBulkDelete}
            onQuestionPreview={handleQuestionPreview}
            onEditQuestion={handleEdit}
            onToggleStatus={handleToggleStatus}
            onDeleteQuestion={handleDelete}
            onAddQuestion={() => {
              resetForm();
              setShowForm(true);
            }}
            selectedTest={selectedTest}
          />
        )}

        <SeriesWorkspaceModal
          isOpen={!!selectedSeries}
          selectedSeries={selectedSeries}
          onClose={() => setSelectedSeries(null)}
          selectedExamCategoryLabel={selectedExamCategoryLabel}
          selectedExamLabel={selectedExamLabel}
          selectedStageLabel={selectedStageLabel}
          activeCatLabel={activeCatLabel}
          activeCategory={activeCategory}
          subCategoryOptionsLevel1={subCategoryOptionsLevel1}
          subCategoryOptionsLevel2={subCategoryOptionsLevel2}
          subCategoryOptionsLevel3={subCategoryOptionsLevel3}
          subCategoryOptionsLevel4={subCategoryOptionsLevel4}
          subCategoryLevel1={subCategoryLevel1}
          subCategoryLevel2={subCategoryLevel2}
          subCategoryLevel3={subCategoryLevel3}
          subCategoryLevel4={subCategoryLevel4}
          setSubCategoryLevel1={setSubCategoryLevel1}
          setSubCategoryLevel2={setSubCategoryLevel2}
          setSubCategoryLevel3={setSubCategoryLevel3}
          setSubCategoryLevel4={setSubCategoryLevel4}
          categoryLevelOptions={categoryLevelOptions}
          categoryPath={subCategoryPath}
          onCategoryPathChange={handleCategoryPathChange}
          setSelectedTestSubCategoryId={setSelectedTestSubCategoryId}
          seriesTests={seriesTests}
          getCategoryTestCount={getCategoryTestCount}
          getCategoryLabel={getCategoryLabel}
          workspaceTests={workspaceTests}
          selectedTest={selectedTest}
          setSelectedTest={setSelectedTest}
          resetTestForm={resetTestForm}
          openCreateTestForm={openCreateTestForm}
          openEditTestForm={openEditTestForm}
          handleTestPreview={handleTestPreview}
          setShowTestBulkUpload={setShowTestBulkUpload}
          setShowBulkImport={setShowBulkImport}
          onAddQuestion={() => {
            resetForm();
            setShowForm(true);
          }}
          handleBackToTests={handleBackToTests}
          selectedSection={selectedSection}
          setSelectedSection={setSelectedSection}
          setCurrentPage={setCurrentPage}
          currentPage={currentPage}
          testQuestions={testQuestions}
          sectionCounts={sectionCounts}
          filteredTestQuestions={filteredTestQuestions}
          testQuestionsLoading={testQuestionsLoading}
          paginatedQuestions={paginatedQuestions}
          questionsPerPage={QUESTIONS_PER_PAGE}
          handleQuestionPreview={handleQuestionPreview}
          handleEdit={handleEdit}
          openVersionHistory={openVersionHistory}
          handleDelete={handleDelete}
          onDetachQuestion={handleDetachQuestion}
          onReorderQuestion={handleReorderQuestion}
          onAttachQuestions={handleAttachQuestions}
          questions={questions}
        />

        <SimpleTestModal
          isOpen={showTestForm}
          editingTestId={editingTestId}
          selectedSeries={selectedSeries}
          activeStageId={activeStageId}
          selectedTestSubCategoryId={selectedTestSubCategoryId}
          testFormData={testFormData}
          setTestFormData={setTestFormData}
          handleTestSubmit={handleTestSubmit}
          resetTestForm={resetTestForm}
          testSaving={testSaving}
          selectedStageLabel={selectedStageLabel}
          activeCatLabel={activeCatLabel}
          selectedTestSubCategoryRecord={selectedTestSubCategoryRecord}
        />

        {showTestBulkUpload &&
          createPortal(
            <BulkImportModal
              isOpen={showTestBulkUpload}
              onClose={() => setShowTestBulkUpload(false)}
              onImport={handleTestBulkUpload}
              title="Bulk Create Tests"
              expectedColumns="title, duration, totalQuestions, totalMarks, difficulty, type, tags"
              context={{
                testTitle: selectedSeries?.title || selectedSeries?.name || "",
                section:
                  selectedTestSubCategoryRecord?.name ||
                  selectedTestSubCategoryRecord?.label ||
                  "All test subcategories",
              }}
            />,

            document.body,
          )}

        {/* Form Modal */}
        <QuestionForm
          isOpen={showForm}
          onClose={resetForm}
          onSubmit={handleSubmit}
          formData={formData}
          setFormData={setFormData}
          editingId={editingId}
          subjects={subjects}
          chapters={chapters}
          topics={topics}
          passages={passages}
          sections={sections}
          saving={saving}
          onOpenPassages={() => setShowPassagesModal(true)}
        />

        {/* Passages CRUD Modal */}
        <PassagesModal
          isOpen={showPassagesModal}
          onClose={() => setShowPassagesModal(false)}
          subjects={subjects}
          chapters={chapters}
          topics={topics}
          onPassagesChanged={refreshPassages}
          onSelectPassage={
            showForm
              ? (pid) =>
                  setFormData((prev) => ({
                    ...prev,
                    passageId: /^\d+$/.test(String(pid)) ? Number(pid) : pid,
                  }))
              : undefined
          }
        />

        {/* Bulk Import Modal */}
        <BulkImportModal
          isOpen={showBulkImport}
          onClose={() => setShowBulkImport(false)}
          onImport={handleBulkImport}
          context={{
            testTitle: selectedTest?.title || selectedTest?.name || "",
            section: selectedSection,
          }}
        />

        {/* Import History Modal */}
        <ImportHistoryModal
          isOpen={showImportHistory}
          onClose={() => setShowImportHistory(false)}
        />

        {/* Activity Log Modal */}
        <ActivityLogModal
          isOpen={showActivityLog}
          onClose={() => setShowActivityLog(false)}
        />

        {/* Close Main Content */}
      </div>

      {/* Question Preview Drawer (NF-02) */}
      <QuestionPreviewDrawer
        previewQuestion={previewQuestion}
        onClose={() => setPreviewQuestion(null)}
        onEdit={handleEdit}
      />

      {/* Question Version History Modal */}
      <QuestionVersionHistoryModal
        versionHistory={versionHistory}
        onClose={closeVersionHistory}
        onRestoreVersion={restoreVersion}
      />

      {/* Test Preview Drawer (NF-02) */}
      <TestPreviewDrawer
        previewTest={previewTest}
        selectedSeries={selectedSeries}
        previewTestSections={previewTestSections}
        onClose={() => setPreviewTest(null)}
        onEditTest={openEditTestForm}
      />
    </div>
  );
}

export default memo(QuestionsManager);
