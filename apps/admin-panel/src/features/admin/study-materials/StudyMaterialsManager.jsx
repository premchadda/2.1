import { useState, useEffect, useCallback, useMemo } from "react";
import { logger } from "@trstprep/shared-config";
import { curriculumEditorPath } from "./components/curriculumEditorPath";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  BookOpen,
  Layers,
  Tag,
  Plus,
  Edit2,
  Trash2,
  ChevronRight,
  ChevronDown,
  GitBranch,
  ArrowUpDown,
  FileText,
} from "lucide-react";
import { apiClient } from "../../../shared/lib/dataService.js";
import { toast } from "react-hot-toast";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";
import CurriculumBuilder from "./CurriculumBuilder";
import SubjectRelationsManager from "./SubjectRelationsManager";
import TopicsManager from "./TopicsManager";

const SUBJECT_GROUP_LABEL_SLUGS = new Set([
  "general-awareness",
  "general-knowledge",
  "gk",
  "general-science",
]);

const SUBJECT_GROUP_LABEL_NAMES = new Set([
  "general awareness",
  "general knowledge",
  "general science",
]);

const SUBJECT_ALIAS_MAP = Object.freeze({
  "logical-reasoning": "General Intelligence & Reasoning",
  "logical reasoning": "General Intelligence & Reasoning",
});

const getSubjectGroup = (s) => {
  const g = s?.subjectGroup ?? s?.subject_group;
  return typeof g === "string" && g.trim() ? g.trim() : null;
};

const getSubjectAliasTarget = (s) => {
  const slug = String(s?.slug || "")
    .trim()
    .toLowerCase();
  const name = String(s?.name || "")
    .trim()
    .toLowerCase();
  return SUBJECT_ALIAS_MAP[slug] || SUBJECT_ALIAS_MAP[name] || null;
};

const isSubjectGroupLabelRow = (s) => {
  const slug = String(s?.slug || "")
    .trim()
    .toLowerCase();
  const name = String(s?.name || "")
    .trim()
    .toLowerCase();
  return (
    SUBJECT_GROUP_LABEL_SLUGS.has(slug) || SUBJECT_GROUP_LABEL_NAMES.has(name)
  );
};

// Robust ID, ParentID, and Order extractors
const getSubjectId = (s) => String(s?._id ?? s?.id ?? "");

const getSubjectParentId = (s) => {
  const p = s?.parentId ?? s?.parent_id;
  return p !== null && p !== undefined && p !== "" ? String(p) : null;
};

const getSubjectOrder = (s) => {
  const ord = s?.order ?? s?.sort_order ?? s?.sortOrder;
  if (ord !== undefined && ord !== null && ord !== "") {
    const num = Number(ord);
    if (!isNaN(num)) return num;
  }
  return 0;
};

const sortSubjects = (list) => {
  return [...list].sort((a, b) => {
    const orderA = getSubjectOrder(a);
    const orderB = getSubjectOrder(b);
    if (orderA !== orderB) {
      return orderA - orderB;
    }
    const nameA = a?.name || "";
    const nameB = b?.name || "";
    return nameA.localeCompare(nameB);
  });
};

const SUBJECT_PALETTE = [
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#f59e0b",
  "#10b981",
  "#06b6d4",
  "#3b82f6",
  "#ef4444",
];

