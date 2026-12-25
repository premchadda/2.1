import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import {
  readResultAttempt,
  matchesRequestedAttempt,
  reviewHref,
} from "../../shared/utils/resultNavigation.js";
import {
  getRecordedMarking,
  getRecordedMaxScore,
  getRecordedQuestionScore,
  readRecordedNumber,
} from "../../shared/lib/questionUtils.js";
import {
  isAttemptAnswerBlank,
  matchesTypedAnswer,
} from "../../shared/utils/attemptAnswers.js";
import { useParams, Link, useLocation, useNavigate } from "react-router-dom";
import { Suspense, useEffect, useMemo, useState, useRef } from "react";
import axios from "axios";
import { Helmet } from "react-helmet-async";
import { apiClient } from "../../shared/lib/dataService";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  readCommittedResultReceipt,
  discardCommittedResultReceipt,
} from "../../shared/utils/committedResultReceipt.js";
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
  Clock,
  TrendingUp,
  Award,
  Sparkles,
  CheckSquare,
} from "lucide-react";
import { lazyWithRetry as lazy } from "../../shared/utils/lazyWithRetry";
import { ReattemptOptions } from "../../shared/components/ReattemptOptions";
import { mapQuestionToFrontend } from "../../shared/types/index.js";
import { normalizeTestQuestions } from "../../shared/utils/testClassification";
import CutoffBenchmarkCard from "./components/CutoffBenchmarkCard";
import SectionWiseScorecard from "./components/SectionWiseScorecard";
import StrengthsAndWeaknessesSection from "./components/StrengthsAndWeaknessesSection";
import RankPredictorCard from "./components/RankPredictorCard";
import TopperComparisonSection from "./components/TopperComparisonSection";
import TestLeaderboardTab, {
  normalizeLeaderboardPayload,
} from "./components/TestLeaderboardTab";
import TestRightRankSidebar from "./components/TestRightRankSidebar";
import DistributionChartsSection from "./components/DistributionChartsSection";
import TestMobileSolutionsCard from "./components/TestMobileSolutionsCard";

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
  const ans =
    q.userAnswer ??
    q.selectedOption ??
    q.user_answer ??
    q.userChoice ??
    (Array.isArray(q.selectedOptionIds) && q.selectedOptionIds.length > 0
      ? q.selectedOptionIds
      : q.selectedOptionId);
  return isAttemptAnswerBlank(q, ans);
};

const toNonEmptyStringArray = (val) => {
  if (Array.isArray(val)) {
    return val
      .map((item) => (item == null ? "" : String(item).trim()))
      .filter(Boolean);
  }
  if (typeof val === "string" && val.trim()) return [val.trim()];
  return [];
};

const isCorrectQuestion = (q) => {
  if (isSkippedQuestion(q)) return false;
  if (typeof q.isCorrect === "boolean") return q.isCorrect;
  if (typeof q.is_correct === "boolean") return q.is_correct;

  const selectedIds = toNonEmptyStringArray(
    q.selectedOptionIds ??
      q.selected_option_ids ??
      q.selectedOptionId ??
      q.selected_option_id,
  );
  const correctIds = toNonEmptyStringArray(
    q.correctOptionIds ??
      q.correct_option_ids ??
      q.correctOptionId ??
      q.correct_option_id,
  );
  if (selectedIds.length > 0 && correctIds.length > 0) {
    const selSet = [...new Set(selectedIds)].sort();
    const corSet = [...new Set(correctIds)].sort();
    return (
      selSet.length === corSet.length &&
      selSet.every((id, index) => id === corSet[index])
    );
  }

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
  if (correctAns === undefined || correctAns === null) return false;
  return Boolean(
    matchesTypedAnswer(q, userAns, correctAns) ??
    answersMatch(userAns, correctAns),
  );
};

const isWrongQuestion = (q, isLiveLocked = false) => {
  if (isLiveLocked) return false;
  if (isSkippedQuestion(q)) return false;
  return !isCorrectQuestion(q);
};

const lookupSectionTimer = (sectionTimers, label) => {
  if (!sectionTimers || typeof sectionTimers !== "object" || !label) return 0;
  const direct = Number(sectionTimers[label]);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const target = String(label).trim().toLowerCase();
  const entries = Object.entries(sectionTimers);
  for (const [key, value] of entries) {
    const num = Number(value);
    if (
      String(key).trim().toLowerCase() === target &&
      Number.isFinite(num) &&
      num > 0
    ) {
      return num;
    }
  }
  if (target === "general" && entries.length === 1) {
    const onlyVal = Number(entries[0][1]);
    if (Number.isFinite(onlyVal) && onlyVal > 0) return onlyVal;
  }
  return 0;
};

export const buildSubjectBreakdown = (result) => {
  if (!result?.questions) return {};
  const breakdown = {};

  result.questions.forEach((q) => {
    const section = q.section || q.subject || "General";
    const { positive: qMarks, negative: qNeg } = getRecordedMarking(q, result);

    if (!breakdown[section]) {
      breakdown[section] = {
        correct: 0,
        wrong: 0,
        unattempted: 0,
        total: 0,
        timeSpent: 0,
        attemptedTimeSpent: 0,
        hasPerQuestionTimes: false,
        score: 0,
        maxScore: 0,
        hasMissing: false,
        missingFields: [],
        positiveMarks: qMarks,
        negativeMarks: qNeg,
      };
    }
    breakdown[section].total++;
    addRecordedValue(breakdown[section], "maxScore", qMarks);

    const qTime = Number(q.timeTaken || q.timeSpent || 0);
    breakdown[section].timeSpent += qTime;
    if (qTime > 0) breakdown[section].hasPerQuestionTimes = true;
    if (!isSkippedQuestion(q)) {
      breakdown[section].attemptedTimeSpent += qTime;
    }

    addRecordedQuestion(breakdown[section], q, result);
  });

  // The recorded section total includes visited unanswered questions and is
  // rounded once per section. Per-answer times can be partial or round differently.
  const sectionTimers = result.sectionTimers || result.sectionTimings || {};
  Object.keys(breakdown).forEach((sec) => {
    const raw = Object.hasOwn(sectionTimers, sec)
      ? sectionTimers[sec]
      : undefined;
    const recorded =
      typeof raw === "number" || (typeof raw === "string" && raw.trim() !== "")
        ? Number(raw)
        : NaN;
    if (Number.isFinite(recorded) && recorded >= 0) {
      breakdown[sec].timeSpent = recorded;
    } else if (breakdown[sec].timeSpent === 0) {
      const fallback = lookupSectionTimer(sectionTimers, sec);
      if (fallback > 0) breakdown[sec].timeSpent = fallback;
    }
  });

  return breakdown;
};

/**
 * Part/module analytics: roll every question up through each prefix of its
 * section path (e.g. "Paper-I / Part A / English" contributes to all three
 * nodes), so results can be read at paper, part and section level alike.
 */
const addRecordedValue = (row, key, value) => {
  if (
    value === null ||
    value === undefined ||
    !Number.isFinite(Number(value))
  ) {
    row.hasMissing = true;
    if (!Array.isArray(row.missingFields)) row.missingFields = [];
    if (!row.missingFields.includes(key)) row.missingFields.push(key);
    return;
  }
  const current = Number.isFinite(row[key]) ? row[key] : 0;
  row[key] = current + Number(value);
  row[`_${key}RecordedCount`] = (row[`_${key}RecordedCount`] || 0) + 1;
};

