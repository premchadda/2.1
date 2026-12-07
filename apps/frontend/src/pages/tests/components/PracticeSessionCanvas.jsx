/**
 * @deprecated PracticeSessionCanvas is a legacy practice renderer kept only
 * for existing __tests__ imports. The canonical practice path is
 * PracticeWorkspace + practiceAPI.askAiTutor (POST /api/practice/ai/tutor).
 * Do not add new features here — mirror fixes into PracticeWorkspace.
 */
import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { practiceAPI } from "../../../shared/lib/practiceAPI";
import sanitizeHtml from "../../../shared/lib/sanitizeHtml";
import { formatTime } from "../../../shared/lib/format.js";
import MathRenderer from "../../../shared/components/MathRenderer";
import PassagePanel from "../../../shared/components/PassagePanel";
import QuestionDirections from "../../../shared/components/QuestionDirections";
import { renderClozeBlanks } from "@trstprep/shared-config";
import DifficultyBadge from "../../../shared/components/common/DifficultyBadge";
import { toast } from "react-hot-toast";
import {
  Clock,
  CheckCircle2,
  XCircle,
  ChevronRight,
  ChevronLeft,
  Loader2,
  Bookmark,
  Brain,
  X,
  Globe,
  Menu,
  Tag,
} from "lucide-react";
import { formatPyqSourceLabel } from "../../../shared/lib/questionUtils.js";
import { useAuth } from "../../../shared/providers/AuthContext";
import { getAccountStorageKey } from "../../../shared/lib/accountStorage";

