import { getRecordedMaxScore } from "../../../shared/lib/questionUtils.js";
import { savedReservationCategory } from "../../../shared/utils/reservationCategory.js";
import { Link } from "react-router-dom";
import { Award, CheckCircle, XCircle } from "lucide-react";

export default function CutoffBenchmarkCard({
  sectionRef,
  result,
  compact = false,
}) {
  const cutoffData = result?.cutoffData;
  const score = result?.score ?? 0;

  const hasCategoryGrid =
    cutoffData?.hasCategoryCutoffs &&
    cutoffData?.cutoffs &&
    Object.keys(cutoffData.cutoffs).length > 1;
  const hasSingleCutoff =
    cutoffData?.categoryCutoff !== null &&
    cutoffData?.categoryCutoff !== undefined;

  const userCat = savedReservationCategory(cutoffData?.userCategory);
  const hasPersonalizedCutoff =
    cutoffData?.hasCategoryCutoffs &&
    Boolean(userCat) &&
    Object.hasOwn(cutoffData?.cutoffs ?? {}, userCat);
  const recordedMaxScore = getRecordedMaxScore(result);
  const categoryCutoffVal = Number(cutoffData?.categoryCutoff ?? 0);
  const scaleMin = Math.min(
    0,
    Number(score),
    hasSingleCutoff ? categoryCutoffVal : 0,
  );
  const scaleMax =
    recordedMaxScore != null && recordedMaxScore > scaleMin
      ? recordedMaxScore
      : Math.max(
          scaleMin + 1,
          Number(score),
          hasSingleCutoff ? categoryCutoffVal : 0,
        );
  const span = Math.max(1, scaleMax - scaleMin);
  const scoreProgressPct = Math.max(
    0,
    Math.min(100, ((Number(score) - scaleMin) / span) * 100),
  );
  const cutoffMarkerPct = Math.max(
    0,
    Math.min(100, ((categoryCutoffVal - scaleMin) / span) * 100),
  );

  return (
    <section
      ref={sectionRef}
      data-section-id="cutoff"
      className="w-full min-w-0"
    >
      <div className="w-full bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        {/* Compact Header */}
        <div className="bg-gradient-to-r from-sky-50/80 via-indigo-50/55 to-teal-50/50 dark:from-sky-950/35 dark:via-indigo-950/20 dark:to-teal-950/20 px-3.5 sm:px-4 py-2.5 sm:py-3 border-b border-sky-100/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/50 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Award className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
              Cutoff Status
            </h3>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {userCat && (
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/50">
                Category: {userCat}
              </span>
            )}
            <Link
              to="/dashboard?tab=personal"
              className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded px-1"
              title="Change reservation category in profile"
            >
              {userCat ? "Change" : "Select category"}
            </Link>
          </div>
        </div>

        <div
          className={compact ? "p-3.5 space-y-3" : "p-3.5 sm:p-5 space-y-3.5"}
        >
          {/* Concise Status Row */}
          <div
            className={`flex ${
              compact
                ? "flex-col gap-2.5"
                : "flex-col sm:flex-row sm:items-center justify-between gap-3"
            }`}
          >
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div
                className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                  hasSingleCutoff
                    ? cutoffData?.isCleared
                      ? "bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border-emerald-200/80 dark:border-emerald-800/50"
                      : "bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border-rose-200/80 dark:border-rose-800/50"
                    : "bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border-indigo-200/80 dark:border-indigo-800/50"
                }`}
              >
                {hasSingleCutoff && !cutoffData?.isCleared ? (
                  <XCircle className="w-5 h-5" />
                ) : (
                  <CheckCircle className="w-5 h-5" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <h4 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight break-words">
                  {hasSingleCutoff
                    ? cutoffData?.isCleared
                      ? hasPersonalizedCutoff
                        ? `Cleared ${userCat} Cutoff!`
                        : "Cleared Official Cutoff!"
                      : hasPersonalizedCutoff
                        ? `Missed ${userCat} Cutoff`
                        : "Missed Official Cutoff"
                    : "Cutoff Not Specified"}
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 font-medium tabular-nums break-words">
                  {hasSingleCutoff ? (
                    <>
                      Scored{" "}
                      <strong className="text-slate-900 dark:text-white">
                        {score}
                      </strong>{" "}
                      / Cutoff{" "}
                      <strong className="text-slate-900 dark:text-white">
                        {cutoffData.categoryCutoff}
                      </strong>{" "}
                      <span
                        className={`ml-0.5 font-bold ${
                          cutoffData?.isCleared
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        (
                        {Number(cutoffData?.margin ?? 0) >= 0
                          ? `+${cutoffData.margin}`
                          : cutoffData.margin}
                        )
                      </span>
                    </>
                  ) : (
                    <>Scored {score} marks · Cutoff awaits update.</>
                  )}
                </p>
              </div>
            </div>

            {userCat && Number(result?.categoryRank) > 0 ? (
              <div className="inline-flex items-center gap-1.5 self-start bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1 rounded-xl border border-slate-200/80 dark:border-slate-700/60 text-[11px] font-extrabold text-slate-900 dark:text-white tabular-nums shrink-0">
                <Award className="w-3.5 h-3.5 text-sky-500" />
                <span>
                  Cat. Rank #{result.categoryRank}
                  {result?.categoryParticipants
                    ? ` / ${result.categoryParticipants.toLocaleString()}`
                    : ""}
                </span>
              </div>
            ) : null}
          </div>

          {/* Slim Single-Cutoff Progress Gauge OR Multi-Category Grid */}
          {hasCategoryGrid ? (
            <div
              className={`pt-2.5 border-t border-slate-100 dark:border-slate-800 grid gap-2 ${
                compact
                  ? "grid-cols-2"
                  : "grid-cols-2 sm:grid-cols-3 md:grid-cols-5"
              }`}
            >
              {Object.entries(cutoffData.cutoffs).map(
                ([cat, cutoffVal], idx) => {
                  const isUserCat = userCat === cat;
                  const clearedThis = Number(score) >= Number(cutoffVal);
                  return (
                    <div
                      key={cat}
                      style={{ "--card-index": Math.min(idx, 5) }}
                      className={`card-enter card-hover-lift cursor-card px-2.5 py-2 rounded-xl border text-center transition-all ${
                        isUserCat
                          ? "ring-2 ring-indigo-500/80 bg-indigo-50/70 dark:bg-indigo-950/35 border-indigo-200 dark:border-indigo-700"
                          : "bg-slate-50/80 dark:bg-slate-800/45 border-slate-200/75 dark:border-slate-700/65"
                      }`}
                    >
                      <div className="flex items-center justify-center gap-1">
                        <span className="text-[11px] font-black text-slate-700 dark:text-slate-200">
                          {cat}
                        </span>
                        {isUserCat && (
                          <span className="text-[9px] font-black uppercase px-1 py-0.2 bg-indigo-600 text-white rounded">
                            YOU
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                        {cutoffVal}
                      </div>
                      <div className="mt-1">
                        <span
                          className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-md ${
                            clearedThis
                              ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50"
                              : "bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {clearedThis ? "Cleared" : "Below"}
                        </span>
                      </div>
                    </div>
                  );
                },
              )}
            </div>
          ) : hasSingleCutoff ? (
            <div className="pt-0.5">
              <div className="relative h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-visible">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    cutoffData?.isCleared ? "bg-emerald-500" : "bg-rose-500"
                  }`}
                  style={{ width: `${scoreProgressPct}%` }}
                />
                <div
                  title={`Cutoff: ${cutoffData.categoryCutoff}`}
                  className="absolute top-1/2 -translate-y-1/2 w-0.5 h-4 bg-slate-700 dark:bg-slate-200 rounded-full"
                  style={{ left: `${cutoffMarkerPct}%` }}
                />
              </div>
              <div className="flex justify-between text-[10px] font-semibold text-slate-400 dark:text-slate-500 mt-1 tabular-nums">
                <span>{scaleMin}</span>
                <span>Cutoff: {cutoffData.categoryCutoff}</span>
                <span>Max: {recordedMaxScore ?? "—"}</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
