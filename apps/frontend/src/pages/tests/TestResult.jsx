import { useParams, Link, useLocation, useNavigate } from "react-router-dom";
import { logger } from "@trstprep/shared-config";
import { Suspense, useEffect, useMemo, useState, useRef } from "react";
import axios from "axios";
import { Helmet } from "react-helmet-async";
import { toast } from "react-hot-toast";
import { apiClient } from "../../shared/lib/dataService";
import sanitizeHtml from "../../shared/lib/sanitizeHtml";
import { getLocalizedField } from "../../shared/lib/language";
import { formatDuration } from "../../shared/lib/format.js";
import MathRenderer from "../../shared/components/MathRenderer";
import {
  Trophy,
  Target,
  CheckCircle,
  XCircle,
  ArrowRight,
  ArrowLeft,
  Flag,
  Lightbulb,
  PieChart,
  X,
  RotateCcw,
  BookOpen,
  Timer,
  Clock,
  TrendingUp,
  Award,
  Layers,
  Menu,
  Globe,
  Sparkles,
} from "lucide-react";
import { lazyWithRetry as lazy } from "../../shared/utils/lazyWithRetry";
import { ReattemptOptions } from "../../shared/components/ReattemptOptions";
import { mapQuestionToFrontend } from "../../shared/types/index.js";
import { normalizeTestQuestions } from "../../shared/utils/testClassification";
import CutoffBenchmarkCard from "./components/CutoffBenchmarkCard";
import SectionWiseScorecard from "./components/SectionWiseScorecard";
import TestSolutionsList from "./components/TestSolutionsList";
import TestLeaderboardTab from "./components/TestLeaderboardTab";

// react-confetti is only rendered for the 6-second celebration burst when the
// score is >=90%. It was previously an eager import, so every result page paid
// for a dependency it almost never renders. Lazy-loaded; the <Suspense> fallback
// below is `null` so the confetti can never block the result page.
const Confetti = lazy(() => import("react-confetti"));

// ---------------------------------------------------------------------------
// Pure derivation helpers — module scope.
//
// These were previously defined *inside* the component, below its two early
// returns (`if (loading)` / `if (error || !result)`). That made them impossible
// to reference from a useMemo that had to be declared above those early returns
// (rules-of-hooks). All of them are pure functions of their arguments and of the
// `result` object, so hoisting them changes no behaviour — only identity.
// ---------------------------------------------------------------------------

const normalizeResultOption = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const normalized = String(value).trim();
  if (/^[A-Za-z]$/.test(normalized)) {
    return normalized.toUpperCase().charCodeAt(0) - 65;
  }
  return /^-?\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : null;
};

const answersMatch = (userAns, correctAns) => {
  if (Array.isArray(userAns) || Array.isArray(correctAns)) {
    const selected = (Array.isArray(userAns) ? userAns : [userAns])
      .map(normalizeResultOption)
      .filter((value) => value !== null)
      .sort((a, b) => a - b);
    const correct = (Array.isArray(correctAns) ? correctAns : [correctAns])
      .map(normalizeResultOption)
      .filter((value) => value !== null)
      .sort((a, b) => a - b);
    return (
      selected.length === correct.length &&
      selected.every((value, index) => value === correct[index])
    );
  }
  const selected = normalizeResultOption(userAns);
  const correct = normalizeResultOption(correctAns);
  return selected !== null && correct !== null && selected === correct;
};

const isSkippedQuestion = (q) => {
  const ans = q.userAnswer ?? q.selectedOption ?? q.user_answer ?? q.userChoice;
  return (
    ans === undefined ||
    ans === null ||
    ans === "" ||
    (Array.isArray(ans) && ans.length === 0) ||
    ans === -1 ||
    ans === "-1"
  );
};

const isCorrectQuestion = (q) => {
  if (isSkippedQuestion(q)) return false;
  const userAns =
    q.userAnswer ?? q.selectedOption ?? q.user_answer ?? q.userChoice;
  const correctAns =
    q.correctOption ??
    q.correct_option ??
    q.correct_option_id ??
    q.correctOptionId ??
    q.correctAnswer ??
    q.correct_answer ??
    q.correct ??
    q.answer;
  return (
    correctAns !== undefined &&
    correctAns !== null &&
    answersMatch(userAns, correctAns)
  );
};

const isWrongQuestion = (q) => {
  if (isSkippedQuestion(q)) return false;
  return !isCorrectQuestion(q);
};

const buildSubjectBreakdown = (result) => {
  if (!result?.questions) return {};
  const breakdown = {};

  const defaultMarks = Number(
    result.positiveMarks ??
      result.positive_marks ??
      result.marksPerQuestion ??
      result.marks_per_question ??
      2,
  );
  const defaultNeg = Number(
    result.negativeMarks ??
      result.negative_marks ??
      (defaultMarks > 0
        ? defaultMarks === 2
          ? 0.5
          : defaultMarks === 1
            ? 0.33
            : Number((defaultMarks * 0.25).toFixed(2))
        : 0.5),
  );

  result.questions.forEach((q) => {
    const section = q.section || q.subject || "General";

    const qMarks = Number(
      q.marks && !isNaN(q.marks) && Number(q.marks) > 0
        ? q.marks
        : defaultMarks,
    );
    const qNeg = Number(
      q.negativeMarks !== undefined &&
        q.negativeMarks !== null &&
        !isNaN(q.negativeMarks) &&
        Number(q.negativeMarks) >= 0
        ? q.negativeMarks
        : defaultNeg !== undefined &&
            defaultNeg !== null &&
            !isNaN(defaultNeg) &&
            Number(defaultNeg) >= 0
          ? defaultNeg
          : qMarks === 2
            ? 0.5
            : qMarks === 1
              ? 0.33
              : Number((qMarks * 0.25).toFixed(2)),
    );

    if (!breakdown[section]) {
      breakdown[section] = {
        correct: 0,
        wrong: 0,
        unattempted: 0,
        total: 0,
        timeSpent: 0,
        score: 0,
        maxScore: 0,
        positiveMarks: qMarks,
        negativeMarks: qNeg,
      };
    }
    breakdown[section].total++;
    breakdown[section].maxScore += qMarks;

    const qTime = Number(q.timeTaken || q.timeSpent || 0);
    breakdown[section].timeSpent += qTime;

    if (isSkippedQuestion(q)) {
      breakdown[section].unattempted++;
    } else if (isCorrectQuestion(q)) {
      breakdown[section].correct++;
      breakdown[section].score += qMarks;
    } else {
      breakdown[section].wrong++;
      breakdown[section].score -= qNeg;
    }
  });

  // If per-question times sum to 0, check sectionTimers/sectionTimings or overall timeSpent
  const sectionTimers = result.sectionTimers || result.sectionTimings || {};
  Object.keys(breakdown).forEach((sec) => {
    if (breakdown[sec].timeSpent === 0 && sectionTimers[sec]) {
      breakdown[sec].timeSpent = Number(sectionTimers[sec]);
    }
  });

  const totalCalculatedTime = Object.values(breakdown).reduce(
    (s, b) => s + b.timeSpent,
    0,
  );
  const overallTotalTime = Number(result.timeSpent || result.timeTaken || 0);
  if (
    totalCalculatedTime === 0 &&
    overallTotalTime > 0 &&
    result.questions.length > 0
  ) {
    Object.keys(breakdown).forEach((sec) => {
      const ratio = breakdown[sec].total / result.questions.length;
      breakdown[sec].timeSpent = Math.round(overallTotalTime * ratio);
    });
  }

  return breakdown;
};

/** Buckets questions into all/attempted/correct/wrong/skipped/marked counts. */
const countStatuses = (list) => ({
  all: list.length,
  attempted: list.filter((q) => !isSkippedQuestion(q)).length,
  correct: list.filter((q) => isCorrectQuestion(q)).length,
  wrong: list.filter((q) => isWrongQuestion(q)).length,
  skipped: list.filter((q) => isSkippedQuestion(q)).length,
  marked: list.filter((q) => q.isMarked || q.is_marked).length,
});

