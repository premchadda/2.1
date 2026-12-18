import { useState, useEffect, useMemo } from "react";
import { logger } from "@trstprep/shared-config";
import { useParams } from "react-router-dom";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  getTests,
  getTestSeries,
  apiClient,
} from "../../shared/lib/dataService";
import { testsAPI } from "../../shared/lib/testsAPI";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import { TestCard, AnimatedHero, SEO } from "../../shared/components";
import { Search, ChevronRight } from "lucide-react";
import {
  checkIsLive,
  checkIsQuiz,
  checkIsLiveExpired,
} from "../../shared/utils/testClassification";
import { getTestAccessType } from "../../shared/utils/entitlement";

const VIRTUAL_TAGS = new Set([
  "quizzes",
  "pyps",
  "pyq",
  "previous-year-papers",
  "live-tests",
  "ssc",
]);

function TagPage({ tagProp }) {
  const params = useParams();
  const tag = tagProp || params.tag;
  const { user } = useAuth();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSeries, setSelectedSeries] = useState("all");
  const [selectedType, setSelectedType] = useState("all");
  const [statusFilter, setStatusFilter] = useState("active");
  const [_showFilters, _setShowFilters] = useState(false);

  const [testsData, setTestsData] = useState([]);
  const [seriesData, setSeriesData] = useState([]);
  const [tagConfig, setTagConfig] = useState(null);
  const [loading, setLoading] = useState(true);

  // Fetch data
  useEffect(() => {
    const controller = new AbortController();
    const fetchData = async () => {
      try {
        setLoading(true);
        // Start the focused catalog request, series and config in parallel.
        // Only request the broader legacy catalog when the focused response
        // was empty or unavailable, as custom configurations can rely on it.
        const [candidateTests, series, configRes] = await Promise.all([
          testsAPI
            .getByTag(tag)
            .catch(() => null)
            .then((response) => {
              if (controller.signal.aborted) return [];
              const directTests = response?.data?.data || response?.data;
              return Array.isArray(directTests) && directTests.length > 0
                ? directTests
                : getTests().catch(() => []);
            }),
          getTestSeries().catch(() => []),
          tag && !VIRTUAL_TAGS.has(String(tag).toLowerCase())
            ? apiClient
                .get(`/api/tag-configs/${tag}`, { signal: controller.signal })
                .then((res) => res.data)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        if (controller.signal.aborted) return;

        setTestsData(candidateTests);
        setSeriesData(series);

        if (configRes && configRes.success && configRes.data) {
          const c = configRes.data;
          setTagConfig({
            ...c,
            title: c.title || c.label || c.name,
            label: c.label || c.title || c.name,
            icon: c.icon || (tag === "quizzes" ? "❓" : "📋"),
            description: c.description || "",
            color: c.color || null,
            bgColor: c.bgColor || c.bg_color || null,
            filterKey: c.filterKey || c.filterType || c.filter_type || "",
            filterValue: c.filterValue || c.filter_value || "",
            metadata: c.metadata || {},
          });
        } else {
          // Fallback if tag config is missing or fails to load
          setTagConfig({
            id: tag,
            title:
              tag === "quizzes"
                ? "Daily Quizzes"
                : tag
                    ?.replace("-", " ")
                    .replace(/\b\w/g, (l) => l.toUpperCase()) || "Tests",
            icon: tag === "quizzes" ? "❓" : "📋",
            description:
              tag === "quizzes"
                ? "Quick practice quizzes to sharpen your skills"
                : "Browse all available tests",
            filterKey: tag === "quizzes" ? "category" : "",
            filterValue: tag === "quizzes" ? "Quizzes,Quiz" : "",
          });
        }
      } catch (error) {
        if (error.name === "AbortError" || controller.signal.aborted) return;
        logger.error("Failed to fetch data:", error);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    fetchData();
    return () => controller.abort();
  }, [tag]);

  // Map backend configuration fields to UI
  const config = {
    title:
      tagConfig?.title ||
      tagConfig?.label ||
      (tag === "quizzes" ? "Daily Quizzes" : "Tests"),
    icon: tagConfig?.icon || (tag === "quizzes" ? "❓" : "📋"),
    desc:
      tagConfig?.description ||
      (tag === "quizzes"
        ? "Quick practice quizzes to sharpen your skills"
        : "Browse all available tests"),
  };

  const seriesById = useMemo(() => {
    const index = new Map();
    for (const series of seriesData) {
      const id = String(series._id || series.id);
      // Match the original first entry when the endpoint contains duplicates.
      if (!index.has(id)) index.set(id, series);
    }
    return index;
  }, [seriesData]);

  // ALL useMemo hooks must be called before any conditional returns
  const allTests = useMemo(() => {
    if (loading || !tagConfig) return [];

    return testsData
      .filter((test) => {
        // Special multi-property matching for live-tests tag
        if (tag === "live-tests") {
          return checkIsLive(test);
        }

        // Special multi-property matching for quizzes tag
        if (tag === "quizzes") {
          return checkIsQuiz(test) || test.sourceTable === "quizzes";
        }

        // Dynamic filtering based on config filterKey and filterValue
        const filterKey = tagConfig.filterKey || tagConfig.filterType;
        if (filterKey && tagConfig.filterValue) {
          const testVal =
            test[filterKey] ??
            test[tagConfig.filterKey] ??
            test[tagConfig.filterType];
          const allowedValues = String(tagConfig.filterValue)
            .split(",")
            .map((v) => v.trim())
            .filter(Boolean);
          const compare = (a, b) =>
            String(a).toLowerCase() === String(b).toLowerCase();
          if (Array.isArray(testVal)) {
            return testVal.some((v) =>
              allowedValues.some((av) => compare(v, av)),
            );
          }
          if (testVal !== null && testVal !== undefined) {
            return allowedValues.some((av) => compare(testVal, av));
          }
          return false;
        }

        // Fallback to legacy static filtering if the configuration was not dynamic enough
        if (tag === "pyps") {
          return test.category === "PYPs" || test.tags?.includes("PYP");
        } else if (tag === "practice") {
          return (
            test.subCategory?.includes("Chapter") ||
            test.subCategory?.includes("Sectional")
          );
        } else if (tag === "mock-tests") {
          return (
            test.category === "Mock Tests" && test.subCategory?.includes("Full")
          );
        }

        return true;
      })
      .map((test) => {
        const testSeriesId = test.seriesId ?? test.series_id;
        const series = seriesById.get(String(testSeriesId));
        const isQuizSource = test.sourceTable === "quizzes";
        return {
          ...test,
          id: test.id || test._id,
          _id: test._id || test.id,
          seriesId: testSeriesId,
          seriesSlug:
            test.seriesSlug ||
            test.series_slug ||
            series?.slug ||
            (isQuizSource ? "quizzes" : undefined),
          seriesTitle:
            series?.title ||
            test.seriesTitle ||
            (isQuizSource
              ? test.subject || test.category || "Daily Quiz"
              : undefined),
        };
      });
  }, [testsData, seriesById, tag, tagConfig, loading]);

  // Filter tests - called unconditionally
  const filteredTests = useMemo(() => {
    if (loading) return [];
    return allTests.filter((test) => {
      // By default, hide expired quizzes & live tests unless user explicitly selects 'all' or 'expired'
      const isQuizOrLive = checkIsLive(test) || checkIsQuiz(test);
      if (isQuizOrLive) {
        const isExpired = checkIsLiveExpired(test);
        if (statusFilter === "active" && isExpired) return false;
        if (statusFilter === "expired" && !isExpired) return false;
      }

      if (
        searchQuery &&
        !test.title?.toLowerCase().includes(searchQuery.toLowerCase())
      ) {
        return false;
      }
      if (selectedSeries !== "all") {
        const sId = String(test.seriesId ?? test.series_id ?? "");
        if (sId !== String(selectedSeries)) return false;
      }
      if (selectedType !== "all") {
        const isFree = getTestAccessType(test) === "FREE";
        if (selectedType === "Free" && !isFree) return false;
        if (selectedType === "Pro" && isFree) return false;
      }
      return true;
    });
  }, [
    allTests,
    searchQuery,
    selectedSeries,
    selectedType,
    statusFilter,
    loading,
  ]);

  // Get unique series for filter - called unconditionally
  const seriesOptions = useMemo(() => {
    if (loading) return [];
    const unique = new Set(allTests.map((t) => t.seriesId).filter(Boolean));
    return Array.from(unique)
      .map((id) => seriesById.get(String(id)))
      .filter(Boolean);
  }, [allTests, seriesById, loading]);

  // Get series sorted by order and isPinned for display
  const sortedSeriesOptions = useMemo(() => {
    if (loading) return [];
    return [...seriesOptions].sort((a, b) => {
      // Pinned items always first
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      // Sort by admin order
      return (a.order || 0) - (b.order || 0);
    });
  }, [seriesOptions, loading]);

  const isLiveTag = tag === "live-tests";

  // Loading state - after all hooks
  if (loading || !tagConfig) {
    return (
      <div
        className="min-h-screen bg-gray-50 dark:bg-gray-900"
        role="status"
        aria-busy="true"
        aria-label="Loading tests"
      >
        <span className="sr-only">Loading configuration...</span>
        {/* Breadcrumb */}
        <div className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-2">
            <div
              className="h-3.5 w-12 rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-3 rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-28 rounded skeleton-enhanced"
              aria-hidden="true"
            />
          </div>
        </div>

        {/* Tag Header Banner */}
        <div className="bg-white dark:bg-gray-800/80 border-b border-gray-100 dark:border-gray-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-3">
            <div
              className="h-8 w-56 max-w-full rounded-lg skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-4 w-80 max-w-full rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div className="flex flex-wrap gap-3 pt-1">
              <div
                className="h-7 w-32 rounded-lg skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-7 w-24 rounded-lg skeleton-enhanced"
                aria-hidden="true"
              />
            </div>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
          {/* Compact Search & Filter Tabs */}
          <div className="bg-white dark:bg-gray-800 rounded-lg border border-gray-100 dark:border-gray-700 p-2 mb-4 flex items-center gap-2">
            <div
              className="h-8 flex-1 rounded-md skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-8 w-28 rounded-md skeleton-enhanced shrink-0"
              aria-hidden="true"
            />
            <div
              className="hidden sm:block h-8 w-24 rounded-md skeleton-enhanced shrink-0"
              aria-hidden="true"
            />
            <div
              className="hidden md:block h-4 w-16 rounded skeleton-enhanced shrink-0"
              aria-hidden="true"
            />
          </div>

          {/* Test / Content Cards Skeleton */}
          <div className="flex flex-col gap-4 mx-auto">
            {[1, 2, 3, 4, 5].map((item) => (
              <div
                key={`tag-card-skel-${item}`}
                className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex-1 min-w-0 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      className="h-5 w-16 rounded-full skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-5 w-24 rounded-full skeleton-enhanced"
                      aria-hidden="true"
                    />
                  </div>
                  <div
                    className="h-5 w-3/4 max-w-md rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div className="flex flex-wrap items-center gap-4">
                    <div
                      className="h-3.5 w-20 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-3.5 w-20 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-3.5 w-20 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                  </div>
                </div>
                <div
                  className="h-10 w-full sm:w-32 rounded-xl skeleton-enhanced shrink-0"
                  aria-hidden="true"
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Determine hero pageType
  const getHeroPageType = () => {
    if (tag === "live-tests") return "liveTests";
    if (tag === "pyps") return "pyqPaper";
    if (tag === "practice") return "practice";
    if (tag === "quizzes") return "quizzes";
    return "testSeries";
  };

  return (
    <div className="min-h-screen bg-gray-50 page-transition fade-in">
      <SEO
        title={`${config.title} | Trstprep`}
        description={config.desc}
        canonical={tagProp === "quizzes" ? "/quizzes" : `/tag/${tag}`}
      />
      {/* Breadcrumb Section */}
      <div className="hidden sm:block bg-white border-b border-gray-100 mb-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Breadcrumb
            items={[{ label: "Home", path: "/" }, { label: config.title }]}
          />
        </div>
      </div>

      <AnimatedHero
        pageType={getHeroPageType()}
        title={`${config.icon} ${config.title}`}
        subtitle={config.desc}
        compact={true}
      >
        <div className="flex flex-wrap gap-3 mt-2">
          <div className="flex items-center gap-2 bg-white/20 backdrop-blur-md px-3 py-1.5 rounded-lg text-white text-xs font-bold font-mono tabular-nums">
            <span>
              {filteredTests.length} {tag === "quizzes" ? "Quizzes" : "Tests"}{" "}
              Available
            </span>
          </div>
          {tagConfig?.badgeText ||
          (tagConfig?.label && tagConfig.label !== config.title) ? (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-white/20 text-white backdrop-blur-md"
              style={{
                ...(tagConfig.bgColor?.startsWith("#") ||
                tagConfig.bgColor?.startsWith("rgb")
                  ? { backgroundColor: tagConfig.bgColor }
                  : {}),
                ...(tagConfig.color?.startsWith("#") ||
                tagConfig.color?.startsWith("rgb")
                  ? { color: tagConfig.color }
                  : {}),
              }}
            >
              {tagConfig.badgeText || tagConfig.label}
            </span>
          ) : null}
          {isLiveTag && (
            <div className="flex items-center gap-2 bg-white text-rose-600 px-3 py-1.5 rounded-lg text-xs font-black animate-pulse">
              <span className="w-2 h-2 bg-rose-600 rounded-full"></span>
              SYNCED LIVE
            </div>
          )}
        </div>
      </AnimatedHero>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Compact Search & Filters */}
        <div className="bg-white rounded-lg border border-gray-100 p-2 mb-4">
          <div className="flex flex-row items-center gap-2">
            {/* Search */}
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input
                aria-label={`Search ${config.title.toLowerCase()}`}
                type="text"
                placeholder={`Search ${config.title.toLowerCase()}...`}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-8 py-1.5 text-sm border border-gray-200 rounded-md focus:ring-1 focus:ring-brand-start focus:border-brand-start transition-all"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5"
                >
                  <ChevronRight className="w-3.5 h-3.5 rotate-45" />
                </button>
              )}
            </div>

            {/* Series Filter */}
            <select
              aria-label="Series"
              value={selectedSeries}
              onChange={(e) => setSelectedSeries(e.target.value)}
              className="px-2 py-1.5 text-xs border border-gray-200 rounded-md bg-white focus:ring-1 focus:ring-brand-start flex-shrink-0"
            >
              <option value="all">All Series</option>
              {sortedSeriesOptions.map((s) => (
                <option key={s._id || s.id} value={s._id || s.id}>
                  {s.isPinned ? "📌 " : ""}
                  {s.title}
                </option>
              ))}
            </select>

            {/* Type Filter */}
            <select
              aria-label="Type"
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              className="px-2 py-1.5 text-xs border border-gray-200 rounded-md bg-white focus:ring-1 focus:ring-brand-start flex-shrink-0 hidden sm:block"
            >
              <option value="all">All Types</option>
              <option value="Free">Free</option>
              <option value="Pro">Pro</option>
            </select>

            {/* Status Filter for Quizzes & Live Tests */}
            {(tag === "quizzes" || tag === "live-tests") && (
              <select
                aria-label="Status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 focus:ring-1 focus:ring-brand-start flex-shrink-0"
              >
                <option value="active">Active Only</option>
                <option value="all">All (incl. Past)</option>
                <option value="expired">Past / Expired</option>
              </select>
            )}

            {/* Results Count */}
            <span className="text-xs text-gray-500 flex-shrink-0 hidden md:inline">
              {filteredTests.length} found
            </span>

            {/* Clear Button */}
            {(selectedSeries !== "all" ||
              selectedType !== "all" ||
              statusFilter !== "active" ||
              searchQuery) && (
              <button
                onClick={() => {
                  setSearchQuery("");
                  setSelectedSeries("all");
                  setSelectedType("all");
                  setStatusFilter("active");
                }}
                className="text-xs text-brand-start font-medium hover:underline flex-shrink-0"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Tests List */}
        <div className="flex flex-col gap-4 mx-auto">
          {filteredTests.map((test) => (
            <TestCard
              key={`${test.sourceTable || "test"}-${test.seriesId || "standalone"}-${test._id || test.id}`}
              test={test}
              user={user}
              showSeriesTitle={true}
            />
          ))}
        </div>

        {filteredTests.length === 0 && (
          <div className="text-center py-8 bg-white rounded-2xl border border-dashed border-gray-200">
            <div className="text-2xl sm:text-3xl lg:text-4xl mb-4">📭</div>
            <h3 className="text-lg font-bold text-gray-900">No Tests Found</h3>
            <p className="text-gray-500 mt-2">
              Try adjusting your filters or search
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

export default TagPage;
