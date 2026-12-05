import { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import {
  Plus,
  Search,
  Edit2,
  Trash2,
  Tag,
  BookOpen,
  X,
  Save,
} from "lucide-react";
import { apiClient } from "../../../shared/lib/dataService.js";
import { toast } from "react-hot-toast";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";

export default function TopicsManager() {
  const [topics, setTopics] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [units, setUnits] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [exams, setExams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedExam, setSelectedExam] = useState("All");
  const [selectedSubject, setSelectedSubject] = useState("All");
  const [selectedUnit, setSelectedUnit] = useState("All");
  const [selectedChapter, setSelectedChapter] = useState("All");
  const [showForm, setShowForm] = useState(false);
  const [editingTopic, setEditingTopic] = useState(null);
  const [formData, setFormData] = useState({
    name: "",
    slug: "",
    description: "",
    icon: "📚",
    subjectId: "",
    chapterId: "",
    order: 0,
    isActive: true,
  });

  const slugifyTopicName = (value = "") =>
    String(value)
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      setLoading(true);
      const [topicsRes, chaptersRes, unitsRes, subjectsRes, examsRes] =
        await Promise.allSettled([
          apiClient.get("/admin/topics"),
          apiClient.get("/admin/chapters"),
          apiClient.get("/admin/units"),
          apiClient.get("/admin/subjects"),
          apiClient.get("/admin/exams"),
        ]);

      if (topicsRes.status === "fulfilled" && topicsRes.value?.data?.success) {
        setTopics(topicsRes.value.data.data || []);
      }
      if (
        chaptersRes.status === "fulfilled" &&
        chaptersRes.value?.data?.success
      ) {
        setChapters(chaptersRes.value.data.data || []);
      }
      if (unitsRes.status === "fulfilled" && unitsRes.value?.data?.success) {
        setUnits(unitsRes.value.data.data || []);
      }
      if (
        subjectsRes.status === "fulfilled" &&
        subjectsRes.value?.data?.success
      ) {
        setSubjects(subjectsRes.value.data.data || []);
      }
      if (examsRes.status === "fulfilled" && examsRes.value?.data?.success) {
        setExams(examsRes.value.data.data || []);
      }
    } catch (error) {
      logger.error("Failed to fetch data:", error);
    } finally {
      setLoading(false);
    }
  };

  const fetchTopics = async () => {
    try {
      const response = await apiClient.get("/admin/topics");
      if (response.data?.success) {
        setTopics(response.data.data);
      }
    } catch (error) {
      logger.error("Failed to fetch topics:", error);
    }
  };

  const getSubjectId = (subject) => subject?.id ?? subject?._id ?? "";

  const getUnitId = (unit) => unit?.id ?? unit?._id ?? "";

  const getExamId = (exam) => exam?.id ?? exam?._id ?? "";

  const getChapterId = (chapter) =>
    chapter?._id ?? chapter?.id ?? chapter?.public_id ?? "";

  const resolveChapterSubjectId = (chapterId, fallbackSubjectId = "") => {
    if (fallbackSubjectId) return fallbackSubjectId;
    const ch = chapters.find((c) => chapterMatchesId(c, chapterId));
    if (!ch) return "";
    const direct =
      ch.subjectId ??
      ch.subject_id ??
      ch.studyMaterialId ??
      ch.study_material_id ??
      ch.subject;
    if (direct) return direct;
    const unitId = ch.unitId ?? ch.unit_id;
    if (!unitId) return "";
    const unit = units.find((u) => String(getUnitId(u)) === String(unitId));
    return unit?.subjectId ?? unit?.subject_id ?? "";
  };

  const chapterMatchesId = (chapter, targetId) => {
    if (
      !chapter ||
      targetId === null ||
      targetId === undefined ||
      targetId === ""
    )
      return false;
    const targetStr = String(targetId);
    return [chapter._id, chapter.id, chapter.public_id]
      .filter((v) => v !== null && v !== undefined && v !== "")
      .some((v) => String(v) === targetStr);
  };

  const getChapterName = (chapterId) => {
    const chapter = chapters.find((c) => chapterMatchesId(c, chapterId));
    return (
      chapter?.title ||
      chapter?.name ||
      (chapterId ? `Chapter #${chapterId}` : "—")
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.chapterId) {
      toast.error("Please select a chapter");
      return;
    }
    try {
      const resolvedSubjectId = resolveChapterSubjectId(
        formData.chapterId,
        formData.subjectId,
      );
      const resolvedSlug =
        (formData.slug || "").trim() || slugifyTopicName(formData.name);
      const payload = {
        name: formData.name,
        slug: resolvedSlug,
        description: formData.description,
        icon: formData.icon,
        chapterId: formData.chapterId,
        chapter_id: formData.chapterId,
        ...(resolvedSubjectId
          ? {
              subjectId: resolvedSubjectId,
              subject_id: resolvedSubjectId,
              subject: resolvedSubjectId,
            }
          : {}),
        order: formData.order,
        orderIndex: formData.order,
        isActive: formData.isActive,
      };
      if (editingTopic) {
        const topicId = editingTopic.id || editingTopic._id;
        await apiClient.put(`/admin/topics/${topicId}`, payload);
        toast.success("Topic updated successfully");
      } else {
        await apiClient.post("/admin/topics", payload);
        toast.success("Topic created successfully");
      }
      fetchTopics();
      resetForm();
    } catch (error) {
      logger.error("Failed to save topic:", error);
      toast.error("Failed to save topic");
    }
  };

  const handleDelete = async (id) => {
    const confirmed = await confirmOnce({
      title: "Delete Topic",
      message: "Are you sure you want to delete this topic?",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await apiClient.delete(`/admin/topics/${id}`);
      toast.success("Topic deleted successfully");
      fetchTopics();
    } catch (error) {
      logger.error("Failed to delete topic:", error);
      toast.error("Failed to delete topic");
    }
  };

  const handleEdit = (topic) => {
    const chId = topic.chapterId ?? topic.chapter_id ?? "";
    const subId =
      topic.subjectId ??
      topic.subject_id ??
      resolveChapterSubjectId(chId) ??
      "";
    setEditingTopic(topic);
    setFormData({
      name: topic.name || "",
      slug: topic.slug || "",
      description: topic.description || "",
      icon: topic.icon || "📚",
      subjectId: subId ? String(subId) : "",
      chapterId: chId ? String(chId) : "",
      order: topic.order ?? topic.orderIndex ?? topic.order_index ?? 0,
      isActive:
        topic.isActive !== undefined
          ? topic.isActive
          : topic.is_active !== undefined
            ? topic.is_active
            : true,
    });
    setShowForm(true);
  };

  const resetForm = () => {
    setEditingTopic(null);
    setFormData({
      name: "",
      slug: "",
      description: "",
      icon: "📚",
      subjectId: "",
      chapterId: "",
      order: 0,
      isActive: true,
    });
    setShowForm(false);
  };

  const subjectMatchesExam = (subject, examId) => {
    if (examId === "All") return true;
    const examObj = exams.find(
      (ex) => String(getExamId(ex)) === String(examId),
    );
    const examSubjectIds = (
      examObj?.subjectIds ||
      examObj?.subject_ids ||
      examObj?.subjects ||
      []
    ).map((id) => String(id?.id ?? id?._id ?? id));
    const subId = String(getSubjectId(subject));
    if (examSubjectIds.includes(subId)) return true;
    const subExamIds = [
      subject.examId,
      subject.exam_id,
      subject.categoryId,
      subject.category_id,
      ...(Array.isArray(subject.examIds) ? subject.examIds : []),
      ...(Array.isArray(subject.exam_ids) ? subject.exam_ids : []),
    ]
      .filter((v) => v !== null && v !== undefined && v !== "")
      .map(String);
    if (subExamIds.includes(String(examId))) return true;
    if (
      examObj?.categoryId &&
      subExamIds.includes(String(examObj.categoryId))
    ) {
      return true;
    }
    return false;
  };

  const filteredSubjectsForFilter =
    selectedExam === "All"
      ? subjects
      : subjects.filter((sub) => subjectMatchesExam(sub, selectedExam));

  const filteredUnitsForFilter = units.filter((unit) => {
    const unitSubId = String(unit.subjectId ?? unit.subject_id ?? "");
    if (selectedSubject !== "All") {
      return unitSubId === String(selectedSubject);
    }
    if (selectedExam !== "All") {
      return filteredSubjectsForFilter.some(
        (sub) => String(getSubjectId(sub)) === unitSubId,
      );
    }
    return true;
  });

  const chapterMatchesCascade = (chapter) => {
    const chUnitId = String(chapter.unitId ?? chapter.unit_id ?? "");
    const chSubId = String(
      resolveChapterSubjectId(getChapterId(chapter)) || "",
    );
    const chExamId = String(chapter.examId ?? chapter.exam_id ?? "");
    if (selectedUnit !== "All" && chUnitId !== String(selectedUnit)) {
      return false;
    }
    if (selectedSubject !== "All" && chSubId !== String(selectedSubject)) {
      return false;
    }
    if (selectedExam !== "All") {
      const subObj = subjects.find((s) => String(getSubjectId(s)) === chSubId);
      const matchesSubExam = subObj
        ? subjectMatchesExam(subObj, selectedExam)
        : false;
      if (!matchesSubExam && chExamId !== String(selectedExam)) {
        return false;
      }
    }
    return true;
  };

  const filteredChaptersForFilter = chapters.filter(chapterMatchesCascade);

  const modalFilteredChapters = formData.subjectId
    ? chapters.filter((c) => {
        const chSubId = String(resolveChapterSubjectId(getChapterId(c)) || "");
        return !chSubId || chSubId === String(formData.subjectId);
      })
    : chapters;

  const filteredTopics = topics.filter((topic) => {
    const searchLower = searchQuery.toLowerCase();
    const matchesSearch =
      (topic.name || "").toLowerCase().includes(searchLower) ||
      (topic.slug || "").toLowerCase().includes(searchLower);
    const topicChId = topic.chapterId ?? topic.chapter_id ?? "";
    const topicCh = chapters.find((c) => chapterMatchesId(c, topicChId));
    const matchesChapter =
      selectedChapter === "All" ||
      String(topicChId) === String(selectedChapter) ||
      (topicCh ? chapterMatchesId(topicCh, selectedChapter) : false);
    if (!matchesSearch || !matchesChapter) return false;
    if (
      selectedUnit !== "All" ||
      selectedSubject !== "All" ||
      selectedExam !== "All"
    ) {
      if (topicCh) return chapterMatchesCascade(topicCh);
      const topicSubId = String(topic.subjectId ?? topic.subject_id ?? "");
      if (selectedUnit !== "All") return false;
      if (selectedSubject !== "All")
        return topicSubId === String(selectedSubject);
      if (selectedExam !== "All") {
        const subObj = subjects.find(
          (s) => String(getSubjectId(s)) === topicSubId,
        );
        return subObj ? subjectMatchesExam(subObj, selectedExam) : false;
      }
    }
    return true;
  });

  if (loading) {
    return (
      <div
        className="p-3 sm:p-5 lg:p-6 space-y-4 sm:space-y-6"
        role="status"
        aria-busy="true"
        aria-label="Loading topics"
      >
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 sm:gap-4">
          <div className="space-y-2">
            <div
              className="skeleton-enhanced h-3 w-32 rounded"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-7 w-52 rounded-lg"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-4 w-48 rounded"
              aria-hidden="true"
            />
          </div>
          <div
            className="skeleton-enhanced h-10 w-full sm:w-32 rounded-xl"
            aria-hidden="true"
          />
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-3 sm:p-4">
          <div className="flex flex-col md:flex-row gap-2.5 sm:gap-3">
            <div
              className="skeleton-enhanced h-10 flex-1 rounded-xl"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-10 w-full md:w-64 rounded-xl"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
          <div className="hidden md:block">
            <div className="grid grid-cols-12 gap-4 p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900">
              <div
                className="col-span-5 skeleton-enhanced h-4 w-24 rounded"
                aria-hidden="true"
              />
              <div
                className="col-span-3 skeleton-enhanced h-4 w-20 rounded"
                aria-hidden="true"
              />
              <div
                className="col-span-1 skeleton-enhanced h-4 w-12 rounded"
                aria-hidden="true"
              />
              <div
                className="col-span-1 skeleton-enhanced h-4 w-14 rounded"
                aria-hidden="true"
              />
              <div
                className="col-span-2 skeleton-enhanced h-4 w-16 ml-auto rounded"
                aria-hidden="true"
              />
            </div>
            <div className="divide-y divide-gray-100 dark:divide-gray-700">
              {[0, 1, 2, 3, 4, 5].map((row) => (
                <div
                  key={row}
                  className="grid grid-cols-12 gap-4 p-4 items-center"
                >
                  <div className="col-span-5 flex items-center gap-3">
                    <div
                      className="skeleton-enhanced w-8 h-8 rounded-lg shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-1.5 flex-1">
                      <div
                        className="skeleton-enhanced h-4 w-40 rounded"
                        aria-hidden="true"
                      />
                      <div
                        className="skeleton-enhanced h-3 w-56 rounded"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                  <div className="col-span-3">
                    <div
                      className="skeleton-enhanced h-4 w-32 rounded"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="col-span-1">
                    <div
                      className="skeleton-enhanced h-4 w-8 rounded"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="col-span-1">
                    <div
                      className="skeleton-enhanced h-6 w-16 rounded-full"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="col-span-2 flex justify-end gap-2">
                    <div
                      className="skeleton-enhanced w-8 h-8 rounded-lg"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced w-8 h-8 rounded-lg"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="md:hidden p-2.5 space-y-2.5">
            {[0, 1, 2, 3].map((card) => (
              <div
                key={card}
                className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/60 p-3 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="skeleton-enhanced w-9 h-9 rounded-xl shrink-0"
                      aria-hidden="true"
                    />
                    <div className="space-y-1.5">
                      <div
                        className="skeleton-enhanced h-4 w-32 rounded"
                        aria-hidden="true"
                      />
                      <div
                        className="skeleton-enhanced h-3 w-24 rounded"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                  <div
                    className="skeleton-enhanced h-5 w-14 rounded-full"
                    aria-hidden="true"
                  />
                </div>
                <div className="flex items-center justify-between pt-3 border-t border-gray-200/80 dark:border-gray-700">
                  <div
                    className="skeleton-enhanced h-3.5 w-16 rounded"
                    aria-hidden="true"
                  />
                  <div className="flex gap-1.5">
                    <div
                      className="skeleton-enhanced w-9 h-9 rounded-xl"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced w-9 h-9 rounded-xl"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-5 lg:p-6 space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <p className="text-[10px] sm:text-xs font-bold uppercase tracking-[0.14em] text-indigo-600 dark:text-indigo-400 mb-1">
            Curriculum structure
          </p>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-gray-900 dark:text-white flex items-center gap-2">
            <Tag className="w-5 h-5 sm:w-6 sm:h-6 text-indigo-600 shrink-0" />
            Topics Management
          </h1>
          <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 mt-1">
            Manage topics within chapters
          </p>
        </div>
        <button
          onClick={() => setShowForm(true)}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 transition text-sm font-bold shadow-sm"
        >
          <Plus className="w-4 h-4" />
          Add Topic
        </button>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-3 sm:p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3">
          <div className="relative min-w-0 sm:col-span-2 lg:col-span-1">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 dark:text-gray-500 w-5 h-5" />
            <input
              type="text"
              aria-label="Search topics"
              placeholder="Search topics..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-10 pl-10 pr-4 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent outline-none"
            />
          </div>
          <select
            aria-label="Exam"
            value={selectedExam}
            onChange={(e) => {
              setSelectedExam(e.target.value);
              setSelectedSubject("All");
              setSelectedUnit("All");
              setSelectedChapter("All");
            }}
            className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
          >
            <option value="All">All Exams</option>
            {exams.map((exam) => {
              const id = getExamId(exam);
              return (
                <option key={id} value={id}>
                  {exam.title || exam.name}
                </option>
              );
            })}
          </select>
          <select
            aria-label="Subject"
            value={selectedSubject}
            onChange={(e) => {
              setSelectedSubject(e.target.value);
              setSelectedUnit("All");
              setSelectedChapter("All");
            }}
            className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
          >
            <option value="All">All Subjects</option>
            {filteredSubjectsForFilter.map((sub) => {
              const id = getSubjectId(sub);
              return (
                <option key={id} value={id}>
                  {sub.name || sub.title}
                </option>
              );
            })}
          </select>
          <select
            aria-label="Unit"
            value={selectedUnit}
            onChange={(e) => {
              setSelectedUnit(e.target.value);
              setSelectedChapter("All");
            }}
            className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
          >
            <option value="All">All Units</option>
            {filteredUnitsForFilter.map((unit) => {
              const id = getUnitId(unit);
              return (
                <option key={id} value={id}>
                  {unit.title || unit.name}
                </option>
              );
            })}
          </select>
          <select
            aria-label="Chapter"
            value={selectedChapter}
            onChange={(e) => setSelectedChapter(e.target.value)}
            className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
          >
            <option value="All">All Chapters</option>
            {filteredChaptersForFilter.map((chapter) => {
              const id = getChapterId(chapter);
              return (
                <option key={id} value={id}>
                  {chapter.title || chapter.name}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      {/* Topics List */}
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="hidden md:block overflow-x-auto">
          <div className="grid grid-cols-12 gap-4 p-4 border-b bg-gray-50 dark:bg-gray-900 text-sm font-medium text-gray-600 dark:text-gray-400 min-w-[640px]">
            <div className="col-span-5">Topic Name</div>
            <div className="col-span-3">Chapter</div>
            <div className="col-span-1">Order</div>
            <div className="col-span-1">Status</div>
            <div className="col-span-2 text-right">Actions</div>
          </div>

          {filteredTopics.map((topic) => {
            const topicId = topic.id || topic._id;

            return (
              <div key={topicId}>
                <div className="grid grid-cols-12 gap-4 p-4 items-center hover:bg-gray-50 dark:hover:bg-gray-800 min-w-[640px]">
                  <div className="col-span-5 flex items-center gap-2">
                    <span className="text-xl">{topic.icon || "📚"}</span>
                    <div>
                      <p className="font-medium text-gray-900 dark:text-white">
                        {topic.name}
                      </p>
                      {topic.description && (
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                          {topic.description}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="col-span-3">
                    <span className="text-sm text-gray-600 dark:text-gray-400">
                      {getChapterName(topic.chapterId ?? topic.chapter_id)}
                    </span>
                  </div>
                  <div className="col-span-1">
                    <span className="text-sm text-gray-600 dark:text-gray-400">
                      {topic.order ?? topic.orderIndex ?? 0}
                    </span>
                  </div>
                  <div className="col-span-1">
                    <span
                      className={`px-2 py-1 rounded-full text-xs font-medium ${
                        topic.isActive !== false
                          ? "bg-green-100 dark:bg-green-900/20 text-green-700 dark:text-green-400"
                          : "bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
                      }`}
                    >
                      {topic.isActive !== false ? "Active" : "Inactive"}
                    </span>
                  </div>
                  <div className="col-span-2 flex justify-end gap-2">
                    <button
                      onClick={() => handleEdit(topic)}
                      className="p-2 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded-lg transition"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(topicId)}
                      className="p-2 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Mobile topic cards: avoid shrinking a desktop table into an unusable view. */}
        <div className="md:hidden p-2.5 space-y-2.5">
          {filteredTopics.length === 0 ? (
            <div className="px-3 py-10 text-center text-gray-500 dark:text-gray-400">
              <BookOpen className="w-10 h-10 mx-auto mb-3 text-gray-300 dark:text-gray-600" />
              <p className="font-semibold">No topics found</p>
              <p className="text-xs mt-1">
                Try adjusting your search or chapter filter.
              </p>
            </div>
          ) : (
            filteredTopics.map((topic) => {
              const topicId = topic.id || topic._id;
              return (
                <article
                  key={topicId}
                  className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/60 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-indigo-100 dark:bg-indigo-900/30 flex items-center justify-center text-xl shrink-0">
                        {topic.icon || "📚"}
                      </span>
                      <div className="min-w-0">
                        <h3 className="font-bold text-sm text-gray-900 dark:text-white truncate">
                          {topic.name}
                        </h3>
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                          {getChapterName(topic.chapterId ?? topic.chapter_id)}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 px-2 py-1 rounded-full text-[10px] font-bold ${
                        topic.isActive !== false
                          ? "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400"
                          : "bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
                      }`}
                    >
                      {topic.isActive !== false ? "Active" : "Inactive"}
                    </span>
                  </div>

                  {topic.description && (
                    <p className="mt-2 text-xs text-gray-600 dark:text-gray-400 line-clamp-2">
                      {topic.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between gap-3 mt-3 pt-3 border-t border-gray-200/80 dark:border-gray-700">
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                      Order{" "}
                      <strong className="font-mono text-gray-800 dark:text-gray-200">
                        {topic.order ?? topic.orderIndex ?? 0}
                      </strong>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => handleEdit(topic)}
                        className="min-w-10 min-h-10 p-2 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100 dark:hover:bg-indigo-900/30 rounded-xl transition"
                        aria-label={`Edit ${topic.name}`}
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(topicId)}
                        className="min-w-10 min-h-10 p-2 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/30 rounded-xl transition"
                        aria-label={`Delete ${topic.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>

        {filteredTopics.length === 0 && (
          <div className="hidden md:block p-8 text-center text-gray-500 dark:text-gray-400">
            <BookOpen className="w-12 h-12 mx-auto mb-4 text-gray-300" />
            <p>No topics found</p>
          </div>
        )}
      </div>

      {/* Form Modal */}
      {showForm &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-2 sm:p-4 animate-fade-in overflow-y-auto">
            <div className="bg-white dark:bg-gray-800 rounded-[18px] sm:rounded-2xl shadow-2xl max-w-2xl w-full max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain border border-gray-200 dark:border-gray-700">
              <div className="p-4 sm:p-6">
                {/* Normal-flow header: it scrolls with the form on small screens. */}
                <div className="flex justify-between items-center gap-3 mb-5 sm:mb-6 border-b border-gray-100 dark:border-gray-700 pb-4">
                  <h2 className="text-lg sm:text-xl font-black text-gray-900 dark:text-white truncate">
                    {editingTopic ? "Edit Topic" : "Add New Topic"}
                  </h2>
                  <button
                    onClick={resetForm}
                    className="min-w-10 min-h-10 p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl transition shrink-0"
                    aria-label="Close topic form"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="topic-name"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Topic Name *
                      </label>
                      <input
                        id="topic-name"
                        type="text"
                        required
                        value={formData.name}
                        onChange={(e) => {
                          const nextName = e.target.value;
                          setFormData((prev) => {
                            const shouldSyncSlug =
                              !editingTopic &&
                              (!prev.slug ||
                                prev.slug === slugifyTopicName(prev.name));
                            return {
                              ...prev,
                              name: nextName,
                              ...(shouldSyncSlug
                                ? { slug: slugifyTopicName(nextName) }
                                : {}),
                            };
                          });
                        }}
                        className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white outline-none"
                        placeholder="e.g., Number System"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="topic-slug"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Slug
                      </label>
                      <input
                        id="topic-slug"
                        type="text"
                        value={formData.slug}
                        onChange={(e) =>
                          setFormData({ ...formData, slug: e.target.value })
                        }
                        className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white outline-none font-mono text-sm"
                        placeholder="e.g., number-system"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="topic-subject"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Subject (Optional Filter / Link)
                      </label>
                      <select
                        id="topic-subject"
                        value={formData.subjectId}
                        onChange={(e) => {
                          const nextSub = e.target.value;
                          setFormData((prev) => ({
                            ...prev,
                            subjectId: nextSub,
                          }));
                        }}
                        className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white outline-none"
                      >
                        <option value="">Auto from Chapter / None</option>
                        {subjects.map((sub) => {
                          const id = getSubjectId(sub);
                          return (
                            <option key={id} value={id}>
                              {sub.name || sub.title}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="chapter"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Chapter *
                      </label>
                      <select
                        id="chapter"
                        required
                        value={formData.chapterId}
                        onChange={(e) => {
                          const nextChapterId = e.target.value;
                          const derivedSub =
                            resolveChapterSubjectId(nextChapterId);
                          setFormData((prev) => ({
                            ...prev,
                            chapterId: nextChapterId,
                            subjectId: derivedSub
                              ? String(derivedSub)
                              : prev.subjectId,
                          }));
                        }}
                        className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white outline-none"
                      >
                        <option value="">Select chapter...</option>
                        {modalFilteredChapters.map((chapter) => {
                          const id = getChapterId(chapter);
                          return (
                            <option key={id} value={id}>
                              {chapter.title || chapter.name}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="description"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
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
                      rows={3}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white outline-none resize-none"
                      placeholder="Brief description of this topic..."
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="icon"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Icon
                      </label>
                      <input
                        id="icon"
                        type="text"
                        value={formData.icon}
                        onChange={(e) =>
                          setFormData({ ...formData, icon: e.target.value })
                        }
                        className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-indigo-500 text-center text-xl bg-white dark:bg-gray-900 dark:text-white outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="order"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Order
                      </label>
                      <input
                        id="order"
                        type="number"
                        value={formData.order}
                        onChange={(e) =>
                          setFormData({
                            ...formData,
                            order: parseInt(e.target.value) || 0,
                          })
                        }
                        className="w-full min-h-10 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white outline-none"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.isActive}
                      onChange={(e) =>
                        setFormData({ ...formData, isActive: e.target.checked })
                      }
                      className="w-4 h-4 text-indigo-600 rounded"
                    />
                    <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      Active
                    </span>
                  </label>

                  <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 sm:gap-3 pt-4 border-t border-gray-100 dark:border-gray-700">
                    <button
                      type="button"
                      onClick={resetForm}
                      className="w-full sm:w-auto min-h-10 px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 text-sm font-semibold text-gray-700 dark:text-gray-300 transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="w-full sm:w-auto min-h-10 flex items-center justify-center gap-2 px-5 py-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 text-sm font-semibold shadow-md shadow-indigo-500/20 transition"
                    >
                      <Save className="w-4 h-4" />
                      {editingTopic ? "Update" : "Create"}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
