import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import React, { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import { apiClient } from "../../../shared/lib/dataService.js";
import { toast } from "react-hot-toast";
import { useConfirm } from "../../../shared/components/common/ConfirmModal";
import {
  BookOpen,
  Plus,
  Edit,
  Trash,
  X,
  Search,
  Filter,
  Calendar,
  Globe,
  HelpCircle,
  Upload,
  Loader2,
} from "lucide-react";

const slugifyArticleTitle = (value = "") =>
  String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const emptyQuizQuestion = (id = 1) => ({
  id,
  question: "",
  options: ["", "", "", ""],
  correctAnswer: 0,
  explanation: "",
});

const CurrentAffairsManager = () => {
  const [articles, setArticles] = useState([]);
  const [exams, setExams] = useState([]);
  const [examCategories, setExamCategories] = useState([]);
  const [lookupsLoaded, setLookupsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [formData, setFormData] = useState({
    title: "",
    slug: "",
    content: "",
    summary: "",
    category: "National",
    date: new Date().toISOString().split("T")[0],
    language: "en",
    tags: "",
    source: "",
    isImportant: false,
    isActive: true,
    examId: "",
    categoryId: "",
    imageAssetId: null,
    imageUrl: "",
  });
  const [editingId, setEditingId] = useState(null);

  // CA Quiz Authoring Modal state
  const [quizArticle, setQuizArticle] = useState(null);
  const [showQuizModal, setShowQuizModal] = useState(false);
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizSaving, setQuizSaving] = useState(false);
  const [hasExistingQuiz, setHasExistingQuiz] = useState(false);
  const [quizForm, setQuizForm] = useState({
    title: "",
    quizDate: new Date().toISOString().split("T")[0],
    isActive: true,
    questions: [emptyQuizQuestion(1)],
  });

  const { confirm, ConfirmDialog } = useConfirm();

  useEffect(() => {
    loadArticles();
  }, []);

  const ensureLookupsLoaded = async () => {
    if (lookupsLoaded) return;
    setLookupsLoaded(true);
    const [examsRes, catsRes] = await Promise.allSettled([
      apiClient.get("/admin/exams"),
      apiClient.get("/admin/exam-categories"),
    ]);
    if (examsRes.status === "fulfilled" && examsRes.value?.data?.data) {
      setExams(examsRes.value.data.data);
    }
    if (catsRes.status === "fulfilled" && catsRes.value?.data?.data) {
      setExamCategories(catsRes.value.data.data);
    }
  };

  const loadArticles = async () => {
    setLoading(true);
    try {
      const res = await apiClient.get("/admin/current-affairs");
      setArticles(res.data?.data || []);
    } catch (error) {
      logger.error("Error loading articles:", error);
      toast.error("Failed to load current affairs");
    } finally {
      setLoading(false);
    }
  };

  const handleImageUpload = async (file, event = null) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      toast.error("Cover image exceeds maximum size (10MB)");
      if (event?.target) event.target.value = "";
      return;
    }
    try {
      setUploadingImage(true);
      const fd = new FormData();
      fd.append("file", file);
      fd.append("category", "current-affairs");
      fd.append("name", file.name);
      const res = await apiClient.post("/admin/assets/upload", fd);
      const uploaded = res.data?.data || {};
      const assetId = uploaded.id ?? uploaded._id ?? null;
      const assetUrl = uploaded.url || "";
      setFormData((prev) => ({
        ...prev,
        imageAssetId: assetId,
        imageUrl: assetUrl || prev.imageUrl,
      }));
      toast.success("Cover image uploaded");
    } catch (error) {
      logger.error("Cover upload error:", error);
      toast.error(error.response?.data?.message || "Failed to upload image");
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const parsedTags = [
      ...new Set(
        String(formData.tags || "")
          .split(",")
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean),
      ),
    ].slice(0, 20);
    const trimmedSummary = String(formData.summary || "").trim();
    const publishedDate = formData.date
      ? new Date(`${formData.date}T00:00:00.000Z`).toISOString()
      : new Date().toISOString();
    const title = String(formData.title || "").trim();
    const slug =
      String(formData.slug || "").trim() || slugifyArticleTitle(title);

    const payload = {
      title,
      slug,
      content: String(formData.content || "").trim(),
      excerpt: trimmedSummary,
      summary: trimmedSummary,
      category: formData.category || "National",
      publishedAt: publishedDate,
      date: formData.date,
      language: formData.language || "en",
      tags: parsedTags,
      source: String(formData.source || "").trim(),
      isFeatured: Boolean(formData.isImportant),
      isImportant: Boolean(formData.isImportant),
      isActive: formData.isActive !== false,
      examId: formData.examId || null,
      categoryId: formData.categoryId || null,
      imageAssetId: formData.imageAssetId || null,
      ...(formData.imageUrl
        ? { featuredImage: formData.imageUrl, imageUrl: formData.imageUrl }
        : {}),
    };
    if (!payload.title) {
      toast.error("Title is required");
      return;
    }
    try {
      if (editingId) {
        await apiClient.put(`/admin/current-affairs/${editingId}`, payload);
        toast.success("Article updated successfully");
      } else {
        await apiClient.post("/admin/current-affairs", payload);
        toast.success("Article created successfully");
      }
      loadArticles();
      setShowModal(false);
      setFormData({
        title: "",
        slug: "",
        content: "",
        summary: "",
        category: "National",
        date: new Date().toISOString().split("T")[0],
        language: "en",
        tags: "",
        source: "",
        isImportant: false,
        isActive: true,
        examId: "",
        categoryId: "",
        imageAssetId: null,
        imageUrl: "",
      });
      setEditingId(null);
    } catch (error) {
      logger.error("Error saving article:", error);
      toast.error(error.response?.data?.message || "Failed to save article");
    }
  };

  const handleDelete = async (id) => {
    const confirmed = await confirm({
      title: "Confirm",
      message: "Are you sure you want to delete this article?",
    });
    if (!confirmed) return;
    try {
      await apiClient.delete(`/admin/current-affairs/${id}`);
      toast.success("Article deleted successfully");
      loadArticles();
    } catch (error) {
      logger.error("Error deleting article:", error);
      toast.error("Failed to delete article");
    }
  };

  const handleEdit = (article) => {
    ensureLookupsLoaded();
    const rawDate =
      article.date ||
      article.publishedAt ||
      article.published_at ||
      article.createdAt ||
      article.created_at;
    const parsedDate = rawDate ? new Date(rawDate) : null;
    const dateInputValue =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate.toISOString().split("T")[0]
        : new Date().toISOString().split("T")[0];

    setFormData({
      title: article.title || "",
      slug: article.slug || "",
      content: article.content || "",
      summary: article.summary || article.excerpt || "",
      category: article.category || "National",
      date: dateInputValue,
      language: article.language || article.metadata?.language || "en",
      tags: Array.isArray(article.tags)
        ? article.tags.join(", ")
        : article.tags || "",
      source: article.source || article.metadata?.source || "",
      isImportant: Boolean(
        article.isImportant ?? article.isFeatured ?? article.is_featured,
      ),
      isActive: article.isActive !== false && article.is_active !== false,
      examId:
        (article.examId ?? article.exam_id)
          ? String(article.examId ?? article.exam_id)
          : "",
      categoryId:
        (article.categoryId ?? article.category_id)
          ? String(article.categoryId ?? article.category_id)
          : "",
      imageAssetId: article.imageAssetId ?? article.image_asset_id ?? null,
      imageUrl: article.imageUrl || article.featuredImage || "",
    });
    setEditingId(article.id || article._id);
    setShowModal(true);
  };

  // ── CA Quiz Authoring handlers ──
  const openQuizModal = async (article) => {
    const articleId = article.id || article._id;
    const fallbackDate = (() => {
      const raw = article.date || article.publishedAt || article.createdAt;
      const d = raw ? new Date(raw) : null;
      return d && !Number.isNaN(d.getTime())
        ? d.toISOString().split("T")[0]
        : new Date().toISOString().split("T")[0];
    })();
    setQuizArticle(article);
    setHasExistingQuiz(false);
    setQuizForm({
      title: `${article.title || "Current Affairs"} Quiz`,
      quizDate: fallbackDate,
      isActive: true,
      questions: [emptyQuizQuestion(1)],
    });
    setShowQuizModal(true);
    setQuizLoading(true);
    try {
      const res = await apiClient.get(
        `/admin/current-affairs/${articleId}/quiz`,
      );
      const existing = res.data?.data;
      if (existing) {
        setHasExistingQuiz(true);
        const existingDate = existing.quizDate || existing.quiz_date;
        const parsedQuestions =
          Array.isArray(existing.questions) && existing.questions.length > 0
            ? existing.questions.map((q, idx) => {
                const rawOpts = Array.isArray(q.options) ? q.options : [];
                const opts = [0, 1, 2, 3].map((i) => String(rawOpts[i] ?? ""));
                let caIdx = Number(q.correctAnswer ?? q.correct_answer ?? 0);
                if (!Number.isInteger(caIdx) || caIdx < 0 || caIdx > 3) {
                  const foundIdx = opts.findIndex(
                    (o) => o === String(q.correctAnswer ?? ""),
                  );
                  caIdx = foundIdx >= 0 ? foundIdx : 0;
                }
                return {
                  id: q.id ?? idx + 1,
                  question: q.question || q.questionText || "",
                  options: opts,
                  correctAnswer: caIdx,
                  explanation: q.explanation || "",
                };
              })
            : [emptyQuizQuestion(1)];
        setQuizForm({
          title: existing.title || `${article.title} Quiz`,
          quizDate: existingDate
            ? new Date(existingDate).toISOString().split("T")[0]
            : fallbackDate,
          isActive: existing.isActive !== false && existing.is_active !== false,
          questions: parsedQuestions,
        });
      }
    } catch (error) {
      if (error?.response?.status !== 404) {
        logger.error("Failed to fetch article quiz:", error);
        toast.error("Failed to load current affairs quiz");
      }
    } finally {
      setQuizLoading(false);
    }
  };

  const handleSaveQuiz = async (e) => {
    e.preventDefault();
    if (!quizArticle) return;
    const articleId = quizArticle.id || quizArticle._id;
    const cleanQuestions = quizForm.questions
      .map((q, idx) => {
        const cleanOpts = (q.options || [])
          .map((o) => String(o || "").trim())
          .filter(Boolean);
        return {
          id: q.id ?? idx + 1,
          question: String(q.question || "").trim(),
          options: cleanOpts,
          correctAnswer: Math.min(
            Number(q.correctAnswer) || 0,
            Math.max(0, cleanOpts.length - 1),
          ),
          explanation: String(q.explanation || "").trim(),
        };
      })
      .filter((q) => q.question && q.options.length >= 2);

    if (quizForm.isActive && cleanQuestions.length === 0) {
      toast.error("Active quiz requires at least one question with 2+ options");
      return;
    }

    try {
      setQuizSaving(true);
      await apiClient.put(`/admin/current-affairs/${articleId}/quiz`, {
        title:
          String(quizForm.title || "").trim() || `${quizArticle.title} Quiz`,
        quizDate: quizForm.quizDate,
        isActive: quizForm.isActive,
        questions: cleanQuestions,
      });
      toast.success("Current affairs quiz saved");
      setShowQuizModal(false);
      loadArticles();
    } catch (error) {
      logger.error("Failed to save CA quiz:", error);
      toast.error(error.response?.data?.message || "Failed to save quiz");
    } finally {
      setQuizSaving(false);
    }
  };

  const handleDeleteQuiz = async () => {
    if (!quizArticle) return;
    const articleId = quizArticle.id || quizArticle._id;
    const confirmed = await confirm({
      title: "Delete Quiz",
      message: `Remove the quiz attached to "${quizArticle.title}"?`,
    });
    if (!confirmed) return;
    try {
      setQuizSaving(true);
      await apiClient.delete(`/admin/current-affairs/${articleId}/quiz`);
      toast.success("Quiz deleted");
      setShowQuizModal(false);
      loadArticles();
    } catch (error) {
      logger.error("Failed to delete CA quiz:", error);
      toast.error(error.response?.data?.message || "Failed to delete quiz");
    } finally {
      setQuizSaving(false);
    }
  };

  const categories = [
    "All",
    "National",
    "International",
    "Economy",
    "Science & Tech",
    "Sports",
    "Defense",
    "Environment",
  ];

  // Debounced search via memoization; O(n) but with early exit and normalized query
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredArticles = React.useMemo(() => {
    return articles.filter((article) => {
      const matchesSearch =
        !normalizedQuery ||
        article.title?.toLowerCase().includes(normalizedQuery) ||
        article.content?.toLowerCase().includes(normalizedQuery) ||
        article.summary?.toLowerCase().includes(normalizedQuery);
      const matchesCategory =
        selectedCategory === "All" || article.category === selectedCategory;
      return matchesSearch && matchesCategory;
    });
  }, [articles, normalizedQuery, selectedCategory]);

  return (
    <div className="p-3 sm:p-4">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
            Current Affairs
          </h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">
            Manage daily news and current affairs content
          </p>
        </div>
        <button
          className="mt-4 md:mt-0 flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition font-medium"
          onClick={() => {
            ensureLookupsLoaded();
            setFormData({
              title: "",
              slug: "",
              content: "",
              summary: "",
              category: "National",
              date: new Date().toISOString().split("T")[0],
              language: "en",
              tags: "",
              source: "",
              isImportant: false,
              isActive: true,
              examId: "",
              categoryId: "",
              imageAssetId: null,
              imageUrl: "",
            });
            setEditingId(null);
            setShowModal(true);
          }}
        >
          <Plus className="w-4 h-4" /> Add Article
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-4 mb-6">
        <div className="flex flex-col md:flex-row gap-4">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 dark:text-gray-500 w-5 h-5" />
            <input
              type="text"
              placeholder="Search articles..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-lg focus:ring-2 focus:ring-indigo-500"
              aria-label="Search articles"
            />
          </div>
          <div className="flex items-center gap-2">
            <Filter className="w-5 h-5 text-gray-400 dark:text-gray-500" />
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-4 py-2 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 dark:text-white rounded-lg focus:ring-2 focus:ring-indigo-500"
              aria-label="Filter by category"
            >
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat === "All" ? "All Categories" : cat}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Articles Table */}
      {loading ? (
        <div
          className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden"
          role="status"
          aria-busy="true"
          aria-label="Loading current affairs articles"
        >
          <div className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 px-6 py-3 grid grid-cols-6 gap-4">
            <div
              className="col-span-2 skeleton-enhanced h-3.5 w-20 rounded"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-3.5 w-20 rounded"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-3.5 w-16 rounded"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-3.5 w-20 rounded"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-3.5 w-16 rounded"
              aria-hidden="true"
            />
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <div
                key={row}
                className="px-6 py-4 grid grid-cols-6 gap-4 items-center"
              >
                <div className="col-span-2 space-y-1.5">
                  <div
                    className="skeleton-enhanced h-4 w-5/6 rounded"
                    aria-hidden="true"
                  />
                  <div
                    className="skeleton-enhanced h-3 w-1/2 rounded"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <div
                    className="skeleton-enhanced h-6 w-24 rounded-full"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <div
                    className="skeleton-enhanced h-4 w-24 rounded"
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <div
                    className="skeleton-enhanced h-4 w-16 rounded"
                    aria-hidden="true"
                  />
                </div>
                <div className="flex gap-2">
                  <div
                    className="skeleton-enhanced h-8 w-16 rounded-lg"
                    aria-hidden="true"
                  />
                  <div
                    className="skeleton-enhanced h-8 w-20 rounded-lg"
                    aria-hidden="true"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : filteredArticles.length === 0 ? (
        <div className="text-center py-8 bg-white dark:bg-gray-800 rounded-xl border border-dashed border-gray-200 dark:border-gray-700">
          <BookOpen className="w-12 h-12 mx-auto mb-4 text-gray-300" />
          <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-1">
            No Articles Found
          </h3>
          <p className="text-gray-500 dark:text-gray-400">
            Try adjusting your filters or add a new article
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <caption className="sr-only">Current affairs articles</caption>
              <thead className="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    Title
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    Category
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    Date
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    Language / Status
                  </th>
                  <th
                    scope="col"
                    className="px-6 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider"
                  >
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {filteredArticles.map((article) => {
                  const articleId = article.id || article._id;
                  const isActive =
                    article.isActive !== false && article.is_active !== false;
                  return (
                    <tr
                      key={articleId}
                      className="hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 transition"
                    >
                      <td className="px-6 py-4">
                        <span className="font-medium text-gray-900 dark:text-white line-clamp-1 max-w-xs block truncate">
                          {article.title}
                        </span>
                        {article.slug && (
                          <span className="text-[11px] font-mono text-gray-400 dark:text-gray-500 block truncate max-w-xs">
                            /{article.slug}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span className="px-2 py-1 bg-gray-100 dark:bg-gray-700 rounded-full text-sm text-gray-700 dark:text-gray-300 font-medium">
                          {article.category}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <span className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
                          <Calendar className="w-4 h-4" />
                          {(() => {
                            const raw =
                              article.date ||
                              article.publishedAt ||
                              article.published_at ||
                              article.createdAt ||
                              article.created_at;
                            const d = raw ? new Date(raw) : null;
                            return d && !Number.isNaN(d.getTime())
                              ? d.toLocaleDateString()
                              : "—";
                          })()}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="flex items-center gap-1 text-sm text-gray-600 dark:text-gray-400">
                            <Globe className="w-4 h-4" />
                            {(article.language ||
                              article.metadata?.language ||
                              "en") === "hi"
                              ? "Hindi"
                              : "English"}
                          </span>
                          {!isActive && (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                              Inactive
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex gap-2 flex-wrap">
                          <button
                            type="button"
                            className="px-3 py-1.5 text-sm bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 rounded-lg hover:bg-emerald-200 dark:hover:bg-emerald-900/50 transition font-medium flex items-center gap-1"
                            onClick={() => openQuizModal(article)}
                          >
                            <HelpCircle className="w-3.5 h-3.5" /> Quiz
                          </button>
                          <button
                            type="button"
                            className="px-3 py-1.5 text-sm bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400 rounded-lg hover:bg-indigo-200 transition font-medium flex items-center gap-1"
                            onClick={() => handleEdit(article)}
                          >
                            <Edit className="w-3 h-3" /> Edit
                          </button>
                          <button
                            type="button"
                            className="px-3 py-1.5 text-sm bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-400 rounded-lg hover:bg-red-200 transition font-medium flex items-center gap-1"
                            onClick={() => handleDelete(articleId)}
                          >
                            <Trash className="w-3 h-3" /> Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal */}
      {showModal &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            labelledBy="admin-dialog-105-title"
            onDismiss={() => setShowModal(false)}
            dismissDisabled={uploadingImage}
            aria-busy={uploadingImage}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden border border-gray-200 dark:border-gray-700">
              <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50/75 dark:bg-gray-800/75">
                <h3
                  id="admin-dialog-105-title"
                  className="text-lg font-bold text-gray-900 dark:text-white"
                >
                  {editingId ? "Edit Article" : "Add Article"}
                </h3>
                <button
                  aria-label="Close dialog"
                  type="button"
                  disabled={uploadingImage}
                  onClick={() => setShowModal(false)}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form
                onSubmit={handleSubmit}
                className="p-6 space-y-4 max-h-[75vh] overflow-y-auto"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="title"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Title
                    </label>
                    <input
                      id="title"
                      type="text"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white"
                      value={formData.title}
                      onChange={(e) => {
                        const nextTitle = e.target.value;
                        setFormData((prev) => {
                          const shouldSyncSlug =
                            !editingId &&
                            (!prev.slug ||
                              prev.slug === slugifyArticleTitle(prev.title));
                          return {
                            ...prev,
                            title: nextTitle,
                            ...(shouldSyncSlug
                              ? { slug: slugifyArticleTitle(nextTitle) }
                              : {}),
                          };
                        });
                      }}
                      required
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="article-slug"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Slug
                    </label>
                    <input
                      id="article-slug"
                      type="text"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white font-mono text-sm"
                      placeholder="auto-generated-slug"
                      value={formData.slug}
                      onChange={(e) =>
                        setFormData({ ...formData, slug: e.target.value })
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label
                      htmlFor="category"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Category
                    </label>
                    <select
                      id="category"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white"
                      value={formData.category}
                      onChange={(e) =>
                        setFormData({ ...formData, category: e.target.value })
                      }
                    >
                      <option value="National">National</option>
                      <option value="International">International</option>
                      <option value="Economy">Economy</option>
                      <option value="Science & Tech">Science & Tech</option>
                      <option value="Sports">Sports</option>
                      <option value="Defense">Defense</option>
                      <option value="Environment">Environment</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="date"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Date
                    </label>
                    <input
                      id="date"
                      type="date"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white"
                      value={formData.date}
                      onChange={(e) =>
                        setFormData({ ...formData, date: e.target.value })
                      }
                      required
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="article-language"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Language
                    </label>
                    <select
                      id="article-language"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white"
                      value={formData.language || "en"}
                      onChange={(e) =>
                        setFormData({ ...formData, language: e.target.value })
                      }
                    >
                      <option value="en">English</option>
                      <option value="hi">Hindi</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="summary"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Summary
                  </label>
                  <textarea
                    id="summary"
                    rows="2"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white"
                    value={formData.summary}
                    onChange={(e) =>
                      setFormData({ ...formData, summary: e.target.value })
                    }
                    required
                  ></textarea>
                </div>

                <div>
                  <label
                    htmlFor="full-content"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Full Content
                  </label>
                  <textarea
                    id="full-content"
                    rows="4"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white"
                    value={formData.content}
                    onChange={(e) =>
                      setFormData({ ...formData, content: e.target.value })
                    }
                    required
                  ></textarea>
                </div>

                <div>
                  <label
                    htmlFor="tags-comma-separated"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Tags (comma separated)
                  </label>
                  <input
                    id="tags-comma-separated"
                    type="text"
                    placeholder="e.g. UPSC, Economy, RBI"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white"
                    value={formData.tags}
                    onChange={(e) =>
                      setFormData({ ...formData, tags: e.target.value })
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="article-exam"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Linked Exam (Optional)
                    </label>
                    <select
                      id="article-exam"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      value={formData.examId || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, examId: e.target.value })
                      }
                    >
                      <option value="">All Exams</option>
                      {exams.map((ex) => {
                        const id = String(ex.id ?? ex._id);
                        return (
                          <option key={id} value={id}>
                            {ex.title || ex.name}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="article-exam-category"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Exam Category (Optional)
                    </label>
                    <select
                      id="article-exam-category"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      value={formData.categoryId || ""}
                      onChange={(e) =>
                        setFormData({ ...formData, categoryId: e.target.value })
                      }
                    >
                      <option value="">All Exam Categories</option>
                      {examCategories.map((cat) => {
                        const id = String(cat.id ?? cat._id);
                        return (
                          <option key={id} value={id}>
                            {cat.name || cat.title}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Cover Image Asset
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-2 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300">
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) =>
                          handleImageUpload(e.target.files[0], e)
                        }
                      />
                      {uploadingImage ? (
                        <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                      ) : (
                        <Upload className="w-4 h-4 text-indigo-500" />
                      )}
                      <span>
                        {uploadingImage ? "Uploading..." : "Upload Image"}
                      </span>
                    </label>
                    {formData.imageUrl && (
                      <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400">
                        <span className="truncate max-w-[180px]">
                          {formData.imageUrl}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setFormData((prev) => ({
                              ...prev,
                              imageAssetId: null,
                              imageUrl: "",
                            }))
                          }
                          className="text-red-500 hover:underline"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-6">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="important"
                      checked={formData.isImportant}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          isImportant: e.target.checked,
                        })
                      }
                      className="w-4 h-4 text-indigo-600 rounded border-gray-300"
                    />
                    <label
                      htmlFor="important"
                      className="text-sm font-medium text-gray-700 dark:text-gray-300"
                    >
                      Mark as High Priority / Important
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="article-active"
                      checked={formData.isActive !== false}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          isActive: e.target.checked,
                        })
                      }
                      className="w-4 h-4 text-emerald-600 rounded border-gray-300"
                    />
                    <label
                      htmlFor="article-active"
                      className="text-sm font-medium text-gray-700 dark:text-gray-300"
                    >
                      Active (Visible to students)
                    </label>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="source-reference"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Source Reference
                  </label>
                  <input
                    id="source-reference"
                    type="text"
                    placeholder="e.g. The Hindu, PIB"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-900 dark:text-white"
                    value={formData.source}
                    onChange={(e) =>
                      setFormData({ ...formData, source: e.target.value })
                    }
                  />
                </div>
                <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 dark:border-gray-700">
                  <button
                    disabled={uploadingImage}
                    type="button"
                    className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 text-sm font-semibold text-gray-700 dark:text-gray-300 transition"
                    onClick={() => setShowModal(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm font-semibold shadow-md shadow-indigo-500/20 transition"
                  >
                    {editingId ? "Update" : "Create"}
                  </button>
                </div>
              </form>
            </div>
          </DialogSurface>,
          document.body,
        )}

      {/* CA Quiz Authoring Modal */}
      {showQuizModal &&
        quizArticle &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            labelledBy="admin-dialog-106-title"
            onDismiss={() => setShowQuizModal(false)}
            dismissDisabled={quizSaving}
            aria-busy={quizSaving}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden border border-gray-200 dark:border-gray-700 flex flex-col max-h-[90vh]">
              <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50/75 dark:bg-gray-800/75">
                <div className="min-w-0">
                  <h3
                    id="admin-dialog-106-title"
                    className="text-lg font-bold text-gray-900 dark:text-white truncate"
                  >
                    Author Quiz: {quizArticle.title}
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Attach MCQs linked to this current affairs article
                  </p>
                </div>
                <button
                  disabled={quizSaving}
                  type="button"
                  onClick={() => setShowQuizModal(false)}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition shrink-0"
                  aria-label="Close quiz modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {quizLoading ? (
                <div
                  className="p-6 space-y-4"
                  role="status"
                  aria-busy="true"
                  aria-label="Loading article quiz"
                >
                  <div
                    className="skeleton-enhanced h-10 w-full rounded-lg"
                    aria-hidden="true"
                  />
                  <div
                    className="skeleton-enhanced h-32 w-full rounded-xl"
                    aria-hidden="true"
                  />
                </div>
              ) : (
                <form
                  onSubmit={handleSaveQuiz}
                  className="p-6 space-y-4 overflow-y-auto flex-1"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="ca-quiz-title"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Quiz Title *
                      </label>
                      <input
                        id="ca-quiz-title"
                        type="text"
                        required
                        value={quizForm.title}
                        onChange={(e) =>
                          setQuizForm((prev) => ({
                            ...prev,
                            title: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-900 dark:text-white text-sm"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="ca-quiz-date"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Quiz Date
                      </label>
                      <input
                        id="ca-quiz-date"
                        type="date"
                        value={quizForm.quizDate}
                        onChange={(e) =>
                          setQuizForm((prev) => ({
                            ...prev,
                            quizDate: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-900 dark:text-white text-sm"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={quizForm.isActive}
                      onChange={(e) =>
                        setQuizForm((prev) => ({
                          ...prev,
                          isActive: e.target.checked,
                        }))
                      }
                      className="w-4 h-4 text-emerald-600 rounded border-gray-300"
                    />
                    <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      Active Quiz (published to students)
                    </span>
                  </label>

                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-bold text-gray-800 dark:text-gray-200">
                        Questions ({quizForm.questions.length})
                      </h4>
                      <button
                        type="button"
                        onClick={() =>
                          setQuizForm((prev) => ({
                            ...prev,
                            questions: [
                              ...prev.questions,
                              emptyQuizQuestion(prev.questions.length + 1),
                            ],
                          }))
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 rounded-lg hover:bg-indigo-100"
                      >
                        <Plus className="w-3.5 h-3.5" /> Add Question
                      </button>
                    </div>

                    {quizForm.questions.map((q, qIdx) => (
                      <div
                        key={q.id || qIdx}
                        className="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/50 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">
                            Question #{qIdx + 1}
                          </span>
                          {quizForm.questions.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setQuizForm((prev) => ({
                                  ...prev,
                                  questions: prev.questions.filter(
                                    (_, i) => i !== qIdx,
                                  ),
                                }))
                              }
                              className="text-xs text-red-500 hover:text-red-700"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          placeholder="Enter question stem..."
                          value={q.question}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQuizForm((prev) => ({
                              ...prev,
                              questions: prev.questions.map((item, i) =>
                                i === qIdx ? { ...item, question: val } : item,
                              ),
                            }));
                          }}
                          className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-900 dark:text-white text-sm"
                        />
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {(q.options || ["", "", "", ""]).map(
                            (opt, optIdx) => (
                              <div
                                key={optIdx}
                                className="flex items-center gap-2"
                              >
                                <input
                                  type="radio"
                                  name={`ca-q-correct-${qIdx}`}
                                  checked={Number(q.correctAnswer) === optIdx}
                                  onChange={() =>
                                    setQuizForm((prev) => ({
                                      ...prev,
                                      questions: prev.questions.map(
                                        (item, i) =>
                                          i === qIdx
                                            ? { ...item, correctAnswer: optIdx }
                                            : item,
                                      ),
                                    }))
                                  }
                                  aria-label={`Mark option ${String.fromCharCode(65 + optIdx)} correct for question ${qIdx + 1}`}
                                  className="accent-emerald-600"
                                />
                                <input
                                  type="text"
                                  placeholder={`Option ${String.fromCharCode(65 + optIdx)}`}
                                  value={opt}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setQuizForm((prev) => ({
                                      ...prev,
                                      questions: prev.questions.map(
                                        (item, i) =>
                                          i === qIdx
                                            ? {
                                                ...item,
                                                options: (
                                                  item.options || [
                                                    "",
                                                    "",
                                                    "",
                                                    "",
                                                  ]
                                                ).map((o, oi) =>
                                                  oi === optIdx ? val : o,
                                                ),
                                              }
                                            : item,
                                      ),
                                    }));
                                  }}
                                  className="flex-1 px-2.5 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-900 dark:text-white text-sm"
                                />
                              </div>
                            ),
                          )}
                        </div>
                        <input
                          type="text"
                          placeholder="Explanation (optional)"
                          value={q.explanation}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQuizForm((prev) => ({
                              ...prev,
                              questions: prev.questions.map((item, i) =>
                                i === qIdx
                                  ? { ...item, explanation: val }
                                  : item,
                              ),
                            }));
                          }}
                          className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-900 dark:text-white text-xs"
                        />
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-gray-100 dark:border-gray-700">
                    <div>
                      {hasExistingQuiz && (
                        <button
                          type="button"
                          onClick={handleDeleteQuiz}
                          disabled={quizSaving}
                          className="px-3 py-2 text-sm text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg font-medium transition disabled:opacity-50"
                        >
                          Delete Quiz
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        disabled={quizSaving}
                        type="button"
                        onClick={() => setShowQuizModal(false)}
                        className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 text-sm font-semibold text-gray-700 dark:text-gray-300 transition"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={quizSaving}
                        className="px-5 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm font-semibold shadow-md shadow-indigo-500/20 transition disabled:opacity-50"
                      >
                        {quizSaving ? "Saving..." : "Save Quiz"}
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>
          </DialogSurface>,
          document.body,
        )}
      {ConfirmDialog}
    </div>
  );
};

export default CurrentAffairsManager;
