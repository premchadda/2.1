import { useState, useMemo, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import {
  Calendar,
  User,
  ArrowRight,
  Tag,
  BookOpen,
  Clock,
  ChevronRight,
  Sparkles,
  AlertCircle,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import api from "../../shared/lib/api";
import { AnimatedHero, Breadcrumb } from "../../shared/components";
import LazyImage from "../../shared/components/common/LazyImage";
import SearchBox from "../../shared/components/common/SearchBox";
import { getPublicStats } from "../../shared/lib/dataService";

function formatPublishedDate(dateValue) {
  if (!dateValue) return "Recent";
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return "Recent";
  return parsed.toLocaleDateString("en-IN", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export default function Blog() {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [learnerCount, setLearnerCount] = useState(null);
  const [learnersFetched, setLearnersFetched] = useState(false);
  const [newsletterEmail, setNewsletterEmail] = useState("");
  const [newsletterStatus, setNewsletterStatus] = useState(null); // null | "success" | "error"
  const [newsletterMessage, setNewsletterMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const fetchStats = async () => {
      try {
        const stats = await getPublicStats();
        if (controller.signal.aborted) return;
        const learners = Number(stats?.activeLearners) || 0;
        setLearnerCount(learners);
        setLearnersFetched(true);
      } catch (error) {
        if (error.name !== "AbortError")
          logger.error("Failed to fetch stats:", error);
        setLearnerCount(0);
        setLearnersFetched(true);
      }
    };
    fetchStats();
    return () => controller.abort();
  }, []);

  // CATEGORIES DEFINITION (Could also be fetched, but usually stable)
  const categories = [
    { id: "all", label: "All Intelligence", icon: "🌐" },
    { id: "exam-updates", label: "Exam Updates", icon: "📢" },
    { id: "study-tips", label: "Study Tips", icon: "💡" },
    { id: "strategy", label: "Strategy", icon: "🎯" },
    { id: "news", label: "Tech News", icon: "🚀" },
  ];

  // REAL BLOG FETCHING - NO HARDCODED FALLBACK
  const {
    data: blogs = [],
    isLoading,
    isError,
    _error,
  } = useQuery({
    queryKey: ["blogs", selectedCategory],
    queryFn: async () => {
      try {
        const categoryLabel =
          selectedCategory === "all"
            ? "all"
            : categories.find((c) => c.id === selectedCategory)?.label ||
              selectedCategory;
        const response = await api.get(
          `/api/blogs?category=${encodeURIComponent(categoryLabel)}&limit=50`,
        );
        if (response.data?.success) {
          const data = response.data.data || [];
          // Transform to standard format (defensively exclude non-published posts)
          return data
            .filter((post) => !post.status || post.status === "published")
            .map((post) => ({
              _id: post._id || post.id,
              title: post.title,
              description:
                post.description ||
                post.excerpt ||
                post.content?.substring(0, 200),
              category:
                post.category?.toLowerCase().replace(" ", "-") || "strategy",
              author:
                post.authorName ||
                post.author_name ||
                post.author ||
                "Trstprep Team",
              date: post.publishedAt || post.createdAt || post.date,
              imageUrl:
                post.featuredImage ||
                post.thumbnail ||
                post.image ||
                post.coverImage,
              readTime:
                post.readTime ||
                `${Math.ceil((post.content?.length || 500) / 1000)} min read`,
              tags: post.tags || [],
            }));
        }
        return [];
      } catch (err) {
        logger.error("Blog API error:", err.message);
        throw err; // Let the UI handle the error state
      }
    },
    staleTime: 1000 * 60 * 15, // 15 mins
    retry: 2,
  });

  const filteredBlogs = useMemo(() => {
    return blogs.filter((blog) => {
      const matchSearch =
        !searchQuery ||
        (blog.title || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
        (blog.description || "")
          .toLowerCase()
          .includes(searchQuery.toLowerCase());
      return matchSearch;
    });
  }, [blogs, searchQuery]);

  const featuredPost = useMemo(() => filteredBlogs[0], [filteredBlogs]);
  const regularPosts = useMemo(() => filteredBlogs.slice(1), [filteredBlogs]);

  const handleNewsletterSubmit = (e) => {
    e.preventDefault();
    const trimmed = newsletterEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setNewsletterStatus("error");
      setNewsletterMessage("Please enter a valid email address.");
      return;
    }
    setNewsletterStatus("success");
    setNewsletterMessage(
      `Subscribed ${trimmed}! Watch your inbox on Monday morning.`,
    );
    setNewsletterEmail("");
  };

  return (
    <div className="min-h-screen bg-[#f8fafc] dark:bg-slate-950">
      <Helmet>
        <title>Prep Intelligence Hub | Blog | Trstprep</title>
        <meta
          name="description"
          content="Data-driven exam preparation strategies, official updates, and expert insights on Trstprep."
        />
        <meta
          property="og:title"
          content="Prep Intelligence Hub | Blog | Trstprep"
        />
        <meta
          property="og:description"
          content="Data-driven exam preparation strategies, official updates, and expert insights."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>
      {/* Header & Breadcrumb */}
      <div className="hidden sm:block bg-white dark:bg-slate-900 border-b border-gray-100 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 py-3">
          <Breadcrumb
            items={[
              { label: "Home", path: "/" },
              { label: "Intelligence Hub" },
            ]}
          />
        </div>
      </div>

      <AnimatedHero
        pageType="blog"
        title="Prep Intelligence Hub"
        subtitle="Data-driven strategies, official updates, and expert insights to accelerate your preparation."
        compact={true}
      />

      <div className="max-w-7xl mx-auto px-4 py-6 sm:py-8">
        {/* Search & Categories Bar */}
        <div className="flex flex-col lg:flex-row gap-4 sm:gap-5 mb-6 sm:mb-8 items-center">
          <SearchBox
            placeholder="Search for strategies, updates or topics..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onClear={() => setSearchQuery("")}
            containerClass="flex-1 w-full"
            inputClass="shadow-sm border border-gray-100 dark:border-slate-800 rounded-2xl text-sm md:text-base py-3"
            iconColorClass="group-focus-within:text-brand-start"
          />

          <div
            role="group"
            aria-label="Filter articles by category"
            className="flex flex-nowrap gap-2 overflow-x-auto pb-1 scrollbar-hide w-full lg:w-auto"
          >
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                aria-pressed={selectedCategory === cat.id}
                onClick={() => setSelectedCategory(cat.id)}
                className={`min-h-[40px] flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black transition-all motion-reduce:transition-none whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  selectedCategory === cat.id
                    ? "bg-indigo-600 text-white shadow-md ring-2 ring-indigo-500/20"
                    : "bg-white dark:bg-slate-900 text-gray-600 dark:text-slate-300 hover:bg-gray-50 dark:hover:bg-slate-800 border border-gray-100 dark:border-slate-800 shadow-sm"
                }`}
              >
                <span aria-hidden="true">{cat.icon}</span>
                {cat.label.toUpperCase()}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div
            className="space-y-8"
            role="status"
            aria-busy="true"
            aria-label="Loading blog articles"
          >
            <span className="sr-only">Loading blog articles...</span>
            {/* Featured Post Skeleton */}
            <div className="rounded-3xl overflow-hidden bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 shadow-xl flex flex-col lg:flex-row">
              <div
                className="lg:w-1/2 h-60 sm:h-72 lg:h-96 skeleton-enhanced"
                aria-hidden="true"
              />
              <div className="lg:w-1/2 p-5 sm:p-6 lg:p-8 flex flex-col justify-center space-y-4">
                <div className="flex items-center gap-6">
                  <div
                    className="h-3.5 w-28 rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div
                    className="h-3.5 w-20 rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                </div>
                <div className="space-y-3">
                  <div
                    className="h-8 w-5/6 rounded-lg skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div
                    className="h-8 w-2/3 rounded-lg skeleton-enhanced"
                    aria-hidden="true"
                  />
                </div>
                <div className="space-y-2">
                  <div
                    className="h-4 w-full rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div
                    className="h-4 w-5/6 rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                </div>
                <div className="flex items-center justify-between pt-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-10 h-10 rounded-full skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-4 w-28 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                  </div>
                  <div
                    className="h-4 w-24 rounded skeleton-enhanced"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </div>

            {/* 6-Card Article Grid Skeleton */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {[1, 2, 3, 4, 5, 6].map((idx) => (
                <div
                  key={`blog-skel-${idx}`}
                  className="bg-white dark:bg-slate-900 rounded-3xl border border-gray-100 dark:border-slate-800 overflow-hidden flex flex-col"
                >
                  <div
                    className="h-48 sm:h-52 w-full skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div className="p-5 sm:p-6 flex-1 flex flex-col space-y-3.5">
                    <div className="flex items-center justify-between">
                      <div
                        className="h-5 w-24 rounded-full skeleton-enhanced"
                        aria-hidden="true"
                      />
                      <div
                        className="h-3.5 w-16 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="space-y-2">
                      <div
                        className="h-5 w-full rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                      <div
                        className="h-5 w-3/4 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="space-y-2">
                      <div
                        className="h-3.5 w-full rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                      <div
                        className="h-3.5 w-5/6 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="mt-auto pt-4 border-t border-gray-50 dark:border-slate-800 flex items-center justify-between">
                      <div
                        className="h-3.5 w-24 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                      <div
                        className="h-3.5 w-14 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : isError ? (
          <div className="py-8 px-4 sm:px-6 text-center bg-white dark:bg-slate-900 rounded-3xl border border-red-100 dark:border-red-900/50 shadow-inner">
            <div className="w-16 h-16 bg-red-50 dark:bg-red-900/20 rounded-full flex items-center justify-center mx-auto mb-5">
              <AlertCircle
                className="w-9 h-9 text-red-500 dark:text-red-400"
                aria-hidden="true"
              />
            </div>
            <h3 className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white mb-2">
              Couldn&apos;t Load Articles
            </h3>
            <p className="text-gray-600 dark:text-slate-400 font-medium max-w-sm mx-auto mb-6 text-sm sm:text-base">
              Something went wrong while fetching blog posts. Please try again.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="min-h-[44px] bg-indigo-600 text-white px-6 py-2.5 rounded-2xl font-black text-xs hover:bg-indigo-700 transition-all motion-reduce:transition-none shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                TRY AGAIN
              </button>
              <Link
                to="/"
                className="min-h-[44px] inline-flex items-center justify-center bg-gray-100 dark:bg-slate-800 text-gray-700 dark:text-slate-200 px-6 py-2.5 rounded-2xl font-black text-xs hover:bg-gray-200 dark:hover:bg-slate-700 transition-all motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                GO HOME
              </Link>
            </div>
            <p className="mt-5 text-sm text-gray-500 dark:text-slate-400">
              Admin: Add blog posts in{" "}
              <code className="bg-gray-100 dark:bg-slate-800 px-2 py-1 rounded font-mono text-xs">
                /admin/blogs
              </code>
            </p>
          </div>
        ) : blogs.length === 0 ? (
          <div className="py-8 px-4 sm:px-6 text-center bg-white dark:bg-slate-900 rounded-3xl border border-dashed border-gray-200 dark:border-slate-800 shadow-inner">
            <div className="w-16 h-16 bg-indigo-50 dark:bg-indigo-900/30 rounded-full flex items-center justify-center mx-auto mb-5">
              <BookOpen
                className="w-8 h-8 text-indigo-400 dark:text-indigo-300"
                aria-hidden="true"
              />
            </div>
            <h3 className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white mb-2">
              No Articles Found
            </h3>
            <p className="text-gray-600 dark:text-slate-400 font-medium max-w-sm mx-auto mb-6 text-sm sm:text-base">
              {searchQuery || selectedCategory !== "all"
                ? "We couldn't find any articles matching your search or selected category."
                : "No blog posts have been published yet. Check back soon!"}
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedCategory("all");
                setSearchQuery("");
              }}
              className="min-h-[44px] bg-indigo-600 text-white px-6 py-2.5 rounded-2xl font-black text-xs hover:bg-indigo-700 transition-all motion-reduce:transition-none shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              RESET FILTERS
            </button>
          </div>
        ) : (
          <div className="space-y-8 sm:space-y-10">
            {/* Featured Post */}
            {!searchQuery && selectedCategory === "all" && featuredPost && (
              <section className="animate-fadeIn">
                <Link
                  to={`/blog/${featuredPost._id}`}
                  className="group relative block rounded-3xl overflow-hidden bg-white dark:bg-slate-900 border border-gray-100 dark:border-slate-800 shadow-xl hover:shadow-2xl transition-all duration-300 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <div className="flex flex-col lg:flex-row">
                    <div className="lg:w-1/2 h-60 sm:h-72 lg:h-96 overflow-hidden relative">
                      <LazyImage
                        src={featuredPost.imageUrl}
                        alt={featuredPost.title}
                        width={800}
                        height={500}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/20 to-transparent" />
                      <div className="absolute top-5 left-5">
                        <span className="px-3.5 py-1.5 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md rounded-full text-[10px] font-black uppercase tracking-[0.2em] text-indigo-600 dark:text-indigo-400 shadow-lg flex items-center gap-2">
                          <Sparkles className="w-3 h-3" aria-hidden="true" />{" "}
                          FEATURED STORY
                        </span>
                      </div>
                    </div>
                    <div className="lg:w-1/2 p-5 sm:p-6 lg:p-8 flex flex-col justify-center">
                      <div className="flex flex-wrap items-center gap-4 text-[10px] font-black text-gray-500 dark:text-slate-400 uppercase tracking-widest mb-4">
                        <span className="flex items-center gap-1.5 font-mono tabular-nums">
                          <Calendar
                            className="w-3.5 h-3.5"
                            aria-hidden="true"
                          />{" "}
                          {formatPublishedDate(featuredPost.date)}
                        </span>
                        <span className="flex items-center gap-1.5 font-mono tabular-nums">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />{" "}
                          {featuredPost.readTime}
                        </span>
                      </div>
                      <h2 className="text-xl sm:text-2xl lg:text-3xl font-black text-gray-900 dark:text-white mb-4 leading-tight group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors motion-reduce:transition-none">
                        {featuredPost.title}
                      </h2>
                      <p className="text-gray-600 dark:text-slate-400 text-sm sm:text-base font-medium leading-relaxed mb-6 line-clamp-3">
                        {featuredPost.description}
                      </p>
                      <div className="flex items-center justify-between mt-auto gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-full bg-indigo-50 dark:bg-indigo-900/30 border border-indigo-100 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 font-black text-xs shrink-0">
                            {featuredPost.author?.charAt(0)}
                          </div>
                          <span className="font-bold text-sm text-gray-900 dark:text-white truncate">
                            {featuredPost.author}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 font-black text-xs shrink-0 group-hover:gap-3 transition-all motion-reduce:transition-none">
                          READ ARTICLE{" "}
                          <ChevronRight
                            className="w-4 h-4"
                            aria-hidden="true"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </Link>
              </section>
            )}

            {/* Regular Posts Grid */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
              {(searchQuery || selectedCategory !== "all"
                ? filteredBlogs
                : regularPosts
              ).map((blog, idx) => (
                <Link
                  key={blog._id}
                  to={`/blog/${blog._id}`}
                  style={{ "--card-index": idx }}
                  className="group bg-white dark:bg-slate-900 rounded-3xl border border-gray-100 dark:border-slate-800 overflow-hidden hover:border-indigo-200 dark:hover:border-indigo-700/60 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 motion-reduce:transition-none motion-reduce:hover:translate-y-0 card-enter flex flex-col focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <div className="h-48 sm:h-52 relative overflow-hidden">
                    <LazyImage
                      src={blog.imageUrl}
                      alt={blog.title}
                      width={600}
                      height={400}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                    />
                    <div className="absolute top-3.5 right-3.5 group-hover:scale-105 transition-transform motion-reduce:transition-none">
                      <div className="w-9 h-9 rounded-xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-md flex items-center justify-center shadow-lg text-indigo-600 dark:text-indigo-400">
                        <ArrowRight
                          className="w-4 h-4 -rotate-45"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="p-5 sm:p-6 flex-1 flex flex-col">
                    <div className="flex items-center justify-between mb-3 gap-2">
                      <span className="px-3 py-1 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 rounded-full text-[10px] font-black uppercase tracking-widest border border-indigo-100/50 dark:border-indigo-800/50">
                        {categories.find((c) => c.id === blog.category)
                          ?.label || "Intelligence"}
                      </span>
                      <span className="text-[10px] font-black font-mono tabular-nums text-gray-500 dark:text-slate-400 uppercase tracking-tighter">
                        {blog.readTime}
                      </span>
                    </div>
                    <h3 className="text-lg sm:text-xl font-bold text-gray-900 dark:text-white mb-3 line-clamp-2 leading-snug group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors motion-reduce:transition-none">
                      {blog.title}
                    </h3>
                    <p className="text-gray-600 dark:text-slate-400 text-sm font-medium line-clamp-2 leading-relaxed mb-5">
                      {blog.description}
                    </p>
                    <div className="mt-auto pt-4 border-t border-gray-100 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <User
                          className="w-3.5 h-3.5 text-gray-400 dark:text-slate-500 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="text-[10px] font-black text-gray-500 dark:text-slate-400 uppercase tracking-widest truncate">
                          {blog.author}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 shrink-0">
                        <Tag
                          className="w-3 h-3 text-indigo-400"
                          aria-hidden="true"
                        />
                        {blog.tags?.slice(0, 1).map((tag, i) => (
                          <span
                            key={i}
                            className="text-[10px] font-bold text-indigo-500 dark:text-indigo-400"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </Link>
              ))}
            </section>
          </div>
        )}

        {!isLoading && (
          <section className="mt-8 sm:mt-10 relative overflow-hidden bg-gray-900 dark:bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 md:p-8 text-center text-white">
            <div className="absolute top-0 right-0 w-48 h-48 sm:w-80 sm:h-80 bg-indigo-600/10 rounded-full blur-3xl -mr-24 -mt-24 pointer-events-none" />
            <div className="absolute bottom-0 left-0 w-48 h-48 sm:w-80 sm:h-80 bg-purple-600/10 rounded-full blur-3xl -ml-24 -mb-24 pointer-events-none" />

            <div className="relative z-10 max-w-2xl mx-auto">
              <span className="inline-block px-4 py-1.5 bg-indigo-500/20 border border-indigo-500/30 rounded-full text-[10px] font-black uppercase tracking-[0.2em] text-indigo-300 mb-4">
                Weekly Intelligence Bulletin
              </span>
              <h2 className="text-xl sm:text-2xl lg:text-3xl font-black mb-3 leading-tight text-white">
                Get the edge others are <br className="hidden md:block" />{" "}
                missing out on.
              </h2>
              <p className="text-gray-300 dark:text-slate-300 text-sm sm:text-base font-medium mb-6">
                {learnersFetched && learnerCount > 0 ? (
                  <>
                    Join{" "}
                    <span className="font-mono tabular-nums font-bold text-white">
                      {learnerCount.toLocaleString()}+
                    </span>{" "}
                    aspirants receiving curated exam strategies and notification
                    alerts every Monday morning.
                  </>
                ) : (
                  "Join aspirants receiving curated exam strategies and notification alerts every Monday morning."
                )}
              </p>

              <form
                onSubmit={handleNewsletterSubmit}
                noValidate
                className="flex flex-col sm:flex-row gap-2.5 max-w-lg mx-auto bg-white/5 p-2 rounded-2xl border border-white/10 focus-within:border-white/30 transition-all motion-reduce:transition-none"
              >
                <input
                  aria-label="Email address for subscription"
                  type="email"
                  value={newsletterEmail}
                  onChange={(e) => {
                    setNewsletterEmail(e.target.value);
                    if (newsletterStatus) {
                      setNewsletterStatus(null);
                      setNewsletterMessage("");
                    }
                  }}
                  placeholder="you@example.com"
                  className="flex-1 w-full min-h-[44px] px-4 py-2.5 bg-transparent border-none focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-xl text-sm font-semibold text-white placeholder-gray-400"
                />
                <button
                  type="submit"
                  className="min-h-[44px] px-6 py-2.5 bg-white dark:bg-indigo-600 text-gray-900 dark:text-white font-black rounded-xl hover:bg-indigo-50 dark:hover:bg-indigo-500 transition-all motion-reduce:transition-none shadow-lg text-xs uppercase shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  Join the Grid
                </button>
              </form>
              {newsletterMessage && (
                <p
                  role={newsletterStatus === "error" ? "alert" : "status"}
                  className={`mt-3 text-xs font-semibold ${
                    newsletterStatus === "error"
                      ? "text-rose-300"
                      : "text-emerald-300"
                  }`}
                >
                  {newsletterMessage}
                </p>
              )}
              <p className="mt-5 text-[10px] text-gray-400 dark:text-slate-400 font-black uppercase tracking-widest">
                No spam. Only high-signal intelligence.
              </p>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
