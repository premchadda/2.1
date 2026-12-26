import { Link } from "react-router-dom";
import { similarPracticeHref } from "../../../shared/utils/similarPractice.js";
import { getActiveManagedDialog } from "@trstprep/shared-hooks/useAccessibleDialog.js";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  XCircle,
  MinusCircle,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  RotateCcw,
} from "lucide-react";
import MathRenderer from "../../../shared/components/MathRenderer";
import PassagePanel from "../../../shared/components/PassagePanel";
import QuestionDirections from "../../../shared/components/QuestionDirections";
import { getLocalizedField } from "../../../shared/lib/language";
import {
  isAttemptAnswerBlank,
  matchesTypedAnswer,
} from "../../../shared/utils/attemptAnswers.js";

const normalizeOptionIdx = (val) => {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const s = String(val).trim();
  if (/^[A-Za-z]$/.test(s)) return s.toUpperCase().charCodeAt(0) - 65;
  return /^-?\d+$/.test(s) ? Number(s) : null;
};

const stripMarkup = (raw = "") =>
  String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const formatQuestionTimeMMSS = (rawSeconds) => {
  const sec = Math.max(0, Math.round(Number(rawSeconds || 0)));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}s`;
};

const getTimePaceMeta = (timeTaken, status, idealSec) => {
  const safeIdeal = Math.max(10, Number(idealSec || 36));
  if (timeTaken <= 0) {
    if (status === "skipped") {
      return {
        emoji: "⏱️",
        label: "",
        showZeroTime: true,
        badgeCls:
          "bg-slate-200/85 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300/80 dark:border-slate-700",
      };
    }
    return {
      emoji: "⏱️",
      label: "—",
      showZeroTime: false,
      badgeCls:
        "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700",
    };
  }
  if (timeTaken <= safeIdeal * 0.75) {
    return {
      emoji: "⚡",
      label: "Fast",
      showZeroTime: true,
      badgeCls:
        "bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60",
    };
  }
  if (timeTaken <= safeIdeal * 1.25) {
    return {
      emoji: "✅",
      label: "Within Avg",
      showZeroTime: true,
      badgeCls:
        "bg-sky-50/90 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-800/60",
    };
  }
  return {
    emoji: "⏳",
    label: "Late",
    showZeroTime: true,
    badgeCls:
      "bg-amber-50/90 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60",
  };
};

const toIdSet = (val) => {
  const arr = Array.isArray(val) ? val : val != null && val !== "" ? [val] : [];
  return new Set(
    arr
      .map((item) => (item == null ? "" : String(item).trim()))
      .filter(Boolean),
  );
};

const toIndexSet = (val) => {
  const arr = Array.isArray(val) ? val : val != null && val !== "" ? [val] : [];
  return new Set(arr.map(normalizeOptionIdx).filter((v) => v !== null));
};

const classifyQuestion = (q) => {
  const userAns =
    q.userAnswer ??
    q.selectedOption ??
    q.user_answer ??
    q.userChoice ??
    (Array.isArray(q.selectedOptionIds) && q.selectedOptionIds.length > 0
      ? q.selectedOptionIds
      : q.selectedOptionId);
  const isSkipped = isAttemptAnswerBlank(q, userAns);
  if (isSkipped) return "skipped";

  if (typeof q.isCorrect === "boolean") {
    return q.isCorrect ? "correct" : "wrong";
  }
  if (typeof q.is_correct === "boolean") {
    return q.is_correct ? "correct" : "wrong";
  }

  const selIds = toIdSet(
    q.selectedOptionIds ??
      q.selected_option_ids ??
      q.selectedOptionId ??
      q.selected_option_id,
  );
  const corIds = toIdSet(
    q.correctOptionIds ??
      q.correct_option_ids ??
      q.correctOptionId ??
      q.correct_option_id,
  );
  if (selIds.size > 0 && corIds.size > 0) {
    const exact =
      selIds.size === corIds.size && [...selIds].every((id) => corIds.has(id));
    return exact ? "correct" : "wrong";
  }

  const correctAns =
    q.correctOption ??
    q.correct_option ??
    q.correct_option_id ??
    q.correctOptionId ??
    q.correctAnswer ??
    q.correct_answer ??
    q.correct ??
    q.answer;

  if (correctAns !== undefined && correctAns !== null) {
    const typedMatch = matchesTypedAnswer(q, userAns, correctAns);
    if (typedMatch !== null) return typedMatch ? "correct" : "wrong";

    if (Array.isArray(userAns) || Array.isArray(correctAns)) {
      const sel = (Array.isArray(userAns) ? userAns : [userAns])
        .map(normalizeOptionIdx)
        .filter((v) => v !== null)
        .sort((a, b) => a - b);
      const cor = (Array.isArray(correctAns) ? correctAns : [correctAns])
        .map(normalizeOptionIdx)
        .filter((v) => v !== null)
        .sort((a, b) => a - b);
      const exact =
        sel.length === cor.length && sel.every((v, idx) => v === cor[idx]);
      return exact ? "correct" : "wrong";
    }

    const uIdx = normalizeOptionIdx(userAns);
    const cIdx = normalizeOptionIdx(correctAns);
    if (uIdx !== null && cIdx !== null) {
      return uIdx === cIdx ? "correct" : "wrong";
    }
  }
  return "wrong";
};

const normalizeDifficultyLabel = (raw) => {
  const s = String(raw || "")
    .trim()
    .toLowerCase();
  if (!s) return null;
  if (s.includes("easy")) return "Easy";
  if (s.includes("hard") || s.includes("difficult")) return "Hard";
  if (s.includes("med") || s.includes("moderate")) return "Medium";
  return null;
};

export default function TestMobileSolutionsCard({
  questions = [],
  language = "en",
  avgQuestionTimeSec = 36,
  sourceAttemptId,
}) {
  const [sectionFilter, setSectionFilter] = useState("all");
  const [selectedStatuses, setSelectedStatuses] = useState([]);
  const [selectedDifficulties, setSelectedDifficulties] = useState([]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [expandedKey, setExpandedKey] = useState(null);
  const filterWrapperRef = useRef(null);

  useEffect(() => {
    if (!filterOpen) return undefined;
    const handleOutside = (e) => {
      if (
        filterWrapperRef.current &&
        !filterWrapperRef.current.contains(e.target)
      ) {
        setFilterOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.defaultPrevented || getActiveManagedDialog(document)) return;
      if (e.key === "Escape") setFilterOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [filterOpen]);

  const enriched = useMemo(() => {
    return (questions || []).map((q, idx) => {
      const displayNumber = q.originalIndex || q.questionNumber || idx + 1;
      const status = classifyQuestion(q);
      const section = String(q.section || q.subject || "General");
      const difficulty = normalizeDifficultyLabel(q.difficulty);
      const rawText =
        getLocalizedField(q.text || q.questionText || q.question, language) ||
        `Question ${displayNumber}`;
      const preview = stripMarkup(rawText) || `Question ${displayNumber}`;
      const timeTaken = Number(q.timeTaken ?? q.timeSpent ?? 0);
      const qAvgSec = Number(
        q.avgTime || q.averageTime || q.idealTime || avgQuestionTimeSec || 36,
      );
      const paceMeta = getTimePaceMeta(timeTaken, status, qAvgSec);
      return {
        q,
        key: String(q.id || q._id || idx),
        displayNumber,
        status,
        section,
        difficulty,
        preview,
        timeTaken,
        paceMeta,
      };
    });
  }, [questions, language, avgQuestionTimeSec]);

  const counts = useMemo(() => {
    let correct = 0;
    let wrong = 0;
    let skipped = 0;
    const sectionCounts = new Map();
    const diffCounts = new Map();

    for (const item of enriched) {
      if (item.status === "correct") correct += 1;
      else if (item.status === "wrong") wrong += 1;
      else skipped += 1;

      sectionCounts.set(
        item.section,
        (sectionCounts.get(item.section) || 0) + 1,
      );
      if (item.difficulty) {
        diffCounts.set(
          item.difficulty,
          (diffCounts.get(item.difficulty) || 0) + 1,
        );
      }
    }

    const diffOrder = ["Easy", "Medium", "Hard"];
    const difficulties = diffOrder
      .filter((d) => diffCounts.has(d))
      .map((d) => [d, diffCounts.get(d)]);

    return {
      all: enriched.length,
      correct,
      wrong,
      skipped,
      sections: Array.from(sectionCounts.entries()),
      difficulties,
    };
  }, [enriched]);

  const filtered = useMemo(() => {
    return enriched.filter((item) => {
      if (sectionFilter !== "all" && item.section !== sectionFilter) {
        return false;
      }
      if (
        selectedStatuses.length > 0 &&
        !selectedStatuses.includes(item.status)
      ) {
        return false;
      }
      if (
        selectedDifficulties.length > 0 &&
        (!item.difficulty || !selectedDifficulties.includes(item.difficulty))
      ) {
        return false;
      }
      return true;
    });
  }, [enriched, sectionFilter, selectedStatuses, selectedDifficulties]);

  const toggleStatus = (statusId) => {
    setSelectedStatuses((prev) =>
      prev.includes(statusId)
        ? prev.filter((s) => s !== statusId)
        : [...prev, statusId],
    );
  };

  const toggleDifficulty = (diffLabel) => {
    setSelectedDifficulties((prev) =>
      prev.includes(diffLabel)
        ? prev.filter((d) => d !== diffLabel)
        : [...prev, diffLabel],
    );
  };

  const activeFilterCount =
    selectedStatuses.length + selectedDifficulties.length;

  const resetDropdownFilters = () => {
    setSelectedStatuses([]);
    setSelectedDifficulties([]);
  };

  const resetAllFilters = () => {
    setSectionFilter("all");
    resetDropdownFilters();
  };

  const statusOptions = [
    {
      id: "correct",
      label: "Correct",
      count: counts.correct,
      dotCls: "bg-emerald-500",
      textCls: "text-emerald-700 dark:text-emerald-300",
    },
    {
      id: "wrong",
      label: "Wrong",
      count: counts.wrong,
      dotCls: "bg-rose-500",
      textCls: "text-rose-700 dark:text-rose-300",
    },
    {
      id: "skipped",
      label: "Skipped",
      count: counts.skipped,
      dotCls: "bg-slate-300 dark:bg-slate-500 border border-slate-400/60",
      textCls: "text-slate-700 dark:text-slate-200",
    },
  ];

  return (
    <section
      data-testid="mobile-solution-card"
      aria-label="Mobile Question Solutions"
      className="w-full bg-white dark:bg-slate-900 rounded-none sm:rounded-2xl border-x-0 border-t-0 border-b sm:border border-slate-200/80 dark:border-slate-800 shadow-sm"
    >
      {/* Top Control Row: Sticks cleanly at top-0 when scrolling questions — Horizontally Scrollable Sections (Left) + Multi-Select Filter Dropdown (Right) */}
      <div
        data-testid="sol-controls-bar"
        className="sticky top-0 z-30 px-2.5 sm:px-3.5 py-2 border-b border-slate-200/75 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xs rounded-t-none sm:rounded-t-2xl flex items-center gap-2"
      >
        {/* Scrollable Section Tabs (Left to Right) */}
        <div
          data-testid="sol-section-tabs"
          className="scroll-x-mobile flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto whitespace-nowrap py-0.5"
        >
          <button
            type="button"
            data-testid="sol-section-tab-all"
            aria-pressed={sectionFilter === "all"}
            onClick={() => setSectionFilter("all")}
            className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer tabular-nums ${
              sectionFilter === "all"
                ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-300"
            }`}
          >
            All Sections ({counts.all})
          </button>

          {counts.sections.map(([sLabel, sCount]) => {
            const active = sectionFilter === sLabel;
            return (
              <button
                key={sLabel}
                type="button"
                data-testid="sol-section-tab"
                aria-pressed={active}
                onClick={() => setSectionFilter(sLabel)}
                className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer tabular-nums ${
                  active
                    ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                    : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-indigo-300"
                }`}
              >
                {sLabel} ({sCount})
              </button>
            );
          })}
        </div>

        {/* Right-Pinned Multi-Select Filter Dropdown Trigger */}
        <div
          ref={filterWrapperRef}
          className="shrink-0 pl-2 border-l border-slate-200/90 dark:border-slate-700/80 relative"
        >
          <button
            type="button"
            data-testid="sol-filter-btn"
            aria-expanded={filterOpen}
            aria-haspopup="true"
            onClick={() => setFilterOpen((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer whitespace-nowrap ${
              filterOpen || activeFilterCount > 0
                ? "bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700 shadow-xs"
                : "bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-indigo-300"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>Filter</span>
            {activeFilterCount > 0 && (
              <span
                data-testid="sol-filter-active-count"
                className="w-4 h-4 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center tabular-nums"
              >
                {activeFilterCount}
              </span>
            )}
          </button>

          {/* Dropdown Window styled like Trstprep dropdown panels */}
          {filterOpen && (
            <div
              data-testid="sol-filter-dropdown"
              role="dialog"
              aria-label="Filter Questions"
              className="absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-1.5rem)] bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl rounded-2xl shadow-2xl border border-slate-200/90 dark:border-slate-700/80 z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-150"
            >
              {/* Dropdown Header */}
              <div className="px-3.5 py-2.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-800/50">
                <span className="text-xs font-extrabold text-slate-800 dark:text-slate-100">
                  Filters
                </span>
                <button
                  type="button"
                  data-testid="sol-filter-reset"
                  onClick={resetDropdownFilters}
                  disabled={activeFilterCount === 0}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 disabled:opacity-40 cursor-pointer disabled:cursor-default"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              </div>

              <div className="p-3 space-y-3">
                {/* Multi-select Status Group */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Question Status
                    </span>
                    <span className="text-[10px] font-medium text-slate-400">
                      Multi-select
                    </span>
                  </div>
                  <div className="space-y-1">
                    {statusOptions.map((opt) => {
                      const checked = selectedStatuses.includes(opt.id);
                      return (
                        <label
                          key={opt.id}
                          data-testid={`sol-filter-opt-${opt.id}`}
                          className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                            checked
                              ? "bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700"
                              : "bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleStatus(opt.id)}
                              className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                            />
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${opt.dotCls}`}
                            />
                            <span className={opt.textCls}>{opt.label}</span>
                          </span>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {opt.count}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* Multi-select Difficulty Group (when >1 difficulty levels exist) */}
                {counts.difficulties.length > 1 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="block text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                      Difficulty
                    </span>
                    <div className="space-y-1">
                      {counts.difficulties.map(([diffLabel, diffCount]) => {
                        const checked =
                          selectedDifficulties.includes(diffLabel);
                        return (
                          <label
                            key={diffLabel}
                            data-testid={`sol-filter-opt-diff-${diffLabel.toLowerCase()}`}
                            className={`flex items-center justify-between px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                              checked
                                ? "bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300"
                                : "bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-800/70"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleDifficulty(diffLabel)}
                                className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                              />
                              <span>{diffLabel}</span>
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {diffCount}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Dropdown Footer */}
              <div className="px-3.5 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                  Showing {filtered.length}/{counts.all}
                </span>
                <button
                  type="button"
                  onClick={() => setFilterOpen(false)}
                  className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Question List */}
      <div className="p-3 space-y-2.5">
        {filtered.length === 0 ? (
          <div className="py-8 px-4 text-center rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-dashed border-slate-300 dark:border-slate-700 space-y-2">
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              No questions match the selected filters.
            </p>
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center px-3 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-bold cursor-pointer"
            >
              Reset All Filters
            </button>
          </div>
        ) : (
          filtered.map((item) => {
            const isExpanded = expandedKey === item.key;
            const relatedHref = similarPracticeHref(item.q, sourceAttemptId);
            const isCorrect = item.status === "correct";
            const isWrong = item.status === "wrong";

            // Question number badge colors: Right = Green, Wrong = Red, Skipped = Medium Neutral Gray (neither dark nor white)
            const numberBadgeCls = isCorrect
              ? "bg-emerald-600 text-white ring-2 ring-emerald-500/20"
              : isWrong
                ? "bg-rose-600 text-white ring-2 ring-rose-500/20"
                : "bg-slate-300 dark:bg-slate-600 text-slate-800 dark:text-slate-100 border border-slate-400/50 dark:border-slate-500";

            const cardCls = isCorrect
              ? "bg-emerald-50/40 dark:bg-emerald-950/15 border-emerald-200/80 dark:border-emerald-900/50"
              : isWrong
                ? "bg-rose-50/40 dark:bg-rose-950/15 border-rose-200/80 dark:border-rose-900/50"
                : "bg-slate-100/90 dark:bg-slate-800/45 border-slate-200 dark:border-slate-700/80";

            const rawUserAns =
              item.q.userAnswer ??
              item.q.selectedOption ??
              item.q.user_answer ??
              item.q.userChoice;
            const rawCorrectAns =
              item.q.correctOption ??
              item.q.correct_option ??
              item.q.correct_option_id ??
              item.q.correctOptionId ??
              item.q.correctAnswer ??
              item.q.correct_answer ??
              item.q.correct ??
              item.q.answer;

            const optionIdList = Array.isArray(item.q.optionIds)
              ? item.q.optionIds
              : Array.isArray(item.q.option_ids)
                ? item.q.option_ids
                : [];
            const explicitCorrectIdSet = toIdSet(
              item.q.correctOptionIds ??
                item.q.correct_option_ids ??
                item.q.correctOptionId ??
                item.q.correct_option_id,
            );
            const explicitSelectedIdSet = toIdSet(
              item.q.selectedOptionIds ??
                item.q.selected_option_ids ??
                item.q.selectedOptionId ??
                item.q.selected_option_id,
            );
            const useCorrectIdMatch =
              optionIdList.length > 0 && explicitCorrectIdSet.size > 0;
            const useSelectedIdMatch =
              optionIdList.length > 0 &&
              explicitSelectedIdSet.size > 0 &&
              [...explicitSelectedIdSet].some((id) =>
                optionIdList.map(String).includes(id),
              );
            const selectedIdSet = useSelectedIdMatch
              ? explicitSelectedIdSet
              : toIdSet(rawUserAns);
            const correctIdSet = useCorrectIdMatch
              ? explicitCorrectIdSet
              : toIdSet(rawCorrectAns);
            const userIdxSet = toIndexSet(rawUserAns);
            const correctIdxSet = toIndexSet(rawCorrectAns);
            const localizedOptions = getLocalizedField(
              item.q.options,
              language,
            );
            const options = Array.isArray(localizedOptions)
              ? localizedOptions
              : [];

            return (
              <div
                key={item.key}
                data-testid="mobile-solution-item"
                data-question-status={item.status}
                className={`rounded-xl border transition-colors overflow-hidden ${cardCls}`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedKey((prev) =>
                      prev === item.key ? null : item.key,
                    )
                  }
                  aria-expanded={isExpanded}
                  className="w-full p-3 flex items-start gap-2.5 text-left cursor-pointer"
                >
                  <span
                    data-testid="mobile-solution-qnum"
                    data-question-number={item.displayNumber}
                    className={`w-8 h-8 rounded-lg text-xs font-black flex items-center justify-center shrink-0 tabular-nums shadow-2xs ${numberBadgeCls}`}
                  >
                    {item.displayNumber}
                  </span>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          isCorrect
                            ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300"
                            : isWrong
                              ? "bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300"
                              : "bg-slate-300/90 dark:bg-slate-700 text-slate-800 dark:text-slate-200"
                        }`}
                      >
                        {isCorrect ? (
                          <CheckCircle2 className="w-2.5 h-2.5" />
                        ) : isWrong ? (
                          <XCircle className="w-2.5 h-2.5" />
                        ) : (
                          <MinusCircle className="w-2.5 h-2.5" />
                        )}
                        {isCorrect ? "Correct" : isWrong ? "Wrong" : "Skipped"}
                      </span>

                      <span
                        data-testid="mobile-solution-time"
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold border tabular-nums ${item.paceMeta.badgeCls}`}
                      >
                        <span aria-hidden="true">{item.paceMeta.emoji}</span>
                        {item.paceMeta.label && (
                          <span>{item.paceMeta.label}</span>
                        )}
                        {item.paceMeta.showZeroTime && (
                          <span className="font-mono">
                            {formatQuestionTimeMMSS(item.timeTaken)}
                          </span>
                        )}
                      </span>
                    </div>

                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
                      {item.preview}
                    </p>
                    {item.q.passage && (
                      <PassagePanel
                        passage={item.q.passage}
                        passageHi={item.q.passageHi ?? item.q.passage_hi}
                        language={language}
                        title={item.q.passageTitle}
                        defaultOpen={false}
                        className="mt-2"
                      />
                    )}
                    <QuestionDirections
                      directions={item.q.directions}
                      directionsHi={item.q.directionsHi ?? item.q.directions_hi}
                      language={language}
                      className="mt-2"
                    />
                  </div>

                  <span className="text-slate-400 dark:text-slate-500 shrink-0 mt-1">
                    {isExpanded ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </span>
                </button>

                {/* Expand shows ONLY options highlighting Correct & Wrong choices */}
                {isExpanded && (
                  <div
                    data-testid="mobile-solution-options"
                    className="px-3 pb-3 pt-2 border-t border-slate-200/70 dark:border-slate-700/70 bg-white/85 dark:bg-slate-900/80"
                  >
                    {options.length > 0 ? (
                      <div className="space-y-1.5">
                        {options.map((opt, optIdx) => {
                          const optLabel = String.fromCharCode(65 + optIdx);
                          const optText =
                            typeof opt === "object" && opt !== null
                              ? getLocalizedField(
                                  opt.text || opt.label || opt,
                                  language,
                                )
                              : String(opt);
                          const optId =
                            optionIdList[optIdx] ??
                            (typeof opt === "object" && opt !== null
                              ? (opt.id ?? opt._id)
                              : undefined);
                          const optIdStr = optId != null ? String(optId) : null;
                          const isOptCorrect = useCorrectIdMatch
                            ? Boolean(optIdStr && correctIdSet.has(optIdStr))
                            : Boolean(optIdStr && correctIdSet.has(optIdStr)) ||
                              correctIdxSet.has(optIdx);
                          const isOptSelected = useSelectedIdMatch
                            ? Boolean(optIdStr && selectedIdSet.has(optIdStr))
                            : Boolean(
                                optIdStr && selectedIdSet.has(optIdStr),
                              ) || userIdxSet.has(optIdx);
                          const isOptUserWrong = isOptSelected && !isOptCorrect;

                          return (
                            <div
                              key={optIdx}
                              data-option-state={
                                isOptCorrect
                                  ? "correct"
                                  : isOptUserWrong
                                    ? "wrong"
                                    : "neutral"
                              }
                              className={`flex items-start gap-2 px-2.5 py-1.5 rounded-lg text-xs border ${
                                isOptCorrect
                                  ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200 font-semibold"
                                  : isOptUserWrong
                                    ? "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200 font-semibold"
                                    : "bg-slate-50 dark:bg-slate-800/50 border-slate-200/80 dark:border-slate-700/70 text-slate-700 dark:text-slate-300"
                              }`}
                            >
                              <span className="font-black shrink-0">
                                {optLabel}.
                              </span>
                              <div className="flex-1 min-w-0">
                                <MathRenderer text={optText} />
                              </div>
                              {isOptCorrect && (
                                <span className="shrink-0 text-[10px] font-extrabold text-emerald-700 dark:text-emerald-300">
                                  ✓ Correct
                                </span>
                              )}
                              {isOptUserWrong && (
                                <span className="shrink-0 text-[10px] font-extrabold text-rose-700 dark:text-rose-300">
                                  ✕ Your Answer
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                        <div
                          data-option-state={
                            isCorrect
                              ? "correct"
                              : isWrong
                                ? "wrong"
                                : "neutral"
                          }
                          className={`px-2.5 py-1.5 rounded-lg border font-semibold ${
                            isCorrect
                              ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200"
                              : isWrong
                                ? "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-800 dark:text-rose-200"
                                : "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          <span className="block text-[10px] uppercase opacity-75">
                            Your Answer
                          </span>
                          <span>
                            {!isAttemptAnswerBlank(item.q, rawUserAns)
                              ? Array.isArray(rawUserAns)
                                ? rawUserAns.join(", ")
                                : String(rawUserAns)
                              : "Skipped"}
                          </span>
                        </div>
                        <div
                          data-option-state="correct"
                          className="px-2.5 py-1.5 rounded-lg border font-semibold bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200"
                        >
                          <span className="block text-[10px] uppercase opacity-75">
                            Correct Answer
                          </span>
                          <span>
                            {rawCorrectAns !== undefined &&
                            rawCorrectAns !== null
                              ? String(rawCorrectAns)
                              : "—"}
                          </span>
                        </div>
                      </div>
                    )}
                    {relatedHref && (
                      <Link
                        to={relatedHref}
                        className="inline-flex text-xs font-bold text-indigo-600 dark:text-indigo-300 hover:underline"
                      >
                        Practice Similar Questions →
                      </Link>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
