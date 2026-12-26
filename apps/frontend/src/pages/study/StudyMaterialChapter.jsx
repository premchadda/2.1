import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import {
  useEffect,
  useMemo,
  useState,
  useRef,
  useCallback,
  lazy,
  Suspense,
} from "react";
import { logger } from "@trstprep/shared-config";
import { useConfirm } from "../../shared/components/common/ConfirmModal";
import { toast } from "react-hot-toast";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowLeft,
  BarChartBig,
  BookOpen,
  Bookmark,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Play,
  Share2,
  MessageSquare,
  Send,
  Star,
  Edit,
  Trash2,
  Printer,
  Sparkles,
  Target,
  Lightbulb,
  CheckCircle2,
  Layers,
  ListChecks,
  HelpCircle,
  Crown,
  Lock,
  X,
} from "lucide-react";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  getAccountStorageKey,
  getStudyViewerScope,
} from "../../shared/lib/accountStorage";
import {
  apiClient,
  getStudyMaterialById,
  getTestSeries,
} from "../../shared/lib/dataService";
import { handleAvatarError } from "../../shared/utils/avatarFallback.js";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import PDFViewer from "../../shared/components/common/PDFViewer";
import VideoPlayer from "../../shared/components/common/VideoPlayer";
const BlockNotesReader = lazy(
  () => import("../../shared/components/BlockNotesReader"),
);
import {
  getChapterPath,
  getChapterResources,
  findChapterIndex,
  readStudyStorage,
  writeStudyStorage,
  recordChapterVisit,
} from "./studyMaterialUtils";

