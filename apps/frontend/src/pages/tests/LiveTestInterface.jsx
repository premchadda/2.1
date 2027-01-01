import { shouldSkipExamShortcut } from "../../shared/utils/examKeyboard.js";
import { getRecordedMarking } from "../../shared/lib/questionUtils.js";
import { useState, useEffect, useCallback, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { Helmet } from "react-helmet-async";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import { api, dataService } from "../../shared/lib/dataService";
import { sanitizeHtml } from "../../shared/lib/htmlSanitizer";
import Telemetry from "../../shared/lib/telemetry";
import { useLiveTestMonitor } from "../../shared/hooks/useLiveTestMonitor";
import { clearDashboardCache } from "../../shared/lib/dashboardCache";
import { useConfirm } from "../../shared/components/common/ConfirmModal";
import MathRenderer from "../../shared/components/MathRenderer";
import PassagePanel from "../../shared/components/PassagePanel";
import QuestionDirections from "../../shared/components/QuestionDirections";
import { renderClozeBlanks } from "@trstprep/shared-config";
import { formatTime } from "../../shared/lib/format.js";
import ExamCountdown from "./components/ExamCountdown.jsx";
import {
  getErrorStatus,
  getErrorDetails,
  isCancel,
} from "../../shared/lib/apiClient.js";
import { AlertTriangle } from "lucide-react";
import "./TestInterface.css";

const getOptionLabel = (option) => {
  if (option === null || option === undefined) return "";
  if (typeof option === "string" || typeof option === "number") {
    return String(option);
  }
  if (typeof option === "object") {
    return String(
      option.text ?? option.en ?? option.label ?? option.value ?? "",
    );
  }
  return String(option);
};

const normalizeLiveQuestionType = (question) => {
  const raw = String(
    question?.type ?? question?.questionType ?? question?.question_type ?? "",
  )
    .trim()
    .toLowerCase();
  if (["msq", "multi_correct", "multiple_correct"].includes(raw)) return "msq";
  if (["numeric", "numerical", "integer"].includes(raw)) return "numeric";
  if (["true_false", "true-false", "boolean"].includes(raw)) {
    return question?.options?.length ? "mcq" : "true-false";
  }
  if (["descriptive", "subjective"].includes(raw)) return "descriptive";
  return "mcq";
};

const hasAnswer = (value) =>
  value != null && value !== "" && (!Array.isArray(value) || value.length > 0);

const LiveTestInterface = () => {
  const { liveTestId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tabSwitchCountRef = useRef(0);
  const redirectTimerRef = useRef(null);
  const _lastActivityRef = useRef(Date.now());
  // Absolute countdown deadline (ms epoch). See the timer effect below.
  const endTimeRef = useRef(0);

  const [test, setTest] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [answers, setAnswers] = useState({});
  const answersRef = useRef({});
  const answerVersionsRef = useRef({});
  const [endTimeMs, setEndTimeMs] = useState(null);
  const [isExpired, setIsExpired] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [liveRank, setLiveRank] = useState(null);
  const [markedForReview, setMarkedForReview] = useState(new Set());
  const [visitedQuestions, setVisitedQuestions] = useState(new Set());
  const [attemptId, setAttemptId] = useState(null);
  const [autoSubmitFailed, setAutoSubmitFailed] = useState(false);
  const [pendingSavesCount, setPendingSavesCount] = useState(0);
  const [saveWarning, setSaveWarning] = useState(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const pendingSavesRef = useRef(new Map());
  const flushingSavesRef = useRef(false);
  const submittingRef = useRef(false);
  const autoSubmitRetryCountRef = useRef(0);
  const autoSubmitRetryTimerRef = useRef(null);
  const expiredAutoSubmitStartedRef = useRef(false);
  const mountedRef = useRef(true);
  const { confirm, ConfirmDialog } = useConfirm();

  const fetchLiveRank = useCallback(async () => {
    if (typeof document !== "undefined" && document.hidden) {
      return;
    }
    try {
      const response = await api.get(`/api/live-tests/${liveTestId}/live-rank`);
      setLiveRank(response.data?.data || null);
    } catch (error) {
      if (getErrorStatus(error) === 404) {
        setLiveRank(null);
        return;
      }
      logger.error("Error fetching rank:", error?.message ?? error);
    }
  }, [liveTestId]);

  const { subscribed: liveRankSubscribed } = useLiveTestMonitor(liveTestId, {
    enabled: Boolean(test) && !isSubmitted,
    refresh: fetchLiveRank,
    trackPresence: false,
  });

  const handleSubmit = useCallback(
    async (isAutoSubmit = false) => {
      if (!test || isSubmitted) return;

      // Prevent double-submit using instance ref (survives unmount without leaking global state)
      if (submittingRef.current) return;
      submittingRef.current = true;
      if (autoSubmitRetryTimerRef.current) {
        clearTimeout(autoSubmitRetryTimerRef.current);
        autoSubmitRetryTimerRef.current = null;
      }

      try {
        const response = await api.post(
          `/api/live-tests/${liveTestId}/attempt`,
          {
            attemptId,
            answers: answersRef.current,
            answerVersions: answerVersionsRef.current,
          },
        );

        autoSubmitRetryCountRef.current = 0;
        if (mountedRef.current) {
          setAutoSubmitFailed(false);
          setIsSubmitted(true);
        }
        submittingRef.current = false;

        pendingSavesRef.current.clear();
        if (mountedRef.current) {
          setPendingSavesCount(0);
          setSaveWarning(false);
        }

        // Clear client-side dashboard cache & invalidate queries so dashboard and tests refresh immediately
        clearDashboardCache();
        queryClient.invalidateQueries({ queryKey: ["live-tests"] });
        queryClient.invalidateQueries({ queryKey: ["user-attempts-live"] });
        queryClient.invalidateQueries({ queryKey: ["user-attempts"] });
        // ["user-analytics"], ["recent-activity"] and ["attempted-tests"] are
        // not React Query keys; analytics is cached inside dataService's Map.
        dataService.clearCacheForEndpoint("/users/analytics");
        queryClient.invalidateQueries({
          queryKey: ["live-test-leaderboard", liveTestId],
        });
        queryClient.invalidateQueries({ queryKey: ["leaderboard"] });

        if (mountedRef.current) {
          navigate(`/live-test-results/${liveTestId}`, {
            state: { result: response.data?.data },
          });
        }
      } catch (error) {
        logger.error("Error submitting test:", error?.message ?? error);
        toast.error("Error submitting test");
        submittingRef.current = false;

        const isExpired =
          isAutoSubmit ||
          (endTimeRef.current > 0 && Date.now() >= endTimeRef.current);
        if (isExpired && mountedRef.current) {
          setAutoSubmitFailed(true);
          const status = getErrorStatus(error);
          const isRetryable = !status || status >= 500 || status === 429;
          if (isRetryable && autoSubmitRetryCountRef.current < 3) {
            const delayMs = 2000 * 2 ** autoSubmitRetryCountRef.current;
            autoSubmitRetryCountRef.current += 1;
            autoSubmitRetryTimerRef.current = setTimeout(() => {
              autoSubmitRetryTimerRef.current = null;
              if (mountedRef.current) {
                void handleSubmit(true);
              }
            }, delayMs);
          }
        }
      }
    },
    [test, isSubmitted, attemptId, liveTestId, navigate, queryClient],
  );

  const requestSubmitConfirmation = useCallback(async () => {
    const ok = await confirm({
      title: "Submit Test?",
      message:
        "Are you sure you want to submit the test? You cannot change your answers afterwards.",
      confirmLabel: "Submit",
      danger: true,
    });
    if (ok) {
      await handleSubmit(false);
    }
  }, [confirm, handleSubmit]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autoSubmitRetryTimerRef.current) {
        clearTimeout(autoSubmitRetryTimerRef.current);
        autoSubmitRetryTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    setTest(null);
    setAttemptId(null);
    setIsSubmitted(false);
    setAutoSubmitFailed(false);
    setEndTimeMs(null);
    setIsExpired(false);
    endTimeRef.current = 0;
    pendingSavesRef.current.clear();
    setPendingSavesCount(0);
    setSaveWarning(false);
    autoSubmitRetryCountRef.current = 0;
    expiredAutoSubmitStartedRef.current = false;
    submittingRef.current = false;
    if (autoSubmitRetryTimerRef.current) {
      clearTimeout(autoSubmitRetryTimerRef.current);
      autoSubmitRetryTimerRef.current = null;
    }
    const fetchTest = async () => {
      try {
        const [testResponse, startResponse] = await Promise.all([
          api.get(`/api/live-tests/${liveTestId}`, {
            signal: controller.signal,
          }),
          api.post(
            `/api/live-tests/${liveTestId}/start`,
            { answerProtocol: 2 },
            { signal: controller.signal },
          ),
        ]);

        if (controller.signal.aborted) return;
        const liveTest = testResponse.data?.data;
        const startData = startResponse.data?.data;
        if (liveTest && startData) {
          const resolvedQuestions =
            Array.isArray(startData.questions) && startData.questions.length > 0
              ? startData.questions
              : Array.isArray(liveTest.questions)
                ? liveTest.questions
                : [];
          setTest({
            ...liveTest,
            questions: resolvedQuestions,
          });

          const restoredAnswers = startData.answers ?? {};
          answersRef.current = restoredAnswers;
          answerVersionsRef.current = startData.answerVersions ?? {};
          setAnswers(restoredAnswers);
          setVisitedQuestions(
            new Set([
              0,
              ...resolvedQuestions.flatMap((question, index) =>
                hasAnswer(restoredAnswers[question.attemptQuestionId])
                  ? [index]
                  : [],
              ),
            ]),
          );

          const durationSeconds =
            (startData.duration ?? liveTest.duration ?? 0) * 60;
          const serverNowMs = startData.serverTime
            ? new Date(startData.serverTime).getTime()
            : Date.now();
          const clockOffsetMs = Number.isFinite(serverNowMs)
            ? serverNowMs - Date.now()
            : 0;
          const authoritativeDeadline =
            startData.deadlineAt ||
            startData.endTime ||
            liveTest.endTime ||
            liveTest.end_time ||
            null;
          const parsedDeadlineMs = authoritativeDeadline
            ? new Date(authoritativeDeadline).getTime()
            : Number.isFinite(startData.remainingSeconds)
              ? serverNowMs + Math.max(0, startData.remainingSeconds) * 1000
              : serverNowMs + durationSeconds * 1000;
          // Anchor the deadline once (compensated for server clock skew);
          // ExamCountdown owns the 1 Hz display tick in a memoized leaf so the
          // root interface never re-renders once per second.
          const deadlineMs = Number.isFinite(parsedDeadlineMs)
            ? parsedDeadlineMs - clockOffsetMs
            : Date.now() + durationSeconds * 1000;
          endTimeRef.current = deadlineMs;
          setEndTimeMs(deadlineMs);
          setIsExpired(deadlineMs <= Date.now());
        }
        if (startData?.attemptId) {
          setAttemptId(startData.attemptId);
        }
      } catch (error) {
        if (controller.signal.aborted || isCancel(error)) return;
        const status = getErrorStatus(error);
        const details = getErrorDetails(error);
        const msg =
          details?.message || error?.message || "Failed to load live test";
        const code = details?.code || null;

        if (code === "TEST_COMING_SOON") {
          toast("This test is coming soon. Registration is available.");
          navigate("/live-tests?when=upcoming", { replace: true });
          return;
        }
        if (status === 401) {
          navigate("/login", {
            state: { from: `/live-tests/${liveTestId}`, message: msg },
          });
          return;
        }
        if (status === 403 && details?.requiresPro) {
          toast.error("Pro Pass required for this test. Upgrade to continue.", {
            icon: "👑",
          });
          navigate("/pass");
          return;
        }
        if (
          code === "ATTEMPT_ALREADY_COMPLETED" ||
          /already completed/i.test(msg)
        ) {
          setIsSubmitted(true);
          setLoadError({
            code: code || "ATTEMPT_ALREADY_COMPLETED",
            message: msg,
          });
          return;
        }
        setLoadError({ code, message: msg });
        logger.error("Error fetching test:", msg);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    fetchTest();
    return () => controller.abort();
  }, [liveTestId, navigate]);

  useEffect(() => {
    if (!test || isSubmitted || loadError || !endTimeMs) return undefined;

    const triggerIfExpired = () => {
      if (Date.now() < endTimeMs) return false;
      setIsExpired(true);
      if (!expiredAutoSubmitStartedRef.current) {
        expiredAutoSubmitStartedRef.current = true;
        void handleSubmit(true);
      }
      return true;
    };

    if (triggerIfExpired()) return undefined;

    // Keep the root free of 1 Hz renders, but a timeout can fire before the
    // wall clock reaches the deadline (timer rounding or a clock adjustment).
    // Re-arm until the authoritative local deadline is actually reached.
    let timeoutId = null;
    const scheduleDeadlineCheck = () => {
      if (triggerIfExpired()) return;
      const delayMs = Math.min(
        2_147_483_647,
        Math.max(1, endTimeMs - Date.now()),
      );
      timeoutId = setTimeout(scheduleDeadlineCheck, delayMs);
    };
    scheduleDeadlineCheck();
    const handleVisibility = () => {
      if (!document.hidden) {
        triggerIfExpired();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearTimeout(timeoutId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [endTimeMs, test, isSubmitted, loadError, handleSubmit]);

  useEffect(() => {
    if (!test || isSubmitted) return;

    fetchLiveRank();

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        fetchLiveRank();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [test, isSubmitted, fetchLiveRank]);

  useEffect(() => {
    if (!test || isSubmitted) return undefined;
    // Realtime rank changes arrive through the session room when subscribed.
    // Keep the existing visible-tab fallback when the socket cannot join.
    const pollIntervalMs = liveRankSubscribed ? 30000 : 10000;
    const rankInterval = setInterval(() => {
      if (!document.hidden) {
        fetchLiveRank();
      }
    }, pollIntervalMs);

    return () => clearInterval(rankInterval);
  }, [test, isSubmitted, fetchLiveRank, liveRankSubscribed]);

  // Refs to share active state values dynamically with the Telemetry singleton without triggering re-renders
  const currentQuestionRef = useRef(currentQuestion);
  const testRef = useRef(test);

  useEffect(() => {
    currentQuestionRef.current = currentQuestion;
  }, [currentQuestion]);

  useEffect(() => {
    testRef.current = test;
  }, [test]);

  // Initialize central Telemetry SDK
  useEffect(() => {
    if (!attemptId || !test || isSubmitted) return;

    Telemetry.start({
      attemptId,
      testId: test._id || test.id,
      getCurrentQuestion: () => {
        const qIdx = currentQuestionRef.current;
        const questionsList = testRef.current?.questions || [];
        return questionsList[qIdx]?.id || questionsList[qIdx]?._id || null;
      },
      getTimeLeft: () =>
        endTimeRef.current
          ? Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000))
          : 0,
      onViolation: (type, e) => {
        if (type === "tab_switch") {
          tabSwitchCountRef.current += 1;
          toast.error(
            `Tab switching detected (${tabSwitchCountRef.current}). This may disqualify your attempt.`,
            { duration: 4000, icon: "⚠️" },
          );
        } else if (type === "fullscreen_exit") {
          toast.error("Please return to fullscreen mode", { icon: "⚠️" });
        } else if (type === "copy" || type === "cut" || type === "paste") {
          if (e) e.preventDefault();
          toast.error("Copy/Paste is not allowed during the test", {
            icon: "⚠️",
          });
        } else if (type === "context_menu") {
          if (e) e.preventDefault();
        } else if (type === "attempt_revoked") {
          toast.error(
            `Test attempt has been ${e?.status || "revoked"}. Redirecting...`,
            { duration: 5000, icon: "❌" },
          );
          // Clear any prior pending redirect first — otherwise N violations queue
          // N navigations and the last write wins.
          if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
          redirectTimerRef.current = setTimeout(() => {
            navigate("/dashboard");
          }, 3000);
        }
      },
    });

    return () => {
      Telemetry.stop();
      // Drop any pending revoked-redirect when attemptId/test/isSubmitted change
      // (e.g. the learner submits normally within the 3s window) — otherwise the
      // timer fires anyway and yanks them off the result page.
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, [attemptId, test, isSubmitted]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  // Only exit fullscreen on unmount if active
  useEffect(() => {
    return () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  // Track visited questions
  useEffect(() => {
    if (test) {
      setVisitedQuestions((previous) => new Set(previous).add(currentQuestion));
    }
  }, [currentQuestion, test]);

  // Keyboard shortcuts
  useEffect(() => {
    if (loading || isSubmitted || !test) return;

    const handleKeyDown = async (e) => {
      if (shouldSkipExamShortcut(e)) return;

      const key = e.key.toLowerCase();

      if (key === "n" || key === "arrowright") {
        e.preventDefault();
        handleNext();
      } else if (key === "p" || key === "arrowleft") {
        e.preventDefault();
        handlePrev();
      } else if (key === "m") {
        e.preventDefault();
        handleMarkForReview();
      } else if (key === "c") {
        e.preventDefault();
        handleClearResponse();
      } else if (key === "s") {
        e.preventDefault();
        void requestSubmitConfirmation();
      } else if (["1", "2", "3", "4"].includes(key)) {
        const question = test?.questions?.[currentQuestion];
        if (!question) return;
        if (normalizeLiveQuestionType(question) === "mcq") {
          const optionIndex = parseInt(key, 10) - 1;
          // Options are either a plain array or a localized
          // `{ en: [...], hi: [...] }` object. `.length` is undefined on the
          // object shape, so `optionIndex < undefined` was always false and the
          // 1-4 hotkeys were 100% dead for localized questions.
          const opts = Array.isArray(question.options)
            ? question.options
            : (question.options?.en ?? []);
          if (opts.length && optionIndex < opts.length) {
            e.preventDefault();
            handleAnswerChange(question.optionIds?.[optionIndex]);
          }
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [loading, isSubmitted, test, currentQuestion, requestSubmitConfirmation]);

  const syncPendingSaveState = useCallback(() => {
    if (!mountedRef.current) return;
    const count = pendingSavesRef.current.size;
    setPendingSavesCount(count);
    if (count === 0) setSaveWarning(false);
  }, []);

  const saveAnswerToServer = useCallback(
    async (attemptQuestionId, value, sequence) => {
      try {
        await api.post(`/api/live-tests/${liveTestId}/save-answer`, {
          attemptId,
          attemptQuestionId,
          answer: value,
          sequence,
        });
        const pending = pendingSavesRef.current.get(attemptQuestionId);
        if (pending && pending.sequence <= sequence) {
          pendingSavesRef.current.delete(attemptQuestionId);
          syncPendingSaveState();
        }
      } catch (error) {
        const code = getErrorDetails(error)?.code;
        if (code === "DEADLINE_PASSED") {
          pendingSavesRef.current.delete(attemptQuestionId);
          syncPendingSaveState();
          handleSubmit();
          return;
        }
        if (code === "ATTEMPT_ALREADY_COMPLETED") {
          pendingSavesRef.current.delete(attemptQuestionId);
          syncPendingSaveState();
          setIsSubmitted(true);
          return;
        }
        const existing = pendingSavesRef.current.get(attemptQuestionId);
        if (!existing || sequence >= existing.sequence) {
          pendingSavesRef.current.set(attemptQuestionId, {
            attemptQuestionId,
            value,
            sequence,
          });
        }
        if (mountedRef.current) {
          setPendingSavesCount(pendingSavesRef.current.size);
          setSaveWarning(true);
        }
        logger.error("Error saving answer:", error?.message ?? error);
      }
    },
    [attemptId, handleSubmit, liveTestId, syncPendingSaveState],
  );

  const flushPendingSaves = useCallback(async () => {
    if (
      !attemptId ||
      isSubmitted ||
      flushingSavesRef.current ||
      pendingSavesRef.current.size === 0
    ) {
      return;
    }
    flushingSavesRef.current = true;
    try {
      const entries = Array.from(pendingSavesRef.current.values());
      await Promise.all(
        entries.map((entry) =>
          saveAnswerToServer(
            entry.attemptQuestionId,
            entry.value,
            entry.sequence,
          ),
        ),
      );
    } finally {
      flushingSavesRef.current = false;
    }
  }, [attemptId, isSubmitted, saveAnswerToServer]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void flushPendingSaves();
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [flushPendingSaves]);

  const handleAnswerChange = (value) => {
    const key = test?.questions[currentQuestion]?.attemptQuestionId;
    if (!attemptId || !key || value === undefined || submittingRef.current)
      return;
    const answer = hasAnswer(value) ? value : null;
    const sequence = Math.max(
      Date.now(),
      (answerVersionsRef.current[key] ?? 0) + 1,
    );
    const nextAnswers = { ...answersRef.current, [key]: answer };
    answerVersionsRef.current = {
      ...answerVersionsRef.current,
      [key]: sequence,
    };
    answersRef.current = nextAnswers;
    setAnswers(nextAnswers);
    saveAnswerToServer(key, answer, sequence);
  };

  const handleMarkForReview = () => {
    setMarkedForReview((previous) => {
      const next = new Set(previous);
      if (next.has(currentQuestion)) {
        next.delete(currentQuestion);
      } else {
        next.add(currentQuestion);
      }
      return next;
    });
  };

  const handleClearResponse = () => handleAnswerChange(null);

  const handleNext = () => {
    if (test && currentQuestion < test.questions.length - 1) {
      setCurrentQuestion(currentQuestion + 1);
    }
  };

  const handlePrev = () => {
    if (test && currentQuestion > 0) {
      setCurrentQuestion(currentQuestion - 1);
    }
  };

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading live test"
        className="test-interface overscroll-none overscroll-y-none touch-pan-y"
      >
        <span className="sr-only">Loading test...</span>

        {/* Top Bar Skeleton */}
        <div className="test-header">
          <div className="test-header-left min-w-0 flex-1 pr-1 space-y-1.5">
            <div
              aria-hidden="true"
              className="h-6 w-56 sm:w-80 max-w-full rounded skeleton-enhanced opacity-25 dark:opacity-80"
            />
            <div
              aria-hidden="true"
              className="h-3.5 w-32 rounded skeleton-enhanced opacity-20 dark:opacity-70"
            />
          </div>
          <div className="test-header-right">
            <div
              aria-hidden="true"
              className="h-10 w-32 rounded-md skeleton-enhanced opacity-25 dark:opacity-80"
            />
            <div
              aria-hidden="true"
              className="h-9 w-28 rounded-md skeleton-enhanced opacity-25 dark:opacity-80"
            />
          </div>
        </div>

        {/* Main Split Container */}
        <div className="test-container">
          {/* Timer/Palette Sidebar Skeleton */}
          <aside className="test-sidebar">
            <div className="test-sidebar-header">
              <div
                aria-hidden="true"
                className="h-4 w-20 rounded skeleton-enhanced opacity-25 dark:opacity-80"
              />
              <div
                aria-hidden="true"
                className="h-4 w-10 rounded skeleton-enhanced opacity-25 dark:opacity-80"
              />
            </div>
            <div className="test-questions-list">
              {Array.from({ length: 20 }).map((_, idx) => (
                <div
                  key={idx}
                  aria-hidden="true"
                  className="w-8 h-8 rounded-md skeleton-enhanced opacity-25 dark:opacity-80"
                />
              ))}
            </div>
            <div className="test-progress space-y-2">
              <div
                aria-hidden="true"
                className="h-1.5 w-full rounded skeleton-enhanced opacity-25 dark:opacity-80"
              />
              <div
                aria-hidden="true"
                className="h-3 w-28 rounded skeleton-enhanced opacity-20 dark:opacity-70"
              />
            </div>
          </aside>

          {/* Question Panel + Option Cards Skeleton */}
          <div className="test-main">
            <div className="test-question space-y-4">
              <div className="flex items-center gap-2 mb-3 pb-2.5 border-b border-slate-700/60">
                <div
                  aria-hidden="true"
                  className="h-6 w-14 rounded-full skeleton-enhanced opacity-25 dark:opacity-80"
                />
                <div
                  aria-hidden="true"
                  className="h-5 w-24 rounded skeleton-enhanced opacity-25 dark:opacity-80"
                />
                <div
                  aria-hidden="true"
                  className="h-5 w-20 rounded skeleton-enhanced opacity-25 dark:opacity-80"
                />
              </div>

              <div className="space-y-2.5 mb-6">
                <div
                  aria-hidden="true"
                  className="h-5 w-full rounded skeleton-enhanced opacity-25 dark:opacity-80"
                />
                <div
                  aria-hidden="true"
                  className="h-5 w-4/5 rounded skeleton-enhanced opacity-25 dark:opacity-80"
                />
              </div>

              <div className="test-options">
                {[1, 2, 3, 4].map((opt) => (
                  <div key={opt} className="test-option">
                    <div
                      aria-hidden="true"
                      className="w-6 h-6 rounded-full skeleton-enhanced opacity-25 dark:opacity-80 mr-3 shrink-0"
                    />
                    <div
                      aria-hidden="true"
                      className="h-4 flex-1 max-w-md rounded skeleton-enhanced opacity-25 dark:opacity-80"
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="test-navigation">
              <div
                aria-hidden="true"
                className="h-9 w-28 rounded-md skeleton-enhanced opacity-25 dark:opacity-80"
              />
              <div
                aria-hidden="true"
                className="h-4 w-32 rounded skeleton-enhanced opacity-20 dark:opacity-70"
              />
              <div
                aria-hidden="true"
                className="h-9 w-24 rounded-md skeleton-enhanced opacity-25 dark:opacity-80"
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    const canViewResults = [
      "ATTEMPT_ALREADY_COMPLETED",
      "ATTEMPT_DEADLINE_PASSED",
      "LIVE_TEST_EXPIRED",
    ].includes(loadError.code);
    return (
      <div className="test-error flex flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-lg font-semibold">{loadError.message}</p>
        <div className="flex items-center gap-3">
          {canViewResults && (
            <Link
              to={`/live-test-results/${liveTestId}`}
              className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-medium hover:bg-indigo-700"
            >
              View Results
            </Link>
          )}
          <Link
            to="/live-tests"
            className="px-4 py-2 rounded-lg border border-slate-600 text-slate-200 font-medium hover:bg-slate-800"
          >
            Back to Live Tests
          </Link>
        </div>
      </div>
    );
  }

  if (!test || !test.questions || test.questions.length === 0) {
    return <div className="test-error">Test not found</div>;
  }

  const question = test.questions[currentQuestion];
  const { positive, negative } = getRecordedMarking(question, test);
  const questionKind = normalizeLiveQuestionType(question);
  const currentAnswer = answers[question.attemptQuestionId];
  const progress = ((currentQuestion + 1) / test.questions.length) * 100;

  return (
    <div className="test-interface overscroll-none overscroll-y-none touch-pan-y">
      <Helmet>
        <title>{test?.title || "Live Test"} | Trstprep</title>
        <meta name="description" content="Taking live test on Trstprep." />
        <meta
          property="og:title"
          content={`${test?.title || "Live Test"} | Trstprep`}
        />
        <meta property="og:type" content="website" />
      </Helmet>
      <div className="test-header">
        <div className="test-header-left min-w-0 flex-1 pr-1">
          <h1
            title={test.title}
            className="line-clamp-2 leading-tight break-words font-extrabold"
          >
            {test.title}
          </h1>
          {liveRank && (
            <span className="test-live-rank shrink-0">
              Live Rank: <strong>#{liveRank.rank}</strong> (
              {liveRank.percentile}%)
            </span>
          )}
        </div>
        <div className="test-header-right">
          <ExamCountdown
            endTimeMs={endTimeMs}
            formatTime={formatTime}
            className="test-timer"
          >
            <span className="test-timer-icon" aria-hidden="true">
              ⏱
            </span>
            <span className="test-timer-label">Time Left</span>
          </ExamCountdown>
          <button
            className="test-btn-submit focus:outline-none focus:ring-2 focus:ring-emerald-500"
            onClick={requestSubmitConfirmation}
          >
            Submit Test
          </button>
        </div>
      </div>

      {!isSubmitted && (!isOnline || saveWarning || pendingSavesCount > 0) && (
        <div
          role="status"
          className="bg-amber-950/90 border-b border-amber-700 text-amber-100 px-4 py-2 flex items-center justify-between gap-3 text-sm"
        >
          <span>
            {!isOnline
              ? "You appear to be offline. Changes are kept locally until you reconnect."
              : `${pendingSavesCount} answer${pendingSavesCount === 1 ? "" : "s"} failed to sync. Keep this tab open and retry.`}
          </span>
          {pendingSavesCount > 0 && (
            <button
              type="button"
              onClick={() => void flushPendingSaves()}
              className="px-3 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs shrink-0"
            >
              Retry Sync
            </button>
          )}
        </div>
      )}

      {!isSubmitted && isExpired && autoSubmitFailed && (
        <div
          role="alert"
          className="bg-rose-950/90 border-b border-rose-700 text-rose-100 px-4 py-2.5 flex items-center justify-between gap-3 text-sm"
        >
          <span>
            Time expired, and submitting your attempt failed. Please retry.
          </span>
          <button
            type="button"
            onClick={() => {
              autoSubmitRetryCountRef.current = 0;
              void handleSubmit(true);
            }}
            className="px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs shrink-0"
          >
            Retry Submit
          </button>
        </div>
      )}

      <div className="test-container">
        <div className="test-sidebar">
          <div className="test-sidebar-header">
            <h3>Questions</h3>
            <span className="test-sidebar-count">
              {currentQuestion + 1}/{test.questions.length}
            </span>
          </div>
          <div className="test-questions-list">
            {test.questions.map((questionItem, index) => {
              const isMarked = markedForReview.has(index);
              const isAnswered = hasAnswer(
                answers[questionItem.attemptQuestionId],
              );
              const isVisited = visitedQuestions.has(index);
              const isActive = index === currentQuestion;

              let paletteClass = "test-question-btn";
              if (isActive) paletteClass += " active";
              if (isMarked) paletteClass += " marked-review";
              else if (isAnswered) paletteClass += " answered";
              else if (isVisited) paletteClass += " visited";
              else paletteClass += " not-visited";

              return (
                <button
                  key={questionItem.attemptQuestionId}
                  className={paletteClass}
                  onClick={() => setCurrentQuestion(index)}
                  title={`Question ${index + 1}${isMarked ? " (Marked for Review)" : isAnswered ? " (Answered)" : isVisited ? " (Visited)" : ""}`}
                >
                  <span className="test-question-number">{index + 1}</span>
                  {isMarked && <span className="test-question-flag">⚑</span>}
                  {isAnswered && !isMarked && (
                    <span className="test-question-mark">✓</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="test-progress">
            <div className="test-progress-bar">
              <div
                className="test-progress-fill"
                style={{ width: `${progress}%` }}
              ></div>
            </div>
            <p className="test-progress-text">
              {Object.values(answers).filter(hasAnswer).length} of{" "}
              {test.questions.length} answered
            </p>
          </div>

          {liveRank && (
            <div className="test-live-stats">
              <div className="test-live-stat">
                <span className="test-live-stat-label">Your Score</span>
                <span className="test-live-stat-value">{liveRank.score}</span>
              </div>
              <div className="test-live-stat">
                <span className="test-live-stat-label">Attempts</span>
                <span className="test-live-stat-value">
                  {liveRank.totalAttempts}
                </span>
              </div>
            </div>
          )}
        </div>

        <div className="test-main">
          <div className="test-question">
            {/* Question Info Header - Q.No, Negative Marking, Reading Time */}
            <div className="flex items-center gap-1.5 sm:gap-2 mb-3 pb-2.5 border-b border-slate-700/60 min-w-0 flex-wrap">
              <span className="bg-indigo-900/50 text-indigo-300 border border-indigo-700/60 px-2 py-0.5 rounded-full text-xs font-bold shrink-0">
                Q.{currentQuestion + 1}
              </span>

              {negative !== null && negative > 0 ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/40 border border-amber-800/80 text-amber-300 text-[10px] sm:text-[11px] font-bold shrink-0">
                  <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>-{negative.toFixed(2)} for wrong</span>
                </span>
              ) : positive !== null ? (
                <span className="text-slate-400 text-[11px] font-medium shrink-0">
                  +{positive.toFixed(1)} Marks
                </span>
              ) : null}
            </div>

            <PassagePanel
              key={question.passageId ?? "passage"}
              passage={question.passage}
              passageHi={question.passageHi ?? question.passage_hi}
              title={question.passageTitle}
              defaultOpen
            />

            <QuestionDirections
              directions={question.directions}
              directionsHi={question.directionsHi ?? question.directions_hi}
            />

            <h2 className="test-question-title">
              <MathRenderer
                text={sanitizeHtml(renderClozeBlanks(question.text || ""))}
              />
            </h2>

            {questionKind === "mcq" && (
              <div className="test-options">
                {question.options.map((option, index) => {
                  const optionText = getOptionLabel(option);
                  const optionId = question.optionIds?.[index];
                  const isSelected =
                    currentAnswer != null && currentAnswer === optionId;
                  return (
                    <label
                      key={option?.id ?? index}
                      className={`test-option ${isSelected ? "border-indigo-500 bg-indigo-950/30 ring-1 ring-indigo-500" : ""}`}
                    >
                      <input
                        type="radio"
                        name="answer"
                        value={optionId}
                        checked={isSelected}
                        onChange={() => handleAnswerChange(optionId)}
                        className="sr-only"
                      />
                      <span
                        className={`w-6 h-6 min-w-[24px] min-h-[24px] rounded-full border-2 flex-shrink-0 flex items-center justify-center aspect-square mr-3 text-xs font-bold transition-all ${
                          isSelected
                            ? "bg-indigo-600 border-indigo-600 text-white shadow-xs"
                            : "border-slate-600 bg-slate-800 text-slate-300"
                        }`}
                      >
                        {String.fromCharCode(65 + index)}
                      </span>
                      <span className="test-option-label">
                        <MathRenderer text={sanitizeHtml(optionText)} />
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {questionKind === "msq" && (
              <div className="test-options">
                {question.options.map((option, index) => {
                  const optionId = question.optionIds?.[index];
                  const currentSelections = Array.isArray(currentAnswer)
                    ? currentAnswer
                    : [];
                  const isSelected = currentSelections.includes(optionId);
                  return (
                    <label
                      key={index}
                      className={`test-option ${isSelected ? "border-indigo-500 bg-indigo-950/30 ring-1 ring-indigo-500" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => {
                          const updated = isSelected
                            ? currentSelections.filter((id) => id !== optionId)
                            : [...currentSelections, optionId];
                          handleAnswerChange(updated);
                        }}
                        className="sr-only"
                      />
                      <span
                        className={`w-6 h-6 min-w-[24px] min-h-[24px] rounded-lg border-2 flex-shrink-0 flex items-center justify-center aspect-square mr-3 text-xs font-bold transition-all ${
                          isSelected
                            ? "bg-indigo-600 border-indigo-600 text-white shadow-xs"
                            : "border-slate-600 bg-slate-800 text-slate-300"
                        }`}
                      >
                        {String.fromCharCode(65 + index)}
                      </span>
                      <span className="test-option-label">
                        <MathRenderer
                          text={sanitizeHtml(getOptionLabel(option))}
                        />
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {questionKind === "numeric" && (
              <input
                aria-label="Numeric answer input"
                type="number"
                className="test-input-numeric"
                placeholder="Enter your answer"
                value={currentAnswer ?? ""}
                onChange={(event) => handleAnswerChange(event.target.value)}
              />
            )}

            {questionKind === "descriptive" && (
              <textarea
                aria-label="Text answer input"
                className="test-input-numeric"
                maxLength={4000}
                placeholder="Enter your answer"
                value={currentAnswer ?? ""}
                onChange={(event) => handleAnswerChange(event.target.value)}
              />
            )}

            {questionKind === "true-false" && (
              <div
                className="test-options"
                style={{ display: "flex", gap: "1rem" }}
              >
                {[true, false].map((val) => (
                  <button
                    key={String(val)}
                    onClick={() => handleAnswerChange(val)}
                    className="test-option"
                    style={{
                      flex: 1,
                      padding: "1rem",
                      border: `2px solid ${currentAnswer === val ? "#4f46e5" : "#e2e8f0"}`,
                      borderRadius: "0.5rem",
                      backgroundColor:
                        currentAnswer === val ? "#eef2ff" : "white",
                      cursor: "pointer",
                      fontWeight: "bold",
                    }}
                  >
                    {val ? "True" : "False"}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="test-navigation">
            <button
              className="test-nav-btn"
              onClick={handlePrev}
              disabled={currentQuestion === 0}
            >
              ← Previous
            </button>

            <div className="test-nav-center">
              <button
                className={`test-nav-btn test-mark-review-btn ${markedForReview.has(currentQuestion) ? "active-mark" : ""}`}
                onClick={handleMarkForReview}
              >
                {markedForReview.has(currentQuestion)
                  ? "⚑ Unmark Review"
                  : "⚑ Mark for Review"}
              </button>
              <button
                className="test-nav-btn test-clear-btn"
                onClick={handleClearResponse}
              >
                Clear Response
              </button>
            </div>

            <div className="test-nav-info">
              Question {currentQuestion + 1} of {test.questions.length}
            </div>

            <button
              className="test-nav-btn"
              onClick={handleNext}
              disabled={currentQuestion === test.questions.length - 1}
            >
              Next →
            </button>
          </div>
        </div>
      </div>
      {ConfirmDialog}
    </div>
  );
};

export default LiveTestInterface;
