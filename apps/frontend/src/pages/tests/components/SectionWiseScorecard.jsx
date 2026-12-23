import { getRecordedMaxScore } from "../../../shared/lib/questionUtils.js";
import { Layers, Clock } from "lucide-react";

export default function SectionWiseScorecard({
  sectionRef,
  subjectBreakdown = {},
  sectionPathRollup = [],
  sectionSubjectRollup = [],
  subjectAccuracies = [],
  formatScoreValue,
  formatTime,
  totalQuestions = 0,
  correctCount = 0,
  wrongCount = 0,
  skippedCount = 0,
  overallAccuracy = 0,
  result,
}) {
  if (Object.keys(subjectBreakdown).length === 0) {
    return null;
  }

  const totalTimeAllSections = subjectAccuracies.reduce(
    (sum, s) => sum + (Number(s.timeSpent) || 0),
    0,
  );
  const resolvedTotalTime = totalTimeAllSections;
  const timeColumnLabel = "Section Time";

  const overallMaxScore =
    getRecordedMaxScore(result) ??
    (subjectAccuracies.length &&
    subjectAccuracies.every((entry) => entry.maxScore != null)
      ? subjectAccuracies.reduce((sum, entry) => sum + entry.maxScore, 0)
      : null);

  return (
    <section
      ref={sectionRef}
      data-section-id="subjects"
      className="w-full min-w-0"
    >
      <div className="w-full bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        {/* Soft Mixed Faded Section Header */}
        <div className="bg-gradient-to-r from-indigo-50/80 via-violet-50/45 to-sky-50/55 dark:from-indigo-950/35 dark:via-violet-950/20 dark:to-sky-950/25 px-3.5 sm:px-5 py-3 border-b border-indigo-100/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                Section-Wise Scorecard
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Score, attempt split, accuracy &amp; recorded time per section
              </p>
            </div>
          </div>
          <span className="text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 px-2.5 py-0.5 rounded-full border border-indigo-200/70 dark:border-indigo-800/50 shrink-0 tabular-nums">
            {Object.keys(subjectBreakdown).length} Sections
          </span>
        </div>

        <p className="px-3.5 sm:px-5 pt-2 text-[11px] text-slate-500 dark:text-slate-400">
          Section time totals only the recorded time attributed to sections. It
          may differ from overall answering time.
        </p>

        {/* Part / module rollup (only when section paths are nested) */}
        {sectionPathRollup?.some((row) => row.depth > 0) && (
          <div className="px-3.5 sm:px-5 py-3 border-b border-indigo-100/70 dark:border-slate-800">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400 mb-2">
              Paper / Part rollup
            </h4>
            <ul className="space-y-1.5">
              {sectionPathRollup.map((row) => {
                const attempted = row.correct + row.wrong;
                const accuracy =
                  attempted > 0
                    ? Math.round((row.correct / attempted) * 100)
                    : 0;
                return (
                  <li
                    key={row.path}
                    className="flex items-center gap-2 text-xs sm:text-sm"
                    style={{ paddingLeft: `${row.depth * 14}px` }}
                  >
                    <span className="font-semibold text-slate-800 dark:text-gray-100 truncate">
                      {row.label}
                    </span>
                    <span className="ml-auto tabular-nums text-slate-500 dark:text-gray-400 whitespace-nowrap">
                      {formatScoreValue
                        ? formatScoreValue(row.score)
                        : row.score}
                      {"/" + (row.maxScore ?? "—")}
                      {row.hasMissing ? "*" : ""}
                      {` · ${accuracy}% · ${row.correct}✓ ${row.wrong}✗`}
                      {formatTime
                        ? ` · ${formatTime(row.timeSpent)}`
                        : row.timeSpent
                          ? ` · ${row.timeSpent}s`
                          : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Combined section x subject breakdown */}
        {sectionSubjectRollup?.some((row) => row.depth > 0) && (
          <div className="px-3.5 sm:px-5 py-3 border-b border-indigo-100/70 dark:border-slate-800">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400 mb-2">
              Section × Subject
            </h4>
            <ul className="space-y-1.5">
              {sectionSubjectRollup.map((row) => {
                const attempted = row.correct + row.wrong;
                const accuracy =
                  attempted > 0
                    ? Math.round((row.correct / attempted) * 100)
                    : 0;
                return (
                  <li
                    key={row.path + "::" + row.subject}
                    className="flex items-center gap-2 text-xs sm:text-sm"
                    style={{ paddingLeft: `${row.depth * 14}px` }}
                  >
                    <span className="font-semibold text-slate-800 dark:text-gray-100 truncate">
                      {row.label}
                      <span className="ml-1.5 font-normal text-slate-500 dark:text-gray-400">
                        {row.subject}
                      </span>
                    </span>
                    <span className="ml-auto tabular-nums text-slate-500 dark:text-gray-400 whitespace-nowrap">
                      {formatScoreValue
                        ? formatScoreValue(row.score)
                        : row.score}
                      {"/" + (row.maxScore ?? "—")}
                      {row.hasMissing ? "*" : ""}
                      {` · ${accuracy}% · ${row.correct}✓ ${row.wrong}✗`}
                      {formatTime
                        ? ` · ${formatTime(row.timeSpent)}`
                        : row.timeSpent
                          ? ` · ${row.timeSpent}s`
                          : ""}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* Mobile / Narrow Tablet Card View (< md) */}
        <div className="md:hidden p-3 space-y-2.5">
          {subjectAccuracies.map((s, idx) => {
            const attempted = s.correct + s.wrong;
            const safeTotal = s.total || 1;
            const correctPct = Math.round((s.correct / safeTotal) * 100);
            const wrongPct = Math.round((s.wrong / safeTotal) * 100);
            return (
              <div
                key={s.subject}
                style={{ "--card-index": Math.min(idx, 6) }}
                className="card-enter rounded-xl bg-slate-50/80 dark:bg-slate-800/45 border border-slate-200/80 dark:border-slate-700/65 p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0 mt-1.5" />
                    <h4 className="font-bold text-xs text-slate-900 dark:text-white leading-snug break-words">
                      {s.subject}
                    </h4>
                  </div>
                  <span
                    className={`inline-flex font-bold text-[11px] px-2 py-0.5 rounded-md shrink-0 tabular-nums ${
                      s.accuracy >= 75
                        ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50"
                        : s.accuracy >= 50
                          ? "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50"
                          : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/50"
                    }`}
                  >
                    {attempted > 0 ? `${s.accuracy}%` : "0%"}
                  </span>
                </div>

                <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden flex">
                  {correctPct > 0 && (
                    <div
                      className="h-full bg-emerald-500"
                      style={{ width: `${correctPct}%` }}
                    />
                  )}
                  {wrongPct > 0 && (
                    <div
                      className="h-full bg-rose-500"
                      style={{ width: `${wrongPct}%` }}
                    />
                  )}
                </div>

                {/* Single-Row Enhanced Metrics Bar on Mobile */}
                <div
                  data-testid="mobile-scorecard-metrics-row"
                  className="scroll-x-mobile flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-700/60 text-[11px] tabular-nums whitespace-nowrap overflow-x-auto shadow-2xs"
                >
                  <span className="inline-flex items-baseline gap-0.5 font-mono font-black text-indigo-600 dark:text-indigo-400 shrink-0">
                    <span>
                      {formatScoreValue ? formatScoreValue(s.score) : s.score}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                      /{s.maxScore ?? "—"}
                    </span>
                  </span>

                  <span
                    aria-hidden="true"
                    className="w-px h-3.5 bg-slate-200 dark:bg-slate-700 shrink-0"
                  />

                  <span className="inline-flex items-center gap-1 font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                    <span className="font-mono font-black">{s.correct}</span>
                    <span className="text-[10px] font-semibold opacity-85">
                      Right
                    </span>
                  </span>

                  <span
                    aria-hidden="true"
                    className="w-px h-3.5 bg-slate-200 dark:bg-slate-700 shrink-0"
                  />

                  <span className="inline-flex items-center gap-1 font-bold text-rose-600 dark:text-rose-400 shrink-0">
                    <span className="font-mono font-black">{s.wrong}</span>
                    <span className="text-[10px] font-semibold opacity-85">
                      Wrong
                    </span>
                  </span>

                  <span
                    aria-hidden="true"
                    className="w-px h-3.5 bg-slate-200 dark:bg-slate-700 shrink-0"
                  />

                  <span className="inline-flex items-center gap-1 font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                    <span className="font-mono font-bold">{s.unattempted}</span>
                    <span className="text-[10px] opacity-85">Skip</span>
                  </span>

                  <span
                    aria-hidden="true"
                    className="w-px h-3.5 bg-slate-200 dark:bg-slate-700 shrink-0"
                  />

                  <span className="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-200 shrink-0">
                    <Clock className="w-3 h-3 text-sky-500 shrink-0" />
                    <span className="font-mono">
                      {formatTime ? formatTime(s.timeSpent) : s.timeSpent}
                    </span>
                  </span>
                </div>
              </div>
            );
          })}

          <div className="rounded-xl bg-gradient-to-r from-indigo-50/90 via-indigo-50/70 to-sky-50/75 dark:from-indigo-950/45 dark:via-indigo-950/35 dark:to-sky-950/25 border border-indigo-200/80 dark:border-indigo-800/50 p-3 flex items-center justify-between gap-2 tabular-nums">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                Overall Total ({totalQuestions} Qs)
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 font-semibold mt-0.5">
                {correctCount} ✓ · {wrongCount} ✗ · {skippedCount} skipped
              </p>
            </div>
            <div className="text-right">
              <p className="text-sm font-black font-mono text-indigo-700 dark:text-indigo-300">
                {formatScoreValue
                  ? formatScoreValue(result?.score ?? 0)
                  : (result?.score ?? 0)}
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  /{overallMaxScore ?? "—"}
                </span>
              </p>
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {overallAccuracy.toFixed(1)}% ·{" "}
                {formatTime ? formatTime(resolvedTotalTime) : 0}
              </p>
            </div>
          </div>
        </div>

        {/* Desktop Proportional 8-Column Full-Width Table (md+ — stretches 100% across card) */}
        <div className="hidden md:block w-full overflow-x-auto">
          <table className="table w-full table-fixed text-left border-collapse text-xs lg:text-sm">
            <thead>
              <tr className="bg-slate-50/90 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800 text-[10px] lg:text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                <th className="py-3 pl-4 pr-2 w-[26%]">Section</th>
                <th className="py-3 px-2 w-[13%]">Score</th>
                <th className="py-3 px-2 w-[13%] text-center">Attempted</th>
                <th className="py-3 px-1.5 w-[9%] text-center text-emerald-600 dark:text-emerald-400">
                  Correct
                </th>
                <th className="py-3 px-1.5 w-[9%] text-center text-rose-600 dark:text-rose-400">
                  Wrong
                </th>
                <th className="py-3 px-1.5 w-[9%] text-center">Skipped</th>
                <th className="py-3 px-2 w-[11%] text-center">Accuracy</th>
                <th className="py-3 pl-2 pr-4 w-[10%] text-right">
                  {timeColumnLabel}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium tabular-nums">
              {subjectAccuracies.map((s) => {
                const attempted = s.correct + s.wrong;
                const safeTotal = Math.max(1, s.total);
                const attemptPct = Math.min(
                  100,
                  Math.round((attempted / safeTotal) * 100),
                );
                const scoreFillPct =
                  s.maxScore > 0
                    ? Math.max(0, Math.min(100, (s.score / s.maxScore) * 100))
                    : 0;

                return (
                  <tr
                    key={s.subject}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/45 transition-colors align-middle"
                  >
                    <td className="py-3 pl-4 pr-2 font-bold text-slate-900 dark:text-white">
                      <div className="flex items-start gap-2 min-w-0">
                        <span className="w-2 h-2 rounded-full bg-indigo-500 shrink-0 mt-1.5" />
                        <span className="leading-snug break-words">
                          {s.subject}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-2">
                      <div className="relative h-8 rounded-lg bg-slate-50/80 dark:bg-slate-800/45 border border-slate-200/50 dark:border-slate-700/40 overflow-hidden flex items-center px-2">
                        <div
                          className="absolute inset-y-0 left-0 bg-indigo-100/80 dark:bg-indigo-500/20"
                          style={{ width: `${scoreFillPct}%` }}
                        />
                        <span
                          className={`relative z-10 font-black font-mono text-xs ${
                            s.score < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-900 dark:text-white"
                          }`}
                          title={
                            s.hasMissing
                              ? "Some questions in this section have missing marking metadata"
                              : undefined
                          }
                        >
                          {formatScoreValue
                            ? formatScoreValue(s.score)
                            : s.score}
                          <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                            /{s.maxScore ?? "—"}
                            {s.hasMissing ? "*" : ""}
                          </span>
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-2 text-center">
                      <div className="relative h-8 rounded-lg bg-slate-50/80 dark:bg-slate-800/45 border border-slate-200/50 dark:border-slate-700/40 overflow-hidden flex items-center justify-center px-2">
                        <div
                          className="absolute inset-y-0 left-0 bg-sky-100/80 dark:bg-sky-500/20"
                          style={{ width: `${attemptPct}%` }}
                        />
                        <span className="relative z-10 font-extrabold font-mono text-xs text-slate-900 dark:text-white">
                          {attempted}
                          <span className="text-[10px] font-semibold text-slate-400 dark:text-slate-500">
                            /{s.total}
                          </span>
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-1.5 text-center">
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md font-bold font-mono text-xs bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50">
                        {s.correct}
                      </span>
                    </td>

                    <td className="py-3 px-1.5 text-center">
                      <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-md font-bold font-mono text-xs bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/50">
                        {s.wrong}
                      </span>
                    </td>

                    <td className="py-3 px-1.5 text-center font-semibold font-mono text-xs text-slate-500 dark:text-slate-400">
                      {s.unattempted}
                    </td>

                    <td className="py-3 px-2 text-center">
                      <div className="relative h-8 rounded-lg bg-slate-50/80 dark:bg-slate-800/45 border border-slate-200/50 dark:border-slate-700/40 overflow-hidden flex items-center justify-center px-2">
                        <div
                          className={`absolute inset-y-0 left-0 ${
                            s.accuracy >= 75
                              ? "bg-emerald-100/85 dark:bg-emerald-500/20"
                              : s.accuracy >= 50
                                ? "bg-amber-100/85 dark:bg-amber-500/20"
                                : "bg-rose-100/85 dark:bg-rose-500/20"
                          }`}
                          style={{
                            width: `${attempted > 0 ? s.accuracy : 0}%`,
                          }}
                        />
                        <span className="relative z-10 font-extrabold font-mono text-xs text-slate-900 dark:text-white">
                          {attempted > 0 ? `${s.accuracy}%` : "0%"}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 pl-2 pr-4 text-right font-bold font-mono text-xs text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {formatTime ? formatTime(s.timeSpent) : s.timeSpent}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 dark:bg-slate-900/90 font-black border-t-2 border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white tabular-nums">
                <td className="py-3 pl-4 pr-2 uppercase tracking-wider">
                  Overall Total
                </td>
                <td className="py-3 px-2 font-mono text-indigo-700 dark:text-indigo-300">
                  {formatScoreValue
                    ? formatScoreValue(result?.score || 0)
                    : result?.score || 0}
                  <span className="text-[10px] font-semibold text-slate-400">
                    /{overallMaxScore ?? "—"}
                  </span>
                </td>
                <td className="py-3 px-2 text-center font-mono">
                  {correctCount + wrongCount}
                  <span className="text-[10px] font-semibold text-slate-400">
                    /{totalQuestions}
                  </span>
                </td>
                <td className="py-3 px-1.5 text-center font-mono text-emerald-600 dark:text-emerald-400">
                  {correctCount}
                </td>
                <td className="py-3 px-1.5 text-center font-mono text-rose-600 dark:text-rose-400">
                  {wrongCount}
                </td>
                <td className="py-3 px-1.5 text-center font-mono text-slate-500 dark:text-slate-400">
                  {skippedCount}
                </td>
                <td className="py-3 px-2 text-center">
                  <span className="bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/50 px-2 py-0.5 rounded-md font-bold font-mono text-xs">
                    {overallAccuracy.toFixed(1)}%
                  </span>
                </td>
                <td className="py-3 pl-2 pr-4 text-right font-mono whitespace-nowrap">
                  {formatTime ? formatTime(resolvedTotalTime) : 0}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </section>
  );
}
