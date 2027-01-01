import { useMemo } from "react";
import { TrendingUp, BarChart3 } from "lucide-react";
import {
  getRecordedMaxScore,
  readRecordedNumber,
} from "../../../shared/lib/questionUtils.js";

const clamp = (val, min, max) => Math.min(max, Math.max(min, val));

const niceCeiling = (value) => {
  const n = Math.max(1, Number(value || 0));
  if (n <= 5) return 5;
  if (n <= 10) return 10;
  if (n <= 25) return Math.ceil(n / 5) * 5;
  if (n <= 50) return Math.ceil(n / 10) * 10;
  if (n <= 100) return Math.ceil(n / 20) * 20;
  const mag = Math.pow(10, Math.floor(Math.log10(n)));
  return Math.ceil(n / (mag / 2)) * (mag / 2);
};

const wrapLabelLines = (text = "", maxCharsPerLine = 13) => {
  const words = String(text || "Section")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return ["Overall"];
  const lines = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (`${current} ${word}`.length <= maxCharsPerLine) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
    if (lines.length === 2) break;
  }
  if (current && lines.length < 2) {
    lines.push(current);
  }
  return lines
    .slice(0, 2)
    .map((line) =>
      line.length > maxCharsPerLine + 2
        ? `${line.slice(0, maxCharsPerLine)}…`
        : line,
    );
};

const computeMedian = (nums) => {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
};

