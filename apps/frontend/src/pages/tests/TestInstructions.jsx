import {
  getRecordedInstructionSections,
  getRecordedMarking,
  getRecordedMaxScore,
  readRecordedNumber,
} from "../../shared/lib/questionUtils.js";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { useParams, useNavigate, Link, useLocation } from "react-router-dom";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  getTests,
  getTestSeriesById,
  getTestById,
  getTestsBySeriesId,
  getAttemptQuestions,
  apiClient,
  getErrorDetails,
  getErrorMessage,
  getErrorStatus,
  testsAPI,
} from "../../shared/lib/dataService";
import {
  mapQuestionToFrontend,
  mapTestToFrontend,
} from "../../shared/types/index.js";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import { toast } from "react-hot-toast";
import {
  Clock,
  AlertCircle,
  BookOpen,
  Eye,
  ChevronDown,
  ArrowRight,
  FileText,
  BarChart3,
  Timer,
  Shield,
  Award,
  Zap,
  Construction,
  Globe,
  Crown,
} from "lucide-react";
import { checkFeatureAccess } from "../../shared/utils/pass-helpers";
import { checkIsLive } from "../../shared/utils/testClassification";
import { getTestEntitlement } from "../../shared/utils/entitlement";
import { markFreshAttemptHandoff } from "../../shared/utils/attemptStartHandoff.js";

const EXACT_DETAILS_TTL_MS = 30_000;

const matchesTestId = (test, id) =>
  [
    test?.id,
    test?._id,
    test?.slug,
    test?.public_id,
    test?.publicId,
    test?.public_id_uuid,
    test?.uuid,
  ].some(
    (alias) =>
      alias != null && String(alias).toLowerCase() === String(id).toLowerCase(),
  );

async function loadInstructionTest(testId, seriesId, signal) {
  try {
    const response = await testsAPI.getById(testId, {
      signal,
      params: { prepare: "1" },
    });
    const data = response.data?.data ?? response.data;
    return data
      ? {
          test: mapTestToFrontend(data),
          exact: true,
          canPrepare: data.canPrepareRevision === true,
        }
      : null;
  } catch (error) {
    if (signal.aborted) return null;
    // Only legacy identifier misses merit a catalog lookup. Lifecycle denials
    // and network failures must not start additional requests or show stale data.
    if (
      getErrorStatus(error) !== 404 ||
      getErrorDetails(error)?.code === "TEST_UNAVAILABLE"
    ) {
      throw error;
    }
  }

  if (seriesId) {
    try {
      const scoped = await getTestsBySeriesId(seriesId);
      if (signal.aborted) return null;
      const match = scoped.find((item) => matchesTestId(item, testId));
      if (match) return { test: match, exact: false };
    } catch (error) {
      if (signal.aborted) return null;
      if (getErrorStatus(error) !== 404) throw error;
    }
  }

  if (signal.aborted) return null;
  const catalog = await getTests();
  if (signal.aborted) return null;
  const match = catalog.find((item) => matchesTestId(item, testId));
  return match ? { test: match, exact: false } : null;
}

