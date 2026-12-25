import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import PropTypes from "prop-types";
import {
  X,
  Plus,
  Edit2,
  Trash2,
  BookOpen,
  Search,
  Save,
  AlertTriangle,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { adminAPI } from "../../../../shared/lib/dataService";
import { confirmOnce } from "../../../../shared/components/common/ConfirmModal";
import { clozeBlankToken, nextClozeBlankKey } from "@trstprep/shared-config";

const DEFAULT_PASSAGE_FORM = {
  title: "",
  content: "",
  contentHi: "",
  subjectId: "",
  chapterId: "",
  topicId: "",
  difficulty: "medium",
  imageUrl: "",
  isActive: true,
};

export default function PassagesModal({
  isOpen,
  onClose,
  subjects = [],
  chapters = [],
  topics = [],
  onPassagesChanged,
  onSelectPassage,
}) {
  const [passages, setPassages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState("all");
  const [editingId, setEditingId] = useState(null);
  const [showEditor, setShowEditor] = useState(false);
  const [formData, setFormData] = useState(DEFAULT_PASSAGE_FORM);
  const contentRef = useRef(null);

  const insertClozeBlank = () => {
    const field = contentRef.current;
    const token = clozeBlankToken(nextClozeBlankKey(formData.content));
    if (field) {
      const start = field.selectionStart || 0;
      const end = field.selectionEnd || 0;
      field.setRangeText(token, start, end, "end");
      field.focus();
      setFormData((previous) => ({ ...previous, content: field.value }));
    } else {
      setFormData((previous) => ({
        ...previous,
        content: previous.content + " " + token,
      }));
    }
  };

  const loadPassages = useCallback(async () => {
    try {
      setLoading(true);
      const params = { limit: 100 };
      if (search.trim()) params.search = search.trim();
      if (difficultyFilter !== "all") params.difficulty = difficultyFilter;
      const res = await adminAPI.getPassages(params);
      const rows = res.data?.data || [];
      setPassages(Array.isArray(rows) ? rows : []);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to load passages");
    } finally {
      setLoading(false);
    }
  }, [search, difficultyFilter]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      loadPassages();
    }, 150);
    return () => clearTimeout(timer);
  }, [isOpen, loadPassages]);

  if (!isOpen) return null;

  const openCreate = () => {
    setEditingId(null);
    setFormData(DEFAULT_PASSAGE_FORM);
    setShowEditor(true);
  };

  const openEdit = (p) => {
    setEditingId(p.id || p._id);
    setFormData({
      title: p.title || "",
      content: p.content || "",
      contentHi: p.contentHi ?? p.content_hi ?? "",
      subjectId:
        (p.subjectId ?? p.subject_id)
          ? String(p.subjectId ?? p.subject_id)
          : "",
      chapterId:
        (p.chapterId ?? p.chapter_id)
          ? String(p.chapterId ?? p.chapter_id)
          : "",
      topicId: (p.topicId ?? p.topic_id) ? String(p.topicId ?? p.topic_id) : "",
      difficulty: p.difficulty || "medium",
      imageUrl: p.imageUrl ?? p.image_url ?? "",
      isActive: p.isActive ?? p.is_active ?? true,
    });
    setShowEditor(true);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!formData.content.trim()) {
      toast.error("Passage content is required");
      return;
    }
    const payload = {
      title: formData.title.trim() || null,
      content: formData.content.trim(),
      contentHi: formData.contentHi?.trim() || null,
      subjectId: formData.subjectId
        ? Number(formData.subjectId) || formData.subjectId
        : null,
      chapterId: formData.chapterId
        ? Number(formData.chapterId) || formData.chapterId
        : null,
      topicId: formData.topicId
        ? Number(formData.topicId) || formData.topicId
        : null,
      difficulty: formData.difficulty || "medium",
      imageUrl: formData.imageUrl.trim() || null,
      isActive: Boolean(formData.isActive),
    };
    try {
      setSaving(true);
      if (editingId) {
        await adminAPI.updatePassage(editingId, payload);
        toast.success("Passage updated");
      } else {
        await adminAPI.createPassage(payload);
        toast.success("Passage created");
      }
      setShowEditor(false);
      setEditingId(null);
      setFormData(DEFAULT_PASSAGE_FORM);
      await loadPassages();
      await onPassagesChanged?.();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to save passage");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (p) => {
    const id = p.id || p._id;
    const confirmed = await confirmOnce({
      title: "Delete Passage",
      message: `Move passage "${p.title || `#${id}`}" to trash?`,
      confirmText: "Delete",
      confirmStyle: "danger",
    });
    if (!confirmed) return;
    try {
      await adminAPI.deletePassage(id, false);
      toast.success("Passage moved to trash");
      await loadPassages();
      await onPassagesChanged?.();
    } catch (err) {
      if (err.response?.status === 409) {
        const refCount = err.response?.data?.referenceCount || 0;
        const forceConfirmed = await confirmOnce({
          title: "Passage Referenced by Questions",
          message: `This passage is linked to ${refCount} active question(s). Force delete anyway?`,
          confirmText: "Force Delete",
          confirmStyle: "danger",
        });
        if (forceConfirmed) {
          try {
            await adminAPI.deletePassage(id, true);
            toast.success("Passage moved to trash");
            await loadPassages();
            await onPassagesChanged?.();
          } catch (forceErr) {
            toast.error(
              forceErr.response?.data?.message || "Failed to delete passage",
            );
          }
        }
        return;
      }
      toast.error(err.response?.data?.message || "Failed to delete passage");
    }
  };

  const filteredChapters = formData.subjectId
    ? chapters.filter(
        (c) =>
          String(c.subjectId || c.subject_id || c.studyMaterialId) ===
          String(formData.subjectId),
      )
    : chapters;

  const filteredTopics = formData.chapterId
    ? topics.filter(
        (t) =>
          String(t.chapterId || t.chapter_id) === String(formData.chapterId),
      )
    : topics;

  const wordCount = formData.content.trim()
    ? formData.content.trim().split(/\s+/).length
    : 0;

  return createPortal(
    <DialogSurface
      labelledBy="passages-modal-title"
      onDismiss={onClose}
      dismissDisabled={saving}
      aria-busy={saving}
      closeOnBackdrop

      className="fixed inset-0 z-[9995] bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fade-in"
    >
      <div className="bg-white dark:bg-gray-900 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-700">
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50 dark:bg-gray-800/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2
                id="passages-modal-title"
                className="text-base sm:text-lg font-bold text-gray-900 dark:text-white"
              >
                Reading Passages
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Create, edit, and organize comprehension passages linked to
                questions
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!showEditor && (
              <button
                type="button"
                onClick={openCreate}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Passage
              </button>
            )}
            <button
              disabled={saving}
              type="button"
              onClick={(event) => {
                if (!saving) onClose(event);
              }}
              aria-label="Close passages modal"
              className="p-2 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {showEditor ? (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                  {editingId ? "Edit Passage" : "Create New Passage"}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowEditor(false);
                    setEditingId(null);
                  }}
                  className="text-xs font-semibold text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 cursor-pointer"
                >
                  Back to Passages List
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="passage-title"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Title
                  </label>
                  <input
                    id="passage-title"
                    type="text"
                    value={formData.title}
                    onChange={(e) =>
                      setFormData({ ...formData, title: e.target.value })
                    }
                    placeholder="e.g. Economic Reforms Comprehension"
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="passage-difficulty"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Difficulty
                  </label>
                  <select
                    id="passage-difficulty"
                    value={formData.difficulty}
                    onChange={(e) =>
                      setFormData({ ...formData, difficulty: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="passage-content"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300"
                  >
                    Passage Content *
                  </label>
                  <span className="text-[11px] text-gray-500 dark:text-gray-400 font-mono">
                    {wordCount} words
                  </span>
                </div>
                <textarea
                  ref={contentRef}
                  id="passage-content"
                  required
                  rows={7}
                  value={formData.content}
                  onChange={(e) =>
                    setFormData({ ...formData, content: e.target.value })
                  }
                  placeholder="Enter reading comprehension passage text..."
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white leading-relaxed"
                />
              </div>
              <div className="flex items-center justify-between mt-3 mb-1">
                <label
                  htmlFor="passage-content-hi"
                  className="block text-xs font-semibold text-gray-700 dark:text-gray-300"
                >
                  Passage Content (Hindi)
                </label>
                <button
                  type="button"
                  onClick={insertClozeBlank}
                  className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 dark:text-indigo-400"
                >
                  + Insert cloze blank
                </button>
              </div>
              <textarea
                id="passage-content-hi"
                rows={5}
                value={formData.contentHi ?? ""}
                onChange={(e) =>
                  setFormData({ ...formData, contentHi: e.target.value })
                }
                placeholder="इस गद्यांश का हिंदी संस्करण..."
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white leading-relaxed"
              />
              <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                Use one {"{{blank:N}}"} token per cloze blank; blanks are
                registered automatically on save.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="passage-subject"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Subject
                  </label>
                  <select
                    id="passage-subject"
                    value={formData.subjectId}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        subjectId: e.target.value,
                        chapterId: "",
                        topicId: "",
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  >
                    <option value="">Any Subject</option>
                    {subjects.map((s) => (
                      <option key={s.id || s._id} value={s.id || s._id}>
                        {s.label || s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="passage-chapter"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Chapter
                  </label>
                  <select
                    id="passage-chapter"
                    value={formData.chapterId}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        chapterId: e.target.value,
                        topicId: "",
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  >
                    <option value="">Any Chapter</option>
                    {filteredChapters.map((c) => (
                      <option key={c.id || c._id} value={c.id || c._id}>
                        {c.title || c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="passage-topic"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Topic
                  </label>
                  <select
                    id="passage-topic"
                    value={formData.topicId}
                    onChange={(e) =>
                      setFormData({ ...formData, topicId: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  >
                    <option value="">Any Topic</option>
                    {filteredTopics.map((t) => (
                      <option key={t.id || t._id} value={t.id || t._id}>
                        {t.name || t.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label
                    htmlFor="passage-image"
                    className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1"
                  >
                    Image URL (Optional)
                  </label>
                  <input
                    id="passage-image"
                    type="url"
                    value={formData.imageUrl}
                    onChange={(e) =>
                      setFormData({ ...formData, imageUrl: e.target.value })
                    }
                    placeholder="https://..."
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer pt-4">
                  <input
                    type="checkbox"
                    checked={Boolean(formData.isActive)}
                    onChange={(e) =>
                      setFormData({ ...formData, isActive: e.target.checked })
                    }
                    className="w-4 h-4 text-indigo-600 rounded"
                  />
                  <span>Active Passage</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setShowEditor(false)}
                  className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saving
                    ? "Saving..."
                    : editingId
                      ? "Update Passage"
                      : "Create Passage"}
                </button>
              </div>
            </form>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    aria-label="Search passages"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search passages by title or content..."
                    className="w-full pl-8 pr-3 py-2 border border-gray-200 dark:border-gray-700 rounded-xl text-xs bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                  />
                </div>
                <select
                  aria-label="Filter passages by difficulty"
                  value={difficultyFilter}
                  onChange={(e) => setDifficultyFilter(e.target.value)}
                  className="px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-xl text-xs bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white"
                >
                  <option value="all">All Difficulties</option>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>

              {loading ? (
                <div role="status" aria-busy="true" className="space-y-2.5">
                  <span className="sr-only">Loading passages...</span>
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="skeleton-enhanced h-20 rounded-xl"
                    />
                  ))}
                </div>
              ) : passages.length === 0 ? (
                <div className="text-center py-10 border border-dashed border-gray-200 dark:border-gray-700 rounded-2xl">
                  <AlertTriangle className="w-8 h-8 text-gray-400 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    No passages found
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    Create a reading passage to reuse across multiple questions.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {passages.map((p) => {
                    const pid = p.id || p._id;
                    const qCount = p.questionCount ?? p.question_count ?? 0;
                    return (
                      <div
                        key={pid}
                        className="p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/60 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-xs sm:text-sm text-gray-900 dark:text-white">
                              {p.title || `Passage #${pid}`}
                            </span>
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold capitalize bg-sky-50 dark:bg-sky-900/30 text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800">
                              {p.difficulty || "medium"}
                            </span>
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                              {p.wordCount ?? p.word_count ?? 0} words
                            </span>
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300">
                              {qCount} question{qCount === 1 ? "" : "s"}
                            </span>
                            {(p.isActive === false ||
                              p.is_active === false) && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                Inactive
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-gray-600 dark:text-gray-300 line-clamp-2">
                            {p.content}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onSelectPassage && (
                            <button
                              disabled={saving}
                              type="button"
                              onClick={(event) => {
                                if (!saving)
                                  (() => {
                                    onSelectPassage(pid);
                                    onClose?.();
                                  })(event);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Use
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(p)}
                            aria-label={`Edit passage ${p.title || pid}`}
                            className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-indigo-600 cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(p)}
                            aria-label={`Delete passage ${p.title || pid}`}
                            className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </DialogSurface>,
    document.body,
  );
}

PassagesModal.propTypes = {
  isOpen: PropTypes.bool,
  onClose: PropTypes.func,
  subjects: PropTypes.array,
  chapters: PropTypes.array,
  topics: PropTypes.array,
  onPassagesChanged: PropTypes.func,
  onSelectPassage: PropTypes.func,
};