const finalizeRowMissingFields = (row) => {
  if (row.hasMissing && !row._scoreRecordedCount) row.score = null;
  if (row.hasMissing && !row._maxScoreRecordedCount) row.maxScore = null;
  delete row._scoreRecordedCount;
  delete row._maxScoreRecordedCount;
  return row;
};

const addRecordedQuestion = (row, question, test) => {
  const skipped = isSkippedQuestion(question);
  const locked = test?.isLiveLocked === true;
  const correct = !skipped && !locked && isCorrectQuestion(question);
  if (skipped) row.unattempted++;
  else if (correct) row.correct++;
  else if (!locked) row.wrong++;
  addRecordedValue(
    row,
    "score",
    locked
      ? null
      : getRecordedQuestionScore(question, test, { skipped, correct }),
  );
};

const questionSubjectLabel = (q) => {
  const raw =
    q.subject ?? q.subjectName ?? q.subject_name ?? q.subjectId ?? q.subject_id;
  if (raw && typeof raw === "object") return raw.name || raw.label || "General";
  return raw ? String(raw) : "General";
};

// Index positive finite saved timer values once per rollup. Keep the existing
// exact-key preference, first normalized matching key, and single General
// fallback rather than changing recorded timing precedence.
function indexSectionTimers(sectionTimers) {
  if (!sectionTimers || typeof sectionTimers !== "object") return () => 0;
  const entries = Object.entries(sectionTimers);
  const normalized = new Map();
  for (const [key, value] of entries) {
    const target = String(key).trim().toLowerCase();
    const num = Number(value);
    if (Number.isFinite(num) && num > 0 && !normalized.has(target)) {
      normalized.set(target, num);
    }
  }
  const onlyValue = entries.length === 1 ? Number(entries[0][1]) : 0;
  return (label) => {
    if (!label) return 0;
    const direct = Number(sectionTimers[label]);
    if (Number.isFinite(direct) && direct > 0) return direct;
    const target = String(label).trim().toLowerCase();
    if (normalized.has(target)) return normalized.get(target);
    return target === "general" && Number.isFinite(onlyValue) && onlyValue > 0
      ? onlyValue
      : 0;
  };
}

// Every row is created from every prefix of a question's path. Index the
// immediate parent once instead of scanning all rows for every leaf/parent.
// Map child arrays preserve insertion order and therefore the exact order of
// recorded-time addition (including fractional values).
function indexRollupHierarchy(list) {
  const childrenByParent = new Map();
  const ancestorPaths = new Set();
  const rowsByDepth = [];
  for (const row of list) {
    (rowsByDepth[row.depth] ??= []).push(row);
    const separator = row.path.lastIndexOf(" / ");
    if (separator < 0) continue;
    const parent = row.path.slice(0, separator);
    // Subject/path composite keys can theoretically collide; include every
    // ancestor string even if an intermediate row is absent.
    let ancestor = parent;
    while (!ancestorPaths.has(ancestor)) {
      ancestorPaths.add(ancestor);
      const previous = ancestor.lastIndexOf(" / ");
      if (previous < 0) break;
      ancestor = ancestor.slice(0, previous);
    }
    if (!childrenByParent.has(parent)) childrenByParent.set(parent, []);
    childrenByParent.get(parent).push(row);
  }
  return { childrenByParent, ancestorPaths, rowsByDepth };
}

export const buildSectionPathRollup = (result) => {
  if (!result?.questions) return [];
  const rows = new Map();
  const ensure = (pathKey, label, depth) => {
    if (!rows.has(pathKey)) {
      rows.set(pathKey, {
        path: pathKey,
        label,
        depth,
        total: 0,
        correct: 0,
        wrong: 0,
        unattempted: 0,
        score: 0,
        maxScore: 0,
        hasMissing: false,
        missingFields: [],
        timeSpent: 0,
      });
    }
    return rows.get(pathKey);
  };
  result.questions.forEach((q) => {
    const rawPath =
      q.sectionPath || q.section_path || q.section || q.subject || "General";
    const segments = String(rawPath)
      .split(" / ")
      .map((s) => s.trim())
      .filter(Boolean);
    const parts = segments.length ? segments : ["General"];
    const { positive: qMarks } = getRecordedMarking(q, result);
    const qTime = Number(q.timeTaken || q.timeSpent || 0);
    for (let i = 0; i < parts.length; i++) {
      const row = ensure(parts.slice(0, i + 1).join(" / "), parts[i], i);
      row.total++;
      addRecordedValue(row, "maxScore", qMarks);
      row.timeSpent += qTime;
      addRecordedQuestion(row, q, result);
    }
  });

  const sectionTimers = result.sectionTimers || result.sectionTimings || {};
  const list = [...rows.values()];
  const { childrenByParent, ancestorPaths, rowsByDepth } =
    indexRollupHierarchy(list);
  const hasChildren = (pathKey) => ancestorPaths.has(pathKey);
  const timerFor = indexSectionTimers(sectionTimers);

  // Apply sectionTimers fallback to leaf rows first
  list.forEach((row) => {
    if (!hasChildren(row.path) && row.timeSpent === 0) {
      row.timeSpent = timerFor(row.path) || timerFor(row.label) || 0;
    }
  });

  // Roll leaf fallback times up to parents whose timeSpent is still 0
  for (let d = rowsByDepth.length - 2; d >= 0; d--) {
    for (const parent of rowsByDepth[d] ?? []) {
      if (parent.timeSpent !== 0) continue;
      const directChildren = childrenByParent.get(parent.path) ?? [];
      parent.timeSpent =
        directChildren.reduce(
          (sum, c) => sum + (Number(c.timeSpent) || 0),
          0,
        ) ||
        timerFor(parent.path) ||
        timerFor(parent.label) ||
        0;
    }
  }

  return list.map(finalizeRowMissingFields);
};

/**
 * Combined academic × assessment analytics: every path prefix crossed with
 * the question's academic subject, mirroring the admin section-paths/subjects
 * endpoint so student and admin views agree.
 */
