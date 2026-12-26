import { getStudyViewerScope } from "../../shared/lib/accountStorage";
import { useState, useEffect } from "react";
import { logger } from "@trstprep/shared-config";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  getStudyMaterials,
  getUserAnalytics,
} from "../../shared/lib/dataService";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import { AnimatedHero } from "../../shared/components";
import {
  BarChart2,
  BookOpen,
  Play,
  FileText,
  ChevronRight,
  ChevronDown,
  RefreshCw,
  BookX,
  FolderOpen,
  Target,
  Video,
  History,
  TrendingUp,
  Star,
  Clock,
  Lock,
  Crown,
} from "lucide-react";
import ComingSoon from "../../shared/components/common/ComingSoon";
import SearchBox from "../../shared/components/common/SearchBox";
import {
  getStudyProgressMap,
  formatTimeAgo,
  getStudyResourceCount,
} from "./studyMaterialUtils";

// Display order and metadata for "Browse by Category" groups
const GROUP_ORDER = [
  "General Knowledge",
  "General Science",
  "Specialized Papers",
];

const GROUP_META = {
  "General Knowledge": {
    icon: "🏛️",
    gradient: "from-amber-500 to-orange-600",
  },
  "General Science": {
    icon: "🔬",
    gradient: "from-emerald-500 to-teal-600",
  },
  "Specialized Papers": {
    icon: "📊",
    gradient: "from-purple-500 to-indigo-600",
  },
};

function StudyMaterial() {
  const { user } = useAuth();
  const viewerScope = getStudyViewerScope(user);
  return <StudyMaterialContent key={viewerScope} viewerScope={viewerScope} />;
}

