import { similarPracticeHref } from "../../shared/utils/similarPractice.js";
import { shouldSkipExamShortcut } from "../../shared/utils/examKeyboard.js";
import {
  isAttemptAnswerBlank,
  matchesTypedAnswer,
  getAttemptQuestionType,
  serializeAttemptAnswers,
  toggleMsqOption,
} from "../../shared/utils/attemptAnswers.js";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
  Suspense,
  lazy,
} from "react";
import { logger } from "@trstprep/shared-config";
import { claimFreshAttemptHandoff } from "../../shared/utils/attemptStartHandoff.js";
import {
  readReviewNavigation,
  reviewHref,
  withResultAttempt,
  matchesRequestedAttempt,
} from "../../shared/utils/resultNavigation.js";
import {
  useParams,
  useNavigate,
  useLocation,
  useNavigationType,
  Navigate,
} from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Helmet } from "react-helmet-async";
import { toast } from "react-hot-toast";
import {
  apiClient,
  isCancel,
  getTestById,
  getAttemptQuestions,
  bookmarksAPI,
  dataService,
} from "../../shared/lib/dataService";
import { sendAutosaveBeacon } from "../../shared/lib/autosaveBeacon.js";
import { clearDashboardCache } from "../../shared/lib/dashboardCache";
import Telemetry from "../../shared/lib/telemetry";
import { formatTime } from "../../shared/lib/format.js";
import { readRecordedNumber } from "../../shared/lib/questionUtils.js";
import { useAuth } from "../../shared/providers/AuthContext";
// M25: code-split the heavy, conditionally-shown panels out of the main
// TestInterface chunk so they're only fetched when the user actually opens
// them (notes / discussions).
const QuestionNotes = lazy(
  () => import("../../shared/components/QuestionNotes"),
);
const QuestionDiscussions = lazy(
  () => import("../../shared/components/QuestionDiscussions"),
);
import { useAdaptiveDifficulty } from "../../shared/hooks/useAdaptiveDifficulty";
import QuestionPalette from "./QuestionPalette";
import SubmitSummaryModal from "./components/SubmitSummaryModal";
import ImageZoomModal from "./components/ImageZoomModal";
import TestTimerHeader from "./components/TestTimerHeader";
import SectionTabs from "./components/SectionTabs";
import QuestionViewer from "./components/QuestionViewer";
import TestBottomBar from "./components/TestBottomBar";
import { mapQuestionToFrontend } from "../../shared/types/index.js";
import {
  checkIsLive,
  normalizeTestQuestions,
} from "../../shared/utils/testClassification";
import { markCommittedResultReceipt } from "../../shared/utils/committedResultReceipt.js";
import { AlertCircle } from "lucide-react";
import { getErrorStatus, getErrorDetails } from "../../shared/lib/apiClient.js";

// Local offline buffer key for in-progress answers. Uses the URL param testId
// so it is stable and available at restore time (before numeric DB id resolves).
const ANSWERS_KEY = (id) => `trstprep_answers_${id}`;
const offlineScope = (owner, attempt) =>
  owner != null && attempt != null
    ? `v2:${encodeURIComponent(String(owner))}:${encodeURIComponent(String(attempt))}`
    : null;
const saveSeq = (value) =>
  Number.isSafeInteger(value) && value >= 0 ? value : null;
const timestampMs = (value) =>
  typeof value === "number" ? value : Date.parse(value ?? "");
const sameSnapshot = (a, b) => {
  if (!a?.answers || !b?.answers) return false;
  const keys = new Set([...Object.keys(a.answers), ...Object.keys(b.answers)]);
  return (
    [...keys].every(
      (key) =>
        JSON.stringify(a.answers[key] ?? null) ===
        JSON.stringify(b.answers[key] ?? null),
    ) &&
    JSON.stringify([...(a.markedForReview || [])].sort()) ===
      JSON.stringify([...(b.markedForReview || [])].sort())
  );
};
const AUTOSAVE_EDIT_DELAY_MS = 1200;
const OFFLINE_BUFFER_TTL_MS = 24 * 60 * 60 * 1000; // 24h — stale buffers are discarded

// Persist the current answer buffer to localStorage. Guarded so quota /
// private-mode failures never crash the test. On QuotaExceededError we evict
// the oldest trstprep_answers_* entry and retry once.
const persistLocalAnswers = (id, payload) => {
  try {
    const record = { ...payload, savedAt: Date.now() };
    localStorage.setItem(ANSWERS_KEY(id), JSON.stringify(record));
  } catch (e) {
    const isQuota = e?.name === "QuotaExceededError" || e?.code === 22;
    if (isQuota) {
      try {
        // Evict oldest answer buffer to free quota
        let oldestKey = null;
        let oldestTime = Infinity;
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k?.startsWith("trstprep_answers_") && k !== ANSWERS_KEY(id)) {
            try {
              const v = JSON.parse(localStorage.getItem(k) || "{}");
              if (v.savedAt && v.savedAt < oldestTime) {
                oldestTime = v.savedAt;
                oldestKey = k;
              }
            } catch {}
          }
        }
        if (oldestKey) localStorage.removeItem(oldestKey);
        // Retry once after eviction
        try {
          localStorage.setItem(
            ANSWERS_KEY(id),
            JSON.stringify({ ...payload, savedAt: Date.now() }),
          );
        } catch {}
      } catch {}
    }
    // storage unavailable — silently skip
  }
};

