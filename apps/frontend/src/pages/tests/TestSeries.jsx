import { useState, useEffect, useMemo, useCallback, memo } from "react";
import { logger } from "@trstprep/shared-config";
import { Link, useNavigate } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { useAuth } from "../../shared/providers/AuthContext";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import {
  TestSeriesCard,
  HeroBackdrop,
  ScrollReveal,
} from "../../shared/components";
import {
  getTestSeries,
  getTests,
  userAPI,
  testsAPI,
} from "../../shared/lib/dataService";
import { useTestCategories } from "../../shared/hooks/useTestCategories";
import {
  Users,
  ArrowRight,
  Crown,
  ChevronRight,
  Radio,
  Zap,
  CheckCircle,
  Clock,
  BarChart2,
  Target,
  BookOpen,
  Compass,
  Flame,
  Sparkles,
  FolderOpen,
  GalleryHorizontal,
  LayoutGrid,
  List,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import SearchBox from "../../shared/components/common/SearchBox";
import {
  hasLegacyEnrolledSeriesIds,
  isSeriesEnrolled,
} from "../../shared/lib/enrollment.js";
import { getTestAccessType } from "../../shared/utils/entitlement";
import {
  checkIsLive,
  checkIsQuiz,
  checkIsLiveExpired,
} from "../../shared/utils/testClassification";
import { getSeriesTestStats } from "../../shared/lib/testSeriesStats.js";
import { getErrorMessage } from "../../shared/lib/apiClient.js";
import AttemptedTestsCarouselSection from "./components/AttemptedTestsCarouselSection";

const getCategoryStyles = (cat) => {
  const lower = String(cat || "").toLowerCase();
  if (lower.includes("ssc")) {
    return {
      iconBox:
        "bg-amber-50/90 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border-amber-200/60 dark:border-amber-800/50",
      hoverBorder: "hover:border-amber-300/80 dark:hover:border-amber-700/60",
      accentText: "text-amber-700 dark:text-amber-400",
    };
  }
  if (lower.includes("bank") || lower.includes("ibps")) {
    return {
      iconBox:
        "bg-sky-50/90 dark:bg-sky-950/40 text-sky-600 dark:text-sky-400 border-sky-200/60 dark:border-sky-800/50",
      hoverBorder: "hover:border-sky-300/80 dark:hover:border-sky-700/60",
      accentText: "text-sky-700 dark:text-sky-400",
    };
  }
  if (lower.includes("rail") || lower.includes("rrb")) {
    return {
      iconBox:
        "bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border-emerald-200/60 dark:border-emerald-800/50",
      hoverBorder:
        "hover:border-emerald-300/80 dark:hover:border-emerald-700/60",
      accentText: "text-emerald-700 dark:text-emerald-400",
    };
  }
  if (lower.includes("defence") || lower.includes("police")) {
    return {
      iconBox:
        "bg-rose-50/90 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border-rose-200/60 dark:border-rose-800/50",
      hoverBorder: "hover:border-rose-300/80 dark:hover:border-rose-700/60",
      accentText: "text-rose-700 dark:text-rose-400",
    };
  }
  if (lower.includes("teaching") || lower.includes("tet")) {
    return {
      iconBox:
        "bg-teal-50/90 dark:bg-teal-950/40 text-teal-600 dark:text-teal-400 border-teal-200/60 dark:border-teal-800/50",
      hoverBorder: "hover:border-teal-300/80 dark:hover:border-teal-700/60",
      accentText: "text-teal-700 dark:text-teal-400",
    };
  }
  return {
    iconBox:
      "bg-indigo-50/90 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 border-indigo-200/60 dark:border-indigo-800/50",
    hoverBorder: "hover:border-indigo-300/80 dark:hover:border-indigo-700/60",
    accentText: "text-indigo-700 dark:text-indigo-400",
  };
};

function TestSeries() {
  const { user, refreshUser, socket, on } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { getRootCategoryNames, getCategoryEmoji } = useTestCategories();
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [sortBy, setSortBy] = useState("custom");
  const [freeOnly, setFreeOnly] = useState(false);
  const [hindiOnly, setHindiOnly] = useState(false);
  const [enrollingId, setEnrollingId] = useState(null);
  const [enrolledViewMode, setEnrolledViewMode] = useState("scroll");

  // Get categories with their hierarchy information
  const categoriesWithHierarchy = useMemo(() => {
    const cats = getRootCategoryNames();
    // Filter out stage-like names (Tier 1, Tier 2, CBT-1, etc.) and keep only proper category names
    const properCategories = cats.filter((cat) => {
      const lowerCat = cat.toLowerCase();
      return (
        !lowerCat.includes("tier") &&
        !lowerCat.includes("cbt") &&
        !lowerCat.includes("stage") &&
        !lowerCat.includes("mains") &&
        !lowerCat.includes("pre")
      );
    });
    return ["All", ...properCategories];
  }, [getRootCategoryNames]);

  // Keep backward compatibility
  const _categories = categoriesWithHierarchy;

  useEffect(() => {
    if (!user) return;

    // Only refresh once on mount if user has legacy enrolled series format
    if (hasLegacyEnrolledSeriesIds(user.enrolledSeries)) {
      refreshUser();
    }
  }, []);

  // Queries using TanStack Query
  const {
    data: allSeries = [],
    isLoading: loadingSeries,
    isFetching: isRefreshingSeries,
    refetch: refetchSeries,
  } = useQuery({
    queryKey: ["series"],
    queryFn: getTestSeries,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  const { data: liveTests = [] } = useQuery({
    queryKey: ["live-tests-summary"],
    queryFn: async () => {
      try {
        const res = await testsAPI.getByTag("live-tests");
        const raw = res.data?.data || res.data || [];
        return (Array.isArray(raw) ? raw : [])
          .filter((t) => !checkIsLiveExpired(t))
          .slice(0, 3);
      } catch {
        return [];
      }
    },
    staleTime: 1000 * 60 * 3,
  });

  const { data: freeQuizzes = [] } = useQuery({
    queryKey: ["quizzes-summary"],
    queryFn: async () => {
      try {
        const res = await testsAPI.getByTag("quizzes");
        const raw = res.data?.data || res.data || [];
        return (Array.isArray(raw) ? raw : [])
          .filter(
            (t) =>
              !t.isDeleted &&
              t.isPublic !== false &&
              !checkIsLiveExpired(t) &&
              getTestAccessType(t) === "FREE",
          )
          .slice(0, 3);
      } catch {
        return [];
      }
    },
    staleTime: 1000 * 60 * 3,
  });

  const { data: attemptRows = [], isLoading: loadingAttempts } = useQuery({
    queryKey: ["user-attempts", user?.id],
    queryFn: async () => {
      const response = await userAPI.getAttempts();
      return response.data?.data || [];
    },
    enabled: !!user,
    staleTime: 1000 * 60,
  });

  const { data: userEnrolledSeries = [], isLoading: loadingEnrolled } =
    useQuery({
      queryKey: ["user-enrolled-series", user?.id],
      queryFn: async () => {
        try {
          const res = await userAPI.getEnrolledSeries();
          const data = res.data?.data || res.data || [];
          return Array.isArray(data) ? data : [];
        } catch {
          return [];
        }
      },
      enabled: !!user,
      staleTime: 1000 * 60 * 2,
    });

  // Real-time updates via WebSocket
  useEffect(() => {
    if (!socket) return;

    const cleanup = on("series:updated", (_data) => {
      queryClient.invalidateQueries({ queryKey: ["series"] });
    });

    return cleanup;
  }, [socket, on, queryClient]);

  // Manual refresh handler
  const _handleManualRefresh = () => {
    refetchSeries();
  };

  const loading = loadingSeries;
  const _isRefreshing = isRefreshingSeries;

  const attemptCountBySeries = useMemo(() => {
    const counts = new Map();

    attemptRows.forEach((attempt) => {
      const seriesKeys = [attempt.seriesId, attempt.seriesSlug]
        .filter(Boolean)
        .map(String);
      const testKey = String(
        attempt.testId || attempt.testSlug || attempt.id || "",
      );
      if (!testKey || seriesKeys.length === 0) return;

      seriesKeys.forEach((seriesKey) => {
        if (!counts.has(seriesKey)) {
          counts.set(seriesKey, new Set());
        }
        counts.get(seriesKey).add(testKey);
      });
    });

    return counts;
  }, [attemptRows]);

  const getSeriesAttemptCount = useCallback(
    (series) => {
      if (!user || !series) return 0;

      const seriesKeys = [
        series.dbId,
        series._id,
        series.id,
        String(series.dbId),
        String(series._id),
        String(series.id),
        series.slug,
        series.public_id,
      ].filter(Boolean);

      const attemptCountFromRows = seriesKeys.reduce((max, key) => {
        const count = attemptCountBySeries.get(String(key))?.size || 0;
        return Math.max(max, count);
      }, 0);

      const attemptCountFromUser =
        user.attemptedTests?.[series.dbId] ??
        user.attemptedTests?.[series._id] ??
        user.attemptedTests?.[series.id] ??
        user.attemptedTests?.[String(series.dbId)] ??
        user.attemptedTests?.[String(series._id)] ??
        user.attemptedTests?.[String(series.id)] ??
        user.attemptedTests?.[series.slug] ??
        user.attemptedTests?.[series.public_id] ??
        0;

      return Math.max(attemptCountFromRows, attemptCountFromUser);
    },
    [attemptCountBySeries, user],
  );

  // Helper to check whether the current user is enrolled or has progress in a series
  const isEnrolled = useCallback(
    (series) => {
      if (!user || !series) return false;
      return (
        isSeriesEnrolled(user, series) ||
        isSeriesEnrolled(userEnrolledSeries, series) ||
        getSeriesAttemptCount(series) > 0
      );
    },
    [user, userEnrolledSeries, getSeriesAttemptCount],
  );

  // Handle enrollment in a series
  const handleEnrollSeries = async (series) => {
    if (!user) {
      navigate("/login");
      return;
    }

    const isUserPro = Boolean(
      user?.isProUser ||
      user?.isPro ||
      user?.role === "admin" ||
      (user?.passType && user.passType !== "free"),
    );
    const isSeriesPro = Boolean(series?.isPro || series?.is_pro);
    if (isSeriesPro && !isUserPro) {
      navigate("/pass");
      return;
    }

    // Use slug for API call (backend supports both slug and numeric ID)
    const seriesIdentifier = series.slug || series._id || series.id;
    if (!seriesIdentifier) {
      logger.error("No series identifier found");
      return;
    }

    // Check if already enrolled BEFORE making API call
    const alreadyEnrolled = isEnrolled(series);
    if (alreadyEnrolled) {
      // Already enrolled, just navigate to the series
      navigate(`/test-series/${series.slug || series.id}`);
      return;
    }

    // Prevent duplicate requests - check if already enrolling this series
    if (enrollingId === seriesIdentifier) return;

    setEnrollingId(seriesIdentifier);
    try {
      const response = await userAPI.enrollSeries(seriesIdentifier);

      if (response.data.success) {
        await refreshUser();
        await queryClient.invalidateQueries({
          queryKey: ["user-enrolled-series", user?.id],
        });
        navigate(`/test-series/${series.slug || series.id}`);
      }
    } catch (error) {
      logger.error("Enrollment error:", error);
      const message =
        getErrorMessage(error) || error.message || "Unknown error";

      // Only redirect to series page if already enrolled
      if (
        message.includes("Already enrolled") ||
        message.includes("already enrolled")
      ) {
        await refreshUser();
        await queryClient.invalidateQueries({
          queryKey: ["user-enrolled-series", user?.id],
        });
        navigate(`/test-series/${series.slug || series.id}`);
      } else {
        // Show error to user instead of silently redirecting
        toast.error(`Enrollment failed: ${message}`);
      }
    } finally {
      setEnrollingId(null);
    }
  };

  // All tests (display-only enrichment: live/quiz badges + per-series stats)
  const { data: allTestsDirectory = [] } = useQuery({
    queryKey: ["tests-directory"],
    queryFn: async () => {
      const res = await getTests({ limit: 200 });
      return res?.data?.data || res?.data || [];
    },
    staleTime: 1000 * 60 * 5,
  });

  const liveDirectoryCount = allTestsDirectory.filter((t) =>
    checkIsLive(t),
  ).length;
  const quizDirectoryCount = allTestsDirectory.filter((t) =>
    checkIsQuiz(t),
  ).length;

  // Enrich series with dynamic active test counts and real types
  const seriesWithStats = useMemo(() => {
    return allSeries.map((series) => {
      const withStats = getSeriesTestStats(series, allTestsDirectory);
      return {
        ...withStats,
        totalTests: Number(
          withStats.totalTests ?? series.totalTests ?? series.total_tests ?? 0,
        ),
        freeTests: Number(
          withStats.freeTests ?? series.freeTests ?? series.free_tests ?? 0,
        ),
        liveTestsCount: allTestsDirectory.filter(
          (t) =>
            checkIsLive(t) &&
            String(t.seriesId || t.series_slug || t.seriesSlug || "") !== "" &&
            [series._id, series.id, series.slug, series.public_id]
              .filter(Boolean)
              .map(String)
              .includes(
                String(t.seriesId || t.series_slug || t.seriesSlug || ""),
              ),
        ).length,
        quizTestsCount: allTestsDirectory.filter(
          (t) =>
            checkIsQuiz(t) &&
            [series._id, series.id, series.slug, series.public_id]
              .filter(Boolean)
              .map(String)
              .includes(
                String(t.seriesId || t.series_slug || t.seriesSlug || ""),
              ),
        ).length,
      };
    });
  }, [allSeries, allTestsDirectory]);

  // Get enrolled series for logged-in users - check actual enrollment & attempts
  const enrolledSeries = useMemo(() => {
    if (!user) return [];

    const enrolledFromAll = seriesWithStats.filter((series) =>
      isEnrolled(series),
    );

    // Also include any series objects from userEnrolledSeries that might not be in seriesWithStats
    const knownKeys = new Set(
      enrolledFromAll.flatMap((s) =>
        [s.id, s._id, s.dbId, s.slug].filter(Boolean).map(String),
      ),
    );

    const additionalEnrolled = (
      Array.isArray(userEnrolledSeries) ? userEnrolledSeries : []
    )
      .filter((s) => {
        const keys = [s.id, s._id, s.dbId, s.slug].filter(Boolean).map(String);
        return !keys.some((k) => knownKeys.has(k));
      })
      .map((series) => ({
        ...series,
        totalTests: Number(series.totalTests || series.total_tests || 0),
        freeTests: Number(series.freeTests || series.free_tests || 0),
      }));

    return [...enrolledFromAll, ...additionalEnrolled];
  }, [user, seriesWithStats, userEnrolledSeries, isEnrolled]);

  // Get new/recent series for recommendations (logged-in users)
  const newSeriesForYou = useMemo(() => {
    if (!user) return [];
    // Filter out enrolled series and return newest ones
    return seriesWithStats.filter((series) => !isEnrolled(series)).slice(0, 4);
  }, [user, seriesWithStats, isEnrolled]);

  // Get popular series (sorted by admin order, respecting pinning)
  const _popularSeries = useMemo(() => {
    return [...seriesWithStats]
      .sort((a, b) => {
        // Pinned items always first
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        // For all items (pinned and non-pinned), sort by admin order first
        const orderDiff = (a.order || 0) - (b.order || 0);
        if (orderDiff !== 0) return orderDiff;
        // If same order, sort by popularity as secondary
        return (b.users || 0) - (a.users || 0);
      })
      .slice(0, 8);
  }, [seriesWithStats]);

  // Filter and sort series for the grid
  const filteredSeries = useMemo(() => {
    let result = [...seriesWithStats];

    // If user is logged in, filter out enrolled test series from this section
    if (user) {
      result = result.filter((series) => !isEnrolled(series));
    }

    // Filter by search
    if (searchQuery) {
      result = result.filter(
        (s) =>
          s.title?.toLowerCase().includes(searchQuery.toLowerCase()) ||
          s.category?.toLowerCase().includes(searchQuery.toLowerCase()),
      );
    }

    // Filter by category
    if (selectedCategory !== "All") {
      result = result.filter(
        (s) => (s.categoryName || s.category) === selectedCategory,
      );
    }

    // Filter: free tests only
    if (freeOnly) {
      result = result.filter(
        (s) => (s.freeTests || 0) > 0 || s.isPro === false,
      );
    }

    // Filter: Hindi language series
    if (hindiOnly) {
      result = result.filter((s) => {
        const langs = s.languages || s.language;
        if (Array.isArray(langs))
          return langs.some((l) => String(l).toLowerCase().includes("hi"));
        if (typeof langs === "string")
          return langs.toLowerCase().includes("hi");
        return false;
      });
    }

    // Sort - admin order is respected for all items, then secondary sorting
    if (sortBy === "custom") {
      result.sort((a, b) => {
        // Pinned items always first
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        // Sort strictly by admin order
        return (a.order || 0) - (b.order || 0);
      });
    } else if (sortBy === "popular") {
      result.sort((a, b) => {
        // Pinned items always first
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        // Admin order first for all items
        const orderDiff = (a.order || 0) - (b.order || 0);
        if (orderDiff !== 0) return orderDiff;
        // Secondary sort by popularity
        return (b.users || 0) - (a.users || 0);
      });
    } else if (sortBy === "rating") {
      result.sort((a, b) => {
        // Pinned items always first
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        // Admin order first for all items
        const orderDiff = (a.order || 0) - (b.order || 0);
        if (orderDiff !== 0) return orderDiff;
        // Secondary sort by rating
        return (b.rating || 0) - (a.rating || 0);
      });
    } else if (sortBy === "tests") {
      result.sort((a, b) => {
        // Pinned items always first
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        // Admin order first for all items
        const orderDiff = (a.order || 0) - (b.order || 0);
        if (orderDiff !== 0) return orderDiff;
        // Secondary sort by total tests
        return (b.totalTests || 0) - (a.totalTests || 0);
      });
    }

    return result;
  }, [
    searchQuery,
    selectedCategory,
    sortBy,
    freeOnly,
    hindiOnly,
    seriesWithStats,
    user,
  ]);

  // Group series by category for browse section
  const seriesByCategory = useMemo(() => {
    const grouped = {};
    seriesWithStats.forEach((series) => {
      const categoryKey = series.categoryName || series.category;
      if (!grouped[categoryKey]) {
        grouped[categoryKey] = [];
      }
      grouped[categoryKey].push(series);
    });
    return grouped;
  }, [seriesWithStats]);

  if (loading) {
    return (
      <div className="relative min-h-screen bg-[#F5F7FB] dark:bg-slate-950 overflow-hidden">
        <Helmet>
          <title>Test Series | Trstprep</title>
        </Helmet>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(100,116,139,0.22)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(148,163,184,0.14)_1px,transparent_1px)] [background-size:18px_18px]"
        />
        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-10 space-y-6">
          <div className="rounded-2xl bg-slate-900/90 dark:bg-slate-900 border border-indigo-900/40 p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-2">
              <div className="h-3 w-28 rounded skeleton-enhanced opacity-70" />
              <span className="text-xs font-medium text-indigo-200/80 ml-auto">
                Loading test series...
              </span>
            </div>
            <div className="h-7 w-56 rounded-lg skeleton-enhanced opacity-60" />
            <div className="h-4 w-80 max-w-full rounded skeleton-enhanced opacity-50" />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[1, 2, 3].map((i, idx) => (
              <div
                key={i}
                style={{ "--card-index": idx }}
                className="card-enter bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-3 shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <div className="w-10 h-10 rounded-xl skeleton-enhanced" />
                  <div className="h-5 w-14 rounded-full skeleton-enhanced" />
                </div>
                <div className="h-5 w-4/5 skeleton-enhanced" />
                <div className="h-4 w-3/5 skeleton-enhanced" />
                <div className="h-2 w-full rounded-full skeleton-enhanced" />
                <div className="h-9 w-full rounded-xl skeleton-enhanced" />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen bg-[#F5F7FB] dark:bg-slate-950 page-transition fade-in">
      <Helmet>
        <title>Test Series | Trstprep</title>
        <meta
          name="description"
          content="Explore full-length mock test series, live tests, and previous year papers across SSC, Railways, Banking, and UPSC."
        />
      </Helmet>

      {/* Subtle Small Dot-Matrix Background */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(100,116,139,0.22)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(148,163,184,0.14)_1px,transparent_1px)] [background-size:18px_18px]"
      />

      {/* Breadcrumb */}
      <div className="relative z-10 hidden sm:block bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm border-b border-slate-200/70 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Breadcrumb
            items={[
              { label: "Home", path: "/" },
              { label: "Test Series", path: "/test-series" },
            ]}
          />
        </div>
      </div>

      {/* Animated Aurora & Constellation Hero Header (Compact) */}
      <header className="relative z-10 bg-gradient-to-br from-slate-900 via-indigo-900 to-teal-950 bg-[length:220%_220%] animate-gradient-flow motion-reduce:animate-none border-b border-indigo-800/40 overflow-hidden py-3.5 sm:py-5">
        <HeroBackdrop />

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-6">
            <div className="flex-1 min-w-0 animate-slide-in-right motion-reduce:animate-none">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-indigo-200/90 mb-0.5">
                Mock Test Directory
              </p>
              <h1 className="text-xl sm:text-2xl lg:text-[28px] font-bold text-white mb-1 tracking-tight leading-tight">
                {user ? "Your Exam Path" : "Find Your Exam"}
              </h1>
              <p className="text-indigo-100/80 text-xs sm:text-sm mb-3 max-w-2xl leading-snug">
                {user
                  ? `Continue preparation across ${enrolledSeries.length} enrolled test series with detailed analytics.`
                  : "Comprehensive test preparation platform for all major competitive exams."}
              </p>

              <SearchBox
                placeholder="Search exams, series, or topics..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onClear={() => setSearchQuery("")}
                compact={true}
                containerClass="max-w-md"
              />
            </div>

            <div className="hidden md:grid grid-cols-2 gap-2 lg:w-full max-w-[350px] animate-slide-in-up motion-reduce:animate-none shrink-0">
              {[
                {
                  icon: Zap,
                  label: "Instant Result",
                  box: "bg-amber-400/20 text-amber-200 border-amber-300/25",
                },
                {
                  icon: BarChart2,
                  label: "AI Analytics",
                  box: "bg-sky-400/20 text-sky-200 border-sky-300/25",
                },
                {
                  icon: Radio,
                  label: "2 Languages",
                  box: "bg-teal-400/20 text-teal-200 border-teal-300/25",
                },
                {
                  icon: Target,
                  label: "Target Based",
                  box: "bg-indigo-400/20 text-indigo-200 border-indigo-300/25",
                },
              ].map((feature, i) => (
                <div
                  key={i}
                  className="bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/15 px-2.5 py-2 rounded-xl flex items-center gap-2 transition-all duration-200 hover:-translate-y-0.5"
                >
                  <div
                    className={`${feature.box} border p-1.5 rounded-lg shrink-0`}
                  >
                    <feature.icon className="w-3.5 h-3.5" />
                  </div>
                  <span className="text-white font-semibold text-xs truncate">
                    {feature.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </header>

      <div className="relative z-10 max-w-7xl mx-auto px-3 sm:px-4 pt-5 sm:pt-6 pb-8">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_290px] gap-6">
          {/* MAIN CONTENT */}
          <div className="space-y-5 sm:space-y-6 min-w-0">
            {/* LOGGED-IN USER: Enrolled Test Series */}
            {user && (
              <ScrollReveal direction="up" delay={0.04} distance={18}>
                <section className="relative overflow-hidden bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
                  <div className="bg-gradient-to-r from-indigo-50/80 via-sky-50/55 to-indigo-50/50 dark:from-indigo-950/35 dark:via-sky-950/20 dark:to-indigo-950/25 px-3.5 sm:px-5 py-3 sm:py-3.5 border-b border-indigo-100/70 dark:border-slate-800 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                        <CheckCircle className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                            Enrolled Test Series
                          </h2>
                          <span className="bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50 text-[10px] sm:text-xs font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0">
                            {enrolledSeries.length} Enrolled
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          Your active test series & progress tracker
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 sm:gap-2 ml-auto sm:ml-0 shrink-0">
                      {enrolledSeries.length > 0 && (
                        <div
                          role="group"
                          aria-label="Enrolled test series layout"
                          className="inline-flex items-center bg-white/90 dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700/70 rounded-lg p-0.5 gap-0.5"
                        >
                          {[
                            {
                              id: "scroll",
                              label: "Scroll",
                              Icon: GalleryHorizontal,
                            },
                            {
                              id: "grid",
                              label: "Grid",
                              Icon: LayoutGrid,
                            },
                            {
                              id: "list",
                              label: "List",
                              Icon: List,
                            },
                          ].map(({ id, label, Icon }) => {
                            const active = enrolledViewMode === id;
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => setEnrolledViewMode(id)}
                                aria-pressed={active}
                                title={`Show enrolled series in ${label.toLowerCase()} view`}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                                  active
                                    ? "bg-indigo-600 text-white shadow-2xs"
                                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/70"
                                }`}
                              >
                                <Icon
                                  className="w-3.5 h-3.5"
                                  aria-hidden="true"
                                />
                                <span className="hidden sm:inline">
                                  {label}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <Link
                        to="/analysis"
                        aria-label="View Progress"
                        className="text-[11px] sm:text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 bg-indigo-50/80 dark:bg-indigo-950/40 hover:bg-indigo-100/80 dark:hover:bg-indigo-900/50 border border-indigo-200/60 dark:border-indigo-800/50 px-2 sm:px-2.5 py-1 rounded-lg flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap"
                      >
                        <span className="sm:hidden">Progress</span>
                        <span className="hidden sm:inline">View Progress</span>
                        <ArrowRight
                          className="w-3 h-3 sm:w-3.5 sm:h-3.5"
                          aria-hidden="true"
                        />
                      </Link>
                    </div>
                  </div>

                  <div className="p-3.5 sm:p-4">
                    {loadingEnrolled && enrolledSeries.length === 0 ? (
                      <div className="flex gap-3 overflow-x-auto pb-1.5 scrollbar-hide">
                        {[1, 2, 3].map((i, idx) => (
                          <div
                            key={i}
                            style={{ "--card-index": idx }}
                            className="card-enter bg-slate-50/80 dark:bg-slate-800/45 rounded-xl border border-slate-200/75 dark:border-slate-700 p-3 w-60 sm:w-64 shrink-0 space-y-2"
                          >
                            <div className="flex items-center gap-2.5">
                              <div className="w-8 h-8 rounded-lg skeleton-enhanced shrink-0" />
                              <div className="flex-1 space-y-1.5">
                                <div className="h-3.5 skeleton-enhanced w-3/4" />
                                <div className="h-2.5 skeleton-enhanced w-1/2" />
                              </div>
                            </div>
                            <div className="h-1.5 rounded-full skeleton-enhanced" />
                            <div className="h-7 rounded-lg skeleton-enhanced" />
                          </div>
                        ))}
                      </div>
                    ) : enrolledSeries.length > 0 ? (
                      <div
                        className={`relative z-10 ${
                          enrolledViewMode === "grid"
                            ? "grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3.5 sm:gap-4"
                            : enrolledViewMode === "list"
                              ? "space-y-2.5"
                              : "flex gap-3 sm:gap-4 overflow-x-auto pb-2 scrollbar-hide"
                        }`}
                      >
                        {enrolledSeries.map((series, idx) => {
                          const userAttemptedTests =
                            getSeriesAttemptCount(series);
                          const progress =
                            series.totalTests > 0
                              ? Math.round(
                                  (userAttemptedTests / series.totalTests) *
                                    100,
                                )
                              : 0;
                          const styles = getCategoryStyles(
                            series.categoryName || series.category,
                          );
                          const rawCat = String(
                            series.categoryName || series.category || "",
                          );
                          const categoryLabel =
                            rawCat.toLowerCase() === "railways" ||
                            rawCat.toLowerCase() === "railway"
                              ? "Railway"
                              : rawCat;
                          const targetHref = `/test-series/${series.slug || series.id || series._id}`;
                          const progressBadgeClass =
                            progress >= 70
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200/70 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800/50"
                              : progress >= 40
                                ? "bg-amber-50 text-amber-700 border-amber-200/70 dark:bg-amber-950/30 dark:text-amber-400 dark:border-amber-800/50"
                                : "bg-indigo-50 text-indigo-700 border-indigo-200/70 dark:bg-indigo-950/30 dark:text-indigo-400 dark:border-indigo-800/50";
                          const progressFillClass =
                            progress >= 70
                              ? "bg-emerald-500"
                              : progress >= 40
                                ? "bg-amber-500"
                                : "bg-indigo-500";

                          if (enrolledViewMode === "list") {
                            return (
                              <Link
                                key={`${enrolledViewMode}-${series._id || series.id}`}
                                to={targetHref}
                                style={{ "--card-index": Math.min(idx, 8) }}
                                className="card-enter card-hover-lift cursor-card group flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 sm:px-4 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/70 hover:border-indigo-300 dark:hover:border-indigo-500/50 hover:shadow-xs transition-all duration-150"
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  <div
                                    className={`w-9 h-9 rounded-lg border flex items-center justify-center text-lg shrink-0 ${styles.iconBox}`}
                                  >
                                    {series.icon ||
                                      getCategoryEmoji(
                                        series.categoryName || series.category,
                                      )}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <h3
                                      className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors"
                                      title={series.title}
                                    >
                                      {series.title}
                                    </h3>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate capitalize tabular-nums">
                                      {categoryLabel} • {userAttemptedTests}/
                                      {series.totalTests || 0} completed
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-3 sm:gap-4 shrink-0">
                                  <div className="flex-1 sm:w-32">
                                    <div className="flex items-center justify-between gap-2 mb-1">
                                      <span className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">
                                        Progress
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold font-mono tabular-nums border ${progressBadgeClass}`}
                                      >
                                        {progress}%
                                      </span>
                                    </div>
                                    <div className="h-1.5 bg-slate-200/80 dark:bg-slate-700 rounded-full overflow-hidden">
                                      <div
                                        className={`h-full rounded-full transition-all duration-500 ${progressFillClass}`}
                                        style={{ width: `${progress}%` }}
                                      />
                                    </div>
                                  </div>
                                  <span className="px-3 py-1.5 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/50 group-hover:bg-indigo-600 group-hover:text-white group-hover:border-indigo-600 text-xs font-semibold rounded-lg inline-flex items-center gap-1 transition-colors whitespace-nowrap">
                                    <span>
                                      {progress > 0 ? "Continue" : "Start"}
                                    </span>
                                    <ArrowRight className="w-3.5 h-3.5" />
                                  </span>
                                </div>
                              </Link>
                            );
                          }

                          return (
                            <Link
                              key={`${enrolledViewMode}-${series._id || series.id}`}
                              to={targetHref}
                              style={{ "--card-index": Math.min(idx, 8) }}
                              className={`card-enter card-hover-lift cursor-card group relative bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-700/70 hover:border-indigo-300 dark:hover:border-indigo-500/50 hover:shadow-sm p-2.5 sm:p-3 cursor-pointer transition-all duration-200 overflow-hidden flex flex-col justify-between ${
                                enrolledViewMode === "grid"
                                  ? "w-full"
                                  : "flex-shrink-0 w-60 sm:w-64 max-w-[78vw]"
                              }`}
                            >
                              <div>
                                <div className="flex items-center gap-2.5 mb-2">
                                  <div
                                    className={`w-8 h-8 rounded-lg border flex items-center justify-center text-base shrink-0 ${styles.iconBox}`}
                                  >
                                    {series.icon ||
                                      getCategoryEmoji(
                                        series.categoryName || series.category,
                                      )}
                                  </div>
                                  <div className="flex-1 min-w-0">
                                    <h3
                                      className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-[13px] leading-snug truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors"
                                      title={series.title}
                                    >
                                      {series.title}
                                    </h3>
                                    <p
                                      className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate capitalize tabular-nums"
                                      title={
                                        series.categoryName ||
                                        series.category ||
                                        ""
                                      }
                                    >
                                      {categoryLabel} • {series.totalTests || 0}{" "}
                                      Tests
                                    </p>
                                  </div>
                                </div>

                                <div className="flex justify-between items-center gap-2 mb-1 text-[11px] tabular-nums">
                                  <span className="text-slate-500 dark:text-slate-400 font-medium truncate">
                                    {userAttemptedTests}/
                                    {series.totalTests || 0} completed
                                  </span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {progress === 100 && (
                                      <span className="text-emerald-600 dark:text-emerald-400 font-bold text-[10px] tracking-wide uppercase">
                                        Done
                                      </span>
                                    )}
                                    <span
                                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold font-mono border ${progressBadgeClass}`}
                                    >
                                      {progress}%
                                    </span>
                                  </div>
                                </div>

                                <div className="h-1.5 bg-slate-200/80 dark:bg-slate-700 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all duration-500 ${progressFillClass}`}
                                    style={{ width: `${progress}%` }}
                                  />
                                </div>
                              </div>

                              <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-slate-700/60">
                                <span className="w-full py-1.5 px-2.5 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/50 group-hover:bg-indigo-600 group-hover:text-white group-hover:border-indigo-600 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors">
                                  <span>
                                    {progress > 0
                                      ? "Continue Series"
                                      : "Start Practice"}
                                  </span>
                                  <ArrowRight className="w-3.5 h-3.5" />
                                </span>
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="text-center py-7 sm:py-9 px-4 max-w-md mx-auto">
                        <div className="w-11 h-11 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 mx-auto flex items-center justify-center mb-3 border border-indigo-200/60 dark:border-indigo-800/50">
                          <BookOpen className="w-5 h-5" />
                        </div>
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 mb-1">
                          No Enrolled Test Series Yet
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mb-4 leading-relaxed">
                          Enroll in any test series below to unlock full-length
                          tests, track topic-wise progress, and benchmark your
                          rank.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            const el =
                              document.getElementById("all-series-grid");
                            if (el) el.scrollIntoView({ behavior: "smooth" });
                          }}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs transition-colors cursor-pointer"
                        >
                          <Compass className="w-3.5 h-3.5" />
                          <span>Explore Test Series</span>
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              </ScrollReveal>
            )}

            {/* LOGGED-IN USER: Attempted Tests (Horizontal Scroll) */}
            {user && (
              <AttemptedTestsCarouselSection
                attempts={attemptRows}
                isLoading={loadingAttempts}
                onExploreClick={() => {
                  const el = document.getElementById("all-series-grid");
                  if (el) el.scrollIntoView({ behavior: "smooth" });
                }}
              />
            )}

            {/* Guest Promo Banner */}
            {!user && (
              <ScrollReveal direction="up" delay={0.04} distance={18}>
                <section className="card-hover-lift cursor-card relative overflow-hidden bg-gradient-to-r from-indigo-50/80 via-sky-50/55 to-teal-50/50 dark:from-slate-900 dark:via-indigo-950/25 dark:to-teal-950/20 rounded-2xl border border-indigo-200/70 dark:border-indigo-900/40 p-4 sm:p-5 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start sm:items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                        <CheckCircle className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-tight">
                          Enrolled Test Series & Progress Tracker
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                          Sign in to enroll in test series, track completion
                          percentage, and resume where you left off.
                        </p>
                      </div>
                    </div>
                    <Link
                      to="/login"
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs transition-colors shrink-0 cursor-pointer"
                    >
                      <span>Sign In to Track</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </section>
              </ScrollReveal>
            )}

            {/* Popular Test Series for GUEST */}
            {!user && filteredSeries.length > 0 && (
              <ScrollReveal direction="up" delay={0.08} distance={20}>
                <section
                  id="all-series-grid"
                  className="relative overflow-hidden bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm"
                >
                  <div className="bg-gradient-to-r from-amber-50/80 via-orange-50/45 to-indigo-50/45 dark:from-amber-950/25 dark:via-orange-950/15 dark:to-indigo-950/25 px-4 sm:px-5 py-3.5 border-b border-amber-100/70 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                        <Flame className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                            Popular Test Series
                          </h2>
                          <span className="bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50 text-[10px] font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0">
                            {filteredSeries.length} Series
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          High-yield mock tests & previous year papers
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 sm:p-5">
                    <div className="relative z-10 flex items-stretch gap-3 sm:gap-4 overflow-x-auto pb-2 scrollbar-hide">
                      {filteredSeries.map((series, idx) => (
                        <TestSeriesCard
                          key={series._id}
                          series={series}
                          user={user}
                          index={idx}
                          onEnroll={handleEnrollSeries}
                        />
                      ))}
                    </div>
                  </div>
                </section>
              </ScrollReveal>
            )}

            {/* LIVE TESTS & QUIZZES - Two Column Layout */}
            {(liveTests.length > 0 || freeQuizzes.length > 0) && (
              <ScrollReveal direction="up" delay={0.08} distance={20}>
                <section className="relative overflow-hidden bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
                  <div className="bg-gradient-to-r from-rose-50/75 via-amber-50/45 to-sky-50/55 dark:from-rose-950/30 dark:via-slate-900/80 dark:to-sky-950/25 px-4 sm:px-5 py-3.5 border-b border-rose-100/70 dark:border-slate-800 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200/70 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                        <Radio className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                          Live Tests & Quizzes
                        </h2>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          Real-time competitive exam simulation
                        </p>
                      </div>
                    </div>
                    <Link
                      to="/live-tests"
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 px-2.5 py-1 rounded-lg hover:bg-indigo-50/80 dark:hover:bg-indigo-950/40 flex items-center gap-1 transition-colors shrink-0"
                    >
                      <span>View All</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>

                  <div className="p-4 sm:p-5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-6">
                      {/* Live Tests Column */}
                      <div>
                        <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-100 dark:border-slate-800">
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full bg-rose-500 shrink-0"
                          />
                          <h3 className="font-semibold text-slate-800 dark:text-slate-200 text-xs sm:text-sm">
                            Live Tests
                          </h3>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 ml-auto">
                            {liveTests.length}
                          </span>
                        </div>
                        <div className="space-y-3">
                          {liveTests.length > 0 ? (
                            liveTests.map((test, idx) => {
                              const series = seriesWithStats.find(
                                (s) =>
                                  String(s._id) === String(test.seriesId) ||
                                  String(s.id) === String(test.seriesId),
                              );
                              return (
                                <Link
                                  key={test._id || test.id}
                                  to={`/test/${series?.slug || series?._id || series?.id || test.seriesId}/${test.slug || test._id || test.id}`}
                                  style={{ "--card-index": Math.min(idx, 4) }}
                                  className="card-enter card-hover-lift cursor-card block p-3.5 sm:p-4 rounded-xl border hover:shadow-sm transition-all cursor-pointer group bg-rose-50/35 dark:bg-rose-950/15 hover:bg-white dark:hover:bg-slate-800 border-rose-200/60 dark:border-rose-900/40 hover:border-rose-300 dark:hover:border-rose-700/60"
                                >
                                  <div className="flex justify-between items-center mb-2">
                                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/60">
                                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                                      LIVE
                                    </span>
                                    <span
                                      className={`px-2 py-0.5 text-[10px] font-semibold rounded-md border ${
                                        test.type === "Free" || !test.isPro
                                          ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200/70 dark:border-emerald-800/50"
                                          : "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200/70 dark:border-amber-800/50"
                                      }`}
                                    >
                                      {test.type === "Free" || !test.isPro
                                        ? "FREE"
                                        : "PRO"}
                                    </span>
                                  </div>
                                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm mb-2 line-clamp-1 group-hover:text-rose-600 dark:group-hover:text-rose-400 transition-colors">
                                    {test.title}
                                  </h3>
                                  <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 mb-3 tabular-nums">
                                    <span className="flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                                      <Clock className="w-3 h-3 text-rose-400" />
                                      {test.duration || 60} mins
                                    </span>
                                    <span className="flex items-center gap-1">
                                      <Users className="w-3 h-3" />
                                      {test.totalQuestions || 100} Qs
                                    </span>
                                  </div>
                                  <span className="block w-full py-2 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/50 group-hover:bg-rose-600 group-hover:text-white group-hover:border-rose-600 text-xs font-semibold rounded-lg text-center transition-colors">
                                    Register Now
                                  </span>
                                </Link>
                              );
                            })
                          ) : (
                            <div className="text-center py-8 bg-slate-50/70 dark:bg-slate-800/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-700/70">
                              <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm">
                                No live tests currently
                              </p>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Free Quizzes Column */}
                      <div>
                        <div className="flex items-center gap-2 pb-2 mb-3 border-b border-slate-100 dark:border-slate-800">
                          <span
                            aria-hidden="true"
                            className="w-2 h-2 rounded-full bg-sky-500 shrink-0"
                          />
                          <h3 className="font-semibold text-slate-800 dark:text-slate-200 text-xs sm:text-sm">
                            Free Quizzes
                          </h3>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 ml-auto">
                            {freeQuizzes.length}
                          </span>
                        </div>
                        <div className="space-y-3">
                          {freeQuizzes.length > 0 ? (
                            freeQuizzes.map((test, idx) => {
                              const series = seriesWithStats.find(
                                (s) =>
                                  String(s._id) === String(test.seriesId) ||
                                  String(s.id) === String(test.seriesId),
                              );
                              const quizSeriesSlug =
                                series?.slug ||
                                series?._id ||
                                series?.id ||
                                test.seriesSlug ||
                                test.seriesId ||
                                (test.sourceTable === "quizzes"
                                  ? "quizzes"
                                  : "series");
                              const quizIdentifier =
                                test.slug || test._id || test.id;
                              const quizHref =
                                test.sourceTable === "quizzes"
                                  ? `/catalog-quiz/${encodeURIComponent(quizIdentifier)}`
                                  : `/test/${quizSeriesSlug}/${quizIdentifier}`;
                              const questionCount =
                                test.totalQuestions ??
                                test.questionCount ??
                                (Array.isArray(test.questionIds)
                                  ? test.questionIds.length
                                  : 0);
                              return (
                                <Link
                                  key={`${test.sourceTable || "test"}-${test._id || test.id}`}
                                  to={quizHref}
                                  style={{ "--card-index": Math.min(idx, 4) }}
                                  className="card-enter card-hover-lift cursor-card block p-3.5 sm:p-4 rounded-xl border hover:shadow-sm transition-all cursor-pointer group bg-sky-50/35 dark:bg-sky-950/15 hover:bg-white dark:hover:bg-slate-800 border-sky-200/60 dark:border-sky-900/40 hover:border-sky-300 dark:hover:border-sky-700/60"
                                >
                                  <div className="flex justify-between items-center mb-2">
                                    <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/60">
                                      QUIZ
                                    </span>
                                    <span className="px-2 py-0.5 text-[10px] font-semibold rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/60">
                                      FREE
                                    </span>
                                  </div>
                                  <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm mb-2 line-clamp-1 group-hover:text-sky-700 dark:group-hover:text-sky-400 transition-colors">
                                    {test.title}
                                  </h3>
                                  <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 mb-3 tabular-nums">
                                    <span className="flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                                      <Clock className="w-3 h-3 text-sky-500" />
                                      {test.duration || 15} mins
                                    </span>
                                    <span className="flex items-center gap-1">
                                      <Users className="w-3 h-3" />
                                      {questionCount} Qs
                                    </span>
                                  </div>
                                  <span className="block w-full py-2 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/50 group-hover:bg-sky-600 group-hover:text-white group-hover:border-sky-600 text-xs font-semibold rounded-lg text-center transition-colors">
                                    Start Quiz
                                  </span>
                                </Link>
                              );
                            })
                          ) : (
                            <div className="text-center py-8 bg-slate-50/70 dark:bg-slate-800/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-700/70">
                              <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm">
                                No quizzes currently
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              </ScrollReveal>
            )}

            {/* LOGGED-IN USER: Recommended for You */}
            {user && newSeriesForYou.length > 0 && (
              <ScrollReveal direction="up" delay={0.1} distance={20}>
                <section className="relative overflow-hidden bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
                  <div className="bg-gradient-to-r from-teal-50/80 via-sky-50/55 to-indigo-50/55 dark:from-teal-950/30 dark:via-sky-950/25 dark:to-indigo-950/25 px-4 sm:px-5 py-3.5 border-b border-teal-100/70 dark:border-slate-800 flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800/50 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                          Recommended for You
                        </h2>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          Tailored series based on your interests
                        </p>
                      </div>
                    </div>
                    <Link
                      to="/test-series"
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 px-2.5 py-1 rounded-lg hover:bg-indigo-50/80 dark:hover:bg-indigo-950/40 flex items-center gap-1 transition-colors shrink-0"
                    >
                      <span>Explore More</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>

                  <div className="p-4 sm:p-5">
                    <div className="relative z-10 flex items-stretch gap-3 sm:gap-4 overflow-x-auto pb-2 scrollbar-hide">
                      {newSeriesForYou.map((series, idx) => (
                        <TestSeriesCard
                          key={series._id || series.id}
                          series={series}
                          user={user}
                          index={idx}
                          onEnroll={handleEnrollSeries}
                        />
                      ))}
                    </div>
                  </div>
                </section>
              </ScrollReveal>
            )}

            {/* Popular Test Series for LOGGED-IN USERS */}
            {user && filteredSeries.length > 0 && (
              <ScrollReveal direction="up" delay={0.12} distance={20}>
                <section
                  id="all-series-grid"
                  className="relative overflow-hidden bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm"
                >
                  <div className="bg-gradient-to-r from-amber-50/80 via-orange-50/45 to-indigo-50/45 dark:from-amber-950/25 dark:via-orange-950/15 dark:to-indigo-950/25 px-4 sm:px-5 py-3.5 border-b border-amber-100/70 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/50 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                        <Flame className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                            Popular Test Series
                          </h2>
                          <span className="bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50 text-[10px] font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0">
                            {filteredSeries.length} Series
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          High-yield mock tests & previous year papers
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 sm:p-5">
                    <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
                      <label className="flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-300">
                        Sort
                        <select
                          value={sortBy}
                          onChange={(e) => setSortBy(e.target.value)}
                          aria-label="Sort test series"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-semibold text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 cursor-pointer"
                        >
                          <option value="custom">Recommended</option>
                          <option value="popular">Most popular</option>
                          <option value="rating">Top rated</option>
                          <option value="tests">Most tests</option>
                        </select>
                      </label>
                      <button
                        type="button"
                        onClick={() => setFreeOnly((v) => !v)}
                        aria-pressed={freeOnly}
                        title="Show only series with free tests"
                        className={`px-2.5 py-1.5 rounded-lg border font-semibold transition-colors cursor-pointer ${
                          freeOnly
                            ? "bg-emerald-600 border-emerald-600 text-white"
                            : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                        }`}
                      >
                        Free tests only
                      </button>
                      <button
                        type="button"
                        onClick={() => setHindiOnly((v) => !v)}
                        aria-pressed={hindiOnly}
                        title="Show only Hindi-medium series"
                        className={`px-2.5 py-1.5 rounded-lg border font-semibold transition-colors cursor-pointer ${
                          hindiOnly
                            ? "bg-indigo-600 border-indigo-600 text-white"
                            : "bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                        }`}
                      >
                        Hindi only
                      </button>
                      <span className="ml-auto text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">
                        {liveDirectoryCount} live • {quizDirectoryCount} quizzes
                        in directory
                      </span>
                    </div>
                    <div className="relative z-10 flex items-stretch gap-3 sm:gap-4 overflow-x-auto pb-2 scrollbar-hide">
                      {filteredSeries.map((series, idx) => (
                        <TestSeriesCard
                          key={series._id}
                          series={series}
                          user={user}
                          index={idx}
                          onEnroll={handleEnrollSeries}
                        />
                      ))}
                    </div>
                  </div>
                </section>
              </ScrollReveal>
            )}

            {/* Browse by Category - FOR ALL USERS */}
            <ScrollReveal direction="up" delay={0.14} distance={20}>
              <section className="relative overflow-hidden bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm">
                <div className="bg-gradient-to-r from-sky-50/80 via-indigo-50/55 to-teal-50/55 dark:from-sky-950/35 dark:via-indigo-950/25 dark:to-teal-950/25 px-4 sm:px-5 py-3.5 border-b border-sky-100/70 dark:border-slate-800 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/50 flex items-center justify-center text-sky-600 dark:text-sky-400 shrink-0">
                      <FolderOpen className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 leading-tight truncate">
                        Browse by Category
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        Targeted test series grouped by exam category
                      </p>
                    </div>
                  </div>
                  <span className="bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/50 text-[10px] sm:text-xs font-semibold px-2.5 py-0.5 rounded-full whitespace-nowrap tabular-nums shrink-0">
                    {Object.keys(seriesByCategory).length} Categories
                  </span>
                </div>

                <div className="p-4 sm:p-5">
                  <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                    {Object.entries(seriesByCategory).map(
                      ([category, series], idx) => {
                        const styles = getCategoryStyles(category);
                        return (
                          <div
                            key={category}
                            style={{ "--card-index": Math.min(idx, 8) }}
                            className={`card-enter card-hover-lift cursor-card group relative bg-slate-50/80 dark:bg-slate-800/45 hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-700/70 ${styles.hoverBorder} p-4 hover:shadow-sm transition-all duration-200 flex flex-col justify-between overflow-hidden`}
                          >
                            <div>
                              <div className="flex items-center justify-between mb-3">
                                <div className="flex items-center gap-2.5 sm:gap-3">
                                  <div
                                    className={`w-10 h-10 sm:w-11 sm:h-11 rounded-xl border flex items-center justify-center text-lg sm:text-xl transition-transform duration-200 group-hover:scale-105 ${styles.iconBox}`}
                                  >
                                    {getCategoryEmoji(category)}
                                  </div>
                                  <div>
                                    <h3 className="font-bold text-slate-900 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors text-sm sm:text-base">
                                      {category}
                                    </h3>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium tabular-nums">
                                      {series.length} Series Available
                                    </p>
                                  </div>
                                </div>
                              </div>

                              <div className="space-y-2 mb-3.5">
                                {series.slice(0, 3).map((s) => (
                                  <Link
                                    key={s._id}
                                    to={`/test-series/${s.slug || s._id}`}
                                    className="group/link flex items-center justify-between px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900/75 border border-slate-200/80 dark:border-slate-700/60 hover:border-indigo-300/80 dark:hover:border-indigo-500/50 hover:shadow-2xs text-slate-700 dark:text-slate-200 hover:text-indigo-600 dark:hover:text-indigo-400 transition-all duration-150"
                                  >
                                    <span
                                      className="text-xs sm:text-sm font-medium truncate pr-3"
                                      title={s.title}
                                    >
                                      {s.title}
                                    </span>
                                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 group-hover/link:text-indigo-500 group-hover/link:translate-x-0.5 transition-all flex-shrink-0" />
                                  </Link>
                                ))}
                              </div>
                            </div>

                            {series.length > 3 && (
                              <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/60 flex items-center">
                                <button
                                  onClick={() => {
                                    setSelectedCategory(category);
                                    window.scrollTo({
                                      top: 0,
                                      behavior: "smooth",
                                    });
                                  }}
                                  className={`text-[11px] sm:text-xs font-semibold flex items-center gap-1.5 transition-all ${styles.accentText} hover:underline cursor-pointer`}
                                >
                                  <span>+{series.length - 3} more series</span>
                                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      },
                    )}
                  </div>
                </div>
              </section>
            </ScrollReveal>
          </div>

          {/* RIGHT SIDEBAR */}
          <aside className="hidden lg:block space-y-5 lg:sticky lg:top-24 lg:self-start">
            {/* Your Activity */}
            <ScrollReveal direction="up" delay={0.06} distance={18}>
              <div className="card-hover-lift cursor-card bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="bg-gradient-to-r from-indigo-50/75 via-sky-50/55 to-emerald-50/45 dark:from-indigo-950/30 dark:via-sky-950/25 dark:to-emerald-950/20 px-4 py-3 border-b border-indigo-100/70 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/50 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
                      <CheckCircle className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-none truncate">
                        Your Activity
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-none truncate">
                        Recent attempts
                      </p>
                    </div>
                  </div>
                  {attemptRows.length > 0 && (
                    <Link
                      to="/attempted-tests"
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                    >
                      View All →
                    </Link>
                  )}
                </div>

                <div className="p-3.5">
                  {user && attemptRows.length > 0 ? (
                    <div className="space-y-2">
                      {attemptRows.slice(0, 4).map((attempt, idx) => {
                        const rawDate = attempt.submittedAt || attempt.date;
                        const dateObj = rawDate ? new Date(rawDate) : null;
                        const timeLabel =
                          dateObj && !isNaN(dateObj)
                            ? dateObj.toLocaleDateString(undefined, {
                                month: "short",
                                day: "numeric",
                              })
                            : "Recently";
                        const accuracy =
                          attempt.accuracy !== null ? attempt.accuracy : null;
                        const accColor =
                          accuracy === null
                            ? "text-slate-500 dark:text-slate-400"
                            : accuracy >= 70
                              ? "text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200/70 dark:border-emerald-800/50"
                              : accuracy >= 40
                                ? "text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200/70 dark:border-amber-800/50"
                                : "text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border-rose-200/70 dark:border-rose-800/50";
                        return (
                          <div
                            key={attempt.id || attempt._id || idx}
                            className="flex items-center gap-2.5 p-2 rounded-xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-700/60 hover:bg-white dark:hover:bg-slate-800 transition-colors group"
                          >
                            <div className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/60 dark:border-emerald-800/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
                              <CheckCircle className="w-4 h-4" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p
                                className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors"
                                title={attempt.title || "Test Attempted"}
                              >
                                {attempt.title || "Test Attempted"}
                              </p>
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                                {timeLabel}
                              </p>
                            </div>
                            {accuracy !== null && (
                              <span
                                className={`text-[10px] font-bold font-mono tabular-nums px-1.5 py-0.5 rounded border ${accColor}`}
                              >
                                {accuracy}%
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-6 px-3 rounded-xl bg-slate-50/70 dark:bg-slate-800/30 border border-dashed border-slate-200 dark:border-slate-700/70 text-center">
                      <div className="w-9 h-9 mx-auto mb-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-800/50 flex items-center justify-center">
                        <CheckCircle className="w-4 h-4 text-indigo-500 dark:text-indigo-400" />
                      </div>
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {user ? "No attempts yet" : "Sign in to track activity"}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        {user
                          ? "Take a test to see your progress"
                          : "Login to see your journey"}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </ScrollReveal>

            {/* Why Trstprep Pro */}
            <ScrollReveal direction="up" delay={0.12} distance={18}>
              <div className="card-hover-lift cursor-card relative overflow-hidden bg-gradient-to-br from-slate-800 via-indigo-900 to-slate-900 border border-indigo-800/40 rounded-2xl shadow-sm p-5 text-white">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-10 -right-10 w-36 h-36 bg-indigo-400/20 rounded-full blur-2xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-8 -left-8 w-28 h-28 bg-amber-400/15 rounded-full blur-2xl"
                />
                <div className="relative">
                  <div className="flex items-center gap-2.5 mb-3">
                    <div className="w-8 h-8 rounded-lg bg-white/15 border border-white/15 backdrop-blur-sm flex items-center justify-center">
                      <Crown className="w-4 h-4 text-amber-300" />
                    </div>
                    <h3 className="text-sm font-bold">Why Trstprep Pro?</h3>
                  </div>
                  <ul className="space-y-2 text-xs text-indigo-100/90">
                    {[
                      "All premium test series",
                      "AI-powered analytics",
                      "8+ regional languages",
                      "Detailed solutions & rank predictor",
                    ].map((item, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <CheckCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0 text-teal-300" />
                        <span className="leading-snug">{item}</span>
                      </li>
                    ))}
                  </ul>
                  <Link
                    to="/pass"
                    className="mt-4 flex items-center justify-center gap-1.5 py-2.5 bg-white text-indigo-700 text-xs font-bold rounded-xl hover:bg-indigo-50 transition-colors shadow-xs"
                  >
                    Get Pro Pass
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </ScrollReveal>
          </aside>
        </div>
      </div>
    </div>
  );
}

export default memo(TestSeries);
