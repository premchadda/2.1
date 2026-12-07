import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import { useQueries } from "@tanstack/react-query";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  getTestSeries,
  getStudyMaterials,
  examAPI,
  testsAPI,
  fetchFromAPI,
} from "../../shared/lib/dataService";
import { SEO } from "../../shared/components";
import HeroSection from "./home/HeroSection";
import StatsSection from "./home/StatsSection";
import FeaturedExams from "./home/FeaturedExams";
const HomeSections = lazy(() => import("./home/HomeSections"));
import { useDraggableScroll } from "../../shared/hooks/useDraggableScroll";
import { checkIsLiveExpired } from "../../shared/utils/testClassification";
import { dedupeById } from "../../shared/utils/dedupeById";

const categoryThemes = {
  ssc: {
    gradient: "from-blue-500/10 via-indigo-500/5 to-transparent",
    borderHover: "hover:border-blue-500/60 dark:hover:border-blue-400",
    iconBg: "from-blue-500 to-indigo-600",
    accentText: "text-blue-600 dark:text-blue-400",
    pillBg:
      "bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800",
    tag: "CGL, CHSL, MTS & GD",
  },
  railways: {
    gradient: "from-emerald-500/10 via-teal-500/5 to-transparent",
    borderHover: "hover:border-emerald-500/60 dark:hover:border-emerald-400",
    iconBg: "from-emerald-500 to-teal-600",
    accentText: "text-emerald-600 dark:text-emerald-400",
    pillBg:
      "bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800",
    tag: "NTPC, Group D, ALP",
  },
  banking: {
    gradient: "from-amber-500/10 via-orange-500/5 to-transparent",
    borderHover: "hover:border-amber-500/60 dark:hover:border-amber-400",
    iconBg: "from-amber-500 to-orange-600",
    accentText: "text-amber-600 dark:text-amber-400",
    pillBg:
      "bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800",
    tag: "IBPS PO, SBI Clerk, RBI",
  },
  upsc: {
    gradient: "from-purple-500/10 via-pink-500/5 to-transparent",
    borderHover: "hover:border-purple-500/60 dark:hover:border-purple-400",
    iconBg: "from-purple-500 to-pink-600",
    accentText: "text-purple-600 dark:text-purple-400",
    pillBg:
      "bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-800",
    tag: "Civil Services, CDS, NDA",
  },
  defence: {
    gradient: "from-red-500/10 via-rose-500/5 to-transparent",
    borderHover: "hover:border-red-500/60 dark:hover:border-red-400",
    iconBg: "from-red-500 to-rose-600",
    accentText: "text-red-600 dark:text-red-400",
    pillBg:
      "bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800",
    tag: "AFCAT, CAPF, Agniveer",
  },
  teaching: {
    gradient: "from-cyan-500/10 via-sky-500/5 to-transparent",
    borderHover: "hover:border-cyan-500/60 dark:hover:border-cyan-400",
    iconBg: "from-cyan-500 to-sky-600",
    accentText: "text-cyan-600 dark:text-cyan-400",
    pillBg:
      "bg-cyan-50 dark:bg-cyan-900/30 text-cyan-700 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800",
    tag: "CTET, State TET, DSSSB",
  },
  default: {
    gradient: "from-brand-start/10 via-brand-end/5 to-transparent",
    borderHover: "hover:border-brand-start/60 dark:hover:border-indigo-400",
    iconBg: "from-brand-start to-brand-end",
    accentText: "text-brand-start dark:text-indigo-400",
    pillBg:
      "bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800",
    tag: "Full Length & Sectional Mocks",
  },
};

const CATEGORY_THEME_MATCHERS = [
  { match: (k) => k.includes("ssc") || k === "1", theme: categoryThemes.ssc },
  {
    match: (k) => k.includes("rail") || k.includes("rrb") || k === "2",
    theme: categoryThemes.railways,
  },
  {
    match: (k) => k.includes("bank") || k === "3",
    theme: categoryThemes.banking,
  },
  {
    match: (k) => k.includes("upsc") || k.includes("civil") || k === "4",
    theme: categoryThemes.upsc,
  },
  {
    match: (k) => k.includes("def") || k === "5",
    theme: categoryThemes.defence,
  },
  {
    match: (k) => k.includes("teach") || k === "6",
    theme: categoryThemes.teaching,
  },
];

