import { useMemo, useRef, useState } from "react";
import { TrendingUp, RotateCcw, Sparkles } from "lucide-react";

const normalCDF = (x, mean, stdDev) => {
  if (!Number.isFinite(x) || !Number.isFinite(mean) || stdDev <= 0) return 0;
  const z = (x - mean) / stdDev;
  const absZ = Math.abs(z);
  const t = 1 / (1 + 0.2316419 * absZ);
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const poly =
    t *
    (0.31938153 +
      t *
        (-0.356563782 +
          t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = d * poly;
  const cdf = z >= 0 ? 1 - tail : tail;
  return Math.max(0.01, Math.min(99.99, cdf * 100));
};

export default function RankPredictorCard({
  sectionRef,
  result,
  maxScore = 200,
}) {
  const safeMaxScore = Math.max(1, Number(maxScore) || 200);
  const actualScore = Number(result?.score ?? 0);
  const [simulatedScore, setSimulatedScore] = useState(null);
  const trackRef = useRef(null);
  const isDraggingRef = useRef(false);

  const predictor = result?.rankPredictor || {};
  const meanRatio = Number(predictor.meanRatio || 0.52);
  const stdRatio = Number(predictor.stdRatio || 0.15);
  const nationalApplicants = Number(predictor.nationalApplicants || 1500000);

  const displayScore = simulatedScore !== null ? simulatedScore : actualScore;
  const isSimulating =
    simulatedScore !== null && Math.abs(simulatedScore - actualScore) > 0.01;

  const prediction = useMemo(() => {
    const pct =
      !isSimulating &&
      result?.percentile !== undefined &&
      result?.percentile !== null
        ? Number(result.percentile)
        : normalCDF(
            displayScore,
            safeMaxScore * meanRatio,
            safeMaxScore * stdRatio,
          );

    const estAir =
      !isSimulating && predictor.predictedAllIndiaRank
        ? predictor.predictedAllIndiaRank
        : Math.max(1, Math.round(((100 - pct) / 100) * nationalApplicants));

    return {
      percentile: pct,
      estAir,
    };
  }, [
    isSimulating,
    result?.percentile,
    displayScore,
    safeMaxScore,
    meanRatio,
    stdRatio,
    predictor.predictedAllIndiaRank,
    nationalApplicants,
  ]);

  const markerPct = Math.max(
    0,
    Math.min(100, (displayScore / safeMaxScore) * 100),
  );
  const cutoffScore =
    result?.cutoffData?.categoryCutoff !== null &&
    result?.cutoffData?.categoryCutoff !== undefined
      ? Number(result.cutoffData.categoryCutoff)
      : null;
  const topperScore =
    result?.comparisonStats?.topper?.score !== undefined
      ? Number(result.comparisonStats.topper.score)
      : null;

  const ticks = useMemo(() => {
    const count = 10;
    return Array.from({ length: count + 1 }, (_, i) => ({
      pct: (i / count) * 100,
      label: Math.round((i / count) * safeMaxScore),
    }));
  }, [safeMaxScore]);

  const sliderMin = Math.min(0, Math.floor(actualScore));

  const updateFromClientX = (clientX) => {
    const el = trackRef.current;
    if (!el || !Number.isFinite(clientX)) return;
    const rect = el.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const raw = sliderMin + ratio * (safeMaxScore - sliderMin);
    const snapped = Math.max(
      sliderMin,
      Math.min(safeMaxScore, Math.round(raw * 2) / 2),
    );
    setSimulatedScore(snapped);
  };

  return (
    <section
      ref={sectionRef}
      data-section-id="rank-predictor"
      className="scroll-mt-4"
    >
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
        {/* Soft Header */}
        <div className="bg-gradient-to-r from-cyan-50/80 via-sky-50/55 to-indigo-50/60 dark:from-cyan-950/35 dark:via-sky-950/20 dark:to-indigo-950/25 px-4 sm:px-5 py-3.5 border-b border-sky-100/70 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-cyan-50 dark:bg-cyan-950/50 border border-cyan-200/70 dark:border-cyan-800/50 text-cyan-600 dark:text-cyan-400 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                Rank Predictor
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Slide score to simulate your projected percentile &amp; national
                standing
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isSimulating && (
              <button
                type="button"
                onClick={() => setSimulatedScore(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            )}
            <span className="inline-flex items-center gap-1 bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300 border border-cyan-200/70 dark:border-cyan-800/50 text-[10px] sm:text-xs font-semibold px-2.5 py-0.5 rounded-full tabular-nums">
              <Sparkles className="w-3 h-3" />
              Calibrated Model
            </span>
          </div>
        </div>

        <div className="p-3.5 sm:p-5 space-y-5">
          {/* Summary Pills */}
          <div className="grid grid-cols-3 gap-2 sm:gap-3 tabular-nums">
            <div className="rounded-xl bg-slate-50/85 dark:bg-slate-800/50 border border-slate-200/75 dark:border-slate-700/60 p-2.5 sm:p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                {isSimulating ? "Target Score" : "Your Score"}
              </p>
              <p className="text-base sm:text-lg font-black text-slate-900 dark:text-white font-mono mt-0.5">
                {Number(displayScore).toFixed(1)}
                <span className="text-xs text-slate-400 font-semibold">
                  /{safeMaxScore}
                </span>
              </p>
            </div>

            <div className="rounded-xl bg-cyan-50/70 dark:bg-cyan-950/30 border border-cyan-200/75 dark:border-cyan-800/50 p-2.5 sm:p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-cyan-700 dark:text-cyan-300">
                Projected %ile
              </p>
              <p className="text-base sm:text-lg font-black text-cyan-700 dark:text-cyan-300 font-mono mt-0.5">
                {prediction.percentile.toFixed(1)}%
              </p>
            </div>

            <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200/75 dark:border-indigo-800/50 p-2.5 sm:p-3 text-center">
              <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                Est. Exam Rank
              </p>
              <p className="text-base sm:text-lg font-black text-indigo-700 dark:text-indigo-300 font-mono mt-0.5">
                #{prediction.estAir.toLocaleString()}
              </p>
            </div>
          </div>

          {/* Interactive Score Ruler Scale matching reference screenshot */}
          <div className="pt-8 pb-2 px-2">
            <div ref={trackRef} className="relative">
              {/* Floating Pointer Pill (no CSS delay so touch/drag updates on frame 0) */}
              <div
                className="absolute -top-9 -translate-x-1/2 z-10 pointer-events-none"
                style={{ left: `${markerPct}%` }}
              >
                <div className="bg-slate-900 dark:bg-indigo-600 text-white text-[10px] sm:text-[11px] font-extrabold px-2.5 py-1 rounded-lg shadow-md whitespace-nowrap tabular-nums">
                  {isSimulating ? "What-If" : "Your Rank"} • #
                  {prediction.estAir.toLocaleString()}
                </div>
                <div className="w-2 h-2 bg-slate-900 dark:bg-indigo-600 rotate-45 mx-auto -mt-1" />
              </div>

              {/* Track + Benchmark Pins */}
              <div className="relative h-2.5 rounded-full bg-gradient-to-r from-rose-200/70 via-amber-200/70 to-emerald-300/80 dark:from-rose-950/60 dark:via-amber-950/50 dark:to-emerald-950/60 border border-slate-200/80 dark:border-slate-700/70">
                {cutoffScore !== null && cutoffScore > 0 && (
                  <div
                    title={`Cutoff: ${cutoffScore}`}
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-1.5 h-4 rounded-full bg-amber-500 border border-white dark:border-slate-900"
                    style={{
                      left: `${Math.max(0, Math.min(100, (cutoffScore / safeMaxScore) * 100))}%`,
                    }}
                  />
                )}
                {topperScore !== null && topperScore > 0 && (
                  <div
                    title={`Topper Score: ${topperScore}`}
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-emerald-600 border-2 border-white dark:border-slate-900"
                    style={{
                      left: `${Math.max(0, Math.min(100, (topperScore / safeMaxScore) * 100))}%`,
                    }}
                  />
                )}

                {/* Active Marker Dot */}
                <div
                  data-testid="rank-predictor-marker"
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-cyan-500 border-2 border-white dark:border-slate-900 shadow-md ring-4 ring-cyan-500/20 pointer-events-none"
                  style={{ left: `${markerPct}%` }}
                />
              </div>

              {/* Transparent Accessible Range Input Overlay + Immediate Pointer/Touch Handlers */}
              <input
                type="range"
                aria-label="Simulate target score for rank prediction"
                min={sliderMin}
                max={safeMaxScore}
                step={0.5}
                value={displayScore}
                onPointerDown={(e) => {
                  if (e.pointerType !== "mouse" || e.button === 0) {
                    isDraggingRef.current = true;
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    updateFromClientX(e.clientX);
                  }
                }}
                onPointerMove={(e) => {
                  if (
                    isDraggingRef.current ||
                    (e.pointerType === "mouse" && e.buttons === 1)
                  ) {
                    updateFromClientX(e.clientX);
                  }
                }}
                onPointerUp={() => {
                  isDraggingRef.current = false;
                }}
                onPointerCancel={() => {
                  isDraggingRef.current = false;
                }}
                onTouchStart={(e) => {
                  if (e.touches?.[0]) {
                    updateFromClientX(e.touches[0].clientX);
                  }
                }}
                onTouchMove={(e) => {
                  if (e.touches?.[0]) {
                    updateFromClientX(e.touches[0].clientX);
                  }
                }}
                onInput={(e) => setSimulatedScore(Number(e.target.value))}
                onChange={(e) => setSimulatedScore(Number(e.target.value))}
                className="w-full h-8 -mt-5 opacity-0 cursor-pointer touch-none relative z-20"
              />

              {/* Ruler Tick Marks */}
              <div className="relative flex justify-between mt-1 px-0.5 text-[10px] font-mono font-semibold text-slate-400 dark:text-slate-500 tabular-nums select-none">
                {ticks.map((tick, i) => (
                  <div
                    key={tick.pct}
                    className={`flex flex-col items-center ${
                      i % 2 === 1 ? "hidden sm:flex" : "flex"
                    }`}
                  >
                    <span className="w-px h-1.5 bg-slate-300 dark:bg-slate-700 mb-0.5" />
                    <span>{tick.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