export default function PracticeSessionCanvas({ session, onExit, onComplete }) {
  const { user } = useAuth();
  const questions = session?.questions || [];
  // Canonical session id: backend may return id, sessionId, or session_id.
  const activeSessionId =
    session?.id ?? session?.sessionId ?? session?.session_id ?? null;
  const [currentIndex, setCurrentIndex] = useState(session?.currentIndex || 0);
  const [userAnswers, setUserAnswers] = useState({}); // { [qId]: selectedOptionIndex }
  const [struckOptions, setStruckOptions] = useState({}); // { [qId]: Set of option indices }
  const [markedForReview, setMarkedForReview] = useState(new Set());
  const [submittedAnswers, setSubmittedAnswers] = useState({}); // { [qId]: { isCorrect, selectedOption, explanation } }

  // Timer & AI Drawer states
  const [timeSeconds, setTimeSeconds] = useState(session?.timeSpentSec || 0);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiHint, setAiHint] = useState(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [showQuestionPalette, setShowQuestionPalette] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [preferredLang, setPreferredLang] = useState(() => {
    try {
      return (
        localStorage.getItem(
          getAccountStorageKey("trstprep_practice_lang", user),
        ) ||
        (localStorage
          .getItem(getAccountStorageKey("test_language", user))
          ?.toLowerCase() === "hi"
          ? "hi"
          : "en") ||
        "en"
      );
    } catch {
      return "en";
    }
  });

  const handleSetLang = (newLang) => {
    setPreferredLang(newLang);
    try {
      localStorage.setItem(
        getAccountStorageKey("trstprep_practice_lang", user),
        newLang,
      );
      localStorage.setItem(
        getAccountStorageKey("test_language", user),
        newLang,
      );
    } catch {
      // ignore
    }
  };

  const currentQ = questions[currentIndex] || null;
  const isLearningMode =
    session?.mode === "learn" || session?.mode === "adaptive";

  // Timer counter
  useEffect(() => {
    const timer = setInterval(() => setTimeSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  // Escape closes the Socratic AI drawer (it is a modal drawer).
  useEffect(() => {
    if (!aiDrawerOpen) return;
    const handleEsc = (e) => {
      if (e.key === "Escape") setAiDrawerOpen(false);
    };
    document.addEventListener("keydown", handleEsc);
    return () => document.removeEventListener("keydown", handleEsc);
  }, [aiDrawerOpen]);

  // Reset per-question state when a different session is loaded — without
  // this, switching sessions reuses the previous session's answers/timer.
  useEffect(() => {
    setCurrentIndex(session?.currentIndex || 0);
    setUserAnswers({});
    setStruckOptions({});
    setMarkedForReview(new Set());
    setSubmittedAnswers({});
    setTimeSeconds(session?.timeSpentSec || 0);
    setAiHint(null);
  }, [activeSessionId]);

  // Strike-out toggle handler
  const toggleStrikeOption = (qId, optionIdx, e) => {
    e.stopPropagation();
    setStruckOptions((prev) => {
      const qStruck = new Set(prev[qId] || []);
      if (qStruck.has(optionIdx)) {
        qStruck.delete(optionIdx);
      } else {
        qStruck.add(optionIdx);
      }
      return { ...prev, [qId]: qStruck };
    });
  };

  // Handle Option Selection
  const handleSelectOption = async (optionIdx) => {
    if (!currentQ) return;
    const qId = currentQ.id || currentQ._id;

    // Update local state
    setUserAnswers((prev) => ({ ...prev, [qId]: optionIdx }));

    // Already submitted this question — do not overwrite or double-count
    if (submittedAnswers[qId]) return;

    // Submit the answer to the backend in every mode so counters, analytics,
    // and the completion summary are accurate (solution box is shown only in
    // learning modes).
    try {
      setSubmitting(true);
      if (activeSessionId == null) {
        throw new Error("Practice session id is missing");
      }
      const res = await practiceAPI.checkAnswer(activeSessionId, currentIndex, {
        selectedOption: optionIdx,
        timeTakenSec: timeSeconds,
      });

      setSubmittedAnswers((prev) => ({
        ...prev,
        [qId]: {
          isCorrect: res.isCorrect ?? optionIdx === currentQ.correctAnswer,
          explanation: res.explanation || currentQ.explanation,
          correctAnswer: res.correctOption ?? currentQ.correctAnswer,
        },
      }));
    } catch {
      // Fallback local check if network fails
      const isCorrect = optionIdx === currentQ.correctAnswer;
      setSubmittedAnswers((prev) => ({
        ...prev,
        [qId]: {
          isCorrect,
          explanation: currentQ.explanation || "No explanation available.",
          correctAnswer: currentQ.correctAnswer,
        },
      }));
    } finally {
      setSubmitting(false);
    }
  };

  const [socraticStep, setSocraticStep] = useState(1);
  const [socraticLanguage, setSocraticLanguage] = useState(() => {
    try {
      return (
        localStorage.getItem("trstprep_practice_lang") ||
        (localStorage.getItem("test_language")?.toLowerCase() === "hi"
          ? "hi"
          : "en") ||
        "en"
      );
    } catch {
      return "en";
    }
  });
  const [socraticHints, setSocraticHints] = useState({});

  // Progressive Socratic Hint Fetcher
  const fetchSocraticHint = async (step = 1, lang = socraticLanguage) => {
    if (!currentQ) return;
    const cacheKey = `${step}_${lang}`;
    if (socraticHints[cacheKey]) {
      setSocraticStep(step);
      setAiHint(socraticHints[cacheKey]);
      return;
    }

    try {
      setAiLoading(true);
      setSocraticStep(step);

      const qId = currentQ.id || currentQ._id;
      const userSelected = userAnswers[qId];
      let studentAttempt = "";
      if (
        userSelected !== undefined &&
        currentQ.options &&
        currentQ.options[userSelected]
      ) {
        studentAttempt = `Candidate selected Option ${String.fromCharCode(
          65 + userSelected,
        )}: ${currentQ.options[userSelected]}`;
      }

      // Canonical AI path: POST /api/practice/ai/tutor (same as
      // PracticeWorkspace.handleAskAiTutor).
      const res = await practiceAPI.askAiTutor({
        questionId: qId,
        promptType:
          step === 1 ? "hint" : step === 2 ? "why_wrong" : "explain_simply",
        userAnswer: userSelected,
        studentAttempt,
        language: lang,
      });

      const hintText =
        res?.response ||
        res?.hint ||
        "Focus on identifying the core principle before substituting numbers.";
      setSocraticHints((prev) => ({ ...prev, [cacheKey]: hintText }));
      setAiHint(hintText);
    } catch {
      // Fallback to general tutor prompt via the same canonical endpoint
      try {
        const fallbackRes = await practiceAPI.askAiTutor({
          questionId: currentQ.id || currentQ._id,
          promptType: "doubt",
          language: socraticLanguage,
        });
        const fallbackText =
          fallbackRes?.response ||
          fallbackRes?.answer ||
          fallbackRes?.hint ||
          "Break down the problem by identifying the core formula or rule first.";
        setAiHint(fallbackText);
      } catch {
        setAiHint(
          "Break down the problem by identifying the core formula or rule first.",
        );
      }
    } finally {
      setAiLoading(false);
    }
  };

  // AI Hint Drawer trigger
  const handleAskAiTutor = async () => {
    if (!currentQ) return;
    setAiDrawerOpen(true);
    if (!aiHint) {
      await fetchSocraticHint(1, socraticLanguage);
    }
  };

  // Navigate to Next / Previous
  const handleNext = () => {
    if (currentIndex < questions.length - 1) {
      setCurrentIndex((i) => i + 1);
      setAiHint(null);
      setSocraticHints({});
      setSocraticStep(1);
    } else {
      handleFinishSession();
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) {
      setCurrentIndex((i) => i - 1);
      setAiHint(null);
      setSocraticHints({});
      setSocraticStep(1);
    }
  };

  // Finish session — persist completion server-side, then pass the
  // { session, streak, mastery, wrongQuestionIds, total } shape the
  // completion screen expects.
  const handleFinishSession = async () => {
    try {
      setSubmitting(true);

      const correctCount = Object.values(submittedAnswers).filter(
        (d) => d?.isCorrect,
      ).length;
      const answeredCount = Object.keys(userAnswers).length;
      const wrongCount = Math.max(0, answeredCount - correctCount);
      const skippedCount = Math.max(0, questions.length - answeredCount);
      const wrongQuestionIds = Object.entries(submittedAnswers)
        .filter(([, d]) => !d.isCorrect)
        .map(([qid]) => qid);

      let result = null;
      try {
        if (activeSessionId == null) {
          throw new Error("Practice session id is missing");
        }
        result = await practiceAPI.completeSession(activeSessionId, {
          correctCount,
          wrongCount,
          skippedCount,
          currentIndex,
        });
      } catch {
        // Server unreachable — still show completion using local data; the
        // session stays active server-side so the user can resume.
      }

      const summary = result || {
        session: {
          id: activeSessionId,
          mode: session.mode,
          correctCount,
          wrongCount,
          skippedCount,
        },
        streak: null,
        mastery: null,
      };

      onComplete?.({ ...summary, wrongQuestionIds, total: questions.length });
    } catch {
      toast.error("Failed to complete session");
    } finally {
      setSubmitting(false);
    }
  };

  if (!currentQ) return null;

  const qId = currentQ.id || currentQ._id;
  const selectedOpt = userAnswers[qId];
  const submission = submittedAnswers[qId];
  const qStruck = struckOptions[qId] || new Set();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-900 flex flex-col justify-between">
      {/* TOP NAVBAR */}
      <header className="bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 px-4 py-3 sticky top-0 z-30 shadow-xs">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          {/* Left: Back to Section & Title */}
          <div className="flex items-center gap-2 sm:gap-3">
            <button
              onClick={onExit}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700 hover:bg-indigo-50 dark:hover:bg-indigo-900/40 text-slate-700 dark:text-slate-200 hover:text-indigo-600 text-xs font-bold transition active:scale-95 cursor-pointer shadow-2xs"
              title="Back to Section"
              aria-label="Back to Section"
            >
              <ChevronLeft className="w-4 h-4 shrink-0" />
              <span>Back</span>
              <span className="hidden sm:inline">&nbsp;to Section</span>
            </button>

            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  Practice Lab
                </span>
                <span className="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 text-[10px] font-bold uppercase">
                  {session?.mode || "Learn"} Mode
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Question {currentIndex + 1} of {questions.length}
              </p>
            </div>
          </div>

          {/* Center: Live Timer & Speed */}
          <div className="hidden sm:flex items-center gap-3 bg-slate-100 dark:bg-slate-900 px-3.5 py-1.5 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200">
              <Clock className="w-4 h-4 text-indigo-500 animate-pulse" />
              <span>{formatTime(timeSeconds)}</span>
            </div>
            <span className="text-slate-300 dark:text-slate-700">•</span>
            <span className="text-[11px] font-medium text-slate-500">
              ~{Math.round(timeSeconds / (currentIndex + 1))}s / q
            </span>
          </div>

          {/* Right: AI Tutor, Language & Palette */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              onClick={handleAskAiTutor}
              className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-purple-50 dark:bg-purple-950/60 hover:bg-purple-100 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <Brain className="w-4 h-4 text-purple-600 dark:text-purple-400" />
              <span className="hidden sm:inline">AI Hint</span>
            </button>

            {/* Language Switch Option (Click to Change) */}
            <button
              type="button"
              onClick={() =>
                handleSetLang(preferredLang === "hi" ? "en" : "hi")
              }
              title={`Switch language (Current: ${preferredLang.toUpperCase()})`}
              aria-label={`Current language: ${preferredLang.toUpperCase()}. Click to switch.`}
              className="inline-flex items-center gap-1 h-8 px-2 sm:px-2.5 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 text-xs font-bold transition active:scale-95 cursor-pointer shadow-2xs"
            >
              <Globe className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span className="font-black uppercase">{preferredLang}</span>
            </button>

            {/* Mobile Question Palette Toggle: Top Right Side (Same as Test Interface) */}
            <button
              onClick={() => setShowQuestionPalette(!showQuestionPalette)}
              title="Question Palette"
              aria-label="Toggle Question Palette"
              className="p-1.5 sm:p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 transition-colors cursor-pointer shadow-2xs"
            >
              <Menu className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>
      </header>

      {/* MAIN SOLVING CANVAS */}
      <main className="max-w-4xl mx-auto w-full px-4 py-6 flex-1 flex flex-col gap-6">
        {/* QUESTION CARD */}
        <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-200/80 dark:border-slate-700/80 p-6 md:p-8 shadow-sm space-y-6">
          {/* Question Header */}
          <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-700/60 pb-4">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-indigo-600 text-white font-black text-sm flex items-center justify-center">
                Q{currentIndex + 1}
              </span>
              {currentQ.difficulty && (
                <DifficultyBadge difficulty={currentQ.difficulty} />
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setMarkedForReview((prev) => {
                    const next = new Set(prev);
                    if (next.has(qId)) next.delete(qId);
                    else next.add(qId);
                    return next;
                  });
                }}
                className={`p-2 rounded-xl border transition-all cursor-pointer ${
                  markedForReview.has(qId)
                    ? "bg-amber-50 text-amber-600 border-amber-300 dark:bg-amber-950/50"
                    : "text-slate-400 border-slate-200 dark:border-slate-700 hover:bg-slate-50"
                }`}
              >
                <Bookmark className="w-4.5 h-4.5" />
              </button>
            </div>
          </div>

          {/* Previous-year paper source — exam name year stage date shift */}
          {(() => {
            const pyqSource =
              currentQ?.sourceConfig || currentQ?.source_config || {};
            const qTags = Array.isArray(currentQ?.tags) ? currentQ.tags : [];
            const isPyq =
              qTags.some((t) => String(t).toLowerCase().includes("pyq")) ||
              String(pyqSource.type || "")
                .toLowerCase()
                .includes("pyq") ||
              String(currentQ?.source || "")
                .toLowerCase()
                .includes("pyq") ||
              Boolean(
                pyqSource.examName ||
                pyqSource.exam_name ||
                pyqSource.year ||
                pyqSource.shift ||
                pyqSource.paper,
              );
            const pyqLabel = isPyq
              ? formatPyqSourceLabel(currentQ, pyqSource, currentQ?.source)
              : null;
            if (!pyqLabel) return null;
            return (
              <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[10px] sm:text-[11px] italic text-slate-400 dark:text-slate-500">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50/70 dark:bg-purple-950/30 text-purple-700 dark:text-purple-300 border border-purple-200/50 dark:border-purple-800/40 text-[10px] sm:text-[11px] font-medium italic shadow-2xs">
                  <Tag className="w-3 h-3 text-purple-500/80 shrink-0" />
                  <span>{pyqLabel}</span>
                </span>
                <span className="text-[10px] sm:text-[10.5px] italic text-slate-400 dark:text-slate-500">
                  (Asked in previous year paper)
                </span>
              </div>
            );
          })()}

          <PassagePanel
            key={currentQ.passageId ?? "passage"}
            passage={currentQ.passage}
            passageHi={currentQ.passageHi ?? currentQ.passage_hi}
            language={preferredLang}
            title={currentQ.passageTitle}
            defaultOpen
          />

          <QuestionDirections
            directions={currentQ.directions}
            directionsHi={currentQ.directionsHi ?? currentQ.directions_hi}
            language={preferredLang}
          />

          {/* Question Body */}
          <div className="text-slate-900 dark:text-white font-medium text-sm md:text-base leading-relaxed">
            <MathRenderer
              content={sanitizeHtml(
                renderClozeBlanks(
                  currentQ.questionText || currentQ.question || "",
                ),
              )}
            />
          </div>

          {/* OPTIONS LIST */}
          <div
            role="radiogroup"
            aria-label="Answer options"
            className="space-y-3 pt-2"
          >
            {(currentQ.options || []).map((optText, idx) => {
              const isSelected = selectedOpt === idx;
              const isStruck = qStruck.has(idx);

              let optionStyle =
                "bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-indigo-300";

              if (submission && isLearningMode) {
                const rawSubmissionCorrect =
                  submission.correctOption ??
                  submission.correct_option ??
                  submission.correct_option_id ??
                  submission.correctOptionId ??
                  submission.correctAnswer ??
                  submission.correct_answer ??
                  submission.correct ??
                  submission.answer;
                const isCorrectOption =
                  rawSubmissionCorrect !== undefined &&
                  rawSubmissionCorrect !== null &&
                  (idx === Number(rawSubmissionCorrect) ||
                    String.fromCharCode(65 + idx) ===
                      String(rawSubmissionCorrect).toUpperCase() ||
                    String(optText) === String(rawSubmissionCorrect));

                if (isCorrectOption) {
                  optionStyle =
                    "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-900 dark:text-emerald-200 font-semibold";
                } else if (isSelected && !submission.isCorrect) {
                  optionStyle =
                    "bg-rose-50 dark:bg-rose-950/40 border-rose-500 text-rose-900 dark:text-rose-200 font-semibold";
                }
              } else if (isSelected) {
                optionStyle =
                  "bg-indigo-50/80 dark:bg-indigo-950/50 border-indigo-600 text-indigo-950 dark:text-indigo-100 font-semibold shadow-xs";
              }

              return (
                <div key={idx} className="relative group">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={isStruck}
                    onClick={() => handleSelectOption(idx)}
                    className={`w-full text-left flex items-center justify-between p-4 pr-12 rounded-2xl border transition-all cursor-pointer ${optionStyle} ${
                      isStruck
                        ? "opacity-30 line-through cursor-not-allowed bg-slate-100 dark:bg-slate-900"
                        : ""
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      {/* Option Label Letter */}
                      <div
                        className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 ${
                          isSelected
                            ? "bg-indigo-600 text-white"
                            : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {String.fromCharCode(65 + idx)}
                      </div>

                      <div className="text-xs md:text-sm leading-relaxed">
                        <MathRenderer content={sanitizeHtml(optText)} />
                      </div>
                    </div>
                  </button>

                  {/* Strike-out option helper button. Sibling of the radio (not a
                      nested button — invalid HTML) and always visible below the sm
                      breakpoint, where touch devices have no hover to reveal it. */}
                  <button
                    type="button"
                    onClick={(e) => toggleStrikeOption(qId, idx, e)}
                    aria-label={
                      isStruck ? "Un-strike option" : "Cross out option"
                    }
                    title={
                      isStruck ? "Un-strike option" : "Cross out wrong option"
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 transition-opacity"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* LEARNING MODE SOLUTION BOX */}
          {isLearningMode && submission && (
            <div
              className={`rounded-2xl p-5 border space-y-3 animate-fade-in ${
                submission.isCorrect
                  ? "bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/40 text-emerald-900 dark:text-emerald-200"
                  : "bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/40 text-rose-900 dark:text-rose-200"
              }`}
            >
              <div className="flex items-center gap-2 font-bold text-sm">
                {submission.isCorrect ? (
                  <>
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                    <span>Correct Answer!</span>
                  </>
                ) : (
                  <>
                    <XCircle className="w-5 h-5 text-rose-600" />
                    <span>Incorrect Answer</span>
                  </>
                )}
              </div>

              {submission.explanation && (
                <div className="text-xs md:text-sm leading-relaxed space-y-1">
                  <span className="font-bold">Explanation:</span>
                  <MathRenderer
                    content={sanitizeHtml(submission.explanation)}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {/* BOTTOM CONTROL FOOTER */}
      <footer className="bg-white dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 px-4 py-4 sticky bottom-0 z-30">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <button
            onClick={handlePrev}
            disabled={currentIndex === 0}
            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold flex items-center gap-2 disabled:opacity-30 disabled:cursor-not-allowed hover:bg-slate-50 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Previous</span>
          </button>

          <button
            onClick={handleNext}
            disabled={submitting}
            className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white text-xs font-bold flex items-center gap-2 shadow-md shadow-indigo-500/20 transition-all cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                <span>
                  {currentIndex === questions.length - 1
                    ? "Complete Session"
                    : "Next Question"}
                </span>
                <ChevronRight className="w-4 h-4" />
              </>
            )}
          </button>
        </div>
      </footer>

      {/* SOCRATIC AI TUTOR SLIDE-OVER DRAWER */}
      {aiDrawerOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Socratic AI Study Tutor"
            className="fixed inset-0 z-[99999] flex justify-end bg-slate-900/60 backdrop-blur-sm animate-fade-in"
            onClick={() => setAiDrawerOpen(false)}
          >
            <div
              className="w-full max-w-md bg-white dark:bg-slate-800 h-full p-6 shadow-2xl flex flex-col justify-between border-l border-slate-200 dark:border-slate-700 animate-slide-in"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-700 pb-3">
                  <div className="flex items-center gap-2 text-purple-600 dark:text-purple-400 font-bold text-sm">
                    <Brain className="w-5 h-5" />
                    <span>Socratic AI Study Tutor</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        const newLang = socraticLanguage === "en" ? "hi" : "en";
                        setSocraticLanguage(newLang);
                        try {
                          localStorage.setItem(
                            "trstprep_practice_lang",
                            newLang,
                          );
                        } catch {
                          // ignore
                        }
                        fetchSocraticHint(socraticStep, newLang);
                      }}
                      className="px-2 py-1 text-[11px] font-bold rounded-lg border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950/40 transition cursor-pointer"
                      title="Switch English / Hindi"
                    >
                      {socraticLanguage === "en" ? "🇮🇳 हिन्दी" : "🇬🇧 English"}
                    </button>
                    <button
                      onClick={() => setAiDrawerOpen(false)}
                      aria-label="Close drawer"
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>
                </div>

                {/* Socratic Step Pills */}
                <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-slate-700/60 rounded-xl">
                  {[
                    { step: 1, label: "1. Concept" },
                    { step: 2, label: "2. Deduction" },
                    { step: 3, label: "3. Solution" },
                  ].map((s) => (
                    <button
                      key={s.step}
                      disabled={aiLoading}
                      onClick={() =>
                        fetchSocraticHint(s.step, socraticLanguage)
                      }
                      className={`py-1.5 text-[11px] font-bold rounded-lg transition text-center cursor-pointer ${
                        socraticStep === s.step
                          ? "bg-white dark:bg-slate-800 text-purple-600 dark:text-purple-400 shadow-sm"
                          : "text-slate-500 dark:text-slate-400 hover:text-slate-700"
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>

                {aiLoading ? (
                  <div
                    role="status"
                    aria-busy="true"
                    aria-label="Loading AI Socratic hint"
                    className="bg-purple-50/70 dark:bg-purple-950/30 p-4 rounded-2xl border border-purple-100 dark:border-purple-800/40 space-y-3"
                  >
                    <span className="sr-only">
                      Formulating Step {socraticStep} pedagogical hint...
                    </span>
                    <div
                      aria-hidden="true"
                      className="h-4 w-3/5 rounded skeleton-enhanced"
                    />
                    <div className="space-y-2">
                      <div
                        aria-hidden="true"
                        className="h-3 w-full rounded skeleton-enhanced"
                      />
                      <div
                        aria-hidden="true"
                        className="h-3 w-11/12 rounded skeleton-enhanced"
                      />
                      <div
                        aria-hidden="true"
                        className="h-3 w-4/5 rounded skeleton-enhanced"
                      />
                    </div>
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center gap-2">
                        <div
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full skeleton-enhanced shrink-0"
                        />
                        <div
                          aria-hidden="true"
                          className="h-3 w-5/6 rounded skeleton-enhanced"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <div
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full skeleton-enhanced shrink-0"
                        />
                        <div
                          aria-hidden="true"
                          className="h-3 w-2/3 rounded skeleton-enhanced"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="bg-purple-50/70 dark:bg-purple-950/30 p-4 rounded-2xl border border-purple-100 dark:border-purple-800/40 text-xs text-purple-950 dark:text-purple-200 leading-relaxed">
                      <div className="flex items-center justify-between mb-2">
                        <span className="font-bold text-purple-700 dark:text-purple-300">
                          {socraticStep === 1 &&
                            "💡 Step 1: Core Theorem & Formulation"}
                          {socraticStep === 2 &&
                            "🔍 Step 2: Intermediate Deduction & Error Check"}
                          {socraticStep === 3 &&
                            "📐 Step 3: Complete Structured Walkthrough"}
                        </span>
                      </div>
                      <p className="whitespace-pre-line">{aiHint}</p>
                    </div>

                    {socraticStep < 3 && (
                      <button
                        onClick={() =>
                          fetchSocraticHint(socraticStep + 1, socraticLanguage)
                        }
                        className="w-full py-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <span>
                          Need more guidance? Unlock Step {socraticStep + 1}
                        </span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              <button
                onClick={() => setAiDrawerOpen(false)}
                className="w-full py-2.5 bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-600 transition cursor-pointer mt-4"
              >
                Return to Question
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