export default function DistributionChartsSection({
  result,
  subjectAccuracies = [],
  leaderboardEntries = [],
  questions = [],
  correctCount = 0,
  wrongCount = 0,
  skippedCount = 0,
  maxScore,
  formatScoreValue,
}) {
  const fmt = (val) =>
    formatScoreValue ? formatScoreValue(val) : Number(val || 0).toFixed(1);

  const userScore = Number(result?.score ?? 0);
  const recordedMax = readRecordedNumber(maxScore, getRecordedMaxScore(result));
  const cohortScores = useMemo(
    () =>
      leaderboardEntries
        .map((e) => Number(e?.score))
        .filter((n) => Number.isFinite(n)),
    [leaderboardEntries],
  );
  const scaleMin = Math.floor(
    Math.min(
      0,
      userScore,
      ...cohortScores,
      readRecordedNumber(result?.comparisonStats?.overall?.avgScore) ?? 0,
    ),
  );
  const effectiveMaxScore =
    recordedMax != null && recordedMax > scaleMin
      ? recordedMax
      : Math.max(
          scaleMin + 1,
          Math.ceil(Math.max(userScore, ...cohortScores, 1)),
        );

  // ── 1. Marks Distribution Model (Live Cohort when N>=5, Calibrated Bell otherwise) ──
  const marksModel = useMemo(() => {
    const numBins = 9;
    const span = Math.max(1, effectiveMaxScore - scaleMin);
    const binSize = span / numBins;
    const bins = Array.from({ length: numBins }, (_, i) => {
      const start = Math.round(scaleMin + i * binSize);
      const end = Math.round(scaleMin + (i + 1) * binSize);
      return {
        index: i,
        start,
        end,
        mid: (start + end) / 2,
        label: `${start}-${end}`,
        value: 0,
      };
    });

    const hasLiveCohort = cohortScores.length >= 5;
    const pred = result?.rankPredictor;
    const calibratedMean =
      pred?.meanRatio && Number.isFinite(Number(pred.meanRatio))
        ? scaleMin + Number(pred.meanRatio) * span
        : scaleMin + span * 0.45;
    const calibratedStd =
      pred?.stdRatio && Number.isFinite(Number(pred.stdRatio))
        ? Math.max(span * 0.08, Number(pred.stdRatio) * span)
        : span * 0.16;

    const avgScore =
      cohortScores.length >= 2
        ? cohortScores.reduce((acc, s) => acc + s, 0) / cohortScores.length
        : result?.comparisonStats?.overall?.avgScore !== undefined
          ? Number(result.comparisonStats.overall.avgScore)
          : cohortScores.length === 1
            ? cohortScores[0]
            : userScore;

    const medianScore =
      cohortScores.length >= 2 ? computeMedian(cohortScores) : avgScore;

    if (hasLiveCohort) {
      for (const score of cohortScores) {
        const idx = clamp(
          Math.floor((score - scaleMin) / binSize),
          0,
          numBins - 1,
        );
        bins[idx].value += 1;
      }
    } else {
      // Normalized density percentages along Gaussian expectation (never fabricates fake user counts)
      const weights = bins.map((b) => {
        const z = (b.mid - calibratedMean) / calibratedStd;
        return Math.exp(-0.5 * z * z);
      });
      const weightSum = weights.reduce((a, b) => a + b, 0) || 1;
      bins.forEach((b, i) => {
        b.value = Math.round((weights[i] / weightSum) * 100);
      });
    }

    const peakVal = Math.max(
      hasLiveCohort ? 4 : 25,
      ...bins.map((b) => b.value),
    );
    const yMax = hasLiveCohort
      ? niceCeiling(peakVal)
      : Math.min(100, niceCeiling(peakVal + 4));

    const userBinIdx = clamp(
      Math.floor((userScore - scaleMin) / binSize),
      0,
      numBins - 1,
    );
    const avgBinIdx = clamp(
      Math.floor((avgScore - scaleMin) / binSize),
      0,
      numBins - 1,
    );
    const medianBinIdx = clamp(
      Math.floor((medianScore - scaleMin) / binSize),
      0,
      numBins - 1,
    );

    return {
      bins,
      yMax,
      hasLiveCohort,
      cohortCount:
        cohortScores.length || Number(result?.totalParticipants || 1),
      avgScore,
      medianScore,
      userBinIdx,
      avgBinIdx,
      medianBinIdx,
    };
  }, [effectiveMaxScore, scaleMin, cohortScores, result, userScore]);

  // ── 2. Question Distribution Model (Per-section Incorrect / Partial / Correct / Skipped) ──
  const questionDist = useMemo(() => {
    const partialMap = new Map();
    for (const q of questions || []) {
      const secKey = String(q.subject || q.section || "Overall");
      const awarded = Number(q.marksObtained ?? q.marksAwarded ?? 0);
      const isPartial =
        Boolean(q.isPartial || q.partiallyCorrect) ||
        (awarded > 0 && !q.isCorrect);
      if (isPartial) {
        partialMap.set(secKey, (partialMap.get(secKey) || 0) + 1);
      }
    }

    let groups;
    if (Array.isArray(subjectAccuracies) && subjectAccuracies.length > 0) {
      groups = subjectAccuracies.map((sec) => {
        const name = sec.subject || sec.name || "Section";
        const total = Number(sec.total || 0);
        const correct = Number(sec.correct || 0);
        const incorrect = Number(sec.wrong ?? sec.incorrect ?? 0);
        const partial = Number(
          sec.partial ?? sec.partiallyCorrect ?? partialMap.get(name) ?? 0,
        );
        const skipped = Math.max(0, total - correct - incorrect - partial);
        return {
          name,
          lines: wrapLabelLines(name, subjectAccuracies.length > 2 ? 12 : 18),
          incorrect,
          partial,
          correct,
          skipped,
        };
      });
    } else {
      const total = Math.max(
        0,
        Number(correctCount || 0) +
          Number(wrongCount || 0) +
          Number(skippedCount || 0),
      );
      groups = [
        {
          name: "Overall",
          lines: ["Overall"],
          incorrect: Number(wrongCount || 0),
          partial: 0,
          correct: Number(correctCount || 0),
          skipped: Math.max(
            0,
            total - Number(correctCount || 0) - Number(wrongCount || 0),
          ),
        },
      ];
    }

    const maxBarValue = Math.max(
      4,
      ...groups.flatMap((g) => [g.incorrect, g.partial, g.correct, g.skipped]),
    );
    const yMax = niceCeiling(maxBarValue);
    const totalQs = groups.reduce(
      (sum, g) => sum + g.incorrect + g.partial + g.correct + g.skipped,
      0,
    );

    return { groups, yMax, totalQs };
  }, [subjectAccuracies, questions, correctCount, wrongCount, skippedCount]);

  // Line Chart SVG coordinate mapping
  const lc = { w: 380, h: 210, left: 38, right: 14, top: 26, bottom: 44 };
  const lcPlotW = lc.w - lc.left - lc.right;
  const lcPlotH = lc.h - lc.top - lc.bottom;
  const lcPoints = marksModel.bins.map((b, i) => {
    const x =
      lc.left +
      (marksModel.bins.length > 1
        ? (i / (marksModel.bins.length - 1)) * lcPlotW
        : lcPlotW / 2);
    const y = lc.top + lcPlotH - (b.value / marksModel.yMax) * lcPlotH;
    return { ...b, x, y };
  });
  const polylineStr = lcPoints
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");
  const areaStr =
    lcPoints.length > 0
      ? `M ${lcPoints[0].x.toFixed(1)},${(lc.top + lcPlotH).toFixed(1)} ` +
        lcPoints.map((p) => `L ${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ") +
        ` L ${lcPoints[lcPoints.length - 1].x.toFixed(1)},${(lc.top + lcPlotH).toFixed(1)} Z`
      : "";

  const userPt = lcPoints[marksModel.userBinIdx] || lcPoints[0];
  const avgPt = lcPoints[marksModel.avgBinIdx] || lcPoints[0];
  const medPt = lcPoints[marksModel.medianBinIdx] || lcPoints[0];
  const showAvgTagOnSvg =
    Math.abs(marksModel.avgBinIdx - marksModel.userBinIdx) >= 2;
  const showMedTagOnSvg =
    Math.abs(marksModel.medianBinIdx - marksModel.userBinIdx) >= 2 &&
    Math.abs(marksModel.medianBinIdx - marksModel.avgBinIdx) >= 2;

  // Bar Chart SVG coordinate mapping
  const bc = { w: 380, h: 222, left: 36, right: 12, top: 20, bottom: 44 };
  const bcPlotW = bc.w - bc.left - bc.right;
  const bcPlotH = bc.h - bc.top - bc.bottom;
  const groupCount = Math.max(1, questionDist.groups.length);
  const groupSlotW = bcPlotW / groupCount;
  const seriesColors = [
    {
      key: "incorrect",
      label: "Incorrect",
      fill: "#f43f5e",
      textClass: "fill-rose-600 dark:fill-rose-400",
    },
    {
      key: "partial",
      label: "Partially Correct",
      fill: "#f59e0b",
      textClass: "fill-amber-600 dark:fill-amber-400",
    },
    {
      key: "correct",
      label: "Correct",
      fill: "#10b981",
      textClass: "fill-emerald-600 dark:fill-emerald-400",
    },
    {
      key: "skipped",
      label: "Skipped",
      fill: "#94a3b8",
      textClass: "fill-slate-500 dark:fill-slate-400",
    },
  ];

  return (
    <div
      data-testid="distribution-charts-section"
      className="w-full flex flex-col gap-3"
    >
      {/* ── Card A: Marks Distribution ── */}
      <section
        aria-label="Marks Distribution"
        className="w-full result-panel bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-300 dark:border-slate-700 overflow-hidden"
      >
        <div className="px-3 py-2.5 border-b border-slate-300 dark:border-slate-700 flex items-center justify-between gap-2 bg-sky-100/90 dark:bg-sky-950">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-sky-500/10 dark:bg-sky-500/20 border border-sky-200/80 dark:border-sky-800 flex items-center justify-center shrink-0">
              <TrendingUp className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                Marks Distribution
              </h3>
              <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">
                {marksModel.hasLiveCohort
                  ? "Live cohort score spread"
                  : "Calibrated cohort density curve"}
              </p>
            </div>
          </div>
          <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100/80 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800 tabular-nums">
            {marksModel.cohortCount}{" "}
            {marksModel.cohortCount === 1 ? "Aspirant" : "Aspirants"}
          </span>
        </div>

        <div className="p-3 sm:p-4 space-y-2.5">
          {/* Compact marker legend strip so overlapping bins stay 100% readable */}
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold tabular-nums">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/70">
              <span className="w-2 h-2 rounded-full bg-sky-500" />
              You: {fmt(userScore)}
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Average: {fmt(marksModel.avgScore)}
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              Median: {fmt(marksModel.medianScore)}
            </span>
          </div>

          <div className="w-full overflow-hidden bg-slate-50 dark:bg-slate-950/60 rounded-lg border border-slate-200 dark:border-slate-700 p-1">
            <svg
              viewBox={`0 0 ${lc.w} ${lc.h}`}
              role="img"
              aria-label="Marks distribution line chart"
              className="w-full h-auto block select-none"
            >
              <defs>
                <linearGradient id="marksDistFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {/* Y-axis gridlines & labels */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const yVal = Math.round(marksModel.yMax * t);
                const yPos = lc.top + lcPlotH - t * lcPlotH;
                return (
                  <g key={t}>
                    <line
                      x1={lc.left}
                      y1={yPos}
                      x2={lc.w - lc.right}
                      y2={yPos}
                      className="stroke-slate-200 dark:stroke-slate-800"
                      strokeWidth="1"
                    />
                    <text
                      x={lc.left - 5}
                      y={yPos + 3}
                      textAnchor="end"
                      className="fill-slate-400 dark:fill-slate-500 text-[9px] font-semibold"
                    >
                      {marksModel.hasLiveCohort ? yVal : `${yVal}%`}
                    </text>
                  </g>
                );
              })}

              {/* Baseline */}
              <line
                x1={lc.left}
                y1={lc.top + lcPlotH}
                x2={lc.w - lc.right}
                y2={lc.top + lcPlotH}
                className="stroke-slate-300 dark:stroke-slate-700"
                strokeWidth="1.2"
              />

              {/* Area fill + curve */}
              {areaStr && <path d={areaStr} fill="url(#marksDistFill)" />}
              <polyline
                fill="none"
                stroke="#0ea5e9"
                strokeWidth="2.4"
                strokeLinejoin="round"
                strokeLinecap="round"
                points={polylineStr}
              />

              {/* Curve vertices + alternating X-axis interval labels */}
              {lcPoints.map((pt, i) => (
                <g key={pt.label}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={i === marksModel.userBinIdx ? 5 : 3.2}
                    fill={i === marksModel.userBinIdx ? "#0284c7" : "#0ea5e9"}
                    stroke="#ffffff"
                    strokeWidth="1.4"
                  />
                  {i % 2 === 0 || i === lcPoints.length - 1 ? (
                    <text
                      x={pt.x}
                      y={lc.top + lcPlotH + 14}
                      textAnchor="middle"
                      className="fill-slate-500 dark:fill-slate-400 text-[8.5px] font-semibold"
                    >
                      {pt.label}
                    </text>
                  ) : null}
                </g>
              ))}

              {/* You Are Here Callout */}
              {userPt && (
                <g>
                  <line
                    x1={userPt.x}
                    y1={userPt.y - 6}
                    x2={userPt.x}
                    y2={lc.top + lcPlotH}
                    stroke="#0284c7"
                    strokeWidth="1.2"
                    strokeDasharray="3 2"
                  />
                  <text
                    x={clamp(userPt.x, lc.left + 32, lc.w - lc.right - 32)}
                    y={Math.max(12, userPt.y - 10)}
                    textAnchor="middle"
                    className="fill-sky-700 dark:fill-sky-300 text-[9px] font-extrabold"
                  >
                    You: {fmt(userScore)}
                  </text>
                </g>
              )}

              {/* Non-colliding Average & Median SVG callouts */}
              {showAvgTagOnSvg && avgPt && (
                <g>
                  <circle
                    cx={avgPt.x}
                    cy={avgPt.y}
                    r="4.2"
                    fill="#10b981"
                    stroke="#ffffff"
                    strokeWidth="1.3"
                  />
                  <text
                    x={clamp(avgPt.x, lc.left + 30, lc.w - lc.right - 30)}
                    y={Math.max(12, avgPt.y - 9)}
                    textAnchor="middle"
                    className="fill-emerald-600 dark:fill-emerald-400 text-[8.5px] font-bold"
                  >
                    Avg: {fmt(marksModel.avgScore)}
                  </text>
                </g>
              )}

              {showMedTagOnSvg && medPt && (
                <g>
                  <circle
                    cx={medPt.x}
                    cy={medPt.y}
                    r="4.2"
                    fill="#f59e0b"
                    stroke="#ffffff"
                    strokeWidth="1.3"
                  />
                  <text
                    x={clamp(medPt.x, lc.left + 30, lc.w - lc.right - 30)}
                    y={Math.max(12, medPt.y - 9)}
                    textAnchor="middle"
                    className="fill-amber-600 dark:fill-amber-400 text-[8.5px] font-bold"
                  >
                    Median: {fmt(marksModel.medianScore)}
                  </text>
                </g>
              )}

              {/* Axis captions */}
              <text
                x={lc.left + lcPlotW / 2}
                y={lc.h - 4}
                textAnchor="middle"
                className="fill-slate-400 dark:fill-slate-500 text-[9px] font-semibold italic"
              >
                Marks ({scaleMin} – {effectiveMaxScore})
              </text>
            </svg>
          </div>
        </div>
      </section>

      {/* ── Card B: Question Distribution ── */}
      <section
        aria-label="Question Distribution"
        className="w-full result-panel bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-300 dark:border-slate-700 overflow-hidden"
      >
        <div className="px-3 py-2.5 border-b border-slate-300 dark:border-slate-700 flex items-center justify-between gap-2 bg-indigo-100/90 dark:bg-indigo-950">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-indigo-500/10 dark:bg-indigo-500/20 border border-indigo-200/80 dark:border-indigo-800 flex items-center justify-center shrink-0">
              <BarChart3 className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
                Question Distribution
              </h3>
              <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate">
                Outcome split by section
              </p>
            </div>
          </div>
          <span className="shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100/80 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800 tabular-nums">
            {questionDist.totalQs} Qs
          </span>
        </div>

        <div className="p-3 sm:p-4 space-y-2.5">
          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[10px] font-bold text-slate-600 dark:text-slate-300">
            {seriesColors.map((s) => (
              <span key={s.key} className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: s.fill }}
                />
                {s.label}
              </span>
            ))}
          </div>

          <div className="w-full overflow-hidden bg-slate-50 dark:bg-slate-950/60 rounded-lg border border-slate-200 dark:border-slate-700 p-1">
            <svg
              viewBox={`0 0 ${bc.w} ${bc.h}`}
              role="img"
              aria-label="Question distribution grouped bar chart"
              className="w-full h-auto block select-none"
            >
              {/* Y-axis gridlines */}
              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const tickVal = Math.round(questionDist.yMax * t);
                const yPos = bc.top + bcPlotH - t * bcPlotH;
                return (
                  <g key={t}>
                    <line
                      x1={bc.left}
                      y1={yPos}
                      x2={bc.w - bc.right}
                      y2={yPos}
                      className="stroke-slate-200 dark:stroke-slate-800"
                      strokeWidth="1"
                    />
                    <text
                      x={bc.left - 5}
                      y={yPos + 3}
                      textAnchor="end"
                      className="fill-slate-400 dark:fill-slate-500 text-[9px] font-semibold"
                    >
                      {tickVal}
                    </text>
                  </g>
                );
              })}

              {/* Baseline */}
              <line
                x1={bc.left}
                y1={bc.top + bcPlotH}
                x2={bc.w - bc.right}
                y2={bc.top + bcPlotH}
                className="stroke-slate-300 dark:stroke-slate-700"
                strokeWidth="1.2"
              />

              {/* Grouped section bars */}
              {questionDist.groups.map((grp, gIdx) => {
                const centerX = bc.left + (gIdx + 0.5) * groupSlotW;
                const innerW = Math.min(130, groupSlotW * 0.8);
                const barGap = 3;
                const barW = Math.max(8, (innerW - barGap * 3) / 4);
                const startX = centerX - (barW * 4 + barGap * 3) / 2;

                return (
                  <g key={grp.name}>
                    {seriesColors.map((s, sIdx) => {
                      const val = grp[s.key] || 0;
                      const rawH = (val / questionDist.yMax) * bcPlotH;
                      const barH = val > 0 ? Math.max(3, rawH) : 1.5;
                      const x = startX + sIdx * (barW + barGap);
                      const y = bc.top + bcPlotH - barH;
                      return (
                        <g key={s.key}>
                          <rect
                            x={x}
                            y={y}
                            width={barW}
                            height={barH}
                            rx={val > 0 ? 2 : 0.5}
                            fill={s.fill}
                            fillOpacity={val > 0 ? 0.92 : 0.35}
                          />
                          <text
                            x={x + barW / 2}
                            y={Math.max(11, y - 3)}
                            textAnchor="middle"
                            className={`${s.textClass} text-[8.5px] font-extrabold tabular-nums`}
                          >
                            {val}
                          </text>
                        </g>
                      );
                    })}

                    {/* Section Name Label (1-2 clean wrapped lines) */}
                    {grp.lines.map((lineText, lIdx) => (
                      <text
                        key={lIdx}
                        x={centerX}
                        y={bc.top + bcPlotH + 14 + lIdx * 10}
                        textAnchor="middle"
                        className="fill-slate-600 dark:fill-slate-300 text-[9px] font-semibold"
                      >
                        {lineText}
                      </text>
                    ))}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      </section>
    </div>
  );
}
