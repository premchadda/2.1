import { useState, useRef, useMemo, memo } from "react";
import { X, Filter } from "lucide-react";
import { handleAvatarError } from "../../shared/utils/avatarFallback.js";

function QuestionPalette({
  showPalette,
  setShowPalette,
  user,
  userName,
  userInitials,
  userEmail,
  stats,
  currentSectionStats,
  currentSection,
  sections = [],
  getSectionTimeRemaining,
  getSectionTimeColor,
  formatSectionTime,
  getQuestionStatus,
  questions = [],
  currentQuestion,
  goToQuestion,
  reviewMode,
  reviewFilter = "all",
  confirmSubmit,
  isSubmitting,
  navigate,
  seriesId,
  testId,
  location,
}) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const buttonRefs = useRef([]);

  const focusAt = (pos) => {
    const count = questions.length;
    if (count === 0) return;
    const next = ((pos % count) + count) % count;
    setCurrentIndex(next);
    buttonRefs.current[next]?.focus();
  };

  const handlePaletteKeyDown = (e) => {
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        e.preventDefault();
        focusAt(currentIndex + 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        e.preventDefault();
        focusAt(currentIndex - 1);
        break;
      case "Home":
        e.preventDefault();
        focusAt(0);
        break;
      case "End":
        e.preventDefault();
        focusAt(questions.length - 1);
        break;
      default:
        break;
    }
  };

  // Derive unique sections from either sections prop or questions list
  const effectiveSections =
    sections && sections.length > 0
      ? sections
      : Array.from(
          new Set(questions.map((q) => q.section || q.subject || "General")),
        );

  const activeReviewFilters = useMemo(() => {
    if (!reviewMode || !reviewFilter) return ["all"];
    if (Array.isArray(reviewFilter)) {
      return reviewFilter.length === 0 ? ["all"] : reviewFilter;
    }
    return [reviewFilter];
  }, [reviewMode, reviewFilter]);

  const isFilterActive = !activeReviewFilters.includes("all");

  const matchesReviewFilter = (status) => {
    if (!reviewMode || !isFilterActive) return true;
    return activeReviewFilters.some((filter) => {
      if (filter === "all") return true;
      if (filter === "correct")
        return status === "p-correct" || status === "p-correct-review";
      if (filter === "wrong")
        return status === "p-wrong" || status === "p-wrong-review";
      if (filter === "skipped" || filter === "unattempted")
        return status === "p-skipped" || status === "p-skipped-review";
      if (filter === "marked")
        return (
          status === "p-review" ||
          status === "p-ans-review" ||
          status === "p-correct-review" ||
          status === "p-wrong-review" ||
          status === "p-skipped-review"
        );
      if (filter === "attempted")
        return (
          status === "p-correct" ||
          status === "p-correct-review" ||
          status === "p-wrong" ||
          status === "p-wrong-review" ||
          status === "p-answered" ||
          status === "p-ans-review"
        );
      return false;
    });
  };

  return (
    <>
      {/* Backdrop overlay with blur effect - clicking outside auto-closes palette */}
      {showPalette && (
        <div
          onClick={() => setShowPalette(false)}
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 md:hidden transition-all duration-300 animate-fade-in"
          data-exam-shortcuts-block
          aria-hidden="true"
        />
      )}

      <aside
        className={`
          fixed md:static inset-y-0 right-0 z-[60] md:z-auto
          ${showPalette ? "translate-x-0" : "translate-x-full md:translate-x-0"}
          ${showPalette ? "block" : "hidden md:block"}
          w-72 sm:w-80 md:w-72 md:flex-shrink-0 transition-transform duration-300 ease-in-out
        `}
      >
        <div className="h-full w-full bg-sky-50 dark:bg-gray-800 md:border-l border-gray-200 dark:border-gray-700 overflow-hidden shadow-2xl md:shadow-none transition-transform flex flex-col relative">
          {/* Close button (mobile) */}
          <button
            onClick={() => setShowPalette(false)}
            aria-label="Close question palette"
            className="md:hidden absolute top-2.5 right-2.5 p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-full z-20 transition-colors"
          >
            <X className="w-5 h-5 text-gray-700 dark:text-gray-300" />
          </button>

          <div className="flex flex-col flex-1 min-h-0">
            {/* User Profile Bar */}
            <div className="flex items-center gap-2.5 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 h-12 md:h-14 shrink-0">
              <div className="h-10 w-10 rounded-full bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center overflow-hidden border border-blue-200 dark:border-blue-700 shadow-inner shrink-0">
                {user?.avatar || user?.avatarUrl ? (
                  <img
                    loading="lazy"
                    decoding="async"
                    src={user.avatar || user.avatarUrl}
                    alt={userName}
                    className="h-full w-full object-cover"
                    onError={handleAvatarError}
                  />
                ) : null}
                <span
                  className={`${user?.avatar || user?.avatarUrl ? "hidden" : "inline"} text-sm font-black text-blue-600 dark:text-blue-300`}
                >
                  {userInitials}
                </span>
              </div>
              <div className="min-w-0 flex-1">
                <div
                  className="truncate text-sm font-bold text-gray-900 dark:text-gray-100 leading-tight"
                  title={userName}
                >
                  {userName}
                </div>
                {(user?.email || userEmail) && (
                  <div
                    className="truncate text-xs text-gray-500 dark:text-gray-400 font-medium mt-0.5"
                    title={user?.email || userEmail}
                  >
                    {user?.email || userEmail}
                  </div>
                )}
              </div>
            </div>

            {/* Metric / Status Legend Bar */}
            <div className="border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shrink-0">
              {reviewMode && isFilterActive && (
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100 dark:border-gray-700 text-xs">
                  <span className="font-extrabold text-indigo-600 dark:text-indigo-400 capitalize flex items-center gap-1.5 truncate mr-1">
                    <Filter className="w-3 h-3 shrink-0" /> Filtered:{" "}
                    {activeReviewFilters.join(", ")}
                  </span>
                  <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400 bg-gray-100 dark:bg-gray-700 px-1.5 py-0.5 rounded shrink-0">
                    ({activeReviewFilters.length})
                  </span>
                </div>
              )}
              {reviewMode ? (
                <div className="grid grid-cols-2 sm:grid-cols-2 gap-x-3 gap-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-green-500 px-1 font-bold text-white shadow-sm">
                      {stats.correct}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Correct Attempt
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-red-500 px-1 font-bold text-white shadow-sm">
                      {stats.wrong}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Wrong Attempt
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-white border border-gray-400 px-1 font-bold text-black shadow-sm">
                      {stats.skipped}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Skipped
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="relative inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-white border border-gray-400 px-1 font-bold text-black shadow-sm">
                      {stats.review}
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-purple-500 border border-white dark:border-gray-800" />
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Marked for Review
                    </span>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-2 gap-x-3 gap-y-2.5 text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-white dark:bg-gray-700 border border-gray-400 px-1 font-bold text-black dark:text-white shadow-sm">
                      {stats.notVisited}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Not Visited
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 border-2 border-dashed border-gray-400 dark:border-gray-500 px-1 font-bold text-gray-600 dark:text-gray-300 shadow-sm">
                      {stats.notAnswered}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Not Answered
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-green-50 dark:bg-green-900/40 border-2 border-green-500 px-1 font-bold text-green-700 dark:text-green-300 shadow-sm">
                      {stats.answered}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Answered
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-purple-500 border border-purple-600 px-1 font-bold text-white shadow-sm">
                      {stats.review}
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Marked
                    </span>
                  </div>
                  <div className="col-span-2 flex items-center gap-1.5 pt-0.5">
                    <span className="relative inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-purple-500 border border-purple-600 px-1 font-bold text-white shadow-sm">
                      {currentSectionStats.answeredReview}
                      <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-green-500 border border-white dark:border-gray-800" />
                    </span>
                    <span className="text-gray-700 dark:text-gray-300 font-medium leading-tight">
                      Answered & Marked
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* All Sections Scrollable Palette */}
            <div
              className="pb-4 flex-1 overflow-y-auto"
              role="listbox"
              aria-label="Question palette"
              onKeyDown={handlePaletteKeyDown}
            >
              {effectiveSections.map((section) => {
                // Find all questions belonging to this section with their global original index
                const sectionQuestionsWithIdx = questions
                  .map((q, idx) => ({ question: q, index: idx }))
                  .filter(
                    (item) =>
                      (item.question.section ||
                        item.question.subject ||
                        "General") === section,
                  );

                if (sectionQuestionsWithIdx.length === 0) return null;

                const sectionRemaining = getSectionTimeRemaining
                  ? getSectionTimeRemaining(section)
                  : null;
                const isSecExpired =
                  sectionRemaining !== null && sectionRemaining <= 0;
                const isActiveSection = currentSection === section;

                return (
                  <div key={section} className="mb-2">
                    {/* Section Header */}
                    <div
                      className={`px-3 py-2 text-xs sm:text-sm font-bold border-b border-sky-300/60 dark:border-sky-800 flex justify-between items-center sticky top-0 z-10 backdrop-blur-sm ${
                        isActiveSection
                          ? "bg-sky-200/90 dark:bg-sky-900/60 text-indigo-950 dark:text-indigo-200"
                          : "bg-sky-100/80 dark:bg-gray-800/80 text-gray-700 dark:text-gray-300"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0 pr-1">
                        <span className="uppercase text-[10px] sm:text-xs tracking-wider opacity-80 bg-sky-200/80 dark:bg-sky-800/60 px-1.5 py-0.5 rounded font-bold shrink-0">
                          Section
                        </span>
                        <span className="font-extrabold truncate">
                          {section}
                        </span>
                        {sectionRemaining !== null && (
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded border shrink-0 ${getSectionTimeColor ? getSectionTimeColor(sectionRemaining) : ""}`}
                          >
                            {isSecExpired
                              ? "Expired"
                              : formatSectionTime
                                ? formatSectionTime(sectionRemaining)
                                : `${sectionRemaining}s`}
                          </span>
                        )}
                      </div>
                      <span className="text-[11px] bg-white/70 dark:bg-gray-700/70 px-1.5 py-0.5 rounded-md font-bold text-sky-900 dark:text-sky-200 shrink-0">
                        {sectionQuestionsWithIdx.length} Qs
                      </span>
                    </div>

                    {/* Question Bubble Grid for this section */}
                    <div className="grid grid-cols-5 gap-2.5 p-3">
                      {sectionQuestionsWithIdx.map(({ index }) => {
                        const status = getQuestionStatus(index);
                        const statusLabel = isSecExpired
                          ? "Expired"
                          : status === "p-correct" ||
                              status === "p-correct-review"
                            ? "Correct Attempt"
                            : status === "p-wrong" ||
                                status === "p-wrong-review"
                              ? "Wrong Attempt"
                              : status === "p-skipped" ||
                                  status === "p-skipped-review"
                                ? "Skipped"
                                : status === "p-answered"
                                  ? "Answered"
                                  : status === "p-not-answered"
                                    ? "Not Answered"
                                    : status === "p-review"
                                      ? "Marked for Review"
                                      : status === "p-ans-review"
                                        ? "Answered and Marked"
                                        : "Not Visited";
                        // Four graded/attempted states must be told apart by
                        // SIGHT alone — these exams apply negative marking, so
                        // "answered but not yet graded" is a different score
                        // outcome from "correct", and "wrong" is a different
                        // outcome from "not answered". Colour is never the only
                        // cue: each state also carries a glyph (WCAG 1.4.1).
                        const isGradedCorrect =
                          status === "p-correct" ||
                          status === "p-correct-review";
                        const isGradedWrong =
                          status === "p-wrong" || status === "p-wrong-review";
                        const isMarked =
                          status === "p-ans-review" || status === "p-review";
                        const isAnsweredOnly = status === "p-answered";
                        const isNotAnswered = status === "p-not-answered";

                        const statusClass = isSecExpired
                          ? "bg-red-50 dark:bg-red-950/20 border-red-200 dark:border-red-900 text-red-300 dark:text-red-700 cursor-not-allowed opacity-50"
                          : isGradedCorrect
                            ? "bg-green-600 border-green-700 text-white"
                            : isGradedWrong
                              ? "bg-red-500 border-red-600 text-white"
                              : isMarked
                                ? "bg-purple-500 border-purple-600 text-white"
                                : isAnsweredOnly
                                  ? "bg-green-50 dark:bg-green-900/40 border-2 border-green-500 text-green-700 dark:text-green-300"
                                  : isNotAnswered
                                    ? "bg-gray-100 dark:bg-gray-700 border-2 border-dashed border-gray-400 dark:border-gray-500 text-gray-600 dark:text-gray-300"
                                    : "bg-white dark:bg-gray-700 border-gray-400 dark:border-gray-500 text-gray-900 dark:text-white hover:border-indigo-500";

                        const stateGlyph = isSecExpired
                          ? null
                          : isGradedCorrect
                            ? "✓"
                            : isGradedWrong
                              ? "✗"
                              : isAnsweredOnly
                                ? "•"
                                : isNotAnswered
                                  ? "○"
                                  : null;
                        const stateGlyphClass =
                          isGradedCorrect || isGradedWrong
                            ? "text-white/90"
                            : isAnsweredOnly
                              ? "text-green-600 dark:text-green-400"
                              : "text-gray-500 dark:text-gray-400";

                        const isMatch = matchesReviewFilter(status);

                        return (
                          <button
                            key={index}
                            ref={(el) => {
                              buttonRefs.current[index] = el;
                            }}
                            tabIndex={index === currentIndex ? 0 : -1}
                            onClick={() => {
                              if (!isSecExpired) {
                                setCurrentIndex(index);
                                goToQuestion(index);
                              }
                            }}
                            disabled={isSecExpired}
                            aria-label={`Question ${index + 1}, ${statusLabel}`}
                            className={`relative w-9 h-9 sm:w-10 sm:h-10 mx-auto rounded-full border flex items-center justify-center text-xs sm:text-sm font-bold transition-all shadow-sm cursor-pointer ${statusClass} ${
                              !isMatch ? "opacity-30 hover:opacity-100" : ""
                            } ${
                              currentQuestion === index
                                ? "ring-2 ring-blue-600 ring-offset-1 border-blue-600 scale-105 z-10"
                                : ""
                            }`}
                            title={
                              isSecExpired
                                ? `Question ${index + 1} (Expired)`
                                : `Question ${index + 1} (${section})`
                            }
                          >
                            {index + 1}
                            {stateGlyph && (
                              <span
                                aria-hidden="true"
                                className={`absolute -bottom-0.5 -left-0.5 text-[9px] leading-none font-black ${stateGlyphClass}`}
                              >
                                {stateGlyph}
                              </span>
                            )}
                            {status === "p-ans-review" && (
                              <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-green-500 border border-white dark:border-gray-800" />
                            )}
                            {(status === "p-correct-review" ||
                              status === "p-wrong-review" ||
                              status === "p-skipped-review") && (
                              <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-purple-500 border border-white dark:border-gray-800" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Submit Button */}
            <div className="h-[60px] px-3 flex items-center w-full border-t border-sky-100 dark:border-gray-700 bg-white dark:bg-gray-800 shrink-0">
              {!reviewMode ? (
                <button
                  onClick={confirmSubmit}
                  disabled={isSubmitting}
                  className="w-full py-2 bg-gradient-to-r from-green-500 to-emerald-600 text-white font-bold rounded hover:shadow-md active:scale-[0.98] transition-all disabled:opacity-50 text-sm cursor-pointer"
                >
                  {isSubmitting ? "Submitting..." : "Submit Test"}
                </button>
              ) : (
                <button
                  onClick={() =>
                    navigate(`/test-result/${seriesId}/${testId}`, {
                      state: { attemptId: location.state?.attemptId },
                    })
                  }
                  className="w-full py-2 bg-gradient-to-r from-sky-500 to-indigo-600 text-white font-bold rounded hover:shadow-md active:scale-[0.98] transition-all text-sm cursor-pointer"
                >
                  Back To Result
                </button>
              )}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

export default memo(QuestionPalette);
