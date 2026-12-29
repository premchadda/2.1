import { useState, useEffect, useMemo, useCallback } from "react";
import { logger } from "@trstprep/shared-config";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import {
  Calendar,
  BookOpen,
  FileText,
  ChevronLeft,
  ChevronRight,
  Search,
  Zap,
  Newspaper,
  Clock,
  User,
  ArrowUpRight,
  Sparkles,
  AlertCircle,
  Tag,
  X,
  RotateCcw,
} from "lucide-react";
import { api, isCancel } from "../../shared/lib/dataService.js";
import LazyImage from "../../shared/components/common/LazyImage";
import MobileCurrentAffairs from "./MobileCurrentAffairs";
import {
  localDateKey as getLocalDateKey,
  parseReaderDate,
  useMobileReader,
} from "./currentAffairsReader";

const CA_CATEGORIES = [
  "all",
  "Politics",
  "Economy",
  "International",
  "Science",
  "Sports",
  "Awards",
  "Obituary",
];

const BLOG_CATEGORIES = [
  { id: "all", label: "All Topics" },
  { id: "exam-updates", label: "Exam Updates" },
  { id: "study-tips", label: "Study Tips" },
  { id: "strategy", label: "Strategy" },
  { id: "news", label: "Tech News" },
];

const VALID_TABS = new Set(["all", "current-affairs", "articles"]);

// Short-lived in-memory cache for blog posts so switching tabs is instant
// without requiring a QueryClientProvider in isolated test renders.
const BLOG_CACHE_TTL_MS = 5 * 60 * 1000;
const blogFeedCache = new Map();

const normalizeArticles = (raw) =>
  (Array.isArray(raw) ? raw : []).map((a) => ({
    ...a,
    _id: a.id || a._id,
    content: a.excerpt || a.summary || a.description || a.content || "",
    readerBody: a.content || a.description || "",
    sourceType: "current-affairs",
  }));

const normalizeBlogs = (raw) =>
  (Array.isArray(raw) ? raw : [])
    .filter((post) => !post.status || post.status === "published")
    .map((post) => ({
      _id: post._id || post.id,
      title: post.title,
      content:
        post.description ||
        post.excerpt ||
        post.content?.substring(0, 200) ||
        "",
      category: post.category?.toLowerCase().replace(/\s+/g, "-") || "strategy",
      categoryLabel: post.category || "Article",
      author:
        post.authorName || post.author_name || post.author || "Trstprep Team",
      date: post.publishedAt || post.createdAt || post.date,
      imageUrl:
        post.featuredImage ||
        post.thumbnail ||
        post.image ||
        post.coverImage ||
        null,
      readTime:
        post.readTime ||
        `${Math.max(1, Math.ceil((post.content?.length || 500) / 1000))} min read`,
      tags: Array.isArray(post.tags) ? post.tags : [],
      sourceType: "articles",
    }));