function TestResult() {
  const routeParams = useParams();
  const testId = routeParams.testId;
  const seriesId = routeParams.seriesSlug || routeParams.seriesId;
  const seriesBackLink =
    seriesId && seriesId !== "pyp" ? `/test-series/${seriesId}` : "/pyps";
  const location = useLocation();
  const navigate = useNavigate();
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [mobileTab, setMobileTab] = useState("analysis"); // "analysis" | "solution" | "leaderboard"
  const [solutionFilter, setSolutionFilter] = useState("all");
  const [solutionSectionFilter, setSolutionSectionFilter] = useState("all");
  const [expandedSolutions, setExpandedSolutions] = useState({});
  const [isProUser, setIsProUser] = useState(false);
  const [reportedQuestions, setReportedQuestions] = useState(new Set());
  const [language, setLanguage] = useState(() => {
    const saved = localStorage.getItem("trstprep_language");
    const lang = saved === "hi" ? "hi" : "en";
    document.documentElement.lang = lang;
    return lang;
  });

  const attemptIdFromState = location.state?.attemptId;
  const [showConfetti, setShowConfetti] = useState(false);
  const [winSize, setWinSize] = useState({
    w: window.innerWidth,
    h: window.innerHeight,
  });
  const [activeSection, setActiveSection] = useState("score");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [showMobileActions, setShowMobileActions] = useState(false);
  const [showReattemptModal, setShowReattemptModal] = useState(false);
  const mainScrollRef = useRef(null);
  const sectionRefs = useRef({});
  const confettiShownRef = useRef(new Set());
  const confettiTimerRef = useRef(null);

  const handleMobileTabChange = (tab) => {
    setMobileTab(tab);
    if (tab === "solution") {
      setActiveSection("solutions");
    } else if (tab === "leaderboard") {
      setActiveSection("leaderboard");
    } else {
      setActiveSection("score");
    }
    if (mainScrollRef.current) {
      mainScrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const selectSection = (id) => {
    setActiveSection(id);
    setSidebarOpen(false);
    if (id === "solutions") {
      setMobileTab("solution");
    } else if (id === "leaderboard") {
      setMobileTab("leaderboard");
    } else {
      setMobileTab("analysis");
    }
    setTimeout(() => {
      const el = sectionRefs.current[id];
      const container = mainScrollRef.current;
      if (el && container) {
        const containerRect = container.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const targetScrollTop =
          container.scrollTop + (elRect.top - containerRect.top) - 16;
        container.scrollTo({
          top: Math.max(0, targetScrollTop),
          behavior: "smooth",
        });
      } else if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }, 50);
  };

  // Only trust an attempt number the server actually supplied. The old
  // fallback (`attemptIdFromState ? 2 : 1`) guessed attempt 1 whenever the
  // payload carried neither attemptNumber nor attemptCount, so a user on
  // their 4th attempt was handed `?attempt=2` and could overwrite a real
  // attempt record. When the server omits it we omit the param too and let
  // the backend assign the next number.
  const nextAttemptNumber =
    result?.attemptNumber || result?.attemptCount
      ? (result.attemptNumber || result.attemptCount) + 1
      : null;
  const attemptLabel = nextAttemptNumber
    ? `Attempt #${nextAttemptNumber}`
    : "a new attempt";

  const handleRealReattempt = () => {
    setShowReattemptModal(true);
  };

  const confirmReattempt = () => {
    setShowReattemptModal(false);
    const seriesSlug = result?.seriesSlug || seriesId || "pyp";
    const targetTestId = result?.testId || result?.id || testId;
    navigate(
      `/${seriesSlug}/tests/${targetTestId}${
        nextAttemptNumber ? `?attempt=${nextAttemptNumber}` : ""
      }`,
      {
        state: {
          isReattempt: true,
          ...(nextAttemptNumber ? { attemptNumber: nextAttemptNumber } : {}),
        },
      },
    );
  };

  useEffect(() => {
    const handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      // Equality guard: winSize only feeds the confetti canvas, but it is
      // component state, so an unguarded setState re-rendered this whole page
      // (~25 array passes each time) up to 60x/second while a window was dragged.
      // Returning `prev` keeps React's bail-out and skips the re-render entirely.
      setWinSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  useEffect(() => {
    if (result) {
      const maxScore =
        result.maxScore ||
        result.totalMarks ||
        (result.totalQuestions || 0) *
          (result.marksPerQuestion || result.positiveMarks || 2);
      const pct =
        result.totalQuestions > 0 ? (result.score / maxScore) * 100 : 0;
      const attemptKey =
        attemptIdFromState ||
        `${testId}-${result.score}-${result.totalQuestions}`;
      if (pct >= 90 && !confettiShownRef.current.has(attemptKey)) {
        confettiShownRef.current.add(attemptKey);
        setShowConfetti(true);
      }
    }
    // NOTE: no cleanup here on purpose. This effect only *decides* whether the
    // overlay is shown; its lifetime is the auto-hide timer's, which is owned by
    // the effect below. A cleanup here used to clear the one and only timer
    // while leaving showConfetti===true, so any dependency change inside the 6s
    // window (result refetch, attemptIdFromState undefined -> id) pinned the
    // confetti canvas on the page forever — confettiShownRef then blocked any
    // re-arm.
  }, [result?.score, result?.totalQuestions, attemptIdFromState, testId]);

  // Auto-hide is bound to showConfetti alone, so it is unaffected by any of the
  // identity dependencies above and always runs its full 6s.
  useEffect(() => {
    if (!showConfetti) return undefined;
    confettiTimerRef.current = setTimeout(() => setShowConfetti(false), 6000);
    return () => {
      if (confettiTimerRef.current) {
        clearTimeout(confettiTimerRef.current);
        confettiTimerRef.current = null;
      }
    };
  }, [showConfetti]);

  // Canonical option normalization + comparison now live at module scope
  // (normalizeResultOption / answersMatch / isSkippedQuestion / isCorrectQuestion
  // / isWrongQuestion / buildSubjectBreakdown). They were previously rebound on
  // every render purely so that fetchResult's async continuation could close over
  // them — module scope satisfies that requirement trivially and additionally
  // lets them be used from the useMemo derivations below, which must be declared
  // above the loading/error early returns.
  useEffect(() => {
    const controller = new AbortController();
    const fetchResult = async () => {
      try {
        setLoading(true);
        setError(null);

        const endpoint = attemptIdFromState
          ? `/api/tests/${testId}/result/${attemptIdFromState}`
          : `/api/tests/${testId}/result`;

        const response = await apiClient.get(endpoint, {
          signal: controller.signal,
        });
        const resultData = response.data?.data;

        if (resultData) {
          const answersMap = new Map();
          if (Array.isArray(resultData.answers)) {
            resultData.answers.forEach((ans) => {
              if (ans?.questionId !== undefined && ans?.questionId !== null) {
                answersMap.set(String(ans.questionId), ans);
              }
            });
          }

          if (Array.isArray(resultData.questions)) {
            const mappedQuestions = resultData.questions.map((q, index) => {
              const mapped = mapQuestionToFrontend(q);
              const qid = String(q.id || q._id || mapped.id || mapped._id);
              const ansFromList = answersMap.get(qid) || null;

              const rawTime =
                q.timeTaken ??
                q.timeSpent ??
                q.time_taken ??
                q.time_spent ??
                ansFromList?.timeSpent ??
                ansFromList?.timeTaken ??
                ansFromList?.time_spent ??
                ansFromList?.time ??
                0;
              const rawUserAns =
                q.userAnswer ??
                q.selectedOption ??
                q.user_answer ??
                q.userChoice ??
                ansFromList?.selectedOption ??
                ansFromList?.userAnswer;

              const rawMarks = Number(
                q.marks && !isNaN(q.marks) && Number(q.marks) > 0
                  ? q.marks
                  : mapped.marks &&
                      !isNaN(mapped.marks) &&
                      Number(mapped.marks) > 0
                    ? mapped.marks
                    : (resultData.marksPerQuestion ??
                      resultData.positiveMarks ??
                      2),
              );

              const rawNegativeMarks = Number(
                q.negativeMarks !== undefined &&
                  q.negativeMarks !== null &&
                  !isNaN(q.negativeMarks) &&
                  Number(q.negativeMarks) >= 0
                  ? q.negativeMarks
                  : resultData.negativeMarks !== undefined &&
                      resultData.negativeMarks !== null &&
                      !isNaN(resultData.negativeMarks) &&
                      Number(resultData.negativeMarks) >= 0
                    ? resultData.negativeMarks
                    : rawMarks > 0
                      ? rawMarks === 2
                        ? 0.5
                        : rawMarks === 1
                          ? 0.33
                          : Number((rawMarks * 0.25).toFixed(2))
                      : 0.5,
              );

              return {
                ...mapped,
                originalIndex: index + 1,
                userAnswer: rawUserAns,
                isMarked: q.isMarked ?? q.is_marked ?? false,
                correctAnswer:
                  q.correctAnswer !== undefined
                    ? q.correctAnswer
                    : q.correct !== undefined
                      ? q.correct
                      : q.correct_option,
                timeTaken: Number(rawTime || 0),
                timeSpent: Number(rawTime || 0),
                marks: rawMarks,
                negativeMarks: rawNegativeMarks,
              };
            });

            const normalizedQuestions = normalizeTestQuestions(
              mappedQuestions,
              resultData,
              { preserveOrder: resultData.questionsPinned === true },
            );
            resultData.questions = normalizedQuestions.map((q, idx) => ({
              ...q,
              originalIndex: idx + 1,
            }));

            // Recompute the score from evaluated questions when the backend
            // score is missing OR clamped to 0. A backend 0 is treated the
            // same as missing ONLY when answers exist to recompute from
            // (hasEvaluatedQuestions); otherwise a genuine 0 is trusted.
            let computedScore = 0;
            let hasEvaluatedQuestions = false;
            resultData.questions.forEach((q) => {
              const uAns = q.userAnswer;
              if (
                uAns !== undefined &&
                uAns !== null &&
                uAns !== "" &&
                uAns !== -1 &&
                !(Array.isArray(uAns) && uAns.length === 0)
              ) {
                hasEvaluatedQuestions = true;
                const correctAns =
                  q.correctOption ??
                  q.correct_option ??
                  q.correct_option_id ??
                  q.correctOptionId ??
                  q.correctAnswer ??
                  q.correct_answer ??
                  q.correct ??
                  q.answer;
                const isCorr = answersMatch(uAns, correctAns);
                if (isCorr) {
                  computedScore += Number(q.marks || 2);
                } else {
                  computedScore -= Number(
                    q.negativeMarks !== undefined ? q.negativeMarks : 0.5,
                  );
                }
              }
            });
            if (
              hasEvaluatedQuestions &&
              (resultData.score === undefined ||
                resultData.score === null ||
                Number.isNaN(Number(resultData.score)) ||
                Number(resultData.score) === 0)
            ) {
              resultData.score = Number(computedScore.toFixed(2));
            }
          }
          setResult(resultData);
        } else {
          setError("Test result not found");
        }
      } catch (err) {
        if (axios.isCancel(err)) return;
        setError(err.message || "Failed to load test result");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    if (testId) {
      fetchResult();
      fetchSubscriptionStatus(controller.signal);
    } else {
      setLoading(false);
      setError("Invalid test ID");
    }
    return () => controller.abort();
  }, [testId, seriesId, attemptIdFromState]);

  const fetchSubscriptionStatus = async (signal) => {
    try {
      const response = await apiClient.get("/api/subscriptions/status", {
        signal,
      });
      setIsProUser(response.data.isProUser || false);
    } catch (err) {
      if (axios.isCancel(err)) return;
    }
  };

  // Scroll spy for continuous scroll experience across all 6 sections in the right column
  useEffect(() => {
    if (loading || !result) return;
    const container = mainScrollRef.current;
    if (!container) return;

    let ticking = false;
    const handleScroll = () => {
      if (!ticking) {
        window.requestAnimationFrame(() => {
          if (!container) {
            ticking = false;
            return;
          }

          // Check if scrolled near the bottom of main scroll container
          const isAtBottom =
            container.scrollHeight - container.scrollTop <=
            container.clientHeight + 80;
          if (isAtBottom) {
            setActiveSection("solutions");
            ticking = false;
            return;
          }

          const containerRect = container.getBoundingClientRect();
          const checkOffset = containerRect.top + 140;

          const sectionOrder = [
            "score",
            "cutoff",
            "subjects",
            "difficulty",
            "time",
            "solutions",
            "leaderboard",
          ];
          let currentSection = sectionOrder[0];

          for (const id of sectionOrder) {
            const el = sectionRefs.current[id];
            if (el) {
              const rect = el.getBoundingClientRect();
              if (rect.top <= checkOffset) {
                currentSection = id;
              }
            }
          }

          setActiveSection((prev) =>
            prev !== currentSection ? currentSection : prev,
          );
          ticking = false;
        });
        ticking = true;
      }
    };

    container.addEventListener("scroll", handleScroll, { passive: true });
    handleScroll();

    return () => {
      container.removeEventListener("scroll", handleScroll);
    };
  }, [loading, result]);

  // -------------------------------------------------------------------------
  // Memoized derivations.
  //
  // These MUST sit above the `if (loading)` / `if (error || !result)` early
  // returns below (rules-of-hooks). Before this change they ran inline in the
  // render body, so every render — including the ~60/sec the resize listener
  // used to trigger while a window was dragged — re-ran ~25 filter/map/reduce/
  // sort passes over the questions array.
  //
  // Every helper they close over is a module-scope pure function, so the memo
  // keys below are complete and the produced values are byte-identical to the
  // inline versions they replace.
  // -------------------------------------------------------------------------

  // Stable identity for the question list: `result.questions || []` produced a
  // fresh array every render, which would defeat every useMemo keyed on `questions`.
  const questions = useMemo(() => result?.questions || [], [result]);

  const subjectBreakdown = useMemo(
    () => buildSubjectBreakdown(result),
    [result],
  );

  const calculatedCorrect = useMemo(
    () => questions.filter((q) => isCorrectQuestion(q)).length,
    [questions],
  );
  const calculatedWrong = useMemo(
    () => questions.filter((q) => isWrongQuestion(q)).length,
    [questions],
  );
  const calculatedSkipped = useMemo(
    () => questions.filter((q) => isSkippedQuestion(q)).length,
    [questions],
  );

  // Unique sections list
  const resultSections = useMemo(
    () =>
      Array.from(
        new Set(questions.map((q) => q.section || q.subject || "General")),
      ).filter(Boolean),
    [questions],
  );

  // Questions in currently active section filter
  const questionsInActiveSection = useMemo(
    () =>
      !solutionSectionFilter || solutionSectionFilter === "all"
        ? questions
        : questions.filter(
            (q) =>
              (q.section || q.subject || "General") === solutionSectionFilter,
          ),
    [questions, solutionSectionFilter],
  );

  const globalStatusCounts = useMemo(
    () => countStatuses(questions),
    [questions],
  );

  const statusCounts = useMemo(
    () => countStatuses(questionsInActiveSection),
    [questionsInActiveSection],
  );

  // Per-question time analysis
  const questionTimeData = useMemo(
    () =>
      questions.map((q, i) => ({
        index: i + 1,
        time: q.timeTaken || q.timeSpent || 0,
        section: q.section || q.subject || "General",
        correct: isCorrectQuestion(q),
        skipped: isSkippedQuestion(q),
      })),
    [questions],
  );

  const activeQuestionsWithTime = useMemo(
    () => questionTimeData.filter((q) => q.time > 0),
    [questionTimeData],
  );
  const attemptedQuestions = useMemo(
    () => questionTimeData.filter((q) => !q.skipped),
    [questionTimeData],
  );

  // Shared accuracy list — the inline version recomputed this identical
  // Object.entries().map() twice per render (strongest + weakest), on top of the
  // same mapping already done for `subjectAccuracies`.
  const subjectAccuracyList = useMemo(
    () =>
      Object.entries(subjectBreakdown).map(([subject, data]) => {
        const attempted = data.correct + data.wrong;
        return {
          subject,
          accuracy:
            attempted > 0 ? Math.round((data.correct / attempted) * 100) : 0,
        };
      }),
    [subjectBreakdown],
  );

  const strongestSubject = useMemo(
    () =>
      subjectAccuracyList.length > 0
        ? [...subjectAccuracyList].sort((a, b) => b.accuracy - a.accuracy)[0]
        : undefined,
    [subjectAccuracyList],
  );
  const rawWeakest = useMemo(
    () =>
      subjectAccuracyList.length > 0
        ? [...subjectAccuracyList].sort((a, b) => a.accuracy - b.accuracy)[0]
        : undefined,
    [subjectAccuracyList],
  );
  const weakestSubject =
    rawWeakest && rawWeakest.subject !== strongestSubject?.subject
      ? rawWeakest
      : null;

  // Section Scorecard data with high-precision analytics
  const subjectAccuracies = useMemo(
    () =>
      Object.entries(subjectBreakdown).map(([subject, data]) => {
        const attempted = data.correct + data.wrong;
        // Accuracy %: Ratio of correct answers out of attempted questions (standard exam metric)
        const accuracy =
          attempted > 0 ? Math.round((data.correct / attempted) * 100) : 0;
        // Attempt Rate %: Ratio of attempted questions out of total questions in section
        const attemptRatePct =
          data.total > 0 ? Math.round((attempted / data.total) * 100) : 0;
        // Average speed per attempted/visited question
        const avgSecSpeed =
          attempted > 0
            ? Math.round(data.timeSpent / attempted)
            : data.total > 0
              ? Math.round(data.timeSpent / data.total)
              : 0;

        return {
          subject,
          accuracy,
          attemptRatePct,
          correct: data.correct,
          wrong: data.wrong,
          unattempted: data.unattempted,
          total: data.total,
          score: data.score,
          maxScore:
            data.maxScore ||
            data.total *
              (data.positiveMarks ||
                result?.marksPerQuestion ||
                result?.positiveMarks ||
                2),
          timeSpent: data.timeSpent,
          avgSpeed: avgSecSpeed,
          positiveMarks:
            data.positiveMarks ||
            result?.marksPerQuestion ||
            result?.positiveMarks ||
            2,
          negativeMarks:
            data.negativeMarks !== undefined
              ? data.negativeMarks
              : result?.negativeMarks !== undefined
                ? result?.negativeMarks
                : 0.5,
        };
      }),
    [subjectBreakdown, result],
  );

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center dark:bg-gray-900">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-brand-start border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-gray-500 dark:text-gray-400">Loading results...</p>
        </div>
      </div>
    );
  }

  if (error || !result) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center p-4">
        <div className="max-w-md w-full text-center">
          <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-card p-6">
            <XCircle className="w-12 h-12 text-gray-400 dark:text-gray-500 mx-auto mb-3" />
            <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
              Result Not Found
            </h2>
            <p className="text-gray-500 dark:text-gray-400 mb-4 text-sm">
              {error || "Test may not have been submitted properly."}
            </p>
            <div className="flex gap-2 justify-center">
              <Link
                to={seriesBackLink}
                className="px-4 py-2 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium"
              >
                Back
              </Link>
              <Link
                to={`/${seriesId || result?.seriesSlug || "pyp"}/tests/${testId}`}
                className="px-4 py-2 bg-brand-start text-white rounded-lg text-sm font-medium"
              >
                Take Test
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const getAccuracyColor = (accValue) => {
    const val = accValue ?? (result.accuracy || 0);
    if (val >= 80) return "text-green-600 dark:text-green-400";
    if (val >= 60) return "text-yellow-600 dark:text-yellow-400";
    return "text-red-600 dark:text-red-400";
  };

  const getFilteredQuestions = () => {
    if (!result.questions) return [];
    let list = result.questions;

    // 1. Filter by Section
    if (solutionSectionFilter && solutionSectionFilter !== "all") {
      list = list.filter(
        (q) => (q.section || q.subject || "General") === solutionSectionFilter,
      );
    }

    // 2. Filter by Status (supports multi-select)
    const activeFilters = Array.isArray(solutionFilter)
      ? solutionFilter
      : [solutionFilter || "all"];
    const isAll =
      activeFilters.length === 0 ||
      activeFilters.includes("all") ||
      activeFilters.every((f) => !f || f === "all");

    if (!isAll) {
      return list.filter((q) => {
        return activeFilters.some((f) => {
          if (f === "attempted") return !isSkippedQuestion(q);
          if (f === "correct") return isCorrectQuestion(q);
          if (f === "wrong") return isWrongQuestion(q);
          if (f === "unattempted" || f === "skip" || f === "skipped")
            return isSkippedQuestion(q);
          if (f === "marked") return Boolean(q.isMarked || q.is_marked);
          return false;
        });
      });
    }
    return list;
  };

  const toggleSolution = (qId) => {
    setExpandedSolutions((prev) => ({ ...prev, [qId]: !prev[qId] }));
  };

  // Prefer backend values when available (they are the authoritative source from the scoring engine)
  const backendCorrect = result.correct ?? result.correctAnswers ?? 0;
  const backendWrong = result.wrong ?? result.wrongAnswers ?? 0;
  const backendUnattempted = result.unattempted ?? result.skippedQuestions ?? 0;
  const hasBackendCounts =
    backendCorrect + backendWrong + backendUnattempted > 0;

  const correctCount = hasBackendCounts ? backendCorrect : calculatedCorrect;
  const wrongCount = hasBackendCounts ? backendWrong : calculatedWrong;
  const skippedCount = hasBackendCounts
    ? backendUnattempted
    : calculatedSkipped;
  const totalQuestions = result.totalQuestions || questions.length || 0;
  const overallAccuracy =
    result.accuracy !== undefined &&
    result.accuracy !== null &&
    !isNaN(result.accuracy)
      ? Number(result.accuracy)
      : correctCount + wrongCount > 0
        ? (correctCount / (correctCount + wrongCount)) * 100
        : 0;

  const handleSolutionMode = () => {
    const seriesSlug = result?.seriesSlug || seriesId || "pyp";
    const targetTestId = result?.testId || result?.id || testId;
    navigate(`/${seriesSlug}/tests/${targetTestId}/review`, {
      state: {
        reviewMode: true,
        solutionMode: true,
        attemptId: attemptIdFromState,
        resultData: {
          ...result,
          testTitle: result.testTitle || "Test Review",
          questions: questions.map((q) => {
            const userAns = q.userAnswer;
            const isSkipped =
              userAns === undefined ||
              userAns === null ||
              userAns === "" ||
              userAns === -1;
            return {
              id: q.id || q._id,
              _id: q._id || q.id,
              text: q.text,
              questionText: q.questionText,
              options: q.options,
              correctOption:
                q.correctAnswer !== undefined
                  ? q.correctAnswer
                  : q.correct !== undefined
                    ? q.correct
                    : q.correct_option,
              correctAnswer: q.correctAnswer,
              explanation: q.explanation,
              section: q.section || q.subject || "General",
              subject: q.subject || q.section || "General",
              difficulty: q.difficulty || "Medium",
              topic: q.topic || "General",
              userAnswer: isSkipped ? null : Number(userAns),
              timeTaken: q.timeTaken || q.timeSpent || 0,
            };
          }),
        },
      },
    });
  };

  const handleReportQuestion = async (
    qId,
    reason = "Incorrect answer/solution",
  ) => {
    if (!qId) return;
    if (reportedQuestions.has(qId)) return;

    setReportedQuestions((prev) => new Set([...prev, qId]));
    try {
      await apiClient.post(`/api/practice/questions/${qId}/report`, { reason });
      toast.success("Question reported for review", { id: `report-${qId}` });
    } catch (err) {
      setReportedQuestions((prev) => {
        const next = new Set(prev);
        next.delete(qId);
        return next;
      });
      if (import.meta.env.DEV)
        logger.warn("API report fallback:", err?.message);
      toast.error("Failed to report question. Please try again.", {
        id: `report-${qId}`,
      });
    }
  };

  const maxScore =
    result.maxScore ||
    result.totalMarks ||
    (result.totalQuestions || 0) *
      (result.marksPerQuestion || result.positiveMarks || 2);
  const scorePct = maxScore > 0 ? ((result.score || 0) / maxScore) * 100 : 0;
  const getBadge = (pct) => {
    if (pct >= 85)
      return {
        label: "Excellent",
        bg: "bg-emerald-500",
        text: "text-emerald-50",
        icon: Trophy,
      };
    if (pct >= 60)
      return {
        label: "Good",
        bg: "bg-blue-500",
        text: "text-blue-50",
        icon: Target,
      };
    if (pct >= 40)
      return {
        label: "Average",
        bg: "bg-amber-500",
        text: "text-amber-50",
        icon: Flag,
      };
    return {
      label: "Needs Practice",
      bg: "bg-rose-500",
      text: "text-rose-50",
      icon: Lightbulb,
    };
  };
  const perfBadge = getBadge(scorePct);
  const BadgeIcon = perfBadge.icon;

  const getEncouragingCopy = () => {
    if (scorePct >= 85) return "Outstanding! You're exam-ready!";
    if (scorePct >= 60)
      return `Great performance! A bit more practice and you'll ace it.`;
    if (scorePct >= 40)
      return weakestSubject
        ? `Good foundation. Your accuracy in ${weakestSubject.subject} is ${weakestSubject.accuracy}% — focus there to level up.`
        : "Good foundation. Focus on your weak areas to level up.";
    return weakestSubject
      ? `Every attempt makes you stronger. ${weakestSubject.subject} (${weakestSubject.accuracy}% accuracy) is your biggest opportunity right now.`
      : "Keep going! Every attempt makes you stronger.";
  };

  const getAttemptDelta = () => {
    if (result.previousScore === undefined || result.previousScore === null)
      return null;
    const prev = Number(result.previousScore);
    if (isNaN(prev) || maxScore <= 0) return null;
    const previousPct = (prev / maxScore) * 100;
    return Math.round(scorePct - previousPct);
  };

  const attemptDelta = getAttemptDelta();

  // Sidebar sections
  const sections = [
    { id: "score", label: "Score", icon: Target },
    { id: "cutoff", label: "Cutoff Matrix", icon: Award },
    { id: "subjects", label: "Subjects", icon: Layers },
    { id: "time", label: "Time", icon: Timer },
    { id: "solutions", label: "Solutions", icon: BookOpen },
    { id: "leaderboard", label: "Leaderboard", icon: Trophy },
  ];

  const totalOverallTime =
    result.timeSpent ||
    result.timeTaken ||
    activeQuestionsWithTime.reduce((s, q) => s + q.time, 0);
  const countForAvg =
    activeQuestionsWithTime.length > 0
      ? activeQuestionsWithTime.length
      : attemptedQuestions.length > 0
        ? attemptedQuestions.length
        : totalQuestions || 1;
  const avgTimePerVisitedQuestion = Math.round(totalOverallTime / countForAvg);

  // Fastest question with positive time spent (> 0s)
  const fastestQ =
    activeQuestionsWithTime.length > 0
      ? activeQuestionsWithTime.reduce((min, q) =>
          q.time < min.time ? q : min,
        )
      : null;

  // Slowest question with max time spent
  const slowestQ =
    activeQuestionsWithTime.length > 0
      ? activeQuestionsWithTime.reduce((max, q) =>
          q.time > max.time ? q : max,
        )
      : null;

  // Section Scorecard data with high-precision analytics
  const formatScoreValue = (val) => {
    if (val === undefined || val === null || isNaN(val)) return "0";
    const num = Number(val);
    return Number.isInteger(num) ? num.toString() : num.toFixed(1);
  };

  return (
    <div className="h-screen flex flex-col bg-slate-50 dark:bg-gray-900 overflow-hidden">
      <Helmet>
        <title>Test Result | Trstprep</title>
        <meta
          name="description"
          content="View your test results, score analysis, and performance on Trstprep."
        />
      </Helmet>
      {showConfetti && (
        <Suspense fallback={null}>
          <Confetti
            width={winSize.w}
            height={winSize.h}
            recycle={false}
            numberOfPieces={400}
            colors={[
              "#667eea",
              "#764ba2",
              "#fbbf24",
              "#22c55e",
              "#ef4444",
              "#3b82f6",
            ]}
          />
        </Suspense>
      )}

      {/* ═══ TOP BAR ═══ */}
      <div className="shrink-0 bg-slate-900 text-white z-40 shadow-md">
        <div className="flex items-center justify-between min-h-[4.5rem] py-3 px-4 md:px-6">
          <div className="flex items-center gap-3 min-w-0 pr-2">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="lg:hidden w-10 h-10 flex-shrink-0 flex items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700 transition-colors cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0 flex-1">
              <h1
                className="text-sm md:text-lg font-black text-white truncate"
                title={result.testTitle || "Test Result"}
              >
                {result.testTitle || "Test Result"}
              </h1>
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider hidden sm:block">
                Performance Analysis & Solutions
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 md:gap-3 flex-shrink-0">
            {mobileTab === "solution" && (
              <button
                type="button"
                data-testid="topbar-language-btn"
                onClick={() =>
                  setLanguage((lang) => {
                    const next = lang === "en" ? "hi" : "en";
                    localStorage.setItem("trstprep_language", next);
                    document.documentElement.lang = next;
                    return next;
                  })
                }
                className="flex items-center gap-1.5 h-8 md:h-9 px-2.5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white shadow-xs font-bold text-xs transition-colors cursor-pointer"
                title={`Switch Language (Current: ${language.toUpperCase()})`}
                aria-label="Switch Language"
              >
                <Globe className="w-3.5 h-3.5 text-slate-400" />
                <span className="uppercase">{language}</span>
              </button>
            )}
            <Link
              to={seriesBackLink}
              data-testid="back-to-series-btn"
              aria-label="Back to Series"
              title="Back to Series"
              className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs md:text-sm font-bold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-all shadow-sm"
            >
              {mobileTab === "solution" ? (
                <span
                  className="text-base leading-none"
                  role="img"
                  aria-label="Back"
                >
                  🔙
                </span>
              ) : (
                <>
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span className="hidden xs:inline">Back to Series</span>
                </>
              )}
            </Link>
            <button
              onClick={handleSolutionMode}
              className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 text-xs md:text-sm font-bold text-sky-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-all cursor-pointer"
            >
              <Lightbulb className="w-4 h-4 text-amber-400" /> Solutions &
              Review
            </button>
            <button
              onClick={handleRealReattempt}
              className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 text-xs md:text-sm font-bold bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl transition-all shadow-md active:scale-95 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" /> Reattempt Test
            </button>
            <Link
              to="/dashboard"
              className="hidden lg:flex items-center gap-1.5 px-3.5 py-2 text-xs md:text-sm font-bold bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl transition-all"
            >
              Dashboard <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </div>

      {/* ═══ MOBILE TOP TABS (1. Analysis, 2. Solution, 3. Leaderboard) ═══ */}
      <div className="md:hidden shrink-0 bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-3 py-2 z-30 shadow-xs">
        <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-gray-900/90 p-1 rounded-xl">
          <button
            type="button"
            data-testid="tab-analysis"
            onClick={() => handleMobileTabChange("analysis")}
            className={`flex items-center justify-center gap-1.5 py-2 px-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              mobileTab === "analysis"
                ? "bg-white dark:bg-gray-800 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-slate-600 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                mobileTab === "analysis"
                  ? "bg-indigo-600 text-white dark:bg-indigo-500"
                  : "bg-slate-200 dark:bg-gray-700 text-slate-700 dark:text-gray-300"
              }`}
            >
              1
            </span>
            <span className="truncate">Analysis</span>
          </button>
          <button
            type="button"
            data-testid="tab-solution"
            onClick={() => handleMobileTabChange("solution")}
            className={`flex items-center justify-center gap-1.5 py-2 px-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              mobileTab === "solution"
                ? "bg-white dark:bg-gray-800 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-slate-600 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                mobileTab === "solution"
                  ? "bg-indigo-600 text-white dark:bg-indigo-500"
                  : "bg-slate-200 dark:bg-gray-700 text-slate-700 dark:text-gray-300"
              }`}
            >
              2
            </span>
            <span className="truncate">Solution</span>
          </button>
          <button
            type="button"
            data-testid="tab-leaderboard"
            onClick={() => handleMobileTabChange("leaderboard")}
            className={`flex items-center justify-center gap-1.5 py-2 px-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              mobileTab === "leaderboard"
                ? "bg-white dark:bg-gray-800 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-slate-600 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                mobileTab === "leaderboard"
                  ? "bg-indigo-600 text-white dark:bg-indigo-500"
                  : "bg-slate-200 dark:bg-gray-700 text-slate-700 dark:text-gray-300"
              }`}
            >
              3
            </span>
            <span className="truncate">Leaderboard</span>
          </button>
        </div>
      </div>

      <div className="flex-1 flex relative overflow-hidden min-h-0">
        {/* ═══ LEFT SIDEBAR ═══ */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 bg-black/50 z-30 lg:hidden backdrop-blur-xs"
            onClick={() => setSidebarOpen(false)}
          />
        )}
        <aside
          className={`fixed lg:static top-[4.5rem] bottom-0 left-0 lg:top-0 h-[calc(100vh-4.5rem)] lg:h-full w-64 bg-white dark:bg-gray-800 border-r border-gray-200 dark:border-gray-700 z-30 shrink-0 flex flex-col transition-transform duration-300 ease-in-out ${
            sidebarOpen
              ? "translate-x-0 shadow-2xl"
              : "-translate-x-full lg:translate-x-0"
          }`}
        >
          {/* Score Ring in Sidebar */}
          <div className="shrink-0 p-4 border-b border-gray-100 dark:border-gray-700 bg-gradient-to-b from-slate-50 to-white dark:from-gray-800 dark:to-gray-800">
            <div className="flex items-center justify-center">
              <div className="relative w-24 h-24 bg-white dark:bg-gray-900 rounded-full p-1 shadow-inner border border-gray-200 dark:border-gray-700">
                <svg className="w-full h-full transform -rotate-90">
                  <circle
                    cx="44"
                    cy="44"
                    r="36"
                    stroke="currentColor"
                    strokeWidth="5"
                    fill="transparent"
                    className="text-gray-200 dark:text-gray-700"
                  />
                  <circle
                    cx="44"
                    cy="44"
                    r="36"
                    stroke="currentColor"
                    strokeWidth="5"
                    fill="transparent"
                    strokeDasharray={2 * Math.PI * 36}
                    strokeDashoffset={
                      2 * Math.PI * 36 -
                      (Math.max(0, Math.min(100, scorePct)) / 100) *
                        2 *
                        Math.PI *
                        36
                    }
                    className={`${scorePct >= 70 ? "text-emerald-500" : scorePct >= 40 ? "text-amber-500" : "text-rose-500"} transition-all duration-1000`}
                    strokeLinecap="round"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span
                    className={`text-base font-black tracking-tight ${
                      (result.score || 0) < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-gray-900 dark:text-white"
                    }`}
                  >
                    {formatScoreValue(result.score || 0)}
                  </span>
                  <span className="text-[10px] text-gray-400 dark:text-gray-500 font-bold uppercase">
                    SCORE
                  </span>
                </div>
              </div>
            </div>
            <div className="flex justify-center gap-3 mt-3 text-[10px] font-bold">
              <span className="text-emerald-600 dark:text-emerald-400 font-black">
                {correctCount} ✓
              </span>
              <span className="text-rose-600 dark:text-rose-400 font-black">
                {wrongCount} ✗
              </span>
              <span className="text-slate-500 dark:text-gray-400 font-black">
                {skippedCount} —
              </span>
            </div>
          </div>

          {/* Navigation with Subtle Animated Indicator */}
          <nav className="flex-1 overflow-y-auto py-2.5 px-2 space-y-1 scrollbar-thin">
            {sections.map((sec) => {
              const Icon = sec.icon;
              const isActive = activeSection === sec.id;
              return (
                <button
                  key={sec.id}
                  onClick={() => selectSection(sec.id)}
                  className={`group relative w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-bold transition-all duration-200 cursor-pointer text-left ${
                    isActive
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "text-slate-600 dark:text-gray-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-gray-700/60"
                  }`}
                >
                  {/* Subtle, compact left accent bar */}
                  {isActive && (
                    <span className="absolute left-1 top-1/2 -translate-y-1/2 w-0.5 h-3.5 bg-white/90 rounded-full transition-all duration-200" />
                  )}
                  <Icon
                    className={`w-3.5 h-3.5 transition-colors duration-200 ${
                      isActive
                        ? "text-white ml-1"
                        : "text-slate-400 dark:text-gray-400 group-hover:text-slate-600 dark:group-hover:text-gray-200"
                    }`}
                  />
                  <span className="flex-1 truncate" title={sec.label}>
                    {sec.label}
                  </span>
                  {isActive && (
                    <span className="w-1.5 h-1.5 rounded-full bg-white/80 shrink-0" />
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        {/* ═══ MAIN CONTENT (Independently Scrollable Right Column) ═══ */}
        <main
          ref={mainScrollRef}
          className={`flex-1 min-w-0 h-full overflow-y-auto scroll-smooth ${
            mobileTab === "solution"
              ? "p-0"
              : "px-2 sm:px-4 md:px-8 py-2.5 sm:py-4 md:py-6"
          }`}
        >
          <div
            className={`pb-10 ${
              mobileTab === "solution"
                ? "w-full space-y-0"
                : "max-w-5xl mx-auto space-y-4 sm:space-y-6 md:space-y-8"
            }`}
          >
            {/* ── Analysis Tab (Sections 1 to 5) ── */}
            <div
              className={`space-y-4 sm:space-y-6 md:space-y-8 ${
                mobileTab !== "analysis" ? "hidden md:block" : ""
              }`}
            >
              {/* ── Section 1: Score ── */}
              <section
                ref={(el) => (sectionRefs.current["score"] = el)}
                data-section-id="score"
                className="scroll-mt-4 space-y-3 sm:space-y-4"
              >
                <div className="relative bg-gradient-to-br from-indigo-50 via-slate-50 to-indigo-100 dark:from-slate-900 dark:via-indigo-950 dark:to-slate-950 rounded-2xl sm:rounded-3xl border border-indigo-100 dark:border-indigo-950/40 p-3 sm:p-5 md:p-8 overflow-hidden shadow-card dark:shadow-2xl transition-all duration-300">
                  {/* Animated Glow Background Effects */}
                  <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
                    <div className="absolute -top-32 -left-32 w-80 h-80 bg-indigo-400/15 dark:bg-indigo-500/15 rounded-full blur-3xl animate-pulse duration-[8000ms]" />
                    <div className="absolute -bottom-32 -right-32 w-80 h-80 bg-violet-400/15 dark:bg-indigo-600/15 rounded-full blur-3xl animate-pulse duration-[6000ms]" />
                    <div className="absolute inset-0 opacity-[0.06] dark:opacity-5 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:20px_20px]" />
                  </div>

                  {/* Top Row: Left Marks Dial + Right Test Name, Rank, Percentile, Badge */}
                  <div className="relative z-10 flex flex-row items-center gap-2.5 sm:gap-6 text-left">
                    {/* Score Dial / Marks Display (Left Side) */}
                    <div className="relative w-24 h-24 sm:w-36 sm:h-36 md:w-40 md:h-40 flex-shrink-0 bg-white dark:bg-slate-900 rounded-full p-2 sm:p-2.5 shadow-md border-2 border-indigo-200 dark:border-indigo-800/80">
                      <svg
                        viewBox="0 0 100 100"
                        className="w-full h-full transform -rotate-90"
                      >
                        <circle
                          cx="50"
                          cy="50"
                          r="40"
                          stroke="currentColor"
                          strokeWidth="8"
                          fill="transparent"
                          className="text-slate-100 dark:text-slate-800"
                        />
                        <circle
                          cx="50"
                          cy="50"
                          r="40"
                          stroke={
                            scorePct >= 70
                              ? "#10b981"
                              : scorePct >= 40
                                ? "#f59e0b"
                                : "#ef4444"
                          }
                          strokeWidth="8"
                          fill="transparent"
                          strokeDasharray={251.327}
                          strokeDashoffset={
                            251.327 -
                            (Math.max(0, Math.min(100, scorePct)) / 100) *
                              251.327
                          }
                          className="transition-all duration-1000 ease-out"
                          strokeLinecap="round"
                        />
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span
                          className={`text-xl sm:text-2xl lg:text-3xl font-black tracking-tighter ${
                            (result.score || 0) < 0
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-slate-900 dark:text-white"
                          }`}
                          style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        >
                          {formatScoreValue(result.score || 0)}
                        </span>
                        <span className="text-[9px] sm:text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest mt-0.5">
                          /{" "}
                          {maxScore ||
                            totalQuestions *
                              (result.marksPerQuestion ||
                                result.positiveMarks ||
                                2)}
                        </span>
                      </div>
                    </div>

                    {/* Right Side: Title + Performance Badge + Rank/Percentile */}
                    <div className="flex-1 min-w-0 flex flex-col justify-center space-y-1.5 sm:space-y-2">
                      <h2 className="text-sm sm:text-lg md:text-xl font-black text-slate-900 dark:text-white leading-tight truncate">
                        <MathRenderer
                          text={sanitizeHtml(
                            getLocalizedField(
                              result.testTitle || "Test Completed!",
                              language,
                            ),
                          )}
                        />
                      </h2>

                      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                        {/* Performance Badge */}
                        <div
                          className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full ${perfBadge.bg} ${perfBadge.text} text-[10px] sm:text-xs font-black shadow-2xs`}
                        >
                          <BadgeIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5" />{" "}
                          {perfBadge.label}
                        </div>

                        {/* Rank Badge */}
                        {result.rank ? (
                          <span className="inline-flex items-center gap-1 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-xs font-black bg-amber-400/20 text-amber-900 dark:text-amber-200 border border-amber-300 dark:border-amber-600 shadow-2xs">
                            <Trophy className="w-3.5 h-3.5 text-amber-500" />{" "}
                            Rank {result.rank}
                            {result.totalParticipants
                              ? ` / ${result.totalParticipants.toLocaleString()}`
                              : ""}
                          </span>
                        ) : null}

                        {/* Category Rank */}
                        {result.categoryRank && (
                          <span className="inline-flex items-center gap-1 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-xs font-black bg-purple-100 dark:bg-purple-900/40 text-purple-900 dark:text-purple-200 border border-purple-200 dark:border-purple-800 shadow-2xs">
                            <Award className="w-3.5 h-3.5 text-purple-600 dark:text-purple-300" />{" "}
                            Cat. Rank {result.categoryRank}
                            {result.categoryParticipants
                              ? ` / ${result.categoryParticipants.toLocaleString()}`
                              : ""}
                          </span>
                        )}

                        {/* Percentile Pill/Card */}
                        {result.percentile !== undefined && (
                          <span className="inline-flex items-center gap-1 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-xs font-black bg-indigo-100 dark:bg-indigo-400/20 text-indigo-900 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-400/30 shadow-2xs">
                            <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-300" />{" "}
                            {Number(result.percentile).toFixed(1)}%ile{" "}
                            {result.isCalibrated ? "(Calibrated)" : ""}
                          </span>
                        )}

                        {/* Attempt Delta */}
                        {attemptDelta !== null && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full text-[10px] sm:text-xs font-black ${
                              attemptDelta >= 0
                                ? "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30"
                                : "bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30"
                            }`}
                            title={`Score change vs previous attempt: ${attemptDelta >= 0 ? "+" : ""}${attemptDelta}%`}
                          >
                            <TrendingUp
                              className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${attemptDelta >= 0 ? "" : "rotate-180"}`}
                              aria-hidden="true"
                            />
                            {attemptDelta >= 0 ? "+" : ""}
                            {attemptDelta}% vs Previous
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Encouraging Copy Banner (Full Width Row) */}
                  <div className="relative z-10 bg-white/75 dark:bg-slate-800/75 backdrop-blur-md rounded-xl p-2.5 sm:p-3 border border-indigo-100 dark:border-indigo-900/40 flex items-center gap-2 shadow-2xs mt-2.5 sm:mt-4">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                    <p className="text-slate-700 dark:text-emerald-300 text-xs sm:text-sm font-bold leading-snug">
                      {getEncouragingCopy()}
                    </p>
                  </div>

                  {/* 4 KPI Glass Cards (Full Width Row in 1 row on mobile & desktop) */}
                  <div className="relative z-10 grid grid-cols-4 gap-1.5 sm:gap-3 mt-2.5 sm:mt-4">
                    <div className="bg-white/85 dark:bg-slate-800/85 backdrop-blur-md rounded-xl sm:rounded-2xl p-2 sm:p-3.5 border border-indigo-100 dark:border-slate-700/70 shadow-2xs text-center sm:text-left">
                      <p
                        className="text-[10px] sm:text-xs md:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate flex items-center gap-1 justify-center sm:justify-start"
                        title="Correct"
                      >
                        <CheckCircle
                          className="w-3 h-3 text-emerald-500"
                          aria-hidden="true"
                        />
                        Correct
                      </p>
                      <p className="text-sm sm:text-lg md:text-xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {correctCount}
                        <span className="text-[10px] sm:text-xs text-slate-400 font-medium">
                          /{totalQuestions}
                        </span>
                      </p>
                    </div>
                    <div className="bg-white/85 dark:bg-slate-800/85 backdrop-blur-md rounded-xl sm:rounded-2xl p-2 sm:p-3.5 border border-indigo-100 dark:border-slate-700/70 shadow-2xs text-center sm:text-left">
                      <p
                        className="text-[10px] sm:text-xs md:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate"
                        title="Wrong"
                      >
                        Wrong
                      </p>
                      <p className="text-sm sm:text-lg md:text-xl font-black text-rose-600 dark:text-rose-400 mt-0.5">
                        {wrongCount}
                        <span className="text-[10px] sm:text-xs text-slate-400 font-medium">
                          /{totalQuestions}
                        </span>
                      </p>
                    </div>
                    <div className="bg-white/85 dark:bg-slate-800/85 backdrop-blur-md rounded-xl sm:rounded-2xl p-2 sm:p-3.5 border border-indigo-100 dark:border-slate-700/70 shadow-2xs text-center sm:text-left">
                      <p
                        className="text-[10px] sm:text-xs md:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate flex items-center gap-1 justify-center sm:justify-start"
                        title="Accuracy"
                      >
                        <PieChart
                          className="w-3 h-3 text-amber-500"
                          aria-hidden="true"
                        />
                        Accuracy
                      </p>
                      <p
                        className={`text-sm sm:text-lg md:text-xl font-black mt-0.5 ${getAccuracyColor(overallAccuracy)}`}
                      >
                        {overallAccuracy.toFixed(1)}%
                      </p>
                    </div>
                    <div className="bg-white/85 dark:bg-slate-800/85 backdrop-blur-md rounded-xl sm:rounded-2xl p-2 sm:p-3.5 border border-indigo-100 dark:border-slate-700/70 shadow-2xs text-center sm:text-left">
                      <p
                        className="text-[10px] sm:text-xs md:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate flex items-center gap-1 justify-center sm:justify-start"
                        title="Time Taken"
                      >
                        <Clock
                          className="w-3 h-3 text-blue-500"
                          aria-hidden="true"
                        />
                        Time Taken
                      </p>
                      <p
                        className="text-sm sm:text-lg md:text-xl font-black text-blue-600 dark:text-blue-400 mt-0.5 truncate"
                        title={formatDuration(
                          result.timeSpent || result.timeTaken,
                        )}
                      >
                        {formatDuration(result.timeSpent || result.timeTaken)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Reattempt & Mistake Re-Practice Actions in One Clean Row */}
                <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                  {/* Card 1: 1-Click Mistake Re-Practice */}
                  <div className="bg-white dark:bg-slate-800 rounded-2xl p-3 sm:p-4 border border-slate-200/90 dark:border-slate-700/80 shadow-xs flex flex-col justify-between gap-2.5 sm:gap-3 hover:border-slate-300 dark:hover:border-slate-600 transition-all">
                    <div>
                      <div className="flex items-center gap-2 mb-1.5 sm:mb-2">
                        <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/60 dark:border-amber-800/40 flex items-center justify-center font-bold text-amber-600 dark:text-amber-400 shrink-0">
                          <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        </div>
                        <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/60 dark:border-amber-800/40 px-1.5 sm:px-2 py-0.5 rounded truncate">
                          Mistake Notebook
                        </span>
                      </div>
                      <h3 className="text-xs sm:text-sm font-extrabold text-gray-900 dark:text-white leading-tight">
                        Re-Practice Mistakes
                      </h3>
                      <p className="text-gray-500 dark:text-gray-400 text-[11px] sm:text-xs mt-1 line-clamp-2">
                        {wrongCount > 0
                          ? `Re-practice all ${wrongCount} incorrect questions from this test in Practice Lab.`
                          : `Practice missed questions across your tests${weakestSubject ? `, especially ${weakestSubject.subject}` : ""}.`}
                      </p>
                    </div>
                    <button
                      onClick={() =>
                        navigate(`/practice?mode=mistakes&testId=${testId}`)
                      }
                      className="w-full py-2 sm:py-2.5 px-2 bg-amber-50 dark:bg-amber-950/30 hover:bg-amber-100 dark:hover:bg-amber-900/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800/60 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wide transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Re-Practice Mistakes</span>
                    </button>
                  </div>

                  {/* Card 2: Full Test Reattempt */}
                  <div className="bg-white dark:bg-slate-800 rounded-2xl p-3 sm:p-4 border border-slate-200/90 dark:border-slate-700/80 shadow-xs flex flex-col justify-between gap-2.5 sm:gap-3 hover:border-slate-300 dark:hover:border-slate-600 transition-all">
                    <div>
                      <div className="flex items-center gap-2 mb-1.5 sm:mb-2">
                        <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200/60 dark:border-indigo-800/40 flex items-center justify-center font-bold text-indigo-600 dark:text-indigo-400 shrink-0">
                          <Trophy className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        </div>
                        <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200/60 dark:border-indigo-800/40 px-1.5 sm:px-2 py-0.5 rounded truncate">
                          Score Improvement
                        </span>
                      </div>
                      <h4 className="text-xs sm:text-sm font-extrabold text-gray-900 dark:text-white leading-tight">
                        Reattempt Full Test
                      </h4>
                      <p className="text-gray-500 dark:text-gray-400 text-[11px] sm:text-xs mt-1 line-clamp-2">
                        Re-take the complete mock test to build speed and
                        reinforce test endurance.
                      </p>
                    </div>
                    <button
                      onClick={handleRealReattempt}
                      className="w-full py-2 sm:py-2.5 px-2 bg-indigo-50 dark:bg-indigo-950/30 hover:bg-indigo-100 dark:hover:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 rounded-xl font-bold text-[11px] sm:text-xs uppercase tracking-wide transition-all active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Trophy className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">Reattempt Full Test</span>
                    </button>
                  </div>
                </div>
              </section>

              {/* ── Section 2: Category Cutoff & Benchmarks ── */}
              <CutoffBenchmarkCard
                sectionRef={(el) => (sectionRefs.current["cutoff"] = el)}
                result={result}
              />

              {/* ── Section 3: Subjects & Section Report Card ── */}
              <SectionWiseScorecard
                sectionRef={(el) => (sectionRefs.current["subjects"] = el)}
                subjectBreakdown={subjectBreakdown}
                subjectAccuracies={subjectAccuracies}
                formatScoreValue={formatScoreValue}
                formatTime={formatDuration}
                totalQuestions={totalQuestions}
                correctCount={correctCount}
                wrongCount={wrongCount}
                skippedCount={skippedCount}
                overallAccuracy={overallAccuracy}
                result={result}
                strongestSubject={strongestSubject}
                weakestSubject={weakestSubject}
              />

              {/* ── Section 5: Time Analysis ── */}
              <section
                ref={(el) => (sectionRefs.current["time"] = el)}
                data-section-id="time"
                className="scroll-mt-4 space-y-4"
              >
                <div className="flex items-center gap-3 pt-2">
                  <div className="flex-1 border-t-2 border-dashed border-blue-200 dark:border-blue-800" />
                  <span className="px-3.5 py-1 bg-blue-100 dark:bg-blue-900/30 text-blue-900 dark:text-blue-200 border border-blue-200 dark:border-blue-800 rounded-full text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-xs">
                    <Timer className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />{" "}
                    Time & Speed Analysis
                  </span>
                  <div className="flex-1 border-t-2 border-dashed border-blue-200 dark:border-blue-800" />
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3">
                  <div className="bg-white dark:bg-gray-800 rounded-2xl p-2.5 sm:p-4 shadow-xs border border-gray-200 dark:border-gray-700 text-center flex flex-col justify-between">
                    <p className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                      Total Time
                    </p>
                    <p className="text-lg sm:text-xl font-black text-gray-900 dark:text-white">
                      {formatDuration(result.timeSpent || result.timeTaken)}
                    </p>
                    <p className="text-[10px] text-gray-400 dark:text-gray-500 font-medium mt-1">
                      Full test session
                    </p>
                  </div>
                  <div className="bg-white dark:bg-gray-800 rounded-2xl p-2.5 sm:p-4 shadow-xs border border-gray-200 dark:border-gray-700 text-center flex flex-col justify-between">
                    <p className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">
                      Avg Speed / Visited Q
                    </p>
                    <p className="text-lg sm:text-xl font-black text-gray-900 dark:text-white">
                      {avgTimePerVisitedQuestion}s
                    </p>
                    <p className="text-[10px] text-gray-400 dark:text-gray-500 font-medium mt-1">
                      Based on {countForAvg} visited Qs
                    </p>
                  </div>
                  {fastestQ && (
                    <div className="bg-emerald-50/80 dark:bg-emerald-900/20 rounded-2xl p-2.5 sm:p-4 border border-emerald-200 dark:border-emerald-800 text-center flex flex-col justify-between">
                      <p className="text-[10px] font-black text-emerald-800 dark:text-emerald-200 uppercase tracking-wider mb-1">
                        Lowest Time Taken
                      </p>
                      <p className="text-base sm:text-xl font-black text-emerald-700 dark:text-emerald-300">
                        Q{fastestQ.index}{" "}
                        <span className="text-xs font-semibold text-emerald-600">
                          ({fastestQ.time}s)
                        </span>
                      </p>
                      <p
                        className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold truncate mt-1"
                        title={fastestQ.section || "Fastest"}
                      >
                        {fastestQ.section || "Fastest"}
                      </p>
                    </div>
                  )}
                  {slowestQ && (
                    <div className="bg-rose-50/80 dark:bg-rose-900/20 rounded-2xl p-2.5 sm:p-4 border border-rose-200 dark:border-rose-800 text-center flex flex-col justify-between">
                      <p className="text-[10px] font-black text-rose-800 dark:text-rose-200 uppercase tracking-wider mb-1">
                        Max Time Taken
                      </p>
                      <p className="text-base sm:text-xl font-black text-rose-700 dark:text-rose-300">
                        Q{slowestQ.index}{" "}
                        <span className="text-xs font-semibold text-rose-600">
                          ({formatDuration(slowestQ.time)})
                        </span>
                      </p>
                      <p
                        className="text-[10px] text-rose-600 dark:text-rose-400 font-bold truncate mt-1"
                        title={slowestQ.section || "Max Time"}
                      >
                        {slowestQ.section || "Max Time"}
                      </p>
                    </div>
                  )}
                </div>

                {/* Per-question time bar chart */}
                {questionTimeData.some((q) => q.time > 0) && (
                  <div className="bg-white dark:bg-gray-800 rounded-2xl p-3 sm:p-5 shadow-xs border border-gray-200 dark:border-gray-700">
                    <p className="text-xs font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-4">
                      Question-by-Question Time Graph
                    </p>
                    <div className="flex items-end gap-[2px] h-32 overflow-x-auto">
                      {questionTimeData.map((q) => {
                        const maxTime = Math.max(
                          ...questionTimeData.map((x) => x.time),
                          1,
                        );
                        const h = (q.time / maxTime) * 100;
                        return (
                          <div
                            key={q.index}
                            className="flex flex-col items-center flex-shrink-0"
                            style={{
                              width: `${Math.max(100 / questionTimeData.length, 8)}%`,
                            }}
                          >
                            <div
                              className={`w-full rounded-t transition-all ${q.skipped ? "bg-slate-300 dark:bg-gray-600" : q.correct ? "bg-emerald-500" : "bg-rose-500"}`}
                              style={{ height: `${Math.max(h, 3)}%` }}
                              title={`Q${q.index} (${q.section}): ${q.time}s`}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex justify-between mt-2 text-[10px] text-gray-400 dark:text-gray-500 font-bold">
                      <span>Q1</span>
                      <span>Q{questionTimeData.length}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 sm:gap-4 mt-3 text-xs font-bold">
                      <span className="flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />{" "}
                        Correct
                      </span>
                      <span className="flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />{" "}
                        Wrong
                      </span>
                      <span className="flex items-center gap-1.5 text-slate-600 dark:text-gray-400">
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-300 dark:bg-gray-600 inline-block" />{" "}
                        Skipped
                      </span>
                      <span className="text-gray-400 dark:text-gray-500 ml-auto font-medium">
                        Avg Visited: {avgTimePerVisitedQuestion}s
                      </span>
                    </div>
                  </div>
                )}
              </section>
              {/* Mobile Quick Jump Buttons */}
              <div className="md:hidden pt-4 pb-2 border-t border-gray-200 dark:border-gray-800 flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => handleMobileTabChange("solution")}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-all"
                >
                  <BookOpen className="w-4 h-4" /> View Detailed Solutions (Tab
                  2)
                </button>
                <button
                  type="button"
                  onClick={() => handleMobileTabChange("leaderboard")}
                  className="w-full py-3 px-4 rounded-xl bg-slate-800 dark:bg-gray-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-all"
                >
                  <Trophy className="w-4 h-4 text-amber-400" /> View Leaderboard
                  (Tab 3)
                </button>
              </div>
            </div>

            {/* ── Section 6: Solutions (Solution Tab) ── */}
            <div className={mobileTab !== "solution" ? "hidden md:block" : ""}>
              <TestSolutionsList
                sectionRef={(el) => (sectionRefs.current["solutions"] = el)}
                questions={questions}
                filteredQuestions={getFilteredQuestions()}
                resultSections={resultSections}
                solutionSectionFilter={solutionSectionFilter}
                setSolutionSectionFilter={setSolutionSectionFilter}
                questionsInActiveSection={questionsInActiveSection}
                statusCounts={statusCounts}
                globalStatusCounts={globalStatusCounts}
                solutionFilter={solutionFilter}
                setSolutionFilter={setSolutionFilter}
                handleSolutionMode={handleSolutionMode}
                language={language}
                setLanguage={setLanguage}
                expandedSolutions={expandedSolutions}
                toggleSolution={toggleSolution}
                isCorrectQuestion={isCorrectQuestion}
                isSkippedQuestion={isSkippedQuestion}
                normalizeResultOption={normalizeResultOption}
                navigate={navigate}
                onReportQuestion={handleReportQuestion}
                reportedQuestions={reportedQuestions}
              />
            </div>

            {/* ── Section 7: Leaderboard (Leaderboard Tab) ── */}
            <div
              className={mobileTab !== "leaderboard" ? "hidden md:block" : ""}
            >
              <TestLeaderboardTab
                sectionRef={(el) => (sectionRefs.current["leaderboard"] = el)}
                testId={testId}
                seriesId={seriesId}
                result={result}
                isProUser={isProUser}
              />
            </div>
          </div>
        </main>
      </div>

      {/* ═══ REATTEMPT CONFIRMATION MODAL ═══ */}
      {showReattemptModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
          <div className="bg-white dark:bg-gray-800 rounded-3xl shadow-2xl max-w-md w-full p-6 text-center border border-slate-100 dark:border-gray-700 relative overflow-hidden">
            <div className="w-16 h-16 bg-emerald-50 dark:bg-emerald-900/20 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-emerald-100 dark:border-emerald-800/60 text-emerald-600 dark:text-emerald-400 shadow-xs">
              <RotateCcw className="w-8 h-8 animate-spin-once" />
            </div>

            <h3 className="text-xl font-black text-gray-900 dark:text-white mb-2">
              Reattempt This Test?
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-300 mb-5 leading-relaxed">
              Do you want to reattempt{" "}
              <span className="font-bold text-gray-900 dark:text-white">
                {result?.testTitle || "this test"}
              </span>
              ?
              <br />
              This will start a fresh test session and be recorded as{" "}
              <span className="font-bold text-indigo-600 dark:text-indigo-400">
                {attemptLabel}
              </span>
              .
            </p>

            <div className="bg-slate-50 dark:bg-gray-900 rounded-2xl p-3.5 mb-4 border border-slate-200/80 dark:border-gray-700/80 text-left space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400 font-medium">
                  Previous Best Score
                </span>
                <span className="font-bold text-gray-900 dark:text-white">
                  {(result?.score || 0).toFixed(1)} / {maxScore} (
                  {Math.max(0, Math.round(scorePct))}%)
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-gray-500 dark:text-gray-400 font-medium">
                  Target Attempt
                </span>
                <span className="font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 px-2 py-0.5 rounded-md border border-emerald-200 dark:border-emerald-800">
                  {nextAttemptNumber
                    ? `Attempt #${nextAttemptNumber}`
                    : "Assigned on start"}
                </span>
              </div>
            </div>

            <div className="mb-6 text-left">
              <ReattemptOptions
                testId={result?.testId || result?.id || testId}
                attemptId={attemptIdFromState}
                isProUser={isProUser}
                seriesId={result?.seriesSlug || seriesId}
              />
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setShowReattemptModal(false)}
                className="flex-1 py-3 px-4 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 font-bold text-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                No, Cancel
              </button>
              <button
                onClick={confirmReattempt}
                className="flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold text-sm hover:from-emerald-500 hover:to-teal-500 shadow-md hover:shadow-lg transition-all"
              >
                Yes, Start {attemptLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══ MOBILE FLOATING ACTION BUBBLE ═══ */}
      <div className="md:hidden fixed bottom-6 right-4 z-50">
        {showMobileActions && (
          <div className="mb-3 flex flex-col items-end space-y-2 animate-in fade-in slide-in-from-bottom-2 duration-200">
            <button
              onClick={() => {
                setShowMobileActions(false);
                handleMobileTabChange("solution");
              }}
              className="flex items-center gap-2 px-4 py-2.5 bg-sky-600 text-white text-xs font-bold rounded-full shadow-xl border border-sky-400/30 active:scale-95 transition-all"
            >
              <Lightbulb className="w-4 h-4" /> Solutions & Review
            </button>
            <button
              onClick={() => {
                setShowMobileActions(false);
                handleMobileTabChange("leaderboard");
              }}
              className="flex items-center gap-2 px-4 py-2.5 bg-amber-600 text-white text-xs font-bold rounded-full shadow-xl border border-amber-400/30 active:scale-95 transition-all"
            >
              <Trophy className="w-4 h-4" /> Leaderboard
            </button>
            <button
              onClick={() => {
                setShowMobileActions(false);
                handleRealReattempt();
              }}
              className="flex items-center gap-2 px-4 py-2.5 bg-emerald-600 text-white text-xs font-bold rounded-full shadow-xl border border-emerald-400/30 active:scale-95 transition-all"
            >
              <RotateCcw className="w-4 h-4" /> Reattempt Test
            </button>
            <Link
              to="/dashboard"
              onClick={() => setShowMobileActions(false)}
              className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 text-white text-xs font-bold rounded-full shadow-xl border border-indigo-400/30 active:scale-95 transition-all"
            >
              <ArrowRight className="w-4 h-4" /> Dashboard
            </Link>
          </div>
        )}
        <button
          onClick={() => setShowMobileActions(!showMobileActions)}
          className="w-12 h-12 bg-slate-900 text-white rounded-full shadow-2xl flex items-center justify-center border border-slate-700 active:scale-95 transition-all"
        >
          {showMobileActions ? (
            <X className="w-5 h-5" />
          ) : (
            <Sparkles className="w-5 h-5 text-amber-400" />
          )}
        </button>
      </div>
    </div>
  );
}

export default TestResult;
