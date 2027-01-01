import { useState, useEffect, useMemo } from "react";
import { logger } from "@trstprep/shared-config";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  getTestSeries,
  getTests,
  getUserAnalytics,
  getTopPerformers,
  testsAPI,
  userAPI,
  getExams,
  aiAPI,
} from "../../shared/lib/dataService";
import { HeroBackdrop, ScrollReveal } from "../../shared/components";
import { getOnboardingPrefs } from "../../shared/lib/onboardingUtils";
import { useDraggableScroll } from "../../shared/hooks/useDraggableScroll";
import {
  isSeriesEnrolled,
  getNormalizedEnrolledSeries,
} from "../../shared/lib/enrollment";
import {
  getSeriesCompletedCount,
  getSeriesTestStats,
  seriesMatches,
} from "../../shared/lib/testSeriesStats";
import { handleAvatarError } from "../../shared/utils/avatarFallback.js";
import { getTestAccessType } from "../../shared/utils/entitlement.js";
import RecentActivity from "./RecentActivity";
import { historyAttemptId } from "../../shared/utils/resultNavigation.js";
import TopPerformers from "./TopPerformers";
import {
  checkIsLiveExpired,
  checkIsComingSoon,
  checkIsQuiz,
  checkIsLive,
  isPublishedCatalogTest,
  formatAvailabilityWindow,
  getLiveAvailabilityWindow,
} from "../../shared/utils/testClassification";
import {
  Radio,
  HelpCircle,
  BookOpen,
  Target,
  BarChartBig,
  ClipboardCheck,
  ArrowRight,
  Users,
  Clock,
  ChevronRight,
  Calendar,
  CheckCircle,
  Flame,
  Zap,
  Timer,
  RefreshCw,
  Brain,
  Sparkles,
  User,
  Crown,
  Bookmark,
} from "lucide-react";

import {
  getDashboardCache,
  setDashboardCache,
} from "../../shared/lib/dashboardCache";

// The private history API reports all completed submissions separately from
// its paginated history rows (which can also include created quiz templates).
const readCompletedAttemptTotal = (response) => {
  const total = response?.data?.completedAttemptTotal ?? response?.completedAttemptTotal;
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
};

function Dashboard() {
  const { user } = useAuth();
  const currentUserId = user?.id || user?._id || user?.email || null;

  return (
    <DashboardContent
      key={currentUserId == null ? "guest" : `user:${currentUserId}`}
      user={user}
      currentUserId={currentUserId}
    />
  );
}