const paletteColor = (name) => {
  let hash = 0;
  for (let i = 0; i < (name || "").length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return SUBJECT_PALETTE[Math.abs(hash) % SUBJECT_PALETTE.length];
};

const SubjectTreeNode = ({
  subject,
  level = 0,
  onEdit,
  onDelete,
  onAddChild,
  expandedNodes,
  toggleExpand,
  allSubjects,
}) => {
  const subjectId = getSubjectId(subject);
  const isExpanded = expandedNodes.has(subjectId);

  const children = useMemo(() => {
    if (level > 20) return [];
    return sortSubjects(
      allSubjects.filter((s) => getSubjectParentId(s) === subjectId),
    );
  }, [allSubjects, subjectId, level]);

  if (level > 20) return null;

  const hasChildren = children.length > 0;
  const orderNum = getSubjectOrder(subject);
  const subjectGroup = getSubjectGroup(subject);
  const aliasTarget = getSubjectAliasTarget(subject);
  const isGroupLabelRow = !hasChildren && isSubjectGroupLabelRow(subject);

  return (
    <div className="relative">
      <div
        className={`bg-white dark:bg-gray-800 rounded-xl sm:rounded-2xl border border-gray-200/80 dark:border-gray-700/80 overflow-hidden shadow-sm hover:shadow-md hover:border-indigo-300 dark:hover:border-indigo-600/50 transition-all duration-200 group mb-2 sm:mb-3`}
        style={{ marginLeft: `${level * 12}px` }}
      >
        <div className="p-2.5 sm:p-5 flex flex-nowrap items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3.5 min-w-0 flex-1">
            <button
              onClick={() => toggleExpand(subjectId)}
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg flex items-center justify-center transition-all shrink-0 ${
                hasChildren
                  ? "hover:bg-indigo-50 dark:hover:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 cursor-pointer"
                  : "opacity-0 cursor-default hidden sm:flex"
              }`}
              aria-label={isExpanded ? "Collapse" : "Expand"}
              disabled={!hasChildren}
            >
              {hasChildren &&
                (isExpanded ? (
                  <ChevronDown className="w-4 h-4 sm:w-5 sm:h-5" />
                ) : (
                  <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
                ))}
            </button>

            <div
              className="w-9 h-9 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl flex items-center justify-center text-lg sm:text-2xl shadow-inner shrink-0 transition-transform group-hover:scale-105"
              style={{
                backgroundColor:
                  (subject.color || paletteColor(subject.name)) + "18",
                borderColor:
                  (subject.color || paletteColor(subject.name)) + "30",
                borderWidth: "1px",
              }}
            >
              {subject.icon || "📚"}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 sm:gap-2 flex-wrap">
                <h3
                  className="font-bold text-gray-900 dark:text-white text-sm sm:text-base tracking-tight truncate"
                  title={subject.name}
                >
                  {subject.name}
                </h3>

                {/* Order Badge */}
                <span className="text-[10px] sm:text-xs px-1.5 sm:px-2.5 py-0.5 rounded-full font-mono font-semibold bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 flex items-center gap-1">
                  <ArrowUpDown className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-slate-400" />
                  #{orderNum}
                </span>

                {/* Sub-subjects / Subject Group / Alias Badge */}
                {hasChildren ? (
                  <span className="text-[10px] sm:text-xs px-1.5 sm:px-2.5 py-0.5 rounded-full font-semibold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-100 dark:border-indigo-900/50 flex items-center gap-1">
                    <span className="w-1 h-1 sm:w-1.5 sm:h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                    {children.length}
                  </span>
                ) : aliasTarget ? (
                  <span
                    className="hidden sm:inline-flex text-xs px-2.5 py-0.5 rounded-full font-semibold bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60"
                    title={`Alias name for ${aliasTarget} (not a subject group)`}
                  >
                    Alias → {aliasTarget}
                  </span>
                ) : isGroupLabelRow ? (
                  <span
                    className="hidden sm:inline-flex text-xs px-2.5 py-0.5 rounded-full font-semibold bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/60"
                    title="Subject group label row (not a standalone subject)"
                  >
                    Subject Group
                  </span>
                ) : subjectGroup ? (
                  <span className="hidden sm:inline-flex text-xs px-2.5 py-0.5 rounded-full font-semibold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60">
                    Group: {subjectGroup}
                  </span>
                ) : (
                  <span className="hidden sm:inline-flex text-xs px-2.5 py-0.5 rounded-full font-medium bg-gray-100 dark:bg-gray-700/40 text-gray-500 dark:text-gray-400">
                    {level === 0 ? "Root Direct" : "Sub-subject"}
                  </span>
                )}

                {/* Active Status Badge */}
                {subject.isActive !== false ? (
                  <span className="hidden sm:inline-flex text-[10px] font-semibold uppercase px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-900/40">
                    Active
                  </span>
                ) : (
                  <span className="text-[9px] sm:text-[10px] font-semibold uppercase px-1.5 sm:px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-900/40">
                    Disabled
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 mt-0.5 sm:mt-1">
                <span
                  className="font-mono bg-gray-100 dark:bg-gray-700/50 px-1.5 sm:px-2 py-0.5 rounded text-gray-600 dark:text-gray-300 truncate max-w-[28vw] sm:max-w-none"
                  title={subject.slug}
                >
                  {subject.slug}
                </span>
                {subject.description && (
                  <span
                    className="truncate hidden md:inline text-gray-500 dark:text-gray-400"
                    title={subject.description}
                  >
                    {subject.description}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              onClick={() => onEdit(subject)}
              className="p-1.5 sm:p-2 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg transition border border-transparent hover:border-indigo-200 dark:hover:border-indigo-800 cursor-pointer"
              title={`Edit ${subject.name}`}
              aria-label={`Edit subject ${subject.name}`}
            >
              <Edit2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              onClick={() => onAddChild(subject)}
              className="p-1.5 sm:p-2 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-lg transition border border-transparent hover:border-emerald-200 dark:hover:border-emerald-800 cursor-pointer"
              title={`Add child to ${subject.name}`}
              aria-label={`Add child to ${subject.name}`}
            >
              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
            <button
              onClick={() => onDelete(subjectId)}
              className="p-1.5 sm:p-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-lg transition border border-transparent hover:border-red-200 dark:hover:border-red-800 cursor-pointer"
              title={`Delete ${subject.name}`}
              aria-label={`Delete subject ${subject.name}`}
            >
              <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
          </div>
        </div>

        {subject.description && (
          <div className="px-3 sm:px-5 pb-2.5 sm:pb-4 pt-0 md:hidden">
            <p className="text-[11px] sm:text-xs text-gray-600 dark:text-gray-400 bg-gray-50 dark:bg-gray-900/40 p-2 sm:p-2.5 rounded-xl border border-gray-100 dark:border-gray-800 line-clamp-2">
              {subject.description}
            </p>
          </div>
        )}
      </div>

      {isExpanded && hasChildren && (
        <div className="border-l-2 border-indigo-100 dark:border-indigo-900/40 space-y-1 my-1">
          {children.map((child) => (
            <SubjectTreeNode
              key={getSubjectId(child)}
              subject={child}
              level={level + 1}
              onEdit={onEdit}
              onDelete={onDelete}
              onAddChild={onAddChild}
              expandedNodes={expandedNodes}
              toggleExpand={toggleExpand}
              allSubjects={allSubjects}
            />
          ))}
        </div>
      )}
    </div>
  );
};

function SubjectsPanel() {
  const navigate = useNavigate();
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedNodes, setExpandedNodes] = useState(new Set());

  useEffect(() => {
    fetchSubjects();
  }, []);

  const fetchSubjects = async () => {
    try {
      setLoading(true);
      const response = await apiClient.get("/admin/subjects");
      if (response.data?.success) {
        setSubjects(response.data.data);
      }
    } catch (error) {
      logger.error("Failed to fetch subjects:", error);
      toast.error("Failed to load subjects");
    } finally {
      setLoading(false);
    }
  };

  const toggleExpand = useCallback((id) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleDelete = async (id) => {
    const confirmed = await confirmOnce({
      title: "Delete Subject",
      message:
        "Are you sure you want to delete this subject? ALL CHILD SUBJECTS WILL ALSO BE DELETED RECURSIVELY!",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await apiClient.delete(`/admin/subjects/${id}`);
      toast.success("Subject deleted successfully");
      fetchSubjects();
    } catch (error) {
      logger.error("Failed to delete subject:", error);
      toast.error("Failed to delete subject");
    }
  };

  const handleEdit = (subject) =>
    navigate(
      curriculumEditorPath("subjects", { record: getSubjectId(subject) }),
    );

  const handleAddChild = (subject) =>
    navigate(
      curriculumEditorPath("subjects", {
        parentId: subject && getSubjectId(subject),
      }),
    );

  const rootSubjects = useMemo(() => {
    return sortSubjects(subjects.filter((s) => !getSubjectParentId(s)));
  }, [subjects]);

  const { standaloneRoots, groupedRoots, aliasRoots, groupLabelRoots } =
    useMemo(() => {
      const standalone = [];
      const aliases = [];
      const groupLabels = [];
      const groupMap = new Map();
      for (const s of rootSubjects) {
        const group = getSubjectGroup(s);
        if (group) {
          if (!groupMap.has(group)) groupMap.set(group, []);
          groupMap.get(group).push(s);
        } else if (getSubjectAliasTarget(s)) {
          aliases.push(s);
        } else if (isSubjectGroupLabelRow(s)) {
          groupLabels.push(s);
        } else {
          standalone.push(s);
        }
      }
      return {
        standaloneRoots: standalone,
        groupedRoots: [...groupMap.entries()].sort((a, b) =>
          a[0].localeCompare(b[0]),
        ),
        aliasRoots: aliases,
        groupLabelRoots: groupLabels,
      };
    }, [rootSubjects]);

  if (loading) {
    return (
      <div
        className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6"
        role="status"
        aria-busy="true"
        aria-label="Loading subjects"
      >
        <div className="flex flex-row items-center justify-between gap-2 sm:gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div
              className="skeleton-enhanced h-5 sm:h-6 w-48 sm:w-60 rounded-lg"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-3 sm:h-4 w-64 sm:w-96 max-w-full rounded"
              aria-hidden="true"
            />
          </div>
          <div
            className="skeleton-enhanced h-9 sm:h-10 w-20 sm:w-32 rounded-xl shrink-0"
            aria-hidden="true"
          />
        </div>

        <div className="space-y-3">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className={`${idx === 2 ? "ml-3 sm:ml-4 border-l-2 border-indigo-100 dark:border-indigo-900/40 pl-3" : ""}`}
            >
              <div className="bg-white dark:bg-gray-800 rounded-xl sm:rounded-2xl border border-gray-200/80 dark:border-gray-700/80 p-2.5 sm:p-5 shadow-sm">
                <div className="flex items-center justify-between gap-2 sm:gap-4">
                  <div className="flex items-center gap-2 sm:gap-3.5 min-w-0 flex-1">
                    <div
                      className="skeleton-enhanced w-7 h-7 sm:w-8 sm:h-8 rounded-lg shrink-0"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced w-9 h-9 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl shrink-0"
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <div
                          className="skeleton-enhanced h-4 sm:h-5 w-36 sm:w-48 rounded"
                          aria-hidden="true"
                        />
                        <div
                          className="skeleton-enhanced h-5 w-12 rounded-full"
                          aria-hidden="true"
                        />
                        <div
                          className="skeleton-enhanced hidden sm:block h-5 w-20 rounded-full"
                          aria-hidden="true"
                        />
                        <div
                          className="skeleton-enhanced hidden sm:block h-5 w-14 rounded-md"
                          aria-hidden="true"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <div
                          className="skeleton-enhanced h-3.5 w-28 rounded"
                          aria-hidden="true"
                        />
                        <div
                          className="skeleton-enhanced hidden md:block h-3.5 w-52 rounded"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                    <div
                      className="skeleton-enhanced w-7 h-7 sm:w-8 sm:h-8 rounded-lg"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced w-7 h-7 sm:w-8 sm:h-8 rounded-lg"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced w-7 h-7 sm:w-8 sm:h-8 rounded-lg"
                      aria-hidden="true"
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto">
      <div className="flex flex-row items-center justify-between gap-2 sm:gap-4 mb-4 sm:mb-6">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm sm:text-xl font-bold text-gray-900 dark:text-white flex items-center gap-1.5 sm:gap-2 leading-tight truncate">
            <BookOpen className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-600 shrink-0" />
            <span className="truncate">Subjects Tree Hierarchy</span>
          </h2>
          <p className="text-[11px] sm:text-sm text-gray-600 dark:text-gray-400 mt-0.5 leading-tight line-clamp-2 sm:line-clamp-none">
            Root subjects and nested sub-subjects strictly ordered by Display
            Order
          </p>
        </div>
        <button
          onClick={() => handleAddChild(null)}
          className="flex items-center gap-1 sm:gap-2 px-3 sm:px-5 py-2 sm:py-2.5 bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-medium text-xs sm:text-sm rounded-xl hover:shadow-lg hover:shadow-indigo-500/25 transition-all cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="hidden sm:inline">Add Subject</span>
          <span className="sm:hidden">Add</span>
        </button>
      </div>

      <div className="space-y-4">
        {rootSubjects.length === 0 ? (
          <div className="text-center py-8 bg-white dark:bg-gray-800 rounded-2xl border border-dashed border-gray-200 dark:border-gray-700">
            <BookOpen className="w-12 h-12 mx-auto mb-4 text-gray-300" />
            <h3 className="text-lg font-bold text-gray-900 dark:text-white">
              No Subjects Found
            </h3>
            <p className="text-gray-500 dark:text-gray-400 mt-2">
              Add subjects to build your curriculum hierarchy
            </p>
          </div>
        ) : (
          <>
            {standaloneRoots.length > 0 && (
              <div className="space-y-3">
                {standaloneRoots.map((subject) => (
                  <SubjectTreeNode
                    key={getSubjectId(subject)}
                    subject={subject}
                    level={0}
                    onEdit={handleEdit}
                    onDelete={handleDelete}
                    onAddChild={handleAddChild}
                    expandedNodes={expandedNodes}
                    toggleExpand={toggleExpand}
                    allSubjects={subjects}
                  />
                ))}
              </div>
            )}

            {groupedRoots.map(([groupName, groupSubjects]) => (
              <section key={groupName} className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/60">
                    <Layers className="w-3.5 h-3.5" />
                    Subject Group: {groupName}
                  </span>
                  <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                    {groupSubjects.length}{" "}
                    {groupSubjects.length === 1 ? "subject" : "subjects"}
                  </span>
                </div>
                <div className="border-l-2 border-indigo-200 dark:border-indigo-900/60 pl-3 sm:pl-4 space-y-2">
                  {groupSubjects.map((subject) => (
                    <SubjectTreeNode
                      key={getSubjectId(subject)}
                      subject={subject}
                      level={0}
                      onEdit={handleEdit}
                      onDelete={handleDelete}
                      onAddChild={handleAddChild}
                      expandedNodes={expandedNodes}
                      toggleExpand={toggleExpand}
                      allSubjects={subjects}
                    />
                  ))}
                </div>
              </section>
            ))}

            {groupLabelRoots.length > 0 && (
              <section className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200/80 dark:border-purple-800/60">
                    <Layers className="w-3.5 h-3.5" />
                    Subject Group Labels
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    Grouping labels (not standalone subjects)
                  </span>
                </div>
                <div className="space-y-2">
                  {groupLabelRoots.map((subject) => (
                    <SubjectTreeNode
                      key={getSubjectId(subject)}
                      subject={subject}
                      level={0}
                      onEdit={handleEdit}
                      onDelete={handleDelete}
                      onAddChild={handleAddChild}
                      expandedNodes={expandedNodes}
                      toggleExpand={toggleExpand}
                      allSubjects={subjects}
                    />
                  ))}
                </div>
              </section>
            )}

            {aliasRoots.length > 0 && (
              <section className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/60">
                    <Tag className="w-3.5 h-3.5" />
                    Alias Names
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    Aliases mapped to canonical subjects (not subject groups)
                  </span>
                </div>
                <div className="space-y-2">
                  {aliasRoots.map((subject) => (
                    <SubjectTreeNode
                      key={getSubjectId(subject)}
                      subject={subject}
                      level={0}
                      onEdit={handleEdit}
                      onDelete={handleDelete}
                      onAddChild={handleAddChild}
                      expandedNodes={expandedNodes}
                      toggleExpand={toggleExpand}
                      allSubjects={subjects}
                    />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ChaptersPanel() {
  return <CurriculumBuilder initialTab="chapters" />;
}

export default function StudyMaterialsManager() {
  const [searchParams, setSearchParams] = useSearchParams();

  const tabs = [
    {
      id: "subjects",
      label: "Subjects",
      icon: BookOpen,
      Component: SubjectsPanel,
      description: "Manage root subjects",
    },
    {
      id: "chapters",
      label: "Chapters",
      icon: FileText,
      Component: ChaptersPanel,
      description: "Manage chapters within subjects and units",
    },
    {
      id: "topics",
      label: "Topics",
      icon: Tag,
      Component: TopicsManager,
      description: "Manage topics within chapters",
    },
    {
      id: "curriculum",
      label: "Curriculum Builder",
      icon: Layers,
      Component: CurriculumBuilder,
      description: "Build deeply nested topic hierarchy",
    },
    {
      id: "subject-relations",
      label: "Subject Relations",
      icon: GitBranch,
      Component: SubjectRelationsManager,
      description: "View subject-chapter-topic-test relations",
    },
  ];

  const tabParam = searchParams.get("tab");
  const activeTab = tabs.some((t) => t.id === tabParam) ? tabParam : "subjects";

  const handleTabChange = (tabId) => {
    setSearchParams({ tab: tabId }, { replace: false });
  };

  const ActiveComponent = tabs.find((t) => t.id === activeTab)?.Component;

  return (
    <div className="p-3 sm:p-4 max-w-7xl mx-auto space-y-3.5 sm:space-y-4">
      {/* Header */}
      <div>
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 mb-3.5">
          <div>
            <h1 className="text-base sm:text-lg md:text-xl font-black text-gray-900 dark:text-white tracking-tight flex items-center gap-2.5">
              <div className="p-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl shadow-xs border border-indigo-100 dark:border-indigo-900/50">
                <BookOpen className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              Study Materials & Curriculum Hub
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-0.5 max-w-2xl font-medium">
              Build your curriculum hierarchy here. Start by creating a Subject,
              then add nested Chapters and Topics.
            </p>
          </div>
        </div>

        {/* Highlighted Pill Tab Navigation */}
        <div className="bg-white/90 dark:bg-gray-900/90 backdrop-blur-md p-1 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-xs flex flex-wrap items-center gap-1.5">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => handleTabChange(tab.id)}
                aria-pressed={isActive}
                className={`flex min-h-11 min-w-0 items-center gap-2 px-2.5 sm:px-4 py-2 rounded-xl font-bold text-xs sm:text-sm transition-all duration-200 tap-feedback ${
                  isActive
                    ? "bg-gradient-to-r from-indigo-600 via-indigo-700 to-purple-600 text-white shadow-sm shadow-indigo-500/25"
                    : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800/60"
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${isActive ? "text-white scale-110" : "text-gray-400 dark:text-gray-500"}`}
                />
                <span>{tab.label}</span>
                {isActive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Active Component View */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 shadow-xs min-h-[400px] animate-page-transit overflow-hidden">
        {ActiveComponent && <ActiveComponent />}
      </div>
    </div>
  );
}