function StudyMaterialContent({ viewerScope }) {
  const { user } = useAuth();
  const userId = user?.id ?? user?._id;
  const accountId = userId ?? user?.email ?? null;
  const [refreshCount, setRefreshCount] = useState(0);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [_lastUpdated, setLastUpdated] = useState(null);
  const [expandedGroups, setExpandedGroups] = useState({
    "General Knowledge": true,
    "General Science": true,
    "Specialized Papers": true,
  });
  const [searchTerm, setSearchTerm] = useState("");
  const [studyHistory, setStudyHistory] = useState([]);
  const [resourceHighlights, setResourceHighlights] = useState([]);

  // Fetch study materials and user analytics
  useEffect(() => {
    const controller = new AbortController();
    const fetchData = async () => {
      try {
        setError(null);
        setLoading(true);

        // Analytics may be slow or unavailable, but is not required to show the catalog.
        setStudyHistory([]);
        const analyticsPromise = userId
          ? getUserAnalytics({ userId }).catch(() => null)
          : Promise.resolve(null);
        const materials = await getStudyMaterials({
          forceRefresh: refreshCount > 0,
          viewerScope,
        });
        if (controller.signal.aborted) return;
        if (!Array.isArray(materials))
          throw new Error("Unexpected study catalog response");

        const progressMap = getStudyProgressMap(accountId);

        // Enrich materials with real reading progress if available
        const enrichedMaterials = materials.map((m) => {
          const key = m.slug || m._id || m.id;
          const prog =
            progressMap[key] ||
            progressMap[String(m._id)] ||
            progressMap[String(m.id)];
          if (prog && (prog.totalChapters || prog.completedChapters?.length)) {
            const total =
              prog.totalChapters || m.chapters?.length || m.chapterCount || 1;
            const completedCount = Array.isArray(prog.completedChapters)
              ? prog.completedChapters.length
              : 0;
            return {
              ...m,
              userProgress: Math.min(
                100,
                Math.round((completedCount / Math.max(1, total)) * 100),
              ),
            };
          }
          return m;
        });

        setSubjects(enrichedMaterials);
        setLastUpdated(new Date());

        // Auto-expand all groups
        const groups = {};
        enrichedMaterials.forEach((m) => {
          if (m.subjectGroup) groups[m.subjectGroup] = true;
        });
        setExpandedGroups(groups);

        // Build accurate study history:
        // Prioritize actual chapter study progress, then practice test analytics
        const historyList = [];
        const seenSubjectKeys = new Set();

        // 1. Process subjects with actual chapter reading progress recorded
        const trackedKeys = Object.keys(progressMap).sort(
          (a, b) =>
            (progressMap[b]?.updatedAt || 0) - (progressMap[a]?.updatedAt || 0),
        );

        for (const key of trackedKeys) {
          const record = progressMap[key];
          if (!record) continue;

          const mat = enrichedMaterials.find(
            (m) =>
              String(m.slug) === String(key) ||
              String(m._id) === String(key) ||
              String(m.id) === String(key) ||
              (m.title &&
                record.subjectTitle &&
                m.title.toLowerCase() === record.subjectTitle.toLowerCase()),
          );

          if (mat) {
            const matKey = String(mat.slug || mat._id || mat.id);
            if (!seenSubjectKeys.has(matKey)) {
              seenSubjectKeys.add(matKey);
              const totalChaps =
                mat.chapters?.length ||
                mat.chapterCount ||
                record.totalChapters ||
                1;
              const completedCount = Array.isArray(record.completedChapters)
                ? record.completedChapters.length
                : 0;
              const pct = Math.min(
                100,
                Math.round((completedCount / Math.max(1, totalChaps)) * 100),
              );

              historyList.push({
                ...mat,
                isRealStudy: true,
                lastAccessed: record.updatedAt
                  ? formatTimeAgo(record.updatedAt)
                  : "Recently",
                progress: pct,
                progressLabel: "Chapters",
                progressDetail: `${completedCount}/${totalChaps} Chapters`,
                resumeUrl:
                  record.lastChapterSlug || record.lastChapterId
                    ? `/study/${mat.slug || mat._id}/${record.lastChapterSlug || record.lastChapterId}`
                    : `/study/${mat.slug || mat._id}`,
              });
            }
          }
        }

        setStudyHistory(historyList.slice(0, 6));
        const resourcesFor = (subject) =>
          getStudyResourceCount(subject.videos) +
          getStudyResourceCount(subject.pdf) +
          getStudyResourceCount(subject.tests);
        setResourceHighlights(
          enrichedMaterials
            .filter((subject) => resourcesFor(subject) > 0)
            .sort((a, b) => resourcesFor(b) - resourcesFor(a))
            .slice(0, 4),
        );
        setLoading(false);

        const analytics = await analyticsPromise;
        if (controller.signal.aborted) return;
        // 2. Add subjects with test practice activity (clearly labeled as Practice, NOT Chapters)
        if (analytics?.subjectWise && enrichedMaterials.length > 0) {
          const testInteracted = analytics.subjectWise.filter(
            (s) => s.attempted > 0,
          );
          for (const s of testInteracted) {
            const mat = enrichedMaterials.find(
              (m) =>
                m.title?.toLowerCase() === s.name?.toLowerCase() ||
                m.slug?.toLowerCase() === s.name?.toLowerCase(),
            );

            if (mat) {
              const matKey = String(mat.slug || mat._id || mat.id);
              if (!seenSubjectKeys.has(matKey)) {
                seenSubjectKeys.add(matKey);
                historyList.push({
                  ...mat,
                  isRealStudy: false,
                  lastAccessed: `${s.attempted} Qs Practiced`,
                  progress: Math.min(100, Math.round(s.accuracy || 0)),
                  progressLabel: "Practice Accuracy",
                  progressDetail: `${s.correct}/${s.attempted} Correct`,
                  resumeUrl: `/study/${mat.slug || mat._id}`,
                });
              }
            }
          }
        }

        setStudyHistory(historyList.slice(0, 6));
      } catch (err) {
        if (!controller.signal.aborted && err.name !== "AbortError") {
          logger.error("Failed to fetch study materials:", err);
          setError("Failed to load study materials. Please try again.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    fetchData();
    return () => controller.abort();
  }, [accountId, userId, refreshCount, viewerScope]);

  const handleRefresh = () => setRefreshCount((count) => count + 1);

  const toggleGroup = (groupName) => {
    setExpandedGroups((prev) => ({ ...prev, [groupName]: !prev[groupName] }));
  };

  // Organize and Filter subjects
  const filteredSubjects = subjects.filter(
    (s) =>
      s.title?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.subjectGroup?.toLowerCase().includes(searchTerm.toLowerCase()),
  );

  const standaloneSubjects = filteredSubjects.filter((s) => !s.subjectGroup);
  const groupedSubjects = filteredSubjects.reduce((acc, s) => {
    if (s.subjectGroup) {
      if (!acc[s.subjectGroup]) acc[s.subjectGroup] = [];
      acc[s.subjectGroup].push(s);
    }
    return acc;
  }, {});

  // Loading state
  if (loading && subjects.length === 0) {
    return (
      <div
        className="min-h-screen bg-gray-50 dark:bg-gray-900"
        role="status"
        aria-busy="true"
        aria-label="Loading study materials"
      >
        <span className="sr-only">Loading study materials...</span>
        {/* Breadcrumb */}
        <div className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-2">
            <div
              className="h-3.5 w-12 rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-3 rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-28 rounded skeleton-enhanced"
              aria-hidden="true"
            />
          </div>
        </div>

        {/* Header & Search Filter */}
        <div className="bg-white dark:bg-gray-800/80 border-b border-gray-100 dark:border-gray-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 lg:gap-8">
            <div className="flex-1 max-w-2xl space-y-3">
              <div
                className="h-8 w-64 max-w-full rounded-lg skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-4 w-96 max-w-full rounded skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-11 w-full rounded-xl skeleton-enhanced"
                aria-hidden="true"
              />
            </div>
            <div className="hidden md:grid grid-cols-2 gap-2.5 shrink-0">
              {[1, 2, 3, 4].map((badge) => (
                <div
                  key={`sm-hero-badge-${badge}`}
                  className="h-10 w-36 rounded-xl skeleton-enhanced"
                  aria-hidden="true"
                />
              ))}
            </div>
          </div>
        </div>

        {/* Main Content Grid */}
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-8 space-y-10">
              {/* Continue Where You Left Off */}
              <div className="space-y-4">
                <div
                  className="h-6 w-56 rounded skeleton-enhanced"
                  aria-hidden="true"
                />
                <div className="flex gap-4 overflow-hidden">
                  {[1, 2, 3].map((card) => (
                    <div
                      key={`sm-resume-skel-${card}`}
                      className="flex-shrink-0 w-64 bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 space-y-3"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className="w-12 h-12 rounded-xl skeleton-enhanced shrink-0"
                          aria-hidden="true"
                        />
                        <div className="flex-1 space-y-2">
                          <div
                            className="h-4 w-3/4 rounded skeleton-enhanced"
                            aria-hidden="true"
                          />
                          <div
                            className="h-3 w-1/2 rounded skeleton-enhanced"
                            aria-hidden="true"
                          />
                        </div>
                      </div>
                      <div
                        className="h-1.5 w-full rounded-full skeleton-enhanced"
                        aria-hidden="true"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Browse by Category / Subject Cards */}
              <div className="space-y-6">
                <div
                  className="h-6 w-48 rounded skeleton-enhanced"
                  aria-hidden="true"
                />
                {[1, 2].map((group) => (
                  <div
                    key={`sm-group-skel-${group}`}
                    className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700/80 p-5"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-4">
                        <div
                          className="w-12 h-12 rounded-2xl skeleton-enhanced shrink-0"
                          aria-hidden="true"
                        />
                        <div className="space-y-2">
                          <div
                            className="h-5 w-40 rounded skeleton-enhanced"
                            aria-hidden="true"
                          />
                          <div
                            className="h-3 w-52 rounded skeleton-enhanced"
                            aria-hidden="true"
                          />
                        </div>
                      </div>
                      <div
                        className="w-8 h-8 rounded-full skeleton-enhanced shrink-0"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-5 mt-4 border-t border-gray-100 dark:border-gray-700/60">
                      {[1, 2, 3, 4].map((sub) => (
                        <div
                          key={`sm-sub-skel-${group}-${sub}`}
                          className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-5 flex items-start gap-4"
                        >
                          <div
                            className="w-14 h-14 rounded-xl skeleton-enhanced shrink-0"
                            aria-hidden="true"
                          />
                          <div className="flex-1 min-w-0 space-y-3">
                            <div
                              className="h-5 w-3/4 rounded skeleton-enhanced"
                              aria-hidden="true"
                            />
                            <div className="flex gap-2">
                              <div
                                className="h-5 w-16 rounded skeleton-enhanced"
                                aria-hidden="true"
                              />
                              <div
                                className="h-5 w-20 rounded skeleton-enhanced"
                                aria-hidden="true"
                              />
                            </div>
                            <div className="grid grid-cols-2 min-[360px]:grid-cols-3 gap-2">
                              <div
                                className="h-11 rounded-lg skeleton-enhanced"
                                aria-hidden="true"
                              />
                              <div
                                className="h-11 rounded-lg skeleton-enhanced"
                                aria-hidden="true"
                              />
                              <div
                                className="h-11 rounded-lg skeleton-enhanced"
                                aria-hidden="true"
                              />
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Sidebar */}
            <aside className="lg:col-span-4 space-y-6">
              <div className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700 p-6 space-y-5">
                <div
                  className="h-5 w-36 rounded skeleton-enhanced"
                  aria-hidden="true"
                />
                {[1, 2, 3, 4].map((row) => (
                  <div
                    key={`sm-pop-skel-${row}`}
                    className="flex items-center gap-4"
                  >
                    <div
                      className="w-12 h-12 rounded-xl skeleton-enhanced shrink-0"
                      aria-hidden="true"
                    />
                    <div className="flex-1 space-y-2">
                      <div
                        className="h-4 w-3/4 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                      <div
                        className="h-3 w-1/2 rounded skeleton-enhanced"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </aside>
          </div>
        </div>
      </div>
    );
  }

  // Show empty state if no study materials available yet
  if ((!subjects || subjects.length === 0) && !error && !loading) {
    return (
      <ComingSoon
        title="No Study Materials Yet"
        message="No study subjects have been published here yet. You can still browse the exam catalog."
        submessage="Get notified when new study materials are available."
        backLink="/exams"
        backText="Browse Exams"
        showNotificationButton={true}
        notificationTopic="feature:study-materials"
        icon={BookX}
      />
    );
  }

  // Error state
  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
        <div className="text-center max-w-md">
          <div className="text-red-500 mb-4">
            <svg
              className="w-16 h-16 mx-auto"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>
          <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
            Unable to Load Data
          </h3>
          <p className="text-gray-600 dark:text-gray-300 mb-6">{error}</p>
          <button
            onClick={handleRefresh}
            disabled={loading}
            className="bg-indigo-600 text-white px-6 py-3 rounded-lg hover:bg-indigo-700 transition-colors flex items-center mx-auto disabled:opacity-50"
          >
            <RefreshCw
              className={`w-5 h-5 mr-2 ${loading ? "animate-spin" : ""}`}
            />
            Try Again
          </button>
        </div>
      </div>
    );
  }

  // Render a single subject card
  const SubjectCard = ({ subject, idx }) => {
    const progress = subject.userProgress ?? null; // null = no data yet
    return (
      <Link
        to={`/study/${subject.slug || subject._id}`}
        className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-5 shadow-sm hover:shadow-lg hover:-translate-y-1 hover:border-brand-start/40 transition-all duration-300 group relative overflow-hidden animate-slide-in-up"
        style={{ animationDelay: `${idx * 0.08}s` }}
      >
        <div className="absolute right-0 top-0 w-32 h-32 bg-gradient-to-bl from-indigo-50/60 to-transparent rounded-bl-full -z-10 group-hover:scale-150 transition-transform duration-700"></div>

        <div className="flex items-start gap-4">
          {/* Icon */}
          <div
            className="w-14 h-14 rounded-xl flex items-center justify-center text-2xl flex-shrink-0 group-hover:scale-110 group-hover:rotate-6 transition-transform duration-500 shadow-inner overflow-hidden"
            style={{ backgroundColor: (subject.color || "#667eea") + "20" }}
          >
            {subject.icon ? (
              subject.icon.startsWith("http") ||
              subject.icon.startsWith("/") ||
              subject.icon.startsWith("data:") ? (
                <img
                  loading="lazy"
                  decoding="async"
                  src={subject.icon}
                  alt={subject.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                subject.icon
              )
            ) : (
              "📚"
            )}
          </div>

          {/* Content */}
          <div className="flex-1 min-w-0">
            <div className="flex justify-between items-start gap-2 mb-1">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-lg font-bold text-gray-900 dark:text-white group-hover:text-brand-start transition-colors truncate">
                  {subject.title}
                </h3>
                {(subject.isLocked || subject.isPro || subject.is_pro) && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide flex-shrink-0 ${
                      subject.isLocked
                        ? "bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-700/60"
                        : "bg-indigo-100 text-indigo-700 border border-indigo-200 dark:bg-indigo-900/40 dark:text-indigo-300 dark:border-indigo-700/60"
                    }`}
                  >
                    {subject.isLocked ? (
                      <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                    ) : (
                      <Crown className="w-2.5 h-2.5" aria-hidden="true" />
                    )}
                    PRO
                  </span>
                )}
              </div>
              <div className="w-6 h-6 rounded-full bg-gray-50 dark:bg-gray-900 flex items-center justify-center group-hover:bg-brand-start transition-colors flex-shrink-0">
                <ChevronRight className="w-3 h-3 text-gray-400 dark:text-gray-500 group-hover:text-white transition-colors" />
              </div>
            </div>

            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3 font-medium flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-1 bg-gray-50 dark:bg-gray-900 px-2 py-0.5 rounded text-gray-600 dark:text-gray-300 font-semibold border border-gray-100 dark:border-gray-700">
                <BookOpen className="w-3 h-3 text-gray-400 dark:text-gray-500" />{" "}
                {subject.chapters || 0} Ch
              </span>
              <span className="flex items-center gap-1 bg-gray-50 dark:bg-gray-900 px-2 py-0.5 rounded text-gray-600 dark:text-gray-300 font-semibold border border-gray-100 dark:border-gray-700">
                <FileText className="w-3 h-3 text-gray-400 dark:text-gray-500" />{" "}
                {subject.topics || 0} Topics
              </span>
            </p>

            {/* Progress Bar — only shown when real progress data exists */}
            {progress !== null && (
              <div className="mb-3">
                <div className="flex justify-between text-[10px] font-bold mb-1">
                  <span className="text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                    Progress
                  </span>
                  <span className="text-brand-start">{progress}%</span>
                </div>
                <div className="w-full bg-gray-100 dark:bg-gray-700 rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-gradient-to-r from-brand-start to-brand-end h-full rounded-full transition-all duration-1000"
                    style={{ width: `${progress}%` }}
                  ></div>
                </div>
              </div>
            )}

            {/* Stats */}
            <div className="grid grid-cols-2 min-[360px]:grid-cols-3 gap-2">
              <div className="flex flex-col items-center p-2 bg-blue-50/40 dark:bg-blue-900/20 rounded-lg border border-blue-50">
                <div className="flex items-center gap-1 text-blue-600 dark:text-blue-400 mb-0.5">
                  <Play className="w-3 h-3" />
                  <span className="font-bold text-xs">
                    {subject.videos || 0}
                  </span>
                </div>
                <p className="text-[8px] text-gray-500 dark:text-gray-400 font-bold uppercase">
                  Videos
                </p>
              </div>
              <div className="flex flex-col items-center p-2 bg-green-50/40 dark:bg-green-900/20 rounded-lg border border-green-50">
                <div className="flex items-center gap-1 text-green-600 dark:text-green-400 mb-0.5">
                  <FileText className="w-3 h-3" />
                  <span className="font-bold text-xs">{subject.pdf || 0}</span>
                </div>
                <p className="text-[8px] text-gray-500 dark:text-gray-400 font-bold uppercase">
                  PDFs
                </p>
              </div>
              <div className="flex flex-col items-center p-2 bg-purple-50/40 dark:bg-purple-900/20 rounded-lg border border-purple-50">
                <div className="flex items-center gap-1 text-purple-600 dark:text-purple-400 mb-0.5">
                  <BarChart2 className="w-3 h-3" />
                  <span className="font-bold text-xs">
                    {subject.tests || 0}
                  </span>
                </div>
                <p className="text-[8px] text-gray-500 dark:text-gray-400 font-bold uppercase">
                  Tests
                </p>
              </div>
            </div>
          </div>
        </div>
      </Link>
    );
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 page-transition fade-in">
      <Helmet>
        <title>Study Materials | Trstprep</title>
        <meta
          name="description"
          content="Access comprehensive study materials, notes, and resources for exam preparation on Trstprep."
        />
        <meta property="og:title" content="Study Materials | Trstprep" />
        <meta
          property="og:description"
          content="Access comprehensive study materials, notes, and resources for exam preparation."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>
      {/* Breadcrumb */}
      <div className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Breadcrumb
            items={[{ label: "Home", path: "/" }, { label: "Study Materials" }]}
          />
        </div>
      </div>

      {/* Header with Animated Background */}
      <AnimatedHero
        pageType="studyMaterial"
        compact
        className="py-3 sm:py-4 md:py-5"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 lg:gap-8">
          <div className="flex-1 max-w-2xl">
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold text-white mb-1.5 animate-slide-up leading-tight tracking-tight">
              Master Your Subjects 📖
            </h1>
            <p
              className="text-white/90 text-xs sm:text-sm md:text-base mb-3.5 animate-slide-up font-medium leading-snug"
              style={{ animationDelay: "0.1s" }}
            >
              Access {subjects.length}+ subjects with expert video lectures,
              topic-wise PDFs, and chapter-wise practice tests.
            </p>

            <SearchBox
              placeholder="Search topics (e.g. Algebra, History, GS)..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onClear={() => setSearchTerm("")}
              iconColorClass="group-focus-within:text-emerald-500"
              compact
            />
          </div>

          <div className="hidden md:grid grid-cols-2 gap-2 lg:gap-2.5 lg:w-auto shrink-0 animate-slide-in-right">
            {[
              { icon: Video, label: "Video Lectures", color: "bg-emerald-500" },
              { icon: FileText, label: "Topic PDFs", color: "bg-teal-500" },
              {
                icon: BookOpen,
                label: "Subject Groups",
                color: "bg-green-500",
              },
              { icon: Target, label: "Chapter Tests", color: "bg-emerald-600" },
            ].map((feature, i) => (
              <div
                key={i}
                className="bg-white/15 hover:bg-white/20 backdrop-blur-md border border-white/20 px-3 py-2 rounded-xl flex items-center gap-2.5 transition-all shadow-xs"
              >
                <div
                  className={`${feature.color} p-1.5 rounded-lg shadow-sm flex items-center justify-center shrink-0`}
                >
                  <feature.icon className="w-3.5 h-3.5 text-white" />
                </div>
                <span className="text-white font-bold text-xs sm:text-sm whitespace-nowrap">
                  {feature.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </AnimatedHero>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Main Content (Left) */}
          <div className="lg:col-span-8 space-y-10">
            {/* Continue Where You Left Off */}
            <section className="animate-slide-in-up">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                  <History className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                  Continue Where You Left Off
                </h2>
                {studyHistory.length > 0 && (
                  <span className="text-sm font-bold text-gray-400 dark:text-gray-500 flex items-center gap-1">
                    View All History <ChevronRight className="w-4 h-4" />
                  </span>
                )}
              </div>

              <div className="flex gap-4 overflow-x-auto pb-4 -mx-1 px-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
                {studyHistory.length > 0 ? (
                  studyHistory.map((item, idx) => (
                    <Link
                      key={item._id || idx}
                      to={item.resumeUrl || `/study/${item.slug || item._id}`}
                      className="flex-shrink-0 w-64 bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 shadow-sm hover:shadow-md hover:border-brand-start/40 transition-all group"
                    >
                      <div className="flex items-center gap-3 mb-3">
                        <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center text-xl shrink-0">
                          {item.icon || "📚"}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="font-bold text-gray-900 dark:text-white truncate group-hover:text-brand-start transition-colors">
                            {item.title}
                          </h3>
                          <p className="text-[10px] text-gray-500 dark:text-gray-400 font-medium truncate">
                            Last: {item.lastAccessed}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex justify-between items-center text-[10px] font-bold">
                          <span className="text-gray-400 dark:text-gray-500">
                            {item.progressLabel || "Chapters"}
                          </span>
                          <span className="text-indigo-600 dark:text-indigo-400">
                            {item.progress}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-indigo-500 to-purple-500 rounded-full transition-all duration-500"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                        {item.progressDetail && (
                          <div className="text-[9px] text-gray-400 dark:text-gray-500 font-medium text-right">
                            {item.progressDetail}
                          </div>
                        )}
                      </div>
                    </Link>
                  ))
                ) : (
                  <div className="w-full bg-white dark:bg-gray-800 rounded-2xl border-2 border-dashed border-gray-100 dark:border-gray-700 p-8 flex flex-col md:flex-row items-center gap-6 group">
                    <div className="w-16 h-16 rounded-2xl bg-indigo-50 dark:bg-indigo-900/30 flex items-center justify-center text-xl sm:text-2xl lg:text-3xl animate-bounce">
                      🚀
                    </div>
                    <div className="text-center md:text-left">
                      <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-1">
                        Your Journey Starts Here!
                      </h3>
                      <p className="text-sm text-gray-500 dark:text-gray-400 max-w-md">
                        Explore the subjects below and start your first lesson.
                        Once you begin, your recent progress will appear here
                        for quick access.
                      </p>
                    </div>
                    <div className="md:ml-auto">
                      <Link
                        to="/study"
                        className="px-5 py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-bold shadow-lg shadow-indigo-200 dark:shadow-none hover:translate-y-[-2px] transition-all inline-block"
                      >
                        Start Learning →
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Standalone Subject Cards */}
            {standaloneSubjects.length > 0 && (
              <section>
                <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-6 flex items-center gap-2">
                  <Star className="w-5 h-5 text-amber-500" />
                  Featured Subjects
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {standaloneSubjects.map((subject, idx) => (
                    <SubjectCard
                      key={subject.id || subject._id || subject.slug || idx}
                      subject={subject}
                      idx={idx}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Grouped Subject Containers */}
            <section className="space-y-6">
              <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2 flex items-center gap-2">
                <FolderOpen className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                Browse by Category
              </h2>
              {Object.entries(groupedSubjects)
                .sort(([a], [b]) => {
                  const ia = GROUP_ORDER.indexOf(a);
                  const ib = GROUP_ORDER.indexOf(b);
                  if (ia === -1 && ib === -1) return a.localeCompare(b);
                  if (ia === -1) return 1;
                  if (ib === -1) return -1;
                  return ia - ib;
                })
                .map(([groupName, groupSubs]) => {
                  const isExpanded = expandedGroups[groupName] !== false;
                  const meta = GROUP_META[groupName] || {
                    icon: "📚",
                    gradient: "from-indigo-500 to-purple-600",
                  };
                  const totalChapters = groupSubs.reduce(
                    (s, sub) => s + (sub.chapters || 0),
                    0,
                  );
                  const totalVideos = groupSubs.reduce(
                    (s, sub) => s + (sub.videos || 0),
                    0,
                  );

                  return (
                    <div
                      key={groupName}
                      className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700/80 p-5 shadow-sm hover:shadow-md transition-all"
                    >
                      {/* Category Container Header */}
                      <div
                        onClick={() => toggleGroup(groupName)}
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        aria-label={`${isExpanded ? "Collapse" : "Expand"} ${groupName}`}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            toggleGroup(groupName);
                          }
                        }}
                        className="flex items-center justify-between cursor-pointer select-none group outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-inset rounded-xl"
                      >
                        <div className="flex items-center gap-3.5 sm:gap-4">
                          <div
                            className={`w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br ${meta.gradient} flex items-center justify-center text-xl shadow-md text-white flex-shrink-0 group-hover:scale-105 transition-transform`}
                          >
                            {meta.icon}
                          </div>
                          <div>
                            <h3 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white group-hover:text-brand-start transition-colors">
                              {groupName}
                            </h3>
                            <p className="text-gray-500 dark:text-gray-400 text-xs font-medium mt-0.5">
                              {groupSubs.length} subjects • {totalChapters}{" "}
                              chapters • {totalVideos} videos
                            </p>
                          </div>
                        </div>
                        <div
                          className={`w-8 h-8 rounded-full bg-gray-50 dark:bg-gray-700/50 flex items-center justify-center transition-transform duration-300 ${
                            isExpanded ? "rotate-180" : ""
                          }`}
                        >
                          <ChevronDown className="w-4 h-4 text-gray-400 dark:text-gray-400" />
                        </div>
                      </div>

                      {/* Subject Cards inside Container */}
                      {isExpanded && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-5 mt-4 border-t border-gray-100 dark:border-gray-700/60 animate-slide-in-up">
                          {groupSubs.map((subject, idx) => (
                            <SubjectCard
                              key={
                                subject.id || subject._id || subject.slug || idx
                              }
                              subject={subject}
                              idx={idx}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
            </section>
          </div>

          {/* Sidebar (Right) */}
          <aside className="lg:col-span-4 relative">
            <div className="space-y-8 z-10">
              {/* Browse subjects with published resources */}
              <section className="bg-white dark:bg-gray-800 rounded-3xl border border-gray-100 dark:border-gray-700 p-6 shadow-sm">
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <TrendingUp className="w-5 h-5 text-emerald-500" />
                    Subjects with Resources
                  </h2>
                </div>

                <div className="space-y-5">
                  {resourceHighlights.length > 0 ? (
                    resourceHighlights.map((item, idx) => (
                      <Link
                        key={item._id || idx}
                        to={`/study/${item.slug || item._id}`}
                        className="flex items-center gap-4 group cursor-pointer"
                      >
                        <div className="relative">
                          <div className="w-12 h-12 rounded-xl bg-gray-50 dark:bg-gray-900 flex items-center justify-center text-xl group-hover:scale-110 transition-transform">
                            {item.icon || "📚"}
                          </div>
                          <div className="absolute -top-1 -right-1 w-5 h-5 bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 rounded-full flex items-center justify-center text-[10px] font-bold text-indigo-600 dark:text-indigo-400 shadow-sm">
                            {idx + 1}
                          </div>
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h3 className="font-bold text-gray-800 dark:text-gray-200 text-sm truncate group-hover:text-brand-start transition-colors">
                              {item.title}
                            </h3>
                            {(item.isLocked || item.isPro || item.is_pro) && (
                              <span
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wide flex-shrink-0 ${
                                  item.isLocked
                                    ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                                    : "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300"
                                }`}
                              >
                                {item.isLocked ? (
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
                                PRO
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 mt-1">
                            <span className="text-[10px] text-gray-500 dark:text-gray-400 flex items-center gap-1">
                              <Video className="w-3 h-3" />{" "}
                              {getStudyResourceCount(item.videos)}
                            </span>
                            <span className="text-[10px] text-gray-500 dark:text-gray-400 flex items-center gap-1">
                              <TrendingUp className="w-3 h-3 text-emerald-500" />{" "}
                              {getStudyResourceCount(item.pdf)} PDFs
                            </span>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-gray-300 dark:text-gray-500 group-hover:text-brand-start transition-colors" />
                      </Link>
                    ))
                  ) : (
                    <div className="py-2 text-center">
                      <p className="text-xs text-gray-500 dark:text-gray-400 italic">
                        No videos, notes, or tests have been published here yet.
                      </p>
                    </div>
                  )}
                </div>

                <div className="mt-8 p-4 bg-indigo-50 dark:bg-indigo-900/30 rounded-2xl border border-indigo-100 dark:border-indigo-800/60">
                  <div className="flex items-center gap-2 mb-2">
                    <Clock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                      Study Goal
                    </span>
                  </div>
                  <p className="text-[10px] text-indigo-700 dark:text-indigo-300 leading-relaxed">
                    Set a daily study goal that fits your schedule.
                  </p>
                  <Link
                    to="/settings"
                    className="mt-3 block w-full py-2 bg-indigo-600 text-white text-center text-[10px] font-bold rounded-lg hover:bg-indigo-700 transition-colors"
                  >
                    Set My Goal in Settings
                  </Link>
                </div>
              </section>

              {/* Support / Help Card */}
              <div className="bg-gradient-to-br from-brand-start to-brand-end rounded-3xl p-6 text-white text-center relative overflow-hidden">
                <div className="absolute top-0 right-0 w-24 h-24 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/2" />
                <div className="relative z-10 text-center">
                  <div className="w-12 h-12 bg-white/20 rounded-2xl flex items-center justify-center mx-auto mb-4">
                    <Target className="w-6 h-6 text-white" />
                  </div>
                  <h3 className="font-bold mb-2">Need Guidance?</h3>
                  <p className="text-xs text-purple-100 mb-4 px-2">
                    Talk to our mentors for a personalized study plan.
                  </p>
                  <Link
                    to="/community"
                    className="block w-full py-3 bg-white dark:bg-gray-800 text-brand-start text-center font-bold rounded-xl text-sm hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors shadow-lg"
                  >
                    Ask the Community
                  </Link>
                </div>
              </div>
            </div>
          </aside>
        </div>

        {/* Quick Tips */}
        <div className="mt-12 bg-white dark:bg-gray-800 rounded-3xl p-8 border border-gray-100 dark:border-gray-700 shadow-sm">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-10 h-10 bg-amber-100 dark:bg-amber-900/30 rounded-xl flex items-center justify-center text-amber-600 dark:text-amber-400">
              <Star className="w-6 h-6" />
            </div>
            <h3 className="text-xl font-bold text-gray-900 dark:text-white">
              Expert Study Tips
            </h3>
          </div>
          <div className="grid grid-cols-1 min-[480px]:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-6">
            {[
              {
                title: "Weak Subjects First",
                desc: "Starting with your weakest subjects helps maximize improvement when energy is high.",
              },
              {
                title: "Visual Learning",
                desc: "Watch videos first, then read PDFs for deeper conceptual understanding.",
              },
              {
                title: "Test Frequency",
                desc: "Take chapter tests immediately after completing a topic to reinforce memory.",
              },
              {
                title: "Daily Review",
                desc: "Spend 15 mins every night reviewing mistakes to convert weak areas into strengths.",
              },
            ].map((tip, i) => (
              <div key={i} className="space-y-2">
                <div className="text-brand-start font-black text-2xl opacity-20">
                  0{i + 1}
                </div>
                <h4 className="font-bold text-gray-800 dark:text-gray-200">
                  {tip.title}
                </h4>
                <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed">
                  {tip.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export default StudyMaterial;
