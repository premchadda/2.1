import { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { Link, useNavigate } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import {
  Calendar,
  BookOpen,
  FileText,
  ChevronLeft,
  ChevronRight,
  Search,
  Zap,
} from "lucide-react";
import { api, isCancel } from "../../shared/lib/dataService.js";

const normalizeArticles = (raw) =>
  (Array.isArray(raw) ? raw : []).map((a) => ({
    ...a,
    _id: a.id || a._id,
    content: a.excerpt || a.summary || a.description || a.content || "",
  }));

export default function CurrentAffairs() {
  const [articles, setArticles] = useState([]);
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState("all");
  const [error, setError] = useState(null);
  const [showingLatest, setShowingLatest] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    const controller = new AbortController();
    fetchArticles(controller.signal);
    return () => controller.abort();
  }, [selectedDate, retryCount]);

  const fetchArticles = async (signal) => {
    setLoading(true);
    setError(null);
    try {
      const month = String(selectedDate.getMonth() + 1).padStart(2, "0");
      const day = String(selectedDate.getDate()).padStart(2, "0");
      const dateStr = `${selectedDate.getFullYear()}-${month}-${day}`;
      const response = await api.get(
        `/api/current-affairs?date=${dateStr}&fallback=latest`,
        {
          signal,
        },
      );
      if (signal?.aborted) return;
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

      // Older backend deployments do not support fallbackApplied. Keep the
      // existing latest-feed request for those servers only.
      const latestResponse = await api.get("/api/current-affairs?limit=20", {
        signal,
      });
      if (signal?.aborted) return;
      if (!latestResponse.data?.success) {
        throw new Error(
          latestResponse.data?.message || "Failed to load latest articles",
        );
      }
      const latestItems = normalizeArticles(latestResponse.data.data);
      setArticles(latestItems);
      setShowingLatest(latestItems.length > 0);
    } catch (error) {
      if (signal?.aborted || isCancel(error)) return;
      logger.error("Failed to fetch current affairs:", error);
      setArticles([]);
      setShowingLatest(false);
      setError("Failed to load articles");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  const categories = [
    "all",
    "Politics",
    "Economy",
    "International",
    "Science",
    "Sports",
    "Awards",
    "Obituary",
  ];

  const changeDate = (days) => {
    const newDate = new Date(selectedDate);
    newDate.setDate(newDate.getDate() + days);
    setSelectedDate(newDate);
  };

  const formatDate = (date) => {
    return date.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  };

  const formatShortDate = (date) => {
    return date.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const getLocalDateKey = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const isTodaySelected =
    getLocalDateKey(selectedDate) >= getLocalDateKey(new Date());

  const filteredArticles =
    category === "all"
      ? articles
      : articles.filter(
          (a) => a.category?.toLowerCase() === category.toLowerCase(),
        );

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-950 py-6 sm:py-8">
      <Helmet>
        <title>Daily Current Affairs | Trstprep</title>
        <meta
          name="description"
          content="Stay updated with daily current affairs for competitive exam preparation on Trstprep."
        />
        <meta property="og:title" content="Daily Current Affairs | Trstprep" />
        <meta
          property="og:description"
          content="Stay updated with daily current affairs for competitive exam preparation."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>
      <div className="max-w-6xl mx-auto px-4">
        {/* Header */}
        <div className="text-center mb-6 sm:mb-8">
          <div className="flex items-center justify-center gap-3 mb-3">
            <BookOpen
              className="w-8 h-8 sm:w-10 sm:h-10 text-indigo-600 dark:text-indigo-400 shrink-0"
              aria-hidden="true"
            />
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-gray-900 dark:text-white">
              Daily Current Affairs
            </h1>
          </div>
          <div className="flex items-center justify-center gap-2">
            <Search
              className="w-4 h-4 sm:w-5 sm:h-5 text-gray-400 dark:text-slate-500 shrink-0"
              aria-hidden="true"
            />
            <p className="text-sm sm:text-base lg:text-lg text-gray-600 dark:text-slate-400">
              Stay updated with the latest news and events for competitive exams
            </p>
          </div>
        </div>

        {/* Date Navigation */}
        <div className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-gray-100 dark:border-slate-800 p-2.5 sm:p-4 mb-6">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => changeDate(-1)}
              aria-label="Previous day"
              className="min-w-11 min-h-11 flex items-center justify-center rounded-lg text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <ChevronLeft className="w-5 h-5" aria-hidden="true" />
            </button>
            <div className="flex items-center justify-center gap-2 sm:gap-3 min-w-0">
              <Calendar
                className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-600 dark:text-indigo-400 shrink-0"
                aria-hidden="true"
              />
              <span className="font-semibold text-sm sm:text-lg text-gray-900 dark:text-white truncate">
                <span className="sm:hidden">
                  {formatShortDate(selectedDate)}
                </span>
                <span className="hidden sm:inline">
                  {formatDate(selectedDate)}
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => changeDate(1)}
              aria-label="Next day"
              disabled={isTodaySelected}
              className="min-w-11 min-h-11 flex items-center justify-center rounded-lg text-gray-700 dark:text-slate-200 hover:bg-gray-100 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <ChevronRight className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Daily CA Retention Quiz Banner */}
        <div className="bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-800 rounded-2xl p-4 sm:p-5 mb-6 text-white shadow-lg flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3 text-center sm:text-left">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center text-white shrink-0">
              <Zap
                className="w-5 h-5 text-amber-300 animate-pulse motion-reduce:animate-none"
                aria-hidden="true"
              />
            </div>
            <div>
              <h2 className="font-bold text-base text-white">
                Daily Current Affairs Speed Quiz
              </h2>
              <p className="text-xs text-indigo-100 mt-0.5">
                Test your retention with today&apos;s 10-question timed quiz
                &amp; climb the leaderboard.
              </p>
            </div>
          </div>
          <Link
            to="/quizzes?category=current-affairs"
            className="min-h-[40px] px-5 py-2.5 bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-slate-800 font-bold text-xs uppercase tracking-wider rounded-xl shadow transition-all motion-reduce:transition-none shrink-0 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <span>Take Daily Quiz</span>
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>

        {/* Category Tabs */}
        <div
          role="group"
          aria-label="Filter articles by category"
          className="flex flex-wrap gap-2 mb-6 pb-1"
        >
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
              className={`min-h-[40px] px-4 py-2 rounded-full text-sm font-medium capitalize shrink-0 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                category === cat
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "bg-white dark:bg-slate-900 text-gray-600 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 border border-gray-200 dark:border-slate-700"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Latest-articles fallback notice */}
        {showingLatest && !loading && !error && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2 rounded-xl border border-indigo-100 dark:border-indigo-800/60 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-2.5 text-xs sm:text-sm text-indigo-800 dark:text-indigo-200"
          >
            <Calendar className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              No current affairs were published for {formatDate(selectedDate)}.
              Showing the latest available articles instead.
            </span>
          </div>
        )}

        {/* Articles Grid */}
        {error && !loading ? (
          <div className="text-center py-8 px-4 bg-white dark:bg-slate-900 border border-red-100 dark:border-red-900/40 rounded-xl">
            <FileText
              className="w-14 h-14 text-red-400 dark:text-red-400 mx-auto mb-3"
              aria-hidden="true"
            />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              Something went wrong
            </h3>
            <p className="text-gray-600 dark:text-slate-400 mb-4 text-sm">
              {error}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError(null);
                setRetryCount((count) => count + 1);
              }}
              className="min-h-[40px] px-5 py-2 bg-indigo-600 text-white text-sm font-semibold rounded-lg hover:bg-indigo-700 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              Retry
            </button>
          </div>
        ) : loading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading current affairs"
          >
            <span className="sr-only">Loading current affairs...</span>
            {/* Filter / Summary Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-6 bg-white dark:bg-slate-900 rounded-xl border border-gray-100 dark:border-slate-800 p-3">
              <div
                className="h-4 w-40 rounded skeleton-enhanced"
                aria-hidden="true"
              />
              <div className="flex items-center gap-2">
                <div
                  className="h-7 w-24 rounded-lg skeleton-enhanced"
                  aria-hidden="true"
                />
                <div
                  className="h-7 w-24 rounded-lg skeleton-enhanced"
                  aria-hidden="true"
                />
              </div>
            </div>

            {/* Current Affairs Card Grid */}
            <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6">
              {[1, 2, 3, 4, 5, 6].map((item) => (
                <div
                  key={`ca-skel-${item}`}
                  className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-gray-100 dark:border-slate-800 p-4 sm:p-5 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div
                      className="h-6 w-24 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-3.5 w-16 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                  </div>
                  <div
                    className="h-5 w-4/5 rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div className="space-y-2">
                    <div
                      className="h-3.5 w-full rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-3.5 w-11/12 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-3.5 w-2/3 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                  </div>
                  <div
                    className="h-4 w-24 rounded skeleton-enhanced pt-1"
                    aria-hidden="true"
                  />
                </div>
              ))}
            </div>
          </div>
        ) : filteredArticles.length > 0 ? (
          <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-6">
            {filteredArticles.map((article, idx) => (
              <div
                key={article.id || article._id || idx}
                style={{ "--card-index": idx }}
                className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-gray-100 dark:border-slate-800 p-4 sm:p-5 hover:shadow-md hover:border-indigo-200 dark:hover:border-indigo-700/60 transition-all motion-reduce:transition-none card-enter card-hover-lift flex flex-col"
              >
                <div className="flex items-center justify-between mb-3">
                  <span className="px-2.5 py-1 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-100 dark:border-indigo-800/60 rounded-md text-xs font-semibold">
                    {article.category}
                  </span>
                </div>
                <h3 className="font-bold text-gray-900 dark:text-white mb-2.5 leading-snug">
                  {article.title}
                </h3>
                <p className="text-gray-600 dark:text-slate-400 text-sm mb-4 line-clamp-3 flex-1">
                  {article.content}
                </p>
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/current-affairs/${article.id || article._id}`)
                  }
                  className="min-h-[40px] px-2 -ml-2 rounded-lg text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 font-semibold text-sm inline-flex items-center gap-1 self-start transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  Read More{" "}
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-8 px-4 bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 rounded-xl">
            <FileText
              className="w-14 h-14 text-gray-300 dark:text-slate-600 mx-auto mb-3"
              aria-hidden="true"
            />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              No Articles Found
            </h3>
            <p className="text-gray-600 dark:text-slate-400 text-sm">
              {category !== "all"
                ? `No ${category} articles are available right now.`
                : "No current affairs have been published yet."}
            </p>
          </div>
        )}

        {/* Monthly Compilation */}
        <div className="mt-8 bg-indigo-600 dark:bg-indigo-900/90 border border-indigo-500/30 rounded-2xl p-5 sm:p-6 text-white">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4 sm:gap-6">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold mb-1.5 text-white">
                Monthly Compilation
              </h2>
              <p className="text-indigo-100 text-sm sm:text-base">
                Download the complete current affairs for the month as PDF
              </p>
            </div>
            <p className="text-sm text-indigo-100" aria-live="polite">
              Monthly PDF compilation is not available yet.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
