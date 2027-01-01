import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import {
  Calendar,
  Zap,
  Loader2,
  Radio,
  Trophy,
  Search,
  Target,
  ArrowRight,
  RefreshCw,
  X,
} from "lucide-react";
import { api, getExams } from "../../shared/lib/dataService.js";
import { getSocket } from "../../shared/lib/websocket.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../../shared/providers/AuthContext";
import { toast } from "react-hot-toast";
import { TestCard } from "../../shared/components";
import {
  getTestStartDate,
  getTestEndDate,
  getEffectiveTestEndDate,
  SEVEN_DAYS_MS,
  checkIsLiveExpired,
  checkIsArchivedLive,
  checkIsUpcoming,
  checkIsComingSoon,
  checkIsLive,
  checkIsQuiz,
  isPublishedCatalogTest,
  getTestId as getTestIdShared,
  formatDateRange as formatDateRangeShared,
} from "../../shared/utils/testClassification";
import { getErrorMessage } from "../../shared/lib/apiClient.js";
import { LiveStartsIn, LiveTimeLeft } from "./components/LiveCountdown";

const EMPTY_ROSTER = [];

const normalizeExamFilter = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[-_\s]+/g, " ")
    .trim();

const VALID_FORMATS = new Set(["tests", "quizzes"]);
const VALID_WINDOWS = new Set(["active", "upcoming", "past"]);

// The raw live roster carries both numeric and UUID fields; the quiz DTO may
// carry only the numeric ID or a prefixed public ID. Use the stable internal
// identity where present, and namespace standalone quizzes (a different table).
const rosterIdentity = (test) => {
  const internal = [test?.dbId, test?._id, test?.id, test?.test_id].find((id) =>
    /^\d+$/.test(String(id ?? "")),
  );
  const id = internal ?? getTestIdShared(test);
  return id === "" || id == null
    ? null
    : `${test?.sourceTable === "quizzes" ? "quiz" : "test"}:${id}`;
};