function TestInstructions() {
  const routeParams = useParams();
  const testId = routeParams.testId;
  const seriesId = routeParams.seriesSlug || routeParams.seriesId;
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const viewerId = user?.id ?? user?._id ?? null;
  const exactDetailsRef = useRef(null);
  const [test, setTest] = useState(null);
  const [series, setSeries] = useState(null);
  const [loading, setLoading] = useState(true);
  const [agreedToRules, setAgreedToRules] = useState(false);
  const [_showFullInstructions, _setShowFullInstructions] = useState(false);

  const [language, setLanguage] = useState(
    () => localStorage.getItem("test_language") || "EN",
  );
  const [showRules, setShowRules] = useState(false);
  const [actualQuestionCount, setActualQuestionCount] = useState(null);
  const [questionsLoading, setQuestionsLoading] = useState(true);
  const [noQuestions, setNoQuestions] = useState(false);

  // Selected language applies only to questions & options inside the test;
  // the instructions page UI itself always remains in English.
  const isHindiSelected = language === "HI" || language === "hi";
  const isHindi = false;

  const getSectionNameInLanguage = (name) => {
    if (!isHindi || !name) return name;
    let n = name;
    n = n.replace(
      /General Intelligence & Reasoning|General Intelligence|Reasoning/gi,
      "सामान्य बुद्धिमत्ता और तर्कशक्ति",
    );
    n = n.replace(/General Awareness|General Knowledge|GK/gi, "सामान्य जागरूकता");
    n = n.replace(
      /Quantitative Aptitude|Mathematics|Quant/gi,
      "मात्रात्मक योग्यता",
    );
    n = n.replace(
      /English Comprehension|English Language|English/gi,
      "अंग्रेजी समझ",
    );
    return n;
  };

  const getTranslatedTestType = (type) => {
    if (!isHindi) return type;
    const lower = (type || "").toLowerCase();
    if (lower.includes("full")) return "पूर्ण मॉक परीक्षा";
    if (lower.includes("chapter")) return "अध्याय परीक्षा";
    if (lower.includes("sectional")) return "अनुभागीय परीक्षा";
    if (lower.includes("subject")) return "विषय परीक्षा";
    if (lower.includes("previous")) return "गत वर्ष प्रश्नपत्र";
    return type || "मॉक टेस्ट";
  };

  const [_showSyllabus, _setShowSyllabus] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const [_startDateCountdown, setStartDateCountdown] = useState(null);

  // Compute attempt number from URL query parameter or test data
  const attemptNo = useMemo(() => {
    const params = new URLSearchParams(location.search);
    const urlAttemptNo = params.get("attemptNo");
    if (urlAttemptNo && !isNaN(Number(urlAttemptNo))) {
      return Number(urlAttemptNo);
    }
    if (
      test?.userAttemptCount !== undefined &&
      test?.userAttemptCount !== null
    ) {
      return Number(test.userAttemptCount) + 1;
    }
    return 1;
  }, [location.search, test]);

  const displayQuestionCount = questionsLoading
    ? "..."
    : actualQuestionCount !== null
      ? actualQuestionCount
      : test?.totalQuestions;

  const hasSectionalTiming = Boolean(
    test?.hasSectionalTiming ||
    test?.has_sectional_timing ||
    test?.sectionalTiming ||
    test?.enableSectionalTiming,
  );
  const [sectionalTimerOverride, setSectionalTimerOverride] = useState(null);
  const sectionalTimerEnabled = sectionalTimerOverride ?? hasSectionalTiming;

  const duration = readRecordedNumber(test?.duration);
  const totalMarks = getRecordedMaxScore(test);
  const { positive, negative } = getRecordedMarking(null, test);
  const effectiveSections = useMemo(
    () =>
      getRecordedInstructionSections(
        test,
        actualQuestionCount,
        sectionalTimerEnabled,
      ),
    [test, actualQuestionCount, sectionalTimerEnabled],
  );

  // Check if user came back from test interface with no questions
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("noQuestions") === "true") {
      setNoQuestions(true);
    }
  }, [location.search]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchData = async () => {
      try {
        setLoading(true);
        setQuestionsLoading(true);
        setTest(null);
        exactDetailsRef.current = null;
        setSeries(null);
        setActualQuestionCount(null);

        const loaded = await loadInstructionTest(
          testId,
          seriesId,
          controller.signal,
        );

        if (controller.signal.aborted) return;
        const currentTest = loaded?.test;
        if (currentTest) {
          if (loaded.exact) {
            exactDetailsRef.current = {
              test: currentTest,
              viewerId,
              expiresAt: Date.now() + EXACT_DETAILS_TTL_MS,
            };
          }
          setTest(currentTest);
          // A learner reached this screen through Start Now. Prepare a missing
          // baseline while instructions are being read; never await this work
          // and never consume an attempt or alter the countdown.
          if (
            loaded.exact &&
            loaded.canPrepare &&
            viewerId &&
            currentTest.status === "published" &&
            !currentTest.isComingSoon &&
            !currentTest.is_coming_soon
          ) {
            void apiClient
              .post(
                `/api/tests/${encodeURIComponent(currentTest.id || testId)}/prepare`,
                {},
                { signal: controller.signal },
              )
              .catch(() => {});
          }

          // If the page was loaded with a numeric testId, normalize URL to canonical public_id (UUID)
          const canonicalId = currentTest.public_id || currentTest.publicId;
          if (
            canonicalId &&
            testId &&
            String(testId) !== String(canonicalId) &&
            /^\d+$/.test(String(testId))
          ) {
            const currentPath = window.location.pathname;
            const updatedPath = currentPath.replace(
              new RegExp(`/${testId}(/instructions)?$`),
              `/${canonicalId}$1`,
            );
            if (updatedPath !== currentPath) {
              navigate(`${updatedPath}${window.location.search}`, {
                replace: true,
              });
            }
          }

          const qCount = readRecordedNumber(
            currentTest.totalQuestions,
            currentTest.total_questions,
            currentTest.expectedQuestions,
            Array.isArray(currentTest.questions)
              ? currentTest.questions.length
              : currentTest.questions,
          );
          setActualQuestionCount(qCount);
          setQuestionsLoading(false);
          if (currentTest.isComingSoon || currentTest.is_coming_soon)
            setNoQuestions(true);

          // Series heading/enrichment should not hold up the test instructions.
          const parentId =
            currentTest.seriesId ?? currentTest.series_id ?? seriesId;
          if (parentId)
            getTestSeriesById(parentId)
              .then((parent) => {
                if (!controller.signal.aborted) setSeries(parent);
              })
              .catch((error) => {
                if (!controller.signal.aborted)
                  logger.warn("Failed to fetch series:", error);
              });
        }
      } catch (error) {
        if (!controller.signal.aborted)
          logger.error("Test instructions fetch error:", error);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    if (testId) {
      fetchData();
    }
    return () => controller.abort();
  }, [testId, seriesId, viewerId, navigate]);

  // Pro & Free access resolution
  const entitlement = useMemo(() => {
    return getTestEntitlement({ test, user, series });
  }, [test, user, series]);

  const isTestPro = entitlement.accessType === "PRO";
  const isUserPro = entitlement.isUserPro;
  const isLocked = entitlement.requiresPro;
  const prefetchPromiseRef = useRef(null);

  const handleStartTest = () => {
    if (test?.isComingSoon || test?.is_coming_soon) return;
    if (prefetchPromiseRef.current) return;
    if (
      test?.sourceTable === "quizzes" ||
      routeParams.seriesSlug === "quizzes"
    ) {
      navigate(`/catalog-quiz/${encodeURIComponent(test.slug || testId)}`);
      return;
    }
    if (isLocked) {
      toast.error(
        isHindi
          ? "इस टेस्ट के लिए प्रो पास आवश्यक है"
          : "Pro Pass required for this test",
      );
      navigate("/pass");
      return;
    }
    if (agreedToRules && !noQuestions) {
      const targetTestId =
        test?.public_id || test?.publicId || test?.public_id_uuid || testId;
      const isReattempt = Boolean(
        location.state?.isReattempt ||
        new URLSearchParams(location.search).get("attempt") ||
        user?.attemptedTestIds?.includes(String(test?.id || test?._id)),
      );

      // Warm the assessment code while the existing countdown and attempt
      // preparation run, rather than waiting for route navigation to fetch it.
      void import("./TestInterface.jsx").catch(() => {});
      // Start the attempt during the countdown, then preload its exact questions.
      prefetchPromiseRef.current = (async () => {
        try {
          const requestTestId = test?._id || test?.id || targetTestId;
          const exact = exactDetailsRef.current;
          const reuseExact =
            exact?.test === test &&
            exact.viewerId === viewerId &&
            exact.expiresAt > Date.now();
          const [fetchedTestData, { attemptResponse, receivedAt }] =
            await Promise.all([
              reuseExact ? test : getTestById(targetTestId).catch(() => test),
              apiClient
                .post(`/api/tests/${requestTestId}/start`, {
                  isReattempt,
                  includeQuestions: true,
                })
                .then((attemptResponse) => ({
                  attemptResponse,
                  receivedAt: Date.now(),
                })),
            ]);
          const attempt = attemptResponse.data?.data;
          const bundled =
            attempt?.attemptId &&
            attempt.questionsPinned === true &&
            Array.isArray(attempt.preloadedQuestions) &&
            attempt.preloadedQuestions.length > 0;
          const questionSet = bundled
            ? {
                questions: attempt.preloadedQuestions.map(
                  mapQuestionToFrontend,
                ),
                questionsPinned: true,
              }
            : attempt?.attemptId
              ? await getAttemptQuestions(
                  requestTestId,
                  attempt.attemptId,
                ).catch(() => null)
              : null;
          return {
            preloadedTest: fetchedTestData || test,
            preloadedQuestions: questionSet?.questions,
            preloadedQuestionAttemptId: questionSet ? attempt.attemptId : null,
            preloadedQuestionsPinned: questionSet?.questionsPinned === true,
            preloadedAttemptData: attempt,
            isReattempt,
            ownerId: viewerId,
            receivedAt,
          };
        } catch (err) {
          const isCanceled =
            err?.name === "AbortError" ||
            err?.name === "CanceledError" ||
            err?.code === "ERR_CANCELED";
          if (!isCanceled) {
            logger.warn("Start test error:", err);
          }
          return {
            startError: isCanceled
              ? null
              : getErrorMessage(err) ||
                err?.message ||
                (isHindi
                  ? "टेस्ट शुरू करने में विफल। कृपया पुनः प्रयास करें।"
                  : "Failed to start test. Please try again."),
            canceled: isCanceled,
          };
        }
      })();

      setCountdown(3);
    } else if (!noQuestions) {
      toast.error(
        isHindi
          ? "कृपया पहले नियमों से सहमत हों"
          : "Please agree to the rules first",
      );
    }
  };

  useEffect(() => {
    if (countdown === null) return;
    if (countdown > 0) {
      const timer = setTimeout(() => {
        setCountdown((prev) => (prev > 0 ? prev - 1 : 0));
      }, 1000);
      return () => clearTimeout(timer);
    }

    if (countdown === 0) {
      let isSubscribed = true;
      (async () => {
        const preloaded = prefetchPromiseRef.current
          ? await prefetchPromiseRef.current
          : null;
        if (!isSubscribed) return;
        prefetchPromiseRef.current = null;
        setCountdown(null);
        if (preloaded?.canceled) return;
        if (
          preloaded?.ownerId != null &&
          String(preloaded.ownerId) !== String(viewerId)
        )
          return;
        if (preloaded?.startError) {
          toast.error(preloaded.startError, { id: "start-test-error" });
          return;
        }
        const targetTestId =
          test?.public_id || test?.publicId || test?.public_id_uuid || testId;
        const searchParams = new URLSearchParams(location.search);
        const currentAttemptNo =
          searchParams.get("attemptNo") || attemptNo || 1;
        searchParams.set(
          "sectionalTimer",
          sectionalTimerEnabled ? "on" : "off",
        );
        searchParams.set("attemptNo", currentAttemptNo);

        let targetUrl;
        if (series?.slug) {
          targetUrl = `/${series.slug}/tests/${targetTestId}?${searchParams.toString()}`;
        } else if (routeParams.seriesSlug) {
          targetUrl = `/${routeParams.seriesSlug}/tests/${targetTestId}?${searchParams.toString()}`;
        } else if (seriesId) {
          targetUrl = `/test/${seriesId}/${targetTestId}?${searchParams.toString()}`;
        } else {
          targetUrl = `/test/${test?.seriesId || test?.series_id || "default"}/${targetTestId}?${searchParams.toString()}`;
        }
        markFreshAttemptHandoff(
          viewerId,
          preloaded?.preloadedAttemptData?.attemptId,
          preloaded?.receivedAt,
        );
        navigate(targetUrl, {
          replace: true,
          state: {
            ...location.state,
            preloadedTest: preloaded?.preloadedTest || test,
            preloadedQuestions: preloaded?.preloadedQuestions || null,
            preloadedQuestionAttemptId: preloaded?.preloadedQuestionAttemptId,
            preloadedQuestionsPinned: preloaded?.preloadedQuestionsPinned,
            preloadedAttemptData: preloaded?.preloadedAttemptData || null,
            isReattempt: preloaded?.isReattempt || false,
          },
        });
      })();
      return () => {
        isSubscribed = false;
      };
    }
  }, [
    countdown,
    navigate,
    series,
    routeParams.seriesSlug,
    seriesId,
    test,
    testId,
    location.search,
    location.state,
    attemptNo,
    isHindi,
    sectionalTimerEnabled,
    viewerId,
  ]);

  const _cancelCountdown = useCallback(() => {
    setCountdown(null);
  }, []);

  useEffect(() => {
    if (!test?.startDate) {
      setStartDateCountdown(null);
      return;
    }
    const startTime = new Date(test.startDate).getTime();
    if (isNaN(startTime)) {
      setStartDateCountdown(null);
      return;
    }
    const updateCountdown = () => {
      const now = Date.now();
      const diff = startTime - now;
      if (diff <= 0) {
        setStartDateCountdown({
          hours: 0,
          minutes: 0,
          seconds: 0,
          expired: true,
        });
        return;
      }
      const hours = Math.floor(diff / 3600000);
      const minutes = Math.floor((diff % 3600000) / 60000);
      const seconds = Math.floor((diff % 60000) / 1000);
      setStartDateCountdown({ hours, minutes, seconds, expired: false });
    };
    updateCountdown();
    const id = setInterval(updateCountdown, 1000);
    return () => clearInterval(id);
  }, [test?.startDate]);

  const handleLanguageChange = (lang) => {
    setLanguage(lang);
    try {
      localStorage.setItem("test_language", lang);
      localStorage.setItem("trstprep_language", lang);
    } catch {
      // language save failed silently
    }
  };

  const testType = useMemo(() => {
    if (!test) return "Mock Test";
    const tags = Array.isArray(test.tags)
      ? test.tags.map((t) => String(t).toLowerCase())
      : [];
    if (test.isLive) return "Live Test";
    if (tags.includes("quiz")) return "Quiz";
    if (tags.includes("pyq") || tags.includes("pyp"))
      return "Previous Year Paper";
    if (test.isPractice) return "Practice";
    return "Mock Test";
  }, [test]);

  const _testTypeStyles = {
    "Live Test": "bg-red-100 text-red-700",
    Quiz: "bg-purple-100 text-purple-700",
    "Previous Year Paper": "bg-blue-100 text-blue-700",
    Practice: "bg-green-100 text-green-700",
    "Mock Test": "bg-tcs-primary/10 text-tcs-primary",
  };

  const _handleGoBack = useCallback(() => {
    navigate(`/test-series/${seriesId}`);
  }, [navigate, seriesId]);

  const _generalInstructions = [
    {
      icon: Clock,
      title: "Time Limit",
      description: `${duration ?? "—"} minutes`,
      detail:
        "The timer will start as soon as you begin. Ensure you manage your time effectively across all sections.",
    },
    {
      icon: BookOpen,
      title: "Questions",
      description: `${questionsLoading ? "..." : actualQuestionCount !== null ? actualQuestionCount : (test?.totalQuestions ?? "—")} questions`,
      detail: "Read each question carefully before selecting your answer.",
    },
    {
      icon: BarChart3,
      title: "Marking Scheme",
      description: `${positive === null ? "—" : "+" + positive} correct, ${negative === null ? "—" : "-" + Math.abs(negative)} incorrect`,
      detail: "Marking follows the published test configuration.",
    },
    {
      icon: Eye,
      title: "Navigation",
      description: "Freedom to navigate",
      detail:
        "Move between questions using the sidebar or next/previous buttons. Flag questions for review.",
    },
    {
      icon: Timer,
      title: "Auto Submit",
      description: "Automatic submission",
      detail:
        "The test will be automatically submitted when time expires. Save your answers regularly.",
    },
    {
      icon: Shield,
      title: "Security",
      description: "Proctored environment",
      detail:
        "Tab switching is monitored. Multiple violations may result in test cancellation.",
    },
  ];

  const rulesEN = [
    "You can pause and resume the test, but the timer will continue counting down during pauses.",
    "You can attempt the test only once unless reattempt is allowed.",
    "Switching tabs or applications during the test is monitored.",
    "Ensure you have a stable internet connection before starting.",
    "Use of calculators, mobile phones, or any external help is prohibited.",
    "Your results will be available immediately after submission.",
    "Do not refresh or close the browser window during the test.",
    "Contact support immediately if you face any technical issues.",
  ];

  const rulesHI = [
    "आप परीक्षण को रोक और फिर से शुरू कर सकते हैं, लेकिन विराम के दौरान भी टाइमर चलता रहेगा।",
    "आप परीक्षण को केवल एक बार दे सकते हैं जब तक कि पुन: प्रयास (Reattempt) की अनुमति न हो।",
    "परीक्षण के दौरान टैब या एप्लिकेशन स्विच करने पर निगरानी की जाती है।",
    "परीक्षण शुरू करने से पहले सुनिश्चित करें कि आपके पास एक स्थिर इंटरनेट कनेक्शन है।",
    "कैलकुलेटर, मोबाइल फोन या किसी बाहरी सहायता का उपयोग सख्त मना है।",
    "सबमिशन के तुरंत बाद आपके परिणाम उपलब्ध होंगे।",
    "परीक्षण के दौरान ब्राउज़र विंडो को रिफ्रेश या बंद न करें।",
    "यदि आप किसी तकनीकी समस्या का सामना करते हैं तो तुरंत सहायता से संपर्क करें।",
  ];

  const rules = isHindi ? rulesHI : rulesEN;

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={
          isHindi ? "परीक्षण निर्देश लोड हो रहे हैं" : "Loading Test Instructions"
        }
        className="min-h-screen flex flex-col bg-tcs-surface dark:bg-slate-950 pb-10 lg:pb-3"
      >
        <span className="sr-only">
          {isHindi
            ? "परीक्षण निर्देश लोड हो रहे हैं..."
            : "Loading Test Instructions..."}
        </span>

        {/* Top Header Bar Skeleton */}
        <header className="bg-white dark:bg-slate-900 border-b border-tcs-border dark:border-slate-800 shrink-0 z-10">
          <div className="w-full px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between py-2.5 sm:h-14 gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <div
                  aria-hidden="true"
                  className="h-4 w-24 rounded skeleton-enhanced hidden sm:block"
                />
                <div
                  aria-hidden="true"
                  className="h-4 w-36 rounded skeleton-enhanced hidden sm:block"
                />
                <div
                  aria-hidden="true"
                  className="h-4 w-48 rounded skeleton-enhanced sm:hidden"
                />
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                <div
                  aria-hidden="true"
                  className="h-7 w-32 rounded-full skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-7 w-24 rounded-full skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-7 w-16 rounded-full skeleton-enhanced"
                />
              </div>
            </div>
          </div>
        </header>

        {/* Main Content Card Skeleton */}
        <div className="flex-1 flex flex-col w-full px-3 py-3 sm:px-5 lg:px-6">
          <div className="flex-1 flex flex-col w-full bg-white dark:bg-slate-900 rounded-xl shadow-tcs border border-tcs-border dark:border-slate-800 overflow-hidden">
            {/* Window Title Bar Skeleton */}
            <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 px-5 py-3.5 border-b border-indigo-900/50 shrink-0">
              <div className="flex items-center gap-3">
                <div
                  aria-hidden="true"
                  className="w-9 h-9 rounded-lg skeleton-enhanced opacity-25 dark:opacity-80 shrink-0"
                />
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <div
                      aria-hidden="true"
                      className="h-6 w-64 max-w-full rounded skeleton-enhanced opacity-25 dark:opacity-80"
                    />
                    <div
                      aria-hidden="true"
                      className="h-5 w-24 rounded-full skeleton-enhanced opacity-25 dark:opacity-80"
                    />
                    <div
                      aria-hidden="true"
                      className="h-5 w-24 rounded-full skeleton-enhanced opacity-25 dark:opacity-80"
                    />
                  </div>
                  <div
                    aria-hidden="true"
                    className="h-3.5 w-44 rounded skeleton-enhanced opacity-20 dark:opacity-70"
                  />
                  <div className="flex items-center gap-1.5">
                    <div
                      aria-hidden="true"
                      className="h-4 w-20 rounded-full skeleton-enhanced opacity-20 dark:opacity-70"
                    />
                    <div
                      aria-hidden="true"
                      className="h-4 w-24 rounded-full skeleton-enhanced opacity-20 dark:opacity-70"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Content Grid Skeleton */}
            <div className="flex-1 grid grid-cols-1 lg:grid-cols-3">
              {/* Left Main Column */}
              <div className="lg:col-span-2 p-4 sm:p-5 lg:border-r border-tcs-border dark:border-slate-800 flex flex-col justify-between space-y-4">
                {/* Exam Pattern & Scheme Skeleton */}
                <div className="bg-white dark:bg-slate-900 rounded-xl border border-tcs-border dark:border-slate-800 overflow-hidden">
                  <div className="px-4 py-3 border-b border-tcs-border dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/50">
                    <div className="flex items-center gap-2">
                      <div
                        aria-hidden="true"
                        className="h-5 w-44 rounded skeleton-enhanced"
                      />
                      <div
                        aria-hidden="true"
                        className="h-5 w-20 rounded-full skeleton-enhanced"
                      />
                    </div>
                    <div
                      aria-hidden="true"
                      className="h-5 w-36 rounded-full skeleton-enhanced"
                    />
                  </div>

                  {/* 4 Key Metrics */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 border-b border-tcs-border dark:border-slate-800">
                    {[1, 2, 3, 4].map((metric) => (
                      <div
                        key={metric}
                        className="p-2.5 rounded-lg border border-tcs-border dark:border-slate-800 space-y-1.5"
                      >
                        <div
                          aria-hidden="true"
                          className="h-2.5 w-14 rounded skeleton-enhanced"
                        />
                        <div
                          aria-hidden="true"
                          className="h-4 w-20 rounded skeleton-enhanced"
                        />
                      </div>
                    ))}
                  </div>

                  {/* Section Breakdown Rows */}
                  <div className="p-3 sm:p-4 space-y-2.5">
                    <div
                      aria-hidden="true"
                      className="h-3.5 w-36 rounded skeleton-enhanced"
                    />
                    <div className="rounded-lg border border-tcs-border dark:border-slate-800 divide-y divide-tcs-border dark:divide-slate-800">
                      {[1, 2, 3, 4].map((row) => (
                        <div
                          key={row}
                          className="grid grid-cols-4 gap-3 px-4 py-3 items-center"
                        >
                          <div
                            aria-hidden="true"
                            className="h-4 w-4/5 rounded skeleton-enhanced"
                          />
                          <div
                            aria-hidden="true"
                            className="h-4 w-12 mx-auto rounded skeleton-enhanced"
                          />
                          <div
                            aria-hidden="true"
                            className="h-4 w-12 mx-auto rounded skeleton-enhanced"
                          />
                          <div
                            aria-hidden="true"
                            className="h-5 w-20 mx-auto rounded skeleton-enhanced"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Rules Bullet Card Skeleton */}
                <div className="rounded-xl border border-amber-200/70 dark:border-amber-900/40 bg-amber-50/30 dark:bg-slate-800/40 overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-amber-200/60 dark:border-slate-700 flex items-center justify-between">
                    <div
                      aria-hidden="true"
                      className="h-4 w-48 rounded skeleton-enhanced"
                    />
                    <div
                      aria-hidden="true"
                      className="h-5 w-24 rounded-full skeleton-enhanced"
                    />
                  </div>
                  <div className="p-3.5 space-y-2.5">
                    {[1, 2, 3].map((rule) => (
                      <div key={rule} className="flex items-start gap-2.5">
                        <div
                          aria-hidden="true"
                          className="w-4 h-4 rounded-full skeleton-enhanced shrink-0 mt-0.5"
                        />
                        <div
                          aria-hidden="true"
                          className="h-4 flex-1 rounded skeleton-enhanced"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right Sidebar Column Skeleton */}
              <div className="lg:col-span-1 p-4 sm:p-5 lg:border-l border-tcs-border dark:border-slate-800 bg-tcs-surface/30 dark:bg-slate-900/50 flex flex-col justify-between space-y-3">
                <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-tcs-border dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div
                      aria-hidden="true"
                      className="h-4 w-32 rounded skeleton-enhanced"
                    />
                    <div
                      aria-hidden="true"
                      className="h-6 w-11 rounded-full skeleton-enhanced"
                    />
                  </div>
                  <div
                    aria-hidden="true"
                    className="h-10 w-full rounded-lg skeleton-enhanced"
                  />
                </div>

                <div className="bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-tcs-border dark:border-slate-800 space-y-2">
                  <div
                    aria-hidden="true"
                    className="h-4 w-36 rounded skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-3.5 w-full rounded skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-3.5 w-4/5 rounded skeleton-enhanced"
                  />
                </div>

                <div className="hidden lg:block bg-white dark:bg-slate-900 p-4 rounded-xl border border-tcs-border dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <div
                      aria-hidden="true"
                      className="h-4 w-32 rounded skeleton-enhanced"
                    />
                    <div
                      aria-hidden="true"
                      className="h-5 w-20 rounded-full skeleton-enhanced"
                    />
                  </div>
                  <div
                    aria-hidden="true"
                    className="h-14 w-full rounded-lg skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-11 w-full rounded-lg skeleton-enhanced"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Mobile Sticky Bottom Action Bar Skeleton */}
        <div className="lg:hidden fixed bottom-0 left-0 right-0 z-50 bg-white dark:bg-slate-900 border-t border-tcs-border dark:border-slate-800 p-3 shadow-tcs">
          <div className="w-full flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1">
              <div
                aria-hidden="true"
                className="w-4 h-4 rounded skeleton-enhanced shrink-0"
              />
              <div
                aria-hidden="true"
                className="h-3.5 w-44 max-w-full rounded skeleton-enhanced"
              />
            </div>
            <div
              aria-hidden="true"
              className="h-9 w-28 rounded-lg skeleton-enhanced shrink-0"
            />
          </div>
        </div>
      </div>
    );
  }

  if (!test) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-tcs-surface">
        <div className="text-center max-w-md">
          <div className="w-20 h-20 mx-auto mb-4 rounded-full bg-tcs-error/10 flex items-center justify-center">
            <AlertCircle className="w-10 h-10 text-tcs-error" />
          </div>
          <h2 className="text-2xl font-bold text-tcs-text-primary mb-2">
            {isHindi ? "परीक्षण नहीं मिला" : "Test Not Found"}
          </h2>
          <p className="text-tcs-text-secondary mb-6">
            {isHindi
              ? "आप जिस परीक्षण की तलाश कर रहे हैं वह मौजूद नहीं है या हटा दिया गया है।"
              : "The test you're looking for doesn't exist or has been removed."}
          </p>
          <Link
            to="/test-series"
            className="inline-flex items-center gap-2 px-6 py-3 bg-tcs-primary text-white font-semibold rounded-lg hover:bg-tcs-primary-dark transition-colors"
          >
            {isHindi ? "परीक्षण श्रृंखला देखें" : "Browse Test Series"}
          </Link>
        </div>
      </div>
    );
  }

  if (test.isComingSoon || test.is_coming_soon) {
    return (
      <main className="min-h-screen grid place-items-center p-6">
        <section className="text-center">
          <h1 className="text-xl font-bold">{test.title}</h1>
          <p className="my-3">Coming Soon</p>
          <Link
            to={
              test.isLive || test.is_live
                ? "/live-tests?when=upcoming"
                : "/test-series"
            }
            className="text-indigo-600 font-semibold"
          >
            Back to tests
          </Link>
        </section>
      </main>
    );
  }
  const _isQuestionsReady = !noQuestions && actualQuestionCount > 0;

  return (
    <div className="min-h-screen flex flex-col bg-tcs-surface pb-10 lg:pb-3 overscroll-none overscroll-y-none touch-pan-y">
      {/* Top Header Bar - Desktop Only (on mobile these controls live inside the unified title banner) */}
      <header className="hidden sm:block bg-white border-b border-tcs-border shrink-0 z-10">
        <div className="w-full px-3 sm:px-6 lg:px-8">
          <div className="flex sm:flex-row sm:items-center justify-between py-2 sm:h-14 gap-2">
            {/* Left: Desktop Breadcrumbs */}
            <div className="flex-1 min-w-0">
              <Breadcrumb
                enabled
                items={[
                  {
                    label: isHindi ? "परीक्षण श्रृंखला" : "Test Series",
                    path: "/test-series",
                  },
                  {
                    label: series?.title || (isHindi ? "श्रृंखला" : "Series"),
                    path: `/test-series/${seriesId}`,
                  },
                  { label: isHindi ? "निर्देश" : "Instructions" },
                ]}
              />
            </div>

            {/* Right: Language Switcher, Test Status & Attempt Number */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2.5 sm:ml-4 shrink-0">
              <div
                className="inline-flex items-center p-0.5 rounded-full border border-indigo-200/80 dark:border-indigo-800/60 bg-slate-100 dark:bg-slate-800 shadow-inner"
                role="group"
                aria-label="Test question language"
                title="Language for questions and options"
              >
                <button
                  type="button"
                  aria-pressed={!isHindiSelected}
                  onClick={() => handleLanguageChange("EN")}
                  className={`flex items-center gap-1 px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-bold rounded-full transition-all duration-200 cursor-pointer ${
                    !isHindiSelected
                      ? "bg-gradient-to-r from-indigo-600 to-indigo-700 text-white shadow-sm scale-[1.02]"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                  }`}
                >
                  <Globe
                    className={`w-3 h-3 shrink-0 ${!isHindiSelected ? "text-indigo-200" : "text-slate-400"}`}
                  />
                  <span>English</span>
                </button>
                <button
                  type="button"
                  aria-pressed={isHindiSelected}
                  onClick={() => handleLanguageChange("HI")}
                  className={`flex items-center gap-1 px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-bold rounded-full transition-all duration-200 cursor-pointer ${
                    isHindiSelected
                      ? "bg-gradient-to-r from-indigo-600 to-indigo-700 text-white shadow-sm scale-[1.02]"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                  }`}
                >
                  <Globe
                    className={`w-3 h-3 shrink-0 ${isHindiSelected ? "text-indigo-200" : "text-slate-400"}`}
                  />
                  <span>हिंदी</span>
                </button>
              </div>

              <span className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[11px] sm:text-xs font-bold rounded-full shadow-xs whitespace-nowrap">
                <Award className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                {isHindi ? `प्रयास #${attemptNo}` : `Attempt #${attemptNo}`}
              </span>
              {noQuestions ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-tcs-warning/10 text-tcs-warning text-[11px] sm:text-xs font-medium rounded-full whitespace-nowrap">
                  <Construction className="w-3 h-3 shrink-0" />
                  {isHindi ? "अद्यतन जारी" : "Updating"}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-tcs-success/10 text-tcs-success text-[11px] sm:text-xs font-medium rounded-full whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-tcs-success animate-pulse shrink-0"></span>
                  {isHindi ? "तैयार" : "Ready"}
                </span>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Area - Full Vertical Stretch */}
      <div className="flex-1 flex flex-col w-full px-2.5 py-2.5 sm:px-5 sm:py-3 lg:px-6">
        <div className="flex-1 flex flex-col w-full bg-white rounded-xl shadow-tcs border border-tcs-border overflow-hidden">
          {/* Window Title Bar - TCS High Contrast Style */}
          <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 px-3.5 py-3 sm:px-5 sm:py-3.5 border-b border-indigo-900/50 shadow-md shrink-0">
            <div className="flex items-start sm:items-center gap-2.5 sm:gap-3">
              <div className="flex-shrink-0 w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center shadow-inner mt-0.5 sm:mt-0">
                <FileText className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-400" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 mb-1">
                  <h1 className="text-base sm:text-lg md:text-xl font-black text-white tracking-tight leading-snug drop-shadow-xs break-words">
                    {test.title}
                  </h1>
                  <span className="text-indigo-200/85 text-[11px] sm:text-xs font-medium inline-flex items-center gap-1 min-w-0">
                    <BookOpen className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-indigo-400 shrink-0" />
                    <span className="break-words">
                      {series?.title ||
                        (isHindi ? "परीक्षण श्रृंखला" : "Test Series")}
                    </span>
                  </span>
                </div>
                <div
                  className="mt-1.5 flex items-center gap-1 sm:gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap"
                  aria-live="polite"
                >
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 whitespace-nowrap shrink-0">
                    🎯 {getTranslatedTestType(testType)}
                  </span>
                  {checkIsLive(test) && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/40 whitespace-nowrap shrink-0">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse shrink-0" />
                      {isHindi ? "लाइव टेस्ट" : "Live Test"}
                    </span>
                  )}
                  {isTestPro && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold rounded-full bg-amber-500/20 text-amber-200 border border-amber-400/40 whitespace-nowrap shrink-0">
                      <Crown className="w-3 h-3 shrink-0" aria-hidden="true" />
                      {isHindi ? "प्रो टेस्ट" : "Pro Test"}
                    </span>
                  )}
                  {isUserPro && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 whitespace-nowrap shrink-0">
                      <Award className="w-3 h-3 shrink-0" aria-hidden="true" />
                      {isHindi ? "प्रो सदस्य" : "Pro Member"}
                    </span>
                  )}
                  {checkFeatureAccess(
                    "leaderboard",
                    user?.passType || "free",
                  ) && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold rounded-full bg-sky-500/20 text-sky-200 border border-sky-400/40 whitespace-nowrap shrink-0">
                      <BarChart3
                        className="w-3 h-3 shrink-0"
                        aria-hidden="true"
                      />
                      {isHindi ? "रैंकिंग उपलब्ध" : "Rankings Unlocked"}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Mobile-only Controls Row (keeps header unified with zero duplicate title) */}
            <div className="sm:hidden mt-2.5 pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
              <div
                className="inline-flex items-center p-0.5 rounded-full border border-white/20 bg-white/10 backdrop-blur-sm"
                role="group"
                aria-label="Test question language"
                title="Language for questions and options"
              >
                <button
                  type="button"
                  aria-pressed={!isHindiSelected}
                  onClick={() => handleLanguageChange("EN")}
                  className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-full transition-all duration-200 cursor-pointer ${
                    !isHindiSelected
                      ? "bg-indigo-500 text-white shadow-sm"
                      : "text-indigo-100/80 hover:text-white"
                  }`}
                >
                  <Globe
                    className={`w-3 h-3 shrink-0 ${!isHindiSelected ? "text-indigo-100" : "text-indigo-200/70"}`}
                  />
                  <span>English</span>
                </button>
                <button
                  type="button"
                  aria-pressed={isHindiSelected}
                  onClick={() => handleLanguageChange("HI")}
                  className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-full transition-all duration-200 cursor-pointer ${
                    isHindiSelected
                      ? "bg-indigo-500 text-white shadow-sm"
                      : "text-indigo-100/80 hover:text-white"
                  }`}
                >
                  <Globe
                    className={`w-3 h-3 shrink-0 ${isHindiSelected ? "text-indigo-100" : "text-indigo-200/70"}`}
                  />
                  <span>हिंदी</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-indigo-500/25 text-indigo-100 border border-indigo-400/40 text-[11px] font-bold rounded-full whitespace-nowrap">
                  <Award className="w-3 h-3 text-indigo-200 shrink-0" />
                  {`Attempt #${attemptNo}`}
                </span>
                {noQuestions ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-500/20 text-amber-200 border border-amber-400/40 text-[11px] font-medium rounded-full whitespace-nowrap">
                    <Construction className="w-3 h-3 shrink-0" />
                    Updating
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 text-[11px] font-medium rounded-full whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                    Ready
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Content Grid */}
          <div className="flex-1 grid grid-cols-1 lg:grid-cols-3">
            {/* Left Main Column: Full Exam Pattern & Rules */}
            <div className="lg:col-span-2 p-3 sm:p-5 lg:border-r border-tcs-border flex flex-col justify-between space-y-4 min-w-0">
              {/* Exam Pattern & Dynamic Section Breakdown Card */}
              <section className="bg-white rounded-xl border border-tcs-border overflow-hidden shadow-2xs">
                <div className="bg-gradient-to-r from-indigo-50 to-slate-50 px-3 sm:px-4 py-2.5 border-b border-tcs-border flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center flex-wrap gap-1.5 sm:gap-2">
                    <BarChart3 className="w-4 h-4 text-indigo-600 shrink-0" />
                    <h2 className="text-sm sm:text-base font-bold text-tcs-text-primary">
                      {isHindi
                        ? "परीक्षा पैटर्न और योजना"
                        : "Exam Pattern & Scheme"}
                    </h2>
                    <span className="text-[11px] sm:text-xs font-semibold px-2 sm:px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-800 whitespace-nowrap">
                      {effectiveSections.length}{" "}
                      {isHindi ? "अनुभाग" : "Sections"}
                    </span>
                  </div>
                  {sectionalTimerEnabled ? (
                    <span className="text-[11px] sm:text-xs font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1 whitespace-nowrap">
                      <Timer className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-600 shrink-0" />{" "}
                      {isHindi
                        ? "अनुभाग टाइमर: सक्षम"
                        : "Sectional Timer: Enabled"}
                    </span>
                  ) : (
                    <span className="text-[11px] sm:text-xs font-medium px-2.5 py-0.5 rounded-full bg-amber-100/80 text-amber-800 border border-amber-300 flex items-center gap-1">
                      <Timer className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-600 shrink-0" />{" "}
                      {isHindi
                        ? `अनुभाग टाइमर: निष्क्रिय (साझा ${duration ?? "—"} मिनट टाइमर)`
                        : `Sectional Timer: Disabled (Shared ${duration ?? "—"} Min Timer)`}
                    </span>
                  )}
                </div>

                {/* Exam Key Metrics Bar */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 bg-tcs-surface/40 border-b border-tcs-border text-xs">
                  <div className="p-2.5 rounded-lg bg-white border border-tcs-border flex items-center gap-2">
                    <Clock className="w-4 h-4 text-indigo-600 shrink-0" />
                    <div>
                      <div className="text-tcs-text-secondary text-[10px] uppercase font-semibold">
                        {isHindi ? "अवधि" : "Duration"}
                      </div>
                      <div className="font-bold text-tcs-text-primary text-xs sm:text-sm">
                        {duration ?? "—"} {isHindi ? "मिनट" : "Mins"}
                      </div>
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-tcs-border flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-indigo-600 shrink-0" />
                    <div>
                      <div className="text-tcs-text-secondary text-[10px] uppercase font-semibold">
                        {isHindi ? "प्रश्न" : "Questions"}
                      </div>
                      <div className="font-bold text-tcs-text-primary text-xs sm:text-sm">
                        {displayQuestionCount ?? "—"} {isHindi ? "प्रश्न" : "Qs"}
                      </div>
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-tcs-border flex items-center gap-2">
                    <Award className="w-4 h-4 text-indigo-600 shrink-0" />
                    <div>
                      <div className="text-tcs-text-secondary text-[10px] uppercase font-semibold">
                        {isHindi ? "कुल अंक" : "Total Marks"}
                      </div>
                      <div className="font-bold text-tcs-text-primary text-xs sm:text-sm">
                        {totalMarks ?? "—"} {isHindi ? "अंक" : "Marks"}
                      </div>
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-tcs-border flex items-center gap-2">
                    <Shield className="w-4 h-4 text-indigo-600 shrink-0" />
                    <div>
                      <div className="text-tcs-text-secondary text-[10px] uppercase font-semibold">
                        {isHindi ? "अंकन" : "Marking"}
                      </div>
                      <div className="font-bold text-xs sm:text-sm flex items-center gap-1">
                        <span className="text-emerald-600 font-bold">
                          {positive === null ? "—" : `+${positive}`}
                        </span>
                        <span className="text-slate-400 font-normal">/</span>
                        <span className="text-rose-600 font-bold">
                          {negative === null ? "—" : `-${Math.abs(negative)}`}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Section Breakdown Table (Desktop) + Card List (Mobile) */}
                <div className="p-3 sm:p-4">
                  <h3 className="text-xs font-bold text-tcs-text-secondary uppercase tracking-wider mb-2.5">
                    {isHindi
                      ? "अनुभाग एवं मॉड्यूल-वार विवरण"
                      : "Section & Module-wise Details"}
                  </h3>
                  {effectiveSections.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50/70 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-bold">
                          {isHindi
                            ? "अनुभाग एवं मॉड्यूल विवरण अभी उपलब्ध नहीं है"
                            : "Section & module breakdown is not yet synced"}
                        </p>
                        <p className="text-amber-800/90 leading-relaxed">
                          {isHindi
                            ? `इस परीक्षा के लिए अनुभागीय समय सक्रिय है (कुल ${displayQuestionCount ?? "—"} प्रश्न, ${totalMarks ?? "—"} अंक, ${duration ?? "—"} मिनट)। सटीक अनुभाग/मॉड्यूल डेटा उपलब्ध होते ही यहाँ दिखाई देगा।`
                            : `Sectional timing is enabled for this paper (${displayQuestionCount ?? "—"} Qs, ${totalMarks ?? "—"} Marks, ${duration ?? "—"} Mins total). The exact section and module rows will appear here once synced.`}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Mobile Responsive Hierarchical Cards */}
                      <div className="sm:hidden space-y-2.5">
                        {effectiveSections.map((sec, idx) => {
                          const hasPathDetail =
                            sec.path &&
                            sec.path.trim() &&
                            sec.path.trim() !== String(sec.name || "").trim();
                          const levelLabel =
                            sec.componentLevel &&
                            sec.componentLevel !== "section"
                              ? sec.componentLevel
                              : null;
                          const mods = Array.isArray(sec.modules)
                            ? sec.modules
                            : [];
                          return (
                            <div
                              key={sec.id ?? idx}
                              className="rounded-xl border border-slate-200/90 bg-white overflow-hidden shadow-2xs"
                            >
                              {/* Section Header Bar */}
                              <div className="bg-slate-50/90 px-3 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2">
                                <div className="flex items-start gap-2 min-w-0 flex-1">
                                  <span className="w-5 h-5 rounded-md bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                                    {idx + 1}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="font-bold text-slate-900 text-xs leading-snug break-words">
                                        {getSectionNameInLanguage(sec.name)}
                                      </p>
                                      {levelLabel && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600 text-[9px] font-bold uppercase tracking-wide">
                                          {levelLabel}
                                        </span>
                                      )}
                                      {sec.isQualifying && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200/80 text-[9px] font-bold">
                                          Qualifying
                                        </span>
                                      )}
                                    </div>
                                    {hasPathDetail && (
                                      <p className="text-[10px] text-slate-500 mt-0.5 leading-snug break-words">
                                        {sec.path}
                                      </p>
                                    )}
                                  </div>
                                </div>
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[10px] font-bold whitespace-nowrap shrink-0 tabular-nums">
                                  <Timer className="w-3 h-3 text-indigo-500 shrink-0" />
                                  {sec.timeLimit
                                    ? `${sec.timeLimit}m`
                                    : sectionalTimerEnabled
                                      ? "—"
                                      : "Shared"}
                                </span>
                              </div>

                              {/* Module Sub-rows (when present) */}
                              {mods.length > 0 && (
                                <div className="divide-y divide-slate-100 px-3 py-1 bg-white">
                                  {mods.map((mod, mIdx) => (
                                    <div
                                      key={mod.subjectId ?? mIdx}
                                      className="flex items-center justify-between gap-2 py-1.5"
                                    >
                                      <div className="flex items-center gap-2 min-w-0">
                                        <span className="w-5 text-[10px] font-bold font-mono text-indigo-600/80 bg-indigo-50/80 border border-indigo-100 rounded text-center py-0.5 shrink-0">
                                          {`M${mod.moduleNumber ?? mIdx + 1}`}
                                        </span>
                                        <span className="text-[11px] font-medium text-slate-700 leading-snug break-words">
                                          {mod.name}
                                        </span>
                                      </div>
                                      <span className="text-[11px] font-mono tabular-nums text-slate-600 whitespace-nowrap shrink-0">
                                        <span className="font-semibold text-slate-800">
                                          {mod.questionCount ?? "—"}
                                        </span>
                                        {" Qs"}
                                        {mod.totalMarks != null && (
                                          <>
                                            <span className="text-slate-300 mx-1">
                                              ·
                                            </span>
                                            <span className="font-semibold text-slate-800">
                                              {mod.totalMarks}
                                            </span>
                                            {" M"}
                                          </>
                                        )}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {/* Section Subtotal Strip */}
                              <div className="bg-slate-50/50 border-t border-slate-100 px-3 py-1.5 flex items-center justify-between text-[11px] text-slate-600 tabular-nums">
                                <span className="font-semibold text-slate-500">
                                  {mods.length > 0
                                    ? "Section Total"
                                    : "Questions & Marks"}
                                </span>
                                <span className="font-mono font-bold text-slate-900">
                                  {`${sec.questionCount ?? "—"} Qs`}
                                  <span className="text-slate-300 font-normal mx-1.5">
                                    |
                                  </span>
                                  {`${sec.totalMarks ?? "—"} Marks`}
                                </span>
                              </div>
                            </div>
                          );
                        })}

                        {/* Mobile Overall Total Bar */}
                        <div className="rounded-xl bg-indigo-50/80 border border-indigo-200/70 px-3 py-2 flex items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className="font-bold text-indigo-900 uppercase tracking-wide">
                            Total
                          </span>
                          <span className="font-mono font-bold text-indigo-900 whitespace-nowrap">
                            {`${displayQuestionCount ?? "—"} Qs · ${totalMarks ?? "—"} M · ${duration ?? "—"}m`}
                          </span>
                        </div>
                      </div>

                      {/* Desktop / Tablet Hierarchical Section & Module Table */}
                      <div className="hidden sm:block w-full overflow-x-auto rounded-xl border border-slate-200/90 bg-white shadow-2xs">
                        <table className="w-full text-xs text-left border-collapse table-fixed">
                          <colgroup>
                            <col />
                            <col className="w-[104px]" />
                            <col className="w-[116px]" />
                            <col className="w-[132px]" />
                          </colgroup>
                          <thead>
                            <tr className="bg-slate-100/80 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px] tracking-wider">
                              <th className="py-2.5 px-4 text-left">
                                Section / Module
                              </th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">
                                Questions
                              </th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">
                                Marks
                              </th>
                              <th className="py-2.5 px-4 text-center whitespace-nowrap">
                                Time Limit
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {effectiveSections.flatMap((sec, idx) => {
                              const hasPathDetail =
                                sec.path &&
                                sec.path.trim() &&
                                sec.path.trim() !==
                                  String(sec.name || "").trim();
                              const levelLabel =
                                sec.componentLevel &&
                                sec.componentLevel !== "section"
                                  ? sec.componentLevel
                                  : null;
                              const mods = Array.isArray(sec.modules)
                                ? sec.modules
                                : [];
                              const sectionRow = (
                                <tr
                                  key={`sec-${sec.id ?? idx}`}
                                  className={`bg-slate-50/85 hover:bg-indigo-50/40 transition-colors ${
                                    idx > 0 ? "border-t border-slate-200" : ""
                                  }`}
                                >
                                  <td className="py-2.5 px-4 align-middle">
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <span className="w-6 h-6 rounded-lg bg-indigo-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0 shadow-2xs tabular-nums">
                                        {idx + 1}
                                      </span>
                                      <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className="text-sm font-bold text-slate-900 break-words">
                                            {getSectionNameInLanguage(sec.name)}
                                          </span>
                                          {levelLabel && (
                                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600 text-[10px] font-semibold uppercase tracking-wide">
                                              {levelLabel}
                                            </span>
                                          )}
                                          {sec.isQualifying && (
                                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200/80 text-[10px] font-bold">
                                              Qualifying
                                            </span>
                                          )}
                                        </div>
                                        {hasPathDetail && (
                                          <p className="text-[11px] text-slate-500 mt-0.5 break-words">
                                            {sec.path}
                                          </p>
                                        )}
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 text-[13px] tabular-nums whitespace-nowrap align-middle">
                                    {`${sec.questionCount ?? "—"} Qs`}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 text-[13px] tabular-nums whitespace-nowrap align-middle">
                                    {sec.totalMarks ?? "—"}{" "}
                                    <span className="text-[11px] font-sans font-medium text-slate-500">
                                      Marks
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-4 text-center align-middle whitespace-nowrap">
                                    {sec.timeLimit ? (
                                      <span className="inline-flex items-center gap-1.5 font-bold text-indigo-700 bg-indigo-50 px-2.5 py-1 rounded-full border border-indigo-200/90 text-[11px] tabular-nums">
                                        <Timer className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                        <span>{`${sec.timeLimit} Mins`}</span>
                                      </span>
                                    ) : (
                                      <span className="text-slate-500 font-medium text-[11px]">
                                        {sectionalTimerEnabled
                                          ? "—"
                                          : `Shared (${duration ?? "—"}m)`}
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );

                              const moduleRows = mods.map((mod, mIdx) => (
                                <tr
                                  key={`sec-${sec.id ?? idx}-mod-${mod.subjectId ?? mIdx}`}
                                  className="bg-white border-t border-slate-100 hover:bg-indigo-50/25 transition-colors"
                                >
                                  <td className="py-2 pl-7 pr-4 align-middle">
                                    <div className="flex items-center gap-2 pl-3 border-l-2 border-indigo-200 min-w-0">
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-100 text-indigo-700 text-[10px] font-mono font-bold shrink-0">
                                        {`M${mod.moduleNumber ?? mIdx + 1}`}
                                      </span>
                                      <span className="text-xs font-medium text-slate-700 break-words">
                                        {mod.name}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap align-middle">
                                    {mod.questionCount != null
                                      ? `${mod.questionCount} Qs`
                                      : "—"}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap align-middle">
                                    {mod.totalMarks != null ? (
                                      <>
                                        {mod.totalMarks}{" "}
                                        <span className="text-[10px] font-sans text-slate-400">
                                          Marks
                                        </span>
                                      </>
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                  <td className="py-2 px-4 text-center text-[11px] text-slate-400 font-medium whitespace-nowrap align-middle">
                                    Shared
                                  </td>
                                </tr>
                              ));

                              return [sectionRow, ...moduleRows];
                            })}
                          </tbody>
                          <tfoot>
                            <tr className="bg-indigo-50/65 border-t-2 border-indigo-100">
                              <td className="py-2.5 px-4 font-bold text-indigo-950 text-xs uppercase tracking-wider">
                                Total ({effectiveSections.length} Sections)
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-extrabold text-indigo-950 text-[13px] tabular-nums whitespace-nowrap">
                                {`${displayQuestionCount ?? "—"} Qs`}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-extrabold text-indigo-950 text-[13px] tabular-nums whitespace-nowrap">
                                {totalMarks ?? "—"}{" "}
                                <span className="text-[11px] font-sans font-semibold text-indigo-700/80">
                                  Marks
                                </span>
                              </td>
                              <td className="py-2.5 px-4 text-center whitespace-nowrap">
                                <span className="inline-flex items-center gap-1 font-extrabold text-indigo-900 text-xs tabular-nums">
                                  <Clock className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                                  {`${duration ?? "—"} Mins`}
                                </span>
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </>
                  )}
                </div>
              </section>

              {/* Expandable Rules Section - Shows 2 rules by default */}
              <section className="bg-amber-50/50 rounded-xl border border-amber-200/80 overflow-hidden shadow-2xs">
                <div className="px-4 py-2.5 bg-amber-100/60 border-b border-amber-200/60 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-amber-700" />
                    <h2 className="text-xs sm:text-sm font-bold text-amber-900">
                      {isHindi
                        ? "महत्वपूर्ण नियम और दिशानिर्देश"
                        : "Important Rules & Guidelines"}{" "}
                      ({rules.length} {isHindi ? "नियम" : "Rules"})
                    </h2>
                  </div>
                  <span className="text-xs font-semibold text-amber-800 bg-amber-200/60 px-2.5 py-0.5 rounded-full">
                    {showRules
                      ? isHindi
                        ? "सभी दिखा रहे हैं"
                        : "Showing All"
                      : isHindi
                        ? "2 पूर्वावलोकन"
                        : "2 Previewed"}
                  </span>
                </div>

                <div className="p-3 space-y-2.5">
                  <ul className="space-y-2">
                    {(showRules ? rules : rules.slice(0, 2)).map(
                      (rule, index) => (
                        <li
                          key={index}
                          className="flex items-start gap-2.5 text-xs sm:text-sm text-amber-900/90 leading-relaxed"
                        >
                          <span className="flex-shrink-0 w-4 h-4 rounded-full bg-amber-200 text-amber-800 text-[10px] font-bold flex items-center justify-center mt-0.5">
                            {index + 1}
                          </span>
                          <span>{rule}</span>
                        </li>
                      ),
                    )}
                  </ul>

                  {rules.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setShowRules(!showRules)}
                      className="w-full py-1.5 px-3 text-xs font-bold text-amber-900 bg-amber-200/50 hover:bg-amber-200 border border-amber-300/70 rounded-md flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <span>
                        {showRules
                          ? isHindi
                            ? "कम दिखाएं"
                            : "Show Less"
                          : isHindi
                            ? `+ ${rules.length - 2} और नियम दिखाएं`
                            : `+ Show ${rules.length - 2} More Rules`}
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform duration-200 ${showRules ? "rotate-180" : ""}`}
                      />
                    </button>
                  )}
                </div>
              </section>
            </div>

            {/* Right Sidebar Column: Desktop Actions & Readiness */}
            <div className="lg:col-span-1 p-3 sm:p-5 border-t lg:border-t-0 lg:border-l border-tcs-border bg-tcs-surface/30 flex flex-col justify-between space-y-3 min-w-0">
              {/* Sectional Timer Preference Card (Top) */}
              <div className="bg-white p-3.5 rounded-xl border border-tcs-border shadow-2xs">
                <div className="flex items-center justify-between gap-3 mb-2.5">
                  <div className="flex items-center gap-2">
                    <Timer className="w-4 h-4 text-tcs-primary" />
                    <h3 className="text-xs sm:text-sm font-bold text-tcs-text-primary uppercase tracking-wider">
                      {isHindi ? "अनुभाग टाइमर" : "Sectional Timer"}
                    </h3>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={sectionalTimerEnabled}
                    aria-label={
                      isHindi ? "अनुभाग टाइमर टॉगल करें" : "Toggle sectional timer"
                    }
                    onClick={() =>
                      setSectionalTimerOverride(!sectionalTimerEnabled)
                    }
                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-tcs-primary/40 focus:ring-offset-2 ${
                      sectionalTimerEnabled ? "bg-emerald-500" : "bg-gray-300"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        sectionalTimerEnabled
                          ? "translate-x-6"
                          : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>
                <div
                  className={`rounded-lg border p-2.5 text-xs font-medium ${
                    sectionalTimerEnabled
                      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                      : "border-gray-200 bg-gray-50 text-gray-700"
                  }`}
                >
                  {sectionalTimerEnabled
                    ? isHindi
                      ? "हर अनुभाग की अपनी समय सीमा लागू होगी।"
                      : "Each section will use its own time limit."
                    : isHindi
                      ? `सभी अनुभाग ${duration ?? "—"} मिनट के साझा टाइमर का उपयोग करेंगे।`
                      : `All sections will use one shared ${duration ?? "—"}-minute timer.`}
                </div>
              </div>

              {/* Security & Monitoring Alert (Middle) */}
              <div className="bg-white p-3.5 rounded-xl border border-tcs-border shadow-2xs text-xs space-y-2">
                <div className="flex items-center gap-2 text-indigo-700 font-bold text-xs sm:text-sm">
                  <Zap className="w-4 h-4 text-indigo-600" />
                  <span>
                    {isHindi ? "प्रॉक्टर्ड परीक्षा नियम" : "Proctored Test Rules"}
                  </span>
                </div>
                <p className="text-tcs-text-secondary leading-relaxed text-xs">
                  {isHindi
                    ? "टैब बदलना, स्क्रीन छोटा करना या बाहरी ऐप खोलना सख्त वर्जित है।"
                    : "Tab switching, browser minimization, or opening external applications is strictly monitored."}
                </p>
                <div className="pt-2 border-t border-gray-100 text-xs text-tcs-text-muted">
                  {isHindi ? "सहायता चाहिए? " : "Need assistance? "}
                  <Link
                    to="/contact"
                    className="text-tcs-primary hover:underline font-semibold"
                  >
                    {isHindi
                      ? "तकनीकी सहायता से संपर्क करें"
                      : "Contact Technical Support"}
                  </Link>
                </div>
              </div>

              {/* Desktop Start Action Card (Bottom of Sidebar / Hidden on Mobile) */}
              <div className="hidden lg:block bg-white p-4 rounded-xl border border-indigo-200 shadow-md space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-tcs-text-primary uppercase tracking-wider">
                    {isLocked
                      ? isHindi
                        ? "प्रो पास आवश्यक"
                        : "Pro Pass Required"
                      : isHindi
                        ? "परीक्षण शुरू करें"
                        : "Start Assessment"}
                  </h4>
                  <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    {isHindi ? `प्रयास #${attemptNo}` : `Attempt #${attemptNo}`}
                  </span>
                </div>

                {isLocked && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg flex items-center gap-2 text-amber-800">
                    <Crown className="w-4 h-4 text-amber-600 flex-shrink-0" />
                    <p className="text-xs font-medium">
                      {isHindi
                        ? "यह टेस्ट प्रो पास के अंतर्गत आता है।"
                        : "This test requires an active Pro Pass."}
                    </p>
                  </div>
                )}

                {!isLocked && (
                  <label className="flex items-start gap-2.5 cursor-pointer p-3 rounded-lg bg-tcs-surface border border-tcs-border hover:border-tcs-primary/30 transition-colors">
                    <input
                      type="checkbox"
                      checked={agreedToRules}
                      onChange={(e) => setAgreedToRules(e.target.checked)}
                      className="w-4 h-4 mt-0.5 text-tcs-primary rounded border-tcs-border focus:ring-tcs-primary cursor-pointer shrink-0"
                    />
                    <span className="text-xs sm:text-sm font-medium text-tcs-text-primary select-none leading-normal">
                      {isHindi
                        ? "मैंने सभी निर्देश, नियम और दिशानिर्देश पढ़ लिए हैं और उनसे सहमत हूँ।"
                        : "I have read and agree to all instructions, rules & guidelines."}
                    </span>
                  </label>
                )}

                {isLocked ? (
                  <button
                    onClick={() => navigate("/pass")}
                    className="w-full py-3 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white shadow-lg cursor-pointer"
                  >
                    <Crown className="w-4 h-4" />
                    {isHindi ? "प्रो पास प्राप्त करें" : "Get Pro Pass to Start"}
                  </button>
                ) : noQuestions ? (
                  <button
                    disabled
                    className="w-full py-3 rounded-lg font-bold text-xs sm:text-sm flex items-center justify-center gap-2 bg-gray-200 text-gray-400 cursor-not-allowed"
                  >
                    {isHindi ? "अद्यतन जारी" : "Questions Being Updated"}
                    <Construction className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    onClick={handleStartTest}
                    disabled={!agreedToRules}
                    className={`w-full py-3 rounded-lg font-bold text-xs sm:text-sm transition-all flex items-center justify-center gap-2 ${
                      agreedToRules
                        ? "bg-tcs-primary text-white hover:bg-tcs-primary-dark shadow-tcs hover:shadow-tcs-lg active:scale-95"
                        : "bg-gray-200 text-gray-400 cursor-not-allowed"
                    }`}
                  >
                    {user?.attemptedTestIds?.includes(
                      String(test.id || test._id),
                    )
                      ? isHindi
                        ? "पुन: प्रयास करें"
                        : "Reattempt Test"
                      : isHindi
                        ? "परीक्षण शुरू करें"
                        : "Start Test"}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Sticky Bottom Action Bar (Visible ONLY on Mobile & Hidden on Desktop) */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-tcs-border p-3 shadow-tcs">
        <div className="w-full flex items-center justify-between gap-2">
          {!isLocked && (
            <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
              <input
                type="checkbox"
                checked={agreedToRules}
                onChange={(e) => setAgreedToRules(e.target.checked)}
                className="w-4 h-4 text-tcs-primary rounded border-tcs-border focus:ring-tcs-primary cursor-pointer shrink-0"
              />
              <span
                title={
                  isHindi
                    ? "मैं सभी नियमों से सहमत हूँ।"
                    : "I agree to all rules & instructions."
                }
                className="text-[11px] font-medium text-tcs-text-primary select-none truncate"
              >
                {isHindi
                  ? "मैं सभी नियमों से सहमत हूँ।"
                  : "I agree to all rules & instructions."}
              </span>
            </label>
          )}

          <div className={isLocked ? "w-full" : "shrink-0"}>
            {isLocked ? (
              <button
                onClick={() => navigate("/pass")}
                className="w-full py-2.5 rounded-lg font-bold text-xs flex items-center justify-center gap-1.5 bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-sm cursor-pointer"
              >
                <Crown className="w-3.5 h-3.5" />
                {isHindi ? "प्रो पास प्राप्त करें" : "Get Pro Pass to Start"}
              </button>
            ) : noQuestions ? (
              <button
                disabled
                className="px-4 py-2 rounded-lg font-bold text-xs flex items-center gap-1.5 bg-gray-200 text-gray-400 cursor-not-allowed"
              >
                {isHindi ? "अद्यतन" : "Updating"}
                <Construction className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                onClick={handleStartTest}
                disabled={!agreedToRules}
                className={`px-5 py-2 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 ${
                  agreedToRules
                    ? "bg-tcs-primary text-white hover:bg-tcs-primary-dark shadow-tcs active:scale-95"
                    : "bg-gray-200 text-gray-400 cursor-not-allowed"
                }`}
              >
                {user?.attemptedTestIds?.includes(String(test.id || test._id))
                  ? isHindi
                    ? "पुन: प्रयास"
                    : "Reattempt"
                  : isHindi
                    ? "शुरू करें"
                    : "Start Test"}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Unified Fullscreen Countdown & Preparation Overlay */}
      {countdown !== null && (
        <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex flex-col items-center justify-center text-white animate-fade-in select-none">
          <div className="text-center space-y-5 max-w-md px-6 flex flex-col items-center">
            {/* Countdown Ring + Ambient Glow */}
            <div className="relative inline-flex items-center justify-center">
              <div className="absolute w-36 h-36 rounded-full bg-indigo-500/20 animate-ping opacity-60 pointer-events-none" />
              <div className="absolute w-28 h-28 rounded-full bg-purple-500/20 blur-md pointer-events-none" />

              <svg
                className="w-28 h-28 -rotate-90 transform"
                viewBox="0 0 100 100"
              >
                <circle
                  cx="50"
                  cy="50"
                  r="42"
                  stroke="currentColor"
                  strokeWidth="5"
                  className="text-slate-800"
                  fill="transparent"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="42"
                  stroke="url(#countdownGradient)"
                  strokeWidth="5"
                  strokeDasharray="264"
                  strokeDashoffset={
                    countdown === 3
                      ? "0"
                      : countdown === 2
                        ? "88"
                        : countdown === 1
                          ? "176"
                          : "264"
                  }
                  strokeLinecap="round"
                  className="transition-all duration-1000 ease-linear"
                  fill="transparent"
                />
                <defs>
                  <linearGradient
                    id="countdownGradient"
                    x1="0%"
                    y1="0%"
                    x2="100%"
                    y2="100%"
                  >
                    <stop offset="0%" stopColor="#6366f1" />
                    <stop offset="50%" stopColor="#8b5cf6" />
                    <stop offset="100%" stopColor="#ec4899" />
                  </linearGradient>
                </defs>
              </svg>

              <span className="absolute text-4xl sm:text-5xl font-black text-white font-mono tracking-tight animate-scale-in drop-shadow-md">
                {countdown > 0 ? countdown : "GO!"}
              </span>
            </div>

            {/* Dynamic Status Text */}
            <div className="space-y-1.5">
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
                {countdown === 3
                  ? isHindi
                    ? "परीक्षा वातावरण तैयार हो रहा है..."
                    : "Preparing Assessment..."
                  : countdown === 2
                    ? isHindi
                      ? "प्रश्न और टाइमर लोड हो रहे हैं..."
                      : "Synchronizing Questions & Timer..."
                    : isHindi
                      ? "सब तैयार! परीक्षा शुरू हो रही है..."
                      : "Ready! Starting Immediately..."}
              </h2>
              <p className="text-xs sm:text-sm text-indigo-200/80 font-medium">
                {isHindi
                  ? "कृपया तैयार रहें। शुभकामनाएँ!"
                  : "All data pre-loaded. Entering test..."}
              </p>
            </div>

            {/* Test Badge */}
            <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-slate-900/90 border border-indigo-500/40 text-indigo-300 text-xs font-mono shadow-inner">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span
                title={test?.title || "Assessment"}
                className="truncate max-w-[240px]"
              >
                {test?.title || "Assessment"}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default TestInstructions;