function DashboardContent({ user, currentUserId }) {
  const cachedData = getDashboardCache(currentUserId);
  const isCacheValid = Boolean(cachedData);

  const [testSeries, setTestSeries] = useState(
    () => cachedData?.allSeries || [],
  );
  const [_tests, _setTests] = useState(() => cachedData?.allTests || []);
  const [allExams, setAllExams] = useState(() => cachedData?.examsData || []);
  const [attemptRows, setAttemptRows] = useState(
    () => cachedData?.attemptsData || [],
  );
  const [completedAttemptTotal, setCompletedAttemptTotal] = useState(
    () => readCompletedAttemptTotal(cachedData),
  );
  // An empty initial/cache array is not evidence of an empty account.
  const [attemptsStatus, setAttemptsStatus] = useState("loading");
  const [userEnrolledSeries, setUserEnrolledSeries] = useState(
    () => cachedData?.userEnrolledSeries || [],
  );
  const [loading, setLoading] = useState(() => !isCacheValid);
  const [analytics, setAnalytics] = useState(
    () => cachedData?.analyticsData || null,
  );
  const [topPerformers, setTopPerformers] = useState(
    () => cachedData?.topPerformers || [],
  );
  const [topPerformersLoading, setTopPerformersLoading] = useState(
    () => !isCacheValid,
  );
  const [liveTests, setLiveTests] = useState(() => cachedData?.liveTests || []);
  const [liveTestsLoading, setLiveTestsLoading] = useState(() => !isCacheValid);
  const [freeQuizzes, setFreeQuizzes] = useState(
    () => cachedData?.freeQuizzes || [],
  );
  const [freeQuizzesLoading, setFreeQuizzesLoading] = useState(
    () => !isCacheValid,
  );
  const [dailyTip, setDailyTip] = useState(null);
  const [tipLoading, setTipLoading] = useState(false);
  const [dueRevisions, setDueRevisions] = useState(
    () => cachedData?.dueRevisions || [],
  );
  const userName = user?.name || "Student";

  // Refs for scroll containers
  const { ref: scrollContainerRef } = useDraggableScroll();
  const { ref: examsScrollRef } = useDraggableScroll();

  // Staged parallel fetch for dashboard data to eliminate render blocking and waterfalls
  useEffect(() => {
    let cancelled = false;
    let latestRequest = 0;

    const activeUserId = currentUserId;

    const fetchDashboardData = async ({ forceFresh = false } = {}) => {
      const request = ++latestRequest;
      const isCurrent = () => !cancelled && request === latestRequest;
      try {
        const previousCache = getDashboardCache(activeUserId);
        setAttemptsStatus("loading");
        // Independent response commits: unrelated slow requests must not
        // block attempts, analytics, or focused cards. Cache only after the
        // matching request has settled; stale responses never update a view.
        const settle = async (promise, update, done) => {
          try {
            const value = await promise;
            if (isCurrent()) update?.(value);
            return { status: "fulfilled", value };
          } catch (reason) {
            return { status: "rejected", reason };
          } finally {
            if (isCurrent()) done?.();
          }
        };
        const list = (payload) => {
          const value = payload?.data?.data ?? payload?.data ?? payload;
          return Array.isArray(value) ? value : [];
        };
        const fromResponse = (result, fallback) =>
          result.status === "fulfilled" ? list(result.value) : fallback || [];
        const seriesPromise = settle(getTestSeries(), (value) =>
          setTestSeries(list(value)),
        );
        const attemptsPromise = settle(
          userAPI.getAttempts(forceFresh ? { dedup: false } : undefined),
          (response) => {
            const payload = response?.data?.data ?? response?.data ?? response;
            if (!Array.isArray(payload))
              throw new Error("Invalid attempt history");
            setAttemptRows(payload);
            setCompletedAttemptTotal(readCompletedAttemptTotal(response));
            setAttemptsStatus("ready");
          },
        ).then((result) => {
          if (isCurrent() && result.status === "rejected")
            setAttemptsStatus("error");
          return result;
        });
        const examsPromise = settle(getExams(), (value) =>
          setAllExams(list(value)),
        );
        const enrolledPromise = settle(
          userAPI.getEnrolledSeries(forceFresh ? { dedup: false } : undefined),
          (value) => setUserEnrolledSeries(list(value)),
        );
        // Recent series depends on three sources, not the exam catalog.
        void Promise.all([
          seriesPromise,
          attemptsPromise,
          enrolledPromise,
        ]).then(() => {
          if (isCurrent()) setLoading(false);
        });
        const catalogPromise = settle(getTests(), (value) =>
          _setTests(list(value)),
        ).then((result) => fromResponse(result, previousCache?.allTests));
        const analyticsPromise = settle(
          getUserAnalytics({ userId: activeUserId }),
          setAnalytics,
        );
        const performers = (value) =>
          list(value)
            .slice()
            .sort(
              (a, b) =>
                (b.testsAttempted || b.testsTaken || 0) -
                (a.testsAttempted || a.testsTaken || 0),
            )
            .slice(0, 3);
        const performersPromise = settle(
          getTopPerformers(3),
          (value) => setTopPerformers(performers(value)),
          () => setTopPerformersLoading(false),
        );
        const livePromise = settle(testsAPI.getByTag("live-tests"));
        const quizzesPromise = settle(testsAPI.getByTag("quizzes"));
        const revisionsPromise = settle(
          aiAPI.getDueRevisions(forceFresh ? { dedup: false } : undefined),
          (value) => setDueRevisions(value || []),
        );

        // Non-empty focused results can render without the broad fallback.
        const loadLive = async () => {
          const liveTestsRes = await livePromise;
          if (!isCurrent()) return previousCache?.liveTests || [];
          if (liveTestsRes.status !== "fulfilled") {
            setLiveTestsLoading(false);
            return previousCache?.liveTests || [];
          }
          let liveData =
            liveTestsRes.value?.data?.data || liveTestsRes.value || [];
          if (!Array.isArray(liveData) || liveData.length === 0) {
            liveData = (await catalogPromise).filter((t) => checkIsLive(t));
          }
          const allSeries = fromResponse(
            await seriesPromise,
            previousCache?.allSeries,
          );
          const mappedLive = (Array.isArray(liveData) ? liveData : [])
            .filter(
              (test) =>
                isPublishedCatalogTest(test, { allowScheduled: true }) &&
                !checkIsComingSoon(test) &&
                test.isPublic !== false &&
                test.is_public !== false &&
                !checkIsQuiz(test) &&
                !checkIsLiveExpired(test),
            )
            .slice(0, 3)
            .map((test) => {
              const series = allSeries.find(
                (s) =>
                  s._id === test.seriesId ||
                  s.id === test.seriesId ||
                  s.dbId === test.series_id,
              );
              const availabilityWindow = getLiveAvailabilityWindow(test);
              const timePeriod = formatAvailabilityWindow(availabilityWindow) || "Schedule unavailable";

              return {
                id: test._id || test.id,
                title: test.title,
                startTime: test.scheduledAt
                  ? new Date(test.scheduledAt).toLocaleString()
                  : "Now",
                timePeriod,
                availabilityWindow,
                duration: test.duration ? `${test.duration} mins` : "60 mins",
                participants: test.participants || 0,
                type: "Live",
                tag: getTestAccessType(test),
                series,
              };
            });
          if (isCurrent()) {
            setLiveTests(mappedLive);
            setLiveTestsLoading(false);
          }
          return mappedLive;
        };
        const loadQuizzes = async () => {
          const quizzesRes = await quizzesPromise;
          if (!isCurrent()) return previousCache?.freeQuizzes || [];
          if (quizzesRes.status !== "fulfilled") {
            setFreeQuizzesLoading(false);
            return previousCache?.freeQuizzes || [];
          }
          let quizzesData =
            quizzesRes.value?.data?.data || quizzesRes.value || [];
          if (!Array.isArray(quizzesData) || quizzesData.length === 0) {
            quizzesData = (await catalogPromise).filter((t) => checkIsQuiz(t));
          } else {
            quizzesData = quizzesData.filter((t) => checkIsQuiz(t));
          }
          const allSeries = fromResponse(
            await seriesPromise,
            previousCache?.allSeries,
          );
          const mappedQuizzes = (Array.isArray(quizzesData) ? quizzesData : [])
            .filter(
              (test) =>
                isPublishedCatalogTest(test, { allowScheduled: true }) &&
                !checkIsComingSoon(test) &&
                test.isPublic !== false &&
                test.is_public !== false &&
                getTestAccessType(test) === "FREE" &&
                !checkIsLiveExpired(test),
            )
            .slice(0, 3)
            .map((test) => {
              const series = allSeries.find(
                (s) =>
                  s._id === test.seriesId ||
                  s.id === test.seriesId ||
                  s.dbId === test.series_id,
              );
              return {
                id: test._id || test.id,
                title: test.title,
                startTime: test.scheduledAt
                  ? new Date(test.scheduledAt).toLocaleString()
                  : "Now",
                duration: test.duration ? `${test.duration} mins` : "60 mins",
                participants: test.participants || 0,
                type: "Quiz",
                tag: "FREE",
                series,
              };
            });
          if (isCurrent()) {
            setFreeQuizzes(mappedQuizzes);
            setFreeQuizzesLoading(false);
          }
          return mappedQuizzes;
        };
        const [
          allTests,
          mappedLive,
          mappedQuizzes,
          allSeriesRes,
          attemptsRes,
          examsRes,
          enrolledRes,
          analyticsRes,
          topPerformersRes,
          revisionsRes,
        ] = await Promise.all([
          catalogPromise,
          loadLive(),
          loadQuizzes(),
          seriesPromise,
          attemptsPromise,
          examsPromise,
          enrolledPromise,
          analyticsPromise,
          performersPromise,
          revisionsPromise,
        ]);
        const allSeries = fromResponse(allSeriesRes, previousCache?.allSeries);
        const attemptsData = fromResponse(
          attemptsRes,
          previousCache?.attemptsData,
        );
        const examsData = fromResponse(examsRes, previousCache?.examsData);
        const fetchedEnrolled = fromResponse(
          enrolledRes,
          previousCache?.userEnrolledSeries,
        );
        const analyticsData =
          analyticsRes.status === "fulfilled"
            ? analyticsRes.value
            : previousCache?.analyticsData;
        const performersSorted =
          topPerformersRes.status === "fulfilled"
            ? performers(topPerformersRes.value)
            : previousCache?.topPerformers || [];
        if (!isCurrent()) return;

        // Store in client-side memory cache for instant future loads.
        // Only cache successful payloads (essential stage-1 data present) and
        // never persist a null analyticsData — keep it out of the cache so a
        // failed analytics fetch doesn't poison future loads. Write under
        // activeUserId (the id captured for this fetch), not the render-scope
        // currentUserId, so a mid-fetch account switch can't misattribute.
        const essentialOk =
          (Array.isArray(allSeries) && allSeries.length > 0) ||
          (Array.isArray(allTests) && allTests.length > 0) ||
          (Array.isArray(attemptsData) && attemptsData.length > 0) ||
          (Array.isArray(examsData) && examsData.length > 0);
        if (essentialOk && activeUserId != null) {
          const cachePayload = {
            allSeries,
            allTests,
            attemptsData,
            completedAttemptTotal: attemptsRes.status === "fulfilled"
              ? readCompletedAttemptTotal(attemptsRes.value)
              : readCompletedAttemptTotal(previousCache),
            examsData,
            userEnrolledSeries: fetchedEnrolled,
            topPerformers: performersSorted,
            liveTests: mappedLive,
            freeQuizzes: mappedQuizzes,
            dueRevisions:
              revisionsRes.status === "fulfilled"
                ? revisionsRes.value || []
                : previousCache?.dueRevisions || [],
          };
          // Drop null analyticsData instead of caching the failure.
          if (analyticsData != null) cachePayload.analyticsData = analyticsData;
          setDashboardCache(activeUserId, cachePayload);
        }
      } catch (err) {
        logger.error(
          "[Dashboard] Error fetching dashboard data:",
          err?.message ?? err,
        );
      } finally {
        if (isCurrent()) {
          setAttemptsStatus((status) =>
            status === "loading" ? "error" : status,
          );
          setLoading(false);
          setTopPerformersLoading(false);
          setLiveTestsLoading(false);
          setFreeQuizzesLoading(false);
        }
      }
    };

    fetchDashboardData();

    const handleInvalidation = () => {
      fetchDashboardData({ forceFresh: true });
    };
    if (typeof window !== "undefined") {
      window.addEventListener("trstprep:data-invalidated", handleInvalidation);
    }

    return () => {
      cancelled = true;
      if (typeof window !== "undefined") {
        window.removeEventListener(
          "trstprep:data-invalidated",
          handleInvalidation,
        );
      }
    };
  }, [currentUserId]);

  // Define quick access items with soft, cohesive pastel tints
  const quickAccessItems = [
    {
      icon: Radio,
      isLive: true,
      color: "text-rose-600 dark:text-rose-400",
      bg: "bg-rose-50/80 dark:bg-rose-950/40 border-rose-200/60 dark:border-rose-800/50",
      title: "Live Tests",
      desc: "Real-time",
      route: "/live-tests",
    },
    {
      icon: HelpCircle,
      color: "text-sky-600 dark:text-sky-400",
      bg: "bg-sky-50/80 dark:bg-sky-950/40 border-sky-200/60 dark:border-sky-800/50",
      title: "Quizzes",
      desc: "Practice",
      route: "/quizzes",
    },
    {
      icon: BookOpen,
      color: "text-emerald-600 dark:text-emerald-400",
      bg: "bg-emerald-50/80 dark:bg-emerald-950/40 border-emerald-200/60 dark:border-emerald-800/50",
      title: "PYQ",
      desc: "Past Papers",
      route: "/pyps",
    },
    {
      icon: Target,
      color: "text-indigo-600 dark:text-indigo-400",
      bg: "bg-indigo-50/80 dark:bg-indigo-950/40 border-indigo-200/60 dark:border-indigo-800/50",
      title: "Practice",
      desc: "Skills",
      route: "/practice",
    },
    {
      icon: Brain,
      color: "text-teal-600 dark:text-teal-400",
      bg: "bg-teal-50/80 dark:bg-teal-950/40 border-teal-200/60 dark:border-teal-800/50",
      title: "Review",
      desc: "Flashcards",
      route: "/spaced-repetition",
    },
    {
      icon: BarChartBig,
      color: "text-blue-600 dark:text-blue-400",
      bg: "bg-blue-50/80 dark:bg-blue-950/40 border-blue-200/60 dark:border-blue-800/50",
      title: "Analysis",
      desc: "Reports",
      route: "/analysis",
    },
    {
      icon: ClipboardCheck,
      color: "text-slate-600 dark:text-slate-300",
      bg: "bg-slate-100/80 dark:bg-slate-800/70 border-slate-200/70 dark:border-slate-700/60",
      title: "Attempted",
      desc: "History",
      route: "/attempted-tests",
    },
    {
      icon: Bookmark,
      color: "text-amber-600 dark:text-amber-400",
      bg: "bg-amber-50/80 dark:bg-amber-950/40 border-amber-200/60 dark:border-amber-800/50",
      title: "Saved Qs",
      desc: "Bookmarks",
      route: "/bookmarks",
    },
  ];

  // Filter enrolled series from real data - check actual user enrollment and attempted tests
  const enrolledTestSeries = useMemo(() => {
    if (!user) return [];

    // Build merged set of enrolled IDs from user object and API-fetched enrolled series
    const directEnrolledIds = getNormalizedEnrolledSeries(
      user.enrolledSeries || user.enrolled_series || user.enrolled || [],
    );
    const apiEnrolledIds = getNormalizedEnrolledSeries(
      userEnrolledSeries || [],
    );
    const mergedEnrolledSet = new Set([
      ...directEnrolledIds,
      ...apiEnrolledIds,
    ]);

    const attemptCountBySeries = new Map();
    attemptRows.forEach((attempt) => {
      const raw = attempt.rawAttempt || attempt;
      const seriesKeys = [
        attempt.seriesId,
        attempt.series_id,
        attempt.seriesSlug,
        attempt.series_slug,
        raw.seriesId,
        raw.series_id,
        raw.seriesSlug,
        raw.series_slug,
      ]
        .filter(Boolean)
        .map(String);

      const testId =
        attempt.testId ||
        attempt.test_id ||
        raw.testId ||
        raw.test_id ||
        attempt.id;
      if (testId && _tests && _tests.length > 0) {
        const foundTest = _tests.find(
          (t) => String(t._id || t.id || t.dbId) === String(testId),
        );
        if (foundTest) {
          const tSeriesId =
            foundTest.seriesId ||
            foundTest.series_id ||
            foundTest.seriesSlug ||
            foundTest.series_slug;
          if (tSeriesId) seriesKeys.push(String(tSeriesId));
        }
      }

      const testKey = String(testId || "");
      seriesKeys.forEach((seriesKey) => {
        if (!attemptCountBySeries.has(seriesKey)) {
          attemptCountBySeries.set(seriesKey, new Set());
        }
        if (testKey) attemptCountBySeries.get(seriesKey).add(testKey);
      });
    });

    const attemptedKeys = Object.keys(user.attemptedTests || {});

    const seriesWithAttempts = testSeries.filter((s) => {
      if (isSeriesEnrolled(user, s) || isSeriesEnrolled(userEnrolledSeries, s))
        return true;
      const seriesIds = [s.dbId, s._id, s.id, s.slug, s.public_id, s.publicId]
        .filter(Boolean)
        .map(String);
      if (seriesIds.some((sid) => mergedEnrolledSet.has(sid))) return true;
      const inAttemptedKeys = attemptedKeys.some((tid) =>
        seriesIds.some((sid) => String(tid) === String(sid)),
      );
      const inAttemptRows = seriesIds.some((sid) =>
        attemptCountBySeries.has(sid),
      );
      return inAttemptedKeys || inAttemptRows;
    });

    return seriesWithAttempts.map((series) => {
      const stats = getSeriesTestStats(series, _tests);
      const total = stats.totalTests;
      const enrolledStats = userEnrolledSeries.find((row) =>
        seriesMatches(row, series),
      );
      // A historical attempt count includes retired papers and quizzes; it
      // must never increase the current catalog total.
      const attemptedCount = Math.min(
        total,
        getSeriesCompletedCount(
          {
            ...series,
            permanentCompletedTests:
              enrolledStats?.permanentCompletedTests ??
              enrolledStats?.permanent_completed_tests ??
              series.permanentCompletedTests,
          },
          attemptRows,
          _tests,
        ),
      );

      const rawCat = String(
        series.categoryName || series.category || "",
      ).trim();
      const formattedCategory = rawCat
        ? rawCat.toLowerCase() === "ssc"
          ? "SSC"
          : rawCat.toLowerCase() === "railways" ||
              rawCat.toLowerCase() === "railway"
            ? "Railway"
            : rawCat.charAt(0).toUpperCase() + rawCat.slice(1)
        : "General";

      return {
        id: series.slug || series.public_id || series._id || series.id,
        _id: series._id,
        dbId: series.dbId,
        slug: series.slug || series.public_id,
        title: series.title,
        totalTests: total,
        attemptedTests: attemptedCount,
        category: formattedCategory,
        examId: series.examId || series.exam_id || series.sub_category_id,
        icon:
          series.icon ||
          (rawCat.toLowerCase().includes("railway") ||
          rawCat.toLowerCase().includes("rrb")
            ? "🚂"
            : rawCat.toLowerCase().includes("ssc")
              ? "📝"
              : "📋"),
      };
    });
  }, [attemptRows, user, testSeries, _tests, userEnrolledSeries]);

  // Derive enrolledExams from user's explicit enrolled exams or enrolledTestSeries
  const enrolledExams = useMemo(() => {
    const enrolledExamsMap = new Map();

    const userEnrolled = user?.enrolledExams || user?.enrolled_exams || [];
    const userEnrolledIds = new Set(
      (Array.isArray(userEnrolled) ? userEnrolled : [userEnrolled])
        .map((e) =>
          typeof e === "object" && e !== null
            ? e.id || e._id || e.exam_id || e.examId
            : e,
        )
        .filter(Boolean)
        .map(String),
    );

    if (userEnrolledIds.size > 0 && allExams && allExams.length > 0) {
      allExams.forEach((exam, index) => {
        const examKeys = [
          exam.id,
          exam._id,
          exam.exam_id,
          exam.examId,
          exam.slug,
        ]
          .filter(Boolean)
          .map(String);
        if (examKeys.some((k) => userEnrolledIds.has(k))) {
          const examKey = exam.id || exam._id || exam.exam_id;
          enrolledExamsMap.set(examKey, {
            id: examKey,
            examId: exam.exam_id || exam.examId,
            name: exam.title || exam.name || exam.fullName,
            icon: ["📝", "🚂", "🏦", "🏛️", "🎓", "⚔️"][index % 6],
            color: ["blue", "green", "purple", "red", "amber", "slate"][
              index % 6
            ],
            categoryId: exam.categoryId,
            description: exam.fullName || exam.description,
            seriesCount: 1,
            upcomingTests: 0,
          });
        }
      });
    }

    if (
      enrolledTestSeries &&
      enrolledTestSeries.length > 0 &&
      allExams &&
      allExams.length > 0
    ) {
      enrolledTestSeries.forEach((series, index) => {
        const examIdRef =
          series.examId || series.exam_id || series.sub_category_id;
        const category = series.category;
        let matchedExam = examIdRef
          ? allExams.find(
              (exam) =>
                String(exam.exam_id || exam.examId || exam.id || exam._id) ===
                String(examIdRef),
            )
          : null;
        if (!matchedExam && category) {
          matchedExam = allExams.find(
            (exam) =>
              (exam.title || exam.name || "").toLowerCase() ===
              category.toLowerCase(),
          );
        }

        if (matchedExam) {
          const examKey =
            matchedExam.id || matchedExam._id || matchedExam.exam_id;
          const existing = enrolledExamsMap.get(examKey);
          if (existing) {
            existing.seriesCount++;
            existing.upcomingTests += series.totalTests || 0;
          } else {
            enrolledExamsMap.set(examKey, {
              id: examKey,
              examId: matchedExam.exam_id || matchedExam.examId,
              name:
                matchedExam.title || matchedExam.name || matchedExam.fullName,
              icon: ["📝", "🚂", "🏦", "🏛️", "🎓", "⚔️"][index % 6],
              color: ["blue", "green", "purple", "red", "amber", "slate"][
                index % 6
              ],
              categoryId: matchedExam.categoryId,
              description: matchedExam.fullName || matchedExam.description,
              seriesCount: 1,
              upcomingTests: series.totalTests || 0,
            });
          }
        }
      });
    }

    if (
      enrolledExamsMap.size === 0 &&
      enrolledTestSeries &&
      enrolledTestSeries.length > 0
    ) {
      const categoryMap = {};
      enrolledTestSeries.forEach((series) => {
        const normalizedCategory = (
          series.category || "General Prep"
        ).toLowerCase();
        if (!categoryMap[normalizedCategory]) {
          categoryMap[normalizedCategory] = {
            originalName: series.category || "General Prep",
            count: 0,
            tests: 0,
          };
        }
        categoryMap[normalizedCategory].count++;
        categoryMap[normalizedCategory].tests += series.totalTests || 0;
      });

      return Object.entries(categoryMap).map(
        ([normalizedCategory, data], index) => ({
          id: `${normalizedCategory}-${index}`,
          name: data.originalName,
          icon: ["📝", "🚂", "🏦", "🏛️", "🎓", "⚔️"][index % 6],
          color: ["blue", "green", "purple", "red", "amber", "slate"][
            index % 6
          ],
          seriesCount: data.count,
          upcomingTests: data.tests,
        }),
      );
    }

    return Array.from(enrolledExamsMap.values());
  }, [user, enrolledTestSeries, allExams]);

  // Check if loading is complete
  // Derive recent activity from attempt rows (richest data source)
  const recentActivity = useMemo(() => {
    if (!attemptRows || attemptRows.length === 0) return [];
    return attemptRows.slice(0, 20).map((attempt) => {
      const rawDate = attempt.submittedAt || attempt.date || attempt.created_at;
      const dateObj = rawDate ? new Date(rawDate) : null;
      const timeLabel =
        dateObj && !isNaN(dateObj)
          ? dateObj.toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })
          : "Recently";

      const accuracyNum =
        attempt.accuracy !== null && Number.isFinite(attempt.accuracy)
          ? Math.round(Number(attempt.accuracy))
          : null;
      const scoreNum =
        attempt.score !== null && Number.isFinite(attempt.score)
          ? Math.round(Number(attempt.score))
          : null;

      return {
        id: attempt.id || attempt._id || attempt.testId,
        attemptId: historyAttemptId(attempt),
        testId: attempt.testId || attempt.test_id,
        testSlug: attempt.testSlug,
        seriesId: attempt.seriesId || attempt.series_id,
        seriesSlug: attempt.seriesSlug,
        type: attempt.type,
        action: attempt.title || attempt.testTitle || "Test Completed",
        detail: attempt.seriesTitle || attempt.category || "Practice Test",
        time: timeLabel,
        icon: CheckCircle,
        score: scoreNum,
        accuracy: accuracyNum,
        percentage:
          attempt.percentage !== null
            ? Math.round(Number(attempt.percentage))
            : accuracyNum,
        timeSpent: attempt.timeSpent
          ? `${Math.round(attempt.timeSpent / 60)} mins`
          : null,
      };
    });
  }, [attemptRows]);

  // Derive real-time aggregate statistics from user attempt history
  const derivedStatsFromAttempts = useMemo(() => {
    if (
      !attemptRows ||
      !Array.isArray(attemptRows) ||
      attemptRows.length === 0
    ) {
      return {
        testsTaken: 0,
        accuracy: 0,
        timeSpent: "0h",
        totalHours: 0,
        rank: "—",
        streak: 0,
      };
    }

    const completed = attemptRows.filter((a) => {
      const st = String(a.status || "").toLowerCase();
      return (
        st === "completed" ||
        st === "submitted" ||
        a.isCompleted ||
        a.is_completed ||
        (a.score !== undefined && a.score !== null)
      );
    });

    const effectiveAttempts = completed;
    const totalTests = effectiveAttempts.length;

    let totalCorrect = 0;
    let totalWrong = 0;
    let totalTimeSpentSeconds = 0;
    let bestRank = null;
    const attemptDates = new Set();

    effectiveAttempts.forEach((attempt) => {
      totalCorrect += Number(attempt.correct ?? attempt.correctAnswers) || 0;
      totalWrong += Number(attempt.wrong ?? attempt.wrongAnswers) || 0;
      const rawSeconds = Number(
        attempt.timeSpent || attempt.time_spent || attempt.timeTaken || 0,
      );
      totalTimeSpentSeconds +=
        rawSeconds > 0
          ? rawSeconds
          : attempt.duration
            ? Number(attempt.duration) * 60
            : 0;

      const r = Number(attempt.rank);
      if (r > 0) {
        if (!bestRank || r < bestRank) {
          bestRank = r;
        }
      }

      const rawDate =
        attempt.submittedAt ||
        attempt.date ||
        attempt.createdAt ||
        attempt.created_at;
      if (rawDate) {
        try {
          const d = new Date(rawDate).toISOString().split("T")[0];
          attemptDates.add(d);
        } catch {
          // ignore
        }
      }
    });

    const totalAnswered = totalCorrect + totalWrong;
    const avgAccuracy =
      totalAnswered > 0
        ? Math.round((totalCorrect / totalAnswered) * 100)
        : effectiveAttempts.some((a) => Number(a.accuracy) > 0)
          ? Math.round(
              effectiveAttempts.reduce(
                (acc, a) => acc + (Number(a.accuracy) || 0),
                0,
              ) / effectiveAttempts.length,
            )
          : 0;

    const totalMinutes = Math.round(totalTimeSpentSeconds / 60);
    let timeSpentDisplay = "0h";
    if (totalTimeSpentSeconds >= 3600) {
      const hours = (totalTimeSpentSeconds / 3600).toFixed(1);
      timeSpentDisplay = `${parseFloat(hours)}h`;
    } else if (totalMinutes > 0) {
      timeSpentDisplay = `${totalMinutes}m`;
    } else if (totalTimeSpentSeconds > 0) {
      timeSpentDisplay = `${totalTimeSpentSeconds}s`;
    }

    // Calculate streak from unique calendar days
    let currentStreak = 0;
    if (attemptDates.size > 0) {
      const today = new Date();
      const checkDate = new Date(today);
      const todayStr = checkDate.toISOString().split("T")[0];
      checkDate.setDate(checkDate.getDate() - 1);
      const yesterdayStr = checkDate.toISOString().split("T")[0];

      if (attemptDates.has(todayStr) || attemptDates.has(yesterdayStr)) {
        const cursor = attemptDates.has(todayStr) ? new Date(today) : checkDate;
        while (attemptDates.has(cursor.toISOString().split("T")[0])) {
          currentStreak++;
          cursor.setDate(cursor.getDate() - 1);
        }
      }
    }

    return {
      testsTaken: totalTests,
      accuracy: avgAccuracy,
      timeSpent: timeSpentDisplay,
      totalHours: Math.round(totalTimeSpentSeconds / 3600),
      rank: bestRank ? `#${bestRank}` : "—",
      streak: currentStreak,
    };
  }, [attemptRows]);

  // Calculate user stats by fusing analytics with real-time attempt rows
  const userStats = useMemo(() => {
    // Prefer the exact same owner-scoped count as the Tests page, including
    // zero. Analytics and recent history may be bounded or stale.
    const testsTaken = completedAttemptTotal ?? (
      Number(analytics?.totalTests) > 0
        ? Number(analytics.totalTests)
        : Math.max(
            derivedStatsFromAttempts.testsTaken,
            Number(user?.testsTaken) || Number(user?.totalTests) || 0,
          )
    );

    const accuracy =
      Number(analytics?.avgAccuracy) > 0
        ? Number(analytics.avgAccuracy)
        : derivedStatsFromAttempts.accuracy > 0
          ? derivedStatsFromAttempts.accuracy
          : Number(user?.avgAccuracy) || Number(user?.accuracy) || 0;

    let rank = "—";
    if (analytics?.rank && Number(analytics.rank) > 0) {
      rank = `#${analytics.rank}`;
    } else if (derivedStatsFromAttempts.rank !== "—") {
      rank = derivedStatsFromAttempts.rank;
    } else if (user?.rank && user.rank !== "-" && user.rank !== 0) {
      rank = String(user.rank).startsWith("#") ? user.rank : `#${user.rank}`;
    } else if (user?.bestRank && user.bestRank !== "-" && user.bestRank !== 0) {
      rank = String(user.bestRank).startsWith("#")
        ? user.bestRank
        : `#${user.bestRank}`;
    }

    let timeSpent = "0h";
    if (
      analytics?.totalHours !== undefined &&
      Number(analytics.totalHours) > 0
    ) {
      timeSpent = `${analytics.totalHours}h`;
    } else if (derivedStatsFromAttempts.timeSpent !== "0h") {
      timeSpent = derivedStatsFromAttempts.timeSpent;
    } else if (Number(user?.timeSpent || user?.hoursSpent) > 0) {
      timeSpent = `${user.timeSpent || user.hoursSpent}h`;
    }

    const streak =
      Number(analytics?.streak) > 0
        ? Number(analytics.streak)
        : derivedStatsFromAttempts.streak > 0
          ? derivedStatsFromAttempts.streak
          : Number(user?.streak) || 0;

    return {
      testsTaken,
      accuracy,
      rank,
      timeSpent,
      streak,
      improvement: analytics?.improvement || null,
    };
  }, [analytics, completedAttemptTotal, derivedStatsFromAttempts, user]);

  // Helper function to get category emoji for dashboard
  const getCategoryEmojiForDashboard = (category) => {
    const icons = {
      ssc: "📝",
      railways: "🚂",
      banking: "💰",
      upsc: "🏛️",
      defence: "🎖️",
      teaching: "🎓",
      default: "📋",
    };
    return icons[category?.toLowerCase()] || icons.default;
  };

  return (
    <div className="relative min-h-screen bg-[#F5F7FB] dark:bg-slate-950 pb-10 md:pb-8 page-transition fade-in">
      {/* Subtle Small Dot-Matrix Background */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(100,116,139,0.22)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(148,163,184,0.14)_1px,transparent_1px)] [background-size:18px_18px]"
      />
      <Helmet>
        <title>Dashboard | Trstprep</title>
        <meta
          name="description"
          content="Your Trstprep dashboard - track progress, view analytics, and access test series."
        />
        <meta property="og:title" content="Dashboard | Trstprep" />
        <meta
          property="og:description"
          content="Your Trstprep dashboard - track progress, view analytics, and access test series."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>

      {/* Animated Aurora & Constellation Hero Header */}
      <header className="relative bg-gradient-to-br from-slate-950 via-sky-900 to-teal-700 bg-[length:240%_240%] animate-gradient-flow motion-reduce:animate-none border-b border-cyan-400/25 overflow-hidden pt-6 pb-10 sm:pt-8 sm:pb-12">
        <HeroBackdrop variant="ocean" />

        <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 sm:gap-6">
            <div className="flex items-center gap-3.5 sm:gap-4 min-w-0 animate-slide-in-right motion-reduce:animate-none">
              <Link
                to="/profile"
                className="relative group block shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300"
                title="View Profile"
              >
                <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full overflow-hidden bg-white/15 backdrop-blur-sm border-2 border-cyan-200/45 ring-4 ring-cyan-400/15 flex items-center justify-center text-white shadow-md shadow-cyan-950/30 group-hover:scale-105 group-hover:border-emerald-300/80 group-hover:ring-emerald-400/25 transition-all duration-200">
                  {user?.avatar || user?.avatarUrl || user?.photoURL ? (
                    <img
                      alt={userName || "Profile"}
                      loading="lazy"
                      decoding="async"
                      src={user.avatar || user.avatarUrl || user.photoURL}
                      className="w-full h-full object-cover"
                      onError={handleAvatarError}
                    />
                  ) : null}
                  <div
                    className={`${user?.avatar || user?.avatarUrl || user?.photoURL ? "hidden" : "flex"} w-full h-full items-center justify-center bg-white/10`}
                  >
                    <User className="w-5 h-5 sm:w-6 sm:h-6 text-white/90" />
                  </div>
                </div>
              </Link>
              <div className="min-w-0 flex-1">
                <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-cyan-200/95 mb-0.5">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse motion-reduce:animate-none"
                  />
                  Student Dashboard
                </p>
                <h1
                  className="text-lg sm:text-2xl md:text-[26px] font-bold text-white tracking-tight truncate"
                  title={`Welcome back, ${userName.trim().split(/\s+/)[0] || "Student"}`}
                >
                  Welcome back, {userName.trim().split(/\s+/)[0] || "Student"}
                </h1>
                <p className="text-cyan-100/85 text-xs sm:text-sm mt-0.5 truncate">
                  Continue your preparation journey
                </p>
              </div>
            </div>

            {/* Soft Glass Progress Strip */}
            <div className="bg-slate-950/35 hover:bg-slate-950/40 backdrop-blur-md rounded-2xl border border-cyan-300/20 p-3 sm:p-3.5 w-full md:w-auto md:min-w-[360px] max-w-full md:max-w-[390px] shrink-0 shadow-lg shadow-cyan-950/30 transition-colors duration-300 animate-slide-in-up motion-reduce:animate-none">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Flame className="w-4 h-4 text-amber-300 shrink-0 animate-pulse-subtle motion-reduce:animate-none" />
                  <span className="text-white font-semibold text-xs sm:text-sm truncate">
                    Your Progress
                  </span>
                </div>
                <span className="px-2.5 py-0.5 bg-gradient-to-r from-amber-400/20 to-emerald-400/20 rounded-full text-[11px] text-amber-100 font-semibold tabular-nums shrink-0 border border-amber-300/35">
                  {userStats.streak} Day Streak
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                <div className="text-center px-1.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] hover:-translate-y-0.5 border border-white/15 hover:border-cyan-300/40 flex flex-col justify-center items-center transition-all duration-200">
                  <p data-testid="dashboard-completed-attempts" className="text-xs xs:text-sm sm:text-base font-bold font-mono tabular-nums text-white leading-none truncate w-full">
                    {userStats.testsTaken}
                  </p>
                  <p title="Completed attempts, including retakes" className="text-cyan-100/80 text-[9px] sm:text-[10px] mt-1 font-semibold tracking-wider uppercase w-full">
                    Attempts
                  </p>
                </div>
                <div className="text-center px-1.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] hover:-translate-y-0.5 border border-white/15 hover:border-cyan-300/40 flex flex-col justify-center items-center transition-all duration-200">
                  <p className="text-xs xs:text-sm sm:text-base font-bold font-mono tabular-nums text-cyan-200 leading-none truncate w-full">
                    {userStats.accuracy}%
                  </p>
                  <p className="text-cyan-100/80 text-[9px] sm:text-[10px] mt-1 font-semibold tracking-wider uppercase truncate w-full">
                    Accuracy
                  </p>
                </div>
                <div className="text-center px-1.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] hover:-translate-y-0.5 border border-white/15 hover:border-emerald-300/45 flex flex-col justify-center items-center transition-all duration-200">
                  <p className="text-xs xs:text-sm sm:text-base font-bold font-mono tabular-nums text-emerald-300 leading-none truncate w-full">
                    {userStats.rank}
                  </p>
                  <p className="text-cyan-100/80 text-[9px] sm:text-[10px] mt-1 font-semibold tracking-wider uppercase truncate w-full">
                    Rank
                  </p>
                </div>
                <div className="text-center px-1.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] hover:-translate-y-0.5 border border-white/15 hover:border-cyan-300/40 flex flex-col justify-center items-center transition-all duration-200">
                  <p className="text-xs xs:text-sm sm:text-base font-bold font-mono tabular-nums text-white leading-none truncate w-full">
                    {userStats.timeSpent}
                  </p>
                  <p className="text-cyan-100/80 text-[9px] sm:text-[10px] mt-1 font-semibold tracking-wider uppercase truncate w-full">
                    Time
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Quick Access - Soft Floating Strip */}
      <section className="max-w-7xl mb-5 sm:mb-6 mx-auto px-3 sm:px-4 -mt-5 sm:-mt-6 relative z-20">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm p-3 sm:p-4 md:p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[11px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Quick Access
            </h2>
            <Link
              to="/bookmarks"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50/80 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 rounded-lg text-[11px] sm:text-xs font-semibold hover:bg-indigo-100/80 dark:hover:bg-indigo-900/50 transition-colors border border-indigo-200/60 dark:border-indigo-800/50 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <Bookmark className="w-3.5 h-3.5 shrink-0" />
              <span>Saved Questions</span>
              <ArrowRight className="w-3 h-3 shrink-0" />
            </Link>
          </div>
          <div className="grid grid-cols-4 md:grid-cols-8 gap-1.5 sm:gap-2.5">
            {quickAccessItems.map((item, idx) => (
              <Link
                key={item.title}
                to={item.route}
                style={{ "--card-index": Math.min(idx, 7) }}
                className="card-enter card-hover-lift cursor-card bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 rounded-xl border border-slate-200/70 dark:border-slate-700/60 hover:border-indigo-300/80 dark:hover:border-indigo-500/40 hover:shadow-xs p-2 sm:p-2.5 text-center cursor-pointer transition-all duration-150 group flex flex-col items-center justify-center min-h-[68px] sm:min-h-[84px] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <div
                  className={`relative w-8 h-8 sm:w-9 sm:h-9 ${item.bg} border rounded-xl flex items-center justify-center mb-1.5 shrink-0 group-hover:scale-105 transition-transform`}
                >
                  <item.icon
                    className={`w-4 h-4 sm:w-[18px] sm:h-[18px] ${item.color}`}
                  />
                  {item.isLive && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900"
                    />
                  )}
                </div>
                <h3 className="font-semibold text-slate-800 dark:text-slate-100 text-[10px] sm:text-xs leading-tight truncate w-full px-0.5">
                  {item.title}
                </h3>
                <p className="text-slate-500 dark:text-slate-400 text-[9px] sm:text-[10px] leading-tight hidden sm:block mt-0.5 truncate w-full">
                  {item.desc}
                </p>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <div className="relative z-10 max-w-7xl mx-auto px-3 sm:px-4 pb-6">
        {/* MAIN CONTENT GRID */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
          {/* LEFT COLUMN - MAIN CONTENT */}
          <div className="lg:col-span-8 space-y-4 sm:space-y-6">
            {/* RECENT TEST SERIES */}
            <ScrollReveal direction="up" delay={0.04} distance={18}>
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="bg-gradient-to-r from-indigo-50/80 via-sky-50/55 to-indigo-50/50 dark:from-indigo-950/35 dark:via-sky-950/20 dark:to-indigo-950/25 px-4 sm:px-5 py-3.5 border-b border-indigo-100/70 dark:border-slate-800 flex justify-between items-center gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                      <BookOpen className="w-4 h-4" />
                    </div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                      Recent Test Series
                    </h2>
                    <span className="bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/50 text-[10px] sm:text-xs font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0">
                      {enrolledTestSeries.length} Active
                    </span>
                  </div>
                  <Link
                    to="/test-series"
                    className="text-xs sm:text-sm text-indigo-600 dark:text-indigo-400 font-semibold hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center gap-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                  >
                    <span>View All</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>

                <div className="p-3.5 sm:p-4 md:p-5">
                  {loading ? (
                    <div className="flex gap-3 overflow-x-auto pb-2 pt-0.5 snap-x no-scrollbar">
                      {[1, 2, 3].map((i, idx) => (
                        <div
                          key={i}
                          style={{ "--card-index": idx }}
                          className="card-enter bg-slate-50/80 dark:bg-slate-800/45 border border-slate-200/75 dark:border-slate-700/70 rounded-xl p-3.5 sm:p-4 w-[70vw] min-w-[225px] max-w-[260px] sm:w-[280px] shrink-0 snap-start space-y-3"
                        >
                          <div className="flex items-center gap-2.5">
                            <div className="w-9 h-9 rounded-lg skeleton-enhanced shrink-0" />
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <div className="h-3.5 skeleton-enhanced w-3/4" />
                              <div className="h-2.5 skeleton-enhanced w-1/2" />
                            </div>
                            <div className="h-5 w-10 rounded-md skeleton-enhanced shrink-0" />
                          </div>
                          <div className="space-y-1.5">
                            <div className="flex justify-between">
                              <div className="h-2.5 skeleton-enhanced w-16" />
                              <div className="h-2.5 skeleton-enhanced w-14" />
                            </div>
                            <div className="h-1.5 rounded-full skeleton-enhanced w-full" />
                          </div>
                          <div className="h-8 rounded-lg skeleton-enhanced w-full" />
                        </div>
                      ))}
                    </div>
                  ) : enrolledTestSeries.length > 0 ? (
                    <div
                      ref={scrollContainerRef}
                      className="flex gap-3 overflow-x-auto pb-2 pt-0.5 scroll-smooth snap-x snap-mandatory no-scrollbar cursor-grab active:cursor-grabbing outline-none rounded-xl"
                      style={{ WebkitOverflowScrolling: "touch" }}
                    >
                      {enrolledTestSeries.slice(0, 10).map((series, idx) => {
                        const total = Number(series.totalTests) || 0;
                        const attempted = Number(series.attemptedTests) || 0;
                        const progress =
                          total > 0
                            ? Math.min(
                                100,
                                Math.round((attempted / total) * 100),
                              )
                            : 0;
                        const progressColor =
                          progress >= 70
                            ? "emerald"
                            : progress >= 40
                              ? "amber"
                              : "indigo";
                        return (
                          <Link
                            key={series.id}
                            to={`/test-series/${series.id}`}
                            style={{ "--card-index": Math.min(idx, 6) }}
                            className={`card-enter card-hover-lift cursor-card group bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 rounded-xl border border-slate-200/75 dark:border-slate-700/70 hover:border-indigo-300 dark:hover:border-indigo-500/50 hover:shadow-sm p-3.5 sm:p-4 cursor-pointer transition-all snap-start flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                              enrolledTestSeries.length === 1
                                ? "w-[85vw] max-w-[320px] sm:w-[340px] sm:max-w-[380px]"
                                : "w-[70vw] min-w-[225px] max-w-[260px] sm:w-[280px] sm:max-w-[310px]"
                            }`}
                          >
                            <div className="flex items-center gap-2.5 sm:gap-3 mb-3">
                              <div className="w-9 h-9 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-lg shrink-0">
                                {series.icon}
                              </div>
                              <div className="flex-1 min-w-0">
                                <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm line-clamp-1 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                                  {series.title}
                                </h3>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {series.category}
                                </p>
                              </div>
                              <span
                                className={`px-2 py-0.5 text-[11px] font-bold font-mono tabular-nums rounded-md border shrink-0 ${
                                  progressColor === "emerald"
                                    ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200/70 dark:border-emerald-800/60"
                                    : progressColor === "amber"
                                      ? "bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400 border-amber-200/70 dark:border-amber-800/60"
                                      : "bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-400 border-indigo-200/70 dark:border-indigo-800/60"
                                }`}
                              >
                                {progress}%
                              </span>
                            </div>

                            <div className="mb-3">
                              <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1.5 tabular-nums">
                                <span className="truncate font-medium">
                                  {attempted}/{total} tests
                                </span>
                                <span className="shrink-0 text-[10px] font-medium">
                                  {progress >= 70
                                    ? "Almost complete"
                                    : progress >= 40
                                      ? "In progress"
                                      : attempted > 0
                                        ? "Started"
                                        : "Ready to start"}
                                </span>
                              </div>
                              <div className="h-1.5 bg-slate-200/80 dark:bg-slate-700 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full transition-all duration-500 ${
                                    progressColor === "emerald"
                                      ? "bg-emerald-500"
                                      : progressColor === "amber"
                                        ? "bg-amber-500"
                                        : "bg-indigo-500"
                                  }`}
                                  style={{ width: `${progress}%` }}
                                />
                              </div>
                            </div>

                            <span className="block w-full py-2 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-800/50 group-hover:bg-indigo-600 group-hover:text-white group-hover:border-indigo-600 text-xs font-semibold rounded-lg text-center transition-colors">
                              Continue Learning
                            </span>
                          </Link>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="text-center py-8 bg-slate-50/70 dark:bg-slate-800/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-700/70">
                      <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/60 dark:border-indigo-800/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-3">
                        <BookOpen className="w-5 h-5" />
                      </div>
                      {(() => {
                        const prefs = getOnboardingPrefs(user);
                        if (prefs && prefs.selectedExam) {
                          return (
                            <p className="text-slate-800 dark:text-slate-200 text-sm mb-1 font-semibold">
                              Welcome! Start your {prefs.selectedExam.name} prep
                              here.
                            </p>
                          );
                        }
                        return (
                          <p className="text-slate-500 dark:text-slate-400 text-sm mb-3">
                            You haven't enrolled in any test series yet
                          </p>
                        );
                      })()}
                      <Link
                        to="/test-series"
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors mt-2"
                      >
                        Browse Test Series <ArrowRight className="w-4 h-4" />
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            </ScrollReveal>

            {/* LIVE TESTS & QUIZZES - Two Column Layout */}
            <ScrollReveal direction="up" delay={0.06} distance={20}>
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="bg-gradient-to-r from-rose-50/75 via-amber-50/45 to-sky-50/55 dark:from-rose-950/30 dark:via-slate-900/80 dark:to-sky-950/25 px-4 sm:px-5 py-3.5 border-b border-rose-100/70 dark:border-slate-800 flex justify-between items-center gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200/70 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                      <Radio className="w-4 h-4" />
                    </div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                      Live Tests & Quizzes
                    </h2>
                  </div>
                  <Link
                    to="/live-tests"
                    className="text-xs sm:text-sm text-indigo-600 dark:text-indigo-400 font-semibold hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center gap-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                  >
                    <span>View All</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>

                <div className="p-3.5 sm:p-4 md:p-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-5">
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
                        {liveTestsLoading ? (
                          <div className="space-y-2.5">
                            {[1, 2, 3].map((i, idx) => (
                              <div
                                key={i}
                                style={{ "--card-index": idx }}
                                className="card-enter p-3.5 sm:p-4 rounded-xl border bg-slate-50/80 dark:bg-slate-800/45 border-slate-200/80 dark:border-slate-700/70 space-y-2.5"
                              >
                                <div className="flex justify-between items-center">
                                  <div className="h-4 w-12 rounded-md skeleton-enhanced" />
                                  <div className="h-3.5 w-10 skeleton-enhanced" />
                                </div>
                                <div className="h-4 skeleton-enhanced w-4/5" />
                                <div className="h-7 rounded-md skeleton-enhanced w-full" />
                                <div className="h-8 rounded-lg skeleton-enhanced w-full" />
                              </div>
                            ))}
                          </div>
                        ) : liveTests.length > 0 ? (
                          liveTests.map((test, idx) => {
                            const window = test.availabilityWindow;
                            const isScheduled = window && Date.now() < window.start;
                            const isEnded = window && Date.now() >= window.end;
                            const timePeriod = formatAvailabilityWindow(window) || test.timePeriod;
                            const seriesSlug =
                              test.series?.slug ||
                              test.seriesSlug ||
                              test.series_slug ||
                              (test.category
                                ? String(test.category)
                                    .toLowerCase()
                                    .replace(/\s+/g, "-")
                                : "live-tests");
                            return (
                              <Link
                                key={test.id}
                                to={isScheduled || isEnded ? `/live-tests?when=${isScheduled ? "upcoming" : "past"}` : `/${seriesSlug}/tests/${test.id || test._id}/instructions?attemptNo=1`}
                                style={{ "--card-index": Math.min(idx, 4) }}
                                className="card-enter card-hover-lift cursor-card block p-3.5 sm:p-4 rounded-xl border bg-rose-50/35 dark:bg-rose-950/15 hover:bg-white dark:hover:bg-slate-800 border-rose-200/60 dark:border-rose-900/40 hover:border-rose-300 dark:hover:border-rose-700/60 hover:shadow-sm transition-all cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                              >
                                <div className="flex justify-between items-center mb-2">
                                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-bold rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/60">
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                                    {isScheduled ? "SCHEDULED" : isEnded ? "ENDED" : "LIVE"}
                                  </span>
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 tabular-nums">
                                    <Users className="w-3 h-3" />
                                    {(
                                      (Number(test.participants) || 0) / 1000
                                    ).toFixed(1)}
                                    k
                                  </span>
                                </div>
                                <h3
                                  className="font-semibold text-slate-900 dark:text-slate-100 text-sm mb-2 line-clamp-1 group-hover:text-rose-600 dark:group-hover:text-rose-400 transition-colors"
                                  title={test.title}
                                >
                                  {test.title}
                                </h3>
                                <div className="flex flex-col gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 mb-3 tabular-nums">
                                  <div className="flex items-center gap-2">
                                    <span className="flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                                      <Clock className="w-3 h-3 text-rose-400" />
                                      {test.duration}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300 bg-white/80 dark:bg-slate-900/60 px-2 py-1 rounded-md border border-slate-200/70 dark:border-slate-700/60">
                                    <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                                    <span
                                      className="break-words"
                                      title={timePeriod}
                                    >
                                      {timePeriod}
                                    </span>
                                  </div>
                                </div>
                                <span className="block w-full py-2 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/50 group-hover:bg-rose-600 group-hover:text-white group-hover:border-rose-600 text-xs font-semibold rounded-lg text-center transition-colors">
                                  {isScheduled ? "View Schedule" : isEnded ? "View Results" : "Start Now"}
                                </span>
                              </Link>
                            );
                          })
                        ) : (
                          <div className="text-center py-8 bg-slate-50/70 dark:bg-slate-800/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-700/70">
                            <Radio className="w-8 h-8 text-rose-300 dark:text-rose-800 mx-auto mb-2.5" />
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              No Live Tests Right Now
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                              New live tests are scheduled regularly.
                            </p>
                            <Link
                              to="/test-series"
                              className="text-xs text-indigo-600 dark:text-indigo-400 font-semibold hover:underline"
                            >
                              Browse Test Series →
                            </Link>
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
                        {freeQuizzesLoading ? (
                          <div className="space-y-2.5">
                            {[1, 2, 3].map((i, idx) => (
                              <div
                                key={i}
                                style={{ "--card-index": idx }}
                                className="card-enter p-3.5 sm:p-4 rounded-xl border bg-slate-50/80 dark:bg-slate-800/45 border-slate-200/80 dark:border-slate-700/70 space-y-2.5"
                              >
                                <div className="flex justify-between items-center">
                                  <div className="flex gap-1.5">
                                    <div className="h-4 w-11 rounded-md skeleton-enhanced" />
                                    <div className="h-4 w-10 rounded-md skeleton-enhanced" />
                                  </div>
                                  <div className="h-3.5 w-10 skeleton-enhanced" />
                                </div>
                                <div className="h-4 skeleton-enhanced w-4/5" />
                                <div className="h-3 skeleton-enhanced w-1/2" />
                                <div className="h-8 rounded-lg skeleton-enhanced w-full" />
                              </div>
                            ))}
                          </div>
                        ) : freeQuizzes.length > 0 ? (
                          freeQuizzes.map((test, idx) => {
                            const seriesSlug =
                              test.series?.slug ||
                              test.seriesSlug ||
                              test.series_slug ||
                              (test.category
                                ? String(test.category)
                                    .toLowerCase()
                                    .replace(/\s+/g, "-")
                                : "live-tests");
                            return (
                              <Link
                                key={test.id}
                                to={`/${seriesSlug}/tests/${test.id || test._id}/instructions?attemptNo=1`}
                                style={{ "--card-index": Math.min(idx, 4) }}
                                className="card-enter card-hover-lift cursor-card block p-3.5 sm:p-4 rounded-xl border bg-sky-50/35 dark:bg-sky-950/15 hover:bg-white dark:hover:bg-slate-800 border-sky-200/60 dark:border-sky-900/40 hover:border-sky-300 dark:hover:border-sky-700/60 hover:shadow-sm transition-all cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                              >
                                <div className="flex justify-between items-center mb-2">
                                  <div className="flex items-center gap-1.5">
                                    <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/60">
                                      QUIZ
                                    </span>
                                    <span className="px-2 py-0.5 text-[10px] font-semibold rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/60">
                                      FREE
                                    </span>
                                  </div>
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 tabular-nums">
                                    <Users className="w-3 h-3" />
                                    {(
                                      (Number(test.participants) || 0) / 1000
                                    ).toFixed(1)}
                                    k
                                  </span>
                                </div>
                                <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-sm mb-2 line-clamp-1 group-hover:text-sky-700 dark:group-hover:text-sky-400 transition-colors">
                                  {test.title}
                                </h3>
                                <div className="flex items-center gap-2.5 text-[11px] text-slate-500 dark:text-slate-400 mb-3 tabular-nums">
                                  <span className="flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                                    <Clock className="w-3 h-3 text-sky-500" />
                                    {test.duration}
                                  </span>
                                  <span className="truncate">
                                    {test.startTime}
                                  </span>
                                </div>
                                <span className="block w-full py-2 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/50 group-hover:bg-sky-600 group-hover:text-white group-hover:border-sky-600 text-xs font-semibold rounded-lg text-center transition-colors">
                                  Start Now
                                </span>
                              </Link>
                            );
                          })
                        ) : (
                          <div className="text-center py-8 bg-slate-50/70 dark:bg-slate-800/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-700/70">
                            <HelpCircle className="w-8 h-8 text-sky-300 dark:text-sky-800 mx-auto mb-2.5" />
                            <p className="text-sm font-semibold text-slate-700 dark:text-slate-300 mb-1">
                              No Free Quizzes Available
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                              Practice quizzes are added frequently.
                            </p>
                            <Link
                              to="/test-series"
                              className="text-xs text-indigo-600 dark:text-indigo-400 font-semibold hover:underline"
                            >
                              Explore Test Series →
                            </Link>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </ScrollReveal>

            {/* MY EXAMS */}
            <ScrollReveal direction="up" delay={0.08} distance={20}>
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="bg-gradient-to-r from-sky-50/80 via-indigo-50/55 to-teal-50/55 dark:from-sky-950/35 dark:via-indigo-950/25 dark:to-teal-950/25 px-4 sm:px-5 py-3.5 border-b border-sky-100/70 dark:border-slate-800 flex justify-between items-center gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200/70 dark:border-sky-800/50 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                      <Target className="w-4 h-4" />
                    </div>
                    <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight truncate">
                      My Exams
                    </h2>
                    {enrolledExams.length > 0 && (
                      <span className="bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-800/50 text-[10px] sm:text-xs font-semibold px-2 py-0.5 rounded-full tabular-nums shrink-0">
                        {enrolledExams.length} Enrolled
                      </span>
                    )}
                  </div>
                  <Link
                    to="/exams"
                    className="text-xs sm:text-sm text-indigo-600 dark:text-indigo-400 font-semibold hover:text-indigo-700 dark:hover:text-indigo-300 flex items-center gap-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                  >
                    <span>
                      Browse <span className="hidden sm:inline">Exams</span>
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>

                <div className="p-3.5 sm:p-4 md:p-5">
                  {enrolledExams.length > 0 ? (
                    <div
                      ref={examsScrollRef}
                      className={`flex gap-3 sm:gap-4 overflow-x-auto pb-2 pt-0.5 snap-x snap-mandatory no-scrollbar ${
                        enrolledExams.length <= 2 ? "w-full" : ""
                      }`}
                    >
                      {enrolledExams.map((exam, idx) => (
                        <Link
                          key={exam.examId || exam.id}
                          to={`/exam/${exam.examId || exam.id}`}
                          style={{ "--card-index": Math.min(idx, 5) }}
                          className={`card-enter card-hover-lift cursor-card p-3.5 sm:p-4 bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 rounded-xl border border-slate-200/75 dark:border-slate-700/70 hover:border-indigo-300 dark:hover:border-indigo-500/50 hover:shadow-sm cursor-pointer transition-all group snap-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                            enrolledExams.length === 1
                              ? "w-full max-w-full"
                              : enrolledExams.length === 2
                                ? "w-[44vw] sm:w-auto sm:flex-1 sm:min-w-[260px] shrink-0 sm:shrink"
                                : "w-[44vw] sm:w-[280px] sm:flex-1 sm:min-w-[240px] sm:max-w-[340px] shrink-0"
                          }`}
                        >
                          <div className="flex items-center gap-2.5 sm:gap-3 mb-3">
                            <div className="w-9 h-9 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-lg shrink-0">
                              {exam.icon}
                            </div>
                            <div className="flex-1 min-w-0">
                              <h3 className="font-semibold text-slate-900 dark:text-slate-100 text-xs sm:text-sm truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                                {exam.name}
                              </h3>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                                {exam.description || "View details"}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[11px] sm:text-xs pt-2 border-t border-slate-200/70 dark:border-slate-700/60">
                            <span className="text-indigo-600 dark:text-indigo-400 font-semibold">
                              View Details
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 group-hover:translate-x-0.5 transition-all" />
                          </div>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <div className="text-center py-6 bg-slate-50/70 dark:bg-slate-800/30 rounded-xl border border-dashed border-slate-200 dark:border-slate-700/70">
                      <div className="w-9 h-9 rounded-lg bg-sky-50 dark:bg-sky-950/50 border border-sky-200/60 dark:border-sky-800/50 text-sky-600 dark:text-sky-400 flex items-center justify-center mx-auto mb-2.5">
                        <Target className="w-4 h-4" />
                      </div>
                      <p className="text-slate-500 dark:text-slate-400 text-sm mb-3">
                        You haven't enrolled in any exams yet
                      </p>
                      <Link
                        to="/exams"
                        className="inline-flex items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors"
                      >
                        Browse Exams <ArrowRight className="w-4 h-4" />
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            </ScrollReveal>

            {/* AI STUDY ASSISTANT & DUE FOR REVIEW */}
            <ScrollReveal direction="up" delay={0.1} distance={20}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
                {/* AI STUDY ASSISTANT CARD */}
                <div className="card-hover-lift cursor-card bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="bg-gradient-to-r from-indigo-50/80 via-teal-50/55 to-sky-50/55 dark:from-indigo-950/35 dark:via-teal-950/25 dark:to-sky-950/25 px-4 py-3 border-b border-indigo-100/70 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                          <Brain className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 tracking-tight leading-none truncate">
                            AI Study Assistant
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-none truncate">
                            Smart tutor & daily insights
                          </p>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200/70 dark:border-indigo-800/50 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wider shrink-0">
                        AI Tutor
                      </span>
                    </div>

                    <div className="p-4 space-y-3.5">
                      {dailyTip ? (
                        <div className="bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-200/60 dark:border-indigo-800/50 rounded-xl p-3.5">
                          <div className="flex items-start gap-2">
                            <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                            <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                              "{dailyTip}"
                            </p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                          Get a personalized daily study strategy or ask our
                          Socratic AI tutor any subject doubt.
                        </p>
                      )}

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={tipLoading}
                          onClick={async () => {
                            if (tipLoading) return;
                            setTipLoading(true);
                            try {
                              const tip = await aiAPI.getDailyTip();
                              setDailyTip(tip);
                            } catch {
                              setDailyTip(null);
                            } finally {
                              setTipLoading(false);
                            }
                          }}
                          className="w-full py-2 px-3 bg-indigo-50/70 dark:bg-indigo-950/40 hover:bg-indigo-100/80 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 rounded-xl border border-indigo-200/60 dark:border-indigo-800/50 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          <span>{tipLoading ? "Loading..." : "Daily Tip"}</span>
                        </button>

                        <Link
                          to="/ai-tutor"
                          className="w-full py-2 px-3 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl border border-slate-200/80 dark:border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                        >
                          <Brain className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                          <span>Ask AI Tutor</span>
                        </Link>
                      </div>
                    </div>
                  </div>

                  <div className="px-4 pb-4">
                    <Link
                      to="/practice"
                      className="block w-full text-center py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-xl shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                    >
                      Launch Practice Lab →
                    </Link>
                  </div>
                </div>

                {/* DUE FOR REVIEW CARD */}
                <div className="card-hover-lift cursor-card bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="bg-gradient-to-r from-amber-50/80 via-orange-50/50 to-amber-50/55 dark:from-amber-950/30 dark:via-orange-950/20 dark:to-amber-950/25 px-4 py-3 border-b border-amber-100/70 dark:border-slate-800 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/50 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                          <Timer className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-bold text-sm text-slate-900 dark:text-slate-100 tracking-tight leading-none truncate">
                            Due for Review
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-none truncate">
                            Spaced repetition deck
                          </p>
                        </div>
                      </div>

                      {dueRevisions.length > 0 ? (
                        <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 text-xs font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 shrink-0">
                          {dueRevisions.length} Due
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/60 text-[10px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider shrink-0">
                          Caught Up
                        </span>
                      )}
                    </div>

                    <div className="p-4">
                      {dueRevisions.length === 0 ? (
                        <div className="text-center py-4 px-2 bg-emerald-50/35 dark:bg-emerald-950/15 rounded-xl border border-dashed border-emerald-200/70 dark:border-emerald-800/40">
                          <div className="w-9 h-9 rounded-full bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-800/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto mb-2">
                            <CheckCircle className="w-4 h-4" />
                          </div>
                          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            No Pending Revisions
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Your memory deck is up to date.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {dueRevisions.slice(0, 3).map((rev, i) => (
                            <div
                              key={i}
                              className="flex items-center justify-between gap-2 p-2.5 bg-amber-50/50 dark:bg-amber-950/20 rounded-xl border border-amber-200/60 dark:border-amber-800/40"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <RefreshCw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {rev.topic_name ||
                                    rev.question_text?.substring(0, 38) ||
                                    `Revision Topic ${i + 1}`}
                                </span>
                              </div>
                              <span className="px-2 py-0.5 bg-amber-100/80 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 text-[10px] font-semibold rounded-md shrink-0">
                                Due
                              </span>
                            </div>
                          ))}
                          {dueRevisions.length > 3 && (
                            <p className="text-[11px] text-center text-slate-500 dark:text-slate-400 font-medium pt-1 tabular-nums">
                              +{dueRevisions.length - 3} more items
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="px-4 pb-4">
                    <Link
                      to="/spaced-repetition"
                      className={`block w-full text-center py-2.5 text-xs font-semibold rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
                        dueRevisions.length > 0
                          ? "bg-amber-600 hover:bg-amber-700 text-white shadow-xs"
                          : "bg-amber-50/90 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/50"
                      }`}
                    >
                      {dueRevisions.length > 0
                        ? "Start Review Session →"
                        : "Open Spaced Repetition →"}
                    </Link>
                  </div>
                </div>
              </div>
            </ScrollReveal>
          </div>

          {/* RIGHT COLUMN - SIDEBAR */}
          <div className="lg:col-span-4 space-y-4 sm:space-y-6">
            {/* RECENT ACTIVITY */}
            <ScrollReveal direction="up" delay={0.05} distance={18}>
              <RecentActivity
                recentActivity={recentActivity}
                status={attemptsStatus}
              />
            </ScrollReveal>

            {/* TOP PERFORMERS */}
            <ScrollReveal direction="up" delay={0.1} distance={18}>
              <TopPerformers
                user={user}
                userStats={userStats}
                topPerformersLoading={topPerformersLoading}
                topPerformers={topPerformers}
              />
            </ScrollReveal>

            {/* RECOMMENDED TEST SERIES */}
            <ScrollReveal direction="up" delay={0.14} distance={18}>
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="bg-gradient-to-r from-teal-50/80 via-sky-50/55 to-indigo-50/55 dark:from-teal-950/30 dark:via-sky-950/25 dark:to-indigo-950/25 px-4 py-3 border-b border-teal-100/70 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/50 border border-teal-200/70 dark:border-teal-800/50 flex items-center justify-center text-teal-600 dark:text-teal-400 shrink-0">
                      <Zap className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 tracking-tight leading-none truncate">
                        Recommended For You
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 leading-none truncate">
                        Curated for your exam goals
                      </p>
                    </div>
                  </div>

                  <Link
                    to="/test-series"
                    className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 px-2 py-1 rounded-lg hover:bg-indigo-50/80 dark:hover:bg-indigo-950/40 flex items-center gap-0.5 transition-colors shrink-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    <span>Explore</span>
                    <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </Link>
                </div>

                <div className="p-3.5 space-y-2.5">
                  {testSeries.slice(0, 4).map((series, idx) => {
                    const seriesId = series.slug || series.id || series._id;
                    const emoji = getCategoryEmojiForDashboard(
                      series.categoryName || series.category,
                    );
                    const enrolled =
                      isSeriesEnrolled(user, series) ||
                      isSeriesEnrolled(userEnrolledSeries, series);
                    const { totalTests: totalCount, freeTests: freeCount } =
                      getSeriesTestStats(series);
                    const isProSeries = Boolean(
                      series.isPro ||
                      series.is_pro ||
                      (freeCount === 0 && totalCount > 0),
                    );

                    return (
                      <Link
                        key={series._id || series.id}
                        to={`/test-series/${seriesId}`}
                        style={{ "--card-index": Math.min(idx, 4) }}
                        className="card-enter card-hover-lift cursor-card group relative flex items-center gap-3 p-2.5 sm:p-3 bg-slate-50/70 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 rounded-xl border border-slate-200/70 dark:border-slate-700/60 hover:border-indigo-300/80 dark:hover:border-indigo-500/40 hover:shadow-xs transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      >
                        <div className="w-9 h-9 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-lg shrink-0">
                          {series.icon || emoji}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 mb-0.5">
                            <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider truncate">
                              {series.categoryName ||
                                series.category ||
                                "Test Series"}
                            </span>
                            {isProSeries ? (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/50 flex items-center gap-0.5 shrink-0">
                                <Crown className="w-2.5 h-2.5" /> PRO
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/50 shrink-0">
                                FREE
                              </span>
                            )}
                          </div>

                          <h3 className="font-semibold text-xs text-slate-900 dark:text-slate-100 truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                            {series.title}
                          </h3>

                          <div className="flex items-center gap-2 mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            <span className="flex items-center gap-1 font-medium">
                              <BookOpen className="w-3 h-3 text-slate-400 dark:text-slate-500" />
                              {totalCount} Tests
                            </span>
                            {freeCount > 0 && (
                              <span className="text-emerald-600 dark:text-emerald-400 font-semibold text-[10px]">
                                • {freeCount} Free
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 flex items-center">
                          {enrolled ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60">
                              <CheckCircle className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              <span>Enrolled</span>
                            </span>
                          ) : (
                            <div className="w-7 h-7 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 group-hover:border-indigo-300 dark:group-hover:border-indigo-700 transition-colors">
                              <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                            </div>
                          )}
                        </div>
                      </Link>
                    );
                  })}

                  <Link
                    to="/test-series"
                    className="mt-2 w-full py-2 px-3 text-center text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 hover:bg-indigo-100/80 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/50 rounded-xl border border-indigo-200/70 dark:border-indigo-800/50 flex items-center justify-center gap-1.5 transition-colors group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                  >
                    <span>Browse All Test Series</span>
                    <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                  </Link>
                </div>
              </div>
            </ScrollReveal>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
