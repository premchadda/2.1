import { useState, useEffect, useRef } from "react";
import PropTypes from "prop-types";
import {
  Sparkles,
  Lightbulb,
  Footprints,
  FilterX,
  X,
  AlertTriangle,
  Languages,
  CheckCircle2,
} from "lucide-react";
import MathRenderer from "../../../shared/components/MathRenderer";
import { api } from "../../../shared/lib/dataService";

const TIERS = [
  {
    tier: 1,
    label: "Concept Clue",
    penalty: "5% penalty",
    icon: Lightbulb,
    badgeColor:
      "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
    activeColor: "border-blue-500 bg-blue-50/50 dark:bg-blue-950/30",
    desc: "Governing theorem & formula",
  },
  {
    tier: 2,
    label: "Approach Clue",
    penalty: "15% penalty",
    icon: Footprints,
    badgeColor:
      "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
    activeColor: "border-amber-500 bg-amber-50/50 dark:bg-amber-950/30",
    desc: "Problem setup & decomposition",
  },
  {
    tier: 3,
    label: "Elimination",
    penalty: "25% penalty",
    icon: FilterX,
    badgeColor:
      "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300",
    activeColor: "border-rose-500 bg-rose-50/50 dark:bg-rose-950/30",
    desc: "Eliminates trap distractors",
  },
];

