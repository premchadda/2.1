import { useMemo, useState } from "react";
import { Users, Crown } from "lucide-react";

const MetricCellBar = ({ valueLabel, pct = 0, tone = "indigo" }) => {
  const toneClasses = {
    indigo: "bg-indigo-100/80 dark:bg-indigo-500/20",
    emerald: "bg-emerald-100/80 dark:bg-emerald-500/20",
    green: "bg-green-100/80 dark:bg-green-500/20",
    rose: "bg-rose-100/80 dark:bg-rose-500/20",
    amber: "bg-amber-100/80 dark:bg-amber-500/20",
  }[tone];

  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));

  return (
    <div className="relative h-9 rounded-lg bg-slate-50/70 dark:bg-slate-800/40 overflow-hidden flex items-center px-2.5 border border-slate-200/50 dark:border-slate-700/40">
      <div
        className={`absolute inset-y-0 left-0 transition-all duration-500 ${toneClasses}`}
        style={{ width: `${safePct}%` }}
      />
      <span className="relative z-10 text-xs font-extrabold text-slate-900 dark:text-white font-mono tabular-nums whitespace-nowrap">
        {valueLabel}
      </span>
    </div>
  );
};

export default function TopperComparisonSection({
  sectionRef,
  result,
  subjectAccuracies = [],
  leaderboardEntries = [],
  questions = [],
  correctCount = 0,
  wrongCount = 0,
  overallAccuracy = 0,
  totalQuestions = 0,
  maxScore = 200,
  formatScoreValue,
  formatTime,
}) {
  const [selectedScope, setSelectedScope] = useState("overall");

  const fmtScore = (v) =>
    formatScoreValue ? formatScoreValue(v) : Number(v || 0).toFixed(1);
  const fmtSec = (s) => (formatTime ? formatTime(s) : `${Math.round(s || 0)}s`);

  const rows = useMemo(() => {
    const safeMaxScore = Math.max(1, Number(maxScore) || 200);
    const safeTotalQ = Math.max(1, Number(totalQuestions) || 1);
    const totalDuration = Math.max(1, Number(result?.totalTime || 3600));
    const userTime = Number(result?.timeSpent ?? result?.timeTaken ?? 0);

    if (selectedScope === "overall") {
      const userRow = {
        key: "you",
        label: "You",
        score: Number(result?.score ?? 0),
        maxMarks: safeMaxScore,
        accuracy: Number(overallAccuracy || 0),
        correct: correctCount,
        wrong: wrongCount,
        qCount: safeTotalQ,
        timeSpent: userTime,
        timeLimit: totalDuration,
      };

      const backendTopper = result?.comparisonStats?.topper;
      const backendAvg = result?.comparisonStats?.average;
      const lbTopper = leaderboardEntries[0] || null;
      const lbAvgScore =
        leaderboardEntries.length > 0
          ? leaderboardEntries.reduce((s, e) => s + Number(e.score || 0), 0) /
            leaderboardEntries.length
          : null;
      const lbAvgAccEntries = leaderboardEntries.filter(
        (e) => e.accuracy !== null && e.accuracy !== undefined,
      );
      const lbAvgAcc =
        lbAvgAccEntries.length > 0
          ? lbAvgAccEntries.reduce((s, e) => s + Number(e.accuracy || 0), 0) /
            lbAvgAccEntries.length
          : null;

      const topperRow = {
        key: "topper",
        label: "Topper",
        score:
          backendTopper?.score !== undefined
            ? Number(backendTopper.score)
            : lbTopper
              ? Number(lbTopper.score)
              : userRow.score,
        maxMarks: safeMaxScore,
        accuracy:
          backendTopper?.accuracy !== null &&
          backendTopper?.accuracy !== undefined
            ? Number(backendTopper.accuracy)
            : lbTopper?.accuracy !== null && lbTopper?.accuracy !== undefined
              ? Number(lbTopper.accuracy)
              : null,
        correct: backendTopper?.correct ?? null,
        wrong: backendTopper?.wrong ?? null,
        qCount: safeTotalQ,
        timeSpent: backendTopper?.timeSpent ?? lbTopper?.timeSpent ?? null,
        timeLimit: totalDuration,
      };

      const avgRow = {
        key: "avg",
        label: "Cohort Avg",
        score:
          backendAvg?.score !== undefined
            ? Number(backendAvg.score)
            : lbAvgScore !== null
              ? Number(lbAvgScore.toFixed(1))
              : userRow.score,
        maxMarks: safeMaxScore,
        accuracy:
          backendAvg?.accuracy !== null && backendAvg?.accuracy !== undefined
            ? Number(backendAvg.accuracy)
            : lbAvgAcc !== null
              ? Number(lbAvgAcc.toFixed(1))
              : null,
        correct:
          backendAvg?.correct !== null && backendAvg?.correct !== undefined
            ? Math.round(backendAvg.correct)
            : null,
        wrong:
          backendAvg?.wrong !== null && backendAvg?.wrong !== undefined
            ? Math.round(backendAvg.wrong)
            : null,
        qCount: safeTotalQ,
        timeSpent: backendAvg?.timeSpent ?? null,
        timeLimit: totalDuration,
      };

      return [userRow, topperRow, avgRow];
    }

    // Section-scoped real comparison (Your section stats + community question stats where available)
    const secStat = subjectAccuracies.find((s) => s.subject === selectedScope);
    if (!secStat) return [];

    const secQs = questions.filter(
      (q) => (q.section || q.subject || "General") === selectedScope,
    );
    const secComm = secQs.filter((q) => q.communityStats?.attempts > 0);
    const commAvgAcc =
      secComm.length > 0
        ? Math.round(
            secComm.reduce(
              (sum, q) => sum + Number(q.communityStats.correctPercentage || 0),
              0,
            ) / secComm.length,
          )
        : null;
    const secCommTime = secComm.filter(
      (q) =>
        q.communityStats?.averageTimeSeconds !== null &&
        q.communityStats?.averageTimeSeconds !== undefined,
    );
    const commAvgSecTotal =
      secCommTime.length > 0
        ? Math.round(
            secCommTime.reduce(
              (sum, q) =>
                sum + Number(q.communityStats.averageTimeSeconds || 0),
              0,
            ) *
              (secQs.length / secCommTime.length),
          )
        : null;

    const secMaxMarks = Math.max(
      1,
      Number(secStat.maxScore) || secStat.total * 2,
    );

    return [
      {
        key: "you",
        label: "You",
        score: Number(secStat.score || 0),
        maxMarks: secMaxMarks,
        accuracy: Number(secStat.accuracy || 0),
        correct: secStat.correct,
        wrong: secStat.wrong,
        qCount: Math.max(1, secStat.total),
        timeSpent: Number(secStat.timeSpent || 0),
        timeLimit: Math.max(60, secStat.timeSpent || 60),
      },
      {
        key: "avg",
        label: "Community Avg",
        score: null,
        maxMarks: secMaxMarks,
        accuracy: commAvgAcc,
        correct: null,
        wrong: null,
        qCount: Math.max(1, secStat.total),
        timeSpent: commAvgSecTotal,
        timeLimit: Math.max(60, secStat.timeSpent || commAvgSecTotal || 60),
      },
    ];
  }, [
    selectedScope,
    maxScore,
    totalQuestions,
    result,
    overallAccuracy,
    correctCount,
    wrongCount,
    leaderboardEntries,
    subjectAccuracies,
    questions,
  ]);

  if (!result) return null;

  return (
    <section ref={sectionRef} data-section-id="compare" className="scroll-mt-4">
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-r from-violet-50/75 via-indigo-50/50 to-amber-50/55 dark:from-violet-950/35 dark:via-indigo-950/20 dark:to-amber-950/20 px-4 sm:px-5 py-3.5 border-b border-indigo-100/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-violet-50 dark:bg-violet-950/50 border border-violet-200/70 dark:border-violet-800/50 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                Compare with Topper
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Benchmark your score, accuracy &amp; pace against the topper and
                cohort average
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50 text-[10px] sm:text-xs font-semibold px-2.5 py-0.5 rounded-full tabular-nums shrink-0">
            <Crown className="w-3 h-3" />
            {Math.max(
              1,
              Number(
                result?.totalParticipants || leaderboardEntries.length || 1,
              ),
            )}{" "}
            Aspirants
          </span>
        </div>

        <div className="p-3.5 sm:p-5 space-y-4">
          {/* Scope Pills Row */}
          {subjectAccuracies.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              <button
                type="button"
                onClick={() => setSelectedScope("overall")}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                  selectedScope === "overall"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                }`}
              >
                Overall
              </button>
              {subjectAccuracies.map((sec) => (
                <button
                  key={sec.subject}
                  type="button"
                  onClick={() => setSelectedScope(sec.subject)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    selectedScope === sec.subject
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700"
                  }`}
                >
                  {sec.subject}
                </button>
              ))}
            </div>
          )}

          {selectedScope === "overall" && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Elapsed time includes time before final submission, including the
              submit summary. It is not answering time.
            </p>
          )}

          {/* Mobile Stacked Cards (< md) */}
          <div className="md:hidden space-y-2.5">
            {rows.map((r) => (
              <div
                key={r.key}
                className={`rounded-xl border p-3 space-y-2 ${
                  r.key === "you"
                    ? "bg-indigo-50/55 dark:bg-indigo-950/25 border-indigo-200 dark:border-indigo-800/60"
                    : "bg-slate-50/75 dark:bg-slate-800/45 border-slate-200/75 dark:border-slate-700/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                    {r.key === "topper" && (
                      <Crown className="w-3.5 h-3.5 text-amber-500" />
                    )}
                    {r.label}
                  </span>
                  <span className="text-xs font-black font-mono text-indigo-600 dark:text-indigo-400 tabular-nums">
                    {r.score !== null
                      ? `${fmtScore(r.score)} / ${r.maxMarks}`
                      : "—"}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 text-center tabular-nums">
                  <div className="rounded-lg bg-white dark:bg-slate-900/60 py-1 border border-slate-200/50 dark:border-slate-700/40">
                    <p className="text-[11px] font-black text-emerald-600 dark:text-emerald-400">
                      {r.accuracy !== null ? `${Math.round(r.accuracy)}%` : "—"}
                    </p>
                    <p className="text-[9px] text-slate-400">Acc</p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900/60 py-1 border border-slate-200/50 dark:border-slate-700/40">
                    <p className="text-[11px] font-black text-emerald-600 dark:text-emerald-400">
                      {r.correct !== null ? r.correct : "—"}
                    </p>
                    <p className="text-[9px] text-slate-400">Right</p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900/60 py-1 border border-slate-200/50 dark:border-slate-700/40">
                    <p className="text-[11px] font-black text-rose-600 dark:text-rose-400">
                      {r.wrong !== null ? r.wrong : "—"}
                    </p>
                    <p className="text-[9px] text-slate-400">Wrong</p>
                  </div>
                  <div className="rounded-lg bg-white dark:bg-slate-900/60 py-1 border border-slate-200/50 dark:border-slate-700/40">
                    <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      {r.timeSpent !== null ? fmtSec(r.timeSpent) : "—"}
                    </p>
                    <p className="text-[9px] text-slate-400">
                      {selectedScope === "overall"
                        ? "Elapsed Time"
                        : "Section Time"}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop / Tablet Comparison Matrix Table */}
          <div className="hidden md:block w-full overflow-x-auto">
            <table className="table w-full table-fixed text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-slate-800 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-2 w-[17%]">Standing</th>
                  <th className="py-2.5 px-1.5 w-[21%]">Score</th>
                  <th className="py-2.5 px-1.5 w-[16%]">Accuracy</th>
                  <th className="py-2.5 px-1.5 w-[16%]">Correct</th>
                  <th className="py-2.5 px-1.5 w-[15%]">Wrong</th>
                  <th className="py-2.5 pl-1.5 w-[15%]">
                    {selectedScope === "overall"
                      ? "Elapsed Time"
                      : "Section Time"}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {rows.map((r) => (
                  <tr
                    key={r.key}
                    className={
                      r.key === "you"
                        ? "bg-indigo-50/35 dark:bg-indigo-950/20"
                        : ""
                    }
                  >
                    <td className="py-2.5 pr-3 font-extrabold text-xs sm:text-sm text-slate-900 dark:text-white whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        {r.key === "topper" && (
                          <Crown className="w-3.5 h-3.5 text-amber-500" />
                        )}
                        {r.label}
                      </span>
                    </td>
                    <td className="py-2.5 px-2">
                      <MetricCellBar
                        valueLabel={
                          r.score !== null
                            ? `${fmtScore(r.score)} / ${r.maxMarks}`
                            : "—"
                        }
                        pct={
                          r.score !== null
                            ? (Math.max(0, r.score) / r.maxMarks) * 100
                            : 0
                        }
                        tone="indigo"
                      />
                    </td>
                    <td className="py-2.5 px-2">
                      <MetricCellBar
                        valueLabel={
                          r.accuracy !== null
                            ? `${Number(r.accuracy).toFixed(1)}%`
                            : "—"
                        }
                        pct={r.accuracy ?? 0}
                        tone="emerald"
                      />
                    </td>
                    <td className="py-2.5 px-2">
                      <MetricCellBar
                        valueLabel={
                          r.correct !== null
                            ? `${r.correct} / ${r.qCount}`
                            : "—"
                        }
                        pct={
                          r.correct !== null ? (r.correct / r.qCount) * 100 : 0
                        }
                        tone="green"
                      />
                    </td>
                    <td className="py-2.5 px-2">
                      <MetricCellBar
                        valueLabel={
                          r.wrong !== null ? `${r.wrong} / ${r.qCount}` : "—"
                        }
                        pct={r.wrong !== null ? (r.wrong / r.qCount) * 100 : 0}
                        tone="rose"
                      />
                    </td>
                    <td className="py-2.5 pl-2">
                      <MetricCellBar
                        valueLabel={
                          r.timeSpent !== null ? fmtSec(r.timeSpent) : "—"
                        }
                        pct={
                          r.timeSpent !== null
                            ? (r.timeSpent / Math.max(1, r.timeLimit)) * 100
                            : 0
                        }
                        tone="amber"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
