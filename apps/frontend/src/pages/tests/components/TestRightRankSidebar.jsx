import { savedReservationCategory } from "../../../shared/utils/reservationCategory.js";
import { useMemo, useState } from "react";
import {
  Trophy,
  Award,
  Sparkles,
  Crown,
  ChevronDown,
  ChevronUp,
  User,
} from "lucide-react";
import { getAvatarGradient } from "@trstprep/shared-config";

const MIN_RANK_SLOTS = 10;

const getInitials = (name = "S") => {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "S";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
};

export default function TestRightRankSidebar({
  result,
  leaderboardEntries = [],
  leaderboardLoading = false,
  maxScore = 200,
  formatScoreValue,
}) {
  const [showAllRankers, setShowAllRankers] = useState(false);

  const fmt = (val) =>
    formatScoreValue ? formatScoreValue(val) : Number(val || 0).toFixed(1);

  const userRank =
    Number(result?.rank) > 0
      ? Number(result.rank)
      : leaderboardEntries.find((e) => e.isCurrentUser)?.rank || null;
  const totalParticipants = Math.max(
    1,
    Number(result?.totalParticipants || leaderboardEntries.length || 1),
  );
  const percentileText =
    result?.percentile !== undefined && result?.percentile !== null
      ? `${Number(result.percentile).toFixed(1)}%ile`
      : "—";

  const paddedRankers = useMemo(() => {
    const base = showAllRankers
      ? leaderboardEntries
      : leaderboardEntries.slice(0, MIN_RANK_SLOTS);
    if (base.length >= MIN_RANK_SLOTS) return base;
    const slots = [...base];
    for (let idx = base.length; idx < MIN_RANK_SLOTS; idx += 1) {
      slots.push({
        rank: idx + 1,
        isPlaceholder: true,
      });
    }
    return slots;
  }, [leaderboardEntries, showAllRankers]);

  return (
    <div
      data-testid="right-rank-sidebar"
      aria-label="Rank and Top Rankers"
      className="w-full flex flex-col gap-4"
    >
      {/* Live Rank Standing Card */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-4 shadow-sm border border-indigo-800/40">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-300 flex items-center gap-1.5">
            <Trophy className="w-3.5 h-3.5 text-amber-400" />
            Your Rank
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/30 text-indigo-200 border border-indigo-400/30 tabular-nums">
            <Sparkles className="w-2.5 h-2.5 text-indigo-300" />
            {percentileText}
          </span>
        </div>

        <div className="flex items-baseline justify-between gap-2 tabular-nums">
          <div className="text-2xl font-black tracking-tight text-white">
            {userRank ? `#${userRank}` : "—"}
            <span className="text-xs font-semibold text-slate-400 ml-1">
              / {totalParticipants.toLocaleString()}
            </span>
          </div>
          <div className="text-right">
            <span className="text-base font-black font-mono text-amber-300">
              {fmt(result?.score || 0)}
            </span>
            <span className="text-xs text-slate-400 font-semibold">
              /{maxScore}
            </span>
          </div>
        </div>

        {Number(result?.categoryRank) > 0 &&
        savedReservationCategory(result?.cutoffData?.userCategory) ? (
          <div className="mt-2.5 pt-2.5 border-t border-white/10 flex items-center justify-between text-[11px] text-slate-300 tabular-nums">
            <span className="inline-flex items-center gap-1 font-semibold">
              <Award className="w-3.5 h-3.5 text-sky-400" />
              {savedReservationCategory(result?.cutoffData?.userCategory)}{" "}
              Category
            </span>
            <span className="font-extrabold text-white">
              Cat. Rank #{result.categoryRank}
              {result.categoryParticipants
                ? ` / ${result.categoryParticipants}`
                : ""}
            </span>
          </div>
        ) : null}
      </div>

      {/* Top Rankers Card */}
      <div className="w-full bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200/70 dark:border-slate-800 flex items-center justify-between bg-gradient-to-r from-amber-50/60 via-slate-50/70 to-indigo-50/50 dark:from-amber-950/20 dark:via-slate-900 dark:to-indigo-950/20">
          <div className="flex items-center gap-2">
            <Crown className="w-4 h-4 text-amber-500" />
            <h3 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100">
              Top Rankers
            </h3>
          </div>
          {leaderboardEntries.length > 10 && (
            <button
              type="button"
              onClick={() => setShowAllRankers((prev) => !prev)}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
            >
              {showAllRankers ? (
                <>
                  Top 10 <ChevronUp className="w-3 h-3" />
                </>
              ) : (
                <>
                  View All ({leaderboardEntries.length}){" "}
                  <ChevronDown className="w-3 h-3" />
                </>
              )}
            </button>
          )}
        </div>

        <div className="p-3 space-y-2">
          {leaderboardLoading
            ? Array.from({ length: MIN_RANK_SLOTS }, (_, i) => (
                <div
                  key={i}
                  style={{ "--card-index": i }}
                  className="card-enter flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/70 dark:border-slate-800"
                >
                  <div className="w-5 h-3 rounded skeleton-enhanced shrink-0" />
                  <div className="w-8 h-8 rounded-full skeleton-enhanced shrink-0" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3 w-24 rounded skeleton-enhanced" />
                    <div className="h-2.5 w-16 rounded skeleton-enhanced" />
                  </div>
                </div>
              ))
            : paddedRankers.map((entry, idx) => {
                const rankNum = entry.rank || idx + 1;
                const rankColorClass =
                  rankNum === 1
                    ? "text-amber-500"
                    : rankNum === 2
                      ? "text-slate-500 dark:text-slate-300"
                      : rankNum === 3
                        ? "text-orange-500"
                        : "text-slate-400 dark:text-slate-500";

                if (entry.isPlaceholder) {
                  return (
                    <div
                      key={`slot-${rankNum}`}
                      data-testid="rank-slot-row"
                      data-slot-status="empty"
                      className="flex items-center gap-2.5 p-2.5 rounded-xl border border-dashed border-slate-200/90 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/20"
                    >
                      <span
                        className={`w-5 text-center text-xs font-black tabular-nums shrink-0 opacity-60 ${rankColorClass}`}
                      >
                        {rankNum}
                      </span>

                      <div className="w-8 h-8 rounded-full border border-dashed border-slate-300 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-800/60 text-slate-400 dark:text-slate-500 flex items-center justify-center shrink-0">
                        <User className="w-3.5 h-3.5" />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-slate-400 dark:text-slate-500 truncate">
                          Rank #{rankNum} Open
                        </div>
                        <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono font-semibold tabular-nums">
                          — / {maxScore}
                        </div>
                      </div>
                    </div>
                  );
                }

                const gradient =
                  typeof getAvatarGradient === "function"
                    ? getAvatarGradient(entry.name || String(rankNum))
                    : "from-indigo-500 to-sky-500";
                const avatarSrc = entry.avatarUrl || entry.avatar || "";

                return (
                  <div
                    key={`${entry.id ?? rankNum}-${entry.name}-${idx}`}
                    data-testid="rank-slot-row"
                    data-slot-status="filled"
                    className={`flex items-center gap-2.5 p-2.5 rounded-xl border transition-all ${
                      entry.isCurrentUser
                        ? "bg-indigo-50/90 dark:bg-indigo-950/45 border-indigo-300 dark:border-indigo-700 ring-1 ring-indigo-500/40"
                        : "bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/75 dark:border-slate-800 hover:border-indigo-200 dark:hover:border-slate-700"
                    }`}
                  >
                    <span
                      className={`w-5 text-center text-xs font-black tabular-nums shrink-0 ${rankColorClass}`}
                    >
                      {rankNum}
                    </span>

                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt={entry.name}
                        className="w-8 h-8 rounded-full object-cover shrink-0 shadow-2xs border border-slate-200 dark:border-slate-700"
                      />
                    ) : (
                      <div
                        className={`w-8 h-8 rounded-full bg-gradient-to-br ${gradient} text-white font-black text-[11px] flex items-center justify-center shrink-0 shadow-2xs`}
                      >
                        {getInitials(entry.name)}
                      </div>
                    )}

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className="text-xs font-bold text-slate-900 dark:text-white truncate"
                          title={entry.name}
                        >
                          {entry.name}
                        </span>
                        {entry.isCurrentUser && (
                          <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-indigo-600 text-white shrink-0">
                            YOU
                          </span>
                        )}
                        {entry.isPro && (
                          <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-amber-400/20 text-amber-700 dark:text-amber-300 border border-amber-300/60 dark:border-amber-600/50 shrink-0">
                            PRO
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold tabular-nums flex items-center gap-1.5">
                        <span className="font-mono font-bold text-slate-700 dark:text-slate-200">
                          {fmt(entry.score)} / {maxScore}
                        </span>
                        {entry.accuracy !== null &&
                          entry.accuracy !== undefined &&
                          Number.isFinite(Number(entry.accuracy)) && (
                            <span>· {Math.round(Number(entry.accuracy))}%</span>
                          )}
                      </div>
                    </div>
                  </div>
                );
              })}
        </div>
      </div>
    </div>
  );
}
