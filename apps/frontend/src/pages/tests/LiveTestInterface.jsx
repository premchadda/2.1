import { useState, useEffect, useCallback, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { Helmet } from "react-helmet-async";
import { useParams, useNavigate, Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import { api } from "../../shared/lib/dataService";
import { sanitizeHtml } from "../../shared/lib/htmlSanitizer";
import Telemetry from "../../shared/lib/telemetry";
import { useAuth } from "../../shared/providers/AuthContext";
import { clearDashboardCache } from "../../shared/lib/dashboardCache";
import { useConfirm } from "../../shared/components/common/ConfirmModal";
import MathRenderer from "../../shared/components/MathRenderer";
import PassagePanel from "../../shared/components/PassagePanel";
import QuestionDirections from "../../shared/components/QuestionDirections";
import { renderClozeBlanks } from "@trstprep/shared-config";
import { formatTime } from "../../shared/lib/format.js";
import { getErrorStatus, getErrorDetails } from "../../shared/lib/apiClient.js";
import {
  getEstimatedReadingSeconds,
  formatReadingTime,
} from "@trstprep/shared-config";
import { AlertTriangle, BookOpen } from "lucide-react";
import "./TestInterface.css";

const DEFAULT_MARKS_PER_QUESTION = 2;
const DEFAULT_NEGATIVE_MARKS = 0.5;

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
    return "true-false";
  }
  if (["descriptive", "subjective"].includes(raw)) return "descriptive";
  return "mcq";
};