function formatPublishedDate(dateValue) {
  if (!dateValue) return "Recent";
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return "Recent";
  return parsed.toLocaleDateString("en-IN", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatLongDate(date) {
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function formatShortDate(date) {
  return date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function getCategoryAccent(sourceType, category) {
  if (sourceType === "articles") {
    return "from-rose-500/15 via-orange-500/10 to-amber-500/15 dark:from-rose-500/20 dark:via-orange-500/10 dark:to-amber-500/15";
  }
  const key = String(category || "").toLowerCase();
  if (key === "economy")
    return "from-emerald-500/15 via-teal-500/10 to-cyan-500/15 dark:from-emerald-500/20 dark:via-teal-500/10 dark:to-cyan-500/15";
  if (key === "international")
    return "from-sky-500/15 via-blue-500/10 to-indigo-500/15 dark:from-sky-500/20 dark:via-blue-500/10 dark:to-indigo-500/15";
  if (key === "science")
    return "from-violet-500/15 via-purple-500/10 to-fuchsia-500/15 dark:from-violet-500/20 dark:via-purple-500/10 dark:to-fuchsia-500/15";
  if (key === "sports" || key === "awards")
    return "from-amber-500/15 via-yellow-500/10 to-orange-500/15 dark:from-amber-500/20 dark:via-yellow-500/10 dark:to-orange-500/15";
  return "from-indigo-500/15 via-cyan-500/10 to-sky-500/15 dark:from-indigo-500/20 dark:via-cyan-500/10 dark:to-sky-500/15";
}

function SourceBadge({ sourceType }) {
  if (sourceType === "articles") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/60">
        <FileText className="w-3 h-3" aria-hidden="true" />
        Article
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-cyan-50 dark:bg-cyan-950/50 text-cyan-700 dark:text-cyan-300 border border-cyan-200/70 dark:border-cyan-800/60">
      <Newspaper className="w-3 h-3" aria-hidden="true" />
      Current Affairs
    </span>
  );
}

function CardSkeleton() {
  return (
    <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200/80 dark:border-slate-800 overflow-hidden flex flex-col">
      <div className="h-32 w-full skeleton-enhanced" aria-hidden="true" />
      <div className="p-4 space-y-2.5 flex-1">
        <div className="flex items-center gap-2">
          <div
            className="h-5 w-20 rounded-md skeleton-enhanced"
            aria-hidden="true"
          />
          <div
            className="h-5 w-16 rounded-md skeleton-enhanced"
            aria-hidden="true"
          />
        </div>
        <div
          className="h-4 w-11/12 rounded skeleton-enhanced"
          aria-hidden="true"
        />
        <div
          className="h-4 w-2/3 rounded skeleton-enhanced"
          aria-hidden="true"
        />
        <div className="space-y-1.5 pt-1">
          <div
            className="h-3 w-full rounded skeleton-enhanced"
            aria-hidden="true"
          />
          <div
            className="h-3 w-4/5 rounded skeleton-enhanced"
            aria-hidden="true"
          />
        </div>
        <div className="pt-3 mt-auto border-t border-gray-100 dark:border-slate-800 flex items-center justify-between">
          <div
            className="h-3 w-20 rounded skeleton-enhanced"
            aria-hidden="true"
          />
          <div
            className="h-3 w-16 rounded skeleton-enhanced"
            aria-hidden="true"
          />
        </div>
      </div>
    </div>
  );
}

export default function CurrentAffairs({ defaultTab = "current-affairs" }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const urlTab = searchParams.get("tab");
  const initialTab = VALID_TABS.has(urlTab) ? urlTab : defaultTab;

  const [activeTab, setActiveTab] = useState(initialTab);
  const [searchQuery, setSearchQuery] = useState("");

  // Current Affairs state
  const [articles, setArticles] = useState([]);
  const isMobile = useMobileReader();
  const dateParam = searchParams.get("date");
  const selectedDate = useMemo(() => parseReaderDate(dateParam), [dateParam]);
  const savedView = searchParams.get("saved") === "1";
  const [caLoading, setCaLoading] = useState(true);
  const [resolvedDateKey, setResolvedDateKey] = useState(null);
  const [caCategory, setCaCategory] = useState("all");
  const [caError, setCaError] = useState(null);
  const [showingLatest, setShowingLatest] = useState(false);
  const [caRetryCount, setCaRetryCount] = useState(0);

  // Blog & Articles state
  const [blogs, setBlogs] = useState([]);
  const [blogCategory, setBlogCategory] = useState("all");
  const [blogLoading, setBlogLoading] = useState(false);
  const [blogError, setBlogError] = useState(null);
  const [blogRetryCount, setBlogRetryCount] = useState(0);

  // Keep activeTab in sync when switching between /current-affairs and /blog routes
  useEffect(() => {
    const paramTab = searchParams.get("tab");
    if (VALID_TABS.has(paramTab)) {
      setActiveTab(paramTab);
    } else {
      setActiveTab(defaultTab);
    }
  }, [defaultTab, searchParams]);

  const handleTabChange = useCallback(
    (tabId) => {
      setActiveTab(tabId);
      const next = new URLSearchParams(searchParams);
      next.delete("saved");
      if (tabId === defaultTab) {
        next.delete("tab");
      } else {
        next.set("tab", tabId);
      }
      setSearchParams(next, { replace: true });
    },
    [defaultTab, searchParams, setSearchParams],
  );

  // Fetch Current Affairs when viewing "all" or "current-affairs"
  const needsCurrentAffairs =
    activeTab === "all" || activeTab === "current-affairs";

  useEffect(() => {
    if (!needsCurrentAffairs) return;
    const controller = new AbortController();

    const fetchArticles = async () => {
      setCaLoading(true);
      setCaError(null);
      const dateStr = getLocalDateKey(selectedDate);
      try {
        const response = await api.get(
          `/api/current-affairs?date=${dateStr}&fallback=latest`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (!response.data?.success) {
          throw new Error(response.data?.message || "Failed to load articles");
        }
        const items = normalizeArticles(response.data.data);
        if (typeof response.data.fallbackApplied === "boolean") {
          setArticles(items);
          setShowingLatest(response.data.fallbackApplied && items.length > 0);
          return;
        }
        if (items.length > 0) {
          setArticles(items);
          setShowingLatest(false);
          return;
        }

        // Legacy backend fallback without fallbackApplied flag.
        const latestResponse = await api.get("/api/current-affairs?limit=20", {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!latestResponse.data?.success) {
          throw new Error(
            latestResponse.data?.message || "Failed to load latest articles",
          );
        }
        const latestItems = normalizeArticles(latestResponse.data.data);
        setArticles(latestItems);
        setShowingLatest(latestItems.length > 0);
      } catch (err) {
        if (controller.signal.aborted || isCancel(err)) return;
        logger.error("Failed to fetch current affairs:", err);
        setArticles([]);
        setShowingLatest(false);
        setCaError("Failed to load articles");
      } finally {
        if (!controller.signal.aborted) {
          setCaLoading(false);
          setResolvedDateKey(dateStr);
        }
      }
    };

    fetchArticles();
    return () => controller.abort();
  }, [needsCurrentAffairs, selectedDate, caRetryCount]);

  // Fetch Blog & Articles lazily only when viewing "all" or "articles"
  const needsBlogs = activeTab === "all" || activeTab === "articles";

  useEffect(() => {
    if (!needsBlogs) return;
    const categoryLabel =
      blogCategory === "all"
        ? "all"
        : BLOG_CATEGORIES.find((c) => c.id === blogCategory)?.label ||
          blogCategory;
    const cacheKey = `blogs:${categoryLabel}`;
    const cached = blogFeedCache.get(cacheKey);
    if (
      blogRetryCount === 0 &&
      cached &&
      Date.now() - cached.ts < BLOG_CACHE_TTL_MS
    ) {
      setBlogs(cached.items);
      setBlogError(null);
      setBlogLoading(false);
      return;
    }

    const controller = new AbortController();
    const fetchBlogs = async () => {
      setBlogLoading(true);
      setBlogError(null);
      try {
        const response = await api.get(
          `/api/blogs?category=${encodeURIComponent(categoryLabel)}&limit=50`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (!response.data?.success) {
          throw new Error(response.data?.message || "Failed to load articles");
        }
        const items = normalizeBlogs(response.data.data);
        blogFeedCache.set(cacheKey, { items, ts: Date.now() });
        setBlogs(items);
      } catch (err) {
        if (controller.signal.aborted || isCancel(err)) return;
        logger.error("Blog API error:", err.message || err);
        setBlogs([]);
        setBlogError("Failed to load blog articles");
      } finally {
        if (!controller.signal.aborted) setBlogLoading(false);
      }
    };

    fetchBlogs();
    return () => controller.abort();
  }, [needsBlogs, blogCategory, blogRetryCount]);

  const setDate = (date) => {
    const next = new URLSearchParams(searchParams);
    const key = getLocalDateKey(date);
    if (key > getLocalDateKey(new Date())) return;
    next.set("date", key);
    setSearchParams(next);
  };

  const changeDate = (days) => {
    const nextDate = new Date(selectedDate);
    nextDate.setDate(nextDate.getDate() + days);
    setDate(nextDate);
  };

  const setSavedView = (show) => {
    const next = new URLSearchParams(searchParams);
    if (show) next.set("saved", "1");
    else next.delete("saved");
    setSearchParams(next);
  };

  const isTodaySelected =
    getLocalDateKey(selectedDate) >= getLocalDateKey(new Date());

  const query = searchQuery.trim().toLowerCase();

  const filteredCurrentAffairs = useMemo(() => {
    return articles.filter((a) => {
      const catMatch =
        caCategory === "all" ||
        a.category?.toLowerCase() === caCategory.toLowerCase();
      const searchMatch =
        !query ||
        (a.title || "").toLowerCase().includes(query) ||
        (a.content || "").toLowerCase().includes(query) ||
        (a.category || "").toLowerCase().includes(query);
      return catMatch && searchMatch;
    });
  }, [articles, caCategory, query]);

  const filteredBlogs = useMemo(() => {
    return blogs.filter((b) => {
      if (!query) return true;
      return (
        (b.title || "").toLowerCase().includes(query) ||
        (b.content || "").toLowerCase().includes(query) ||
        (b.categoryLabel || "").toLowerCase().includes(query) ||
        b.tags.some((t) => String(t).toLowerCase().includes(query))
      );
    });
  }, [blogs, query]);

  const combinedItems = useMemo(() => {
    if (activeTab === "current-affairs") return filteredCurrentAffairs;
    if (activeTab === "articles") return filteredBlogs;
    return [...filteredCurrentAffairs, ...filteredBlogs].sort((a, b) => {
      const da = new Date(
        a.date || a.published_at || a.created_at || 0,
      ).getTime();
      const db = new Date(
        b.date || b.published_at || b.created_at || 0,
      ).getTime();
      return (Number.isNaN(db) ? 0 : db) - (Number.isNaN(da) ? 0 : da);
    });
  }, [activeTab, filteredCurrentAffairs, filteredBlogs]);

  const isLoading =
    activeTab === "current-affairs"
      ? caLoading
      : activeTab === "articles"
        ? blogLoading
        : caLoading && blogLoading;

  const isPartialLoading =
    activeTab === "all" &&
    (caLoading || blogLoading) &&
    !(caLoading && blogLoading);

  const hasFatalError =
    activeTab === "current-affairs"
      ? Boolean(caError)
      : activeTab === "articles"
        ? Boolean(blogError)
        : Boolean(caError && blogError);

  const showFeatured =
    !query &&
    ((activeTab === "current-affairs" && caCategory === "all") ||
      (activeTab === "articles" && blogCategory === "all") ||
      activeTab === "all") &&
    combinedItems.length >= 2;

  const featuredItem = showFeatured ? combinedItems[0] : null;
  const gridItems = showFeatured ? combinedItems.slice(1) : combinedItems;

  const handleRetry = () => {
    if (needsCurrentAffairs && caError) {
      setCaLoading(true);
      setCaError(null);
      setCaRetryCount((c) => c + 1);
    }
    if (needsBlogs && blogError) {
      setBlogLoading(true);
      setBlogError(null);
      setBlogRetryCount((c) => c + 1);
    }
  };

  const clearFilters = () => {
    setSearchQuery("");
    setCaCategory("all");
    setBlogCategory("all");
  };

  const hasActiveFilters =
    Boolean(query) || caCategory !== "all" || blogCategory !== "all";

  const getItemHref = (item) =>
    item.sourceType === "articles"
      ? `/blog/${item._id}`
      : `/current-affairs/${item.id || item._id}?date=${getLocalDateKey(selectedDate)}`;

  const pageTitle =
    activeTab === "articles"
      ? "Articles & Prep Guides | Current Affairs & Blog | Trstprep"
      : "Daily Current Affairs & Articles | Trstprep";

  const tabs = [
    {
      id: "all",
      label: "All Feed",
      Icon: Sparkles,
      count: filteredCurrentAffairs.length + filteredBlogs.length || null,
    },
    {
      id: "current-affairs",
      label: "Current Affairs",
      Icon: Newspaper,
      count: filteredCurrentAffairs.length || null,
    },
    {
      id: "articles",
      label: "Blog & Articles",
      Icon: FileText,
      count: filteredBlogs.length || null,
    },
  ];

  if ((isMobile || savedView) && activeTab === "current-affairs") {
    return (
      <>
        <Helmet>
          <title>{pageTitle}</title>
          <meta
            name="description"
            content="Daily news briefings and current affairs for competitive exams on Trstprep."
          />
        </Helmet>
        <MobileCurrentAffairs
          articles={filteredCurrentAffairs}
          selectedDate={selectedDate}
          isTodaySelected={isTodaySelected}
          showingLatest={showingLatest}
          changeDate={changeDate}
          goToday={() => setDate(new Date())}
          loading={
            caLoading || resolvedDateKey !== getLocalDateKey(selectedDate)
          }
          error={caError}
          retry={handleRetry}
          savedView={savedView}
          setSavedView={setSavedView}
          category={caCategory}
          categories={CA_CATEGORIES}
          setCategory={setCaCategory}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          handleTabChange={handleTabChange}
          clearFilters={clearFilters}
          hasActiveFilters={hasActiveFilters}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950">
      <Helmet>
        <title>{pageTitle}</title>
        <meta
          name="description"
          content="Daily current affairs, exam preparation strategies, official updates, and expert articles in one unified hub on Trstprep."
        />
        <meta property="og:title" content={pageTitle} />
        <meta
          property="og:description"
          content="Daily current affairs and exam preparation articles for SSC, Railway, and competitive exams."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>

      {/* Compact Editorial Header */}
      <section className="bg-white dark:bg-slate-900 border-b border-gray-200/80 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 py-4 sm:py-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-800/60 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 mb-2">
                <BookOpen className="w-3 h-3" aria-hidden="true" />
                Knowledge &amp; Briefings Hub
              </div>
              <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white">
                Current Affairs &amp; Articles
              </h1>
              <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 mt-1 max-w-2xl">
                Daily news briefings, exam updates, study tips, and strategy
                guides built for competitive exam prep.
              </p>
            </div>

            {/* Compact Speed Quiz CTA */}
            <Link
              to="/quizzes"
              className="group inline-flex items-center gap-3 px-3.5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white shadow-sm hover:shadow-md transition-all motion-reduce:transition-none shrink-0 self-start md:self-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-900"
            >
              <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
                <Zap className="w-4 h-4 text-amber-300" aria-hidden="true" />
              </div>
              <div className="leading-tight">
                <div className="text-xs font-bold">Browse Quizzes</div>
                <div className="text-[11px] text-indigo-100">
                  Test retention
                </div>
              </div>
              <ChevronRight
                className="w-4 h-4 text-indigo-100 group-hover:translate-x-0.5 transition-transform motion-reduce:transition-none"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>
      </section>

      <div className="max-w-7xl mx-auto px-4 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* Unified Control Bar: Tabs + Search + Date Stepper */}
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200/80 dark:border-slate-800 p-3 shadow-sm space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            {/* Segmented Tabs */}
            <div
              role="tablist"
              aria-label="Content type"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-gray-100 dark:bg-slate-800/80 overflow-x-auto scrollbar-hide shrink-0"
            >
              {tabs.map(({ id, label, Icon, count }) => {
                const isActive = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => handleTabChange(id)}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-all motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm"
                        : "text-gray-600 dark:text-slate-400 hover:text-gray-900 dark:hover:text-white"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                    {count !== null && isActive && (
                      <span className="ml-0.5 px-1.5 py-0.2 rounded bg-indigo-50 dark:bg-indigo-950/70 text-[10px] font-mono tabular-nums text-indigo-600 dark:text-indigo-300">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Search Input */}
            <div className="relative flex-1 min-w-0">
              <Search
                className="w-4 h-4 text-gray-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search current affairs and articles"
                placeholder={
                  activeTab === "articles"
                    ? "Search strategies, exam updates, tags..."
                    : activeTab === "current-affairs"
                      ? "Search daily news, topics, keywords..."
                      : "Search news briefings, strategies, topics..."
                }
                className="w-full min-h-[38px] pl-9 pr-9 py-1.5 rounded-lg bg-gray-50 dark:bg-slate-800/60 border border-gray-200 dark:border-slate-700 text-xs sm:text-sm text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="Clear search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-gray-400 dark:text-slate-500 hover:text-gray-700 dark:hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Compact Date Navigation (shown on Current Affairs & All tabs) */}
            {needsCurrentAffairs && (
              <div className="flex items-center justify-between lg:justify-end gap-1 rounded-lg bg-gray-50 dark:bg-slate-800/60 border border-gray-200 dark:border-slate-700 px-1 py-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => changeDate(-1)}
                  aria-label="Previous day"
                  className="min-w-8 min-h-8 flex items-center justify-center rounded-md text-gray-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <div className="flex items-center gap-1.5 px-1.5 min-w-0">
                  <Calendar
                    className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="text-xs font-semibold font-mono tabular-nums text-gray-900 dark:text-white whitespace-nowrap">
                    {formatShortDate(selectedDate)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => changeDate(1)}
                  aria-label="Next day"
                  disabled={isTodaySelected}
                  className="min-w-8 min-h-8 flex items-center justify-center rounded-md text-gray-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {/* Secondary Filter Pills Row */}
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-gray-100 dark:border-slate-800">
            {needsCurrentAffairs && (
              <div
                role="group"
                aria-label="Filter current affairs by category"
                className="flex flex-wrap items-center gap-1.5"
              >
                {activeTab === "all" && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-slate-500 mr-0.5">
                    News:
                  </span>
                )}
                {CA_CATEGORIES.map((cat) => (
                  <button
                    key={`ca-${cat}`}
                    type="button"
                    aria-pressed={caCategory === cat}
                    onClick={() => setCaCategory(cat)}
                    className={`min-h-[30px] px-2.5 py-1 rounded-full text-xs font-medium capitalize transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      caCategory === cat
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "bg-gray-50 dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 border border-gray-200/80 dark:border-slate-700"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}

            {activeTab === "all" && (
              <span
                className="hidden sm:inline-block h-4 w-px bg-gray-200 dark:bg-slate-700 mx-1"
                aria-hidden="true"
              />
            )}

            {needsBlogs && (
              <div
                role="group"
                aria-label="Filter blog articles by category"
                className="flex flex-wrap items-center gap-1.5"
              >
                {activeTab === "all" && (
                  <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-slate-500 mr-0.5">
                    Guides:
                  </span>
                )}
                {BLOG_CATEGORIES.map((cat) => (
                  <button
                    key={`blog-${cat.id}`}
                    type="button"
                    aria-pressed={blogCategory === cat.id}
                    onClick={() => setBlogCategory(cat.id)}
                    className={`min-h-[30px] px-2.5 py-1 rounded-full text-xs font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      blogCategory === cat.id
                        ? "bg-rose-600 text-white shadow-sm"
                        : "bg-gray-50 dark:bg-slate-800 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-700 border border-gray-200/80 dark:border-slate-700"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            )}

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-gray-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 px-2 py-1 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Fallback / Partial Error Notices */}
        {needsCurrentAffairs && showingLatest && !caLoading && !caError && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border border-indigo-200/70 dark:border-indigo-800/60 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-2 text-xs sm:text-sm text-indigo-800 dark:text-indigo-200"
          >
            <Calendar className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              No current affairs were published for{" "}
              {formatLongDate(selectedDate)}. Showing the latest available
              articles instead.
            </span>
          </div>
        )}

        {activeTab === "all" && (caError || blogError) && !hasFatalError && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-200"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
              {caError
                ? "Current affairs couldn't load — showing blog articles."
                : "Blog articles couldn't load — showing current affairs."}
            </span>
            <button
              type="button"
              onClick={handleRetry}
              className="font-semibold underline hover:no-underline shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* Main Content */}
        {hasFatalError && !isLoading ? (
          <div className="text-center py-8 px-4 bg-white dark:bg-slate-900 border border-red-200/70 dark:border-red-900/40 rounded-xl">
            <AlertCircle
              className="w-10 h-10 text-red-500 dark:text-red-400 mx-auto mb-2.5"
              aria-hidden="true"
            />
            <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white mb-1">
              Something went wrong
            </h2>
            <p className="text-gray-600 dark:text-slate-400 mb-4 text-xs sm:text-sm">
              {activeTab === "articles"
                ? blogError
                : caError || "Failed to load articles"}
            </p>
            <button
              type="button"
              onClick={handleRetry}
              className="min-h-[38px] px-5 py-2 bg-indigo-600 text-white text-xs sm:text-sm font-semibold rounded-lg hover:bg-indigo-700 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              Retry
            </button>
          </div>
        ) : isLoading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading current affairs and articles"
            className="space-y-4"
          >
            <span className="sr-only">Loading content...</span>
            <div className="bg-white dark:bg-slate-900 rounded-xl border border-gray-200/80 dark:border-slate-800 overflow-hidden grid grid-cols-1 lg:grid-cols-12">
              <div
                className="lg:col-span-5 h-48 lg:h-60 skeleton-enhanced"
                aria-hidden="true"
              />
              <div className="lg:col-span-7 p-5 flex flex-col justify-center space-y-3">
                <div
                  className="h-5 w-32 rounded-md skeleton-enhanced"
                  aria-hidden="true"
                />
                <div
                  className="h-6 w-4/5 rounded skeleton-enhanced"
                  aria-hidden="true"
                />
                <div
                  className="h-4 w-full rounded skeleton-enhanced"
                  aria-hidden="true"
                />
                <div
                  className="h-4 w-2/3 rounded skeleton-enhanced"
                  aria-hidden="true"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[1, 2, 3, 4, 5, 6].map((idx) => (
                <CardSkeleton key={`hub-skel-${idx}`} />
              ))}
            </div>
          </div>
        ) : combinedItems.length === 0 ? (
          <div className="text-center py-8 px-4 bg-white dark:bg-slate-900 border border-dashed border-gray-300 dark:border-slate-700 rounded-xl">
            <FileText
              className="w-10 h-10 text-gray-300 dark:text-slate-600 mx-auto mb-2.5"
              aria-hidden="true"
            />
            <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white mb-1">
              No Articles Found
            </h2>
            <p className="text-gray-600 dark:text-slate-400 text-xs sm:text-sm max-w-md mx-auto">
              {hasActiveFilters
                ? "Try clearing your search or switching category filters."
                : activeTab === "articles"
                  ? "No blog articles have been published yet."
                  : "No current affairs have been published yet."}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="mt-4 min-h-[38px] px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4 sm:space-y-5">
            {/* Featured Lead Story */}
            {featuredItem && (
              <Link
                to={getItemHref(featuredItem)}
                className="group grid grid-cols-1 lg:grid-cols-12 rounded-xl overflow-hidden bg-white dark:bg-slate-900 border border-gray-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700/70 shadow-sm hover:shadow-md transition-all motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <div
                  className={`lg:col-span-5 relative h-48 sm:h-56 lg:h-auto lg:min-h-[220px] overflow-hidden bg-gradient-to-br ${getCategoryAccent(
                    featuredItem.sourceType,
                    featuredItem.category,
                  )}`}
                >
                  {featuredItem.imageUrl ? (
                    <LazyImage
                      src={featuredItem.imageUrl}
                      alt={featuredItem.title}
                      width={800}
                      height={450}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-start justify-end p-5">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-indigo-700 dark:text-indigo-300 mb-1">
                        {featuredItem.categoryLabel ||
                          featuredItem.category ||
                          "Briefing"}
                      </span>
                      <div className="w-12 h-1 rounded-full bg-indigo-500/60" />
                    </div>
                  )}
                  <div className="absolute top-3 left-3 flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/95 dark:bg-slate-900/90 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 shadow-sm">
                      <Sparkles className="w-3 h-3" aria-hidden="true" />
                      Featured
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-7 p-4 sm:p-6 flex flex-col justify-center">
                  <div className="flex flex-wrap items-center gap-2 mb-2.5">
                    <SourceBadge sourceType={featuredItem.sourceType} />
                    {(featuredItem.categoryLabel || featuredItem.category) && (
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-300 capitalize">
                        {featuredItem.categoryLabel || featuredItem.category}
                      </span>
                    )}
                    <span className="text-[11px] font-mono tabular-nums text-gray-500 dark:text-slate-400 inline-flex items-center gap-1 ml-auto">
                      <Calendar className="w-3 h-3" aria-hidden="true" />
                      {formatPublishedDate(
                        featuredItem.date ||
                          featuredItem.published_at ||
                          featuredItem.created_at,
                      )}
                    </span>
                  </div>

                  <h2 className="text-lg sm:text-xl lg:text-2xl font-bold text-gray-900 dark:text-white leading-snug mb-2 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors motion-reduce:transition-none">
                    {featuredItem.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 line-clamp-3 leading-relaxed mb-4">
                    {featuredItem.content}
                  </p>

                  <div className="flex items-center justify-between gap-3 pt-3 border-t border-gray-100 dark:border-slate-800 mt-auto">
                    <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-slate-400 min-w-0">
                      {featuredItem.author && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <User
                            className="w-3.5 h-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          {featuredItem.author}
                        </span>
                      )}
                      {featuredItem.readTime && (
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums shrink-0">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          {featuredItem.readTime}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-indigo-600 dark:text-indigo-400 shrink-0 group-hover:gap-1.5 transition-all motion-reduce:transition-none">
                      Read More
                      <ArrowUpRight
                        className="w-3.5 h-3.5"
                        aria-hidden="true"
                      />
                    </span>
                  </div>
                </div>
              </Link>
            )}

            {/* Unified Cards Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {gridItems.map((item, idx) => {
                const isBlog = item.sourceType === "articles";
                const href = getItemHref(item);
                const categoryText = item.categoryLabel || item.category;

                return (
                  <article
                    key={`${item.sourceType}-${item._id || idx}`}
                    style={{ "--card-index": idx }}
                    className="group bg-white dark:bg-slate-900 rounded-xl border border-gray-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700/70 shadow-sm hover:shadow-md overflow-hidden flex flex-col transition-all motion-reduce:transition-none card-enter"
                  >
                    {/* Visual Header Strip */}
                    {item.imageUrl ? (
                      <div className="aspect-[16/9] w-full overflow-hidden bg-gray-100 dark:bg-slate-800 relative">
                        <LazyImage
                          src={item.imageUrl}
                          alt={item.title}
                          width={600}
                          height={338}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                        />
                        <div className="absolute top-2.5 left-2.5">
                          <SourceBadge sourceType={item.sourceType} />
                        </div>
                      </div>
                    ) : (
                      <div
                        className={`px-4 pt-3.5 pb-2.5 bg-gradient-to-r ${getCategoryAccent(
                          item.sourceType,
                          item.category,
                        )} flex items-center justify-between gap-2 border-b border-gray-100/70 dark:border-slate-800/70`}
                      >
                        <SourceBadge sourceType={item.sourceType} />
                        {categoryText && (
                          <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-900/70 text-[10px] font-semibold text-gray-700 dark:text-slate-200 capitalize truncate">
                            {categoryText}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Card Body */}
                    <div className="p-4 flex flex-col flex-1">
                      {item.imageUrl && (
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-300 capitalize">
                            {categoryText || (isBlog ? "Article" : "Briefing")}
                          </span>
                          {item.readTime && (
                            <span className="text-[10px] font-mono tabular-nums text-gray-500 dark:text-slate-400">
                              {item.readTime}
                            </span>
                          )}
                        </div>
                      )}

                      <h3 className="font-bold text-sm sm:text-base text-gray-900 dark:text-white leading-snug mb-1.5 line-clamp-2 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors motion-reduce:transition-none">
                        <Link
                          to={href}
                          className="focus-visible:outline-none focus-visible:underline"
                        >
                          {item.title}
                        </Link>
                      </h3>

                      <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 line-clamp-2 leading-relaxed mb-3 flex-1">
                        {item.content}
                      </p>

                      {isBlog && item.tags?.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1 mb-2.5">
                          <Tag
                            className="w-3 h-3 text-gray-400 dark:text-slate-500 shrink-0"
                            aria-hidden="true"
                          />
                          {item.tags.slice(0, 2).map((tag, i) => (
                            <span
                              key={i}
                              className="text-[10px] font-medium text-indigo-600 dark:text-indigo-400"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Footer Meta */}
                      <div className="pt-2.5 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between gap-2 mt-auto">
                        <span className="text-[11px] font-mono tabular-nums text-gray-500 dark:text-slate-400 truncate">
                          {isBlog && item.author
                            ? item.author
                            : formatPublishedDate(
                                item.date ||
                                  item.published_at ||
                                  item.created_at,
                              )}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate(href)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 px-1.5 py-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 shrink-0"
                        >
                          Read More
                          <ChevronRight
                            className="w-3.5 h-3.5"
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}

              {isPartialLoading &&
                [1, 2, 3].map((idx) => (
                  <CardSkeleton key={`partial-skel-${idx}`} />
                ))}
            </div>
          </div>
        )}

        {/* Compact Monthly Compilation Strip (Current Affairs & All tabs) */}
        {needsCurrentAffairs && (
          <div className="bg-gradient-to-r from-indigo-600 to-indigo-700 dark:from-indigo-900 dark:to-slate-900 border border-indigo-500/30 dark:border-indigo-800/50 rounded-xl px-4 py-3.5 sm:px-5 sm:py-4 text-white">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-white">
                  Monthly Compilation PDF
                </h2>
                <p className="text-xs text-indigo-100">
                  Download the complete monthly current affairs digest for
                  offline revision.
                </p>
              </div>
              <span
                className="text-xs font-medium text-indigo-100 bg-white/10 border border-white/15 px-3 py-1.5 rounded-lg self-start sm:self-auto"
                aria-live="polite"
              >
                Monthly PDF compilation is not available yet.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