export default function SocraticHintModal({
  isOpen,
  onClose,
  question,
  questionIndex = 0,
  telemetry = {},
  onHintApplied,
}) {
  const [activeTier, setActiveTier] = useState(1);
  const [language, setLanguage] = useState("en");
  const [loading, setLoading] = useState(false);
  const [hintData, setHintData] = useState({});
  const [error, setError] = useState(null);
  const dialogRef = useRef(null);
  const inFlightHintKeyRef = useRef(null);

  const questionId = question?.id || question?._id;

  // Escape-to-close + focus move on open, focus restore on close.
  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleEsc);

    const prevFocused = document.activeElement;
    dialogRef.current?.focus();

    return () => {
      document.removeEventListener("keydown", handleEsc);
      if (
        prevFocused &&
        typeof prevFocused.focus === "function" &&
        document.contains(prevFocused)
      ) {
        prevFocused.focus();
      }
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !questionId) return;

    // Fetch hint for activeTier & language if not cached (scoped per question)
    const cacheKey = `${questionId}_${activeTier}_${language}`;
    const cached = hintData[cacheKey];
    if (cached) {
      if (onHintApplied) {
        onHintApplied({
          questionId,
          tier: activeTier,
          penaltyFactor: cached.penaltyFactor || 0.05,
        });
      }
      return;
    }

    let isMounted = true;
    // Guard against React 18 StrictMode double-invocation firing duplicate POSTs
    // while the same hint request is already in flight.
    if (inFlightHintKeyRef.current === cacheKey) return;
    inFlightHintKeyRef.current = cacheKey;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    api
      .post(
        `/api/intelligence/questions/${questionId}/socratic-hint`,
        {
          tier: activeTier,
          language,
          telemetry: {
            timeSpentSeconds: telemetry.timeSpentSeconds || 60,
            benchmarkTimeSeconds: telemetry.benchmarkTimeSeconds || 60,
            selectionChanges: telemetry.selectionChanges || 0,
            idleTimeSeconds: telemetry.idleTimeSeconds || 0,
          },
        },
        { signal: controller.signal },
      )
      .then((res) => {
        if (!isMounted) return;
        const data = res.data?.data || res.data || {};
        setHintData((prev) => ({
          ...prev,
          [cacheKey]: data,
        }));
        if (onHintApplied) {
          onHintApplied({
            questionId,
            tier: activeTier,
            penaltyFactor: data.penaltyFactor || 0.05,
          });
        }
      })
      .catch((err) => {
        if (
          !isMounted ||
          err?.code === "ERR_CANCELED" ||
          err?.name === "CanceledError" ||
          err?.name === "AbortError"
        )
          return;
        // No fabricated fallback hint — surface the failure honestly.
        setError(
          language === "hi"
            ? "संकेत उपलब्ध नहीं है। कृपया अपना कनेक्शन जांचें और पुनः प्रयास करें।"
            : "Hint unavailable. Please check your connection and try again.",
        );
      })
      .finally(() => {
        if (inFlightHintKeyRef.current === cacheKey) {
          inFlightHintKeyRef.current = null;
        }
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
      if (inFlightHintKeyRef.current === cacheKey) {
        inFlightHintKeyRef.current = null;
      }
      controller.abort();
    };
  }, [isOpen, questionId, activeTier, language]);

  if (!isOpen) return null;

  const currentHint = hintData[`${questionId}_${activeTier}_${language}`];

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="socratic-hint-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200"
    >
      <div className="relative w-full max-w-lg bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl shadow-2xl border border-purple-100 dark:border-purple-900/40 max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-gray-100 dark:border-gray-700 bg-gradient-to-r from-purple-500/10 via-indigo-500/10 to-transparent">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-purple-600 to-indigo-600 flex items-center justify-center text-white shadow-sm shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="socratic-hint-title"
                className="text-sm sm:text-base font-extrabold text-gray-900 dark:text-white truncate"
                title="AI Socratic Guide"
              >
                AI Socratic Guide
              </h2>
              <p
                className="text-[11px] text-gray-500 dark:text-gray-400 truncate"
                title={`Question ${questionIndex + 1} • Guided clues without spoiling the answer`}
              >
                Question {questionIndex + 1} • Guided clues without spoiling the
                answer
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Language Toggle */}
            <button
              onClick={() => setLanguage((l) => (l === "en" ? "hi" : "en"))}
              title="Toggle Hindi / English"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-bold border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-700/60 text-gray-700 dark:text-gray-200 hover:bg-gray-100 transition-colors"
            >
              <Languages className="w-3.5 h-3.5 text-indigo-500" />
              <span>{language === "en" ? "हिन्दी" : "English"}</span>
            </button>

            <button
              onClick={onClose}
              aria-label="Close Hint Modal"
              className="p-1 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1">
          {/* Tier Selector */}
          <div className="grid grid-cols-3 gap-2">
            {TIERS.map((t) => {
              const Icon = t.icon;
              const isActive = activeTier === t.tier;
              return (
                <button
                  key={t.tier}
                  onClick={() => setActiveTier(t.tier)}
                  className={`p-2 sm:p-3 rounded-xl border text-left transition-all flex flex-col justify-between ${
                    isActive
                      ? `${t.activeColor} border-purple-500 ring-2 ring-purple-500/20 shadow-xs`
                      : "border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/40"
                  }`}
                >
                  <div className="flex items-center justify-between w-full mb-1">
                    <Icon
                      className={`w-4 h-4 ${
                        isActive
                          ? "text-purple-600 dark:text-purple-400"
                          : "text-gray-500 dark:text-gray-400"
                      }`}
                    />
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full ${t.badgeColor}`}
                    >
                      Tier {t.tier}
                    </span>
                  </div>
                  <div>
                    <p className="text-xs font-bold text-gray-900 dark:text-white leading-tight">
                      {t.label}
                    </p>
                    <p className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold mt-0.5">
                      {t.penalty}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Friction Indicator Alert */}
          {telemetry.frictionScore >= 0.6 && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 text-indigo-900 dark:text-indigo-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold">Cognitive Friction Detected: </span>
                <span>
                  You have spent elevated time on this question. Reviewing this
                  clue will help unlock the initial step without losing attempt
                  momentum.
                </span>
              </div>
            </div>
          )}

          {/* Hint Display Box */}
          <div className="min-h-[120px] p-4 rounded-xl bg-slate-50 dark:bg-gray-900/80 border border-slate-200 dark:border-gray-700 flex flex-col justify-center">
            {loading ? (
              <div
                role="status"
                aria-busy="true"
                aria-label="Synthesizing Socratic clue"
                className="space-y-2.5 py-2"
              >
                <span className="sr-only">Synthesizing Socratic clue...</span>
                <div
                  aria-hidden="true"
                  className="h-3.5 w-2/5 rounded skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-3.5 w-full rounded skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-3.5 w-11/12 rounded skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-3.5 w-3/4 rounded skeleton-enhanced"
                />
              </div>
            ) : error ? (
              <p className="text-xs text-rose-500">{error}</p>
            ) : currentHint?.hint ? (
              <div className="text-xs sm:text-sm text-gray-800 dark:text-gray-200 leading-relaxed space-y-2">
                <MathRenderer text={currentHint.hint} />
                {currentHint.eliminatedOptionIndices?.length > 0 && (
                  <div className="mt-3 pt-2 border-t border-gray-200 dark:border-gray-700 flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      Trap options eliminated: [
                      {currentHint.eliminatedOptionIndices
                        .map((idx) => String.fromCharCode(65 + idx))
                        .join(", ")}
                      ]
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-gray-400 text-center">
                Select a clue tier to unlock pedagogical guidance.
              </p>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-gray-100 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80 flex items-center justify-between text-xs">
          <span className="text-gray-500 dark:text-gray-400 text-[11px]">
            Penalty is deducted only from final question score
          </span>
          <button
            onClick={onClose}
            className="px-4 py-2 bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-bold rounded-xl shadow-xs hover:opacity-95 active:scale-[0.98] transition cursor-pointer"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
}

SocraticHintModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  question: PropTypes.object,
  questionIndex: PropTypes.number,
  telemetry: PropTypes.object,
  onHintApplied: PropTypes.func,
};