const LiveTestInterface = () => {
  const { liveTestId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { socket, on, emit } = useAuth();
  const tabSwitchCountRef = useRef(0);
  const redirectTimerRef = useRef(null);
  const _lastActivityRef = useRef(Date.now());
  // Absolute countdown deadline (ms epoch). See the timer effect below.
  const endTimeRef = useRef(0);

  const [test, setTest] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [answers, setAnswers] = useState({});
  const [timeLeft, setTimeLeft] = useState(0);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [liveRank, setLiveRank] = useState(null);
  const [markedForReview, setMarkedForReview] = useState(new Set());
  const [visitedQuestions, setVisitedQuestions] = useState(new Set());
  const [attemptId, setAttemptId] = useState(null);
  const submittingRef = useRef(false);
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

  const handleSubmit = useCallback(async () => {
    if (!test || isSubmitted) return;

    // Prevent double-submit
    if (submittingRef.current || window._liveTestSubmitting) return;
    submittingRef.current = true;
    window._liveTestSubmitting = true;

    try {
      const response = await api.post(`/api/live-tests/${liveTestId}/attempt`, {
        answers,
        timeSpent: (test.duration || 0) * 60 - timeLeft,
      });

      setIsSubmitted(true);
      submittingRef.current = false;
      window._liveTestSubmitting = false;

      // Clear client-side dashboard cache & invalidate queries so dashboard and tests refresh immediately
      clearDashboardCache();
      queryClient.invalidateQueries({ queryKey: ["live-tests"] });
      queryClient.invalidateQueries({ queryKey: ["user-attempts-live"] });
      queryClient.invalidateQueries({ queryKey: ["user-attempts"] });
      queryClient.invalidateQueries({ queryKey: ["user-analytics"] });
      queryClient.invalidateQueries({ queryKey: ["recent-activity"] });
      queryClient.invalidateQueries({ queryKey: ["attempted-tests"] });
      queryClient.invalidateQueries({
        queryKey: ["live-test-leaderboard", liveTestId],
      });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });

      navigate(`/live-test-results/${liveTestId}`, {
        state: { result: response.data?.data },
      });
    } catch (error) {
      logger.error("Error submitting test:", error?.message ?? error);
      toast.error("Error submitting test");
      submittingRef.current = false;
      window._liveTestSubmitting = false;
    }
  }, [test, isSubmitted, answers, liveTestId, navigate, queryClient, timeLeft]);

  useEffect(() => {
    return () => {
      submittingRef.current = false;
      window._liveTestSubmitting = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(null);
    const fetchTest = async () => {
      try {
        const [testResponse, startResponse] = await Promise.all([
          api.get(`/api/live-tests/${liveTestId}`, {
            signal: controller.signal,
          }),
          api.post(
            `/api/live-tests/${liveTestId}/start`,
            {},
            { signal: controller.signal },
          ),
        ]);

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

          if (startData.answers && typeof startData.answers === "object") {
            const restoredAnswers = {};
            const restoredVisited = new Set([0]);
            if (Array.isArray(startData.answers)) {
              startData.answers.forEach((entry) => {
                const idx =
                  entry?.questionIndex !== undefined
                    ? Number(entry.questionIndex)
                    : resolvedQuestions.findIndex(
                        (q) => String(q.id) === String(entry?.questionId),
                      );
                if (
                  Number.isInteger(idx) &&
                  idx >= 0 &&
                  idx < resolvedQuestions.length
                ) {
                  const val = entry.selectedOption ?? entry.answer;
                  if (val !== undefined && val !== null) {
                    restoredAnswers[idx] = val;
                    restoredVisited.add(idx);
                  }
                }
              });
            } else {
              Object.entries(startData.answers).forEach(([key, val]) => {
                if (val === undefined || val === null) return;
                const idxById = resolvedQuestions.findIndex(
                  (q) => String(q.id) === String(key),
                );
                const numericKey = /^\d+$/.test(key) ? Number(key) : -1;
                const targetIdx =
                  idxById >= 0
                    ? idxById
                    : numericKey >= 0 && numericKey < resolvedQuestions.length
                      ? numericKey
                      : -1;
                if (targetIdx >= 0) {
                  restoredAnswers[targetIdx] = val;
                  restoredVisited.add(targetIdx);
                }
              });
            }
            if (Object.keys(restoredAnswers).length > 0) {
              setAnswers(restoredAnswers);
              setVisitedQuestions(restoredVisited);
            }
          }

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
          // the countdown effect derives timeLeft from this instead of
          // decrementing, so tab throttling cannot slow it.
          endTimeRef.current = Number.isFinite(parsedDeadlineMs)
            ? parsedDeadlineMs - clockOffsetMs
            : Date.now() + durationSeconds * 1000;
          setTimeLeft(
            Math.max(0, Math.ceil((endTimeRef.current - Date.now()) / 1000)),
          );
        }
        if (startData?.attemptId) {
          setAttemptId(startData.attemptId);
        }
      } catch (error) {
        if (api.isCancel(error)) return;
        const status = getErrorStatus(error);
        const details = getErrorDetails(error);
        const msg =
          details?.message || error?.message || "Failed to load live test";
        const code = details?.code || null;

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
        setLoading(false);
      }
    };

    fetchTest();
    return () => controller.abort();
  }, [liveTestId, navigate]);

  useEffect(() => {
    if (!test || isSubmitted) return;

    // Absolute-deadline countdown. Browsers clamp setInterval in background tabs
    // (often to once per minute), so decrementing a counter made the clock run
    // ~60x slow and auto-submit never fired at the real deadline. Deriving
    // timeLeft from a fixed deadline keeps it accurate regardless of throttling.
    const syncRemaining = () => {
      if (!endTimeRef.current) return;
      const remaining = Math.max(
        0,
        Math.ceil((endTimeRef.current - Date.now()) / 1000),
      );
      setTimeLeft(remaining);
    };

    syncRemaining();
    const timer = setInterval(syncRemaining, 1000);
    const handleVisibility = () => {
      if (!document.hidden) {
        syncRemaining();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [test, isSubmitted]);

  useEffect(() => {
    if (
      timeLeft <= 0 &&
      endTimeRef.current > 0 &&
      test &&
      !isSubmitted &&
      !loadError
    ) {
      handleSubmit();
    }
  }, [timeLeft, test, isSubmitted, loadError, handleSubmit]);

  useEffect(() => {
    if (!test || isSubmitted) return;

    fetchLiveRank();

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        fetchLiveRank();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    // If socket is active, leaderboard:updated pushes live updates;
    // polling serves only as a slow fallback (30s).
    // If socket is inactive, poll at 10s only when document is visible.
    const pollIntervalMs = socket ? 30000 : 10000;
    const rankInterval = setInterval(() => {
      if (!document.hidden) {
        fetchLiveRank();
      }
    }, pollIntervalMs);

    return () => {
      clearInterval(rankInterval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [test, isSubmitted, fetchLiveRank, socket]);

  useEffect(() => {
    if (!socket || !test || isSubmitted) return;

    emit("live-tests:join", { testId: liveTestId });

    const cleanup = on("leaderboard:updated", (payload) => {
      if (String(payload?.testId) === String(liveTestId)) {
        fetchLiveRank();
      }
    });

    return () => {
      cleanup();
      emit("live-tests:leave", { testId: liveTestId });
    };
  }, [socket, test, isSubmitted, liveTestId, emit, on, fetchLiveRank]);

  // Refs to share active state values dynamically with the Telemetry singleton without triggering re-renders
  const currentQuestionRef = useRef(currentQuestion);
  const timeLeftRef = useRef(timeLeft);
  const testRef = useRef(test);

  useEffect(() => {
    currentQuestionRef.current = currentQuestion;
  }, [currentQuestion]);

  useEffect(() => {
    timeLeftRef.current = timeLeft;
  }, [timeLeft]);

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
      getTimeLeft: () => timeLeftRef.current,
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
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")
        return;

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
        const ok = await confirm({
          title: "Submit Test?",
          message:
            "Are you sure you want to submit the test? You cannot change your answers afterwards.",
          confirmLabel: "Submit",
          danger: true,
        });
        if (ok) {
          handleSubmit();
        }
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
            handleAnswerChange(getOptionLabel(opts[optionIndex]));
          }
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [loading, isSubmitted, test, currentQuestion, handleSubmit, confirm]);

  const saveAnswerToServer = async (questionIndex, value) => {
    try {
      await api.post(`/api/live-tests/${liveTestId}/save-answer`, {
        questionIndex,
        answer: value,
      });
    } catch (error) {
      const code = getErrorDetails(error)?.code;
      if (code === "DEADLINE_PASSED") {
        handleSubmit();
        return;
      }
      if (code === "ATTEMPT_ALREADY_COMPLETED") {
        setIsSubmitted(true);
        return;
      }
      logger.error("Error saving answer:", error?.message ?? error);
    }
  };

  const handleAnswerChange = (value) => {
    setAnswers((previousAnswers) => ({
      ...previousAnswers,
      [currentQuestion]: value,
    }));

    saveAnswerToServer(currentQuestion, value);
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

  const handleClearResponse = () => {
    setAnswers((previousAnswers) => {
      const next = { ...previousAnswers };
      delete next[currentQuestion];
      return next;
    });
    saveAnswerToServer(currentQuestion, null);
  };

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
  const questionKind = normalizeLiveQuestionType(question);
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
          <div className={`test-timer ${timeLeft < 300 ? "warning" : ""}`}>
            <div className="test-timer-icon">⏱</div>
            <div>
              <div className="test-timer-label">Time Left</div>
              <div className="test-timer-value">{formatTime(timeLeft)}</div>
            </div>
          </div>
          <button
            className="test-btn-submit focus:outline-none focus:ring-2 focus:ring-emerald-500"
            onClick={handleSubmit}
          >
            Submit Test
          </button>
        </div>
      </div>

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
              const isAnswered = !!answers[index];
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
                  key={questionItem.id}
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
              {Object.keys(answers).length} of {test.questions.length} answered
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

              {Number(
                question?.negative_marks ??
                  question?.negativeMarks ??
                  test?.negativeMarking ??
                  test?.negativeMarks ??
                  DEFAULT_NEGATIVE_MARKS,
              ) > 0 ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/40 border border-amber-800/80 text-amber-300 text-[10px] sm:text-[11px] font-bold shrink-0">
                  <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>
                    -
                    {Number(
                      question?.negative_marks ??
                        question?.negativeMarks ??
                        test?.negativeMarking ??
                        test?.negativeMarks ??
                        DEFAULT_NEGATIVE_MARKS,
                    ).toFixed(2)}{" "}
                    for wrong
                  </span>
                </span>
              ) : (
                <span className="text-slate-400 text-[11px] font-medium shrink-0">
                  +
                  {(
                    test?.marksPerQuestion || DEFAULT_MARKS_PER_QUESTION
                  ).toFixed(1)}{" "}
                  Marks
                </span>
              )}

              {question && (
                <span
                  className="flex items-center gap-1 text-slate-300 text-[10px] sm:text-[11px] font-medium bg-slate-800/80 border border-slate-700 px-1.5 py-0.5 rounded shrink-0"
                  title="Estimated reading time"
                >
                  <BookOpen className="w-3 h-3 text-slate-400 shrink-0" />
                  <span>
                    ~{formatReadingTime(getEstimatedReadingSeconds(question))}
                  </span>
                </span>
              )}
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
                  const isSelected = answers[currentQuestion] === optionText;
                  return (
                    <label
                      key={option?.id ?? index}
                      className={`test-option ${isSelected ? "border-indigo-500 bg-indigo-950/30 ring-1 ring-indigo-500" : ""}`}
                    >
                      <input
                        type="radio"
                        name="answer"
                        value={optionText}
                        checked={isSelected}
                        onChange={(event) =>
                          handleAnswerChange(event.target.value)
                        }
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
                  const currentSelections = Array.isArray(
                    answers[currentQuestion],
                  )
                    ? answers[currentQuestion]
                    : [];
                  const isSelected = currentSelections.includes(index);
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
                            ? currentSelections.filter((i) => i !== index)
                            : [...currentSelections, index];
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
                value={answers[currentQuestion] || ""}
                onChange={(event) =>
                  handleAnswerChange(parseFloat(event.target.value) || "")
                }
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
                      border: `2px solid ${answers[currentQuestion] === val ? "#4f46e5" : "#e2e8f0"}`,
                      borderRadius: "0.5rem",
                      backgroundColor:
                        answers[currentQuestion] === val ? "#eef2ff" : "white",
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
