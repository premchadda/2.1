import { testLinkChanges } from "./assessmentEditorState.js";
import {
  AssessmentDetailsFields,
  AssessmentDifficultyField,
} from "./AssessmentDetailsFields";
import React, { useId, useMemo, useRef, useState } from "react";
import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { createPortal } from "react-dom";
import {
  X,
  Save,
  Clock,
  Layers,
  Search,
  Check,
  CheckSquare,
  FileText,
} from "lucide-react";
import SECTION_PRESETS from "../../../../shared/config/sectionPresets.js";
import { getSeriesId } from "./questionHelpers.js";
import {
  coerceArray,
  getEntityId,
  idsEqual,
  normalizeKey,
} from "../../../../shared/utils/questionHelpers";
import {
  getEligibleCategoryBranches,
  getCategoryPath,
  getCategoryPathLabel,
  getTestCategoryRecord,
  getTestStageIds,
  isTestCategoryEligible,
  resolveTestCategoryTabId,
} from "../../../../shared/utils/categoryHelpers.js";
import {
  getStagesForSeries,
  isStageInSeriesScope,
} from "./seriesStageScope.js";

const parseIdList = (value) =>
  coerceArray(value)
    .map((v) => String(v).trim())
    .filter(Boolean);

const toLocalDateTimeInput = (val) => {
  if (!val) return "";
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (Number.isNaN(d.getTime())) return str.slice(0, 16);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const TEST_CATEGORY_TABS = [
  { id: "mock-tests", label: "Mock Tests", icon: CheckSquare },
  { id: "pyp", label: "Previous Year Papers", icon: FileText },
  { id: "live-tests", label: "Live Tests", icon: Clock },
];

// ─── Cascading Category Dropdown ────────────────────────────────────────────
const MAX_CASCADE_DEPTH = 10;

const getCategoryParentId = (category) =>
  category?.parentId ?? category?.parent_id ?? "";

const getCategoryKey = (category) => String(getEntityId(category) || "");

export const CascadingCategorySelect = ({
  allSubCategories = [],
  flatTestCategories = [],
  value,
  onChange,
}) => {
  const subCatIdSet = useMemo(
    () => new Set(allSubCategories.map(getCategoryKey).filter(Boolean)),
    [allSubCategories],
  );

  const categoryLookup = useMemo(() => {
    const lookup = new Map();
    [...flatTestCategories, ...allSubCategories].forEach((category) => {
      const id = getCategoryKey(category);
      if (id && !lookup.has(id)) lookup.set(id, category);
    });
    return lookup;
  }, [allSubCategories, flatTestCategories]);

  const childrenByParent = useMemo(() => {
    const map = new Map();
    allSubCategories.forEach((category) => {
      const id = getCategoryKey(category);
      if (!id) return;
      const parentId = String(getCategoryParentId(category) ?? "");
      if (!map.has(parentId)) map.set(parentId, []);
      map.get(parentId).push(category);
    });
    return map;
  }, [allSubCategories]);

  const topLevelOptions = useMemo(() => {
    const roots = allSubCategories.filter((category) => {
      const parentId = String(getCategoryParentId(category) ?? "");
      return !parentId || !subCatIdSet.has(parentId);
    });
    // A fully cyclic dataset has no root; fall back to every row so the
    // cascade stays usable instead of rendering nothing.
    return roots.length > 0 ? roots : allSubCategories;
  }, [allSubCategories, subCatIdSet]);

  // Ancestor ids for the current value, root -> leaf. `visited` is the cycle
  // guard: a parent chain that loops back terminates instead of hanging.
  const levels = useMemo(() => {
    const ids = [];
    const visited = new Set();
    let currentId = String(value ?? "");
    while (currentId) {
      if (visited.has(currentId)) break;
      visited.add(currentId);
      const category = categoryLookup.get(currentId);
      if (!category) break;
      if (subCatIdSet.has(currentId)) ids.unshift(currentId);
      currentId = String(getCategoryParentId(category) ?? "");
    }
    return ids;
  }, [value, categoryLookup, subCatIdSet]);

  // One select per level actually present on the selected branch, capped at
  // MAX_CASCADE_DEPTH. A level's options are the children of the level above,
  // so any branch depth the data has can be navigated.
  const selectLevels = useMemo(() => {
    const result = [];
    let options = topLevelOptions;
    for (
      let index = 0;
      index < MAX_CASCADE_DEPTH && options.length > 0;
      index += 1
    ) {
      const selectedId = levels[index] || "";
      result.push({ index, options, selectedId });
      if (!selectedId) break;
      options = childrenByParent.get(selectedId) || [];
    }
    return result;
  }, [topLevelOptions, childrenByParent, levels]);

  const handleSelect = (levelIndex, selectedId) => {
    if (!selectedId) {
      onChange(levelIndex > 0 ? levels[levelIndex - 1] || "" : "");
      return;
    }
    onChange(selectedId);
  };

  const pathLabel = useMemo(() => {
    const fromFlat = getCategoryPathLabel(
      String(value ?? ""),
      flatTestCategories,
    );
    if (fromFlat && fromFlat !== "Not linked") return fromFlat;
    return (
      levels
        .map((id) => categoryLookup.get(id))
        .map((category) => category?.label || category?.name || category?.slug)
        .filter(Boolean)
        .join(" / ") || fromFlat
    );
  }, [value, flatTestCategories, levels, categoryLookup]);

  const selectCls =
    "w-full px-2.5 py-2 sm:py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-800 dark:text-white transition-all";

  return (
    <div className="space-y-2">
      {selectLevels.map(({ index, options, selectedId }) => (
        <div
          key={index}
          className={
            index === 0
              ? "space-y-1.5"
              : "border-l-2 border-indigo-200 dark:border-indigo-800 space-y-1.5"
          }
          style={
            index === 0
              ? undefined
              : { paddingLeft: `${Math.min(index, 8) * 12}px` }
          }
        >
          <select
            aria-label={`Subcategory level ${index + 1}`}
            value={selectedId}
            onChange={(e) => handleSelect(index, e.target.value)}
            className={selectCls}
          >
            <option value="">
              {`-- Select Subcategory (Level ${index + 1}) --`}
            </option>
            {options.map((cat) => {
              const id = getCategoryKey(cat);
              return (
                <option key={id} value={id}>
                  {cat.label || cat.name || id}
                </option>
              );
            })}
          </select>
        </div>
      ))}

      {value && (
        <p className="text-[11px] text-indigo-600 dark:text-indigo-400 font-medium">
          ✓ {pathLabel}
        </p>
      )}
    </div>
  );
};

// ─── Compact Section Picker Component ──────────────────────────────────────
export const CompactSectionPicker = ({
  availableSections = [],
  value = "",
  onChange,
  contextLabel,
}) => {
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  const selectedIds = useMemo(() => {
    return parseIdList(value).map(String);
  }, [value]);

  const { matchingSections, otherSections } = useMemo(() => {
    const matching = [];
    const other = [];

    const stageText = String(contextLabel || "").toLowerCase();

    const isSectionStageMatch = (sec) => {
      const secStageLower = String(
        sec.exam_stage || sec.stage_name || sec.paper || "",
      ).toLowerCase();
      const secNameLower = String(sec.name || "").toLowerCase();

      if (
        secStageLower &&
        (stageText.includes(secStageLower) || secStageLower.includes(stageText))
      ) {
        return true;
      }

      const isTier1Target =
        stageText.includes("tier-i") ||
        stageText.includes("tier 1") ||
        stageText.includes("tier i") ||
        stageText.includes("cbt-1") ||
        stageText.includes("cbt 1") ||
        stageText.includes("prelims") ||
        stageText.includes("paper-i") ||
        stageText.includes("paper 1");

      if (isTier1Target) {
        const isTier1Section =
          secNameLower.includes("general intelligence") ||
          secNameLower.includes("reasoning") ||
          secNameLower.includes("general awareness") ||
          secNameLower.includes("quantitative aptitude") ||
          secNameLower.includes("english comprehension") ||
          (secNameLower.includes("english") &&
            !secNameLower.includes("computer") &&
            (sec.expected_questions <= 25 || sec.expected_questions === 0));
        const isTier2Exclusive =
          secNameLower.includes("computer") ||
          secNameLower.includes("data entry") ||
          secNameLower.includes("dest") ||
          secNameLower.includes("statistics") ||
          secNameLower.includes("mathematical abilities");
        return isTier1Section && !isTier2Exclusive;
      }

      const isTier2Target =
        stageText.includes("tier-ii") ||
        stageText.includes("tier 2") ||
        stageText.includes("tier ii") ||
        stageText.includes("cbt-2") ||
        stageText.includes("cbt 2") ||
        stageText.includes("mains") ||
        stageText.includes("paper-ii") ||
        stageText.includes("paper 2");

      if (isTier2Target) {
        return (
          secNameLower.includes("mathematical abilities") ||
          secNameLower.includes("reasoning & general intelligence") ||
          secNameLower.includes("computer") ||
          secNameLower.includes("data entry") ||
          secNameLower.includes("dest") ||
          secNameLower.includes("statistics") ||
          (secNameLower.includes("english") && sec.expected_questions > 25) ||
          (secNameLower.includes("awareness") && sec.expected_questions > 0)
        );
      }

      return (
        sec.source === "test" ||
        sec.source === "series_stage" ||
        Boolean(sec.test_series_id) ||
        Boolean(sec.exam_id)
      );
    };

    availableSections.forEach((sec) => {
      if (isSectionStageMatch(sec)) {
        matching.push(sec);
      } else {
        other.push(sec);
      }
    });

    return {
      matchingSections: matching.length > 0 ? matching : availableSections,
      otherSections: matching.length > 0 ? other : [],
    };
  }, [availableSections, contextLabel]);

  const displayedList = useMemo(() => {
    let list = showAll
      ? [...matchingSections, ...otherSections]
      : matchingSections;
    if (search.trim()) {
      const q = search.toLowerCase().trim();
      list = list.filter(
        (s) =>
          (s.name || "").toLowerCase().includes(q) ||
          (s.exam_stage || "").toLowerCase().includes(q) ||
          (s.paper || "").toLowerCase().includes(q),
      );
    }
    return list;
  }, [matchingSections, otherSections, showAll, search]);

  const toggleSection = (id) => {
    const strId = String(id);
    const newSelected = selectedIds.includes(strId)
      ? selectedIds.filter((i) => i !== strId)
      : [...selectedIds, strId];
    onChange(newSelected.join(", "));
  };

  const selectAllDisplayed = () => {
    const newIds = new Set([
      ...selectedIds,
      ...displayedList.map((s) => String(s.id)),
    ]);
    onChange(Array.from(newIds).join(", "));
  };

  const deselectAll = () => {
    onChange("");
  };

  if (availableSections.length === 0) {
    return (
      <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs text-amber-800">
        No sections available for this exam scheme. Select an exam scheme below
        or create sections.
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between flex-wrap gap-1.5">
        <label className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300">
          Test Sections
          <span className="ml-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 px-2 py-0.5 rounded-full border border-indigo-100 dark:border-indigo-800">
            {selectedIds.length} selected
          </span>
        </label>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={selectAllDisplayed}
            className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 font-semibold cursor-pointer p-1"
          >
            Select All
          </button>
          <span className="text-gray-300 dark:text-gray-600">|</span>
          <button
            type="button"
            onClick={deselectAll}
            className="text-red-500 hover:text-red-700 dark:hover:text-red-400 font-semibold cursor-pointer p-1"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <div className="flex-1 relative">
          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Filter sections by name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter sections by name..."
            className="w-full pl-8 pr-3 py-2 sm:py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs outline-none focus:ring-2 focus:ring-indigo-500 bg-white dark:bg-gray-800 dark:text-white min-h-[38px] sm:min-h-0"
          />
        </div>

        {otherSections.length > 0 && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className={`px-3 py-2 sm:py-1.5 text-xs font-semibold rounded-lg border transition-all cursor-pointer whitespace-nowrap shrink-0 text-center ${
              showAll
                ? "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700"
                : "bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-300 dark:border-gray-700 hover:bg-gray-100"
            }`}
          >
            {showAll
              ? `Exam Linked (${matchingSections.length})`
              : `Show All (${availableSections.length})`}
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto p-1.5 border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50/50 dark:bg-gray-900/30 scrollbar-thin">
        {displayedList.map((sec) => {
          const isSelected = selectedIds.includes(String(sec.id));
          return (
            <div
              key={sec.id}
              onClick={() => toggleSection(sec.id)}
              className={`p-2.5 sm:p-2 rounded-lg border transition-all cursor-pointer flex items-center justify-between gap-2 min-h-[44px] ${
                isSelected
                  ? "bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-500 text-indigo-950 dark:text-indigo-200 shadow-sm"
                  : "bg-white dark:bg-gray-800 hover:bg-gray-100/70 dark:hover:bg-gray-700/60 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-all ${
                    isSelected
                      ? "bg-indigo-600 border-indigo-600 text-white"
                      : "border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900"
                  }`}
                >
                  {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                </div>
                <div className="min-w-0">
                  <p
                    className="text-xs font-bold truncate leading-tight"
                    title={sec.name}
                  >
                    {sec.name}
                  </p>
                  <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-gray-500 dark:text-gray-400 flex-wrap">
                    <span>⏱️ {sec.duration} min</span>
                    {sec.expected_questions > 0 && (
                      <span>• ❓ {sec.expected_questions} Qs</span>
                    )}
                    {sec.exam_stage && (
                      <span className="px-1 py-0.2 rounded bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 font-medium">
                        {sec.exam_stage}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              {sec.source === "series_stage" && (
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-green-100 dark:bg-green-950/50 text-green-700 dark:text-green-300 font-bold shrink-0">
                  Stage
                </span>
              )}
              {sec.source === "test" && (
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-indigo-100 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 font-bold shrink-0">
                  Test
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

// ─── TestFormModal Main Component ──────────────────────────────────────────
export default function TestFormModal({
  isOpen,
  onClose,
  onSubmit,
  formData,
  setFormData,
  editingId,
  contextLabel,
  saving,
  saveIssues = [],
  savedEditorForm,
  relationshipSummary,
  availableSections,
  sectionsLoading = false,
  allSubCategories = [],
  flatTestCategories = [],
  selectedPresetId,
  setSelectedPresetId,
  applySectionPreset,
  seriesList = [],
  selectedSeries = null,
  stages = [],
}) {
  const selectedScheme = SECTION_PRESETS.find(
    (entry) => entry.id === selectedPresetId,
  );
  // `tests.type` holds an access tier ("Pro"/"Free") on most rows, so the group
  // is resolved from isLive -> a valid `type` -> the linked category root.
  const selectedTabId = useMemo(
    () =>
      resolveTestCategoryTabId(
        {
          type: formData?.type,
          isLive: formData?.isLive,
          categoryId: formData?.testCategoryId,
        },
        flatTestCategories,
      ),
    [
      formData?.type,
      formData?.isLive,
      formData?.testCategoryId,
      flatTestCategories,
    ],
  );

  const seriesId =
    formData.testSeriesId || (!editingId ? getSeriesId(selectedSeries) : null);
  const savedSeriesMissing =
    Boolean(seriesId) &&
    !seriesList.some((entry) => idsEqual(getSeriesId(entry), seriesId));
  const seriesRecord = useMemo(
    () =>
      seriesList.find((entry) => idsEqual(getSeriesId(entry), seriesId)) ||
      (idsEqual(getSeriesId(selectedSeries), seriesId) ? selectedSeries : null),
    [seriesList, selectedSeries, seriesId],
  );
  const stageOptions = useMemo(
    () => getStagesForSeries(seriesRecord, stages),
    [seriesRecord, stages],
  );
  const stageIsOutOfScope =
    Boolean(formData.stageId) &&
    !isStageInSeriesScope(seriesRecord, formData.stageId, stages);
  const currentStageLabel = useMemo(() => {
    const match = stages.find((entry) =>
      idsEqual(getEntityId(entry), formData.stageId),
    );
    return (
      match?.name ||
      match?.title ||
      (formData.stageId ? `Stage #${formData.stageId}` : "")
    );
  }, [stages, formData.stageId]);
  const stageIds = useMemo(
    () => getTestStageIds(formData.stageId, formData.stageIds),
    [formData.stageId, formData.stageIds],
  );
  const eligibleBranches = useMemo(
    () =>
      getEligibleCategoryBranches(
        allSubCategories,
        flatTestCategories,
        seriesId,
        stageIds,
      ),
    [allSubCategories, flatTestCategories, seriesId, stageIds],
  );
  const category = formData.testCategoryId
    ? getTestCategoryRecord(formData.testCategoryId, flatTestCategories)
    : formData.isLive && !editingId
      ? flatTestCategories.find(
          (entry) => entry.slug === "live-tests" || entry.name === "Live Tests",
        )
      : null;
  const invalidCategory = !isTestCategoryEligible(
    category,
    seriesId,
    stageIds,
    flatTestCategories,
  );

  const changes = testLinkChanges(savedEditorForm, formData);
  const linksChanged = changes.series || changes.stages || changes.category;
  const blockCategory =
    invalidCategory && (!editingId || !savedEditorForm || linksChanged);

  const clearCategory = () =>
    setFormData((previous) => ({
      ...previous,
      testCategoryId: "",
      subCategoryLevel1: "",
      subCategoryLevel2: "",
      subCategoryLevel3: "",
      subCategoryLevel4: "",
    }));

  const titleId = useId();
  const submitRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const pending = saving || submitting;
  const close = () => {
    if (!pending && !submitRef.current) onClose();
  };

  if (!isOpen) return null;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (blockCategory || pending || submitRef.current) return;
    submitRef.current = true;
    setSubmitting(true);
    try {
      await onSubmit(formData);
    } finally {
      submitRef.current = false;
      setSubmitting(false);
    }
  };

  const modalContent = (
    <DialogSurface
      labelledBy={titleId}
      onDismiss={close}
      dismissDisabled={pending}
      closeOnBackdrop
      aria-busy={pending}
      className="fixed inset-0 z-[10000] bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto animate-fade-in"
    >
      <div
        className={`bg-white dark:bg-gray-800 rounded-t-2xl sm:rounded-2xl w-full ${editingId && relationshipSummary ? "max-w-5xl" : "max-w-3xl"} max-h-[min(94vh,94dvh)] sm:max-h-[90vh] overflow-hidden flex flex-col shadow-2xl border border-gray-200 dark:border-gray-700`}
      >
        <div className="px-4 py-3 sm:px-6 sm:py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50/75 dark:bg-gray-800/75 shrink-0">
          <div className="min-w-0 pr-2">
            <div className="flex items-center gap-2">
              <h2
                id={titleId}
                className="text-base sm:text-lg font-bold text-gray-900 dark:text-white"
              >
                {editingId ? "Edit Test" : "Create Test"}
              </h2>
              {editingId && formData.expectedVersion != null && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-indigo-50 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800">
                  v{formData.expectedVersion}
                </span>
              )}
            </div>
            {contextLabel && (
              <p
                className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate max-w-[240px] sm:max-w-md"
                title={contextLabel}
              >
                {contextLabel}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={close}
            disabled={pending}
            aria-label="Close test form"
            className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors text-gray-500 dark:text-gray-400 min-w-[40px] min-h-[40px] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex-1 flex flex-col min-h-0 overflow-hidden"
        >
          <fieldset
            disabled={pending}
            className="m-0 border-0 flex-1 min-w-0 overflow-y-auto p-3.5 sm:p-6 min-h-0 pb-16 sm:pb-6"
          >
            <div
              className={
                editingId && relationshipSummary
                  ? "grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 items-start"
                  : "space-y-4 sm:space-y-5"
              }
            >
              <div
                className={`${editingId && relationshipSummary ? "md:col-span-2" : ""} space-y-4 sm:space-y-5`}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                  {(seriesList.length > 0 || savedSeriesMissing) && (
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="test-series"
                        className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Test Series *
                      </label>
                      <select
                        id="test-series"
                        required={!editingId}
                        value={seriesId || ""}
                        onChange={(e) => {
                          const nextSeriesId = e.target.value;
                          const nextSeries =
                            seriesList.find((entry) =>
                              idsEqual(getSeriesId(entry), nextSeriesId),
                            ) || null;
                          const nextStageOptions = getStagesForSeries(
                            nextSeries,
                            stages,
                          );
                          const isStageAvailable = (id) =>
                            nextStageOptions.some((stage) =>
                              idsEqual(getEntityId(stage), id),
                            );
                          setFormData((previous) => ({
                            ...previous,
                            testSeriesId: nextSeriesId,
                            stageId: isStageAvailable(previous.stageId)
                              ? previous.stageId
                              : "",
                            stageIds: getTestStageIds(
                              previous.stageId,
                              previous.stageIds,
                            )
                              .filter(isStageAvailable)
                              .join(", "),
                          }));
                        }}
                        className="w-full px-3 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none transition-all text-xs sm:text-sm bg-white dark:bg-gray-900 dark:text-white min-h-[40px] sm:min-h-0"
                      >
                        <option
                          value=""
                          disabled={Boolean(editingId && seriesId)}
                        >
                          {editingId
                            ? "No saved test series"
                            : "Select Test Series..."}
                        </option>
                        {savedSeriesMissing && (
                          <option value={seriesId}>
                            Saved series #{seriesId} (unavailable)
                          </option>
                        )}
                        {seriesList.map((s) => (
                          <option key={getSeriesId(s)} value={getSeriesId(s)}>
                            {s.title || s.name || s.slug}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {(stageOptions.length > 0 || formData.stageId) && (
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="test-stage"
                        className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        Stage
                      </label>
                      <select
                        id="test-stage"
                        value={formData.stageId || ""}
                        onChange={(e) =>
                          setFormData((previous) => ({
                            ...previous,
                            stageId: e.target.value,
                            stageIds: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none transition-all text-xs sm:text-sm bg-white dark:bg-gray-900 dark:text-white min-h-[40px] sm:min-h-0"
                      >
                        <option value="">No specific stage</option>
                        {stageIsOutOfScope && (
                          <option value={String(formData.stageId)}>
                            {currentStageLabel} (not linked to this series)
                          </option>
                        )}
                        {stageOptions.map((st) => {
                          const sid = String(getEntityId(st) || "");
                          return (
                            <option key={sid} value={sid}>
                              {st.name || st.title || `Stage #${sid}`}
                            </option>
                          );
                        })}
                      </select>
                      {stageIsOutOfScope && (
                        <p
                          role="alert"
                          className="mt-1 text-xs text-amber-600 dark:text-amber-400"
                        >
                          This stage is not linked to the selected test series.
                          {editingId && savedEditorForm && !linksChanged
                            ? " The saved link will stay unchanged unless you edit it."
                            : " Choose a valid stage or clear it before saving."}
                        </p>
                      )}
                    </div>
                  )}

                  <AssessmentDetailsFields
                    title={formData.title}
                    description={formData.description}
                    titlePlaceholder="e.g. SSC CGL Tier-I Full Mock Test 1"
                    onTitle={(title) =>
                      setFormData((previous) => {
                        const isAutoSlug =
                          !editingId &&
                          (!previous.isCustomSlug ||
                            !previous.slug ||
                            previous.slug === normalizeKey(previous.title));
                        return {
                          ...previous,
                          title,
                          slug: isAutoSlug
                            ? normalizeKey(title)
                            : previous.slug,
                        };
                      })
                    }
                    onDescription={(description) =>
                      setFormData((previous) => ({ ...previous, description }))
                    }
                  />

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="slug-url"
                      className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Slug (URL)
                    </label>
                    <input
                      id="slug-url"
                      value={formData.slug}
                      onChange={(e) => {
                        const val = e.target.value
                          .toLowerCase()
                          .replace(/[^a-z0-9-]+/g, "-");
                        setFormData((prev) => ({
                          ...prev,
                          slug: val,
                          isCustomSlug: true,
                        }));
                      }}
                      className="w-full px-3 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none transition-all font-mono text-xs sm:text-sm bg-white dark:bg-gray-900 dark:text-white min-h-[40px] sm:min-h-0"
                      placeholder="auto-generated-from-title"
                    />

                    <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1 break-all">
                      URL Slug:{" "}
                      <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                        {formData.slug ||
                          normalizeKey(formData.title) ||
                          "auto-generated-slug"}
                      </span>
                    </p>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs sm:text-sm font-bold text-gray-700 dark:text-gray-300 mb-1.5">
                      Test Category *
                    </label>
                    <div className="flex min-w-0 flex-wrap items-center gap-2 pb-1 [&>button]:min-h-9 [&>button]:max-w-full">
                      {TEST_CATEGORY_TABS.map((tab) => {
                        const isSelected = selectedTabId === tab.id;
                        const TabIcon = tab.icon;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => {
                              const isLive = tab.id === "live-tests";
                              setFormData((prev) => ({
                                ...prev,
                                type: tab.id,
                                isLive,
                                testCategoryId: "",
                                subCategoryLevel1: "",
                                subCategoryLevel2: "",
                                subCategoryLevel3: "",
                                subCategoryLevel4: "",
                              }));
                            }}
                            className={`px-3 sm:px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all text-center whitespace-nowrap shrink-0 ${
                              isSelected
                                ? "bg-indigo-600 text-white border-indigo-600 shadow-xs ring-2 ring-indigo-500/20"
                                : "bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:border-indigo-300 dark:hover:border-indigo-600"
                            }`}
                          >
                            <TabIcon className="w-3.5 h-3.5 shrink-0" />
                            <span>{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    {formData.isComingSoon && (
                      <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                        Published Coming Soon announcements hide questions,
                        marks and exam duration. Live event dates are visible,
                        and registrations can open early. Untick Coming Soon and save only when the paper
                        is ready.
                      </p>
                    )}
                    {formData.isLive && (
                      <p className="text-[11px] text-gray-600 dark:text-gray-400 mt-1">
                        Live is a scheduled delivery mode. Choose the Full Mock,
                        Sectional or Mini Test format in the subcategory below.
                        Drafts remain private until scheduled or published.
                      </p>
                    )}
                    {editingId && !selectedTabId && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                        No category group resolved from this test — pick one to
                        set it.
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                      Test Subcategory
                    </label>
                    <CascadingCategorySelect
                      allSubCategories={eligibleBranches}
                      flatTestCategories={flatTestCategories}
                      value={formData.testCategoryId || ""}
                      onChange={(selectedId) => {
                        if (!selectedId) {
                          clearCategory();
                          return;
                        }
                        const subIds = new Set(
                          allSubCategories.map((c) =>
                            String(getEntityId(c) || ""),
                          ),
                        );
                        const path = getCategoryPath(
                          selectedId,
                          flatTestCategories,
                        ).filter((p) =>
                          subIds.has(String(getEntityId(p) || "")),
                        );
                        setFormData({
                          ...formData,
                          testCategoryId: selectedId,
                          subCategoryLevel1: path[0]
                            ? String(getEntityId(path[0]) || "")
                            : "",
                          subCategoryLevel2: path[1]
                            ? String(getEntityId(path[1]) || "")
                            : "",
                          subCategoryLevel3: path[2]
                            ? String(getEntityId(path[2]) || "")
                            : "",
                          subCategoryLevel4: path[3]
                            ? String(getEntityId(path[3]) || "")
                            : "",
                        });
                      }}
                    />
                    {allSubCategories.length > 0 &&
                      eligibleBranches.length === 0 && (
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                          No subcategories are available for this series and
                          stage.
                        </p>
                      )}
                    {editingId && formData.testCategoryId && !category && (
                      <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                        Saved category #{formData.testCategoryId} is unavailable
                        in this list. It stays linked until you replace or clear
                        it.
                        <button
                          type="button"
                          className="ml-2 underline"
                          onClick={clearCategory}
                        >
                          Clear saved category
                        </button>
                      </p>
                    )}
                    {invalidCategory && (
                      <p
                        role="alert"
                        className="mt-1 text-xs text-red-600 dark:text-red-400"
                      >
                        This category is unavailable for the selected series and
                        stages.
                        {!blockCategory &&
                          " The saved link will stay unchanged on this edit."}
                        {formData.testCategoryId && (
                          <button
                            type="button"
                            className="ml-2 underline"
                            onClick={clearCategory}
                          >
                            Clear category
                          </button>
                        )}
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    {sectionsLoading ||
                    (editingId && !formData.sectionsLoaded) ? (
                      <p
                        role="status"
                        className="text-sm text-gray-600 dark:text-gray-300"
                      >
                        {sectionsLoading
                          ? "Loading saved sections…"
                          : "Could not verify saved sections. Reopen the form to retry. Other edits will leave section links unchanged."}
                      </p>
                    ) : (
                      <CompactSectionPicker
                        availableSections={availableSections}
                        value={formData.sectionIds}
                        onChange={(newSectionIds) =>
                          setFormData((previous) => ({
                            ...previous,
                            sectionIds: newSectionIds,
                            sectionsEdited: true,
                          }))
                        }
                        contextLabel={contextLabel}
                      />
                    )}

                    {editingId && (
                      <div className="mt-3 p-3 bg-gray-50 dark:bg-gray-900/40 rounded-xl border border-gray-200 dark:border-gray-700">
                        <label
                          htmlFor="exam-scheme"
                          className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1.5"
                        >
                          Exam Scheme:
                        </label>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <select
                            id="exam-scheme"
                            value={selectedPresetId}
                            onChange={(e) =>
                              setSelectedPresetId(e.target.value)
                            }
                            className="flex-1 px-2.5 py-2 sm:py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-indigo-500 outline-none transition-all text-left whitespace-normal break-words bg-white dark:bg-gray-800 dark:text-white"
                            style={{
                              textOverflow: "unset",
                              whiteSpace: "normal",
                            }}
                          >
                            {SECTION_PRESETS.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.label} — {p.description}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={applySectionPreset}
                            disabled={
                              saving ||
                              sectionsLoading ||
                              !formData.sectionsLoaded ||
                              formData.sectionsEdited
                            }
                            title={
                              formData.sectionsEdited
                                ? "Save section changes before applying a preset"
                                : undefined
                            }
                            className="px-3.5 py-2 sm:py-1.5 bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 rounded-lg text-xs sm:text-sm hover:bg-gray-800 dark:hover:bg-white disabled:opacity-50 transition-colors w-full sm:w-auto text-center font-medium shrink-0"
                          >
                            Apply to Test
                          </button>
                        </div>
                        {selectedScheme?.source && (
                          <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                            {selectedScheme.timingMode === "shared" &&
                              `Set the test duration to ${selectedScheme.paperDurationMinutes} min with sectional timing off. `}
                            <a
                              href={selectedScheme.source}
                              target="_blank"
                              rel="noreferrer"
                              className="underline"
                            >
                              Official notice
                            </a>
                            {selectedScheme.syllabusReference &&
                              ` · ${selectedScheme.syllabusReference}`}
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {[
                    ["duration", "Duration (minutes)", 1, "1"],
                    ["passingMarks", "Passing Marks", 0, "1"],
                    ["negativeMarking", "Negative Marking", 0, "0.5"],
                  ].map(([key, label, min, step]) => (
                    <div key={key}>
                      <label
                        htmlFor={`test-form-${key}`}
                        className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                      >
                        {label}
                      </label>
                      <input
                        id={`test-form-${key}`}
                        aria-label={label}
                        type="number"
                        min={min}
                        step={step}
                        value={formData[key] ?? ""}
                        onChange={(e) =>
                          setFormData({ ...formData, [key]: e.target.value })
                        }
                        className="w-full px-3 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none transition-all text-xs sm:text-sm bg-white dark:bg-gray-900 dark:text-white min-h-[40px] sm:min-h-0"
                      />
                    </div>
                  ))}

                  {editingId && (
                    <>
                      <div>
                        <label
                          htmlFor="total-questions-auto"
                          className="block text-xs sm:text-sm font-medium text-gray-400 dark:text-gray-500 mb-1"
                        >
                          Total Questions (Auto)
                        </label>
                        <input
                          id="total-questions-auto"
                          readOnly
                          value={formData.totalQuestions || 0}
                          className="w-full px-3 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-900/60 rounded-lg outline-none text-gray-500 cursor-not-allowed text-xs sm:text-sm min-h-[40px] sm:min-h-0"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="total-marks-auto"
                          className="block text-xs sm:text-sm font-medium text-gray-400 dark:text-gray-500 mb-1"
                        >
                          Total Marks (Auto)
                        </label>
                        <input
                          id="total-marks-auto"
                          readOnly
                          value={formData.totalMarks || 0}
                          className="w-full px-3 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-900/60 rounded-lg outline-none text-gray-500 cursor-not-allowed text-xs sm:text-sm min-h-[40px] sm:min-h-0"
                        />
                      </div>
                    </>
                  )}

                  <AssessmentDifficultyField
                    value={formData.difficulty}
                    onChange={(difficulty) =>
                      setFormData((previous) => ({ ...previous, difficulty }))
                    }
                  />

                  {formData.isLive && (
                    <div className="sm:col-span-2 p-3.5 sm:p-4 bg-red-50/60 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40 rounded-xl space-y-3">
                      <div className="flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse"></span>
                        <h4 className="text-xs font-bold text-red-900 dark:text-red-300 uppercase tracking-wider">
                          Live Test Schedule & Availability Window
                        </h4>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label
                            htmlFor="live-start-time-available-from"
                            className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1"
                          >
                            Live Start Time (Available From) *
                          </label>
                          <input
                            id="live-start-time-available-from"
                            type="datetime-local"
                            value={toLocalDateTimeInput(formData.scheduledAt)}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                scheduledAt: e.target.value,
                              })
                            }
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-red-500 outline-none text-xs bg-white dark:bg-gray-900 dark:text-white min-h-[40px] sm:min-h-0"
                          />

                          <p className="text-[10px] text-gray-500 dark:text-gray-400 mt-1">
                            Exact date & time when the live test becomes active
                          </p>
                        </div>
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label
                              htmlFor="live-end-time-available-until"
                              className="block text-xs font-bold text-gray-700 dark:text-gray-300"
                            >
                              Live End Time (Available Until)
                            </label>
                            {formData.scheduledEnd && (
                              <button
                                type="button"
                                onClick={() =>
                                  setFormData({
                                    ...formData,
                                    scheduledEnd: "",
                                  })
                                }
                                className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                          <input
                            id="live-end-time-available-until"
                            type="datetime-local"
                            value={toLocalDateTimeInput(formData.scheduledEnd)}
                            onChange={(e) =>
                              setFormData({
                                ...formData,
                                scheduledEnd: e.target.value,
                              })
                            }
                            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-red-500 outline-none text-xs bg-white dark:bg-gray-900 dark:text-white min-h-[40px] sm:min-h-0"
                          />

                          <p className="text-[10px] text-gray-500 dark:text-gray-400 mt-1">
                            When the live contest window closes
                          </p>
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="tags"
                      className="block text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Tags
                    </label>
                    <input
                      id="tags"
                      value={formData.tags}
                      onChange={(e) =>
                        setFormData({ ...formData, tags: e.target.value })
                      }
                      className="w-full px-3 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none transition-all text-xs sm:text-sm bg-white dark:bg-gray-900 dark:text-white min-h-[40px] sm:min-h-0"
                      placeholder="comma, separated, tags"
                    />
                  </div>
                </div>

                <div className="pt-3 sm:pt-4 border-t border-gray-200 dark:border-gray-700">
                  <h4 className="text-xs font-bold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2.5">
                    Timer Mode & Visibility Access
                  </h4>
                  <div className="grid grid-cols-1 xs:grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-3">
                    {[
                      ["hasSectionalTiming", "⏱️ Sectional Timing"],
                      ["isPro", "⭐ Pro Pass Required"],
                      ["isComingSoon", "🚀 Coming Soon"],
                      ["isLive", "🔴 Live Test"],
                    ].map(([key, label]) => (
                      <label
                        key={key}
                        className="flex items-center gap-2.5 cursor-pointer group bg-gray-50 hover:bg-gray-100 dark:bg-gray-750 dark:hover:bg-gray-700 p-2.5 sm:px-3 sm:py-2 rounded-xl border border-gray-200 dark:border-gray-700 transition-all min-h-[42px]"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(formData[key])}
                          onChange={(e) => {
                            const updates = { [key]: e.target.checked };
                            if (key === "isLive") {
                              updates.type = e.target.checked
                                ? "live-tests"
                                : "mock-tests";
                            }
                            setFormData({ ...formData, ...updates });
                          }}
                          className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer shrink-0"
                        />

                        <span className="text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-200 group-hover:text-gray-900 dark:group-hover:text-white transition-colors select-none">
                          {label}
                        </span>
                      </label>
                    ))}
                  </div>

                  <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="timing-mode"
                        className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1"
                      >
                        Timing Mode
                      </label>
                      <select
                        id="timing-mode"
                        value={formData.timingMode || ""}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            timingMode: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                      >
                        <option value="">Auto (use Sectional Timing)</option>
                        <option value="overall">Overall (one timer)</option>
                        <option value="sectional">Sectional</option>
                        <option value="part">Part-wise</option>
                        <option value="module">Module-wise</option>
                        <option value="session">Session-wise</option>
                        <option value="mixed">Mixed</option>
                        <option value="untimed">Untimed (practice)</option>
                      </select>
                    </div>
                    <div>
                      <label
                        htmlFor="navigation-mode"
                        className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1"
                      >
                        Navigation
                      </label>
                      <select
                        id="navigation-mode"
                        value={formData.navigationMode || "free"}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            navigationMode: e.target.value,
                          }))
                        }
                        className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none"
                      >
                        <option value="free">Free (back and forward)</option>
                        <option value="forward_only">Forward only</option>
                        <option value="locked">Locked (no revisits)</option>
                      </select>
                    </div>
                    {[
                      ["sectionTimeShared", "Share section time"],
                      ["autoSubmit", "Auto-submit expired sections"],
                    ].map(([key, label]) => (
                      <label
                        key={key}
                        className="flex items-center gap-2.5 cursor-pointer bg-gray-50 hover:bg-gray-100 dark:bg-gray-750 dark:hover:bg-gray-700 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 transition-all"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(formData[key])}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              [key]: e.target.checked,
                            }))
                          }
                          className="rounded border-gray-300 text-indigo-600 focus:ring-indigo-500 w-4 h-4 cursor-pointer shrink-0"
                        />
                        <span className="text-xs sm:text-sm font-medium text-gray-700 dark:text-gray-200 select-none">
                          {label}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              {editingId && relationshipSummary && (
                <div className="md:col-span-1 md:sticky md:top-0">
                  <div className="rounded-xl border border-indigo-100 dark:border-indigo-900/50 bg-indigo-50/40 dark:bg-indigo-950/20 p-3.5 sm:p-4 shadow-sm">
                    <div className="flex items-center gap-2 mb-3 sm:mb-4 border-b border-indigo-100/55 dark:border-indigo-900/30 pb-2.5">
                      <Layers className="w-4.5 h-4.5 text-indigo-600 dark:text-indigo-400" />
                      <h3 className="text-xs sm:text-sm font-bold text-indigo-900 dark:text-indigo-300">
                        Linked Relationships
                      </h3>
                    </div>
                    <div className="space-y-2.5 sm:space-y-3.5">
                      {[
                        ["Test Series", relationshipSummary.series],
                        ["Stage", relationshipSummary.stage],
                        ["Test Category", relationshipSummary.testCategory],
                        [
                          "Test Subcategory",
                          relationshipSummary.testSubcategory,
                        ],

                        ["Test Sections", relationshipSummary.sections],
                      ].map(([label, value]) => (
                        <div
                          key={label}
                          className="rounded-lg border border-white/90 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2 sm:px-3.5 sm:py-3 shadow-sm"
                        >
                          <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                            {label}
                          </div>
                          <div className="mt-0.5 sm:mt-1 text-xs font-bold text-gray-800 dark:text-gray-200 break-words leading-relaxed">
                            {value || "Not linked"}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </fieldset>

          {saveIssues.length > 0 && (
            <ul
              role="alert"
              aria-label="Test save issues"
              className="max-h-24 list-disc overflow-auto bg-amber-50 py-2 pl-8 pr-4 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100"
            >
              {saveIssues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
          <div className="px-3.5 py-3 sm:px-6 bg-white/95 dark:bg-gray-800/95 backdrop-blur-md border-t border-gray-200 dark:border-gray-700 grid grid-cols-2 sm:flex sm:justify-end gap-2.5 sm:gap-3 shrink-0 sticky bottom-0 z-10">
            <button
              type="button"
              onClick={close}
              disabled={pending}
              className="flex-1 sm:flex-none px-4 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors text-xs sm:text-sm font-semibold text-gray-700 dark:text-gray-300 text-center"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={pending || blockCategory}
              className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-5 py-2.5 sm:py-2 bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-50 transition-all text-xs sm:text-sm font-bold shadow-xs text-center"
            >
              <Save className="w-4 h-4" />
              {pending
                ? "Saving..."
                : `${editingId ? "Update" : "Create"} Test`}
            </button>
          </div>
        </form>
      </div>
    </DialogSurface>
  );

  return typeof document !== "undefined"
    ? createPortal(modalContent, document.body)
    : modalContent;
}
