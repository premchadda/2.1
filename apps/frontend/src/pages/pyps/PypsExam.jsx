import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { useParams, Link } from "react-router-dom";
import { Search, Users, Sparkles, ChevronRight, RotateCcw } from "lucide-react";
import { useAuth } from "../../shared/providers/AuthContext";
import { getPypCatalogResponse } from "../../shared/lib/pypAPI.js";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import { AnimatedHero } from "../../shared/components";
import SEO from "../../shared/components/SEO";
import ModernPagination from "../../shared/components/ui/ModernPagination";
import YearGroupSection from "./components/YearGroupSection";
import PypTopFilterBar from "./components/PypTopFilterBar";
import PypSubcategoryCollection from "./components/PypSubcategoryCollection";
import WhyAttemptRow from "./components/WhyAttemptRow";
import InsightsPanel from "./components/InsightsPanel";

const PREFERRED_CATEGORY_PATTERN = /year\s*based/i;

function chooseDefaultTier(tiers) {
  return tiers.find((tier) => /tier\s*1/i.test(tier.name)) || tiers[0] || null;
}

function chooseDefaultCategory(categories) {
  const depth1 = categories.filter(
    (c) => (c.depth || 0) === 1 && (c.testCount || 0) > 0,
  );
  if (!depth1.length) {
    return categories.find((c) => (c.depth || 0) === 1) || null;
  }
  return (
    depth1.find((c) => PREFERRED_CATEGORY_PATTERN.test(c.name)) ||
    depth1[0] ||
    null
  );
}

