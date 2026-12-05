import { useState, useEffect, useMemo, useCallback } from "react";
import { logger } from "@trstprep/shared-config";
import {
  Brain,
  Plus,
  Search,
  Clock,
  CheckCircle,
  AlertCircle,
  FileText,
  RefreshCw,
  Copy,
  Edit2,
  Trash2,
  X,
  Sparkles,
  HelpCircle,
  Eye,
  Award,
  Upload,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { adminAPI } from "../../../shared/lib/dataService";
import { useSubjects } from "../../../shared/hooks/useSubjects.js";
import { StatsCard } from "./components/StatsCard";
import { BulkImportModal } from "./components/BulkImportModal.jsx";
import {
  getTaxonomyLabel,
  quizTaxonomyOptions,
} from "./components/quizTaxonomy";

import { confirmOnce } from "../../../shared/components/common/ConfirmModal";
import EmptyState from "../../../shared/components/ui/EmptyState";
import { DIFFICULTY_LEVELS } from "../../../shared/config/difficultyConfig.js";

const DEFAULT_QUIZ_FORM = {
  title: "",
  description: "",
  subject: "",
  subjectId: null,
  chapter: "",
  chapterId: null,
  topic: "",
  topicId: null,
  duration: 15,
  totalMarks: 20,
  passingMarks: 8,
  negativeMarking: 0.5,
  difficulty: "medium",
  instructions:
    "• Read each question carefully before answering.\n• Each correct answer awards marks indicated.\n• Negative marks apply for wrong answers.",
  isPublic: true,
  shuffleQuestions: true,
  shuffleOptions: true,
  showAnswers: true,
  isPro: false,
  status: "active",
  tags: [],
  expectedVersion: null,
};

export default function QuizzesManager() {
  const { subjects, loading: _subjectsLoading } = useSubjects();
  const [quizzes, setQuizzes] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [topics, setTopics] = useState([]);
  const [allQuestions, setAllQuestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Filters & Tabs
  const [activeSubjectTab, setActiveSubjectTab] = useState("all");
  const [selectedDifficulty, setSelectedDifficulty] = useState("all");
  const [selectedStatus, setSelectedStatus] = useState("all");
  const [selectedProFilter, setSelectedProFilter] = useState("all"); // 'all', 'free', 'pro'
  const [searchQuery, setSearchQuery] = useState("");

  // Pagination & Multi-select
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [selectedQuizIds, setSelectedQuizIds] = useState([]);

  // Modals & Drawers
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingQuiz, setEditingQuiz] = useState(null);
  const [formData, setFormData] = useState(DEFAULT_QUIZ_FORM);
  const [activeFormTab, setActiveFormTab] = useState("basic"); // 'basic' | 'questions' | 'settings'

  // Quiz Question Manager Sub-State
  const [quizQuestions, setQuizQuestions] = useState([]);
  const [showQuestionPicker, setShowQuestionPicker] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerPage, setPickerPage] = useState(1);
  const [pickerHasMore, setPickerHasMore] = useState(false);
  const quizTaxonomy = useMemo(
    () =>
      quizTaxonomyOptions(
        subjects,
        chapters,
        topics,
        formData.subject,
        formData.chapter,
      ),
    [subjects, chapters, topics, formData.subject, formData.chapter],
  );

  // AI Quiz Generator Modal State
  const [showAiModal, setShowAiModal] = useState(false);
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [aiTopic, setAiTopic] = useState("");
  const [aiSubject, setAiSubject] = useState("");
  const [aiCount, setAiCount] = useState(5);
  const [aiDifficulty, _setAiDifficulty] = useState("medium");
  const [aiGenerating, setAiGenerating] = useState(false);

  // Preview Drawer
  const [previewQuiz, setPreviewQuiz] = useState(null);

  // Fetch Quizzes and Metadata
  const fetchAllData = useCallback(async (signal) => {
    try {
      setLoading(true);
      const [qRes, cRes, tRes, quesRes] = await Promise.all([
        adminAPI.apiClient.get("/admin/quizzes", { signal }),
        adminAPI.apiClient
          .get("/admin/chapters", { signal })
          .catch(() => ({ data: { data: [] } })),
        adminAPI.apiClient
          .get("/admin/topics", { signal })
          .catch(() => ({ data: { data: [] } })),
        adminAPI.apiClient
          .get("/admin/questions", { params: { limit: 100, page: 1 }, signal })
          .catch(() => ({ data: { data: [] } })),
      ]);

      setQuizzes(qRes.data?.data || qRes.data || []);
      setChapters(cRes.data?.data?.data || cRes.data?.data || []);
      setTopics(tRes.data?.data?.data || tRes.data?.data || []);
      const initialQuestions = quesRes.data?.data || quesRes.data || [];
      setAllQuestions(Array.isArray(initialQuestions) ? initialQuestions : []);
      const pag = quesRes.data?.pagination;
      setPickerHasMore(
        pag
          ? (pag.page || 1) < (pag.totalPages || 1)
          : initialQuestions.length >= 100,
      );
    } catch (error) {
      if (
        error?.name === "CanceledError" ||
        error?.name === "AbortError" ||
        error?.code === "ERR_CANCELED"
      ) {
        return;
      }
      logger.error("Error fetching quizzes:", error);
      toast.error("Failed to load quizzes");
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchAllData(controller.signal);
    return () => controller.abort();
  }, [fetchAllData]);

  // Live server-side search in Question Picker so questions beyond first 100 are searchable
  const loadPickerQuestions = useCallback(
    async (pageNum = 1, searchStr = pickerSearch, signal) => {
      try {
        setPickerLoading(true);
        const params = { limit: 100, page: pageNum };
        if (searchStr?.trim()) params.search = searchStr.trim();
        const res = await adminAPI.apiClient.get("/admin/questions", {
          params,
          signal,
        });
        const fetched = res.data?.data || res.data || [];
        if (Array.isArray(fetched) && fetched.length > 0) {
          setAllQuestions((prev) => {
            const map = new Map(prev.map((q) => [String(q.id || q._id), q]));
            for (const q of fetched) {
              const qid = q.id || q._id;
              if (qid != null) map.set(String(qid), q);
            }
            return Array.from(map.values());
          });
        }
        const pag = res.data?.pagination;
        setPickerPage(pageNum);
        setPickerHasMore(
          pag
            ? (pag.page || pageNum) < (pag.totalPages || 1)
            : Array.isArray(fetched) && fetched.length >= 100,
        );
      } catch (err) {
        if (
          err?.name === "CanceledError" ||
          err?.name === "AbortError" ||
          err?.code === "ERR_CANCELED"
        ) {
          return;
        }
        logger.warn("Picker question search failed:", err);
      } finally {
        if (!signal?.aborted) setPickerLoading(false);
      }
    },
    [pickerSearch],
  );

  useEffect(() => {
    if (!showQuestionPicker) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      loadPickerQuestions(1, pickerSearch, controller.signal);
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [showQuestionPicker, pickerSearch, loadPickerQuestions]);

  // Statistics Calculation
  const stats = useMemo(() => {
    const getStatus = (q) =>
      String(
        q.status || (q.isActive || q.is_active ? "active" : "draft"),
      ).toLowerCase();
    const total = quizzes.length;
    const active = quizzes.filter((q) => getStatus(q) === "active").length;
    const drafts = quizzes.filter((q) => getStatus(q) === "draft").length;
    const proQuizzes = quizzes.filter((q) => q.isPro || q.is_pro).length;
    return { total, active, drafts, proQuizzes };
  }, [quizzes]);

  // Subject Tab Counts - O(S+Q) via index, fixes O(S*Q) jank
  const subjectCounts = useMemo(() => {
    const index = new Map();
    for (const q of quizzes) {
      const key = String(
        q.subject || q.subject_id || q.subjectId || "",
      ).toLowerCase();
      index.set(key, (index.get(key) || 0) + 1);
    }
    const map = { all: quizzes.length };
    for (const s of subjects) {
      const sId = String(s.id || s._id || "").toLowerCase();
      const sName = String(s.label || s.name || "").toLowerCase();
      map[s.id] =
        (index.get(sId) || 0) +
        (sName && sName !== sId ? index.get(sName) || 0 : 0);
    }
    return map;
  }, [quizzes, subjects]);

  // Memoized subject lookup for getSubjectName - avoids find per row O(S*Q)
  const subjectLookup = useMemo(() => {
    const m = new Map();
    for (const s of subjects) {
      m.set(String(s.id).toLowerCase(), s);
      if (s._id) m.set(String(s._id).toLowerCase(), s);
      if (s.label) m.set(String(s.label).toLowerCase(), s);
      if (s.name) m.set(String(s.name).toLowerCase(), s);
    }
    return m;
  }, [subjects]);

  // Normalization Helpers - uses lookup map (must be after subjectLookup)
  const getSubjectName = useCallback(
    (subjectVal) => {
      if (!subjectVal) return "General";
      const found = subjectLookup.get(String(subjectVal).toLowerCase());
      return found?.label || found?.name || subjectVal;
    },
    [subjectLookup],
  );

  // Filtered Quizzes
  const filteredQuizzes = useMemo(() => {
    return quizzes.filter((q) => {
      // 1. Subject Tab (uses lookup map to avoid O(S*Q) find per row)
      if (activeSubjectTab !== "all") {
        const qSub = String(
          q.subject || q.subject_id || q.subjectId || "",
        ).toLowerCase();
        const activeKey = String(activeSubjectTab).toLowerCase();
        const activeSubObj = subjectLookup.get(activeKey);
        const sName = String(
          activeSubObj?.label || activeSubObj?.name || "",
        ).toLowerCase();
        const matchesSubject = qSub === activeKey || (sName && qSub === sName);
        if (!matchesSubject) return false;
      }

      // 2. Difficulty
      if (selectedDifficulty !== "all") {
        const diff = String(q.difficulty || "medium").toLowerCase();
        if (diff !== selectedDifficulty.toLowerCase()) return false;
      }

      // 3. Status
      if (selectedStatus !== "all") {
        const st = String(
          q.status || (q.is_active || q.isActive ? "active" : "draft"),
        ).toLowerCase();
        if (st !== selectedStatus.toLowerCase()) return false;
      }

      // 4. Pro Filter
      if (selectedProFilter === "pro" && !(q.isPro || q.is_pro)) return false;
      if (selectedProFilter === "free" && (q.isPro || q.is_pro)) return false;

      // 5. Search Query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const title = String(q.title || "").toLowerCase();
        const desc = String(q.description || "").toLowerCase();
        const topic = String(q.topic || "").toLowerCase();
        const id = String(q.id || q._id || "");

        return (
          title.includes(query) ||
          desc.includes(query) ||
          topic.includes(query) ||
          id.includes(query)
        );
      }

      return true;
    });
  }, [
    quizzes,
    activeSubjectTab,
    selectedDifficulty,
    selectedStatus,
    selectedProFilter,
    searchQuery,
    subjectLookup,
  ]);

  // Paginated List
  const totalPages = Math.ceil(filteredQuizzes.length / pageSize) || 1;
  const paginatedQuizzes = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredQuizzes.slice(start, start + pageSize);
  }, [filteredQuizzes, currentPage, pageSize]);

  // Create / Edit Modal Opener
  const handleOpenCreateModal = () => {
    setEditingQuiz(null);
    setPickerSearch("");
    const defaultSubject =
      activeSubjectTab !== "all"
        ? subjects.find(
            (s) =>
              String(s.id) === String(activeSubjectTab) ||
              String(s.label || s.name).toLowerCase() ===
                String(activeSubjectTab).toLowerCase(),
          )
        : subjects[0];
    setFormData({
      ...DEFAULT_QUIZ_FORM,
      subject:
        defaultSubject?.label ||
        defaultSubject?.name ||
        (activeSubjectTab !== "all" ? activeSubjectTab : ""),
      subjectId: defaultSubject?.id ?? null,
    });
    setQuizQuestions([]);
    setActiveFormTab("basic");
    setShowFormModal(true);
  };

  const handleOpenEditModal = async (q) => {
    setEditingQuiz(q);
    const parsedTags = Array.isArray(q.tags)
      ? q.tags
      : typeof q.tags === "string"
        ? q.tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean)
        : [];
    setFormData({
      title: q.title || "",
      description: q.description || "",
      subject: q.subject || "",
      subjectId: q.subjectId ?? q.subject_id ?? null,
      chapter: q.chapter || "",
      chapterId: q.chapterId ?? q.chapter_id ?? null,
      topic: q.topic || "",
      topicId: q.topicId ?? q.topic_id ?? null,
      duration: q.duration ?? 15,
      totalMarks: q.totalMarks ?? q.total_marks ?? 20,
      passingMarks:
        q.passingMarks ??
        q.passing_marks ??
        q.passingScore ??
        q.passing_score ??
        8,
      negativeMarking: q.negativeMarking ?? q.negative_marking ?? 0.5,
      difficulty: q.difficulty || "medium",
      instructions: q.instructions || "",
      isPublic: q.isPublic ?? q.is_public ?? true,
      shuffleQuestions: q.shuffleQuestions ?? q.shuffle_questions ?? true,
      shuffleOptions: q.shuffleOptions ?? q.shuffle_options ?? true,
      showAnswers: q.showAnswers ?? q.show_answers ?? true,
      isPro: q.isPro || q.is_pro || false,
      status: q.status || (q.isActive || q.is_active ? "active" : "draft"),
      tags: parsedTags,
      expectedVersion: q.version ?? null,
    });

    // Find questions linked to this quiz via API and fallback to local cache
    const quizId = q.id || q._id;
    const storedIds = Array.isArray(q.question_ids)
      ? q.question_ids
      : Array.isArray(q.questionIds)
        ? q.questionIds
        : [];
    let linked;
    try {
      const qParams = { quizId, limit: 500 };
      if (storedIds.length > 0) {
        qParams.ids = storedIds.join(",");
      }
      const res = await adminAPI.apiClient.get("/admin/questions", {
        params: qParams,
      });
      linked = res.data?.data || res.data || [];
    } catch (e) {
      logger.warn(
        "Could not fetch quiz questions via API, falling back to local pool:",
        e,
      );
      linked = allQuestions.filter(
        (item) =>
          String(item.quiz_id || item.quizId || item.test_id || item.testId) ===
            String(quizId) ||
          storedIds.map(String).includes(String(item.id || item._id)),
      );
    }
    setQuizQuestions(linked);

    setActiveFormTab("basic");
    setShowFormModal(true);
  };

  // Duplicate Quiz - fixed to query live linked questions, not truncated 200-item sample
  const handleDuplicateQuiz = async (q) => {
    try {
      const id = q.id || q._id;
      if (!id) throw new Error("Quiz ID missing");
      const storedIds = Array.isArray(q.question_ids)
        ? q.question_ids
        : Array.isArray(q.questionIds)
          ? q.questionIds
          : [];
      let sourceQuestions = [];
      try {
        const qParams = { quizId: id, limit: 500 };
        if (storedIds.length > 0) qParams.ids = storedIds.join(",");
        const res = await adminAPI.apiClient.get("/admin/questions", {
          params: qParams,
        });
        sourceQuestions = res.data?.data || res.data || [];
      } catch {
        sourceQuestions = allQuestions.filter(
          (item) =>
            String(
              item.quiz_id || item.quizId || item.test_id || item.testId,
            ) === String(id) ||
            storedIds.map(String).includes(String(item.id || item._id)),
        );
      }
      const questionIds = [
        ...new Set([
          ...storedIds,
          ...sourceQuestions.map((item) => item.id || item._id).filter(Boolean),
        ]),
      ];
      const payload = { questionIds };
      await adminAPI.apiClient.post(
        `/admin/quizzes/${encodeURIComponent(String(id))}/duplicate`,
        payload,
      );
      toast.success("Quiz duplicated successfully");
      fetchAllData();
    } catch (err) {
      logger.error("Failed to duplicate quiz:", err);
      toast.error(err.response?.data?.message || "Failed to duplicate quiz");
    }
  };

  // Save Quiz (Create or Update)
  const handleSaveQuiz = async (statusOverride) => {
    if (!formData.title.trim()) {
      toast.error("Quiz title is required");
      setActiveFormTab("basic");
      return;
    }

    const targetStatus = statusOverride || formData.status || "active";
    if (targetStatus === "active" && quizQuestions.length === 0) {
      toast.error(
        "An active quiz must have at least 1 question (save as draft or add questions first)",
      );
      setActiveFormTab("questions");
      return;
    }

    setSaving(true);
    const resolvedSubjectId =
      formData.subjectId ??
      quizTaxonomy.subject?.id ??
      quizTaxonomy.subject?._id ??
      null;
    const resolvedChapterId =
      formData.chapterId ??
      quizTaxonomy.chapter?.id ??
      quizTaxonomy.chapter?._id ??
      null;
    const matchedTopic = quizTaxonomy.topics.find(
      (t) =>
        getTaxonomyLabel(t).toLowerCase() ===
        String(formData.topic || "")
          .trim()
          .toLowerCase(),
    );
    const resolvedTopicId =
      formData.topicId ?? matchedTopic?.id ?? matchedTopic?._id ?? null;
    const numericDuration =
      formData.duration === ""
        ? 15
        : Math.max(1, Number(formData.duration) || 15);
    const numericTotalMarks =
      formData.totalMarks === ""
        ? 20
        : Math.max(0, Number(formData.totalMarks) || 0);
    const numericPassingMarks =
      formData.passingMarks === ""
        ? 0
        : Math.max(0, Number(formData.passingMarks) || 0);
    const numericNegativeMarking =
      formData.negativeMarking === ""
        ? 0
        : Math.max(0, Number(formData.negativeMarking) || 0);
    const cleanTags = Array.isArray(formData.tags)
      ? formData.tags.map((t) => String(t).trim()).filter(Boolean)
      : String(formData.tags || "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean);

    const payload = {
      ...formData,
      subjectId: resolvedSubjectId,
      chapterId: resolvedChapterId,
      topicId: resolvedTopicId,
      duration: numericDuration,
      totalMarks: numericTotalMarks,
      passingMarks: numericPassingMarks,
      negativeMarking: numericNegativeMarking,
      isPublic: Boolean(formData.isPublic),
      tags: cleanTags,
      status: targetStatus,
      is_active: targetStatus === "active",
      totalQuestions: quizQuestions.length,
      questionIds: quizQuestions.map((q) => q.id || q._id),
      ...(editingQuiz && formData.expectedVersion != null
        ? { expectedVersion: formData.expectedVersion }
        : {}),
    };

    try {
      if (editingQuiz) {
        const id = editingQuiz.id || editingQuiz._id;
        await adminAPI.apiClient.put(`/admin/quizzes/${id}`, payload);
        toast.success("Quiz updated successfully");
      } else {
        await adminAPI.apiClient.post("/admin/quizzes", payload);
        toast.success("Quiz created successfully");
      }
      setShowFormModal(false);
      fetchAllData();
    } catch (err) {
      logger.error("Failed to save quiz:", err);
      if (
        err.response?.status === 409 &&
        err.response?.data?.code === "VERSION_CONFLICT"
      ) {
        toast.error(
          "This quiz was modified by another session. Refreshing latest data...",
        );
        setShowFormModal(false);
        fetchAllData();
        return;
      }
      toast.error(err.response?.data?.message || "Failed to save quiz");
    } finally {
      setSaving(false);
    }
  };

  // Delete Quiz
  const handleDeleteQuiz = async (q) => {
    const ok = await confirmOnce({
      title: "Delete Quiz",
      message: `Are you sure you want to delete "${q.title}"? This will also un-link its questions.`,
      confirmText: "Delete Quiz",
      confirmVariant: "danger",
    });
    if (!ok) return;

    try {
      const id = q.id || q._id;
      await adminAPI.apiClient.delete(`/admin/quizzes/${id}`);
      toast.success("Quiz deleted successfully");
      setQuizzes((prev) => prev.filter((item) => (item.id || item._id) !== id));
    } catch (err) {
      toast.error("Failed to delete quiz");
    }
  };

  // Toggle Status
  const handleToggleStatus = async (q) => {
    const id = q.id || q._id;
    const newStatus =
      q.status === "active" || q.isActive || q.is_active ? "draft" : "active";
    const storedIds = Array.isArray(q.question_ids)
      ? q.question_ids
      : Array.isArray(q.questionIds)
        ? q.questionIds
        : [];
    const qCount = Number(
      q.totalQuestions ??
        q.total_questions ??
        q.questionCount ??
        storedIds.length ??
        0,
    );
    if (newStatus === "active" && storedIds.length === 0 && qCount === 0) {
      toast.error(
        "An active quiz must have at least 1 question (add questions first)",
      );
      return;
    }
    try {
      const res = await adminAPI.apiClient.put(`/admin/quizzes/${id}`, {
        status: newStatus,
        is_active: newStatus === "active",
        isActive: newStatus === "active",
        ...(storedIds.length > 0 ? { questionIds: storedIds } : {}),
        ...(q.version != null ? { expectedVersion: q.version } : {}),
      });
      const updatedVersion = res.data?.data?.version;
      toast.success(`Quiz marked as ${newStatus}`);
      setQuizzes((prev) =>
        prev.map((item) =>
          (item.id || item._id) === id
            ? {
                ...item,
                status: newStatus,
                is_active: newStatus === "active",
                isActive: newStatus === "active",
                ...(updatedVersion != null ? { version: updatedVersion } : {}),
              }
            : item,
        ),
      );
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to update status");
    }
  };

  // Bulk Operations - fixed: selects filtered (user expectation) with paginated fallback, adds aria support
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      const ids =
        filteredQuizzes.length <= 100
          ? filteredQuizzes.map((q) => q.id || q._id)
          : paginatedQuizzes.map((q) => q.id || q._id);
      setSelectedQuizIds(ids);
    } else {
      setSelectedQuizIds([]);
    }
  };
  const isAllQuizzesSelected = (() => {
    if (filteredQuizzes.length <= 100) {
      return (
        filteredQuizzes.length > 0 &&
        filteredQuizzes.every((q) => selectedQuizIds.includes(q.id || q._id))
      );
    }
    return (
      paginatedQuizzes.length > 0 &&
      paginatedQuizzes.every((q) => selectedQuizIds.includes(q.id || q._id))
    );
  })();

  const handleSelectRow = (id) => {
    setSelectedQuizIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkStatus = async (newStatus) => {
    if (selectedQuizIds.length === 0) return;
    try {
      const res = await adminAPI.bulkStatusQuizzes(selectedQuizIds, newStatus);
      const updatedCount = res.data?.updated ?? selectedQuizIds.length;
      const errors = res.data?.errors || [];
      if (errors.length === 0) {
        toast.success(`${updatedCount} quizzes set to ${newStatus}`);
      } else {
        const reason = errors[0]?.message ? ` (${errors[0].message})` : "";
        toast.error(
          `${updatedCount} updated, ${errors.length} failed${reason}`,
        );
      }
      setSelectedQuizIds([]);
      fetchAllData();
    } catch (err) {
      const backendMsg =
        err.response?.data?.errors?.[0]?.message ||
        err.response?.data?.message ||
        "Failed to update quizzes";
      toast.error(backendMsg);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedQuizIds.length === 0) return;
    const ok = await confirmOnce({
      title: "Delete Selected Quizzes",
      message: `Are you sure you want to delete ${selectedQuizIds.length} quizzes?`,
      confirmText: "Delete All Selected",
      confirmVariant: "danger",
    });
    if (!ok) return;

    const results = await Promise.allSettled(
      selectedQuizIds.map((id) =>
        adminAPI.apiClient.delete(`/admin/quizzes/${id}`),
      ),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed === 0) {
      toast.success(`${selectedQuizIds.length} quizzes deleted`);
      setSelectedQuizIds([]);
      fetchAllData();
    } else if (failed === results.length) {
      toast.error(`Failed to delete ${failed} quizzes`);
    } else {
      toast.success(`${results.length - failed} deleted, ${failed} failed`);
      setSelectedQuizIds([]);
      fetchAllData();
    }
  };

  // AI Quiz Generator - clamped to prevent cost blow-up (5/10/15 UI but manual 1000 blocked)
  const clampedAiCount = Math.min(Math.max(Number(aiCount) || 5, 1), 15);
  const handleAiQuizGenerate = async () => {
    if (!aiTopic.trim()) {
      toast.error("Please enter a quiz topic or theme");
      return;
    }
    if (clampedAiCount !== Number(aiCount)) {
      toast.error("AI count clamped to 1-15");
      setAiCount(clampedAiCount);
    }

    setAiGenerating(true);
    try {
      const selectedSubName = aiSubject || subjects[0]?.label || "General";

      // 1. Generate questions via AI
      const qRes = await adminAPI.apiClient.post(
        "/admin/ai/generate-questions",
        {
          topic: aiTopic,
          subject: selectedSubName,
          count: clampedAiCount,
          difficulty: aiDifficulty,
          isPractice: true,
        },
      );

      const rawQuestions = qRes.data?.data || [];
      const questionIds = Array.isArray(rawQuestions)
        ? [
            ...new Set(
              rawQuestions.map((q) => q.id || q._id || q).filter(Boolean),
            ),
          ]
        : [];

      if (questionIds.length === 0) {
        toast.error(
          "AI did not return any questions. Try a different topic or fewer questions.",
        );
        return;
      }

      const actualCount = questionIds.length;
      const computedTotalMarks =
        rawQuestions.reduce((sum, q) => sum + (Number(q?.marks) || 2), 0) ||
        actualCount * 2;
      const hasInactiveFallback = Boolean(
        qRes.data?.isTemplateFallback ||
        qRes.data?.fallback ||
        rawQuestions.some(
          (q) =>
            q?.isActive === false ||
            q?.is_active === false ||
            q?.generatedBy === "template_fallback" ||
            q?.generated_by === "template_fallback",
        ),
      );

      // 2. Create the Quiz in database using actual returned question count & marks
      const quizPayload = {
        title: `${aiTopic} - Rapid Quiz`,
        description: `AI generated practice quiz on ${aiTopic} covering key concepts.`,
        subject: selectedSubName,
        topic: aiTopic,
        duration: Math.max(5, actualCount * 2),
        totalMarks: computedTotalMarks,
        passingMarks: Math.ceil(computedTotalMarks * 0.4),
        difficulty: aiDifficulty,
        status: hasInactiveFallback ? "draft" : "active",
        is_active: !hasInactiveFallback,
        questionIds: questionIds,
        totalQuestions: actualCount,
        shuffleQuestions: true,
        showAnswers: true,
      };

      await adminAPI.apiClient.post("/admin/quizzes", quizPayload);
      if (hasInactiveFallback) {
        toast(
          `Created draft quiz with ${actualCount} fallback questions (inactive until reviewed).`,
          { icon: "⚠️" },
        );
      } else {
        toast.success(
          `Successfully generated quiz with ${actualCount} questions!`,
        );
      }
      setShowAiModal(false);
      setAiTopic("");
      fetchAllData();
    } catch (err) {
      logger.error("AI Quiz Generator error:", err);
      toast.error(
        err.response?.data?.message || "Failed to generate quiz with AI",
      );
    } finally {
      setAiGenerating(false);
    }
  };

  // Bulk Import Quizzes Handler
  const handleBulkImport = async (file) => {
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await adminAPI.bulkUploadQuizzes(formData);
      const count = res.data?.count ?? res.data?.data?.length ?? 0;
      const skipped = res.data?.skipped ?? 0;
      if (count === 0) {
        const msg =
          skipped > 0
            ? `No quizzes imported (${skipped} rows were skipped)`
            : "No valid quizzes were imported from file";
        const zeroErr = new Error(msg);
        zeroErr.skipDetails = res.data?.skipDetails || res.data?.errors || [];
        throw zeroErr;
      }
      toast.success(
        `Imported ${count} quizzes successfully!${skipped > 0 ? ` (${skipped} rows skipped)` : ""}`,
      );
      setShowBulkImportModal(false);
      fetchAllData();
    } catch (err) {
      logger.error("Failed to bulk import quizzes:", err);
      const customErr = new Error(
        err.response?.data?.message ||
          err.message ||
          "Failed to import quizzes",
      );
      customErr.skipDetails =
        err.skipDetails ||
        err.response?.data?.skipDetails ||
        err.response?.data?.errors;
      throw customErr;
    }
  };

  // Available questions in picker
  const pickerFilteredQuestions = useMemo(() => {
    const query = pickerSearch.toLowerCase();
    const attachedIds = new Set(quizQuestions.map((q) => q.id || q._id));
    return allQuestions
      .filter((q) => !attachedIds.has(q.id || q._id))
      .filter((q) => {
        if (!query) return true;
        const text = String(
          q.questionText ?? q.question_text ?? q.text ?? "",
        ).toLowerCase();
        const sub = String(q.subject ?? q.subject_id ?? "").toLowerCase();
        return text.includes(query) || sub.includes(query);
      });
  }, [allQuestions, quizQuestions, pickerSearch]);

  return (
    <div className="p-4 max-w-7xl mx-auto space-y-6">
      {/* 1. Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-gray-800 p-5 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
              <Brain className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-gray-900 dark:text-white">
                Quiz Management
              </h1>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Create and manage timed quizzes, subject challenges, and daily
                practice tests
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={() => setShowAiModal(true)}
            className="px-3.5 py-2 bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/50 dark:hover:bg-purple-900/50 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 text-xs font-bold rounded-xl flex items-center gap-1.5 transition shadow-sm cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-purple-500 animate-pulse" />
            AI Quiz Builder
          </button>

          <button
            onClick={() => setShowBulkImportModal(true)}
            className="px-3.5 py-2 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 text-xs font-bold rounded-xl flex items-center gap-1.5 transition shadow-sm cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Bulk Import Quizzes
          </button>

          <button
            onClick={handleOpenCreateModal}
            className="px-4 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm transition transform active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />+ Create New Quiz
          </button>
        </div>
      </div>

      {/* 2. Top Stats Overview */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatsCard
          icon={Brain}
          label="Total Quizzes"
          value={stats.total}
          color="indigo"
        />

        <StatsCard
          icon={CheckCircle}
          label="Active Live Quizzes"
          value={stats.active}
          color="green"
        />

        <StatsCard
          icon={AlertCircle}
          label="Draft Quizzes"
          value={stats.drafts}
          color="yellow"
        />

        <StatsCard
          icon={Award}
          label="Pro Quizzes"
          value={stats.proQuizzes}
          color="purple"
        />
      </div>

      {/* 3. Subject Navigation Tabs */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-2 shadow-sm">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide py-1">
          <button
            onClick={() => {
              setActiveSubjectTab("all");
              setCurrentPage(1);
            }}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap cursor-pointer ${
              activeSubjectTab === "all"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700"
            }`}
          >
            <span>📚 All Subjects</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                activeSubjectTab === "all"
                  ? "bg-white/20 text-white"
                  : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300"
              }`}
            >
              {subjectCounts.all || 0}
            </span>
          </button>

          {subjects.map((sub) => {
            const count = subjectCounts[sub.id] || 0;
            const isActive = String(activeSubjectTab) === String(sub.id);
            return (
              <button
                key={sub.id}
                onClick={() => {
                  setActiveSubjectTab(sub.id);
                  setCurrentPage(1);
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                  isActive
                    ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-sm"
                    : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700"
                }`}
              >
                <span>
                  {sub.icon || "▪"} {sub.label || sub.name}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                    isActive
                      ? "bg-white/20 text-white"
                      : "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Secondary Filter & Search Bar */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4 shadow-sm space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          {/* Search Box */}
          <div className="md:col-span-2 relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search quiz title, description, topic or ID"
              placeholder="Search quiz title, description, topic or ID..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-8 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white placeholder-gray-400 outline-none focus:border-indigo-500 transition"
            />

            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-xs"
              >
                ✕
              </button>
            )}
          </div>

          {/* Difficulty Filter */}
          <div>
            <select
              aria-label="Difficulty"
              value={selectedDifficulty}
              onChange={(e) => {
                setSelectedDifficulty(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-indigo-500"
            >
              <option value="all">Difficulty: All</option>
              {DIFFICULTY_LEVELS.map((lvl) => (
                <option key={lvl.value} value={lvl.value}>
                  {lvl.label || lvl.value}
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div>
            <select
              aria-label="Status"
              value={selectedStatus}
              onChange={(e) => {
                setSelectedStatus(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-indigo-500"
            >
              <option value="all">Status: All</option>
              <option value="active">Active</option>
              <option value="draft">Draft</option>
            </select>
          </div>
        </div>

        {/* Quick Filter Pill Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100 dark:border-gray-700/60 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-gray-400 font-semibold uppercase text-[10px] tracking-wider">
              Access:
            </span>
            <button
              onClick={() => {
                setSelectedProFilter("all");
                setCurrentPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                selectedProFilter === "all"
                  ? "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300"
                  : "text-gray-500 hover:bg-gray-100"
              }`}
            >
              All Access
            </button>
            <button
              onClick={() => {
                setSelectedProFilter("free");
                setCurrentPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                selectedProFilter === "free"
                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                  : "text-gray-500 hover:bg-gray-100"
              }`}
            >
              Free Quizzes
            </button>
            <button
              onClick={() => {
                setSelectedProFilter("pro");
                setCurrentPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                selectedProFilter === "pro"
                  ? "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300"
                  : "text-gray-500 hover:bg-gray-100"
              }`}
            >
              Pro Pass Required
            </button>
          </div>

          <div className="flex items-center gap-2">
            {(searchQuery ||
              selectedDifficulty !== "all" ||
              selectedStatus !== "all" ||
              selectedProFilter !== "all") && (
              <button
                onClick={() => {
                  setSearchQuery("");
                  setSelectedDifficulty("all");
                  setSelectedStatus("all");
                  setSelectedProFilter("all");
                  setCurrentPage(1);
                }}
                className="text-xs text-indigo-600 hover:text-indigo-700 font-semibold cursor-pointer"
              >
                Reset Filters
              </button>
            )}
            <span className="text-gray-400 text-xs">
              Showing <strong>{filteredQuizzes.length}</strong> quizzes
            </span>
          </div>
        </div>
      </div>

      {/* 5. Bulk Action Floating Bar */}
      {selectedQuizIds.length > 0 && (
        <div className="bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 p-3 rounded-xl flex items-center justify-between gap-3 text-xs shadow-sm">
          <div className="flex items-center gap-2 font-semibold text-indigo-800 dark:text-indigo-300">
            <CheckCircle className="w-4 h-4 text-indigo-600" />
            <span>{selectedQuizIds.length} quizzes selected</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => handleBulkStatus("active")}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg shadow-sm transition cursor-pointer"
            >
              Set Active
            </button>
            <button
              onClick={() => handleBulkStatus("draft")}
              className="px-3 py-1.5 bg-gray-600 hover:bg-gray-700 text-white font-semibold rounded-lg shadow-sm transition cursor-pointer"
            >
              Set Draft
            </button>
            <button
              onClick={handleBulkDelete}
              className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-lg shadow-sm transition cursor-pointer"
            >
              Delete Selected
            </button>
            <button
              onClick={() => setSelectedQuizIds([])}
              className="px-2 py-1 text-gray-500 hover:text-gray-700 text-xs font-semibold cursor-pointer"
            >
              Deselect All
            </button>
          </div>
        </div>
      )}

      {/* 6. Quizzes Data Table */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
        {loading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading quizzes"
            className="overflow-x-auto"
          >
            <span className="sr-only">Loading quizzes...</span>
            <table
              aria-hidden="true"
              className="w-full text-left border-collapse text-xs"
            >
              <thead>
                <tr className="bg-gray-50 dark:bg-gray-900/50 border-b border-gray-200 dark:border-gray-700">
                  <th className="p-3.5 w-10">
                    <div className="skeleton-enhanced w-4 h-4 rounded mx-auto" />
                  </th>
                  <th className="p-3.5 w-12">
                    <div className="skeleton-enhanced h-3 w-4 rounded mx-auto" />
                  </th>
                  <th className="p-3.5 min-w-[260px]">
                    <div className="skeleton-enhanced h-3 w-32 rounded" />
                  </th>
                  <th className="p-3.5 min-w-[140px]">
                    <div className="skeleton-enhanced h-3 w-24 rounded" />
                  </th>
                  <th className="p-3.5 min-w-[140px]">
                    <div className="skeleton-enhanced h-3 w-28 rounded" />
                  </th>
                  <th className="p-3.5 w-24">
                    <div className="skeleton-enhanced h-3 w-14 rounded mx-auto" />
                  </th>
                  <th className="p-3.5 w-20">
                    <div className="skeleton-enhanced h-3 w-12 rounded mx-auto" />
                  </th>
                  <th className="p-3.5 w-28">
                    <div className="skeleton-enhanced h-3 w-14 rounded ml-auto" />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700/60">
                {[0, 1, 2, 3, 4, 5].map((rowIdx) => (
                  <tr key={rowIdx}>
                    <td className="p-3.5">
                      <div className="skeleton-enhanced w-4 h-4 rounded mx-auto" />
                    </td>
                    <td className="p-3.5">
                      <div className="skeleton-enhanced h-3.5 w-5 rounded mx-auto" />
                    </td>
                    <td className="p-3.5 space-y-1.5">
                      <div className="skeleton-enhanced h-4 w-52 rounded" />
                      <div className="skeleton-enhanced h-3 w-36 rounded" />
                    </td>
                    <td className="p-3.5">
                      <div className="skeleton-enhanced h-5 w-24 rounded-full" />
                    </td>
                    <td className="p-3.5">
                      <div className="flex items-center gap-1.5">
                        <div className="skeleton-enhanced h-4 w-10 rounded" />
                        <div className="skeleton-enhanced h-4 w-12 rounded" />
                        <div className="skeleton-enhanced h-4 w-12 rounded" />
                      </div>
                    </td>
                    <td className="p-3.5">
                      <div className="skeleton-enhanced h-5 w-16 rounded-full mx-auto" />
                    </td>
                    <td className="p-3.5">
                      <div className="skeleton-enhanced h-5 w-14 rounded-full mx-auto" />
                    </td>
                    <td className="p-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <div className="skeleton-enhanced h-6 w-6 rounded-md" />
                        <div className="skeleton-enhanced h-6 w-6 rounded-md" />
                        <div className="skeleton-enhanced h-6 w-6 rounded-md" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : filteredQuizzes.length === 0 ? (
          <div className="p-6 sm:p-8 text-center">
            <EmptyState
              title="No Quizzes Found"
              description="Create a new quiz or use AI Quiz Builder to generate rapid tests."
              actionLabel="+ Create New Quiz"
              onAction={handleOpenCreateModal}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-gray-50 dark:bg-gray-900/50 border-b border-gray-200 dark:border-gray-700 text-gray-500 font-semibold">
                  <th className="p-3.5 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={isAllQuizzesSelected}
                      onChange={handleSelectAll}
                      aria-label="Select all quizzes"
                      className="rounded text-indigo-600 focus:ring-indigo-500"
                    />
                  </th>
                  <th className="p-3.5 w-12 text-center">#</th>
                  <th className="p-3.5 min-w-[260px]">
                    Quiz Title &amp; Details
                  </th>
                  <th className="p-3.5 min-w-[140px]">Subject / Topic</th>
                  <th className="p-3.5 min-w-[140px]">
                    Specs (Qs • Time • Marks)
                  </th>
                  <th className="p-3.5 w-24 text-center">Difficulty</th>
                  <th className="p-3.5 w-20 text-center">Status</th>
                  <th className="p-3.5 w-28 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700/60">
                {paginatedQuizzes.map((q, idx) => {
                  const id = q.id || q._id;
                  const isSelected = selectedQuizIds.includes(id);
                  const diff = (q.difficulty || "medium").toLowerCase();
                  const diffObj =
                    DIFFICULTY_LEVELS.find((d) => d.value === diff) ||
                    DIFFICULTY_LEVELS[1];
                  const isPro = q.isPro || q.is_pro;
                  const totalQ =
                    q.totalQuestions ||
                    q.total_questions ||
                    allQuestions.filter(
                      (item) =>
                        String(item.quiz_id || item.quizId) === String(id),
                    ).length;

                  return (
                    <tr
                      key={id}
                      className={`hover:bg-gray-50/80 dark:hover:bg-gray-700/40 transition-colors ${
                        isSelected
                          ? "bg-indigo-50/50 dark:bg-indigo-950/20"
                          : ""
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="p-3.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select quiz ${(currentPage - 1) * pageSize + idx + 1}`}
                          checked={isSelected}
                          onChange={() => handleSelectRow(id)}
                          className="rounded text-indigo-600 focus:ring-indigo-500"
                        />
                      </td>

                      {/* Number */}
                      <td className="p-3.5 text-center font-mono text-gray-400">
                        {(currentPage - 1) * pageSize + idx + 1}
                      </td>

                      {/* Title & Description */}
                      <td className="p-3.5">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-bold text-gray-900 dark:text-white text-xs">
                              {q.title}
                            </p>
                            {isPro ? (
                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 text-[10px] font-bold">
                                PRO PASS
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400 text-[10px] font-semibold">
                                FREE
                              </span>
                            )}
                          </div>

                          {q.description && (
                            <p className="text-[11px] text-gray-500 dark:text-gray-400 line-clamp-1">
                              {q.description}
                            </p>
                          )}
                          <span className="text-[10px] font-mono text-gray-400">
                            ID: {id}
                          </span>
                        </div>
                      </td>

                      {/* Subject & Topic */}
                      <td className="p-3.5">
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 font-semibold text-[11px]">
                            {getSubjectName(q.subject || q.subject_id)}
                          </span>
                          {q.topic && (
                            <div
                              className="text-[10px] text-gray-500 dark:text-gray-400 truncate max-w-[140px]"
                              title={`Topic: ${q.topic}`}
                            >
                              Topic: {q.topic}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Specs */}
                      <td className="p-3.5">
                        <div className="space-y-1 text-gray-700 dark:text-gray-300 font-medium">
                          <div className="flex items-center gap-1.5">
                            <FileText className="w-3 h-3 text-indigo-500" />
                            <span>{totalQ} Questions</span>
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-gray-500">
                            <Clock className="w-3 h-3 text-amber-500" />
                            <span>
                              {q.duration || 15} mins • {q.totalMarks || 20}{" "}
                              Marks
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Difficulty Badge */}
                      <td className="p-3.5 text-center">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${diffObj.color}`}
                        >
                          {diff}
                        </span>
                      </td>

                      {/* Status Toggle */}
                      <td className="p-3.5 text-center">
                        <button
                          onClick={() => handleToggleStatus(q)}
                          className={`px-2 py-1 rounded-full text-[10px] font-bold transition cursor-pointer ${
                            q.status === "active" || q.isActive || q.is_active
                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                              : "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300"
                          }`}
                        >
                          {q.status === "active" || q.isActive || q.is_active
                            ? "● Active"
                            : "○ Draft"}
                        </button>
                      </td>

                      {/* Actions */}
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => setPreviewQuiz(q)}
                            className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 rounded-lg transition"
                            title="Preview Quiz"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleOpenEditModal(q)}
                            className="p-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 rounded-lg transition"
                            title="Edit Quiz & Questions"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDuplicateQuiz(q)}
                            className="p-1.5 hover:bg-purple-50 dark:hover:bg-purple-950/50 text-purple-600 rounded-lg transition"
                            title="Duplicate Quiz"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteQuiz(q)}
                            className="p-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600 rounded-lg transition"
                            title="Delete Quiz"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {filteredQuizzes.length > 0 && (
          <div className="p-4 bg-gray-50 dark:bg-gray-900/50 border-t border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="text-gray-500 dark:text-gray-400">
              Page <strong>{currentPage}</strong> of{" "}
              <strong>{totalPages}</strong> ({filteredQuizzes.length} total
              quizzes)
            </div>

            <div className="flex items-center gap-2">
              <select
                aria-label="Page size"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="px-2 py-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-xs outline-none"
              >
                <option value={10}>10 per page</option>
                <option value={15}>15 per page</option>
                <option value={30}>30 per page</option>
              </select>

              <button
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => p - 1)}
                className="px-3 py-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-100 transition cursor-pointer"
              >
                Previous
              </button>

              <button
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => p + 1)}
                className="px-3 py-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-100 transition cursor-pointer"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 7. Comprehensive Multi-Tab Quiz Creator / Editor Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-4xl max-h-[92vh] overflow-hidden flex flex-col shadow-2xl border border-gray-200 dark:border-gray-800">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                  {editingQuiz
                    ? "Edit Quiz & Manage Questions"
                    : "Create New Quiz"}
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Configure timing, scoring, question attachments, and instant
                  solution reveal
                </p>
              </div>
              <button
                onClick={() => setShowFormModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-200 dark:hover:bg-gray-700 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Tab Switcher */}
            <div className="flex items-center gap-2 px-6 pt-3 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900">
              <button
                type="button"
                onClick={() => setActiveFormTab("basic")}
                className={`px-4 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                  activeFormTab === "basic"
                    ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                    : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
              >
                📋 1. Basic Info &amp; Specs
              </button>
              <button
                type="button"
                onClick={() => setActiveFormTab("questions")}
                className={`px-4 py-2 text-xs font-bold border-b-2 transition cursor-pointer flex items-center gap-1.5 ${
                  activeFormTab === "questions"
                    ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                    : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
              >
                <span>❓ 2. Questions ({quizQuestions.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveFormTab("settings")}
                className={`px-4 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                  activeFormTab === "settings"
                    ? "border-indigo-600 text-indigo-600 dark:text-indigo-400"
                    : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
              >
                ⚙ 3. Instructions &amp; Rules
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Tab 1: Basic Info */}
              {activeFormTab === "basic" && (
                <div className="space-y-4">
                  {/* Title */}
                  <div>
                    <label
                      htmlFor="quiz-title"
                      className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Quiz Title <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="quiz-title"
                      type="text"
                      value={formData.title}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          title: e.target.value,
                        }))
                      }
                      placeholder="e.g. Reasoning Speed Drill - Series & Analogies 01"
                      className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-indigo-500 font-semibold"
                    />
                  </div>

                  {/* Description */}
                  <div>
                    <label
                      htmlFor="description-overview"
                      className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Description / Overview
                    </label>
                    <textarea
                      id="description-overview"
                      rows={2}
                      value={formData.description}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          description: e.target.value,
                        }))
                      }
                      placeholder="Brief overview of the quiz topics and target exam audience..."
                      className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-indigo-500"
                    />
                  </div>

                  {/* Subject, Chapter & Topic Hierarchy */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label
                        htmlFor="subject"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Subject
                      </label>
                      <select
                        id="subject"
                        value={
                          getTaxonomyLabel(quizTaxonomy.subject) ||
                          formData.subject
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          const matchedSub = subjects.find(
                            (s) =>
                              String(s.label || s.name).toLowerCase() ===
                              String(val).toLowerCase(),
                          );
                          setFormData((prev) => ({
                            ...prev,
                            subject: val,
                            subjectId: matchedSub?.id ?? null,
                            chapter: "",
                            chapterId: null,
                            topic: "",
                            topicId: null,
                          }));
                        }}
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none focus:border-indigo-500"
                      >
                        <option value="">— Select Subject —</option>
                        {formData.subject && !quizTaxonomy.subject && (
                          <option value={formData.subject}>
                            {formData.subject} (saved)
                          </option>
                        )}
                        {subjects.map((s, idx) => (
                          <option
                            key={s.id || s.label || s.name || idx}
                            value={s.label || s.name}
                          >
                            {s.icon || "▪"} {s.label || s.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="chapter"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Chapter
                      </label>
                      <select
                        id="chapter"
                        value={
                          getTaxonomyLabel(quizTaxonomy.chapter) ||
                          formData.chapter
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          const matchedChap = quizTaxonomy.chapters.find(
                            (c) =>
                              String(c.name || c.title || "").toLowerCase() ===
                              String(val).toLowerCase(),
                          );
                          setFormData((prev) => ({
                            ...prev,
                            chapter: val,
                            chapterId:
                              matchedChap?.id ?? matchedChap?._id ?? null,
                            topic: "",
                            topicId: null,
                          }));
                        }}
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none focus:border-indigo-500"
                      >
                        <option value="">— Select Chapter —</option>
                        {formData.chapter && !quizTaxonomy.chapter && (
                          <option value={formData.chapter}>
                            {formData.chapter} (saved)
                          </option>
                        )}
                        {quizTaxonomy.chapters.map((c, idx) => (
                          <option
                            key={c.id || c._id || c.name || idx}
                            value={c.name || c.title}
                          >
                            {c.name || c.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="topic-name"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Topic Name
                      </label>
                      <input
                        id="topic-name"
                        type="text"
                        list="quiz-topic-suggestions"
                        value={formData.topic}
                        onChange={(e) => {
                          const val = e.target.value;
                          const matchedTopic = quizTaxonomy.topics.find(
                            (t) =>
                              getTaxonomyLabel(t).toLowerCase() ===
                              String(val).trim().toLowerCase(),
                          );
                          setFormData((prev) => ({
                            ...prev,
                            topic: val,
                            topicId:
                              matchedTopic?.id ?? matchedTopic?._id ?? null,
                          }));
                        }}
                        placeholder="e.g. Syllogisms, Profit & Loss"
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none focus:border-indigo-500"
                      />
                      <datalist id="quiz-topic-suggestions">
                        {quizTaxonomy.topics.map((topic) => (
                          <option
                            key={
                              topic.id ?? topic._id ?? getTaxonomyLabel(topic)
                            }
                            value={getTaxonomyLabel(topic)}
                          />
                        ))}
                      </datalist>
                    </div>
                  </div>

                  {/* Timing, Scoring & Difficulty */}
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3 bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-200 dark:border-gray-700">
                    <div>
                      <label
                        htmlFor="duration-minutes"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Duration (Minutes)
                      </label>
                      <input
                        id="duration-minutes"
                        type="number"
                        min={1}
                        max={180}
                        value={formData.duration}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            duration:
                              e.target.value === ""
                                ? ""
                                : Number(e.target.value),
                          }))
                        }
                        onBlur={(e) => {
                          if (
                            e.target.value === "" ||
                            Number(e.target.value) < 1
                          ) {
                            setFormData((prev) => ({ ...prev, duration: 15 }));
                          }
                        }}
                        className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-xl text-xs outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="total-marks"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Total Marks
                      </label>
                      <input
                        id="total-marks"
                        type="number"
                        min={0}
                        value={formData.totalMarks}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            totalMarks:
                              e.target.value === ""
                                ? ""
                                : Number(e.target.value),
                          }))
                        }
                        onBlur={(e) => {
                          if (e.target.value === "") {
                            setFormData((prev) => ({
                              ...prev,
                              totalMarks: 20,
                            }));
                          }
                        }}
                        className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-xl text-xs outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="passing-marks"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Passing Marks
                      </label>
                      <input
                        id="passing-marks"
                        type="number"
                        min={0}
                        value={formData.passingMarks}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            passingMarks:
                              e.target.value === ""
                                ? ""
                                : Number(e.target.value),
                          }))
                        }
                        onBlur={(e) => {
                          if (e.target.value === "") {
                            setFormData((prev) => ({
                              ...prev,
                              passingMarks: 0,
                            }));
                          }
                        }}
                        className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-xl text-xs outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="negative-marking"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Negative Marking (-)
                      </label>
                      <input
                        id="negative-marking"
                        type="number"
                        min={0}
                        step="0.25"
                        value={formData.negativeMarking}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            negativeMarking:
                              e.target.value === ""
                                ? ""
                                : Number(e.target.value),
                          }))
                        }
                        onBlur={(e) => {
                          if (e.target.value === "") {
                            setFormData((prev) => ({
                              ...prev,
                              negativeMarking: 0,
                            }));
                          }
                        }}
                        className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-xl text-xs outline-none"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="difficulty"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Difficulty
                      </label>
                      <select
                        id="difficulty"
                        value={formData.difficulty}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            difficulty: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-xl text-xs outline-none"
                      >
                        {DIFFICULTY_LEVELS.map((lvl) => (
                          <option key={lvl.value} value={lvl.value}>
                            {lvl.label || lvl.value}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Tags */}
                  <div>
                    <label
                      htmlFor="quiz-tags"
                      className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Tags (comma-separated)
                    </label>
                    <input
                      id="quiz-tags"
                      type="text"
                      value={
                        Array.isArray(formData.tags)
                          ? formData.tags.join(", ")
                          : formData.tags || ""
                      }
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          tags: e.target.value
                            .split(",")
                            .map((t) => t.trimStart()),
                        }))
                      }
                      onBlur={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          tags: e.target.value
                            .split(",")
                            .map((t) => t.trim())
                            .filter(Boolean),
                        }))
                      }
                      placeholder="e.g. ssc-cgl, quant, rapid-fire"
                      className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-indigo-500"
                    />
                  </div>

                  {/* Access & Pro Toggles */}
                  <div className="flex flex-wrap items-center gap-6 pt-2">
                    <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(formData.isPublic)}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            isPublic: e.target.checked,
                          }))
                        }
                        className="rounded text-emerald-600 focus:ring-emerald-500 w-4 h-4"
                      />

                      <span>Public Quiz (Visible to Students)</span>
                    </label>

                    <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.isPro}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            isPro: e.target.checked,
                          }))
                        }
                        className="rounded text-amber-600 focus:ring-amber-500 w-4 h-4"
                      />

                      <span>Require Pro Pass (Locked for Free Users)</span>
                    </label>

                    <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.status === "active"}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            status: e.target.checked ? "active" : "draft",
                          }))
                        }
                        className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />

                      <span>Publish Immediately (Active)</span>
                    </label>
                  </div>
                </div>
              )}

              {/* Tab 2: Questions Manager (Inside the Quiz) */}
              {activeFormTab === "questions" && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-bold text-gray-700 dark:text-gray-300">
                        Attached Quiz Questions ({quizQuestions.length})
                      </h3>
                      <p className="text-[11px] text-gray-500">
                        Pick from existing question bank or generate new
                        questions
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowQuestionPicker(true)}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />+ Pick Questions from Bank
                    </button>
                  </div>

                  {quizQuestions.length === 0 ? (
                    <div className="p-8 text-center bg-gray-50 dark:bg-gray-800/40 rounded-xl border border-dashed border-gray-300 dark:border-gray-700">
                      <HelpCircle className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                      <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                        No questions attached to this quiz yet
                      </p>
                      <p className="text-[11px] text-gray-400 mt-1 mb-3">
                        Click "+ Pick Questions from Bank" to attach questions
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowQuestionPicker(true)}
                        className="px-3 py-1.5 bg-indigo-50 text-indigo-600 dark:bg-indigo-950/50 dark:text-indigo-400 font-bold text-xs rounded-lg border border-indigo-200"
                      >
                        Browse Question Bank
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                      {quizQuestions.map((q, idx) => (
                        <div
                          key={q.id || q._id || idx}
                          className="p-3 bg-gray-50 dark:bg-gray-800/60 border border-gray-200 dark:border-gray-700 rounded-xl flex items-start justify-between gap-3 text-xs"
                        >
                          <div className="flex items-start gap-2.5">
                            <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-mono text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                              {idx + 1}
                            </span>
                            <div>
                              <p className="font-semibold text-gray-900 dark:text-white line-clamp-2">
                                {q.questionText ||
                                  q.question_text ||
                                  q.text ||
                                  "Untitled Question"}
                              </p>
                              <div className="flex items-center gap-2 text-[10px] text-gray-400 mt-1">
                                <span>
                                  Subject:{" "}
                                  {getSubjectName(q.subject || q.subject_id)}
                                </span>
                                <span>
                                  • Difficulty: {q.difficulty || "medium"}
                                </span>
                                <span>• Marks: +{q.marks || 2}</span>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setQuizQuestions((prev) =>
                                prev.filter((_, i) => i !== idx),
                              )
                            }
                            className="p-1 text-gray-400 hover:text-rose-500 rounded-lg shrink-0"
                            title="Remove from quiz"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Question Picker Drawer / Inline Modal */}
                  {showQuestionPicker && (
                    <div className="fixed inset-0 z-60 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
                      <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-2xl max-h-[85vh] overflow-hidden flex flex-col shadow-2xl border border-gray-200 dark:border-gray-700">
                        <div className="p-4 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
                          <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                            Select Questions from Question Bank
                          </h3>
                          <button
                            onClick={() => setShowQuestionPicker(false)}
                            className="text-gray-400 hover:text-gray-600"
                          >
                            ✕
                          </button>
                        </div>

                        <div className="p-3 border-b border-gray-200 dark:border-gray-700">
                          <input
                            type="text"
                            aria-label="Filter questions by text or subject"
                            placeholder="Filter questions by text or subject..."
                            value={pickerSearch}
                            onChange={(e) => setPickerSearch(e.target.value)}
                            className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs outline-none focus:border-indigo-500"
                          />
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 space-y-2">
                          {pickerFilteredQuestions.length === 0 ? (
                            <p className="text-center text-gray-400 text-xs py-8">
                              No more available questions match your search.
                            </p>
                          ) : (
                            pickerFilteredQuestions.map((q) => (
                              <div
                                key={q.id || q._id}
                                className="p-3 bg-gray-50 dark:bg-gray-800/40 border border-gray-200 dark:border-gray-700 rounded-xl flex items-center justify-between gap-3 text-xs hover:border-indigo-300 transition"
                              >
                                <div className="space-y-0.5">
                                  <p className="font-semibold text-gray-900 dark:text-white line-clamp-1">
                                    {q.questionText ||
                                      q.question_text ||
                                      q.text}
                                  </p>
                                  <p className="text-[10px] text-gray-400">
                                    {getSubjectName(q.subject || q.subject_id)}{" "}
                                    • {q.difficulty || "medium"}
                                  </p>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setQuizQuestions((prev) => [...prev, q]);
                                    toast.success("Question added to quiz");
                                  }}
                                  className="px-2.5 py-1 bg-indigo-600 text-white font-bold text-[11px] rounded-lg shrink-0 cursor-pointer"
                                >
                                  + Add
                                </button>
                              </div>
                            ))
                          )}
                        </div>

                        <div className="p-3 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between gap-2">
                          {pickerHasMore ? (
                            <button
                              type="button"
                              disabled={pickerLoading}
                              onClick={() =>
                                loadPickerQuestions(
                                  pickerPage + 1,
                                  pickerSearch,
                                )
                              }
                              className="px-3 py-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded-xl disabled:opacity-50"
                            >
                              {pickerLoading
                                ? "Loading..."
                                : "Load More Questions"}
                            </button>
                          ) : (
                            <span className="text-[11px] text-gray-400">
                              {pickerLoading ? "Searching..." : ""}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => setShowQuestionPicker(false)}
                            className="px-4 py-1.5 bg-gray-800 text-white text-xs font-bold rounded-xl"
                          >
                            Done Adding ({quizQuestions.length} Total)
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 3: Settings & Instructions */}
              {activeFormTab === "settings" && (
                <div className="space-y-4">
                  {/* Instructions */}
                  <div>
                    <label
                      htmlFor="quiz-instructions"
                      className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Quiz Instructions
                    </label>
                    <textarea
                      id="quiz-instructions"
                      rows={4}
                      value={formData.instructions}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          instructions: e.target.value,
                        }))
                      }
                      placeholder="Instructions shown to student before beginning the quiz..."
                      className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-indigo-500 leading-relaxed font-mono"
                    />
                  </div>

                  {/* Shuffle & Display Options */}
                  <div className="space-y-3 bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-200 dark:border-gray-700">
                    <h4 className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                      Test Engine Rules
                    </h4>

                    <label className="flex items-center gap-2.5 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.shuffleQuestions}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            shuffleQuestions: e.target.checked,
                          }))
                        }
                        className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />

                      <span>Shuffle Question Order for Each Student</span>
                    </label>

                    <label className="flex items-center gap-2.5 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.shuffleOptions}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            shuffleOptions: e.target.checked,
                          }))
                        }
                        className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />

                      <span>Randomize Options (A, B, C, D)</span>
                    </label>

                    <label className="flex items-center gap-2.5 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData.showAnswers}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            showAnswers: e.target.checked,
                          }))
                        }
                        className="rounded text-indigo-600 focus:ring-indigo-500 w-4 h-4"
                      />

                      <span>
                        Show Instant Solution &amp; Explanations Upon Submission
                      </span>
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 text-xs font-semibold rounded-xl transition cursor-pointer"
              >
                Cancel
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSaveQuiz("draft")}
                  className="px-4 py-2 bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 text-xs font-semibold rounded-xl transition cursor-pointer disabled:opacity-50"
                >
                  Save as Draft
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSaveQuiz("active")}
                  className="px-5 py-2 bg-gradient-to-r from-indigo-600 to-blue-600 hover:from-indigo-700 hover:to-blue-700 text-white text-xs font-bold rounded-xl shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  {saving
                    ? "Saving..."
                    : editingQuiz
                      ? "Update Quiz"
                      : "Publish Quiz"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 8. AI Quiz Generator Modal */}
      {showAiModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-purple-600 animate-pulse" />
                <h3 className="text-base font-bold text-gray-900 dark:text-white">
                  AI Instant Quiz Generator
                </h3>
              </div>
              <button
                onClick={() => setShowAiModal(false)}
                className="text-gray-400 hover:text-gray-600"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-gray-500">
              Instantly generate a full interactive quiz complete with
              questions, bilingual options, and solutions powered by AI.
            </p>

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="quiz-topic-focus-area"
                  className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                >
                  Quiz Topic / Focus Area{" "}
                  <span className="text-red-500">*</span>
                </label>
                <input
                  id="quiz-topic-focus-area"
                  type="text"
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="e.g. Percentage & Profit/Loss, Vedic Period History, Current Affairs August 2026..."
                  className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none focus:border-purple-500 font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="subject-2"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Subject
                  </label>
                  <select
                    id="subject-2"
                    value={aiSubject}
                    onChange={(e) => setAiSubject(e.target.value)}
                    className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none"
                  >
                    <option value="">— Auto / Default —</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.label || s.name}>
                        {s.icon || "▪"} {s.label || s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="number-of-questions"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Number of Questions
                  </label>
                  <select
                    id="number-of-questions"
                    value={aiCount}
                    onChange={(e) => setAiCount(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none"
                  >
                    <option value={5}>5 Questions (10 mins)</option>
                    <option value={10}>10 Questions (20 mins)</option>
                    <option value={15}>15 Questions (30 mins)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => setShowAiModal(false)}
                className="px-4 py-2 bg-gray-100 text-gray-700 text-xs font-semibold rounded-xl"
              >
                Cancel
              </button>
              <button
                disabled={aiGenerating}
                onClick={handleAiQuizGenerate}
                className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-xs font-bold rounded-xl shadow-sm flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {aiGenerating ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {aiGenerating ? "Generating Quiz..." : "Build AI Quiz"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9. Quiz Preview Drawer */}
      {previewQuiz && (
        <div className="fixed inset-0 z-50 overflow-hidden bg-black/50 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-xl bg-white dark:bg-gray-900 h-full shadow-2xl flex flex-col animate-slide-in-right">
            <div className="p-4 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                  Quiz Overview
                </h3>
                <p className="text-[11px] text-gray-400 font-mono">
                  ID: {previewQuiz.id || previewQuiz._id}
                </p>
              </div>
              <button
                onClick={() => setPreviewQuiz(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="flex flex-wrap gap-2">
                <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold">
                  {getSubjectName(
                    previewQuiz.subject || previewQuiz.subject_id,
                  )}
                </span>
                <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700 font-bold">
                  {previewQuiz.duration || 15} Mins
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-bold">
                  {previewQuiz.totalMarks || 20} Marks
                </span>
              </div>

              <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-200 dark:border-gray-700 space-y-2">
                <h4 className="font-bold text-gray-900 dark:text-white text-sm">
                  {previewQuiz.title}
                </h4>
                <p className="text-xs text-gray-500 leading-relaxed">
                  {previewQuiz.description || "No description provided."}
                </p>
              </div>

              {previewQuiz.instructions && (
                <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-200 dark:border-gray-700 space-y-1">
                  <h4 className="font-bold text-gray-400 uppercase text-[10px]">
                    Instructions
                  </h4>
                  <pre className="text-xs text-gray-700 dark:text-gray-300 font-sans whitespace-pre-line leading-relaxed">
                    {previewQuiz.instructions}
                  </pre>
                </div>
              )}
            </div>

            <div className="p-4 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex justify-end gap-2">
              <button
                onClick={() => {
                  setPreviewQuiz(null);
                  handleOpenEditModal(previewQuiz);
                }}
                className="px-4 py-2 bg-indigo-600 text-white text-xs font-bold rounded-xl"
              >
                Edit Quiz &amp; Questions
              </button>
            </div>
          </div>
        </div>
      )}

      <BulkImportModal
        isOpen={showBulkImportModal}
        onClose={() => setShowBulkImportModal(false)}
        onImport={handleBulkImport}
        title="Bulk Import Quizzes"
        expectedColumns="title, description, duration, totalQuestions, difficulty, subject, chapter, topic"
      />
    </div>
  );
}
