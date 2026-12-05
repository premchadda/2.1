/**
 * Tailored skeleton screens for assessments-quizzes managers and modals.
 * Preserves LoadingSpinner export name for backward-compatible imports.
 */

const SKELETON_STAT_CARDS = [0, 1, 2, 3];
const SKELETON_SERIES_CARDS = [0, 1, 2, 3];
const SKELETON_AUDIT_ROWS = [0, 1, 2, 3, 4];

export function QuestionCardListSkeleton({
  count = 4,
  showBulkToolbar = false,
  showSearchBar = false,
  variant = "detail",
  label = "Loading questions...",
  className = "",
}) {
  const isModal = variant === "modal";

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className={`space-y-3 ${className}`}
    >
      <span className="sr-only">{label}</span>

      {showSearchBar && (
        <div
          aria-hidden="true"
          className="bg-white dark:bg-gray-800 border border-gray-200/90 dark:border-gray-700 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <div className="skeleton-enhanced h-9 flex-1 rounded-xl" />
          <div className="flex items-center gap-2 shrink-0">
            <div className="skeleton-enhanced h-9 w-24 rounded-xl" />
            <div className="skeleton-enhanced h-9 w-20 rounded-xl" />
          </div>
        </div>
      )}

      {showBulkToolbar && (
        <div
          aria-hidden="true"
          className="flex items-center justify-between gap-3 px-3 py-2.5 bg-slate-50 dark:bg-gray-800/70 rounded-xl border border-slate-200 dark:border-gray-700"
        >
          <div className="flex items-center gap-2.5">
            <div className="skeleton-enhanced w-4 h-4 rounded" />
            <div className="skeleton-enhanced h-3.5 w-24 rounded" />
          </div>
          <div className="flex items-center gap-2">
            <div className="skeleton-enhanced h-6 w-16 rounded-lg" />
            <div className="skeleton-enhanced h-6 w-16 rounded-lg" />
          </div>
        </div>
      )}

      {Array.from({ length: count }).map((_, idx) => (
        <div
          key={idx}
          aria-hidden="true"
          className={
            isModal
              ? "bg-white dark:bg-gray-800 border border-gray-200/90 dark:border-gray-700 rounded-2xl p-4 shadow-xs space-y-3"
              : "bg-white dark:bg-gray-800 border border-slate-200 dark:border-gray-700 rounded-[14px] p-5 space-y-3.5"
          }
        >
          {/* Card Header: Checkbox / Q Index + Badges + Actions */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {!isModal && (
                <div className="skeleton-enhanced w-4 h-4 rounded" />
              )}
              <div className="skeleton-enhanced w-7 h-7 rounded-lg" />
              <div className="skeleton-enhanced h-5 w-14 rounded-md" />
              <div className="skeleton-enhanced h-5 w-16 rounded-md" />
              <div className="skeleton-enhanced h-5 w-16 rounded-md" />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="skeleton-enhanced w-7 h-7 rounded-lg" />
              <div className="skeleton-enhanced w-7 h-7 rounded-lg" />
              <div className="skeleton-enhanced w-7 h-7 rounded-lg" />
            </div>
          </div>

          {/* Question Stem Lines */}
          <div className="space-y-2">
            <div className="skeleton-enhanced h-4 w-full rounded" />
            <div className="skeleton-enhanced h-4 w-4/5 rounded" />
          </div>

          {/* 2x2 Options Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            {[0, 1, 2, 3].map((optIdx) => (
              <div
                key={optIdx}
                className="skeleton-enhanced h-9 w-full rounded-lg"
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function AssessmentCatalogSkeleton({
  label = "Loading questions catalog...",
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="p-3 space-y-3.5 sm:space-y-4 pb-24 sm:pb-8"
    >
      <span className="sr-only">{label}</span>

      {/* CategoryTabBar Skeleton */}
      <div
        aria-hidden="true"
        className="p-1.5 rounded-2xl border border-gray-200/80 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-xs flex items-center gap-1.5 overflow-hidden"
      >
        {[0, 1, 2, 3, 4].map((tabIdx) => (
          <div
            key={tabIdx}
            className="skeleton-enhanced h-9 flex-1 min-w-[110px] rounded-xl"
          />
        ))}
      </div>

      {/* 4 StatsCards Skeleton */}
      <div
        aria-hidden="true"
        className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5"
      >
        {SKELETON_STAT_CARDS.map((cardIdx) => (
          <div
            key={cardIdx}
            className="bg-white dark:bg-gray-800/90 rounded-2xl border border-gray-200/80 dark:border-gray-700/80 p-2.5 sm:p-3.5 shadow-xs"
          >
            <div className="flex items-center gap-2.5 sm:gap-3">
              <div className="skeleton-enhanced w-9 h-9 rounded-xl shrink-0" />
              <div className="flex-1 space-y-1.5">
                <div className="skeleton-enhanced h-5 w-16 rounded" />
                <div className="skeleton-enhanced h-3 w-24 rounded" />
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* ExamHierarchyFilters Skeleton */}
      <div
        aria-hidden="true"
        className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200/80 dark:border-gray-700 p-3.5 sm:p-4 space-y-3 shadow-xs"
      >
        <div className="flex items-center justify-between">
          <div className="skeleton-enhanced h-4 w-40 rounded" />
          <div className="skeleton-enhanced h-4 w-24 rounded" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="skeleton-enhanced h-10 rounded-xl" />
          <div className="skeleton-enhanced h-10 rounded-xl" />
          <div className="skeleton-enhanced h-10 rounded-xl" />
        </div>
      </div>

      {/* View Mode & Action Toolbar Skeleton */}
      <div
        aria-hidden="true"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-gray-800 p-3.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-xs"
      >
        <div className="flex items-center gap-2">
          <div className="skeleton-enhanced h-8 w-32 rounded-lg" />
          <div className="skeleton-enhanced h-8 w-24 rounded-lg" />
        </div>
        <div className="flex items-center gap-2">
          <div className="skeleton-enhanced h-8 w-28 rounded-lg" />
          <div className="skeleton-enhanced h-8 w-24 rounded-lg" />
        </div>
      </div>

      {/* SeriesDrillGrid Cards Skeleton */}
      <div aria-hidden="true" className="flex flex-col gap-3">
        {SKELETON_SERIES_CARDS.map((cardIdx) => (
          <div
            key={cardIdx}
            className="bg-white dark:bg-gray-800 border border-gray-200/90 dark:border-gray-700/80 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 relative overflow-hidden"
          >
            <div className="flex items-start gap-3.5 sm:gap-4 flex-1 min-w-0">
              <div className="skeleton-enhanced w-11 h-11 rounded-2xl shrink-0" />
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="skeleton-enhanced h-4 w-16 rounded-md" />
                  <div className="skeleton-enhanced h-4 w-20 rounded-md" />
                  <div className="skeleton-enhanced h-4 w-14 rounded-full" />
                </div>
                <div className="skeleton-enhanced h-5 w-3/5 rounded" />
                <div className="skeleton-enhanced h-3.5 w-4/5 rounded" />
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div className="skeleton-enhanced h-7 w-20 rounded-xl" />
              <div className="skeleton-enhanced h-7 w-20 rounded-xl" />
              <div className="skeleton-enhanced h-4 w-16 rounded" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AuditViewSkeleton({
  label = "Analyzing questions for quality assurance...",
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm overflow-hidden"
    >
      <span className="sr-only">{label}</span>

      {/* Audit Header */}
      <div
        aria-hidden="true"
        className="px-5 py-4 border-b border-gray-200 dark:border-gray-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="flex items-start gap-3">
          <div className="skeleton-enhanced w-10 h-10 rounded-xl shrink-0" />
          <div className="space-y-2">
            <div className="skeleton-enhanced h-5 w-56 rounded" />
            <div className="skeleton-enhanced h-3.5 w-80 max-w-full rounded" />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <div className="skeleton-enhanced h-7 w-20 rounded-lg" />
          <div className="skeleton-enhanced h-7 w-24 rounded-lg" />
        </div>
      </div>

      {/* Filter Tabs & Search */}
      <div
        aria-hidden="true"
        className="p-4 border-b border-gray-200 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-800/50 flex flex-col md:flex-row md:items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2 overflow-hidden">
          {[0, 1, 2, 3].map((tabIdx) => (
            <div
              key={tabIdx}
              className="skeleton-enhanced h-8 w-24 rounded-lg shrink-0"
            />
          ))}
        </div>
        <div className="skeleton-enhanced h-9 w-full md:w-64 rounded-lg" />
      </div>

      {/* Audit Rows */}
      <div
        aria-hidden="true"
        className="divide-y divide-gray-100 dark:divide-gray-700/60"
      >
        {SKELETON_AUDIT_ROWS.map((rowIdx) => (
          <div
            key={rowIdx}
            className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="space-y-2 flex-1">
              <div className="flex items-center gap-2">
                <div className="skeleton-enhanced h-5 w-16 rounded-full" />
                <div className="skeleton-enhanced h-5 w-24 rounded-full" />
              </div>
              <div className="skeleton-enhanced h-4 w-4/5 rounded" />
              <div className="skeleton-enhanced h-3 w-2/5 rounded" />
            </div>
            <div className="skeleton-enhanced h-8 w-24 rounded-lg shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}

export const LoadingSpinner = ({
  size: _size = "lg",
  message = "Loading...",
  className = "",
}) => (
  <QuestionCardListSkeleton count={4} label={message} className={className} />
);

export default LoadingSpinner;
