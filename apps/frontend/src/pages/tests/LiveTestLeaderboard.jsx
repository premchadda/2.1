import { useEffect, useMemo } from "react";
import { useParams, Link } from "react-router-dom";
import { Trophy, Medal, ArrowLeft } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../shared/lib/dataService";
import { useAuth } from "../../shared/providers/AuthContext";
import { useLiveTestMonitor } from "../../shared/hooks";
// Direct import of the app's socket hook (not the @trstprep/shared-hooks
// re-export in hooks/index.js) so this subscribes to the same singleton the
// backend emits live-test events on. Its `on()` also queues registrations made
// before the socket exists, which is what previously made this a silent no-op:
// the page's effect flushes before AuthProvider's, so getSocket() was null.
import { useWebSocket } from "../../shared/hooks/useWebSocket";

export default function LiveTestLeaderboard() {
  const { liveTestId } = useParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const { participants, isLive } = useLiveTestMonitor(liveTestId);
  const { on } = useWebSocket(Boolean(user));

  const {
    data: leaderboard = [],
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery({
    queryKey: ["live-test-leaderboard", liveTestId],
    queryFn: async () => {
      const response = await api.get(
        `/api/live-tests/${liveTestId}/leaderboard`,
      );
      return response.data?.data || [];
    },
    staleTime: 1000 * 30,
  });

  useEffect(() => {
    if (!liveTestId) return undefined;

    const handleLeaderboardUpdate = (payload) => {
      if (String(payload?.testId) === String(liveTestId)) {
        queryClient.invalidateQueries({
          queryKey: ["live-test-leaderboard", liveTestId],
        });
      }
    };

    // Queued-registration `on()` — attaches whether or not the socket exists
    // yet, and the returned unsubscribe detaches on unmount.
    return on("leaderboard:updated", handleLeaderboardUpdate);
  }, [liveTestId, queryClient, on]);

  const userEntry = useMemo(() => {
    if (!user) return null;
    return leaderboard.find(
      (entry) => String(entry.userId) === String(user.id || user._id),
    );
  }, [leaderboard, user]);

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link
            to={`/live-test-results/${liveTestId}`}
            className="inline-flex items-center gap-2 text-slate-600 hover:text-slate-900 font-medium"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Results
          </Link>
          <Link
            to={`/live-tests/${liveTestId}/review`}
            className="text-indigo-600 hover:text-indigo-700 font-semibold"
          >
            Review Answers
          </Link>
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm p-8">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 flex items-center justify-center">
              <Trophy className="w-6 h-6 text-amber-500" />
            </div>
            <div className="flex-1">
              <h1 className="text-2xl font-black text-slate-900">
                Live Test Leaderboard
              </h1>
              <p className="text-slate-500 text-sm">
                Real-time standings for this live test.
              </p>
            </div>
            {isLive && (
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200">
                <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-sm font-bold text-emerald-700">
                  {participants} online
                </span>
              </div>
            )}
          </div>

          {userEntry && (
            <div className="mt-6 p-4 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-between">
              <div>
                <div className="text-xs font-bold uppercase tracking-widest text-indigo-500">
                  Your Position
                </div>
                <div className="text-xl font-black text-indigo-700">
                  #{userEntry.rank}
                </div>
              </div>
              <div className="text-right">
                <div className="text-sm font-semibold text-slate-700">
                  {userEntry.score} pts
                </div>
                <div className="text-xs text-slate-500">
                  {Math.round(userEntry.percentile || 0)} percentile
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-800 rounded-3xl border border-slate-100 dark:border-slate-700 shadow-sm overflow-hidden">
          {isLoading ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Loading live test leaderboard"
            >
              <span className="sr-only">Loading leaderboard...</span>

              {/* Top-3 Podium Cards Skeleton */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-5 border-b border-slate-100 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/20">
                {[1, 2, 3].map((podium) => (
                  <div
                    key={podium}
                    className="rounded-2xl border border-slate-200/70 dark:border-slate-700 bg-white dark:bg-slate-800/80 p-4 flex items-center gap-3"
                  >
                    <div
                      aria-hidden="true"
                      className="w-10 h-10 rounded-xl skeleton-enhanced shrink-0"
                    />
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div
                        aria-hidden="true"
                        className="h-4 w-24 rounded skeleton-enhanced"
                      />
                      <div
                        aria-hidden="true"
                        className="h-3 w-16 rounded skeleton-enhanced"
                      />
                    </div>
                    <div
                      aria-hidden="true"
                      className="h-5 w-14 rounded skeleton-enhanced shrink-0"
                    />
                  </div>
                ))}
              </div>

              {/* Leaderboard Table Rows Skeleton */}
              <div className="divide-y divide-slate-100 dark:divide-slate-700">
                {[1, 2, 3, 4, 5, 6].map((row) => (
                  <div
                    key={row}
                    className="px-6 py-4 flex items-center justify-between gap-4"
                  >
                    <div className="flex items-center gap-4 min-w-0 flex-1">
                      <div
                        aria-hidden="true"
                        className="w-11 h-11 rounded-2xl skeleton-enhanced shrink-0"
                      />
                      <div className="space-y-1.5 flex-1 max-w-xs">
                        <div
                          aria-hidden="true"
                          className="h-4 w-36 rounded skeleton-enhanced"
                        />
                        <div
                          aria-hidden="true"
                          className="h-3 w-24 rounded skeleton-enhanced"
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5 text-right shrink-0">
                      <div
                        aria-hidden="true"
                        className="h-4 w-16 ml-auto rounded skeleton-enhanced"
                      />
                      <div
                        aria-hidden="true"
                        className="h-3 w-20 ml-auto rounded skeleton-enhanced"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : isError ? (
            <div className="py-8 text-center">
              <Medal className="w-12 h-12 text-slate-300 mx-auto mb-4" />
              <p className="text-slate-600 font-semibold mb-1">
                Couldn&apos;t load the leaderboard.
              </p>
              <p className="text-slate-400 text-sm mb-4">
                {error?.message ||
                  "Something went wrong while fetching standings."}
              </p>
              <button
                onClick={() => refetch()}
                disabled={isFetching}
                className="px-4 py-2 rounded-2xl bg-indigo-600 text-white font-semibold disabled:opacity-50"
              >
                {isFetching ? "Retrying..." : "Try Again"}
              </button>
            </div>
          ) : leaderboard.length === 0 ? (
            <div className="py-8 text-center">
              <Medal className="w-12 h-12 text-slate-300 mx-auto mb-4" />
              <p className="text-slate-500">No submissions yet.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {leaderboard.map((entry) => {
                const isCurrentUser =
                  String(entry.userId) === String(user?.id || user?._id);
                return (
                  <div
                    key={entry.userId ?? entry.id ?? entry.rank}
                    className={`px-6 py-4 flex items-center justify-between ${isCurrentUser ? "bg-indigo-50" : ""}`}
                  >
                    <div className="flex items-center gap-4">
                      <div
                        className={`w-11 h-11 rounded-2xl flex items-center justify-center font-black ${isCurrentUser ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700"}`}
                      >
                        #{entry.rank}
                      </div>
                      <div>
                        <div
                          className={`font-bold ${isCurrentUser ? "text-indigo-700" : "text-slate-900"}`}
                        >
                          {entry.userName}
                          {isCurrentUser && (
                            <span className="ml-2 text-xs font-semibold text-indigo-500">
                              You
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          {Math.round(entry.percentile || 0)} percentile
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="font-black text-slate-900 dark:text-white font-mono tabular-nums">
                        {entry.score} pts
                      </div>
                      <div className="text-xs text-slate-500">
                        {Math.round(entry.percentage || 0)}% score
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