export const buildSectionSubjectRollup = (result) => {
  if (!result?.questions) return [];
  const rows = new Map();
  const ensure = (pathKey, label, depth, subject) => {
    const key = pathKey + "::" + subject;
    if (!rows.has(key)) {
      rows.set(key, {
        path: pathKey,
        label,
        depth,
        subject,
        total: 0,
        correct: 0,
        wrong: 0,
        unattempted: 0,
        score: 0,
        maxScore: 0,
        hasMissing: false,
        missingFields: [],
        timeSpent: 0,
      });
    }
    return rows.get(key);
  };
  result.questions.forEach((q) => {
    const rawPath =
      q.sectionPath || q.section_path || q.section || q.subject || "General";
    const segments = String(rawPath)
      .split(" / ")
      .map((s) => s.trim())
      .filter(Boolean);
    const parts = segments.length ? segments : ["General"];
    const subject = questionSubjectLabel(q);
    const { positive: qMarks } = getRecordedMarking(q, result);
    const qTime = Number(q.timeTaken || q.timeSpent || 0);
    for (let i = 0; i < parts.length; i++) {
      const row = ensure(
        parts.slice(0, i + 1).join(" / "),
        parts[i],
        i,
        subject,
      );
      row.total++;
      addRecordedValue(row, "maxScore", qMarks);
      row.timeSpent += qTime;
      addRecordedQuestion(row, q, result);
    }
  });

  const sectionTimers = result.sectionTimers || result.sectionTimings || {};
  const list = [...rows.values()];
  const { ancestorPaths } = indexRollupHierarchy(list);
  const hasChildren = (pathKey) => ancestorPaths.has(pathKey);
  const timerFor = indexSectionTimers(sectionTimers);
  const leafCountByPath = new Map();
  list.forEach((row) => {
    if (!hasChildren(row.path)) {
      leafCountByPath.set(row.path, (leafCountByPath.get(row.path) || 0) + 1);
    }
  });

  list.forEach((row) => {
    if (!hasChildren(row.path) && row.timeSpent === 0) {
      const subjectTimer = timerFor(row.subject);
      if (subjectTimer > 0) {
        row.timeSpent = subjectTimer;
      } else if (leafCountByPath.get(row.path) === 1) {
        row.timeSpent = timerFor(row.path) || timerFor(row.label) || 0;
      }
    }
  });

  return list.map(finalizeRowMissingFields);
};

function TestResult() {
  const { testId, seriesSlug, seriesId } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const { attemptId, invalid } = readResultAttempt(
    location.search,
    location.state,
  );
  // A result belongs to one specific attempt/account. Never briefly display
  // a previous route's score while loading the next one.
  return (
    <TestResultContent
      key={JSON.stringify([
        testId,
        seriesSlug ?? seriesId,
        attemptId,
        invalid,
        user?.id ?? user?._id,
      ])}
    />
  );
}

