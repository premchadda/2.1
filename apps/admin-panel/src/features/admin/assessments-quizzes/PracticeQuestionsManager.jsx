import SubtopicSelect from "./components/SubtopicSelect";
import { OptionEditor } from "./components/OptionEditor";
import RichQuestionField from "./components/RichQuestionField";
import MathRenderer from "../../../shared/components/MathRenderer";
import {
  alignOptionTranslations,
  editOptionOrder,
  getChoiceOptionIds,
} from "./components/questionOptionEdits";
import { useState, useEffect, useMemo, useCallback } from "react";
import { logger } from "@trstprep/shared-config";
import {
  Plus,
  Edit2,
  Trash2,
  X,
  BookOpen,
  CheckCircle,
  Upload,
  Download,
  Eye,
  Sparkles,
  Layers,
  AlertTriangle,
  Copy,
  Check,
  RefreshCw,
  Search,
  BookMarked,
  Lightbulb,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { adminAPI } from "../../../shared/lib/dataService";
import { useSubjects } from "../../../shared/hooks/useSubjects.js";
import { BulkImportModal } from "./components/BulkImportModal";
import { StatsCard } from "./components/StatsCard";
import { Badge } from "./components/Badge";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";
import EmptyState from "../../../shared/components/ui/EmptyState";
import { DIFFICULTY_LEVELS } from "../../../shared/config/difficultyConfig.js";
import { QUESTION_TYPES } from "../../../shared/config/questionConstants.js";
import { isSafeImageUrl } from "../../../shared/lib/sanitizeHtml.js";

const DEFAULT_FORM_DATA = {
  questionText: "",
  questionTextHi: "",
  type: "mcq",
  category: "practice",
  isPractice: true,
  subject: "",
  subjectId: null,
  chapter: "",
  chapterId: null,
  topic: "",
  topicId: null,
  subtopicId: null,
  difficulty: "medium",
  marks: 2,
  negativeMarks: 0.5,
  options: ["", "", "", ""],
  optionsHi: ["", "", "", ""],
  // BUGFIX: null (not 0) — save guard now requires an explicit correct-option
  // choice instead of silently defaulting to Option A.
  correctOption: null,
  explanation: "",
  explanationHi: "",
  hint: "",
  status: "active",
  tags: [],
  imageUrl: "",
  imageAssetId: null,
  expectedVersion: null,
};

export default function PracticeQuestionsManager() {
  const { subjects, loading: _subjectsLoading } = useSubjects();
  const [questions, setQuestions] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [topics, setTopics] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Subject Navigation & Hierarchy Filter State
  const [activeSubjectTab, setActiveSubjectTab] = useState("all"); // 'all' or subjectId
  const [selectedChapter, setSelectedChapter] = useState("all");
  const [selectedTopic, setSelectedTopic] = useState("all");
  const [selectedSubtopic, setSelectedSubtopic] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [langFilter, setLangFilter] = useState("all"); // 'all', 'en', 'hi', 'bilingual'

  // Pagination & Selection State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [serverTotalCount, setServerTotalCount] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [serverStats, setServerStats] = useState({
    total: null,
    active: null,
    drafts: null,
  });
  const [usedFallbackEndpoint, setUsedFallbackEndpoint] = useState(false);
  const [selectedQuestions, setSelectedQuestions] = useState([]);

  // Modal / Drawer State
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState(null);
  const [formData, setFormData] = useState(DEFAULT_FORM_DATA);
  const [previewQuestion, setPreviewQuestion] = useState(null);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [aiPromptTopic, setAiPromptTopic] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiFallbackBanner, setAiFallbackBanner] = useState(null);
  const [activeFormTab, setActiveFormTab] = useState("english"); // 'english' | 'hindi' | 'scoring'

  // Debounce search query before querying backend pagination
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Fetch Chapters, Topics & Practice Question Totals
  const fetchMetadataAndStats = useCallback(async (signal) => {
    try {
      const [cRes, tRes, totalRes, activeRes, draftRes] = await Promise.all([
        adminAPI.apiClient
          .get("/admin/chapters", { signal })
          .catch(() => ({ data: { data: [] } })),
        adminAPI.apiClient
          .get("/admin/topics", { signal })
          .catch(() => ({ data: { data: [] } })),
        adminAPI.apiClient
          .get("/admin/questions", {
            params: {
              isPractice: "true",
              includeInactive: true,
              limit: 1,
              page: 1,
            },
            signal,
          })
          .catch(() => null),
        adminAPI.apiClient
          .get("/admin/questions", {
            params: { isPractice: "true", status: "active", limit: 1, page: 1 },
            signal,
          })
          .catch(() => null),
        adminAPI.apiClient
          .get("/admin/questions", {
            params: { isPractice: "true", status: "draft", limit: 1, page: 1 },
            signal,
          })
          .catch(() => null),
      ]);

      const rawChapters =
        cRes.data?.data?.data ||
        cRes.data?.data ||
        (Array.isArray(cRes.data) ? cRes.data : []);
      setChapters(Array.isArray(rawChapters) ? rawChapters : []);

      const rawTopics =
        tRes.data?.data?.data ||
        tRes.data?.data ||
        (Array.isArray(tRes.data) ? tRes.data : []);
      setTopics(Array.isArray(rawTopics) ? rawTopics : []);

      const totalCount = totalRes?.data?.pagination?.totalCount;
      const activeCount = activeRes?.data?.pagination?.totalCount;
      const draftCount = draftRes?.data?.pagination?.totalCount;
      if (
        totalCount !== undefined ||
        activeCount !== undefined ||
        draftCount !== undefined
      ) {
        setServerStats({
          total: totalCount ?? null,
          active: activeCount ?? null,
          drafts: draftCount ?? null,
        });
      }
    } catch (err) {
      if (
        signal?.aborted ||
        err?.name === "CanceledError" ||
        err?.name === "AbortError" ||
        err?.code === "ERR_CANCELED"
      ) {
        return;
      }
      logger.error("Failed to load practice metadata:", err);
    }
  }, []);

  // Server-side paginated fetch (removes 2,500-row client ceiling)
  const fetchQuestionsPage = useCallback(
    async (signal) => {
      try {
        setLoading(true);
        const params = {
          isPractice: "true",
          includeInactive: true,
          page: currentPage,
          limit: pageSize,
        };
        if (activeSubjectTab !== "all") params.subjectId = activeSubjectTab;
        if (selectedChapter !== "all") params.chapterId = selectedChapter;
        if (selectedTopic !== "all") params.topicId = selectedTopic;
        if (selectedSubtopic) params.subtopicId = selectedSubtopic;
        if (difficultyFilter !== "all") params.difficulty = difficultyFilter;
        if (typeFilter !== "all") params.type = typeFilter;
        if (statusFilter !== "all") params.status = statusFilter;
        if (debouncedSearch) params.search = debouncedSearch;

        let res;
        let isFallback = false;
        try {
          res = await adminAPI.apiClient.get("/admin/questions", {
            params,
            signal,
          });
        } catch (err) {
          if (
            signal?.aborted ||
            err?.name === "CanceledError" ||
            err?.name === "AbortError" ||
            err?.code === "ERR_CANCELED"
          ) {
            throw err;
          }
          isFallback = true;
          res = await adminAPI.apiClient.get("/admin/questions/practice", {
            params: {
              offset: (currentPage - 1) * pageSize,
              limit: pageSize,
              includeInactive: true,
              ...(statusFilter !== "all" ? { status: statusFilter } : {}),
            },
            signal,
          });
        }

        const rows =
          res.data?.data || (Array.isArray(res.data) ? res.data : []);
        const normalizedRows = Array.isArray(rows) ? rows : [];
        setQuestions(normalizedRows);
        setUsedFallbackEndpoint(isFallback);

        const pag = res.data?.pagination;
        const total =
          pag?.totalCount ?? res.data?.total ?? normalizedRows.length;
        const pages =
          pag?.totalPages ?? Math.max(1, Math.ceil(total / pageSize) || 1);
        setServerTotalCount(total);
        setServerTotalPages(Math.max(1, pages));
      } catch (err) {
        if (
          signal?.aborted ||
          err?.name === "CanceledError" ||
          err?.name === "AbortError" ||
          err?.code === "ERR_CANCELED"
        ) {
          return;
        }
        logger.error("Failed to load practice questions data:", err);
        toast.error("Failed to load practice questions");
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [
      currentPage,
      pageSize,
      activeSubjectTab,
      selectedChapter,
      selectedTopic,
      selectedSubtopic,
      difficultyFilter,
      typeFilter,
      statusFilter,
      debouncedSearch,
    ],
  );

  const fetchAllData = useCallback(
    async (signal) => {
      await Promise.all([
        fetchMetadataAndStats(signal),
        fetchQuestionsPage(signal),
      ]);
    },
    [fetchMetadataAndStats, fetchQuestionsPage],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchMetadataAndStats(controller.signal);
    return () => controller.abort();
  }, [fetchMetadataAndStats]);

  useEffect(() => {
    const controller = new AbortController();
    fetchQuestionsPage(controller.signal);
    return () => controller.abort();
  }, [fetchQuestionsPage]);

  // Resolve stored subject name/slug/ID to canonical subject ID so <select> matches on edit
  const resolveSubjectId = useCallback(
    (rawSubject) => {
      if (
        rawSubject === null ||
        rawSubject === undefined ||
        rawSubject === ""
      ) {
        return "";
      }
      const rawStr = String(rawSubject).trim().toLowerCase();
      const found = subjects.find(
        (s) =>
          String(s.id ?? "") === String(rawSubject) ||
          String(s._id ?? "") === String(rawSubject) ||
          String(s.label || "")
            .trim()
            .toLowerCase() === rawStr ||
          String(s.name || "")
            .trim()
            .toLowerCase() === rawStr ||
          String(s.slug || "")
            .trim()
            .toLowerCase() === rawStr,
      );
      return found ? String(found.id ?? found._id) : String(rawSubject);
    },
    [subjects],
  );

  // Normalization Helpers
  const getSubjectName = useCallback(
    (subjectId) => {
      if (!subjectId) return "General";
      const found = subjects.find(
        (s) =>
          String(s.id) === String(subjectId) ||
          String(s._id) === String(subjectId) ||
          String(s.label || "").toLowerCase() ===
            String(subjectId).toLowerCase() ||
          String(s.name || "").toLowerCase() ===
            String(subjectId).toLowerCase(),
      );
      return found?.label || found?.name || subjectId;
    },
    [subjects],
  );

  const getChapterName = useCallback(
    (chapterId) => {
      if (!chapterId) return "";
      const found = chapters.find(
        (c) => String(c.id || c._id) === String(chapterId),
      );
      return found?.name || found?.title || chapterId;
    },
    [chapters],
  );

  const getTopicName = useCallback(
    (topicId) => {
      if (!topicId) return "";
      const found = topics.find(
        (t) => String(t.id || t._id) === String(topicId),
      );
      return found?.name || found?.title || topicId;
    },
    [topics],
  );

  // Available Chapters for Active Subject
  const availableChapters = useMemo(() => {
    if (activeSubjectTab === "all") return chapters;
    return chapters.filter(
      (c) =>
        String(c.subjectId || c.subject_id || c.studyMaterialId) ===
        String(activeSubjectTab),
    );
  }, [chapters, activeSubjectTab]);

  // Available Topics for Selected Chapter
  const availableTopics = useMemo(() => {
    if (selectedChapter === "all") {
      if (activeSubjectTab === "all") return topics;
      const chapterIds = new Set(
        availableChapters.map((c) => String(c.id || c._id)),
      );
      return topics.filter((t) =>
        chapterIds.has(String(t.chapterId || t.chapter_id)),
      );
    }
    return topics.filter(
      (t) => String(t.chapterId || t.chapter_id) === String(selectedChapter),
    );
  }, [topics, selectedChapter, activeSubjectTab, availableChapters]);

  // Statistics Calculation (server-backed totals when available, page fallback otherwise)
  const stats = useMemo(() => {
    const total = serverStats.total ?? serverTotalCount ?? questions.length;
    const active =
      serverStats.active ??
      questions.filter((q) => q.status === "active" || q.is_active === true)
        .length;
    const drafts =
      serverStats.drafts ??
      questions.filter(
        (q) => q.status === "draft" || (!q.status && q.is_active === false),
      ).length;
    const subjectsCovered =
      subjects.length ||
      new Set(
        questions
          .map((q) => q.subject || q.subject_id || q.subjectId)
          .filter(Boolean),
      ).size;
    return { total, active, drafts, subjectsCovered };
  }, [serverStats, serverTotalCount, questions, subjects.length]);

  // Filtered Questions (client-side langFilter + fallback filter when /questions/practice was used)
  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (usedFallbackEndpoint) {
        if (activeSubjectTab !== "all") {
          const qSub = String(q.subject || q.subject_id || q.subjectId || "");
          const activeSubObj = subjects.find(
            (s) => String(s.id) === String(activeSubjectTab),
          );
          const sName = String(
            activeSubObj?.label || activeSubObj?.name || "",
          ).toLowerCase();
          const matchesSubject =
            qSub === String(activeSubjectTab) ||
            (sName && qSub.toLowerCase() === sName);
          if (!matchesSubject) return false;
        }
        if (selectedChapter !== "all") {
          const qChap = String(q.chapter || q.chapter_id || q.chapterId || "");
          if (qChap !== String(selectedChapter)) return false;
        }
        if (selectedTopic !== "all") {
          const qTop = String(q.topic || q.topic_id || q.topicId || "");
          if (qTop !== String(selectedTopic)) return false;
        }
        if (difficultyFilter !== "all") {
          const diff = (q.difficulty || "medium").toLowerCase();
          if (diff !== difficultyFilter.toLowerCase()) return false;
        }
        if (typeFilter !== "all") {
          const t = (q.type || "mcq").toLowerCase();
          if (t !== typeFilter.toLowerCase()) return false;
        }
        if (statusFilter !== "all") {
          const st = (
            q.status || (q.is_active ? "active" : "draft")
          ).toLowerCase();
          if (st !== statusFilter.toLowerCase()) return false;
        }
        if (searchQuery.trim()) {
          const query = searchQuery.toLowerCase();
          const enText = (
            q.questionText ||
            q.question_text ||
            q.text ||
            ""
          ).toLowerCase();
          const hiText = (
            q.questionTextHi ||
            q.question_text_hi ||
            ""
          ).toLowerCase();
          const exp = (q.explanation || q.explanation_hi || "").toLowerCase();
          const id = String(q.id || q._id || "");
          if (
            !enText.includes(query) &&
            !hiText.includes(query) &&
            !exp.includes(query) &&
            !id.includes(query)
          ) {
            return false;
          }
        }
      }

      // Language Filter (always applied client-side on current page)
      if (langFilter !== "all") {
        const hasEn = !!(q.questionText || q.question_text || q.text);
        const hasHi = !!(q.questionTextHi || q.question_text_hi);
        if (langFilter === "bilingual" && (!hasEn || !hasHi)) return false;
        if (langFilter === "hi" && !hasHi) return false;
        if (langFilter === "en" && !hasEn) return false;
      }

      return true;
    });
  }, [
    questions,
    usedFallbackEndpoint,
    activeSubjectTab,
    selectedChapter,
    selectedTopic,
    difficultyFilter,
    typeFilter,
    statusFilter,
    langFilter,
    searchQuery,
    subjects,
  ]);

  // Server-paginated view (if single-page fallback returned more rows than pageSize, slice gracefully)
  const totalPages = Math.max(
    1,
    serverTotalPages || Math.ceil(filteredQuestions.length / pageSize) || 1,
  );
  const totalMatchingCount =
    langFilter === "all" && !usedFallbackEndpoint
      ? Math.max(serverTotalCount, filteredQuestions.length)
      : filteredQuestions.length;
  const paginatedQuestions = useMemo(() => {
    if (serverTotalPages <= 1 && filteredQuestions.length > pageSize) {
      const start = (currentPage - 1) * pageSize;
      return filteredQuestions.slice(start, start + pageSize);
    }
    return filteredQuestions;
  }, [filteredQuestions, serverTotalPages, currentPage, pageSize]);

  // Form Handlers
  const handleOpenCreateModal = () => {
    setEditingQuestion(null);
    const defaultSub =
      activeSubjectTab !== "all" ? activeSubjectTab : subjects[0]?.id || "";
    setFormData({
      ...DEFAULT_FORM_DATA,
      subject: defaultSub ? String(defaultSub) : "",
      subjectId: defaultSub
        ? /^\d+$/.test(String(defaultSub))
          ? Number(defaultSub)
          : defaultSub
        : null,
      chapter: selectedChapter !== "all" ? selectedChapter : "",
      chapterId:
        selectedChapter !== "all"
          ? /^\d+$/.test(String(selectedChapter))
            ? Number(selectedChapter)
            : selectedChapter
          : null,
      topic: selectedTopic !== "all" ? selectedTopic : "",
      topicId:
        selectedTopic !== "all"
          ? /^\d+$/.test(String(selectedTopic))
            ? Number(selectedTopic)
            : selectedTopic
          : null,
      subtopicId: selectedSubtopic ?? null,
    });
    setActiveFormTab("english");
    setShowFormModal(true);
  };

  const handleOpenEditModal = (q) => {
    const rawCorrect =
      q.correctOption ??
      q.correct_option ??
      q.correctAnswer ??
      q.correct_answer ??
      q.correct_option_id ??
      q.correctOptionId ??
      q.correct ??
      q.answer ??
      // BUGFIX (first-option-marked-correct): was `?? 0` — pre-ticked
      // Option A for questions whose stored answer field was missing,
      // and a careless save persisted that fabrication.
      null;
    const matchedSubjectId = resolveSubjectId(
      q.subjectId ?? q.subject_id ?? q.subject ?? "",
    );
    setEditingQuestion(q);
    setFormData({
      questionText: q.questionText || q.question_text || q.text || "",
      questionTextHi: q.questionTextHi || q.question_text_hi || "",
      type: q.type || "mcq",
      category: "practice",
      isPractice: true,
      subject: matchedSubjectId,
      subjectId:
        matchedSubjectId && /^\d+$/.test(matchedSubjectId)
          ? Number(matchedSubjectId)
          : matchedSubjectId || null,
      chapter: q.chapterId ?? q.chapter_id ?? q.chapter ?? "",
      chapterId: q.chapterId ?? q.chapter_id ?? null,
      topic: q.topicId ?? q.topic_id ?? q.topic ?? "",
      topicId: q.topicId ?? q.topic_id ?? null,
      subtopicId: q.subtopicId ?? q.subtopic_id ?? null,
      difficulty: q.difficulty || "medium",
      marks: q.marks ?? 2,
      negativeMarks: q.negativeMarks ?? q.negative_marks ?? 0.5,
      options:
        Array.isArray(q.options) && q.options.length > 0
          ? q.options
          : ["", "", "", ""],
      optionIds: getChoiceOptionIds(q),
      optionsHi: Array.isArray(q.optionsHi || q.options_hi)
        ? q.optionsHi || q.options_hi
        : ["", "", "", ""],
      correctOption: Array.isArray(rawCorrect) ? [...rawCorrect] : rawCorrect,
      explanation: q.explanation || "",
      explanationHi: q.explanationHi || q.explanation_hi || "",
      hint: q.hint || "",
      status: q.status || (q.is_active ? "active" : "draft"),
      tags: Array.isArray(q.tags)
        ? q.tags
        : typeof q.tags === "string"
          ? q.tags
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean)
          : [],
      imageUrl: q.imageUrl || q.image_url || q.image || "",
      imageAssetId: q.imageAssetId ?? q.image_asset_id ?? null,
      expectedVersion: q.version ?? null,
    });
    setActiveFormTab("english");
    setShowFormModal(true);
  };

  const handleDuplicateQuestion = (q) => {
    const rawCorrect =
      q.correctOption ??
      q.correct_option ??
      q.correctAnswer ??
      q.correct_answer ??
      q.correct_option_id ??
      q.correctOptionId ??
      q.correct ??
      q.answer ??
      // BUGFIX (first-option-marked-correct): was `?? 0` — pre-ticked
      // Option A for questions whose stored answer field was missing,
      // and a careless save persisted that fabrication.
      null;
    const matchedSubjectId = resolveSubjectId(
      q.subjectId ?? q.subject_id ?? q.subject ?? "",
    );
    setEditingQuestion(null);
    setFormData({
      questionText:
        (q.questionText || q.question_text || q.text || "") + " (Copy)",
      questionTextHi:
        q.questionTextHi || q.question_text_hi
          ? (q.questionTextHi || q.question_text_hi) + " (प्रतिलिपि)"
          : "",
      type: q.type || "mcq",
      category: "practice",
      isPractice: true,
      subject: matchedSubjectId,
      subjectId:
        matchedSubjectId && /^\d+$/.test(matchedSubjectId)
          ? Number(matchedSubjectId)
          : matchedSubjectId || null,
      chapter: q.chapterId ?? q.chapter_id ?? q.chapter ?? "",
      chapterId: q.chapterId ?? q.chapter_id ?? null,
      topic: q.topicId ?? q.topic_id ?? q.topic ?? "",
      topicId: q.topicId ?? q.topic_id ?? null,
      subtopicId: q.subtopicId ?? q.subtopic_id ?? null,
      expectedVersion: null,
      difficulty: q.difficulty || "medium",
      marks: q.marks ?? 2,
      negativeMarks: q.negativeMarks ?? q.negative_marks ?? 0.5,
      options: [...(Array.isArray(q.options) ? q.options : ["", "", "", ""])],
      optionsHi: [
        ...(Array.isArray(q.optionsHi || q.options_hi)
          ? q.optionsHi || q.options_hi
          : ["", "", "", ""]),
      ],

      correctOption: Array.isArray(rawCorrect) ? [...rawCorrect] : rawCorrect,
      explanation: q.explanation || "",
      explanationHi: q.explanationHi || q.explanation_hi || "",
      hint: q.hint || "",
      status: "draft",
      tags: Array.isArray(q.tags) ? [...q.tags] : [],
      imageUrl: q.imageUrl || q.image_url || q.image || "",
      imageAssetId: q.imageAssetId ?? q.image_asset_id ?? null,
    });
    setActiveFormTab("english");
    setShowFormModal(true);
    toast.success("Question duplicated to editor");
  };

  const handleSaveQuestion = async (statusOverride) => {
    if (!formData.questionText.trim()) {
      toast.error("Question text (English) is required");
      setActiveFormTab("english");
      return;
    }

    if (!formData.subject) {
      toast.error("Please select a subject");
      return;
    }

    if (formData.imageUrl && !isSafeImageUrl(formData.imageUrl)) {
      toast.error("Image URL must be http, https, or data URI");
      return;
    }

    if (
      formData.type === "mcq" &&
      (!formData.options || formData.options.length < 2)
    ) {
      toast.error("At least 2 options are required for MCQ questions");
      return;
    }

    if (formData.type === "msq") {
      const selected = Array.isArray(formData.correctOption)
        ? formData.correctOption
        : [formData.correctOption];
      if (
        selected.filter((v) => v !== null && v !== undefined && v !== "")
          .length === 0
      ) {
        toast.error("Select at least one correct option for MSQ questions");
        return;
      }
    }

    if (formData.type === "numeric") {
      if (
        formData.correctOption === null ||
        formData.correctOption === undefined ||
        String(formData.correctOption).trim() === ""
      ) {
        toast.error("Enter the numerical answer before saving");
        return;
      }
    } else if (
      formData.type !== "msq" &&
      formData.type !== "descriptive" &&
      (formData.correctOption === null ||
        formData.correctOption === undefined ||
        formData.correctOption === "" ||
        !Number.isInteger(Number(formData.correctOption)))
    ) {
      toast.error("Select the correct option before saving");
      return;
    }

    setSaving(true);
    const rawMarks = Number(formData.marks);
    const rawNeg = Number(formData.negativeMarks);
    const resolvedChapterId =
      formData.chapterId ??
      (formData.chapter && /^\d+$/.test(String(formData.chapter))
        ? Number(formData.chapter)
        : formData.chapter || null);
    const resolvedTopicId =
      formData.topicId ??
      (formData.topic && /^\d+$/.test(String(formData.topic))
        ? Number(formData.topic)
        : formData.topic || null);
    const resolvedCorrectOption =
      formData.type === "msq"
        ? Array.isArray(formData.correctOption)
          ? formData.correctOption
          : [Number(formData.correctOption)]
        : formData.type === "descriptive"
          ? (formData.correctOption ?? null)
          : formData.type === "numeric"
            ? formData.correctOption != null &&
              String(formData.correctOption).trim() !== ""
              ? String(formData.correctOption).trim()
              : null
            : formData.correctOption === null ||
                formData.correctOption === undefined ||
                formData.correctOption === ""
              ? null
              : Number(formData.correctOption);

    const matchedSubject = subjects.find(
      (s) =>
        String(s.id ?? s._id) ===
          String(formData.subjectId || formData.subject) ||
        String(s.label || s.name || "").toLowerCase() ===
          String(formData.subject || "").toLowerCase(),
    );
    const resolvedSubjectId =
      matchedSubject?.id ??
      matchedSubject?._id ??
      formData.subjectId ??
      (formData.subject && /^\d+$/.test(String(formData.subject))
        ? Number(formData.subject)
        : null);
    const resolvedSubjectLabel =
      matchedSubject?.label || matchedSubject?.name || String(formData.subject);

    const { optionIds, expectedVersion, ...fields } = formData;
    const payload = {
      ...fields,
      subject: resolvedSubjectLabel,
      subjectId: resolvedSubjectId,
      optionsHi: alignOptionTranslations(formData.options, formData.optionsHi),
      ...(editingQuestion &&
        Array.isArray(optionIds) && {
          optionIds: formData.options.map(
            (_, index) => optionIds[index] ?? null,
          ),
        }),
      chapterId: resolvedChapterId,
      topicId: resolvedTopicId,
      imageAssetId: formData.imageAssetId ?? null,
      status: statusOverride || formData.status || "active",
      isPractice: true,
      category: "practice",
      correctOption: resolvedCorrectOption,
      marks: Number.isFinite(rawMarks) ? rawMarks : 2,
      negativeMarks: Number.isFinite(rawNeg) ? rawNeg : 0,
      ...(editingQuestion && expectedVersion != null
        ? { expectedVersion }
        : {}),
    };

    try {
      if (editingQuestion) {
        const id = editingQuestion.id || editingQuestion._id;
        await adminAPI.apiClient.put(`/admin/questions/${id}`, payload);
        toast.success("Practice question updated successfully");
      } else {
        await adminAPI.apiClient.post("/admin/questions", payload);
        toast.success("Practice question created successfully");
      }
      setShowFormModal(false);
      fetchAllData();
    } catch (err) {
      logger.error("Failed to save practice question:", err);
      if (
        err.response?.status === 409 &&
        err.response?.data?.code === "VERSION_CONFLICT"
      ) {
        toast.error(
          "This question was modified elsewhere. Refreshing latest data...",
        );
        setShowFormModal(false);
        fetchAllData();
        return;
      }
      toast.error(err.response?.data?.message || "Failed to save question");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteQuestion = async (q) => {
    const ok = await confirmOnce({
      title: "Delete Practice Question",
      message: `Are you sure you want to delete this question? This action cannot be undone.`,
      confirmText: "Delete Question",
      confirmVariant: "danger",
    });
    if (!ok) return;

    try {
      const id = q.id || q._id;
      await adminAPI.apiClient.delete(`/admin/questions/${id}`);
      toast.success("Practice question deleted");
      setQuestions((prev) =>
        prev.filter((item) => (item.id || item._id) !== id),
      );
      setSelectedQuestions((prev) =>
        prev.filter((item) => (item.id || item._id) !== id),
      );
    } catch (err) {
      logger.error("Delete question error:", err);
      toast.error("Failed to delete question");
    }
  };

  const handleToggleStatus = async (q) => {
    const id = q.id || q._id;
    const newStatus = q.status === "active" || q.is_active ? "draft" : "active";
    try {
      await adminAPI.apiClient.put(`/admin/questions/${id}`, {
        status: newStatus,
        is_active: newStatus === "active",
      });
      toast.success(`Question marked as ${newStatus}`);
      setQuestions((prev) =>
        prev.map((item) =>
          (item.id || item._id) === id
            ? { ...item, status: newStatus, is_active: newStatus === "active" }
            : item,
        ),
      );
    } catch (err) {
      toast.error("Failed to update status");
    }
  };

  // Bulk Selection Handlers - select filtered when <=100 otherwise paginated
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      const ids =
        filteredQuestions.length <= 100
          ? filteredQuestions.map((q) => q.id || q._id)
          : paginatedQuestions.map((q) => q.id || q._id);
      setSelectedQuestions(ids);
    } else {
      setSelectedQuestions([]);
    }
  };

  const isAllSelected = (() => {
    if (filteredQuestions.length <= 100) {
      return (
        filteredQuestions.length > 0 &&
        filteredQuestions.every((q) =>
          selectedQuestions.includes(q.id || q._id),
        )
      );
    }
    return (
      paginatedQuestions.length > 0 &&
      paginatedQuestions.every((q) => selectedQuestions.includes(q.id || q._id))
    );
  })();

  const handleSelectRow = (id) => {
    setSelectedQuestions((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleBulkStatus = async (newStatus) => {
    if (selectedQuestions.length === 0) return;
    try {
      const results = await Promise.allSettled(
        selectedQuestions.map((id) =>
          adminAPI.apiClient.put(`/admin/questions/${id}`, {
            status: newStatus,
            is_active: newStatus === "active",
          }),
        ),
      );
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed === 0) {
        toast.success(
          `${selectedQuestions.length} questions set to ${newStatus}`,
        );
        setSelectedQuestions([]);
        fetchAllData();
      } else if (failed === results.length) {
        toast.error(`Failed to update ${failed} question(s)`);
      } else {
        toast.success(
          `${results.length - failed} questions updated, ${failed} failed`,
        );
        setSelectedQuestions([]);
        fetchAllData();
      }
    } catch (err) {
      logger.error("[PracticeQuestionsManager] Bulk status error:", err);
      toast.error("Failed to update status for selected questions");
    }
  };

  const handleBulkDelete = async () => {
    if (selectedQuestions.length === 0) return;
    const ok = await confirmOnce({
      title: "Delete Selected Questions",
      message: `Are you sure you want to delete ${selectedQuestions.length} practice questions?`,
      confirmText: "Delete All Selected",
      confirmVariant: "danger",
    });
    if (!ok) return;

    try {
      const results = await Promise.allSettled(
        selectedQuestions.map((id) =>
          adminAPI.apiClient.delete(`/admin/questions/${id}`),
        ),
      );
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed === 0) {
        toast.success(`${selectedQuestions.length} questions deleted`);
      } else if (failed === results.length) {
        toast.error(`Failed to delete ${failed} question(s)`);
      } else {
        toast.success(
          `${results.length - failed} questions deleted, ${failed} failed`,
        );
      }
      if (failed < results.length) {
        setSelectedQuestions([]);
        fetchAllData();
      }
    } catch (err) {
      toast.error("Failed to delete selected questions");
    }
  };

  // Bulk Import Handler
  const handleBulkImport = async (file) => {
    try {
      const formDataObj = new FormData();
      formDataObj.append("file", file);
      formDataObj.append("category", "practice");
      formDataObj.append("isPractice", "true");
      if (activeSubjectTab !== "all") {
        const activeSubObj = subjects.find(
          (s) => String(s.id) === String(activeSubjectTab),
        );
        formDataObj.append("subjectId", String(activeSubjectTab));
        formDataObj.append(
          "subject",
          activeSubObj?.label || activeSubObj?.name || String(activeSubjectTab),
        );
      }
      if (selectedChapter !== "all") {
        formDataObj.append("chapterId", String(selectedChapter));
      }
      if (selectedTopic !== "all") {
        formDataObj.append("topicId", String(selectedTopic));
      }
      if (selectedSubtopic) {
        formDataObj.append("subtopicId", String(selectedSubtopic));
      }

      const res = await adminAPI.bulkUploadQuestions(formDataObj);
      const count = res.data?.count ?? res.data?.data?.length ?? 0;
      const skipped = res.data?.skipped ?? 0;
      if (count === 0) {
        const msg =
          skipped > 0
            ? `No questions imported (${skipped} rows were skipped)`
            : "No valid questions were imported from file";
        const zeroErr = new Error(msg);
        zeroErr.skipDetails = res.data?.skipDetails || res.data?.errors || [];
        throw zeroErr;
      }
      toast.success(
        `Imported ${count} practice questions successfully!${skipped > 0 ? ` (${skipped} rows skipped)` : ""}`,
      );
      setShowBulkImport(false);
      fetchAllData();
    } catch (err) {
      logger.error("Failed to bulk import practice questions:", err);
      const customErr = new Error(
        err.response?.data?.message ||
          err.message ||
          "Failed to import practice questions",
      );
      customErr.skipDetails =
        err.skipDetails ||
        err.response?.data?.skipDetails ||
        err.response?.data?.errors;
      toast.error(customErr.message);
      throw customErr;
    }
  };

  // AI Question Generator Handler
  const handleAiGenerate = async () => {
    if (!aiPromptTopic.trim()) {
      toast.error("Please specify a topic or concept for AI generation");
      return;
    }
    setAiGenerating(true);
    try {
      const activeSubjectObj = subjects.find(
        (s) => String(s.id) === String(activeSubjectTab),
      );
      const resolvedSubjectId =
        activeSubjectTab !== "all"
          ? (activeSubjectObj?.id ?? activeSubjectTab)
          : null;
      const resolvedChapterId =
        selectedChapter !== "all" ? selectedChapter : null;
      const resolvedTopicId = selectedTopic !== "all" ? selectedTopic : null;
      const resolvedSubtopicId = selectedSubtopic || null;

      const res = await adminAPI.apiClient.post(
        "/admin/ai/generate-questions",
        {
          topic: aiPromptTopic,
          subject:
            activeSubjectObj?.label || activeSubjectObj?.name || "General",
          ...(resolvedSubjectId != null
            ? { subjectId: resolvedSubjectId }
            : {}),
          ...(resolvedChapterId != null
            ? { chapterId: resolvedChapterId }
            : {}),
          ...(resolvedTopicId != null ? { topicId: resolvedTopicId } : {}),
          ...(resolvedSubtopicId != null
            ? { subtopicId: resolvedSubtopicId }
            : {}),
          count: 3,
          difficulty: "medium",
          isPractice: true,
        },
      );

      if (res.data?.success && Array.isArray(res.data?.data)) {
        const rows = res.data.data;
        if (
          resolvedSubjectId != null ||
          resolvedChapterId != null ||
          resolvedTopicId != null ||
          resolvedSubtopicId != null
        ) {
          await Promise.allSettled(
            rows
              .filter((r) => r?.id || r?._id)
              .map((r) =>
                adminAPI.apiClient.put(`/admin/questions/${r.id || r._id}`, {
                  ...(resolvedSubjectId != null
                    ? { subjectId: resolvedSubjectId }
                    : {}),
                  ...(resolvedChapterId != null
                    ? { chapterId: resolvedChapterId }
                    : {}),
                  ...(resolvedTopicId != null
                    ? { topicId: resolvedTopicId }
                    : {}),
                  ...(resolvedSubtopicId != null
                    ? { subtopicId: resolvedSubtopicId }
                    : {}),
                  isPractice: true,
                }),
              ),
          );
        }

        const isFallback = Boolean(
          res.data?.isTemplateFallback ||
          res.data?.fallback ||
          rows.some(
            (r) =>
              r?.generatedBy === "template_fallback" ||
              r?.generated_by === "template_fallback" ||
              r?.isActive === false ||
              r?.is_active === false,
          ),
        );

        if (isFallback) {
          setAiFallbackBanner({
            count: rows.length || 1,
            topic: aiPromptTopic.trim(),
          });
          toast(
            `AI fallback used: ${rows.length || 1} draft template question(s) created (inactive until reviewed).`,
            { icon: "⚠️" },
          );
        } else {
          setAiFallbackBanner(null);
          toast.success(`Generated ${rows.length || 1} practice questions!`);
        }
        setShowAiModal(false);
        setAiPromptTopic("");
        fetchAllData();
      } else {
        toast.error("AI generation completed without saving questions");
      }
    } catch (err) {
      logger.error("AI Question generator error:", err);
      toast.error(
        err.response?.data?.message || "Failed to generate questions with AI",
      );
    } finally {
      setAiGenerating(false);
    }
  };

  // Export to CSV (queries up to 1,000 matching rows from server when available)
  const handleExportCSV = async () => {
    let exportRows = filteredQuestions;
    try {
      const exportParams = {
        isPractice: "true",
        includeInactive: true,
        export: "true",
        limit: 1000,
        page: 1,
      };
      if (activeSubjectTab !== "all") exportParams.subjectId = activeSubjectTab;
      if (selectedChapter !== "all") exportParams.chapterId = selectedChapter;
      if (selectedTopic !== "all") exportParams.topicId = selectedTopic;
      if (selectedSubtopic) exportParams.subtopicId = selectedSubtopic;
      if (difficultyFilter !== "all")
        exportParams.difficulty = difficultyFilter;
      if (typeFilter !== "all") exportParams.type = typeFilter;
      if (statusFilter !== "all") exportParams.status = statusFilter;
      if (debouncedSearch) exportParams.search = debouncedSearch;

      const exportRes = await adminAPI.apiClient.get("/admin/questions", {
        params: exportParams,
      });
      if (
        Array.isArray(exportRes.data?.data) &&
        exportRes.data.data.length > 0
      ) {
        exportRows = exportRes.data.data;
      }
    } catch {
      // Fall back to currently loaded rows if export endpoint fails
    }

    if (exportRows.length === 0) {
      toast.error("No questions to export");
      return;
    }
    const headers = [
      "ID",
      "Subject",
      "Chapter",
      "Topic",
      "Question Text",
      "Question Text Hi",
      "Type",
      "Difficulty",
      "Marks",
      "Correct Option",
      "Option A",
      "Option B",
      "Option C",
      "Option D",
      "Explanation",
      "Status",
    ];

    const rows = exportRows.map((q) => [
      q.id || q._id,
      getSubjectName(q.subject || q.subject_id),
      getChapterName(q.chapter || q.chapter_id),
      getTopicName(q.topic || q.topic_id),
      `"${(q.questionText || q.question_text || q.text || "").replace(/"/g, '""')}"`,
      `"${(q.questionTextHi || q.question_text_hi || "").replace(/"/g, '""')}"`,
      q.type || "mcq",
      q.difficulty || "medium",
      q.marks || 2,
      q.correctOption ??
        q.correct_option ??
        q.correctAnswer ??
        q.correct_answer ??
        q.correct_option_id ??
        q.correctOptionId ??
        q.correct ??
        q.answer ??
        // BUGFIX (first-option-marked-correct): export an empty cell,
        // not a fabricated "0" (Option A), when the answer is unknown.
        "",
      `"${(q.options?.[0] || "").replace(/"/g, '""')}"`,
      `"${(q.options?.[1] || "").replace(/"/g, '""')}"`,
      `"${(q.options?.[2] || "").replace(/"/g, '""')}"`,
      `"${(q.options?.[3] || "").replace(/"/g, '""')}"`,
      `"${(q.explanation || "").replace(/"/g, '""')}"`,
      q.status || "active",
    ]);

    const csvString = [headers.join(","), ...rows.map((e) => e.join(","))].join(
      "\n",
    );
    // Revived dead: use Blob instead of encodeURI (URI limit ~2MB, Blob handles large exports + proper CSV injection handling already done via quoting)
    const blob = new Blob(["\uFEFF" + csvString], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute(
      "download",
      `practice_questions_${activeSubjectTab}_${Date.now()}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success("Exported practice questions to CSV");
  };

  return (
    <div className="p-4 max-w-7xl mx-auto space-y-6">
      {/* 1. Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-white dark:bg-gray-800 p-5 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-600 dark:text-amber-400">
              <BookMarked className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-gray-900 dark:text-white">
                Practice Question Bank
              </h1>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                Manage subject-wise, chapter-wise & topic-wise adaptive
                questions for Practice Lab
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            onClick={handleExportCSV}
            className="px-3 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition shadow-sm cursor-pointer"
            title="Export filtered questions to CSV"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>

          <button
            onClick={() => setShowBulkImport(true)}
            className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition shadow-sm cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Bulk Import
          </button>

          <button
            onClick={() => setShowAiModal(true)}
            className="px-3 py-2 bg-purple-50 hover:bg-purple-100 dark:bg-purple-950/50 dark:hover:bg-purple-900/50 text-purple-600 dark:text-purple-400 border border-purple-200 dark:border-purple-800 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition shadow-sm cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-purple-500 animate-pulse" />
            AI Generator
          </button>

          <button
            onClick={handleOpenCreateModal}
            className="px-4 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 shadow-sm transition transform active:scale-95 cursor-pointer"
          >
            <Plus className="w-4 h-4" />+ New Practice Question
          </button>
        </div>
      </div>

      {/* 2. Top Stats Overview */}
      {aiFallbackBanner && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 p-3.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-2xl text-xs text-amber-800 dark:text-amber-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                Template Fallback Used ({aiFallbackBanner.count} draft question
                {aiFallbackBanner.count === 1 ? "" : "s"} created)
              </p>
              <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                AI generation fell back to structured templates for &ldquo;
                {aiFallbackBanner.topic}&rdquo;. These questions are saved as
                inactive drafts — review and activate them before students see
                them.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setAiFallbackBanner(null)}
            aria-label="Dismiss template fallback warning"
            className="p-1 rounded-lg text-amber-600 hover:bg-amber-100 dark:hover:bg-amber-900/40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatsCard
          icon={BookOpen}
          label="Total Practice Questions"
          value={stats.total}
          color="indigo"
        />

        <StatsCard
          icon={CheckCircle}
          label="Active In Practice Lab"
          value={stats.active}
          color="green"
        />

        <StatsCard
          icon={AlertTriangle}
          label="Draft / Incomplete"
          value={stats.drafts}
          color="yellow"
        />

        <StatsCard
          icon={Layers}
          label="Subjects Covered"
          value={stats.subjectsCovered}
          color="purple"
        />
      </div>

      {/* 3. Subject Navigation Tabs */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-2 shadow-sm">
        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide py-1">
          <button
            onClick={() => {
              setActiveSubjectTab("all");
              setSelectedChapter("all");
              setSelectedTopic("all");
              setSelectedSubtopic(null);
              setCurrentPage(1);
            }}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap cursor-pointer ${
              activeSubjectTab === "all"
                ? "bg-amber-500 text-white shadow-sm"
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
              {stats.total || 0}
            </span>
          </button>

          {subjects.map((sub) => {
            const isActive = String(activeSubjectTab) === String(sub.id);
            return (
              <button
                key={sub.id}
                onClick={() => {
                  setActiveSubjectTab(sub.id);
                  setSelectedChapter("all");
                  setSelectedTopic("all");
                  setSelectedSubtopic(null);
                  setCurrentPage(1);
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                  isActive
                    ? "bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-sm"
                    : "text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700"
                }`}
              >
                <span>
                  {sub.icon || "▪"} {sub.label || sub.name}
                </span>
                {isActive && (
                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-white/20 text-white">
                    {totalMatchingCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Secondary Filter & Search Toolbar */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4 shadow-sm space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          {/* Search Box */}
          <div className="md:col-span-2 relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search question text, Hindi text, tags, explanation or ID"
              placeholder="Search question text, Hindi text, tags, explanation or ID..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-8 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white placeholder-gray-400 outline-none focus:border-amber-500 transition"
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

          {/* Chapter Filter */}
          <div>
            <select
              aria-label="Chapter"
              value={selectedChapter}
              onChange={(e) => {
                setSelectedChapter(e.target.value);
                setSelectedTopic("all");
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-amber-500"
            >
              <option value="all">All Chapters</option>
              {availableChapters.map((c, idx) => (
                <option
                  key={c.id || c._id || c.name || idx}
                  value={c.id || c._id}
                >
                  {c.name || c.title}
                </option>
              ))}
            </select>
          </div>

          {/* Topic Filter */}
          <div>
            <select
              aria-label="Topic"
              value={selectedTopic}
              onChange={(e) => {
                setSelectedTopic(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-amber-500"
            >
              <option value="all">All Topics</option>
              {availableTopics.map((t, idx) => (
                <option
                  key={t.id || t._id || t.name || idx}
                  value={t.id || t._id}
                >
                  {t.name || t.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Quick Filter Badges */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-100 dark:border-gray-700/60 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-gray-400 font-semibold uppercase text-[10px] tracking-wider">
              Filters:
            </span>

            {/* Difficulty */}
            <select
              aria-label="Difficulty filter"
              value={difficultyFilter}
              onChange={(e) => {
                setDifficultyFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-xs text-gray-700 dark:text-gray-300 outline-none"
            >
              <option value="all">Difficulty: All</option>
              {DIFFICULTY_LEVELS.map((lvl) => (
                <option key={lvl.value} value={lvl.value}>
                  {lvl.label || lvl.value}
                </option>
              ))}
            </select>

            {/* Type */}
            <select
              aria-label="Type filter"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-xs text-gray-700 dark:text-gray-300 outline-none"
            >
              <option value="all">Type: All</option>
              <option value="mcq">MCQ</option>
              <option value="msq">MSQ</option>
              <option value="numeric">Numeric</option>
              <option value="descriptive">Descriptive</option>
            </select>

            {/* Status */}
            <select
              aria-label="Status filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-xs text-gray-700 dark:text-gray-300 outline-none"
            >
              <option value="all">Status: All</option>
              <option value="active">Active</option>
              <option value="draft">Draft</option>
              <option value="archived">Archived</option>
            </select>

            {/* Language */}
            <select
              aria-label="Lang filter"
              value={langFilter}
              onChange={(e) => {
                setLangFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="px-2.5 py-1 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-lg text-xs text-gray-700 dark:text-gray-300 outline-none"
            >
              <option value="all">Language: All</option>
              <option value="en">English Only</option>
              <option value="hi">Hindi Only</option>
              <option value="bilingual">Bilingual</option>
            </select>
          </div>

          <div className="flex items-center gap-2">
            {(searchQuery ||
              selectedChapter !== "all" ||
              selectedTopic !== "all" ||
              difficultyFilter !== "all" ||
              typeFilter !== "all" ||
              statusFilter !== "all" ||
              langFilter !== "all") && (
              <button
                onClick={() => {
                  setSearchQuery("");
                  setSelectedChapter("all");
                  setSelectedTopic("all");
                  setDifficultyFilter("all");
                  setTypeFilter("all");
                  setStatusFilter("all");
                  setLangFilter("all");
                  setCurrentPage(1);
                }}
                className="text-xs text-amber-600 hover:text-amber-700 font-semibold cursor-pointer"
              >
                Reset All Filters
              </button>
            )}
            <span className="text-gray-400 text-xs">
              Showing <strong>{filteredQuestions.length}</strong> questions
            </span>
          </div>
        </div>
      </div>

      {/* 5. Bulk Action Floating Bar */}
      {selectedQuestions.length > 0 && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-3 rounded-xl flex items-center justify-between gap-3 text-xs animate-fade-in shadow-sm">
          <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-300">
            <CheckCircle className="w-4 h-4 text-amber-600" />
            <span>{selectedQuestions.length} questions selected</span>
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
              onClick={() => setSelectedQuestions([])}
              className="px-2 py-1 text-gray-500 hover:text-gray-700 text-xs font-semibold cursor-pointer"
            >
              Deselect All
            </button>
          </div>
        </div>
      )}

      {/* 6. Questions Data Table */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden">
        {loading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading practice questions"
            className="overflow-x-auto"
          >
            <span className="sr-only">Loading practice questions...</span>
            {/* Filter strip indicator */}
            <div
              aria-hidden="true"
              className="px-4 py-2.5 border-b border-gray-100 dark:border-gray-700/60 flex items-center justify-between gap-3 bg-gray-50/60 dark:bg-gray-900/30"
            >
              <div className="flex items-center gap-2">
                <div className="skeleton-enhanced h-6 w-24 rounded-lg" />
                <div className="skeleton-enhanced h-6 w-24 rounded-lg" />
                <div className="skeleton-enhanced h-6 w-20 rounded-lg hidden sm:block" />
              </div>
              <div className="skeleton-enhanced h-4 w-28 rounded" />
            </div>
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
                  <th className="p-3.5 min-w-[280px]">
                    <div className="skeleton-enhanced h-3 w-32 rounded" />
                  </th>
                  <th className="p-3.5 min-w-[160px]">
                    <div className="skeleton-enhanced h-3 w-28 rounded" />
                  </th>
                  <th className="p-3.5 w-20">
                    <div className="skeleton-enhanced h-3 w-10 rounded mx-auto" />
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
                      <div className="skeleton-enhanced h-4 w-64 rounded" />
                      <div className="skeleton-enhanced h-3 w-44 rounded" />
                    </td>
                    <td className="p-3.5 space-y-1">
                      <div className="skeleton-enhanced h-3.5 w-24 rounded" />
                      <div className="skeleton-enhanced h-3 w-32 rounded" />
                    </td>
                    <td className="p-3.5">
                      <div className="skeleton-enhanced h-5 w-12 rounded-md mx-auto" />
                    </td>
                    <td className="p-3.5 space-y-1">
                      <div className="skeleton-enhanced h-3.5 w-28 rounded" />
                      <div className="skeleton-enhanced h-3 w-20 rounded" />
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
        ) : filteredQuestions.length === 0 ? (
          <div className="p-6 sm:p-8 text-center">
            <EmptyState
              title="No Practice Questions Found"
              description="No questions match the selected subject, chapter, topic or filter criteria."
              actionLabel="+ Add Practice Question"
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
                      checked={isAllSelected}
                      onChange={handleSelectAll}
                      aria-label="Select all questions"
                      className="rounded text-amber-600 focus:ring-amber-500"
                    />
                  </th>
                  <th className="p-3.5 w-12 text-center">#</th>
                  <th className="p-3.5 min-w-[280px]">Question Content</th>
                  <th className="p-3.5 min-w-[160px]">
                    Hierarchy (Subject &gt; Chapter)
                  </th>
                  <th className="p-3.5 w-20 text-center">Type</th>
                  <th className="p-3.5 min-w-[140px]">Options & Answer</th>
                  <th className="p-3.5 w-24 text-center">Difficulty</th>
                  <th className="p-3.5 w-20 text-center">Status</th>
                  <th className="p-3.5 w-28 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700/60">
                {paginatedQuestions.map((q, idx) => {
                  const id = q.id || q._id;
                  const isSelected = selectedQuestions.includes(id);
                  const subjectName = getSubjectName(q.subject || q.subject_id);
                  const chapterName = getChapterName(q.chapter || q.chapter_id);
                  const topicName = getTopicName(q.topic || q.topic_id);
                  const diff = (q.difficulty || "medium").toLowerCase();
                  const diffObj =
                    DIFFICULTY_LEVELS.find((d) => d.value === diff) ||
                    DIFFICULTY_LEVELS[1];
                  const optList = Array.isArray(q.options) ? q.options : [];
                  const correctIdx =
                    q.correctOption ??
                    q.correct_option ??
                    q.correctAnswer ??
                    q.correct_answer ??
                    q.correct_option_id ??
                    q.correctOptionId ??
                    q.correct ??
                    q.answer ??
                    // BUGFIX (first-option-marked-correct): was `?? 0` —
                    // highlighted Option A when the real answer is unknown.
                    null;

                  return (
                    <tr
                      key={id}
                      className={`hover:bg-gray-50/80 dark:hover:bg-gray-700/40 transition-colors ${
                        isSelected ? "bg-amber-50/50 dark:bg-amber-950/20" : ""
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="p-3.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select question ${(currentPage - 1) * pageSize + idx + 1}`}
                          checked={isSelected}
                          onChange={() => handleSelectRow(id)}
                          className="rounded text-amber-600 focus:ring-amber-500"
                        />
                      </td>

                      {/* Number */}
                      <td className="p-3.5 text-center font-mono text-gray-400">
                        {(currentPage - 1) * pageSize + idx + 1}
                      </td>

                      {/* Question Content Preview */}
                      <td className="p-3.5">
                        <div className="space-y-1">
                          <p className="font-semibold text-gray-900 dark:text-white line-clamp-2 leading-relaxed">
                            {q.questionText ||
                              q.question_text ||
                              q.text ||
                              "Untitled Question"}
                          </p>

                          {(q.questionTextHi || q.question_text_hi) && (
                            <p className="text-[11px] text-gray-500 dark:text-gray-400 line-clamp-1 italic">
                              {q.questionTextHi || q.question_text_hi}
                            </p>
                          )}

                          <div className="flex items-center gap-2 pt-0.5">
                            <span className="text-[10px] font-mono text-gray-400">
                              ID: {id}
                            </span>
                            {q.imageUrl && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 text-[10px] font-semibold">
                                🖼 Image
                              </span>
                            )}
                            {q.hint && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-600 text-[10px] font-semibold">
                                💡 Hint
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Subject & Chapter Hierarchy */}
                      <td className="p-3.5">
                        <div className="space-y-1">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 font-semibold text-[11px]">
                            {subjectName}
                          </span>
                          {(chapterName || topicName) && (
                            <div
                              className="text-[10px] text-gray-500 dark:text-gray-400 truncate max-w-[160px]"
                              title={`${chapterName || ""} ${topicName ? `› ${topicName}` : ""}`}
                            >
                              {chapterName} {topicName && `› ${topicName}`}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Question Type */}
                      <td className="p-3.5 text-center">
                        <Badge variant="info">
                          {(q.type || "mcq").toUpperCase()}
                        </Badge>
                      </td>

                      {/* Options & Correct Answer */}
                      <td className="p-3.5">
                        <div className="space-y-1">
                          <div className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                            <Check className="w-3 h-3" />
                            {Array.isArray(correctIdx) &&
                            correctIdx.length > 0 ? (
                              <>
                                <span>
                                  Opt{" "}
                                  {correctIdx
                                    .map((i, _pos) =>
                                      String.fromCharCode(65 + i),
                                    )
                                    .join(", ")}
                                  :
                                </span>
                                <span
                                  className="truncate max-w-[120px] text-gray-700 dark:text-gray-300 font-normal"
                                  title={correctIdx
                                    .map((i) => optList[i] || `Option ${i + 1}`)
                                    .join(" | ")}
                                >
                                  {correctIdx
                                    .map((i) => optList[i] || `Option ${i + 1}`)
                                    .join(" | ")}
                                </span>
                              </>
                            ) : correctIdx === null ||
                              correctIdx === undefined ||
                              correctIdx === "" ? (
                              <span className="text-rose-600 dark:text-rose-400 font-semibold">
                                Answer not set
                              </span>
                            ) : (
                              <>
                                <span>
                                  Opt{" "}
                                  {String.fromCharCode(65 + (correctIdx || 0))}:
                                </span>
                                <span
                                  className="truncate max-w-[120px] text-gray-700 dark:text-gray-300 font-normal"
                                  title={
                                    optList[correctIdx] ||
                                    `Option ${correctIdx + 1}`
                                  }
                                >
                                  {optList[correctIdx] ||
                                    `Option ${correctIdx + 1}`}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="text-[10px] text-gray-400">
                            {optList.length} options total • Marks: +
                            {q.marks || 2} / -{q.negativeMarks || 0.5}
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
                            q.status === "active" || q.is_active
                              ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400"
                              : "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300"
                          }`}
                        >
                          {q.status === "active" || q.is_active
                            ? "● Active"
                            : "○ Draft"}
                        </button>
                      </td>

                      {/* Actions */}
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => setPreviewQuestion(q)}
                            className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 rounded-lg transition"
                            title="Preview Question"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleOpenEditModal(q)}
                            className="p-1.5 hover:bg-amber-50 dark:hover:bg-amber-950/50 text-amber-600 rounded-lg transition"
                            title="Edit Question"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDuplicateQuestion(q)}
                            className="p-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 rounded-lg transition"
                            title="Duplicate Question"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleDeleteQuestion(q)}
                            className="p-1.5 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600 rounded-lg transition"
                            title="Delete Question"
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
        {paginatedQuestions.length > 0 && (
          <div className="p-4 bg-gray-50 dark:bg-gray-900/50 border-t border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="text-gray-500 dark:text-gray-400">
              Page <strong>{currentPage}</strong> of{" "}
              <strong>{totalPages}</strong> ({totalMatchingCount} total
              questions)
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
                <option value={25}>25 per page</option>
                <option value={50}>50 per page</option>
                <option value={100}>100 per page</option>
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

      {/* 7. Full Question Creator / Editor Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-4xl max-h-[92vh] overflow-hidden flex flex-col shadow-2xl border border-gray-200 dark:border-gray-800">
            {/* Modal Header */}
            <div className="px-6 py-4 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                  {editingQuestion
                    ? "Edit Practice Question"
                    : "Create Practice Question"}
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Subject-specific adaptive question for Practice Lab
                </p>
              </div>
              <button
                onClick={() => setShowFormModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-200 dark:hover:bg-gray-700 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Classification Grid */}
              <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-200 dark:border-gray-700 space-y-3">
                <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">
                  Hierarchy & Classification
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {/* Subject */}
                  <div>
                    <label
                      htmlFor="subject"
                      className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Subject <span className="text-red-500">*</span>
                    </label>
                    <select
                      id="subject"
                      value={formData.subject}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          subject: val,
                          subjectId: val
                            ? /^\d+$/.test(val)
                              ? Number(val)
                              : val
                            : null,
                          chapter: "",
                          chapterId: null,
                          topic: "",
                          topicId: null,
                          subtopicId: null,
                        }));
                      }}
                      className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-xl text-xs outline-none focus:border-amber-500"
                    >
                      <option value="">— Select Subject —</option>
                      {formData.subject &&
                        !subjects.some(
                          (s) => String(s.id) === String(formData.subject),
                        ) && (
                          <option value={formData.subject}>
                            {formData.subject} (saved)
                          </option>
                        )}
                      {subjects.map((s, idx) => (
                        <option
                          key={s.id || s.label || s.name || idx}
                          value={s.id}
                        >
                          {s.icon || "▪"} {s.label || s.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Chapter */}
                  <div>
                    <label
                      htmlFor="chapter"
                      className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Chapter
                    </label>
                    <select
                      id="chapter"
                      value={formData.chapter}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          chapter: val,
                          chapterId: val
                            ? /^\d+$/.test(val)
                              ? Number(val)
                              : val
                            : null,
                          topic: "",
                          topicId: null,
                          subtopicId: null,
                        }));
                      }}
                      className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-xl text-xs outline-none focus:border-amber-500"
                    >
                      <option value="">— Select Chapter —</option>
                      {chapters
                        .filter(
                          (c) =>
                            !(formData.subjectId || formData.subject) ||
                            String(
                              c.subjectId || c.subject_id || c.studyMaterialId,
                            ) ===
                              String(formData.subjectId || formData.subject),
                        )
                        .map((c, idx) => (
                          <option
                            key={c.id || c._id || c.name || idx}
                            value={c.id || c._id}
                          >
                            {c.name || c.title}
                          </option>
                        ))}
                    </select>
                  </div>

                  {/* Topic */}
                  <div>
                    <label
                      htmlFor="topic"
                      className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Topic
                    </label>
                    <select
                      id="topic"
                      value={formData.topic}
                      onChange={(e) => {
                        const val = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          topic: val,
                          subtopicId: null,
                          topicId: val
                            ? /^\d+$/.test(val)
                              ? Number(val)
                              : val
                            : null,
                        }));
                      }}
                      className="w-full px-3 py-2 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-600 rounded-xl text-xs outline-none focus:border-amber-500"
                    >
                      <option value="">— Select Topic —</option>
                      {topics
                        .filter(
                          (t) =>
                            !formData.chapter ||
                            String(t.chapterId || t.chapter_id) ===
                              String(formData.chapter),
                        )
                        .map((t, idx) => (
                          <option
                            key={t.id || t._id || t.name || idx}
                            value={t.id || t._id}
                          >
                            {t.name || t.title}
                          </option>
                        ))}
                    </select>
                  </div>
                  <SubtopicSelect
                    topicId={formData.topicId || formData.topic}
                    value={formData.subtopicId}
                    onChange={(subtopicId) =>
                      setFormData((previous) => ({ ...previous, subtopicId }))
                    }
                  />
                </div>
              </div>

              {/* Bilingual Tab Switcher */}
              <div className="flex items-center gap-2 border-b border-gray-200 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setActiveFormTab("english")}
                  className={`px-4 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                    activeFormTab === "english"
                      ? "border-amber-500 text-amber-600 dark:text-amber-400"
                      : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
                >
                  🇬🇧 English Content
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFormTab("hindi")}
                  className={`px-4 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                    activeFormTab === "hindi"
                      ? "border-amber-500 text-amber-600 dark:text-amber-400"
                      : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
                >
                  🇮🇳 Hindi Content (हिंदी सामग्री)
                </button>
                <button
                  type="button"
                  onClick={() => setActiveFormTab("scoring")}
                  className={`px-4 py-2 text-xs font-bold border-b-2 transition cursor-pointer ${
                    activeFormTab === "scoring"
                      ? "border-amber-500 text-amber-600 dark:text-amber-400"
                      : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
                >
                  ⚙ Scoring & Socratic AI
                </button>
              </div>

              {/* Tab 1: English Content */}
              {activeFormTab === "english" && (
                <div className="space-y-4">
                  <RichQuestionField
                    id="question-text-english"
                    label="Question Text (English)"
                    rows={4}
                    required
                    value={formData.questionText ?? ""}
                    onChange={(questionText) =>
                      setFormData((previous) => ({ ...previous, questionText }))
                    }
                  />

                  {/* Image URL */}
                  <div>
                    <label
                      htmlFor="attached-image-url-optional"
                      className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Attached Image URL (Optional)
                    </label>
                    <input
                      id="attached-image-url-optional"
                      type="text"
                      value={formData.imageUrl}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          imageUrl: e.target.value,
                        }))
                      }
                      placeholder="https://example.com/diagram.png"
                      className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-amber-500"
                    />
                  </div>

                  {/* Answer / Options Editor */}
                  {formData.type === "numeric" ? (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="correct-answer-numerical"
                        className="block text-xs font-bold text-gray-700 dark:text-gray-300"
                      >
                        Correct Numerical Answer{" "}
                        <span className="text-red-500">*</span>
                      </label>
                      <input
                        id="correct-answer-numerical"
                        type="text"
                        inputMode="decimal"
                        value={formData.correctOption ?? ""}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            correctOption: e.target.value,
                          }))
                        }
                        placeholder="Enter numerical value, decimal, or range (e.g. 42, 3.14, 1.5-2.0)"
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-amber-500"
                      />
                    </div>
                  ) : formData.type === "descriptive" ? (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="model-answer"
                        className="block text-xs font-bold text-gray-700 dark:text-gray-300"
                      >
                        Model Answer (Optional)
                      </label>
                      <textarea
                        id="model-answer"
                        rows={4}
                        value={formData.correctOption ?? ""}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            correctOption: e.target.value,
                          }))
                        }
                        placeholder="Enter optional model answer or marking points..."
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-amber-500"
                      />
                    </div>
                  ) : (
                    <OptionEditor
                      options={formData.options}
                      correctOption={formData.correctOption}
                      onChange={(options) =>
                        setFormData((previous) => ({ ...previous, options }))
                      }
                      onCorrectChange={(correctOption) =>
                        setFormData((previous) => ({
                          ...previous,
                          correctOption,
                        }))
                      }
                      onOptionOrderChange={(order) =>
                        setFormData((previous) =>
                          editOptionOrder(previous, order),
                        )
                      }
                      type={formData.type}
                    />
                  )}

                  <RichQuestionField
                    id="explanation-and-amp-detailed-solution-en"
                    label="Explanation & Detailed Solution (English)"
                    rows={3}

                    value={formData.explanation ?? ""}
                    onChange={(explanation) =>
                      setFormData((previous) => ({ ...previous, explanation }))
                    }
                  />
                </div>
              )}

              {/* Tab 2: Hindi Content */}
              {activeFormTab === "hindi" && (
                <div className="space-y-4">
                  <RichQuestionField
                    id="hindi-question-text"
                    label="प्रश्न (हिंदी में - Hindi Question Text)"
                    rows={4}

                    value={formData.questionTextHi ?? ""}
                    onChange={(questionTextHi) =>
                      setFormData((previous) => ({
                        ...previous,
                        questionTextHi,
                      }))
                    }
                  />

                  {/* Hindi Options */}
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-gray-700 dark:text-gray-300">
                      विकल्प (हिंदी में - Hindi Options)
                    </label>
                    <div className="space-y-2">
                      {formData.options.map((_, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <span className="w-6 text-xs font-bold text-gray-500 font-mono text-center">
                            {String.fromCharCode(65 + i)}
                          </span>
                          <input
                            type="text"
                            aria-label={`Option ${String.fromCharCode(65 + i)} (Hindi)`}
                            value={formData.optionsHi[i] || ""}
                            onChange={(e) => {
                              const newOptsHi = [...formData.optionsHi];
                              newOptsHi[i] = e.target.value;
                              setFormData((prev) => ({
                                ...prev,
                                optionsHi: newOptsHi,
                              }));
                            }}
                            placeholder={`विकल्प ${String.fromCharCode(65 + i)} (हिंदी)`}
                            className="flex-1 px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs text-gray-900 dark:text-white outline-none focus:border-amber-500"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  <RichQuestionField
                    id="hindi-solution"
                    label="व्याख्या / हल (हिंदी में - Hindi Solution)"
                    rows={3}

                    value={formData.explanationHi ?? ""}
                    onChange={(explanationHi) =>
                      setFormData((previous) => ({
                        ...previous,
                        explanationHi,
                      }))
                    }
                  />
                </div>
              )}

              {/* Tab 3: Scoring & Socratic AI */}
              {activeFormTab === "scoring" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {/* Difficulty */}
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
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none"
                      >
                        {DIFFICULTY_LEVELS.map((lvl) => (
                          <option key={lvl.value} value={lvl.value}>
                            {lvl.label || lvl.value}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Question Type */}
                    <div>
                      <label
                        htmlFor="question-type"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Question Type
                      </label>
                      <select
                        id="question-type"
                        value={formData.type}
                        onChange={(e) => {
                          const nt = e.target.value;
                          setFormData((prev) => {
                            if (nt === "numeric" || nt === "descriptive") {
                              return {
                                ...editOptionOrder(prev, []),
                                type: nt,
                                correctOption: nt === "numeric" ? "" : null,
                              };
                            }
                            if (nt === "true_false" || nt === "true-false") {
                              return {
                                ...editOptionOrder(prev, [-1, -1]),
                                type: nt,
                                options: ["True", "False"],
                                correctOption: null,
                              };
                            }
                            if (nt === "msq") {
                              return {
                                ...prev,
                                type: nt,
                                options: prev.options?.length
                                  ? prev.options
                                  : ["", "", "", ""],
                                correctOption: Array.isArray(prev.correctOption)
                                  ? prev.correctOption
                                  : [],
                              };
                            }
                            return {
                              ...prev,
                              type: nt,
                              options: prev.options?.length
                                ? prev.options
                                : ["", "", "", ""],
                              correctOption: null,
                            };
                          });
                        }}
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none"
                      >
                        {QUESTION_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Marks */}
                    <div>
                      <label
                        htmlFor="marks"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Marks (+)
                      </label>
                      <input
                        id="marks"
                        type="number"
                        step="0.5"
                        value={formData.marks}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            marks: Number(e.target.value),
                          }))
                        }
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none"
                      />
                    </div>

                    {/* Negative Marks */}
                    <div>
                      <label
                        htmlFor="negative-marks"
                        className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Negative Marks (-)
                      </label>
                      <input
                        id="negative-marks"
                        type="number"
                        step="any"
                        value={formData.negativeMarks}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            negativeMarks: Number(e.target.value),
                          }))
                        }
                        className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none"
                      />
                    </div>
                  </div>

                  {/* Socratic Hint */}
                  <div>
                    <label
                      htmlFor="socratic-ai-hint-given-to-students-when-"
                      className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1 flex items-center gap-1"
                    >
                      <Lightbulb className="w-3.5 h-3.5 text-amber-500" />
                      Socratic AI Hint (Given to students when stuck in Practice
                      Lab)
                    </label>
                    <input
                      id="socratic-ai-hint-given-to-students-when-"
                      type="text"
                      value={formData.hint}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          hint: e.target.value,
                        }))
                      }
                      placeholder="e.g. Try applying the formula Speed = Distance / Time..."
                      className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none focus:border-amber-500"
                    />
                  </div>

                  {/* Tags */}
                  <div>
                    <label
                      htmlFor="tags-comma-separated"
                      className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Tags (Comma-separated)
                    </label>
                    <input
                      id="tags-comma-separated"
                      type="text"
                      value={
                        Array.isArray(formData.tags)
                          ? formData.tags.join(", ")
                          : formData.tags
                      }
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          tags: e.target.value
                            .split(",")
                            .map((t) => t.trim())
                            .filter(Boolean),
                        }))
                      }
                      placeholder="pyq-2024, ssc-cgl, algebra, speed-distance"
                      className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none"
                    />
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
                  onClick={() => handleSaveQuestion("draft")}
                  className="px-4 py-2 bg-gray-200 hover:bg-gray-300 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-800 dark:text-gray-200 text-xs font-semibold rounded-xl transition cursor-pointer disabled:opacity-50"
                >
                  Save as Draft
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => handleSaveQuestion("active")}
                  className="px-5 py-2 bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white text-xs font-bold rounded-xl shadow-sm transition cursor-pointer disabled:opacity-50"
                >
                  {saving
                    ? "Saving..."
                    : editingQuestion
                      ? "Update Question"
                      : "Publish Question"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 8. Slide-over Preview Drawer */}
      {previewQuestion && (
        <div className="fixed inset-0 z-50 overflow-hidden bg-black/50 backdrop-blur-xs flex justify-end">
          <div className="w-full max-w-xl bg-white dark:bg-gray-900 h-full shadow-2xl flex flex-col animate-slide-in-right">
            <div className="p-4 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                  Practice Question Preview
                </h3>
                <p className="text-[11px] text-gray-400 font-mono">
                  ID: {previewQuestion.id || previewQuestion._id}
                </p>
              </div>
              <button
                onClick={() => setPreviewQuestion(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              {/* Hierarchy Badges */}
              <div className="flex flex-wrap gap-2">
                <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700 font-bold">
                  {getSubjectName(
                    previewQuestion.subject || previewQuestion.subject_id,
                  )}
                </span>
                <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-700 font-medium">
                  {getChapterName(
                    previewQuestion.chapter || previewQuestion.chapter_id,
                  ) || "Chapter N/A"}
                </span>
                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                  {previewQuestion.difficulty || "medium"}
                </span>
              </div>

              {/* Question Text */}
              <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-200 dark:border-gray-700 space-y-2">
                <h4 className="font-bold text-gray-400 uppercase text-[10px]">
                  English Question
                </h4>
                <MathRenderer
                  content={
                    previewQuestion.questionText ||
                    previewQuestion.question_text ||
                    previewQuestion.text
                  }
                  className="text-sm font-semibold text-gray-900 dark:text-white leading-relaxed"
                />
                {isSafeImageUrl(previewQuestion.imageUrl) && (
                  <img
                    loading="lazy"
                    decoding="async"
                    src={previewQuestion.imageUrl}
                    alt="Graphic"
                    className="mt-2 rounded-lg max-h-48 object-contain border"
                  />
                )}
              </div>

              {/* Hindi Question */}
              {(previewQuestion.questionTextHi ||
                previewQuestion.question_text_hi) && (
                <div className="bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-200 dark:border-gray-700 space-y-2">
                  <h4 className="font-bold text-gray-400 uppercase text-[10px]">
                    Hindi Question (हिंदी प्रश्न)
                  </h4>
                  <MathRenderer
                    content={
                      previewQuestion.questionTextHi ||
                      previewQuestion.question_text_hi
                    }
                    className="text-sm font-semibold text-gray-900 dark:text-white leading-relaxed"
                  />
                </div>
              )}

              {/* Options */}
              <div className="space-y-2">
                <h4 className="font-bold text-gray-400 uppercase text-[10px]">
                  Options
                </h4>
                {(Array.isArray(previewQuestion.options)
                  ? previewQuestion.options
                  : []
                ).map((opt, i) => {
                  const answer =
                    previewQuestion.correctOption ??
                    previewQuestion.correct_option;
                  const isCorrect = (
                    Array.isArray(answer) ? answer : [answer]
                  ).some(
                    (choice) =>
                      choice != null && choice !== "" && Number(choice) === i,
                  );
                  const hindiOption = (previewQuestion.optionsHi ??
                    previewQuestion.options_hi)?.[i];
                  return (
                    <div
                      key={i}
                      className={`p-3 rounded-xl border text-xs flex items-center gap-2.5 ${
                        isCorrect
                          ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 font-bold text-emerald-800 dark:text-emerald-300"
                          : "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-800 dark:text-gray-200"
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full flex items-center justify-center font-mono text-[10px] ${
                          isCorrect
                            ? "bg-emerald-600 text-white"
                            : "bg-gray-100 dark:bg-gray-700 text-gray-600"
                        }`}
                      >
                        {String.fromCharCode(65 + i)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <MathRenderer content={opt} />
                        {hindiOption && (
                          <div lang="hi" className="mt-1">
                            <MathRenderer content={hindiOption} />
                          </div>
                        )}
                      </div>
                      {isCorrect && (
                        <span className="text-[10px] font-bold text-emerald-600">
                          ✓ Correct
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Explanation */}
              {previewQuestion.explanation && (
                <div className="bg-indigo-50/50 dark:bg-indigo-950/30 p-4 rounded-xl border border-indigo-100 dark:border-indigo-900 space-y-1">
                  <h4 className="font-bold text-indigo-700 dark:text-indigo-400 uppercase text-[10px]">
                    Solution &amp; Explanation
                  </h4>
                  <MathRenderer
                    content={previewQuestion.explanation}
                    className="text-xs text-gray-800 dark:text-gray-200 leading-relaxed"
                  />
                </div>
              )}
              {(previewQuestion.explanationHi ??
                previewQuestion.explanation_hi) && (
                <div
                  lang="hi"
                  className="space-y-1 rounded-xl border border-indigo-100 bg-indigo-50/50 p-4 dark:border-indigo-900 dark:bg-indigo-950/30"
                >
                  <h4 className="text-[10px] font-bold uppercase text-indigo-700 dark:text-indigo-400">
                    Explanation (Hindi)
                  </h4>
                  <MathRenderer
                    content={
                      previewQuestion.explanationHi ??
                      previewQuestion.explanation_hi
                    }
                    className="text-xs leading-relaxed text-gray-800 dark:text-gray-200"
                  />
                </div>
              )}
            </div>

            <div className="p-4 bg-gray-50 dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 flex justify-end gap-2">
              <button
                onClick={() => {
                  setPreviewQuestion(null);
                  handleOpenEditModal(previewQuestion);
                }}
                className="px-4 py-2 bg-amber-500 text-white text-xs font-bold rounded-xl"
              >
                Edit in Form
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9. Bulk Import Modal */}
      <BulkImportModal
        isOpen={showBulkImport}
        onClose={() => setShowBulkImport(false)}
        onImport={handleBulkImport}
        title="Bulk Import Practice Questions"
        expectedColumns="question, option1, option2, option3, option4, correct_option, explanation, subject, chapter, topic, difficulty"
      />

      {/* 10. AI Question Generator Modal */}
      {showAiModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-800 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-purple-600 animate-pulse" />
                <h3 className="text-base font-bold text-gray-900 dark:text-white">
                  AI Practice Question Generator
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
              Instantly generate high-quality, concept-tested practice questions
              with step-by-step solutions for your active subject:
              <strong className="text-purple-600 ml-1">
                {activeSubjectTab !== "all"
                  ? getSubjectName(activeSubjectTab)
                  : "General"}
              </strong>
            </p>

            <div>
              <label
                htmlFor="topic-or-concept-prompt"
                className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
              >
                Topic or Concept Prompt <span className="text-red-500">*</span>
              </label>
              <input
                id="topic-or-concept-prompt"
                type="text"
                value={aiPromptTopic}
                onChange={(e) => setAiPromptTopic(e.target.value)}
                placeholder="e.g. Syllogisms with 3 statements, Percentages profit & loss, Indian Polity Article 21..."
                className="w-full px-3 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl text-xs outline-none focus:border-purple-500"
              />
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
                onClick={handleAiGenerate}
                className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-xs font-bold rounded-xl shadow-sm flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {aiGenerating ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {aiGenerating ? "Generating..." : "Generate 3 Questions"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