function PypsExam({ examSlug: examSlugOverride } = {}) {
  const { examSlug: examSlugParam } = useParams();
  const examSlug = examSlugOverride || examSlugParam;
  const { user } = useAuth();

  const [data, setData] = useState(null);
  const [insights, setInsights] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [requestError, setRequestError] = useState(false);
  const [loadedPath, setLoadedPath] = useState(null);
  const [requestRun, setRequestRun] = useState(0);

  // Filter states
  const [selectedTier, setSelectedTier] = useState("all");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedSubCat, setSelectedSubCat] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Pagination states
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [totalPages, setTotalPages] = useState(1);

  const firstLoad = useRef(true);
  const defaultApplied = useRef(false);
  const papersTopRef = useRef(null);

  // Debounce search input by 300ms
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Keep the result identity separate from the active filters. An old
  // response cannot label a new filter's rows/count as if they were current.
  const requestPath = useMemo(() => {
    const params = new URLSearchParams();
    if (selectedTier !== "all") params.set("tier", selectedTier);
    if (selectedSubCat !== "all") {
      params.set("testCategoryId", selectedSubCat);
    } else if (selectedCategory !== "all") {
      params.set("testCategoryId", selectedCategory);
    }
    if (debouncedSearch.trim()) params.set("q", debouncedSearch.trim());
    params.set("page", String(page));
    params.set("limit", String(pageSize));
    return `/api/pyps/exams/${encodeURIComponent(examSlug)}?${params.toString()}`;
  }, [
    examSlug,
    selectedTier,
    selectedCategory,
    selectedSubCat,
    debouncedSearch,
    page,
    pageSize,
  ]);

  // Fetch Exam PYPs data
  const fetchData = useCallback(
    async (signal) => {
      const isFirst = firstLoad.current;
      if (isFirst) setLoading(true);
      else setRefreshing(true);
      setRequestError(false);

      try {
        const pypsRes = await getPypCatalogResponse(requestPath, { signal });
        if (signal?.aborted) return;

        const pd = pypsRes.data?.data;
        const pagination = pypsRes.data?.pagination || {};
        if (
          pypsRes.data?.success === false ||
          !Number.isSafeInteger(pd?.total) ||
          pd.total < 0 ||
          !Array.isArray(pd.yearGroups)
        ) {
          throw new Error("Invalid PYP exam response");
        }

        setData(pd);
        setLoadedPath(requestPath);
        setTotalPages(
          Math.max(1, pagination.totalPages ?? Math.ceil(pd.total / pageSize)),
        );

        // Apply intelligent defaults on first successful load
        if (!defaultApplied.current) {
          defaultApplied.current = true;
          const defaultTier = chooseDefaultTier(pd.availableTiers || []);
          if (defaultTier && selectedTier === "all") {
            setSelectedTier(String(defaultTier.id));
          }

          const defaultCat = chooseDefaultCategory(
            pd.availableTestCategories || [],
          );
          if (defaultCat && selectedCategory === "all") {
            setSelectedCategory(String(defaultCat.id));
          }
        }
      } catch (error) {
        if (error.name === "AbortError" || signal?.aborted) return;
        logger.error("PYP exam fetch error:", error);
        setRequestError(true);
      } finally {
        if (!signal?.aborted) {
          if (isFirst) {
            setLoading(false);
            firstLoad.current = false;
          } else {
            setRefreshing(false);
          }
        }
      }
    },
    [requestPath, pageSize, selectedTier, selectedCategory],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchData(controller.signal);
    return () => controller.abort();
  }, [fetchData, requestRun]);

  // Fetch insights once per exam (independent of tier/category/search/page filters)
  useEffect(() => {
    if (!examSlug) return;
    const controller = new AbortController();
    getPypCatalogResponse(
      `/api/pyps/exams/${encodeURIComponent(examSlug)}/insights`,
      {
        signal: controller.signal,
      },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setInsights(res.data?.data || null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setInsights(null);
        }
      });
    return () => controller.abort();
  }, [examSlug]);

  // Hierarchy mapping for Categories & Subcategories
  const { depth1Categories, kids, byId } = useMemo(() => {
    const byIdMap = {};
    const kidsMap = {};

    (data?.availableTestCategories || []).forEach((c) => {
      const id = String(c.id);
      byIdMap[id] = c;
      const pid =
        c.parentId !== null && c.parentId !== undefined
          ? String(c.parentId)
          : "__none__";
      if (!kidsMap[pid]) kidsMap[pid] = [];
      kidsMap[pid].push(c);
    });

    const root = (data?.availableTestCategories || []).find(
      (c) => c.slug === "pyps" || (c.depth || 0) === 0,
    );
    const rootId = root ? String(root.id) : "__none__";

    const sortNodes = (arr) =>
      arr.slice().sort((a, b) => {
        const aYear = parseInt(a.name, 10);
        const bYear = parseInt(b.name, 10);
        if (!isNaN(aYear) && !isNaN(bYear)) return bYear - aYear;
        return (
          (a.displayOrder || 0) - (b.displayOrder || 0) ||
          String(a.name).localeCompare(String(b.name))
        );
      });

    const d1 = sortNodes(
      kidsMap[rootId] ||
        (data?.availableTestCategories || []).filter((c) => c.depth === 1),
    );

    return { depth1Categories: d1, kids: kidsMap, byId: byIdMap };
  }, [data?.availableTestCategories]);

  // Subcategories available under the currently selected Category
  const currentSubcategories = useMemo(() => {
    if (!kids) return [];
    if (!selectedCategory || selectedCategory === "all") {
      return (data?.availableTestCategories || []).filter(
        (c) => (c.depth || 0) === 2,
      );
    }
    return kids[String(selectedCategory)] || [];
  }, [kids, selectedCategory, data?.availableTestCategories]);

  const activeCategory =
    depth1Categories.find((c) => String(c.id) === String(selectedCategory)) ||
    null;

  const activeSubcategory =
    selectedSubCat !== "all" ? byId[String(selectedSubCat)] || null : null;

  const exam = data?.exam;
  const hasCurrentResults =
    loadedPath === requestPath &&
    !requestError &&
    !refreshing &&
    searchInput.trim() === debouncedSearch.trim();
  const yearGroups = hasCurrentResults ? (data?.yearGroups ?? []) : [];
  const availableYears = hasCurrentResults ? (data?.availableYears ?? []) : [];
  const availableTiers = data?.availableTiers || [];
  const totalPapers = hasCurrentResults ? (data?.total ?? null) : null;
  const totalAttemptsFormatted = hasCurrentResults
    ? (data?.totalFormatted ?? "—")
    : "—";

  // Facet names remain usable during a request, but prior-scope counts must
  // not masquerade as counts for the newly selected stage/search.
  const visibleCategories = hasCurrentResults
    ? depth1Categories
    : depth1Categories.map((category) => ({ ...category, testCount: null }));
  const visibleSubcategories = hasCurrentResults
    ? currentSubcategories
    : currentSubcategories.map((category) => ({
        ...category,
        testCount: null,
      }));

  // Filter actions
  const handleSelectTier = (tierId) => {
    setSelectedTier(tierId);
    setPage(1);
  };

  const handleSelectCategory = (catId) => {
    setSelectedCategory(catId);
    setSelectedSubCat("all"); // Reset subcategory when switching category
    setPage(1);
  };

  const handleSelectSubCat = (subId) => {
    setSelectedSubCat(subId);
    setPage(1);
  };

  const handleClearSubCat = () => {
    setSelectedSubCat("all");
    setPage(1);
  };

  const handleClearSearch = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setPage(1);
  };

  const handleClearAll = () => {
    setSelectedTier("all");
    setSelectedCategory("all");
    setSelectedSubCat("all");
    setSearchInput("");
    setDebouncedSearch("");
    setPage(1);
  };

  const handlePageChange = (newPage) => {
    setPage(newPage);
    if (papersTopRef.current) {
      papersTopRef.current.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }
  };

  const handleLimitChange = (newLimit) => {
    setPageSize(newLimit);
    setPage(1);
  };

  if ((loading || refreshing) && !data) {
    return (
      <div
        className="min-h-screen bg-gray-50 dark:bg-gray-900"
        role="status"
        aria-busy="true"
        aria-label="Loading previous year papers"
      >
        <span className="sr-only">Loading Previous Year Papers...</span>

        {/* Breadcrumb Skeleton */}
        <div
          aria-hidden="true"
          className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700 py-3"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="h-4 w-44 rounded skeleton-enhanced" />
          </div>
        </div>

        {/* Hero Skeleton */}
        <div
          aria-hidden="true"
          className="bg-gradient-to-br from-indigo-900 via-indigo-800 to-slate-900 py-8"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-3">
            <div className="h-8 w-72 max-w-full rounded-xl skeleton-enhanced opacity-35" />
            <div className="h-4 w-56 max-w-full rounded skeleton-enhanced opacity-25" />
            <div className="flex flex-wrap gap-2 pt-1">
              {[1, 2, 3].map((pill) => (
                <div
                  key={pill}
                  className="h-7 w-24 rounded-lg skeleton-enhanced opacity-30"
                />
              ))}
            </div>
          </div>
        </div>

        {/* Filter Bar + Two-column Papers Skeleton */}
        <div
          aria-hidden="true"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6"
        >
          {/* Filter bar */}
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200/90 dark:border-gray-700 shadow-sm p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              {[1, 2, 3, 4, 5].map((chip) => (
                <div
                  key={chip}
                  className="h-8 w-24 rounded-xl skeleton-enhanced"
                />
              ))}
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="h-9 w-full sm:max-w-xs rounded-xl skeleton-enhanced" />
              <div className="h-4 w-24 rounded skeleton-enhanced" />
            </div>
          </div>

          {/* Left Year Groups + Right Collection Panel */}
          <div className="flex flex-col lg:flex-row gap-6 items-start">
            <div className="flex-1 min-w-0 w-full space-y-4">
              {[1, 2].map((group) => (
                <div
                  key={group}
                  className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden bg-white dark:bg-gray-800"
                >
                  <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 dark:border-gray-700">
                    <div className="h-4 w-36 rounded skeleton-enhanced" />
                    <div className="h-5 w-5 rounded skeleton-enhanced" />
                  </div>
                  <div className="p-4 space-y-2.5">
                    {[1, 2, 3].map((paper) => (
                      <div
                        key={paper}
                        className="p-3.5 rounded-xl border border-gray-100 dark:border-gray-700 flex items-center justify-between gap-3"
                      >
                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="h-4 w-3/4 max-w-sm rounded skeleton-enhanced" />
                          <div className="flex gap-2">
                            <div className="h-3 w-16 rounded skeleton-enhanced" />
                            <div className="h-3 w-20 rounded skeleton-enhanced" />
                            <div className="h-3 w-14 rounded skeleton-enhanced" />
                          </div>
                        </div>
                        <div className="h-9 w-24 rounded-xl skeleton-enhanced shrink-0" />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden lg:block lg:w-80 flex-shrink-0 w-full">
              <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4 space-y-3">
                <div className="h-5 w-40 rounded skeleton-enhanced" />
                {[1, 2, 3, 4, 5].map((item) => (
                  <div
                    key={item}
                    className="h-10 w-full rounded-xl skeleton-enhanced"
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (requestError && !data) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div
          role="alert"
          className="text-center p-8 bg-white rounded-2xl border border-gray-200 max-w-md mx-4"
        >
          <h1 className="text-lg font-bold">
            Previous year papers could not be loaded
          </h1>
          <button
            type="button"
            onClick={() => setRequestRun((run) => run + 1)}
            className="mt-4 px-5 py-2.5 rounded-xl text-sm font-semibold bg-indigo-600 text-white"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!exam && totalPapers === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <div className="text-center p-8 bg-white rounded-2xl border border-gray-200 shadow-sm max-w-md mx-4">
          <div className="text-3xl sm:text-4xl mb-4">📭</div>
          <h3 className="text-lg font-bold text-gray-900">
            No Previous Year Papers Found
          </h3>
          <p className="text-gray-500 mt-2 text-sm">
            PYPs for this exam may not be available yet.
          </p>
          <Link
            to="/pyps"
            className="inline-flex items-center gap-1.5 mt-4 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-semibold transition-colors shadow-sm"
          >
            Browse All PYPs
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  const examTitle = exam?.title || "Exam";
  const heroTitle = exam?.title
    ? `${exam.icon || "📋"} ${exam.title} Previous Year Papers`
    : "📋 Previous Year Papers";
  const heroSubtitle =
    totalPapers === null
      ? requestError
        ? "Paper count unavailable"
        : "Updating papers…"
      : `${totalPapers} ${totalPapers === 1 ? "paper" : "papers"}${
          availableYears.length > 0
            ? ` · ${availableYears[availableYears.length - 1]}–${availableYears[0]}`
            : ""
        }`;

  return (
    <div className="min-h-screen bg-gray-50 page-transition fade-in">
      {/* Dynamic SEO Meta & Title */}
      <SEO
        title={`${examTitle} Previous Year Papers`}
        description={`Practice authentic previous year question papers for ${examTitle} with detailed solutions, tier-wise breakdown, and real exam test interface.`}
        path={`/pyps/${examSlug}`}
      />

      {/* Breadcrumb */}
      <div className="hidden sm:block bg-white border-b border-gray-100">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Breadcrumb
            items={[
              { label: "Home", path: "/" },
              { label: "PYPs", path: "/pyps" },
              { label: examTitle },
            ]}
          />
        </div>
      </div>

      {/* Hero */}
      <AnimatedHero
        pageType="pyqPaper"
        title={heroTitle}
        subtitle={heroSubtitle}
        compact
      >
        <div className="flex flex-wrap gap-2 mt-2">
          <div className="flex items-center gap-1.5 bg-white/20 backdrop-blur-md px-3 py-1.5 rounded-lg text-white text-xs font-bold">
            {totalPapers === null ? "—" : totalPapers}{" "}
            {totalPapers === 1 ? "Paper" : "Papers"}
          </div>
          {availableYears.length > 0 && (
            <div className="flex items-center gap-1.5 bg-cyan-400/30 backdrop-blur-md px-3 py-1.5 rounded-lg text-white text-xs font-bold">
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              {availableYears[availableYears.length - 1]}–{availableYears[0]}
            </div>
          )}
          <div className="flex items-center gap-1.5 bg-white/20 backdrop-blur-md px-3 py-1.5 rounded-lg text-white text-xs font-bold">
            <Users className="w-3 h-3" />
            {totalAttemptsFormatted} attempts
          </div>
        </div>
      </AnimatedHero>

      {/* Main Container */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* TOP FILTER SECTION (2 Rows: Row 1 = Stage + Category (+ Subcat on Mobile), Row 2 = Search + Active Filters + Paper Count) */}
        <PypTopFilterBar
          tiers={availableTiers}
          selectedTier={selectedTier}
          onSelectTier={handleSelectTier}
          categories={visibleCategories}
          selectedCategory={selectedCategory}
          onSelectCategory={handleSelectCategory}
          subcategories={visibleSubcategories}
          selectedSubCat={selectedSubCat}
          onSelectSubCat={handleSelectSubCat}
          activeCategory={activeCategory}
          activeSubcategory={activeSubcategory}
          onClearSubcategory={handleClearSubCat}
          searchQuery={searchInput}
          onSearchChange={setSearchInput}
          onClearSearch={handleClearSearch}
          onClearAll={handleClearAll}
          totalCount={totalPapers}
          countUnavailable={requestError}
        />

        {/* TWO-SIDE LAYOUT: Left (Papers + Pagination), Right (Subcategory Collection) */}
        <div
          ref={papersTopRef}
          className="flex flex-col lg:flex-row gap-6 items-start"
        >
          {/* LEFT: Papers + Pagination */}
          <main className="flex-1 min-w-0 w-full space-y-4">
            {/* Refreshing indicator */}
            {!hasCurrentResults && !requestError && (
              <div
                className="bg-white dark:bg-gray-800 rounded-xl border border-indigo-100 dark:border-indigo-900/50 p-3 space-y-2"
                role="status"
                aria-busy="true"
                aria-label="Updating papers"
              >
                <span className="sr-only">Updating papers...</span>
                <div
                  aria-hidden="true"
                  className="h-1.5 w-full rounded-full skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-14 w-full rounded-lg skeleton-enhanced"
                />
              </div>
            )}

            {/* Year-Grouped Papers */}
            {requestError ? (
              <div
                role="alert"
                className="p-6 text-center bg-white rounded-xl border border-gray-200"
              >
                <p className="font-bold">
                  Previous year papers could not be loaded
                </p>
                <button
                  type="button"
                  className="mt-3 px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold"
                  onClick={() => setRequestRun((run) => run + 1)}
                >
                  Retry
                </button>
              </div>
            ) : !hasCurrentResults ? null : yearGroups.length > 0 ? (
              <div className="space-y-4">
                {yearGroups.map((group, idx) => {
                  const totalCount =
                    group.total ?? group.count ?? group.papers?.length ?? 0;
                  return (
                    <YearGroupSection
                      key={`${requestPath}-${group.year}-${idx}`}
                      group={{ ...group, total: totalCount, count: totalCount }}
                      user={user}
                      examSlug={examSlug}
                      initiallyExpanded={true}
                      pageSize={100}
                    />
                  );
                })}

                {/* Modern Pagination Component */}
                <ModernPagination
                  page={page}
                  totalPages={totalPages}
                  total={totalPapers}
                  limit={pageSize}
                  onPageChange={handlePageChange}
                  onLimitChange={handleLimitChange}
                  pageSizeOptions={[10, 15, 25, 50]}
                  itemName="papers"
                />
              </div>
            ) : (
              /* No Results State */
              <div className="text-center py-12 bg-white rounded-2xl border border-dashed border-gray-200 shadow-sm p-6 space-y-3">
                <div className="text-3xl sm:text-4xl">🔍</div>
                <h3 className="text-base font-bold text-gray-900">
                  No Papers Found
                </h3>
                <p className="text-gray-500 text-xs sm:text-sm max-w-md mx-auto">
                  We couldn't find any papers matching your current filters. Try
                  adjusting your stage, category, or search term.
                </p>
                {debouncedSearch.trim() && (
                  <p className="text-gray-400 dark:text-gray-500 text-xs max-w-md mx-auto inline-flex items-center gap-1.5">
                    <Search
                      className="w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    No matches for &ldquo;{debouncedSearch.trim()}&rdquo;
                  </p>
                )}
                <div>
                  <button
                    type="button"
                    onClick={handleClearAll}
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-semibold transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset All Filters
                  </button>
                </div>
              </div>
            )}
          </main>

          {/* RIGHT: Subcategory Collection Panel (Desktop only; on mobile accessible via top dropdown) */}
          <div className="hidden lg:block lg:w-80 flex-shrink-0 w-full">
            {hasCurrentResults && (
              <PypSubcategoryCollection
                subcategories={currentSubcategories}
                selectedSubCat={selectedSubCat}
                onSelectSubCat={handleSelectSubCat}
                activeCategory={activeCategory}
                totalCategoryPapers={activeCategory?.testCount ?? totalPapers}
              />
            )}
          </div>
        </div>

        {/* Why Attempt Section */}
        <WhyAttemptRow />

        {/* Insights Section */}
        <InsightsPanel insights={insights} />
      </div>
    </div>
  );
}

export default PypsExam;