// Read the local answer buffer. Returns null on missing/garbage/expired input.
const readLocalAnswers = (id) => {
  try {
    const raw = localStorage.getItem(ANSWERS_KEY(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Expire stale buffers (e.g. abandoned test days ago) — prevents
    // resurrecting outdated answers after a long gap.
    if (
      parsed?.savedAt &&
      Date.now() - parsed.savedAt > OFFLINE_BUFFER_TTL_MS
    ) {
      try {
        localStorage.removeItem(ANSWERS_KEY(id));
      } catch {}
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const clearLocalAnswers = (id) => {
  try {
    localStorage.removeItem(ANSWERS_KEY(id));
  } catch {
    // storage unavailable — silently skip
  }
};

const resolveCorrectIndex = (q) => {
  if (!q) return null;
  const raw =
    q.correctOption ??
    q.correct_option ??
    q.correct_option_id ??
    q.correctOptionId ??
    q.correctAnswer ??
    q.correct_answer ??
    q.correct ??
    q.answer;

  const opts = Array.isArray(q.options)
    ? q.options
    : Array.isArray(q.options?.en)
      ? q.options.en
      : [];

  if (Array.isArray(opts)) {
    const explicitIdx = opts.findIndex(
      (opt) =>
        opt &&
        typeof opt === "object" &&
        (opt.isCorrect === true ||
          opt.is_correct === true ||
          opt.correct === true),
    );
    if (explicitIdx >= 0) return explicitIdx;
  }

  if (raw === undefined || raw === null || raw === "") return null;

  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }

  const str = String(raw).trim();
  if (/^[0-9]+$/.test(str)) {
    return Number.parseInt(str, 10);
  }

  // Single letter "A", "B", "C", "D"
  if (/^[A-Za-z]$/.test(str)) {
    return str.toUpperCase().charCodeAt(0) - 65;
  }

  // Match by option text or key
  if (Array.isArray(opts)) {
    const matchIdx = opts.findIndex((opt) => {
      if (!opt) return false;
      if (typeof opt === "string") return opt.trim() === str;
      return (
        opt.text?.trim() === str ||
        opt.en?.trim() === str ||
        opt.key?.trim()?.toUpperCase() === str.toUpperCase() ||
        opt.value?.trim() === str ||
        String(opt.id) === str
      );
    });
    if (matchIdx >= 0) return matchIdx;
  }

  return null;
};

const normalizeAnswerIndex = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const normalized = String(value).trim();
  if (/^[A-Za-z]$/.test(normalized)) {
    return normalized.toUpperCase().charCodeAt(0) - 65;
  }
  if (/^-?\d+(\.\d+)?$/.test(normalized)) return Number(normalized);
  return null;
};

const isReviewAnswerCorrect = (question, answer) => {
  if (answer === undefined || answer === null || answer === "") return false;

  const rawCorrect =
    question?.correctOption ??
    question?.correct_option ??
    question?.correct_option_id ??
    question?.correctOptionId ??
    question?.correctAnswer ??
    question?.correct_answer ??
    question?.correct ??
    question?.answer;

  const typedMatch = matchesTypedAnswer(question, answer, rawCorrect);
  if (typedMatch !== null) return typedMatch;

  if (Array.isArray(answer) || Array.isArray(rawCorrect)) {
    const selected = (Array.isArray(answer) ? answer : [answer])
      .map(normalizeAnswerIndex)
      .filter((value) => value !== null)
      .sort((a, b) => a - b);
    const correct = (Array.isArray(rawCorrect) ? rawCorrect : [rawCorrect])
      .map(normalizeAnswerIndex)
      .filter((value) => value !== null)
      .sort((a, b) => a - b);
    return (
      selected.length === correct.length &&
      selected.every((value, index) => value === correct[index])
    );
  }

  const selectedIndex = normalizeAnswerIndex(answer);
  const correctIndex = resolveCorrectIndex(question);
  return (
    selectedIndex !== null &&
    correctIndex !== null &&
    selectedIndex === correctIndex
  );
};

const normalizeReviewAnswer = (question, answer) => {
  if (question?.type === "msq" && Array.isArray(answer)) {
    return answer.map(normalizeAnswerIndex).filter((value) => value !== null);
  }
  if (["true-false", "numeric", "descriptive"].includes(question?.type))
    return answer;
  return normalizeAnswerIndex(answer) ?? answer;
};

const normalizeInitialReviewFilter = (rawFilter) => {
  if (!rawFilter) return ["all"];
  const allowed = new Set([
    "all",
    "attempted",
    "correct",
    "wrong",
    "skipped",
    "unattempted",
    "marked",
  ]);
  const list = Array.isArray(rawFilter) ? rawFilter : [rawFilter];
  const normalized = list
    .map((entry) => {
      const value = String(entry ?? "")
        .trim()
        .toLowerCase();
      if (value === "incorrect") return "wrong";
      return value;
    })
    .filter((value) => allowed.has(value));
  if (normalized.length === 0 || normalized.includes("all")) return ["all"];
  return Array.from(new Set(normalized));
};

const resolveSectionalTiming = (
  sourceTest,
  questionList,
  sectionalTimerParam,
) => {
  if (!sourceTest) {
    return { sectionalTimerEnabled: false, sectionTimeLimits: {} };
  }
  const configuredSections = Array.isArray(sourceTest.sections)
    ? sourceTest.sections
    : [];
  const questionSectionNames = [
    ...new Set((questionList || []).map((q) => q.section || "General")),
  ];
  const timingPolicy = sourceTest.timingPolicy || null;
  const policySectional =
    timingPolicy &&
    timingPolicy.mode !== "untimed" &&
    Boolean(timingPolicy.hasSectionalTiming);
  const useSectionalTimer =
    sectionalTimerParam === "on" ||
    (sectionalTimerParam !== "off" &&
      (policySectional ||
        Boolean(
          sourceTest.hasSectionalTiming ||
          sourceTest.has_sectional_timing ||
          sourceTest.sectionalTiming ||
          sourceTest.enableSectionalTiming,
        )));
  const sectionTimeLimits = {
    ...(useSectionalTimer && timingPolicy?.sectionAllotments
      ? timingPolicy.sectionAllotments
      : {}),
  };
  if (useSectionalTimer) {
    const testTotalMinutes = Number(sourceTest.duration) || 60;
    const fallbackMinutes =
      testTotalMinutes / Math.max(questionSectionNames.length, 1);
    questionSectionNames.forEach((sectionName) => {
      const config = configuredSections.find(
        (section) =>
          String(
            section.name || section.title || section.subject || "",
          ).toLowerCase() === String(sectionName).toLowerCase(),
      );
      const rawDuration = Number(config?.duration ?? config?.durationMinutes);
      const rawLimit = Number(config?.timeLimit ?? config?.time_limit);
      let secMinutes = null;
      if (rawDuration > 0 && rawDuration <= testTotalMinutes) {
        secMinutes = rawDuration;
      } else if (rawDuration >= 60) {
        secMinutes = Math.round(rawDuration / 60);
      } else if (rawLimit > 0) {
        secMinutes = rawLimit >= 60 ? Math.round(rawLimit / 60) : rawLimit;
      }
      const finalMinutes =
        secMinutes && secMinutes > 0 ? secMinutes : fallbackMinutes;
      // Round to whole seconds so fractional fallbackMinutes never leak decimals.
      if (sectionTimeLimits[sectionName] === undefined) {
        sectionTimeLimits[sectionName] = Math.round(finalMinutes * 60);
      }
    });
  }
  return {
    sectionalTimerEnabled: useSectionalTimer,
    sectionTimeLimits,
  };
};

export function readSectionDeadlines(
  snapshot,
  serverNow,
  receivedAt = Date.now(),
) {
  const offset = serverNow ? Date.parse(serverNow) - receivedAt : 0;
  return (Array.isArray(snapshot?.deadlines) ? snapshot.deadlines : []).map(
    (section) => {
      const deadline = Date.parse(section.deadlineAt);
      return {
        ...section,
        expiresLocallyAt: Number.isFinite(deadline)
          ? deadline - (Number.isFinite(offset) ? offset : 0)
          : null,
      };
    },
  );
}

export function findSectionDeadline(deadlines, label) {
  const key = String(label ?? "")
    .trim()
    .toLowerCase();
  return deadlines.find((entry) =>
    [entry.key, entry.name, entry.sectionId].some(
      (value) => value != null && String(value).trim().toLowerCase() === key,
    ),
  );
}

function TestInterface() {
  const location = useLocation();
  const { user } = useAuth();
  const review =
    Boolean(location.state?.reviewMode) ||
    location.pathname.endsWith("/review") ||
    location.pathname.startsWith("/test-review/");
  const selected = readReviewNavigation(location.search, location.state);
  if (
    review &&
    selected.attemptId &&
    !selected.invalid &&
    !new URLSearchParams(location.search).has("attemptId")
  ) {
    return (
      <Navigate
        replace
        to={
          reviewHref(location.pathname, {
            attemptId: selected.attemptId,
            initialQuestionIndex: selected.initialQuestionIndex,
            initialFilter: selected.initialFilter,
          }) + location.hash
        }
        state={location.state}
      />
    );
  }
  return (
    <TestInterfaceContent
      key={
        review
          ? JSON.stringify([
              location.pathname,
              location.search,
              location.key,
              user?.id ?? user?._id,
            ])
          : "assessment"
      }
    />
  );
}

function TestInterfaceContent() {
  const routeParams = useParams();
  const testId = routeParams.testId;
  const seriesId = routeParams.seriesSlug || routeParams.seriesId;
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const queryClient = useQueryClient();
  const { user, refreshUser } = useAuth();
  // Auto-detect /review route or explicit reviewMode in state
  const isReviewRoute =
    location.pathname.endsWith("/review") ||
    location.pathname.startsWith("/test-review/");
  const reviewMode = Boolean(location.state?.reviewMode) || isReviewRoute;
  const selectedReview = readReviewNavigation(location.search, location.state);
  const reviewOwner = user?.id ?? user?._id;
  // Preload only from the current account's successful navigation and matching
  // attempt. Copied/reopened URLs must pass the protected result API.
  const reviewResultData =
    reviewMode &&
    navigationType === "PUSH" &&
    selectedReview.attemptId &&
    !selectedReview.invalid &&
    reviewOwner != null &&
    String(reviewOwner) === String(location.state?.reviewOwnerId) &&
    String(location.state?.resultData?.attemptId) === selectedReview.attemptId
      ? location.state.resultData
      : null;
  const [reviewRetry, setReviewRetry] = useState(0);
  const sectionalTimerParam = new URLSearchParams(location.search).get(
    "sectionalTimer",
  );

  const preloadedQuestions = location.state?.preloadedQuestions;
  const preloadedTest = location.state?.preloadedTest;
  const preloadedAttemptData = location.state?.preloadedAttemptData;
  const preloadedQuestionAttemptId = location.state?.preloadedQuestionAttemptId;
  const preloadedQuestionsPinned = location.state?.preloadedQuestionsPinned;

  const initialQuestions = useMemo(() => {
    if (
      !reviewMode &&
      preloadedQuestionAttemptId &&
      String(preloadedQuestionAttemptId) ===
        String(preloadedAttemptData?.attemptId) &&
      Array.isArray(preloadedQuestions) &&
      preloadedQuestions.length > 0
    ) {
      return normalizeTestQuestions(
        preloadedQuestions.map((q) =>
          q?.text && typeof q.text === "object" && !Array.isArray(q.text)
            ? q
            : mapQuestionToFrontend(q),
        ),
        preloadedTest,
        { preserveOrder: preloadedQuestionsPinned },
      );
    }
    return [];
  }, [
    reviewMode,
    preloadedQuestions,
    preloadedTest,
    preloadedAttemptData?.attemptId,
    preloadedQuestionAttemptId,
    preloadedQuestionsPinned,
  ]);

  // State
  const [test, setTest] = useState(() => {
    if (!reviewMode && preloadedTest) {
      const { sectionalTimerEnabled, sectionTimeLimits } =
        resolveSectionalTiming(
          preloadedTest,
          initialQuestions,
          sectionalTimerParam,
        );
      return {
        ...preloadedTest,
        sectionTimeLimits,
        sectionalTimerEnabled,
      };
    }
    return null;
  });
  const [questions, setQuestions] = useState(() => initialQuestions);
  // Preloaded questions are not proof that the owning attempt and its local
  // journal are ready. A buffered/reloaded attempt may still need resume
  // validation; never accept answers before that initialization finishes.
  const [loading, setLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [currentQuestion, setCurrentQuestion] = useState(0);
  const [currentSection, setCurrentSection] = useState(
    () => initialQuestions[0]?.section || "",
  );
  const [answers, setAnswers] = useState(() => {
    if (
      preloadedAttemptData?.answers &&
      preloadedAttemptData.answers.length > 0
    ) {
      const restoredAnswers = {};
      preloadedAttemptData.answers.forEach((a) => {
        restoredAnswers[a.questionIndex] = a.selectedOption;
      });
      return restoredAnswers;
    }
    return {};
  });
  const [markedForReview, setMarkedForReview] = useState(() => {
    if (
      preloadedAttemptData?.markedForReview &&
      preloadedAttemptData.markedForReview.length > 0
    ) {
      return new Set(preloadedAttemptData.markedForReview);
    }
    return new Set();
  });
  const [visitedQuestions, setVisitedQuestions] = useState(() => {
    if (
      preloadedAttemptData?.answers &&
      preloadedAttemptData.answers.length > 0
    ) {
      const visited = new Set([0]);
      preloadedAttemptData.answers.forEach((a) => {
        visited.add(a.questionIndex);
      });
      return visited;
    }
    return new Set([0]);
  });
  const initialTimeLeftRef = useRef(null);
  if (initialTimeLeftRef.current === null) {
    if (!reviewMode && preloadedTest?.duration) {
      initialTimeLeftRef.current =
        preloadedAttemptData?.timeSpent > 0
          ? Math.max(
              0,
              (preloadedTest.duration || 60) * 60 -
                preloadedAttemptData.timeSpent,
            )
          : (Number(preloadedTest.duration) || 60) * 60;
    } else {
      initialTimeLeftRef.current = 0;
    }
  }
  const [frozenTimeLeft, setFrozenTimeLeft] = useState(
    () => initialTimeLeftRef.current,
  );
  const [timerEndTimeMs, setTimerEndTimeMs] = useState(null);
  const [isTimeExpired, setIsTimeExpired] = useState(false);
  const [sectionClockTick, setSectionClockTick] = useState(0);
  const timeLeftRef = useRef(initialTimeLeftRef.current);
  const [showPalette, setShowPalette] = useState(false);
  const [reviewFilter, setReviewFilter] = useState(() =>
    normalizeInitialReviewFilter(selectedReview.initialFilter),
  );
  const [language, setLanguage] = useState(() => {
    const saved = localStorage.getItem("trstprep_language");
    const lang = saved === "hi" ? "hi" : "en";
    document.documentElement.lang = lang;
    return lang;
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [attemptId, setAttemptId] = useState(
    () => preloadedAttemptData?.attemptId || null,
  );
  const [showPauseModal, setShowPauseModal] = useState(false);
  const [reattemptMode, setReattemptMode] = useState(false);
  const toggleReattemptMode = useCallback(() => {
    setReattemptMode((prev) => !prev);
  }, []);
  const [showReviewExplanation, setShowReviewExplanation] = useState(true);
  const [reviewComparisons, setReviewComparisons] = useState({});

  const clearCurrentReattempt = useCallback(() => {
    setReviewComparisons((prev) => {
      const copy = { ...prev };
      delete copy[currentQuestion];
      return copy;
    });
  }, [currentQuestion]);
  const [showImageZoom, setShowImageZoom] = useState(false);
  const [showSubmitSummary, setShowSubmitSummary] = useState(false);
  const [submitFailure, setSubmitFailure] = useState(null);
  const [summaryAnsweringSeconds, setSummaryAnsweringSeconds] = useState(0);
  const [summarySectionTimers, setSummarySectionTimers] = useState(null);
  const summaryTimeRef = useRef(null);
  const pauseDialogRef = useRef(null);
  const submitDialogRef = useRef(null);
  const [showNotes, setShowNotes] = useState(false);
  const [showDiscussions, setShowDiscussions] = useState(false);
  const [savedQuestions, setSavedQuestions] = useState(new Set());

  // Load existing bookmarks on mount
  useEffect(() => {
    if (user) {
      bookmarksAPI
        // KEEP: IDs-only prefetch (limit 100, includeDetails=false). The test
        // interface only needs saved item IDs; avoid enriching up to
        // 100 bookmarks with one database lookup per item.
        .getAll(1, 100, { includeDetails: false })
        .then((res) => {
          const items = res.data || [];
          const set = new Set(items.map((b) => String(b.itemId || b.item_id)));
          setSavedQuestions(set);
        })
        .catch((err) => {
          if (import.meta.env.DEV) logger.warn("Load bookmarks error:", err);
        });
    }
  }, [user]);

  const toggleSaveQuestion = async (qId) => {
    const targetQ = qId
      ? questions.find((q) => String(q.id || q._id) === String(qId))
      : questions[currentQuestion];
    const targetId = qId || targetQ?.id || targetQ?._id || currentQuestion;
    if (!targetId) return;

    const strTargetId = String(targetId);
    const isCurrentlySaved = savedQuestions.has(strTargetId);
    const extractText = (val) => {
      if (!val) return "";
      if (typeof val === "string") {
        if (val === "[object Object]") return "";
        if (val.trim().startsWith("{") && val.trim().endsWith("}")) {
          try {
            const p = JSON.parse(val);
            return (
              p.en || p.hi || p.text || p.question || Object.values(p)[0] || val
            );
          } catch {
            return val;
          }
        }
        return val;
      }
      if (typeof val === "object") {
        return (
          val.en ||
          val.hi ||
          val.text ||
          val.question ||
          Object.values(val)[0] ||
          ""
        );
      }
      return String(val);
    };

    const titleSnippet =
      extractText(targetQ?.questionText) ||
      extractText(targetQ?.question_text) ||
      extractText(targetQ?.text) ||
      extractText(targetQ?.title) ||
      extractText(targetQ?.question) ||
      `Question #${strTargetId}`;

    // Optimistic UI update
    setSavedQuestions((prev) => {
      const next = new Set(prev);
      if (isCurrentlySaved) next.delete(strTargetId);
      else next.add(strTargetId);
      return next;
    });

    try {
      const res = await bookmarksAPI.toggle({
        itemId: strTargetId,
        itemType: "question",
        title: String(titleSnippet).substring(0, 200),
      });

      if (res.isBookmarked || !isCurrentlySaved) {
        toast.success("Question saved successfully", {
          id: `save-${strTargetId}`,
        });
      } else {
        toast.success("Question removed from saved items", {
          id: `save-${strTargetId}`,
        });
      }
    } catch (err) {
      logger.error("Failed to toggle save question:", err?.message);
      // Revert optimistic state
      setSavedQuestions((prev) => {
        const next = new Set(prev);
        if (isCurrentlySaved) next.add(strTargetId);
        else next.delete(strTargetId);
        return next;
      });
      toast.error("Failed to save question. Please try again.");
    }
  };

  // Question time tracking (sub-second millisecond refs prevent Math.floor drift)
  const [questionTimers, setQuestionTimers] = useState({});
  const questionTimersMsRef = useRef({});
  const sectionTimersMsRef = useRef({});
  const activeQuestionIndexRef = useRef(0);
  const pausedRemainingMsRef = useRef(null);
  const serverDeadlineAnchoredRef = useRef(false);
  const questionStartTimeRef = useRef(null);
  const expiredAutoSubmitRef = useRef(null);
  const openedAlreadyExpiredRef = useRef(false);
  const lastTrackedVisitRef = useRef(null);
  const prevQuestionIndexRef = useRef(null);
  const lastExpiredSectionToastRef = useRef(null);
  const serverSectionsRef = useRef([]);
  const sectionTransitionRef = useRef(null);
  const activeAutosaveCompletionRef = useRef(null);
  const nextSectionRetryAtRef = useRef(0);
  const failedSectionStartToastsRef = useRef(new Set());
  const lastAttemptIdRef = useRef(preloadedAttemptData?.attemptId ?? null);
  const lastRouteKeyRef = useRef(`${testId}:${reviewMode}`);
  const mountedRef = useRef(true);
  const autoSubmitRetryCountRef = useRef(0);
  const autoSubmitRetryTimerRef = useRef(null);
  const [autoSubmitFailed, setAutoSubmitFailed] = useState(false);
  const lastSaveRef = useRef(Date.now());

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

  // Reset attempt-scoped refs on SPA navigation without unmount
  useEffect(() => {
    const nextRouteKey = `${testId}:${reviewMode}`;
    if (lastRouteKeyRef.current === nextRouteKey) return;
    lastRouteKeyRef.current = nextRouteKey;
    serverDeadlineAnchoredRef.current = false;
    pausedRemainingMsRef.current = null;
    expiredAutoSubmitRef.current = null;
    openedAlreadyExpiredRef.current = false;
    questionTimersMsRef.current = {};
    sectionTimersMsRef.current = {};
    summaryTimeRef.current = null;
    questionStartTimeRef.current = null;
    activeQuestionIndexRef.current = 0;
    lastTrackedVisitRef.current = null;
    prevQuestionIndexRef.current = null;
    lastExpiredSectionToastRef.current = null;
    serverSectionsRef.current = [];
    sectionTransitionRef.current = null;
    nextSectionRetryAtRef.current = 0;
    failedSectionStartToastsRef.current = new Set();
    lastAttemptIdRef.current = null;
    submitGuardRef.current = false;
    autoSubmitRetryCountRef.current = 0;
    if (autoSubmitRetryTimerRef.current) {
      clearTimeout(autoSubmitRetryTimerRef.current);
      autoSubmitRetryTimerRef.current = null;
    }
    setAutoSubmitFailed(false);
    setSubmitFailure(null);
    setQuestionTimers({});
    setSummarySectionTimers(null);
    setShowSubmitSummary(false);
    setReviewFilter(normalizeInitialReviewFilter(selectedReview.initialFilter));
  }, [testId, reviewMode, location.key]);

  const configuredSectionalTimer = Boolean(
    test?.sectionalTimerEnabled ||
    test?.hasSectionalTiming ||
    test?.has_sectional_timing ||
    test?.sectionalTiming ||
    test?.enableSectionalTiming,
  );
  const sectionalTimerEnabled =
    sectionalTimerParam === "on" ||
    (sectionalTimerParam !== "off" && configuredSectionalTimer);

  // Anti-cheat
  const tabSwitchCountRef = useRef(0);
  const revokedRedirectTimerRef = useRef(null);
  const _lastActivityRef = useRef(Date.now());

  // Single-flight latch for submit. `isSubmitting` state is not sufficient on its
  // own: `setIsSubmitting(true)` does not commit until React flushes, so another
  // flush inside that window (the 1Hz timer tick, questionTimers, visitedQuestions
  // — all of which re-run the auto-submit effect because handleSubmit is a fresh
  // identity each render) can re-enter with isSubmitting === false and fire a
  // second PUT .../submit. This ref flips synchronously.
  const submitGuardRef = useRef(false);

  // Monotonic autosave sequence + single-flight latch (FIX 1).
  // clientSeq is echoed to the server so strictly-stale payloads are rejected
  // instead of overwriting newer answers. The in-flight latch prevents
  // overlapping PUTs; a call arriving mid-flight marks state dirty and re-fires
  // exactly once when the current request settles.
  const autosaveSeqRef = useRef(0);
  const autosaveInFlightRef = useRef(false);
  const autosaveDirtyRef = useRef(false);
  const autosaveSessionRef = useRef(null);
  const initializedAttemptRef = useRef(null);
  const autosaveEditTimerRef = useRef(null);
  const accountKey = user?.id ?? user?._id ?? null;

  // Derived state for sections in proper configured order directly from normalized questions
  const sections = useMemo(() => {
    return Array.from(new Set(questions.map((q) => q.section || "General")));
  }, [questions]);

  // Server-enforced navigation policy (forward-only / locked papers).
  const timingPolicy = test?.timingPolicy || null;
  const allowBackwardNavigation =
    reviewMode ||
    !timingPolicy ||
    timingPolicy.allowBackwardNavigation !== false;

  // Adaptive difficulty for the current question's topic
  const currentTopicId =
    questions[currentQuestion]?.topicId || questions[currentQuestion]?.topic_id;
  const { level: adaptiveLevel, score: adaptiveScore } =
    useAdaptiveDifficulty(currentTopicId);

  const flushActiveQuestionTime = useCallback(
    (now = Date.now(), targetIdx = activeQuestionIndexRef.current) => {
      const started = questionStartTimeRef.current;
      if (!started || targetIdx < 0 || !questions[targetIdx]) return 0;
      const deltaMs = Math.max(0, now - started);
      const secName = questions[targetIdx]?.section || "General";
      const nextQMs = (questionTimersMsRef.current[targetIdx] || 0) + deltaMs;
      const nextSecMs = (sectionTimersMsRef.current[secName] || 0) + deltaMs;
      questionTimersMsRef.current[targetIdx] = nextQMs;
      sectionTimersMsRef.current[secName] = nextSecMs;
      questionStartTimeRef.current = now;
      setQuestionTimers((prev) => ({
        ...prev,
        [targetIdx]: Math.round(nextQMs / 1000),
      }));
      return deltaMs;
    },
    [questions],
  );

  const computeSectionTimers = useCallback(
    (timers = null) => {
      const computedMs = {};
      if (timers !== null) {
        Object.entries(timers).forEach(([key, value]) => {
          if (String(key).includes("_visits")) return;
          const index = Number.parseInt(key, 10);
          if (!Number.isInteger(index)) return;
          const section = questions[index]?.section || "General";
          computedMs[section] =
            (computedMs[section] || 0) + (Number(value) || 0) * 1000;
        });
      } else {
        Object.entries(sectionTimersMsRef.current).forEach(([sec, ms]) => {
          computedMs[sec] = Number(ms) || 0;
        });
      }
      // Add current active question's unsaved time in ms before rounding once
      const activeIdx = activeQuestionIndexRef.current;
      if (questionStartTimeRef.current && questions[activeIdx]) {
        const activeSection = questions[activeIdx].section || "General";
        const elapsedMs = Math.max(
          0,
          Date.now() - questionStartTimeRef.current,
        );
        computedMs[activeSection] =
          (computedMs[activeSection] || 0) + elapsedMs;
      }
      const computed = {};
      Object.entries(computedMs).forEach(([sec, ms]) => {
        computed[sec] = Math.round(ms / 1000);
      });
      return computed;
    },
    [questions],
  );

  const getRoundedQuestionTimers = useCallback(() => {
    const snapshotMs = { ...questionTimersMsRef.current };
    const activeIdx = activeQuestionIndexRef.current;
    if (
      questionStartTimeRef.current &&
      activeIdx >= 0 &&
      questions[activeIdx]
    ) {
      const elapsedMs = Math.max(0, Date.now() - questionStartTimeRef.current);
      snapshotMs[activeIdx] = (Number(snapshotMs[activeIdx]) || 0) + elapsedMs;
    }
    const rounded = {};
    Object.entries(snapshotMs).forEach(([key, ms]) => {
      const idx = Number.parseInt(key, 10);
      if (!Number.isInteger(idx) || idx < 0) return;
      const numericMs = Number(ms);
      if (Number.isFinite(numericMs) && numericMs >= 0) {
        rounded[idx] = Math.round(numericMs / 1000);
      }
    });
    return rounded;
  }, [questions]);

  // Fetch test and questions from API
  useEffect(() => {
    const controller = new AbortController();
    // A re-render of the same authenticated route is not a new attempt.
    // In particular, a journal created after initialization must not trigger
    // another POST /start or reset the loaded question/timer state.
    const initKey = JSON.stringify([
      accountKey,
      testId,
      seriesId,
      sectionalTimerParam,
      location.key,
    ]);
    if (
      !reviewMode &&
      accountKey != null &&
      initializedAttemptRef.current === initKey
    )
      return;
    setLoading(true);
    if (reviewMode) setIsError(false);
    const fetchData = async () => {
      try {
        // --- Review Mode: use state data or fetch from API ---
        if (reviewMode) {
          if (selectedReview.invalid) throw new Error("Invalid attempt ID");
          let rawResultData = reviewResultData;

          // If no resultData in state, fetch from the API
          if (
            !rawResultData?.questions?.length ||
            !matchesRequestedAttempt(
              selectedReview.attemptId,
              rawResultData.attemptId,
            )
          ) {
            const attemptId = selectedReview.attemptId;
            const endpoint = attemptId
              ? `/api/tests/${testId}/result/${attemptId}`
              : `/api/tests/${testId}/result`;
            const response = await apiClient.get(endpoint, {
              signal: controller.signal,
            });
            rawResultData = response.data?.data || response.data;
          }

          if (controller.signal.aborted) return;
          if (
            !matchesRequestedAttempt(
              selectedReview.attemptId,
              rawResultData?.attemptId,
            )
          )
            throw new Error("The returned result belongs to another attempt");
          if (rawResultData?.questions?.length) {
            const mappedQuestions = rawResultData.questions.map((q, index) => {
              const rawSection = q.section || q.subject || "General";

              return {
                ...q,
                id: q.id || q._id || q.questionId || index,
                _id: q._id || q.id || q.questionId || index,
                text:
                  typeof q.text === "object"
                    ? {
                        en: q.text?.en || q.questionText || q.question || "",
                        hi:
                          q.text?.hi ||
                          q.questionTextHi ||
                          q.question_text_hi ||
                          "",
                      }
                    : {
                        en: q.text || q.questionText || q.question || "",
                        hi: q.questionTextHi || q.question_text_hi || "",
                      },
                options:
                  typeof q.options === "object" && !Array.isArray(q.options)
                    ? {
                        en: Array.isArray(q.options.en) ? q.options.en : [],
                        hi:
                          Array.isArray(q.options.hi) && q.options.hi.length > 0
                            ? q.options.hi
                            : Array.isArray(q.optionsHi) &&
                                q.optionsHi.length > 0
                              ? q.optionsHi
                              : Array.isArray(q.options_hi) &&
                                  q.options_hi.length > 0
                                ? q.options_hi
                                : [],
                      }
                    : {
                        en: Array.isArray(q.options) ? q.options : [],
                        hi:
                          Array.isArray(q.optionsHi) && q.optionsHi.length > 0
                            ? q.optionsHi
                            : Array.isArray(q.options_hi) &&
                                q.options_hi.length > 0
                              ? q.options_hi
                              : [],
                      },
                section: rawSection,
                subject: q.subject || rawSection,
                type: getAttemptQuestionType(q),
                correctOption:
                  q.correctOption ??
                  q.correct_option ??
                  q.correct_option_id ??
                  q.correctOptionId ??
                  q.correctAnswer ??
                  q.correct_answer ??
                  q.correct ??
                  q.answer,
                correctAnswer:
                  q.correctOption ??
                  q.correct_option ??
                  q.correct_option_id ??
                  q.correctOptionId ??
                  q.correctAnswer ??
                  q.correct_answer ??
                  q.correct ??
                  q.answer,
                explanation:
                  typeof q.explanation === "object"
                    ? q.explanation
                    : {
                        en: q.explanation || "",
                        hi: q.explanationHi || q.explanation_hi || null,
                      },
                // Normalize userAnswer from various API shapes
                userAnswer:
                  q.userAnswer ??
                  q.selectedOption ??
                  q.user_answer ??
                  q.userChoice,
              };
            });

            const finalQuestions = normalizeTestQuestions(
              mappedQuestions,
              rawResultData,
              { preserveOrder: rawResultData.questionsPinned === true },
            );

            setTest({
              ...rawResultData,
              id: testId,
              _id: testId,
              title:
                rawResultData.testTitle || rawResultData.title || "Test Review",
              sections:
                rawResultData.sections ||
                rawResultData.testSections ||
                rawResultData.test?.sections ||
                [],
              duration: Math.ceil(
                (rawResultData.timeSpent || rawResultData.timeTaken || 0) / 60,
              ),
            });
            const restoredAnswers = {};
            finalQuestions.forEach((question, index) => {
              if (!isAttemptAnswerBlank(question, question.userAnswer)) {
                restoredAnswers[index] = normalizeReviewAnswer(
                  question,
                  question.userAnswer,
                );
              }
            });
            setAnswers(restoredAnswers);
            const markedSet = new Set();
            finalQuestions.forEach((question, index) => {
              if (question.isMarked) {
                markedSet.add(index);
              }
            });
            setMarkedForReview(markedSet);

            const initialFilterList = normalizeInitialReviewFilter(
              selectedReview.initialFilter,
            );
            setReviewFilter(initialFilterList);
            const rawInitialIdx = selectedReview.initialQuestionIndex;
            const hasExplicitIndex =
              rawInitialIdx !== undefined &&
              rawInitialIdx !== null &&
              rawInitialIdx !== "" &&
              Number.isInteger(Number(rawInitialIdx)) &&
              Number(rawInitialIdx) >= 0 &&
              Number(rawInitialIdx) < finalQuestions.length;
            let startIdx = hasExplicitIndex ? Number(rawInitialIdx) : 0;
            if (
              !hasExplicitIndex &&
              !initialFilterList.includes("all") &&
              initialFilterList.length > 0
            ) {
              const matchedIdx = finalQuestions.findIndex((q, idx) => {
                const ans = restoredAnswers[idx];
                const isAns = !isAttemptAnswerBlank(q, ans);
                const isRev = markedSet.has(idx) || Boolean(q?.isMarked);
                const isCorr = isAns && isReviewAnswerCorrect(q, ans);
                const isWr = isAns && !isCorr;
                const isSkip = !isAns;
                return initialFilterList.some((f) => {
                  if (f === "attempted") return isAns;
                  if (f === "correct") return isCorr;
                  if (f === "wrong") return isWr;
                  if (f === "skipped" || f === "unattempted") return isSkip;
                  if (f === "marked") return isRev;
                  return false;
                });
              });
              if (matchedIdx !== -1) startIdx = matchedIdx;
            }
            setQuestions(finalQuestions);
            setCurrentQuestion(startIdx);
            setCurrentSection(finalQuestions[startIdx]?.section || "General");
            setVisitedQuestions(
              new Set(finalQuestions.map((_, index) => index)),
            );
            timeLeftRef.current = 0;
            setFrozenTimeLeft(0);
            setTimerEndTimeMs(null);
            setIsTimeExpired(false);
            questionStartTimeRef.current = null;
            return;
          }
          // An unavailable result is not permission to start a fresh attempt.
          throw new Error(
            "No completed attempt questions are available for review",
          );
        }

        const testData = preloadedTest || (await getTestById(testId));
        if (!testData) throw new Error("Test not found");

        const isReattempt = Boolean(
          location.state?.isReattempt ||
          new URLSearchParams(location.search).get("attempt"),
        );
        let attemptData = preloadedAttemptData;
        const requestTestId = testData._id || testData.id || testId;
        const preloadId = attemptData?.attemptId;
        const navigationEntry =
          window.performance?.getEntriesByType?.("navigation")?.[0];
        const freshHandoff = claimFreshAttemptHandoff(accountKey, preloadId);
        const isReload =
          !freshHandoff &&
          navigationType === "POP" &&
          ["reload", "back_forward"].includes(navigationEntry?.type);
        const buffered =
          preloadId != null &&
          readLocalAnswers(offlineScope(accountKey, preloadId));
        const needsServerStart = !preloadId || isReload || buffered;
        if (needsServerStart) {
          // A newly confirmed reattempt is an explicit navigation from the
          // result page. A refresh/back/resume route must never create a test.
          const explicitReattempt =
            location.state?.isReattempt === true &&
            isReattempt &&
            !preloadId &&
            !isReload &&
            navigationType === "PUSH";
          const response = await apiClient.post(
            `/api/tests/${requestTestId}/start`,
            {
              isReattempt: explicitReattempt,
              includeQuestions: true,
              ...(!explicitReattempt
                ? {
                    resumeOnly: true,
                    ...(preloadId != null
                      ? { resumeAttemptId: preloadId }
                      : {}),
                  }
                : {}),
            },
            { signal: controller.signal },
          );
          attemptData = response.data?.data;
          if (
            preloadId != null &&
            String(attemptData?.attemptId) !== String(preloadId)
          ) {
            throw new Error("The requested attempt is no longer active");
          }
        }
        if (!attemptData?.attemptId) {
          throw new Error("Could not start the test attempt");
        }
        if (controller.signal.aborted) return;

        const reuseQuestions =
          !preloadId || String(preloadId) === String(attemptData.attemptId);
        let finalQuestions = reuseQuestions ? initialQuestions : [];
        let questionsPinned =
          reuseQuestions && preloadedQuestionsPinned === true;
        if (finalQuestions.length === 0) {
          const bundled =
            attemptData.questionsPinned === true &&
            Array.isArray(attemptData.preloadedQuestions) &&
            attemptData.preloadedQuestions.length > 0;
          const questionSet = bundled
            ? {
                questions: attemptData.preloadedQuestions.map(
                  mapQuestionToFrontend,
                ),
                questionsPinned: true,
              }
            : await getAttemptQuestions(requestTestId, attemptData.attemptId, {
                signal: controller.signal,
              });
          if (controller.signal.aborted) return;
          questionsPinned = questionSet.questionsPinned;
          finalQuestions = normalizeTestQuestions(
            questionSet.questions,
            testData,
            { preserveOrder: questionsPinned },
          );
          if (finalQuestions.length === 0) {
            throw new Error("No questions found for this attempt");
          }
          const initialTestSec = (testData.duration || 60) * 60;
          timeLeftRef.current = initialTestSec;
          setFrozenTimeLeft(initialTestSec);

          const {
            sectionalTimerEnabled: useSectionalTimer,
            sectionTimeLimits,
          } = resolveSectionalTiming(
            testData,
            finalQuestions,
            sectionalTimerParam,
          );
          setTest({
            ...testData,
            sectionTimeLimits,
            sectionalTimerEnabled: useSectionalTimer,
          });
          setQuestions(finalQuestions);
          setCurrentSection(finalQuestions[0].section);
        }

        if (
          String(lastAttemptIdRef.current) !== String(attemptData.attemptId)
        ) {
          lastAttemptIdRef.current = attemptData.attemptId;
          serverDeadlineAnchoredRef.current = false;
          pausedRemainingMsRef.current = null;
          expiredAutoSubmitRef.current = null;
          openedAlreadyExpiredRef.current = false;
          questionTimersMsRef.current = {};
          sectionTimersMsRef.current = {};
          summaryTimeRef.current = null;
          lastTrackedVisitRef.current = null;
          prevQuestionIndexRef.current = null;
          lastExpiredSectionToastRef.current = null;
          failedSectionStartToastsRef.current = new Set();
          autoSubmitRetryCountRef.current = 0;
          if (autoSubmitRetryTimerRef.current) {
            clearTimeout(autoSubmitRetryTimerRef.current);
            autoSubmitRetryTimerRef.current = null;
          }
          setAutoSubmitFailed(false);
          setSubmitFailure(null);
          setQuestionTimers({});
        }
        const scope = offlineScope(accountKey, attemptData.attemptId);
        const revision = saveSeq(attemptData.clientSeq);
        const session = { scope, revision, conflict: false, pending: null };
        autosaveSessionRef.current = session;
        autosaveSeqRef.current = revision ?? 0;
        const receivedAt =
          !needsServerStart && freshHandoff
            ? Math.min(Date.now(), freshHandoff.receivedAt)
            : Date.now();
        const timing = readSectionDeadlines(
          attemptData,
          attemptData.serverTime,
          receivedAt,
        );
        serverSectionsRef.current = timing;
        setAttemptId(attemptData.attemptId);
        questionStartTimeRef.current = Date.now();

        // Restore the actual attempt returned by the server, even for a resumed retake.
        {
          if (attemptData.serverEndTime) {
            const endMs = new Date(attemptData.serverEndTime).getTime();
            const serverNowMs = attemptData.serverTime
              ? new Date(attemptData.serverTime).getTime()
              : Date.now();
            const remainingFromEndMs = Math.max(
              0,
              endMs -
                serverNowMs -
                (attemptData.serverTime
                  ? Math.max(0, Date.now() - receivedAt)
                  : 0),
            );
            openedAlreadyExpiredRef.current = remainingFromEndMs <= 0;
            endTimeRef.current = Date.now() + remainingFromEndMs;
            // This is an active server deadline, not a paused clock. Loading
            // the local attempt journal must not extend that deadline.
            pausedRemainingMsRef.current = null;
            serverDeadlineAnchoredRef.current = true;
            const remainingSec = Math.ceil(remainingFromEndMs / 1000);
            timeLeftRef.current = remainingSec;
            setFrozenTimeLeft(remainingSec);
            setIsTimeExpired(remainingFromEndMs <= 0);
          } else if (attemptData.timeSpent > 0) {
            const calculatedLeft = Math.max(
              0,
              (testData.duration || 60) * 60 - attemptData.timeSpent,
            );
            openedAlreadyExpiredRef.current = calculatedLeft <= 0;
            endTimeRef.current = Date.now() + calculatedLeft * 1000;
            pausedRemainingMsRef.current = null;
            serverDeadlineAnchoredRef.current = true;
            timeLeftRef.current = calculatedLeft;
            setFrozenTimeLeft(calculatedLeft);
            setIsTimeExpired(calculatedLeft <= 0);
          }
          const serverAnswers = {};
          const validIndex = (index) =>
            Number.isInteger(index) &&
            index >= 0 &&
            index < finalQuestions.length;
          for (const answer of Array.isArray(attemptData.answers)
            ? attemptData.answers
            : []) {
            const index = Number(answer.questionIndex);
            if (validIndex(index) && answer.selectedOption != null)
              serverAnswers[index] = answer.selectedOption;
          }
          const server = {
            answers: serverAnswers,
            markedForReview: (Array.isArray(attemptData.markedForReview)
              ? attemptData.markedForReview
              : []
            )
              .map(Number)
              .filter(validIndex),
            currentSection: attemptData.currentSection,
          };
          let buffer = scope ? readLocalAnswers(scope) : null;
          const legacy =
            scope && !buffer && !isReattempt ? readLocalAnswers(testId) : null;
          if (
            legacy &&
            String(legacy.attemptId) === String(attemptData.attemptId) &&
            (timestampMs(legacy.savedAt) >
              timestampMs(attemptData.savedAt ?? attemptData.updatedAt) ||
              ((revision === null || revision === 0) &&
                !attemptData.savedAt &&
                !Object.keys(server.answers).length &&
                !server.markedForReview.length))
          ) {
            buffer = { ...legacy, base: revision };
          }
          let resume = server;
          if (
            buffer &&
            String(buffer.attemptId) === String(attemptData.attemptId) &&
            buffer.answers &&
            !Array.isArray(buffer.answers)
          ) {
            const ownUnconfirmedSend = [
              buffer.sent,
              ...(Array.isArray(buffer.sentHistory) ? buffer.sentHistory : []),
            ].some(
              (entry) => entry?.seq === revision && sameSnapshot(entry, server),
            );
            if (buffer.base === revision || ownUnconfirmedSend) {
              resume = {
                answers: Object.fromEntries(
                  Object.entries(buffer.answers).filter(
                    ([key, val]) => validIndex(Number(key)) && val != null,
                  ),
                ),
                markedForReview: (Array.isArray(buffer.markedForReview)
                  ? buffer.markedForReview
                  : []
                )
                  .map(Number)
                  .filter(validIndex),
                currentSection: buffer.currentSection ?? server.currentSection,
              };
              if (!sameSnapshot(resume, server)) {
                session.pending = {
                  ...resume,
                  attemptId: attemptData.attemptId,
                  base: revision,
                };
                persistLocalAnswers(scope, session.pending);
              } else clearLocalAnswers(scope);
              if (legacy) clearLocalAnswers(testId);
            } else {
              persistLocalAnswers(`${scope}:previous-conflict`, buffer);
              clearLocalAnswers(scope);
              toast.error(
                "Loaded the newer server save. Conflicting local changes were kept separately on this device.",
              );
            }
          }
          setAnswers(resume.answers);
          setVisitedQuestions(
            new Set([0, ...Object.keys(resume.answers).map(Number)]),
          );
          setMarkedForReview(new Set(resume.markedForReview));
          if (resume.currentSection) {
            setCurrentSection(
              findSectionDeadline(timing, resume.currentSection)?.name ||
                resume.currentSection,
            );
          }
        }
        // The start/resume response carries the saved answer durations. A reload
        // used to reset these to zero and later submit the same answers without
        // their recorded timing. Seed only valid records in this pinned attempt.
        if (Array.isArray(attemptData.answers)) {
          const seededQuestionMs = { ...questionTimersMsRef.current };
          for (const answer of attemptData.answers) {
            const index = Number(answer?.questionIndex);
            const question = finalQuestions[index];
            if (!Number.isInteger(index) || index < 0 || !question) continue;
            const seconds = readRecordedNumber(
              answer.timeSpent,
              answer.timeTaken,
              answer.time_spent,
              answer.time_taken,
            );
            if (seconds === null || seconds < 0) continue;
            seededQuestionMs[index] = Math.max(
              seededQuestionMs[index] ?? 0,
              seconds * 1000,
            );
          }
          questionTimersMsRef.current = seededQuestionMs;
          setQuestionTimers(
            Object.fromEntries(
              Object.entries(seededQuestionMs).map(([index, ms]) => [
                index,
                Math.round(ms / 1000),
              ]),
            ),
          );
        }
        if (
          attemptData.sectionTimers &&
          typeof attemptData.sectionTimers === "object"
        ) {
          const seededMs = {};
          Object.entries(attemptData.sectionTimers).forEach(([sec, secVal]) => {
            const num = Number(secVal);
            if (Number.isFinite(num) && num >= 0) seededMs[sec] = num * 1000;
          });
          sectionTimersMsRef.current = seededMs;
        }
        if (!controller.signal.aborted && accountKey != null)
          initializedAttemptRef.current = initKey;
      } catch (error) {
        if (controller.signal.aborted || isCancel(error)) return;
        // The shared-config apiClient interceptor maps all HTTP error responses to
        // typed error classes (AuthenticationError, ValidationError, etc.). The
        // original axios response object is NOT preserved — use error.status
        // (HTTP status code, added by our interceptor fix) and error.details
        // (the backend JSON body) for branching instead of error.response.*.
        const status = getErrorStatus(error);
        const data = getErrorDetails(error);
        if (
          status === 409 &&
          data?.code === "ATTEMPT_RESUME_UNAVAILABLE" &&
          !reviewMode
        ) {
          // A known stale attempt may have unsynced local responses. Keep them
          // intact and surface the error instead of silently starting over.
          if (preloadedAttemptData?.attemptId == null) {
            toast.error(
              data.message || "No active attempt. Open instructions to start.",
            );
            navigate(`/${seriesId}/tests/${testId}/instructions`, {
              replace: true,
            });
            return;
          }
        }

        // Track a general error state for non-auth failures (500, network, etc.)
        if (
          !(status === 401 || (status === 403 && data?.requiresAuth)) &&
          !(status === 403)
        ) {
          setIsError(true);
          setErrorMessage(
            data?.message || error?.message || "Failed to load test data",
          );
        }

        if (status === 401 || (status === 403 && data?.requiresAuth)) {
          // Session expired or unauthenticated — send to login with return path
          navigate("/login", {
            state: {
              from: reviewMode
                ? location.pathname + location.search
                : `/${seriesId}/tests/${testId}`,
              message: data?.message || "Please login to access this test",
            },
          });
          return;
        }
        if (status === 403) {
          if (reviewMode && user) {
            setIsError(true);
            setErrorMessage(data?.message || "Access denied for this review");
            return;
          }
          const msg = (data?.message || error?.message || "").toLowerCase();
          const isProRequired = Boolean(
            data?.requiresPro ||
            msg.includes("pro pass") ||
            msg.includes("pro required") ||
            msg.includes("upgrade to continue"),
          );
          if (isProRequired) {
            toast.error(
              "Pro Pass required for this test. Upgrade to continue.",
              { icon: "👑" },
            );
            navigate("/pass");
          } else if (data?.limitReached) {
            toast.error(data?.message || "Attempt limit reached");
            navigate("/pass");
          } else if (
            data?.code === "LIVE_TEST_NOT_STARTED" ||
            data?.code === "LIVE_TEST_EXPIRED"
          ) {
            setIsError(true);
            setErrorMessage(data.message);
          } else if (!user) {
            navigate("/login", {
              state: {
                from: reviewMode
                  ? location.pathname + location.search
                  : `/${seriesId}/tests/${testId}`,
                message: data?.message || "Please login to access this test",
              },
            });
          } else {
            setIsError(true);
            setErrorMessage(data?.message || "Access denied for this test");
          }
          return;
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    fetchData();
    return () => controller.abort();
  }, [
    testId,
    seriesId,
    navigate,
    reviewMode,
    reviewResultData,
    sectionalTimerParam,
    accountKey,
    navigationType,
    location.key,
    reviewRetry,
  ]);

  // Timer
  // Uses an absolute deadline anchored in endTimeRef so background tab
  // throttling never causes drift. The 1 Hz display tick lives inside the
  // memoized <ExamCountdown> leaf; this root effect only arms a single-shot
  // setTimeout for exact expiry (no 1 Hz root re-renders!).
  const endTimeRef = useRef(Date.now() + (test?.duration || 60) * 60 * 1000);

  const getRemainingSeconds = useCallback(() => {
    if (reviewMode) return 0;
    if (pausedRemainingMsRef.current != null) {
      return Math.max(0, Math.ceil(pausedRemainingMsRef.current / 1000));
    }
    if (endTimeRef.current > 0) {
      const sec = Math.max(
        0,
        Math.ceil((endTimeRef.current - Date.now()) / 1000),
      );
      timeLeftRef.current = sec;
      return sec;
    }
    return Math.max(0, timeLeftRef.current || 0);
  }, [reviewMode]);

  useEffect(() => {
    if (reviewMode || loading || !test || isPaused || showPauseModal) return;

    // Only a real pause suspends the timer; preserve server-anchored deadline
    // and exact remaining milliseconds instead of overwriting from integer seconds.
    if (pausedRemainingMsRef.current != null) {
      endTimeRef.current = Date.now() + pausedRemainingMsRef.current;
      pausedRemainingMsRef.current = null;
    } else if (!serverDeadlineAnchoredRef.current) {
      endTimeRef.current = Date.now() + Math.max(0, timeLeftRef.current) * 1000;
      serverDeadlineAnchoredRef.current = true;
    }

    setTimerEndTimeMs(endTimeRef.current);

    const MAX_TIMEOUT_MS = 2_147_483_647;
    let expiryTimerId = null;

    const scheduleExpiry = () => {
      if (expiryTimerId) {
        clearTimeout(expiryTimerId);
        expiryTimerId = null;
      }
      const remaining = Math.max(0, endTimeRef.current - Date.now());
      timeLeftRef.current = Math.ceil(remaining / 1000);
      if (remaining <= 0) {
        setFrozenTimeLeft(0);
        setIsTimeExpired(true);
        return;
      }
      setIsTimeExpired(false);
      expiryTimerId = setTimeout(
        scheduleExpiry,
        Math.min(remaining, MAX_TIMEOUT_MS),
      );
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        scheduleExpiry();
      }
    };

    scheduleExpiry();
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      if (expiryTimerId) clearTimeout(expiryTimerId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [reviewMode, loading, test, isPaused, showPauseModal]);

  // Auto-submit once the deadline hits zero.
  useEffect(() => {
    if (
      isTimeExpired &&
      !reviewMode &&
      !loading &&
      test &&
      !isPaused &&
      !showPauseModal &&
      attemptId &&
      expiredAutoSubmitRef.current !== attemptId &&
      !isSubmitting
    ) {
      expiredAutoSubmitRef.current = attemptId;
      handleSubmit();
    }
  }, [
    isTimeExpired,
    reviewMode,
    loading,
    test,
    isPaused,
    showPauseModal,
    attemptId,
    isSubmitting,
    handleSubmit,
  ]);

  // Tick only when sectional timers are active so SectionTabs badges and
  // section-expiry transitions stay live without adding 1 Hz renders to
  // standard mock tests.
  const hasActiveSectionTimers =
    !reviewMode &&
    !loading &&
    Boolean(test) &&
    !isPaused &&
    !showPauseModal &&
    !showSubmitSummary &&
    !isSubmitting &&
    (Boolean(test?.sectionalTimerEnabled) ||
      Object.keys(test?.sectionTimeLimits || {}).length > 0 ||
      serverSectionsRef.current.some(
        (s) => s?.key && s.key !== "overall" && s.expiresLocallyAt !== null,
      ));

  useEffect(() => {
    if (!hasActiveSectionTimers) return;
    const interval = setInterval(() => {
      setSectionClockTick((tick) => tick + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [hasActiveSectionTimers]);

  // Monitor section time limits (via ref so dependencies stay complete without TDZ)
  const sectionMonitorHandlersRef = useRef({});
  useEffect(() => {
    if (
      reviewMode ||
      loading ||
      !test ||
      isPaused ||
      showPauseModal ||
      showSubmitSummary ||
      isSubmitting ||
      !currentSection
    )
      return;

    const {
      getSectionTimeRemaining: getSecRem,
      changeSection: switchSec,
      handleSubmit: doSubmit,
    } = sectionMonitorHandlersRef.current;
    if (!getSecRem || !switchSec || !doSubmit) return;

    const remaining = getSecRem(currentSection);
    if (remaining !== null && remaining <= 0) {
      const currentIdx = sections.indexOf(currentSection);
      const candidateSections =
        !allowBackwardNavigation && currentIdx >= 0
          ? sections.slice(currentIdx + 1)
          : sections;

      // Find the next section that is not expired
      const unexpiredSection = candidateSections.find((sec) => {
        if (sec === currentSection) return false;
        const rem = getSecRem(sec);
        return rem === null || rem > 0;
      });

      if (unexpiredSection) {
        if (lastExpiredSectionToastRef.current !== currentSection) {
          lastExpiredSectionToastRef.current = currentSection;
          toast.error(
            `Time has expired for section "${currentSection}". Switching to the next section.`,
            { duration: 4000, icon: "⏱️" },
          );
        }
        switchSec(unexpiredSection);
      } else if (attemptId && expiredAutoSubmitRef.current !== attemptId) {
        expiredAutoSubmitRef.current = attemptId;
        toast.error("All section time limits have expired. Submitting test.", {
          duration: 4000,
        });
        doSubmit();
      }
    }
  }, [
    sectionClockTick,
    isTimeExpired,
    currentSection,
    sections,
    allowBackwardNavigation,
    attemptId,
    reviewMode,
    loading,
    test,
    isPaused,
    showPauseModal,
    showSubmitSummary,
    isSubmitting,
  ]);

  // Format time (mm:ss) — centralized in shared/lib/format.js
  // Auto-save progress
  // NOTE: Previously this effect listed `timeLeft` (which ticks every second)
  // and `answers`/`markedForReview`/`currentSection` in its deps, causing the
  // 30s setInterval to be torn down and recreated on every state change. That
  // meant the interval closure often captured stale values and the timer could
  // reset before firing. We now keep the latest mutable state in a ref and only
  // gate the effect on the flags that actually control whether autosave runs.
  const autosaveStateRef = useRef({});
  // Match the committed UI before the browser can dispatch an answer click.
  // A passive effect can lag the first interactive paint and drop that edit
  // when queueLocalEdit checks the attempt identity.
  useLayoutEffect(() => {
    autosaveStateRef.current = {
      answers,
      markedForReview,
      getRemainingSeconds,
      test,
      questions,
      testId,
      attemptId,
      computeSectionTimers,
      getRoundedQuestionTimers,
      currentSection,
      sectionalTimerEnabled,
      accountKey,
    };
  });

  const buildAutosave = useCallback(() => {
    const state = autosaveStateRef.current;
    const session = autosaveSessionRef.current;
    if (
      !session ||
      session.conflict ||
      session.permanentError ||
      !state.attemptId ||
      !state.test ||
      session.scope !== offlineScope(state.accountKey, state.attemptId) ||
      submitGuardRef.current
    )
      return null;
    let actualTestId = state.test.id || state.test._id || state.testId;
    if (
      typeof actualTestId === "string" &&
      actualTestId.includes("-") &&
      typeof state.test._id === "number"
    )
      actualTestId = state.test._id;
    const snapshot = {
      answers: state.answers,
      markedForReview: Array.from(state.markedForReview),
    };
    return {
      session,
      snapshot,
      testId: actualTestId,
      body: {
        attemptId: state.attemptId,
        answers: serializeAttemptAnswers(
          state.questions,
          snapshot.answers,
          state.getRoundedQuestionTimers?.() ?? {},
          { preferInternalId: true },
        ),
        timeSpent: Math.max(
          0,
          (state.test.duration || 60) * 60 -
            (state.getRemainingSeconds
              ? state.getRemainingSeconds()
              : timeLeftRef.current),
        ),
        markedForReview: snapshot.markedForReview,
        currentSection: state.currentSection,
        sectionalTimerEnabled: state.sectionalTimerEnabled,
        sectionTimers: state.computeSectionTimers(),
        clientSeq: ++autosaveSeqRef.current,
        ...(session.revision === null
          ? {}
          : { baseClientSeq: session.revision }),
      },
    };
  }, []);

  const noteAutosaveSent = useCallback(({ session, snapshot, body }) => {
    if (!session.pending || !session.scope) return;
    const { sent, sentHistory = [] } = session.pending;
    session.pending = {
      ...session.pending,
      sent: { ...snapshot, seq: body.clientSeq },
      sentHistory: [sent, ...sentHistory].filter(Boolean).slice(0, 3),
    };
    persistLocalAnswers(session.scope, session.pending);
  }, []);

  const cancelQueuedAutosave = useCallback(() => {
    clearTimeout(autosaveEditTimerRef.current);
    autosaveEditTimerRef.current = null;
  }, []);

  const dispatchAutosave = useCallback(
    async (transitionKey) => {
      if (!transitionKey && sectionTransitionRef.current) return false;
      cancelQueuedAutosave();
      if (autosaveInFlightRef.current) {
        autosaveDirtyRef.current = true;
        return;
      }
      autosaveInFlightRef.current = true;
      let finishAutosave;
      activeAutosaveCompletionRef.current = new Promise((resolve) => {
        finishAutosave = resolve;
      });
      const sendingSession = autosaveSessionRef.current;
      try {
        do {
          autosaveDirtyRef.current = false;
          const request = buildAutosave();
          if (!request) return;
          const { session, snapshot, body } = request;
          if (transitionKey) {
            body.currentSection = transitionKey;
            body.transitionSection = true;
            body.baseClientSeq = session.revision ?? 0;
          }
          noteAutosaveSent(request);
          const result = await apiClient.put(
            `/api/tests/${request.testId}/autosave`,
            body,
          );
          if (session !== autosaveSessionRef.current) return;
          const ack = result.data;
          if (ack?.skipped === "stale_autosave") {
            session.conflict = true;
            toast.error(
              "Another save is newer. Reload this test before continuing. Your local changes were kept.",
            );
            return;
          }
          if (
            ack?.success !== true ||
            ack.clientSeq !== body.clientSeq ||
            ack.skipped ||
            (transitionKey &&
              String(ack.transition?.sectionKey) !== String(transitionKey))
          )
            return;
          session.revision = ack.clientSeq;
          if (session.pending && sameSnapshot(session.pending, snapshot)) {
            session.pending = null;
            if (session.scope) clearLocalAnswers(session.scope);
          } else if (session.pending && session.scope) {
            session.pending = {
              ...session.pending,
              base: session.revision,
              sent: null,
              sentHistory: [],
            };
            persistLocalAnswers(session.scope, session.pending);
          }
          if (transitionKey) return ack.transition;
        } while (autosaveDirtyRef.current && !sectionTransitionRef.current);
      } catch (error) {
        // Preserve the local journal; don't repeatedly send a rejected payload.
        const status = getErrorStatus(error);
        if (
          sendingSession &&
          sendingSession === autosaveSessionRef.current &&
          !transitionKey &&
          [400, 401, 403, 404, 409].includes(status)
        ) {
          sendingSession.permanentError = true;
          toast.error(
            "Answer save rejected (" +
              status +
              "). Local answers kept; reload to reconcile.",
            { id: "autosave-rejected" },
          );
        }
      } finally {
        autosaveInFlightRef.current = false;
        activeAutosaveCompletionRef.current = null;
        finishAutosave();
      }
    },
    [buildAutosave, cancelQueuedAutosave, noteAutosaveSent],
  );

  const autosaveEnabled =
    !reviewMode &&
    !!attemptId &&
    !isSubmitting &&
    !isTimeExpired &&
    !loading &&
    !isPaused;
  useEffect(() => {
    if (!autosaveEnabled) return;
    const autosave = () => {
      void dispatchAutosave();
    };
    const interval = setInterval(autosave, 30000);
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") autosave();
    };
    const handleBeforeUnload = () => {
      try {
        if (autosaveInFlightRef.current || !autosaveSessionRef.current?.pending)
          return;
        const request = buildAutosave();
        if (!request) return;
        noteAutosaveSent(request);
        sendAutosaveBeacon(request.testId, request.body);
      } catch {
        /* Explicit edits are already in the local buffer. */
      }
    };
    if (autosaveSessionRef.current?.pending) autosave();
    window.addEventListener("online", autosave);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      clearInterval(interval);
      cancelQueuedAutosave();
      window.removeEventListener("online", autosave);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
  }, [
    autosaveEnabled,
    accountKey,
    attemptId,
    cancelQueuedAutosave,
    dispatchAutosave,
    buildAutosave,
    noteAutosaveSent,
  ]);

  const queueLocalEdit = (nextAnswers, nextReview) => {
    const state = autosaveStateRef.current;
    const session = autosaveSessionRef.current;
    if (
      !state.attemptId ||
      !session ||
      session.scope !== offlineScope(accountKey, state.attemptId)
    )
      return;
    state.answers = nextAnswers;
    state.markedForReview = nextReview;
    session.pending = {
      attemptId: state.attemptId,
      answers: nextAnswers,
      markedForReview: Array.from(nextReview),
      currentSection: state.currentSection,
      base: session.revision,
      sent: session.pending?.sent ?? null,
      sentHistory: session.pending?.sentHistory ?? [],
    };
    if (session.scope) persistLocalAnswers(session.scope, session.pending);
    if (autosaveInFlightRef.current) {
      autosaveDirtyRef.current = true;
    } else if (
      autosaveEnabled &&
      !session.conflict &&
      !session.permanentError &&
      autosaveEditTimerRef.current === null
    ) {
      // Bound the wait from the first edit; quick changes share one write.
      // Navigation/visibility/reconnect can flush sooner and cancel this timer.
      autosaveEditTimerRef.current = setTimeout(() => {
        autosaveEditTimerRef.current = null;
        if (
          session === autosaveSessionRef.current &&
          session.pending &&
          navigator.onLine !== false &&
          document.visibilityState !== "hidden"
        ) {
          void dispatchAutosave();
        }
      }, AUTOSAVE_EDIT_DELAY_MS);
    }
  };

  // Question status
  const getQuestionStatus = (index) => {
    const isAnswered = !isAttemptAnswerBlank(questions[index], answers[index]);
    const isReview = markedForReview.has(index);
    const isVisited = visitedQuestions.has(index);
    const _isCurrent = currentQuestion === index;

    if (reviewMode) {
      if (!isAnswered) return isReview ? "p-skipped-review" : "p-skipped";
      const result = isReviewAnswerCorrect(questions[index], answers[index])
        ? "p-correct"
        : "p-wrong";
      return isReview ? `${result}-review` : result;
    }

    if (isAnswered && isReview) return "p-ans-review";
    if (isReview) return "p-review";
    if (isAnswered) return "p-answered";
    if (isVisited && !isAnswered) return "p-not-answered";
    return "p-not-visited";
  };

  const saveQuestionProgress = useCallback(async () => {
    if (reviewMode || !attemptId) return;
    lastSaveRef.current = Date.now();
    await dispatchAutosave();
  }, [reviewMode, attemptId, dispatchAutosave]);

  // Log anti-cheat event
  const logAntiCheatEvent = useCallback(
    async (eventType, data = {}) => {
      if (reviewMode || !attemptId) return;
      try {
        const q = questions[currentQuestion];
        const actualQuestionId = q?.id || q?._id || null;
        await apiClient.post(`/api/attempt/${attemptId}/event`, {
          eventType,
          questionId: actualQuestionId,
          eventData: { ...data, timestamp: Date.now() },
        });
      } catch {
        // anti-cheat event logging failed silently
      }
    },
    [attemptId, currentQuestion, questions, reviewMode],
  );

  // Handle pause
  const handlePause = useCallback(async () => {
    if (reviewMode || !attemptId) return;
    if (showSubmitSummary) {
      toast("Close the submit summary before pausing.", { icon: "ℹ️" });
      return;
    }

    try {
      const now = Date.now();
      const flushedDeltaMs = flushActiveQuestionTime(now, currentQuestion);
      const allQuestionTimers = questions
        .map((q, idx) => ({
          questionId: q?.id || q?._id || idx,
          timeSpent: Math.round((questionTimersMsRef.current[idx] || 0) / 1000),
          timeSpentDelta:
            idx === currentQuestion ? Math.round(flushedDeltaMs / 1000) : 0,
          visits: questionTimers[`${idx}_visits`] || 0,
          newVisit: false,
        }))
        .filter(
          (entry, idx) =>
            entry.timeSpent > 0 || entry.visits > 0 || idx === currentQuestion,
        );

      const currentRemainingSec = getRemainingSeconds();
      const pauseResponse = await apiClient.post("/api/attempt/pause", {
        attemptId,
        remainingTime: currentRemainingSec,
        currentQuestionIndex: currentQuestion,
        questionTimers: allQuestionTimers,
        sectionTimers: computeSectionTimers(),
      });

      const serverRemaining = pauseResponse.data?.data?.remainingTime;
      // The server freezes at its own pause transition; response latency
      // must not make the displayed paused clock lose additional time.
      const frozenMs =
        serverRemaining !== undefined &&
        serverRemaining !== null &&
        serverRemaining !== "" &&
        Number.isFinite(Number(serverRemaining)) &&
        Number(serverRemaining) >= 0
          ? Number(serverRemaining) * 1000
          : Math.max(0, endTimeRef.current - Date.now());
      const frozenSec = Math.ceil(frozenMs / 1000);
      pausedRemainingMsRef.current = frozenMs;
      timeLeftRef.current = frozenSec;
      setFrozenTimeLeft(frozenSec);
      questionStartTimeRef.current = null;
      setIsPaused(true);
      setShowPauseModal(true);
      await logAntiCheatEvent("pause", { timeLeft: frozenSec });
    } catch (err) {
      toast.error(
        err?.details?.message ||
          err?.message ||
          "Failed to pause test. Please try again.",
      );
    }
  }, [
    reviewMode,
    attemptId,
    showSubmitSummary,
    getRemainingSeconds,
    currentQuestion,
    questions,
    questionTimers,
    flushActiveQuestionTime,
    computeSectionTimers,
    logAntiCheatEvent,
  ]);

  // Fullscreen helpers — must only be called from a real user gesture (button click).
  // Browsers block requestFullscreen() called outside a gesture handler; useEffect
  // dependency callbacks are async and do NOT count as user gestures.
  const requestFullscreenSafely = useCallback(() => {
    const el = document.documentElement;
    if (el.requestFullscreen && !document.fullscreenElement) {
      el.requestFullscreen().catch(() => {
        toast("For best experience, use fullscreen mode", { icon: "ℹ️" });
      });
    }
  }, []);

  // Only exit fullscreen on unmount — no auto-enter on mount.
  useEffect(() => {
    return () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  // Handle resume
  const handleResume = useCallback(async () => {
    if (reviewMode || !attemptId) return;

    try {
      const response = await apiClient.post("/api/attempt/resume", {
        attemptId,
      });
      const data = response.data?.data;

      if (
        data?.remainingTime !== undefined &&
        data?.remainingTime !== null &&
        data?.remainingTime !== "" &&
        Number.isFinite(Number(data.remainingTime)) &&
        Number(data.remainingTime) >= 0
      ) {
        const restoredRemaining = Math.max(0, Number(data.remainingTime));
        endTimeRef.current = Date.now() + restoredRemaining * 1000;
        pausedRemainingMsRef.current = null;
        serverDeadlineAnchoredRef.current = true;
        timeLeftRef.current = restoredRemaining;
        setFrozenTimeLeft(restoredRemaining);
        setIsTimeExpired(restoredRemaining <= 0);
      }

      // The resume contract restores the overall budget, but does not include
      // section deadlines adjusted for the server's cumulative pause credit.
      // Keep the modal closed to answering until those clocks are refreshed;
      // stale deadlines could otherwise immediately expire a still-live section.
      if (
        serverSectionsRef.current.some(
          (section) => section?.key && section.key !== "overall",
        )
      ) {
        const response = await apiClient.get(
          `/api/tests/${encodeURIComponent(testId)}/attempts/${encodeURIComponent(attemptId)}/deadlines`,
        );
        const timing = response.data?.data;
        if (!Array.isArray(timing?.deadlines) || !timing.deadlines.length) {
          throw new Error(
            "Section timing could not be synchronized. Retry resume or reload this attempt.",
          );
        }
        serverSectionsRef.current = readSectionDeadlines(
          timing,
          timing.serverNow,
        );
      }

      // Reset the start time reference BEFORE computing section timers,
      // so the paused wall-clock duration is NOT folded into active section timers
      questionStartTimeRef.current = Date.now();
      activeQuestionIndexRef.current = currentQuestion;

      // Merge restored question/section timers from server without wiping local non-paused timers
      if (Array.isArray(data?.questionAttempts)) {
        const mergedQMs = { ...questionTimersMsRef.current };
        const mergedSecMs = { ...sectionTimersMsRef.current };
        const sectionSumFromQuestions = {};

        data.questionAttempts.forEach((qa) => {
          const questionIndex = questions.findIndex(
            (question) =>
              String(question.id || question._id) === String(qa.questionId),
          );
          if (questionIndex >= 0) {
            const serverSecVal = Number(qa.timeSpentSeconds);
            const serverMs =
              Number.isFinite(serverSecVal) && serverSecVal >= 0
                ? serverSecVal * 1000
                : 0;
            mergedQMs[questionIndex] = Math.max(
              Number(mergedQMs[questionIndex]) || 0,
              serverMs,
            );
          }
        });

        questions.forEach((q, idx) => {
          const secName = q?.section || "General";
          sectionSumFromQuestions[secName] =
            (sectionSumFromQuestions[secName] || 0) +
            (Number(mergedQMs[idx]) || 0);
        });
        Object.entries(sectionSumFromQuestions).forEach(([secName, sumMs]) => {
          mergedSecMs[secName] = Math.max(
            Number(mergedSecMs[secName]) || 0,
            sumMs,
          );
        });

        questionTimersMsRef.current = mergedQMs;
        sectionTimersMsRef.current = mergedSecMs;
        setQuestionTimers((prev) => {
          const next = { ...prev };
          Object.entries(mergedQMs).forEach(([idx, ms]) => {
            next[idx] = Math.round(Number(ms) / 1000);
          });
          return next;
        });
      }

      setIsPaused(false);
      setShowPauseModal(false);
      await logAntiCheatEvent("resume", { pausedDuration: 0 });
      // Re-request fullscreen here: this callback fires from a button click
      // so it qualifies as a user gesture — the browser will allow it.
      requestFullscreenSafely();
    } catch (err) {
      toast.error(
        err?.details?.message ||
          err?.message ||
          "Failed to resume test. Please try again.",
      );
    }
  }, [
    reviewMode,
    attemptId,
    testId,
    currentQuestion,
    logAntiCheatEvent,
    questions,
    requestFullscreenSafely,
  ]);

  // Refs to share active state values dynamically with the Telemetry singleton without triggering re-renders
  const currentQuestionRef = useRef(currentQuestion);
  const questionsRef = useRef(questions);

  useEffect(() => {
    currentQuestionRef.current = currentQuestion;
  }, [currentQuestion]);

  useEffect(() => {
    questionsRef.current = questions;
  }, [questions]);

  // Initialize central Telemetry SDK
  useEffect(() => {
    if (reviewMode || !attemptId || !test || isPaused || showSubmitSummary)
      return;

    Telemetry.start({
      attemptId,
      testId: test._id || test.id,
      getCurrentQuestion: () => {
        const qIdx = currentQuestionRef.current;
        const qList = questionsRef.current;
        return qList[qIdx]?.id || qList[qIdx]?._id || null;
      },
      getTimeLeft: () => getRemainingSeconds(),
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
          if (revokedRedirectTimerRef.current)
            clearTimeout(revokedRedirectTimerRef.current);
          revokedRedirectTimerRef.current = setTimeout(() => {
            navigate(`/test-series/${test?.seriesId || test?.series_id || ""}`);
          }, 3000);
        }
      },
    });

    return () => {
      Telemetry.stop();
      if (revokedRedirectTimerRef.current) {
        clearTimeout(revokedRedirectTimerRef.current);
        revokedRedirectTimerRef.current = null;
      }
    };
  }, [attemptId, test, reviewMode, isPaused, showSubmitSummary]);

  // Keyboard shortcuts for power users (1-4 to select options, arrows to
  // navigate, M to mark for review, C to clear, Ctrl+Enter for next).
  // Disabled during review mode, while paused, or when an input/textarea has focus.
  // M29: the listener is attached once per *flag* change only. The latest
  // handler (which closes over current `questions`/`currentQuestion`) is read
  // through `keyHandlerRef`, so we never re-create the listener on every
  // question change.
  const keyHandlerRef = useRef(null);
  useLayoutEffect(() => {
    keyHandlerRef.current = (e) => {
      if (shouldSkipExamShortcut(e)) return;

      const currentQ = questions[currentQuestion];
      if (!currentQ) return;

      // 1-4 / 1-6: select option by index
      if (/^[1-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const idx = parseInt(e.key, 10) - 1;
        // Options arrive either as a plain array or as a localized
        // `{ en: [...], hi: [...] }` object. `Object.keys({en,hi}).length`
        // returns 2, which capped every MCQ at two hotkeys.
        const opts = Array.isArray(currentQ.options)
          ? currentQ.options
          : Array.isArray(currentQ.options?.[language]) &&
              currentQ.options[language].length > 0
            ? currentQ.options[language]
            : (currentQ.options?.en ?? []);
        const optCount = Array.isArray(opts) ? opts.length : 0;
        if (idx < optCount) {
          e.preventDefault();
          if (getAttemptQuestionType(currentQ) === "msq") {
            handleAnswer(
              toggleMsqOption(
                autosaveStateRef.current.answers[currentQuestion],
                idx,
              ),
            );
          } else if (
            ["mcq", "true-false"].includes(getAttemptQuestionType(currentQ))
          ) {
            handleAnswer(idx);
          }
        }
        return;
      }

      // ArrowLeft/ArrowRight: navigate questions
      if (e.key === "ArrowRight" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        nextQuestion();
        return;
      }
      if (e.key === "ArrowLeft" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        prevQuestion();
        return;
      }

      // M: toggle mark for review
      if (
        e.key.toLowerCase() === "m" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        toggleReview();
        return;
      }

      // C: clear response
      if (
        e.key.toLowerCase() === "c" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        clearResponse();
        return;
      }

      // Ctrl/Cmd + Enter: next question
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        e.key === "Enter"
      ) {
        e.preventDefault();
        nextQuestion();
        return;
      }

      // Ctrl/Cmd + Shift + Enter: submit
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        e.key === "Enter"
      ) {
        e.preventDefault();
        confirmSubmit();
        return;
      }
    };
  });

  useEffect(() => {
    if (
      reviewMode ||
      loading ||
      isPaused ||
      showPauseModal ||
      showSubmitSummary ||
      showNotes ||
      showDiscussions ||
      showImageZoom
    )
      return;

    const listener = (e) => keyHandlerRef.current?.(e);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [
    reviewMode,
    loading,
    isPaused,
    showPauseModal,
    showSubmitSummary,
    showNotes,
    showDiscussions,
    showImageZoom,
  ]);

  // Persist progress & track visits when changing questions.
  // Elapsed time is flushed cleanly in goToQuestion / handlePause / confirmSubmit
  // using millisecond refs so it is always credited to the previous question.
  useEffect(() => {
    if (reviewMode || loading || isPaused || questions.length === 0) return;

    activeQuestionIndexRef.current = currentQuestion;
    if (!questionStartTimeRef.current) {
      questionStartTimeRef.current = Date.now();
    }

    const visitKey = `${attemptId || "none"}:${currentQuestion}`;
    if (lastTrackedVisitRef.current === visitKey) return;
    const prevIdx = prevQuestionIndexRef.current;
    lastTrackedVisitRef.current = visitKey;
    prevQuestionIndexRef.current = currentQuestion;

    // Only autosave on navigation when there are unsaved local edits
    if (autosaveSessionRef.current?.pending) {
      void saveQuestionProgress();
    }

    // Increment visit count for new question
    setQuestionTimers((prev) => ({
      ...prev,
      [`${currentQuestion}_visits`]:
        (prev[`${currentQuestion}_visits`] || 0) + 1,
    }));

    // Log question change (skip initial landing when there is no previous question)
    if (prevIdx !== null && prevIdx !== currentQuestion) {
      const q = questions[currentQuestion];
      // Keep all navigation events in the existing bounded telemetry batch.
      // A large paper must not open a database-backed request per click.
      Telemetry.logEvent?.(
        "question_change",
        {
          from: prevIdx,
          to: currentQuestion,
          timestamp: Date.now(),
        },
        "low",
        q?.id || q?._id || null,
      );
    }
  }, [
    currentQuestion,
    loading,
    reviewMode,
    isPaused,
    questions.length,
    attemptId,
    saveQuestionProgress,
    questions,
  ]);

  // Removed: duplicate 10s save interval (was writing to /api/attempt/save-progress)
  // Autosave via PUT /api/tests/:id/autosave handles all persistence

  // Navigation
  const goToQuestion = async (index) => {
    const targetSection = questions[index]?.section || "General";
    const targetRemaining = getSectionTimeRemaining(targetSection);
    if (targetRemaining !== null && targetRemaining <= 0) {
      toast.error(`The section "${targetSection}" has expired.`);
      return;
    }

    if (!reviewMode) {
      if (
        sectionTransitionRef.current ||
        submitGuardRef.current ||
        Date.now() >= endTimeRef.current
      )
        return;
      if (targetSection !== currentSection) {
        const from = sections.indexOf(currentSection);
        const to = sections.indexOf(targetSection);
        if (!allowBackwardNavigation && from >= 0 && to < from) {
          toast.error("Backward navigation is disabled for this test.");
          return;
        }
        const target = findSectionDeadline(
          serverSectionsRef.current,
          targetSection,
        );
        const serverTimed = serverSectionsRef.current.some(
          (entry) => entry.key !== "overall",
        );
        if (serverTimed || !allowBackwardNavigation) {
          if (!target || target.key === "overall") {
            toast.error(
              "Section timing is unavailable. Reload before switching.",
              { id: "section-transition" },
            );
            return;
          }
          const session = autosaveSessionRef.current;
          if (Date.now() < nextSectionRetryAtRef.current) return;
          const reservation = {};
          sectionTransitionRef.current = reservation;
          try {
            await activeAutosaveCompletionRef.current;
            if (
              session !== autosaveSessionRef.current ||
              submitGuardRef.current ||
              Date.now() >= endTimeRef.current
            )
              return;
            const transition = await dispatchAutosave(target.key);
            if (!mountedRef.current || session !== autosaveSessionRef.current)
              return;
            if (!transition) {
              nextSectionRetryAtRef.current = Date.now() + 2500;
              toast.error(
                "Could not switch sections. Your answers were kept. Try again or reload.",
                { id: "section-transition" },
              );
              return;
            }
            serverSectionsRef.current = readSectionDeadlines(
              transition,
              transition.serverNow,
            );
            if (submitGuardRef.current || Date.now() >= endTimeRef.current)
              return;
          } finally {
            if (sectionTransitionRef.current === reservation)
              sectionTransitionRef.current = null;
          }
        }
      }
    }

    // Flush exact ms spent on the departing question before switching
    const now = Date.now();
    flushActiveQuestionTime(now, currentQuestion);

    activeQuestionIndexRef.current = index;
    setCurrentQuestion(index);
    setVisitedQuestions((prev) => new Set([...prev, index]));
    setShowPalette(false);

    // Reset start time for new question
    questionStartTimeRef.current = now;

    // Update section if needed
    if (targetSection !== currentSection) {
      setCurrentSection(targetSection);
    }
  };

  const isReviewFilterActive = useCallback((filter) => {
    if (!filter) return false;
    if (Array.isArray(filter)) {
      return !filter.includes("all") && filter.some((f) => f && f !== "all");
    }
    return filter !== "all";
  }, []);

  const isQuestionMatchingFilter = useCallback(
    (idx, filterKey) => {
      const activeFilters = Array.isArray(filterKey)
        ? filterKey
        : [filterKey || "all"];
      if (
        activeFilters.length === 0 ||
        activeFilters.includes("all") ||
        activeFilters.every((f) => !f || f === "all")
      ) {
        return true;
      }
      const ans = answers[idx];
      const isAnswered = !isAttemptAnswerBlank(questions[idx], ans);
      const isReview =
        markedForReview.has(idx) || Boolean(questions[idx]?.isMarked);
      const isCorrect =
        isAnswered && isReviewAnswerCorrect(questions[idx], ans);
      const isWrong = isAnswered && !isCorrect;
      const isSkipped = !isAnswered;

      return activeFilters.some((f) => {
        if (f === "all") return true;
        if (f === "attempted") return isAnswered;
        if (f === "correct") return isCorrect;
        if (f === "wrong") return isWrong;
        if (f === "skipped" || f === "unattempted") return isSkipped;
        if (f === "marked") return isReview;
        return false;
      });
    },
    [answers, markedForReview, questions],
  );

  const reviewFilterCounts = useMemo(() => {
    let attempted = 0;
    let correct = 0;
    let wrong = 0;
    let skipped = 0;
    let marked = 0;

    questions.forEach((q, idx) => {
      const ans = answers[idx];
      const isAnswered = !isAttemptAnswerBlank(q, ans);
      const isRev = markedForReview.has(idx) || Boolean(q?.isMarked);
      if (isAnswered) {
        attempted++;
        if (isReviewAnswerCorrect(q, ans)) {
          correct++;
        } else {
          wrong++;
        }
      } else {
        skipped++;
      }
      if (isRev) marked++;
    });

    return {
      all: questions.length,
      attempted,
      correct,
      wrong,
      skipped,
      marked,
    };
  }, [questions, answers, markedForReview]);

  // Memoized for the same reason as `reviewFilterCounts` above: the clock effect
  // fires setTimeLeft() every 1000ms, and these two were rebuilt in the render
  // body on every one of those ticks (a .map().filter() plus a .reduce() calling
  // getQuestionStatus per question).
  //
  // NOTE: the dep list is intentionally WIDER than reviewFilterCounts'. These
  // stats are derived via getQuestionStatus(), which also reads
  // `visitedQuestions`, `currentQuestion` and `reviewMode` — visiting a question
  // flips its status from "p-not-visited" to "p-not-answered", so omitting them
  // would leave the section palette stale.
  //
  // Placed here rather than at their original render-body position because this
  // component has four early returns below (loading, isError, !test,
  // questions.length === 0) and hooks cannot sit after them.
  const currentSectionIndexes = useMemo(
    () =>
      questions
        .map((question, index) => ({ question, index }))
        .filter(({ question }) => question.section === currentSection),
    [questions, currentSection],
  );
  const currentSectionStats = useMemo(
    () =>
      currentSectionIndexes.reduce(
        (acc, { index }) => {
          const status = getQuestionStatus(index);
          acc.total += 1;
          if (status === "p-answered") acc.answered += 1;
          else if (status === "p-not-answered") acc.notAnswered += 1;
          else if (status === "p-review") acc.review += 1;
          else if (status === "p-ans-review") acc.answeredReview += 1;
          else acc.notVisited += 1;
          return acc;
        },
        {
          total: 0,
          answered: 0,
          notAnswered: 0,
          notVisited: 0,
          review: 0,
          answeredReview: 0,
        },
      ),
    [
      currentSectionIndexes,
      answers,
      markedForReview,
      visitedQuestions,
      currentQuestion,
      reviewMode,
    ],
  );

  const handleSetReviewFilter = useCallback(
    (newFilter) => {
      setReviewFilter(newFilter);
      if (isReviewFilterActive(newFilter) && questions.length > 0) {
        if (!isQuestionMatchingFilter(currentQuestion, newFilter)) {
          let firstMatch = questions.findIndex(
            (q, idx) =>
              (q.section || q.subject || "General") === currentSection &&
              isQuestionMatchingFilter(idx, newFilter),
          );
          if (firstMatch === -1) {
            firstMatch = questions.findIndex((_, idx) =>
              isQuestionMatchingFilter(idx, newFilter),
            );
          }
          if (firstMatch !== -1) {
            goToQuestion(firstMatch);
          }
        }
      }
    },
    [
      currentQuestion,
      currentSection,
      isQuestionMatchingFilter,
      isReviewFilterActive,
      questions,
      goToQuestion,
    ],
  );

  // Modern start/resume already seeds the first unit. Only repair a
  // server-confirmed unstarted current unit; never repeat POST on navigation.
  useEffect(() => {
    if (
      reviewMode ||
      loading ||
      !attemptId ||
      !currentSection ||
      sectionTransitionRef.current ||
      Date.now() >= endTimeRef.current
    )
      return;
    const section = findSectionDeadline(
      serverSectionsRef.current,
      currentSection,
    );
    if (
      !section ||
      section.key === "overall" ||
      section.startedAt ||
      failedSectionStartToastsRef.current.has(section.key)
    )
      return;
    failedSectionStartToastsRef.current.add(section.key);
    const session = autosaveSessionRef.current;
    const reservation = {};
    sectionTransitionRef.current = reservation;
    const start = async () => {
      try {
        const response = await apiClient.post(
          `/api/tests/${testId}/attempts/${attemptId}/sections/${encodeURIComponent(section.key)}/start`,
          {},
        );
        if (session === autosaveSessionRef.current && response.data?.data) {
          const timing = response.data.data;
          serverSectionsRef.current = readSectionDeadlines(
            timing,
            timing.serverNow,
          );
        }
      } catch {
        if (mountedRef.current && session === autosaveSessionRef.current)
          toast.error(
            "Could not sync the section start. Reload before continuing.",
          );
      } finally {
        if (sectionTransitionRef.current === reservation)
          sectionTransitionRef.current = null;
      }
    };
    void start();
  }, [attemptId, currentSection, loading, reviewMode, testId]);

  const changeSection = (section) => {
    if (!allowBackwardNavigation) {
      const from = sections.indexOf(currentSection);
      const to = sections.indexOf(section);
      if (from >= 0 && to >= 0 && to < from) {
        toast.error("Backward navigation is disabled for this test.");
        return;
      }
    }
    const targetRemaining = getSectionTimeRemaining(section);
    if (targetRemaining !== null && targetRemaining <= 0) {
      toast.error(`The section "${section}" has expired.`);
      return;
    }
    // Find first question of this section (prefer matching filter in review mode)
    let targetIdx = -1;
    if (reviewMode && isReviewFilterActive(reviewFilter)) {
      targetIdx = questions.findIndex(
        (q, idx) =>
          (q.section || q.subject || "General") === section &&
          isQuestionMatchingFilter(idx, reviewFilter),
      );
    }
    if (targetIdx === -1) {
      targetIdx = questions.findIndex(
        (q) => (q.section || q.subject || "General") === section,
      );
    }
    if (targetIdx !== -1) {
      goToQuestion(targetIdx);
    }
  };

  // Stats calculation. Both counters are clamped at 0: the visited set can be
  // seeded from a stale server attempt / local offline buffer whose indices no
  // longer line up with the current question set, which previously rendered a
  // negative "not visited" tile in the palette.
  const answeredCount = useMemo(
    () =>
      questions.reduce(
        (count, q, idx) =>
          count + (isAttemptAnswerBlank(q, answers[idx]) ? 0 : 1),
        0,
      ),
    [questions, answers],
  );
  const stats = {
    answered: answeredCount,
    notAnswered: Math.max(0, visitedQuestions.size - answeredCount),
    notVisited: Math.max(0, questions.length - visitedQuestions.size),
    review: markedForReview.size,
    correct: reviewFilterCounts.correct,
    wrong: reviewFilterCounts.wrong,
    skipped: reviewFilterCounts.skipped,
  };

  const getSectionTimeRemaining = (section) => {
    if (reviewMode) return null;
    const authoritative = findSectionDeadline(
      serverSectionsRef.current,
      section,
    );
    if (authoritative?.key && authoritative.key !== "overall") {
      if (!authoritative.startedAt) return null;
      if (authoritative.expiresLocallyAt !== null) {
        return Math.min(
          Math.max(
            0,
            Math.ceil((authoritative.expiresLocallyAt - Date.now()) / 1000),
          ),
          getRemainingSeconds(),
        );
      }
    }
    const limit = test?.sectionTimeLimits?.[section];
    if (!limit) return null;
    let spentMs = Number(sectionTimersMsRef.current[section] || 0);
    if (section === currentSection && questionStartTimeRef.current) {
      spentMs += Math.max(0, Date.now() - questionStartTimeRef.current);
    }
    const remaining = Math.max(0, limit - Math.floor(spentMs / 1000));
    return Math.min(remaining, getRemainingSeconds());
  };

  const getSectionTimeColor = (remaining) => {
    if (remaining > 300)
      return "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800";
    if (remaining > 120)
      return "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-300 border-yellow-200 dark:border-yellow-800";
    return "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800";
  };

  const formatSectionTime = (seconds) => {
    // Belt-and-braces: guard the remainder too, so a fractional value that
    // arrives from anywhere (API payload, restored state) can never leak a
    // decimal into the mm:ss string.
    const safeSeconds = Number.isFinite(seconds) ? seconds : 0;
    const m = Math.floor(safeSeconds / 60);
    const s = Math.floor(safeSeconds % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  // Review data may be fetched from the exact-result endpoint rather than
  // navigation state. Preserve recorded seconds (including a recorded zero),
  // instead of inventing a duration rounded up to whole exam minutes.
  const totalReviewTime = readRecordedNumber(
    test?.timeSpent,
    test?.timeTaken,
    test?.time_spent,
    test?.time_taken,
  );
  const reviewCurrentResponse = reviewComparisons[currentQuestion];

  // Handlers
  const handleAnswer = (optionIndex) => {
    if (sectionTransitionRef.current) return;
    if (reviewMode) {
      if (!reattemptMode) return;
      setReviewComparisons((prev) => ({
        ...prev,
        [currentQuestion]: optionIndex,
      }));
      return;
    }
    const latest = autosaveStateRef.current;
    const next = { ...latest.answers };
    if (isAttemptAnswerBlank(questions[currentQuestion], optionIndex))
      delete next[currentQuestion];
    else next[currentQuestion] = optionIndex;
    queueLocalEdit(next, latest.markedForReview);
    setAnswers(next);
  };

  const toggleReview = () => {
    if (sectionTransitionRef.current) return;
    if (reviewMode) return;
    const latest = autosaveStateRef.current;
    const next = new Set(latest.markedForReview);
    if (next.has(currentQuestion)) next.delete(currentQuestion);
    else next.add(currentQuestion);
    queueLocalEdit(latest.answers, next);
    setMarkedForReview(next);
  };

  const clearResponse = () => {
    if (sectionTransitionRef.current) return;
    if (reviewMode) return;
    const latest = autosaveStateRef.current;
    const next = { ...latest.answers };
    delete next[currentQuestion];
    queueLocalEdit(next, latest.markedForReview);
    setAnswers(next);
  };

  const returnToReviewResult = () => {
    if (selectedReview.invalid) {
      navigate("/attempted-tests");
      return;
    }
    const selectedAttempt = selectedReview.attemptId ?? test?.attemptId;
    navigate(
      withResultAttempt(`/${seriesId}/tests/${testId}/result`, selectedAttempt),
      { state: { attemptId: selectedAttempt } },
    );
  };
  const nextReviewIndex =
    reviewMode && isReviewFilterActive(reviewFilter)
      ? questions.findIndex(
          (_, idx) =>
            idx > currentQuestion &&
            isQuestionMatchingFilter(idx, reviewFilter),
        )
      : currentQuestion + 1 < questions.length
        ? currentQuestion + 1
        : -1;

  const nextQuestion = () => {
    if (reviewMode) {
      if (nextReviewIndex >= 0) goToQuestion(nextReviewIndex);
      return;
    }
    if (currentQuestion < questions.length - 1) {
      goToQuestion(currentQuestion + 1);
    }
  };

  const prevQuestion = () => {
    if (reviewMode && isReviewFilterActive(reviewFilter)) {
      let prevIdx = -1;
      for (let i = currentQuestion - 1; i >= 0; i--) {
        if (isQuestionMatchingFilter(i, reviewFilter)) {
          prevIdx = i;
          break;
        }
      }
      if (prevIdx !== -1) {
        goToQuestion(prevIdx);
      }
      return;
    }
    if (!allowBackwardNavigation) return;
    if (currentQuestion > 0) {
      goToQuestion(currentQuestion - 1);
    }
  };

  const getAnsweringSeconds = (now, summary) => {
    const durationMs = (test?.duration || 60) * 60_000;
    const deadline = endTimeRef.current;
    const elapsedMs = durationMs - Math.max(0, deadline - now);
    const openMs =
      summary.openedAt === null
        ? 0
        : Math.max(0, Math.min(now, deadline) - summary.openedAt);
    const rawAnsweringMs = Math.max(
      0,
      elapsedMs - summary.closedSummaryMs - openMs,
    );
    if (openedAlreadyExpiredRef.current) {
      const trackedMs = Object.values(sectionTimersMsRef.current).reduce(
        (sum, ms) => sum + (Number(ms) || 0),
        0,
      );
      if (trackedMs < rawAnsweringMs) {
        return Math.max(0, Math.floor(trackedMs / 1000));
      }
    }
    return Math.max(0, Math.floor(rawAnsweringMs / 1000));
  };

  const closeSubmitSummary = useCallback(() => {
    const summary = summaryTimeRef.current;
    if (
      summary &&
      summary.attemptId === attemptId &&
      summary.openedAt !== null
    ) {
      const now = Date.now();
      summary.closedSummaryMs += Math.max(
        0,
        Math.min(now, endTimeRef.current) - summary.openedAt,
      );
      summary.openedAt = null;
      questionStartTimeRef.current = now;
      activeQuestionIndexRef.current = currentQuestion;
    }
    setSummarySectionTimers(null);
    setShowSubmitSummary(false);
  }, [attemptId, currentQuestion]);

  const confirmSubmit = () => {
    if (reviewMode || submitGuardRef.current || sectionTransitionRef.current)
      return;
    let summary = summaryTimeRef.current;
    if (!summary || summary.attemptId !== attemptId) {
      summary = { attemptId, openedAt: null, closedSummaryMs: 0 };
      summaryTimeRef.current = summary;
    }
    if (summary.openedAt !== null) return;
    const now = Date.now();
    summary.openedAt = now;
    setSummaryAnsweringSeconds(getAnsweringSeconds(now, summary));
    // Flush exact milliseconds before freezing summary section times
    flushActiveQuestionTime(now, currentQuestion);
    questionStartTimeRef.current = null;
    setSummarySectionTimers(computeSectionTimers());
    setShowSubmitSummary(true);
  };

  async function handleSubmit() {
    if (submitGuardRef.current) return;
    if (autosaveSessionRef.current?.conflict) {
      const expiredNow = isTimeExpired || getRemainingSeconds() <= 0;
      const message = expiredNow
        ? "Time expired, but a save conflict prevented auto-submit. Reload the test to resolve it."
        : "Reload the test before submitting so you don't overwrite a newer save.";
      setSubmitFailure({ message, diagnostic: "Save conflict" });
      toast.error(message);
      if (expiredNow) setAutoSubmitFailed(true);
      return;
    }
    submitGuardRef.current = true;

    if (isSubmitting) {
      submitGuardRef.current = false;
      return;
    }

    if (autoSubmitRetryTimerRef.current) {
      clearTimeout(autoSubmitRetryTimerRef.current);
      autoSubmitRetryTimerRef.current = null;
    }

    setIsSubmitting(true);
    try {
      const submittedAnswers = serializeAttemptAnswers(
        questions,
        autosaveStateRef.current.answers ?? answers,
        getRoundedQuestionTimers(),
      );

      // Use test.id or test._id (actual database ID) instead of URL param testId
      // The URL param testId might be a slug or different identifier. Every
      // other access in this handler is optional-chained; these were not,
      // which is a latent TypeError if the test is ever nulled mid-submit.
      let actualTestId = test?.id || test?._id || testId;

      // If testId looks like a string/UUID but we have a numeric ID, use the numeric one
      // PostgreSQL findById only works with numeric IDs
      if (typeof actualTestId === "string" && actualTestId.includes("-")) {
        // This looks like a UUID or slug, try to get numeric ID from test object
        if (typeof test?.id === "number") {
          actualTestId = test.id;
        } else if (typeof test?._id === "number") {
          actualTestId = test._id;
        }
      }

      const sectionTimersData = computeSectionTimers();
      // Keep the exam clock authoritative. The separate display metric
      // excludes time spent in confirmation and never affects the deadline.
      const now = Date.now();
      const summary = summaryTimeRef.current;
      const calculatedTimeSpent = Math.max(
        0,
        (test?.duration || 60) * 60 -
          Math.max(0, Math.ceil((endTimeRef.current - now) / 1000)),
      );

      let response;
      try {
        response = await apiClient.put(`/api/tests/${actualTestId}/submit`, {
          attemptId,
          timeSpent: calculatedTimeSpent,
          ...(summary && summary.attemptId === attemptId
            ? { answeringTimeSeconds: getAnsweringSeconds(now, summary) }
            : {}),
          answers: submittedAnswers,
          markedForReview: Array.from(
            autosaveStateRef.current.markedForReview ?? markedForReview,
          ),
          sectionTimers: sectionTimersData,
          currentSection,
          disableNegativeMarking: false,
          receiptOnly: true,
        });
        if (
          response?.data?.success !== true ||
          !matchesRequestedAttempt(attemptId, response.data?.data?.attemptId)
        )
          throw new Error(
            "Submission was not confirmed for the active attempt",
          );
      } catch (submitError) {
        const status = getErrorStatus(submitError);
        if (status && status !== 409 && status !== 429 && status < 500)
          throw submitError;
        try {
          const receipt = await apiClient.get(
            `/api/tests/${actualTestId}/result/${encodeURIComponent(attemptId)}`,
          );
          const recovered = receipt?.data?.data;
          if (
            receipt?.data?.success !== true ||
            recovered?.isCompleted !== true ||
            String(recovered.attemptId) !== String(attemptId)
          )
            throw submitError;
          response = receipt;
        } catch {
          throw submitError;
        }
      }
      if (
        !mountedRef.current ||
        String(lastAttemptIdRef.current) !== String(attemptId)
      )
        return;

      // Clear client-side dashboard cache & invalidate queries so dashboard, test series, and analytics update immediately
      clearDashboardCache();
      queryClient.invalidateQueries({ queryKey: ["user-attempts"] });
      queryClient.invalidateQueries({ queryKey: ["user-incomplete-attempts"] });
      queryClient.invalidateQueries({ queryKey: ["user-attempts-live"] });
      // ["user-analytics"], ["recent-activity"] and ["attempted-tests"] were
      // never query keys anywhere in the app, so those three invalidations were
      // no-ops: user analytics does not go through React Query at all — it is
      // read via dataService.getUserAnalytics(), which keeps its own 60s Map
      // cache. Evicting the real entry is what actually refreshes it.
      dataService.clearCacheForEndpoint("/users/analytics");
      queryClient.invalidateQueries({ queryKey: ["intelligence-performance"] });
      queryClient.invalidateQueries({ queryKey: ["intelligence-weak-topics"] });
      queryClient.invalidateQueries({
        queryKey: ["intelligence-recommendations"],
      });
      queryClient.invalidateQueries({ queryKey: ["intelligence-streak"] });
      queryClient.invalidateQueries({ queryKey: ["practice-dashboard"] });
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });

      // Adaptive difficulty & recommendations are recorded server-side inside
      // submitAttempt() before test_submitted is emitted; avoid firing one HTTP
      // request per question on submit.

      // Clear the local offline buffer now that the server has the submission.
      if (autosaveSessionRef.current?.scope)
        clearLocalAnswers(autosaveSessionRef.current.scope);

      autoSubmitRetryCountRef.current = 0;
      if (mountedRef.current) setAutoSubmitFailed(false);

      const submittedAttemptId = response.data?.data?.attemptId || attemptId;
      const targetSeriesSlug = test?.seriesSlug || seriesId || "pyp";
      const targetTestId = test?.id || test?._id || testId;
      // A committed, account-scoped receipt can show the score immediately,
      // while the full result (questions/cohort/solutions) still loads.
      if (!checkIsLive(test)) {
        markCommittedResultReceipt(
          accountKey,
          targetTestId,
          submittedAttemptId,
          response.data?.data,
        );
      }
      navigate(
        withResultAttempt(
          `/${targetSeriesSlug}/tests/${targetTestId}/result`,
          submittedAttemptId,
        ),
        {
          replace: true,
          state: { attemptId: submittedAttemptId },
        },
      );
      // Profile metadata is not part of the confirmed result. Keep it fresh
      // without holding navigation or changing a saved submission into an error.
      if (refreshUser) {
        void Promise.resolve()
          .then(() => refreshUser())
          .catch(() => {});
      }
    } catch (error) {
      if (
        !mountedRef.current ||
        String(lastAttemptIdRef.current) !== String(attemptId)
      )
        return;
      const status = getErrorStatus(error);
      const diagnostic = error?.diagnostics || {};
      const specificMessages = {
        REVISION_UNAVAILABLE:
          "This test's published revision is unavailable. Contact support before retrying.",
        TIMING_CONFIGURATION_INVALID:
          "The test timing configuration is invalid. Contact support to repair the paper.",
        SECTION_NOT_STARTED:
          "A required section has no recorded start time. Contact support before retrying.",
        SECTION_CHANGED:
          "The section changed while submission was pending. Return to the test and check its current status.",
        SECTION_EXPIRED:
          "The section time limit was reached. Check your current section before retrying.",
        ATTEMPT_PAUSED: "Resume this attempt before submitting.",
        SESSION_HANDED_OFF:
          "This attempt has moved to another device session. Continue it there.",
        PRO_REQUIRED:
          "Your current access does not allow this action. Contact support if this is unexpected.",
        INVALID_CSRF_TOKEN:
          "The request could not be verified. Keep the test open and contact support if it persists.",
      };
      const message =
        specificMessages[diagnostic.code] ??
        (status === 403
          ? "Submission was rejected. Your attempt has not been confirmed. Keep this page open and contact support with the reference below."
          : status === 401 || status === 419
            ? "Your session could not be verified. Submission is not confirmed."
            : status === 409
              ? "Submission could not be confirmed. Keep your current attempt open."
              : "Submission could not be confirmed. Keep your test open and try again.");
      const reference = [
        Number.isInteger(status) && status >= 100 && status <= 599
          ? `HTTP ${status}`
          : null,
        diagnostic.code,
        diagnostic.requestId ? `Request: ${diagnostic.requestId}` : null,
        diagnostic.vercelId ? `Edge: ${diagnostic.vercelId}` : null,
        diagnostic.vercelError ? `Edge code: ${diagnostic.vercelError}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
      setSubmitFailure({ message, diagnostic: reference });
      toast.error(message);
      // Release the latch on failure so the learner can retry.
      submitGuardRef.current = false;
      const isExpired =
        timeLeftRef.current <= 0 ||
        (endTimeRef.current > 0 && Date.now() >= endTimeRef.current);
      if (isExpired && mountedRef.current) {
        setAutoSubmitFailed(true);
        const isRetryable = !status || status >= 500 || status === 429;
        if (isRetryable && autoSubmitRetryCountRef.current < 3) {
          const delayMs = 2000 * 2 ** autoSubmitRetryCountRef.current;
          autoSubmitRetryCountRef.current += 1;
          autoSubmitRetryTimerRef.current = setTimeout(() => {
            autoSubmitRetryTimerRef.current = null;
            if (mountedRef.current && !submitGuardRef.current) {
              expiredAutoSubmitRef.current = null;
              void handleSubmit();
            }
          }, delayMs);
        }
      }
    } finally {
      if (mountedRef.current) setIsSubmitting(false);
    }
  }

  sectionMonitorHandlersRef.current = {
    getSectionTimeRemaining,
    changeSection,
    handleSubmit,
  };

  // Loading state — CBT layout-matched skeleton
  if (loading)
    return (
      <div
        // Do not recycle the placeholder footer into the question canvas:
        // Chromium measured a large layout shift when React reused those nodes.
        key="assessment-loading"
        role="status"
        aria-busy="true"
        aria-label={reviewMode ? "Loading Test Review" : "Loading Assessment"}
        className="h-[100dvh] md:overflow-hidden flex flex-col md:flex-row bg-gray-50 dark:bg-gray-900 test-interface overscroll-none overscroll-y-none touch-pan-y"
      >
        <span className="sr-only">
          {reviewMode ? "Loading Test Review..." : "Preparing Assessment..."}
        </span>

        {/* Left Column: Header + Main Question Canvas + Bottom Bar */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
          {/* Top Exam Timer/Title Header Skeleton */}
          <header className="bg-white dark:bg-gray-800 shadow-sm z-30 flex-none min-h-[3.25rem] sm:min-h-[3.5rem] md:h-14 py-1 border-b border-gray-200 dark:border-gray-700">
            <div className="h-full px-2 md:px-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <div
                  aria-hidden="true"
                  className="w-8 h-8 rounded-lg skeleton-enhanced shrink-0"
                />
                <div
                  aria-hidden="true"
                  className="h-4 sm:h-5 w-44 sm:w-72 max-w-full rounded skeleton-enhanced"
                />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <div
                  aria-hidden="true"
                  className="h-8 w-24 sm:w-28 rounded-lg skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-8 w-16 rounded-lg skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-8 w-8 rounded-lg skeleton-enhanced md:hidden"
                />
              </div>
            </div>
          </header>

          {/* Main Question Area Skeleton */}
          <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-gray-50 dark:bg-gray-900">
            {/* Section Tabs Strip Skeleton */}
            <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-3 py-2 flex items-center gap-2 overflow-hidden shrink-0">
              {[1, 2, 3, 4].map((tab) => (
                <div
                  key={tab}
                  aria-hidden="true"
                  className="h-8 w-24 sm:w-32 rounded-lg skeleton-enhanced shrink-0"
                />
              ))}
            </div>

            {/* Question Canvas + 4 Option Rows */}
            <div className="flex-1 p-3 pb-10 md:pb-3 overflow-hidden">
              <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-4 sm:p-6 shadow-xs space-y-5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-gray-100 dark:border-gray-700">
                  <div className="flex items-center gap-2">
                    <div
                      aria-hidden="true"
                      className="h-6 w-14 rounded-full skeleton-enhanced"
                    />
                    <div
                      aria-hidden="true"
                      className="h-6 w-20 rounded-md skeleton-enhanced"
                    />
                    <div
                      aria-hidden="true"
                      className="h-6 w-24 rounded-md skeleton-enhanced hidden sm:block"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <div
                      aria-hidden="true"
                      className="h-7 w-7 rounded-lg skeleton-enhanced"
                    />
                    <div
                      aria-hidden="true"
                      className="h-7 w-7 rounded-lg skeleton-enhanced"
                    />
                  </div>
                </div>

                {/* Question Prompt Lines */}
                <div className="space-y-2.5">
                  <div
                    aria-hidden="true"
                    className="h-5 w-full rounded skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-5 w-11/12 rounded skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-5 w-2/3 rounded skeleton-enhanced"
                  />
                </div>

                {/* 4 Option Rows */}
                <div className="space-y-3 pt-2">
                  {[1, 2, 3, 4].map((opt) => (
                    <div
                      key={opt}
                      className="p-3.5 sm:p-4 rounded-xl border border-gray-200 dark:border-gray-700 flex items-center gap-3"
                    >
                      <div
                        aria-hidden="true"
                        className="w-7 h-7 rounded-full skeleton-enhanced shrink-0"
                      />
                      <div
                        aria-hidden="true"
                        className="h-4 flex-1 max-w-md rounded skeleton-enhanced"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Bottom Navigation Bar Skeleton */}
            <div className="border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 py-2.5 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <div
                  aria-hidden="true"
                  className="h-9 w-28 sm:w-36 rounded-lg skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-9 w-20 sm:w-28 rounded-lg skeleton-enhanced"
                />
              </div>
              <div className="flex items-center gap-2">
                <div
                  aria-hidden="true"
                  className="h-9 w-20 sm:w-24 rounded-lg skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-9 w-24 sm:w-32 rounded-lg skeleton-enhanced"
                />
              </div>
            </div>
          </main>
        </div>

        {/* Right Question-Palette Grid Sidebar Skeleton */}
        <aside className="hidden md:flex md:flex-col w-72 md:flex-shrink-0 bg-sky-50 dark:bg-gray-800 md:border-l border-gray-200 dark:border-gray-700">
          <div className="flex items-center gap-2.5 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 px-3 h-14 shrink-0">
            <div
              aria-hidden="true"
              className="h-10 w-10 rounded-full skeleton-enhanced shrink-0"
            />
            <div className="flex-1 min-w-0 space-y-1.5">
              <div
                aria-hidden="true"
                className="h-3.5 w-28 rounded skeleton-enhanced"
              />
              <div
                aria-hidden="true"
                className="h-2.5 w-36 rounded skeleton-enhanced"
              />
            </div>
          </div>

          <div className="border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 grid grid-cols-2 gap-2.5 shrink-0">
            {[1, 2, 3, 4].map((legend) => (
              <div key={legend} className="flex items-center gap-2">
                <div
                  aria-hidden="true"
                  className="w-6 h-6 rounded-full skeleton-enhanced shrink-0"
                />
                <div
                  aria-hidden="true"
                  className="h-3 w-16 rounded skeleton-enhanced"
                />
              </div>
            ))}
          </div>

          <div className="flex-1 p-3 space-y-3 overflow-hidden">
            <div
              aria-hidden="true"
              className="h-4 w-32 rounded skeleton-enhanced"
            />
            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: 20 }).map((_, idx) => (
                <div
                  key={idx}
                  aria-hidden="true"
                  className="h-9 rounded-lg skeleton-enhanced"
                />
              ))}
            </div>
          </div>

          <div className="p-3 border-t border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shrink-0">
            <div
              aria-hidden="true"
              className="h-10 w-full rounded-xl skeleton-enhanced"
            />
          </div>
        </aside>
      </div>
    );

  if (isError) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="bg-white dark:bg-gray-800 rounded-xl p-8 max-w-md w-full text-center shadow-lg">
          <div className="text-red-600 dark:text-red-400 mb-4" role="alert">
            <AlertCircle className="w-8 h-8 mr-2" />
            <span>{errorMessage}</span>
          </div>
          <p className="text-gray-600 dark:text-gray-400 mb-6">
            An error occurred while loading the test.
          </p>
          <button
            onClick={() =>
              reviewMode
                ? setReviewRetry((prev) => prev + 1)
                : setIsError(false)
            }
            className="bg-indigo-600 text-white px-6 py-3 rounded-md hover:bg-indigo-500 transition focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!test) {
    return (
      <div className="min-h-screen flex items-center justify-center dark:bg-gray-900">
        <div className="text-center">
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            Test Not Found
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mb-4">
            The test you're looking for doesn't exist.
          </p>
          <button
            onClick={() => navigate("/test-series")}
            className="text-brand-start hover:underline"
          >
            Back to Test Series
          </button>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center dark:bg-gray-900">
        <div className="text-center">
          <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100 mb-2">
            No Questions Available
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mb-4">
            This test doesn't have any questions yet.
          </p>
          <button
            onClick={() => navigate(-1)}
            className="text-brand-start hover:underline"
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }

  const currentQ = questions[currentQuestion];
  // Build sub-modules for the active section (e.g. Tier-II Section I → M1/M2).
  // Primary: per-question moduleName/moduleNumber.
  // Fallback: test.sections[].modules mapped by cumulative offsets so already-started
  // attempt snapshots still display real module names immediately.
  const { currentSectionModules, activeModuleKey } = (() => {
    const secName = String(currentSection || "")
      .trim()
      .toLowerCase();
    const secIndices = [];
    for (let i = 0; i < questions.length; i += 1) {
      if (
        String(questions[i]?.section || "General")
          .trim()
          .toLowerCase() === secName
      ) {
        secIndices.push(i);
      }
    }
    if (secIndices.length === 0) {
      return { currentSectionModules: [], activeModuleKey: null };
    }

    const fromQuestions = new Map();
    for (const idx of secIndices) {
      const q = questions[idx];
      const rawName = String(q?.moduleName ?? q?.module_name ?? "").trim();
      if (!rawName) continue;
      const numRaw = q?.moduleNumber ?? q?.module_number ?? null;
      const modNum =
        numRaw !== null &&
        numRaw !== undefined &&
        Number.isFinite(Number(numRaw))
          ? Number(numRaw)
          : null;
      const key = `${modNum ?? ""}:${rawName.toLowerCase()}`;
      if (!fromQuestions.has(key)) {
        fromQuestions.set(key, {
          key,
          moduleNumber: modNum,
          name: rawName,
          firstIndex: idx,
          endIndex: idx,
          count: 0,
        });
      }
      const entry = fromQuestions.get(key);
      entry.endIndex = idx;
      entry.count += 1;
    }

    if (fromQuestions.size > 1) {
      const list = [...fromQuestions.values()].sort((a, b) => {
        if (a.moduleNumber != null && b.moduleNumber != null) {
          return a.moduleNumber - b.moduleNumber;
        }
        return a.firstIndex - b.firstIndex;
      });
      const curRaw = String(
        currentQ?.moduleName ?? currentQ?.module_name ?? "",
      ).trim();
      const curNumRaw =
        currentQ?.moduleNumber ?? currentQ?.module_number ?? null;
      const curNum =
        curNumRaw !== null &&
        curNumRaw !== undefined &&
        Number.isFinite(Number(curNumRaw))
          ? Number(curNumRaw)
          : null;
      const activeKey = curRaw
        ? `${curNum ?? ""}:${curRaw.toLowerCase()}`
        : (list.find(
            (m) =>
              currentQuestion >= m.firstIndex && currentQuestion <= m.endIndex,
          )?.key ?? list[0].key);
      return { currentSectionModules: list, activeModuleKey: activeKey };
    }

    const matchedTestSection = (
      Array.isArray(test?.sections) ? test.sections : []
    ).find(
      (s) =>
        String(s?.name || "")
          .trim()
          .toLowerCase() === secName,
    );
    const metaMods = Array.isArray(matchedTestSection?.modules)
      ? matchedTestSection.modules
      : [];
    if (metaMods.length <= 1) {
      return { currentSectionModules: [], activeModuleKey: null };
    }

    let cursor = 0;
    const list = metaMods
      .map((m, idx) => {
        const count = Number(m?.questionCount) || 0;
        const firstPos = Math.min(cursor, secIndices.length - 1);
        const lastPos = Math.min(
          cursor + Math.max(count, 1) - 1,
          secIndices.length - 1,
        );
        cursor += count;
        const modNum =
          m?.moduleNumber != null && Number.isFinite(Number(m.moduleNumber))
            ? Number(m.moduleNumber)
            : idx + 1;
        return {
          key: `${modNum}:${String(m?.name || "").toLowerCase()}`,
          moduleNumber: modNum,
          name: m?.name || `Module ${modNum}`,
          firstIndex: secIndices[firstPos],
          endIndex: secIndices[lastPos],
          count,
        };
      })
      .filter((m) => m.name);

    const active = list.find(
      (m) => currentQuestion >= m.firstIndex && currentQuestion <= m.endIndex,
    );
    return {
      currentSectionModules: list,
      activeModuleKey: active?.key ?? list[0]?.key ?? null,
    };
  })();
  const questionImageUrl =
    currentQ?.image ||
    currentQ?.imageUrl ||
    currentQ?.questionImageUrl ||
    currentQ?.image_url ||
    null;
  const userName = user?.name || user?.fullName || "Student";
  const userInitials =
    userName
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join("")
      .toUpperCase() || "ST";
  return (
    <div
      lang={language === "hi" ? "hi" : "en"}
      className="h-[100dvh] md:overflow-hidden flex flex-col md:flex-row bg-gray-50 dark:bg-gray-900 test-interface overscroll-none overscroll-y-none touch-pan-y"
    >
      <Helmet>
        <title>{test?.title || "Test"} | Trstprep</title>
        <meta name="description" content="Taking test on Trstprep." />
        <meta
          property="og:title"
          content={`${test?.title || "Test"} | Trstprep`}
        />
        <meta property="og:type" content="website" />
      </Helmet>

      {/* Left Column: Header + Main */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
        <TestTimerHeader
          test={test}
          reviewMode={reviewMode}
          seriesId={seriesId}
          testId={testId}
          location={location}
          navigate={navigate}
          timeLeft={frozenTimeLeft}
          endTimeMs={timerEndTimeMs}
          frozenRemainingSec={frozenTimeLeft}
          isPaused={isPaused}
          handleResume={handleResume}
          handlePause={handlePause}
          language={language}
          setLanguage={setLanguage}
          requestFullscreenSafely={requestFullscreenSafely}
          showPalette={showPalette}
          setShowPalette={setShowPalette}
          showPauseModal={showPauseModal}
          pauseDialogRef={pauseDialogRef}
          answers={answers}
          questions={questions}
          formatTime={formatTime}
          reattemptMode={reattemptMode}
          toggleReattemptMode={toggleReattemptMode}
        />

        {/* Main Question Area */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-gray-50 dark:bg-gray-900">
          {!reviewMode &&
            isTimeExpired &&
            autoSubmitFailed &&
            !isSubmitting && (
              <div
                role="alert"
                className="bg-rose-600 text-white px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold shrink-0"
              >
                <span>
                  {autosaveSessionRef.current?.conflict
                    ? "Time expired, and a save conflict prevented auto-submit. Reload the test to resolve it."
                    : submitFailure?.message ||
                      "Time expired, and submitting your test failed. Please retry."}
                  {!autosaveSessionRef.current?.conflict &&
                    submitFailure?.diagnostic && (
                      <span className="block break-all font-mono">
                        {submitFailure.diagnostic}
                      </span>
                    )}
                </span>
                <div className="flex items-center gap-2">
                  {autosaveSessionRef.current?.conflict ? (
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="px-2.5 py-1 rounded-md bg-white text-rose-700 font-bold hover:bg-rose-50"
                    >
                      Reload Test
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        autoSubmitRetryCountRef.current = 0;
                        expiredAutoSubmitRef.current = null;
                        void handleSubmit();
                      }}
                      className="px-2.5 py-1 rounded-md bg-white text-rose-700 font-bold hover:bg-rose-50"
                    >
                      Retry Submit
                    </button>
                  )}
                </div>
              </div>
            )}
          {/* Section Tabs in Review Mode: Edge-to-edge subheader bar with ZERO gap to screen edges */}
          {reviewMode && (
            <SectionTabs
              sections={sections}
              currentSection={currentSection}
              changeSection={changeSection}
              getSectionTimeRemaining={getSectionTimeRemaining}
              getSectionTimeColor={getSectionTimeColor}
              formatSectionTime={formatSectionTime}
              reviewMode={reviewMode}
              reviewFilter={reviewFilter}
              setReviewFilter={handleSetReviewFilter}
              reviewFilterCounts={reviewFilterCounts}
              language={language}
              setLanguage={setLanguage}
              modules={currentSectionModules}
              activeModule={activeModuleKey}
              onSelectModule={(mod) => void goToQuestion(mod.firstIndex)}
            />
          )}

          {/* Scrollable Content */}
          <div
            className={`flex-1 ${
              reviewMode ? "p-2 sm:p-3" : "p-3"
            } pb-10 md:pb-3 scroll-smooth overflow-y-auto overscroll-contain`}
          >
            <div className="w-full max-w-none flex flex-col min-h-full">
              {/* Section Tabs (only in test-taking mode) */}
              {!reviewMode && (
                <SectionTabs
                  sections={sections}
                  currentSection={currentSection}
                  changeSection={changeSection}
                  getSectionTimeRemaining={getSectionTimeRemaining}
                  getSectionTimeColor={getSectionTimeColor}
                  formatSectionTime={formatSectionTime}
                  reviewMode={reviewMode}
                  reviewFilter={reviewFilter}
                  setReviewFilter={handleSetReviewFilter}
                  reviewFilterCounts={reviewFilterCounts}
                  language={language}
                  setLanguage={setLanguage}
                  modules={currentSectionModules}
                  activeModule={activeModuleKey}
                  onSelectModule={(mod) => void goToQuestion(mod.firstIndex)}
                />
              )}

              {/* Question Card */}
              <QuestionViewer
                currentQ={currentQ}
                relatedPracticeHref={
                  reviewMode
                    ? similarPracticeHref(
                        currentQ,
                        test?.attemptId ?? selectedReview.attemptId,
                      )
                    : null
                }
                currentQuestion={currentQuestion}
                adaptiveLevel={adaptiveLevel}
                adaptiveScore={adaptiveScore}
                test={test}
                reviewMode={reviewMode}
                interactiveReviewEnabled={reattemptMode}
                reattemptMode={reattemptMode}
                toggleReattemptMode={toggleReattemptMode}
                clearCurrentReattempt={clearCurrentReattempt}
                reviewCurrentResponse={reviewCurrentResponse}
                totalReviewTime={totalReviewTime}
                questionTimers={questionTimers}
                isPaused={isPaused}
                questionStartTimeRef={questionStartTimeRef}
                formatTime={formatTime}
                setShowDiscussions={setShowDiscussions}
                toggleSaveQuestion={toggleSaveQuestion}
                savedQuestions={savedQuestions}
                questionImageUrl={questionImageUrl}
                setShowImageZoom={setShowImageZoom}
                language={language}
                answers={answers}
                handleAnswer={handleAnswer}
                resolveCorrectIndex={resolveCorrectIndex}
                showReviewExplanation={showReviewExplanation}
                setShowReviewExplanation={setShowReviewExplanation}
              />
            </div>
          </div>

          {/* Combined Navigation Footer */}
          <TestBottomBar
            prevQuestion={prevQuestion}
            nextQuestion={nextQuestion}
            currentQuestion={currentQuestion}
            questionsLength={questions.length}
            atEnd={
              reviewMode
                ? nextReviewIndex < 0
                : currentQuestion === questions.length - 1
            }
            onFinish={reviewMode ? returnToReviewResult : confirmSubmit}
            reviewMode={reviewMode}
            toggleReview={toggleReview}
            markedForReview={markedForReview}
            clearResponse={clearResponse}
            answers={answers}
          />
        </main>
      </div>

      {/* Question Palette - Sidebar */}
      <QuestionPalette
        showPalette={showPalette}
        setShowPalette={setShowPalette}
        user={user}
        userName={userName}
        userInitials={userInitials}
        userEmail={user?.email || ""}
        stats={stats}
        currentSectionStats={currentSectionStats}
        currentSection={currentSection}
        sections={sections}
        changeSection={changeSection}
        getSectionTimeRemaining={getSectionTimeRemaining}
        getSectionTimeColor={getSectionTimeColor}
        formatSectionTime={formatSectionTime}
        currentSectionIndexes={currentSectionIndexes}
        getQuestionStatus={getQuestionStatus}
        questions={questions}
        currentQuestion={currentQuestion}
        goToQuestion={goToQuestion}
        reviewMode={reviewMode}
        reviewFilter={reviewFilter}
        confirmSubmit={confirmSubmit}
        isSubmitting={isSubmitting}
        onBackToResult={returnToReviewResult}
      />

      {/* Submit Summary Modal */}
      <SubmitSummaryModal
        isOpen={showSubmitSummary}
        onClose={closeSubmitSummary}
        onSubmit={handleSubmit}
        isSubmitting={isSubmitting}
        submitFailure={submitFailure}
        testTitle={test?.title || "Test Paper"}
        answeringTimeSeconds={summaryAnsweringSeconds}
        questions={questions}
        sections={sections}
        answers={answers}
        markedForReview={markedForReview}
        visitedQuestions={visitedQuestions}
        sectionTimers={summarySectionTimers ?? computeSectionTimers()}
        dialogRef={submitDialogRef}
      />

      {/* Question Notes Panel */}
      <Suspense fallback={null}>
        <QuestionNotes
          isOpen={showNotes}
          onClose={() => setShowNotes(false)}
          questionId={currentQ?.id || currentQ?._id || currentQuestion}
          contextId={testId}
        />
      </Suspense>

      {/* Question Discussions Panel (Review mode only) */}
      {reviewMode && (
        <Suspense fallback={null}>
          <QuestionDiscussions
            isOpen={showDiscussions}
            onClose={() => setShowDiscussions(false)}
            questionId={currentQ?.id || currentQ?._id || currentQuestion}
            contextId={testId}
          />
        </Suspense>
      )}

      {/* Image zoom overlay */}
      <ImageZoomModal
        isOpen={showImageZoom && Boolean(questionImageUrl)}
        imageUrl={questionImageUrl}
        questionNumber={currentQuestion + 1}
        onClose={() => setShowImageZoom(false)}
      />
    </div>
  );
}

export default TestInterface;
