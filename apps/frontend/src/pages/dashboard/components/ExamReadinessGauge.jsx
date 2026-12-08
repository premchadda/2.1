import { useState } from "react";
import PropTypes from "prop-types";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Target,
  TrendingUp,
  Award,
  Zap,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ChevronRight,
  BookOpen,
  HelpCircle,
} from "lucide-react";
import { savedReservationCategory } from "../../../shared/utils/reservationCategory.js";
import { api } from "../../../shared/lib/dataService";

const EXAMS = [
  { id: "ssc_cgl", label: "SSC CGL (Tier-1)" },
  { id: "sbi_po", label: "SBI PO (Prelims)" },
  { id: "ibps_po", label: "IBPS PO (Prelims)" },
  { id: "upsc_prelims", label: "UPSC Prelims (GS-1)" },
  { id: "rrb_ntpc", label: "RRB NTPC (CBT-1)" },
];

export default function ExamReadinessGauge({
  className = "",
  category,
  userId,
}) {
  const [selectedExam, setSelectedExam] = useState("ssc_cgl");
  const selectedCategory = savedReservationCategory(category);
  const [showProbInfo, setShowProbInfo] = useState(false);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["exam-readiness", userId, selectedExam, selectedCategory],
    enabled: Boolean(selectedCategory),
    queryFn: async () => {
      const res = await api.get(
        `/api/intelligence/exam-readiness?exam=${encodeURIComponent(selectedExam)}&category=${encodeURIComponent(selectedCategory)}`,
      );
      return res.data?.data || res.data;
    },
    staleTime: 1000 * 60 * 5,
    retry: 1,
  });

  const readiness = data;

  if (!selectedCategory) {
    return (
      <div
        className={`rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 ${className}`}
      >
        <p className="text-sm font-bold">
          Exam Readiness &amp; Cutoff Predictor
        </p>
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          <Link
            className="font-semibold text-indigo-600 dark:text-indigo-300"
            to="/dashboard?tab=personal"
          >
            Choose a category in your profile
          </Link>{" "}
          to see your category cutoff.
        </p>
      </div>
    );
  }

  if (isLoading && !data) {
    return (
      <div
        className={`bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-indigo-100 dark:border-indigo-900/40 shadow-sm space-y-5 ${className}`}
        role="status"
        aria-busy="true"
        aria-label="Loading exam readiness"
      >
        <span className="sr-only">Computing readiness...</span>

        {/* Header Skeleton */}
        <div
          aria-hidden="true"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-100 dark:border-gray-700"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl skeleton-enhanced shrink-0" />
            <div className="space-y-1.5">
              <div className="h-4 w-56 max-w-full rounded skeleton-enhanced" />
              <div className="h-3 w-44 max-w-full rounded skeleton-enhanced" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <div className="h-8 w-32 rounded-xl skeleton-enhanced" />
            <div className="h-8 w-16 rounded-xl skeleton-enhanced" />
          </div>
        </div>

        {/* Gauge + Metric Cards Skeleton */}
        <div
          aria-hidden="true"
          className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center"
        >
          <div className="p-4 rounded-2xl border border-indigo-100 dark:border-indigo-900/40 space-y-3 h-full">
            <div className="flex justify-between">
              <div className="h-3 w-24 rounded skeleton-enhanced" />
              <div className="h-3 w-20 rounded skeleton-enhanced" />
            </div>
            <div className="flex justify-between items-baseline">
              <div className="h-8 w-20 rounded-lg skeleton-enhanced" />
              <div className="h-4 w-16 rounded skeleton-enhanced" />
            </div>
            <div className="pt-3 border-t border-indigo-200/50 dark:border-indigo-800/50 flex justify-between">
              <div className="h-3 w-20 rounded skeleton-enhanced" />
              <div className="h-5 w-20 rounded-full skeleton-enhanced" />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200 dark:border-gray-700 flex items-center gap-4 h-full">
            <div className="w-20 h-20 rounded-full border-4 border-slate-200 dark:border-gray-700 skeleton-enhanced shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="h-3 w-28 rounded skeleton-enhanced" />
              <div className="h-3.5 w-24 rounded skeleton-enhanced" />
              <div className="h-2.5 w-full rounded skeleton-enhanced" />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200 dark:border-gray-700 space-y-2.5 h-full">
            <div className="h-3 w-36 rounded skeleton-enhanced" />
            <div className="h-8 w-24 rounded-lg skeleton-enhanced" />
            <div className="h-3 w-full rounded skeleton-enhanced" />
          </div>
        </div>

        {/* Topic Lift Pills Skeleton */}
        <div
          aria-hidden="true"
          className="pt-3 border-t border-gray-100 dark:border-gray-700 space-y-2.5"
        >
          <div className="h-4 w-64 max-w-full rounded skeleton-enhanced" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {[1, 2, 3].map((pill) => (
              <div
                key={pill}
                className="p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700 space-y-2"
              >
                <div className="h-3.5 w-4/5 rounded skeleton-enhanced" />
                <div className="h-3 w-24 rounded skeleton-enhanced" />
                <div className="pt-2 border-t border-gray-200 dark:border-gray-800 flex justify-between">
                  <div className="h-3 w-20 rounded skeleton-enhanced" />
                  <div className="h-3 w-14 rounded skeleton-enhanced" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (isError || !readiness) {
    return (
      <div
        className={`bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-gray-100 dark:border-gray-700 shadow-sm ${className}`}
        role="alert"
      >
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-gray-900 dark:text-white">
              No Readiness Data Available Yet
            </p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 leading-relaxed">
              Complete mock tests or practice sessions to generate your
              AI-powered cutoff and readiness prediction.
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="mt-3 min-h-[40px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-colors inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-800"
            >
              Check Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  const probabilityPct = Math.round(
    (readiness.qualifyingProbability || 0) * 100,
  );
  const isAboveCutoff = (readiness.cutoffMargin || 0) >= 0;

  return (
    <div
      className={`bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl p-4 sm:p-6 border border-indigo-100 dark:border-indigo-900/40 shadow-sm space-y-5 ${className}`}
    >
      {/* Header: Title + Exam & Category Selectors */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-100 dark:border-gray-700">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-indigo-600 to-purple-600 flex items-center justify-center text-white shadow-sm shrink-0">
            <Target className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-gray-900 dark:text-white flex flex-wrap items-center gap-1.5 sm:gap-2">
              <span>Exam Readiness & Cutoff Predictor</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300">
                Gaussian CDF
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300 inline-flex items-center gap-1">
                <Sparkles className="w-3 h-3" aria-hidden="true" />
                AI-Powered
              </span>
            </h2>
            <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
              Projected candidate performance vs benchmark cutoffs
            </p>
          </div>
        </div>

        {/* Dropdowns */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap shrink-0">
          <select
            aria-label="Exam"
            value={selectedExam}
            onChange={(e) => setSelectedExam(e.target.value)}
            className="min-h-[40px] flex-1 sm:flex-initial text-xs font-bold px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 cursor-pointer"
          >
            {EXAMS.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.label}
              </option>
            ))}
          </select>

          <span className="rounded-lg border border-gray-200 px-3 py-2 text-xs font-semibold dark:border-gray-700">
            Category: {selectedCategory}
          </span>
        </div>
      </div>

      {/* Main Readiness Gauge Row */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
        {/* Metric 1: Projected Score vs Cutoff */}
        <div
          style={{ "--card-index": 0 }}
          className="card-enter p-4 rounded-2xl bg-gradient-to-br from-indigo-50/60 to-purple-50/40 dark:from-indigo-950/30 dark:to-purple-950/20 border border-indigo-100 dark:border-indigo-900/40 flex flex-col justify-between h-full"
        >
          <div>
            <div className="flex items-center justify-between text-xs font-bold text-gray-500 dark:text-slate-400">
              <span>Projected Score</span>
              <span>Target Cutoff</span>
            </div>
            <div className="flex items-baseline justify-between mt-1">
              <span className="text-2xl sm:text-3xl font-black text-indigo-700 dark:text-indigo-300 font-mono tabular-nums">
                {readiness.projectedScore}
                <span className="text-xs font-bold text-gray-400 dark:text-slate-500">
                  /{readiness.maxMarks || 200}
                </span>
              </span>
              <span className="text-sm font-extrabold text-gray-700 dark:text-slate-200 font-mono tabular-nums">
                {readiness.targetCutoff} marks
              </span>
            </div>
          </div>

          <div className="mt-3 pt-3 border-t border-indigo-200/50 dark:border-indigo-800/50 flex items-center justify-between text-xs font-extrabold">
            <span className="text-gray-600 dark:text-slate-400">
              Cutoff Margin:
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono tabular-nums ${
                isAboveCutoff
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300"
                  : "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300"
              }`}
            >
              {isAboveCutoff ? (
                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
              )}
              {isAboveCutoff
                ? `+${readiness.cutoffMargin}`
                : readiness.cutoffMargin}{" "}
              marks
            </span>
          </div>
        </div>

        {/* Metric 2: Probability Circular Dial */}
        <div
          style={{ "--card-index": 1 }}
          className="card-enter p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200 dark:border-gray-700 flex items-center gap-4 h-full"
        >
          <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
            <svg
              className="w-full h-full transform -rotate-90"
              viewBox="0 0 36 36"
              aria-hidden="true"
            >
              <path
                className="text-gray-200 dark:text-gray-700"
                strokeWidth="3.5"
                stroke="currentColor"
                fill="none"
                d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
              />
              <path
                className="text-purple-600 dark:text-purple-400 transition-all duration-1000 ease-out motion-reduce:transition-none"
                strokeDasharray={`${probabilityPct}, 100`}
                strokeWidth="3.5"
                strokeLinecap="round"
                stroke="currentColor"
                fill="none"
                d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
              />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center flex-col">
              <span className="text-sm font-black text-gray-900 dark:text-white font-mono tabular-nums">
                {probabilityPct}%
              </span>
            </div>
          </div>

          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-gray-600 dark:text-slate-300 flex items-center gap-1">
              <span>Qualifying Probability</span>
              <button
                type="button"
                onClick={() => setShowProbInfo((v) => !v)}
                aria-expanded={showProbInfo}
                aria-label="How qualifying probability is estimated"
                className="inline-flex items-center justify-center min-w-[32px] min-h-[32px] -my-1.5 rounded-lg text-gray-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <p className="text-xs font-black text-gray-900 dark:text-white mt-0.5 truncate">
              {readiness.readinessTier?.replace("_", " ") || "HIGH PROBABILITY"}
            </p>
            <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-1">
              {showProbInfo
                ? "Estimated via Gaussian CDF from your accuracy and speed distribution against historical cutoffs."
                : "Based on candidate accuracy and speed distribution"}
            </p>
          </div>
        </div>

        {/* Metric 3: National Percentile */}
        <div
          style={{ "--card-index": 2 }}
          className="card-enter p-4 rounded-2xl bg-slate-50 dark:bg-gray-900/60 border border-slate-200 dark:border-gray-700 flex flex-col justify-between h-full"
        >
          <div>
            <span className="text-xs font-bold text-gray-500 dark:text-slate-400">
              Predicted National Percentile
            </span>
            <div className="flex items-center gap-2 mt-1">
              <Award
                className="w-5 h-5 text-amber-500 shrink-0"
                aria-hidden="true"
              />
              <span className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white font-mono tabular-nums">
                {readiness.predictedPercentile}
                <span className="text-xs font-bold text-gray-400 dark:text-slate-500">
                  th
                </span>
              </span>
            </div>
          </div>
          <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-2">
            Top tier performance across peer aspirant cohort
          </p>
        </div>
      </div>

      {/* High-ROI Actionable Topic Recommendations */}
      {readiness.highRoiRecommendations?.length > 0 && (
        <div className="pt-3 border-t border-gray-100 dark:border-gray-700 space-y-2.5">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-gray-900 dark:text-white">
            <Zap
              className="w-4 h-4 text-amber-500 shrink-0"
              aria-hidden="true"
            />
            <span>
              High-ROI Topic Lifts (Maximum Marks Lift per Study Hour)
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {readiness.highRoiRecommendations.map((rec, i) => (
              <div
                key={i}
                style={{ "--card-index": i }}
                className="card-enter p-3 rounded-xl bg-gray-50 dark:bg-gray-900/50 border border-gray-200 dark:border-gray-700 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start gap-1.5">
                    <BookOpen
                      className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p
                      className="font-bold text-xs text-gray-900 dark:text-white line-clamp-2"
                      title={rec.topic}
                    >
                      {rec.topic}
                    </p>
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                    Current Accuracy: {rec.accuracy}%
                  </p>
                </div>
                <div className="mt-2 pt-2 border-t border-gray-200 dark:border-gray-800 flex items-center justify-between text-[11px] font-bold font-mono tabular-nums">
                  <span className="text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                    <TrendingUp className="w-3 h-3" aria-hidden="true" />+
                    {rec.projectedLiftMarks} marks lift
                  </span>
                  <span className="text-gray-500 dark:text-slate-400">
                    {rec.recommendedStudyMinutes}m study
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="pt-1 flex justify-end">
        <Link
          to="/dashboard/insights"
          className="inline-flex items-center gap-1 min-h-[40px] px-2 rounded-lg text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          View detailed insights
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}

ExamReadinessGauge.propTypes = {
  className: PropTypes.string,
  category: PropTypes.string,
  userId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]),
};