const getCategoryTheme = (id) => {
  if (!id) return categoryThemes.default;
  const key = String(id).toLowerCase();
  const matched = CATEGORY_THEME_MATCHERS.find((m) => m.match(key));
  return matched
    ? matched.theme
    : categoryThemes[key] || categoryThemes.default;
};

function Home() {
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { ref: popularSeriesScrollRef } = useDraggableScroll();
  const { ref: studyMaterialsScrollRef } = useDraggableScroll();
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (isAuthenticated && location.pathname === "/") {
      navigate("/dashboard", { replace: true });
    }
  }, [navigate, isAuthenticated, location.pathname]);

  // One query per data source. A merged allSettled() query kept every
  // section in its skeleton until the slowest (or a retrying) endpoint
  // settled, so one failed API left the page pulsing forever. Independent
  // queries let each section resolve to data, empty, or an explicit
  // unavailable state on its own, and keepPreviousData preserves the last
  // successful payload across refetches and failures.
  const homeQueriesEnabled = !isAuthenticated;
  const homeQueryDefaults = {
    enabled: homeQueriesEnabled,
    staleTime: 5 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    retry: 1,
    placeholderData: (previousData) => previousData,
  };
  const [
    seriesQuery,
    materialsQuery,
    examsQuery,
    categoriesQuery,
    statsQuery,
    liveQuery,
    quizzesQuery,
    testimonialsQuery,
  ] = useQueries({
    queries: [
      {
        queryKey: ["home-catalog", "series", isAuthenticated],
        queryFn: () => getTestSeries({ retries: 1 }),
        ...homeQueryDefaults,
      },
      {
        queryKey: ["home-catalog", "materials", isAuthenticated],
        queryFn: () => getStudyMaterials({ retries: 1 }),
        ...homeQueryDefaults,
      },
      {
        queryKey: ["home-catalog", "exams", isAuthenticated],
        queryFn: () => examAPI.getExams(),
        ...homeQueryDefaults,
      },
      {
        queryKey: ["home-catalog", "categories", isAuthenticated],
        queryFn: () => examAPI.getCategories(),
        ...homeQueryDefaults,
      },
      {
        queryKey: ["home-catalog", "stats", isAuthenticated],
        queryFn: () => examAPI.getPublicStats(),
        ...homeQueryDefaults,
      },
      {
        queryKey: ["home-live", "live-tests", isAuthenticated],
        queryFn: () => testsAPI.getByTag("live-tests", { limit: 12 }),
        ...homeQueryDefaults,
      },
      {
        queryKey: ["home-live", "quizzes", isAuthenticated],
        queryFn: () => testsAPI.getByTag("quizzes", { limit: 12 }),
        ...homeQueryDefaults,
      },
      {
        queryKey: ["home-live", "testimonials", isAuthenticated],
        queryFn: () => fetchFromAPI("/api/testimonials?limit=3"),
        ...homeQueryDefaults,
      },
    ],
  });

  const sectionState = (query) => ({
    loading: homeQueriesEnabled && query.isPending,
    unavailable: homeQueriesEnabled && query.isError && !query.data,
    retry: query.refetch,
  });

  const testSeries = useMemo(
    () => dedupeById(seriesQuery.data),
    [seriesQuery.data],
  );
  const studyMaterials = useMemo(
    () => dedupeById(materialsQuery.data),
    [materialsQuery.data],
  );
  const featuredExams = useMemo(() => {
    const exams = examsQuery.data?.data?.data || [];
    return dedupeById(exams.filter((exam) => exam.isActive)).slice(0, 6);
  }, [examsQuery.data]);
  const examCategories = useMemo(
    () => dedupeById(categoriesQuery.data?.data?.data),
    [categoriesQuery.data],
  );
  const platformStats = useMemo(() => {
    const s = statsQuery.data?.data?.data;
    return {
      activeLearners: s?.activeLearners || 0,
      mockTests: s?.mockTests || 0,
      examsCovered: s?.examsCovered || 0,
      satisfaction: s?.satisfaction || null,
    };
  }, [statsQuery.data]);
  const liveTests = useMemo(() => {
    const raw = liveQuery.data?.data?.data || liveQuery.data?.data || [];
    return dedupeById(
      (Array.isArray(raw) ? raw : []).filter((t) => !checkIsLiveExpired(t)),
    ).slice(0, 3);
  }, [liveQuery.data]);
  const freeQuizzes = useMemo(() => {
    const raw = quizzesQuery.data?.data?.data || quizzesQuery.data?.data || [];
    return dedupeById(
      (Array.isArray(raw) ? raw : []).filter((q) => !checkIsLiveExpired(q)),
    ).slice(0, 3);
  }, [quizzesQuery.data]);
  const testimonials = useMemo(() => {
    const raw = testimonialsQuery.data?.data || testimonialsQuery.data || [];
    return dedupeById(raw, (t) => t?._id ?? t?.id ?? t?.name).slice(0, 3);
  }, [testimonialsQuery.data]);

  const liveTestsLoading =
    homeQueriesEnabled && (liveQuery.isPending || quizzesQuery.isPending);
  // True until the stats request settles. A stalled request stays pending
  // forever, so the stats UI must show a placeholder for that whole time
  // instead of the pre-fetch zeros.
  const statsLoading = homeQueriesEnabled && statsQuery.isPending;
  const testimonialsLoading = sectionState(testimonialsQuery).loading;
  const featuredExamsState = sectionState(examsQuery);
  const popularSeriesState = sectionState(seriesQuery);
  const examCategoriesState = sectionState(categoriesQuery);
  const liveTestsState = {
    loading: liveTestsLoading,
    unavailable:
      homeQueriesEnabled &&
      liveQuery.isError &&
      quizzesQuery.isError &&
      !liveQuery.data &&
      !quizzesQuery.data,
    retry: () => {
      liveQuery.refetch();
      quizzesQuery.refetch();
    },
  };

  // NOTE: the mouse-parallax listener that used to live here was moved into
  // HeroSection — its only consumer — where it writes transforms via refs and
  // triggers zero React re-renders. Previously it re-rendered this entire page
  // 10x/second whenever the cursor moved over it.

  // Prefetch /test-series for instant catalog nav. This used to append the
  // prefetch link during the first render, competing with the hero's own
  // critical resources on a cold load; defer it to idle time instead.
  useEffect(() => {
    let idleId = null;
    let timeoutId = null;
    let link = null;
    const prefetch = () => {
      link = document.createElement("link");
      link.rel = "prefetch";
      link.href = "/test-series";
      document.head.appendChild(link);
    };
    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(prefetch, { timeout: 3000 });
    } else {
      timeoutId = setTimeout(prefetch, 1000);
    }
    return () => {
      if (idleId !== null && window.cancelIdleCallback) {
        window.cancelIdleCallback(idleId);
      }
      if (timeoutId !== null) clearTimeout(timeoutId);
      link?.remove();
    };
  }, []);

  const categoryMap = useMemo(() => {
    const map = {};
    examCategories.forEach((cat) => {
      map[cat.id] = cat.label || cat.name;
    });
    return map;
  }, [examCategories]);

  const testSeriesWithStats = useMemo(() => {
    return testSeries.map((series) => ({
      ...series,
      totalTests: Number(series.totalTests || series.total_tests || 0),
      freeTests: Number(series.freeTests || series.free_tests || 0),
    }));
  }, [testSeries]);

  const popularSeries = useMemo(() => {
    return [...testSeriesWithStats]
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        const orderDiff = (a.order || 0) - (b.order || 0);
        if (orderDiff !== 0) return orderDiff;
        return (b.users || 0) - (a.users || 0);
      })
      .slice(0, isMobile ? 4 : 8);
  }, [testSeriesWithStats, isMobile]);

  const totalMockTestsCount = useMemo(() => {
    if (platformStats.mockTests > 0) return platformStats.mockTests;
    const seriesTestsSum = testSeriesWithStats.reduce(
      (sum, s) => sum + (Number(s.totalTests) || 0),
      0,
    );
    return seriesTestsSum > 0 ? seriesTestsSum : 0;
  }, [platformStats.mockTests, testSeriesWithStats]);

  const totalCategoriesCount = useMemo(() => {
    return examCategories.length > 0
      ? examCategories.length
      : platformStats.examsCovered > 0
        ? platformStats.examsCovered
        : 0;
  }, [examCategories, platformStats.examsCovered]);

  const totalActiveLearnersCount = useMemo(() => {
    if (platformStats.activeLearners > 0) return platformStats.activeLearners;
    const enrolledUsersSum = testSeriesWithStats.reduce((sum, s) => {
      const u =
        typeof s.users === "string"
          ? parseInt(s.users.replace(/[^\d]/g, "")) || 0
          : Number(s.users) || 0;
      return sum + u;
    }, 0);
    return enrolledUsersSum > 0 ? enrolledUsersSum : 0;
  }, [platformStats.activeLearners, testSeriesWithStats]);

  const getExamIcon = (categoryId) => {
    const icons = {
      ssc: "📝",
      railways: "🚂",
      banking: "💰",
      upsc: "🏛️",
      defence: "🎖️",
      teaching: "🎓",
      default: "📋",
    };
    return icons[categoryId] || icons.default;
  };

  const getSubjectEmoji = (subject) => {
    if (
      subject?.icon &&
      typeof subject.icon === "string" &&
      subject.icon.length <= 4
    ) {
      return subject.icon;
    }
    const key = (
      subject?.title ||
      subject?.name ||
      subject?.slug ||
      ""
    ).toLowerCase();
    if (
      key.includes("math") ||
      key.includes("quant") ||
      key.includes("arithmetic")
    )
      return "📐";
    if (
      key.includes("reason") ||
      key.includes("intel") ||
      key.includes("logic")
    )
      return "🧠";
    if (key.includes("eng") || key.includes("vocab") || key.includes("gramm"))
      return "📖";
    if (key.includes("physic")) return "⚛️";
    if (key.includes("chem")) return "🧪";
    if (key.includes("bio")) return "🧬";
    if (key.includes("hist")) return "🏛️";
    if (key.includes("geog")) return "🗺️";
    if (key.includes("polit") || key.includes("civic") || key.includes("const"))
      return "⚖️";
    if (key.includes("econ") || key.includes("financ") || key.includes("bank"))
      return "📊";
    if (key.includes("comp") || key.includes("it") || key.includes("tech"))
      return "💻";
    if (
      key.includes("affair") ||
      key.includes("news") ||
      key.includes("gk") ||
      key.includes("aware")
    )
      return "📰";
    if (key.includes("hindi")) return "📝";
    return subject?.icon || "📚";
  };
  return (
    <div className="page-transition fade-in">
      <SEO
        title="Home"
        description="Trstprep - Your trusted platform for test preparation, mock tests, and exam practice."
        keywords="exam preparation, mock test, SSC exam, Railway exam, mock test platform"
        path="/"
        breadcrumbs={[{ name: "Home", path: "/" }]}
      />
      <HeroSection
        user={user}
        isMobile={isMobile}
        statsLoading={statsLoading}
        popularSeries={popularSeries}
        studyMaterials={studyMaterials}
        totalMockTestsCount={totalMockTestsCount}
        totalCategoriesCount={totalCategoriesCount}
        getSubjectEmoji={getSubjectEmoji}
      />
      <FeaturedExams
        loading={featuredExamsState.loading}
        unavailable={featuredExamsState.unavailable}
        onRetry={featuredExamsState.retry}
        isMobile={isMobile}
        featuredExams={featuredExams}
        categoryMap={categoryMap}
        getExamIcon={getExamIcon}
      />

      <StatsSection
        loading={statsLoading}
        totalActiveLearnersCount={totalActiveLearnersCount}
        totalMockTestsCount={totalMockTestsCount}
        totalCategoriesCount={totalCategoriesCount}
      />
      <Suspense fallback={null}>
        <HomeSections
          examCategories={examCategories}
          featuredExams={featuredExams}
          liveTests={liveTests}
          freeQuizzes={freeQuizzes}
          liveTestsLoading={liveTestsLoading}
          liveTestsState={liveTestsState}
          popularSeries={popularSeries}
          popularSeriesState={popularSeriesState}
          examCategoriesState={examCategoriesState}
          studyMaterials={studyMaterials}
          testimonials={testimonials}
          testimonialsLoading={testimonialsLoading}
          isMobile={isMobile}
          user={user}
          totalMockTestsCount={totalMockTestsCount}
          totalCategoriesCount={totalCategoriesCount}
          totalActiveLearnersCount={totalActiveLearnersCount}
          categoryMap={categoryMap}
          getExamIcon={getExamIcon}
          getSubjectEmoji={getSubjectEmoji}
          getCategoryTheme={getCategoryTheme}
          popularSeriesScrollRef={popularSeriesScrollRef}
          studyMaterialsScrollRef={studyMaterialsScrollRef}
        />
      </Suspense>
    </div>
  );
}

export default Home;
