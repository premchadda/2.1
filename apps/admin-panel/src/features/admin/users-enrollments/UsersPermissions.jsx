import { lazy, Suspense } from "react";
import { useSearchParams, useLocation } from "react-router-dom";
import ErrorBoundary from "../../../shared/components/common/ErrorBoundary";

const UsersManager = lazy(() => import("./UsersManager"));
const RolePermissionsManager = lazy(() => import("./RolePermissionsManager"));

const VALID_TABS = ["users", "roles"];

export default function UsersPermissions() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const defaultTab = location.pathname.includes("roles-permissions")
    ? "roles"
    : "users";
  const rawTab = searchParams.get("tab") || defaultTab;
  // Validate tab param — fall back to the route default for unknown values.
  const activeTab = VALID_TABS.includes(rawTab) ? rawTab : defaultTab;

  const setActiveTab = (tabId) => {
    // Preserve sibling query params (e.g. ?search=, ?page=) when switching.
    const next = new URLSearchParams(searchParams);
    next.set("tab", tabId);
    setSearchParams(next);
  };

  const retryKey = `${activeTab}`;
  return (
    <div className="space-y-0">
      <ErrorBoundary key={retryKey}>
        <Suspense
          fallback={
            <div
              role="status"
              aria-busy="true"
              aria-label={
                activeTab === "roles"
                  ? "Loading roles and permissions"
                  : "Loading users and permissions"
              }
              className="p-3 sm:p-4 max-w-7xl mx-auto space-y-3.5"
            >
              {/* Top bar skeleton */}
              <div className="flex items-center justify-between gap-2.5 flex-wrap">
                <div className="inline-flex items-center gap-1 p-1 bg-white dark:bg-gray-800/90 rounded-2xl shadow-xs border border-gray-100 dark:border-gray-700/80">
                  <div
                    aria-hidden="true"
                    className="skeleton-enhanced h-8 w-20 rounded-xl"
                  />
                  <div
                    aria-hidden="true"
                    className="skeleton-enhanced h-8 w-36 rounded-xl"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <div
                    aria-hidden="true"
                    className="skeleton-enhanced h-8 w-20 rounded-xl"
                  />
                  <div
                    aria-hidden="true"
                    className="skeleton-enhanced h-8 w-24 rounded-xl"
                  />
                </div>
              </div>

              {activeTab === "roles" ? (
                <>
                  <div className="inline-flex items-center gap-1 p-1 bg-gray-100 dark:bg-gray-800 rounded-xl">
                    <div
                      aria-hidden="true"
                      className="skeleton-enhanced h-7 w-24 rounded-lg"
                    />
                    <div
                      aria-hidden="true"
                      className="skeleton-enhanced h-7 w-36 rounded-lg"
                    />
                  </div>
                  <div className="space-y-3">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 p-4 flex items-center justify-between gap-4"
                      >
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced w-10 h-10 rounded-lg shrink-0"
                          />
                          <div className="space-y-2 flex-1 min-w-0">
                            <div
                              aria-hidden="true"
                              className="skeleton-enhanced h-4 w-36 rounded"
                            />
                            <div
                              aria-hidden="true"
                              className="skeleton-enhanced h-3 w-64 max-w-full rounded"
                            />
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {Array.from({ length: 4 }).map((__, bIdx) => (
                                <div
                                  key={bIdx}
                                  aria-hidden="true"
                                  className="skeleton-enhanced h-4 w-16 rounded"
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-7 w-7 rounded"
                          />
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-7 w-7 rounded"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="bg-white dark:bg-gray-900 p-3 rounded-2xl border border-gray-100 dark:border-gray-800 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-3 w-20 rounded"
                          />
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-6 w-6 rounded-lg"
                          />
                        </div>
                        <div
                          aria-hidden="true"
                          className="skeleton-enhanced h-6 w-16 rounded"
                        />
                        <div
                          aria-hidden="true"
                          className="skeleton-enhanced h-2.5 w-24 rounded"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 p-3 flex flex-wrap items-center justify-between gap-2.5">
                    <div
                      aria-hidden="true"
                      className="skeleton-enhanced h-9 w-full sm:w-72 rounded-xl"
                    />
                    <div className="flex items-center gap-2">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-8 w-24 rounded-xl"
                      />
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-8 w-32 rounded-xl"
                      />
                    </div>
                  </div>
                  <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 overflow-hidden">
                    <div className="divide-y divide-gray-100 dark:divide-gray-800/80">
                      {Array.from({ length: 6 }).map((_, idx) => (
                        <div
                          key={idx}
                          className="px-4 py-3 flex items-center justify-between gap-4"
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div
                              aria-hidden="true"
                              className="skeleton-enhanced w-8 h-8 rounded-lg shrink-0"
                            />
                            <div className="space-y-1.5 flex-1">
                              <div
                                aria-hidden="true"
                                className="skeleton-enhanced h-3.5 w-36 rounded"
                              />
                              <div
                                aria-hidden="true"
                                className="skeleton-enhanced h-2.5 w-44 rounded"
                              />
                            </div>
                          </div>
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-5 w-16 rounded-lg hidden sm:block"
                          />
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-5 w-16 rounded-lg hidden md:block"
                          />
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-7 w-20 rounded-lg"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          }
        >
          <div className="animate-page-transit">
            {activeTab === "users" && (
              <UsersManager activeTab={activeTab} setActiveTab={setActiveTab} />
            )}
            {activeTab === "roles" && (
              <RolePermissionsManager
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              />
            )}
          </div>
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}