function useNearViewport(scope, enabled) {
  const ref = useRef(null);
  const [seen, setSeen] = useState(null);
  useEffect(() => {
    const node = ref.current;
    if (!node || !enabled) return;
    if (typeof IntersectionObserver !== "function") {
      setSeen(scope);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(scope);
          observer.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [scope, enabled]);
  return [ref, seen === scope];
}

const formatDuration = (value, fallback = "") => {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "number") return `${value} min`;
  return value;
};

const isStudyAssetLocked = (item, kind = "video", subjectLocked = false) => {
  if (!item) return false;
  if (item.isLocked || item.requiresPro) return true;
  const hasSource =
    kind === "pdf"
      ? Boolean(item.pdfUrl || item.pdf_url || item.url)
      : Boolean(
          item.videoUrl ||
          item.video_url ||
          item.url ||
          item.fortspyId ||
          item.fortspy_id,
        );
  if (!hasSource && subjectLocked) return true;
  const isProFlag = Boolean(item.isPro || item.is_pro);
  return isProFlag && !hasSource;
};

const getPreferredTab = (chapter, subjectLocked) => {
  if (chapter?.topics?.length > 0) return "overview";
  if (getChapterResources(chapter, "video", subjectLocked).length)
    return "videos";
  if (getChapterResources(chapter, "pdf", subjectLocked).length) return "notes";
  if (getChapterResources(chapter, "test", subjectLocked).length)
    return "tests";
  return "overview";
};

const getTopicDetails = (topic, index) => {
  const description = topic?.description || topic?.summary || topic?.content;
  const isEmptyOutline =
    typeof description !== "string" ||
    /topic outline available|structured topic outline|media resources can be added/i.test(
      description,
    );
  return {
    name: topic?.name || topic?.title || `Topic ${index + 1}`,
    description: isEmptyOutline ? "" : description,
    objectives:
      Array.isArray(topic?.objectives) && topic.objectives.length
        ? topic.objectives
        : Array.isArray(topic?.keyPoints)
          ? topic.keyPoints
          : [],
    highlights:
      Array.isArray(topic?.highlights) && topic.highlights.length
        ? topic.highlights
        : [
            { title: "Core Concept", detail: topic?.coreConcept },
            { title: "Exam Application", detail: topic?.examApplication },
            { title: "Common Mistake to Avoid", detail: topic?.commonMistake },
          ].filter(({ detail }) => detail),
    estimatedTime: topic?.duration || topic?.estimatedTime,
    weightage: topic?.weightage,
    expectedQuestions: topic?.expectedQuestions,
  };
};

export default function StudyMaterialChapter() {
  const { user } = useAuth();
  const viewerScope = getStudyViewerScope(user);
  return (
    <StudyMaterialChapterContent key={viewerScope} viewerScope={viewerScope} />
  );
}

function StudyMaterialChapterContent({ viewerScope }) {
  const { subjectId, chapterId } = useParams();
  const navigate = useNavigate();
  const { confirm, ConfirmDialog } = useConfirm();
  const [loaded, setLoaded] = useState(null);
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [showAllChapters, setShowAllChapters] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [videoPlayer, setVideoPlayer] = useState({
    isOpen: false,
    data: null,
    isClosed: false,
  });
  const [pdfViewer, setPdfViewer] = useState({ isOpen: false, data: null });
  const [proLockModal, setProLockModal] = useState({
    isOpen: false,
    title: "",
    kind: "video",
  });
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const setActiveTab = (tab) => {
    if (tab === requestedTab) return;
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        next.set("tab", tab);
        return next;
      },
      { preventScrollReset: true },
    );
  };
  const [activeTopicIndex, setActiveTopicIndex] = useState(0);
  const [discussions, setDiscussions] = useState([]);
  const [newDiscussion, setNewDiscussion] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [analytics, setAnalytics] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editContent, setEditContent] = useState("");
  const { user: currentUser, isAdmin } = useAuth();
  const [relatedTests, setRelatedTests] = useState([]);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [showResumeBar, setShowResumeBar] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [shareSuccess, setShareSuccess] = useState(false);
  const resumeTimerRef = useRef(null);
  const _mainContentRef = useRef(null);
  const [kbDocCache, setKbDocCache] = useState({});
  const kbInFlightRef = useRef(new Set());

  const scope = `${subjectId}/${chapterId}`;
  const subject = loaded?.scope === scope ? loaded.subject : null;
  const chapters = subject?.chapters || [];
  const chapterIndex = useMemo(
    () => findChapterIndex(chapters, chapterId),
    [chapters, chapterId],
  );
  const chapter = chapterIndex >= 0 ? chapters[chapterIndex] : null;
  const [forumRef, forumNear] = useNearViewport(
    scope,
    Boolean(chapter) && !loading,
  );
  const [relatedRef, relatedNear] = useNearViewport(
    scope,
    Boolean(chapter) && !loading,
  );
  const [analyticsRef, analyticsNear] = useNearViewport(
    scope,
    Boolean(chapter) && !loading,
  );
  const chapterIdKey = chapter
    ? getAccountStorageKey(
        `chapter-scroll-${chapter._id || chapter.id || chapterId}`,
        currentUser,
      )
    : null;
  const isExtraChapter =
    chapter?.id === "general" ||
    chapter?.isExtra ||
    chapter?.slug === "general" ||
    chapterId === "general";
  const chapterDisplayTitle =
    isExtraChapter &&
    (chapter?.title === "General" || chapter?.name === "General")
      ? "Additional Resources"
      : chapter?.title || chapter?.name || "Chapter";
  const previousChapter = chapterIndex > 0 ? chapters[chapterIndex - 1] : null;
  const nextChapter =
    chapterIndex >= 0 && chapterIndex < chapters.length - 1
      ? chapters[chapterIndex + 1]
      : null;
  // Memoized on [chapters] only.
  //
  // localStorage has no key-prefix enumeration API, so the N reads below
  // (one `chapter-scroll-*` key per chapter) cannot be collapsed into a single
  // read — the fallback in the brief. What CAN be removed is the *frequency*:
  // this used to run on every render, so it was N synchronous main-thread reads
  // per render, and this component re-renders on every scroll tick and every
  // active-topic change. Now it runs only when the chapter list identity changes.
  const completedCount = useMemo(
    () =>
      chapters.filter((item) => {
        if (item.isCompleted) return true;
        const key = getAccountStorageKey(
          `chapter-scroll-${item._id || item.id || item.slug}`,
          currentUser,
        );
        const stored = readStudyStorage(key);
        return stored && parseFloat(stored) >= 80;
      }).length,
    [chapters, currentUser],
  );
  const _subjectProgress =
    chapters.length > 0
      ? Math.round((completedCount / chapters.length) * 100)
      : 0;
  const storedChapterProgress = (() => {
    if (!chapterIdKey) return null;
    const stored = readStudyStorage(chapterIdKey);
    return stored ? Math.min(100, Math.round(parseFloat(stored))) : null;
  })();
  const chapterProgress =
    chapter?.progress ||
    (storedChapterProgress !== null
      ? storedChapterProgress
      : chapter?.isCompleted
        ? 100
        : 0);
  const chapterTopics = chapter?.topics || [];

  const subjectLocked = Boolean(subject?.isLocked);
  const activeTab = ["overview", "videos", "notes", "tests"].includes(
    requestedTab,
  )
    ? requestedTab
    : getPreferredTab(chapter, subjectLocked);
  const chapterVideos = getChapterResources(chapter, "video", subjectLocked);
  const chapterPdfs = getChapterResources(chapter, "pdf", subjectLocked);
  const chapterTests = getChapterResources(chapter, "test", subjectLocked);
  const displayedVideos = chapterVideos;
  const activeVideo =
    videoPlayer.data ||
    (displayedVideos.length > 0 ? displayedVideos[0] : null);
  const activeVideoLocked = isStudyAssetLocked(
    activeVideo,
    "video",
    Boolean(subject?.isLocked),
  );

  const hasInlineKbBlocks =
    Array.isArray(chapter?.kbBlocks) && chapter.kbBlocks.length > 0;
  const rawChapterNumericId = chapter?.id ?? chapter?._id;
  const numericChapterId =
    rawChapterNumericId !== undefined &&
    rawChapterNumericId !== null &&
    rawChapterNumericId !== "" &&
    Number.isInteger(Number(rawChapterNumericId)) &&
    Number(rawChapterNumericId) > 0
      ? Number(rawChapterNumericId)
      : null;

  useEffect(() => {
    if (activeTab !== "notes" || hasInlineKbBlocks || !numericChapterId) return;
    if (Object.prototype.hasOwnProperty.call(kbDocCache, numericChapterId)) {
      return;
    }
    if (kbInFlightRef.current.has(numericChapterId)) return;
    kbInFlightRef.current.add(numericChapterId);
    const controller = new AbortController();

    (async () => {
      try {
        const listRes = await apiClient.get("/api/kb/documents", {
          params: { chapterId: numericChapterId },
          signal: controller.signal,
        });
        const docs = Array.isArray(listRes?.data?.data)
          ? listRes.data.data
          : [];
        const firstSlug = docs[0]?.slug;
        if (!firstSlug) {
          if (!controller.signal.aborted) {
            setKbDocCache((prev) => ({ ...prev, [numericChapterId]: null }));
          }
          return;
        }
        const docRes = await apiClient.get(
          `/api/kb/documents/${encodeURIComponent(firstSlug)}`,
          { signal: controller.signal },
        );
        const doc = docRes?.data?.data;
        const rawBlocks = Array.isArray(doc?.blocks) ? doc.blocks : [];
        const blocks = rawBlocks.map((b) => ({
          ...b,
          contentHi: b.contentHi || b.content_hi,
        }));
        if (!controller.signal.aborted) {
          setKbDocCache((prev) => ({
            ...prev,
            [numericChapterId]:
              blocks.length > 0
                ? {
                    title: doc.title,
                    titleHi: doc.title_hi || doc.titleHi,
                    blocks,
                  }
                : null,
          }));
        }
      } catch {
        // Swallow 404/empty/network errors silently so legacy PDFs/notes stay untouched
        if (!controller.signal.aborted) {
          setKbDocCache((prev) => ({ ...prev, [numericChapterId]: null }));
        }
      } finally {
        kbInFlightRef.current.delete(numericChapterId);
      }
    })();

    return () => {
      controller.abort();
      kbInFlightRef.current.delete(numericChapterId);
    };
  }, [activeTab, hasInlineKbBlocks, numericChapterId, kbDocCache]);

  const resolvedKbDoc = hasInlineKbBlocks
    ? {
        title: chapterDisplayTitle,
        titleHi: chapter?.titleHi || chapter?.title_hi,
        blocks: chapter.kbBlocks,
      }
    : numericChapterId
      ? kbDocCache[numericChapterId] || null
      : null;

  useEffect(() => {
    if (!chapter) return;
    setActiveTopicIndex(0);
  }, [chapter, subjectLocked]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchSubjectContent = async () => {
      try {
        setLoading(true);
        setError(null);
        const subjectData = await getStudyMaterialById(subjectId, {
          chapter: chapterId,
          viewerScope,
        });
        if (controller.signal.aborted) return;
        setLoaded({ scope, subject: subjectData });
      } catch (err) {
        if (!controller.signal.aborted && err.name !== "AbortError") {
          logger.error("Failed to fetch subject content:", err?.message ?? err);
          setError("Failed to load subject content");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    if (subjectId) {
      fetchSubjectContent();
    }
    return () => controller.abort();
  }, [subjectId, chapterId, scope, viewerScope]);

  useEffect(() => {
    const controller = new AbortController();
    const fetchDiscussions = async () => {
      if (!chapter || !forumNear) return;
      try {
        // Find discussions/doubts related to this subject/chapter
        const res = await apiClient.get("/api/doubts", {
          signal: controller.signal,
          params: {
            category: subject?.title || subject?.name,
            limit: 10,
          },
        });
        if (controller.signal.aborted) return;
        setDiscussions(res.data?.data || []);
      } catch (err) {
        if (err.name !== "AbortError")
          logger.error("Failed to fetch discussions:", err?.message ?? err);
      }
    };

    if (chapter) {
      fetchDiscussions();
    }
    return () => controller.abort();
  }, [chapter?._id, chapter?.id, subject?.title, forumNear]);

  // #20 FIX: initialize bookmark state from server when chapter changes
  const bookmarkItemId = chapter?._id || chapter?.id || chapter?.slug;
  useEffect(() => {
    const controller = new AbortController();
    setIsBookmarked(false);
    if (!bookmarkItemId || !currentUser) return;
    const check = async () => {
      try {
        const res = await apiClient.get(
          `/api/bookmarks/check/chapter/${encodeURIComponent(bookmarkItemId)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (res.data?.success) setIsBookmarked(!!res.data.isBookmarked);
      } catch {
        // keep default false on failure
      }
    };
    check();
    return () => controller.abort();
  }, [bookmarkItemId, currentUser]);

  useEffect(() => {
    const controller = new AbortController();
    if (!currentUser || !analyticsNear) return;
    const fetchAnalytics = async () => {
      try {
        const res = await apiClient.get("/api/users/analytics", {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setAnalytics(res.data?.data || res.data || null);
      } catch (err) {
        if (err.name !== "AbortError")
          logger.error("Failed to fetch analytics:", err?.message ?? err);
      }
    };
    fetchAnalytics();
    return () => controller.abort();
  }, [currentUser, analyticsNear]);

  useEffect(() => {
    const controller = new AbortController();
    if (!subject || !relatedNear) return;
    const fetchRelatedTests = async () => {
      try {
        const allSeries = await getTestSeries();
        if (controller.signal.aborted) return;
        const subjectTitle = (
          subject.title ||
          subject.name ||
          ""
        ).toLowerCase();
        const subjectGroup = (subject.subjectGroup || "").toLowerCase();
        const matches = allSeries
          .filter((s) => {
            const cat = (s.categoryName || s.category || "").toLowerCase();
            return (
              cat === subjectTitle ||
              cat === subjectGroup ||
              subjectTitle.includes(cat) ||
              cat.includes(subjectTitle)
            );
          })
          .slice(0, 3);
        setRelatedTests(matches);
      } catch {
        if (!controller.signal.aborted) setRelatedTests([]);
      }
    };
    fetchRelatedTests();
    return () => controller.abort();
  }, [subject, relatedNear]);

  useEffect(() => {
    if (!subject || !chapter) return;
    const subKey = subject.slug || subject.id || subject._id || subjectId;
    const chapKey = chapter.slug || chapter._id || chapter.id || chapterId;
    const stored = chapterIdKey ? readStudyStorage(chapterIdKey) : null;
    const pct = stored ? parseFloat(stored) : 0;
    recordChapterVisit(
      subKey,
      chapKey,
      {
        subjectTitle: subject.title || subject.name,
        subjectSlug: subject.slug || subjectId,
        subjectIcon: subject.icon,
        chapterTitle: chapter.title || chapter.name,
        chapterSlug: chapter.slug || chapterId,
        totalChapters: chapters.length,
        isCompleted: pct >= 80 || !!chapter.isCompleted,
      },
      currentUser?.id || currentUser?._id || currentUser?.email || null,
    );
  }, [subject, chapter, chapterIdKey, subjectId, chapterId, chapters.length]);

  useEffect(() => {
    if (!chapterIdKey) return;
    const stored = readStudyStorage(chapterIdKey);
    if (stored && !dismissed) {
      const pct = parseFloat(stored);
      if (!isNaN(pct) && pct > 2 && pct < 95) {
        setShowResumeBar(true);
        resumeTimerRef.current = setTimeout(
          () => setShowResumeBar(false),
          5000,
        );
      }
    }
    return () => {
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current);
    };
  }, [chapterIdKey, dismissed]);

  useEffect(() => {
    if (!chapterIdKey) return;
    let ticking = false;
    let timer = null;
    let cancelled = false;
    // Last scroll percentage actually persisted. The handler is debounced to 1s
    // but still fired continuously while scrolling, and every fire unconditionally
    // rewrote localStorage and called recordChapterVisit — which re-reads and
    // re-serialises the ENTIRE subject progress map and always stamps a fresh
    // `updatedAt: Date.now()`, so the stored value changed on every tick even when
    // the learner had not actually moved. Scoped to this effect instance, so it
    // resets automatically when chapterIdKey changes.
    let lastRecordedPct = null;
    const handleScroll = () => {
      if (ticking) return;
      ticking = true;
      timer = setTimeout(() => {
        if (cancelled) return;
        const el = document.documentElement;
        const scrollTop = window.scrollY;
        const docHeight = el.scrollHeight - window.innerHeight;
        if (docHeight > 0) {
          const pct = Math.round((scrollTop / docHeight) * 100);
          setScrollProgress(Math.min(pct, 100));
          if (pct === lastRecordedPct) {
            ticking = false;
            timer = null;
            return;
          }
          lastRecordedPct = pct;
          writeStudyStorage(chapterIdKey, String(pct));
          if (subject && chapter) {
            const subKey =
              subject.slug || subject.id || subject._id || subjectId;
            const chapKey =
              chapter.slug || chapter._id || chapter.id || chapterId;
            recordChapterVisit(
              subKey,
              chapKey,
              {
                subjectTitle: subject.title || subject.name,
                subjectSlug: subject.slug || subjectId,
                subjectIcon: subject.icon,
                chapterTitle: chapter.title || chapter.name,
                chapterSlug: chapter.slug || chapterId,
                totalChapters: chapters.length,
                isCompleted: pct >= 80 || !!chapter.isCompleted,
              },
              currentUser?.id || currentUser?._id || currentUser?.email || null,
            );
          }
        }
        ticking = false;
        timer = null;
      }, 1000);
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("scroll", handleScroll);
    };
  }, [chapterIdKey]);

  const handleResume = useCallback(() => {
    const stored = readStudyStorage(chapterIdKey);
    if (stored) {
      const pct = parseFloat(stored);
      const docHeight =
        document.documentElement.scrollHeight - window.innerHeight;
      window.scrollTo({ top: (pct / 100) * docHeight, behavior: "smooth" });
    }
    setShowResumeBar(false);
  }, [chapterIdKey]);

  const handlePrint = useCallback(() => {
    if (!chapter) return;
    // SECURITY: Sanitize all interpolated content to prevent stored XSS via
    // admin-curated chapter/topic/video/PDF names containing <script> tags.
    const sanitize = (str) => {
      if (!str) return "";
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#x27;");
    };
    const topicsHtml = chapterTopics
      .map(
        (t) =>
          `<div style="margin-bottom:12px"><h3 style="font-size:14px;font-weight:700;margin:0 0 4px">${sanitize(t.name || t.title)}</h3><p style="font-size:12px;color:#555;margin:0">${sanitize(t.description)}</p></div>`,
      )
      .join("");
    const videosHtml =
      chapterVideos.length > 0
        ? `<h2 style="font-size:16px;font-weight:700;margin:24px 0 8px">Video Lessons</h2>${chapterVideos.map((v) => `<div style="padding:6px 0;border-bottom:1px solid #eee;font-size:13px">${sanitize(v.title || v.name || "Video")}</div>`).join("")}`
        : "";
    const pdfsHtml =
      chapterPdfs.length > 0
        ? `<h2 style="font-size:16px;font-weight:700;margin:24px 0 8px">Notes & PDFs</h2>${chapterPdfs.map((p) => `<div style="padding:6px 0;border-bottom:1px solid #eee;font-size:13px">${sanitize(p.title || p.name || "PDF")}</div>`).join("")}`
        : "";
    const html = `<!DOCTYPE html><html><head><title>${sanitize(chapter.title || "Chapter")}</title><style>body{font-family:system-ui,-apple-system,sans-serif;max-width:800px;margin:40px auto;padding:0 24px;color:#111;line-height:1.6}h1{font-size:28px;margin:0 0 8px}h2{border-bottom:2px solid #eee;padding-bottom:4px}p{margin:8px 0}.btn{display:none}@media print{.btn{display:none!important}}</style></head><body><div class="btn"><button onclick="window.print()" style="padding:8px 16px;background:#4f46e5;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:13px">Print</button></div><h1>${sanitize(chapter.title || chapter.name || "Chapter")}</h1><p style="color:#666">${sanitize(chapter.description)}</p>${topicsHtml}${videosHtml}${pdfsHtml}<p style="font-size:11px;color:#999;margin-top:32px;border-top:1px solid #eee;padding-top:8px">Printed from Trstprep - ${new Date().toLocaleDateString()}</p></body></html>`;
    // Note: do NOT pass "noopener" in window.open() when writing to about:blank
    // — per HTML spec that forces window.open() to return null. Clear opener immediately.
    const printWindow = window.open("", "_blank");
    if (printWindow) {
      printWindow.opener = null;
      printWindow.document.write(html);
      printWindow.document.close();
    }
  }, [chapter, chapterTopics, chapterVideos, chapterPdfs]);

  const handleDiscussionSubmit = async () => {
    if (!newDiscussion.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await apiClient.post("/api/doubts", {
        title: `Question about ${chapter.title || "Chapter"}`,
        description: newDiscussion,
        category: subject.title || subject.name,
        tags: [chapter.title || "Chapter", subject.title || "Subject"],
      });

      if (res.data?.success) {
        setDiscussions([res.data.data, ...discussions]);
        setNewDiscussion("");
      }
    } catch (err) {
      logger.error("Failed to post discussion:", err?.message ?? err);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteDiscussion = async (discussionId) => {
    const ok = await confirm({
      title: "Delete Discussion",
      message: "Are you sure you want to delete this discussion?",
      danger: true,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    try {
      await apiClient.delete(`/api/doubts/${discussionId}`);
      setDiscussions(
        discussions.filter((d) => (d.id || d._id) !== discussionId),
      );
    } catch (err) {
      logger.error("Failed to delete discussion:", err?.message ?? err);
    }
  };

  const handleUpdateDiscussion = async (discussionId) => {
    if (!editContent.trim()) return;
    try {
      const res = await apiClient.put(`/api/doubts/${discussionId}`, {
        description: editContent,
      });
      if (res.data?.success) {
        setDiscussions(
          discussions.map((d) =>
            (d.id || d._id) === discussionId ? { ...d, ...res.data.data } : d,
          ),
        );
        setEditingId(null);
        setEditContent("");
      }
    } catch (err) {
      logger.error("Failed to update discussion:", err?.message ?? err);
    }
  };

  const visibleChapterStart = showAllChapters
    ? 0
    : Math.max(0, chapterIndex - 3);
  const visibleChapterEnd = showAllChapters
    ? chapters.length
    : Math.min(chapters.length, chapterIndex + 4);
  const visibleChapters = chapters.slice(
    visibleChapterStart,
    visibleChapterEnd,
  );
  const hasHiddenChapters = chapters.length > visibleChapters.length;

  useEffect(() => {
    setShowAllChapters(false);
  }, [subjectId, chapterId]);

  const handleBookmark = async () => {
    setIsBookmarked((prev) => !prev);

    try {
      await apiClient.post("/api/bookmarks/toggle", {
        itemId: chapter?._id || chapter?.id || chapterId,
        itemType: "chapter",
        title: chapter?.title || chapter?.name || "",
      });
    } catch (err) {
      logger.error("Failed to bookmark:", err?.message ?? err);
      setIsBookmarked((prev) => !prev);
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: chapter?.title || "Study Material",
          text: `Check out this study chapter: ${chapter?.title || chapter?.name || ""}`,
          url: window.location.href,
        });
        return;
      } catch {
        /* not supported or cancelled */
      }
    }

    try {
      await navigator.clipboard.writeText(window.location.href);
      setShareSuccess(true);
      setTimeout(() => setShareSuccess(false), 2000);
    } catch (err) {
      logger.error("Failed to copy chapter link:", err?.message ?? err);
      toast.error(
        "Failed to copy link. Please copy the URL from the address bar.",
      );
    }
  };

  const handleVideoClick = (videoData) => {
    const locked = isStudyAssetLocked(
      videoData,
      "video",
      Boolean(subject?.isLocked),
    );
    const url =
      videoData?.videoUrl || videoData?.video_url || videoData?.url || "";
    setActiveTab("videos");
    setVideoPlayer({
      isOpen: !locked,
      isClosed: locked,
      data: locked
        ? videoData
        : {
            title: videoData.title || videoData.name || "Educational Video",
            description: videoData.description || "",
            url,
            duration: videoData.duration || 0,
            fortspyId: videoData.fortspyId,
            fortspyKey: videoData.fortspyKey,
            isEncrypted: videoData.isEncrypted,
            ...videoData,
          },
    });
  };

  const handlePDFClick = (pdfData) => {
    const url = pdfData?.pdfUrl || pdfData?.pdf_url || pdfData?.url || "";
    if (isStudyAssetLocked(pdfData, "pdf", Boolean(subject?.isLocked))) {
      setProLockModal({
        isOpen: true,
        title: pdfData?.title || pdfData?.name || "Pro Study Notes",
        kind: "pdf",
      });
      return;
    }
    setPdfViewer({
      isOpen: true,
      data: {
        title: pdfData.title || pdfData.name || "Study Material PDF",
        description: pdfData.description || "",
        url,
        fileName: pdfData.fileName || pdfData.title || "document.pdf",
        totalPages: pdfData.totalPages ?? pdfData.pages ?? 0,
      },
    });
  };

  if (loading) {
    return (
      <div
        className="min-h-screen bg-gray-50 dark:bg-gray-900"
        role="status"
        aria-busy="true"
        aria-label="Loading chapter"
      >
        <span className="sr-only">Loading chapter...</span>
        {/* Breadcrumb */}
        <div className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-2">
            <div
              className="h-3.5 w-12 rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-24 rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-28 rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-36 rounded skeleton-enhanced"
              aria-hidden="true"
            />
          </div>
        </div>

        {/* Chapter Header Banner */}
        <div className="bg-white dark:bg-gray-800/90 border-b border-gray-100 dark:border-gray-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex items-center gap-2">
                <div
                  className="h-5 w-16 rounded skeleton-enhanced"
                  aria-hidden="true"
                />
                <div
                  className="h-5 w-24 rounded-md skeleton-enhanced"
                  aria-hidden="true"
                />
              </div>
              <div
                className="h-9 w-80 max-w-full rounded-lg skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-4 w-full max-w-xl rounded skeleton-enhanced"
                aria-hidden="true"
              />
              <div className="flex items-center gap-2 pt-1">
                <div
                  className="h-8 w-20 rounded-lg skeleton-enhanced"
                  aria-hidden="true"
                />
                <div
                  className="h-8 w-20 rounded-lg skeleton-enhanced"
                  aria-hidden="true"
                />
                <div
                  className="h-8 w-20 rounded-lg skeleton-enhanced"
                  aria-hidden="true"
                />
              </div>
            </div>
            <div className="hidden lg:block w-full lg:w-[360px] shrink-0">
              <div className="rounded-3xl border border-gray-100 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50 p-5 space-y-4">
                <div className="flex items-center gap-4">
                  <div
                    className="w-16 h-16 rounded-full skeleton-enhanced shrink-0"
                    aria-hidden="true"
                  />
                  <div className="flex-1 space-y-2">
                    <div
                      className="h-3 w-24 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-5 w-28 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div
                    className="h-12 rounded-xl skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div
                    className="h-12 rounded-xl skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div
                    className="h-12 rounded-xl skeleton-enhanced"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Reading Body + Sidebar Index */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 sm:gap-8">
            {/* Chapter Reading Body (3/4) */}
            <div className="min-w-0 lg:col-span-3 space-y-6">
              <div className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700 shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-gray-100 dark:border-gray-700 flex items-center justify-between">
                  <div
                    className="h-7 w-56 rounded-xl skeleton-enhanced"
                    aria-hidden="true"
                  />
                  <div
                    className="h-6 w-16 rounded-lg skeleton-enhanced"
                    aria-hidden="true"
                  />
                </div>
                <div className="p-2 pb-0">
                  <div className="grid grid-cols-4 gap-1.5 bg-gray-50/50 dark:bg-gray-800/50 p-1.5 rounded-2xl border border-gray-100 dark:border-gray-700">
                    {[1, 2, 3, 4].map((tab) => (
                      <div
                        key={`smc-tab-skel-${tab}`}
                        className="h-9 rounded-xl skeleton-enhanced"
                        aria-hidden="true"
                      />
                    ))}
                  </div>
                </div>
                <div className="p-4 sm:p-6 space-y-6">
                  <div className="space-y-3">
                    <div
                      className="h-6 w-48 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-4 w-full rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-4 w-11/12 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                    <div
                      className="h-4 w-4/5 rounded skeleton-enhanced"
                      aria-hidden="true"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {[1, 2, 3, 4].map((block) => (
                      <div
                        key={`smc-block-skel-${block}`}
                        className="p-4 rounded-2xl border border-gray-100 dark:border-gray-700 space-y-2.5"
                      >
                        <div
                          className="h-4 w-1/2 rounded skeleton-enhanced"
                          aria-hidden="true"
                        />
                        <div
                          className="h-3.5 w-full rounded skeleton-enhanced"
                          aria-hidden="true"
                        />
                        <div
                          className="h-3.5 w-5/6 rounded skeleton-enhanced"
                          aria-hidden="true"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Sidebar Index (1/4) */}
            <aside
              ref={analyticsRef}
              className="min-w-0 lg:col-span-1 space-y-6"
            >
              <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-4 space-y-3">
                <div
                  className="h-4 w-32 rounded skeleton-enhanced"
                  aria-hidden="true"
                />
                {[1, 2, 3, 4, 5].map((topic) => (
                  <div
                    key={`smc-topic-skel-${topic}`}
                    className="h-11 w-full rounded-xl skeleton-enhanced"
                    aria-hidden="true"
                  />
                ))}
              </div>
              <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-5 space-y-3">
                <div
                  className="h-4 w-28 rounded skeleton-enhanced"
                  aria-hidden="true"
                />
                {[1, 2, 3, 4].map((chap) => (
                  <div
                    key={`smc-chap-skel-${chap}`}
                    className="h-12 w-full rounded-2xl skeleton-enhanced"
                    aria-hidden="true"
                  />
                ))}
              </div>
            </aside>
          </div>
        </div>
      </div>
    );
  }

  if (error || !subject) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
        <BookOpen className="w-16 h-16 text-gray-300 dark:text-gray-500 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
          Subject Not Found
        </h2>
        <p className="text-gray-600 dark:text-gray-300 mb-6">
          The subject you&apos;re looking for doesn&apos;t exist or could not be
          loaded.
        </p>
        <button
          onClick={() => navigate("/study")}
          className="px-6 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition"
        >
          Back to Study Materials
        </button>
      </div>
    );
  }

  if (!chapter) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-900 p-4">
        <FileText className="w-16 h-16 text-gray-300 dark:text-gray-500 mx-auto mb-4" />
        <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
          Chapter Not Found
        </h2>
        <p className="text-gray-600 dark:text-gray-300 mb-6">
          This chapter could not be matched to the selected subject.
        </p>
        <button
          onClick={() => navigate(`/study/${subjectId}`)}
          className="px-6 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition"
        >
          Back to Subject
        </button>
      </div>
    );
  }

  const tabs = [
    {
      id: "overview",
      label: "Overview",
      icon: BookOpen,
      count: chapterTopics.length || 0,
      color: "text-indigo-600 dark:text-indigo-400",
      bg: "bg-indigo-50 dark:bg-indigo-900/30",
    },
    {
      id: "videos",
      label: "Video Lessons",
      icon: Play,
      count: displayedVideos.length,
      color: "text-blue-600 dark:text-blue-400",
      bg: "bg-blue-50 dark:bg-blue-900/20",
    },
    {
      id: "notes",
      label: "Notes & PDFs",
      icon: FileText,
      count: chapterPdfs.length,
      color: "text-green-600 dark:text-green-400",
      bg: "bg-green-50 dark:bg-green-900/20",
    },
    {
      id: "tests",
      label: "Practice Tests",
      icon: BarChartBig,
      count: chapterTests.length,
      color: "text-purple-600 dark:text-purple-400",
      bg: "bg-purple-50 dark:bg-purple-900/20",
    },
  ];

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 page-transition fade-in">
      {ConfirmDialog}
      <div
        className="fixed top-0 left-0 right-0 z-50 h-1 bg-transparent"
        style={{ pointerEvents: "none" }}
      >
        <div
          className="h-full bg-gradient-to-r from-indigo-500 to-blue-500 transition-all duration-300"
          style={{ width: `${scrollProgress}%`, pointerEvents: "auto" }}
        />
      </div>
      <div className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Breadcrumb
            items={[
              { label: "Home", path: "/" },
              { label: "Study Materials", path: "/study" },
              {
                label: subject.title || subject.name,
                path: `/study/${subjectId}`,
              },
              { label: chapterDisplayTitle },
            ]}
          />
        </div>
      </div>

      <div className="bg-gradient-to-br from-indigo-900 via-slate-900 to-indigo-800 text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-8 md:gap-4 sm:gap-6">
            {/* Left Column: Core Content */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center flex-wrap gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => navigate(`/study/${subjectId}`)}
                  className="inline-flex items-center gap-1.5 text-[10px] sm:text-xs font-black uppercase tracking-widest text-white/60 hover:text-white transition"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back
                </button>
                <div className="h-3 w-px bg-white/10 mx-1"></div>
                {isExtraChapter ? (
                  <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-cyan-300">
                    <Sparkles className="w-3 h-3 text-cyan-400" />
                    Supplementary Content
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[9px] sm:text-[10px] font-black uppercase tracking-widest">
                    <BookOpen className="w-3 h-3 text-cyan-400" />
                    CH {chapterIndex + 1} / {chapters.length}
                  </div>
                )}
              </div>

              <h1 className="text-2xl sm:text-3xl md:text-3xl sm:text-4xl lg:text-5xl font-black tracking-tight mb-2 sm:mb-4">
                {chapterDisplayTitle}
              </h1>
              <p className="text-xs sm:text-sm md:text-base text-white/60 max-w-[95vw] sm:max-w-2xl leading-relaxed mb-4 sm:mb-6 line-clamp-2 sm:line-clamp-none">
                {chapter.description ||
                  (isExtraChapter
                    ? "Supplementary study material, extra video lessons, and resources for this subject."
                    : "Chapter resources, notes, and practice items are collected here.")}
              </p>

              {/* Mobile: Progress card LEFT + Save/Share buttons stacked RIGHT — one row */}
              <div className="flex items-stretch gap-3 lg:hidden">
                {/* Mini Progress Card */}
                <div className="flex-1 rounded-2xl border border-white/10 bg-black/40 p-3 backdrop-blur-md shadow-xl">
                  <div className="flex items-center gap-3">
                    <div className="relative flex items-center justify-center shrink-0">
                      <svg className="w-12 h-12 -rotate-90">
                        <circle
                          cx="50%"
                          cy="50%"
                          r="35%"
                          stroke="currentColor"
                          strokeWidth="4"
                          fill="transparent"
                          className="text-white/10"
                        />
                        <circle
                          cx="50%"
                          cy="50%"
                          r="35%"
                          stroke="currentColor"
                          strokeWidth="4"
                          fill="transparent"
                          strokeDasharray="100%"
                          strokeDashoffset={`${100 - chapterProgress}%`}
                          className="text-cyan-400 transition-all duration-1000"
                          strokeLinecap="round"
                        />
                      </svg>
                      <span className="absolute text-[10px] font-black text-white">
                        {chapterProgress}%
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] font-black uppercase tracking-widest text-white/30 mb-0.5">
                        Progress
                      </p>
                      <h2 className="text-sm font-black text-white truncate">
                        {chapterProgress === 100 ? "Completed" : "In Progress"}
                      </h2>
                      <div className="flex items-center gap-1.5 mt-1">
                        <span className="text-[9px] text-white/40 font-bold">
                          {chapterIndex + 1}/{chapters.length}
                        </span>
                        <span className="text-white/20">·</span>
                        <span className="text-[9px] text-white/40 font-bold">
                          {chapterTopics.length} topics
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Save / Share / Print buttons stacked on right */}
                <div className="flex flex-col gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleBookmark}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl border text-[10px] font-black uppercase tracking-widest transition-all ${
                      isBookmarked
                        ? "bg-amber-400 text-amber-950 border-amber-400"
                        : "bg-white/10 text-white border-white/10 hover:bg-white/20"
                    }`}
                  >
                    <Bookmark
                      className={`w-3 h-3 ${isBookmarked ? "fill-current" : ""}`}
                    />
                    {isBookmarked ? "Saved" : "Save"}
                  </button>
                  <button
                    type="button"
                    onClick={handleShare}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-white/5 text-white text-[10px] font-black uppercase tracking-widest border border-white/10 hover:bg-white/10 transition-all"
                  >
                    <Share2 className="w-3 h-3" />
                    {shareSuccess ? "Copied!" : "Share"}
                  </button>
                  <button
                    type="button"
                    onClick={handlePrint}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl bg-white/5 text-white text-[10px] font-black uppercase tracking-widest border border-white/10 hover:bg-white/10 transition-all print:hidden"
                  >
                    <Printer className="w-3 h-3" />
                    Print
                  </button>
                </div>
              </div>

              {/* Desktop: Save/Share/Print inline */}
              <div className="hidden lg:flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleBookmark}
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border text-[10px] font-black uppercase tracking-widest transition-all ${
                    isBookmarked
                      ? "bg-amber-400 text-amber-950 border-amber-400"
                      : "bg-white/10 text-white border-white/10 hover:bg-white/20"
                  }`}
                >
                  <Bookmark
                    className={`w-3 h-3 ${isBookmarked ? "fill-current" : ""}`}
                  />
                  {isBookmarked ? "Saved" : "Save"}
                </button>
                <button
                  type="button"
                  onClick={handleShare}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white/5 text-white text-[10px] font-black uppercase tracking-widest border border-white/10 hover:bg-white/10 transition-all"
                >
                  <Share2 className="w-3 h-3" />
                  {shareSuccess ? "Copied!" : "Share"}
                </button>
                <button
                  type="button"
                  onClick={handlePrint}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-white/5 text-white text-[10px] font-black uppercase tracking-widest border border-white/10 hover:bg-white/10 transition-all print:hidden"
                >
                  <Printer className="w-3 h-3" />
                  Print
                </button>
              </div>
            </div>

            {/* Right Column: Desktop full card only */}
            <div className="hidden lg:block w-full lg:w-[360px] shrink-0">
              <div className="rounded-3xl border border-white/10 bg-black/40 p-5 backdrop-blur-md shadow-xl relative overflow-hidden">
                <div className="flex flex-col gap-4 relative z-10">
                  {/* Progress Section */}
                  <div className="flex items-center gap-4">
                    <div className="relative flex items-center justify-center shrink-0">
                      <svg className="w-16 h-16 -rotate-90">
                        <circle
                          cx="50%"
                          cy="50%"
                          r="35%"
                          stroke="currentColor"
                          strokeWidth="4"
                          fill="transparent"
                          className="text-white/10"
                        />
                        <circle
                          cx="50%"
                          cy="50%"
                          r="35%"
                          stroke="currentColor"
                          strokeWidth="4"
                          fill="transparent"
                          strokeDasharray="100%"
                          strokeDashoffset={`${100 - chapterProgress}%`}
                          className="text-cyan-400 transition-all duration-1000"
                          strokeLinecap="round"
                        />
                      </svg>
                      <span className="absolute text-xs font-black text-white">
                        {chapterProgress}%
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] font-black uppercase tracking-widest text-white/30 mb-0.5">
                        Chapter Progress
                      </p>
                      <h3 className="text-lg font-black text-white truncate">
                        {chapterProgress === 100 ? "Completed" : "In Progress"}
                      </h3>
                    </div>
                  </div>

                  {/* Stats Grid */}
                  <div className="grid grid-cols-3 gap-2">
                    <div className="px-2 py-2 rounded-xl bg-white/5 border border-white/5 text-center">
                      <p className="text-[8px] font-black uppercase tracking-tighter text-white/20">
                        Current
                      </p>
                      <p className="text-sm font-black text-white">
                        {chapterIndex + 1}
                      </p>
                    </div>
                    <div className="px-2 py-2 rounded-xl bg-white/5 border border-white/5 text-center">
                      <p className="text-[8px] font-black uppercase tracking-tighter text-white/20">
                        Total
                      </p>
                      <p className="text-sm font-black text-white">
                        {chapters.length}
                      </p>
                    </div>
                    <div className="px-2 py-2 rounded-xl bg-white/5 border border-white/5 text-center">
                      <p className="text-[8px] font-black uppercase tracking-tighter text-white/20">
                        Topics
                      </p>
                      <p className="text-sm font-black text-white">
                        {chapterTopics.length}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 sm:gap-8">
          {/* Main Content Area (3/4 on desktop) */}
          <div className="min-w-0 lg:col-span-3 space-y-6">
            {subject?.isLocked && (
              <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                    <Crown className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-bold text-gray-900 dark:text-white flex items-center gap-2">
                      Pro Chapter Content
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-200/80 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200">
                        <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                        Locked
                      </span>
                    </h2>
                    <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300 mt-0.5">
                      Upgrade to Trstprep Pass Pro to unlock all video lectures
                      and PDF study notes in this chapter.
                    </p>
                  </div>
                </div>
                <Link
                  to="/pass"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-bold transition-colors shrink-0"
                >
                  <Crown className="w-4 h-4" aria-hidden="true" />
                  Upgrade to Pro
                </Link>
              </div>
            )}
            {/* Unified Content Card */}
            <div className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700 shadow-sm overflow-hidden flex flex-col">
              {/* TOP: Topic No & Name */}
              {chapterTopics.length > 0 && (
                <div className="px-3 sm:px-6 py-3 sm:py-4 border-b border-gray-50 dark:border-gray-700 bg-indigo-50/30 dark:bg-indigo-900/30 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="px-3 py-1.5 rounded-xl border border-indigo-100 dark:border-indigo-800/60 bg-white dark:bg-gray-800 shadow-sm flex items-center gap-3">
                      <Layers
                        className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0"
                        aria-hidden="true"
                      />
                      <span className="text-[10px] font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-[0.2em] whitespace-nowrap">
                        Topic {String(activeTopicIndex + 1).padStart(2, "0")}
                      </span>
                      <span className="h-4 w-px bg-indigo-100 dark:bg-indigo-900/30"></span>
                      <h3 className="font-extrabold text-gray-900 dark:text-white text-sm sm:text-base italic leading-snug break-words pb-0.5">
                        {chapterTopics[activeTopicIndex]?.name ||
                          chapterTopics[activeTopicIndex]?.title ||
                          "Core Concepts"}
                      </h3>
                    </div>
                  </div>
                  <div className="hidden sm:flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-white dark:bg-gray-800 border border-indigo-100 dark:border-indigo-800/60 text-[10px] font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
                      {activeTopicIndex + 1} / {chapterTopics.length}
                    </span>
                  </div>
                </div>
              )}

              {/* Tabs Integration */}
              <div className="p-2 pb-0">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 bg-gray-50/50 dark:bg-gray-800/50 p-1.5 rounded-2xl border border-gray-100 dark:border-gray-700">
                  {tabs.map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      aria-pressed={activeTab === tab.id}
                      className={`flex items-center justify-center gap-1.5 sm:gap-2 min-h-11 min-w-0 flex-wrap px-1.5 py-2 sm:px-2.5 rounded-xl font-black transition-all ${
                        activeTab === tab.id
                          ? "bg-indigo-600 text-white shadow-lg shadow-indigo-100"
                          : "text-gray-400 dark:text-gray-500 hover:bg-white dark:hover:bg-gray-700 hover:text-indigo-600 dark:hover:text-indigo-400 hover:shadow-sm"
                      }`}
                    >
                      <tab.icon
                        className={`w-3 h-3 sm:w-3.5 sm:h-3.5 ${activeTab === tab.id ? "text-white" : tab.color}`}
                      />
                      <span className="text-[11px] sm:text-xs break-words">
                        {tab.label}
                      </span>
                      {tab.count > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded-md text-[8px] sm:text-[9px] font-black ${
                            activeTab === tab.id
                              ? "bg-white/20 text-white"
                              : "bg-white dark:bg-gray-800 text-gray-400 dark:text-gray-500 border border-gray-100 dark:border-gray-700"
                          }`}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              {/* Tab Content Area */}
              <div className="p-2">
                {activeTab === "overview" && (
                  <section className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 overflow-hidden page-transition fade-in shadow-sm">
                    {/* Header Banner */}
                    <div className="px-4 py-3 border-b border-gray-100 dark:border-gray-700 bg-gradient-to-r from-indigo-50/70 via-white to-purple-50/50 dark:from-gray-800 dark:via-gray-800 dark:to-indigo-950/30">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <div className="p-2 bg-indigo-600 text-white rounded-xl shadow-md shadow-indigo-100 dark:shadow-none">
                            <BookOpen className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h2 className="text-base font-black text-gray-900 dark:text-white">
                                Chapter Overview
                              </h2>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300">
                                {chapterTopics.length} Topics
                              </span>
                            </div>
                            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 hidden sm:block">
                              Select a topic from the right panel to explore its
                              concepts, objectives, and resources.
                            </p>
                          </div>
                        </div>

                        {/* Quick Resource Badges */}
                        <div className="flex items-center gap-2 flex-wrap text-xs">
                          {chapterVideos.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setActiveTab("videos")}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 font-bold hover:bg-blue-100 dark:hover:bg-blue-900/50 transition"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />{" "}
                              {chapterVideos.length} Video
                              {chapterVideos.length !== 1 ? "s" : ""}
                            </button>
                          )}
                          {chapterPdfs.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setActiveTab("notes")}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition"
                            >
                              <FileText className="w-3.5 h-3.5" />{" "}
                              {chapterPdfs.length} Notes
                            </button>
                          )}
                          {chapterTests.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setActiveTab("tests")}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 font-bold hover:bg-purple-100 dark:hover:bg-purple-900/50 transition"
                            >
                              <Target className="w-3.5 h-3.5" />{" "}
                              {chapterTests.length} Quiz
                              {chapterTests.length !== 1 ? "zes" : ""}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 sm:p-3 space-y-3">
                      {chapterTopics.length > 0 ? (
                        <>
                          {/* Selected Topic Full Concept Deep-Dive */}
                          {(() => {
                            const details = getTopicDetails(
                              chapterTopics[activeTopicIndex],
                              activeTopicIndex,
                            );
                            const activeTopicIdStr = chapterTopics[
                              activeTopicIndex
                            ]
                              ? String(
                                  chapterTopics[activeTopicIndex].id ||
                                    chapterTopics[activeTopicIndex]._id,
                                )
                              : null;
                            const topicSpecificVideos = chapterVideos.filter(
                              (v) =>
                                activeTopicIdStr &&
                                String(v.topicId || v.topic_id) ===
                                  activeTopicIdStr,
                            );
                            const topicSpecificPdfs = chapterPdfs.filter(
                              (p) =>
                                activeTopicIdStr &&
                                String(p.topicId || p.topic_id) ===
                                  activeTopicIdStr,
                            );
                            const topicSpecificTests = chapterTests.filter(
                              (t) =>
                                activeTopicIdStr &&
                                String(t.topicId || t.topic_id) ===
                                  activeTopicIdStr,
                            );

                            return (
                              <div className="space-y-3">
                                {/* Topic Hero Summary Card */}
                                <div className="rounded-xl border border-indigo-100 dark:border-indigo-800/60 bg-gradient-to-br from-indigo-50/70 via-white to-purple-50/40 dark:from-gray-800 dark:via-gray-800 dark:to-indigo-950/40 p-3 shadow-sm">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5 mb-2">
                                    <div className="flex items-center gap-2">
                                      <span className="px-2 py-0.5 rounded-md bg-indigo-600 text-white text-xs font-black">
                                        Topic {activeTopicIndex + 1}
                                      </span>
                                      <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                                        {chapter.title || "Chapter"}
                                      </span>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                                      {details.estimatedTime && (
                                        <span>{details.estimatedTime}</span>
                                      )}
                                      {details.weightage && (
                                        <span>
                                          {details.weightage} weightage
                                        </span>
                                      )}
                                      {details.expectedQuestions && (
                                        <span>{details.expectedQuestions}</span>
                                      )}
                                    </div>
                                  </div>

                                  <h3 className="text-base font-black text-gray-900 dark:text-white leading-tight">
                                    {details.name}
                                  </h3>

                                  <p className="mt-1 text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                                    {details.description ||
                                      "This topic is listed in the chapter. A detailed explanation has not been published yet."}
                                  </p>

                                  {/* Quick Jump Action Bar */}
                                  <div className="mt-2.5 pt-2.5 border-t border-indigo-100/80 dark:border-gray-700 flex flex-wrap items-center gap-1.5">
                                    {topicSpecificVideos.length > 0 ||
                                    chapterVideos.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (topicSpecificVideos[0])
                                            handleVideoClick(
                                              topicSpecificVideos[0],
                                            );
                                          else setActiveTab("videos");
                                        }}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                                          topicSpecificVideos[0] &&
                                          isStudyAssetLocked(
                                            topicSpecificVideos[0],
                                            "video",
                                            Boolean(subject?.isLocked),
                                          )
                                            ? "bg-amber-100 dark:bg-amber-900/40 border border-amber-200 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-200/70 dark:hover:bg-amber-900/60"
                                            : "bg-indigo-600 text-white hover:bg-indigo-700"
                                        }`}
                                      >
                                        {topicSpecificVideos[0] &&
                                        isStudyAssetLocked(
                                          topicSpecificVideos[0],
                                          "video",
                                          Boolean(subject?.isLocked),
                                        ) ? (
                                          <>
                                            <Lock className="w-3 h-3" />
                                            Pro Video
                                          </>
                                        ) : (
                                          <>
                                            <Play className="w-3 h-3 fill-current" />
                                            Watch Video
                                          </>
                                        )}
                                      </button>
                                    ) : null}

                                    {topicSpecificPdfs.length > 0 ||
                                    chapterPdfs.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (topicSpecificPdfs[0])
                                            handlePDFClick(
                                              topicSpecificPdfs[0],
                                            );
                                          else setActiveTab("notes");
                                        }}
                                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition ${
                                          topicSpecificPdfs[0] &&
                                          isStudyAssetLocked(
                                            topicSpecificPdfs[0],
                                            "pdf",
                                            Boolean(subject?.isLocked),
                                          )
                                            ? "bg-amber-50 dark:bg-amber-900/30 border-amber-200 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50"
                                            : "bg-white dark:bg-gray-700 border-gray-200 dark:border-gray-600 text-gray-800 dark:text-gray-200 hover:bg-gray-50"
                                        }`}
                                      >
                                        {topicSpecificPdfs[0] &&
                                        isStudyAssetLocked(
                                          topicSpecificPdfs[0],
                                          "pdf",
                                          Boolean(subject?.isLocked),
                                        ) ? (
                                          <>
                                            <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                                            Pro Notes
                                          </>
                                        ) : (
                                          <>
                                            <FileText className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                            Notes
                                          </>
                                        )}
                                      </button>
                                    ) : null}

                                    {topicSpecificTests.length > 0 ||
                                    chapterTests.length > 0 ? (
                                      <button
                                        type="button"
                                        onClick={() => setActiveTab("tests")}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 text-xs font-bold hover:bg-purple-100 transition border border-purple-200 dark:border-purple-800/40"
                                      >
                                        <Target className="w-3 h-3" />
                                        Practice Quiz
                                      </button>
                                    ) : null}
                                  </div>
                                </div>

                                {/* Key Learning Objectives & Exam Insights Grid */}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                                  {/* What You Will Learn */}
                                  {details.objectives.length > 0 && (
                                    <div className="rounded-xl border border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shadow-sm">
                                      <div className="flex items-center gap-1.5 mb-2 text-emerald-700 dark:text-emerald-400">
                                        <CheckCircle2 className="w-4 h-4" />
                                        <h4 className="text-xs font-bold text-gray-900 dark:text-white">
                                          What You&apos;ll Learn
                                        </h4>
                                        <span className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                                          <ListChecks
                                            className="w-3 h-3"
                                            aria-hidden="true"
                                          />
                                          {details.objectives.length}
                                        </span>
                                      </div>
                                      <ul className="space-y-2">
                                        {details.objectives.map((obj, i) => (
                                          <li
                                            key={i}
                                            className="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300 leading-relaxed"
                                          >
                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0" />
                                            <span>{obj}</span>
                                          </li>
                                        ))}
                                      </ul>
                                    </div>
                                  )}

                                  {/* Key Concepts & Exam Tips */}
                                  {details.highlights.length > 0 && (
                                    <div className="rounded-xl border border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 shadow-sm">
                                      <div className="flex items-center gap-1.5 mb-2 text-amber-600 dark:text-amber-400">
                                        <Lightbulb className="w-4 h-4" />
                                        <h4 className="text-xs font-bold text-gray-900 dark:text-white">
                                          Key Concepts & Exam Tips
                                        </h4>
                                      </div>
                                      <div className="space-y-2">
                                        {details.highlights.map((h, i) => (
                                          <div
                                            key={i}
                                            className="p-2.5 rounded-lg bg-gray-50 dark:bg-gray-750 border border-gray-100 dark:border-gray-700"
                                          >
                                            <span className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 block mb-0.5">
                                              {h.title}
                                            </span>
                                            <p className="text-[11px] text-gray-600 dark:text-gray-300 leading-relaxed">
                                              {h.detail}
                                            </p>
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })()}
                        </>
                      ) : (
                        <div className="text-center py-8 bg-gray-50 dark:bg-gray-900 rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700">
                          <BookOpen className="w-12 h-12 text-gray-300 dark:text-gray-500 mx-auto mb-3" />
                          <h3 className="font-bold text-gray-900 dark:text-white">
                            Chapter Summary
                          </h3>
                          <p className="text-gray-500 dark:text-gray-400 text-sm max-w-md mx-auto mt-1">
                            {chapter.description ||
                              "A chapter summary has not been published yet."}
                          </p>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {activeTab === "videos" && (
                  <section className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 overflow-hidden page-transition fade-in">
                    <div className="p-4 border-b border-gray-100 dark:border-gray-700 bg-gradient-to-r from-white to-blue-50/30 dark:from-gray-800 dark:to-blue-900/30">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div className="p-2.5 bg-blue-100 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 rounded-xl">
                            <Play className="w-5 h-5 fill-current" />
                          </div>
                          <div>
                            <h2 className="text-lg sm:text-xl font-black text-gray-900 dark:text-white">
                              Video Lessons
                            </h2>
                            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400">
                              Master the concepts through expert video lectures.
                            </p>
                          </div>
                        </div>
                        {displayedVideos.length > 0 && (
                          <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300">
                            {displayedVideos.length}{" "}
                            {displayedVideos.length === 1
                              ? "Lesson"
                              : "Lessons"}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-4 sm:p-6">
                      {displayedVideos.length > 0 && activeVideo ? (
                        <div className="space-y-6">
                          {/* Full-size Video Player Frame directly inside tab */}
                          {activeVideoLocked ? (
                            <div className="relative aspect-video w-full rounded-2xl bg-gradient-to-br from-slate-900 via-amber-950/60 to-slate-900 border border-amber-500/40 overflow-hidden shadow-md flex items-center justify-center p-6 text-center">
                              <div className="max-w-md flex flex-col items-center gap-3">
                                <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-400/40 text-amber-300 flex items-center justify-center shadow-lg">
                                  <Lock
                                    className="w-7 h-7"
                                    aria-hidden="true"
                                  />
                                </div>
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/30 text-[10px] font-black uppercase tracking-widest text-amber-300">
                                  <Crown
                                    className="w-3 h-3"
                                    aria-hidden="true"
                                  />
                                  Pro Video Lesson
                                </span>
                                <h3 className="text-white font-bold text-base sm:text-lg leading-snug">
                                  {activeVideo.title || "Video Lesson"}
                                </h3>
                                <p className="text-xs sm:text-sm text-gray-300 leading-relaxed">
                                  This lecture is included with Trstprep Pass
                                  Pro. Upgrade your plan to stream the full
                                  lesson and unlock all chapter videos.
                                </p>
                                <Link
                                  to="/pass"
                                  className="mt-1 inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs sm:text-sm transition-colors shadow-lg"
                                >
                                  <Crown
                                    className="w-4 h-4"
                                    aria-hidden="true"
                                  />
                                  Upgrade to Pro
                                </Link>
                              </div>
                            </div>
                          ) : !videoPlayer.isClosed ? (
                            <div className="w-full rounded-2xl overflow-hidden shadow-md border border-gray-200 dark:border-gray-700 bg-black">
                              <VideoPlayer
                                isOpen={true}
                                inline
                                onClose={() =>
                                  setVideoPlayer((prev) => ({
                                    ...prev,
                                    isClosed: true,
                                    data: activeVideo,
                                  }))
                                }
                                videoData={activeVideo}
                              />
                            </div>
                          ) : (
                            <div
                              onClick={() =>
                                setVideoPlayer({
                                  isOpen: true,
                                  isClosed: false,
                                  data: activeVideo,
                                })
                              }
                              className="group relative aspect-video w-full rounded-2xl bg-gray-900 border border-gray-200 dark:border-gray-700 overflow-hidden cursor-pointer shadow-md flex items-center justify-center transition-all"
                            >
                              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent" />
                              <div className="relative z-10 flex flex-col items-center gap-3 text-center p-6">
                                <div className="w-16 h-16 rounded-full bg-blue-600 text-white flex items-center justify-center shadow-xl group-hover:scale-110 transition-transform">
                                  <Play className="w-8 h-8 fill-current ml-1" />
                                </div>
                                <p className="text-white font-bold text-base sm:text-lg max-w-md">
                                  Click to Play:{" "}
                                  {activeVideo.title || "Video Lesson"}
                                </p>
                                {activeVideo.duration ? (
                                  <span className="px-3 py-1 rounded-full bg-white/20 backdrop-blur-sm text-xs text-white font-medium">
                                    {formatDuration(
                                      activeVideo.duration,
                                      "Lesson",
                                    )}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          )}

                          {/* Active Video Meta Details */}
                          <div className="p-4 sm:p-5 rounded-2xl bg-gray-50/80 dark:bg-gray-900/60 border border-gray-100 dark:border-gray-700/60">
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                                  <span
                                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                      activeVideoLocked
                                        ? "bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300"
                                        : "bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300"
                                    }`}
                                  >
                                    {activeVideoLocked
                                      ? "Pro Locked"
                                      : "Now Playing"}
                                  </span>
                                  {activeVideo.duration ? (
                                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-gray-500 dark:text-gray-400">
                                      <Clock className="w-3.5 h-3.5" />
                                      {formatDuration(
                                        activeVideo.duration,
                                        "Lesson",
                                      )}
                                    </span>
                                  ) : null}
                                </div>
                                <h3 className="text-base sm:text-lg font-black text-gray-900 dark:text-white leading-snug">
                                  {activeVideo.title || "Video Lesson"}
                                </h3>
                                {activeVideo.description && (
                                  <p className="text-sm text-gray-600 dark:text-gray-300 mt-2 leading-relaxed">
                                    {activeVideo.description}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Playlist (when > 1 lesson) */}
                          {displayedVideos.length > 1 && (
                            <div className="pt-4 border-t border-gray-100 dark:border-gray-700">
                              <h4 className="text-xs font-black uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">
                                More Lessons in this Chapter (
                                {displayedVideos.length})
                              </h4>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {displayedVideos.map((video, index) => {
                                  const vId =
                                    video.id || video._id || video.publicId;
                                  const aId =
                                    activeVideo?.id ||
                                    activeVideo?._id ||
                                    activeVideo?.publicId;
                                  const isSelected = Boolean(
                                    video === activeVideo ||
                                    (vId !== undefined &&
                                      aId !== undefined &&
                                      String(vId) === String(aId)) ||
                                    (video.url &&
                                      activeVideo?.url &&
                                      video.url === activeVideo.url),
                                  );
                                  const isVideoLocked = isStudyAssetLocked(
                                    video,
                                    "video",
                                    Boolean(subject?.isLocked),
                                  );
                                  const isVideoPro = Boolean(
                                    isVideoLocked ||
                                    video.isPro ||
                                    video.is_pro,
                                  );

                                  return (
                                    <button
                                      key={`playlist-video-${video.publicId || video.id || video._id || index}`}
                                      type="button"
                                      onClick={() => handleVideoClick(video)}
                                      className={`group flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${
                                        isSelected
                                          ? isVideoLocked
                                            ? "border-amber-500 bg-amber-50/50 dark:bg-amber-950/20 shadow-sm"
                                            : "border-blue-500 bg-blue-50/50 dark:bg-blue-950/20 shadow-sm"
                                          : isVideoLocked
                                            ? "border-amber-200/70 dark:border-amber-800/50 bg-amber-50/30 dark:bg-amber-950/10 hover:border-amber-300 dark:hover:border-amber-700 hover:shadow-sm"
                                            : "border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-blue-200 dark:hover:border-blue-800 hover:shadow-sm"
                                      }`}
                                    >
                                      <div
                                        className={`relative w-20 aspect-video rounded-lg shrink-0 flex items-center justify-center overflow-hidden ${
                                          isVideoLocked
                                            ? "bg-amber-900/90 text-amber-300"
                                            : isSelected
                                              ? "bg-blue-600 text-white"
                                              : "bg-gray-900 text-white group-hover:bg-blue-600 transition-colors"
                                        }`}
                                      >
                                        {isVideoLocked ? (
                                          <Lock className="w-5 h-5" />
                                        ) : (
                                          <Play className="w-5 h-5 fill-current" />
                                        )}
                                        {video.duration ? (
                                          <span className="absolute bottom-1 right-1 text-[8px] font-bold bg-black/70 text-white px-1 rounded">
                                            {formatDuration(video.duration)}
                                          </span>
                                        ) : null}
                                      </div>
                                      <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5 mb-0.5 flex-wrap">
                                          <span className="text-[10px] font-bold text-gray-400 dark:text-gray-500">
                                            Lesson {index + 1}
                                          </span>
                                          {isSelected && (
                                            <span
                                              className={`text-[9px] font-black uppercase tracking-wider ${
                                                isVideoLocked
                                                  ? "text-amber-600 dark:text-amber-400"
                                                  : "text-blue-600 dark:text-blue-400"
                                              }`}
                                            >
                                              •{" "}
                                              {isVideoLocked
                                                ? "Locked"
                                                : "Playing"}
                                            </span>
                                          )}
                                          {isVideoPro && (
                                            <span
                                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full text-[9px] font-bold uppercase ${
                                                isVideoLocked
                                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300"
                                                  : "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300"
                                              }`}
                                            >
                                              {isVideoLocked ? (
                                                <Lock
                                                  className="w-2.5 h-2.5"
                                                  aria-hidden="true"
                                                />
                                              ) : (
                                                <Crown
                                                  className="w-2.5 h-2.5"
                                                  aria-hidden="true"
                                                />
                                              )}
                                              {isVideoLocked ? "Locked" : "Pro"}
                                            </span>
                                          )}
                                        </div>
                                        <h5
                                          className={`text-xs font-bold line-clamp-2 ${
                                            isSelected
                                              ? isVideoLocked
                                                ? "text-amber-700 dark:text-amber-300"
                                                : "text-blue-600 dark:text-blue-400"
                                              : "text-gray-900 dark:text-white group-hover:text-blue-600 dark:group-hover:text-blue-400"
                                          }`}
                                        >
                                          {video.title}
                                        </h5>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="text-center py-12 bg-gray-50 dark:bg-gray-900/50 rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700">
                          <Play className="w-12 h-12 text-gray-300 dark:text-gray-500 mx-auto mb-3" />
                          <h3 className="font-bold text-gray-900 dark:text-white">
                            No Videos Available
                          </h3>
                          <p className="text-gray-500 dark:text-gray-400 text-sm mt-1">
                            Use the overview tab to browse the chapter topics
                            while video lessons are being added.
                          </p>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {activeTab === "notes" && (
                  <section className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-50 dark:border-gray-700 overflow-hidden page-transition fade-in">
                    <div className="p-2 border-b border-gray-50 dark:border-gray-700 bg-gradient-to-r from-white to-green-50/30 dark:from-gray-800 dark:to-green-900/30">
                      <div className="flex items-center gap-3">
                        <div className="p-2.5 bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400 rounded-xl">
                          <FileText className="w-5 h-5" />
                        </div>
                        <div>
                          <h2 className="text-xl font-black text-gray-900 dark:text-white">
                            Notes and PDFs
                          </h2>
                          <p className="text-sm text-gray-500 dark:text-gray-400">
                            Comprehensive study guides and reference material.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="p-2 space-y-6">
                      {resolvedKbDoc && resolvedKbDoc.blocks.length > 0 && (
                        <Suspense
                          fallback={
                            <div className="p-6 text-sm text-gray-500 dark:text-gray-400">
                              Loading interactive notes...
                            </div>
                          }
                        >
                          <BlockNotesReader
                            title={resolvedKbDoc.title || chapterDisplayTitle}
                            titleHi={
                              resolvedKbDoc.titleHi ||
                              chapter?.titleHi ||
                              chapter?.title_hi
                            }
                            blocks={resolvedKbDoc.blocks}
                            onPracticeQuestion={(qId) =>
                              navigate(
                                `/practice?questionId=${encodeURIComponent(qId)}`,
                              )
                            }
                          />
                        </Suspense>
                      )}
                      {chapterPdfs.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {chapterPdfs.map((pdf, index) => {
                            const isPdfLocked = isStudyAssetLocked(
                              pdf,
                              "pdf",
                              Boolean(subject?.isLocked),
                            );
                            const isPdfPro = Boolean(
                              isPdfLocked || pdf.isPro || pdf.is_pro,
                            );
                            return (
                              <button
                                key={
                                  pdf.id ||
                                  pdf._id ||
                                  `${index}-${pdf.title || "pdf"}`
                                }
                                type="button"
                                onClick={() => handlePDFClick(pdf)}
                                className={`group flex items-start gap-4 p-5 rounded-2xl border transition-all duration-300 text-left ${
                                  isPdfLocked
                                    ? "border-amber-200/80 dark:border-amber-800/60 bg-amber-50/40 dark:bg-amber-950/15 hover:border-amber-300 dark:hover:border-amber-700 hover:shadow-md"
                                    : "border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-green-200 dark:hover:border-green-800 hover:shadow-md"
                                }`}
                              >
                                <div
                                  className={`w-12 h-12 rounded-xl flex items-center justify-center shadow-sm shrink-0 transition-colors ${
                                    isPdfLocked
                                      ? "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 group-hover:bg-amber-600 group-hover:text-white"
                                      : "bg-green-50 dark:bg-green-900/20 text-green-600 dark:text-green-400 group-hover:bg-green-600 group-hover:text-white"
                                  }`}
                                >
                                  {isPdfLocked ? (
                                    <Lock className="w-6 h-6" />
                                  ) : (
                                    <FileText className="w-6 h-6" />
                                  )}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-start justify-between gap-2">
                                    <h3
                                      className={`font-bold transition-colors line-clamp-2 ${
                                        isPdfLocked
                                          ? "text-gray-900 dark:text-white group-hover:text-amber-700 dark:group-hover:text-amber-300"
                                          : "text-gray-900 dark:text-white group-hover:text-green-600 dark:group-hover:text-green-400"
                                      }`}
                                    >
                                      {pdf.title}
                                    </h3>
                                    {isPdfPro && (
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wide shrink-0 ${
                                          isPdfLocked
                                            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300"
                                            : "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-indigo-300"
                                        }`}
                                      >
                                        {isPdfLocked ? (
                                          <Lock
                                            className="w-2.5 h-2.5"
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <Crown
                                            className="w-2.5 h-2.5"
                                            aria-hidden="true"
                                          />
                                        )}
                                        {isPdfLocked ? "Locked" : "Pro"}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                                    <span className="text-xs font-bold text-green-700 dark:text-green-300 uppercase tracking-wider">
                                      {pdf.pages || pdf.totalPages || 0} Pages
                                    </span>
                                    <span className="text-gray-300 dark:text-gray-500">
                                      •
                                    </span>
                                    <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                                      {isPdfLocked
                                        ? "Pro PDF Document"
                                        : "PDF Document"}
                                    </span>
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-center py-8 bg-gray-50 dark:bg-gray-900 rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700">
                          <FileText className="w-12 h-12 text-gray-300 dark:text-gray-500 mx-auto mb-3" />
                          <h3 className="font-bold text-gray-900 dark:text-white">
                            No PDFs Available
                          </h3>
                          <p className="text-gray-500 dark:text-gray-400 text-sm">
                            Use the overview tab to browse the chapter topics
                            while notes are being added.
                          </p>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {activeTab === "tests" && (
                  <section className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-50 dark:border-gray-700 overflow-hidden page-transition fade-in">
                    <div className="p-2 border-b border-gray-50 dark:border-gray-700 bg-gradient-to-r from-white to-purple-50/30 dark:from-gray-800 dark:to-purple-900/30">
                      <div className="flex items-center gap-3">
                        <div className="p-2.5 bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 rounded-xl">
                          <BarChartBig className="w-5 h-5" />
                        </div>
                        <div>
                          <h2 className="text-xl font-black text-gray-900 dark:text-white">
                            Practice Tests
                          </h2>
                          <p className="text-sm text-gray-500 dark:text-gray-400">
                            Validate knowledge with assessments.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="p-2">
                      {chapterTests.length > 0 ? (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {chapterTests.map((test, index) => (
                            <Link
                              key={
                                test.id ||
                                test._id ||
                                `${index}-${test.title || "test"}`
                              }
                              to={`/test/${test.seriesId || test.series_id || "series"}/${test.testId || test.slug || test.id}`}
                              className="group flex items-start gap-4 p-5 rounded-2xl border border-gray-100 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-purple-200 dark:hover:border-purple-800 hover:shadow-md transition-all duration-300"
                            >
                              <div className="w-12 h-12 rounded-xl bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 flex items-center justify-center shadow-sm shrink-0 group-hover:bg-purple-600 group-hover:text-white transition-colors">
                                <BarChartBig className="w-6 h-6" />
                              </div>
                              <div className="min-w-0">
                                <h3 className="font-bold text-gray-900 dark:text-white group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors line-clamp-2">
                                  {test.title || `Chapter Test ${index + 1}`}
                                </h3>
                                <div className="flex items-center gap-2 mt-1">
                                  <span className="text-xs font-bold text-purple-700 dark:text-purple-300 uppercase tracking-wider">
                                    {formatDuration(
                                      test.duration,
                                      "Start test",
                                    )}
                                  </span>
                                  <span className="text-gray-300 dark:text-gray-500">
                                    •
                                  </span>
                                  <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                                    Attempt Test
                                  </span>
                                </div>
                              </div>
                            </Link>
                          ))}
                        </div>
                      ) : (
                        <div className="text-center py-8 bg-gray-50 dark:bg-gray-900 rounded-2xl border-2 border-dashed border-gray-200 dark:border-gray-700">
                          <BarChartBig className="w-12 h-12 text-gray-300 dark:text-gray-500 mx-auto mb-3" />
                          <h3 className="font-bold text-gray-900 dark:text-white">
                            No Tests Available
                          </h3>
                          <p className="text-gray-500 dark:text-gray-400 text-sm">
                            Use the overview tab to browse the chapter topics
                            while practice tests are being added.
                          </p>
                        </div>
                      )}
                    </div>
                  </section>
                )}
              </div>

              {/* BOTTOM: Next/Previous Topic Navigation */}
              {chapterTopics.length > 0 && (
                <div className="flex items-center justify-between p-4 bg-gray-50/50 dark:bg-gray-800/50 border-t border-gray-100 dark:border-gray-700 gap-4">
                  <button
                    onClick={() =>
                      setActiveTopicIndex(Math.max(0, activeTopicIndex - 1))
                    }
                    disabled={activeTopicIndex === 0}
                    className="flex flex-col items-start gap-1 px-4 py-2 rounded-xl text-[10px] font-black text-gray-400 dark:text-gray-500 hover:bg-white dark:hover:bg-gray-700 hover:text-indigo-600 dark:hover:text-indigo-400 transition-all disabled:opacity-30 disabled:pointer-events-none uppercase tracking-widest border border-transparent hover:border-gray-100 dark:hover:border-gray-700"
                  >
                    <div className="flex items-center gap-1">
                      <ChevronLeft className="w-3 h-3" />
                      Previous
                    </div>
                    {activeTopicIndex > 0 && (
                      <span className="text-[11px] normal-case font-bold text-gray-700 dark:text-gray-300 truncate max-w-[120px]">
                        {chapterTopics[activeTopicIndex - 1]?.name ||
                          chapterTopics[activeTopicIndex - 1]?.title}
                      </span>
                    )}
                  </button>

                  <div className="hidden xs:flex items-center gap-1.5">
                    {chapterTopics.map((_, idx) => (
                      <div
                        key={idx}
                        className={`h-1.5 rounded-full transition-all duration-300 ${activeTopicIndex === idx ? "w-4 bg-indigo-600" : "w-1.5 bg-gray-200 dark:bg-gray-700"}`}
                      />
                    ))}
                  </div>

                  <button
                    onClick={() =>
                      setActiveTopicIndex(
                        Math.min(
                          chapterTopics.length - 1,
                          activeTopicIndex + 1,
                        ),
                      )
                    }
                    disabled={activeTopicIndex === chapterTopics.length - 1}
                    className="flex flex-col items-end gap-1 px-4 py-2 rounded-xl bg-indigo-600 text-white text-[10px] font-black hover:bg-indigo-700 shadow-lg shadow-indigo-100 transition-all disabled:opacity-30 disabled:pointer-events-none uppercase tracking-widest"
                  >
                    <div className="flex items-center gap-1">
                      Next
                      <ChevronRight className="w-3 h-3" />
                    </div>
                    {activeTopicIndex < chapterTopics.length - 1 && (
                      <span className="text-[11px] normal-case font-bold text-indigo-100 truncate max-w-[120px]">
                        {chapterTopics[activeTopicIndex + 1]?.name ||
                          chapterTopics[activeTopicIndex + 1]?.title}
                      </span>
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Pagination / Navigation */}
            {(previousChapter || nextChapter) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-4">
                {previousChapter ? (
                  <Link
                    to={getChapterPath(
                      subjectId,
                      previousChapter,
                      chapters,
                      chapterIndex - 1,
                    )}
                    className="flex items-center gap-2.5 px-3 py-2.5 bg-white dark:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700 hover:border-indigo-200 dark:hover:border-indigo-800 hover:shadow-sm transition-all group"
                  >
                    <ChevronLeft className="w-3.5 h-3.5 text-gray-400 group-hover:-translate-x-0.5 transition-transform shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[9px] font-black text-gray-400 dark:text-gray-500 uppercase tracking-widest mb-0.5">
                        Previous
                      </p>
                      <p className="text-xs font-bold text-gray-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors line-clamp-1">
                        {previousChapter.title || previousChapter.name}
                      </p>
                    </div>
                  </Link>
                ) : (
                  <div className="hidden md:block" />
                )}

                {nextChapter && (
                  <Link
                    to={getChapterPath(
                      subjectId,
                      nextChapter,
                      chapters,
                      chapterIndex + 1,
                    )}
                    className="flex items-center justify-end gap-2.5 px-3 py-2.5 bg-indigo-600 rounded-xl border border-indigo-700 hover:bg-indigo-700 hover:shadow-md transition-all group"
                  >
                    <div className="min-w-0 text-right">
                      <p className="text-[9px] font-black text-indigo-200 uppercase tracking-widest mb-0.5">
                        Next
                      </p>
                      <p className="text-xs font-bold text-white line-clamp-1">
                        {nextChapter.title || nextChapter.name}
                      </p>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-indigo-200 group-hover:translate-x-0.5 transition-transform shrink-0" />
                  </Link>
                )}
              </div>
            )}

            <div ref={relatedRef} aria-hidden="true" />
            {relatedTests.length > 0 && (
              <section className="bg-gradient-to-br from-purple-50 to-indigo-50 dark:from-purple-900/30 dark:to-indigo-900/30 rounded-3xl border border-purple-100 dark:border-purple-800/60 p-6 mt-8">
                <div className="flex items-center gap-3 mb-4">
                  <div className="p-2.5 bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 rounded-xl">
                    <BarChartBig className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-xl font-black text-gray-900 dark:text-white">
                      Practice What You&apos;ve Learned
                    </h2>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                      Test your knowledge with these related series
                    </p>
                  </div>
                </div>
                <div className="flex gap-4 overflow-x-auto pb-2 -mx-1 px-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                  {relatedTests.map((s) => (
                    <Link
                      key={s._id || s.id}
                      to={`/test-series/${s.slug || s.id || s._id}`}
                      className="flex-shrink-0 w-64 bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 shadow-sm hover:shadow-lg hover:border-purple-200 dark:hover:border-purple-800 transition-all group"
                    >
                      <div className="flex items-center gap-3 mb-3">
                        <div className="w-10 h-10 rounded-xl bg-purple-50 dark:bg-purple-900/20 flex items-center justify-center text-lg group-hover:scale-110 transition-transform">
                          <BarChartBig className="w-5 h-5 text-purple-600 dark:text-purple-400" />
                        </div>
                        <div className="min-w-0">
                          <h3 className="font-bold text-gray-900 dark:text-white text-sm truncate group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
                            {s.title}
                          </h3>
                          <p className="text-[10px] text-gray-500 dark:text-gray-400 font-medium">
                            {s.totalTests || 0} Tests
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-purple-700 dark:text-purple-300 uppercase tracking-wider">
                          {s.categoryName || s.category || "Exam"}
                        </span>
                        <span className="text-[10px] font-bold text-gray-400 dark:text-gray-500 flex items-center gap-1">
                          Attempt <ChevronRight className="w-3 h-3" />
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {/* Discussion Forum */}
            <section
              ref={forumRef}
              className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700 shadow-sm overflow-hidden mt-8"
            >
              <div className="p-3 sm:p-6 border-b border-gray-50 dark:border-gray-700 bg-gradient-to-r from-white to-amber-50/30 dark:from-gray-800 dark:to-amber-900/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="p-2.5 bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 rounded-xl">
                      <MessageSquare className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-xl font-black text-gray-900 dark:text-white flex items-center gap-1.5">
                        Chapter Forum
                        <span
                          className="inline-flex items-center"
                          title="Ask doubts about this chapter — replies from peers and faculty appear here"
                        >
                          <HelpCircle
                            className="w-4 h-4 text-amber-500 dark:text-amber-400"
                            aria-label="About the chapter forum"
                          />
                        </span>
                      </h2>
                      <p className="text-sm text-gray-500 dark:text-gray-400">
                        Discuss concepts and clear your doubts with peers.
                      </p>
                    </div>
                  </div>
                  <div className="px-3 py-1 rounded-full bg-gray-100 dark:bg-gray-700 text-[10px] font-black text-gray-500 dark:text-gray-400 uppercase tracking-widest">
                    {discussions.length} Active Discussions
                  </div>
                </div>
              </div>

              <div className="p-3 sm:p-6">
                {chapter.description && (
                  <div className="mb-8 bg-amber-50/50 dark:bg-amber-900/20 rounded-2xl p-5 border border-amber-100 dark:border-amber-800/60">
                    <h3 className="text-[10px] font-black text-amber-900 dark:text-amber-200 uppercase tracking-widest flex items-center gap-2 mb-2">
                      <Star className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 fill-current" />
                      Key Takeaways
                    </h3>
                    <p className="text-xs text-amber-800 dark:text-amber-200 font-medium leading-relaxed">
                      {chapter.description}
                    </p>
                  </div>
                )}

                {/* Input Section */}
                <div className="flex gap-4 mb-10">
                  <div className="w-10 h-10 rounded-full bg-indigo-100 dark:bg-indigo-900/30 border-2 border-white dark:border-gray-800 shadow-sm overflow-hidden shrink-0 mt-1">
                    <img
                      loading="lazy"
                      decoding="async"
                      width={40}
                      height={40}
                      src="https://ui-avatars.com/api/?name=You&background=4F46E5&color=fff"
                      alt="User"
                      className="w-full h-full object-cover"
                      onError={handleAvatarError}
                    />
                  </div>
                  <div className="flex-1 relative">
                    <textarea
                      aria-label="Discussion"
                      value={newDiscussion}
                      onChange={(e) => setNewDiscussion(e.target.value)}
                      placeholder="Share your thoughts or ask a question about this chapter..."
                      className="w-full p-4 pr-10 rounded-2xl bg-gray-50 dark:bg-gray-900 dark:text-gray-200 dark:placeholder:text-gray-500 border-none focus:ring-2 focus:ring-indigo-100 text-sm font-medium min-h-[100px] resize-none transition-all"
                    />
                    <button
                      onClick={handleDiscussionSubmit}
                      disabled={isSubmitting || !newDiscussion.trim()}
                      className="absolute right-3 bottom-3 w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shadow-lg shadow-indigo-100 hover:bg-indigo-700 transition-all disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Comments List */}
                <div className="space-y-8">
                  {discussions.length > 0 ? (
                    discussions.map((item, idx) => (
                      <div
                        key={item.id || item._id || idx}
                        className="flex gap-4 group"
                      >
                        <div
                          className={`w-10 h-10 rounded-full bg-gray-100 dark:bg-gray-700 border-2 border-white dark:border-gray-800 shadow-sm flex items-center justify-center text-xs font-black text-gray-500 dark:text-gray-400 overflow-hidden shrink-0`}
                        >
                          <img
                            loading="lazy"
                            decoding="async"
                            width={40}
                            height={40}
                            src={`https://ui-avatars.com/api/?name=${encodeURIComponent(item.userName || item.user?.name || "User")}&background=random`}
                            alt={item.userName || "User"}
                            className="w-full h-full object-cover"
                            onError={handleAvatarError}
                          />
                        </div>
                        <div className="flex-1">
                          <div className="bg-gray-50 dark:bg-gray-900 rounded-2xl p-5 border border-transparent hover:border-gray-100 dark:hover:border-gray-700 hover:bg-white dark:hover:bg-gray-700 transition-all group-hover:shadow-sm">
                            <div className="flex items-center justify-between mb-2">
                              <div className="flex items-center gap-2">
                                <h4 className="text-sm font-black text-gray-900 dark:text-white">
                                  {item.userName ||
                                    item.user?.name ||
                                    "Anonymous User"}
                                </h4>
                                {item.updatedAt &&
                                  new Date(item.updatedAt) >
                                    new Date(item.createdAt) && (
                                    <span className="text-[9px] font-bold text-indigo-400 bg-indigo-50 dark:bg-indigo-900/30 px-1.5 py-0.5 rounded uppercase tracking-wider">
                                      Edited{" "}
                                      {new Date(
                                        item.updatedAt,
                                      ).toLocaleTimeString([], {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                      })}
                                    </span>
                                  )}
                              </div>
                              <div className="flex items-center gap-3">
                                <span className="text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-widest">
                                  {item.createdAt
                                    ? new Date(
                                        item.createdAt,
                                      ).toLocaleDateString()
                                    : "Just now"}
                                </span>
                                {(isAdmin() ||
                                  (currentUser &&
                                    String(
                                      item.userId ||
                                        item.user_id ||
                                        item.user?._id,
                                    ) ===
                                      String(
                                        currentUser.id || currentUser._id,
                                      ))) && (
                                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                    <button
                                      onClick={() => {
                                        setEditingId(item.id || item._id);
                                        setEditContent(
                                          item.description || item.content,
                                        );
                                      }}
                                      className="p-1 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                                    >
                                      <Edit className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={() =>
                                        handleDeleteDiscussion(
                                          item.id || item._id,
                                        )
                                      }
                                      className="p-1 hover:text-red-600 dark:hover:text-red-400 transition-colors"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>

                            {editingId === (item.id || item._id) ? (
                              <div className="space-y-3">
                                <textarea
                                  aria-label="Edit content"
                                  value={editContent}
                                  onChange={(e) =>
                                    setEditContent(e.target.value)
                                  }
                                  className="w-full p-3 rounded-xl bg-white dark:bg-gray-800 dark:text-gray-200 border border-indigo-100 dark:border-indigo-800/60 text-sm font-medium min-h-[80px] focus:ring-2 focus:ring-indigo-100 resize-none transition-all"
                                />
                                <div className="flex justify-end gap-2">
                                  <button
                                    onClick={() => setEditingId(null)}
                                    className="px-3 py-1 text-[10px] font-black uppercase text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    onClick={() =>
                                      handleUpdateDiscussion(
                                        item.id || item._id,
                                      )
                                    }
                                    className="px-3 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-black uppercase shadow-md shadow-indigo-100"
                                  >
                                    Save
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed font-medium">
                                {item.description || item.content}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-6 mt-3 px-1">
                            <button
                              disabled
                              className="text-[10px] font-black uppercase text-indigo-600 dark:text-indigo-400 tracking-widest opacity-50 cursor-not-allowed"
                              title="Coming soon"
                            >
                              Reply
                            </button>
                            <button className="text-[10px] font-black uppercase text-gray-400 dark:text-gray-500 hover:text-indigo-600 dark:hover:text-indigo-400 tracking-widest font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500 rounded">
                              {item.upvotes || 0} Likes
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="text-center py-10">
                      <MessageSquare className="w-12 h-12 text-gray-200 dark:text-gray-600 mx-auto mb-3" />
                      <p className="text-gray-500 dark:text-gray-400 font-medium">
                        No discussions yet. Be the first to start one!
                      </p>
                    </div>
                  )}
                </div>

                <div className="mt-10 pt-6 border-t border-gray-50 dark:border-gray-700 text-center">
                  <button className="text-xs font-black text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 uppercase tracking-[0.2em] transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500 rounded p-1">
                    View All Discussions
                  </button>
                </div>
              </div>
            </section>
          </div>

          <aside className="lg:col-span-1 space-y-6 lg:sticky lg:top-24 lg:self-start">
            {/* Chapters Topics Sidebar (Added per request) */}
            {chapterTopics.length > 0 && (
              <section className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-gray-50 dark:border-gray-700 bg-gray-50/30 dark:bg-gray-800/30">
                  <h3 className="font-black text-gray-900 dark:text-white text-sm uppercase tracking-wider">
                    Topics Covered
                  </h3>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">
                    Follow the sequence
                  </p>
                </div>
                <div className="p-3 space-y-2 max-h-[25rem] overflow-y-auto">
                  {chapterTopics.map((topic, index) => (
                    <button
                      key={topic.id || topic._id || index}
                      onClick={() => {
                        setActiveTopicIndex(index);
                        window.scrollTo({ top: 400, behavior: "smooth" });
                      }}
                      className={`flex items-start gap-3 p-3 rounded-xl border transition-all group w-full text-left ${
                        activeTopicIndex === index
                          ? "bg-indigo-600 border-indigo-700 shadow-md"
                          : "bg-slate-50 dark:bg-gray-900 border-transparent hover:bg-white dark:hover:bg-gray-700 hover:border-indigo-100 dark:hover:border-indigo-800"
                      }`}
                    >
                      <div
                        className={`w-6 h-6 rounded-lg border text-[10px] font-black flex items-center justify-center shrink-0 transition-colors ${
                          activeTopicIndex === index
                            ? "bg-white/20 border-white/20 text-white"
                            : "bg-white dark:bg-gray-800 border-slate-100 dark:border-gray-700 text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 group-hover:border-indigo-100 dark:group-hover:border-indigo-800"
                        }`}
                      >
                        {index + 1}
                      </div>
                      <p
                        className={`text-xs font-bold transition-colors leading-relaxed ${
                          activeTopicIndex === index
                            ? "text-white"
                            : "text-slate-700 dark:text-gray-200 group-hover:text-indigo-900 dark:group-hover:text-indigo-300"
                        }`}
                      >
                        {topic.name || topic.title}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Practice Drill Interlink CTA */}
            <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-900 via-indigo-850 to-slate-900 p-5 text-white shadow-lg border border-indigo-700/40 group">
              <div className="absolute -top-12 -right-12 w-32 h-32 bg-indigo-500/20 rounded-full blur-2xl pointer-events-none group-hover:bg-indigo-500/30 transition-all duration-500" />
              <div className="absolute -bottom-8 -left-8 w-24 h-24 bg-amber-500/10 rounded-full blur-xl pointer-events-none" />

              <div className="relative z-10 flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <div className="p-1 rounded-md bg-amber-400/15 border border-amber-400/30 text-amber-300">
                    <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                  </div>
                  <span className="text-[10px] font-black uppercase tracking-[0.18em] text-indigo-200">
                    Retention Check
                  </span>
                </div>

                <div>
                  <h3 className="text-sm sm:text-base font-black text-white tracking-tight leading-snug">
                    Test your understanding on this Chapter
                  </h3>
                  <p className="text-xs text-indigo-200/80 leading-relaxed mt-1">
                    Launch a tailored 10-question drill in Practice Lab to
                    reinforce what you just read.
                  </p>
                </div>

                {(() => {
                  const chapterSlug =
                    chapter?.slug ||
                    chapter?.title
                      ?.toLowerCase()
                      .trim()
                      .replace(/[^a-z0-9]+/g, "-")
                      .replace(/^-+|-+$/g, "") ||
                    chapter?.id ||
                    "";
                  const practiceUrl =
                    subjectId && chapterSlug
                      ? `/practice/subject/${encodeURIComponent(subjectId)}/${encodeURIComponent(chapterSlug)}`
                      : "/practice";
                  return (
                    <Link
                      to={practiceUrl}
                      className="w-full mt-1 py-2.5 px-4 rounded-xl bg-white dark:bg-gray-800 text-indigo-950 dark:text-white hover:bg-indigo-50 dark:hover:bg-gray-700 font-black text-xs uppercase tracking-wider shadow-md hover:shadow-xl transition-all duration-200 flex items-center justify-center gap-2 group/btn active:scale-[0.98]"
                    >
                      <Target className="w-4 h-4 text-indigo-600 dark:text-indigo-400 group-hover/btn:rotate-45 transition-transform duration-300" />
                      <span>Practice Now</span>
                      <ChevronRight className="w-3.5 h-3.5 text-indigo-400 group-hover/btn:translate-x-0.5 transition-transform" />
                    </Link>
                  );
                })()}
              </div>
            </div>

            {/* All Chapters List */}
            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-5">
              <div className="flex items-center justify-between gap-3 mb-4">
                <h3 className="font-black text-gray-900 dark:text-white">
                  All Chapters
                </h3>
                <span className="text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-widest">
                  {chapters.length} Total
                </span>
              </div>
              <div className="space-y-2 max-h-[30rem] overflow-y-auto pr-1">
                {visibleChapters.map((item, visibleIndex) => {
                  const index = visibleChapterStart + visibleIndex;
                  const isActive = index === chapterIndex;

                  return (
                    <Link
                      key={item.id || item._id || item.slug || index}
                      to={getChapterPath(subjectId, item, chapters, index)}
                      className={`flex items-start gap-3 rounded-2xl border p-3 transition ${
                        isActive
                          ? "border-indigo-600 bg-indigo-50/50 dark:bg-indigo-900/30"
                          : "border-gray-100 dark:border-gray-700 hover:border-indigo-200 dark:hover:border-indigo-800 hover:bg-gray-50 dark:hover:bg-gray-700"
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center text-xs font-black shrink-0 ${
                          isActive
                            ? "bg-indigo-600 text-white"
                            : "bg-gray-100 dark:bg-gray-700 text-gray-400 dark:text-gray-500"
                        }`}
                      >
                        {item.isCompleted ? (
                          <CheckCircle className="w-4 h-4" />
                        ) : (
                          index + 1
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-bold line-clamp-2 ${isActive ? "text-indigo-900 dark:text-indigo-200" : "text-gray-900 dark:text-white"}`}
                        >
                          {item.title || item.name}
                        </p>
                        <div className="flex items-center gap-3 mt-1.5 text-[10px] font-bold text-gray-400 dark:text-gray-500 uppercase tracking-tight">
                          <span className="flex items-center gap-1">
                            <BookOpen className="w-3 h-3 text-indigo-400" />
                            {item.topicCount || item.topics?.length || 0}
                          </span>
                          <span className="flex items-center gap-1">
                            <ChevronRight className="w-3 h-3 text-gray-300 dark:text-gray-500" />
                            {(item.videoCount || 0) +
                              (item.pdfCount || 0) +
                              (item.testCount || 0) >
                            0
                              ? "Resources"
                              : "Overview"}
                          </span>
                        </div>
                      </div>
                    </Link>
                  );
                })}

                {!showAllChapters && hasHiddenChapters && (
                  <button
                    type="button"
                    onClick={() => setShowAllChapters(true)}
                    className="w-full mt-2 rounded-xl border border-dashed border-gray-200 dark:border-gray-700 py-3 text-xs font-bold text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700 transition-all uppercase tracking-wider"
                  >
                    View All {chapters.length} Chapters
                  </button>
                )}
              </div>
            </div>

            {/* Your Performance Section */}
            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm p-6 overflow-hidden relative group">
              <div className="absolute top-0 right-0 w-24 h-24 bg-indigo-50 dark:bg-indigo-900/30 rounded-full -mr-12 -mt-12 group-hover:scale-125 transition-transform duration-700 opacity-50" />
              <h3 className="font-black text-gray-900 dark:text-white text-sm uppercase tracking-wider mb-5 flex items-center gap-2">
                <BarChartBig className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                Your Metrics
              </h3>

              <div className="space-y-4 relative z-10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                      <Clock className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-bold text-gray-600 dark:text-gray-300">
                      Time Spent
                    </span>
                  </div>
                  <span className="text-sm font-black text-gray-900 dark:text-white">
                    {analytics?.stats?.studyHours || 0}h{" "}
                    {analytics?.stats?.studyMinutes || 0}m
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-purple-50 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400 flex items-center justify-center">
                      <CheckCircle className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-bold text-gray-600 dark:text-gray-300">
                      Completed
                    </span>
                  </div>
                  <span className="text-sm font-black text-gray-900 dark:text-white">
                    {completedCount}/{chapters.length}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                      <BarChartBig className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-bold text-gray-600 dark:text-gray-300">
                      Accuracy
                    </span>
                  </div>
                  <span className="text-sm font-black text-emerald-600 dark:text-emerald-400">
                    {analytics?.performance?.avgAccuracy || 0}%
                  </span>
                </div>
              </div>
            </div>

            {/* Instructor Quick View */}
            <div className="p-6 rounded-3xl bg-slate-900 text-white relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-600/20 blur-3xl rounded-full -mr-16 -mt-16" />
              <div className="relative z-10 flex items-center gap-4">
                <div className="w-14 h-14 rounded-2xl bg-white/10 p-0.5 border border-white/20 backdrop-blur-sm overflow-hidden shrink-0">
                  <img
                    loading="lazy"
                    decoding="async"
                    width={56}
                    height={56}
                    src={`https://ui-avatars.com/api/?name=${subject.instructor_name || "Instructor"}&background=4f46e5&color=fff`}
                    alt="Instructor"
                    className="w-full h-full rounded-xl object-cover"
                    onError={handleAvatarError}
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-black text-indigo-400 uppercase tracking-widest mb-0.5">
                    Course Expert
                  </p>
                  <p className="text-sm font-black truncate">
                    {subject.instructor_name || "Senior Academic Head"}
                  </p>
                </div>
              </div>
              <Link
                to="/contact"
                className="w-full mt-5 py-3 rounded-xl bg-white/5 border border-white/10 text-[10px] font-black uppercase tracking-widest hover:bg-white/10 transition-all flex items-center justify-center"
              >
                Contact Instructor
              </Link>
            </div>
          </aside>
        </div>
      </div>

      <PDFViewer
        isOpen={pdfViewer.isOpen}
        onClose={() => setPdfViewer({ isOpen: false, data: null })}
        pdfData={pdfViewer.data}
      />

      {proLockModal.isOpen && (
        <DialogSurface
          labelledBy="chapter-pro-lock-title"
          onDismiss={() =>
            setProLockModal({ isOpen: false, title: "", kind: "video" })
          }
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="w-11 h-11 rounded-xl bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5" aria-hidden="true" />
              </div>
              <button
                type="button"
                onClick={() =>
                  setProLockModal({ isOpen: false, title: "", kind: "video" })
                }
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
                aria-label="Close upgrade prompt"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <h3
              id="chapter-pro-lock-title"
              className="text-lg font-bold text-gray-900 dark:text-white"
            >
              Unlock with Trstprep Pass Pro
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-300 mt-1.5">
              <span className="font-semibold text-gray-800 dark:text-gray-100">
                {proLockModal.title}
              </span>{" "}
              is included with Pro. Upgrade to unlock all{" "}
              {proLockModal.kind === "pdf"
                ? "PDF notes and downloads"
                : "video lectures"}{" "}
              for this chapter.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() =>
                  setProLockModal({ isOpen: false, title: "", kind: "video" })
                }
                className="px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-600 text-sm font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              >
                Maybe Later
              </button>
              <Link
                to="/pass"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-bold transition-colors"
              >
                <Crown className="w-4 h-4" aria-hidden="true" />
                Upgrade to Pro
              </Link>
            </div>
          </div>
        </DialogSurface>
      )}

      {showResumeBar && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 animate-slide-in-up">
          <div className="bg-gray-900 text-white rounded-2xl px-5 py-3 shadow-2xl flex items-center gap-4 border border-gray-700">
            <p className="text-sm font-bold">
              Continue reading from where you left off?
            </p>
            <button
              type="button"
              onClick={handleResume}
              className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 rounded-xl text-xs font-black uppercase tracking-widest transition-all"
            >
              Resume
            </button>
            <button
              type="button"
              onClick={() => {
                setShowResumeBar(false);
                setDismissed(true);
              }}
              className="text-gray-400 dark:text-gray-500 hover:text-white transition-colors text-xs font-bold"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <style>{`
        @media print {
          .print\\:hidden { display: none !important; }
        }
      `}</style>
    </div>
  );
}
