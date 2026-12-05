import { useState, useEffect, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  Edit2,
  Trash2,
  X,
  Save,
  Search,
  ChevronDown,
  ChevronRight,
  BookOpen,
  FolderOpen,
  Tag,
  Layers,
  List,
  Network,
  Copy,
  Download,
  FileText,
  GraduationCap,
  Calculator,
  Globe,
  Code2,
  Atom,
  FlaskConical,
  Scale,
  Landmark,
} from "lucide-react";
import VirtualizedTree from "../../../shared/components/VirtualizedTree";
import {
  bulkDeleteBranch,
  createVersionSnapshot,
} from "../../../shared/components/HierarchyOperations.js";
import { apiClient } from "../../../shared/lib/dataService.js";
import { toast } from "react-hot-toast";
import { logger } from "@trstprep/shared-config";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";
import {
  validateForm,
  topicSchema,
} from "../../../shared/lib/validationSchemas.js";

const LEVEL_LABELS = {
  subject: "Subject",
  topic: "Topic",
  subtopic: "Subtopic",
};

const LEVEL_ICONS = {
  subject: "📖",
  topic: "📚",
  subtopic: "📝",
};

const LUCIDE_ICON_MAP = {
  bookopen: BookOpen,
  folderopen: FolderOpen,
  tag: Tag,
  layers: Layers,
  filetext: FileText,
  graduationcap: GraduationCap,
  calculator: Calculator,
  globe: Globe,
  code: Code2,
  code2: Code2,
  atom: Atom,
  flask: FlaskConical,
  flaskconical: FlaskConical,
  scale: Scale,
  landmark: Landmark,
};

function renderNodeIcon(iconValue, level = "topic", className = "w-4 h-4") {
  const trimmed = String(iconValue || "").trim();
  if (trimmed) {
    const key = trimmed.toLowerCase().replace(/[^a-z0-9]/g, "");
    const IconComponent = LUCIDE_ICON_MAP[key];
    if (IconComponent) {
      return (
        <IconComponent
          className={`${className} text-indigo-500 dark:text-indigo-400 shrink-0`}
          aria-hidden="true"
        />
      );
    }
    return <span className="shrink-0">{trimmed}</span>;
  }
  return <span className="shrink-0">{LEVEL_ICONS[level] || "📚"}</span>;
}

