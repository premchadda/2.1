import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect, useMemo, useCallback, memo } from "react";
import { createPortal } from "react-dom";
import { logger } from "@trstprep/shared-config";
import { useSearchParams } from "react-router-dom";
import {
  Plus,
  Edit,
  Trash2,
  X,
  Save,
  Clock,
  FileText,
  AlertCircle,
  CheckCircle,
  Link,
  AlertTriangle,
  Filter,
  Layers,
  GitBranch,
  Settings,
  Search,
  Tags,
  RefreshCw,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { apiClient, adminAPI } from "../../../shared/lib/dataService";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";
import SECTION_PRESETS, {
  buildSectionPresetPayload,
} from "../../../shared/config/sectionPresets.js";

const CATEGORY_GROUPS = (() => {
  const orderedCategories = [];
  const categoryExamsMap = {};

  SECTION_PRESETS.forEach((p) => {
    const cat = p.exam_category || "Other";
    const ex = p.exam || "Other";

    if (!categoryExamsMap[cat]) {
      categoryExamsMap[cat] = [];
      orderedCategories.push(cat);
    }

    if (!categoryExamsMap[cat].includes(ex)) {
      categoryExamsMap[cat].push(ex);
    }
  });

  return orderedCategories.map((cat) => ({
    category: cat,
    exams: categoryExamsMap[cat],
  }));
})();

const DEFAULT_SECTION_FORM = {
  name: "",
  category_id: "",
  exam_category_id: "",
  test_id: "",
  test_series_id: "",
  stage_id: "",
  description: "",
  duration: 60, // Legacy field (use time_limit instead)
  passing_marks: 0,
  marks_per_question: 2, // Marks per question for this section
  negative_marks: 0.5, // Negative marks per question
  time_limit: 900, // Time limit in seconds (15 min default)
  is_locked: false, // Can user revisit after submission
  is_active: true,
  display_order: 0,
  instructions: "", // Instructions shown before section
  difficulty: "medium", // easy | medium | hard
  shuffle_questions: false,
  shuffle_options: false,
  expected_questions: 0,
  total_marks: 0,
  exam_stage: "",
  paper: "",
  session: "",
  section_code: "",
  is_qualifying: false,
  exam_alias: "",
  parent_id: "",
  component_level: "section",
  code: "",
};

const sectionAliasMapRef = { current: {} };

async function fetchSectionAliases() {
  try {
    const res = await adminAPI.getSectionAliases();
    const rows = res.data?.data || [];
    const next = {};
    for (const row of rows) {
      next[row.alias_name.toLowerCase()] = row.canonical_name;
    }
    sectionAliasMapRef.current = next;
  } catch {
    sectionAliasMapRef.current = {};
  }
}

function resolveCanonical(alias) {
  return sectionAliasMapRef.current[(alias || "").toLowerCase()] || alias;
}

function SectionPreview({ existingSections, preset, seriesName, stageName }) {
  if (!preset) return null;

  const existingNames = new Set(
    existingSections.map((s) => (s.name || "").toLowerCase()),
  );
  const presetSections = preset.sections.map((section) => {
    const name = resolveCanonical(section.name);
    return {
      ...section,
      name,
      exam_alias: name !== section.name ? section.name : null,
    };
  });

  const willCreate = presetSections.filter(
    (s) => !existingNames.has(s.name.toLowerCase()),
  );
  const alreadyExist = presetSections.filter((s) =>
    existingNames.has(s.name.toLowerCase()),
  );

  const totalNewMarks = willCreate.reduce(
    (sum, s) => sum + (Number(s.total_marks) || 0),
    0,
  );
  const totalNewQs = willCreate.reduce(
    (sum, s) => sum + (Number(s.expected_questions) || 0),
    0,
  );
  const totalNewTime = willCreate.reduce(
    (sum, s) => sum + (Number(s.time_limit) || 0),
    0,
  );

  return (
    <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-indigo-500" />
          <h3 className="text-sm font-bold text-gray-700 dark:text-gray-300">
            Section Preview
          </h3>
          <span className="text-xs text-gray-400 dark:text-gray-500">—</span>
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
            {seriesName} / {stageName}
          </span>
        </div>
        <div className="flex items-center gap-3 text-xs">
          {willCreate.length > 0 && (
            <span className="flex items-center gap-1 px-2 py-1 bg-green-50 text-green-700 rounded-full border border-green-200">
              <Plus className="w-3 h-3" /> {willCreate.length} new
            </span>
          )}
          {alreadyExist.length > 0 && (
            <span className="flex items-center gap-1 px-2 py-1 bg-amber-50 text-amber-700 rounded-full border border-amber-200">
              <CheckCircle className="w-3 h-3" /> {alreadyExist.length} exist
            </span>
          )}
        </div>
      </div>

      {/* Summary bar */}
      <div className="px-4 py-2 bg-indigo-50/50 border-b border-indigo-100 flex flex-wrap items-center gap-4 text-xs text-indigo-700">
        <span className="font-semibold">{preset.label}</span>
        <span className="text-indigo-400">|</span>
        <span>{presetSections.length} sections total</span>
        {totalNewQs > 0 && <span>{totalNewQs} new questions</span>}
        {totalNewMarks > 0 && <span>{totalNewMarks} new marks</span>}
        {preset.timingMode === "shared" ? (
          <span>{preset.paperDurationMinutes} min shared paper clock</span>
        ) : (
          totalNewTime > 0 && (
            <span>
              {Math.round(totalNewTime / 60)} min across new section clocks
            </span>
          )
        )}
        {preset.source && (
          <a
            className="underline"
            href={preset.source}
            target="_blank"
            rel="noreferrer"
          >
            Official notice
          </a>
        )}
        {preset.syllabusReference && <span>{preset.syllabusReference}</span>}
      </div>

      {/* Sections list */}
      <div className="divide-y divide-gray-100">
        {/* Will be created */}
        {willCreate.map((section, idx) => (
          <div
            key={`new-${idx}`}
            className="px-4 py-2.5 flex items-center gap-3 hover:bg-green-50/50 transition-colors"
          >
            <span className="flex items-center justify-center w-6 h-6 rounded-full bg-green-100 text-green-700 text-xs font-bold shrink-0">
              {section.section_code || idx + 1}
            </span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className="text-sm font-medium text-gray-900 dark:text-white truncate"
                  title={section.name}
                >
                  {section.name}
                </span>
                {section.exam_alias && (
                  <span className="text-xs text-gray-400 dark:text-gray-500">
                    ({section.exam_alias})
                  </span>
                )}
                <span className="px-1.5 py-0.5 bg-green-100 text-green-700 text-[10px] font-bold rounded uppercase">
                  New
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] mt-1">
                {section.exam_stage && (
                  <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-600 rounded font-medium border border-indigo-100">
                    Stage: {section.exam_stage}
                  </span>
                )}
                {section.paper && (
                  <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-600 rounded font-medium border border-indigo-100">
                    Paper: {section.paper}
                  </span>
                )}
                {section.session && (
                  <span className="px-1.5 py-0.5 bg-indigo-50 text-indigo-600 rounded font-medium border border-indigo-100">
                    Session: {section.session}
                  </span>
                )}
                <div className="w-px h-3 bg-gray-300 mx-1"></div>
                <span className="text-gray-500 dark:text-gray-400">
                  {section.expected_questions > 0 && (
                    <span>{section.expected_questions} Qs • </span>
                  )}
                  {section.total_marks > 0 && (
                    <span>{section.total_marks} marks • </span>
                  )}
                  {section.marks_per_question > 0 && (
                    <span>{section.marks_per_question} marks/Q • </span>
                  )}
                  {section.negative_marks > 0 && (
                    <span className="text-red-500">
                      -{section.negative_marks} neg •{" "}
                    </span>
                  )}
                  {preset.timingMode !== "shared" && section.time_limit > 0 && (
                    <span>{Math.round(section.time_limit / 60)} min</span>
                  )}
                </span>
                {section.is_qualifying && (
                  <span className="ml-1 px-1.5 py-0.5 bg-amber-100 text-amber-700 font-semibold rounded">
                    Qualifying
                  </span>
                )}
              </div>
            </div>
            <CheckCircle className="w-4 h-4 text-green-400 shrink-0" />
          </div>
        ))}

        {/* Already exist */}
        {alreadyExist.map((section, idx) => {
          const existing = existingSections.find(
            (s) => (s.name || "").toLowerCase() === section.name.toLowerCase(),
          );
          return (
            <div
              key={`exist-${idx}`}
              className="px-4 py-2.5 flex items-center gap-3 bg-gray-50 dark:bg-gray-900/50 opacity-70"
            >
              <span className="flex items-center justify-center w-6 h-6 rounded-full bg-gray-200 text-gray-500 dark:text-gray-400 text-xs font-bold shrink-0">
                {section.section_code || idx + 1}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="text-sm font-medium text-gray-600 dark:text-gray-400 truncate line-through decoration-gray-300"
                    title={section.name}
                  >
                    {section.name}
                  </span>
                  <span className="px-1.5 py-0.5 bg-amber-100 text-amber-700 text-[10px] font-bold rounded uppercase">
                    Exists
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs text-gray-400 dark:text-gray-500 mt-0.5">
                  {existing && (
                    <>
                      <span>
                        DB: {existing.expected_questions || 0} Qs /{" "}
                        {existing.total_marks || 0} marks
                      </span>
                      <span>
                        Preset: {section.expected_questions} Qs /{" "}
                        {section.total_marks} marks
                      </span>
                    </>
                  )}
                  {!existing && <span>Will be skipped</span>}
                </div>
              </div>
              <AlertTriangle
                className="w-4 h-4 text-amber-400 shrink-0"
                title="Already exists — will be skipped"
              />
            </div>
          );
        })}
      </div>

      {/* Footer */}
      {willCreate.length === 0 && alreadyExist.length > 0 && (
        <div className="px-4 py-3 bg-amber-50 border-t border-amber-200 text-center">
          <p className="text-sm text-amber-700 font-medium">
            All sections from this scheme already exist for this scope.
          </p>
          <p className="text-xs text-amber-500 mt-0.5">
            Applying the scheme will have no effect.
          </p>
        </div>
      )}
      {willCreate.length > 0 && (
        <div className="px-4 py-3 bg-green-50 border-t border-green-200 text-center">
          <p className="text-sm text-green-700 font-medium">
            Click <strong>Apply to Scope</strong> to create {willCreate.length}{" "}
            section{willCreate.length > 1 ? "s" : ""}
          </p>
          <p className="text-xs text-green-500 mt-0.5">
            {alreadyExist.length > 0
              ? `${alreadyExist.length} existing section${alreadyExist.length > 1 ? "s" : ""} will be skipped.`
              : "All sections will be created fresh."}
          </p>
        </div>
      )}
    </div>
  );
}

function SectionEditorOverlay({ children, className }) {
  return createPortal(
    <div className={className}>{children}</div>,
    document.body,
  );
}

