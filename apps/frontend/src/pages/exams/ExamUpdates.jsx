import {
  fetchExamSeasons,
  selectExamSeasons,
} from "../../shared/utils/examSeasons.js";
import { useState, useEffect, useMemo } from "react";
import { logger } from "@trstprep/shared-config";
import { useParams, Link } from "react-router-dom";
import { getExamCategories } from "../../shared/lib/dataService";
import api from "../../shared/lib/api";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import { toast } from "react-hot-toast";
import {
  Bell,
  Calendar,
  Clock,
  ChevronRight,
  Filter,
  Megaphone,
  FileText,
  AlertCircle,
  CheckCircle2,
  TrendingUp,
  Share2,
  ArrowRight,
} from "lucide-react";

function ExamUpdates() {
  const { examId } = useParams();
  const [exam, setExam] = useState(null);
  const [updates, setUpdates] = useState([]);
  const [latestSeasonYear, setLatestSeasonYear] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState("all");
  const [subscribed, setSubscribed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const fetchData = async () => {
      try {
        setLoading(true);

        // Fetch categories, exam metadata, and real-time updates concurrently
        const [categoriesRes, updatesRes, singleExamRes, seasonsRes] =
          await Promise.allSettled([
            getExamCategories(),
            api.get(`/api/exam-info/${examId}/updates`, {
              signal: controller.signal,
            }),
            api.get(`/api/exams/${examId}`, {
              signal: controller.signal,
            }),
            fetchExamSeasons({ signal: controller.signal }),
          ]);

        if (controller.signal.aborted) return;

        const categories =
          categoriesRes.status === "fulfilled" &&
          Array.isArray(categoriesRes.value)
            ? categoriesRes.value
            : [];

        // Find the exam in categories or fall back to single exam result
        let currentExam = null;
        for (const category of categories) {
          const found = category.exams?.find(
            (e) => e.id === examId || e.examId === examId || e.slug === examId,
          );
          if (found) {
            currentExam = {
              ...found,
              category: category.label || category.title,
            };
            break;
          }
        }

        if (!currentExam && singleExamRes.status === "fulfilled") {
          const e = singleExamRes.value.data?.data;
          if (e) {
            currentExam = {
              ...e,
              title: e.title || e.name || examId,
              category: e.category || "General",
            };
          }
        }

        if (!currentExam) {
          currentExam = {
            id: examId,
            title: examId.replace(/[-_]+/g, " ").toUpperCase(),
            category: "Exam",
          };
        }
        setExam(currentExam);
        const seasons = selectExamSeasons(
          seasonsRes.status === "fulfilled" ? seasonsRes.value : [],
          examId,
          currentExam.id,
          currentExam.examId,
          currentExam.slug,
        );
        setLatestSeasonYear(seasons[0]?.year ?? null);

        if (
          updatesRes.status === "fulfilled" &&
          updatesRes.value?.data?.success &&
          Array.isArray(updatesRes.value.data.data)
        ) {
          setUpdates(updatesRes.value.data.data);
        } else {
          setUpdates([]);
        }
      } catch (error) {
        if (error.name !== "AbortError")
          logger.error("Error fetching exam updates:", error);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    if (examId) {
      fetchData();
    }
    return () => controller.abort();
  }, [examId]);

  const getUpdateIcon = (type) => {
    switch (type) {
      case "notification":
        return <Megaphone className="w-5 h-5 text-blue-600" />;
      case "exam_date":
        return <Calendar className="w-5 h-5 text-green-600" />;
      case "vacancy":
        return <TrendingUp className="w-5 h-5 text-purple-600" />;
      case "syllabus":
        return <FileText className="w-5 h-5 text-orange-600" />;
      case "result":
        return <CheckCircle2 className="w-5 h-5 text-green-600" />;
      case "cutoff":
        return <AlertCircle className="w-5 h-5 text-amber-600" />;
      default:
        return <Bell className="w-5 h-5 text-gray-600 dark:text-gray-300" />;
    }
  };

  const getUpdateColor = (type) => {
    switch (type) {
      case "notification":
        return "bg-blue-50 dark:bg-blue-900/20 border-blue-200 dark:border-blue-800";
      case "exam_date":
        return "bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800";
      case "vacancy":
        return "bg-purple-50 dark:bg-purple-900/20 border-purple-200 dark:border-purple-800";
      case "syllabus":
        return "bg-orange-50 dark:bg-orange-900/20 border-orange-200 dark:border-orange-800";
      case "result":
        return "bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-800";
      case "cutoff":
        return "bg-amber-50 dark:bg-amber-900/20 border-amber-200 dark:border-amber-800";
      default:
        return "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700";
    }
  };

  const getPriorityBadge = (priority) => {
    switch (priority) {
      case "high":
        return (
          <span className="px-2 py-1 bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300 text-xs font-medium rounded-full">
            High Priority
          </span>
        );
      case "medium":
        return (
          <span className="px-2 py-1 bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 text-xs font-medium rounded-full">
            Medium
          </span>
        );
      default:
        return (
          <span className="px-2 py-1 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 text-xs font-medium rounded-full">
            General
          </span>
        );
    }
  };

  const filteredUpdates =
    filter === "all"
      ? updates
      : updates.filter(
          (u) =>
            u.type === filter || (filter === "high" && u.priority === "high"),
        );

  const formatDate = (dateString) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffTime = Math.abs(now - date);
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays === 1) return "Today";
    if (diffDays === 2) return "Yesterday";
    if (diffDays <= 7) return `${diffDays} days ago`;

    return date.toLocaleDateString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  };

  const handleSubscribe = () => {
    setSubscribed((prev) => {
      const next = !prev;
      if (next) {
        toast.success(
          `Subscribed to live notifications for ${exam?.title || "this exam"}!`,
        );
      } else {
        toast.success("Unsubscribed from alerts.");
      }
      return next;
    });
  };

  const importantDates = useMemo(() => {
    if (Array.isArray(exam?.importantDates) && exam.importantDates.length > 0) {
      return exam.importantDates.map((d) => ({
        label: d.label || d.title,
        date: d.date || d.value,
        isLive: true,
      }));
    }
    const dateUpdates = updates.filter(
      (u) =>
        u.type === "exam_date" ||
        u.type === "notification" ||
        Boolean(u.date || u.examDate),
    );
    if (dateUpdates.length > 0) {
      return dateUpdates.slice(0, 4).map((u) => ({
        label: u.title,
        date: formatDate(u.date || u.examDate),
        isLive: true,
      }));
    }
    const currentYear = new Date().getFullYear();
    return [
      {
        label: "Notification Release",
        date: `Expected: March ${currentYear}`,
        isLive: false,
      },
      {
        label: "Application Window",
        date: `Expected: April ${currentYear}`,
        isLive: false,
      },
      {
        label: "Exam Date",
        date: `Expected: June–July ${currentYear}`,
        isLive: false,
      },
    ];
  }, [exam, updates]);

  if (loading) {
    return (
      <div
        className="min-h-screen bg-gray-50 dark:bg-gray-900"
        role="status"
        aria-busy="true"
        aria-label="Loading exam updates"
      >
        <span className="sr-only">Loading updates...</span>

        {/* Header Skeleton */}
        <div
          aria-hidden="true"
          className="bg-gradient-to-br from-indigo-700 via-purple-700 to-indigo-900 py-8 md:py-10"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
            <div className="hidden sm:block h-4 w-56 rounded skeleton-enhanced opacity-35" />
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6">
              <div className="space-y-3 flex-1">
                <div className="h-7 w-28 rounded-full skeleton-enhanced opacity-35" />
                <div className="h-10 sm:h-12 w-72 max-w-full rounded-xl skeleton-enhanced opacity-40" />
                <div className="h-5 w-full max-w-2xl rounded-lg skeleton-enhanced opacity-25" />
              </div>
              <div className="h-12 w-28 rounded-xl skeleton-enhanced opacity-35" />
            </div>
          </div>
        </div>

        {/* Filter Bar + Timeline & Sidebar Skeleton */}
        <div
          aria-hidden="true"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4"
        >
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 sm:gap-8">
            <div className="lg:col-span-3">
              {/* Filter Bar */}
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-4 mb-6 flex items-center gap-3 overflow-hidden">
                {[1, 2, 3, 4, 5].map((tab) => (
                  <div
                    key={tab}
                    className="h-9 w-28 shrink-0 rounded-lg skeleton-enhanced"
                  />
                ))}
              </div>

              {/* Update Cards */}
              <div className="space-y-5">
                {[1, 2, 3].map((card) => (
                  <div
                    key={card}
                    className="bg-white dark:bg-gray-800 rounded-2xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 md:p-8 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="flex items-start gap-4 flex-1">
                        <div className="w-12 h-12 rounded-2xl skeleton-enhanced shrink-0" />
                        <div className="flex-1 space-y-2">
                          <div className="h-6 w-3/4 max-w-md rounded skeleton-enhanced" />
                          <div className="flex gap-3">
                            <div className="h-5 w-24 rounded-lg skeleton-enhanced" />
                            <div className="h-5 w-28 rounded-lg skeleton-enhanced" />
                          </div>
                        </div>
                      </div>
                      <div className="h-6 w-24 rounded-full skeleton-enhanced shrink-0" />
                    </div>
                    <div className="space-y-2 sm:pl-8">
                      <div className="h-4 w-full rounded skeleton-enhanced" />
                      <div className="h-4 w-5/6 rounded skeleton-enhanced" />
                    </div>
                    <div className="sm:pl-8">
                      <div className="h-10 w-44 rounded-xl skeleton-enhanced" />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Sidebar Skeleton */}
            <div className="space-y-6">
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 space-y-3">
                <div className="h-5 w-28 rounded skeleton-enhanced" />
                {[1, 2, 3].map((item) => (
                  <div
                    key={item}
                    className="h-10 w-full rounded-lg skeleton-enhanced"
                  />
                ))}
              </div>
              <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-6 space-y-3">
                <div className="h-5 w-32 rounded skeleton-enhanced" />
                <div className="h-4 w-full rounded skeleton-enhanced" />
                <div className="h-10 w-full rounded-xl skeleton-enhanced" />
              </div>
              <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6 space-y-4">
                <div className="h-5 w-36 rounded skeleton-enhanced" />
                {[1, 2, 3].map((dateItem) => (
                  <div key={dateItem} className="space-y-1.5">
                    <div className="h-4 w-3/4 rounded skeleton-enhanced" />
                    <div className="h-3 w-1/2 rounded skeleton-enhanced" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      {/* Header */}
      <div className="relative overflow-hidden bg-gradient-to-br from-indigo-700 via-purple-700 to-indigo-900 text-white">
        {/* Decorative elements */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute -top-40 -right-40 w-[30rem] h-[30rem] bg-pink-500/20 rounded-full blur-3xl mix-blend-screen opacity-50"></div>
          <div className="absolute top-40 -left-20 w-[20rem] h-[20rem] bg-blue-500/30 rounded-full blur-3xl mix-blend-screen opacity-40"></div>
          <div className="absolute inset-0 bg-grid-pattern opacity-10 pointer-events-none"></div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10 relative z-10">
          <div className="hidden sm:block mb-8">
            <Breadcrumb
              items={[
                { label: "Exams", path: "/exams" },
                { label: exam?.category || "Category", path: "/exams" },
                { label: exam?.title || examId, path: `/exam/${examId}` },
                { label: "Updates" },
              ]}
              light
            />
          </div>

          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6">
            <div className="animate-slide-in-right">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-white/10 backdrop-blur-md rounded-full border border-white/20 text-sm font-semibold mb-5 shadow-sm">
                <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse"></span>
                Live Updates
              </div>
              <h1 className="text-2xl sm:text-3xl lg:text-4xl md:text-3xl sm:text-4xl lg:text-5xl lg:text-6xl font-black mb-4 tracking-tight">
                {exam?.title || examId}{" "}
                <span className="block mt-1 text-transparent bg-clip-text bg-gradient-to-r from-pink-300 to-indigo-300">
                  Announcements
                </span>
              </h1>
              <p className="text-white/80 text-lg md:text-xl max-w-[95vw] sm:max-w-2xl font-medium leading-relaxed">
                Stay ahead with all official notifications, syllabus updates,
                exam dates, and result declarations.
              </p>
            </div>

            <div className="flex items-center gap-3 animate-slide-in-up md:pb-2">
              <button className="px-6 py-3 bg-white/10 backdrop-blur-md rounded-xl hover:bg-white/20 transition-all flex items-center gap-2 border border-white/20 shadow-xl font-bold hover:-translate-y-1 focus:outline-none focus:ring-2 focus:ring-white">
                <Share2 className="w-5 h-5" />
                Share
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 sm:gap-8">
          {/* Main Content */}
          <div className="lg:col-span-3">
            {/* Filter Bar */}
            <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-4 mb-6">
              <div className="flex items-center gap-4 overflow-x-auto">
                <Filter className="w-5 h-5 text-gray-400 dark:text-gray-500 flex-shrink-0" />
                {[
                  { key: "all", label: "All Updates" },
                  { key: "high", label: "High Priority" },
                  { key: "notification", label: "Notifications" },
                  { key: "exam_date", label: "Exam Dates" },
                  { key: "result", label: "Results" },
                ].map((f) => (
                  <button
                    key={f.key}
                    onClick={() => setFilter(f.key)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition ${
                      filter === f.key
                        ? "bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300"
                        : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Updates Timeline */}
            <div className="space-y-5">
              {filteredUpdates.length > 0 ? (
                filteredUpdates.map((update, index) => (
                  <div
                    key={update.id}
                    className={`bg-white dark:bg-gray-800 rounded-2xl shadow-sm border p-6 md:p-8 transition-all duration-300 hover:shadow-xl hover:-translate-y-1 relative overflow-hidden group animate-slide-in-up ${getUpdateColor(update.type)}`}
                    style={{ animationDelay: `${index * 0.1}s` }}
                  >
                    <div className="absolute right-0 top-0 -mr-16 -mt-16 w-32 h-32 rounded-full mix-blend-multiply opacity-5 bg-current transition-transform duration-700 group-hover:scale-[2] pointer-events-none"></div>

                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 mb-5 relative z-10">
                      <div className="flex items-start gap-4">
                        <div className="w-12 h-12 rounded-2xl bg-white dark:bg-gray-700 flex items-center justify-center shadow-sm flex-shrink-0 group-hover:scale-110 transition-transform duration-300 border border-gray-100 dark:border-gray-600">
                          {getUpdateIcon(update.type)}
                        </div>
                        <div>
                          <div className="flex flex-wrap items-center gap-3 mb-1.5">
                            <h2 className="text-xl font-bold text-gray-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                              {update.title}
                            </h2>
                            {update.isNew && (
                              <span className="px-2.5 py-0.5 bg-gradient-to-r from-red-500 to-pink-500 text-white text-[10px] uppercase tracking-wider font-bold rounded-full shadow-sm animate-pulse-slow self-center">
                                New
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 mt-1 text-sm font-medium">
                            <span className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400 bg-white/60 dark:bg-gray-800/60 px-2.5 py-1 rounded-lg">
                              <span className="text-gray-400">
                                <Clock className="w-3.5 h-3.5" />
                              </span>
                              {formatDate(update.date)}
                            </span>
                            <span className="text-gray-300 dark:text-gray-600 hidden sm:inline">
                              •
                            </span>
                            <span className="text-gray-500 dark:text-gray-400 capitalize bg-white/60 dark:bg-gray-800/60 px-2.5 py-1 rounded-lg hidden sm:inline-block">
                              {update.type.replace("_", " ")}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="sm:flex-shrink-0 self-start">
                        {getPriorityBadge(update.priority)}
                      </div>
                    </div>

                    <p className="text-gray-600 dark:text-gray-300 mb-6 relative z-10 leading-relaxed pl-0 sm:pl-8">
                      {update.description}
                    </p>

                    {update.link && (
                      <div className="pl-0 sm:pl-8 relative z-10">
                        <a
                          href={update.link}
                          className="inline-flex items-center gap-2 bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 px-5 py-2.5 rounded-xl text-sm text-indigo-600 dark:text-indigo-400 font-bold hover:border-indigo-300 dark:hover:border-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:shadow-sm transition-all group/btn"
                        >
                          Read Full Notification
                          <ArrowRight className="w-4 h-4 group-hover/btn:translate-x-1 transition-transform" />
                        </a>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="text-center py-8 bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700">
                  <Bell className="w-16 h-16 text-gray-300 mx-auto mb-4" />
                  <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
                    No Updates Found
                  </h3>
                  <p className="text-gray-600 dark:text-gray-400">
                    There are no updates matching your filter criteria.
                  </p>
                  <button
                    onClick={() => setFilter("all")}
                    className="mt-4 text-indigo-600 font-medium hover:underline"
                  >
                    View All Updates
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            {/* Quick Links */}
            <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6">
              <h3 className="font-bold text-gray-900 dark:text-white mb-4">
                Quick Links
              </h3>
              <div className="space-y-2">
                <Link
                  to={`/exam/${examId}`}
                  className="flex items-center justify-between p-3 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition"
                >
                  <span className="text-gray-700 dark:text-gray-300">
                    Exam Details
                  </span>
                  <ChevronRight className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                </Link>
                {latestSeasonYear && (
                  <Link
                    to={`/exam/${examId}/year/${latestSeasonYear}`}
                    className="flex items-center justify-between p-3 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition"
                  >
                    <span className="text-gray-700 dark:text-gray-300">
                      {latestSeasonYear} Information
                    </span>
                    <ChevronRight className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                  </Link>
                )}
                <Link
                  to={`/exam/${examId}/compare`}
                  className="flex items-center justify-between p-3 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition"
                >
                  <span className="text-gray-700 dark:text-gray-300">
                    Year Comparison
                  </span>
                  <ChevronRight className="w-4 h-4 text-gray-400 dark:text-gray-500" />
                </Link>
              </div>
            </div>

            {/* Subscribe Card */}
            <div className="bg-gradient-to-br from-indigo-50 to-purple-50 dark:from-indigo-900/20 dark:to-purple-900/20 rounded-xl border border-indigo-100 dark:border-indigo-800 p-6">
              <h3 className="font-bold text-indigo-900 dark:text-indigo-300 mb-2">
                Stay Updated
              </h3>
              <p className="text-sm text-indigo-700 dark:text-indigo-400 mb-4">
                Get notified about official notifications, dates, and syllabus
                updates.
              </p>
              <button
                onClick={handleSubscribe}
                className={`w-full py-2.5 rounded-xl font-bold transition focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-sm ${
                  subscribed
                    ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                    : "bg-indigo-600 hover:bg-indigo-700 text-white"
                }`}
              >
                {subscribed ? "✓ Subscribed to Alerts" : "Subscribe to Updates"}
              </button>
            </div>

            {/* Important Dates */}
            <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-bold text-gray-900 dark:text-white">
                  Important Dates
                </h3>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300">
                  Live Feed
                </span>
              </div>
              <div className="space-y-4">
                {importantDates.map((item, idx) => (
                  <div key={idx} className="flex items-start gap-3">
                    <div
                      className={`w-2.5 h-2.5 rounded-full mt-1.5 shrink-0 ${
                        idx === 0
                          ? "bg-green-500"
                          : idx === 1
                            ? "bg-blue-500"
                            : idx === 2
                              ? "bg-purple-500"
                              : "bg-amber-500"
                      }`}
                    />
                    <div>
                      <p className="text-sm font-semibold text-gray-900 dark:text-white">
                        {item.label}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        {item.date}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ExamUpdates;