function TestResultContent() {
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
  const [resultRetry, setResultRetry] = useState(0);
  const [mobileTab, setMobileTab] = useState("analysis"); // "analysis" | "solution" | "leaderboard"
  const [isProUser, setIsProUser] = useState(false);
  const [subscriptionResolved, setSubscriptionResolved] = useState(false);
  const [language] = useState(() => {
    const saved = localStorage.getItem("trstprep_language");
    const lang = saved === "hi" ? "hi" : "en";
    document.documentElement.lang = lang;
    return lang;
  });

  const { attemptId: selectedAttemptId, invalid: invalidAttemptId } =
    readResultAttempt(location.search, location.state);
  const { user } = useAuth();
  const ownerId = user?.id ?? user?._id ?? null;
  useEffect(() => {
    if (!selectedAttemptId || invalidAttemptId) return;
    const params = new URLSearchParams(location.search);
    if (params.has("attemptId")) return;
    params.set("attemptId", selectedAttemptId);
    navigate(
      {
        pathname: location.pathname,
        search: `?${params.toString()}`,
        hash: location.hash,
      },
      { replace: true, state: location.state },
    );
  }, [
    selectedAttemptId,
    invalidAttemptId,
    location.pathname,
    location.search,
    location.hash,
    location.state,
    navigate,
  ]);
  const committedReceipt = readCommittedResultReceipt(
    ownerId,
    testId,
    selectedAttemptId,
  );
  useEffect(() => {
    if (result)
      discardCommittedResultReceipt(ownerId, testId, selectedAttemptId);
  }, [result, ownerId, testId, selectedAttemptId]);
  const [showConfetti, setShowConfetti] = useState(false);
  const [winSize, setWinSize] = useState({
    w: window.innerWidth,
    h: window.innerHeight,
  });
  const [showMobileActions, setShowMobileActions] = useState(false);
  const [showReattemptModal, setShowReattemptModal] = useState(false);
  const [leaderboardEntries, setLeaderboardEntries] = useState([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(true);
  const confettiShownRef = useRef(new Set());
  const confettiTimerRef = useRef(null);

  const handleMobileTabChange = (tab) => {
    setMobileTab(tab);
    window.scrollTo?.({ top: 0, behavior: "smooth" });
  };

  const jumpToStatusFilter = (filter) => {
    handleSolutionMode(0, filter);
  };

  const jumpToSolutionQuestion = (qIndex) => {
    handleSolutionMode(Math.max(0, Number(qIndex || 1) - 1));
  };

  // Only trust an attempt number the server actually supplied. The old
  // fallback (`selectedAttemptId ? 2 : 1`) guessed attempt 1 whenever the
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
      const maxScore = getRecordedMaxScore(result);
      const pct = maxScore > 0 ? (result.score / maxScore) * 100 : 0;
      const attemptKey =
        selectedAttemptId ||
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
    // window (result refetch, selectedAttemptId undefined -> id) pinned the
    // confetti canvas on the page forever — confettiShownRef then blocked any
    // re-arm.
  }, [
    result?.score,
    result?.maxScore,
    result?.totalMarks,
    result?.totalQuestions,
    selectedAttemptId,
    testId,
  ]);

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
        setResult(null);

        const endpoint = selectedAttemptId
          ? `/api/tests/${encodeURIComponent(testId)}/result/${encodeURIComponent(selectedAttemptId)}`
          : `/api/tests/${encodeURIComponent(testId)}/result`;

        const response = await apiClient.get(endpoint, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const resultData = response.data?.data;

        if (resultData) {
          if (!matchesRequestedAttempt(selectedAttemptId, resultData.attemptId))
            throw new Error("The returned result belongs to another attempt");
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

              const { positive: rawMarks, negative: rawNegativeMarks } =
                getRecordedMarking(q, resultData);

              return {
                ...mapped,
                originalIndex: index + 1,
                userAnswer: rawUserAns,
                isMarked: q.isMarked ?? q.is_marked ?? false,
                isCorrect:
                  q.isCorrect ??
                  q.is_correct ??
                  ansFromList?.isCorrect ??
                  ansFromList?.is_correct,
                selectedOptionId:
                  q.selectedOptionId ??
                  q.selected_option_id ??
                  ansFromList?.selectedOptionId ??
                  ansFromList?.selected_option_id ??
                  mapped.selectedOptionId,
                selectedOptionIds:
                  q.selectedOptionIds ??
                  q.selected_option_ids ??
                  ansFromList?.selectedOptionIds ??
                  ansFromList?.selected_option_ids ??
                  mapped.selectedOptionIds,
                correctOptionIds:
                  q.correctOptionIds ??
                  q.correct_option_ids ??
                  mapped.correctOptionIds,
                correctAnswer:
                  q.correctAnswer !== undefined
                    ? q.correctAnswer
                    : q.correct !== undefined
                      ? q.correct
                      : q.correct_option !== undefined
                        ? q.correct_option
                        : mapped.correctAnswer,
                timeTaken: Number(rawTime || 0),
                timeSpent: Number(rawTime || 0),
                marks: rawMarks,
                negativeMarks: rawNegativeMarks,
                marksObtained: readRecordedNumber(
                  q.marksObtained,
                  q.marks_obtained,
                  q.marksAwarded,
                  q.marks_awarded,
                  ansFromList?.marksObtained,
                  ansFromList?.marksAwarded,
                ),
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

            if (
              readRecordedNumber(resultData.score) === null &&
              resultData.questions.length
            ) {
              const saved = resultData.questions.map((q) =>
                getRecordedQuestionScore(q, resultData, {
                  skipped: isSkippedQuestion(q),
                  correct: isCorrectQuestion(q),
                }),
              );
              if (saved.every((value) => value !== null)) {
                resultData.score = Number(
                  saved.reduce((total, value) => total + value, 0).toFixed(2),
                );
              }
            }
          }
          setResult(resultData);
        } else {
          setError("Test result not found");
        }
      } catch (err) {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setError(err.message || "Failed to load test result");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    if (testId && !invalidAttemptId) {
      setSubscriptionResolved(false);
      fetchResult();
      fetchSubscriptionStatus(controller.signal);
    } else {
      setLoading(false);
      setError(invalidAttemptId ? "Invalid attempt ID" : "Invalid test ID");
    }
    return () => controller.abort();
  }, [testId, seriesId, selectedAttemptId, invalidAttemptId, resultRetry]);

  useEffect(() => {
    if (!result || !subscriptionResolved) return undefined;
    const controller = new AbortController();
    const fetchLeaderboard = async () => {
      try {
        setLeaderboardLoading(true);
        const res = testId
          ? await apiClient.get("/api/leaderboards", {
              params: { testId },
              signal: controller.signal,
            })
          : null;
        if (controller.signal.aborted) return;
        setLeaderboardEntries(
          normalizeLeaderboardPayload(res, result, isProUser),
        );
      } catch (err) {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setLeaderboardEntries(
          normalizeLeaderboardPayload(null, result, isProUser),
        );
      } finally {
        if (!controller.signal.aborted) setLeaderboardLoading(false);
      }
    };
    fetchLeaderboard();
    return () => {
      controller.abort();
    };
  }, [testId, seriesId, result, isProUser, subscriptionResolved]);

  const fetchSubscriptionStatus = async (signal) => {
    try {
      const response = await apiClient.get("/api/subscriptions/status", {
        signal,
      });
      if (!signal?.aborted) setIsProUser(response.data.isProUser || false);
    } catch (err) {
      if (axios.isCancel(err)) return;
    } finally {
      if (!signal?.aborted) setSubscriptionResolved(true);
    }
  };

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

  const sectionPathRollup = useMemo(
    () => buildSectionPathRollup(result),
    [result],
  );

  const sectionSubjectRollup = useMemo(
    () => buildSectionSubjectRollup(result),
    [result],
  );

  const calculatedCorrect = useMemo(
    () => questions.filter((q) => isCorrectQuestion(q)).length,
    [questions],
  );
  const calculatedWrong = useMemo(
    () =>
      questions.filter((q) => isWrongQuestion(q, result?.isLiveLocked === true))
        .length,
    [questions, result?.isLiveLocked],
  );
  const calculatedSkipped = useMemo(
    () => questions.filter((q) => isSkippedQuestion(q)).length,
    [questions],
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
        // Average speed per attempted question when per-question times exist
        const avgSecSpeed =
          data.hasPerQuestionTimes && attempted > 0
            ? Math.round(data.attemptedTimeSpent / attempted)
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
          score:
            data.hasMissing && !data._scoreRecordedCount ? null : data.score,
          maxScore:
            data.hasMissing && !data._maxScoreRecordedCount
              ? null
              : data.maxScore,
          hasMissing: Boolean(data.hasMissing),
          timeSpent: data.timeSpent,
          avgSpeed: avgSecSpeed,
          positiveMarks: data.positiveMarks,
          negativeMarks: data.negativeMarks,
        };
      }),
    [subjectBreakdown, result],
  );

  const topicWeakStrength = useMemo(() => {
    if (!questions || questions.length === 0) {
      return { buckets: [], hasTopicTags: false };
    }

    const hasTopicTags = questions.some((q) =>
      Boolean(q.topic || q.chapter || q.subtopic),
    );
    const map = new Map();

    questions.forEach((q, idx) => {
      const sectionName = q.section || q.subject || "General";
      const label = hasTopicTags
        ? String(
            q.topic ||
              q.chapter ||
              q.subtopic ||
              `Uncategorized (${sectionName})`,
          ).trim()
        : sectionName;

      if (!map.has(label)) {
        map.set(label, {
          name: label,
          section: sectionName,
          total: 0,
          correct: 0,
          wrong: 0,
          unattempted: 0,
          questionPills: [],
        });
      }

      const bucket = map.get(label);
      bucket.total += 1;

      const status = isSkippedQuestion(q)
        ? "skipped"
        : result?.isLiveLocked === true
          ? "attempted"
          : isCorrectQuestion(q)
            ? "correct"
            : "wrong";

      if (status === "correct") bucket.correct += 1;
      else if (status === "wrong") bucket.wrong += 1;
      else bucket.unattempted += 1;

      bucket.questionPills.push({
        index: q.originalIndex || idx + 1,
        status,
      });
    });

    const buckets = Array.from(map.values()).map((b) => {
      const attempted = b.correct + b.wrong;
      return {
        ...b,
        accuracy: attempted > 0 ? Math.round((b.correct / attempted) * 100) : 0,
      };
    });

    return { buckets, hasTopicTags };
  }, [questions, result?.isLiveLocked]);

  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading Test Result"
        className="min-h-screen flex flex-col bg-[#F5F7FB] dark:bg-slate-950 relative"
      >
        <Helmet>
          <title>Test Result | Trstprep</title>
          <meta
            name="description"
            content="View your test results, score analysis, and performance on Trstprep."
          />
        </Helmet>
        <span className="sr-only">Loading results...</span>

        {/* Top Bar Skeleton */}
        <div className="shrink-0 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border-b border-indigo-900/40 min-h-[4.25rem] sm:min-h-[4.5rem] py-3 px-4 md:px-6 flex items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0 flex-1 max-w-md">
            <div className="h-5 w-52 max-w-full rounded bg-white/15 skeleton-enhanced opacity-45" />
            <div className="h-3 w-40 rounded bg-white/10 skeleton-enhanced opacity-30 hidden sm:block" />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="h-9 w-24 rounded-xl bg-white/10 skeleton-enhanced opacity-40" />
            <div className="hidden sm:block h-9 w-36 rounded-xl bg-white/10 skeleton-enhanced opacity-40" />
            <div className="hidden sm:block h-9 w-32 rounded-xl bg-white/15 skeleton-enhanced opacity-45" />
          </div>
        </div>

        {/* Mobile/Tablet Tabs Skeleton */}
        <div className="lg:hidden shrink-0 bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 px-3 py-2">
          <div className="grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
            {[1, 2, 3].map((tab) => (
              <div key={tab} className="h-8 rounded-lg skeleton-enhanced" />
            ))}
          </div>
        </div>

        <div className="flex-1 relative">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(rgba(100,116,139,0.22)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(148,163,184,0.14)_1px,transparent_1px)] [background-size:18px_18px]"
          />

          <div className="relative z-10 max-w-7xl w-full mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-6 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
            <main className="lg:col-span-8 min-w-0 w-full space-y-5 sm:space-y-6">
              {/* Hero Score Card Skeleton */}
              <div className="bg-white/95 dark:bg-slate-900 rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-6 shadow-sm space-y-4">
                <div className="flex items-center gap-4 sm:gap-6">
                  {committedReceipt ? (
                    <div
                      className="w-24 h-24 sm:w-36 sm:h-36 rounded-full border-4 border-emerald-500 flex flex-col items-center justify-center shrink-0"
                      aria-label="Confirmed score"
                    >
                      <span className="text-2xl sm:text-4xl font-bold text-slate-900 dark:text-slate-100">
                        {committedReceipt.score}
                      </span>
                      <span className="text-sm text-slate-500 dark:text-slate-400">
                        / {committedReceipt.totalMarks}
                      </span>
                    </div>
                  ) : (
                    <div className="w-24 h-24 sm:w-36 sm:h-36 rounded-full skeleton-enhanced shrink-0" />
                  )}
                  <div className="flex-1 min-w-0 space-y-2.5">
                    {committedReceipt ? (
                      <h1 className="text-base sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                        {committedReceipt.title}
                      </h1>
                    ) : (
                      <div className="h-6 sm:h-7 w-3/4 max-w-md rounded-lg skeleton-enhanced" />
                    )}
                    <div className="flex flex-wrap gap-2">
                      <div className="h-8 w-28 rounded-xl skeleton-enhanced" />
                      <div className="h-8 w-28 rounded-xl skeleton-enhanced" />
                      <div className="h-8 w-32 rounded-xl skeleton-enhanced" />
                    </div>
                  </div>
                </div>
                {committedReceipt ? (
                  <>
                    <p
                      role="status"
                      className="text-sm font-semibold text-emerald-700 dark:text-emerald-400"
                    >
                      Submission confirmed. Loading detailed analysis…
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-3">
                      {[
                        [
                          "Attempted",
                          `${committedReceipt.correct + committedReceipt.wrong}/${committedReceipt.totalQuestions}`,
                        ],
                        ["Correct", committedReceipt.correct],
                        ["Wrong", committedReceipt.wrong],
                        ["Accuracy", `${committedReceipt.accuracy}%`],
                        [
                          committedReceipt.answeringTimeSeconds == null
                            ? "Elapsed Time"
                            : "Answering Time",
                          formatDuration(
                            committedReceipt.answeringTimeSeconds ??
                              committedReceipt.elapsedTimeSeconds,
                          ),
                        ],
                      ].map(([label, value]) => (
                        <div
                          key={label}
                          className="rounded-xl border border-slate-200 dark:border-slate-700 p-3"
                        >
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {label}
                          </p>
                          <p className="text-lg font-bold text-slate-900 dark:text-slate-100">
                            {value}
                          </p>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="h-10 w-full rounded-xl skeleton-enhanced" />
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-3">
                      {[1, 2, 3, 4, 5].map((kpi) => (
                        <div
                          key={kpi}
                          className="h-16 sm:h-20 rounded-xl sm:rounded-2xl skeleton-enhanced"
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>

              {/* Scorecard Section Skeleton */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-3 shadow-sm">
                <div className="flex justify-between items-center">
                  <div className="h-5 w-44 rounded skeleton-enhanced" />
                  <div className="h-6 w-20 rounded-lg skeleton-enhanced" />
                </div>
                {[1, 2, 3, 4].map((row, idx) => (
                  <div
                    key={row}
                    style={{ "--card-index": idx }}
                    className="card-enter h-11 w-full rounded-xl skeleton-enhanced"
                  />
                ))}
              </div>
            </main>

            {/* Right Column Skeleton (Cutoff before Rank) */}
            <aside className="hidden lg:flex lg:col-span-4 flex-col gap-5 w-full min-w-0">
              <div className="h-36 w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 skeleton-enhanced" />
              <div className="h-28 w-full rounded-2xl skeleton-enhanced" />
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-2.5">
                {[1, 2, 3, 4, 5].map((item, idx) => (
                  <div
                    key={item}
                    style={{ "--card-index": idx }}
                    className="card-enter h-12 rounded-xl skeleton-enhanced"
                  />
                ))}
              </div>
            </aside>
          </div>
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
              {committedReceipt ? "Submission saved" : "Result Not Found"}
            </h2>
            <p className="text-gray-500 dark:text-gray-400 mb-4 text-sm">
              {committedReceipt
                ? "Your submission was confirmed. Detailed analysis could not load. Retry loading it without submitting again."
                : error || "Test may not have been submitted properly."}
            </p>
            <div className="flex gap-2 justify-center">
              <Link
                to={seriesBackLink}
                className="px-4 py-2 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium"
              >
                Back
              </Link>
              {committedReceipt ? (
                <button
                  type="button"
                  onClick={() => setResultRetry((n) => n + 1)}
                  className="px-4 py-2 bg-brand-start text-white rounded-lg text-sm font-medium"
                >
                  Retry loading result
                </button>
              ) : (
                <Link
                  to={`/${seriesId || result?.seriesSlug || "pyp"}/tests/${testId}/instructions`}
                  className="px-4 py-2 bg-brand-start text-white rounded-lg text-sm font-medium"
                >
                  Take Test
                </Link>
              )}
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

  const handleSolutionMode = (
    initialQuestionIndex = null,
    initialFilter = null,
  ) => {
    const seriesSlug = result?.seriesSlug || seriesId || "pyp";
    const targetTestId = result?.testId || result?.id || testId;
    const reviewAttemptId = selectedAttemptId ?? result?.attemptId;
    navigate(
      reviewHref(`/${seriesSlug}/tests/${targetTestId}/review`, {
        attemptId: reviewAttemptId,
        initialQuestionIndex,
        initialFilter,
      }),
      {
        state: {
          reviewMode: true,
          solutionMode: true,
          attemptId: reviewAttemptId,
          reviewOwnerId: ownerId,
          ...(Number.isInteger(initialQuestionIndex) &&
          initialQuestionIndex >= 0
            ? { initialQuestionIndex }
            : {}),
          ...(initialFilter ? { initialFilter } : {}),
          resultData: {
            ...result,
            testTitle: result.testTitle || "Test Review",
            questions: questions.map((q) => {
              const userAns = q.userAnswer;
              const isSkipped = isAttemptAnswerBlank(q, userAns);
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
                correctOptionId: q.correctOptionId ?? q.correct_option_id,
                correct_option_id: q.correct_option_id ?? q.correctOptionId,
                correctOptionIds: q.correctOptionIds ?? q.correct_option_ids,
                correctAnswer: q.correctAnswer,
                correct_answer: q.correct_answer ?? q.correctAnswer,
                answer: q.answer,
                explanation: q.explanation,
                passage: q.passage,
                passageHi: q.passageHi ?? q.passage_hi,
                passageTitle: q.passageTitle,
                passageId: q.passageId,
                directions: q.directions,
                directionsHi: q.directionsHi ?? q.directions_hi,
                targetSeconds: q.targetSeconds,
                speedTip: q.speedTip,
                predictedWeight: q.predictedWeight,
                method: q.method,
                trap: q.trap,
                section: q.section || q.subject || "General",
                sectionPath: q.sectionPath ?? q.section_path,
                subject: q.subject || q.section || "General",
                difficulty: q.difficulty || "Medium",
                topic: q.topic || "General",
                userAnswer: isSkipped ? null : userAns,
                selectedOptionId: isSkipped ? null : q.selectedOptionId,
                selectedOptionIds: isSkipped ? null : q.selectedOptionIds,
                type: q.type,
                questionType: q.questionType ?? q.type,
                optionIds: q.optionIds,
                questionNumber: q.questionNumber,
                isCorrect: q.isCorrect ?? q.is_correct,
                isMarked: q.isMarked ?? q.is_marked ?? false,
                marks: q.marks,
                negativeMarks: q.negativeMarks,
                marksObtained: q.marksObtained,
                marksAwarded: q.marksAwarded,
                isPartial: q.isPartial,
                communityStats: q.communityStats,
                avgTime: q.avgTime,
                timeTaken: q.timeTaken || q.timeSpent || 0,
                timeSpent: q.timeSpent || q.timeTaken || 0,
              };
            }),
          },
        },
      },
    );
  };

  const maxScore = getRecordedMaxScore(result);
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

  // Section Scorecard data with high-precision analytics
  const formatScoreValue = (val) => {
    if (val === undefined || val === null || isNaN(val)) return "—";
    const num = Number(val);
    return Number.isInteger(num) ? num.toString() : num.toFixed(1);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FB] dark:bg-slate-950 relative page-transition">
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

      {/* ═══ STICKY TOP BAR (Sticky on desktop lg+, scrolls naturally on mobile < lg so Section+Filter row owns top-0 when scrolling) ═══ */}
      <div className="lg:sticky lg:top-0 shrink-0 h-[68px] sm:h-[72px] bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border-b border-indigo-900/40 text-white z-40 shadow-sm">
        <div className="max-w-7xl mx-auto h-full flex items-center justify-between px-3 sm:px-5 lg:px-6 gap-2">
          <div className="flex items-center gap-3 min-w-0 pr-2">
            <div className="min-w-0 flex-1">
              <h1
                className="text-sm md:text-lg font-black text-white truncate"
                title={result.testTitle || "Test Result"}
              >
                {result.testTitle || "Test Result"}
              </h1>
              <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider hidden sm:block">
                Performance Analysis &amp; Solutions
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 md:gap-2.5 flex-shrink-0">
            <Link
              to={seriesBackLink}
              data-testid="back-to-series-btn"
              aria-label="Back to Series"
              title="Back to Series"
              className="flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs md:text-sm font-bold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-all shadow-sm"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="xs:inline sm:hidden">Back</span>
              <span className="hidden sm:inline">Back to Series</span>
            </Link>
            <button
              type="button"
              data-testid="top-solution-btn"
              onClick={() => handleSolutionMode()}
              className="flex items-center gap-1.5 px-2.5 sm:px-3.5 py-2 text-xs md:text-sm font-bold text-sky-300 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-xl transition-all cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400 shrink-0" />
              <span className="sm:hidden">Solution</span>
              <span className="hidden sm:inline">Solutions &amp; Review</span>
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

      {/* ═══ MOBILE & TABLET TOP TABS (< lg — scrolls away when reading questions) ═══ */}
      <div
        data-testid="mobile-tabs-bar"
        className="lg:hidden shrink-0 h-[56px] flex items-center bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 px-3 z-30 shadow-xs"
      >
        <div className="w-full grid grid-cols-3 gap-1.5 bg-slate-100 dark:bg-slate-950/80 p-1 rounded-xl">
          <button
            type="button"
            data-testid="tab-analysis"
            onClick={() => handleMobileTabChange("analysis")}
            className={`flex items-center justify-center gap-1.5 py-2 px-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
              mobileTab === "analysis"
                ? "bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                mobileTab === "analysis"
                  ? "bg-indigo-600 text-white dark:bg-indigo-500"
                  : "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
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
                ? "bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                mobileTab === "solution"
                  ? "bg-indigo-600 text-white dark:bg-indigo-500"
                  : "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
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
                ? "bg-white dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                mobileTab === "leaderboard"
                  ? "bg-indigo-600 text-white dark:bg-indigo-500"
                  : "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
              }`}
            >
              3
            </span>
            <span className="truncate">Leaderboard</span>
          </button>
        </div>
      </div>

      {/* ═══ UNIFIED PAGE BODY (Scrolls seamlessly together; Left Analysis + Right Cutoff & Rank) ═══ */}
      <div className="flex-1 relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 bg-[radial-gradient(rgba(100,116,139,0.2)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(148,163,184,0.14)_1px,transparent_1px)] [background-size:18px_18px]"
        />

        <div
          data-testid="result-body-grid"
          className={`relative z-10 max-w-7xl w-full mx-auto pb-24 lg:pb-10 grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start ${
            mobileTab !== "analysis"
              ? "px-0 sm:px-5 lg:px-6 pt-0 lg:pt-6"
              : "px-3 sm:px-5 lg:px-6 py-4 sm:py-6"
          }`}
        >
          {/* ── LEFT / MAIN COLUMN ── */}
          <main className="lg:col-span-8 min-w-0 w-full">
            {/* Analysis Sections */}
            <div
              className={
                mobileTab !== "analysis"
                  ? "hidden lg:block space-y-5 sm:space-y-6"
                  : "space-y-5 sm:space-y-6"
              }
            >
              {/* ── Section 1: Overall Performance Summary ── */}
              <section data-section-id="score" className="w-full min-w-0">
                <div className="relative bg-gradient-to-br from-indigo-50/90 via-white to-sky-50/75 dark:from-slate-900 dark:via-indigo-950/90 dark:to-slate-900 rounded-2xl sm:rounded-3xl border border-indigo-200/70 dark:border-indigo-900/50 p-3.5 sm:p-5 md:p-6 overflow-hidden shadow-sm transition-all duration-300">
                  {/* Soft Ambient Glow & Dot Background Effects */}
                  <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
                    <div className="absolute -top-32 -left-32 w-80 h-80 bg-indigo-400/12 dark:bg-indigo-500/15 rounded-full blur-3xl" />
                    <div className="absolute -bottom-32 -right-32 w-80 h-80 bg-teal-400/12 dark:bg-teal-500/15 rounded-full blur-3xl" />
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-[radial-gradient(rgba(99,102,241,0.14)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(148,163,184,0.14)_1px,transparent_1px)] [background-size:18px_18px]"
                    />
                  </div>

                  {/* Top Row: Left Marks Dial + Right Test Name, Rank, Percentile, Badge */}
                  <div className="relative z-10 flex flex-row items-center gap-3 sm:gap-6 text-left">
                    {/* Score Dial / Marks Display (Left Side) */}
                    <div className="relative w-20 h-20 sm:w-36 sm:h-36 md:w-40 md:h-40 flex-shrink-0 bg-white dark:bg-slate-900 rounded-full p-1.5 sm:p-2.5 shadow-md border-2 border-indigo-200 dark:border-indigo-800/80">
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
                          {formatScoreValue(result.score)}
                        </span>
                        <span className="text-[9px] sm:text-[11px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-widest mt-0.5">
                          / {maxScore ?? "—"}
                        </span>
                      </div>
                    </div>

                    {/* Right Side: Overall Performance Summary + Larger Standing Cards */}
                    <div className="flex-1 min-w-0 flex flex-col justify-center space-y-2 sm:space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                          Overall Performance Summary
                        </span>
                        <div
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full ${perfBadge.bg} ${perfBadge.text} text-[10px] sm:text-xs font-black shadow-2xs`}
                        >
                          <BadgeIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5" />{" "}
                          {perfBadge.label}
                        </div>
                        {attemptDelta !== null && (
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] sm:text-xs font-black ${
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

                      <h2 className="text-sm sm:text-lg md:text-xl font-black text-slate-900 dark:text-white leading-tight line-clamp-2 sm:line-clamp-none">
                        <MathRenderer
                          text={sanitizeHtml(
                            getLocalizedField(
                              result.testTitle || "Test Completed!",
                              language,
                            ),
                          )}
                        />
                      </h2>

                      <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 pt-0.5">
                        {/* Rank Badge (Larger Standing Card) */}
                        {Number(result.rank) > 0 ? (
                          <div className="inline-flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-black bg-amber-400/20 text-amber-900 dark:text-amber-100 border border-amber-300 dark:border-amber-600 shadow-xs tabular-nums">
                            <Trophy className="w-4 h-4 text-amber-500 shrink-0" />
                            <span>
                              Rank {result.rank}
                              {result.totalParticipants
                                ? ` / ${result.totalParticipants.toLocaleString()}`
                                : ""}
                            </span>
                          </div>
                        ) : null}

                        {/* Category Rank (Larger Standing Card) */}
                        {Number(result.categoryRank) > 0 && (
                          <div className="inline-flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-black bg-purple-100/90 dark:bg-purple-900/45 text-purple-900 dark:text-purple-100 border border-purple-200 dark:border-purple-700 shadow-xs tabular-nums">
                            <Award className="w-4 h-4 text-purple-600 dark:text-purple-300 shrink-0" />
                            <span>
                              Cat. Rank {result.categoryRank}
                              {result.categoryParticipants
                                ? ` / ${result.categoryParticipants.toLocaleString()}`
                                : ""}
                            </span>
                          </div>
                        )}

                        {/* Percentile Standing Card (Larger) */}
                        {result.percentile != null &&
                          Number.isFinite(Number(result.percentile)) && (
                            <div className="inline-flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl text-xs sm:text-sm font-black bg-indigo-100/90 dark:bg-indigo-500/20 text-indigo-900 dark:text-indigo-100 border border-indigo-200 dark:border-indigo-400/35 shadow-xs tabular-nums">
                              <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-300 shrink-0" />
                              <span>
                                {Number(result.percentile).toFixed(1)}%ile{" "}
                                {result.isCalibrated ? "(Calibrated)" : ""}
                              </span>
                            </div>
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

                  {/* 5 KPI Cards/Buttons: Attempted, Correct, Wrong, Accuracy, Time Taken */}
                  <div className="relative z-10 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-3 mt-3 sm:mt-4">
                    <button
                      type="button"
                      data-testid="kpi-attempted-btn"
                      onClick={() => jumpToStatusFilter("attempted")}
                      style={{ "--card-index": 0 }}
                      className="card-enter card-hover-lift cursor-card bg-white/90 dark:bg-slate-800/90 backdrop-blur-md rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 border border-cyan-200/80 dark:border-cyan-800/60 hover:border-cyan-400 shadow-2xs text-center sm:text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      title="Click to inspect attempted questions"
                    >
                      <p className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate flex items-center gap-1 justify-center sm:justify-start">
                        <CheckSquare
                          className="w-3 h-3 text-cyan-500"
                          aria-hidden="true"
                        />
                        Attempted
                      </p>
                      <p className="text-sm sm:text-lg md:text-xl font-black text-cyan-600 dark:text-cyan-400 mt-0.5 tabular-nums">
                        {correctCount + wrongCount}
                        <span className="text-[10px] sm:text-xs text-slate-400 font-medium">
                          /{totalQuestions}
                        </span>
                      </p>
                    </button>

                    <button
                      type="button"
                      data-testid="kpi-correct-btn"
                      onClick={() => jumpToStatusFilter("correct")}
                      style={{ "--card-index": 1 }}
                      className="card-enter card-hover-lift cursor-card bg-white/90 dark:bg-slate-800/90 backdrop-blur-md rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 border border-indigo-100 dark:border-slate-700/70 hover:border-emerald-300 shadow-2xs text-center sm:text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      title="Click to inspect correct questions"
                    >
                      <p className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate flex items-center gap-1 justify-center sm:justify-start">
                        <CheckCircle
                          className="w-3 h-3 text-emerald-500"
                          aria-hidden="true"
                        />
                        Correct
                      </p>
                      <p className="text-sm sm:text-lg md:text-xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">
                        {correctCount}
                        <span className="text-[10px] sm:text-xs text-slate-400 font-medium">
                          /{totalQuestions}
                        </span>
                      </p>
                    </button>

                    <button
                      type="button"
                      data-testid="kpi-wrong-btn"
                      onClick={() => jumpToStatusFilter("wrong")}
                      style={{ "--card-index": 2 }}
                      className="card-enter card-hover-lift cursor-card bg-white/90 dark:bg-slate-800/90 backdrop-blur-md rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 border border-indigo-100 dark:border-slate-700/70 hover:border-rose-300 shadow-2xs text-center sm:text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                      title="Click to inspect wrong questions"
                    >
                      <p className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate flex items-center gap-1 justify-center sm:justify-start">
                        <XCircle
                          className="w-3 h-3 text-rose-500"
                          aria-hidden="true"
                        />
                        Wrong
                      </p>
                      <p className="text-sm sm:text-lg md:text-xl font-black text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">
                        {wrongCount}
                        <span className="text-[10px] sm:text-xs text-slate-400 font-medium">
                          /{totalQuestions}
                        </span>
                      </p>
                    </button>

                    <div
                      style={{ "--card-index": 3 }}
                      className="card-enter card-hover-lift cursor-card bg-white/90 dark:bg-slate-800/90 backdrop-blur-md rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 border border-indigo-100 dark:border-slate-700/70 shadow-2xs text-center sm:text-left"
                    >
                      <p
                        className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate flex items-center gap-1 justify-center sm:justify-start"
                        title="Accuracy"
                      >
                        <PieChart
                          className="w-3 h-3 text-amber-500"
                          aria-hidden="true"
                        />
                        Accuracy
                      </p>
                      <p
                        className={`text-sm sm:text-lg md:text-xl font-black mt-0.5 tabular-nums ${getAccuracyColor(overallAccuracy)}`}
                      >
                        {overallAccuracy.toFixed(1)}%
                      </p>
                    </div>

                    <div
                      style={{ "--card-index": 4 }}
                      className="col-span-2 sm:col-span-1 card-enter card-hover-lift cursor-card bg-white/90 dark:bg-slate-800/90 backdrop-blur-md rounded-xl sm:rounded-2xl p-2.5 sm:p-3.5 border border-indigo-100 dark:border-slate-700/70 shadow-2xs text-center sm:text-left"
                    >
                      <p
                        className="text-[10px] sm:text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider truncate flex items-center gap-1 justify-center sm:justify-start"
                        title={
                          result.answeringTimeSeconds != null
                            ? "Answering time, excluding the submit summary"
                            : "Time Taken"
                        }
                      >
                        <Clock
                          className="w-3 h-3 text-blue-500"
                          aria-hidden="true"
                        />
                        {result.answeringTimeSeconds != null
                          ? "Answering Time"
                          : "Time Taken"}
                      </p>
                      <p
                        className="text-sm sm:text-lg md:text-xl font-black text-blue-600 dark:text-blue-400 mt-0.5 truncate tabular-nums"
                        title={formatDuration(
                          result.answeringTimeSeconds ??
                            result.timeSpent ??
                            result.timeTaken,
                        )}
                      >
                        {formatDuration(
                          result.answeringTimeSeconds ??
                            result.timeSpent ??
                            result.timeTaken,
                        )}
                      </p>
                    </div>
                  </div>
                </div>
              </section>

              {/* ── Mobile & Tablet Cutoff Status (< lg only, after Performance Summary) ── */}
              <div data-testid="mobile-cutoff-wrapper" className="lg:hidden">
                <CutoffBenchmarkCard result={result} />
              </div>

              {/* ── Section 2: Section-Wise Scorecard ── */}
              <SectionWiseScorecard
                subjectBreakdown={subjectBreakdown}
                sectionPathRollup={sectionPathRollup}
                sectionSubjectRollup={sectionSubjectRollup}
                subjectAccuracies={subjectAccuracies}
                formatScoreValue={formatScoreValue}
                formatTime={formatDuration}
                totalQuestions={totalQuestions}
                correctCount={correctCount}
                wrongCount={wrongCount}
                skippedCount={skippedCount}
                overallAccuracy={overallAccuracy}
                result={result}
              />

              {/* ── Section 3: Your Weaknesses & Strengths ── */}
              <StrengthsAndWeaknessesSection
                buckets={topicWeakStrength.buckets}
                hasTopicTags={topicWeakStrength.hasTopicTags}
                onJumpToQuestion={jumpToSolutionQuestion}
              />

              {/* ── Section 4: Rank Predictor ── */}
              <RankPredictorCard result={result} maxScore={maxScore} />

              {/* ── Section 5: Compare with Topper & Cohort Avg ── */}
              <TopperComparisonSection
                result={result}
                subjectAccuracies={subjectAccuracies}
                leaderboardEntries={leaderboardEntries}
                questions={questions}
                correctCount={correctCount}
                wrongCount={wrongCount}
                overallAccuracy={overallAccuracy}
                totalQuestions={totalQuestions}
                maxScore={maxScore}
                formatScoreValue={formatScoreValue}
                formatTime={formatDuration}
              />

              {/* ── Mobile & Tablet Distributions (< lg only) ── */}
              <div
                data-testid="mobile-distributions-wrapper"
                className="lg:hidden"
              >
                <DistributionChartsSection
                  result={result}
                  subjectAccuracies={subjectAccuracies}
                  leaderboardEntries={leaderboardEntries}
                  questions={questions}
                  correctCount={correctCount}
                  wrongCount={wrongCount}
                  skippedCount={skippedCount}
                  maxScore={maxScore}
                  formatScoreValue={formatScoreValue}
                />
              </div>

              {/* Mobile / Tablet Quick Jump Buttons (< lg) */}
              <div className="lg:hidden pt-3 pb-1 border-t border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => handleMobileTabChange("solution")}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-all cursor-pointer"
                >
                  <BookOpen className="w-4 h-4" /> View Solutions (Tab 2)
                </button>
                <button
                  type="button"
                  onClick={() => handleMobileTabChange("leaderboard")}
                  className="w-full py-3 px-4 rounded-xl bg-slate-800 dark:bg-slate-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm active:scale-95 transition-all cursor-pointer"
                >
                  <Trophy className="w-4 h-4 text-amber-400" /> View Leaderboard
                  (Tab 3)
                </button>
              </div>
            </div>

            {/* ── Solution Card (Mobile / Tablet Tab 2 only) ── */}
            <div
              data-testid="mobile-solution-wrapper"
              className={mobileTab !== "solution" ? "hidden" : "lg:hidden"}
            >
              {mobileTab === "solution" && (
                <TestMobileSolutionsCard
                  questions={questions}
                  sourceAttemptId={result?.attemptId ?? selectedAttemptId}
                  language={language}
                  avgQuestionTimeSec={(() => {
                    const rawTotalSec =
                      result.totalTime != null && Number(result.totalTime) > 0
                        ? Number(result.totalTime)
                        : result.duration != null && Number(result.duration) > 0
                          ? Number(result.duration) * 60
                          : 0;
                    return totalQuestions > 0 && rawTotalSec > 0
                      ? Math.max(10, Math.round(rawTotalSec / totalQuestions))
                      : 36;
                  })()}
                />
              )}
            </div>

            {/* ── Leaderboard (Mobile / Tablet Tab 3 only — NOT rendered at PC bottom) ── */}
            <div
              data-testid="mobile-leaderboard-wrapper"
              className={mobileTab !== "leaderboard" ? "hidden" : "lg:hidden"}
            >
              <TestLeaderboardTab
                testId={testId}
                seriesId={seriesId}
                result={result}
                isProUser={isProUser}
                prefetchedEntries={leaderboardEntries}
                prefetchedLoading={leaderboardLoading}
              />
            </div>
          </main>

          {/* ── DESKTOP RIGHT COLUMN (Scrolls with page: Cutoff first, then Rank & Top Rankers) ── */}
          <aside
            data-testid="desktop-right-column"
            className="hidden lg:flex lg:col-span-4 flex-col gap-5 w-full min-w-0"
          >
            <CutoffBenchmarkCard compact result={result} />

            <TestRightRankSidebar
              result={result}
              leaderboardEntries={leaderboardEntries}
              leaderboardLoading={leaderboardLoading}
              maxScore={maxScore}
              formatScoreValue={formatScoreValue}
            />

            <DistributionChartsSection
              result={result}
              subjectAccuracies={subjectAccuracies}
              leaderboardEntries={leaderboardEntries}
              questions={questions}
              correctCount={correctCount}
              wrongCount={wrongCount}
              skippedCount={skippedCount}
              maxScore={maxScore}
              formatScoreValue={formatScoreValue}
            />
          </aside>
        </div>
      </div>

      {/* ═══ REATTEMPT CONFIRMATION MODAL ═══ */}
      {showReattemptModal && (
        <DialogSurface
          label="Reattempt This Test?"
          onDismiss={() => setShowReattemptModal(false)}
          className="fixed inset-0 bg-slate-900/60 backdrop-blur-2xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-200"
        >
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
                  {formatScoreValue(result?.score ?? 0)}
                  {maxScore != null
                    ? ` / ${maxScore} (${Math.max(0, Math.round(scorePct))}%)`
                    : ""}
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
                attemptId={selectedAttemptId ?? result?.attemptId}
                isProUser={isProUser}
                seriesId={result?.seriesSlug || seriesId}
              />
            </div>

            <div className="flex gap-3">
              <button
                data-dialog-initial-focus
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
        </DialogSurface>
      )}

      {/* ═══ MOBILE FLOATING ACTION BUBBLE ═══ */}
      <div className="lg:hidden fixed bottom-6 right-4 z-50">
        {showMobileActions && (
          <div className="mb-3 flex flex-col items-end space-y-2 animate-in fade-in slide-in-from-bottom-2 duration-200">
            <button
              onClick={() => {
                setShowMobileActions(false);
                handleSolutionMode();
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
          type="button"
          aria-label={
            showMobileActions ? "Close quick actions" : "Open quick actions"
          }
          aria-expanded={showMobileActions}
          onClick={() => setShowMobileActions(!showMobileActions)}
          className="w-12 h-12 bg-slate-900 text-white rounded-full shadow-2xl flex items-center justify-center border border-slate-700 active:scale-95 transition-all cursor-pointer"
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
