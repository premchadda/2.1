import {
  BarChartBig,
  Sparkles,
  TrendingUp,
  AlertTriangle,
  HelpCircle,
} from "lucide-react";

const DIFFICULTY_STYLES = {
  Easy: {
    badge:
      "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/50",
    bar: "bg-emerald-500",
    dot: "bg-emerald-500",
  },
  Medium: {
    badge:
      "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/50",
    bar: "bg-amber-500",
    dot: "bg-amber-500",
  },
  Hard: {
    badge:
      "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-800/50",
    bar: "bg-rose-500",
    dot: "bg-rose-500",
  },
};

export default function MarksAndDifficultySection({
  sectionRef,
  marksImpact,
  difficultyBreakdown = [],
  formatScoreValue,
  formatTime,
}) {
  const {
    earnedMarks = 0,
    penaltyMarks = 0,
    unattemptedMarks = 0,
    totalPossibleMarks = 0,
    netAttemptRetentionPct = 0,
    wrongCount = 0,
  } = marksImpact || {};

  const hasMarksData =
    totalPossibleMarks > 0 || earnedMarks > 0 || penaltyMarks > 0;
  const hasDifficultyData = difficultyBreakdown.some((d) => d.total > 0);

  if (!hasMarksData && !hasDifficultyData) {
    return null;
  }

  const fmt = (val) =>
    formatScoreValue ? formatScoreValue(val) : Number(val || 0).toFixed(1);

  const earnedBarPct =
    totalPossibleMarks > 0
      ? Math.min(100, Math.max(0, (earnedMarks / totalPossibleMarks) * 100))
      : 0;
  const penaltyBarPct =
    totalPossibleMarks > 0
      ? Math.min(
          100 - earnedBarPct,
          Math.max(0, (penaltyMarks / totalPossibleMarks) * 100),
        )
      : 0;
  const skippedBarPct = Math.max(0, 100 - earnedBarPct - penaltyBarPct);

  return (
    <section
      ref={sectionRef}
      data-section-id="difficulty"
      className="scroll-mt-4"
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
        {/* Soft Mixed Faded Section Header */}
        <div className="bg-gradient-to-r from-indigo-50/80 via-sky-50/55 to-amber-50/50 dark:from-indigo-950/35 dark:via-sky-950/20 dark:to-amber-950/20 px-4 sm:px-5 py-3.5 border-b border-indigo-100/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <BarChartBig className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                Marks Impact &amp; Difficulty Analysis
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                How positive scoring, negative penalties &amp; question
                difficulty shaped your total
              </p>
            </div>
          </div>
          {hasMarksData && (
            <span className="bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/50 text-[10px] sm:text-xs font-semibold px-2.5 py-0.5 rounded-full tabular-nums shrink-0">
              {netAttemptRetentionPct}% Retention
            </span>
          )}
        </div>

        <div className="p-3.5 sm:p-5 space-y-5">
          {/* A. Score Waterfall / Marks Impact */}
          {hasMarksData && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
                <div className="card-hover-lift cursor-card rounded-xl p-3 bg-emerald-50/55 dark:bg-emerald-950/20 border border-emerald-200/70 dark:border-emerald-900/40">
                  <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                    <span>Marks Gained</span>
                    <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                  </div>
                  <p className="text-lg sm:text-xl font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-300 mt-1">
                    +{fmt(earnedMarks)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    From correct answers
                  </p>
                </div>

                <div className="card-hover-lift cursor-card rounded-xl p-3 bg-rose-50/55 dark:bg-rose-950/20 border border-rose-200/70 dark:border-rose-900/40">
                  <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                    <span>Negative Penalty</span>
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  </div>
                  <p className="text-lg sm:text-xl font-black font-mono tabular-nums text-rose-700 dark:text-rose-300 mt-1">
                    -{fmt(penaltyMarks)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Lost across {wrongCount} wrong Qs
                  </p>
                </div>

                <div className="card-hover-lift cursor-card rounded-xl p-3 bg-slate-50/80 dark:bg-slate-800/45 border border-slate-200/75 dark:border-slate-700/60">
                  <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <span>Skipped Potential</span>
                    <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                  </div>
                  <p className="text-lg sm:text-xl font-black font-mono tabular-nums text-slate-800 dark:text-slate-200 mt-1">
                    {fmt(unattemptedMarks)}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Marks in unattempted Qs
                  </p>
                </div>

                <div className="card-hover-lift cursor-card rounded-xl p-3 bg-indigo-50/55 dark:bg-indigo-950/20 border border-indigo-200/70 dark:border-indigo-900/40">
                  <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                    <span>Scoring Efficiency</span>
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  </div>
                  <p className="text-lg sm:text-xl font-black font-mono tabular-nums text-indigo-700 dark:text-indigo-300 mt-1">
                    {netAttemptRetentionPct}%
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Net score retained
                  </p>
                </div>
              </div>

              {/* Combined Mark Distribution Bar */}
              {totalPossibleMarks > 0 && (
                <div className="rounded-xl bg-slate-50/75 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-700/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-2">
                    <span>
                      Total Marks Allocation ({fmt(totalPossibleMarks)} Max)
                    </span>
                    <div className="flex flex-wrap items-center gap-3 text-[10px]">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        Gained ({Math.round(earnedBarPct)}%)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-rose-500" />
                        Penalty Lost ({Math.round(penaltyBarPct)}%)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                        Unattempted ({Math.round(skippedBarPct)}%)
                      </span>
                    </div>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden flex">
                    {earnedBarPct > 0 && (
                      <div
                        className="h-full bg-emerald-500 transition-all duration-500"
                        style={{ width: `${earnedBarPct}%` }}
                      />
                    )}
                    {penaltyBarPct > 0 && (
                      <div
                        className="h-full bg-rose-500 transition-all duration-500"
                        style={{ width: `${penaltyBarPct}%` }}
                      />
                    )}
                  </div>
                  {wrongCount > 0 && penaltyMarks > 0 && (
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-2">
                      Tip: Skipping uncertain guesses to eliminate your{" "}
                      <strong className="text-rose-600 dark:text-rose-400 font-bold">
                        -{fmt(penaltyMarks)} negative marks
                      </strong>{" "}
                      would raise your net score to{" "}
                      <strong className="text-emerald-600 dark:text-emerald-400 font-bold">
                        {fmt(earnedMarks)}
                      </strong>
                      .
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* B. Difficulty Breakdown Cards */}
          {hasDifficultyData && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Performance by Question Difficulty
                </h4>
                <span className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                  Accuracy &amp; attempt rate
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                {difficultyBreakdown.map((tier, idx) => {
                  const style =
                    DIFFICULTY_STYLES[tier.level] || DIFFICULTY_STYLES.Medium;
                  const attempted = tier.correct + tier.wrong;
                  return (
                    <div
                      key={tier.level}
                      style={{ "--card-index": idx }}
                      className="card-enter card-hover-lift cursor-card rounded-xl bg-slate-50/75 dark:bg-slate-800/45 border border-slate-200/75 dark:border-slate-700/65 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-bold ${style.badge}`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${style.dot}`}
                          />
                          {tier.level}
                        </span>
                        <span className="text-xs font-black font-mono tabular-nums text-slate-800 dark:text-slate-100">
                          {attempted > 0 ? `${tier.accuracy}% Acc.` : "0% Att."}
                        </span>
                      </div>

                      <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${style.bar}`}
                          style={{ width: `${tier.accuracy}%` }}
                        />
                      </div>

                      <div className="grid grid-cols-3 gap-1 text-center pt-0.5">
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/50 py-1.5 border border-slate-200/60 dark:border-slate-700/50">
                          <p className="text-xs font-black text-emerald-600 dark:text-emerald-400 tabular-nums">
                            {tier.correct}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            Correct
                          </p>
                        </div>
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/50 py-1.5 border border-slate-200/60 dark:border-slate-700/50">
                          <p className="text-xs font-black text-rose-600 dark:text-rose-400 tabular-nums">
                            {tier.wrong}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            Wrong
                          </p>
                        </div>
                        <div className="rounded-lg bg-white/80 dark:bg-slate-900/50 py-1.5 border border-slate-200/60 dark:border-slate-700/50">
                          <p className="text-xs font-black text-slate-600 dark:text-slate-300 tabular-nums">
                            {tier.unattempted}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400">
                            Skipped
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums pt-0.5">
                        <span>{tier.total} Questions</span>
                        <span>
                          {tier.avgTime > 0
                            ? `Avg ${formatTime ? formatTime(tier.avgTime) : `${tier.avgTime}s`}/Q`
                            : `${tier.attemptRate}% attempted`}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
