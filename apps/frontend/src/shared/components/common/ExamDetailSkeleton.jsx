/**
 * Layout-stable skeleton for the exam detail page (/exam/:examId and
 * /exams/category/:categoryId/exam/:examId).
 *
 * Used in two places:
 *  - App.jsx as the route-aware Suspense fallback (before the lazy page chunk
 *    has loaded)
 *  - ExamInfoNew.jsx while its data requests are in flight
 *
 * Both states must keep the same vertical geometry as the real page. When the
 * generic PageSkeleton was used as the Suspense fallback the hero grew from a
 * ~40px strip to its real ~345px height on chunk load, which moved the whole
 * page and measured CLS 0.64. Keeping one skeleton for both states means the
 * fallback -> page -> content swaps only change what is inside the reserved
 * boxes, never where they are.
 */
export default function ExamDetailSkeleton({ withChrome = false }) {
  return (
    <div
      className="min-h-screen bg-gray-50 dark:bg-gray-900"
      role="status"
      aria-busy="true"
      aria-label="Loading exam details"
    >
      <span className="sr-only">Loading exam details...</span>

      {/* Navbar stand-in: only the Suspense fallback replaces the whole layout.
          When rendered inside the page, Layout already provides the navbar. */}
      {withChrome && (
        <div
          aria-hidden="true"
          className="bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl skeleton-enhanced shrink-0" />
              <div className="h-5 w-28 rounded skeleton-enhanced" />
            </div>
            <div className="hidden md:flex items-center gap-4">
              {[1, 2, 3, 4].map((item) => (
                <div
                  key={item}
                  className="h-4 w-16 rounded skeleton-enhanced"
                />
              ))}
            </div>
            <div className="flex items-center gap-2">
              <div className="h-9 w-24 rounded-xl skeleton-enhanced" />
              <div className="w-9 h-9 rounded-full skeleton-enhanced shrink-0" />
            </div>
          </div>
        </div>
      )}

      {/* Breadcrumb Skeleton */}
      <div
        aria-hidden="true"
        className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700 py-3"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="h-4 w-56 rounded skeleton-enhanced" />
        </div>
      </div>

      {/* Hero Banner Skeleton */}
      <div
        aria-hidden="true"
        className="bg-gradient-to-br from-[#0f0c29] via-[#302b63] to-[#24243e] py-4 md:py-10"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-5">
          <div className="flex items-center gap-2 flex-wrap">
            {[1, 2, 3].map((yr) => (
              <div
                key={yr}
                className="h-7 w-16 rounded-full skeleton-enhanced opacity-35"
              />
            ))}
            <div className="ml-auto h-7 w-28 rounded-full skeleton-enhanced opacity-35" />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-start gap-4">
            <div className="w-12 h-12 md:w-16 md:h-16 rounded-xl md:rounded-2xl skeleton-enhanced opacity-40 shrink-0" />
            <div className="flex-1 space-y-2.5">
              <div className="h-4 w-24 rounded-md skeleton-enhanced opacity-30" />
              <div className="h-8 md:h-10 w-72 max-w-full rounded-xl skeleton-enhanced opacity-40" />
              <div className="h-4 w-96 max-w-full rounded-lg skeleton-enhanced opacity-25" />
            </div>
          </div>

          <div className="grid grid-cols-2 md:flex md:flex-wrap gap-2 md:gap-3">
            {[1, 2, 3, 4].map((chip) => (
              <div
                key={chip}
                className="h-12 md:w-36 rounded-xl skeleton-enhanced opacity-30"
              />
            ))}
          </div>

          <div className="flex flex-wrap gap-2 md:gap-3">
            <div className="h-9 w-36 rounded-xl skeleton-enhanced opacity-40" />
            <div className="h-9 w-24 rounded-xl skeleton-enhanced opacity-30" />
            <div className="h-9 w-24 rounded-xl skeleton-enhanced opacity-30" />
          </div>
        </div>
      </div>

      {/* Tabs & Two-Column Content Skeleton */}
      <div className="max-w-7xl mx-auto px-3 py-4 sm:py-6 pb-10 md:pb-8">
        <div
          aria-hidden="true"
          className="bg-white/95 dark:bg-gray-900/95 border-b border-gray-100 dark:border-gray-700 mb-5 py-2 flex gap-2 overflow-hidden"
        >
          {[1, 2, 3, 4, 5, 6, 7].map((tab) => (
            <div
              key={tab}
              className="h-7 w-24 shrink-0 rounded-md skeleton-enhanced"
            />
          ))}
        </div>

        <div
          aria-hidden="true"
          className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-8"
        >
          <div className="lg:col-span-2 space-y-4 sm:space-y-6">
            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-indigo-100 dark:border-indigo-800/60 p-4 sm:p-6 shadow-sm space-y-4">
              <div className="h-6 w-40 rounded-lg skeleton-enhanced" />
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((cell) => (
                  <div
                    key={cell}
                    className="h-14 rounded-lg skeleton-enhanced"
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-2 pt-3 border-t border-gray-100 dark:border-gray-700">
                <div className="h-9 w-28 rounded-lg skeleton-enhanced" />
                <div className="h-9 w-36 rounded-lg skeleton-enhanced" />
                <div className="h-9 w-32 rounded-lg skeleton-enhanced" />
              </div>
            </div>

            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 sm:p-6 space-y-3">
              <div className="h-6 w-44 rounded skeleton-enhanced" />
              <div className="h-4 w-full rounded skeleton-enhanced" />
              <div className="h-4 w-5/6 rounded skeleton-enhanced" />
              <div className="h-4 w-2/3 rounded skeleton-enhanced" />
            </div>
          </div>

          <div className="space-y-4 sm:space-y-6">
            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-5 space-y-3">
              <div className="h-5 w-32 rounded skeleton-enhanced" />
              {[1, 2, 3].map((item) => (
                <div key={item} className="flex justify-between items-center">
                  <div className="h-3.5 w-24 rounded skeleton-enhanced" />
                  <div className="h-3.5 w-16 rounded skeleton-enhanced" />
                </div>
              ))}
            </div>
            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-5 space-y-3">
              <div className="h-5 w-40 rounded skeleton-enhanced" />
              {[1, 2, 3].map((btn) => (
                <div
                  key={btn}
                  className="h-11 w-full rounded-xl skeleton-enhanced"
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
