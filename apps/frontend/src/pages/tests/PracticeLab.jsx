import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  useSearchParams,
  useNavigate,
  useParams,
  useLocation,
} from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import { apiClient } from "../../shared/lib/apiClient";
import { parseSimilarPractice } from "../../shared/utils/similarPractice.js";
import { practiceAPI } from "../../shared/lib/practiceAPI";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import FundamentalsGym from "./components/FundamentalsGym";
import SpeedDrillCatalog from "./components/SpeedDrillCatalog.jsx";
import PracticeWorkspace from "./components/PracticeWorkspace";
import PracticeSessionCanvas from "./components/PracticeSessionCanvas";
import PracticeTopicTree from "./components/PracticeTopicTree";
import ClickableCard from "../../shared/components/ui/ClickableCard.jsx";
import { useProPass } from "@trstprep/shared-hooks";
import SEO from "../../shared/components/SEO";

function formatSlugToTitle(slug) {
  if (!slug) return "";
  return String(slug)
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

import {
  BookOpen,
  Flame,
  Star,
  Award,
  Layers,
  ArrowRight,
  Sparkles,
  AlertCircle,
  ArrowLeft,
  Play,
  ChevronDown,
  RotateCcw,
  Check,
} from "lucide-react";
import {
  getErrorDetails,
  getErrorMessage,
} from "../../shared/lib/apiClient.js";

// ════════════════════════════════════════════════════════════════════════════
// SUBPAGE & SCREEN ROUTING MAPS
// ════════════════════════════════════════════════════════════════════════════
const SUBPAGE_TO_SCREEN = {
  "exam-practice": "exam_practice",
  exam_practice: "exam_practice",
  exams: "exam_practice",
  chapter: "chapter_detail",
  "chapter-detail": "chapter_detail",
  chapter_detail: "chapter_detail",
  fundamentals: "fundamentals",
  setup: "setup",
  session: "session",
  complete: "complete",
  dashboard: "dashboard",
  mistakes: "mistakes",
  "mistake-book": "mistakes",
};

const SCREEN_TO_SUBPAGE = {
  dashboard: "",
  exam_practice: "exam-practice",
  chapter_detail: "chapter",
  fundamentals: "fundamentals",
  setup: "setup",
  session: "session",
  complete: "complete",
  mistakes: "mistakes",
};

// ════════════════════════════════════════════════════════════════════════════
// EXAM LIST DATASET
// ════════════════════════════════════════════════════════════════════════════
const EXAM_OPTIONS = [
  {
    id: "ssc",
    name: "SSC Exams",
    label: "SSC CGL, CHSL, MTS, CPO, GD",
    category: "Staff Selection Commission",
  },
  {
    id: "railway",
    name: "Railway Exams",
    label: "NTPC, Group D, ALP, JE",
    category: "Indian Railways",
  },
  {
    id: "banking",
    name: "Banking Exams",
    label: "IBPS PO, Clerk, SBI PO, RRB",
    category: "Banking & Insurance",
  },
  {
    id: "upsc",
    name: "UPSC & Defence",
    label: "CSAT, CDS, NDA, AFCAT",
    category: "Civil Services & Defence",
  },
  {
    id: "state",
    name: "State PSCs",
    label: "UPPSC, BPSC, MPPSC, RAS",
    category: "State Level Exams",
  },
];

const getQuestionCount = (item) =>
  Number(item?.questionCount ?? item?.question_count ?? item?.count ?? 0);

const getSubjectIcon = (subject) => {
  const name = String(subject?.name || subject?.title || "").toLowerCase();
  if (name.includes("quant") || name.includes("math")) return "🔢";
  if (name.includes("reason")) return "🧩";
  if (name.includes("science")) return "🧪";
  if (name.includes("computer")) return "💻";
  if (name.includes("gk") || name.includes("general knowledge")) return "🏛️";
  return "📖";
};

// Static style map for practice-set cards. Module scope so its identity is
// stable — ChapterDetailView's getAvailableSets is memoized and closes over it.
const practiceSetStyles = {
  quick: {
    bg: "bg-indigo-50 dark:bg-indigo-900/30",
    border: "border-indigo-200 dark:border-indigo-800",
    text: "text-indigo-700 dark:text-indigo-300",
    btn: "bg-indigo-600 hover:bg-indigo-700",
  },
  easy: {
    bg: "bg-emerald-50 dark:bg-emerald-900/20",
    border: "border-emerald-200 dark:border-emerald-800",
    text: "text-emerald-700 dark:text-emerald-300",
    btn: "bg-emerald-600 hover:bg-emerald-700",
  },
  medium: {
    bg: "bg-amber-50 dark:bg-amber-900/20",
    border: "border-amber-200 dark:border-amber-800",
    text: "text-amber-700 dark:text-amber-300",
    btn: "bg-amber-500 hover:bg-amber-600",
  },
  hard: {
    bg: "bg-red-50 dark:bg-red-900/20",
    border: "border-red-200 dark:border-red-800",
    text: "text-red-700 dark:text-red-300",
    btn: "bg-red-600 hover:bg-red-700",
  },
  full: {
    bg: "bg-purple-50 dark:bg-purple-900/20",
    border: "border-purple-200 dark:border-purple-800",
    text: "text-purple-700 dark:text-purple-300",
    btn: "bg-purple-600 hover:bg-purple-700",
  },
};

export default function PracticeLab() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { subpage, subjectSlug, chapterSlug, examSlug } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const similarRequest = parseSimilarPractice(searchParams);
  const similarKey = similarRequest ? searchParams.toString() : null;
  const modes = searchParams.getAll("mode");
  const savedPracticeKey =
    modes.length === 1 && ["bookmark", "bookmarks"].includes(modes[0])
      ? location.key
      : null;
  const [savedPracticeRetry, setSavedPracticeRetry] = useState(0);
  const [savedPracticeFailure, setSavedPracticeFailure] = useState(null);
  const [similarRetry, setSimilarRetry] = useState(0);
  const [similarFailure, setSimilarFailure] = useState(null);
  const similarLaunchRef = useRef(null);

  // Screen state initialized from URL subpage / searchParams if present
  const initialSubpage =
    subpage || searchParams.get("view") || searchParams.get("subpage");
  const [screen, setScreen] = useState(() => {
    if (chapterSlug || searchParams.get("chapterId")) return "chapter_detail";
    if (subjectSlug || examSlug) return "exam_practice";
    if (initialSubpage && SUBPAGE_TO_SCREEN[initialSubpage]) {
      return SUBPAGE_TO_SCREEN[initialSubpage];
    }
    return "dashboard";
  }); // dashboard | setup | session | fundamentals | complete | exam_practice | chapter_detail

  const [activeSession, setActiveSession] = useState(null);
  const [canvasMode, setCanvasMode] = useState(false);
  const [completeSummary, setCompleteSummary] = useState(null);
  const [selectedChapter, setSelectedChapter] = useState(null);
  // Where the user launched the session from — "Back to Section" returns here.
  // Persisted so back-navigation survives a reload of the session screen.
  const [sessionReturnScreen, setSessionReturnScreen] = useState(() => {
    try {
      return sessionStorage.getItem("practice_session_return") || "dashboard";
    } catch {
      return "dashboard";
    }
  });
  const persistReturnScreen = (value) => {
    setSessionReturnScreen(value || "dashboard");
    try {
      sessionStorage.setItem("practice_session_return", value || "dashboard");
    } catch {
      // ignore
    }
  };
  // Prevents duplicate sessions
  const deepLinkLaunchedRef = useRef(false);
  const bookmarkLaunchRef = useRef(null);

  // Exam Selection State
  const [selectedExam, setSelectedExam] = useState(() => {
    try {
      const saved = localStorage.getItem("trstprep_user_exam");
      return saved ? JSON.parse(saved) : EXAM_OPTIONS[0];
    } catch {
      return EXAM_OPTIONS[0];
    }
  });
  const [showExamModal, setShowExamModal] = useState(false);

  // Dynamic root categories for target exams with EXAM_OPTIONS as baseline
  const { data: rootCategories } = useQuery({
    queryKey: ["test-categories-roots"],
    enabled: !similarRequest && savedPracticeKey == null,
    queryFn: async () => {
      const res = await apiClient.get("/api/test-categories/roots");
      return res.data?.data || res.data || [];
    },
    staleTime: 10 * 60 * 1000,
  });

  const availableExams = useMemo(() => {
    if (Array.isArray(rootCategories) && rootCategories.length > 0) {
      return rootCategories.map((c) => ({
        id: c.slug || String(c.id),
        name: c.name,
        label: c.description || c.subCategoryNames || c.name,
        category: c.name,
      }));
    }
    return EXAM_OPTIONS;
  }, [rootCategories]);

  // Authoritative curriculum tree from database
  const { data: treeData } = useQuery({
    queryKey: ["practice-tree"],
    enabled: !similarRequest && savedPracticeKey == null,
    queryFn: practiceAPI.getTree,
    staleTime: 5 * 60 * 1000,
  });

  // Fallback: flat subjects list when the tree has no subjects (e.g. pruned
  // tree or partial backend response). Merged into dbSubjects below.
  const { data: subjectsFallback } = useQuery({
    queryKey: ["practice-subjects"],
    enabled: !similarRequest && savedPracticeKey == null,
    queryFn: practiceAPI.getSubjects,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const dbSubjects = useMemo(() => {
    if (Array.isArray(treeData?.subjects) && treeData.subjects.length > 0)
      return treeData.subjects;
    const flat = Array.isArray(subjectsFallback)
      ? subjectsFallback
      : subjectsFallback?.subjects;
    return Array.isArray(flat) ? flat : [];
  }, [treeData, subjectsFallback]);

  const allChapters = useMemo(() => {
    return dbSubjects.flatMap((s) =>
      (s.chapters || []).map((c) => ({
        ...c,
        subjectId: s.id,
        subjectSlug: s.slug,
        subjectName: s.name || s.title,
      })),
    );
  }, [dbSubjects]);

  // Synchronize screen changes to the URL
  const navigateScreen = (newScreen, options = {}) => {
    setScreen(newScreen);
    let targetPath = "/practice";
    if (newScreen === "mistakes") {
      targetPath = "/practice/mistakes";
    } else if (newScreen === "chapter_detail") {
      const c = options.chapter || selectedChapter;
      if (c) {
        const cSlug =
          c.slug || c.title?.toLowerCase().replace(/[^a-z0-9]+/g, "-") || c.id;
        const sSlug = options.subjectSlug || c.subjectSlug || subjectSlug;
        targetPath = sSlug
          ? `/practice/subject/${sSlug}/${cSlug}`
          : `/practice/chapter/${cSlug}`;
      } else {
        targetPath = "/practice/chapter";
      }
    } else if (newScreen === "exam_practice") {
      if (options.subjectSlug) {
        targetPath = `/practice/subject/${options.subjectSlug}`;
      } else if (options.examSlug) {
        targetPath = `/practice/exam/${options.examSlug}`;
      } else if (selectedExam?.id) {
        targetPath = `/practice/exam/${selectedExam.id}`;
      } else {
        targetPath = "/practice/exam-practice";
      }
    } else if (SCREEN_TO_SUBPAGE[newScreen]) {
      targetPath = `/practice/${SCREEN_TO_SUBPAGE[newScreen]}`;
    }

    const nextParams = new URLSearchParams(options.query || {});
    const searchStr = nextParams.toString() ? `?${nextParams.toString()}` : "";
    const fullTarget = `${targetPath}${searchStr}`;
    if (location.pathname + location.search !== fullTarget) {
      navigate(fullTarget, { replace: options.replace ?? false });
    }
  };

  // Match chapter or subject or exam from URL slugs
  useEffect(() => {
    if (chapterSlug || searchParams.get("chapterId")) {
      const target = chapterSlug || searchParams.get("chapterId");
      if (allChapters.length > 0) {
        const matched = allChapters.find(
          (c) =>
            c.slug === target ||
            String(c.id) === target ||
            c.publicId === target ||
            c.title?.toLowerCase().replace(/[^a-z0-9]+/g, "-") === target,
        );
        if (matched) {
          setSelectedChapter(matched);
          setScreen((curr) =>
            curr !== "session" && curr !== "complete" ? "chapter_detail" : curr,
          );
        }
      }
    } else if (subjectSlug) {
      setScreen((curr) =>
        curr !== "session" && curr !== "complete" ? "exam_practice" : curr,
      );
    } else if (examSlug) {
      const matchedExam = availableExams.find(
        (e) =>
          e.id === examSlug || e.id.toLowerCase() === examSlug.toLowerCase(),
      );
      if (matchedExam) {
        setSelectedExam(matchedExam);
        try {
          localStorage.setItem(
            "trstprep_user_exam",
            JSON.stringify(matchedExam),
          );
        } catch {
          // ignore quota / blocked storage failures
        }
      }
      setScreen((curr) =>
        curr !== "session" && curr !== "complete" ? "exam_practice" : curr,
      );
    } else if (subpage && SUBPAGE_TO_SCREEN[subpage]) {
      setScreen(SUBPAGE_TO_SCREEN[subpage]);
    } else if (!subpage && location.pathname === "/practice") {
      setScreen((curr) =>
        curr !== "session" && curr !== "complete" ? "dashboard" : curr,
      );
    }
  }, [
    chapterSlug,
    subjectSlug,
    examSlug,
    subpage,
    allChapters,
    searchParams,
    location.pathname,
  ]);

  // Dynamic SEO Title based on current screen & active entity
  const pageTitle = useMemo(() => {
    if (screen === "session") {
      const qIndex = (activeSession?.currentIndex ?? 0) + 1;
      const total =
        activeSession?.totalQuestions || activeSession?.questions?.length || 10;
      const entity =
        selectedChapter?.title ||
        (chapterSlug ? formatSlugToTitle(chapterSlug) : "Daily Drill");
      return `Practicing: ${entity} (Q ${qIndex}/${total})`;
    }
    if (screen === "complete") {
      const entity =
        selectedChapter?.title ||
        (chapterSlug ? formatSlugToTitle(chapterSlug) : "Session");
      return `${entity} Results & Review`;
    }
    if (screen === "chapter_detail") {
      const entity =
        selectedChapter?.title ||
        (chapterSlug ? formatSlugToTitle(chapterSlug) : "Chapter");
      return `${entity} Practice - Tests & Topics`;
    }
    if (screen === "exam_practice") {
      const examName =
        selectedExam?.name ||
        (examSlug ? formatSlugToTitle(examSlug) : "All Exams");
      const subName = subjectSlug ? formatSlugToTitle(subjectSlug) : null;
      return subName
        ? `${subName} Practice - ${examName}`
        : `${examName} Practice Drills`;
    }
    if (screen === "fundamentals") {
      return "Core Fundamentals & Formulas";
    }
    if (screen === "setup") {
      return "Custom Practice Setup Wizard";
    }
    if (screen === "mistakes") {
      return "Revision Vault - Weak Areas & Mistakes";
    }
    if (subpage === "mistakes" || searchParams.get("mode") === "mistakes") {
      return "Revision Vault - Weak Areas & Mistakes";
    }
    return "Practice Lab - Adaptive Drills & Questions";
  }, [
    screen,
    activeSession,
    selectedChapter,
    chapterSlug,
    selectedExam,
    examSlug,
    subjectSlug,
    subpage,
    searchParams,
  ]);

  // Select Exam Action
  const handleSelectExam = (exam) => {
    setSelectedExam(exam);
    localStorage.setItem("trstprep_user_exam", JSON.stringify(exam));
    setShowExamModal(false);
    navigateScreen("exam_practice", { examSlug: exam.id });
  };

  // Handle clicking "Exam & Concepts" card on Dashboard
  const handleOpenExamPractice = () => {
    if (!selectedExam) {
      setShowExamModal(true);
    } else {
      navigateScreen("exam_practice", { examSlug: selectedExam.id });
    }
  };

  // Start new practice session
  const handleStartSession = async (config) => {
    // Only auto-request fullscreen on mobile devices, not on PC / desktop
    const isMobileDevice =
      typeof window !== "undefined" &&
      (window.innerWidth < 768 ||
        /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
          navigator.userAgent || "",
        ));
    if (isMobileDevice) {
      try {
        const el = document.documentElement;
        const fn =
          el.requestFullscreen ||
          el.webkitRequestFullscreen ||
          el.mozRequestFullScreen ||
          el.msRequestFullscreen;
        const fsEl =
          document.fullscreenElement ||
          document.webkitFullscreenElement ||
          document.mozFullScreenElement ||
          document.msFullscreenElement;
        if (fn && !fsEl) {
          fn.call(el).catch(() => {});
        }
      } catch {
        // ignore
      }
    }

    try {
      const session = await practiceAPI.startSession({
        mode: config.mode || "learn",
        subjectId: config.subjectId,
        chapterId: config.chapterId,
        topicId: config.topicId,
        subtopicId: config.subtopicId,
        testId: config.testId,
        difficulty: config.difficulty || "mixed",
        targetCount: config.count || 20,
      });
      setSessionReturnScreen(screen || "dashboard");
      try {
        sessionStorage.setItem(
          "practice_session_return",
          screen || "dashboard",
        );
      } catch {
        // ignore
      }
      setActiveSession(session);
      navigateScreen("session");
    } catch (err) {
      toast.error(getErrorMessage(err) || "Failed to start practice session");
    }
  };

  // Related-practice deep links must use their exact seed and never fall back
  // to the generic dashboard or randomly selected questions. Reuse the single
  // pending POST across StrictMode's effect replay; a failed request keeps the
  // link intact and requires a deliberate retry.
  useEffect(() => {
    if (similarKey == null) return;
    const request = parseSimilarPractice(new URLSearchParams(similarKey));
    if (!request || request.error) return;
    let active = true;
    const key = JSON.stringify([location.key, similarKey, similarRetry]);
    if (similarLaunchRef.current?.key !== key) {
      similarLaunchRef.current = {
        key,
        promise: practiceAPI.startSession(request),
      };
    }
    similarLaunchRef.current.promise
      .then((session) => {
        if (!active) return;
        setSessionReturnScreen("dashboard");
        try {
          sessionStorage.setItem("practice_session_return", "dashboard");
        } catch {}
        setActiveSession(session);
        navigateScreen("session", { replace: true });
      })
      .catch((err) => {
        if (active)
          setSimilarFailure({
            key: similarKey,
            retry: similarRetry,
            message:
              getErrorDetails(err)?.code === "NO_RELATED_PRACTICE_QUESTIONS"
                ? "No eligible related practice questions are available for this question."
                : getErrorMessage(err) ||
                  "Related questions are unavailable. Try again.",
          });
      });
    return () => {
      active = false;
    };
  }, [similarKey, similarRetry, location.key]);

  // Explicit Saved Questions entry. Share the pending POST across StrictMode
  // replay, and replace the link only after an active session is returned.
  // Clearing URL parameters before completion could overwrite the session URL.
  useEffect(() => {
    if (savedPracticeKey == null) return;
    let active = true;
    const key = JSON.stringify([savedPracticeKey, savedPracticeRetry]);
    if (bookmarkLaunchRef.current?.key !== key) {
      bookmarkLaunchRef.current = {
        key,
        promise: practiceAPI.startSession({
          mode: "bookmark",
          targetCount: 25,
          difficulty: "mixed",
        }),
      };
    }
    bookmarkLaunchRef.current.promise
      .then((session) => {
        if (!active) return;
        setSessionReturnScreen("dashboard");
        try {
          sessionStorage.setItem("practice_session_return", "dashboard");
        } catch {}
        setActiveSession(session);
        navigateScreen("session", { replace: true });
      })
      .catch((err) => {
        if (!active) return;
        setSavedPracticeFailure({
          key,
          message:
            getErrorMessage(err) || "Failed to start saved-question practice",
        });
      });
    return () => {
      active = false;
    };
  }, [savedPracticeKey, savedPracticeRetry]);

  // Handle URL query parameters (e.g. ?mode=mistakes&testId=123 or ?mode=subject&subjectId=...&chapterId=...)
  useEffect(() => {
    if (parseSimilarPractice(searchParams) || savedPracticeKey != null) return;
    const modeParam = searchParams.get("mode");
    const testIdParam = searchParams.get("testId");
    const subjectIdParam = searchParams.get("subjectId");
    const chapterIdParam = searchParams.get("chapterId");

    if (modeParam === "mistakes") {
      // Guard against StrictMode double-invocation / rapid remounts
      if (!deepLinkLaunchedRef.current) {
        deepLinkLaunchedRef.current = true;
        handleStartSession({
          mode: "mistakes",
          testId: testIdParam || undefined,
          subjectId: subjectIdParam || undefined,
          count: 25,
        });
      }
      setSearchParams({}, { replace: true });
    } else if (modeParam === "subject" || (subjectIdParam && chapterIdParam)) {
      if (!deepLinkLaunchedRef.current) {
        deepLinkLaunchedRef.current = true;
        handleStartSession({
          mode: modeParam || "learn",
          subjectId: subjectIdParam,
          chapterId: chapterIdParam,
          count: 10,
        });
      }
      setSearchParams({}, { replace: true });
    }
  }, [searchParams]);

  // Reset the deep-link guard when navigation changes so a stale
  // ?mode=subject does not persist across route transitions.
  useEffect(() => {
    deepLinkLaunchedRef.current = false;
  }, [location.key, location.search]);

  // Session/complete reload recovery: if the URL says session/complete but
  // in-memory state was lost (reload), try to recover the active session
  // from the backend instead of rendering a blank screen.
  useEffect(() => {
    if (
      (screen === "session" || screen === "complete") &&
      activeSession == null &&
      completeSummary == null
    ) {
      let cancelled = false;
      practiceAPI
        .getActiveSession()
        .then((recovered) => {
          if (cancelled) return;
          if (recovered?.id ?? recovered?.sessionId ?? recovered?.session_id) {
            setActiveSession(recovered);
            if (screen === "complete") setScreen("session");
          } else {
            navigate("/practice", { replace: true });
          }
        })
        .catch(() => {
          if (!cancelled) navigate("/practice", { replace: true });
        });
      return () => {
        cancelled = true;
      };
    }
  }, [screen]);

  // Reset window scroll to top whenever screen changes (e.g. mobile card tap)
  useEffect(() => {
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
  }, [screen]);

  // Quick Smart Entry Point Launcher
  const handleLaunchSmartEntry = async (mode, topicId = null) => {
    await handleStartSession({
      mode,
      topicId,
      count: 15,
      difficulty: "medium",
    });
  };

  if (similarRequest) {
    const message =
      similarRequest.error ||
      (similarFailure?.key === similarKey &&
      similarFailure.retry === similarRetry
        ? similarFailure.message
        : null);
    return (
      <section className="min-h-[50vh] flex flex-col items-center justify-center p-6 text-center">
        <h1 className="text-xl font-bold mb-3">Practice Similar Questions</h1>
        {message ? (
          <>
            <p role="alert" className="text-slate-600 dark:text-slate-300 mb-4">
              {message}
            </p>
            {!similarRequest.error && (
              <button
                type="button"
                onClick={() => setSimilarRetry((n) => n + 1)}
                className="px-4 py-2 font-bold bg-indigo-600 text-white rounded-lg mb-3"
              >
                Retry
              </button>
            )}
          </>
        ) : (
          <p role="status" aria-live="polite">
            Preparing questions related to the selected question…
          </p>
        )}
        <button
          type="button"
          onClick={() => navigate("/practice", { replace: true })}
          className="mt-4 text-indigo-600 font-bold"
        >
          Back to Practice Lab
        </button>
      </section>
    );
  }

  // Do not mount the ordinary dashboard and its session launch controls until
  // this explicit session request finishes. A competing POST would deactivate
  // the first session on the server.
  if (savedPracticeKey != null) {
    const key = JSON.stringify([savedPracticeKey, savedPracticeRetry]);
    const message =
      savedPracticeFailure?.key === key ? savedPracticeFailure.message : null;
    return (
      <section className="min-h-[50vh] flex flex-col items-center justify-center p-6 text-center">
        <h1 className="text-xl font-bold mb-3">Practice Saved Questions</h1>
        {message ? (
          <>
            <p role="alert" className="text-slate-600 dark:text-slate-300 mb-4">
              {message}
            </p>
            <button
              type="button"
              onClick={() => setSavedPracticeRetry((n) => n + 1)}
              className="px-4 py-2 font-bold bg-indigo-600 text-white rounded-lg mb-3"
            >
              Retry
            </button>
          </>
        ) : (
          <p role="status" aria-live="polite">
            Preparing your saved questions…
          </p>
        )}
        <button
          type="button"
          onClick={() => navigate("/bookmarks?view=question", { replace: true })}
          className="mt-4 text-indigo-600 font-bold"
        >
          Back to Saved Questions
        </button>
      </section>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-gray-900 font-sans">
      <SEO
        title={pageTitle}
        description="Master competitive exam topics with topic-wise drills, previous-year question sets, and real-time accuracy analytics on Trstprep Practice Lab."
        path={location.pathname}
      />
      {/* One-Time Choose Exam Modal */}
      {showExamModal && (
        <ChooseExamModal
          options={availableExams}
          onSelectExam={handleSelectExam}
          onClose={() => setShowExamModal(false)}
        />
      )}

      {/* Top Header Breadcrumb */}
      {screen === "dashboard" && (
        <div className="hidden sm:block bg-white dark:bg-gray-800 border-b border-slate-100 dark:border-gray-700">
          <div className="max-w-6xl mx-auto px-4">
            <Breadcrumb
              items={[{ label: "Home", path: "/" }, { label: "Practice Lab" }]}
            />
          </div>
        </div>
      )}

      {screen === "dashboard" && <SpeedDrillCatalog />}

      {/* Screen 1: Dashboard Hub */}
      {screen === "dashboard" && (
        <PracticeHubDashboard
          selectedExam={selectedExam}
          onOpenExamPractice={handleOpenExamPractice}
          onStartSession={handleStartSession}
          onOpenFundamentals={() => navigateScreen("fundamentals")}
          onLaunchSmart={handleLaunchSmartEntry}
          onResume={async (session) => {
            // Only auto-request fullscreen on mobile devices, not on PC / desktop
            const isMobileDevice =
              typeof window !== "undefined" &&
              (window.innerWidth < 768 ||
                /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
                  navigator.userAgent || "",
                ));
            if (isMobileDevice) {
              try {
                const el = document.documentElement;
                const fn =
                  el.requestFullscreen ||
                  el.webkitRequestFullscreen ||
                  el.mozRequestFullScreen ||
                  el.msRequestFullscreen;
                const fsEl =
                  document.fullscreenElement ||
                  document.webkitFullscreenElement ||
                  document.mozFullScreenElement ||
                  document.msFullscreenElement;
                if (fn && !fsEl) {
                  fn.call(el).catch(() => {});
                }
              } catch {
                // ignore
              }
            }

            try {
              // Defensive: resume payloads may carry id, sessionId, or session_id
              // depending on the list source (practiceAPI normalizes, but callers
              // may pass raw rows). Never let this become ".../undefined".
              const resumeId =
                session?.id ?? session?.sessionId ?? session?.session_id;
              if (
                resumeId === undefined ||
                resumeId === null ||
                resumeId === ""
              ) {
                throw new Error("Practice session ID is missing");
              }
              const fullSession = await practiceAPI.getSession(resumeId);
              persistReturnScreen("dashboard");
              setActiveSession(fullSession);
              navigateScreen("session");
            } catch {
              toast.error("Failed to resume session");
            }
          }}
        />
      )}

      {/* Screen: Exam Practice Hub (Two-Column Layout) */}
      {screen === "exam_practice" && (
        <ExamPracticeHub
          selectedExam={selectedExam || availableExams[0] || EXAM_OPTIONS[0]}
          initialSubjectSlug={subjectSlug}
          onChangeExam={() => setShowExamModal(true)}
          onBack={() => navigateScreen("dashboard")}
          onSelectSubject={(slug) => {
            navigateScreen("exam_practice", { subjectSlug: slug });
          }}
          onStartChapter={(chapter) => {
            setSelectedChapter(chapter);
            navigateScreen("chapter_detail", {
              chapter,
              subjectSlug: chapter.subjectSlug || subjectSlug,
            });
          }}
        />
      )}

      {/* Screen: Chapter Detail (Topics left, Practice Sets right) */}
      {screen === "chapter_detail" &&
        (selectedChapter ? (
          <ChapterDetailView
            chapter={selectedChapter}
            selectedExam={selectedExam || EXAM_OPTIONS[0]}
            onBack={() => {
              if (selectedChapter?.subjectSlug || subjectSlug) {
                navigateScreen("exam_practice", {
                  subjectSlug: selectedChapter?.subjectSlug || subjectSlug,
                });
              } else {
                navigateScreen("exam_practice");
              }
            }}
            onStartSession={(config) => handleStartSession(config)}
          />
        ) : (
          <div className="max-w-7xl mx-auto py-20 px-4 flex flex-col items-center justify-center min-h-[40vh] text-center">
            <BookOpen className="w-10 h-10 text-slate-300 dark:text-gray-600 mx-auto mb-3" />
            <h4 className="text-base font-bold text-slate-800 dark:text-white">
              {chapterSlug
                ? `No chapter found for “${chapterSlug}”`
                : "Choose a chapter to start practicing"}
            </h4>
            <p className="text-xs text-slate-500 dark:text-gray-400 mt-1 max-w-md">
              {chapterSlug
                ? "The link may be stale or the chapter has no active practice questions yet."
                : "Browse subjects and chapters to find practice drills."}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => navigateScreen("exam_practice")}
                className="px-4 py-2.5 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition"
              >
                Browse Exam Practice
              </button>
              <button
                type="button"
                onClick={() => navigateScreen("dashboard")}
                className="px-4 py-2.5 bg-slate-100 dark:bg-gray-700 text-slate-700 dark:text-gray-200 rounded-xl text-xs font-bold hover:bg-slate-200 transition"
              >
                Back to Dashboard
              </button>
            </div>
          </div>
        ))}

      {/* Screen 2: Setup Wizard */}
      {screen === "setup" && (
        <PracticeSetupWizard
          onBack={() => navigateScreen("dashboard")}
          onStart={(config) => handleStartSession(config)}
        />
      )}

      {/* Screen 3: Fundamentals Gym */}
      {screen === "fundamentals" && (
        <FundamentalsGym onBack={() => navigateScreen("dashboard")} />
      )}

      {/* Screen: Mistakes / Bookmarks revision */}
      {screen === "mistakes" && (
        <MistakesView
          onBack={() => navigateScreen("dashboard")}
          onPracticeMistakes={() =>
            handleStartSession({ mode: "mistakes", count: 25 })
          }
        />
      )}

      {/* Screen 4: 3-Layer Practice Workspace or Zen Canvas */}
      {screen === "session" &&
        activeSession &&
        (canvasMode ? (
          <div className="relative">
            <div className="fixed top-3 right-4 z-50">
              <button
                onClick={() => setCanvasMode(false)}
                className="px-3 py-1.5 text-xs font-bold rounded-lg bg-indigo-600 text-white shadow-md hover:bg-indigo-700 transition"
              >
                Standard Workspace
              </button>
            </div>
            <PracticeSessionCanvas
              session={activeSession}
              onExit={() => {
                if (
                  typeof document !== "undefined" &&
                  document.fullscreenElement
                ) {
                  document.exitFullscreen().catch(() => {});
                }
                navigateScreen(sessionReturnScreen || "dashboard");
              }}
              onComplete={(summary) => {
                if (
                  typeof document !== "undefined" &&
                  document.fullscreenElement
                ) {
                  document.exitFullscreen().catch(() => {});
                }
                if (!summary) return;
                setCompleteSummary(summary);
                navigateScreen("complete");
              }}
            />
          </div>
        ) : (
          <PracticeWorkspace
            session={activeSession}
            onToggleCanvasMode={() => setCanvasMode(true)}
            onExit={() => {
              if (
                typeof document !== "undefined" &&
                document.fullscreenElement
              ) {
                document.exitFullscreen().catch(() => {});
              }
              navigateScreen(sessionReturnScreen || "dashboard");
            }}
            onLaunchTopicSession={(topicId) =>
              handleStartSession({
                mode: "learn",
                topicId,
                count: 10,
                difficulty: "mixed",
              })
            }
            onComplete={(summary) => {
              if (
                typeof document !== "undefined" &&
                document.fullscreenElement
              ) {
                document.exitFullscreen().catch(() => {});
              }
              if (!summary) return;
              setCompleteSummary(summary);
              navigateScreen("complete");
            }}
          />
        ))}

      {/* Screen 5: End of Session Mastery Screen */}
      {screen === "complete" && completeSummary && (
        <PracticeCompleteScreen
          summary={completeSummary}
          onDashboard={() => navigateScreen("dashboard")}
          onRestartSession={() => navigateScreen("setup")}
        />
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// ONE-TIME CHOOSE EXAM MODAL
// ════════════════════════════════════════════════════════════════════════════
function ChooseExamModal({ onSelectExam, onClose, options = EXAM_OPTIONS }) {
  if (typeof document === "undefined") return null;

  return createPortal(
    <DialogSurface
      labelledBy="choose-exam-title"
      onDismiss={onClose}

      className="fixed inset-0 z-[99999] bg-slate-900/70 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-gray-700 p-5 sm:p-7 md:p-8 max-w-[95vw] sm:max-w-xl w-full shadow-2xl space-y-5 sm:space-y-6 my-auto max-h-[90vh] max-h-[90dvh] overflow-y-auto animate-scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="text-[10px] sm:text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-2.5 sm:px-3 py-1 rounded-full inline-block">
              Personalize Your Practice
            </span>
            <h2
              id="choose-exam-title"
              className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white mt-1.5"
            >
              Choose Target Exam
            </h2>
            <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">
              Select the exam you are preparing for to personalize your concept
              questions.
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-400 dark:text-gray-500 hover:text-slate-700 dark:hover:text-gray-300 rounded-xl hover:bg-slate-100 dark:hover:bg-gray-700 transition shrink-0 cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="space-y-2.5 sm:space-y-3">
          {options.map((exam) => (
            <div
              key={exam.id}
              onClick={() => onSelectExam(exam)}
              role="button"
              tabIndex={0}
              aria-label={`Select target exam: ${exam.name}`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectExam(exam);
                }
              }}
              className="p-3.5 sm:p-4 bg-slate-50 dark:bg-slate-900/80 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:border-indigo-300 dark:hover:border-indigo-800 border border-slate-200 dark:border-gray-700 rounded-xl sm:rounded-2xl cursor-pointer transition flex items-center justify-between group gap-3 outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-inset"
            >
              <div className="min-w-0 flex-1">
                <div className="font-extrabold text-slate-900 dark:text-white text-sm sm:text-base group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition truncate">
                  {exam.name}
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 dark:text-gray-400 font-medium truncate">
                  {exam.label}
                </div>
              </div>
              <span className="px-2.5 sm:px-3 py-1 bg-white dark:bg-gray-800 text-indigo-600 dark:text-indigo-400 rounded-xl text-xs font-bold border border-slate-200 dark:border-gray-700 group-hover:bg-indigo-600 group-hover:text-white transition shrink-0">
                Select →
              </span>
            </div>
          ))}
        </div>
      </div>
    </DialogSurface>,
    document.body,
  );
}

// ════════════════════════════════════════════════════════════════════════════
// EXAM PRACTICE HUB SCREEN (TWO-COLUMN MASTER-DETAIL LAYOUT)
// Subjects on Left • Content & Chapters on Right
// ════════════════════════════════════════════════════════════════════════════
function ExamPracticeHub({
  selectedExam,
  onChangeExam,
  onBack,
  onStartChapter,
  onSelectSubject,
  initialSubjectSlug,
}) {
  const { hasProPass } = useProPass();
  const [mobileSubjectDropdownOpen, setMobileSubjectDropdownOpen] =
    useState(false);
  const { data: treeData, isLoading: subjectsLoading } = useQuery({
    queryKey: ["practice-tree"],
    queryFn: practiceAPI.getTree,
    staleTime: 5 * 60 * 1000,
  });

  // The tree is pruned by the backend to subjects, chapters, and topics that
  // contain active practice questions. Keep the UI on that same source of truth.
  // Memoized so its identity is stable: the inline `[]` fallback allocated a new
  // array on every render, which would have invalidated every memo keyed on it.
  const dbSubjects = useMemo(
    () => (Array.isArray(treeData?.subjects) ? treeData.subjects : []),
    [treeData?.subjects],
  );

  // Walked the full taxonomy (subject -> chapter -> topic, calling
  // getQuestionCount per topic) on EVERY render before. Sibling practice
  // components run 1Hz interval timers, so any sibling state change re-ran this.
  const subjectsList = useMemo(
    () => [
      {
        id: "all",
        slug: "all",
        label: "All Subjects",
        icon: "📚",
        questionCount: dbSubjects.reduce(
          (total, subject) =>
            total +
            (subject.chapters || []).reduce(
              (chapterTotal, chapter) =>
                chapterTotal +
                (chapter.topics || []).reduce(
                  (topicTotal, topic) => topicTotal + getQuestionCount(topic),
                  0,
                ),
              0,
            ),
          0,
        ),
      },
      ...dbSubjects.map((subject) => ({
        id: String(subject.id),
        slug: subject.slug,
        label: subject.name || subject.title || "Untitled subject",
        icon: subject.icon || getSubjectIcon(subject),
        chapters: subject.chapters || [],
        questionCount: (subject.chapters || []).reduce(
          (total, chapter) =>
            total +
            (chapter.topics || []).reduce(
              (topicTotal, topic) => topicTotal + getQuestionCount(topic),
              0,
            ),
          0,
        ),
      })),
    ],
    [dbSubjects],
  );

  const [activeSubject, setActiveSubject] = useState(() => {
    if (initialSubjectSlug && dbSubjects.length > 0) {
      const match = dbSubjects.find(
        (s) =>
          s.slug === initialSubjectSlug || String(s.id) === initialSubjectSlug,
      );
      if (match) return String(match.id);
    }
    return "all";
  });

  useEffect(() => {
    if (initialSubjectSlug && dbSubjects.length > 0) {
      const match = dbSubjects.find(
        (s) =>
          s.slug === initialSubjectSlug || String(s.id) === initialSubjectSlug,
      );
      if (match) {
        setActiveSubject(String(match.id));
      }
    }
  }, [initialSubjectSlug, dbSubjects]);

  const sourceSubjects = useMemo(
    () =>
      activeSubject === "all"
        ? dbSubjects
        : dbSubjects.filter(
            (subject) => String(subject.id) === String(activeSubject),
          ),
    [dbSubjects, activeSubject],
  );

  // Same tree walk as subjectsList, but reshaped for the chapter browser.
  const chaptersList = useMemo(
    () =>
      sourceSubjects
        .flatMap((subject) =>
          (subject.chapters || []).map((c) => ({
            ...c,
            subjectSlug: subject.slug,
            subjectId: subject.id,
            subjectName: subject.name || subject.title,
          })),
        )
        .map((chapter) => {
          const count = (chapter.topics || []).reduce(
            (total, topic) => total + getQuestionCount(topic),
            0,
          );
          return {
            ...chapter,
            title: chapter.name || chapter.title || "Untitled chapter",
            count,
            badge: count > 30 ? "High Yield" : "Core Concept",
            tag: count > 50 ? "Most Asked" : "Essential",
          };
        })
        .filter((chapter) => chapter.count > 0),
    [sourceSubjects],
  );
  const currentSubjectObj =
    subjectsList.find((s) => String(s.id) === String(activeSubject)) ||
    subjectsList[1] ||
    subjectsList[0];

  return (
    <div className="max-w-7xl mx-auto px-4 pt-3 pb-6 space-y-4">
      {/* Top Bar: Back button */}
      <div>
        <button
          onClick={onBack}
          className="inline-flex items-center text-sm font-semibold text-slate-500 dark:text-gray-400 hover:text-slate-800 dark:hover:text-gray-200"
        >
          <ArrowLeft className="w-4 h-4 mr-1.5" /> Back to Workspace
        </button>
      </div>

      {/* Header Hero Banner with Active Exam Selector Embedded */}
      <div className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-purple-900 rounded-2xl p-4 md:p-5 text-white shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-wider bg-white/20 text-indigo-100 px-3 py-1 rounded-full mb-2 inline-block">
            {selectedExam.name} Exam Practice
          </span>
          <h1 className="text-xl sm:text-2xl lg:text-3xl font-black">
            {selectedExam.name} Free Practice Questions
          </h1>
          <p className="text-xs text-indigo-200 mt-1 max-w-[95vw] sm:max-w-xl">
            Syllabus-aligned questions fetched directly from your active
            database across all subjects with concept tracking.
          </p>
        </div>

        {/* Embedded Active Exam Switcher Widget */}
        <div className="bg-white/10 backdrop-blur-md border border-white/20 p-3.5 md:p-4 rounded-2xl space-y-1.5 min-w-[240px]">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-200">
            Active Target Exam
          </div>
          <button
            onClick={onChangeExam}
            className="w-full px-4 py-2.5 bg-white dark:bg-gray-800 text-indigo-950 dark:text-white hover:bg-indigo-50 dark:hover:bg-indigo-900/30 rounded-xl text-xs font-black transition flex items-center justify-between shadow-xs gap-2"
          >
            <span className="flex items-center gap-1.5 truncate">
              🎯 {selectedExam.name} ({selectedExam.label.split(",")[0]})
            </span>
            <ChevronDown className="w-4 h-4 text-indigo-600 dark:text-indigo-400 flex-shrink-0" />
          </button>
        </div>
      </div>

      {/* ── TWO-COLUMN MASTER-DETAIL LAYOUT: SUBJECTS LEFT, CONTENT RIGHT ── */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
        {/* MOBILE ONLY: COMPACT SUBJECT DROPDOWN SELECTOR (saves massive screen space on mobile) */}
        <div className="block md:hidden col-span-1 w-full">
          <div className="relative">
            <div className="flex items-center justify-between mb-1.5 px-1">
              <span className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-gray-400 flex items-center gap-1.5">
                <span>Subject</span>
                {subjectsLoading && (
                  <span
                    role="status"
                    aria-busy="true"
                    aria-label="Loading subjects"
                    className="inline-flex items-center"
                  >
                    <span className="sr-only">Loading subjects...</span>
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-12 rounded-full skeleton-enhanced"
                    />
                  </span>
                )}
              </span>
              <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                {chaptersList.length} Chapters
              </span>
            </div>

            {/* Dropdown Trigger Button */}
            <button
              type="button"
              onClick={() => setMobileSubjectDropdownOpen((prev) => !prev)}
              className="w-full px-4 py-3 bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-xs flex items-center justify-between gap-3 text-left transition active:scale-[0.99] focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              aria-expanded={mobileSubjectDropdownOpen}
              aria-haspopup="listbox"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-xl flex-shrink-0">
                  {currentSubjectObj.icon}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                    {currentSubjectObj.label}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/60 dark:border-indigo-800/60">
                  Change
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 dark:text-gray-400 transition-transform duration-200 ${
                    mobileSubjectDropdownOpen
                      ? "rotate-180 text-indigo-600"
                      : ""
                  }`}
                />
              </div>
            </button>

            {/* Dropdown Options Popover */}
            {mobileSubjectDropdownOpen && (
              <>
                {/* Backdrop to close when tapping outside */}
                <div
                  className="fixed inset-0 z-30 bg-black/20 backdrop-blur-[2px]"
                  onClick={() => setMobileSubjectDropdownOpen(false)}
                />
                <div className="absolute z-40 top-full left-0 right-0 mt-2 bg-white dark:bg-gray-800 border border-slate-200 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden p-2 space-y-1 max-h-72 overflow-y-auto">
                  <div className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-gray-500 border-b border-slate-100 dark:border-gray-700/60 flex items-center justify-between">
                    <span>Filter by Subject</span>
                    <span>{subjectsList.length} Options</span>
                  </div>
                  {subjectsList.map((s) => {
                    const isActive = String(activeSubject) === String(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setActiveSubject(s.id);
                          if (onSelectSubject) {
                            onSelectSubject(
                              s.id === "all" ? null : s.slug || s.id,
                            );
                          }
                          setMobileSubjectDropdownOpen(false);
                        }}
                        className={`w-full p-2.5 rounded-xl text-left text-xs font-bold transition flex items-center justify-between ${
                          isActive
                            ? "bg-indigo-600 text-white shadow-xs"
                            : "text-slate-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700/60"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="text-base flex-shrink-0">
                            {s.icon}
                          </span>
                          <span className="truncate">{s.label}</span>
                        </div>
                        {isActive && (
                          <Check className="w-4 h-4 text-white flex-shrink-0 ml-2" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>

        {/* DESKTOP ONLY: SUBJECTS SIDEBAR (col-span-3) — sticky on md+ */}
        <div
          className="hidden md:flex md:col-span-3 bg-white dark:bg-gray-800 rounded-3xl border border-slate-200 dark:border-gray-700 shadow-2xs sticky top-4 flex-col"
          style={{ maxHeight: "calc(100vh - 80px)" }}
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 dark:border-gray-700 flex-shrink-0">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-400 dark:text-gray-500">
              Subjects
            </span>
            {subjectsLoading && (
              <span
                role="status"
                aria-busy="true"
                aria-label="Loading subjects"
                className="inline-flex items-center"
              >
                <span className="sr-only">Loading subjects...</span>
                <span
                  aria-hidden="true"
                  className="h-3 w-12 rounded-full skeleton-enhanced"
                />
              </span>
            )}
          </div>

          <div className="overflow-y-auto flex-1 p-3 space-y-1">
            {subjectsLoading && dbSubjects.length === 0
              ? Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={`subject-skeleton-${idx}`}
                    aria-hidden="true"
                    className="w-full p-3 rounded-2xl flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 flex-1 min-w-0">
                      <div className="w-5 h-5 rounded-md skeleton-enhanced shrink-0" />
                      <div className="h-3.5 w-3/4 rounded skeleton-enhanced" />
                    </div>
                    <div className="w-3.5 h-3.5 rounded skeleton-enhanced shrink-0" />
                  </div>
                ))
              : subjectsList.map((s) => {
                  const isActive = String(activeSubject) === String(s.id);
                  return (
                    <button
                      key={s.id}
                      onClick={() => {
                        setActiveSubject(s.id);
                        if (onSelectSubject) {
                          onSelectSubject(
                            s.id === "all" ? null : s.slug || s.id,
                          );
                        }
                      }}
                      className={`w-full p-3 rounded-2xl text-left text-xs font-bold transition flex items-center justify-between group ${
                        isActive
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "text-slate-700 dark:text-gray-200 hover:bg-slate-100 dark:hover:bg-gray-700"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="text-base">{s.icon}</span>
                        <span>{s.label}</span>
                      </div>
                      <ArrowRight
                        className={`w-3.5 h-3.5 transition ${isActive ? "text-white opacity-100" : "text-slate-300 dark:text-gray-500 opacity-0 group-hover:opacity-100"}`}
                      />
                    </button>
                  );
                })}
          </div>
        </div>

        {/* RIGHT COLUMN: CHAPTERS CONTENT (col-span-9 on desktop, full-width on mobile) */}
        <div className="w-full md:col-span-9 flex flex-col md:max-h-[calc(100vh-80px)]">
          {/* Chapter Cards Header — fixed, doesn't scroll */}
          <div className="flex items-center justify-between mb-5 flex-shrink-0">
            <h2 className="text-lg font-black text-slate-900 dark:text-white flex items-center">
              <span className="text-xl mr-2">{currentSubjectObj.icon}</span>{" "}
              {currentSubjectObj.label} Practice Drills ({chaptersList.length}{" "}
              Chapters)
            </h2>
            <span className="text-xs font-bold text-slate-400 dark:text-gray-500 bg-slate-100 dark:bg-gray-700 px-3 py-1 rounded-full">
              Syllabus Aligned
            </span>
          </div>

          {/* Chapter Cards — one full-width card per row */}
          <div className="overflow-y-auto flex-1 pr-1">
            {subjectsLoading ? (
              <div
                role="status"
                aria-busy="true"
                aria-label="Loading chapters"
                className="space-y-3 sm:space-y-4"
              >
                <span className="sr-only">
                  Loading live subjects and chapters…
                </span>
                {[1, 2, 3, 4].map((ch) => (
                  <div
                    key={ch}
                    className="bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-gray-700 p-4 sm:p-5 md:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-5"
                  >
                    <div className="flex-1 min-w-0 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <div
                          aria-hidden="true"
                          className="h-5 w-24 rounded-full skeleton-enhanced"
                        />
                        <div
                          aria-hidden="true"
                          className="h-5 w-20 rounded skeleton-enhanced"
                        />
                      </div>
                      <div
                        aria-hidden="true"
                        className="h-5 w-3/4 max-w-sm rounded skeleton-enhanced"
                      />
                      <div
                        aria-hidden="true"
                        className="h-3.5 w-36 rounded skeleton-enhanced"
                      />
                    </div>
                    <div
                      aria-hidden="true"
                      className="h-10 w-full sm:w-44 rounded-xl skeleton-enhanced shrink-0"
                    />
                  </div>
                ))}
              </div>
            ) : chaptersList.length > 0 ? (
              <div className="space-y-3 sm:space-y-4">
                {chaptersList.map((ch, idx) => (
                  <div
                    key={ch.id}
                    onClick={() => onStartChapter(ch)}
                    role="button"
                    tabIndex={0}
                    aria-label={`Start practice for chapter: ${ch.title}`}
                    onKeyDown={(e) => {
                      // Ignore keys that originate from the nested
                      // "Start Practice" button.
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onStartChapter(ch);
                      }
                    }}
                    style={{ animationDelay: `${Math.min(idx, 8) * 40}ms` }}
                    className="animate-slide-in-up bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-gray-700 p-4 sm:p-5 md:p-6 hover:border-indigo-400 dark:hover:border-indigo-800 hover:shadow-md hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-200 cursor-pointer flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-5 group outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-inset"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between mb-2 sm:mb-3 gap-2">
                        <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 px-2 sm:px-2.5 py-1 rounded-full truncate">
                          {ch.badge}
                        </span>
                        <span className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded shrink-0">
                          {ch.tag}
                        </span>
                      </div>
                      <h3 className="font-extrabold text-slate-900 dark:text-white text-[15px] sm:text-base mb-0.5 sm:mb-1 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition line-clamp-2">
                        {ch.title}
                      </h3>
                      <p className="text-[11px] sm:text-xs font-bold text-slate-400 dark:text-gray-500">
                        {ch.count} Practice Questions
                      </p>
                    </div>

                    <button className="w-full sm:w-auto sm:min-w-[170px] py-2 sm:py-2.5 px-4 bg-slate-50 dark:bg-gray-900 text-slate-800 dark:text-gray-200 rounded-xl text-xs font-bold group-hover:bg-indigo-600 group-hover:text-white active:scale-[0.98] transition flex items-center justify-center gap-1.5 shrink-0 focus:outline-none focus:ring-2 focus:ring-indigo-500">
                      <Play className="w-3.5 h-3.5 fill-current" /> Start
                      Practice →
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-8 bg-white dark:bg-gray-800 rounded-3xl border border-slate-200 dark:border-gray-700">
                <BookOpen className="w-10 h-10 text-slate-300 dark:text-gray-600 mx-auto mb-3" />
                <h4 className="text-base font-bold text-slate-800 dark:text-white">
                  No practice chapters available
                </h4>
                <p className="text-xs text-slate-500 dark:text-gray-400 mt-1">
                  This subject currently has no active questions in the practice
                  bank.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── FULL-WIDTH SECTION: PASS BANNER + EXPLORE SIMILAR ── */}

      {/* PASS NEW PROMO BANNER — full width below both columns, hidden for pro users */}
      {!hasProPass && (
        <div className="bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 rounded-2xl sm:rounded-3xl p-4 sm:p-6 md:p-8 text-white shadow-md flex flex-wrap items-center justify-between gap-4 sm:gap-6">
          <div>
            <span className="text-[10px] uppercase font-bold tracking-wider bg-white/20 text-amber-100 px-3 py-1 rounded-full mb-2 inline-block">
              passNew • Trstprep Pass
            </span>
            <h3 className="text-lg sm:text-2xl font-black">
              Unlock All Practice of All Exams with Pass!
            </h3>
            <p className="text-xs text-amber-100 mt-1 max-w-lg">
              Get unlimited access to{" "}
              {subjectsList[0]?.questionCount > 0
                ? `${subjectsList[0].questionCount.toLocaleString()}+ questions,`
                : "thousands of"}{" "}
              official PYPs, re-attempt mode, and AI doubt support.
            </p>

            <div className="flex flex-wrap gap-2 mt-4">
              {[
                "Mock Tests",
                "Live Tests",
                "Study Notes",
                "Doubt Support",
                "PYPs",
                "Re-Attempt Mode",
                "Unlimited Practice",
              ].map((feat, i) => (
                <span
                  key={i}
                  className="text-[11px] font-bold bg-white/20 text-white px-2.5 py-1 rounded-lg"
                >
                  ✓ {feat}
                </span>
              ))}
            </div>
          </div>

          <button className="px-6 py-3.5 bg-white dark:bg-gray-800 text-amber-800 dark:text-amber-200 rounded-2xl font-black text-xs uppercase tracking-wider hover:bg-amber-50 dark:hover:bg-amber-900/20 transition shadow-sm focus:outline-none focus:ring-2 focus:ring-amber-500">
            Upgrade to Pass →
          </button>
        </div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// CHAPTER DETAIL VIEW
// Topics on Left • Practice Sets on Right
// ════════════════════════════════════════════════════════════════════════════
function ChapterDetailView({ chapter, selectedExam, onBack, onStartSession }) {
  const [activeTopic, setActiveTopic] = useState(null);
  const [mobileTopicDropdownOpen, setMobileTopicDropdownOpen] = useState(false);

  // Fetch topics from DB using chapter id or slug (supports numeric ids,
  // UUIDs, and slugs so deep links never 500 on type mismatch)
  const chapterKey = chapter?.id ?? chapter?.slug;
  const { data: chapterData, isLoading } = useQuery({
    queryKey: ["chapter-topics", chapterKey],
    queryFn: () => practiceAPI.getChapterTopics(chapterKey),
    enabled: !!(chapter?.id ?? chapter?.slug),
    staleTime: 5 * 60 * 1000,
  });

  // The chapter endpoint is authoritative once it has loaded. The tree is
  // used only while loading or if the chapter endpoint has no response; it is
  // already pruned to topics with active questions.
  const rawTopics = chapterData?.topics ?? chapter?.topics ?? [];
  const topics = rawTopics
    .map((topic) => ({
      ...topic,
      id: topic.id ?? topic.topicId ?? topic.topic_id,
      name: topic.name ?? topic.title ?? "Untitled topic",
      questionCount: getQuestionCount(topic),
      easyCount: Number(topic.easyCount ?? topic.easy ?? 0),
      mediumCount: Number(topic.mediumCount ?? topic.medium ?? 0),
      hardCount: Number(topic.hardCount ?? topic.hard ?? 0),
      subtopics: Array.isArray(topic.subtopics) ? topic.subtopics : [],
      topicTypes: Array.isArray(topic.topicTypes) ? topic.topicTypes : [],
    }))
    .filter(
      (topic) =>
        topic.id !== null && topic.id !== undefined && topic.questionCount > 0,
    );

  // Auto-select first topic
  const currentTopic =
    topics.find((topic) => String(topic.id) === String(activeTopic?.id)) ||
    topics[0] ||
    null;

  // Per-topic stats for the selected topic (question count / difficulty /
  // mastery). Graceful fallback to tree-derived counts when unavailable.
  const currentTopicKey = currentTopic?.id ?? null;
  const { data: topicStats } = useQuery({
    queryKey: ["practice-topic-stats", currentTopicKey],
    queryFn: () => practiceAPI.getTopicStats(currentTopicKey),
    enabled: currentTopicKey != null && currentTopicKey !== "",
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  // Derive subtopics & question types (topictypes) available under this topic
  const subtopicTypes = useMemo(() => {
    if (!currentTopic) return [];

    const direct = (currentTopic.subtopics || []).filter(
      (st) => (st.questionCount || 0) > 0,
    );
    const types = (currentTopic.topicTypes || []).filter(
      (tt) => (tt.questionCount || 0) > 0,
    );

    let items = [];
    if (types.length > 0) {
      // Umbrella topic: Show the subtopics / topictypes
      items = [...types];
      for (const d of direct) {
        if (
          !items.some((it) => it.name.toLowerCase() === d.name.toLowerCase())
        ) {
          items.unshift(d);
        }
      }
    } else if (direct.length > 0) {
      items = [...direct];
    } else if (chapterData?.chapterTopicTypes?.length > 1) {
      items = chapterData.chapterTopicTypes.filter(
        (ct) => ct.topicId !== currentTopic.id,
      );
    }

    return items;
  }, [currentTopic, chapterData]);

  const getTopicTypeMeta = (name = "") => {
    const lower = name.toLowerCase();
    if (
      lower.includes("number") ||
      lower.includes("quant") ||
      lower.includes("arithmetic") ||
      lower.includes("digit") ||
      lower.includes("ratio")
    ) {
      return {
        icon: "🔢",
        badge: "Numbers & Ratios",
        bg: "bg-emerald-50/80 dark:bg-emerald-950/30",
        border: "border-emerald-200 dark:border-emerald-800/60",
        pill: "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300",
        btn: "bg-emerald-600 hover:bg-emerald-700 text-white",
      };
    }
    if (
      lower.includes("word") ||
      lower.includes("vocab") ||
      lower.includes("synonym") ||
      lower.includes("meaning") ||
      lower.includes("semantic")
    ) {
      return {
        icon: "📝",
        badge: "Word & Semantics",
        bg: "bg-sky-50/80 dark:bg-sky-950/30",
        border: "border-sky-200 dark:border-sky-800/60",
        pill: "bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300",
        btn: "bg-sky-600 hover:bg-sky-700 text-white",
      };
    }
    if (
      lower.includes("letter") ||
      lower.includes("alphabet") ||
      lower.includes("coding")
    ) {
      return {
        icon: "🔤",
        badge: "Letter Patterns",
        bg: "bg-purple-50/80 dark:bg-purple-950/30",
        border: "border-purple-200 dark:border-purple-800/60",
        pill: "bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300",
        btn: "bg-purple-600 hover:bg-purple-700 text-white",
      };
    }
    if (
      lower.includes("figure") ||
      lower.includes("image") ||
      lower.includes("visual") ||
      lower.includes("spatial") ||
      lower.includes("pattern")
    ) {
      return {
        icon: "🧩",
        badge: "Visual & Shapes",
        bg: "bg-amber-50/80 dark:bg-amber-950/30",
        border: "border-amber-200 dark:border-amber-800/60",
        pill: "bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300",
        btn: "bg-amber-600 hover:bg-amber-700 text-white",
      };
    }
    return {
      icon: "🎯",
      badge: "Core Concepts",
      bg: "bg-indigo-50/80 dark:bg-indigo-950/30",
      border: "border-indigo-200 dark:border-indigo-800/60",
      pill: "bg-indigo-100 dark:bg-indigo-900/40 text-indigo-800 dark:text-indigo-300",
      btn: "bg-indigo-600 hover:bg-indigo-700 text-white",
    };
  };

  const handleStartSubtopic = (item, count = 20) => {
    const targetTopicId = item.topicId || currentTopic?.id;
    const targetSubtopicId = item.subtopicId;
    const avail = item.questionCount || 20;
    const targetCount = count === "all" ? avail : Math.min(count, avail);

    onStartSession({
      mode: "learn",
      chapterId: chapter.id,
      topicId: targetTopicId,
      subtopicId: targetSubtopicId,
      count: targetCount,
    });
  };

  // getAvailableSets is memoized, so the static style map it closes over must
  // have a stable identity — it previously lived inside the component, which
  // allocated a fresh object literal on every render.
  const getAvailableSets = useCallback(
    (topic) => {
      if (!topic) return [];
      // Fallback: synthesize practice sets from the question count when the
      // backend does not return an explicit practiceSets array.
      if (!Array.isArray(topic.practiceSets)) {
        const total = Number(
          topic.questionCount ?? topicStats?.questionCount ?? 0,
        );
        if (!Number.isFinite(total) || total <= 0) return [];
        const synth = [
          {
            id: "quick",
            label: "⚡ Quick Drill",
            description: "Rapid revision",
            count: Math.min(10, total),
            difficulty: "mixed",
          },
          {
            id: "standard",
            label: "📝 Standard Set",
            description: "Balanced practice",
            count: Math.min(20, total),
            difficulty: "mixed",
          },
          {
            id: "full",
            label: "📚 Full Topic",
            description: "Every available question",
            count: total,
            difficulty: "mixed",
          },
        ].filter(
          (s, i, arr) =>
            s.count > 0 && arr.findIndex((x) => x.count === s.count) === i,
        );
        return synth.map((practiceSet) => ({
          ...practiceSet,
          ...practiceSetStyles[practiceSet.id],
          count: practiceSet.count,
          desc: `${practiceSet.count} question${practiceSet.count === 1 ? "" : "s"} · ${practiceSet.description}`,
        }));
      }
      if (!chapterData) return [];

      return topic.practiceSets
        .map((practiceSet) => {
          const available =
            practiceSet.difficulty === "easy"
              ? topic.easyCount
              : practiceSet.difficulty === "medium"
                ? topic.mediumCount
                : practiceSet.difficulty === "hard"
                  ? topic.hardCount
                  : topic.questionCount;
          const count =
            practiceSet.count === null
              ? available
              : Math.min(Number(practiceSet.count) || 0, available);
          return {
            ...practiceSet,
            ...practiceSetStyles[practiceSet.id],
            label: `${practiceSet.icon || ""} ${practiceSet.label}`.trim(),
            count,
            desc: `${count} question${count === 1 ? "" : "s"} · ${practiceSet.description || "Practice from this topic"}`,
          };
        })
        .filter((practiceSet) => practiceSet.count > 0);
    },
    [topicStats?.questionCount, chapterData],
  );

  const handleStartSet = (practiceSet) => {
    if (!currentTopic?.id || !practiceSet?.count) {
      toast.error("No practice questions are available for this selection.");
      return;
    }

    onStartSession({
      mode: "learn",
      chapterId: chapter.id,
      topicId: currentTopic?.id || null,
      difficulty:
        practiceSet.difficulty === "mixed" ? undefined : practiceSet.difficulty,
      count: practiceSet.count,
    });
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      {/* Breadcrumb nav */}
      <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-gray-400 font-medium flex-wrap">
        <button
          onClick={onBack}
          className="hover:text-indigo-600 dark:hover:text-indigo-400 transition flex items-center gap-1"
        >
          <ArrowLeft className="w-4 h-4" />
          {selectedExam?.name || "Practice"}
        </button>
        <span className="text-slate-300 dark:text-gray-500">/</span>
        <span className="text-slate-900 dark:text-white font-bold truncate">
          {chapter.title}
        </span>
      </div>

      {/* Chapter Hero Banner */}
      <div className="bg-gradient-to-r from-indigo-900 via-indigo-800 to-purple-900 rounded-2xl sm:rounded-3xl p-4 sm:p-6 md:p-8 text-white">
        <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
          <div className="flex-1 min-w-0">
            <span className="text-[10px] font-bold uppercase tracking-wider bg-white/20 text-indigo-200 px-3 py-1 rounded-full mb-2 inline-block">
              Chapter Practice
            </span>
            <h1 className="text-lg sm:text-2xl lg:text-3xl font-black mt-1 leading-tight">
              {chapter.title}
            </h1>
            {chapterData && (
              <p className="text-indigo-200 text-xs sm:text-sm mt-2">
                {chapterData.totalTopics} Topics · {chapterData.totalQuestions}{" "}
                Practice Questions
              </p>
            )}
          </div>
          <div className="flex gap-3 flex-wrap">
            {[
              {
                label: "Topics",
                value: chapterData?.totalTopics ?? topics.length,
                icon: "📋",
              },
              {
                label: "Questions",
                value:
                  chapterData?.totalQuestions ??
                  topics.reduce(
                    (total, topic) => total + topic.questionCount,
                    0,
                  ),
                icon: "❓",
              },
            ].map((stat) => (
              <div
                key={stat.label}
                className="bg-white/10 backdrop-blur-sm border border-white/20 rounded-2xl px-4 py-3 text-center min-w-[80px]"
              >
                <div className="text-xl">{stat.icon}</div>
                <div className="text-lg font-black">{stat.value}</div>
                <div className="text-[10px] font-bold uppercase text-indigo-300">
                  {stat.label}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── TWO-COLUMN: TOPICS LEFT + PRACTICE SETS RIGHT ── */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* MOBILE ONLY: COMPACT TOPIC DROPDOWN SELECTOR (saves screen space on mobile) */}
        <div className="block md:hidden col-span-1 w-full">
          <div className="relative">
            <div className="flex items-center justify-between mb-1.5 px-1">
              <span className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-gray-400 flex items-center gap-1.5">
                <span>Select Topic</span>
                {isLoading && (
                  <span
                    role="status"
                    aria-busy="true"
                    aria-label="Loading topics"
                    className="inline-flex items-center"
                  >
                    <span className="sr-only">Loading topics...</span>
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-12 rounded-full skeleton-enhanced"
                    />
                  </span>
                )}
              </span>
              <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                {topics.length} Topics
              </span>
            </div>

            {/* Dropdown Trigger Button */}
            <button
              type="button"
              onClick={() => setMobileTopicDropdownOpen((prev) => !prev)}
              className="w-full px-4 py-3 bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 shadow-xs flex items-center justify-between gap-3 text-left transition active:scale-[0.99] focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              aria-expanded={mobileTopicDropdownOpen}
              aria-haspopup="listbox"
            >
              <div className="min-w-0 flex-1">
                <div className="text-sm font-black text-slate-900 dark:text-white truncate">
                  {currentTopic ? currentTopic.name : "Select a topic"}
                </div>
                <div className="text-[11px] font-medium text-slate-400 dark:text-gray-400 flex items-center gap-2 mt-0.5">
                  <span>{currentTopic?.questionCount || 0} questions</span>
                  {currentTopic?.accuracy !== null &&
                    currentTopic?.accuracy !== undefined &&
                    currentTopic?.attempts > 0 && (
                      <span
                        className={`text-[9.5px] font-black px-1.5 py-0.2 rounded-full ${
                          currentTopic.accuracy >= 80
                            ? "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300"
                            : currentTopic.accuracy >= 50
                              ? "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300"
                              : "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300"
                        }`}
                      >
                        {currentTopic.accuracy}% acc
                      </span>
                    )}
                </div>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/60 dark:border-indigo-800/60">
                  Change
                </span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-400 dark:text-gray-400 transition-transform duration-200 ${
                    mobileTopicDropdownOpen ? "rotate-180 text-indigo-600" : ""
                  }`}
                />
              </div>
            </button>

            {/* Dropdown Options Popover */}
            {mobileTopicDropdownOpen && (
              <>
                {/* Backdrop */}
                <div
                  className="fixed inset-0 z-30 bg-black/20 backdrop-blur-[2px]"
                  onClick={() => setMobileTopicDropdownOpen(false)}
                />
                <div className="absolute z-40 top-full left-0 right-0 mt-2 bg-white dark:bg-gray-800 border border-slate-200 dark:border-gray-700 rounded-2xl shadow-2xl overflow-hidden p-2 space-y-1 max-h-72 overflow-y-auto">
                  <div className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-gray-500 border-b border-slate-100 dark:border-gray-700/60 flex items-center justify-between">
                    <span>Topics in this Chapter</span>
                    <span>{topics.length} Options</span>
                  </div>
                  {topics.length > 0 ? (
                    topics.map((topic, idx) => {
                      const isActive =
                        String(currentTopic?.id) === String(topic.id) ||
                        (!activeTopic && idx === 0);
                      const hasAccuracy =
                        topic.accuracy !== null && topic.attempts > 0;
                      return (
                        <button
                          key={topic.id || idx}
                          type="button"
                          onClick={() => {
                            setActiveTopic(topic);
                            setMobileTopicDropdownOpen(false);
                          }}
                          className={`w-full p-2.5 rounded-xl text-left text-xs font-bold transition flex items-center justify-between ${
                            isActive
                              ? "bg-indigo-600 text-white shadow-xs"
                              : "text-slate-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700/60"
                          }`}
                        >
                          <div className="min-w-0 flex-1 pr-2">
                            <div className="truncate">{topic.name}</div>
                            <div
                              className={`text-[10px] font-medium mt-0.5 ${
                                isActive
                                  ? "text-indigo-200"
                                  : "text-slate-400 dark:text-gray-400"
                              }`}
                            >
                              {topic.questionCount || 0} questions
                            </div>
                          </div>
                          <div className="flex items-center gap-2 flex-shrink-0">
                            {hasAccuracy && (
                              <span
                                className={`text-[9.5px] font-black px-1.5 py-0.5 rounded-full ${
                                  isActive
                                    ? "bg-white/20 text-white"
                                    : topic.accuracy >= 80
                                      ? "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300"
                                      : topic.accuracy >= 50
                                        ? "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300"
                                        : "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300"
                                }`}
                              >
                                {topic.accuracy}%
                              </span>
                            )}
                            {isActive && (
                              <Check className="w-4 h-4 text-white ml-1" />
                            )}
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    <div className="py-4 text-center text-xs text-slate-400">
                      No topics available
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* DESKTOP ONLY: Topics Sidebar */}
        <div className="hidden md:block md:col-span-4 bg-white dark:bg-gray-800 rounded-3xl border border-slate-200 dark:border-gray-700 shadow-xs sticky top-6">
          <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 dark:border-gray-700">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-400 dark:text-gray-500">
              Topics in this Chapter
            </span>
            {isLoading && (
              <span
                role="status"
                aria-busy="true"
                aria-label="Loading topics"
                className="inline-flex items-center"
              >
                <span className="sr-only">Loading topics...</span>
                <span
                  aria-hidden="true"
                  className="h-3 w-12 rounded-full skeleton-enhanced"
                />
              </span>
            )}
          </div>

          <div className="p-3 space-y-1 max-h-[65vh] overflow-y-auto">
            {isLoading && topics.length === 0 ? (
              Array.from({ length: 5 }).map((_, idx) => (
                <div
                  key={`topic-skeleton-${idx}`}
                  aria-hidden="true"
                  className="p-3.5 rounded-2xl flex items-start justify-between gap-2"
                >
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="h-4 w-4/5 rounded skeleton-enhanced" />
                    <div className="h-3 w-24 rounded skeleton-enhanced" />
                  </div>
                  <div className="h-5 w-10 rounded-full skeleton-enhanced shrink-0" />
                </div>
              ))
            ) : topics.length > 0 ? (
              topics.map((topic, idx) => {
                const isActive =
                  String(currentTopic?.id) === String(topic.id) ||
                  (!activeTopic && idx === 0);
                const hasAccuracy =
                  topic.accuracy !== null && topic.attempts > 0;
                return (
                  <button
                    key={topic.id || idx}
                    onClick={() => setActiveTopic(topic)}
                    className={`w-full p-3.5 rounded-2xl text-left transition group ${
                      isActive
                        ? "bg-indigo-600 text-white shadow-sm"
                        : "hover:bg-slate-50 dark:hover:bg-gray-700 text-slate-700 dark:text-gray-200"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <div
                          className={`font-bold text-sm leading-snug ${isActive ? "text-white" : "text-slate-900 dark:text-white"}`}
                        >
                          {topic.name}
                        </div>
                        <div
                          className={`text-xs mt-0.5 ${isActive ? "text-indigo-200" : "text-slate-400 dark:text-gray-500"}`}
                        >
                          {topic.questionCount || 0} questions
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 flex-shrink-0">
                        {hasAccuracy ? (
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                              topic.accuracy >= 80
                                ? "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300"
                                : topic.accuracy >= 50
                                  ? "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300"
                                  : "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300"
                            } ${isActive ? "opacity-90" : ""}`}
                          >
                            {topic.accuracy}%
                          </span>
                        ) : (
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isActive ? "bg-white/20 text-indigo-100" : "bg-slate-100 dark:bg-gray-700 text-slate-400 dark:text-gray-500"}`}
                          >
                            New
                          </span>
                        )}
                        <ArrowRight
                          className={`w-3.5 h-3.5 transition ${isActive ? "text-white" : "text-slate-300 dark:text-gray-500 opacity-0 group-hover:opacity-100"}`}
                        />
                      </div>
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-8 text-center">
                <BookOpen className="w-8 h-8 text-slate-300 dark:text-gray-600 mx-auto mb-2" />
                <p className="text-xs font-semibold text-slate-500 dark:text-gray-400">
                  No active topics with practice questions.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* RIGHT: Practice Sets Panel */}
        <div className="w-full md:col-span-8 space-y-5">
          {/* Selected topic header */}
          {currentTopic && (
            <div className="bg-white dark:bg-gray-800 rounded-3xl border border-slate-200 dark:border-gray-700 p-5 shadow-xs">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-500 dark:text-indigo-400 mb-1">
                    Selected Topic
                  </div>
                  <h2 className="text-xl font-black text-slate-900 dark:text-white">
                    {currentTopic.name}
                  </h2>
                  {currentTopic.description && (
                    <p className="text-xs text-slate-500 dark:text-gray-400 mt-1 max-w-md">
                      {currentTopic.description}
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500 dark:text-gray-400 mt-1.5">
                    {topicStats
                      ? `${Number(topicStats.questionCount ?? topicStats.total ?? currentTopic.questionCount ?? 0)} questions${topicStats.difficulty ? ` · ${topicStats.difficulty}` : ""}${topicStats.mastery != null ? ` · Mastery ${topicStats.mastery}%` : topicStats.accuracy != null ? ` · ${topicStats.accuracy}% accuracy` : ""}`
                      : `${currentTopic.questionCount || 0} questions · detailed stats unavailable`}
                  </p>
                </div>
                <div className="flex gap-3">
                  {[
                    {
                      label: "Easy",
                      count: currentTopic.easyCount || 0,
                      color: "emerald",
                    },
                    {
                      label: "Medium",
                      count: currentTopic.mediumCount || 0,
                      color: "amber",
                    },
                    {
                      label: "Hard",
                      count: currentTopic.hardCount || 0,
                      color: "red",
                    },
                  ].map((d) => (
                    <div key={d.label} className="text-center">
                      <div
                        className={`text-base font-black text-${d.color}-600`}
                      >
                        {d.count}
                      </div>
                      <div
                        className={`text-[10px] font-bold text-${d.color}-500 uppercase tracking-wider`}
                      >
                        {d.label}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 1. Subtopic & Question Type Collections (Topic Types) */}
          {subtopicTypes.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3 px-1">
                <div>
                  <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <span>Subtopics & Question Types</span>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300">
                      {subtopicTypes.length} Collections
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">
                    Targeted drills grouped by question type, concept, and
                    pattern
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {subtopicTypes.map((st, idx) => {
                  const meta = getTopicTypeMeta(st.name);
                  const hasAcc = st.accuracy !== null && st.attempts > 0;
                  return (
                    <div
                      key={st.id || idx}
                      className={`${meta.bg} border ${meta.border} rounded-2xl sm:rounded-3xl p-4 sm:p-5 flex flex-col justify-between transition-all duration-200 hover:shadow-md hover:-translate-y-0.5 group`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="text-xl shrink-0"
                              role="img"
                              aria-label={st.name}
                            >
                              {meta.icon}
                            </span>
                            <span
                              className={`text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md ${meta.pill}`}
                            >
                              {meta.badge}
                            </span>
                          </div>
                          <span className="text-[10px] font-black uppercase tracking-wider bg-white/80 dark:bg-gray-800/80 text-slate-700 dark:text-gray-200 px-2.5 py-1 rounded-lg shrink-0 border border-slate-200/50 dark:border-gray-700/50">
                            {st.questionCount} Qs
                          </span>
                        </div>

                        <h4 className="font-black text-sm sm:text-base text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition leading-snug">
                          {st.name}
                        </h4>

                        {st.description && (
                          <p className="text-[11px] text-slate-500 dark:text-gray-400 mt-1 line-clamp-2">
                            {st.description}
                          </p>
                        )}

                        <div className="flex items-center gap-2 mt-3 text-[11px] text-slate-500 dark:text-gray-400">
                          {hasAcc ? (
                            <span
                              className={`font-bold px-2 py-0.5 rounded-full ${
                                st.accuracy >= 80
                                  ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300"
                                  : st.accuracy >= 50
                                    ? "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300"
                                    : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                              }`}
                            >
                              {st.accuracy}% Accuracy ({st.attempts} answered)
                            </span>
                          ) : (
                            <span className="bg-white/60 dark:bg-gray-800/60 px-2 py-0.5 rounded-md font-medium">
                              Not attempted yet
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 pt-3 border-t border-slate-200/40 dark:border-gray-700/40 flex items-center gap-2">
                        <button
                          onClick={() => handleStartSubtopic(st, 20)}
                          className={`flex-1 py-2 sm:py-2.5 ${meta.btn} rounded-xl text-xs font-black transition active:scale-[0.98] flex items-center justify-center gap-1.5 shadow-xs`}
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Practice {Math.min(st.questionCount, 20)} Qs →
                        </button>
                        {st.questionCount > 20 && (
                          <button
                            onClick={() => handleStartSubtopic(st, "all")}
                            title="Practice all questions in this collection"
                            className="py-2 sm:py-2.5 px-3 bg-white dark:bg-gray-800 hover:bg-slate-50 dark:hover:bg-gray-700 text-slate-700 dark:text-gray-200 border border-slate-200 dark:border-gray-700 rounded-xl text-[11px] font-extrabold transition active:scale-[0.98] shrink-0"
                          >
                            All {st.questionCount}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2. Practice Set Cards */}
          <div className="pt-2">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-400 dark:text-gray-500 mb-3 px-1 flex items-center justify-between">
              <span>Quick Practice Sets</span>
              <span className="text-[10px] font-normal text-slate-400">
                Mixed levels for rapid revision
              </span>
            </h3>
            {isLoading ? (
              <div className="rounded-3xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-8 text-center text-sm text-slate-500 dark:text-gray-400">
                Loading available question sets…
              </div>
            ) : getAvailableSets(currentTopic).length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                {getAvailableSets(currentTopic).map((ps, idx) => (
                  <div
                    key={ps.id}
                    onClick={() => handleStartSet(ps)}
                    role="button"
                    tabIndex={0}
                    aria-label={`Start practice set: ${ps.label}`}
                    onKeyDown={(e) => {
                      // Ignore keys that originate from the nested
                      // "Start Practice" button.
                      if (e.target !== e.currentTarget) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleStartSet(ps);
                      }
                    }}
                    style={{ animationDelay: `${idx * 45}ms` }}
                    className={`${ps.bg} border ${ps.border} rounded-2xl sm:rounded-3xl p-4 sm:p-5 cursor-pointer hover:shadow-md hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 group outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-inset`}
                  >
                    <div className="flex items-start justify-between mb-2 sm:mb-3 gap-2">
                      <h4
                        className={`font-extrabold text-[15px] sm:text-base ${ps.text}`}
                      >
                        {ps.label}
                      </h4>
                      <span
                        className={`text-[9px] sm:text-[10px] font-bold uppercase tracking-wider ${ps.text} bg-white/60 dark:bg-gray-800/60 px-2 py-0.5 rounded-lg shrink-0`}
                      >
                        {ps.count} Qs
                      </span>
                    </div>
                    <p className="text-[11px] sm:text-xs text-slate-500 dark:text-gray-400 mb-3 sm:mb-4 leading-relaxed">
                      {ps.desc}
                    </p>
                    <button
                      className={`w-full py-2 sm:py-2.5 ${ps.btn} text-white rounded-xl text-xs font-black transition active:scale-[0.98] flex items-center justify-center gap-1.5`}
                    >
                      <Play className="w-3.5 h-3.5 fill-current" /> Start
                      Practice →
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-3xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-8 text-center">
                <AlertCircle className="w-8 h-8 text-slate-300 dark:text-gray-600 mx-auto mb-2" />
                <h4 className="text-sm font-bold text-slate-800 dark:text-white">
                  No practice sets available
                </h4>
                <p className="text-xs text-slate-500 dark:text-gray-400 mt-1">
                  This topic has no active questions for the available
                  difficulty levels.
                </p>
              </div>
            )}
          </div>

          {/* Info note */}
          <div className="bg-slate-50 dark:bg-gray-900 border border-slate-200 dark:border-gray-700 rounded-2xl p-4 text-xs text-slate-500 dark:text-gray-400 flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-indigo-400 flex-shrink-0 mt-0.5" />
            <span>
              Select any topic from the left and choose a practice set to begin.
              Your accuracy and progress are tracked per topic.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// SCREEN 1: PRACTICE HUB DASHBOARD
// ════════════════════════════════════════════════════════════════════════════
function PracticeHubDashboard({
  selectedExam,
  onOpenExamPractice,
  onStartSession,
  onOpenFundamentals,
  onLaunchSmart,
  onResume,
}) {
  const { data: dash, isLoading } = useQuery({
    queryKey: ["practice-dashboard"],
    queryFn: practiceAPI.getDashboard,
    staleTime: 30 * 1000,
  });

  const { data: mistakesData } = useQuery({
    queryKey: ["practice-mistakes-count"],
    queryFn: practiceAPI.getMistakesCount,
    staleTime: 15 * 1000,
  });

  const { data: treeData } = useQuery({
    queryKey: ["practice-tree"],
    queryFn: practiceAPI.getTree,
    staleTime: 5 * 60 * 1000,
  });

  // Fallback: live active-session lookup so the resume banner works even
  // when the dashboard payload omits activeSession.
  const { data: liveActiveSession } = useQuery({
    queryKey: ["practice-active-session"],
    queryFn: practiceAPI.getActiveSession,
    staleTime: 15 * 1000,
    retry: 1,
  });

  // Declared above the `isLoading` early return below (rules-of-hooks).
  // Previously these ran inline in the render body, so the ENTIRE flattened
  // topic list was rebuilt plus two full .filter() passes over it on every
  // render — while sibling practice components run 1Hz interval timers.
  const curriculumTopics = useMemo(
    () =>
      (treeData?.subjects || []).flatMap((subject) =>
        (subject.chapters || []).flatMap((chapter) =>
          (chapter.topics || []).map((topic) => ({
            ...topic,
            subjectName: subject.name,
            chapterName: chapter.name,
            subjectId: subject.id,
            chapterId: chapter.id,
          })),
        ),
      ),
    [treeData?.subjects],
  );

  const weakTopics = useMemo(
    () => (Array.isArray(dash?.weakTopics) ? dash.weakTopics : []),
    [dash?.weakTopics],
  );

  const weakTopicMap = useMemo(
    () => new Map(weakTopics.map((topic) => [String(topic.topicId), topic])),
    [weakTopics],
  );

  const recommendedTopics = useMemo(
    () =>
      [
        ...curriculumTopics.filter((topic) =>
          weakTopicMap.has(String(topic.id)),
        ),
        ...curriculumTopics.filter(
          (topic) => !weakTopicMap.has(String(topic.id)),
        ),
      ].slice(0, 4),
    [curriculumTopics, weakTopicMap],
  );

  if (isLoading || !dash) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading practice workspace"
        className="max-w-6xl mx-auto px-3 sm:px-4 py-5 sm:py-8 space-y-4 sm:space-y-8"
      >
        <span className="sr-only">Loading practice workspace...</span>

        {/* Title & Daily Streak Header Skeleton */}
        <div className="flex items-center justify-between gap-2 sm:gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div
              aria-hidden="true"
              className="h-7 sm:h-8 w-52 sm:w-72 rounded-lg skeleton-enhanced"
            />
            <div
              aria-hidden="true"
              className="h-3.5 sm:h-4 w-64 sm:w-96 max-w-full rounded skeleton-enhanced"
            />
          </div>
          <div className="flex items-center gap-1.5 sm:gap-3 flex-shrink-0">
            <div
              aria-hidden="true"
              className="h-11 sm:h-14 w-20 sm:w-28 rounded-xl sm:rounded-2xl skeleton-enhanced"
            />
            <div
              aria-hidden="true"
              className="h-11 sm:h-14 w-20 sm:w-28 rounded-xl sm:rounded-2xl skeleton-enhanced"
            />
          </div>
        </div>

        {/* 4-Hub Practice Grid Skeleton */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 md:gap-5">
          {[1, 2, 3, 4].map((hub) => (
            <div
              key={hub}
              className="bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-gray-700 p-3.5 sm:p-6 flex flex-col justify-between space-y-4 min-h-[190px] sm:min-h-[230px]"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div
                    aria-hidden="true"
                    className="w-8 h-8 rounded-xl skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-5 w-24 rounded-full skeleton-enhanced"
                  />
                </div>
                <div
                  aria-hidden="true"
                  className="h-5 w-32 rounded skeleton-enhanced"
                />
                <div className="space-y-1.5">
                  <div
                    aria-hidden="true"
                    className="h-3 w-full rounded skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-3 w-5/6 rounded skeleton-enhanced"
                  />
                </div>
              </div>
              <div
                aria-hidden="true"
                className="h-9 w-full rounded-xl skeleton-enhanced"
              />
            </div>
          ))}
        </div>

        {/* Recommended Entry Points Skeleton */}
        <div className="space-y-4">
          <div
            aria-hidden="true"
            className="h-5 w-52 rounded skeleton-enhanced"
          />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            {[1, 2, 3, 4].map((topic) => (
              <div
                key={topic}
                className="p-3 sm:p-4 bg-white dark:bg-gray-800 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-gray-700 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    aria-hidden="true"
                    className="h-3.5 w-20 rounded skeleton-enhanced"
                  />
                  <div
                    aria-hidden="true"
                    className="h-4 w-12 rounded skeleton-enhanced"
                  />
                </div>
                <div
                  aria-hidden="true"
                  className="h-4 w-4/5 rounded skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-3 w-2/3 rounded skeleton-enhanced"
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const streak = dash.streak || {};
  const mistakeCount = Number(mistakesData?.count ?? dash?.mistakesCount ?? 0);

  return (
    <div className="max-w-6xl mx-auto px-3 sm:px-4 py-5 sm:py-8 space-y-4 sm:space-y-8">
      {/* Title & Daily Streak */}
      <div className="flex items-center justify-between gap-2 sm:gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-base sm:text-2xl lg:text-3xl font-black text-slate-900 dark:text-white tracking-tight truncate">
            Practice Workspace
          </h1>
          <p className="text-[11px] sm:text-sm text-slate-500 dark:text-gray-400 mt-0.5 truncate sm:whitespace-normal">
            Build core concepts, train calculation speed, and master exam
            topics.
          </p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-3 flex-shrink-0">
          <div className="bg-white dark:bg-gray-800 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-gray-700 px-2.5 py-1.5 sm:px-4 sm:py-2 flex items-center gap-1.5 sm:gap-2.5 shadow-xs">
            <Flame className="w-3.5 h-3.5 sm:w-5 sm:h-5 text-orange-500 flex-shrink-0" />
            <div className="leading-tight">
              <div className="text-xs sm:text-lg font-black text-slate-900 dark:text-white leading-none">
                {streak.currentStreak ?? 0}
              </div>
              <div className="text-[8px] sm:text-[10px] text-slate-400 dark:text-gray-500 font-bold uppercase tracking-wider whitespace-nowrap">
                <span className="inline sm:hidden">Streak</span>
                <span className="hidden sm:inline">Day streak</span>
              </div>
            </div>
          </div>
          <div className="bg-white dark:bg-gray-800 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-gray-700 px-2.5 py-1.5 sm:px-4 sm:py-2 flex items-center gap-1.5 sm:gap-2.5 shadow-xs">
            <Star className="w-3.5 h-3.5 sm:w-5 sm:h-5 text-indigo-500 flex-shrink-0" />
            <div className="leading-tight">
              <div className="text-xs sm:text-lg font-black text-slate-900 dark:text-white leading-none">
                {streak.totalCorrect ?? 0}
              </div>
              <div className="text-[8px] sm:text-[10px] text-slate-400 dark:text-gray-500 font-bold uppercase tracking-wider whitespace-nowrap">
                <span className="inline sm:hidden">Correct</span>
                <span className="hidden sm:inline">Correct Total</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 📖 Mistake Book (गलती सुधार) 1-Click Banner */}
      {(dash.activeSession ||
        liveActiveSession?.id ||
        liveActiveSession?.sessionId) && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-900/60 dark:bg-indigo-900/20">
          <div>
            <p className="text-xs font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-300">
              Practice session in progress
            </p>
            <p className="mt-1 text-sm font-semibold text-slate-700 dark:text-slate-200">
              Resume question{" "}
              {Number(
                (dash.activeSession || liveActiveSession)?.currentIndex || 0,
              ) + 1}
              {(dash.activeSession || liveActiveSession)?.targetCount
                ? ` of ${(dash.activeSession || liveActiveSession).targetCount}`
                : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onResume(dash.activeSession || liveActiveSession)}
            className="rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-black text-white transition hover:bg-indigo-700"
          >
            Resume Practice
          </button>
        </div>
      )}

      {/* 🧮 4-HUB PRACTICE GRID (Responsive: 2 cols on mobile, 4 cols on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 md:gap-5">
        {/* Hub 1: Fundamentals */}
        <div
          onClick={onOpenFundamentals}
          role="button"
          tabIndex={0}
          aria-label="Open the Fundamentals calculation gym"
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpenFundamentals();
            }
          }}
          className="animate-slide-in-up relative overflow-hidden bg-gradient-to-br from-indigo-600 via-indigo-700 to-purple-800 rounded-2xl sm:rounded-3xl p-3.5 sm:p-6 text-white cursor-pointer hover:shadow-xl hover:-translate-y-1 active:scale-[0.98] transition-all duration-300 group flex flex-col justify-between shadow-md outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 focus-visible:ring-inset"
        >
          {/* Ambient background effects */}
          <div className="absolute -right-8 -top-8 w-28 h-28 sm:w-36 sm:h-36 bg-purple-400/30 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-500" />
          <div className="absolute -left-6 -bottom-6 w-24 h-24 bg-indigo-400/20 rounded-full blur-xl pointer-events-none" />
          <div className="absolute inset-0 bg-[radial-gradient(#fff_1px,transparent_1px)] [background-size:14px_14px] opacity-10 pointer-events-none" />

          <div className="relative z-10 flex flex-col flex-1">
            <div className="flex items-center justify-between gap-1 mb-2.5 sm:mb-4">
              <span className="text-xl sm:text-2xl lg:text-3xl">🧮</span>
              <span className="text-[8.5px] sm:text-[10px] uppercase font-bold tracking-wider bg-white/20 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full text-indigo-100 max-w-[65%] truncate">
                Calculation Gym
              </span>
            </div>
            <h2 className="text-sm sm:text-xl font-extrabold mb-1">
              Fundamentals
            </h2>
            <p className="text-[11px] sm:text-xs text-indigo-100/90 leading-relaxed mb-4 sm:mb-6">
              Tables (1–30), Squares (1–50), Cubes, Roots, Fractions ↔ %, Ratios
              & Triplets for 5x exam calculation speed.
            </p>
          </div>
          <button className="relative z-10 w-full py-2 sm:py-2.5 px-2 bg-white dark:bg-gray-800 text-indigo-700 dark:text-white rounded-xl text-[11px] sm:text-xs font-black shadow-xs group-hover:bg-indigo-50 dark:group-hover:bg-indigo-900/30 transition focus:outline-none focus:ring-2 focus:ring-indigo-500">
            Train Calculation Speed →
          </button>
        </div>

        {/* Hub 2: Exam & Concept Practice */}
        <div
          onClick={onOpenExamPractice}
          role="button"
          tabIndex={0}
          aria-label="Open Exam and Concepts practice"
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onOpenExamPractice();
            }
          }}
          style={{ animationDelay: "60ms" }}
          className="animate-slide-in-up relative overflow-hidden bg-gradient-to-br from-blue-50/80 via-white to-sky-50/50 dark:from-slate-800/95 dark:via-gray-800 dark:to-blue-950/30 rounded-2xl sm:rounded-3xl border border-blue-200/80 dark:border-blue-900/40 p-3.5 sm:p-6 cursor-pointer hover:border-blue-400 dark:hover:border-blue-500 hover:shadow-xl hover:-translate-y-1 active:scale-[0.98] transition-all duration-300 group flex flex-col justify-between shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-inset"
        >
          {/* Ambient background effects */}
          <div className="absolute -right-8 -top-8 w-28 h-28 sm:w-36 sm:h-36 bg-blue-500/15 dark:bg-blue-400/15 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-500" />
          <div className="absolute -left-6 -bottom-6 w-24 h-24 bg-sky-400/10 dark:bg-sky-400/10 rounded-full blur-xl pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-t from-blue-500/5 to-transparent pointer-events-none" />

          <div className="relative z-10 flex flex-col flex-1">
            <div className="flex items-center justify-between gap-1 mb-2.5 sm:mb-4">
              <span className="text-xl sm:text-2xl lg:text-3xl">📚</span>
              <span className="text-[8.5px] sm:text-[10px] uppercase font-bold tracking-wider bg-blue-100/80 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 border border-blue-200/60 dark:border-blue-800/60 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full max-w-[65%] truncate">
                {selectedExam ? selectedExam.name : "Choose Exam"}
              </span>
            </div>
            <h3 className="text-sm sm:text-xl font-bold text-slate-900 dark:text-white mb-1 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition">
              Exam & Concepts
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-600 dark:text-gray-300 leading-relaxed mb-4 sm:mb-6">
              Targeted practice questions across SSC, Railway, Banking, UPSC.
              Select subject, topic, and difficulty.
            </p>
          </div>
          <button className="relative z-10 w-full py-2 sm:py-2.5 px-2 bg-blue-50 dark:bg-blue-900/30 group-hover:bg-blue-600 text-blue-700 dark:text-blue-300 group-hover:text-white border border-blue-200/60 dark:border-blue-800/60 group-hover:border-blue-600 rounded-xl text-[11px] sm:text-xs font-black transition-all focus:outline-none focus:ring-2 focus:ring-blue-500">
            {selectedExam
              ? `Practice ${selectedExam.name} Questions →`
              : "Select Exam to Practice →"}
          </button>
        </div>

        {/* Hub 3: Smart AI Practice */}
        <div
          onClick={() => onLaunchSmart("weak_topic")}
          role="button"
          tabIndex={0}
          aria-label="Start a Smart Practice drill built from your weak topics"
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onLaunchSmart("weak_topic");
            }
          }}
          style={{ animationDelay: "120ms" }}
          className="animate-slide-in-up relative overflow-hidden bg-gradient-to-br from-purple-50/80 via-white to-fuchsia-50/50 dark:from-slate-800/95 dark:via-gray-800 dark:to-purple-950/30 rounded-2xl sm:rounded-3xl border border-purple-200/80 dark:border-purple-900/40 p-3.5 sm:p-6 cursor-pointer hover:border-purple-400 dark:hover:border-purple-500 hover:shadow-xl hover:-translate-y-1 active:scale-[0.98] transition-all duration-300 group flex flex-col justify-between shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-inset"
        >
          {/* Ambient background effects */}
          <div className="absolute -right-8 -top-8 w-28 h-28 sm:w-36 sm:h-36 bg-purple-500/15 dark:bg-purple-400/15 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-500" />
          <div className="absolute -left-6 -bottom-6 w-24 h-24 bg-fuchsia-400/10 dark:bg-fuchsia-400/10 rounded-full blur-xl pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-t from-purple-500/5 to-transparent pointer-events-none" />

          <div className="relative z-10 flex flex-col flex-1">
            <div className="flex items-center justify-between gap-1 mb-2.5 sm:mb-4">
              <span className="text-xl sm:text-2xl lg:text-3xl">🎯</span>
              <span className="text-[8.5px] sm:text-[10px] uppercase font-bold tracking-wider bg-purple-100/80 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 border border-purple-200/60 dark:border-purple-800/60 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full max-w-[65%] truncate">
                Personalized AI
              </span>
            </div>
            <h3 className="text-sm sm:text-xl font-bold text-slate-900 dark:text-white mb-1 group-hover:text-purple-600 dark:group-hover:text-purple-400 transition">
              Smart Practice
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-600 dark:text-gray-300 leading-relaxed mb-4 sm:mb-6">
              Practice focused on weak topics identified in your past test
              performance.
            </p>
          </div>
          <button className="relative z-10 w-full py-2 sm:py-2.5 px-2 bg-purple-50 dark:bg-purple-900/30 group-hover:bg-purple-600 text-purple-700 dark:text-purple-300 group-hover:text-white border border-purple-200/60 dark:border-purple-800/60 group-hover:border-purple-600 rounded-xl text-[11px] sm:text-xs font-black transition-all focus:outline-none focus:ring-2 focus:ring-purple-500">
            Start Smart Drill →
          </button>
        </div>

        {/* Hub 4: Mistake Notebook */}
        <div
          onClick={
            mistakeCount > 0 ? () => onLaunchSmart("mistakes") : undefined
          }
          role={mistakeCount > 0 ? "button" : undefined}
          tabIndex={mistakeCount > 0 ? 0 : -1}
          aria-label={
            mistakeCount > 0
              ? `Re-practice ${mistakeCount} past mistakes`
              : undefined
          }
          onKeyDown={(e) => {
            if (mistakeCount === 0) return;
            if (e.target !== e.currentTarget) return;
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onLaunchSmart("mistakes");
            }
          }}
          style={{ animationDelay: "180ms" }}
          className={`animate-slide-in-up relative overflow-hidden bg-gradient-to-br from-amber-50/80 via-white to-orange-50/50 dark:from-slate-800/95 dark:via-gray-800 dark:to-amber-950/30 rounded-2xl sm:rounded-3xl border border-amber-200/80 dark:border-amber-900/40 p-3.5 sm:p-6 transition-all duration-300 group flex flex-col justify-between shadow-xs ${
            mistakeCount > 0
              ? "cursor-pointer hover:border-amber-400 dark:hover:border-amber-500 hover:shadow-xl hover:-translate-y-1 active:scale-[0.98]"
              : "opacity-90 cursor-default"
          } outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-inset`}
        >
          {/* Ambient background effects */}
          <div className="absolute -right-8 -top-8 w-28 h-28 sm:w-36 sm:h-36 bg-amber-500/15 dark:bg-amber-400/15 rounded-full blur-2xl pointer-events-none group-hover:scale-125 transition-transform duration-500" />
          <div className="absolute -left-6 -bottom-6 w-24 h-24 bg-orange-400/10 dark:bg-orange-400/10 rounded-full blur-xl pointer-events-none" />
          <div className="absolute inset-0 bg-gradient-to-t from-amber-500/5 to-transparent pointer-events-none" />

          <div className="relative z-10 flex flex-col flex-1">
            <div className="flex items-center justify-between gap-1 mb-2.5 sm:mb-4">
              <span className="text-xl sm:text-2xl lg:text-3xl">📓</span>
              <span className="text-[8.5px] sm:text-[10px] uppercase font-bold tracking-wider bg-amber-100/80 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 border border-amber-200/60 dark:border-amber-800/60 px-2 sm:px-3 py-0.5 sm:py-1 rounded-full max-w-[65%] truncate">
                Cross-Platform Mistakes
              </span>
            </div>
            <h3 className="text-sm sm:text-xl font-bold text-slate-900 dark:text-white mb-0.5 group-hover:text-amber-600 dark:group-hover:text-amber-400 transition">
              Mistake Notebook
            </h3>
            <div className="text-[11px] sm:text-xs font-semibold text-amber-600 dark:text-amber-400 mb-1">
              Re-Practice Past Incorrect Questions
            </div>
            <p className="text-[11px] sm:text-xs text-slate-600 dark:text-gray-300 leading-relaxed mb-4 sm:mb-6">
              {mistakeCount > 0
                ? `You have ${mistakeCount} questions answered incorrectly across mock tests & practice sets. Turn your mistakes into mastered concepts.`
                : "No mistakes pending! Every question you miss in tests and practice will appear here for targeted revision."}
            </p>
          </div>
          <button
            type="button"
            disabled={mistakeCount === 0}
            className={`relative z-10 w-full py-2 sm:py-2.5 px-2 rounded-xl text-[11px] sm:text-xs font-black transition-all flex items-center justify-center gap-1.5 ${
              mistakeCount > 0
                ? "bg-amber-50 dark:bg-amber-900/30 group-hover:bg-gradient-to-r group-hover:from-amber-500 group-hover:to-orange-500 text-amber-700 dark:text-amber-300 group-hover:text-white border border-amber-200/60 dark:border-amber-800/60 group-hover:border-transparent cursor-pointer shadow-xs"
                : "bg-slate-100 dark:bg-gray-700/50 text-slate-400 dark:text-gray-500 cursor-not-allowed border border-slate-200/50 dark:border-gray-700/50"
            }`}
          >
            {mistakeCount > 0 ? (
              <>
                <RotateCcw className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Re-Practice {mistakeCount} Mistakes →</span>
              </>
            ) : (
              "No Pending Mistakes"
            )}
          </button>
        </div>
      </div>

      {/* SMART ENTRY POINTS */}
      <div>
        <h3 className="text-base font-bold text-slate-900 dark:text-white mb-4 flex items-center">
          <Sparkles className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mr-2" />{" "}
          Recommended Entry Points
        </h3>

        {recommendedTopics.length > 0 ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
            {recommendedTopics.map((topic, idx) => {
              const weakTopic = weakTopicMap.get(String(topic.id));
              const mode = weakTopic ? "weak_topic" : "learn";
              return (
                <ClickableCard
                  key={topic.id}
                  onClick={() => onLaunchSmart(mode, topic.id)}
                  aria-label={`Start ${weakTopic ? "smart drill for weak topic" : "practice"}: ${topic.name}`}
                  style={{ animationDelay: `${idx * 45}ms` }}
                  className="animate-slide-in-up p-3 sm:p-4 bg-white dark:bg-gray-800 rounded-xl sm:rounded-2xl border border-slate-200 dark:border-gray-700 hover:border-indigo-300 dark:hover:border-indigo-800 hover:shadow-md hover:-translate-y-0.5 active:scale-[0.97] cursor-pointer transition-all duration-200 shadow-2xs"
                >
                  <div className="flex items-center justify-between mb-1.5 sm:mb-2 gap-1.5">
                    <span className="text-[10px] sm:text-xs font-bold text-indigo-600 dark:text-indigo-400 truncate">
                      {weakTopic ? "🔥 Weak Topic" : "📚 Available Topic"}
                    </span>
                    <span className="text-[9px] sm:text-[10px] font-mono bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 px-1.5 sm:px-2 py-0.5 rounded whitespace-nowrap shrink-0">
                      {weakTopic?.accuracy !== null &&
                      weakTopic?.accuracy !== undefined
                        ? `${weakTopic.accuracy}% Accuracy`
                        : `${getQuestionCount(topic)} Qs`}
                    </span>
                  </div>
                  <div className="font-bold text-slate-900 dark:text-white text-[13px] sm:text-sm mb-0.5 sm:mb-1 line-clamp-2">
                    {topic.name}
                  </div>
                  <p className="text-[10px] sm:text-xs text-slate-400 dark:text-gray-500 truncate">
                    {topic.subjectName} · {topic.chapterName}
                  </p>
                </ClickableCard>
              );
            })}
          </div>
        ) : (
          <div className="p-6 bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700 text-sm text-slate-500 dark:text-gray-400">
            No active practice topics are available yet.
          </div>
        )}
      </div>

      {/* TOPIC TREE BROWSER */}
      {treeData && (
        <div className="bg-white dark:bg-gray-800 rounded-2xl sm:rounded-3xl border border-slate-200 dark:border-gray-700 p-4 sm:p-6 shadow-xs">
          <h3 className="text-base font-bold text-slate-900 dark:text-white mb-4 flex items-center">
            <Layers className="w-5 h-5 text-indigo-600 dark:text-indigo-400 mr-2" />{" "}
            Explore Curriculum Topics
          </h3>
          <PracticeTopicTree
            tree={treeData}
            onSelectTopic={(topic) =>
              onStartSession({
                mode: "learn",
                topicId: topic.id,
                subjectId: topic.subjectId,
                count: 20,
                difficulty: "mixed",
              })
            }
            onQuickStart={({ chapterId, topicId, mode } = {}) =>
              onStartSession({
                mode: mode || "learn",
                chapterId,
                topicId,
                subjectId: undefined,
                count: 20,
                difficulty: "mixed",
              })
            }
          />
        </div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// SCREEN: MISTAKES / BOOKMARKS REVISION (paginated, via practiceAPI)
// ════════════════════════════════════════════════════════════════════════════
function MistakesView({ onBack, onPracticeMistakes }) {
  const [page, setPage] = useState(1);
  const limit = 20;
  const { data, isLoading } = useQuery({
    queryKey: ["practice-mistakes", page, limit],
    queryFn: () => practiceAPI.getMistakes(page, limit),
    staleTime: 15 * 1000,
  });
  const { data: bookmarksData } = useQuery({
    queryKey: ["practice-bookmarks", 1, limit],
    queryFn: () => practiceAPI.getBookmarks(1, limit),
    staleTime: 30 * 1000,
    retry: 1,
  });
  const items = Array.isArray(data?.items)
    ? data.items
    : Array.isArray(data?.mistakes)
      ? data.mistakes
      : [];
  const total = Number(data?.total ?? data?.count ?? items.length ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const bookmarkCount = Array.isArray(bookmarksData?.items)
    ? bookmarksData.items.length
    : Number(bookmarksData?.total ?? bookmarksData?.count ?? 0);

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center text-sm font-semibold text-slate-500 dark:text-gray-400 hover:text-slate-800"
      >
        <ArrowLeft className="w-4 h-4 mr-1.5" /> Back to Workspace
      </button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-black text-slate-900 dark:text-white">
            Mistake Notebook
          </h1>
          <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">
            {total > 0
              ? `${total} past incorrect questions · ${bookmarkCount || 0} bookmarked`
              : "Every question you miss in tests and practice appears here."}
          </p>
        </div>
        <button
          type="button"
          onClick={onPracticeMistakes}
          disabled={total === 0}
          className="px-4 py-2.5 bg-amber-500 text-white rounded-xl text-xs font-black hover:bg-amber-600 transition disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Re-Practice Mistakes →
        </button>
      </div>
      {isLoading ? (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading mistakes list"
          className="space-y-2"
        >
          <span className="sr-only">Loading mistakes...</span>
          {[1, 2, 3, 4, 5].map((row) => (
            <div
              key={row}
              className="p-3 bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 space-y-2"
            >
              <div
                aria-hidden="true"
                className="h-4 w-4/5 rounded skeleton-enhanced"
              />
              <div
                aria-hidden="true"
                className="h-3 w-40 rounded skeleton-enhanced"
              />
            </div>
          ))}
        </div>
      ) : items.length > 0 ? (
        <div className="space-y-2">
          {items.map((m, i) => (
            <div
              key={m.id ?? m.questionId ?? i}
              className="p-3 bg-white dark:bg-gray-800 rounded-xl border border-slate-200 dark:border-gray-700 text-sm"
            >
              <div className="font-semibold text-slate-800 dark:text-gray-100 truncate">
                {m.questionText ||
                  m.question_text ||
                  m.title ||
                  `Question ${m.questionId ?? m.id ?? i + 1}`}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {[m.subject, m.topic].filter(Boolean).join(" · ") ||
                  "Practice mistake"}
              </div>
            </div>
          ))}
          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-2 text-xs font-bold border rounded-xl disabled:opacity-40"
            >
              ← Prev
            </button>
            <span className="text-xs text-slate-500">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-2 text-xs font-bold border rounded-xl disabled:opacity-40"
            >
              Next →
            </button>
          </div>
        </div>
      ) : (
        <div className="text-center py-10 bg-white dark:bg-gray-800 rounded-2xl border border-slate-200 dark:border-gray-700">
          <BookOpen className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h2 className="text-base font-bold text-slate-800 dark:text-white">
            No pending mistakes
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Questions you answer incorrectly will appear here for revision.
          </p>
        </div>
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// SCREEN 2: PRACTICE SETUP WIZARD
// ════════════════════════════════════════════════════════════════════════════
function PracticeSetupWizard({ initialConfig, onBack, onStart }) {
  const { data: treeData, isLoading } = useQuery({
    queryKey: ["practice-tree"],
    queryFn: practiceAPI.getTree,
    staleTime: 5 * 60 * 1000,
  });
  const subjects = Array.isArray(treeData?.subjects) ? treeData.subjects : [];
  const [subjectId, setSubjectId] = useState(
    initialConfig?.subjectId !== null && initialConfig?.subjectId !== undefined
      ? String(initialConfig.subjectId)
      : "",
  );
  const [chapterId, setChapterId] = useState(
    initialConfig?.chapterId !== null && initialConfig?.chapterId !== undefined
      ? String(initialConfig.chapterId)
      : "",
  );
  const [topicId, setTopicId] = useState(
    initialConfig?.topicId !== null && initialConfig?.topicId !== undefined
      ? String(initialConfig.topicId)
      : "",
  );
  const [difficulty, setDifficulty] = useState(
    initialConfig?.difficulty || "medium",
  );
  const [count, setCount] = useState(initialConfig?.count || 20);

  useEffect(() => {
    if (!subjects.length) return;
    setSubjectId((current) => {
      if (
        current &&
        subjects.some((subject) => String(subject.id) === current)
      ) {
        return current;
      }
      return String(subjects[0].id);
    });
  }, [subjects]);

  const selectedSubject = subjects.find(
    (subject) => String(subject.id) === String(subjectId),
  );
  const chapters = selectedSubject?.chapters || [];
  const selectedChapter = chapters.find(
    (chapter) => String(chapter.id) === String(chapterId),
  );
  const topics = (selectedChapter?.topics || []).filter(
    (topic) => getQuestionCount(topic) > 0,
  );

  useEffect(() => {
    setChapterId((current) => {
      if (
        current &&
        chapters.some((chapter) => String(chapter.id) === current)
      ) {
        return current;
      }
      return chapters[0] ? String(chapters[0].id) : "";
    });
  }, [subjectId, treeData]);

  useEffect(() => {
    setTopicId((current) => {
      if (current && topics.some((topic) => String(topic.id) === current)) {
        return current;
      }
      return topics[0] ? String(topics[0].id) : "";
    });
  }, [chapterId, treeData]);

  const canStart = Boolean(
    topicId && topics.some((topic) => String(topic.id) === topicId),
  );

  return (
    <div className="max-w-[95vw] sm:max-w-xl mx-auto py-10 px-4">
      <button
        onClick={onBack}
        className="inline-flex items-center text-sm font-semibold text-slate-500 dark:text-gray-400 hover:text-slate-800 dark:hover:text-gray-200 mb-6"
      >
        <ArrowLeft className="w-4 h-4 mr-1.5" /> Back to Workspace
      </button>

      <div className="bg-white dark:bg-gray-800 rounded-3xl border border-slate-200 dark:border-gray-700 p-8 shadow-sm space-y-6">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            What do you want to practice?
          </h2>
          <p className="text-xs text-slate-500 dark:text-gray-400 mt-1">
            Configure your targeted concept-learning workspace session.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <label
              htmlFor="subject"
              className="block text-xs font-bold text-slate-700 dark:text-gray-200 uppercase tracking-wider mb-1.5"
            >
              Subject
            </label>
            <select
              id="subject"
              value={subjectId}
              onChange={(e) => {
                setSubjectId(e.target.value);
                setChapterId("");
                setTopicId("");
              }}
              disabled={isLoading || subjects.length === 0}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-gray-700 text-sm font-semibold dark:bg-gray-800 dark:text-gray-200"
            >
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="chapter"
              className="block text-xs font-bold text-slate-700 dark:text-gray-200 uppercase tracking-wider mb-1.5"
            >
              Chapter
            </label>
            <select
              id="chapter"
              value={chapterId}
              onChange={(e) => {
                setChapterId(e.target.value);
                setTopicId("");
              }}
              disabled={!chapters.length}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-gray-700 text-sm font-semibold dark:bg-gray-800 dark:text-gray-200"
            >
              {chapters.map((chapter) => (
                <option key={chapter.id} value={chapter.id}>
                  {chapter.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="topic-and-concept"
              className="block text-xs font-bold text-slate-700 dark:text-gray-200 uppercase tracking-wider mb-1.5"
            >
              Topic & Concept
            </label>
            <select
              id="topic-and-concept"
              value={topicId}
              onChange={(e) => setTopicId(e.target.value)}
              disabled={!topics.length}
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-gray-700 text-sm font-semibold dark:bg-gray-800 dark:text-gray-200"
            >
              {topics.map((topic) => (
                <option key={topic.id} value={topic.id}>
                  {topic.name} ({getQuestionCount(topic)} questions)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-gray-200 uppercase tracking-wider mb-2">
              Difficulty
            </label>
            <div className="grid grid-cols-3 gap-3">
              {["easy", "medium", "hard"].map((d) => (
                <button
                  key={d}
                  onClick={() => setDifficulty(d)}
                  className={`py-2.5 rounded-xl border text-xs font-bold capitalize transition ${
                    difficulty === d
                      ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300"
                      : "border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-400"
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 dark:text-gray-200 uppercase tracking-wider mb-2">
              Number of Questions
            </label>
            <div className="grid grid-cols-4 gap-3">
              {[10, 20, 30, 50].map((c) => (
                <button
                  key={c}
                  onClick={() => setCount(c)}
                  className={`py-2.5 rounded-xl border text-xs font-bold transition ${
                    count === c
                      ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300"
                      : "border-slate-200 dark:border-gray-700 text-slate-600 dark:text-gray-400"
                  }`}
                >
                  {c} Qs
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          onClick={() =>
            onStart({
              mode: "learn",
              subjectId,
              chapterId,
              topicId,
              difficulty,
              count,
            })
          }
          disabled={!canStart || isLoading}
          className="w-full py-3.5 bg-indigo-600 text-white rounded-2xl font-bold text-sm hover:bg-indigo-700 transition shadow-sm disabled:bg-slate-300 disabled:cursor-not-allowed"
        >
          {isLoading
            ? "Loading live topics…"
            : canStart
              ? "Start Concept Practice →"
              : "No practice topics available"}
        </button>
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════════════════════
// SCREEN 5: END OF PRACTICE SESSION MASTERY SCREEN
// ════════════════════════════════════════════════════════════════════════════
function PracticeCompleteScreen({ summary, onDashboard, onRestartSession }) {
  const conceptUpdates = [
    ...(summary.conceptsMastered || []).map((concept) => ({
      label: `✓ ${concept.name || concept.topicName || concept}`,
      status: "Mastered 🏆",
      className:
        "text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-900/20",
    })),
    ...(summary.conceptsNeedsPractice || []).map((concept) => ({
      label: `⚠️ ${concept.name || concept.topicName || concept}`,
      status:
        concept.accuracy !== null && concept.accuracy !== undefined
          ? `Needs Practice (${concept.accuracy}%)`
          : "Needs Practice",
      className:
        "text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-900/20",
    })),
  ];

  return (
    <div className="max-w-[95vw] sm:max-w-2xl mx-auto py-10 px-4 text-center">
      <div className="bg-white dark:bg-gray-800 rounded-3xl border border-slate-200 dark:border-gray-700 p-8 shadow-sm space-y-6">
        <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mx-auto">
          <Award className="w-8 h-8" />
        </div>

        <div>
          <h2 className="text-2xl font-black text-slate-900 dark:text-white">
            Practice Complete 🎯
          </h2>
          <p className="text-xs text-slate-500 dark:text-gray-400 mt-1">
            You solved {summary.questionsAttempted ?? 0} questions in this
            session.
          </p>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-3 gap-4 py-2">
          <div className="p-4 bg-slate-50 dark:bg-gray-900 rounded-2xl border border-slate-100 dark:border-gray-700">
            <div className="text-[10px] uppercase font-bold text-slate-400 dark:text-gray-500">
              Accuracy
            </div>
            <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
              {summary.accuracy ?? 0}%
            </div>
          </div>
          <div className="p-4 bg-slate-50 dark:bg-gray-900 rounded-2xl border border-slate-100 dark:border-gray-700">
            <div className="text-[10px] uppercase font-bold text-slate-400 dark:text-gray-500">
              Avg Speed
            </div>
            <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400 mt-0.5">
              {summary.avgTimeSeconds ?? 0}s
            </div>
          </div>
          <div className="p-4 bg-slate-50 dark:bg-gray-900 rounded-2xl border border-slate-100 dark:border-gray-700">
            <div className="text-[10px] uppercase font-bold text-slate-400 dark:text-gray-500">
              Concept Mastery
            </div>
            <div className="text-2xl font-black text-amber-500 mt-0.5">
              {summary.masteryPercent !== null &&
              summary.masteryPercent !== undefined
                ? `${summary.masteryPercent}%`
                : "—"}
            </div>
          </div>
        </div>

        {/* Concept Mastery Breakdown */}
        <div className="text-left bg-slate-50 dark:bg-gray-900 p-5 rounded-2xl border border-slate-100 dark:border-gray-700 space-y-2">
          <h3 className="font-bold text-xs uppercase tracking-wider text-slate-700 dark:text-gray-200 mb-3">
            Concept Mastery Update
          </h3>
          {conceptUpdates.length > 0 ? (
            conceptUpdates.map((concept, index) => (
              <div
                key={`${concept.label}-${index}`}
                className={`flex items-center justify-between text-xs font-semibold px-3 py-2 rounded-xl ${concept.className}`}
              >
                <span>{concept.label}</span>
                <span>{concept.status}</span>
              </div>
            ))
          ) : (
            <p className="text-xs text-slate-500 dark:text-gray-400">
              Topic mastery will appear here after topic-level analytics are
              available.
            </p>
          )}
        </div>

        {/* Next steps */}
        <div className="pt-2 space-y-3">
          <div className="flex gap-3">
            <button
              onClick={onRestartSession}
              className="flex-1 py-2.5 bg-slate-100 dark:bg-gray-700 text-slate-700 dark:text-gray-200 rounded-xl font-semibold text-xs hover:bg-slate-200 dark:hover:bg-gray-700"
            >
              Start New Practice
            </button>
            <button
              onClick={onDashboard}
              className="flex-1 py-2.5 bg-slate-100 dark:bg-gray-700 text-slate-700 dark:text-gray-200 rounded-xl font-semibold text-xs hover:bg-slate-200 dark:hover:bg-gray-700"
            >
              Return to Workspace Hub
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
