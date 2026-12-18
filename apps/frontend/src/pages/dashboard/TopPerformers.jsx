import { Link } from "react-router-dom";
import { Trophy, TrendingUp, ArrowRight } from "lucide-react";
import { handleAvatarError } from "../../shared/utils/avatarFallback.js";

const isAvatarUrl = (v) => typeof v === "string" && /^(https?:|data:)/.test(v);

function TopPerformers({
  user,
  userStats,
  topPerformersLoading,
  topPerformers,
}) {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
      {/* Soft Mixed Faded Header */}
      <div className="bg-gradient-to-r from-amber-50/80 via-rose-50/45 to-amber-50/55 dark:from-amber-950/30 dark:via-rose-950/20 dark:to-amber-950/25 px-4 py-3 border-b border-amber-100/70 dark:border-slate-800 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/50 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
            <Trophy className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 tracking-tight leading-none truncate">
              Top Performers
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-none truncate">
              Based on tests attempted
            </p>
          </div>
        </div>
      </div>

      <div className="p-3.5 sm:p-4">
        {/* Current User Rank (soft indigo-slate surface, not harsh black) */}
        {user && (
          <div className="bg-gradient-to-br from-indigo-50/90 via-slate-50 to-white dark:from-indigo-950/40 dark:via-slate-800/70 dark:to-slate-800/60 rounded-xl p-3 mb-3.5 border border-indigo-200/70 dark:border-indigo-800/50">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center font-bold text-sm shrink-0">
                {user.name?.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm leading-tight">
                  Your Rank
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                  {userStats.testsTaken} tests attempted
                </p>
              </div>
              <div className="text-right tabular-nums shrink-0">
                <p className="font-bold text-indigo-600 dark:text-indigo-400 font-mono text-sm">
                  {userStats.rank &&
                  userStats.rank !== "-" &&
                  userStats.rank !== "—"
                    ? String(userStats.rank).startsWith("#")
                      ? userStats.rank
                      : `#${userStats.rank}`
                    : "—"}
                </p>
                {userStats.improvement ? (
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center justify-end gap-0.5">
                    <TrendingUp className="w-3 h-3" /> {userStats.improvement}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-400 dark:text-slate-500">
                    —
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {topPerformersLoading ? (
          <div className="space-y-2.5">
            {[1, 2, 3].map((i, idx) => (
              <div
                key={i}
                style={{ "--card-index": idx }}
                className="card-enter flex items-center gap-2.5 p-2 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-700/60"
              >
                <div className="w-6 h-6 rounded-md skeleton-enhanced shrink-0" />
                <div className="w-8 h-8 rounded-full skeleton-enhanced shrink-0" />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="h-3.5 skeleton-enhanced w-28" />
                  <div className="h-2.5 skeleton-enhanced w-16" />
                </div>
                <div className="h-5 w-10 rounded-md skeleton-enhanced shrink-0" />
              </div>
            ))}
          </div>
        ) : topPerformers.length > 0 ? (
          <div className="space-y-2">
            {topPerformers.slice(0, 3).map((performer, index) => (
              <div
                key={performer.id || index}
                style={{ "--card-index": index }}
                className="card-enter card-hover-lift cursor-card flex items-center gap-2.5 p-2 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 border border-slate-200/70 dark:border-slate-700/60 hover:border-indigo-200/80 dark:hover:border-indigo-700/50 hover:shadow-xs transition-colors"
              >
                {/* Rank Number */}
                <div
                  className={`w-6 h-6 rounded-md flex items-center justify-center font-bold text-xs tabular-nums shrink-0 ${
                    index === 0
                      ? "bg-amber-100/90 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300/60 dark:border-amber-700/60"
                      : index === 1
                        ? "bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300/60 dark:border-slate-600"
                        : index === 2
                          ? "bg-orange-100/80 dark:bg-orange-950/40 text-orange-800 dark:text-orange-300 border border-orange-200/70 dark:border-orange-800/50"
                          : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {index + 1}
                </div>

                {/* Avatar */}
                <div className="w-8 h-8 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-semibold text-xs overflow-hidden shrink-0 border border-indigo-200/60 dark:border-indigo-800/50">
                  {isAvatarUrl(performer.avatar) ? (
                    <>
                      <img
                        loading="lazy"
                        decoding="async"
                        src={performer.avatar}
                        alt={performer.name || "Performer"}
                        className="w-full h-full object-cover"
                        onError={handleAvatarError}
                      />
                      <span className="hidden w-full h-full items-center justify-center">
                        {performer.name?.charAt(0).toUpperCase()}
                      </span>
                    </>
                  ) : (
                    performer.avatar || performer.name?.charAt(0).toUpperCase()
                  )}
                </div>

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm truncate">
                    {performer.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {performer.testsAttempted || performer.testsTaken || 0}{" "}
                    tests
                  </p>
                </div>

                {/* Score */}
                <div className="text-right tabular-nums shrink-0">
                  {performer.avgScore !== undefined &&
                  performer.avgScore !== null ? (
                    <>
                      <p className="font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm font-mono">
                        {performer.avgScore} pts
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">
                        avg score
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-bold text-slate-900 dark:text-slate-100 text-xs sm:text-sm font-mono">
                        {performer.accuracy || 0}%
                      </p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500">
                        accuracy
                      </p>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-6 bg-slate-50/70 dark:bg-slate-800/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-700/70">
            <Trophy className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              No leaderboard data yet
            </p>
          </div>
        )}

        {/* View Full Leaderboard */}
        <Link
          to="/leaderboard"
          className="mt-3.5 w-full py-2 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-semibold rounded-xl border border-slate-200/80 dark:border-slate-700 flex items-center justify-center gap-1.5 transition-colors text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <span>View Full Leaderboard</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}

export default TopPerformers;
