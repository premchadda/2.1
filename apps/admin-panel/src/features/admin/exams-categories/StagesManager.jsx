import { useMemo, useState, useEffect, useCallback, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import { useSearchParams, useNavigate } from "react-router-dom";
import {
  Plus,
  Edit,
  Trash2,
  X,
  Check,
  ChevronRight,
  Layers,
  FileText,
  Link,
  Unlink,
  AlertTriangle,
  Zap,
  ListTree,
  CheckSquare,
  Square,
  RefreshCw,
} from "lucide-react";
import { adminAPI } from "../../../shared/lib/dataService.js";
import { coerceArray } from "../../../shared/utils/questionHelpers.js";
import { getCategoryPathLabel } from "../../../shared/utils/categoryHelpers.js";
import { useExamCategories } from "../../../shared/hooks/useExamCategories";
import { toast } from "react-hot-toast";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";

// Normalize IDs for comparison (handles integers, strings, and mixed types)
const normalizeId = (id) => {
  if (id === null || id === undefined || id === "") return null;
  const str = String(id).trim();
  const num = Number(str);
  return { str, num: Number.isNaN(num) ? null : num };
};

const parseIdsArray = coerceArray;

const idsMatch = (stageExamIds, targetExamId) => {
  if (
    targetExamId === null ||
    targetExamId === undefined ||
    targetExamId === ""
  )
    return false;
  const arr = parseIdsArray(stageExamIds);
  if (!arr || arr.length === 0) return false;

  const target = normalizeId(targetExamId);
  if (!target) return false;
  return arr.some((stageId) => {
    const normalized = normalizeId(stageId);
    if (!normalized) return false;
    return (
      normalized.str === target.str ||
      (normalized.num !== null &&
        target.num !== null &&
        normalized.num === target.num)
    );
  });
};

const examMatchesStage = (stageExamIds, exam) => {
  if (!exam) return false;
  return [exam.id, exam.examId, exam._id]
    .filter((v) => v !== null && v !== undefined && v !== "")
    .some((candidate) => idsMatch(stageExamIds, candidate));
};

export default function StagesManager() {
  const navigate = useNavigate();
  const {
    categories,
    examInfo,
    exams: _hookExams,
    loading: categoriesLoading,
  } = useExamCategories();
  const [stages, setStages] = useState([]);
  const [allStages, setAllStages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formStep, setFormStep] = useState(1);
  const [_hoveredStage, setHoveredStage] = useState(null);
  const [detailStageId, setDetailStageId] = useState(null);
  const [stageDetails, setStageDetails] = useState(null);
  const [detailsLoading, setDetailsLoading] = useState(false);

  // URL query sync with 'stages' (All Stages) as default tab
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const viewMode =
    tabParam === "series"
      ? "series"
      : tabParam === "relations"
        ? "relations"
        : "stages";

  const handleTabChange = useCallback(
    (newTab) => {
      setSelectedStages(new Set());
      if (newTab === "stages") {
        setSearchParams({});
      } else {
        setSearchParams({ tab: newTab });
      }
    },
    [setSearchParams],
  );

  // Tab state
  const [activeCategoryId, setActiveCategoryId] = useState(null);
  const [activeExamId, setActiveExamId] = useState(null);
  // Form-specific category filter & right-panel tab
  const [formActiveCategoryId, setFormActiveCategoryId] = useState(null);
  const [formRightTab, setFormRightTab] = useState("exams");
  const [categorySearchQuery, setCategorySearchQuery] = useState("");

  // Bulk selection state (S-04, S5 fix)
  const [selectedStages, setSelectedStages] = useState(new Set());
  const [bulkLinking, setBulkLinking] = useState(false);
  // FIX BUG [S-LOW]: Track bulk operation type for better loading feedback
  const [bulkOperationType, setBulkOperationType] = useState("");

  // Test series & test categories data
  const [testSeries, setTestSeries] = useState([]);
  const [testCategories, setTestCategories] = useState([]);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [nameError, setNameError] = useState("");

  const closeStageForm = () => {
    setShowForm(false);
    setEditingId(null);
    setFormData({
      name: "",
      slug: "",
      description: "",
      icon: "",
      order: 0,
      examIds: [],
      categoryIds: [],
      isActive: true,
    });
    setNameError("");
  };

  const fetchAllStages = async () => {
    await fetchStages();
  };

  const [formData, setFormData] = useState({
    name: "",
    slug: "",
    description: "",
    icon: "",
    order: 0,
    examIds: [],
    categoryIds: [], // S-02: Direct category linking
    isActive: true,
  });

  const errors = useMemo(() => {
    const next = {};
    if (!formData.name?.trim()) next.name = "Required";
    if (!formData.slug?.trim()) next.slug = "Required";
    return next;
  }, [formData]);

  // Derived: exams for the active category
  const examsInCategory = useMemo(() => {
    if (!activeCategoryId) return [];
    return (examInfo || [])
      .filter((e) => String(e.categoryId) === String(activeCategoryId))
      .sort(
        (a, b) =>
          (a.display_order ?? a.displayOrder ?? 0) -
          (b.display_order ?? b.displayOrder ?? 0),
      );
  }, [activeCategoryId, examInfo]);

  // Precomputed stage map to eliminate O(series * stages) find scans during render
  const stageMap = useMemo(() => {
    const map = new Map();
    for (const s of allStages) {
      const id = String(s._id || s.id || "");
      if (id) map.set(id, s);
    }
    return map;
  }, [allStages]);

  const activeExamObjInMemo = useMemo(
    () =>
      examsInCategory.find(
        (e) =>
          String(e.id || e.examId) === String(activeExamId) ||
          String(e.examId || "") === String(activeExamId),
      ),
    [examsInCategory, activeExamId],
  );

  // Derived: stages linked to the active exam
  const stagesForExam = useMemo(() => {
    if (!activeExamId) return [];
    return allStages.filter((s) =>
      activeExamObjInMemo
        ? examMatchesStage(s.examIds, activeExamObjInMemo)
        : idsMatch(s.examIds, activeExamId),
    );
  }, [activeExamId, activeExamObjInMemo, allStages]);

  // Derived: all stages NOT linked to the active exam (available to link)
  const unlinkedStages = useMemo(() => {
    if (!activeExamId) return [];
    return allStages.filter((s) =>
      activeExamObjInMemo
        ? !examMatchesStage(s.examIds, activeExamObjInMemo)
        : !idsMatch(s.examIds, activeExamId),
    );
  }, [activeExamId, activeExamObjInMemo, allStages]);

  // Stages with no linked exams at all (orphaned)
  const orphanedStages = useMemo(() => {
    return allStages.filter((s) => parseIdsArray(s.examIds).length === 0);
  }, [allStages]);

  const fetchStages = useCallback(async () => {
    try {
      setLoading(true);
      // FIX B2: Use adminAPI instead of direct fetch to ensure proper auth middleware
      const response = await adminAPI.getStages();
      if (response.data.success) {
        setStages(response.data.data);
        setAllStages(response.data.data);
      }
    } catch (error) {
      logger.error("Failed to fetch stages:", error);
      toast.error(error.response?.data?.message || "Failed to load stages");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStages();
  }, [fetchStages]);

  // Auto-select first category and first exam when data loads
  useEffect(() => {
    if (categories.length > 0 && !activeCategoryId) {
      const firstCatId = categories[0].categoryId || categories[0].id;
      setActiveCategoryId(firstCatId);
    }
  }, [categories, activeCategoryId]);

  useEffect(() => {
    if (examsInCategory.length > 0 && !activeExamId) {
      setActiveExamId(examsInCategory[0].id || examsInCategory[0].examId);
    } else if (examsInCategory.length > 0 && activeExamId) {
      // Check if current active exam is still in the category
      const stillValid = examsInCategory.some(
        (e) => String(e.id || e.examId) === String(activeExamId),
      );
      if (!stillValid) {
        setActiveExamId(examsInCategory[0].id || examsInCategory[0].examId);
      }
    } else if (examsInCategory.length === 0) {
      setActiveExamId(null);
    }
  }, [activeCategoryId, examsInCategory, activeExamId]);

  const fetchStageDetails = async (stageId, e) => {
    if (e) e.stopPropagation();
    setDetailStageId(stageId);
    setDetailsLoading(true);
    try {
      // FIX B3: Use adminAPI instead of direct fetch to ensure proper auth middleware
      const response = await adminAPI.apiClient.get(
        `/admin/stages/${stageId}/details`,
      );
      if (response.data.success) {
        setStageDetails(response.data.data);
      }
    } catch (error) {
      logger.error("Failed to fetch stage details:", error);
    } finally {
      setDetailsLoading(false);
    }
  };

  const closeDetailPopup = () => {
    setDetailStageId(null);
    setStageDetails(null);
  };

  // FIX ISSUE S-01: Link/unlink test series to stages in Test Series Relations tab
  const handleLinkStageToSeries = async (stageId, seriesId) => {
    try {
      const series = testSeries.find(
        (s) => String(s._id || s.id) === String(seriesId),
      );
      if (!series) return;
      const currentStages = parseIdsArray(
        series.stages || series.stageIds || [],
      );
      const alreadyLinked = currentStages.some(
        (s) => String(s) === String(stageId),
      );
      if (alreadyLinked) {
        toast.error("This stage is already linked to the series");
        return;
      }
      const updatedStages = [...currentStages, stageId];
      const response = await adminAPI.apiClient.put(
        `/admin/test-series/${seriesId}`,
        { stages: updatedStages },
      );
      if (response.data?.success) {
        toast.success("Stage linked to test series");
        fetchTestSeries();
        fetchStages();
      } else {
        toast.error(response.data?.message || "Failed to link stage to series");
      }
    } catch (error) {
      logger.error("Failed to link stage to series:", error);
      toast.error(
        error.response?.data?.message || "Failed to link stage to series",
      );
    }
  };

  const handleUnlinkStageFromSeries = async (stageId, seriesId) => {
    try {
      const series = testSeries.find(
        (s) => String(s._id || s.id) === String(seriesId),
      );
      if (!series) return;
      const currentStages = parseIdsArray(
        series.stages || series.stageIds || [],
      );
      const updatedStages = currentStages.filter(
        (s) => String(s) !== String(stageId),
      );
      const response = await adminAPI.apiClient.put(
        `/admin/test-series/${seriesId}`,
        { stages: updatedStages },
      );
      if (response.data?.success) {
        toast.success("Stage unlinked from test series");
        fetchTestSeries();
        fetchStages();
      } else {
        toast.error(
          response.data?.message || "Failed to unlink stage from series",
        );
      }
    } catch (error) {
      logger.error("Failed to unlink stage from series:", error);
      toast.error(
        error.response?.data?.message || "Failed to unlink stage from series",
      );
    }
  };

  const _saveStage = async () => {
    try {
      const exists = stages.some(
        (s) =>
          s._id !== editingId &&
          s.name?.toLowerCase() === formData.name?.toLowerCase(),
      );
      if (exists) {
        setNameError("A stage with this name already exists");
        return;
      }

      let response;
      if (editingId) {
        response = await adminAPI.updateStage(editingId, formData);
      } else {
        response = await adminAPI.createStage(formData);
      }

      if (response.data?.success) {
        toast.success(editingId ? "Updated!" : "Created!");
        closeStageForm();
        fetchStages();
        fetchAllStages();
      }
    } catch (error) {
      logger.error("Failed to save:", error);
      toast.error("Failed to save");
    }
  };

  const getLinkedExamNames = (stage) => {
    const arr = parseIdsArray(stage.examIds);
    if (arr.length === 0) return [];
    return (examInfo || [])
      .filter((exam) => examMatchesStage(arr, exam))
      .sort(
        (a, b) =>
          (a.display_order ?? a.displayOrder ?? 0) -
          (b.display_order ?? b.displayOrder ?? 0),
      )
      .map((exam) => exam.title || exam.name);
  };

  const [newlyCreatedStageId, setNewlyCreatedStageId] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (Object.keys(errors).length > 0) return;

    const exists = stages.some(
      (s) =>
        String(s._id || s.id) !== String(editingId || "") &&
        s.name?.toLowerCase() === formData.name?.toLowerCase(),
    );
    if (exists) {
      setNameError("A stage with this name already exists");
      return;
    }

    try {
      if (editingId) {
        await adminAPI.updateStage(editingId, formData);
      } else {
        const response = await adminAPI.createStage(formData);
        // Store the newly created stage ID to offer "Assign Tests" shortcut (S4 fix)
        // FIX ISSUE S-03: Handle various backend response structures for stage ID
        if (response.data && response.data.data) {
          const newData = response.data.data;
          const newId =
            newData._id ||
            newData.id ||
            newData.stageId ||
            newData.stage_id ||
            newData._id;
          if (newId) {
            setNewlyCreatedStageId(newId);
          }
        }
      }
      toast.success(editingId ? "Updated!" : "Created!");
      fetchStages();
      resetForm();
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to save");
    }
  };

  const handleAssignTestsToStage = (stageId) => {
    navigate(
      `/admin/tests?stageId=${encodeURIComponent(stageId)}&assignMode=true`,
    );
  };

  // Clear newly created stage after user sees the option
  useEffect(() => {
    if (newlyCreatedStageId) {
      const timer = setTimeout(() => setNewlyCreatedStageId(null), 30000);
      return () => clearTimeout(timer);
    }
  }, [newlyCreatedStageId]);

  const handleEdit = (stage) => {
    setFormData({
      name: stage.name || "",
      slug: stage.slug || "",
      description: stage.description || "",
      icon: stage.icon || "",
      order: stage.order ?? stage.order_index ?? stage.display_order ?? 0,
      examIds: parseIdsArray(
        stage.examIds ||
          stage.exam_ids ||
          (stage.exam_id != null ? [stage.exam_id] : []),
      ).map(String),
      categoryIds: parseIdsArray(
        stage.categoryIds || stage.category_ids || [],
      ).map(String),
      isActive:
        stage.isActive !== undefined
          ? stage.isActive
          : stage.is_active !== undefined
            ? stage.is_active
            : true,
    });
    setEditingId(stage._id || stage.id);
    setFormStep(1);
    setFormRightTab("exams");
    setCategorySearchQuery("");
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    const confirmed = await confirmOnce({
      title: "Delete Stage",
      message: "Delete this stage?",
      confirmText: "Delete",
      confirmStyle: "danger",
    });
    if (!confirmed) return;
    try {
      await adminAPI.deleteStage(id);
      toast.success("Stage deleted");
      fetchStages();
    } catch (error) {
      logger.error("Failed to delete:", error);
      toast.error(error.response?.data?.message || "Failed to delete");
    }
  };

  // Link a stage to the currently active exam
  const handleLinkStage = async (stageId) => {
    if (!activeExamId) return;
    const stage = allStages.find(
      (s) => String(s._id || s.id) === String(stageId),
    );
    if (!stage) return;

    const currentExamIds = parseIdsArray(stage.examIds);

    // Normalize activeExamId - convert to number if it's numeric, otherwise keep as string
    let examIdToLink = activeExamId;
    const numVal = Number(activeExamId);
    if (!Number.isNaN(numVal)) {
      examIdToLink = numVal;
    }

    // Check if already linked (avoid duplicates)
    const alreadyLinked = currentExamIds.some((id) => {
      if (typeof id === "number" && typeof examIdToLink === "number") {
        return id === examIdToLink;
      }
      return String(id) === String(examIdToLink);
    });

    if (alreadyLinked) {
      toast.error("This stage is already linked to the selected exam");
      return;
    }

    const updatedExamIds = [...currentExamIds, examIdToLink];

    try {
      await adminAPI.updateStage(stageId, { examIds: updatedExamIds });
      toast.success("Stage linked to exam");
      fetchStages();
    } catch (error) {
      logger.error("Failed to link stage:", error);
      toast.error(error.response?.data?.message || "Failed to link stage");
    }
  };

  // Unlink a stage from the currently active exam
  const handleUnlinkStage = async (stageId) => {
    if (!activeExamId) return;
    const stage = allStages.find(
      (s) => String(s._id || s.id) === String(stageId),
    );
    if (!stage) return;

    const currentExamIds = parseIdsArray(stage.examIds);

    // Normalize activeExamId for comparison
    let examIdToUnlink = activeExamId;
    const numVal = Number(activeExamId);
    if (!Number.isNaN(numVal)) {
      examIdToUnlink = numVal;
    }

    const updatedExamIds = currentExamIds.filter((id) => {
      if (typeof id === "number" && typeof examIdToUnlink === "number") {
        return id !== examIdToUnlink;
      }
      return String(id) !== String(examIdToUnlink);
    });

    try {
      await adminAPI.updateStage(stageId, { examIds: updatedExamIds });
      toast.success("Stage unlinked from exam");
      fetchStages();
    } catch (error) {
      logger.error("Failed to unlink stage:", error);
      toast.error(error.response?.data?.message || "Failed to unlink stage");
    }
  };

  const resetForm = () => {
    setFormData({
      name: "",
      slug: "",
      description: "",
      icon: "",
      order: 0,
      examIds: [],
      categoryIds: [],
      isActive: true,
    });
    setEditingId(null);
    setShowForm(false);
    setFormStep(1);
    setFormActiveCategoryId(null);
    setFormRightTab("exams");
    setCategorySearchQuery("");
    setNameError("");
  };

  const openCreateModal = () => {
    resetForm();
    setShowForm(true);
  };

  // Fetch test series & test categories for relations and stage category linking
  const fetchTestSeries = useCallback(async () => {
    try {
      setSeriesLoading(true);
      const response = await adminAPI.apiClient.get("/admin/test-series", {
        params: { includeInactive: true },
      });
      if (response.data.success) {
        setTestSeries(response.data.data || []);
      }
    } catch (error) {
      logger.error("Failed to fetch test series:", error);
      toast.error("Failed to fetch test series");
      setTestSeries([]);
    } finally {
      setSeriesLoading(false);
    }
  }, []);

  const fetchTestCategories = useCallback(async () => {
    try {
      const response = await adminAPI.getTestCategories({
        includeInactive: true,
        limit: 500,
      });
      if (response.data?.success) {
        setTestCategories(response.data.data || []);
      }
    } catch (error) {
      logger.error("Failed to fetch test categories for stages:", error);
    }
  }, []);

  // Load test series & categories on initial mount so KPI, counts, and selectors are accurate
  const seriesLoadedRef = useRef(false);
  useEffect(() => {
    if (!seriesLoadedRef.current) {
      seriesLoadedRef.current = true;
      fetchTestSeries();
      fetchTestCategories();
    }
  }, [fetchTestSeries, fetchTestCategories]);

  // Bulk operations (S-04 fix)
  const toggleStageSelection = useCallback((stageId) => {
    const key = String(stageId);
    setSelectedStages((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const selectAllStages = useCallback(() => {
    if (viewMode === "stages") {
      if (selectedStages.size === allStages.length) {
        setSelectedStages(new Set());
      } else {
        setSelectedStages(new Set(allStages.map((s) => String(s._id || s.id))));
      }
    } else if (viewMode === "relations") {
      if (selectedStages.size === stagesForExam.length) {
        setSelectedStages(new Set());
      } else {
        setSelectedStages(
          new Set(stagesForExam.map((s) => String(s._id || s.id))),
        );
      }
    }
  }, [allStages, stagesForExam, selectedStages.size, viewMode]);

  const handleBulkLinkStages = useCallback(async () => {
    if (!activeExamId || selectedStages.size === 0) return;

    let examIdToLink = activeExamId;
    const numVal = Number(activeExamId);
    if (!Number.isNaN(numVal)) {
      examIdToLink = numVal;
    }

    try {
      setBulkLinking(true);
      setBulkOperationType("link");
      const stageIds = [...selectedStages];
      const results = await Promise.allSettled(
        stageIds.map(async (stageId) => {
          const stage = allStages.find(
            (s) => String(s._id || s.id) === String(stageId),
          );
          if (!stage) throw new Error("Stage not found");
          const currentExamIds = parseIdsArray(stage.examIds);
          const alreadyLinked = currentExamIds.some((id) => {
            if (typeof id === "number" && typeof examIdToLink === "number")
              return id === examIdToLink;
            return String(id) === String(examIdToLink);
          });
          if (alreadyLinked) return "already";
          const updatedExamIds = [...currentExamIds, examIdToLink];
          await adminAPI.updateStage(stageId, { examIds: updatedExamIds });
          return "linked";
        }),
      );
      const successCount = results.filter(
        (r) => r.status === "fulfilled",
      ).length;
      const failedCount = results.filter((r) => r.status === "rejected").length;
      results
        .filter((r) => r.status === "rejected")
        .forEach((r) => logger.error("Failed to link stage:", r.reason));

      setSelectedStages(new Set());
      await fetchStages();
      toast.success(
        `Bulk link complete: ${successCount} linked, ${failedCount} failed.`,
      );
    } catch (error) {
      logger.error("Bulk link Error:", error);
      toast.error("Bulk link operation failed.");
    } finally {
      setBulkLinking(false);
      setBulkOperationType("");
    }
  }, [activeExamId, selectedStages, allStages, fetchStages]);

  const handleBulkUnlinkStages = useCallback(async () => {
    if (!activeExamId || selectedStages.size === 0) return;

    let examIdToUnlink = activeExamId;
    const numVal = Number(activeExamId);
    if (!Number.isNaN(numVal)) {
      examIdToUnlink = numVal;
    }

    try {
      setBulkLinking(true);
      setBulkOperationType("unlink");
      const stageIds = [...selectedStages];
      const results = await Promise.allSettled(
        stageIds.map(async (stageId) => {
          const stage = allStages.find(
            (s) => String(s._id || s.id) === String(stageId),
          );
          if (!stage) throw new Error("Stage not found");
          const currentExamIds = parseIdsArray(stage.examIds);
          const updatedExamIds = currentExamIds.filter((id) => {
            if (typeof id === "number" && typeof examIdToUnlink === "number")
              return id !== examIdToUnlink;
            return String(id) !== String(examIdToUnlink);
          });
          await adminAPI.updateStage(stageId, { examIds: updatedExamIds });
          return "unlinked";
        }),
      );
      const successCount = results.filter(
        (r) => r.status === "fulfilled",
      ).length;
      const failedCount = results.filter((r) => r.status === "rejected").length;
      results
        .filter((r) => r.status === "rejected")
        .forEach((r) => logger.error("Failed to unlink stage:", r.reason));

      setSelectedStages(new Set());
      await fetchStages();
      toast.success(
        `Bulk unlink complete: ${successCount} unlinked, ${failedCount} failed.`,
      );
    } catch (error) {
      logger.error("Bulk unlink Error:", error);
      toast.error("Bulk unlink operation failed.");
    } finally {
      setBulkLinking(false);
      setBulkOperationType("");
    }
  }, [activeExamId, selectedStages, allStages, fetchStages]);

  // Quick link for orphaned stages (S-05 fix)
  const handleQuickLinkOrphan = useCallback(
    async (stageId, targetExamId) => {
      try {
        let examIdToLink;
        const numVal = Number(targetExamId);
        if (!Number.isNaN(numVal)) {
          examIdToLink = numVal;
        } else {
          examIdToLink = targetExamId || activeExamId;
        }
        if (!examIdToLink) return;

        const stage = allStages.find(
          (s) => String(s._id || s.id) === String(stageId),
        );
        if (!stage) return;

        const currentExamIds = parseIdsArray(stage.examIds);
        const alreadyLinked = currentExamIds.some((id) => {
          if (typeof id === "number" && typeof examIdToLink === "number")
            return id === examIdToLink;
          return String(id) === String(examIdToLink);
        });
        if (alreadyLinked) {
          await fetchStages();
          return;
        }

        const updatedExamIds = [...currentExamIds, examIdToLink];
        await adminAPI.updateStage(stageId, { examIds: updatedExamIds });
        toast.success("Stage linked to exam");
        await fetchStages();
      } catch (error) {
        logger.error("Quick link failed:", error);
        toast.error("Quick link failed.");
      }
    },
    [allStages, activeExamId, fetchStages],
  );

  const handleBulkToggleActive = useCallback(
    async (nextActive) => {
      if (selectedStages.size === 0) return;
      try {
        setBulkLinking(true);
        setBulkOperationType(nextActive ? "activate" : "deactivate");
        const stageIds = [...selectedStages];
        const results = await Promise.allSettled(
          stageIds.map((id) =>
            adminAPI.updateStage(id, { isActive: nextActive }),
          ),
        );
        const successCount = results.filter(
          (r) => r.status === "fulfilled",
        ).length;
        const failedCount = results.filter(
          (r) => r.status === "rejected",
        ).length;
        results
          .filter((r) => r.status === "rejected")
          .forEach((r) => logger.error("Bulk status update failed:", r.reason));
        setSelectedStages(new Set());
        await fetchStages();
        if (failedCount > 0) {
          toast.error(
            `Updated ${successCount} stage(s), ${failedCount} failed.`,
          );
        } else {
          toast.success(
            `${successCount} stage(s) ${nextActive ? "activated" : "deactivated"}.`,
          );
        }
      } catch (error) {
        logger.error("Bulk status update failed:", error);
        toast.error("Bulk status update failed.");
      } finally {
        setBulkLinking(false);
        setBulkOperationType("");
      }
    },
    [selectedStages, fetchStages],
  );

  const handleBulkDeleteStages = useCallback(async () => {
    if (selectedStages.size === 0) return;
    const confirmed = await confirmOnce({
      title: "Delete Selected Stages",
      message: `Delete ${selectedStages.size} selected stage(s)? Stages linked to tests or categories may be skipped by server checks.`,
      confirmText: "Delete Selected",
      confirmStyle: "danger",
    });
    if (!confirmed) return;

    try {
      setBulkLinking(true);
      setBulkOperationType("delete");
      const stageIds = [...selectedStages];
      const results = await Promise.allSettled(
        stageIds.map((id) => adminAPI.deleteStage(id)),
      );
      const successCount = results.filter(
        (r) => r.status === "fulfilled",
      ).length;
      const failed = results.filter((r) => r.status === "rejected");
      failed.forEach((r) =>
        logger.error("Bulk stage delete failed:", r.reason),
      );
      setSelectedStages(new Set());
      await fetchStages();
      if (failed.length > 0) {
        toast.error(
          `Deleted ${successCount} stage(s); ${failed.length} could not be deleted.`,
        );
      } else {
        toast.success(`Deleted ${successCount} stage(s).`);
      }
    } catch (error) {
      logger.error("Bulk delete failed:", error);
      toast.error("Bulk delete failed.");
    } finally {
      setBulkLinking(false);
      setBulkOperationType("");
    }
  }, [selectedStages, fetchStages]);

  const handleSyncExamIds = useCallback(async () => {
    try {
      setBulkLinking(true);
      setBulkOperationType("sync");
      const response = await adminAPI.apiClient.post(
        "/admin/stages/sync-exam-ids",
      );
      toast.success(
        response.data?.message || "Synced exam stage_ids successfully.",
      );
      await fetchStages();
    } catch (error) {
      logger.error("Failed to sync exam stage_ids:", error);
      toast.error(
        error.response?.data?.message || "Failed to sync exam stage_ids.",
      );
    } finally {
      setBulkLinking(false);
      setBulkOperationType("");
    }
  }, [fetchStages]);

  const isCategorySelected = (categoryId) =>
    idsMatch(formData.categoryIds, categoryId);

  const toggleCategory = (categoryId) => {
    const target = normalizeId(categoryId);
    if (!target || !target.str) return;
    if (isCategorySelected(categoryId)) {
      setFormData({
        ...formData,
        categoryIds: formData.categoryIds.filter((id) => {
          const normalized = normalizeId(id);
          if (!normalized) return true;
          return !(
            normalized.str === target.str ||
            (normalized.num !== null &&
              target.num !== null &&
              normalized.num === target.num)
          );
        }),
      });
    } else {
      setFormData({
        ...formData,
        categoryIds: [...formData.categoryIds, target.str],
      });
    }
  };

  const isExamSelected = (examId) => {
    return idsMatch(formData.examIds, examId);
  };

  const toggleExam = (examId) => {
    const target = normalizeId(examId);
    if (!target || !target.str) return;

    if (isExamSelected(examId)) {
      setFormData({
        ...formData,
        examIds: formData.examIds.filter((id) => {
          const normalized = normalizeId(id);
          if (!normalized) return true;
          const isMatch =
            normalized.str === target.str ||
            (normalized.num !== null &&
              target.num !== null &&
              normalized.num === target.num);
          return !isMatch;
        }),
      });
    } else {
      setFormData({ ...formData, examIds: [...formData.examIds, target.str] });
    }
  };

  const _getFilteredExams = () => {
    let exams = examInfo || [];
    if (activeCategoryId) {
      exams = exams.filter(
        (e) => String(e.categoryId) === String(activeCategoryId),
      );
    }
    return exams.sort(
      (a, b) =>
        (a.display_order ?? a.displayOrder ?? 0) -
        (b.display_order ?? b.displayOrder ?? 0),
    );
  };

  // Form-specific exam filter using separate formActiveCategoryId state
  const getFormFilteredExams = () => {
    let exams = examInfo || [];
    if (formActiveCategoryId) {
      exams = exams.filter(
        (e) => String(e.categoryId) === String(formActiveCategoryId),
      );
    }
    return exams.sort(
      (a, b) =>
        (a.display_order ?? a.displayOrder ?? 0) -
        (b.display_order ?? b.displayOrder ?? 0),
    );
  };

  const stageIcons = [
    "",
    "📋",
    "📝",
    "💻",
    "⚡",
    "🖥️",
    "📄",
    "⭐",
    "🎯",
    "📑",
    "🏅",
    "📚",
  ];

  const linkedSeriesCount = useMemo(
    () =>
      testSeries.filter(
        (s) => parseIdsArray(s.stages || s.stageIds || []).length > 0,
      ).length,
    [testSeries],
  );

  const sortedTestCategories = useMemo(() => {
    const q = categorySearchQuery.trim().toLowerCase();
    return [...testCategories]
      .filter((cat) => {
        if (!q) return true;
        const catId = cat._id || cat.id;
        const pathLabel = getCategoryPathLabel(
          catId,
          testCategories,
        ).toLowerCase();
        return (
          pathLabel.includes(q) ||
          (cat.name || "").toLowerCase().includes(q) ||
          (cat.slug || "").toLowerCase().includes(q)
        );
      })
      .sort(
        (a, b) =>
          (a.displayOrder ?? a.order ?? 0) - (b.displayOrder ?? b.order ?? 0),
      );
  }, [testCategories, categorySearchQuery]);

  if (loading || categoriesLoading) {
    return (
      <div
        className="p-3 sm:p-5 pb-24 sm:pb-8 max-w-7xl mx-auto space-y-4"
        role="status"
        aria-busy="true"
        aria-label="Loading stages"
      >
        <div className="flex items-center justify-between gap-2 p-1.5 bg-white dark:bg-gray-800/90 rounded-2xl border border-gray-100 dark:border-gray-700/80">
          <div className="flex items-center gap-1.5 overflow-hidden">
            <div
              className="skeleton-enhanced h-9 w-28 rounded-xl shrink-0"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-9 w-36 rounded-xl shrink-0"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-9 w-40 rounded-xl shrink-0"
              aria-hidden="true"
            />
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <div
              className="skeleton-enhanced h-8 w-20 rounded-xl"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-8 w-24 rounded-xl"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white dark:bg-gray-900 p-2.5 sm:p-3.5 rounded-2xl border border-gray-100 dark:border-gray-800 space-y-2"
            >
              <div className="flex items-center justify-between">
                <div
                  className="skeleton-enhanced h-3 w-20 rounded"
                  aria-hidden="true"
                />
                <div
                  className="skeleton-enhanced w-6 h-6 sm:w-7 sm:h-7 rounded-lg"
                  aria-hidden="true"
                />
              </div>
              <div
                className="skeleton-enhanced h-6 w-12 rounded"
                aria-hidden="true"
              />
              <div
                className="skeleton-enhanced h-3 w-24 rounded"
                aria-hidden="true"
              />
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-2.5">
          {[0, 1, 2, 3, 4].map((row) => (
            <div
              key={row}
              className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700/80 p-3 sm:p-4 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div
                  className="skeleton-enhanced w-4 h-4 sm:w-5 sm:h-5 rounded shrink-0"
                  aria-hidden="true"
                />
                <div
                  className="skeleton-enhanced w-6 h-6 sm:w-7 sm:h-7 rounded-lg shrink-0"
                  aria-hidden="true"
                />
                <div
                  className="skeleton-enhanced w-8 h-8 sm:w-10 sm:h-10 rounded-xl shrink-0"
                  aria-hidden="true"
                />
                <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
                  <div
                    className="skeleton-enhanced h-4 w-36 rounded"
                    aria-hidden="true"
                  />
                  <div
                    className="skeleton-enhanced h-4 w-20 rounded"
                    aria-hidden="true"
                  />
                  <div
                    className="skeleton-enhanced h-4 w-14 rounded"
                    aria-hidden="true"
                  />
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <div
                  className="skeleton-enhanced w-8 h-8 rounded-xl"
                  aria-hidden="true"
                />
                <div
                  className="skeleton-enhanced w-8 h-8 rounded-xl"
                  aria-hidden="true"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const activeExamObj = examsInCategory.find(
    (e) => String(e.id || e.examId) === String(activeExamId),
  );

  const bulkOverlayTitle =
    bulkOperationType === "link"
      ? "Linking Stages..."
      : bulkOperationType === "unlink"
        ? "Unlinking Stages..."
        : bulkOperationType === "activate"
          ? "Activating Stages..."
          : bulkOperationType === "deactivate"
            ? "Deactivating Stages..."
            : bulkOperationType === "delete"
              ? "Deleting Stages..."
              : bulkOperationType === "sync"
                ? "Syncing Exam Stage IDs..."
                : "Processing Stages...";

  return (
    <div className="p-3 sm:p-5 pb-24 sm:pb-8 max-w-7xl mx-auto relative">
      {/* FIXED BUG [S-LOW-2]: Bulk Operation Overlay for better UX feedback */}
      {bulkLinking &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[99999] flex items-center justify-center p-4 animate-fade-in">
            <div className="bg-white dark:bg-gray-800 p-8 rounded-3xl shadow-2xl border border-gray-100 dark:border-gray-700 flex flex-col items-center max-w-xs text-center">
              <div className="relative mb-4">
                <div className="w-16 h-16 border-4 border-indigo-100 dark:border-indigo-900 border-t-indigo-600 rounded-full animate-spin"></div>
                <div className="absolute inset-0 flex items-center justify-center">
                  {bulkOperationType === "unlink" ||
                  bulkOperationType === "delete" ? (
                    <Unlink className="w-6 h-6 text-red-500 animate-pulse" />
                  ) : (
                    <Link className="w-6 h-6 text-indigo-600 dark:text-indigo-400 animate-pulse" />
                  )}
                </div>
              </div>
              <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
                {bulkOverlayTitle}
              </h3>
              <p className="text-sm text-gray-500 dark:text-gray-400 leading-relaxed">
                Please wait while we process the selected stages. This may take
                a few moments.
              </p>
            </div>
          </div>,
          document.body,
        )}

      {/* 1. Single-Row Unified Top Navigation Bar with URL sync */}
      <div className="flex items-center justify-between gap-2 p-1 bg-white dark:bg-gray-800/90 rounded-2xl shadow-xs border border-gray-100 dark:border-gray-700/80 mb-3.5 overflow-x-auto scrollbar-none">
        {/* Left: Tab Switcher */}
        <div className="flex items-center gap-1 shrink-0">
          {[
            {
              id: "stages",
              label: "All Stages",
              icon: Layers,
              count: allStages.length,
            },
            {
              id: "relations",
              label: "Exam Relations",
              icon: Link,
              count: activeExamId
                ? stagesForExam.length
                : allStages.filter((s) => parseIdsArray(s.examIds).length > 0)
                    .length,
            },
            {
              id: "series",
              label: "Test Series Relations",
              icon: ListTree,
              count: linkedSeriesCount,
            },
          ].map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              type="button"
              onClick={() => handleTabChange(id)}
              className={`relative flex items-center gap-1.5 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-bold rounded-xl transition-all duration-200 tap-feedback shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                viewMode === id
                  ? "text-white shadow-sm"
                  : "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700/50"
              }`}
            >
              {viewMode === id && (
                <span className="absolute inset-0 bg-gradient-to-r from-indigo-600 to-purple-600 dark:from-indigo-500 dark:to-purple-500 rounded-xl shadow-sm" />
              )}
              <span className="relative flex items-center gap-1.5">
                <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                <span>{label}</span>
                {count !== undefined && count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-black tabular-nums ${
                      viewMode === id
                        ? "bg-white/20 text-white"
                        : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300"
                    }`}
                  >
                    {count}
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>

        {/* Right side: Refresh & Add Stage */}
        <div className="flex items-center gap-1.5 shrink-0 pl-1.5 pr-0.5">
          <div className="h-5 w-px bg-gray-200 dark:bg-gray-700/80 mx-1 shrink-0 hidden sm:block" />

          <button
            type="button"
            onClick={() => {
              fetchStages();
              fetchTestSeries();
              fetchTestCategories();
            }}
            disabled={loading || seriesLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 dark:bg-gray-700/70 hover:bg-gray-100 dark:hover:bg-gray-700 border border-gray-200/90 dark:border-gray-600/80 rounded-xl text-xs font-bold text-gray-700 dark:text-gray-200 transition-all tap-feedback shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            title="Refresh Stages & Relations"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${loading || seriesLoading ? "animate-spin text-indigo-600" : "text-gray-500"}`}
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="flex items-center gap-1.5 px-3.5 py-1.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 text-white rounded-xl text-xs font-black shadow-sm shadow-indigo-500/20 border border-indigo-500/30 transition-all tap-feedback shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Stage</span>
          </button>
        </div>
      </div>

      {/* Newly Created Stage Shortcut Banner */}
      {newlyCreatedStageId && (
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-emerald-50 dark:bg-emerald-900/25 border border-emerald-200 dark:border-emerald-800/60 rounded-xl text-xs sm:text-sm text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2 font-semibold">
            <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Stage created. Ready to assign tests to this stage?</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleAssignTestsToStage(newlyCreatedStageId)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <FileText className="w-3.5 h-3.5" />
              Assign Tests
            </button>
            <button
              type="button"
              onClick={() => setNewlyCreatedStageId(null)}
              aria-label="Dismiss banner"
              className="p-1.5 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-800/50 rounded-lg"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 2. Top Summary KPI Cards (2 cols on mobile, 4 on desktop) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 mb-4">
        <div className="bg-white dark:bg-gray-900 p-2.5 sm:p-3.5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-2xs card-hover-transitive flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-bold text-gray-500 dark:text-gray-400 truncate">
              Total Stages
            </span>
            <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Layers className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-base sm:text-2xl font-black text-gray-900 dark:text-white mt-1 truncate">
            {allStages.length}
          </p>
          <p className="text-[10px] sm:text-[11px] text-gray-400 mt-0.5 truncate">
            Configured phases
          </p>
        </div>

        <div className="bg-white dark:bg-gray-900 p-2.5 sm:p-3.5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-2xs card-hover-transitive flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-bold text-gray-500 dark:text-gray-400 truncate">
              Active
            </span>
            <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-emerald-50 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <Check className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-base sm:text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-1 truncate">
            {allStages.filter((s) => s.isActive !== false).length}
          </p>
          <p className="text-[10px] sm:text-[11px] text-gray-400 mt-0.5 truncate">
            Live on platform
          </p>
        </div>

        <div className="bg-white dark:bg-gray-900 p-2.5 sm:p-3.5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-2xs card-hover-transitive flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-bold text-gray-500 dark:text-gray-400 truncate">
              Exam Linked
            </span>
            <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-cyan-50 dark:bg-cyan-900/40 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <Link className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-base sm:text-2xl font-black text-cyan-600 dark:text-cyan-400 mt-1 truncate tabular-nums">
            {
              allStages.filter((s) => parseIdsArray(s.examIds).length > 0)
                .length
            }
          </p>
          <p className="text-[10px] sm:text-[11px] text-gray-400 mt-0.5 truncate">
            Bound to exams
          </p>
        </div>

        <div className="bg-white dark:bg-gray-900 p-2.5 sm:p-3.5 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-2xs card-hover-transitive flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-1">
            <span className="text-[11px] sm:text-xs font-bold text-gray-500 dark:text-gray-400 truncate">
              Series Linked
            </span>
            <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-purple-50 dark:bg-purple-900/40 text-purple-600 dark:text-purple-400 flex items-center justify-center shrink-0">
              <ListTree className="w-3.5 h-3.5" />
            </div>
          </div>
          <p className="text-base sm:text-2xl font-black text-purple-600 dark:text-purple-400 mt-1 truncate tabular-nums">
            {linkedSeriesCount}
          </p>
          <p className="text-[10px] sm:text-[11px] text-gray-400 mt-0.5 truncate">
            of {testSeries.length} test series
          </p>
        </div>
      </div>

      {viewMode === "relations" && (
        <>
          {/* ===== EXAM CATEGORY TABS ===== */}
          <div className="flex gap-2 mb-4 overflow-x-auto pb-2">
            {categories.map((cat) => {
              const catId = cat.categoryId || cat.id;
              const isActive = String(activeCategoryId) === String(catId);
              return (
                <button
                  key={catId}
                  onClick={() => {
                    setActiveCategoryId(catId);
                    setActiveExamId(null);
                  }}
                  className={`px-5 py-2.5 rounded-xl text-sm font-semibold whitespace-nowrap transition-all ${
                    isActive
                      ? "bg-indigo-600 text-white shadow-md shadow-indigo-200"
                      : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-200"
                  }`}
                >
                  {cat.icon} {cat.name || cat.label}
                </button>
              );
            })}
          </div>

          {/* ===== EXAM SUB-TABS ===== */}
          {activeCategoryId && (
            <div className="flex gap-2 mb-6 overflow-x-auto pb-2 pl-1">
              {examsInCategory.length === 0 ? (
                <span className="text-sm text-gray-400 dark:text-gray-500 italic py-2">
                  No exams in this category
                </span>
              ) : (
                examsInCategory.map((exam) => {
                  const examId = exam.id || exam.examId;
                  const isActive = String(activeExamId) === String(examId);
                  const linkedCount = allStages.filter((s) =>
                    examMatchesStage(s.examIds, exam),
                  ).length;
                  return (
                    <button
                      key={examId}
                      onClick={() => setActiveExamId(examId)}
                      className={`px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all border flex items-center gap-2 ${
                        isActive
                          ? "bg-white dark:bg-gray-800 border-indigo-300 text-indigo-700 dark:text-indigo-400 shadow-sm"
                          : "border-transparent text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 hover:text-gray-700 dark:hover:text-gray-300 dark:text-gray-300"
                      }`}
                    >
                      {exam.title || exam.name}
                      <span
                        className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${
                          isActive
                            ? "bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400"
                            : "bg-gray-200 text-gray-500 dark:text-gray-400"
                        }`}
                      >
                        {linkedCount}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}

          {/* ===== STAGE CARDS FOR SELECTED EXAM ===== */}
          {activeExamId && (
            <div className="space-y-6">
              {/* Linked Stages */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Layers className="w-5 h-5 text-indigo-500" />
                    Stages for{" "}
                    {activeExamObj?.title || activeExamObj?.name || "Exam"}
                    <span className="text-sm font-normal text-gray-400 dark:text-gray-500 ml-2">
                      ({stagesForExam.length} linked)
                    </span>
                  </h2>
                  {allStages.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const allIds = [
                            ...stagesForExam.map((s) => String(s._id || s.id)),
                            ...unlinkedStages.map((s) => String(s._id || s.id)),
                          ];
                          if (
                            allIds.length > 0 &&
                            allIds.every((id) => selectedStages.has(id))
                          ) {
                            setSelectedStages(new Set());
                          } else {
                            setSelectedStages(new Set(allIds));
                          }
                        }}
                        className="flex items-center gap-1.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 px-2.5 py-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-900/20"
                      >
                        {selectedStages.size > 0 ? (
                          <>
                            <CheckSquare className="w-3.5 h-3.5" />{" "}
                            {selectedStages.size} selected
                          </>
                        ) : (
                          <>
                            <Square className="w-3.5 h-3.5" /> Select Stages
                          </>
                        )}
                      </button>
                      {selectedStages.size > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={handleBulkLinkStages}
                            disabled={bulkLinking}
                            className="flex items-center gap-1 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-700 disabled:opacity-50 transition"
                          >
                            <Link className="w-3.5 h-3.5" />{" "}
                            {bulkLinking && bulkOperationType === "link"
                              ? "Linking..."
                              : "Bulk Link"}
                          </button>
                          <button
                            type="button"
                            onClick={handleBulkUnlinkStages}
                            disabled={bulkLinking}
                            className="flex items-center gap-1 px-3 py-1.5 bg-red-500 text-white rounded-lg text-xs font-bold hover:bg-red-600 disabled:opacity-50 transition"
                          >
                            <Unlink className="w-3.5 h-3.5" />{" "}
                            {bulkLinking && bulkOperationType === "unlink"
                              ? "Unlinking..."
                              : "Bulk Unlink"}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {stagesForExam.length === 0 ? (
                  <div className="text-center py-8 bg-gray-50 dark:bg-gray-900 rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700">
                    <div className="text-4xl mb-3"> </div>
                    <h3 className="text-base font-semibold text-gray-700 dark:text-gray-300 mb-1">
                      No stages linked
                    </h3>
                    <p className="text-sm text-gray-400 dark:text-gray-500">
                      Link existing stages or create a new one
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col">
                    {[...stagesForExam]
                      .sort((a, b) => (a.order || 0) - (b.order || 0))
                      .map((stage, idx) => {
                        const stageId = stage._id || stage.id;
                        const linkedExamNames = getLinkedExamNames(stage);
                        const isSelected = selectedStages.has(String(stageId));
                        return (
                          <div
                            key={stageId}
                            onMouseEnter={() => setHoveredStage(stageId)}
                            onMouseLeave={() => setHoveredStage(null)}
                            className="group bg-white dark:bg-gray-800 border-b border-gray-100 last:border-b-0 hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 transition-all flex items-center px-2 py-1 gap-1.5"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                toggleStageSelection(String(stageId))
                              }
                              aria-label={`Select ${stage.name}`}
                              className="p-0.5 text-gray-400 hover:text-indigo-600 shrink-0"
                            >
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                            <div className="flex items-center justify-center w-3.5 h-3.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 font-bold text-[8px] shrink-0">
                              {idx + 1}
                            </div>
                            <div className="w-4 h-4 bg-gradient-to-br from-indigo-50 to-purple-50 rounded flex items-center justify-center text-xs shrink-0">
                              {stage.icon || "📋"}
                            </div>

                            <div className="flex-1 min-w-0">
                              {/* Row 1: Name, Slug, Status */}
                              <div className="flex items-center gap-1 flex-wrap">
                                <h3
                                  className="font-bold text-gray-900 dark:text-white text-xs truncate"
                                  title={stage.name}
                                >
                                  {stage.name}
                                </h3>
                                <span className="text-xs text-gray-400 dark:text-gray-500 font-mono">
                                  {stage.slug}
                                </span>
                                <span
                                  className={`px-1 rounded text-xs font-semibold ${
                                    stage.isActive !== false
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-gray-400 dark:text-gray-500"
                                  }`}
                                >
                                  {stage.isActive !== false
                                    ? "Active"
                                    : "Inactive"}
                                </span>
                              </div>

                              {/* Row 2: Linked Exam Names - Prominent Badges */}
                              {linkedExamNames.length > 0 && (
                                <div className="flex flex-wrap gap-0.5 mt-0.5">
                                  {linkedExamNames.map((name) => (
                                    <span
                                      key={name}
                                      className="px-1.5 py-0.5 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 rounded text-xs font-medium border border-amber-200"
                                    >
                                      {name}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {/* Row 3: Count Badges */}
                              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={(e) => fetchStageDetails(stageId, e)}
                                  className="text-indigo-600 dark:text-indigo-400 text-xs font-medium hover:text-indigo-800 dark:hover:text-indigo-300 transition-colors cursor-pointer tabular-nums"
                                  title="View details: categories, series, tests"
                                  aria-label={`View ${stage.testCount || 0} linked tests for ${stage.name}`}
                                >
                                  {stage.testCount || 0} tests
                                </button>
                                {stage.categoryCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) =>
                                      fetchStageDetails(stageId, e)
                                    }
                                    className="text-blue-600 dark:text-blue-400 text-xs font-medium hover:text-blue-800 dark:hover:text-blue-300 transition-colors cursor-pointer tabular-nums"
                                    title="View linked categories"
                                    aria-label={`View ${stage.categoryCount} linked categories for ${stage.name}`}
                                  >
                                    {stage.categoryCount} cat
                                  </button>
                                )}
                                {stage.seriesCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) =>
                                      fetchStageDetails(stageId, e)
                                    }
                                    className="text-purple-600 dark:text-purple-400 text-xs font-medium hover:text-purple-800 dark:hover:text-purple-300 transition-colors cursor-pointer tabular-nums"
                                    title="View linked series"
                                    aria-label={`View ${stage.seriesCount} linked series for ${stage.name}`}
                                  >
                                    {stage.seriesCount} ser
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Always-Accessible Actions */}
                            <div className="flex items-center gap-1 opacity-100 sm:opacity-80 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  handleAssignTestsToStage(stageId)
                                }
                                className="p-1.5 hover:bg-emerald-100 dark:hover:bg-emerald-900/30 rounded text-emerald-600 dark:text-emerald-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                                title="Assign Tests"
                                aria-label={`Assign tests to ${stage.name}`}
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleEdit(stage)}
                                className="p-1.5 hover:bg-indigo-100 dark:hover:bg-indigo-900/30 rounded text-indigo-600 dark:text-indigo-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                                title="Edit"
                                aria-label={`Edit ${stage.name}`}
                              >
                                <Edit className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleUnlinkStage(stageId)}
                                className="p-1.5 hover:bg-amber-100 dark:hover:bg-amber-900/20 rounded text-amber-600 dark:text-amber-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                                title="Unlink from this exam"
                                aria-label={`Unlink ${stage.name} from this exam`}
                              >
                                <Unlink className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDelete(stageId)}
                                className="p-1.5 hover:bg-red-100 dark:hover:bg-red-900/20 rounded text-red-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                                title="Delete"
                                aria-label={`Delete ${stage.name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

              {/* Available stages to link */}
              {unlinkedStages.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-gray-500 dark:text-gray-400 mb-3 flex items-center gap-2">
                    <Link className="w-4 h-4" />
                    Available stages (click to link)
                  </h3>
                  <div className="flex flex-wrap gap-2">
                    {unlinkedStages.map((stage) => {
                      const stageId = stage._id || stage.id;
                      const isSelected = selectedStages.has(String(stageId));
                      return (
                        <div
                          key={stageId}
                          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-sm transition-all ${
                            isSelected
                              ? "bg-indigo-50 dark:bg-indigo-900/30 border-indigo-400 text-indigo-700 dark:text-indigo-300"
                              : "bg-gray-50 dark:bg-gray-900 border-dashed border-gray-300 dark:border-gray-600 text-gray-600 dark:text-gray-400"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              toggleStageSelection(String(stageId))
                            }
                            aria-label={`Select ${stage.name} for bulk link`}
                            className="p-0.5 text-gray-400 hover:text-indigo-600"
                          >
                            {isSelected ? (
                              <CheckSquare className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                            ) : (
                              <Square className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLinkStage(stageId)}
                            className="flex items-center gap-1.5 hover:text-indigo-700 dark:hover:text-indigo-300"
                          >
                            <span>{stage.icon || "📋"}</span>
                            {stage.name}
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {viewMode === "relations" &&
            !activeExamId &&
            categories.length > 0 && (
              <div className="text-center py-8 text-gray-400 dark:text-gray-500">
                <div className="text-4xl mb-3"> </div>
                <p>Select a category and exam above to manage its stages</p>
              </div>
            )}
        </>
      )}

      {/* ===== TEST SERIES RELATIONS TAB (S-03 fix) ===== */}
      {viewMode === "series" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <ListTree className="w-5 h-5 text-indigo-500" />
              Test Series & Stages
            </h2>
            <button
              type="button"
              onClick={fetchTestSeries}
              disabled={seriesLoading}
              className="flex items-center gap-2 px-4 py-2 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 rounded-lg text-sm font-medium hover:bg-indigo-100 dark:bg-indigo-900/30 disabled:opacity-50"
            >
              <span className="w-3 h-3">{seriesLoading ? "⏳" : "🔄"}</span>{" "}
              Refresh
            </button>
          </div>

          {seriesLoading ? (
            <div
              className="grid grid-cols-1 lg:grid-cols-2 gap-4"
              role="status"
              aria-busy="true"
              aria-label="Loading test series relations"
            >
              {[0, 1, 2, 3].map((card) => (
                <div
                  key={card}
                  className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 space-y-3"
                >
                  <div className="flex items-center gap-3 pb-3 border-b border-gray-100 dark:border-gray-700">
                    <div
                      className="skeleton-enhanced w-10 h-10 rounded-lg shrink-0"
                      aria-hidden="true"
                    />
                    <div className="flex-1 space-y-1.5">
                      <div
                        className="skeleton-enhanced h-4 w-48 rounded"
                        aria-hidden="true"
                      />
                      <div
                        className="skeleton-enhanced h-3 w-32 rounded"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <div
                      className="skeleton-enhanced h-6 w-20 rounded-full"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced h-6 w-24 rounded-full"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced h-6 w-16 rounded-full"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {testSeries.length === 0 ? (
                <div className="col-span-2 text-center py-8 bg-gray-50 dark:bg-gray-900 rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700">
                  <div className="text-4xl mb-3">📦</div>
                  <h3 className="text-base font-semibold text-gray-700 dark:text-gray-300 mb-1">
                    No test series found
                  </h3>
                  <p className="text-sm text-gray-400 dark:text-gray-500">
                    Create test series to see stage relationships
                  </p>
                </div>
              ) : (
                testSeries.map((series) => {
                  const seriesId = series._id || series.id;
                  // Parse stages array from series
                  const seriesStages = parseIdsArray(
                    series.stages || series.stageIds || [],
                  );
                  const stageObjs = seriesStages
                    .map((stageId) => stageMap.get(String(stageId)))
                    .filter(Boolean);

                  return (
                    <div
                      key={seriesId}
                      className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 hover:border-indigo-300 hover:shadow-sm transition-all"
                    >
                      {/* Series Header */}
                      <div className="flex items-center gap-3 mb-3 pb-3 border-b border-gray-100">
                        <div className="w-10 h-10 bg-gradient-to-br from-indigo-50 to-purple-50 rounded-lg flex items-center justify-center text-xl shrink-0">
                          {series.icon || "📚"}
                        </div>
                        <div className="flex-1 min-w-0">
                          <h3
                            className="font-bold text-gray-900 dark:text-white truncate"
                            title={series.name || series.title}
                          >
                            {series.name || series.title}
                          </h3>
                          {series.description && (
                            <p
                              className="text-xs text-gray-400 dark:text-gray-500 truncate"
                              title={series.description}
                            >
                              {series.description}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Linked Stages with Link/Unlink Controls */}
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <h4 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                            Linked Stages
                          </h4>
                          <span className="text-xs font-medium bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 px-2 py-0.5 rounded-full">
                            {stageObjs.length} / {seriesStages.length}
                          </span>
                        </div>
                        {stageObjs.length === 0 ? (
                          <div>
                            <p className="text-xs text-gray-400 dark:text-gray-500 italic py-2">
                              No stages linked to this series
                            </p>
                            {/* Link stages dropdown for empty series */}
                            {allStages.length > 0 && (
                              <details className="mt-2">
                                <summary className="text-xs text-indigo-600 dark:text-indigo-400 cursor-pointer font-medium hover:text-indigo-800">
                                  Link stages
                                </summary>
                                <div className="flex flex-wrap gap-1 mt-1.5 max-h-24 overflow-y-auto">
                                  {allStages.map((stage) => {
                                    const stageId = stage._id || stage.id;
                                    return (
                                      <button
                                        key={stageId}
                                        onClick={() =>
                                          handleLinkStageToSeries(
                                            stageId,
                                            seriesId,
                                          )
                                        }
                                        className="flex items-center gap-1 px-1.5 py-0.5 bg-gray-50 dark:bg-gray-900 border border-dashed border-gray-300 dark:border-gray-600 rounded text-xs text-gray-600 dark:text-gray-400 hover:bg-indigo-50 dark:bg-indigo-900/20 hover:border-indigo-300 hover:text-indigo-700 dark:text-indigo-400 transition-all"
                                      >
                                        {stage.icon || "📋"} {stage.name}
                                        <Plus className="w-2.5 h-2.5" />
                                      </button>
                                    );
                                  })}
                                </div>
                              </details>
                            )}
                          </div>
                        ) : (
                          <div>
                            <div className="flex flex-wrap gap-1.5">
                              {stageObjs.map((stage) => {
                                const stageId = stage._id || stage.id;
                                return (
                                  <span
                                    key={stageId}
                                    className="group flex items-center gap-1 px-2 py-1 bg-emerald-50 text-emerald-700 dark:text-emerald-400 rounded text-xs font-medium border border-emerald-200"
                                  >
                                    {stage.icon || "📋"} {stage.name}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleUnlinkStageFromSeries(
                                          stageId,
                                          seriesId,
                                        )
                                      }
                                      className="ml-0.5 p-1 rounded hover:bg-red-100 dark:hover:bg-red-900/30 text-red-500 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 opacity-85 hover:opacity-100 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                                      title="Unlink stage from this series"
                                      aria-label={`Unlink ${stage.name} from ${series.name || series.title}`}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </span>
                                );
                              })}
                            </div>
                            {/* Add more stages link */}
                            {stageObjs.length < allStages.length && (
                              <details className="mt-2">
                                <summary className="text-xs text-indigo-600 dark:text-indigo-400 cursor-pointer font-medium hover:text-indigo-800">
                                  + Add more stages
                                </summary>
                                <div className="flex flex-wrap gap-1 mt-1.5 max-h-24 overflow-y-auto">
                                  {allStages
                                    .filter(
                                      (s) =>
                                        !seriesStages.some(
                                          (ss) =>
                                            String(ss) ===
                                            String(s._id || s.id),
                                        ),
                                    )
                                    .map((stage) => {
                                      const stageId = stage._id || stage.id;
                                      return (
                                        <button
                                          key={stageId}
                                          onClick={() =>
                                            handleLinkStageToSeries(
                                              stageId,
                                              seriesId,
                                            )
                                          }
                                          className="flex items-center gap-1 px-1.5 py-0.5 bg-gray-50 dark:bg-gray-900 border border-dashed border-gray-300 dark:border-gray-600 rounded text-xs text-gray-600 dark:text-gray-400 hover:bg-indigo-50 dark:bg-indigo-900/20 hover:border-indigo-300 hover:text-indigo-700 dark:text-indigo-400 transition-all"
                                        >
                                          {stage.icon || "📋"} {stage.name}
                                          <Plus className="w-2.5 h-2.5" />
                                        </button>
                                      );
                                    })}
                                </div>
                              </details>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Tests Count */}
                      {(series.testCount || series.totalTests || 0) > 0 && (
                        <div className="mt-2 pt-2 border-t border-gray-100">
                          <span className="text-xs text-gray-500 dark:text-gray-400">
                            {series.testCount || series.totalTests || 0} tests
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* ===== ALL STAGES VIEW ===== */}
      {viewMode === "stages" && (
        <div className="space-y-4">
          {/* Orphaned stages warning with quick link buttons (S-05 fix) */}
          {orphanedStages.length > 0 && (
            <div className="flex items-start gap-2.5 px-4 py-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 rounded-xl text-sm text-amber-700 dark:text-amber-400 mb-4">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="flex-1">
                <span>
                  <strong>
                    {orphanedStages.length} stage
                    {orphanedStages.length > 1 ? "s" : ""}
                  </strong>{" "}
                  not linked to any exam:{" "}
                  <span className="font-medium italic">
                    {orphanedStages.map((s) => s.name).join(", ")}
                  </span>
                  .
                </span>
                <div className="flex flex-wrap gap-2 mt-2">
                  {orphanedStages.map((stage) => {
                    const stageId = stage._id || stage.id;
                    return (
                      <button
                        key={stageId}
                        type="button"
                        onClick={() =>
                          handleQuickLinkOrphan(
                            stageId,
                            examsInCategory[0]?.id ||
                              examsInCategory[0]?.examId,
                          )
                        }
                        disabled={!examsInCategory.length}
                        className="flex items-center gap-1 px-2 py-1 bg-amber-100 dark:bg-amber-900/20 text-amber-800 rounded text-xs font-medium hover:bg-amber-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <Zap className="w-3 h-3" /> Quick link "{stage.name}"
                      </button>
                    );
                  })}
                </div>
                <span className="block mt-1.5">
                  Or{" "}
                  <button
                    type="button"
                    className="underline font-semibold hover:text-amber-900"
                    onClick={() => handleTabChange("relations")}
                  >
                    Exam Relations
                  </button>{" "}
                  to manage all stages.
                </span>
              </div>
            </div>
          )}

          {/* Bulk operations toolbar (S-04 fix) */}
          {allStages.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 mb-4 p-2.5 sm:p-3 bg-gray-50 dark:bg-gray-800/80 rounded-xl border border-gray-100 dark:border-gray-700/60">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={selectAllStages}
                  className="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 transition tap-feedback focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                >
                  {selectedStages.size === allStages.length ? (
                    <>
                      <CheckSquare className="w-4 h-4" /> Deselect All
                    </>
                  ) : (
                    <>
                      <Square className="w-4 h-4" /> Select All
                    </>
                  )}
                </button>
                <span className="text-xs text-gray-500 dark:text-gray-400 font-medium tabular-nums">
                  {selectedStages.size} selected
                </span>
                {selectedStages.size > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleBulkToggleActive(true)}
                      disabled={bulkLinking}
                      className="flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    >
                      <Check className="w-3.5 h-3.5" /> Activate
                    </button>
                    <button
                      type="button"
                      onClick={() => handleBulkToggleActive(false)}
                      disabled={bulkLinking}
                      className="flex items-center gap-1 px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
                    >
                      <X className="w-3.5 h-3.5" /> Deactivate
                    </button>
                    <button
                      type="button"
                      onClick={handleBulkDeleteStages}
                      disabled={bulkLinking}
                      className="flex items-center gap-1 px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white rounded-lg text-xs font-bold disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete Selected
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleSyncExamIds}
                disabled={bulkLinking}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 hover:border-indigo-300 dark:hover:border-indigo-700 text-gray-700 dark:text-gray-200 rounded-lg text-xs font-bold disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                title="Sync exams.stage_ids with current stage exam mappings"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${bulkLinking && bulkOperationType === "sync" ? "animate-spin text-indigo-600" : ""}`}
                />
                Sync Exam IDs
              </button>
            </div>
          )}

          {allStages.length === 0 ? (
            <div className="text-center py-8 bg-gray-50 dark:bg-gray-900 rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700">
              <div className="text-4xl mb-3"> </div>
              <h3 className="text-base font-semibold text-gray-700 dark:text-gray-300 mb-1">
                No stages found
              </h3>
              <p className="text-sm text-gray-400 dark:text-gray-500">
                Create a new stage above to get started
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {[...allStages]
                .sort((a, b) => (a.order || 0) - (b.order || 0))
                .map((stage, idx) => {
                  const stageId = stage._id || stage.id;
                  const linkedExamNames = getLinkedExamNames(stage);
                  const isSelected = selectedStages.has(String(stageId));
                  return (
                    <div
                      key={stageId}
                      onMouseEnter={() => setHoveredStage(stageId)}
                      onMouseLeave={() => setHoveredStage(null)}
                      className={`group bg-white dark:bg-gray-800 rounded-2xl border transition-all p-3 sm:p-4 flex flex-col gap-2.5 ${
                        isSelected
                          ? "border-indigo-400 bg-indigo-50 dark:bg-indigo-900/20 shadow-sm ring-1 ring-indigo-200 dark:ring-indigo-800/50"
                          : "border-gray-100 dark:border-gray-700/80 hover:border-indigo-300 hover:shadow-xs"
                      }`}
                      onClick={() => toggleStageSelection(String(stageId))}
                    >
                      {/* Row 1: Checkbox, Order, Icon, Title, Status, and Actions */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
                          <div className="shrink-0 cursor-pointer">
                            {isSelected ? (
                              <CheckSquare className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-600 dark:text-indigo-400" />
                            ) : (
                              <Square className="w-4 h-4 sm:w-5 sm:h-5 text-gray-300 dark:text-gray-600" />
                            )}
                          </div>
                          <div className="flex items-center justify-center w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 font-bold text-[10px] sm:text-[11px] shrink-0 tabular-nums">
                            #{idx + 1}
                          </div>
                          <div className="w-8 h-8 sm:w-10 sm:h-10 bg-gradient-to-br from-indigo-50 to-purple-50 dark:from-indigo-950/30 dark:to-purple-950/30 border border-indigo-100 dark:border-indigo-800/40 rounded-xl flex items-center justify-center text-lg sm:text-xl shrink-0">
                            {stage.icon || "📋"}
                          </div>
                          <div className="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
                            <h3 className="text-xs sm:text-sm font-bold text-gray-900 dark:text-white truncate">
                              {stage.name}
                            </h3>
                            <span className="text-[10px] text-gray-400 dark:text-gray-500 font-mono bg-gray-50 dark:bg-gray-900 px-1.5 py-0.2 rounded border border-gray-100 dark:border-gray-800">
                              {stage.slug}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-[10px] font-extrabold ${
                                stage.isActive !== false
                                  ? "bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400"
                                  : "bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
                              }`}
                            >
                              {stage.isActive !== false ? "Active" : "Inactive"}
                            </span>
                          </div>
                        </div>

                        {/* Top-Right Action Buttons */}
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleAssignTestsToStage(stageId);
                            }}
                            className="p-2 bg-gray-50 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600/80 rounded-xl shadow-2xs hover:bg-emerald-50 dark:hover:bg-emerald-900/20 hover:border-emerald-200 text-emerald-600 dark:text-emerald-400 transition-all tap-feedback focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                            title="Assign Tests to Stage"
                            aria-label={`Assign tests to ${stage.name}`}
                          >
                            <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleEdit(stage);
                            }}
                            className="p-2 bg-gray-50 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600/80 rounded-xl shadow-2xs hover:bg-indigo-50 dark:hover:bg-indigo-900/20 hover:border-indigo-200 text-indigo-600 dark:text-indigo-400 transition-all tap-feedback focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                            title="Edit Stage"
                            aria-label={`Edit ${stage.name}`}
                          >
                            <Edit className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDelete(stageId);
                            }}
                            className="p-2 bg-gray-50 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600/80 rounded-xl shadow-2xs hover:bg-red-50 dark:hover:bg-red-900/20 hover:border-red-200 text-red-500 transition-all tap-feedback focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                            title="Delete Stage"
                            aria-label={`Delete ${stage.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Row 2: Counts & Exam badges */}
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              fetchStageDetails(stageId, e);
                            }}
                            className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 rounded-md text-[10px] font-bold hover:bg-indigo-100 dark:hover:bg-indigo-900/40 transition-colors cursor-pointer tabular-nums"
                            title="View details: categories, series, tests"
                            aria-label={`View ${stage.testCount || 0} linked tests for ${stage.name}`}
                          >
                            {stage.testCount || 0} tests
                          </button>
                          {stage.categoryCount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                fetchStageDetails(stageId, e);
                              }}
                              className="px-2 py-0.5 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 rounded-md text-[10px] font-bold hover:bg-blue-100 dark:hover:bg-blue-900/40 transition-colors cursor-pointer tabular-nums"
                              title="View linked categories"
                              aria-label={`View ${stage.categoryCount} linked categories for ${stage.name}`}
                            >
                              {stage.categoryCount} categories
                            </button>
                          )}
                          {stage.seriesCount > 0 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                fetchStageDetails(stageId, e);
                              }}
                              className="px-2 py-0.5 bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 rounded-md text-[10px] font-bold hover:bg-purple-100 dark:hover:bg-purple-900/40 transition-colors cursor-pointer tabular-nums"
                              title="View linked series"
                              aria-label={`View ${stage.seriesCount} linked series for ${stage.name}`}
                            >
                              {stage.seriesCount} series
                            </button>
                          )}
                        </div>

                        {/* Linked Exam Names */}
                        {linkedExamNames.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {linkedExamNames.map((name) => (
                              <span
                                key={name}
                                className="px-1.5 py-0.2 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 rounded text-[10px] font-bold border border-amber-200/80 dark:border-amber-800/60"
                              >
                                {name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* ===== STAGE DETAIL POPUP ===== */}
      {detailStageId &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[99999] flex items-center justify-center p-4"
            onClick={closeDetailPopup}
            role="dialog"
            aria-modal="true"
          >
            <div className="absolute inset-0 bg-black/60 backdrop-blur-xs animate-fade-in" />
            <div
              className="relative z-[100000] bg-white dark:bg-gray-900 rounded-2xl shadow-2xl border border-gray-100 dark:border-gray-800 w-full max-w-sm max-h-[85vh] overflow-hidden animate-modal-pop"
              onClick={(e) => e.stopPropagation()}
            >
              {detailsLoading ? (
                <div
                  role="status"
                  aria-busy="true"
                  aria-label="Loading stage details"
                >
                  <div className="bg-gray-100 dark:bg-gray-800 px-4 py-3 flex items-center justify-between border-b border-gray-200 dark:border-gray-700">
                    <div className="flex items-center gap-2">
                      <div
                        className="skeleton-enhanced w-6 h-6 rounded"
                        aria-hidden="true"
                      />
                      <div
                        className="skeleton-enhanced h-4 w-32 rounded"
                        aria-hidden="true"
                      />
                    </div>
                    <div
                      className="skeleton-enhanced w-6 h-6 rounded-lg"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="p-4 space-y-4">
                    {[0, 1, 2].map((section) => (
                      <div key={section} className="space-y-2">
                        <div
                          className="skeleton-enhanced h-3 w-28 rounded"
                          aria-hidden="true"
                        />
                        <div className="flex flex-wrap gap-1.5">
                          <div
                            className="skeleton-enhanced h-6 w-20 rounded"
                            aria-hidden="true"
                          />
                          <div
                            className="skeleton-enhanced h-6 w-24 rounded"
                            aria-hidden="true"
                          />
                          <div
                            className="skeleton-enhanced h-6 w-16 rounded"
                            aria-hidden="true"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : stageDetails ? (
                <>
                  {/* Header */}
                  <div className="bg-gradient-to-r from-indigo-600 to-purple-600 px-4 py-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-xl">
                        {stageDetails.stage.icon || "📋"}
                      </span>
                      <h3 className="text-sm font-bold text-white">
                        {stageDetails.stage.name}
                      </h3>
                    </div>
                    <button
                      onClick={closeDetailPopup}
                      className="p-1 hover:bg-white/20 rounded-lg transition-colors"
                    >
                      <X className="w-4 h-4 text-white" />
                    </button>
                  </div>

                  <div className="p-4 space-y-4 max-h-[70vh] overflow-y-auto">
                    {/* Linked Exams */}
                    <div>
                      <h4 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" />
                        Linked Exams ({stageDetails.linkedExams.length})
                      </h4>
                      {stageDetails.linkedExams.length === 0 ? (
                        <p className="text-xs text-gray-400 dark:text-gray-500 italic">
                          None
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {stageDetails.linkedExams.map((exam) => (
                            <span
                              key={exam.id}
                              className="px-2 py-0.5 bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400 rounded text-xs font-medium border border-amber-200"
                            >
                              {exam.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Test Categories */}
                    <div>
                      <h4 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5" />
                        Test Categories ({stageDetails.linkedCategories.length})
                      </h4>
                      {stageDetails.linkedCategories.length === 0 ? (
                        <p className="text-xs text-gray-400 dark:text-gray-500 italic">
                          None
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {stageDetails.linkedCategories.map((cat) => (
                            <span
                              key={cat.id}
                              className="px-2 py-0.5 bg-blue-50 text-blue-700 dark:text-blue-400 rounded text-xs font-medium border border-blue-200"
                            >
                              {cat.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Test Series */}
                    <div>
                      <h4 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5" />
                        Test Series ({stageDetails.linkedSeries.length})
                      </h4>
                      {stageDetails.linkedSeries.length === 0 ? (
                        <p className="text-xs text-gray-400 dark:text-gray-500 italic">
                          None
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {stageDetails.linkedSeries.map((series) => (
                            <span
                              key={series.id}
                              className="px-2 py-0.5 bg-purple-50 text-purple-700 dark:text-purple-400 rounded text-xs font-medium border border-purple-200"
                            >
                              {series.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Tests Breakdown */}
                    <div>
                      <h4 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5" />
                        Tests ({stageDetails.tests.total})
                      </h4>
                      {Object.keys(stageDetails.tests.byCategory).length ===
                      0 ? (
                        <p className="text-xs text-gray-400 dark:text-gray-500 italic">
                          No tests
                        </p>
                      ) : (
                        <div className="space-y-1">
                          {Object.entries(stageDetails.tests.byCategory).map(
                            ([cat, count]) => (
                              <div
                                key={cat}
                                className="flex items-center justify-between text-xs"
                              >
                                <span className="text-gray-600 dark:text-gray-400 truncate mr-2">
                                  {cat}
                                </span>
                                <span className="px-1.5 py-0.5 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 rounded font-medium text-xs shrink-0">
                                  {count}
                                </span>
                              </div>
                            ),
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="p-6 text-center text-gray-400 dark:text-gray-500 text-sm">
                  Failed to load details
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}

      {/* ===== FORM MODAL ===== */}
      {showForm &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[99999] p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="bg-white dark:bg-gray-900 rounded-3xl w-full max-w-xl md:max-w-4xl shadow-2xl flex flex-col md:h-auto max-h-[92vh] overflow-hidden border border-gray-100 dark:border-gray-800 animate-modal-pop">
              {/* Header */}
              <div className="bg-gradient-to-r from-indigo-600 to-purple-600 px-6 py-4 shrink-0">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg sm:text-xl font-bold text-white">
                    {editingId ? "Edit Stage" : "Create Stage"}
                  </h2>
                  <button
                    onClick={resetForm}
                    className="p-1 hover:bg-white/20 rounded-lg transition-colors"
                  >
                    <X className="w-5 h-5 text-white" />
                  </button>
                </div>

                {/* Step Indicator (Mobile Only) */}
                <div className="flex md:hidden items-center gap-2 mt-3">
                  <button
                    type="button"
                    onClick={() => setFormStep(1)}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      formStep === 1
                        ? "bg-white text-indigo-600 shadow-sm"
                        : "bg-white/20 text-white"
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-current text-white flex items-center justify-center text-[10px]">
                      1
                    </span>
                    Basic Info
                  </button>
                  <ChevronRight className="w-4 h-4 text-white/50" />
                  <button
                    type="button"
                    onClick={() => setFormStep(2)}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                      formStep === 2
                        ? "bg-white text-indigo-600 shadow-sm"
                        : "bg-white/20 text-white"
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-current text-white flex items-center justify-center text-[10px]">
                      2
                    </span>
                    Relations (
                    {formData.examIds.length + formData.categoryIds.length})
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleSubmit}
                className="flex flex-col md:flex-row flex-1 overflow-hidden min-h-0"
              >
                {/* Step 1: Basic Info */}
                <div
                  className={`flex-1 p-5 sm:p-6 space-y-4 overflow-y-auto ${formStep === 1 ? "block" : "hidden"} md:block md:w-1/2`}
                >
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="stage-name"
                        className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1"
                      >
                        Stage Name *
                      </label>
                      <input
                        id="stage-name"
                        type="text"
                        value={formData.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFormData({
                            ...formData,
                            name: val,
                            slug: editingId
                              ? formData.slug
                              : val
                                  .toLowerCase()
                                  .replace(/[^a-z0-9]+/g, "-")
                                  .replace(/(^-|-$)/g, ""),
                          });
                          if (nameError) setNameError("");
                        }}
                        placeholder="e.g. Tier-1 Prelims"
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-bold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                        required
                      />
                      {nameError && (
                        <p className="text-[10px] text-red-500 mt-1 font-bold">
                          {nameError}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="stage-slug"
                        className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1"
                      >
                        Stage Slug *
                      </label>
                      <input
                        id="stage-slug"
                        type="text"
                        value={formData.slug}
                        onChange={(e) =>
                          setFormData({ ...formData, slug: e.target.value })
                        }
                        placeholder="e.g. tier-1"
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-mono font-bold text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                        required
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="description"
                      className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1"
                    >
                      Description
                    </label>
                    <textarea
                      id="description"
                      value={formData.description}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          description: e.target.value,
                        })
                      }
                      rows={2}
                      placeholder="Brief description of this stage phase..."
                      className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="stage-icon"
                        className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1"
                      >
                        Stage Icon
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="stage-icon"
                          type="text"
                          value={formData.icon}
                          onChange={(e) =>
                            setFormData({ ...formData, icon: e.target.value })
                          }
                          placeholder="📋"
                          className="w-14 text-center text-lg px-2 py-1.5 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl"
                        />
                        <div className="flex-1 flex flex-wrap gap-1 items-center max-h-16 overflow-y-auto">
                          {stageIcons.map((ic) => (
                            <button
                              key={ic}
                              type="button"
                              onClick={() =>
                                setFormData({ ...formData, icon: ic })
                              }
                              className="p-1 text-sm hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition"
                            >
                              {ic}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="display-order"
                        className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1"
                      >
                        Display Order
                      </label>
                      <input
                        id="display-order"
                        type="number"
                        value={formData.order}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            order: parseInt(e.target.value) || 0,
                          })
                        }
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-bold text-gray-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <input
                      type="checkbox"
                      id="formIsActive"
                      checked={formData.isActive}
                      onChange={(e) =>
                        setFormData({ ...formData, isActive: e.target.checked })
                      }
                      className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                    />
                    <label
                      htmlFor="formIsActive"
                      className="text-xs font-bold text-gray-800 dark:text-gray-200"
                    >
                      Active (visible to candidates)
                    </label>
                  </div>

                  {/* Mobile Next Step */}
                  <div className="pt-2 md:hidden">
                    <button
                      type="button"
                      onClick={() => setFormStep(2)}
                      className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold"
                    >
                      Next: Link Exams & Categories (
                      {formData.examIds.length + formData.categoryIds.length}{" "}
                      selected)
                    </button>
                  </div>
                </div>

                {/* Step 2: Link Exams & Test Categories */}
                <div
                  className={`flex-1 p-6 flex flex-col bg-gray-50 dark:bg-gray-900/50 md:border-l border-gray-100 dark:border-gray-800 ${formStep === 2 ? "flex" : "hidden"} md:flex md:w-1/2 min-h-0`}
                >
                  {/* Right-panel sub-tabs: Exams vs Test Categories */}
                  <div className="flex items-center gap-1.5 mb-4 p-1 bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFormRightTab("exams")}
                      className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition-colors ${
                        formRightTab === "exams"
                          ? "bg-indigo-600 text-white shadow-xs"
                          : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                      }`}
                    >
                      Exams ({formData.examIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormRightTab("categories")}
                      className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold transition-colors ${
                        formRightTab === "categories"
                          ? "bg-indigo-600 text-white shadow-xs"
                          : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                      }`}
                    >
                      Test Categories ({formData.categoryIds.length})
                    </button>
                  </div>

                  {formRightTab === "exams" ? (
                    <div className="space-y-4 flex-1 flex flex-col overflow-hidden min-h-0">
                      {/* Category Filter in Modal */}
                      <div className="flex gap-2 overflow-x-auto pb-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setFormActiveCategoryId(null)}
                          className={`px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
                            !formActiveCategoryId
                              ? "bg-indigo-600 text-white shadow-sm"
                              : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600"
                          }`}
                        >
                          All ({(examInfo || []).length})
                        </button>
                        {categories.map((cat) => {
                          const catId = cat.categoryId || cat.id;
                          const isActiveCat =
                            String(formActiveCategoryId) === String(catId);
                          const examCount = (examInfo || []).filter(
                            (e) => String(e.categoryId) === String(catId),
                          ).length;
                          return (
                            <button
                              key={catId}
                              type="button"
                              onClick={() => setFormActiveCategoryId(catId)}
                              className={`px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
                                isActiveCat
                                  ? "bg-indigo-600 text-white shadow-sm"
                                  : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-600"
                              }`}
                            >
                              {cat.icon} {cat.name || cat.label} ({examCount})
                            </button>
                          );
                        })}
                      </div>

                      {/* Selected Exam Count */}
                      <div className="flex items-center justify-between px-1 shrink-0">
                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Link to Exams
                        </span>
                        <span className="text-xs text-gray-500 dark:text-gray-400 font-medium bg-gray-200/50 dark:bg-gray-700/60 px-2 py-0.5 rounded-full flex items-center gap-2">
                          {formData.examIds.length} selected
                          {formData.examIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setFormData({ ...formData, examIds: [] })
                              }
                              className="ml-1 text-xs uppercase font-bold text-red-500 hover:text-red-700 dark:text-red-400"
                            >
                              Clear
                            </button>
                          )}
                        </span>
                      </div>

                      {/* Exam List */}
                      <div className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-y-auto flex-1 bg-white dark:bg-gray-800 max-h-72">
                        {getFormFilteredExams().length === 0 ? (
                          <div className="p-8 text-center text-gray-500 dark:text-gray-400">
                            No exams found
                          </div>
                        ) : (
                          <div className="divide-y divide-gray-100 dark:divide-gray-700">
                            {getFormFilteredExams().map((exam) => {
                              const examId = exam.id || exam._id || exam.examId;
                              const selected = isExamSelected(examId);

                              return (
                                <label
                                  key={examId}
                                  className={`flex items-center gap-3 p-3 cursor-pointer transition-colors ${
                                    selected
                                      ? "bg-indigo-50 dark:bg-indigo-900/20"
                                      : "hover:bg-gray-50 dark:hover:bg-gray-700/60"
                                  }`}
                                >
                                  <div
                                    className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${
                                      selected
                                        ? "bg-indigo-600 border-indigo-600"
                                        : "border-gray-300 dark:border-gray-600"
                                    }`}
                                  >
                                    <Check
                                      className={`w-3.5 h-3.5 text-white transition-opacity ${selected ? "opacity-100" : "opacity-0"}`}
                                    />
                                  </div>
                                  <span
                                    className={`text-sm font-medium ${selected ? "text-indigo-900 dark:text-indigo-200" : "text-gray-700 dark:text-gray-300"}`}
                                  >
                                    {exam.name || exam.title}
                                  </span>
                                  <input
                                    type="checkbox"
                                    aria-label={`Select exam ${exam.name || exam.title || examId}`}
                                    checked={selected}
                                    onChange={() => toggleExam(examId)}
                                    className="sr-only"
                                  />
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3 flex-1 flex flex-col overflow-hidden min-h-0">
                      <input
                        type="search"
                        value={categorySearchQuery}
                        onChange={(e) => setCategorySearchQuery(e.target.value)}
                        placeholder="Search test categories..."
                        aria-label="Search test categories"
                        className="w-full px-3 py-2 text-xs sm:text-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 shrink-0"
                      />
                      <div className="flex items-center justify-between px-1 shrink-0">
                        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                          Link to Test Categories
                        </span>
                        <span className="text-xs text-gray-500 dark:text-gray-400 font-medium bg-gray-200/50 dark:bg-gray-700/60 px-2 py-0.5 rounded-full flex items-center gap-2">
                          {formData.categoryIds.length} selected
                          {formData.categoryIds.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setFormData({ ...formData, categoryIds: [] })
                              }
                              className="ml-1 text-xs uppercase font-bold text-red-500 hover:text-red-700 dark:text-red-400"
                            >
                              Clear
                            </button>
                          )}
                        </span>
                      </div>
                      <div className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-y-auto flex-1 bg-white dark:bg-gray-800 max-h-72">
                        {sortedTestCategories.length === 0 ? (
                          <div className="p-8 text-center text-gray-500 dark:text-gray-400 text-sm">
                            No test categories found
                          </div>
                        ) : (
                          <div className="divide-y divide-gray-100 dark:divide-gray-700">
                            {sortedTestCategories.map((cat) => {
                              const catId = cat._id || cat.id;
                              const selected = isCategorySelected(catId);
                              const pathLabel = getCategoryPathLabel(
                                catId,
                                testCategories,
                              );
                              return (
                                <label
                                  key={catId}
                                  className={`flex items-center gap-3 p-3 cursor-pointer transition-colors ${
                                    selected
                                      ? "bg-indigo-50 dark:bg-indigo-900/20"
                                      : "hover:bg-gray-50 dark:hover:bg-gray-700/60"
                                  }`}
                                >
                                  <div
                                    className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all shrink-0 ${
                                      selected
                                        ? "bg-indigo-600 border-indigo-600"
                                        : "border-gray-300 dark:border-gray-600"
                                    }`}
                                  >
                                    <Check
                                      className={`w-3.5 h-3.5 text-white transition-opacity ${selected ? "opacity-100" : "opacity-0"}`}
                                    />
                                  </div>
                                  <div className="min-w-0 flex-1 flex items-center justify-between gap-2">
                                    <span
                                      className={`text-sm font-medium truncate ${selected ? "text-indigo-900 dark:text-indigo-200" : "text-gray-700 dark:text-gray-300"}`}
                                    >
                                      {pathLabel !== "Not linked"
                                        ? pathLabel
                                        : cat.name || cat.label}
                                    </span>
                                    {cat.isActive === false && (
                                      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400 shrink-0">
                                        Inactive
                                      </span>
                                    )}
                                  </div>
                                  <input
                                    type="checkbox"
                                    aria-label={`Select category ${cat.name || cat.label || catId}`}
                                    checked={selected}
                                    onChange={() => toggleCategory(catId)}
                                    className="sr-only"
                                  />
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="flex gap-3 pt-4 md:hidden shrink-0 mt-4">
                    <button
                      type="button"
                      onClick={() => setFormStep(1)}
                      className="flex-1 px-4 py-3 border border-gray-200 dark:border-gray-700 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 font-medium transition-colors"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      className="flex-1 px-4 py-3 bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-xl hover:shadow-lg font-medium transition-all"
                    >
                      {editingId ? "Update Stage" : "Create Stage"}
                    </button>
                  </div>

                  {/* Desktop Common Buttons */}
                  <div className="hidden md:flex justify-end gap-3 pt-4 border-t border-gray-200 dark:border-gray-700 shrink-0">
                    <button
                      type="button"
                      onClick={resetForm}
                      className="px-6 py-2.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700 font-medium transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-6 py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 text-white rounded-xl hover:shadow-lg hover:shadow-indigo-500/25 font-semibold transition-all"
                    >
                      {editingId ? "Update Stage" : "Create Stage"}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}

      {/* Bulk Operation Loading Overlay */}
    </div>
  );
}