export default function SubjectHierarchyManager() {
  const [subjects, setSubjects] = useState([]);
  const [topics, setTopics] = useState([]);
  const [subtopics, setSubtopics] = useState([]);
  const [chapters, setChapters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [treeViewMode, setTreeViewMode] = useState("standard"); // "standard" | "virtualized"
  const [expandedNodes, setExpandedNodes] = useState({});
  const [showForm, setShowForm] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [formLevel, setFormLevel] = useState("subject");
  const [formParentId, setFormParentId] = useState(null);
  const [formData, setFormData] = useState({
    name: "",
    slug: "",
    description: "",
    icon: "",
    order: 0,
    isActive: true,
    parentId: "",
    chapterId: "",
  });

  useEffect(() => {
    fetchAllData();
  }, []);

  const fetchAllData = async () => {
    try {
      setLoading(true);
      const [subjectsRes, topicsRes, subtopicsRes, chaptersRes] =
        await Promise.allSettled([
          apiClient.get("/admin/subjects"),
          apiClient.get("/admin/topics"),
          apiClient.get("/admin/subtopics"),
          apiClient.get("/admin/chapters"),
        ]);

      if (
        subjectsRes.status === "fulfilled" &&
        subjectsRes.value.data?.success
      ) {
        setSubjects(subjectsRes.value.data.data || []);
      }
      if (topicsRes.status === "fulfilled" && topicsRes.value.data?.success) {
        setTopics(topicsRes.value.data.data || []);
      }
      if (
        subtopicsRes.status === "fulfilled" &&
        subtopicsRes.value.data?.success
      ) {
        setSubtopics(subtopicsRes.value.data.data || []);
      }
      if (
        chaptersRes.status === "fulfilled" &&
        chaptersRes.value.data?.success
      ) {
        setChapters(chaptersRes.value.data.data || []);
      }
    } catch (error) {
      logger.error("Failed to fetch hierarchy data:", error);
      toast.error("Failed to load data");
    } finally {
      setLoading(false);
    }
  };

  const generateSlug = (name) => {
    return name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
  };

  const toggleExpand = (nodeId) => {
    setExpandedNodes((prev) => ({ ...prev, [nodeId]: !prev[nodeId] }));
  };

  const openCreateForm = (level, parentId = null) => {
    const parentStr = parentId != null ? String(parentId) : null;
    setFormLevel(level);
    setFormParentId(parentStr);
    setEditingItem(null);
    setFormData({
      name: "",
      slug: "",
      description: "",
      icon: "",
      order: 0,
      isActive: true,
      parentId: parentStr || "",
      chapterId: "",
    });
    setShowForm(true);
  };

  const openEditForm = (item, level) => {
    setFormLevel(level);
    setEditingItem(item);
    const resolvedParent =
      level === "subtopic"
        ? (item.topicId ??
          item.topic_id ??
          item.parentTopic ??
          item.parentId ??
          null)
        : level === "topic"
          ? (item.subjectId ?? item.subject_id ?? item.subject ?? null)
          : null;
    const parentStr = resolvedParent != null ? String(resolvedParent) : null;
    const chId =
      level === "topic" ? (item.chapterId ?? item.chapter_id ?? "") : "";
    setFormParentId(parentStr);
    setFormData({
      name: item.name || "",
      slug: item.slug || "",
      description: item.description || "",
      icon: item.icon || "",
      order:
        item.order ??
        item.order_index ??
        item.orderIndex ??
        item.displayOrder ??
        item.display_order ??
        0,
      isActive:
        item.isActive !== undefined
          ? Boolean(item.isActive)
          : item.is_active !== undefined
            ? Boolean(item.is_active)
            : true,
      parentId: parentStr || "",
      chapterId: chId ? String(chId) : "",
    });
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingItem(null);
    setFormParentId(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      toast.error("Name is required");
      return;
    }
    const selectedChapterObj =
      formLevel === "topic" && formData.chapterId
        ? chapters.find(
            (c) => String(c.id || c._id) === String(formData.chapterId),
          )
        : null;
    const chapterDerivedSubjectId =
      selectedChapterObj?.subjectId ??
      selectedChapterObj?.subject_id ??
      selectedChapterObj?.studyMaterialId ??
      selectedChapterObj?.study_material_id ??
      selectedChapterObj?.subject ??
      "";
    if (
      formLevel !== "subject" &&
      !formParentId &&
      !chapterDerivedSubjectId &&
      !editingItem?.subject &&
      !editingItem?.subjectId &&
      !editingItem?.subject_id &&
      !editingItem?.parentTopic &&
      !editingItem?.parentId
    ) {
      toast.error(
        `Please select a parent ${formLevel === "subtopic" ? "topic" : "subject"}`,
      );
      return;
    }

    const slug = formData.slug || generateSlug(formData.name);

    if (formLevel === "topic") {
      const effectiveSubjectId = String(
        formParentId ||
          chapterDerivedSubjectId ||
          editingItem?.subjectId ||
          editingItem?.subject_id ||
          editingItem?.subject ||
          "",
      );
      const validationData = {
        name: formData.name,
        slug,
        subjectId: effectiveSubjectId,
        description: formData.description,
        order: Number(formData.order) || 0,
        isActive: formData.isActive !== false,
      };
      const result = validateForm(topicSchema, validationData);
      if (!result.success) {
        const firstError = Object.values(result.errors)[0];
        toast.error(firstError);
        return;
      }
    }

    try {
      if (formLevel === "subject") {
        const payload = {
          name: formData.name,
          slug,
          description: formData.description,
          icon: formData.icon,
          order: Number(formData.order) || 0,
          isActive: formData.isActive !== false,
        };
        if (editingItem) {
          await apiClient.put(
            `/admin/subjects/${editingItem._id || editingItem.id}`,
            payload,
          );
          toast.success("Subject updated");
        } else {
          await apiClient.post("/admin/subjects", payload);
          toast.success("Subject created");
        }
      } else if (formLevel === "topic") {
        const rawSubjectId =
          formParentId ||
          chapterDerivedSubjectId ||
          editingItem?.subjectId ||
          editingItem?.subject_id ||
          editingItem?.subject ||
          null;
        const payload = {
          name: formData.name,
          slug,
          description: formData.description,
          icon: formData.icon,
          order: Number(formData.order) || 0,
          isActive: formData.isActive !== false,
          subjectId: rawSubjectId,
          subject_id: rawSubjectId,
          subject: rawSubjectId,
          ...(formData.chapterId
            ? {
                chapterId: formData.chapterId,
                chapter_id: formData.chapterId,
              }
            : { chapterId: null, chapter_id: null }),
        };
        if (editingItem) {
          await apiClient.put(
            `/admin/topics/${editingItem._id || editingItem.id}`,
            payload,
          );
          toast.success("Topic updated");
        } else {
          await apiClient.post("/admin/topics", payload);
          toast.success("Topic created");
        }
      } else if (formLevel === "subtopic") {
        const rawTopicId =
          formParentId ||
          editingItem?.topicId ||
          editingItem?.topic_id ||
          editingItem?.parentTopic ||
          editingItem?.parentId ||
          null;
        const payload = {
          name: formData.name,
          slug,
          description: formData.description,
          icon: formData.icon,
          order: Number(formData.order) || 0,
          isActive: formData.isActive !== false,
          topicId: rawTopicId,
        };
        if (editingItem) {
          await apiClient.put(
            `/admin/subtopics/${editingItem._id || editingItem.id}`,
            payload,
          );
          toast.success("Subtopic updated");
        } else {
          await apiClient.post("/admin/subtopics", payload);
          toast.success("Subtopic created");
        }
      }

      closeForm();
      await fetchAllData();
    } catch (error) {
      logger.error("Failed to save:", error);
      toast.error(error.response?.data?.message || "Failed to save");
    }
  };

  const handleDelete = async (item, level, rawNode = null) => {
    const confirmed = await confirmOnce({
      title: `Delete ${level}`,
      message: `Are you sure you want to delete "${item.name}"? This will also delete any nested items.`,
      confirmText: "Delete",
      confirmStyle: "danger",
    });
    if (!confirmed) return;

    try {
      if (rawNode && rawNode.children && rawNode.children.length > 0) {
        await bulkDeleteBranch(rawNode, async (childId) => {
          const cleanId = String(childId).replace(
            /^(subject|topic|subtopic)-/,
            "",
          );
          const endpoint = String(childId).startsWith("subject-")
            ? `/admin/subjects/${cleanId}`
            : String(childId).startsWith("subtopic-")
              ? `/admin/subtopics/${cleanId}`
              : `/admin/topics/${cleanId}`;
          await apiClient.delete(endpoint).catch(() => {});
        });
      } else {
        if (level === "subject") {
          await apiClient.delete(`/admin/subjects/${item._id || item.id}`);
        } else if (level === "subtopic") {
          await apiClient.delete(`/admin/subtopics/${item._id || item.id}`);
        } else {
          await apiClient.delete(`/admin/topics/${item._id || item.id}`);
        }
      }
      toast.success(`${level} deleted`);
      await fetchAllData();
    } catch (error) {
      logger.error("Failed to delete:", error);
      toast.error(`Failed to delete ${level}`);
    }
  };

  const getTopicChildren = useCallback(
    (parentId) => {
      const fromSubtopics = subtopics.filter(
        (st) =>
          String(st.topicId ?? st.topic_id ?? st.parentTopic ?? "") ===
          String(parentId),
      );
      if (fromSubtopics.length > 0) return fromSubtopics;
      return topics.filter(
        (t) => String(t.parentTopic ?? t.topicId ?? "") === String(parentId),
      );
    },
    [subtopics, topics],
  );

  const getSubtopicChildren = useCallback(
    (subtopicId) => {
      return subtopics.filter(
        (st) =>
          String(
            st.parentSubtopicId ?? st.parent_subtopic_id ?? st.parentId ?? "",
          ) === String(subtopicId),
      );
    },
    [subtopics],
  );

  const getSubjectTopics = useCallback(
    (subjectId) => {
      return topics.filter(
        (t) =>
          String(t.subjectId ?? t.subject_id ?? t.subject ?? "") ===
            String(subjectId) && !t.parentTopic,
      );
    },
    [topics],
  );

  const getSubjectChapters = useCallback(
    (subjectId) => {
      return chapters.filter(
        (c) =>
          String(
            c.subjectId ??
              c.subject_id ??
              c.studyMaterialId ??
              c.study_material_id ??
              c.subject ??
              "",
          ) === String(subjectId),
      );
    },
    [chapters],
  );

  const getSubjectName = useCallback(
    (subjectId) => {
      const subject = subjects.find(
        (s) => String(s.id || s._id) === String(subjectId),
      );
      return subject?.name || "";
    },
    [subjects],
  );

  const filteredTree = useMemo(() => {
    if (!searchQuery.trim()) return { subjects, topics };
    const q = searchQuery.toLowerCase();
    const matchingSubjects = subjects.filter(
      (s) =>
        s.name?.toLowerCase().includes(q) || s.slug?.toLowerCase().includes(q),
    );
    const matchingTopics = topics.filter(
      (t) =>
        t.name?.toLowerCase().includes(q) || t.slug?.toLowerCase().includes(q),
    );
    return { subjects: matchingSubjects, topics: matchingTopics };
  }, [searchQuery, subjects, topics]);

  // Revived: parentOptions was undefined crash - compute based on formLevel
  const parentOptions = useMemo(() => {
    if (formLevel === "topic") {
      return subjects.map((s) => ({
        id: String(s._id || s.id),
        label: s.name || s.title || "Unnamed Subject",
      }));
    }
    if (formLevel === "subtopic") {
      return topics.map((t) => ({
        id: String(t._id || t.id),
        label: t.name || t.title || "Unnamed Topic",
      }));
    }
    return [];
  }, [formLevel, subjects, topics]);

  const renderSubtopicTree = (subtopic, depth = 1, visited = new Set()) => {
    const subtopicId = subtopic.id || subtopic._id;
    const nodeKey = `subtopic-${subtopicId}`;
    if (depth > 20 || visited.has(nodeKey)) return null;
    const newVisited = new Set(visited).add(nodeKey);
    const children = getSubtopicChildren(subtopicId);
    const isExpanded = Boolean(expandedNodes[nodeKey]);

    return (
      <div key={nodeKey}>
        <div
          className="flex items-center gap-2 py-2 px-3 hover:bg-gray-50 dark:hover:bg-gray-800 group"
          style={{ paddingLeft: `${depth * 24 + 16}px` }}
        >
          {children.length > 0 ? (
            <button
              type="button"
              onClick={() => toggleExpand(nodeKey)}
              className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-600 rounded"
              aria-label={isExpanded ? "Collapse subtopic" : "Expand subtopic"}
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500" />
              )}
            </button>
          ) : (
            <div className="w-5" />
          )}
          {renderNodeIcon(subtopic.icon, "subtopic", "w-3.5 h-3.5")}
          <span className="text-sm text-gray-700 dark:text-gray-300 flex-1 truncate">
            {subtopic.name}
          </span>
          <div className="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() =>
                handleCloneBranch({
                  type: "subtopic",
                  name: subtopic.name,
                  raw: subtopic,
                })
              }
              className="p-1 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded text-blue-500"
              title="Duplicate Subtopic"
              aria-label={`Duplicate ${subtopic.name}`}
            >
              <Copy className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => openEditForm(subtopic, "subtopic")}
              className="p-1 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded text-indigo-500"
              aria-label={`Edit ${subtopic.name}`}
            >
              <Edit2 className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => handleDelete(subtopic, "subtopic")}
              className="p-1 hover:bg-red-50 dark:hover:bg-red-900/20 rounded text-red-500"
              aria-label={`Delete ${subtopic.name}`}
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>
        {isExpanded &&
          children.map((child) =>
            renderSubtopicTree(child, depth + 1, newVisited),
          )}
      </div>
    );
  };

  const renderTopicRow = (topic, depth) => {
    const topicId = topic.id || topic._id;
    const nodeKey = `topic-${topicId}`;
    const topicSubtopics = getTopicChildren(topicId);
    const isExpanded = Boolean(expandedNodes[nodeKey]);

    return (
      <div key={nodeKey}>
        <div
          className="flex items-center gap-2 py-2.5 px-3 hover:bg-gray-50 dark:hover:bg-gray-800 group border-b border-gray-50 dark:border-gray-700/60"
          style={{ paddingLeft: `${depth * 24 + 16}px` }}
        >
          {topicSubtopics.length > 0 ? (
            <button
              type="button"
              onClick={() => toggleExpand(nodeKey)}
              className="p-0.5 hover:bg-gray-200 dark:hover:bg-gray-600 rounded"
              aria-label={isExpanded ? "Collapse topic" : "Expand topic"}
            >
              {isExpanded ? (
                <ChevronDown className="w-4 h-4 text-gray-400 dark:text-gray-500" />
              ) : (
                <ChevronRight className="w-4 h-4 text-gray-400 dark:text-gray-500" />
              )}
            </button>
          ) : (
            <div className="w-5" />
          )}
          {renderNodeIcon(topic.icon, "topic", "w-4 h-4")}
          <div className="flex-1 min-w-0">
            <span className="text-sm font-medium text-gray-800 dark:text-gray-200 truncate block">
              {topic.name}
            </span>
            {topic.slug && (
              <span className="text-[10px] text-gray-400 dark:text-gray-500 font-mono">
                {topic.slug}
              </span>
            )}
          </div>
          {topicSubtopics.length > 0 && (
            <span className="text-[10px] px-1.5 py-0.5 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 rounded-full font-medium">
              {topicSubtopics.length} sub
            </span>
          )}
          <div className="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => openCreateForm("subtopic", topicId)}
              className="p-1 hover:bg-green-50 dark:hover:bg-green-900/20 rounded text-green-500"
              title="Add subtopic"
              aria-label={`Add subtopic under ${topic.name}`}
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() =>
                handleCloneBranch({
                  type: "topic",
                  name: topic.name,
                  raw: topic,
                })
              }
              className="p-1 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded text-blue-500"
              title="Duplicate branch"
              aria-label={`Duplicate ${topic.name}`}
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openEditForm(topic, "topic")}
              className="p-1 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded text-indigo-500"
              aria-label={`Edit ${topic.name}`}
            >
              <Edit2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleDelete(topic, "topic")}
              className="p-1 hover:bg-red-50 dark:hover:bg-red-900/20 rounded text-red-500"
              aria-label={`Delete ${topic.name}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        {isExpanded &&
          topicSubtopics.map((st) => renderSubtopicTree(st, depth + 1))}
      </div>
    );
  };

  const renderSubjectCard = (subject) => {
    const subjectId = subject.id || subject._id;
    const nodeKey = `subject-${subjectId}`;
    const subjectTopics = getSubjectTopics(subjectId);
    const subjectChapters = getSubjectChapters(subjectId);
    const isExpanded = Boolean(expandedNodes[nodeKey]);
    const totalChildren = subjectTopics.length + subjectChapters.length;

    return (
      <div
        key={nodeKey}
        className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-hidden"
      >
        <div
          className="flex items-center gap-3 p-4 hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer group"
          onClick={() => toggleExpand(nodeKey)}
        >
          {totalChildren > 0 ? (
            isExpanded ? (
              <ChevronDown className="w-5 h-5 text-gray-400 dark:text-gray-500" />
            ) : (
              <ChevronRight className="w-5 h-5 text-gray-400 dark:text-gray-500" />
            )
          ) : (
            <div className="w-5" />
          )}
          <span className="text-2xl flex items-center justify-center">
            {renderNodeIcon(subject.icon, "subject", "w-6 h-6")}
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-gray-900 dark:text-white">
                {subject.name}
              </h3>
              <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-300">
                Subject
              </span>
              {subjectTopics.length > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400">
                  {subjectTopics.length} topic
                  {subjectTopics.length !== 1 ? "s" : ""}
                </span>
              )}
            </div>
            {subject.slug && (
              <p className="text-xs text-gray-400 dark:text-gray-500 font-mono">
                {subject.slug}
              </p>
            )}
            {subject.description && (
              <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                {subject.description}
              </p>
            )}
          </div>
          <div
            className="flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => openCreateForm("topic", subjectId)}
              className="p-1.5 hover:bg-green-50 dark:hover:bg-green-900/20 rounded text-green-500"
              title="Add topic"
              aria-label={`Add topic under ${subject.name}`}
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() =>
                handleCloneBranch({
                  type: "subject",
                  name: subject.name,
                  raw: subject,
                })
              }
              className="p-1.5 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded text-blue-500"
              title="Duplicate branch"
              aria-label={`Duplicate ${subject.name}`}
            >
              <Copy className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => openEditForm(subject, "subject")}
              className="p-1.5 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded text-indigo-500"
              title="Edit"
              aria-label={`Edit ${subject.name}`}
            >
              <Edit2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => handleDelete(subject, "subject")}
              className="p-1.5 hover:bg-red-50 dark:hover:bg-red-900/20 rounded text-red-500"
              title="Delete"
              aria-label={`Delete ${subject.name}`}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {isExpanded && totalChildren > 0 && (
          <div className="border-t border-gray-100 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-900/50">
            {subjectChapters.length > 0 && (
              <div>
                <div className="px-4 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider flex items-center gap-1">
                  <Layers className="w-3 h-3" /> Chapters (
                  {subjectChapters.length})
                </div>
                {subjectChapters.map((ch) => (
                  <div
                    key={`chapter-${ch.id || ch._id}`}
                    className="flex items-center gap-2 py-2 px-4 pl-8 hover:bg-gray-50 dark:hover:bg-gray-800 group border-b border-gray-50 dark:border-gray-700/60"
                  >
                    <span className="text-sm">📄</span>
                    <span className="text-sm text-gray-700 dark:text-gray-300 flex-1 truncate">
                      {ch.name || ch.title}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {subjectTopics.length > 0 && (
              <div>
                <div className="px-4 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider flex items-center gap-1">
                  <Tag className="w-3 h-3" /> Topics ({subjectTopics.length})
                </div>
                {subjectTopics.map((topic) => renderTopicRow(topic, 2))}
              </div>
            )}
          </div>
        )}

        {isExpanded && totalChildren === 0 && (
          <div className="border-t border-gray-100 dark:border-gray-700 p-4 text-center text-sm text-gray-400 dark:text-gray-500">
            No topics or chapters yet. Click + to add a topic.
          </div>
        )}
      </div>
    );
  };

  const displaySubjects = filteredTree ? filteredTree.subjects : subjects;

  // Flattened hierarchical tree structure for VirtualizedTree
  const virtualizedTreeData = useMemo(() => {
    const list = displaySubjects || [];
    return list.map((sub) => {
      const subId = sub.id || sub._id;
      const subTopics = topics.filter(
        (t) =>
          !t.parentTopic &&
          String(t.subjectId ?? t.subject_id ?? t.subject ?? "") ===
            String(subId),
      );
      return {
        id: `subject-${subId}`,
        name: sub.name,
        icon: sub.icon || "📖",
        type: "subject",
        raw: sub,
        children: subTopics.map((top) => {
          const topId = top.id || top._id;
          const subtopList = getTopicChildren(topId);
          return {
            id: `topic-${topId}`,
            name: top.name,
            icon: top.icon || "📚",
            type: "topic",
            raw: top,
            children: subtopList.map((st) => ({
              id: `subtopic-${st.id || st._id}`,
              name: st.name,
              icon: st.icon || "📝",
              type: "subtopic",
              raw: st,
              children: [],
            })),
          };
        }),
      };
    });
  }, [displaySubjects, topics, getTopicChildren]);

  const handleCloneBranch = async (node) => {
    const nodeId = node.raw?.id || node.raw?._id;
    const confirmed = await confirmOnce({
      title: `Duplicate ${node.type}`,
      message: `Create a copy of "${node.name}" and all its nested items?`,
      confirmText: "Duplicate",
    });
    if (!confirmed) return;

    try {
      await apiClient.post("/admin/curriculum/clone-branch", {
        nodeType: node.type,
        nodeId: Number(nodeId) || nodeId,
      });
      toast.success(`${node.type} duplicated successfully`);
      await fetchAllData();
    } catch (error) {
      logger.error("Failed to duplicate branch:", error);
      toast.error(
        error.response?.data?.message || `Failed to duplicate ${node.type}`,
      );
    }
  };

  const handleExportSnapshot = () => {
    try {
      const snapshot = createVersionSnapshot(
        virtualizedTreeData,
        `Curriculum Snapshot ${new Date().toLocaleDateString()}`,
      );
      const dataStr =
        "data:text/json;charset=utf-8," +
        encodeURIComponent(JSON.stringify(snapshot, null, 2));
      const downloadAnchor = document.createElement("a");
      downloadAnchor.setAttribute("href", dataStr);
      downloadAnchor.setAttribute(
        "download",
        `hierarchy-snapshot-${Date.now()}.json`,
      );
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      toast.success("Hierarchy snapshot exported");
    } catch (error) {
      logger.error("Failed to export snapshot:", error);
      toast.error("Failed to export hierarchy snapshot");
    }
  };

  if (loading) {
    return (
      <div
        className="p-3 sm:p-4 space-y-6"
        role="status"
        aria-busy="true"
        aria-label="Loading subject hierarchy"
      >
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-2">
            <div
              className="skeleton-enhanced h-7 w-52 rounded-lg"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-4 w-72 max-w-full rounded"
              aria-hidden="true"
            />
          </div>
          <div className="flex items-center gap-2">
            <div
              className="skeleton-enhanced h-9 w-32 rounded-lg"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-9 w-32 rounded-lg"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4 space-y-2"
            >
              <div
                className="skeleton-enhanced h-7 w-16 rounded"
                aria-hidden="true"
              />
              <div
                className="skeleton-enhanced h-4 w-24 rounded"
                aria-hidden="true"
              />
            </div>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-center gap-3">
          <div
            className="skeleton-enhanced h-10 w-full flex-1 rounded-lg"
            aria-hidden="true"
          />
          <div
            className="skeleton-enhanced h-10 w-64 rounded-lg shrink-0"
            aria-hidden="true"
          />
        </div>

        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((row) => (
            <div
              key={row}
              className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden"
            >
              <div className="p-3.5 sm:p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className="skeleton-enhanced w-6 h-6 rounded shrink-0"
                    aria-hidden="true"
                  />
                  <div
                    className="skeleton-enhanced w-8 h-8 rounded-lg shrink-0"
                    aria-hidden="true"
                  />
                  <div className="space-y-1.5 flex-1">
                    <div
                      className="skeleton-enhanced h-4 w-44 rounded"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced h-3 w-28 rounded"
                      aria-hidden="true"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div
                    className="skeleton-enhanced w-7 h-7 rounded-lg"
                    aria-hidden="true"
                  />
                  <div
                    className="skeleton-enhanced w-7 h-7 rounded-lg"
                    aria-hidden="true"
                  />
                  <div
                    className="skeleton-enhanced w-7 h-7 rounded-lg"
                    aria-hidden="true"
                  />
                </div>
              </div>
              {row === 0 && (
                <div className="border-t border-gray-100 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-900/50 px-4 py-2.5 pl-10 space-y-2">
                  {[0, 1].map((child) => (
                    <div key={child} className="flex items-center gap-2.5 py-1">
                      <div
                        className="skeleton-enhanced w-4 h-4 rounded shrink-0"
                        aria-hidden="true"
                      />
                      <div
                        className="skeleton-enhanced h-3.5 w-48 rounded"
                        aria-hidden="true"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  }

  const renderVirtualizedNode = (
    node,
    { level: _level, isCollapsed, toggle, hasChildren },
  ) => (
    <div className="flex items-center gap-2 py-2 px-3 w-full hover:bg-gray-50 dark:hover:bg-gray-800 rounded-lg group transition-colors">
      {hasChildren ? (
        <button
          type="button"
          onClick={toggle}
          className="p-1 hover:bg-gray-200 dark:hover:bg-gray-700 rounded text-gray-500"
        >
          {isCollapsed ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
      ) : (
        <div className="w-5" />
      )}
      <span className="text-base select-none flex items-center">
        {renderNodeIcon(node.icon, node.type, "w-4 h-4")}
      </span>
      <span className="text-sm font-semibold text-gray-800 dark:text-gray-200 truncate flex-1">
        {node.name}
      </span>
      <span className="text-[10px] px-1.5 py-0.5 rounded uppercase font-bold text-gray-400 bg-gray-100 dark:bg-gray-700">
        {node.type}
      </span>
      <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
        {node.type === "subject" && (
          <button
            type="button"
            onClick={() => openCreateForm("topic", node.raw.id || node.raw._id)}
            className="p-1 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-emerald-600 rounded"
            title="Add Topic"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}
        {node.type === "topic" && (
          <button
            type="button"
            onClick={() =>
              openCreateForm("subtopic", node.raw.id || node.raw._id)
            }
            className="p-1 hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-emerald-600 rounded"
            title="Add Subtopic"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={() => handleCloneBranch(node)}
          className="p-1 hover:bg-blue-50 dark:hover:bg-blue-900/30 text-blue-500 rounded"
          title="Duplicate Branch"
        >
          <Copy className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => openEditForm(node.raw, node.type)}
          className="p-1 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 text-indigo-500 rounded"
          title="Edit"
        >
          <Edit2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => handleDelete(node.raw, node.type, node)}
          className="p-1 hover:bg-red-50 dark:hover:bg-red-900/30 text-red-500 rounded"
          title="Delete"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="p-3 sm:p-4">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-indigo-600" />
            Subject Hierarchy
          </h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">
            Manage subjects, topics, and subtopics in a tree structure
          </p>
        </div>
        <div className="mt-4 md:mt-0 flex items-center gap-2">
          <button
            onClick={handleExportSnapshot}
            className="flex items-center gap-1.5 px-3 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium transition cursor-pointer"
            title="Export Hierarchy Snapshot"
          >
            <Download className="w-4 h-4" />
            Export Backup
          </button>
          <button
            onClick={() => openCreateForm("subject")}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Add Subject
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <div className="text-2xl font-bold text-gray-900 dark:text-white">
            {subjects.length}
          </div>
          <div className="text-sm text-gray-500 dark:text-gray-400">
            Subjects
          </div>
        </div>
        <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <div className="text-2xl font-bold text-gray-900 dark:text-white">
            {topics.filter((t) => !t.parentTopic).length}
          </div>
          <div className="text-sm text-gray-500 dark:text-gray-400">Topics</div>
        </div>
        <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
          <div className="text-2xl font-bold text-gray-900 dark:text-white">
            {subtopics.length > 0
              ? subtopics.length
              : topics.filter((t) => t.parentTopic).length}
          </div>
          <div className="text-sm text-gray-500 dark:text-gray-400">
            Subtopics
          </div>
        </div>
      </div>

      {/* Search & View Switcher */}
      <div className="mb-4 flex flex-col sm:flex-row items-center gap-3">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
          <input
            type="text"
            aria-label="Search subjects and topics"
            placeholder="Search subjects and topics..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-transparent bg-white dark:bg-gray-800 text-sm"
          />
        </div>

        <div className="flex items-center gap-1.5 shrink-0 bg-gray-100 dark:bg-gray-800 p-1 rounded-lg border border-gray-200 dark:border-gray-700">
          <button
            type="button"
            onClick={() => setTreeViewMode("standard")}
            className={`flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md transition ${
              treeViewMode === "standard"
                ? "bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            <List className="w-3.5 h-3.5" />
            Standard Tree
          </button>
          <button
            type="button"
            onClick={() => setTreeViewMode("virtualized")}
            className={`flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-md transition ${
              treeViewMode === "virtualized"
                ? "bg-white dark:bg-gray-700 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-gray-500 hover:text-gray-700"
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            Virtualized Tree
          </button>
        </div>
      </div>

      {/* Tree View */}
      {treeViewMode === "virtualized" ? (
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3 h-[600px] overflow-hidden">
          <VirtualizedTree
            data={virtualizedTreeData}
            renderNode={renderVirtualizedNode}
            nodeHeight={44}
            indentSize={20}
          />
        </div>
      ) : (
        <div className="space-y-2">
          {displaySubjects.length === 0 ? (
            <div className="text-center py-8 bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
              <FolderOpen className="w-12 h-12 mx-auto mb-4 text-gray-300" />
              <p className="text-gray-500 dark:text-gray-400">
                No subjects found
              </p>
              <p className="text-sm text-gray-400 dark:text-gray-500">
                Create your first subject to get started
              </p>
            </div>
          ) : (
            displaySubjects.map((subject) => renderSubjectCard(subject))
          )}

          {filteredTree && filteredTree.topics.length > 0 && (
            <div className="mt-4">
              <h3 className="text-sm font-semibold text-gray-500 dark:text-gray-400 mb-2">
                Matching Topics
              </h3>
              {filteredTree.topics.map((topic) => (
                <div
                  key={`topic-${topic._id || topic.id}`}
                  className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-3 flex items-center gap-3 mb-1"
                >
                  {renderNodeIcon(topic.icon, "topic", "w-4 h-4")}
                  <div className="flex-1">
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      {topic.name}
                    </span>
                    <span className="text-xs text-gray-400 dark:text-gray-500 ml-2">
                      {getSubjectName(
                        topic.subjectId ?? topic.subject_id ?? topic.subject,
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditForm(topic, "topic")}
                    className="p-1 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded text-indigo-500"
                    aria-label={`Edit ${topic.name}`}
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Form Modal */}
      {showForm &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-4 animate-fade-in">
            <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto border border-gray-200 dark:border-gray-700">
              <div className="p-5 sm:p-6">
                <div className="flex justify-between items-center mb-6 border-b border-gray-100 dark:border-gray-700 pb-4">
                  <h2 className="text-xl font-bold text-gray-900 dark:text-white">
                    {editingItem
                      ? `Edit ${LEVEL_LABELS[formLevel]}`
                      : `Add ${LEVEL_LABELS[formLevel]}`}
                  </h2>
                  <button
                    onClick={closeForm}
                    className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label
                      htmlFor="name"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Name *
                    </label>
                    <input
                      id="name"
                      type="text"
                      required
                      value={formData.name}
                      onChange={(e) => {
                        const name = e.target.value;
                        setFormData((prev) => ({
                          ...prev,
                          name,
                          slug: editingItem ? prev.slug : generateSlug(name),
                        }));
                      }}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      placeholder={`e.g., ${formLevel === "subject" ? "Mathematics" : formLevel === "topic" ? "Algebra" : "Quadratic Equations"}`}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="slug"
                      className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Slug
                    </label>
                    <input
                      id="slug"
                      type="text"
                      value={formData.slug}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          slug: e.target.value,
                        }))
                      }
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 font-mono text-sm bg-white dark:bg-gray-900 dark:text-white"
                      placeholder="auto-generated-from-name"
                    />
                  </div>

                  {formLevel !== "subject" && (
                    <div>
                      <label
                        htmlFor="parent"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Parent {formLevel === "subtopic" ? "Topic" : "Subject"}
                      </label>
                      <select
                        id="parent"
                        value={formParentId || formData.parentId || ""}
                        onChange={(e) => {
                          const val = e.target.value || null;
                          setFormParentId(val);
                          setFormData((prev) => ({
                            ...prev,
                            parentId: val || "",
                          }));
                        }}
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        aria-label="Parent selection"
                      >
                        <option value="">None (Top Level)</option>
                        {parentOptions.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {formLevel === "topic" && (
                    <div>
                      <label
                        htmlFor="topic-chapter"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Linked Chapter (Optional)
                      </label>
                      <select
                        id="topic-chapter"
                        value={formData.chapterId}
                        onChange={(e) => {
                          const nextChId = e.target.value;
                          const chObj = chapters.find(
                            (c) => String(c.id || c._id) === String(nextChId),
                          );
                          const chSubId =
                            chObj?.subjectId ??
                            chObj?.subject_id ??
                            chObj?.studyMaterialId ??
                            chObj?.study_material_id ??
                            chObj?.subject;
                          setFormData((prev) => ({
                            ...prev,
                            chapterId: nextChId,
                            ...(chSubId && !formParentId
                              ? { parentId: String(chSubId) }
                              : {}),
                          }));
                          if (chSubId && !formParentId) {
                            setFormParentId(String(chSubId));
                          }
                        }}
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      >
                        <option value="">No chapter link</option>
                        {chapters
                          .filter((ch) => {
                            const activeSubId =
                              formParentId || formData.parentId;
                            if (!activeSubId) return true;
                            const chSubId = String(
                              ch.subjectId ??
                                ch.subject_id ??
                                ch.studyMaterialId ??
                                ch.study_material_id ??
                                ch.subject ??
                                "",
                            );
                            return (
                              !chSubId ||
                              chSubId === String(activeSubId) ||
                              String(ch.id || ch._id) ===
                                String(formData.chapterId)
                            );
                          })
                          .map((ch) => {
                            const id = String(ch.id || ch._id);
                            return (
                              <option key={id} value={id}>
                                {ch.title || ch.name}
                              </option>
                            );
                          })}
                      </select>
                    </div>
                  )}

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
                        setFormData((prev) => ({
                          ...prev,
                          description: e.target.value,
                        }))
                      }
                      rows={3}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      placeholder="Brief description..."
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label
                        htmlFor="icon-lucide-name"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Icon (Emoji or Lucide name)
                      </label>
                      <input
                        id="icon-lucide-name"
                        type="text"
                        value={formData.icon}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            icon: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                        placeholder="e.g., 📚 or BookOpen"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="display-order"
                        className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Display Order
                      </label>
                      <input
                        id="display-order"
                        type="number"
                        value={formData.order ?? 0}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            order: parseInt(e.target.value, 10) || 0,
                          }))
                        }
                        className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-900 dark:text-white"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="isActive"
                      checked={formData.isActive !== false}
                      onChange={(e) =>
                        setFormData((prev) => ({
                          ...prev,
                          isActive: e.target.checked,
                        }))
                      }
                      className="w-4 h-4 text-indigo-600 rounded border-gray-300 dark:border-gray-600 focus:ring-indigo-500"
                    />

                    <label
                      htmlFor="isActive"
                      className="text-sm font-medium text-gray-700 dark:text-gray-300"
                    >
                      Active
                    </label>
                  </div>

                  <div className="flex justify-end gap-3 pt-4 border-t border-gray-100 dark:border-gray-700">
                    <button
                      type="button"
                      onClick={closeForm}
                      className="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-semibold text-gray-700 dark:text-gray-300 transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="flex items-center gap-2 px-5 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm font-semibold shadow-md shadow-indigo-500/20 transition"
                    >
                      <Save className="w-4 h-4" />
                      {editingItem ? "Update" : "Create"}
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