function SectionsManager({ testId: propTestId } = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get("tab");
  const initialTab = ["all sections", "linking", "presets"].includes(urlTab)
    ? urlTab
    : "all sections";
  const [activeTab, setActiveTab] = useState(initialTab);
  const [sections, setSections] = useState([]);
  const [templateSections, setTemplateSections] = useState([]);
  const [categories, setCategories] = useState([]);
  const [tests, setTests] = useState([]);
  const [seriesList, setSeriesList] = useState([]);
  const [stages, setStages] = useState([]);
  const [linkingSeriesId, setLinkingSeriesId] = useState(
    searchParams.get("series") || "",
  );
  const [linkingStageId, setLinkingStageId] = useState(
    searchParams.get("stage") || "",
  );
  const [linkingExamCategoryId, setLinkingExamCategoryId] = useState(
    searchParams.get("examCat") || "",
  );
  const [linkingExamId, setLinkingExamId] = useState(
    searchParams.get("exam") || "",
  );
  const [examCategories, setExamCategories] = useState([]);
  const [exams, setExams] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState(DEFAULT_SECTION_FORM);
  const [errors, setErrors] = useState({});
  const [searchQuery, setSearchQuery] = useState("");
  const [testId, _setTestId] = useState(propTestId || "");
  const [selectedPresetId, setSelectedPresetId] = useState(
    SECTION_PRESETS[0].id,
  );
  const [selectedPresetCategory, setSelectedPresetCategory] = useState("SSC");
  const [selectedPresetExam, setSelectedPresetExam] = useState("CGL");
  const [deletingId, setDeletingId] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [formTab, setFormTab] = useState("basic");
  const [linkSectionPickerOpen, setLinkSectionPickerOpen] = useState(false);
  const [activePopover, setActivePopover] = useState(null); // { id: section.id, type: 'aliases'|'exams' }
  const [showAliasesModal, setShowAliasesModal] = useState(false);
  const [aliasesList, setAliasesList] = useState([]);
  const [aliasesLoading, setAliasesLoading] = useState(false);
  const [aliasSaving, setAliasSaving] = useState(false);
  const [aliasForm, setAliasForm] = useState({
    canonical_name: "",
    alias_name: "",
  });
  const [editingAliasId, setEditingAliasId] = useState(null);
  const [deduping, setDeduping] = useState(false);

  useEffect(() => {
    const handleGlobalClick = () => setActivePopover(null);
    window.addEventListener("click", handleGlobalClick);
    return () => window.removeEventListener("click", handleGlobalClick);
  }, []);

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      setErrors({});

      await fetchSectionAliases();

      // Build the right sections query based on tab + filters.
      const sectionParams = {};
      if (testId) sectionParams.testId = testId;
      if (activeTab === "all sections") sectionParams.scope = "templates";
      else if (activeTab === "linking") {
        sectionParams.scope = "linking";
        if (linkingSeriesId) sectionParams.testSeriesId = linkingSeriesId;
        if (linkingStageId) sectionParams.stageId = linkingStageId;
      }

      // Batch metadata + sections (+ templates for Linking picker)
      const [batchRes, sectionsRes, templatesRes] = await Promise.allSettled([
        apiClient.get("/admin/sections/batch"),
        adminAPI.getSections(sectionParams),
        activeTab === "linking"
          ? adminAPI.getSections({ scope: "templates" })
          : Promise.resolve(null),
      ]);

      if (batchRes.status === "fulfilled" && batchRes.value.data?.data) {
        const d = batchRes.value.data.data;
        setCategories(d.categories || []);
        setTests(d.tests || []);
        setSeriesList(d.series || []);
        setStages(d.stages || []);
        setExamCategories(d.examCategories || []);
        setExams(d.exams || []);
      }

      if (sectionsRes.status === "fulfilled" && sectionsRes.value.data?.data) {
        const list = sectionsRes.value.data.data;
        setSections(list);
        if (activeTab === "all sections") {
          setTemplateSections(list);
        }
      } else {
        setErrors((prev) => ({ ...prev, sections: "Failed to load sections" }));
      }

      if (
        templatesRes.status === "fulfilled" &&
        templatesRes.value?.data?.data
      ) {
        setTemplateSections(templatesRes.value.data.data);
      }
    } catch (error) {
      logger.error("Fetch error:", error);
      toast.error("Failed to load data");
    } finally {
      setLoading(false);
    }
  }, [testId, activeTab, linkingSeriesId, linkingStageId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Keep URL in sync so the tab + linking scope is shareable
  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    if (activeTab === "all sections") {
      next.delete("tab");
    } else {
      next.set("tab", activeTab);
    }

    if (activeTab === "linking") {
      if (linkingExamCategoryId) next.set("examCat", linkingExamCategoryId);
      else next.delete("examCat");
      if (linkingExamId) next.set("exam", linkingExamId);
      else next.delete("exam");
      if (linkingSeriesId) next.set("series", linkingSeriesId);
      else next.delete("series");
      if (linkingStageId) next.set("stage", linkingStageId);
      else next.delete("stage");
    } else {
      next.delete("examCat");
      next.delete("exam");
      next.delete("series");
      next.delete("stage");
    }
    setSearchParams(next, { replace: true });
  }, [
    activeTab,
    linkingExamCategoryId,
    linkingExamId,
    linkingSeriesId,
    linkingStageId,
    searchParams,
    setSearchParams,
  ]);

  useEffect(() => {
    if (!linkSectionPickerOpen) return;
    const handler = (e) => {
      if (!e.target.closest("[data-section-picker]")) {
        setLinkSectionPickerOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [linkSectionPickerOpen]);

  const switchTab = (tabId) => {
    setActiveTab(tabId);
    setSelectedIds([]);
    setSearchQuery("");
    setActivePopover(null);
    setLinkSectionPickerOpen(false);
    if (tabId !== "linking") {
      setLinkingExamCategoryId("");
      setLinkingExamId("");
      setLinkingSeriesId("");
      setLinkingStageId("");
    }
    setShowForm(false);
  };

  const normalizeSection = (section) => ({
    ...section,
    name: section.name || section.title || "",
    category_id: section.category_id ?? section.categoryId ?? null,
    exam_category_id:
      section.exam_category_id ?? section.examCategoryId ?? null,
    test_id: section.test_id ?? section.testId ?? null,
    test_series_id: section.test_series_id ?? section.testSeriesId ?? null,
    stage_id: section.stage_id ?? section.stageId ?? null,
    description: section.description || "",
    duration: section.duration ?? 60,
    passing_marks: section.passing_marks ?? section.passingMarks ?? 0,
    marks_per_question:
      section.marks_per_question ?? section.marksPerQuestion ?? 2,
    negative_marks: section.negative_marks ?? section.negativeMarks ?? 0.5,
    time_limit: section.time_limit ?? section.timeLimit ?? 900,
    is_locked: section.is_locked ?? section.isLocked ?? false,
    is_active: section.is_active ?? section.isActive ?? true,
    display_order: section.display_order ?? section.displayOrder ?? 0,
    question_count: section.question_count ?? 0,
    instructions: section.instructions || "",
    difficulty: section.difficulty || "medium",
    shuffle_questions:
      section.shuffle_questions ?? section.shuffleQuestions ?? false,
    shuffle_options: section.shuffle_options ?? section.shuffleOptions ?? false,
    expected_questions:
      section.expected_questions ?? section.expectedQuestions ?? 0,
    total_marks: section.total_marks ?? section.totalMarks ?? 0,
    exam_stage: section.exam_stage ?? section.examStage ?? "",
    paper: section.paper || "",
    session: section.session || "",
    section_code: section.section_code ?? section.sectionCode ?? "",
    is_qualifying: section.is_qualifying ?? section.isQualifying ?? false,
    exam_alias: section.exam_alias ?? section.examAlias ?? "",
  });

  // Validation
  const validateSection = useCallback(
    (data, excludeId = null) => {
      const validationErrors = {};

      // Required name
      if (!data.name?.trim()) {
        validationErrors.name = "Section name is required";
      } else {
        // Duplicate check scoped to same series/stage/test (not global)
        const duplicate = sections.find((s) => {
          if (
            String(s.name || "").toLowerCase() !==
            data.name.trim().toLowerCase()
          )
            return false;
          if (String(s.id) === String(excludeId)) return false;
          const sameSeries =
            String(s.test_series_id || "") ===
            String(data.test_series_id || "");
          const sameStage =
            String(s.stage_id || "") === String(data.stage_id || "");
          const sameTest =
            String(s.test_id || "") === String(data.test_id || "");
          // If either side has series/stage context, require matching context; otherwise fall back to testId check
          if (
            data.test_series_id ||
            data.stage_id ||
            s.test_series_id ||
            s.stage_id
          ) {
            return sameSeries && sameStage && sameTest;
          }
          if (testId) return String(s.test_id) === String(testId);
          return true;
        });
        if (duplicate) {
          validationErrors.name =
            "A section with this name already exists in this scope";
        }
      }

      // Duration validation (in seconds now)
      const timeLimit = parseInt(data.time_limit) || 0;
      if (timeLimit < 60) {
        validationErrors.time_limit = "Time limit must be at least 60 seconds";
      }

      // Marks validation
      const marksPerQ = parseFloat(data.marks_per_question) || 0;
      if (marksPerQ <= 0) {
        const isNonQuestionActivity =
          parseInt(data.expected_questions) === 0 &&
          parseFloat(data.total_marks) === 0;
        if (!isNonQuestionActivity)
          validationErrors.marks_per_question =
            "Marks per question must be greater than 0";
      }

      // Negative marks validation (should be <= marks per question)
      const negMarks = parseFloat(data.negative_marks) || 0;
      if (negMarks < 0) {
        validationErrors.negative_marks = "Negative marks cannot be negative";
      }
      if (negMarks > marksPerQ) {
        validationErrors.negative_marks =
          "Negative marks cannot exceed marks per question";
      }

      return validationErrors;
    },
    [sections, testId],
  );

  // Build normalized token set for an exam category (handles numeric DB id vs slug/categoryId/label)
  const getExamCategoryMatchTokens = useCallback(
    (selectedVal) => {
      if (!selectedVal) return null;
      const needle = String(selectedVal).trim().toLowerCase();
      const tokens = new Set([needle]);
      const match = examCategories.find((c) =>
        [c.id, c._id, c.categoryId, c.category_id, c.slug, c.name, c.label]
          .filter((v) => v !== undefined && v !== null && v !== "")
          .some((v) => String(v).trim().toLowerCase() === needle),
      );
      if (match) {
        [
          match.id,
          match._id,
          match.categoryId,
          match.category_id,
          match.slug,
          match.name,
          match.label,
        ]
          .filter((v) => v !== undefined && v !== null && v !== "")
          .forEach((v) => tokens.add(String(v).trim().toLowerCase()));
      }
      return tokens;
    },
    [examCategories],
  );

  const seriesMatchesExamCategory = useCallback(
    (series, selectedCategoryVal) => {
      const tokens = getExamCategoryMatchTokens(selectedCategoryVal);
      if (!tokens) return true;
      const directMatches = [
        series.examCategoryId,
        series.exam_category_id,
        series.category,
        series.categoryId,
        series.category_id,
        series.subcategory,
      ]
        .filter((v) => v !== undefined && v !== null && v !== "")
        .some((v) => tokens.has(String(v).trim().toLowerCase()));
      if (directMatches) return true;

      // Also match via test_categories.examCategoryId when series.category references a test category
      const seriesCatIds = [
        series.categoryId,
        series.category_id,
        series.category,
      ]
        .filter((v) => v !== undefined && v !== null && v !== "")
        .map((v) => String(v).trim().toLowerCase());
      if (seriesCatIds.length === 0) return false;

      return categories.some((tc) => {
        const tcMatchesSeries = [tc.id, tc._id, tc.slug, tc.name]
          .filter((v) => v !== undefined && v !== null && v !== "")
          .some((v) => seriesCatIds.includes(String(v).trim().toLowerCase()));
        if (!tcMatchesSeries) return false;
        const tcExamCat = tc.examCategoryId ?? tc.exam_category_id ?? "";
        return (
          tcExamCat !== "" && tokens.has(String(tcExamCat).trim().toLowerCase())
        );
      });
    },
    [getExamCategoryMatchTokens, categories],
  );

  // Filter stages based on selected series
  const linkedStages = useMemo(() => {
    if (!linkingSeriesId) return stages;
    const selectedSeries = seriesList.find(
      (s) => String(s.id || s._id || s.public_id) === String(linkingSeriesId),
    );
    if (!selectedSeries) return stages;
    const stageIds = selectedSeries.stages || selectedSeries.stage_ids || [];
    if (!Array.isArray(stageIds) || stageIds.length === 0) return stages;
    return stages.filter((s) =>
      stageIds.some((id) => String(id) === String(s.id || s._id)),
    );
  }, [linkingSeriesId, seriesList, stages]);

  // Filter exams by exam category (supports numeric ID or slug/categoryId match)
  const linkedExams = useMemo(() => {
    const tokens = getExamCategoryMatchTokens(linkingExamCategoryId);
    if (!tokens) return exams;
    return exams.filter((e) =>
      [
        e.categoryId,
        e.category_id,
        e.examCategoryId,
        e.exam_category_id,
        e.category,
      ]
        .filter((v) => v !== undefined && v !== null && v !== "")
        .some((v) => tokens.has(String(v).trim().toLowerCase())),
    );
  }, [exams, linkingExamCategoryId, getExamCategoryMatchTokens]);

  // Filter series by exam category + exam
  const linkedSeriesList = useMemo(() => {
    let list = seriesList;
    if (linkingExamCategoryId) {
      list = list.filter((s) =>
        seriesMatchesExamCategory(s, linkingExamCategoryId),
      );
    }
    if (linkingExamId) {
      const needle = String(linkingExamId).trim().toLowerCase();
      const examObj = exams.find((e) =>
        [e.id, e._id, e.examId, e.public_id, e.slug]
          .filter((v) => v !== undefined && v !== null && v !== "")
          .some((v) => String(v).trim().toLowerCase() === needle),
      );
      const examTokens = new Set(
        [
          needle,
          examObj?.id,
          examObj?._id,
          examObj?.examId,
          examObj?.public_id,
          examObj?.slug,
          examObj?.name,
          examObj?.title,
        ]
          .filter((v) => v !== undefined && v !== null && v !== "")
          .map((v) => String(v).trim().toLowerCase()),
      );
      list = list.filter((s) =>
        [s.examId, s.exam_id, s.subcategory, s.exam]
          .filter((v) => v !== undefined && v !== null && v !== "")
          .some((v) => examTokens.has(String(v).trim().toLowerCase())),
      );
    }
    return list;
  }, [
    seriesList,
    linkingExamCategoryId,
    linkingExamId,
    exams,
    seriesMatchesExamCategory,
  ]);

  // Filter stages for form modal based on formData.test_series_id
  const formStagesList = useMemo(() => {
    if (!formData.test_series_id) return stages;
    const selectedSeries = seriesList.find(
      (s) =>
        String(s.id || s._id || s.public_id) ===
        String(formData.test_series_id),
    );
    if (!selectedSeries) return stages;
    const stageIds = selectedSeries.stages || selectedSeries.stage_ids || [];
    if (!Array.isArray(stageIds) || stageIds.length === 0) return stages;
    return stages.filter((s) =>
      stageIds.some((id) => String(id) === String(s.id || s._id)),
    );
  }, [formData.test_series_id, seriesList, stages]);

  // Filter test categories for form modal by form's exam_category_id
  const formCategoriesList = useMemo(() => {
    const tokens = getExamCategoryMatchTokens(formData.exam_category_id);
    if (!tokens) return categories;
    const matched = categories.filter((c) => {
      const ecId = c.examCategoryId ?? c.exam_category_id ?? "";
      return ecId !== "" && tokens.has(String(ecId).trim().toLowerCase());
    });
    return matched.length > 0 ? matched : categories;
  }, [categories, formData.exam_category_id, getExamCategoryMatchTokens]);

  // Filter series for form modal by form's exam_category_id
  const formSeriesList = useMemo(() => {
    if (!formData.exam_category_id) return seriesList;
    return seriesList.filter((s) =>
      seriesMatchesExamCategory(s, formData.exam_category_id),
    );
  }, [seriesList, formData.exam_category_id, seriesMatchesExamCategory]);

  // Filter specific tests for form modal when a test_series_id is chosen
  const formTestsList = useMemo(() => {
    if (!formData.test_series_id) return tests;
    const matched = tests.filter(
      (t) =>
        String(t.test_series_id ?? t.seriesId ?? t.series_id ?? "") ===
        String(formData.test_series_id),
    );
    return matched.length > 0 ? matched : tests;
  }, [tests, formData.test_series_id]);

  const filteredSections = useMemo(() => {
    let normalized = sections.map(normalizeSection);

    // Filter by testId if provided
    if (testId) {
      normalized = normalized.filter(
        (s) => String(s.test_id) === String(testId),
      );
    }

    if (!searchQuery.trim()) return normalized;

    const query = searchQuery.toLowerCase();
    return normalized.filter(
      (s) =>
        s.name?.toLowerCase().includes(query) ||
        s.description?.toLowerCase().includes(query),
    );
  }, [sections, searchQuery, testId]);

  const _getCategoryName = (categoryId) => {
    if (!categoryId) return "No category";
    const cat = categories.find(
      (c) => c.id === categoryId || c.categoryId === categoryId,
    );
    return cat?.name || cat?.label || "Unknown";
  };

  const getTestName = (testIdVal) => {
    if (!testIdVal) return "No test";
    const test = tests.find((t) => t.id === testIdVal || t._id === testIdVal);
    return test?.title || test?.name || "Unknown Test";
  };

  const getSeriesName = (seriesIdVal) => {
    if (!seriesIdVal) return null;
    const s = seriesList.find(
      (item) =>
        String(item.id || item._id || item.public_id) === String(seriesIdVal),
    );
    return s?.title || s?.name || "Series";
  };

  const getStageName = (stageIdVal) => {
    if (!stageIdVal) return null;
    const s = stages.find(
      (item) => String(item.id || item._id) === String(stageIdVal),
    );
    return s?.name || s?.title || "Stage";
  };

  const _getExamCategoryName = (catIdVal) => {
    if (!catIdVal) return null;
    const c = examCategories.find(
      (item) =>
        String(item.id || item.categoryId || item.slug) === String(catIdVal),
    );
    return c?.name || c?.label || "Category";
  };

  const _getExamName = (examIdVal) => {
    if (!examIdVal) return null;
    const e = exams.find(
      (item) =>
        String(item.id || item._id || item.public_id) === String(examIdVal),
    );
    return e?.name || e?.title || "Exam";
  };

  const getSeriesNumericId = (seriesIdVal) => {
    if (!seriesIdVal) return null;
    const s = seriesList.find(
      (item) =>
        String(item.id || item._id || item.public_id) === String(seriesIdVal),
    );
    return s?.id || s?._id || null;
  };

  const getStageNumericId = (stageIdVal) => {
    if (!stageIdVal) return null;
    const s = stages.find(
      (item) => String(item.id || item._id) === String(stageIdVal),
    );
    return s?.id || s?._id || null;
  };

  const openCreateForm = () => {
    // Auto-assign display order
    const maxOrder =
      sections.length > 0
        ? Math.max(...sections.map((s) => s.display_order || 0))
        : 0;

    // On the Linking tab, prefill with the active series/stage so admins don't have to.
    const prefill = { ...DEFAULT_SECTION_FORM, display_order: maxOrder + 1 };
    if (activeTab === "linking") {
      if (linkingSeriesId) prefill.test_series_id = linkingSeriesId;
      if (linkingStageId) prefill.stage_id = linkingStageId;
    }
    if (testId) prefill.test_id = testId;

    setFormData(prefill);
    setEditingId(null);
    setErrors({});
    setFormTab("basic");
    setShowForm(true);
  };

  const openEditForm = (section) => {
    const norm = normalizeSection(section);
    setFormData({
      name: norm.name,
      category_id:
        norm.category_id != null && norm.category_id !== ""
          ? String(norm.category_id)
          : "",
      exam_category_id:
        norm.exam_category_id != null && norm.exam_category_id !== ""
          ? String(norm.exam_category_id)
          : "",
      test_id:
        norm.test_id != null && norm.test_id !== "" ? String(norm.test_id) : "",
      test_series_id:
        norm.test_series_id != null && norm.test_series_id !== ""
          ? String(norm.test_series_id)
          : "",
      stage_id:
        norm.stage_id != null && norm.stage_id !== ""
          ? String(norm.stage_id)
          : "",
      description: norm.description,
      duration: norm.duration,
      passing_marks: norm.passing_marks,
      marks_per_question: norm.marks_per_question,
      negative_marks: norm.negative_marks,
      time_limit: norm.time_limit,
      is_locked: norm.is_locked,
      is_active: norm.is_active,
      display_order: norm.display_order,
      instructions: norm.instructions || "",
      difficulty: norm.difficulty || "medium",
      shuffle_questions: norm.shuffle_questions,
      shuffle_options: norm.shuffle_options,
      expected_questions: norm.expected_questions,
      total_marks: norm.total_marks,
      exam_stage: norm.exam_stage,
      paper: norm.paper,
      session: norm.session,
      section_code: norm.section_code,
      is_qualifying: norm.is_qualifying,
      exam_alias: norm.exam_alias || "",
      parent_id:
        norm.parent_id != null && norm.parent_id !== ""
          ? String(norm.parent_id)
          : "",
      component_level: norm.component_level || "section",
      code: norm.code || "",
    });
    setEditingId(norm.id);
    setErrors({});
    setFormTab("basic");
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setFormData(DEFAULT_SECTION_FORM);
    setErrors({});
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;

    // Validate before submit
    const validationErrors = validateSection(formData, editingId);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      toast.error("Please fix validation errors");
      return;
    }

    try {
      setSaving(true);

      const passMarks = parseFloat(formData.passing_marks);
      const marksPerQ = parseFloat(formData.marks_per_question);
      const negMarks = parseFloat(formData.negative_marks);
      const timeLimit = parseInt(formData.time_limit, 10);
      const displayOrder = parseInt(formData.display_order, 10);
      const expQ = parseInt(formData.expected_questions, 10);
      const totMarks = parseFloat(formData.total_marks);

      const payload = {
        name: formData.name.trim(),
        category_id: formData.category_id || null,
        exam_category_id: formData.exam_category_id || null,
        test_id: formData.test_id || null,
        test_series_id: formData.test_series_id || null,
        stage_id: formData.stage_id || null,
        description: formData.description || "",
        passing_marks: Number.isFinite(passMarks) ? passMarks : 0,
        marks_per_question: Number.isFinite(marksPerQ) ? marksPerQ : 2,
        negative_marks: Number.isFinite(negMarks) ? negMarks : 0,
        time_limit: Number.isFinite(timeLimit) ? timeLimit : 900,
        duration: Math.max(
          1,
          Math.round((Number.isFinite(timeLimit) ? timeLimit : 900) / 60),
        ),
        is_locked: Boolean(formData.is_locked),
        is_active: formData.is_active,
        display_order: Number.isFinite(displayOrder)
          ? displayOrder
          : sections.length + 1,
        instructions: formData.instructions || "",
        difficulty: formData.difficulty || "medium",
        shuffle_questions: Boolean(formData.shuffle_questions),
        shuffle_options: Boolean(formData.shuffle_options),
        expected_questions: Number.isFinite(expQ) ? expQ : 0,
        total_marks: Number.isFinite(totMarks) ? totMarks : 0,
        exam_stage: formData.exam_stage || null,
        paper: formData.paper || null,
        session: formData.session || null,
        section_code: formData.section_code || null,
        is_qualifying: Boolean(formData.is_qualifying),
        exam_alias: formData.exam_alias || null,
        parent_id: formData.parent_id ? Number(formData.parent_id) : null,
        component_level: formData.component_level || "section",
        code: formData.code || null,
      };

      if (editingId) {
        await apiClient.put(`/admin/sections/${editingId}`, payload);
        toast.success("Section updated");
      } else {
        await apiClient.post("/admin/sections", payload);
        toast.success("Section created");
      }

      closeForm();
      await fetchData();
    } catch (error) {
      logger.error("Save error:", error);
      toast.error(error.response?.data?.message || "Failed to save section");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (sectionId) => {
    const confirmed = await confirmOnce({
      title: "Delete Section",
      message: "Are you sure you want to delete this section?",
      confirmText: "Delete",
      confirmStyle: "danger",
    });
    if (!confirmed) return;

    try {
      setDeletingId(sectionId);
      const res = await apiClient.delete(`/admin/sections/${sectionId}`);
      const deletedQs = res.data?.data?.deletedQuestions || 0;
      if (deletedQs > 0) {
        toast.success(
          `Section deleted. ${deletedQs} linked question${deletedQs > 1 ? "s" : ""} were unlinked.`,
        );
      } else {
        toast.success("Section deleted");
      }
      await fetchData();
    } catch (error) {
      logger.error("Delete error:", error);
      toast.error(error.response?.data?.message || "Failed to delete");
    } finally {
      setDeletingId(null);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    const confirmed = await confirmOnce({
      title: "Delete Selected Sections",
      message: `Delete ${selectedIds.length} selected sections?`,
      confirmText: "Delete All",
      confirmStyle: "danger",
    });
    if (!confirmed) return;
    try {
      await Promise.all(
        selectedIds.map((id) => apiClient.delete(`/admin/sections/${id}`)),
      );
      setSections((prev) => prev.filter((s) => !selectedIds.includes(s.id)));
      setSelectedIds([]);
      toast.success(`${selectedIds.length} sections deleted`);
    } catch (error) {
      logger.error("Bulk delete failed:", error);
      toast.error("Failed to delete some sections");
      fetchData();
    }
  };

  const handleLinkSection = async (templateSection) => {
    if (!linkingSeriesId || !linkingStageId) {
      toast.error("Select a test series and stage first");
      return;
    }

    const canonicalName = resolveCanonical(templateSection.name);
    const examAlias =
      canonicalName !== templateSection.name ? templateSection.name : null;

    const existingLinked = sections.find(
      (s) =>
        String(s.name).toLowerCase() === canonicalName.toLowerCase() &&
        String(s.test_series_id || "") === String(linkingSeriesId) &&
        String(s.stage_id || "") === String(linkingStageId),
    );
    if (existingLinked) {
      toast.error(`"${canonicalName}" is already linked to this scope`);
      return;
    }

    try {
      setSaving(true);
      const maxOrder = sections
        .filter(
          (s) =>
            String(s.test_series_id || "") === String(linkingSeriesId) &&
            String(s.stage_id || "") === String(linkingStageId),
        )
        .reduce((max, s) => Math.max(max, Number(s.display_order) || 0), 0);

      await apiClient.post("/admin/sections", {
        name: canonicalName,
        exam_alias: examAlias,
        test_series_id: linkingSeriesId,
        stage_id: linkingStageId,
        test_id: templateSection.test_id || null,
        category_id: templateSection.category_id || null,
        description: templateSection.description || "",
        duration: templateSection.duration || 60,
        passing_marks: templateSection.passing_marks ?? 0,
        marks_per_question: templateSection.marks_per_question ?? 2,
        negative_marks: templateSection.negative_marks ?? 0.5,
        time_limit: templateSection.time_limit ?? 900,
        is_locked: templateSection.is_locked ?? false,
        is_active: true,
        display_order: maxOrder + 1,
        instructions: templateSection.instructions || "",
        difficulty: templateSection.difficulty || "medium",
        shuffle_questions: templateSection.shuffle_questions || false,
        shuffle_options: templateSection.shuffle_options || false,
        expected_questions: templateSection.expected_questions || 0,
        total_marks: templateSection.total_marks || 0,
        exam_stage: templateSection.exam_stage || null,
        paper: templateSection.paper || null,
        session: templateSection.session || null,
        section_code: templateSection.section_code || null,
        is_qualifying: templateSection.is_qualifying || false,
      });

      toast.success(`Linked "${canonicalName}" to scope`);
      setLinkSectionPickerOpen(false);
      await fetchData();
    } catch (error) {
      logger.error("Link error:", error);
      toast.error(error.response?.data?.message || "Failed to link section");
    } finally {
      setSaving(false);
    }
  };

  const applyPreset = async () => {
    // Resolve scope: linking tab uses series+stage; otherwise requires a test.
    const scope = {};
    if (activeTab === "linking") {
      if (!linkingSeriesId || !linkingStageId) {
        toast.error(
          "Select both a test series and a stage before applying a scheme",
        );
        return;
      }
      scope.testSeriesId = linkingSeriesId;
      scope.stageId = linkingStageId;
    } else if (testId) {
      scope.testId = testId;
    } else {
      toast.error(
        "Select a test, or switch to the Linking tab and pick series + stage",
      );
      return;
    }

    const preset = SECTION_PRESETS.find((item) => item.id === selectedPresetId);
    if (!preset) return;

    try {
      setSaving(true);
      const baseOrder = sections
        .filter((s) =>
          scope.testId
            ? String(s.test_id || "") === String(scope.testId)
            : String(s.test_series_id || "") === String(scope.testSeriesId) &&
              String(s.stage_id || "") === String(scope.stageId),
        )
        .reduce((max, s) => Math.max(max, Number(s.display_order) || 0), 0);

      const sectionsPayload = buildSectionPresetPayload(preset, baseOrder);

      const response = await adminAPI.applySectionPreset({
        testId: scope.testId || undefined,
        testSeriesId: scope.testSeriesId || undefined,
        stageId: scope.stageId || undefined,
        examCategoryId: linkingExamCategoryId || undefined,
        sections: sectionsPayload,
      });

      const resData = response.data?.data || {};
      const createdCount = (resData.created || []).length;
      const skippedCount = (resData.skipped || []).length;
      if (createdCount === 0 && skippedCount > 0) {
        toast(
          "All sections from this scheme already exist for the selected scope",
        );
      } else {
        toast.success(
          `Applied scheme: ${createdCount} created${skippedCount > 0 ? `, ${skippedCount} skipped` : ""}`,
        );
      }
      await fetchData();
    } catch (error) {
      logger.error("Preset error:", error);
      toast.error(error.response?.data?.message || "Failed to apply scheme");
    } finally {
      setSaving(false);
    }
  };

  const handleDedupSections = async () => {
    const confirmed = await confirmOnce({
      title: "Deduplicate Sections",
      message:
        "Merge duplicate sections within the same scope/name and remap references safely?",
      confirmText: "Deduplicate",
      confirmStyle: "danger",
    });
    if (!confirmed) return;

    try {
      setDeduping(true);
      const res = await adminAPI.dedupSections();
      const deletedCount = res.data?.data?.deleted ?? 0;
      toast.success(
        deletedCount > 0
          ? `Removed ${deletedCount} duplicate section${deletedCount === 1 ? "" : "s"}.`
          : "No duplicate sections found.",
      );
      await fetchData();
    } catch (error) {
      logger.error("Dedup sections error:", error);
      toast.error(
        error.response?.data?.message || "Failed to deduplicate sections",
      );
    } finally {
      setDeduping(false);
    }
  };

  const loadAliasesModal = async () => {
    setShowAliasesModal(true);
    try {
      setAliasesLoading(true);
      const res = await adminAPI.getSectionAliases();
      setAliasesList(res.data?.data || []);
    } catch (error) {
      logger.error("Failed to fetch section aliases:", error);
      toast.error("Failed to load section aliases");
    } finally {
      setAliasesLoading(false);
    }
  };

  const handleSaveAlias = async (e) => {
    e.preventDefault();
    if (aliasSaving) return;
    const canonical = aliasForm.canonical_name.trim();
    const aliasName = aliasForm.alias_name.trim();
    if (!canonical || !aliasName) {
      toast.error("Both canonical name and alias name are required");
      return;
    }
    try {
      setAliasSaving(true);
      if (editingAliasId) {
        await adminAPI.updateSectionAlias(editingAliasId, {
          canonical_name: canonical,
          alias_name: aliasName,
        });
        toast.success("Alias updated");
      } else {
        await adminAPI.createSectionAlias({
          canonical_name: canonical,
          alias_name: aliasName,
        });
        toast.success("Alias created");
      }
      setAliasForm({ canonical_name: "", alias_name: "" });
      setEditingAliasId(null);
      const res = await adminAPI.getSectionAliases();
      setAliasesList(res.data?.data || []);
      await fetchSectionAliases();
      await fetchData();
    } catch (error) {
      logger.error("Failed to save alias:", error);
      toast.error(error.response?.data?.message || "Failed to save alias");
    } finally {
      setAliasSaving(false);
    }
  };

  const handleDeleteAlias = async (aliasId) => {
    const confirmed = await confirmOnce({
      title: "Delete Section Alias",
      message: "Remove this section alias mapping?",
      confirmText: "Delete",
      confirmStyle: "danger",
    });
    if (!confirmed) return;
    try {
      await adminAPI.deleteSectionAlias(aliasId);
      toast.success("Alias deleted");
      setAliasesList((prev) => prev.filter((a) => a.id !== aliasId));
      await fetchSectionAliases();
      await fetchData();
    } catch (error) {
      logger.error("Failed to delete alias:", error);
      toast.error(error.response?.data?.message || "Failed to delete alias");
    }
  };

  // Stats
  const stats = useMemo(() => {
    const scopedSections = testId
      ? sections.filter(
          (s) => String(s.test_id ?? s.testId ?? "") === String(testId),
        )
      : sections;
    const total = scopedSections.length;
    const active = scopedSections.filter((s) => s.is_active !== false).length;
    const withQuestions = scopedSections.filter(
      (s) => (s.question_count || 0) > 0,
    ).length;
    const plannedQuestions = scopedSections.reduce(
      (sum, s) => sum + (Number(s.expected_questions) || 0),
      0,
    );
    const plannedMarks = scopedSections.reduce(
      (sum, s) => sum + (Number(s.total_marks) || 0),
      0,
    );
    return { total, active, withQuestions, plannedQuestions, plannedMarks };
  }, [sections, testId]);

  return (
    <div className="p-3 sm:p-4">
      {/* Header and Tabs Row */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            Section Manager
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 hidden sm:block">
            Template sections. Use Linking to bind to a test series.
          </p>
        </div>

        {/* Tabs - Middle */}
        <div className="flex p-1 bg-slate-100 rounded-xl overflow-x-auto whitespace-nowrap scrollbar-hide border border-slate-200 shadow-inner w-fit max-w-full xl:mx-auto">
          {[
            {
              id: "all sections",
              label: "All Sections",
              icon: FileText,
              hint: "Default templates, no linkage",
            },
            {
              id: "linking",
              label: "Linking",
              icon: GitBranch,
              hint: "Sections linked to a test series + stage",
            },
            {
              id: "presets",
              label: "Exam Presets",
              icon: Layers,
              hint: "View exam preset schemes",
            },
          ].map((tab) => {
            const isActive = activeTab === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchTab(tab.id)}
                className={`flex items-center gap-2 px-5 py-2 font-medium text-sm transition-all shrink-0 rounded-lg ${isActive ? "bg-white dark:bg-gray-800 text-indigo-700 shadow-sm border border-slate-200/60 ring-1 ring-slate-900/5" : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/50 border border-transparent"}`}
                title={tab.hint}
              >
                <Icon
                  className={`w-4 h-4 transition-colors ${isActive ? "text-indigo-600" : "text-slate-400"}`}
                />

                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Right Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadAliasesModal}
            className="flex items-center gap-1.5 px-3 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            title="Manage section name aliases"
          >
            <Tags className="w-4 h-4 text-indigo-500" />
            <span>Aliases</span>
          </button>
          <button
            type="button"
            onClick={handleDedupSections}
            disabled={deduping || loading}
            className="flex items-center gap-1.5 px-3 py-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-medium disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            title="Merge duplicate sections cleanly"
          >
            <RefreshCw
              className={`w-4 h-4 text-amber-500 ${deduping ? "animate-spin" : ""}`}
            />
            <span>{deduping ? "Deduping..." : "Deduplicate"}</span>
          </button>
          <button
            type="button"
            onClick={openCreateForm}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Plus className="w-4 h-4" /> New Section
          </button>
        </div>
      </div>

      {!loading && errors.sections && (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 text-sm"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errors.sections}</span>
          </div>
          <button
            type="button"
            onClick={fetchData}
            className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div role="status" aria-busy="true" aria-label="Loading sections">
          <span className="sr-only">Loading sections...</span>

          {/* 5 Stats Cards Skeleton */}
          <div
            aria-hidden="true"
            className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6"
          >
            {[0, 1, 2, 3, 4].map((statIdx) => (
              <div
                key={statIdx}
                className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4 space-y-2"
              >
                <div className="skeleton-enhanced h-7 w-14 rounded" />
                <div className="skeleton-enhanced h-4 w-24 rounded" />
              </div>
            ))}
          </div>

          {/* Sections Table Skeleton */}
          <div
            aria-hidden="true"
            className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 overflow-x-auto"
          >
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
                <tr>
                  {[
                    "w-4",
                    "w-10",
                    "w-28",
                    "w-24",
                    "w-24",
                    "w-10",
                    "w-14",
                    "w-12",
                    "w-12",
                    "w-10",
                    "w-12",
                    "w-14",
                    "w-16",
                  ].map((widthClass, colIdx) => (
                    <th key={colIdx} className="px-4 py-3 text-left">
                      <div
                        className={`skeleton-enhanced h-3 rounded ${widthClass} ${
                          colIdx === 12 ? "ml-auto" : ""
                        }`}
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {[0, 1, 2, 3, 4, 5].map((rowIdx) => (
                  <tr key={rowIdx}>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced w-4 h-4 rounded" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-4 w-6 rounded" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-4 w-36 rounded" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-4 w-24 rounded" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-5 w-20 rounded-full" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-4 w-8 rounded" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-5 w-14 rounded-full" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-4 w-10 rounded" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-4 w-10 rounded" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-4 w-8 rounded" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-5 w-10 rounded-full mx-auto" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="skeleton-enhanced h-5 w-14 rounded-full mx-auto" />
                    </td>
                    <td className="px-4 py-3.5">
                      <div className="flex items-center justify-end gap-1.5">
                        <div className="skeleton-enhanced h-6 w-6 rounded" />
                        <div className="skeleton-enhanced h-6 w-6 rounded" />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <>
          {/* Linking scope picker + preview (only on Linking tab) */}
          {activeTab === "linking" && (
            <div className="mb-6 space-y-4">
              {/* Scope Selector */}
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-4">
                <div className="flex items-center gap-2 mb-3">
                  <Filter className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                  <h3 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                    Linking Scope
                  </h3>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
                  <div>
                    <label
                      htmlFor="exam-category"
                      className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1"
                    >
                      Exam Category
                    </label>
                    <select
                      id="exam-category"
                      value={linkingExamCategoryId}
                      onChange={(e) => {
                        setLinkingExamCategoryId(e.target.value);
                        setLinkingExamId("");
                        setLinkingSeriesId("");
                        setLinkingStageId("");
                      }}
                      className={`w-full px-3 py-1.5 text-sm rounded-lg border transition-colors ${linkingExamCategoryId ? "bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold" : "bg-gray-50 dark:bg-gray-900 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-700"}`}
                    >
                      <option value="">All categories</option>
                      {examCategories.map((c) => (
                        <option
                          key={c.id || c.categoryId || c.slug}
                          value={c.id || c.categoryId || c.slug}
                        >
                          {c.name || c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="exam"
                      className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1"
                    >
                      Exam
                    </label>
                    <select
                      id="exam"
                      value={linkingExamId}
                      onChange={(e) => {
                        setLinkingExamId(e.target.value);
                        setLinkingSeriesId("");
                        setLinkingStageId("");
                      }}
                      className={`w-full px-3 py-1.5 text-sm rounded-lg border transition-colors ${linkingExamId ? "bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold" : "bg-gray-50 dark:bg-gray-900 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-700"}`}
                      disabled={false}
                    >
                      <option value="">All exams</option>
                      {linkedExams.map((e) => (
                        <option
                          key={e.id || e._id || e.public_id}
                          value={e.id || e._id || e.public_id}
                        >
                          {e.name || e.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="test-series"
                      className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1"
                    >
                      Test Series
                    </label>
                    <select
                      id="test-series"
                      value={linkingSeriesId}
                      onChange={(e) => {
                        setLinkingSeriesId(e.target.value);
                        setLinkingStageId("");
                        setLinkSectionPickerOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 text-sm rounded-lg border transition-colors ${linkingSeriesId ? "bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold" : "bg-gray-50 dark:bg-gray-900 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-700"}`}
                    >
                      <option value="">All series</option>
                      {linkedSeriesList.map((s) => (
                        <option
                          key={s.id || s._id || s.public_id}
                          value={s.id || s._id || s.public_id}
                        >
                          {s.title || s.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="stage"
                      className="block text-xs font-semibold text-gray-500 dark:text-gray-400 mb-1"
                    >
                      Stage
                    </label>
                    <select
                      id="stage"
                      value={linkingStageId}
                      onChange={(e) => {
                        setLinkingStageId(e.target.value);
                        setLinkSectionPickerOpen(false);
                      }}
                      className={`w-full px-3 py-1.5 text-sm rounded-lg border transition-colors ${linkingStageId ? "bg-indigo-50 text-indigo-700 border-indigo-200 font-semibold" : "bg-gray-50 dark:bg-gray-900 text-gray-600 dark:text-gray-400 border-gray-200 dark:border-gray-700"}`}
                      disabled={!linkingSeriesId}
                    >
                      <option value="">All stages</option>
                      {linkedStages.map((s) => (
                        <option key={s.id || s._id} value={s.id || s._id}>
                          {s.name || s.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {linkingSeriesId && linkingStageId && (
                  <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-gray-100 dark:border-gray-700">
                    <span className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                      Link Section:
                    </span>
                    <div className="relative" data-section-picker>
                      <button
                        type="button"
                        onClick={() =>
                          setLinkSectionPickerOpen(!linkSectionPickerOpen)
                        }
                        disabled={saving}
                        className="flex items-center gap-2 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-sm hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <Plus className="w-4 h-4" /> Add Section
                      </button>
                      {linkSectionPickerOpen && (
                        <div className="absolute z-50 mt-1 w-72 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg max-h-60 overflow-y-auto">
                          {templateSections.filter(
                            (s) => !s.test_series_id && !s.stage_id,
                          ).length === 0 ? (
                            <div className="px-3 py-2 text-sm text-gray-500 dark:text-gray-400">
                              No template sections available
                            </div>
                          ) : (
                            templateSections
                              .filter((s) => !s.test_series_id && !s.stage_id)
                              .map((s) => {
                                const canonical = resolveCanonical(s.name);
                                const alreadyLinked = sections.some(
                                  (ls) =>
                                    String(ls.name).toLowerCase() ===
                                      canonical.toLowerCase() &&
                                    String(ls.test_series_id || "") ===
                                      String(linkingSeriesId) &&
                                    String(ls.stage_id || "") ===
                                      String(linkingStageId),
                                );
                                return (
                                  <button
                                    key={s.id}
                                    type="button"
                                    onClick={() =>
                                      !alreadyLinked && handleLinkSection(s)
                                    }
                                    disabled={alreadyLinked}
                                    className={`w-full text-left px-3 py-2 text-sm flex items-center justify-between hover:bg-gray-50 dark:hover:bg-gray-700 ${alreadyLinked ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
                                  >
                                    <span className="font-medium text-gray-900 dark:text-white">
                                      {s.name}
                                    </span>
                                    {alreadyLinked ? (
                                      <span className="text-xs text-green-600">
                                        Linked
                                      </span>
                                    ) : (
                                      <Plus className="w-3.5 h-3.5 text-gray-400 dark:text-gray-500" />
                                    )}
                                  </button>
                                );
                              })
                          )}
                        </div>
                      )}
                    </div>

                    <span className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider ml-2">
                      Apply Scheme:
                    </span>
                    <select
                      aria-label="Preset id"
                      value={selectedPresetId}
                      onChange={(e) => setSelectedPresetId(e.target.value)}
                      className="px-2 py-1.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg"
                    >
                      {SECTION_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={applyPreset}
                      disabled={saving}
                      className="flex items-center gap-2 px-3 py-1.5 bg-gray-900 text-white rounded-lg text-sm hover:bg-gray-800 disabled:opacity-50"
                    >
                      <Layers className="w-4 h-4" /> Apply to Scope
                    </button>
                  </div>
                )}
              </div>

              {/* Section Preview - shows existing sections and what preset will create */}
              {linkingSeriesId && linkingStageId && (
                <SectionPreview
                  existingSections={sections.filter((s) => {
                    const numSeriesId = getSeriesNumericId(linkingSeriesId);
                    const numStageId = getStageNumericId(linkingStageId);
                    return (
                      String(s.test_series_id || "") === String(numSeriesId) &&
                      (String(s.stage_id || "") === String(numStageId) ||
                        !s.stage_id)
                    );
                  })}
                  preset={SECTION_PRESETS.find(
                    (p) => p.id === selectedPresetId,
                  )}
                  seriesName={getSeriesName(linkingSeriesId)}
                  stageName={getStageName(linkingStageId)}
                />
              )}
            </div>
          )}

          {/* Preset View */}
          {activeTab === "presets" && (
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 mb-8">
              {/* Left Sidebar */}
              <div className="lg:col-span-1 space-y-4">
                <div className="bg-white dark:bg-gray-800 border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                  <div className="bg-slate-50 px-4 py-3 border-b border-slate-200">
                    <h3 className="text-sm font-bold text-slate-800">
                      Exam Categories
                    </h3>
                  </div>
                  <div className="p-2 space-y-4 max-h-[70vh] overflow-y-auto">
                    {CATEGORY_GROUPS.map((group) => (
                      <div key={group.category} className="space-y-1">
                        <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          {group.category}
                        </div>
                        <div className="space-y-0.5">
                          {group.exams.map((exam) => {
                            const isSelected =
                              selectedPresetCategory === group.category &&
                              selectedPresetExam === exam;
                            return (
                              <button
                                key={exam}
                                onClick={() => {
                                  setSelectedPresetCategory(group.category);
                                  setSelectedPresetExam(exam);
                                }}
                                className={`w-full text-left px-3 py-2 text-sm rounded-lg transition-all border-l-4 ${
                                  isSelected
                                    ? "bg-indigo-50 border-indigo-500 text-indigo-700 font-bold shadow-sm"
                                    : "border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-medium"
                                }`}
                              >
                                {exam}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right Content */}
              <div className="lg:col-span-3 space-y-6">
                <div className="bg-white dark:bg-gray-800 border border-slate-200 rounded-xl p-5 shadow-sm">
                  <div className="flex items-center gap-2 text-indigo-600 bg-indigo-50 border border-indigo-100 rounded-lg px-3 py-1.5 w-fit text-xs font-bold uppercase tracking-wider">
                    <Layers className="w-3.5 h-3.5" />
                    {selectedPresetCategory} Exam Scheme
                  </div>
                  <h2 className="text-xl font-bold text-slate-900 mt-2">
                    {selectedPresetCategory} {selectedPresetExam} Blueprint
                  </h2>
                  <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                    Below are the official exam section configurations,
                    including marking scheme, timing configurations and
                    qualifying structures for each stage of{" "}
                    {selectedPresetCategory} {selectedPresetExam}.
                  </p>
                </div>

                {(() => {
                  const filteredPresets = SECTION_PRESETS.filter(
                    (p) =>
                      (p.exam_category || "Other") === selectedPresetCategory &&
                      (p.exam || "Other") === selectedPresetExam,
                  );
                  return filteredPresets.map((preset) => (
                    <SectionPreview
                      key={preset.id}
                      existingSections={[]}
                      preset={preset}
                      seriesName="Preset Scheme"
                      stageName={`${preset.exam_category} ${preset.exam} — ${preset.stage}`}
                    />
                  ));
                })()}
              </div>
            </div>
          )}

          {activeTab !== "presets" && (
            <>
              {/* Stats */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
                <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                  <div className="text-2xl font-bold text-gray-900 dark:text-white">
                    {stats.total}
                  </div>
                  <div className="text-sm text-gray-500 dark:text-gray-400">
                    Total Sections
                  </div>
                </div>
                <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                  <div className="text-2xl font-bold text-green-600">
                    {stats.active}
                  </div>
                  <div className="text-sm text-gray-500 dark:text-gray-400">
                    Active
                  </div>
                </div>
                <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                  <div className="text-2xl font-bold text-blue-600">
                    {stats.withQuestions}
                  </div>
                  <div className="text-sm text-gray-500 dark:text-gray-400">
                    With Questions
                  </div>
                </div>
                <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                  <div className="text-2xl font-bold text-gray-900 dark:text-white">
                    {stats.plannedQuestions}
                  </div>
                  <div className="text-sm text-gray-500 dark:text-gray-400">
                    Planned Qs
                  </div>
                </div>
                <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
                  <div className="text-2xl font-bold text-gray-900 dark:text-white">
                    {stats.plannedMarks}
                  </div>
                  <div className="text-sm text-gray-500 dark:text-gray-400">
                    Planned Marks
                  </div>
                </div>
              </div>

              {/* Search */}
              <div className="mb-4">
                <div className="relative w-full md:w-72">
                  <Search className="w-4 h-4 text-gray-400 dark:text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    aria-label="Search sections"
                    placeholder="Search sections..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              {filteredSections.length === 0 ? (
                <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700 p-8 text-center">
                  <FileText className="w-12 h-12 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-500 dark:text-gray-400">
                    No sections found
                  </p>
                  <p className="text-sm text-gray-400 dark:text-gray-500">
                    Create your first test section
                  </p>
                </div>
              ) : (
                <>
                  {selectedIds.length > 0 && (
                    <div
                      style={{
                        marginBottom: "0.75rem",
                        display: "flex",
                        gap: "0.5rem",
                        alignItems: "center",
                        flexWrap: "wrap",
                        padding: "8px 12px",
                        backgroundColor: "#f8fafc",
                        borderRadius: "10px",
                        border: "1px solid #e2e8f0",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "13px",
                          color: "#64748b",
                          fontWeight: 500,
                        }}
                      >
                        Selected: {selectedIds.length}
                      </span>
                      <button
                        onClick={handleBulkDelete}
                        style={{
                          marginLeft: "auto",
                          padding: "6px 14px",
                          backgroundColor: "#ef4444",
                          color: "white",
                          border: "none",
                          borderRadius: "8px",
                          cursor: "pointer",
                          fontSize: "13px",
                          fontWeight: 600,
                          fontFamily: "inherit",
                        }}
                      >
                        Delete Selected ({selectedIds.length})
                      </button>
                      <button
                        onClick={() => setSelectedIds([])}
                        style={{
                          padding: "6px 14px",
                          border: "1px solid #e2e8f0",
                          borderRadius: "8px",
                          cursor: "pointer",
                          fontSize: "13px",
                          fontWeight: 500,
                          fontFamily: "inherit",
                          backgroundColor: "white",
                        }}
                      >
                        Clear Selection
                      </button>
                    </div>
                  )}
                  <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-200 dark:border-gray-700">
                    <div className="lg:overflow-x-auto">
                      <table
                        role="table"
                        aria-label="Sections"
                        className="w-full max-lg:block"
                      >
                        <thead
                          role="rowgroup"
                          className="max-lg:block bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700"
                        >
                          <tr role="row" className="max-lg:block">
                            <th
                              role="columnheader"
                              scope="col"
                              className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              <input
                                type="checkbox"
                                aria-label="Select all sections"
                                checked={
                                  selectedIds.length ===
                                    filteredSections.length &&
                                  filteredSections.length > 0
                                }
                                onChange={(e) =>
                                  setSelectedIds(
                                    e.target.checked
                                      ? filteredSections.map((s) => s.id)
                                      : [],
                                  )
                                }
                                style={{
                                  width: "16px",
                                  height: "16px",
                                  accentColor: "#6366f1",
                                  cursor: "pointer",
                                }}
                              />
                              <span className="ml-2 normal-case lg:hidden">
                                Select all sections
                              </span>
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Order
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Name
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Alias Name
                            </th>
                            {activeTab === "linking" && (
                              <th
                                role="columnheader"
                                scope="col"
                                className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                              >
                                Series / Stage
                              </th>
                            )}
                            {!propTestId && activeTab !== "linking" && (
                              <th
                                role="columnheader"
                                scope="col"
                                className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                              >
                                Exams Linked
                              </th>
                            )}
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Qs
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Plan
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Time
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Marks
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Neg
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Locked
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Status
                            </th>
                            <th
                              role="columnheader"
                              scope="col"
                              className="max-lg:sr-only px-4 py-3 text-right text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase"
                            >
                              Actions
                            </th>
                          </tr>
                        </thead>
                        <tbody
                          role="rowgroup"
                          className="divide-y divide-gray-200 max-lg:block dark:divide-gray-700"
                        >
                          {filteredSections.map((section) => (
                            <tr
                              role="row"
                              key={section.id}
                              className="hover:bg-gray-50 dark:hover:bg-gray-700 max-lg:grid max-lg:grid-cols-2 max-lg:gap-x-3 max-lg:gap-y-2 max-lg:px-3 max-lg:py-3"
                            >
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0 max-lg:order-first max-lg:self-center px-4 py-3"
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Select section ${section.name || section.id}`}
                                  checked={selectedIds.includes(section.id)}
                                  onChange={(e) => {
                                    if (e.target.checked)
                                      setSelectedIds([
                                        ...selectedIds,
                                        section.id,
                                      ]);
                                    else
                                      setSelectedIds(
                                        selectedIds.filter(
                                          (id) => id !== section.id,
                                        ),
                                      );
                                  }}
                                  style={{
                                    width: "16px",
                                    height: "16px",
                                    accentColor: "#6366f1",
                                    cursor: "pointer",
                                  }}
                                />
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0  px-4 py-3 text-sm text-gray-500 dark:text-gray-400"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Order
                                </span>
                                {section.display_order}
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0 max-lg:order-[-1] max-lg:self-center px-4 py-3"
                              >
                                <div className="flex items-center gap-2">
                                  <p className="font-medium text-gray-900 dark:text-white">
                                    {section.name}
                                  </p>
                                  {!section.test_id &&
                                    !section.test_series_id && (
                                      <span
                                        className="px-1.5 py-0.5 bg-amber-100 text-amber-700 text-xs rounded"
                                        title="Not linked to any test"
                                      >
                                        <Link className="w-3 h-3 inline" />
                                      </span>
                                    )}
                                </div>
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0 max-lg:col-span-2 px-4 py-3 text-sm text-gray-600 dark:text-gray-400"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Alias
                                </span>
                                <div className="font-medium text-gray-900 dark:text-white">
                                  {section.exam_alias ? (
                                    section.exam_alias
                                  ) : section.aliases_list ? (
                                    (() => {
                                      const list =
                                        section.aliases_list.split(", ");
                                      const count = list.length;
                                      const isOpen =
                                        activePopover?.id === section.id &&
                                        activePopover?.type === "aliases";
                                      return (
                                        <div className="relative inline-block">
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setActivePopover(
                                                isOpen
                                                  ? null
                                                  : {
                                                      id: section.id,
                                                      type: "aliases",
                                                    },
                                              );
                                            }}
                                            className="inline-flex items-center justify-center font-bold text-xs text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors w-7 h-7 rounded-full border border-slate-200 shadow-sm"
                                          >
                                            {count}
                                          </button>
                                          {isOpen && (
                                            <div
                                              className="absolute left-0 mt-2 w-[min(20rem,calc(100vw-3rem))] bg-white dark:bg-gray-800 border border-slate-200 rounded-xl shadow-xl p-3 z-50 text-left font-normal"
                                              onClick={(e) =>
                                                e.stopPropagation()
                                              }
                                            >
                                              <div className="flex items-center justify-between mb-2 pb-1 border-b border-slate-100">
                                                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                                                  Aliases ({count})
                                                </span>
                                                <button
                                                  onClick={() =>
                                                    setActivePopover(null)
                                                  }
                                                  className="text-slate-400 hover:text-slate-600 text-lg font-bold line-height-1"
                                                >
                                                  &times;
                                                </button>
                                              </div>
                                              <ul className="space-y-1 max-h-40 overflow-y-auto text-xs text-slate-600">
                                                {list.map((item, idx) => (
                                                  <li
                                                    key={idx}
                                                    className="px-1.5 py-1 bg-slate-50 rounded border border-slate-100"
                                                  >
                                                    {item}
                                                  </li>
                                                ))}
                                              </ul>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()
                                  ) : (
                                    <span className="text-gray-400 dark:text-gray-500 italic">
                                      Same as name
                                    </span>
                                  )}
                                </div>
                              </td>
                              {activeTab === "linking" && (
                                <td
                                  role="cell"
                                  className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0 max-lg:col-span-2 px-4 py-3 text-sm text-gray-600 dark:text-gray-400"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                  >
                                    Series / stage
                                  </span>
                                  <div className="font-medium text-gray-900 dark:text-white">
                                    {getSeriesName(section.test_series_id) ||
                                      "—"}
                                  </div>
                                  <div className="text-xs text-gray-500 dark:text-gray-400">
                                    {getStageName(section.stage_id) ||
                                      "All stages"}
                                  </div>
                                </td>
                              )}
                              {!propTestId && activeTab !== "linking" && (
                                <td
                                  role="cell"
                                  className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0 max-lg:col-span-2 px-4 py-3 text-sm text-gray-600 dark:text-gray-400"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                  >
                                    Linked exams / test
                                  </span>
                                  {section.test_id ? (
                                    getTestName(section.test_id)
                                  ) : section.linked_exams ? (
                                    (() => {
                                      const list =
                                        section.linked_exams.split(", ");
                                      const count = list.length;
                                      const isOpen =
                                        activePopover?.id === section.id &&
                                        activePopover?.type === "exams";
                                      return (
                                        <div className="relative inline-block">
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setActivePopover(
                                                isOpen
                                                  ? null
                                                  : {
                                                      id: section.id,
                                                      type: "exams",
                                                    },
                                              );
                                            }}
                                            className="inline-flex items-center justify-center font-bold text-xs text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-colors w-7 h-7 rounded-full border border-indigo-100 shadow-sm"
                                          >
                                            {count}
                                          </button>
                                          {isOpen && (
                                            <div
                                              className="absolute left-0 mt-2 w-[min(24rem,calc(100vw-3rem))] bg-white dark:bg-gray-800 border border-slate-200 rounded-xl shadow-xl p-3 z-50 text-left font-normal"
                                              onClick={(e) =>
                                                e.stopPropagation()
                                              }
                                            >
                                              <div className="flex items-center justify-between mb-2 pb-1 border-b border-slate-100">
                                                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                                                  Linked Exams ({count})
                                                </span>
                                                <button
                                                  onClick={() =>
                                                    setActivePopover(null)
                                                  }
                                                  className="text-slate-400 hover:text-slate-600 text-lg font-bold line-height-1"
                                                >
                                                  &times;
                                                </button>
                                              </div>
                                              <ul className="space-y-1 max-h-40 overflow-y-auto text-xs text-slate-600">
                                                {list.map((item, idx) => (
                                                  <li
                                                    key={idx}
                                                    className="px-1.5 py-1 bg-indigo-50/40 rounded border border-indigo-100/50 text-indigo-900"
                                                  >
                                                    {item}
                                                  </li>
                                                ))}
                                              </ul>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()
                                  ) : (
                                    <span className="text-gray-400 dark:text-gray-500">
                                      —
                                    </span>
                                  )}
                                </td>
                              )}
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0  px-4 py-3"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Linked questions
                                </span>
                                <span
                                  className={`text-sm font-medium ${(section.question_count || 0) > 0 ? "text-green-600" : "text-red-500"}`}
                                >
                                  {section.question_count || 0}
                                </span>
                                {(section.question_count || 0) === 0 && (
                                  <AlertTriangle
                                    className="w-4 h-4 text-amber-500 inline ml-1"
                                    title="No questions linked"
                                  />
                                )}
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0  px-4 py-3 text-sm text-gray-600 dark:text-gray-400"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Plan
                                </span>
                                <div>{section.expected_questions || 0} Q</div>
                                <div className="text-xs text-gray-400 dark:text-gray-500">
                                  {section.total_marks || 0} marks
                                </div>
                                {section.is_qualifying && (
                                  <div className="text-xs text-amber-700">
                                    Qualifying
                                  </div>
                                )}
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0  px-4 py-3 text-sm text-gray-600 dark:text-gray-400"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Time
                                </span>
                                {Math.floor((section.time_limit ?? 900) / 60)}m
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0  px-4 py-3 text-sm text-gray-600 dark:text-gray-400"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Marks per question
                                </span>
                                {section.marks_per_question ?? 2}
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0  px-4 py-3 text-sm text-gray-600 dark:text-gray-400"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Negative marks
                                </span>
                                {section.negative_marks || 0}
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0 max-lg:text-left px-4 py-3 text-center"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Locked
                                </span>
                                {section.is_locked ? (
                                  <span className="px-2 py-1 text-xs bg-red-100 text-red-700 rounded-full">
                                    Yes
                                  </span>
                                ) : (
                                  <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-full">
                                    No
                                  </span>
                                )}
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0 max-lg:text-left px-4 py-3 text-center"
                              >
                                <span
                                  aria-hidden="true"
                                  className="mb-0.5 block text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 lg:hidden"
                                >
                                  Status
                                </span>
                                {section.is_active ? (
                                  <span className="px-2 py-1 text-xs bg-green-100 text-green-700 rounded-full">
                                    Active
                                  </span>
                                ) : (
                                  <span className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-full">
                                    Inactive
                                  </span>
                                )}
                              </td>
                              <td
                                role="cell"
                                className="max-lg:block max-lg:min-w-0 max-lg:[overflow-wrap:anywhere] max-lg:px-0 max-lg:py-0 max-lg:col-span-2 max-lg:border-t max-lg:border-gray-100 max-lg:pt-2 dark:max-lg:border-gray-700 px-4 py-3 text-right"
                              >
                                <div className="flex flex-wrap items-center justify-end gap-2 [&>button]:min-h-10 [&>button]:min-w-10 lg:[&>button]:min-h-0 lg:[&>button]:min-w-0">
                                  <button
                                    onClick={() => openEditForm(section)}
                                    className="p-2 text-gray-400 dark:text-gray-500 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-gray-800 rounded"
                                    title="Edit"
                                    aria-label={`Edit section ${section.name || section.id}`}
                                  >
                                    <Edit className="w-4 h-4" />
                                  </button>
                                  <button
                                    onClick={() => handleDelete(section.id)}
                                    disabled={deletingId === section.id}
                                    className="p-2 text-gray-400 dark:text-gray-500 hover:text-red-600 hover:bg-red-50 rounded disabled:opacity-50"
                                    title="Delete"
                                    aria-label={`Delete section ${section.name || section.id}`}
                                  >
                                    {deletingId === section.id ? (
                                      <div className="w-4 h-4 border-2 border-red-400 border-t-transparent rounded-full animate-spin" />
                                    ) : (
                                      <Trash2 className="w-4 h-4" />
                                    )}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}

      {/* Form Modal */}
      {showForm && (
        <SectionEditorOverlay className="fixed inset-0 z-[10000] flex items-center justify-center p-2 sm:p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-sm">
          <DialogSurface
            labelledBy="section-editor-title"
            onDismiss={closeForm}
            dismissDisabled={saving}
            aria-busy={saving}

            className="relative w-full max-w-3xl sm:my-8 bg-white dark:bg-gray-800 shadow-2xl rounded-2xl ring-1 ring-slate-900/5 max-h-[min(94vh,94dvh)] flex flex-col overflow-hidden"
          >
            {/* Header */}
            <div className="relative shrink-0 px-3.5 py-3 sm:px-6 sm:py-5 border-b border-slate-200 bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="flex items-center justify-center w-10 h-10 bg-white dark:bg-gray-800/15 backdrop-blur-sm rounded-xl ring-1 ring-white/20">
                    <Layers className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <h2
                      id="section-editor-title"
                      className="text-lg font-semibold text-white"
                    >
                      {editingId ? "Edit Section" : "Create Section"}
                    </h2>
                    <p className="text-xs text-indigo-100/90 mt-0.5">
                      Configure section details, scoring, timing and linking
                    </p>
                  </div>
                </div>
                <button
                  onClick={(event) => {
                    if (!saving) closeForm(event);
                  }}
                  disabled={saving}
                  className="min-h-10 min-w-10 shrink-0 p-1.5 text-white/80 hover:text-white hover:bg-white/15 rounded-lg transition-colors"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Form Tabs */}
            <div className="shrink-0 px-3.5 sm:px-6 bg-slate-50 border-b border-slate-200">
              <div className="flex flex-wrap gap-1">
                {[
                  { id: "basic", label: "Basic Config", icon: Settings },
                  { id: "linking", label: "Linking", icon: GitBranch },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFormTab(tab.id)}
                    className={`relative flex items-center gap-1.5 px-2 py-2.5 text-xs sm:gap-2 sm:px-4 sm:py-3 sm:text-sm font-medium transition-colors ${formTab === tab.id ? "text-indigo-600" : "text-slate-500 hover:text-slate-700"}`}
                  >
                    <tab.icon className="w-4 h-4" />
                    <span>{tab.label}</span>
                    {formTab === tab.id && (
                      <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-indigo-600 rounded-t-full" />
                    )}
                  </button>
                ))}
              </div>
            </div>

            <form
              id="section-editor-form"
              onSubmit={handleSubmit}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3.5 sm:p-6 space-y-4 sm:space-y-5"
            >
              {formTab === "basic" && (
                <>
                  {/* Section Name */}
                  <div>
                    <label
                      htmlFor="section-name"
                      className="flex items-center gap-1.5 text-sm font-medium text-slate-700 mb-1.5"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-400" />
                      Section Name <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="section-name"
                      type="text"
                      value={formData.name}
                      onChange={(e) => {
                        setFormData({ ...formData, name: e.target.value });
                        if (errors.name) setErrors({ ...errors, name: null });
                      }}
                      className={`w-full px-3.5 py-2.5 text-sm bg-white dark:bg-gray-800 border rounded-lg shadow-sm transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 ${errors.name ? "border-rose-400 bg-rose-50/30" : "border-slate-300 hover:border-slate-400"}`}
                      placeholder="e.g., Quant, Reasoning, English"
                    />

                    {errors.name && (
                      <p className="flex items-center gap-1 mt-1.5 text-xs text-rose-600">
                        <AlertCircle className="w-3 h-3" />
                        {errors.name}
                      </p>
                    )}
                  </div>

                  {/* Scoring & Timing Card */}
                  <div className="p-4 bg-slate-50/70 rounded-xl border border-slate-200/80">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="flex items-center justify-center w-6 h-6 rounded-md bg-amber-100">
                        <Clock className="w-3.5 h-3.5 text-amber-600" />
                      </div>
                      <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                        Scoring & Timing
                      </h3>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                      <div>
                        <label
                          htmlFor="time-sec"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Time (sec)
                        </label>
                        <input
                          id="time-sec"
                          type="number"
                          value={formData.time_limit}
                          onChange={(e) => {
                            setFormData({
                              ...formData,
                              time_limit: e.target.value,
                            });
                            if (errors.time_limit)
                              setErrors({ ...errors, time_limit: null });
                          }}
                          className={`w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors ${errors.time_limit ? "border-rose-400 bg-rose-50/30" : "border-slate-300"}`}
                          min={60}
                          step={60}
                        />

                        <p className="mt-1 text-[11px] font-medium text-indigo-600">
                          {Math.floor(
                            (parseInt(formData.time_limit) || 900) / 60,
                          )}{" "}
                          minutes
                        </p>
                        {errors.time_limit && (
                          <p className="flex items-center gap-1 mt-1 text-xs text-rose-600">
                            <AlertCircle className="w-3 h-3" />
                            {errors.time_limit}
                          </p>
                        )}
                      </div>
                      <div>
                        <label
                          htmlFor="planned-qs"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Planned Qs
                        </label>
                        <input
                          id="planned-qs"
                          type="number"
                          value={formData.expected_questions}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              expected_questions: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                          min={0}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="total-marks"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Total Marks
                        </label>
                        <input
                          id="total-marks"
                          type="number"
                          value={formData.total_marks}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              total_marks: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                          min={0}
                          step={0.5}
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="marks-q"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Marks/Q
                        </label>
                        <input
                          id="marks-q"
                          type="number"
                          value={formData.marks_per_question}
                          onChange={(e) => {
                            setFormData({
                              ...formData,
                              marks_per_question: e.target.value,
                            });
                            if (errors.marks_per_question)
                              setErrors({
                                ...errors,
                                marks_per_question: null,
                              });
                          }}
                          className={`w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors ${errors.marks_per_question ? "border-rose-400 bg-rose-50/30" : "border-slate-300"}`}
                          min={0}
                          step={0.5}
                        />

                        {errors.marks_per_question && (
                          <p className="flex items-center gap-1 mt-1 text-xs text-rose-600">
                            <AlertCircle className="w-3 h-3" />
                            {errors.marks_per_question}
                          </p>
                        )}
                      </div>
                      <div>
                        <label
                          htmlFor="negative"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Negative
                        </label>
                        <input
                          id="negative"
                          type="number"
                          value={formData.negative_marks}
                          onChange={(e) => {
                            setFormData({
                              ...formData,
                              negative_marks: e.target.value,
                            });
                            if (errors.negative_marks)
                              setErrors({ ...errors, negative_marks: null });
                          }}
                          className={`w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors ${errors.negative_marks ? "border-rose-400 bg-rose-50/30" : "border-slate-300"}`}
                          min={0}
                          step={0.25}
                        />

                        {errors.negative_marks && (
                          <p className="flex items-center gap-1 mt-1 text-xs text-rose-600">
                            <AlertCircle className="w-3 h-3" />
                            {errors.negative_marks}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Difficulty & Section Controls Card */}
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                    <div className="md:col-span-2 p-4 bg-slate-50/70 rounded-xl border border-slate-200/80 flex flex-col">
                      <div className="flex items-center gap-2 mb-3">
                        <div className="flex items-center justify-center w-6 h-6 rounded-md bg-rose-100">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                        </div>
                        <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                          Difficulty
                        </h3>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { value: "easy", label: "Easy", color: "emerald" },
                          { value: "medium", label: "Medium", color: "amber" },
                          { value: "hard", label: "Hard", color: "rose" },
                        ].map((opt) => {
                          const active = formData.difficulty === opt.value;
                          const colorMap = {
                            emerald: {
                              active:
                                "bg-emerald-500 border-emerald-500 text-white shadow-sm shadow-emerald-500/30",
                              idle: "border-slate-200 hover:border-emerald-300 text-slate-600",
                            },
                            amber: {
                              active:
                                "bg-amber-500 border-amber-500 text-white shadow-sm shadow-amber-500/30",
                              idle: "border-slate-200 hover:border-amber-300 text-slate-600",
                            },
                            rose: {
                              active:
                                "bg-rose-500 border-rose-500 text-white shadow-sm shadow-rose-500/30",
                              idle: "border-slate-200 hover:border-rose-300 text-slate-600",
                            },
                          };
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              onClick={() =>
                                setFormData({
                                  ...formData,
                                  difficulty: opt.value,
                                })
                              }
                              className={`py-2 text-xs font-semibold rounded-lg border transition-all ${active ? colorMap[opt.color].active : colorMap[opt.color].idle}`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="mt-4 pt-4 border-t border-slate-200/80 space-y-3 flex-1 flex flex-col">
                        <div>
                          <label
                            htmlFor="display-order"
                            className="block text-xs font-medium text-slate-600 mb-1"
                          >
                            Display Order
                          </label>
                          <input
                            id="display-order"
                            type="number"
                            value={formData.display_order}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                display_order: e.target.value,
                              })
                            }
                            className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                            min={0}
                          />
                        </div>
                        <label className="flex items-center justify-between gap-3 px-3 py-2 bg-gradient-to-r from-emerald-50 to-teal-50 rounded-lg border border-emerald-200/80 cursor-pointer mt-auto">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-base leading-none">✅</span>
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-slate-700 leading-tight">
                                Active
                              </div>
                              <div className="text-[11px] text-slate-500 leading-tight truncate">
                                Visible to candidates
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={formData.is_active}
                            onClick={() =>
                              setFormData({
                                ...formData,
                                is_active: !formData.is_active,
                              })
                            }
                            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/30 ${formData.is_active ? "bg-emerald-500" : "bg-slate-300"}`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-gray-800 shadow-sm transition-transform ${formData.is_active ? "translate-x-[18px]" : "translate-x-0.5"}`}
                            />
                          </button>
                        </label>
                      </div>
                    </div>

                    <div className="md:col-span-3 p-4 bg-slate-50/70 rounded-xl border border-slate-200/80">
                      <div className="flex items-center gap-2 mb-3">
                        <div className="flex items-center justify-center w-6 h-6 rounded-md bg-violet-100">
                          <Settings className="w-3.5 h-3.5 text-violet-600" />
                        </div>
                        <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                          Section Controls
                        </h3>
                      </div>
                      <div className="space-y-2.5">
                        {[
                          {
                            key: "is_locked",
                            label: "Lock Section",
                            desc: "No revisit after submission",
                            icon: "🔒",
                          },
                          {
                            key: "shuffle_questions",
                            label: "Shuffle Questions",
                            desc: "Randomize question order",
                            icon: "🔀",
                          },
                          {
                            key: "shuffle_options",
                            label: "Shuffle Options",
                            desc: "Randomize answer choices",
                            icon: "🎲",
                          },
                          {
                            key: "is_qualifying",
                            label: "Qualifying Section",
                            desc: "Must pass to continue",
                            icon: "⭐",
                          },
                        ].map((toggle) => (
                          <label
                            key={toggle.key}
                            className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg hover:bg-white/60 cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="text-base leading-none">
                                {toggle.icon}
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm font-medium text-slate-700 leading-tight">
                                  {toggle.label}
                                </div>
                                <div className="text-[11px] text-slate-500 leading-tight">
                                  {toggle.desc}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={formData[toggle.key]}
                              onClick={() =>
                                setFormData({
                                  ...formData,
                                  [toggle.key]: !formData[toggle.key],
                                })
                              }
                              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500/30 ${formData[toggle.key] ? "bg-indigo-600" : "bg-slate-300"}`}
                            >
                              <span
                                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white dark:bg-gray-800 shadow-sm transition-transform ${formData[toggle.key] ? "translate-x-[18px]" : "translate-x-0.5"}`}
                              />
                            </button>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Instructions */}
                  <div>
                    <label
                      htmlFor="instructions-shown-before-section-starts"
                      className="flex items-center gap-1.5 text-sm font-medium text-slate-700 mb-1.5"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-400" />
                      Instructions{" "}
                      <span className="text-xs font-normal text-slate-500">
                        (shown before section starts)
                      </span>
                    </label>
                    <textarea
                      id="instructions-shown-before-section-starts"
                      value={formData.instructions}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          instructions: e.target.value,
                        })
                      }
                      className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors resize-none"
                      rows={3}
                      placeholder="e.g., This section contains 25 questions. You have 30 minutes..."
                    />
                  </div>
                </>
              )}

              {formTab === "linking" && (
                <div className="space-y-4">
                  {/* Exam Scheme Card */}
                  <div className="p-4 bg-slate-50/70 rounded-xl border border-slate-200/80">
                    <div className="flex items-center gap-2 mb-3">
                      <div className="flex items-center justify-center w-6 h-6 rounded-md bg-indigo-100">
                        <Filter className="w-3.5 h-3.5 text-indigo-600" />
                      </div>
                      <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                        Exam Scheme
                      </h3>
                    </div>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div>
                        <label
                          htmlFor="stage-2"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Stage
                        </label>
                        <input
                          id="stage-2"
                          type="text"
                          value={formData.exam_stage}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              exam_stage: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                          placeholder="Tier-I"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="paper"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Paper
                        </label>
                        <input
                          id="paper"
                          type="text"
                          value={formData.paper}
                          onChange={(e) =>
                            setFormData({ ...formData, paper: e.target.value })
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                          placeholder="Paper-I"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="session"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Session
                        </label>
                        <input
                          id="session"
                          type="text"
                          value={formData.session}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              session: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                          placeholder="Session-I"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="code"
                          className="block text-xs font-medium text-slate-600 mb-1"
                        >
                          Code
                        </label>
                        <input
                          id="code"
                          type="text"
                          value={formData.section_code}
                          onChange={(e) =>
                            setFormData({
                              ...formData,
                              section_code: e.target.value,
                            })
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                          placeholder="I-A"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Hierarchy Card */}
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 dark:bg-gray-800/40 p-5 space-y-4">
                    <div className="flex items-center gap-2.5">
                      <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-white dark:bg-gray-800 shadow-sm ring-1 ring-slate-200">
                        <Layers className="w-4 h-4 text-slate-600" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                          Hierarchy
                        </h3>
                        <p className="text-xs text-slate-500">
                          Optional: nest this component under a paper, session,
                          section, part or module.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label
                          htmlFor="component-level"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Level
                        </label>
                        <select
                          id="component-level"
                          value={formData.component_level || "section"}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              component_level: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-slate-300 dark:border-gray-600 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                        >
                          <option value="paper">Paper</option>
                          <option value="session">Session</option>
                          <option value="section">Section</option>
                          <option value="part">Part</option>
                          <option value="module">Module</option>
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="parent-section"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Parent
                        </label>
                        <select
                          id="parent-section"
                          value={formData.parent_id || ""}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              parent_id: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-slate-300 dark:border-gray-600 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                        >
                          <option value="">No parent (root)</option>
                          {sections
                            .filter((s) => {
                              if (
                                editingId &&
                                String(s.id) === String(editingId)
                              )
                                return false;
                              if (formData.test_id)
                                return (
                                  String(s.test_id || "") ===
                                  String(formData.test_id)
                                );
                              return (
                                String(s.test_series_id || "") ===
                                  String(formData.test_series_id || "") &&
                                String(s.stage_id || "") ===
                                  String(formData.stage_id || "")
                              );
                            })
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.path || s.name} (
                                {s.component_level || "section"})
                              </option>
                            ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="section-code"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Code
                        </label>
                        <input
                          id="section-code"
                          type="text"
                          value={formData.code || ""}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              code: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-slate-300 dark:border-gray-600 rounded-lg shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                          placeholder="P1-A-ENG"
                        />
                      </div>
                    </div>
                    <p className="text-xs text-slate-500">
                      Path:{" "}
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {[
                          sections.find(
                            (s) =>
                              String(s.id) === String(formData.parent_id || ""),
                          )?.path,
                          formData.name,
                        ]
                          .filter(Boolean)
                          .join(" / ") || "Root section"}
                      </span>
                    </p>
                  </div>

                  {/* Section Linking Card */}
                  <div className="rounded-xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/80 to-violet-50/50 p-5 space-y-4">
                    <div className="flex items-center gap-2.5">
                      <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-white dark:bg-gray-800 shadow-sm ring-1 ring-indigo-200">
                        <GitBranch className="w-4 h-4 text-indigo-600" />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-slate-800">
                          Section Linking
                        </h3>
                        <p className="text-xs text-slate-500">
                          Link to a Test Series + Stage, or override for a
                          specific test.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="exam-category-2"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Exam Category
                        </label>
                        <select
                          id="exam-category-2"
                          value={formData.exam_category_id || ""}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              exam_category_id: e.target.value,
                              category_id: "",
                              test_series_id: "",
                              stage_id: "",
                              test_id: "",
                            }))
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-slate-300 dark:border-gray-600 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                        >
                          <option value="">Any category</option>
                          {examCategories.map((c) => (
                            <option
                              key={c.id || c.categoryId || c.slug}
                              value={c.id || c.categoryId || c.slug}
                            >
                              {c.name || c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="test-category-2"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Test Category
                        </label>
                        <select
                          id="test-category-2"
                          value={formData.category_id || ""}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              category_id: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-slate-300 dark:border-gray-600 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                        >
                          <option value="">No test category</option>
                          {formCategoriesList.map((cat) => (
                            <option
                              key={cat.id || cat._id}
                              value={cat.id || cat._id}
                            >
                              {cat.name || cat.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="test-series-2"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Test Series
                        </label>
                        <select
                          id="test-series-2"
                          value={formData.test_series_id}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              test_series_id: e.target.value,
                              stage_id: "",
                              test_id: "",
                            }))
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-slate-300 dark:border-gray-600 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                        >
                          <option value="">No series (template)</option>
                          {formSeriesList.map((s) => (
                            <option
                              key={s.id || s._id || s.public_id}
                              value={s.id || s._id || s.public_id}
                            >
                              {s.title || s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="stage-3"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Stage
                        </label>
                        <select
                          id="stage-3"
                          value={formData.stage_id}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              stage_id: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-slate-300 dark:border-gray-600 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 disabled:bg-slate-100 dark:disabled:bg-gray-900 disabled:cursor-not-allowed disabled:text-slate-400 transition-colors"
                          disabled={!formData.test_series_id}
                        >
                          <option value="">All stages</option>
                          {formStagesList.map((s) => (
                            <option key={s.id || s._id} value={s.id || s._id}>
                              {s.name || s.title}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="md:col-span-2">
                        <label
                          htmlFor="specific-test-override"
                          className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"
                        >
                          Specific Test (override)
                        </label>
                        <select
                          id="specific-test-override"
                          value={formData.test_id}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              test_id: e.target.value,
                            }))
                          }
                          className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-slate-300 dark:border-gray-600 rounded-lg shadow-sm hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-colors"
                        >
                          <option value="">No test</option>
                          {formTestsList.map((test) => (
                            <option
                              key={test.id || test._id}
                              value={test.id || test._id}
                            >
                              {test.title || test.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </form>
            {/* Keep actions visible when the keyboard reduces the viewport. */}
            <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-slate-200 bg-white px-3.5 py-2.5 dark:border-gray-700 dark:bg-gray-800 sm:gap-3 sm:px-6 [&>button]:min-h-11 [&>button]:min-w-0">
              <button
                type="button"
                onClick={(event) => {
                  if (!saving) closeForm(event);
                }}
                disabled={saving}
                className="flex-1 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white dark:bg-gray-800 border border-slate-300 rounded-lg shadow-sm hover:bg-slate-50 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-500/20 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="section-editor-form"
                disabled={saving}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-indigo-600 to-violet-600 rounded-lg shadow-sm shadow-indigo-500/30 hover:from-indigo-700 hover:to-violet-700 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 disabled:opacity-60 disabled:cursor-not-allowed transition-all"
              >
                {saving ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    {editingId ? "Update Section" : "Create Section"}
                  </>
                )}
              </button>
            </div>
          </DialogSurface>
        </SectionEditorOverlay>
      )}

      {/* Section Aliases Modal */}
      {showAliasesModal && (
        <DialogSurface
          labelledBy="section-aliases-modal-title"
          onDismiss={() => {
            setShowAliasesModal(false);
            setEditingAliasId(null);
            setAliasForm({ canonical_name: "", alias_name: "" });
          }}
          dismissDisabled={aliasSaving}
          aria-busy={aliasSaving}
          closeOnBackdrop
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4"
        >
          <div
            className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 shadow-2xl w-full max-w-2xl max-h-[85vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-gray-200 dark:border-gray-700">
              <div>
                <h2
                  id="section-aliases-modal-title"
                  className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2"
                >
                  <Tags className="w-4 h-4 text-indigo-500" />
                  Section Aliases
                </h2>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  Map exam-specific alias names to canonical template sections.
                </p>
              </div>
              <button
                disabled={aliasSaving}
                type="button"
                aria-label="Close aliases modal"
                onClick={(event) => {
                  if (!aliasSaving)
                    (() => {
                      setShowAliasesModal(false);
                      setEditingAliasId(null);
                      setAliasForm({ canonical_name: "", alias_name: "" });
                    })(event);
                }}
                className="p-2 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveAlias}
              className="p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
            >
              <div className="sm:col-span-5">
                <label
                  htmlFor="alias-canonical-name"
                  className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1"
                >
                  Canonical Section *
                </label>
                <input
                  id="alias-canonical-name"
                  type="text"
                  value={aliasForm.canonical_name}
                  onChange={(e) =>
                    setAliasForm((prev) => ({
                      ...prev,
                      canonical_name: e.target.value,
                    }))
                  }
                  placeholder="e.g. Quantitative Aptitude"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="sm:col-span-5">
                <label
                  htmlFor="alias-name-input"
                  className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1"
                >
                  Alias Name *
                </label>
                <input
                  id="alias-name-input"
                  type="text"
                  value={aliasForm.alias_name}
                  onChange={(e) =>
                    setAliasForm((prev) => ({
                      ...prev,
                      alias_name: e.target.value,
                    }))
                  }
                  placeholder="e.g. Numerical Ability"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
              <div className="sm:col-span-2 flex gap-1.5">
                <button
                  type="submit"
                  disabled={aliasSaving}
                  className="flex-1 px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold disabled:opacity-50"
                >
                  {aliasSaving ? "Saving..." : editingAliasId ? "Save" : "Add"}
                </button>
                {editingAliasId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingAliasId(null);
                      setAliasForm({ canonical_name: "", alias_name: "" });
                    }}
                    className="px-2 py-2 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-lg text-xs"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </form>

            <div className="flex-1 overflow-y-auto p-4 divide-y divide-gray-100 dark:divide-gray-700">
              {aliasesLoading ? (
                <div
                  className="space-y-2"
                  role="status"
                  aria-busy="true"
                  aria-label="Loading section aliases"
                >
                  {[0, 1, 2, 3].map((rowIdx) => (
                    <div
                      key={rowIdx}
                      className="flex items-center justify-between py-2"
                    >
                      <div
                        className="skeleton-enhanced h-4 w-48 rounded"
                        aria-hidden="true"
                      />
                      <div
                        className="skeleton-enhanced h-6 w-16 rounded"
                        aria-hidden="true"
                      />
                    </div>
                  ))}
                </div>
              ) : aliasesList.length === 0 ? (
                <p className="text-center text-sm text-gray-500 dark:text-gray-400 py-8">
                  No section aliases configured yet.
                </p>
              ) : (
                aliasesList.map((row) => (
                  <div
                    key={row.id}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-semibold text-gray-900 dark:text-white">
                        {row.alias_name}
                      </span>
                      <span className="text-gray-400">→</span>
                      <span className="px-2 py-0.5 rounded bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 text-xs font-medium">
                        {row.canonical_name}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit alias ${row.alias_name}`}
                        onClick={() => {
                          setEditingAliasId(row.id);
                          setAliasForm({
                            canonical_name: row.canonical_name || "",
                            alias_name: row.alias_name || "",
                          });
                        }}
                        className="p-1.5 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 rounded-lg"
                      >
                        <Edit className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete alias ${row.alias_name}`}
                        onClick={() => handleDeleteAlias(row.id)}
                        className="p-1.5 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </DialogSurface>
      )}
    </div>
  );
}

export default memo(SectionsManager);
