import { useAccessibleDialog } from "@trstprep/shared-hooks/useAccessibleDialog.js";
import React, { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  X,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  Edit3,
  Trash2,
  HelpCircle,
  Save,
  Check,
} from "lucide-react";
import MathRenderer from "../../../shared/components/MathRenderer";
import sanitizeHtml from "../../../shared/lib/sanitizeHtml";
import { getAssetUrl, getSubjectEmoji } from "../../../shared/config";
import PassagePanel from "../../../shared/components/PassagePanel";
import QuestionDirections from "../../../shared/components/QuestionDirections";
import { toast } from "react-hot-toast";
import { useConfirm } from "../../../shared/components/common/ConfirmModal";

export default function QuestionDetailModal({
  bookmark,
  currentIndex,
  totalCount,
  onClose,
  onNext,
  onPrev,
  hasNext,
  hasPrev,
  onUpdateNote,
  onRemove,
}) {
  const [selectedOption, setSelectedOption] = useState(null);
  const [showSolution, setShowSolution] = useState(false);
  const [reattempt, setReattempt] = useState(true);
  const [language, setLanguage] = useState("en");
  const [imageFailed, setImageFailed] = useState(false);
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const { confirm, ConfirmDialog } = useConfirm();

  // The only caller already requests an enriched owner-scoped page. A missing
  // item means details were not available from that response; fetching page 1
  // cannot recover an older saved item and must not substitute stale content.
  const hasInlineItem = bookmark?.item != null;
  const item = bookmark?.item || {};
  const locked = Boolean(item.isLocked || item.isSolutionLocked);
  const hasHindi = Boolean(
    item.questionTextHi ||
    item.question_text_hi ||
    item.optionsHi ||
    item.options_hi,
  );
  const isHindi = language === "hi" && hasHindi;
  const revealEligible =
    hasInlineItem && !locked && (!reattempt || selectedOption !== null);

  const dialogRef = useAccessibleDialog({
    open: Boolean(bookmark),
    onDismiss: onClose,
  });

  // Note updates on the same item must not reset an in-progress reattempt.
  const questionId = bookmark?._id ?? bookmark?.id;
  const initialNote = bookmark?.notes || "";
  useEffect(() => {
    setSelectedOption(null);
    setShowSolution(false);
    setNoteSaved(false);
    setImageFailed(false);
  }, [questionId]);
  useEffect(() => {
    setNoteText(initialNote);
  }, [questionId, initialNote]);

  // Keyboard navigation
  const handleKeyDown = useCallback(
    (e) => {
      if (
        !e.currentTarget.contains(e.target) ||
        e.defaultPrevented ||
        e.target.tagName === "TEXTAREA" ||
        e.target.tagName === "INPUT"
      )
        return;
      if (e.key === "ArrowRight" && hasNext) {
        onNext();
      } else if (e.key === "ArrowLeft" && hasPrev) {
        onPrev();
      } else if (e.key.toLowerCase() === "s" && revealEligible) {
        setShowSolution((prev) => !prev);
      }
    },
    [onNext, onPrev, hasNext, hasPrev, revealEligible],
  );

  if (!bookmark) return null;

  // Extract Question Text
  const extractText = (val) => {
    if (!val) return "";
    if (React.isValidElement(val)) return "";
    if (typeof val === "string") {
      if (val === "[object Object]") return "";
      if (val.trim().startsWith("{") && val.trim().endsWith("}")) {
        try {
          const p = JSON.parse(val);
          return (
            p.en || p.hi || p.text || p.question || Object.values(p)[0] || val
          );
        } catch {
          return val;
        }
      }
      return val;
    }
    if (typeof val === "object") {
      return (
        val.en ||
        val.hi ||
        val.text ||
        val.question ||
        Object.values(val)[0] ||
        ""
      );
    }
    return String(val);
  };

  const questionText =
    (isHindi && extractText(item.questionTextHi || item.question_text_hi)) ||
    extractText(item.question_text) ||
    extractText(item.questionText) ||
    extractText(item.question) ||
    extractText(item.title) ||
    extractText(bookmark?.title) ||
    `Question #${bookmark?.itemId || bookmark?.id || "Saved"}`;
  const explanationText =
    (isHindi && extractText(item.explanationHi || item.explanation_hi)) ||
    extractText(item.explanation) ||
    extractText(item.solution) ||
    extractText(item.description) ||
    "";
  const rawSubject =
    extractText(
      item.subjectName ||
        bookmark.subjectName ||
        item.subject ||
        bookmark.subject,
    ) || "";
  const subject =
    rawSubject && !/^\d+$/.test(rawSubject) ? rawSubject : "Unclassified";
  const topic =
    extractText(item.topic) ||
    extractText(item.chapter) ||
    extractText(bookmark?.topic) ||
    "";
  const difficulty = (
    extractText(item.difficulty) ||
    extractText(bookmark?.difficulty) ||
    "medium"
  ).toLowerCase();

  // Parse Options
  const parseOptions = () => {
    let raw = (isHindi && (item.optionsHi || item.options_hi)) || item.options;
    if (item.isLocked) return [];
    if (typeof raw === "string") {
      try {
        raw = JSON.parse(raw);
      } catch {
        raw = [];
      }
    }
    if (!raw) return [];

    if (Array.isArray(raw)) {
      return raw.map((opt, i) => {
        const key = String.fromCharCode(65 + i); // A, B, C, D
        if (typeof opt === "object" && opt !== null) {
          return {
            key: opt.key || opt.label || key,
            text: extractText(opt.text || opt.value || opt.option || opt),
          };
        }
        return { key, text: extractText(opt) };
      });
    }

    if (typeof raw === "object") {
      return Object.entries(raw).map(([k, v]) => ({
        key: k.toUpperCase(),
        text: extractText(v),
      }));
    }

    return [];
  };

  const optionsList = parseOptions();

  // Normalize Correct Answer
  const getCorrectKey = () => {
    const rawAns =
      item.correct_answer ??
      item.correctAnswer ??
      item.correct_option ??
      item.correctOption ??
      item.correct ??
      item.answer;
    if (rawAns === undefined || rawAns === null) return null;
    const str = String(rawAns).trim();

    // Check if directly a letter (A, B, C, D)
    if (/^[A-Da-d]$/.test(str)) return str.toUpperCase();

    // Check if 0-indexed integer (0 -> A, 1 -> B, 2 -> C, 3 -> D)
    const num = /^\d+$/.test(str) ? Number(str) : NaN;
    if (Number.isSafeInteger(num) && optionsList[num]?.key)
      return optionsList[num].key;

    // Match by option text
    const matched = optionsList.find(
      (o) => o.text.trim().toLowerCase() === str.toLowerCase(),
    );
    if (matched) return matched.key;

    return null;
  };

  const correctKey = locked ? null : getCorrectKey();
  const canReveal =
    hasInlineItem && !locked && Boolean(correctKey || explanationText);
  const mayShowSolution =
    canReveal &&
    (!reattempt || selectedOption !== null || optionsList.length === 0);
  const rawImage = item.imageUrl || item.image_url || item.image;
  const imageUrl =
    !item.isLocked &&
    typeof rawImage === "string" &&
    /^(https?:\/\/|\/(?!\/)|data:image\/(png|jpe?g|webp|gif);base64,)/i.test(
      rawImage,
    )
      ? getAssetUrl(rawImage)
      : null;

  const handleOptionSelect = (key) => setSelectedOption(key);

  const handleSaveNote = async () => {
    if (!onUpdateNote) return;
    try {
      setSavingNote(true);
      await onUpdateNote(bookmark._id || bookmark.id, noteText);
      setNoteSaved(true);
      toast.success("Sticky note saved!");
      setTimeout(() => setNoteSaved(false), 2500);
    } catch {
      toast.error("Failed to save note");
    } finally {
      setSavingNote(false);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[10005] bg-slate-950/60 flex items-center justify-center sm:p-4 overflow-hidden"
    >
      <div
        className="bg-slate-50 dark:bg-gray-900 sm:border border-gray-200 dark:border-gray-800 sm:rounded-2xl w-full h-full sm:h-auto sm:max-w-2xl sm:max-h-[90dvh] shadow-2xl flex flex-col overflow-hidden my-auto"
        ref={dialogRef}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label="Question details"
      >
        {/* Top Header Bar (Compact) */}
        <div className="bg-gray-50 dark:bg-gray-950 px-3.5 sm:px-4 py-2 sm:py-2.5 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-6 h-6 rounded-lg bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 font-bold text-xs flex items-center justify-center shrink-0 border border-indigo-200 dark:border-indigo-800">
              {getSubjectEmoji(subject)}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-extrabold text-xs text-gray-900 dark:text-white truncate">
                  {subject}
                </span>
                {topic && (
                  <span className="text-[10px] sm:text-[11px] text-gray-500 dark:text-gray-400 font-medium truncate max-w-[110px] sm:max-w-[180px]">
                    • {topic}
                  </span>
                )}
                <span
                  className={`text-[8px] sm:text-[9px] font-extrabold px-1.5 py-0.2 rounded uppercase ${
                    difficulty === "easy"
                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                      : difficulty === "hard"
                        ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                  }`}
                >
                  {difficulty}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasHindi && (
              <button
                type="button"
                className="px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs font-semibold dark:text-white"
                onClick={() => setLanguage(isHindi ? "en" : "hi")}
                aria-label="Switch question language"
              >
                {isHindi ? "EN" : "हिंदी"}
              </button>
            )}
            {totalCount > 0 && (
              <span className="text-[11px] font-mono font-bold text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded border border-gray-200 dark:border-gray-700">
                {currentIndex + 1}/{totalCount}
              </span>
            )}
            <button
              onClick={onClose}
              className="p-1 rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-gray-800 dark:hover:bg-gray-700 text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition"
              title="Close (Esc)"
              aria-label="Close question details"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div
          className="p-3.5 sm:p-5 overflow-y-auto space-y-3 text-sm flex-1"
          lang={isHindi ? "hi" : "en"}
        >
          {!item.isLocked && (
            <>
              <PassagePanel
                passage={item.passage}
                passageHi={item.passageHi}
                title={item.passageTitle}
                language={isHindi ? "hi" : "en"}
              />
              <QuestionDirections
                directions={item.directions}
                directionsHi={item.directionsHi}
                language={isHindi ? "hi" : "en"}
              />
            </>
          )}
          {/* Question statement from the exact enriched bookmark only. */}
          <div className="bg-gray-50 dark:bg-gray-950/60 p-3 sm:p-3.5 rounded-xl border border-gray-200/80 dark:border-gray-800/80 space-y-1.5">
            <div className="text-[9px] sm:text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider flex items-center gap-1">
              <HelpCircle className="w-3 h-3" />
              <span>Question Statement</span>
            </div>
            <div className="text-xs sm:text-sm font-semibold text-gray-900 dark:text-gray-100 leading-relaxed">
              <MathRenderer text={sanitizeHtml(questionText)} />
            </div>
            {imageUrl && !imageFailed && (
              <img
                src={imageUrl}
                onError={() => setImageFailed(true)}
                alt="Question figure"
                className="max-w-full max-h-[50vh] object-contain mx-auto rounded"
              />
            )}
            {(imageFailed || (!imageUrl && item.imageAssetId)) && (
              <p
                role="status"
                className="text-amber-700 dark:text-amber-300 text-xs"
              >
                The question figure is unavailable.
              </p>
            )}
          </div>

          {locked && (
            <p
              className="text-sm text-amber-800 dark:text-amber-300"
              role="status"
            >
              {item.isLocked
                ? "This question requires access to the original content."
                : "The solution is unavailable while its live test is locked."}
            </p>
          )}

          {/* MCQ Options List (Compact) */}
          {optionsList.length > 0 ? (
            <div className="space-y-1.5">
              {optionsList.map((opt) => {
                const isSelected = selectedOption === opt.key;
                const isCorrect = correctKey === opt.key;

                let btnStyle =
                  "bg-white dark:bg-gray-950 hover:bg-gray-50 dark:hover:bg-gray-800/80 border-gray-200 dark:border-gray-800 text-gray-800 dark:text-gray-200";

                if (showSolution && canReveal && correctKey) {
                  if (isCorrect) {
                    btnStyle =
                      "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 dark:border-emerald-600 text-emerald-900 dark:text-emerald-200 font-bold shadow-xs";
                  } else if (isSelected) {
                    btnStyle =
                      "bg-rose-50 dark:bg-rose-950/40 border-rose-500 dark:border-rose-600 text-rose-900 dark:text-rose-200 font-bold";
                  }
                } else if (isSelected) {
                  btnStyle =
                    "bg-indigo-50 dark:bg-indigo-950/40 border-indigo-500 dark:border-indigo-400 text-indigo-800 dark:text-indigo-200 font-bold";
                }

                return (
                  <button
                    key={opt.key}
                    onClick={() => handleOptionSelect(opt.key)}
                    aria-pressed={isSelected}
                    className={`w-full p-3.5 sm:p-4 rounded-xl border text-left text-sm sm:text-base flex items-center justify-between gap-2.5 transition duration-150 ${btnStyle}`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-5 h-5 rounded-full font-bold flex items-center justify-center text-[10px] shrink-0 ${
                          showSolution && canReveal && isCorrect
                            ? "bg-emerald-600 text-white"
                            : showSolution &&
                                canReveal &&
                                correctKey &&
                                isSelected
                              ? "bg-rose-600 text-white"
                              : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"
                        }`}
                      >
                        {opt.key}
                      </span>
                      <span className="leading-snug">
                        <MathRenderer text={sanitizeHtml(opt.text)} />
                      </span>
                    </div>

                    {showSolution && canReveal && isCorrect && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                    {showSolution &&
                      canReveal &&
                      correctKey &&
                      isSelected &&
                      !isCorrect && (
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                      )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="p-2.5 bg-gray-50 dark:bg-gray-950 rounded-xl border border-gray-200 dark:border-gray-800 text-[11px] text-gray-500">
              {canReveal
                ? "No MCQ options attached. Use View Solution to read the available explanation."
                : "Question details or solution are unavailable for this saved item."}
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowSolution((prev) => !prev)}
            disabled={!mayShowSolution}
            className="w-full min-h-11 rounded-lg border border-indigo-500 text-indigo-700 dark:text-indigo-300 dark:border-indigo-400 font-semibold bg-white dark:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed flex justify-center gap-2 items-center"
          >
            {showSolution ? (
              <EyeOff className="w-4 h-4" />
            ) : (
              <Eye className="w-4 h-4" />
            )}
            {showSolution ? "Hide Solution" : "View Solution"}
          </button>
          {!showSolution &&
            reattempt &&
            !selectedOption &&
            canReveal &&
            optionsList.length > 0 && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Reattempt mode is on. Select an option or turn off reattempt
                mode to view the solution.
              </p>
            )}

          {/* Solution & Explanation Section */}
          {showSolution && canReveal && (
            <div className="bg-emerald-50/60 dark:bg-emerald-950/30 p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/60 space-y-1.5 text-xs text-emerald-900 dark:text-emerald-100 animate-in fade-in duration-150">
              <div className="flex items-center justify-between font-bold text-xs text-emerald-800 dark:text-emerald-300">
                <span className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    Solution {correctKey ? `• Option (${correctKey})` : ""}
                  </span>
                </span>
              </div>

              {selectedOption && !correctKey && (
                <p className="text-xs text-gray-600 dark:text-gray-300">
                  Your selection: {selectedOption}. Review the explanation to
                  check your answer; this saved review is not a scored attempt.
                </p>
              )}
              {explanationText ? (
                <div className="leading-relaxed space-y-1 text-gray-800 dark:text-gray-200 pt-0.5 text-xs">
                  <MathRenderer text={sanitizeHtml(explanationText)} />
                </div>
              ) : (
                <p className="text-gray-500 dark:text-gray-400 italic text-[11px]">
                  No additional explanation provided for this question.
                </p>
              )}
            </div>
          )}

          {/* Sticky Personal Notes Drawer */}
          <div className="bg-amber-50/50 dark:bg-amber-950/20 p-2.5 sm:p-3 rounded-xl border border-amber-200 dark:border-amber-900/50 space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-amber-800 dark:text-amber-300 font-bold text-[11px]">
              <span className="flex items-center gap-1">
                <Edit3 className="w-3 h-3" />
                <span>My Personal Sticky Note</span>
              </span>
              <span className="text-[9px] text-gray-500 dark:text-gray-400">
                Saved on request
              </span>
            </div>
            <textarea
              aria-label="Note text"
              value={noteText}
              maxLength={1000}
              onChange={(e) => setNoteText(e.target.value)}
              className="w-full bg-white dark:bg-gray-950 border border-gray-200 dark:border-gray-800 rounded-lg p-2 text-gray-900 dark:text-gray-100 text-xs focus:ring-1 focus:ring-amber-500 focus:outline-none placeholder-gray-400"
              rows={2}
              placeholder="Write your custom mnemonic or shortcut formula note..."
            />
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-gray-400 dark:text-gray-500 text-[10px]">
                {noteSaved ? (
                  <span className="text-emerald-600 dark:text-emerald-400 font-bold flex items-center gap-1">
                    <Check className="w-2.5 h-2.5" /> Saved!
                  </span>
                ) : (
                  "Click Save Note"
                )}
              </span>
              <button
                onClick={handleSaveNote}
                disabled={savingNote}
                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-lg transition flex items-center gap-1 text-[11px] disabled:opacity-50"
              >
                <Save className="w-2.5 h-2.5" />
                <span>{savingNote ? "Saving..." : "Save Note"}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Modal Bottom Action & Flip Navigation Bar (Compact) */}
        <div className="bg-white dark:bg-gray-950 px-3.5 sm:px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-gray-200 dark:border-gray-800 flex items-center justify-between flex-wrap gap-2 shrink-0">
          {/* Reattempt mode and saved-item action */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              role="switch"
              aria-checked={reattempt}
              aria-label="Reattempt mode"
              onClick={() => {
                setReattempt((previous) => !previous);
                setShowSolution(false);
                setSelectedOption(null);
              }}
              className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 py-2 px-1"
            >
              Reattempt mode
              <span
                className={`w-10 h-6 rounded-full p-1 flex items-center transition-colors ${reattempt ? "bg-indigo-600 justify-end" : "bg-gray-300 dark:bg-gray-700 justify-start"}`}
              >
                <span className="w-4 h-4 rounded-full bg-white shadow-sm" />
              </span>
            </button>

            {onRemove && (
              <button
                onClick={async () => {
                  const ok = await confirm({
                    title: "Remove Bookmark?",
                    message: "Remove this question from your saved list?",
                    confirmLabel: "Remove",
                    danger: true,
                  });
                  if (ok) {
                    await onRemove(bookmark._id || bookmark.id);
                  }
                }}
                className="p-1 text-gray-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition"
                title="Remove Bookmark"
                aria-label="Remove bookmark"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Flip Prev/Next Controls */}
          <div className="flex items-center gap-1">
            <button
              onClick={onPrev}
              disabled={!hasPrev}
              className="px-2.5 py-1 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-bold rounded-lg border border-gray-200 dark:border-gray-700 text-[11px] flex items-center gap-0.5 transition disabled:opacity-30 disabled:cursor-not-allowed"
              title="Previous (Left Arrow)"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>

            <button
              onClick={onNext}
              disabled={!hasNext}
              className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-[11px] flex items-center gap-0.5 shadow-xs transition disabled:opacity-30 disabled:cursor-not-allowed"
              title="Next (Right Arrow)"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
      {ConfirmDialog}
    </div>,
    document.body,
  );
}
