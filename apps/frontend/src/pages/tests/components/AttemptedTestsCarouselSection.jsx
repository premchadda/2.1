import { historicalResultHref } from "../../../shared/utils/resultNavigation.js";
import { useRef, useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Compass,
  Eye,
  RotateCcw,
} from "lucide-react";
import { ScrollReveal } from "../../../shared/components";
import { formatDate, formatDuration } from "../../../shared/lib/format.js";
import {
  checkIsLive,
  checkIsQuiz,
  checkIsSolutionExpired,
} from "../../../shared/utils/testClassification";

const MAX_CAROUSEL_CARDS = 12;

/**
 * Horizontal left-to-right scrollable section on TestSeries showing the
 * logged-in user's recent attempted tests along with a direct link to `/attempted-tests`.
 */
export default function AttemptedTestsCarouselSection({
  attempts = [],
  completedAttemptTotal,
  historyTotal,
  isLoading = false,
  onExploreClick,
}) {
  const scrollContainerRef = useRef(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const attemptItems = Array.isArray(attempts) ? attempts : [];
  const completedOnPage = attemptItems.filter((attempt) => attempt.score !== null || !checkIsQuiz(attempt)).length;
  const exactTotal = Number.isSafeInteger(completedAttemptTotal) && completedAttemptTotal >= 0;
  const completedCount = exactTotal ? completedAttemptTotal : completedOnPage;
  const exactHistory = Number.isSafeInteger(historyTotal) && historyTotal >= 0;
  const entryCount = exactHistory ? historyTotal : attemptItems.length;
  const entryLabel = entryCount === completedCount ? "Attempts" : "History Entries";
  const visibleAttempts = attemptItems.slice(0, MAX_CAROUSEL_CARDS);

  const updateScrollControls = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const { scrollLeft, scrollWidth, clientWidth } = el;
    setCanScrollLeft(scrollLeft > 4);
    setCanScrollRight(scrollLeft + clientWidth < scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollControls();
    window.addEventListener("resize", updateScrollControls);
    return () => window.removeEventListener("resize", updateScrollControls);
  }, [updateScrollControls, visibleAttempts.length]);

  const handleScrollBy = (direction) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (typeof el.scrollBy === "function") {
      el.scrollBy({ left: direction * 300, behavior: "smooth" });
    } else {
      el.scrollLeft += direction * 300;
    }
    updateScrollControls();
  };

  return (
    <ScrollReveal direction="up" delay={0.06} distance={18}>
      <section
        aria-labelledby="attempted-tests-section-heading"
        data-testid="attempted-tests-section"
        className="relative overflow-hidden bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-50/80 via-teal-50/55 to-sky-50/50 dark:from-emerald-950/35 dark:via-teal-950/20 dark:to-sky-950/25 px-3.5 sm:px-5 py-3 sm:py-3.5 border-b border-emerald-100/70 dark:border-slate-800 flex flex-col sm:flex-row sm:flex-wrap lg:flex-nowrap items-stretch sm:items-center justify-between gap-2 sm:gap-2.5">
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-800/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              <ClipboardCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2
                  id="attempted-tests-section-heading"
                  className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-tight"
                >
                  Attempted Tests
                </h2>
                <span className="bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50 text-[10px] sm:text-xs font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0">
                  {completedCount}{!exactTotal && attemptItems.length >= 50 ? "+" : ""} Completed Attempts
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Retakes count as separate completed attempts
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 sm:gap-2 w-full sm:w-auto shrink-0">
            {visibleAttempts.length > 0 && (
              <div
                role="group"
                aria-label="Scroll attempted tests"
                className="inline-flex items-center bg-white/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 rounded-lg p-0.5 gap-0.5"
              >
                <button
                  type="button"
                  onClick={() => handleScrollBy(-1)}
                  aria-label="Scroll attempted tests left"
                  title="Scroll left"
                  disabled={!canScrollLeft && visibleAttempts.length <= 1}
                  className="p-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/70 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => handleScrollBy(1)}
                  aria-label="Scroll attempted tests right"
                  title="Scroll right"
                  disabled={!canScrollRight && visibleAttempts.length <= 1}
                  className="p-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/70 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            <Link
              to="/attempted-tests"
              aria-label="Go to Attempted Tests page"
              className="text-[11px] sm:text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:text-emerald-800 dark:hover:text-emerald-200 bg-emerald-50/80 dark:bg-emerald-950/40 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/50 border border-emerald-200/60 dark:border-emerald-800/50 px-2 sm:px-2.5 py-1 rounded-lg flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
            >
              <span className="sm:hidden">Attempted</span>
              <span className="hidden sm:inline">Go to Attempted Page</span>
              <ArrowRight
                className="w-3 h-3 sm:w-3.5 sm:h-3.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5">
          {isLoading && visibleAttempts.length === 0 ? (
            <div className="flex gap-3 sm:gap-4 overflow-x-auto pb-2 scrollbar-hide">
              {[1, 2, 3].map((i, idx) => (
                <div
                  key={i}
                  style={{ "--card-index": idx }}
                  className="card-enter bg-slate-50/80 dark:bg-slate-800/45 rounded-xl border border-slate-200/75 dark:border-slate-700 p-4 w-64 sm:w-72 shrink-0 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="h-4 w-14 rounded-full skeleton-enhanced" />
                    <div className="h-3.5 w-16 rounded skeleton-enhanced" />
                  </div>
                  <div className="h-4 skeleton-enhanced w-4/5" />
                  <div className="h-3 skeleton-enhanced w-3/5" />
                  <div className="h-10 rounded-lg skeleton-enhanced" />
                  <div className="h-8 rounded-lg skeleton-enhanced" />
                </div>
              ))}
            </div>
          ) : visibleAttempts.length > 0 ? (
            <div
              ref={scrollContainerRef}
              onScroll={updateScrollControls}
              data-testid="attempted-tests-scroll-row"
              className="relative z-10 flex items-stretch gap-3 sm:gap-4 overflow-x-auto pb-2 scrollbar-hide scroll-smooth"
            >
              {visibleAttempts.map((attempt, idx) => {
                const isLiveItem = checkIsLive(attempt);
                const isQuizItem =
                  !isLiveItem &&
                  (attempt.type === "quiz" || checkIsQuiz(attempt));
                const isCreatorTemplate =
                  attempt.score == null &&
                  attempt.accuracy == null &&
                  !attempt.seriesId &&
                  !attempt.seriesSlug;

                const seriesIdOrSlug =
                  attempt.seriesSlug || attempt.seriesId || "all";
                const testIdOrSlug =
                  attempt.testSlug || attempt.testId || attempt.id;

                const reportHref =
                  isCreatorTemplate && testIdOrSlug
                    ? `/catalog-quiz/${encodeURIComponent(testIdOrSlug)}`
                    : testIdOrSlug
                      ? historicalResultHref(attempt, {
                          seriesId: seriesIdOrSlug,
                          testId: testIdOrSlug,
                        })
                      : "/attempted-tests";

                const canRetake =
                  !isLiveItem &&
                  !isCreatorTemplate &&
                  Boolean(testIdOrSlug) &&
                  !checkIsSolutionExpired(attempt);

                const retakeHref = canRetake
                  ? `/test/${seriesIdOrSlug}/${testIdOrSlug}/instructions`
                  : null;

                const accuracyNum =
                  attempt.accuracy != null
                    ? Math.round(Number(attempt.accuracy) || 0)
                    : null;
                const accuracyTone =
                  accuracyNum === null
                    ? "text-slate-600 dark:text-slate-300"
                    : accuracyNum >= 80
                      ? "text-emerald-600 dark:text-emerald-400"
                      : accuracyNum >= 60
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-rose-600 dark:text-rose-400";

                const scoreDisplay =
                  attempt.score != null
                    ? attempt.totalMarks
                      ? `${attempt.score}/${attempt.totalMarks}`
                      : `${attempt.score}`
                    : "—";

                const timeSeconds = Number(
                  attempt.timeSpent || attempt.timeTaken || 0,
                );
                const timeDisplay =
                  timeSeconds > 0 ? formatDuration(timeSeconds) : "—";

                const dateLabel = formatDate(
                  attempt.submittedAt || attempt.date || attempt.createdAt,
                );

                const typeBadgeClass = isLiveItem
                  ? "bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border-rose-200/70 dark:border-rose-800/60"
                  : isQuizItem
                    ? "bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border-purple-200/70 dark:border-purple-800/60"
                    : "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border-indigo-200/70 dark:border-indigo-800/60";

                return (
                  <article
                    key={attempt.id || attempt._id || `${testIdOrSlug}-${idx}`}
                    style={{ "--card-index": Math.min(idx, 8) }}
                    className="card-enter card-hover-lift cursor-card group relative flex-shrink-0 w-64 sm:w-72 max-w-[80vw] bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-700/70 hover:border-emerald-300 dark:hover:border-emerald-500/50 hover:shadow-sm p-3.5 sm:p-4 transition-all duration-200 flex flex-col justify-between"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1.5 mb-2.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border shrink-0 ${typeBadgeClass}`}
                          >
                            {isLiveItem ? "Live" : isQuizItem ? "Quiz" : "Mock"}
                          </span>
                          {attempt.isReattempt && (
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50 shrink-0">
                              Reattempt
                            </span>
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          <span>{dateLabel}</span>
                        </span>
                      </div>

                      <h3
                        className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm truncate group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors"
                        title={attempt.title || attempt.testTitle}
                      >
                        {attempt.title || attempt.testTitle || "Test Attempted"}
                      </h3>
                      <p
                        className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate mt-0.5 mb-3"
                        title={attempt.seriesTitle || "Practice Test"}
                      >
                        {attempt.seriesTitle || "Practice Test"}
                      </p>

                      <div className="grid grid-cols-3 gap-1.5 py-2 px-2 rounded-lg bg-white/90 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/60 text-center tabular-nums">
                        <div className="min-w-0">
                          <span className="block text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                            Score
                          </span>
                          <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate block">
                            {scoreDisplay}
                          </span>
                        </div>
                        <div className="min-w-0 border-x border-slate-200/70 dark:border-slate-700/60 px-1">
                          <span className="block text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                            Accuracy
                          </span>
                          <span className={`text-xs font-bold ${accuracyTone}`}>
                            {accuracyNum !== null ? `${accuracyNum}%` : "—"}
                          </span>
                        </div>
                        <div className="min-w-0">
                          <span className="block text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                            Time
                          </span>
                          <span className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate block">
                            {timeDisplay}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-slate-200/60 dark:border-slate-700/60 flex items-center gap-2">
                      <Link
                        to={reportHref}
                        className="flex-1 py-2 px-2.5 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {isCreatorTemplate ? "Open Quiz" : "View Report"}
                        </span>
                      </Link>
                      {retakeHref && (
                        <Link
                          to={retakeHref}
                          title="Reattempt this test"
                          aria-label={`Retake ${attempt.title || attempt.testTitle || "test"}`}
                          className="py-2 px-2.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 text-xs font-semibold rounded-lg flex items-center justify-center gap-1 transition-colors shrink-0"
                        >
                          <RotateCcw
                            className="w-3.5 h-3.5"
                            aria-hidden="true"
                          />
                          <span>Retake</span>
                        </Link>
                      )}
                    </div>
                  </article>
                );
              })}

              {entryCount > MAX_CAROUSEL_CARDS && (
                <Link
                  to="/attempted-tests"
                  className="flex-shrink-0 w-52 sm:w-56 rounded-xl border border-dashed border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 p-4 flex flex-col items-center justify-center text-center gap-2 transition-colors group"
                >
                  <div className="w-10 h-10 rounded-xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 flex items-center justify-center group-hover:scale-105 transition-transform">
                    <ArrowRight className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100">
                    View All {entryCount} {entryLabel}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Open full Attempted Tests page
                  </p>
                </Link>
              )}
            </div>
          ) : (
            <div className="text-center py-7 sm:py-9 px-4 max-w-md mx-auto">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 mx-auto flex items-center justify-center mb-3 border border-emerald-200/60 dark:border-emerald-800/50">
                <ClipboardCheck className="w-5 h-5" />
              </div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 mb-1">
                No Attempted Tests Yet
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                Attempt a mock test or quiz to review your scorecards, accuracy,
                and time breakdown right here.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onExploreClick}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs transition-colors cursor-pointer"
                >
                  <Compass className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Explore Test Series</span>
                </button>
                <Link
                  to="/attempted-tests"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200/70 dark:border-emerald-800/50 transition-colors"
                >
                  <span>Go to Attempted Page</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>
    </ScrollReveal>
  );
}
