import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Search,
  Share2,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { toast } from "react-hot-toast";
import { useAuth } from "../../shared/providers/AuthContext";
import sanitizeHtml from "../../shared/lib/sanitizeHtml";
import {
  articlePlainText,
  localDateKey,
  shareNews,
  useSavedNews,
} from "./currentAffairsReader";

const actionClass =
  "min-h-11 inline-flex items-center justify-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-700 px-2.5 py-1 text-xs font-semibold text-indigo-700 dark:text-indigo-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50";
const readerDate = (date) =>
  date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
const articleHref = (article, dateKey) =>
  `/current-affairs/${encodeURIComponent(article.id ?? article._id)}?date=${dateKey}`;

export default function MobileCurrentAffairs({
  articles,
  selectedDate,
  isTodaySelected,
  showingLatest,
  changeDate,
  goToday,
  loading,
  error,
  retry,
  savedView,
  setSavedView,
  category,
  categories,
  setCategory,
  searchQuery,
  setSearchQuery,
  handleTabChange,
  clearFilters,
  hasActiveFilters,
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const saved = useSavedNews();
  const { isAuthenticated } = useAuth();
  const articleRows = useMemo(
    () =>
      articles.map((article) => ({
        article,
        excerpt: articlePlainText(article.content),
      })),
    [articles],
  );
  const dateKey = localDateKey(selectedDate);
  const first = articles[0];
  const singleArticleBody = useMemo(
    () =>
      articles.length === 1 && first?.readerBody
        ? sanitizeHtml(first.readerBody)
        : "",
    [articles.length, first],
  );
  const [failedHero, setFailedHero] = useState(null);
  const heroUrl =
    first?.imageUrl && failedHero !== first.imageUrl ? first.imageUrl : null;
  const title = showingLatest
    ? "Latest current affairs"
    : isTodaySelected
      ? "Today’s current affairs"
      : "Daily current affairs";
  const toggleSaved = (article) => {
    if (!saved.toggle(article))
      toast.error("Could not update saved news on this device");
  };
  const share = async () => {
    const url = new URL("/current-affairs", window.location.origin);
    url.searchParams.set("date", dateKey);
    try {
      if (
        (await shareNews(
          url.href,
          `${title} · ${readerDate(selectedDate)}`,
        )) === "copied"
      )
        toast.success("Link copied");
    } catch {
      toast.error("Could not share this briefing");
    }
  };

  return (
    <section className="min-h-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2 bg-white dark:bg-slate-900">
        <Link
          to={isAuthenticated ? "/dashboard" : "/"}
          aria-label={isAuthenticated ? "Back to Dashboard" : "Back to Home"}
          className="inline-flex w-10 h-10 items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          <ArrowLeft className="w-5 h-5" aria-hidden="true" />
        </Link>
        <div className="flex-1 min-w-[105px]">
          <h1 className="font-bold text-base leading-tight">Current Affairs</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Trstprep daily briefing
          </p>
        </div>
        <button
          type="button"
          className={actionClass}
          onClick={() => setSavedView(!savedView)}
          aria-pressed={savedView}
        >
          <Bookmark className="w-4 h-4" aria-hidden="true" />
          {savedView ? "Daily news" : "Saved news"}
        </button>
        <Link className={actionClass} to="/quizzes">
          Browse quizzes
        </Link>
      </header>

      {savedView ? (
        <div className="p-4 space-y-3">
          <h2 className="text-lg font-bold">Saved news on this device</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            This list is stored in this browser only, not synced to your account
            or other devices.
          </p>
          {saved.entries.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No saved news yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {saved.entries.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2 py-3">
                  <Link
                    className="flex-1 font-medium break-words focus-visible:underline"
                    to={`/current-affairs/${encodeURIComponent(entry.id)}?saved=1`}
                  >
                    {entry.title}
                  </Link>
                  <button
                    type="button"
                    aria-label={`Remove ${entry.title} from saved news`}
                    className={actionClass}
                    onClick={() => toggleSaved(entry)}
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between px-4 py-2 border-b border-slate-100 dark:border-slate-800">
            <button
              type="button"
              className="min-h-10 text-xs font-semibold text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((old) => !old)}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />{" "}
              Search &amp; filters
            </button>
            <button
              type="button"
              onClick={() => handleTabChange("articles")}
              className="min-h-10 text-xs font-semibold text-indigo-700 dark:text-indigo-300"
            >
              Blog &amp; Articles
            </button>
          </div>
          {filtersOpen && (
            <div className="p-4 space-y-3 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
              <label className="relative block">
                <Search
                  className="absolute left-2.5 top-3 w-4 h-4 text-slate-500"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Search current affairs and articles"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search this briefing"
                  className="w-full min-h-10 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 text-sm"
                />
              </label>
              <div
                role="group"
                aria-label="Filter current affairs by category"
                className="flex flex-wrap gap-2"
              >
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    aria-pressed={category === cat}
                    onClick={() => setCategory(cat)}
                    className={`min-h-9 rounded-full px-3 text-xs capitalize border ${category === cat ? "bg-indigo-600 text-white border-indigo-600" : "bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700"}`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="flex justify-between items-center">
                <button
                  type="button"
                  onClick={() => handleTabChange("all")}
                  className="min-h-10 text-xs font-semibold text-indigo-700 dark:text-indigo-300"
                >
                  All feed
                </button>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className={actionClass}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            </div>
          )}
          {loading ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Loading current affairs and articles"
              className="p-4 space-y-4"
            >
              <div className="h-44 rounded-lg skeleton-enhanced" />
              {[1, 2, 3, 4].map((i) => (
                <div className="h-10 rounded-lg skeleton-enhanced" key={i} />
              ))}
            </div>
          ) : error ? (
            <div role="alert" className="p-8 text-center space-y-3">
              <h2 className="font-bold">Something went wrong</h2>
              <p>{error}</p>
              <button type="button" onClick={retry} className={actionClass}>
                Retry
              </button>
            </div>
          ) : (
            <>
              {/* A real supplied cover if available; otherwise go directly to the text. */}
              {heroUrl ? (
                <img
                  src={heroUrl}
                  alt=""
                  width="800"
                  height="450"
                  decoding="async"
                  className="w-full aspect-video object-cover"
                  onError={() => setFailedHero(heroUrl)}
                />
              ) : null}
              <div className="px-4 pt-4 pb-6">
                {showingLatest && (
                  <p
                    role="status"
                    className="mb-3 border-l-2 border-indigo-500 pl-3 text-sm text-slate-600 dark:text-slate-400"
                  >
                    No current affairs were published for{" "}
                    {readerDate(selectedDate)}. Showing the latest available
                    articles instead.
                  </p>
                )}
                <h2 className="text-xl font-bold mb-1 leading-snug">{title}</h2>
                {!showingLatest && (
                  <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">
                    {readerDate(selectedDate)}
                  </p>
                )}
                {articles.length === 0 ? (
                  <div className="py-6 text-center text-sm text-slate-600 dark:text-slate-400">
                    <p>No Articles Found</p>
                    <p className="mt-1">
                      {hasActiveFilters
                        ? "Try clearing your search or switching category filters."
                        : "No current affairs have been published yet."}
                    </p>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        className={`${actionClass} mt-3`}
                        onClick={clearFilters}
                      >
                        Clear filters
                      </button>
                    )}
                  </div>
                ) : (
                  <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                    {articleRows.map(({ article, excerpt }) => {
                      const id = article.id ?? article._id;
                      const savedAlready = saved.isSaved(id);
                      return (
                        <li key={id} className="flex items-start gap-2 py-3">
                          <div className="flex-1 min-w-0">
                            <Link
                              className="text-base font-semibold leading-snug break-words hover:text-indigo-700 dark:hover:text-indigo-300 focus-visible:underline"
                              to={articleHref(article, dateKey)}
                            >
                              {article.title}
                            </Link>
                            {singleArticleBody ? (
                              <div
                                className="prose prose-sm dark:prose-invert max-w-none mt-3 break-words overflow-x-auto prose-img:max-w-full prose-img:h-auto"
                                dangerouslySetInnerHTML={{
                                  __html: singleArticleBody,
                                }}
                              />
                            ) : excerpt ? (
                              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                                {excerpt}
                              </p>
                            ) : null}
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {[
                                article.category,
                                showingLatest && article.date
                                  ? new Date(article.date).toLocaleDateString(
                                      "en-IN",
                                    )
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="w-11 h-11 flex items-center justify-center rounded-lg text-indigo-700 dark:text-indigo-300 focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                            disabled={!saved.available}
                            aria-label={`${savedAlready ? "Remove saved news" : "Save news on this device"}: ${article.title}`}
                            aria-pressed={savedAlready}
                            onClick={() => toggleSaved(article)}
                          >
                            <Bookmark
                              className={`w-5 h-5 ${savedAlready ? "fill-current" : ""}`}
                              aria-hidden="true"
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}
          <footer className="px-4 pb-5 pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center flex-col gap-3">
            <nav
              aria-label="Daily briefing dates"
              className="flex items-center rounded-full border border-slate-300 dark:border-slate-700 shadow-sm"
            >
              <button
                type="button"
                className="flex items-center justify-center w-12 h-11 disabled:opacity-40"
                aria-label="Previous day"
                onClick={() => changeDate(-1)}
              >
                <ChevronLeft className="w-5 h-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="min-h-11 px-4 border-x border-slate-200 dark:border-slate-700 text-sm font-semibold"
                onClick={goToday}
                aria-label="Go to today"
              >
                {isTodaySelected ? "Today" : readerDate(selectedDate)}
              </button>
              <button
                type="button"
                className="flex items-center justify-center w-12 h-11 disabled:opacity-40"
                aria-label="Next day"
                onClick={() => changeDate(1)}
                disabled={isTodaySelected}
              >
                <ChevronRight className="w-5 h-5" aria-hidden="true" />
              </button>
            </nav>
            <button type="button" className={actionClass} onClick={share}>
              <Share2 className="w-4 h-4" aria-hidden="true" /> Share briefing
            </button>
          </footer>
        </>
      )}
    </section>
  );
}