export default function LiveTests({ defaultFormat = "tests" }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();

  const urlFormat = searchParams.get("tab");
  const initialFormat = VALID_FORMATS.has(urlFormat)
    ? urlFormat
    : defaultFormat;

  // State
  const urlWindow = searchParams.get("when");
  const [activeTab, setActiveTab] = useState(
    VALID_WINDOWS.has(urlWindow) ? urlWindow : "active",
  );
  const windowChosen = useRef(VALID_WINDOWS.has(urlWindow));
  const chooseWindow = (next) => {
    windowChosen.current = true;
    setActiveTab(next);
  };
  const [formatFilter, setFormatFilter] = useState(initialFormat); // 'tests' | 'quizzes'
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedExam, setSelectedExam] = useState("all");
  const [selectedSubject, setSelectedSubject] = useState("all");
  const [registeringId, setRegisteringId] = useState(null);
  const [registeredTests, setRegisteredTests] = useState(() => new Set());
  const [scheduleRevision, setScheduleRevision] = useState(0);

  useEffect(() => {
    if (VALID_WINDOWS.has(urlWindow)) {
      windowChosen.current = true;
      setActiveTab(urlWindow);
    }
  }, [urlWindow]);

  // Sync format filter when navigating between /live-tests and /quizzes
  useEffect(() => {
    const paramTab = searchParams.get("tab");
    setFormatFilter(VALID_FORMATS.has(paramTab) ? paramTab : defaultFormat);
  }, [defaultFormat, searchParams]);

  const handleFormatChange = useCallback(
    (nextFormat) => {
      setFormatFilter(nextFormat);
      const next = new URLSearchParams(searchParams);
      if (nextFormat === defaultFormat) {
        next.delete("tab");
      } else {
        next.set("tab", nextFormat);
      }
      setSearchParams(next, { replace: true });
    },
    [defaultFormat, searchParams, setSearchParams],
  );

  // Fetch Live Tests & Quizzes Query
  const {
    data: allTests = EMPTY_ROSTER,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["live-tests"],
    queryFn: async () => {
      const response = await api.get("/api/live-tests?limit=50");
      const first = response.data?.data || [];
      const pages = Number(response.data?.pagination?.totalPages || 1);
      if (pages <= 1) return first;
      const roster = [...first];
      // Counts refer to the complete current catalog, not just the first page.
      for (let page = 2; page <= pages; page++) {
        const next = await api.get(`/api/live-tests?limit=50&page=${page}`);
        roster.push(...(next.data?.data || []));
      }
      return roster;
    },
    staleTime: 1000 * 60 * 2, // 2 mins
    refetchInterval: 1000 * 30, // 30s
  });

  // Fetch full Quizzes catalog lazily when viewing the Quizzes tab
  const {
    data: catalogQuizzes = EMPTY_ROSTER,
    isLoading: loadingQuizzes,
    refetch: refetchQuizzes,
  } = useQuery({
    queryKey: ["catalog-quizzes-merged"],
    queryFn: async () => {
      const response = await api.get("/api/tests/tag/quizzes");
      const items = response.data?.data;
      return Array.isArray(items) ? items : [];
    },
    enabled: formatFilter === "quizzes",
    staleTime: 1000 * 60 * 2,
  });

  // Fetch user attempts to pre-populate registered tests
  const { data: userAttempts = [] } = useQuery({
    queryKey: ["live-registrations", user?.id],
    queryFn: async () => {
      try {
        const res = await api.get("/api/live-tests/registrations");
        return res.data?.data || [];
      } catch {
        return [];
      }
    },
    enabled: !!user,
    staleTime: 1000 * 60,
  });

  useEffect(() => {
    setRegisteredTests(new Set());
  }, [user?.id]);

  useEffect(() => {
    if (Array.isArray(userAttempts) && userAttempts.length > 0) {
      setRegisteredTests((prev) => {
        const next = new Set(prev);
        userAttempts.forEach((a) => {
          const sessionId = a.live_session_id ?? a.liveSessionId;
          if (sessionId) next.add(`session:${sessionId}`);
          for (const testId of [
            a.public_id,
            a.publicId,
            a.slug,
            a.testId,
            a.test_id,
            a.id,
          ]) {
            if (testId) next.add(String(testId));
          }
        });
        return next;
      });
    }
  }, [userAttempts]);

  // Fetch real categories from database
  const { data: serverCategories = [] } = useQuery({
    queryKey: ["test-categories-roots"],
    queryFn: async () => {
      const res = await api.get("/api/test-categories/roots");
      return res.data?.data || [];
    },
    staleTime: 1000 * 60 * 10,
  });

  // Exams directory (display-only enrichment for the exam filter)
  const { data: examsDirectory = [] } = useQuery({
    queryKey: ["exams-directory"],
    queryFn: () => getExams(),
    staleTime: 1000 * 60 * 10,
  });

  // Extract real exams list
  const examOptions = useMemo(() => {
    const EXCLUDED = new Set([
      "live tests",
      "live-tests",
      "mock tests",
      "mock-tests",
      "test series",
      "test-series",
      "tests",
      "quizzes",
      "live quizzes",
      "live-quizzes",
      "live quiz",
      "live-quiz",
      "speed quizzes",
      "speed quiz",
    ]);

    const map = new Map();
    const labels = new Set();
    const addOption = (value, label) => {
      const id = normalizeExamFilter(value);
      const normalizedLabel = normalizeExamFilter(label);
      if (
        !id ||
        !normalizedLabel ||
        map.has(id) ||
        labels.has(normalizedLabel) ||
        EXCLUDED.has(id)
      )
        return;
      map.set(id, label);
      labels.add(normalizedLabel);
    };
    addOption("all", "Exams");

    if (Array.isArray(serverCategories)) {
      serverCategories.forEach((cat) => {
        const label = cat.name || cat.title;
        addOption(cat.slug || label, label);
      });
    }

    if (Array.isArray(examsDirectory)) {
      examsDirectory.forEach((exam) => {
        const label = exam.name || exam.title || exam.examName;
        addOption(exam.slug || label, label);
      });
    }

    allTests.forEach((test) => {
      const label =
        test.examName || test.exam || test.category || test.categoryName;
      if (typeof label === "string") addOption(label, label.trim());
    });

    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [serverCategories, examsDirectory, allTests]);

  // Extract real subjects list
  const subjectOptions = useMemo(() => {
    const EXCLUDED = new Set([
      "live tests",
      "live-tests",
      "mock tests",
      "mock-tests",
      "test series",
      "test-series",
      "tests",
      "quizzes",
      "live quizzes",
      "live-quizzes",
      "live quiz",
      "live-quiz",
      "speed quizzes",
      "speed quiz",
      "all",
    ]);

    const map = new Map();
    map.set("all", "Subjects");

    allTests.forEach((test) => {
      const sub =
        test.subject ||
        test.subjectName ||
        test.subCategory ||
        test.sub_category ||
        test.sectionName;
      if (sub && typeof sub === "string" && sub.trim()) {
        const id = sub.toLowerCase().trim();
        if (!EXCLUDED.has(id) && !map.has(id)) {
          map.set(id, sub.trim());
        }
      }
    });

    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [allTests]);

  // WebSocket for Real-time presence & alerts
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handleSeriesUpdate = () => {
      queryClient.invalidateQueries({ queryKey: ["live-tests"] });
    };

    const handleTestStarted = (data) => {
      const isQuizItem = data?.itemType === "quiz" || data?.type === "quiz";
      toast.success(
        `🚀 Live ${isQuizItem ? "Quiz" : "Test"} "${data?.title || "New Session"}" is now LIVE!`,
        {
          duration: 6000,
          icon: isQuizItem ? "⚡" : "🔥",
        },
      );
      queryClient.invalidateQueries({ queryKey: ["live-tests"] });
    };

    socket.on("series:updated", handleSeriesUpdate);
    socket.on("live:test_started", handleTestStarted);

    return () => {
      socket.off("series:updated", handleSeriesUpdate);
      socket.off("live:test_started", handleTestStarted);
    };
  }, [queryClient]);

  // Helper to determine if an item is a Quiz vs Full Test
  const isQuiz = useCallback((test) => {
    return checkIsQuiz(test) || test.sourceTable === "quizzes";
  }, []);

  // One visible, deduplicated roster feeds both counts and cards.
  const directoryItems = useMemo(() => {
    const seen = new Set();
    return [...allTests, ...catalogQuizzes.filter(isQuiz)].filter((test) => {
      if (!isPublishedCatalogTest(test, { allowScheduled: true })) return false;
      const id = rosterIdentity(test);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }, [allTests, catalogQuizzes, isQuiz]);

  // Reclassify the roster only when a scheduled boundary is crossed, not
  // every second. Countdown text updates independently in the visible cards.
  useEffect(() => {
    const now = Date.now();
    let next = Infinity;
    for (const test of directoryItems) {
      const start = getTestStartDate(test);
      const end = getEffectiveTestEndDate(test)?.getTime();
      const boundaries = [
        start ? new Date(start).getTime() : NaN,
        end + 1, // expiry check uses a strict less-than comparison
        end + SEVEN_DAYS_MS + 1,
      ];
      for (const at of boundaries) {
        if (at > now && at < next) next = at;
      }
    }
    if (!Number.isFinite(next)) return;
    const timeout = setTimeout(
      () => setScheduleRevision((revision) => revision + 1),
      Math.min(next - now, 2_147_483_647),
    );
    return () => clearTimeout(timeout);
  }, [directoryItems, scheduleRevision]);

  // Split and categorize tests & quizzes
  const { liveTests, upcomingTests, pastTests } = useMemo(() => {
    const now = new Date();
    const live = [];
    const upcoming = [];
    const past = [];

    directoryItems.forEach((t) => {
      const isExpired = checkIsLiveExpired(t);
      const isArchived = checkIsArchivedLive(t);
      const dateVal = getTestStartDate(t);
      const scheduled = dateVal ? new Date(dateVal) : null;

      if (checkIsComingSoon(t)) {
        if (t.eventWindow !== "unavailable") upcoming.push(t);
        return;
      }
      if (isArchived) {
        // Fully archived after 7 days: hidden from LiveTests listing
        return;
      } else if (isExpired) {
        past.push(t);
      } else if (scheduled && scheduled > now) {
        upcoming.push(t);
      } else {
        live.push(t);
      }
    });

    return {
      liveTests: live,
      upcomingTests: upcoming,
      pastTests: past,
    };
  }, [directoryItems, scheduleRevision]);

  // A scheduled test should be discoverable from the directory's default
  // view when there is no running event. Never override an explicit tab choice.
  useEffect(() => {
    if (windowChosen.current) return;
    const matchesFormat = (test) =>
      isQuiz(test) === (formatFilter === "quizzes");
    if (liveTests.some(matchesFormat)) setActiveTab("active");
    else if (upcomingTests.some(matchesFormat)) setActiveTab("upcoming");
  }, [liveTests, upcomingTests, formatFilter, isQuiz]);

  // Count tests vs quizzes for the currently selected active tab
  const formatCounts = useMemo(() => {
    let list = [];
    if (activeTab === "active") list = liveTests;
    else if (activeTab === "upcoming") list = upcomingTests;
    else if (activeTab === "past") list = pastTests;

    let tests = 0;
    let quizzes = 0;

    list.forEach((t) => {
      if (isQuiz(t)) quizzes++;
      else tests++;
    });

    return { tests, quizzes };
  }, [activeTab, liveTests, upcomingTests, pastTests, isQuiz]);

  // Filter tests based on active tab, format filter (tests vs quizzes), search, exam, and subject
  const displayedTests = useMemo(() => {
    let list = [];
    if (activeTab === "active") list = liveTests;
    else if (activeTab === "upcoming") list = upcomingTests;
    else if (activeTab === "past") list = pastTests;

    const selectedExamLabel = normalizeExamFilter(
      examOptions.find(({ id }) => id === selectedExam)?.label,
    );
    const searchText = searchQuery.trim().toLowerCase();

    return list.filter((test) => {
      // Format Filter (Live Tests vs Quizzes)
      const treatAsQuiz = isQuiz(test) || test.sourceTable === "quizzes";
      if (formatFilter === "tests" && treatAsQuiz) return false;
      if (formatFilter === "quizzes" && !treatAsQuiz) return false;

      // Search query filter
      if (searchText) {
        const q = searchText;
        const titleMatch = String(test.title || "")
          .toLowerCase()
          .includes(q);
        const descMatch = String(test.description || "")
          .toLowerCase()
          .includes(q);
        const catMatch = String(test.category || test.categoryName || "")
          .toLowerCase()
          .includes(q);
        const subCatMatch = String(test.subCategory || test.sub_category || "")
          .toLowerCase()
          .includes(q);
        const examMatch = String(test.examName || test.exam || "")
          .toLowerCase()
          .includes(q);
        const subjectMatch = String(test.subject || test.subjectName || "")
          .toLowerCase()
          .includes(q);
        const tagMatch =
          Array.isArray(test.tags) &&
          test.tags.some((t) => String(t).toLowerCase().includes(q));
        if (
          !titleMatch &&
          !descMatch &&
          !catMatch &&
          !subCatMatch &&
          !examMatch &&
          !subjectMatch &&
          !tagMatch
        ) {
          return false;
        }
      }

      // Exam filter
      if (selectedExam !== "all") {
        const matchExam = [
          test.examSlug,
          test.exam_slug,
          test.examName,
          test.exam,
          test.category,
          test.categoryName,
          test.title,
          ...(Array.isArray(test.tags) ? test.tags : []),
        ].some((field) => {
          const value = normalizeExamFilter(field);
          return (
            value.includes(selectedExam) ||
            (selectedExamLabel && value.includes(selectedExamLabel))
          );
        });
        if (!matchExam) return false;
      }

      // Subject filter
      if (selectedSubject !== "all") {
        const sub = selectedSubject.toLowerCase();
        const matchSub =
          String(test.subCategory || test.sub_category || "")
            .toLowerCase()
            .includes(sub) ||
          String(test.subject || test.subjectName || "")
            .toLowerCase()
            .includes(sub) ||
          String(test.sectionName || "")
            .toLowerCase()
            .includes(sub) ||
          String(test.title || "")
            .toLowerCase()
            .includes(sub) ||
          (Array.isArray(test.tags) &&
            test.tags.some((t) => String(t).toLowerCase().includes(sub)));
        if (!matchSub) return false;
      }

      return true;
    });
  }, [
    activeTab,
    formatFilter,
    liveTests,
    upcomingTests,
    pastTests,
    searchQuery,
    selectedExam,
    examOptions,
    selectedSubject,
    isQuiz,
  ]);

  const getTestId = (test) => getTestIdShared(test);

  const formatTime = (date) => {
    if (!date) return "--:--";
    return new Date(date).toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  const formatDate = (date) => {
    if (!date) return "Flexible";
    return new Date(date).toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
  };

  const getScheduleWindowText = (test) => {
    const start = getTestStartDate(test);
    const end = getTestEndDate(test);
    if (!start) return "Flexible Schedule";

    const startFmt = `${formatDate(start)}, ${formatTime(start)}`;
    if (!end) return `Starts: ${startFmt}`;

    const endFmt = `${formatDate(end)}, ${formatTime(end)}`;
    const diffHours = Math.round((new Date(end) - new Date(start)) / 3600000);
    const windowBadge = diffHours > 0 ? ` (${diffHours}h Window)` : "";
    return `${startFmt} → ${endFmt} IST${windowBadge}`;
  };

  const handleEnterArena = (test) => {
    if (!user) {
      navigate("/login", { state: { from: "/live-tests" } });
      return;
    }
    if (checkIsComingSoon(test)) {
      chooseWindow("upcoming");
      return;
    }
    navigate(`/live-tests/${getTestId(test)}`);
  };

  const handleRegister = async (test) => {
    if (!user) {
      navigate("/login", { state: { from: "/live-tests" } });
      return;
    }

    const testId = getTestId(test);
    if (registeringId === testId) return;

    try {
      setRegisteringId(testId);
      const response = await api.post(
        `/api/live-tests/${test.liveTestId ?? test.live_test_id ?? testId}/register`,
      );
      void queryClient.invalidateQueries({
        queryKey: ["live-registrations", user?.id],
      });

      setRegisteredTests((prev) => {
        const next = new Set(prev);
        next.add(testId);
        const sessionId = test.liveTestId ?? test.live_test_id;
        if (sessionId) next.add(`session:${sessionId}`);
        return next;
      });

      const itemLabel = isQuiz(test) ? "live quiz" : "live test";
      toast.success(
        response.data?.alreadyRegistered
          ? `You are already registered for this ${itemLabel}!`
          : `✓ Registration confirmed! We will notify you when the ${itemLabel} arena opens.`,
      );
    } catch (error) {
      logger.error("Failed to register for live session:", error);
      toast.error(
        getErrorMessage(error) || "Unable to register at this moment.",
      );
    } finally {
      setRegisteringId(null);
    }
  };

  const countForFormat = (rows) =>
    rows.filter((test) => isQuiz(test) === (formatFilter === "quizzes")).length;

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    selectedExam !== "all" ||
    selectedSubject !== "all";

  const handleResetFilters = () => {
    setSearchQuery("");
    setSelectedExam("all");
    setSelectedSubject("all");
  };

  const handleRefresh = () => {
    refetch();
    if (formatFilter === "quizzes") refetchQuizzes();
  };

  const showLoading =
    (isLoading && allTests.length === 0) ||
    (formatFilter === "quizzes" &&
      loadingQuizzes &&
      displayedTests.length === 0);

  // Render clean 2-column grid (no redundant sub-headers or filler text)
  const renderTwoColumnSection = (items, extraCardProps = {}) => {
    if (!items || items.length === 0) return null;

    return (
      <div
        key={`${activeTab}-${formatFilter}`}
        className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-fade-in motion-reduce:animate-none"
      >
        {items.map((test) => {
          const testId = getTestId(test);
          const isLiveSession =
            Boolean(
              test.isLive ||
              test.is_live ||
              test.liveTestId ||
              test.live_test_id,
            ) || Boolean(getTestStartDate(test));
          const isLiveBadge = isLiveSession && checkIsLive(test);
          const isUpcomingBadge = isLiveSession && checkIsUpcoming(test);
          const scheduleText = getScheduleWindowText(test);
          const dateRangeText = formatDateRangeShared(
            getTestStartDate(test),
            getTestEndDate(test),
            test.duration || 60,
          );

          return (
            <div key={testId} className="flex flex-col gap-1.5">
              {isLiveSession && !checkIsComingSoon(test) && (
                <div
                  className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 px-1"
                  aria-live="polite"
                >
                  {isLiveBadge && (
                    <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse motion-reduce:animate-none" />
                      LIVE
                    </span>
                  )}
                  {isUpcomingBadge && (
                    <LiveStartsIn start={getTestStartDate(test)} />
                  )}
                  <span title={scheduleText} className="truncate">
                    {scheduleText}
                  </span>
                  <LiveTimeLeft end={getTestEndDate(test)} />
                  {dateRangeText && (
                    <span
                      className="text-slate-400 dark:text-slate-500 hidden sm:inline"
                      title={dateRangeText}
                    >
                      {dateRangeText}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleEnterArena(test)}
                    className="ml-auto inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 hover:underline font-bold shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                    title={`Enter arena: ${test.title || "live session"}`}
                  >
                    Enter Arena{" "}
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
              <TestCard
                key={testId}
                test={test}
                user={user}
                isLiveArena={isLiveSession}
                onRegister={extraCardProps.onRegister}
                isRegistered={
                  extraCardProps.isRegistered?.(testId, test) ??
                  extraCardProps.isRegistered
                }
                isRegistering={
                  extraCardProps.isRegistering?.(testId) ??
                  extraCardProps.isRegistering
                }
                showLeaderboardAndReview={
                  extraCardProps.showLeaderboardAndReview
                }
              />
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-10">
      <Helmet>
        <title>
          {formatFilter === "quizzes"
            ? "Quizzes & Live Tests | Trstprep"
            : "Live Tests & Quizzes | Trstprep"}
        </title>
        <meta
          name="description"
          content="Attempt synchronized live tests and daily quizzes with real-time leaderboards on Trstprep."
        />
      </Helmet>

      {/* Compact Unified Header */}
      <section className="bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 py-4 sm:py-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 border border-rose-200/70 dark:border-rose-800/60 text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse motion-reduce:animate-none" />
                  Live Arena
                </span>
              </div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 dark:text-white mt-1.5">
                Live Tests &amp; Quizzes
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                Scheduled live tests and daily quizzes in one place.
              </p>
            </div>

            {/* Status Tabs */}
            <div className="flex items-center gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/70 overflow-x-auto no-scrollbar self-start md:self-auto shrink-0">
              {[
                {
                  id: "active",
                  label: "Live Now",
                  count: countForFormat(liveTests),
                  icon: Radio,
                  isLive: true,
                },
                {
                  id: "upcoming",
                  label: "Upcoming",
                  count: countForFormat(upcomingTests),
                  icon: Calendar,
                },
                {
                  id: "past",
                  label: "Past Tests",
                  count: countForFormat(pastTests),
                  icon: Trophy,
                },
              ].map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => chooseWindow(tab.id)}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-all motion-reduce:transition-none shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? "bg-white dark:bg-slate-900 text-indigo-700 dark:text-indigo-300 shadow-sm"
                        : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 ${
                        tab.isLive
                          ? "text-rose-500 animate-pulse motion-reduce:animate-none"
                          : ""
                      }`}
                      aria-hidden="true"
                    />
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-mono tabular-nums font-bold ${
                        isActive
                          ? "bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300"
                          : "bg-slate-200/70 dark:bg-slate-700 text-slate-600 dark:text-slate-300"
                      }`}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 py-4 sm:py-5 space-y-4">
        {/* Compact Filter & Format Bar */}
        <div className="bg-white dark:bg-slate-900 rounded-xl p-2.5 sm:p-3 border border-slate-200/80 dark:border-slate-800 shadow-sm">
          <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
            {/* Sliding Format Toggle */}
            <div className="relative w-full lg:w-[270px] grid grid-cols-2 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg border border-slate-200/80 dark:border-slate-700/80 shrink-0 select-none">
              <div
                aria-hidden="true"
                className={`absolute top-1 bottom-1 rounded-md bg-white dark:bg-slate-900 shadow-sm transition-all duration-200 ease-out motion-reduce:transition-none pointer-events-none ${
                  formatFilter === "tests"
                    ? "left-1 w-[calc(50%-4px)]"
                    : "left-[calc(50%+2px)] w-[calc(50%-4px)]"
                }`}
              />
              <button
                type="button"
                aria-pressed={formatFilter === "tests"}
                onClick={() => handleFormatChange("tests")}
                className={`relative z-10 min-h-[34px] flex items-center justify-center gap-1.5 px-2.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  formatFilter === "tests"
                    ? "text-indigo-700 dark:text-indigo-300"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Target
                  className="w-3.5 h-3.5 text-rose-500 shrink-0"
                  aria-hidden="true"
                />
                <span>Live Tests</span>
                <span className="text-[10px] font-mono tabular-nums font-bold px-1.5 rounded bg-slate-200/70 dark:bg-slate-700/70">
                  {formatCounts.tests}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={formatFilter === "quizzes"}
                onClick={() => handleFormatChange("quizzes")}
                className={`relative z-10 min-h-[34px] flex items-center justify-center gap-1.5 px-2.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  formatFilter === "quizzes"
                    ? "text-indigo-700 dark:text-indigo-300"
                    : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                <Zap
                  className="w-3.5 h-3.5 text-amber-500 shrink-0"
                  aria-hidden="true"
                />
                <span>Quizzes</span>
                <span className="text-[10px] font-mono tabular-nums font-bold px-1.5 rounded bg-slate-200/70 dark:bg-slate-700/70">
                  {formatCounts.quizzes}
                </span>
              </button>
            </div>

            {/* Search + Filters + Refresh */}
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <div className="relative flex-1 min-w-0">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  aria-label="Search live tests and quizzes"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    formatFilter === "quizzes"
                      ? "Search quizzes..."
                      : "Search live tests..."
                  }
                  className="w-full min-h-[38px] pl-8 pr-8 py-1.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded"
                    aria-label="Clear search"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <select
                value={selectedExam}
                onChange={(e) => setSelectedExam(e.target.value)}
                className="min-h-[38px] max-w-[100px] sm:max-w-none sm:min-w-[130px] px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer truncate shrink-0"
                aria-label="Exams"
              >
                {examOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={selectedSubject}
                onChange={(e) => setSelectedSubject(e.target.value)}
                className="min-h-[38px] max-w-[100px] sm:max-w-none sm:min-w-[130px] px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer truncate shrink-0"
                aria-label="Subjects"
              >
                {subjectOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleRefresh}
                disabled={isLoading || loadingQuizzes}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-500 dark:text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                title="Refresh"
                aria-label="Refresh"
              >
                {isLoading || loadingQuizzes ? (
                  <Loader2
                    className="w-4 h-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Loading Skeleton */}
        {showLoading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading live tests and quizzes"
            className="grid grid-cols-1 md:grid-cols-2 gap-4"
          >
            <span className="sr-only">Loading...</span>
            {[1, 2, 3, 4].map((i) => (
              <div
                key={`lt-skel-${i}`}
                className="h-40 rounded-xl border border-slate-200/80 dark:border-slate-800 skeleton-enhanced"
                aria-hidden="true"
              />
            ))}
          </div>
        ) : displayedTests.length > 0 ? (
          renderTwoColumnSection(displayedTests, {
            ...(activeTab === "past"
              ? { showLeaderboardAndReview: true }
              : {
                  onRegister: handleRegister,
                  isRegistered: (testId, test) => {
                    const sessionId = test?.liveTestId ?? test?.live_test_id;
                    return sessionId
                      ? registeredTests.has(`session:${sessionId}`)
                      : registeredTests.has(testId);
                  },
                  isRegistering: (testId) => registeringId === testId,
                }),
          })
        ) : (
          <EmptyState
            title={
              formatFilter === "quizzes"
                ? activeTab === "upcoming"
                  ? "No Upcoming Quizzes"
                  : activeTab === "past"
                    ? "No Past Quizzes"
                    : "No Quizzes Found"
                : activeTab === "upcoming"
                  ? "No Upcoming Live Tests"
                  : activeTab === "past"
                    ? "No Past Live Tests"
                    : "No Live Tests Right Now"
            }
            desc={
              hasActiveFilters
                ? "No sessions match your current filters."
                : activeTab === "active"
                  ? "Check Upcoming for scheduled sessions or switch tabs."
                  : activeTab === "upcoming"
                    ? "No scheduled sessions yet."
                    : "Completed sessions will appear here."
            }
            onReset={hasActiveFilters ? handleResetFilters : null}
            onNavigate={() =>
              chooseWindow(activeTab === "active" ? "upcoming" : "active")
            }
            ctaText={activeTab === "active" ? "View Upcoming" : "View Live Now"}
          />
        )}
      </div>
    </div>
  );
}

// Compact Empty State Component
function EmptyState({ title, desc, onReset, onNavigate, ctaText }) {
  return (
    <div className="text-center py-8 px-4 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 max-w-lg mx-auto">
      <div className="w-11 h-11 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-3 border border-indigo-200/60 dark:border-indigo-800/60">
        <Trophy className="w-5 h-5" aria-hidden="true" />
      </div>
      <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
        {title}
      </h2>
      <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mb-4">
        {desc}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {onReset && (
          <button
            type="button"
            onClick={onReset}
            className="min-h-[36px] px-3.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
          >
            Clear Filters
          </button>
        )}
        {onNavigate && ctaText && (
          <button
            type="button"
            onClick={onNavigate}
            className="min-h-[36px] px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer"
          >
            {ctaText}
          </button>
        )}
      </div>
    </div>
  );
}
