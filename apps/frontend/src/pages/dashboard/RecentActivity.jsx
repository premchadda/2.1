import { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import {
  Activity,
  CheckCircle2,
  Clock,
  Trophy,
  ChevronRight,
  ChevronLeft,
  FileText,
  Award,
  ArrowRight,
} from "lucide-react";

const ITEMS_PER_PAGE = 5;

function RecentActivity({ recentActivity = [], status = "ready" }) {
  const [page, setPage] = useState(1);

  const totalPages = Math.ceil(recentActivity.length / ITEMS_PER_PAGE);
  const safePage = Math.min(page, Math.max(1, totalPages));
  const currentItems = recentActivity.slice(
    (safePage - 1) * ITEMS_PER_PAGE,
    safePage * ITEMS_PER_PAGE,
  );

  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
      {/* Soft Mixed Faded Header */}
      <div className="bg-gradient-to-r from-indigo-50/75 via-sky-50/55 to-emerald-50/45 dark:from-indigo-950/30 dark:via-sky-950/25 dark:to-emerald-950/20 px-4 py-3 border-b border-indigo-100/70 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
            <Activity className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 tracking-tight leading-none truncate">
              Recent Activity
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-none truncate">
              Latest test performances
            </p>
          </div>
        </div>

        {recentActivity.length > 0 && (
          <RouterLink
            to="/attempted-tests"
            className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 px-2 py-1 rounded-lg hover:bg-indigo-50/80 dark:hover:bg-indigo-950/40 flex items-center gap-0.5 transition-colors shrink-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <span>History</span>
            <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
          </RouterLink>
        )}
      </div>

      {/* Content List */}
      <div className="p-3.5">
        {currentItems.length > 0 ? (
          <div className="space-y-2">
            {status === "error" && (
              <p
                role="status"
                className="text-xs text-amber-700 dark:text-amber-300"
              >
                Could not refresh recent activity. Showing last available
                records.
              </p>
            )}
            {currentItems.map((item, index) => {
              const accuracy =
                item.accuracy !== null && Number.isFinite(item.accuracy)
                  ? Math.round(Number(item.accuracy))
                  : null;
              const score =
                item.score !== null && Number.isFinite(item.score)
                  ? item.score
                  : null;
              const percentage =
                item.percentage !== null && Number.isFinite(item.percentage)
                  ? Number(item.percentage)
                  : accuracy;

              // Semantic score badge logic based on percentage
              let badgeBg =
                "bg-emerald-50/90 text-emerald-700 border-emerald-200/70 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800/50";
              let scoreColor = "text-emerald-600 dark:text-emerald-400";

              if (percentage !== null && percentage < 50) {
                badgeBg =
                  "bg-rose-50/90 text-rose-700 border-rose-200/70 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-800/50";
                scoreColor = "text-rose-600 dark:text-rose-400";
              } else if (percentage !== null && percentage < 75) {
                badgeBg =
                  "bg-amber-50/90 text-amber-700 border-amber-200/70 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-800/50";
                scoreColor = "text-amber-600 dark:text-amber-400";
              }

              // Clickable URL for card navigation
              const testUrl =
                (item.seriesId || item.rawAttempt?.seriesId) &&
                (item.testId || item.id || item.rawAttempt?.testId)
                  ? `/test-result/${item.seriesId || item.rawAttempt?.seriesId}/${item.testId || item.id || item.rawAttempt?.testId}`
                  : item.testId || item.id
                    ? `/test-result/all/${item.testId || item.id}`
                    : "/attempted-tests";

              return (
                <RouterLink
                  key={item.id || index}
                  to={testUrl}
                  className="block group relative bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 rounded-xl p-2.5 border border-slate-200/70 dark:border-slate-700/60 hover:border-indigo-300/80 dark:hover:border-indigo-500/40 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <div className="flex items-center justify-between gap-2.5">
                    {/* Icon & Details */}
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/40 flex items-center justify-center shrink-0 border border-emerald-200/60 dark:border-emerald-800/40 text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>

                      <div className="min-w-0">
                        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors flex items-center gap-1">
                          <span className="truncate" title={item.action}>
                            {item.action}
                          </span>
                          <ChevronRight className="w-3 h-3 opacity-0 group-hover:opacity-100 text-indigo-500 dark:text-indigo-400 transition-all shrink-0 -ml-0.5 group-hover:translate-x-0.5" />
                        </h3>

                        {item.detail && (
                          <p className="text-[10px] font-medium text-slate-500 dark:text-slate-400 truncate flex items-center gap-1">
                            <FileText className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                            <span className="truncate" title={item.detail}>
                              {item.detail}
                            </span>
                          </p>
                        )}

                        <div className="flex items-center gap-2 mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                          <span className="flex items-center gap-0.5">
                            <Clock className="w-2.5 h-2.5" />
                            {item.time}
                          </span>
                          {item.timeSpent && (
                            <span className="flex items-center gap-0.5">
                              <span>•</span>
                              <span>{item.timeSpent}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Badge & Score Display */}
                    <div className="flex flex-col items-end shrink-0 tabular-nums">
                      {score !== null && (
                        <div
                          className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${badgeBg} flex items-center gap-1`}
                        >
                          <Award className="w-2.5 h-2.5" />
                          <span>{score} pts</span>
                        </div>
                      )}

                      {accuracy !== null && (
                        <span
                          className={`text-[10px] font-semibold mt-0.5 ${scoreColor}`}
                        >
                          {accuracy}% Acc
                        </span>
                      )}
                    </div>
                  </div>
                </RouterLink>
              );
            })}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-2 mt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPage((p) => Math.max(1, p - 1));
                  }}
                  disabled={page === 1}
                  className="px-2 py-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:hover:bg-transparent flex items-center gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span className="text-[11px] font-medium">Prev</span>
                </button>

                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                  {safePage} / {totalPages}
                </span>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPage((p) => Math.min(totalPages, p + 1));
                  }}
                  disabled={page === totalPages}
                  className="px-2 py-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30 disabled:hover:bg-transparent flex items-center gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <span className="text-[11px] font-medium">Next</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        ) : status === "loading" ? (
          <div
            role="status"
            aria-label="Loading recent activity"
            aria-busy="true"
            className="space-y-2"
          >
            {[1, 2, 3].map((row) => (
              <div
                key={row}
                aria-hidden="true"
                className="h-12 rounded-xl skeleton-enhanced"
              />
            ))}
          </div>
        ) : status === "error" ? (
          <p
            role="status"
            className="text-center py-6 text-xs text-slate-600 dark:text-slate-300"
          >
            Could not load recent activity
          </p>
        ) : (
          /* Empty State */
          <div className="text-center py-6 px-3 bg-slate-50/70 dark:bg-slate-800/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-700/70">
            <div className="w-9 h-9 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/60 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-2.5">
              <Trophy className="w-4 h-4" />
            </div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-1">
              No Recent Tests
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3 max-w-[210px] mx-auto">
              Take a mock test to track your performance and unlock analytics.
            </p>
            <RouterLink
              to="/test-series"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <span>Explore Test Series</span>
              <ArrowRight className="w-3 h-3" />
            </RouterLink>
          </div>
        )}
      </div>
    </div>
  );
}

export default RecentActivity;
