import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import { Helmet } from "react-helmet-async";
import {
  Trophy,
  Search,
  Lock,
  CheckCircle,
  Clock,
  Target,
  ArrowRight,
  ChevronRight,
  TrendingUp,
  Award,
  Zap,
  Flame,
  Star,
  Users,
  Calendar,
  Globe,
  BookOpen,
  Layers,
  Crown,
  Share2,
  TrendingDown,
  Minus,
  FileText,
  FileSpreadsheet,
  Download,
  Timer,
  ChevronDown,
  Video,
  BarChart3,
  Play,
  CheckCircle2,
  PieChart,
} from "lucide-react";
const LeaderboardCharts = lazy(() => import("./components/LeaderboardCharts"));
import { api } from "../../shared/lib/dataService.js";
import { useAuth } from "../../shared/providers/AuthContext";
import { checkFeatureAccess } from "../../shared/utils/pass-helpers";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import Breadcrumb from "../../shared/components/common/Breadcrumb";
import { AnimatedHero } from "../../shared/components";
import { formatTime } from "../../shared/lib/format.js";

const FONT_IMPORT = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600;700&display=swap');
`;

const RANKING_CATEGORIES = [
  {
    id: "overall",
    label: "Overall",
    icon: Globe,
    description: "All-time performance across all activities",
  },
  {
    id: "daily",
    label: "Today",
    icon: Calendar,
    description: "Daily rankings based on today's performance",
  },
  {
    id: "weekly",
    label: "This Week",
    icon: Clock,
    description: "Weekly rankings for current week",
  },
  {
    id: "test",
    label: "By Test",
    icon: BookOpen,
    description: "Rankings for specific tests",
  },
  {
    id: "series",
    label: "By Series",
    icon: Layers,
    description: "Rankings within test series",
  },
  {
    id: "performance",
    label: "Performance",
    icon: PieChart,
    description: "Fastest and most accurate performers",
  },
];

import { getAvatarGradient } from "@trstprep/shared-config";

export default function Leaderboard() {
  const { user, socket, on } = useAuth();
  const userId = user?.id ?? user?._id;
  const accountKey = userId == null ? null : String(userId);
  const queryClient = useQueryClient();
  const [searchTerm, setSearchTerm] = useState("");
  const [activeCategory, setActiveCategory] = useState("overall");
  const [selectedTestId, setSelectedTestId] = useState(null);
  const [selectedSeriesId, setSelectedSeriesId] = useState(null);
  const [_showUserComparison, _setShowUserComparison] = useState(false);
  const [_showComparison, _setShowComparison] = useState(false);
  const [compareRival, _setCompareRival] = useState(null);
  const [performanceView, setPerformanceView] = useState("fastest");

  // Redesign multi-tab states
  const [tab, setTab] = useState("overview");
  const [period, _setPeriod] = useState("all");
  const [search, setSearch] = useState("");

  const hasAccess =
    checkFeatureAccess("leaderboard", user?.passType || "free") ||
    user?.role === "admin";

  const { data: testsData = [] } = useQuery({
    queryKey: ["tests-for-leaderboard"],
    queryFn: async () => {
      const res = await api.get("/api/tests?limit=50");
      return res.data?.data || [];
    },
    enabled: Boolean(
      hasAccess && (activeCategory === "test" || tab === "global"),
    ),
    staleTime: 1000 * 60 * 10,
  });

  const { data: seriesData = [] } = useQuery({
    queryKey: ["series-for-leaderboard"],
    queryFn: async () => {
      const res = await api.get("/api/series");
      return res.data?.data || [];
    },
    enabled: Boolean(
      hasAccess && (activeCategory === "series" || tab === "global"),
    ),
    staleTime: 1000 * 60 * 10,
  });

  const getLeaderboardParams = useMemo(() => {
    const params = { limit: 100 };
    switch (activeCategory) {
      case "daily":
        return { ...params, type: "daily" };
      case "weekly":
        return { ...params, type: "weekly" };
      case "test":
        return { ...params, type: "test", testId: selectedTestId };
      case "series":
        return { ...params, type: "series", seriesId: selectedSeriesId };
      case "performance":
        return {
          ...params,
          type: "overall",
          sortBy: performanceView === "fastest" ? "time" : "accuracy",
        };
      default:
        return { ...params, type: "overall" };
    }
  }, [activeCategory, selectedTestId, selectedSeriesId, performanceView]);

  const {
    data: leaderboardData,
    isLoading: loadingLeaderboard,
    refetch: refetchLeaderboard,
  } = useQuery({
    queryKey: ["leaderboard", getLeaderboardParams, accountKey],
    queryFn: async ({ signal }) => {
      const queryParams = new URLSearchParams();
      Object.entries(getLeaderboardParams).forEach(([key, value]) => {
        if (value !== null && value !== undefined)
          queryParams.append(key, value);
      });
      const res = await api.get(
        `/api/intelligence/leaderboard?${queryParams.toString()}`,
        { signal },
      );
      return res.data?.data || { entries: [], total: 0 };
    },
    enabled: Boolean(hasAccess && (tab === "global" || tab === "overview")),
    staleTime: 1000 * 60 * 2,
  });

  const { data: streakData } = useQuery({
    // Same endpoint (/api/intelligence/streak) and same shape as the one in
    // PerformanceInsights/AIStudyPlanner — keep ONE key for all of them so the
    // submit-time invalidation in TestInterface actually covers this consumer
    // too. It used to be the separate ["user-streak"], which was never
    // invalidated, leaving this tile stale for up to its full 5min staleTime.
    queryKey: ["intelligence-streak", accountKey],
    queryFn: async ({ signal }) => {
      const res = await api.get("/api/intelligence/streak", { signal });
      const data = res.data?.data || {};
      return {
        current: data.currentStreak ?? 0,
        longest: data.bestStreak ?? 0,
      };
    },
    enabled: Boolean(hasAccess && accountKey !== null),
    staleTime: 1000 * 60 * 5,
  });

  // Performance analytics query
  const { data: perfData, isLoading: _loadingPerf } = useQuery({
    queryKey: ["intelligence-performance", period, accountKey],
    queryFn: async ({ signal }) => {
      const p =
        period === "week" ? "week" : period === "month" ? "month" : "all";
      const res = await api.get(`/api/intelligence/performance?period=${p}`, {
        signal,
      });
      return res.data?.data || {};
    },
    enabled: Boolean(hasAccess && accountKey !== null && tab === "overview"),
    staleTime: 1000 * 60 * 5,
  });

  // User attempts query
  const { data: attemptsData = [], isLoading: _loadingAttempts } = useQuery({
    queryKey: ["user-attempts", userId],
    queryFn: async ({ signal }) => {
      const res = await api.get("/api/users/attempts", { signal });
      return res.data?.data || [];
    },
    enabled: Boolean(hasAccess && accountKey !== null && tab === "tests"),
    staleTime: 1000 * 60 * 5,
  });

  useEffect(() => {
    if (!socket) return;
    const cleanup = on("leaderboard:updated", () => {
      toast.success("Rankings updated!");
      queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
    });
    return cleanup;
  }, [socket, on, queryClient]);

  const rankings = useMemo(
    () =>
      Array.isArray(leaderboardData?.entries) ? leaderboardData.entries : [],
    [leaderboardData],
  );
  const filteredRankings = useMemo(
    () =>
      rankings.filter((r) =>
        r.userName?.toLowerCase().includes(searchTerm.toLowerCase()),
      ),
    [rankings, searchTerm],
  );
  const topThree = useMemo(
    () => filteredRankings.slice(0, 3),
    [filteredRankings],
  );
  const _restOfRankings = useMemo(
    () => filteredRankings.slice(3),
    [filteredRankings],
  );

  const isMatchingUser = (entry, currentUser) => {
    if (!entry || !currentUser) return false;
    const entryId = entry.userId ?? entry.user_id ?? null;
    const currentId = currentUser.id ?? currentUser._id ?? null;
    if (entryId !== null && currentId !== null) {
      return String(entryId) === String(currentId);
    }
    return Boolean(
      entry.userName && currentUser.name && entry.userName === currentUser.name,
    );
  };

  const userRanking = useMemo(() => {
    if (!user) return null;
    return rankings.find((r) => isMatchingUser(r, user));
  }, [rankings, user]);

  const _rivalRanking = useMemo(() => {
    if (compareRival) return compareRival;
    if (!userRanking || rankings.length === 0) return null;
    const userIndex = rankings.findIndex((r) => isMatchingUser(r, user));
    if (userIndex <= 0) return null;
    return rankings[userIndex - 1];
  }, [rankings, userRanking, user, compareRival]);

  const nearbyUsers = useMemo(() => {
    if (!userRanking) return [];
    const userIndex = rankings.findIndex((r) => isMatchingUser(r, user));
    if (userIndex === -1) return [];
    const start = Math.max(0, userIndex - 5);
    const end = Math.min(rankings.length, userIndex + 6);
    return rankings.slice(start, end);
  }, [rankings, userRanking, user]);

  const comparisonStats = useMemo(() => {
    if (!userRanking || rankings.length === 0) return null;
    const userIndex = rankings.findIndex((r) => isMatchingUser(r, user));
    if (userIndex === -1) return null;

    const totalParticipants = rankings.length || 1;
    const rankNum = userIndex + 1;
    const topPercent = Math.max(
      1,
      Math.min(100, Math.round((rankNum / totalParticipants) * 100)),
    );
    // Align with backend leaderboardService: ((total - rank) / (total - 1)) * 100
    const percentile =
      totalParticipants > 1
        ? Math.round(
            ((totalParticipants - rankNum) / (totalParticipants - 1)) * 100,
          )
        : 100;

    const usersAbove = rankings.slice(0, userIndex);
    const avgScoreAbove =
      usersAbove.length > 0
        ? Math.round(
            usersAbove.reduce((acc, r) => acc + (r.score || 0), 0) /
              usersAbove.length,
          )
        : 0;
    const usersBelow = rankings.slice(userIndex + 1);
    const avgScoreBelow =
      usersBelow.length > 0
        ? Math.round(
            usersBelow.reduce((acc, r) => acc + (r.score || 0), 0) /
              usersBelow.length,
          )
        : 0;
    return {
      percentile,
      topPercent,
      pointsToNext:
        userIndex > 0
          ? (rankings[userIndex - 1]?.score || 0) - (userRanking?.score || 0)
          : 0,
      pointsAboveUser: avgScoreAbove - (userRanking?.score || 0),
      pointsBelowUser: (userRanking?.score || 0) - avgScoreBelow,
      totalParticipants,
    };
  }, [rankings, userRanking, user]);

  const _performanceRankings = useMemo(() => {
    if (activeCategory !== "performance") return [];
    const sorted = [...rankings];
    if (performanceView === "fastest") {
      sorted.sort(
        (a, b) => (a.timeSpentSeconds || 0) - (b.timeSpentSeconds || 0),
      );
    } else {
      sorted.sort((a, b) => (b.accuracy || 0) - (a.accuracy || 0));
    }
    return sorted;
  }, [rankings, activeCategory, performanceView]);

  // Clock display (mm:ss) — centralized in shared/lib/format.js
  // (falsy values render "00:00" instead of the old "--:--").
  const isLoading = loadingLeaderboard;

  // Practice mapping from API to UI (strictly real data)
  const practiceSubjects = useMemo(() => {
    if (!perfData?.subjectWise || perfData.subjectWise.length === 0) {
      return [];
    }
    return perfData.subjectWise.map((s) => ({
      subject: s.name,
      solved: s.attempted || 0,
      avgPeer: s.peerAttempted ?? s.avgPeer ?? null,
      accuracy: s.accuracy || 0,
      peerAccuracy: s.peerAccuracy ?? null,
    }));
  }, [perfData]);

  const radarData = useMemo(() => {
    return practiceSubjects.map((s) => ({
      subject: (s.subject || "").split(" ")[0].substring(0, 8),
      you: s.accuracy,
      peer: s.peerAccuracy ?? 0,
    }));
  }, [practiceSubjects]);

  const rankHistory = useMemo(() => {
    if (!perfData?.rankHistory || perfData.rankHistory.length === 0) {
      return [];
    }
    return perfData.rankHistory;
  }, [perfData]);

  const testHistoryList = useMemo(() => {
    if (!attemptsData || attemptsData.length === 0) {
      return [];
    }
    return attemptsData.map((a) => ({
      id: a.id || a._id || a.attemptId || a.testId,
      name: a.title ?? a.testTitle ?? "Mock Test Attempt",
      date: new Date(
        a.submittedAt ?? a.date ?? a.completedAt ?? a.createdAt ?? Date.now(),
      ).toLocaleDateString(),
      score: a.score || 0,
      maxScore: a.totalMarks ?? a.maxScore ?? 100,
      rank: a.rank || "—",
      totalParticipants: a.totalParticipants || "—",
      percentile: a.percentile ?? null,
      timeTaken: formatTime(a.timeSpent ?? a.timeSpentSeconds),
      accuracy: a.accuracy || 0,
    }));
  }, [attemptsData]);

  const filteredTestHistory = useMemo(() => {
    return testHistoryList.filter((t) =>
      t.name.toLowerCase().includes(search.toLowerCase()),
    );
  }, [testHistoryList, search]);

  const videosWatched = useMemo(() => {
    return perfData?.videosWatched || [];
  }, [perfData]);

  if (!hasAccess) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center p-4">
        <Helmet>
          <title>Pro Access Required | Trstprep</title>
        </Helmet>
        <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-3xl p-8 max-w-md w-full text-center shadow-lg">
          <div className="w-16 h-16 bg-indigo-50 dark:bg-indigo-900/30 border border-indigo-100 dark:border-indigo-800/60 rounded-2xl flex items-center justify-center mx-auto mb-4 text-indigo-600 dark:text-indigo-400">
            <Lock className="w-8 h-8" />
          </div>
          <h2 className="text-2xl font-black text-gray-900 dark:text-white mb-2">
            Pro Pass Feature
          </h2>
          <p className="text-gray-600 dark:text-gray-300 text-sm leading-relaxed mb-6">
            All India Rankings and competitive leaderboards are exclusive to{" "}
            <span className="text-indigo-600 dark:text-indigo-400 font-bold">
              Pro Pass
            </span>{" "}
            members.
          </p>
          <div className="bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-2xl p-4 mb-6 text-left space-y-3">
            {[
              "Real-time All India Rank (AIR)",
              "Global Percentile Analytics",
              "Daily & Weekly Rankings",
            ].map((feat) => (
              <div key={feat} className="flex items-center gap-3">
                <div className="w-6 h-6 rounded-full bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center flex-shrink-0">
                  <CheckCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                </div>
                <p className="text-xs font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wide">
                  {feat}
                </p>
              </div>
            ))}
          </div>
          <Link
            to="/pass"
            className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-sm uppercase tracking-wider shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-1.5"
          >
            Unlock Access
            <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  const _podiumConfig = [
    {
      rank: 1,
      emoji: "👑",
      label: "Champion",
      height: "h-56",
      order: "order-2",
      bg: "from-amber-400 to-orange-500",
      text: "text-white",
    },
    {
      rank: 2,
      emoji: "🥈",
      label: "Runner Up",
      height: "h-44",
      order: "order-1",
      bg: "from-slate-200 to-slate-400",
      text: "text-gray-900 dark:text-white",
    },
    {
      rank: 3,
      emoji: "🥉",
      label: "Third",
      height: "h-36",
      order: "order-3",
      bg: "from-amber-600 to-amber-700",
      text: "text-white",
    },
  ];

  const GlassCard = ({ children, className = "" }) => (
    <div
      className={`rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm hover:shadow-md transition-all ${className}`}
    >
      {children}
    </div>
  );

  const StatCard = ({ icon: Icon, label, value, sub, trend }) => (
    <div className="rounded-xl sm:rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 sm:p-4 shadow-sm hover:shadow-md transition-all relative overflow-hidden group">
      <div className="flex items-start justify-between relative">
        <div className="min-w-0 pr-2">
          <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-gray-500 dark:text-gray-400 font-bold truncate">
            {label}
          </p>
          <p
            className="text-xl sm:text-2xl font-black text-gray-900 dark:text-white mt-0.5 sm:mt-1 truncate"
            style={{ fontFamily: "'JetBrains Mono', monospace" }}
          >
            {value}
          </p>
          {sub && (
            <p className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 mt-0.5 sm:mt-1 font-semibold truncate">
              {sub}
            </p>
          )}
        </div>
        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 border border-indigo-100 dark:border-indigo-800/60 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
          <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
        </div>
      </div>
      {trend !== undefined && (
        <div
          className={`flex items-center gap-1 text-[11px] sm:text-xs mt-1.5 sm:mt-2 font-bold ${trend > 0 ? "text-emerald-600 dark:text-emerald-400" : trend < 0 ? "text-rose-600 dark:text-rose-400" : "text-gray-500 dark:text-gray-400"}`}
        >
          {trend > 0 ? (
            <TrendingUp className="w-3 h-3 shrink-0" />
          ) : trend < 0 ? (
            <TrendingDown className="w-3 h-3 shrink-0" />
          ) : (
            <Minus className="w-3 h-3 shrink-0" />
          )}
          <span className="truncate">
            {trend !== 0 ? `${Math.abs(trend)} this period` : "No change"}
          </span>
        </div>
      )}
    </div>
  );

  const ExportMenu = ({
    label = "Export",
    columns = ["Rank", "Name", "Score"],
    rows = [],
    filename = "leaderboard",
  }) => {
    const [open, setOpen] = useState(false);

    const exportCSV = (e) => {
      e.stopPropagation();
      setOpen(false);
      if (rows.length === 0) {
        toast.error("Nothing to export yet");
        return;
      }
      const quoteCell = (c) => `"${String(c ?? "").replace(/"/g, '""')}"`;
      const lines = rows.map((row) => row.map(quoteCell).join(","));
      const csv = [columns.map(quoteCell).join(","), ...lines].join("\n");
      const blob = new Blob(["\ufeff" + csv], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${filename}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success(`${rows.length} rows exported to CSV`);
    };

    const exportPDF = (e) => {
      e.stopPropagation();
      setOpen(false);
      if (rows.length === 0) {
        toast.error("Nothing to export yet");
        return;
      }
      const esc = (c) =>
        String(c ?? "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#x27;");
      const body = rows
        .map(
          (row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`,
        )
        .join("");
      const printWin = window.open("", "_blank", "noopener");
      if (!printWin) {
        toast.error("Pop-up blocked — allow pop-ups to export as PDF");
        return;
      }
      printWin.opener = null;
      printWin.document.write(
        `<!DOCTYPE html><html><head><title>${esc(filename)}</title><style>body{font-family:system-ui,sans-serif;padding:32px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #e5e7eb;padding:8px 12px;text-align:left;font-size:13px}th{background:#f3f4f6}</style></head><body><h2>${esc(filename)}</h2><table><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></body></html>`,
      );
      printWin.document.close();
      printWin.focus();
      printWin.print();
    };

    return (
      <div className="relative">
        <button
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 text-gray-700 dark:text-gray-300 text-xs font-semibold hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />{" "}
          {label}
          <ChevronDown
            className={`w-3 h-3 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
        {open && (
          <div className="absolute right-0 mt-1 w-40 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg z-20 overflow-hidden text-left py-1">
            {[
              {
                icon: FileSpreadsheet,
                label: "Export as CSV",
                onClick: exportCSV,
              },
              { icon: FileText, label: "Export as PDF", onClick: exportPDF },
            ].map((opt) => (
              <button
                key={opt.label}
                onClick={opt.onClick}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-gray-700 dark:text-gray-300 hover:bg-indigo-50 dark:hover:bg-indigo-900/30 hover:text-indigo-600 transition-colors text-left font-medium"
              >
                <opt.icon className="w-3.5 h-3.5" /> {opt.label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  const _Pill = ({ active, children, onClick }) => (
    <button
      onClick={onClick}
      className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-colors border ${
        active
          ? "bg-indigo-600 border-indigo-600 text-white shadow-sm"
          : "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 hover:text-gray-900"
      }`}
    >
      {children}
    </button>
  );

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 text-gray-900 dark:text-white page-transition fade-in">
      <style>{FONT_IMPORT}</style>
      <Helmet>
        <title>Leaderboard | Trstprep</title>
        <meta
          name="description"
          content="View top performers and rankings on Trstprep leaderboard."
        />
        <meta property="og:title" content="Leaderboard | Trstprep" />
        <meta
          property="og:description"
          content="View top performers and rankings on Trstprep leaderboard."
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>

      {/* Breadcrumb */}
      <div className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <Breadcrumb
            items={[{ label: "Home", path: "/" }, { label: "Leaderboard" }]}
          />
        </div>
      </div>

      {/* Hero Header with Left / Right Layout */}
      <AnimatedHero pageType="dashboard" compact>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 py-2">
          {/* Left Column: Heading & Subtitle */}
          <div className="flex-1 min-w-0">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 backdrop-blur-md text-white/90 text-xs font-semibold mb-2.5 border border-white/15 animate-slide-up">
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              <span>All India Rankings & Analytics</span>
            </div>
            <h1 className="text-2xl md:text-xl sm:text-2xl lg:text-3xl lg:text-2xl sm:text-3xl lg:text-4xl font-extrabold text-white mb-1.5 animate-slide-up tracking-tight leading-tight">
              Leaderboard & Analytics 🏆
            </h1>
            <p
              className="text-white/80 text-xs sm:text-sm max-w-lg animate-slide-up font-normal"
              style={{ animationDelay: "0.1s" }}
            >
              Track your test ranks, practice stats, and video progress against
              fellow aspirants
            </p>
          </div>

          {/* Right Column: User Profile & Rank Stats Card */}
          <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-3 sm:p-4 md:p-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 sm:gap-5 shadow-xl text-white flex-shrink-0 lg:max-w-[95vw] sm:max-w-2xl">
            {/* User Avatar + Name */}
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-xl sm:rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 flex items-center justify-center text-white font-black text-sm sm:text-base shrink-0 shadow-md">
                {user?.name
                  ?.split(" ")
                  .map((n) => n[0])
                  .join("")
                  .substring(0, 2)
                  .toUpperCase() || "L"}
              </div>
              <div className="min-w-0">
                <p className="font-extrabold text-white text-xs sm:text-sm truncate">
                  {user?.name || "Learner"}
                </p>
                <p className="text-[11px] sm:text-xs text-white/80 font-medium truncate mt-0.5">
                  @{user?.email?.split("@")[0] || "learner"} ·{" "}
                  {user?.targetExam || "Competitive Exam"}
                </p>
              </div>
            </div>

            <div className="hidden sm:block w-px h-10 bg-white/20 shrink-0" />

            {/* Overall Rank + Percentile & Badges */}
            <div className="flex items-center justify-between sm:justify-start gap-3 sm:gap-4 border-t sm:border-t-0 border-white/15 pt-2.5 sm:pt-0">
              <div className="flex items-center gap-2.5">
                <div
                  className="w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-white/20 backdrop-blur-md border border-white/30 flex items-center justify-center text-amber-300 font-black text-xs sm:text-sm shadow-inner shrink-0"
                  style={{ fontFamily: "'JetBrains Mono', monospace" }}
                >
                  {perfData?.rank || userRanking?.rank
                    ? `#${perfData?.rank || userRanking?.rank}`
                    : "—"}
                </div>
                <div>
                  <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wider text-white/70">
                    Overall Rank
                  </p>
                  <p className="text-[11px] sm:text-xs font-black text-white whitespace-nowrap">
                    of{" "}
                    {(
                      leaderboardData?.total ||
                      rankings.length ||
                      0
                    ).toLocaleString()}{" "}
                    aspirants ·{" "}
                    <span className="text-amber-300">
                      {(() => {
                        const topPct =
                          comparisonStats?.topPercent ??
                          (userRanking?.rank && rankings.length
                            ? Math.max(
                                1,
                                Math.round(
                                  (userRanking.rank / rankings.length) * 100,
                                ),
                              )
                            : null);
                        return topPct !== null ? `Top ${topPct}%` : "Unranked";
                      })()}
                    </span>
                  </p>
                </div>
              </div>

              <div className="hidden xl:block w-px h-10 bg-white/20 shrink-0" />

              {/* Rank Change & Streak */}
              <div className="flex sm:flex-col gap-1.5 shrink-0">
                <div className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg sm:rounded-xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-300 text-[10px] sm:text-[11px] font-bold whitespace-nowrap">
                  <TrendingUp className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span>Up {perfData?.rankChange || 0} ranks</span>
                </div>
                <div className="inline-flex items-center gap-1 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-lg sm:rounded-xl bg-amber-500/20 border border-amber-400/30 text-amber-300 text-[10px] sm:text-[11px] font-bold whitespace-nowrap">
                  <Flame className="w-3 h-3 text-amber-400 shrink-0" />
                  <span>{streakData?.current || 0} day streak</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </AnimatedHero>

      {/* Main Content Container */}
      <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:pb-12">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-1.5 sm:gap-2 mb-5 sm:mb-6 border-b border-gray-200 dark:border-gray-700 pb-3 overflow-x-auto no-scrollbar -mx-1 px-1">
          {[
            { id: "overview", label: "Overview", icon: BarChart3 },
            { id: "tests", label: "Tests", icon: Target },
            { id: "practice", label: "Practice Questions", icon: BookOpen },
            { id: "videos", label: "Videos", icon: Video },
            { id: "global", label: "Global Leaderboard", icon: Trophy },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold whitespace-nowrap shrink-0 transition-all ${
                tab === t.id
                  ? "bg-indigo-600 text-white shadow-sm"
                  : "text-gray-600 dark:text-gray-300 hover:text-gray-900 hover:bg-gray-100 dark:hover:bg-gray-700"
              }`}
            >
              <t.icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />{" "}
              {t.label}
            </button>
          ))}
        </div>

        {/* OVERVIEW TAB */}
        {tab === "overview" && (
          <div>
            <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
              <StatCard
                icon={Target}
                label="Tests Taken"
                value={
                  perfData?.totalTests ??
                  perfData?.summary?.testCount ??
                  testHistoryList.length
                }
                sub={`Avg score ${(perfData?.avgScore ?? perfData?.summary?.avgScore) ? Math.round(perfData.avgScore ?? perfData.summary.avgScore) : 0}%`}
                trend={perfData?.testsChange || 0}
              />
              <StatCard
                icon={BookOpen}
                label="Practice Qs Solved"
                value={practiceSubjects
                  .reduce((acc, s) => acc + s.solved, 0)
                  .toLocaleString()}
                sub={`${practiceSubjects.reduce((acc, s) => acc + s.avgPeer, 0).toLocaleString()} peer avg`}
                trend={0}
              />
              <StatCard
                icon={Video}
                label="Videos Watched"
                value={videosWatched.length}
                sub="Total completed"
                trend={0}
              />
              <StatCard
                icon={CheckCircle2}
                label="Overall Accuracy"
                value={`${perfData?.avgAccuracy ?? perfData?.summary?.overallAccuracy ?? (testHistoryList.length > 0 ? Math.round(testHistoryList.reduce((acc, a) => acc + (a.accuracy || 0), 0) / testHistoryList.length) : 0)}%`}
                sub="Based on completed tests"
                trend={0}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-busy="true"
                    aria-label="Loading performance charts"
                    className="md:col-span-3 grid grid-cols-1 md:grid-cols-3 gap-5"
                  >
                    <span className="sr-only">
                      Loading performance charts...
                    </span>
                    <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm p-5 md:col-span-2 space-y-4">
                      <div className="flex items-center justify-between">
                        <div
                          aria-hidden="true"
                          className="h-4 w-32 rounded skeleton-enhanced"
                        />
                        <div
                          aria-hidden="true"
                          className="h-7 w-24 rounded-lg skeleton-enhanced"
                        />
                      </div>
                      <div
                        aria-hidden="true"
                        className="h-[220px] w-full rounded-xl skeleton-enhanced"
                      />
                      <div
                        aria-hidden="true"
                        className="h-3 w-56 rounded skeleton-enhanced"
                      />
                    </div>
                    <div className="rounded-2xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-sm p-5 space-y-4">
                      <div
                        aria-hidden="true"
                        className="h-4 w-36 rounded skeleton-enhanced"
                      />
                      <div className="h-[220px] flex items-center justify-center">
                        <div
                          aria-hidden="true"
                          className="w-44 h-44 rounded-full skeleton-enhanced"
                        />
                      </div>
                    </div>
                  </div>
                }
              >
                <LeaderboardCharts
                  rankHistory={rankHistory}
                  userRanking={userRanking}
                  perfData={perfData}
                  filteredRankings={filteredRankings}
                  radarData={radarData}
                  ExportMenu={ExportMenu}
                />
              </Suspense>

              <GlassCard className="p-3.5 sm:p-5 md:col-span-3">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Users className="w-4.5 h-4.5 text-indigo-600 dark:text-indigo-400" />{" "}
                    Nearby Rivals
                  </h2>
                  <span className="text-xs text-gray-500 dark:text-gray-400 font-semibold">
                    Ranks surrounding you
                  </span>
                </div>
                <div className="space-y-1.5">
                  {nearbyUsers.length > 0 ? (
                    nearbyUsers.map((u, index) => {
                      const isMe =
                        u.userId === user?.id ||
                        u.userId === user?._id ||
                        u.userName === user?.name;
                      return (
                        <div
                          key={u.userId || index}
                          className={`flex items-center gap-3 px-3 py-2.5 rounded-xl ${isMe ? "bg-indigo-50 dark:bg-indigo-900/30 border border-indigo-200 dark:border-indigo-800" : "hover:bg-gray-50 dark:hover:bg-gray-700"}`}
                        >
                          <span
                            className="w-8 text-xs font-mono text-gray-500 dark:text-gray-400 font-bold"
                            style={{
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            #{u.rank || index + 1}
                          </span>
                          <div
                            className={`w-8 h-8 rounded-xl bg-gradient-to-br ${getAvatarGradient(u.userName)} flex items-center justify-center text-xs font-bold text-white`}
                          >
                            {u.userName?.charAt(0).toUpperCase()}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p
                              className={`text-sm font-bold truncate ${isMe ? "text-indigo-700 dark:text-indigo-300" : "text-gray-800 dark:text-gray-200"}`}
                            >
                              {u.userName}
                              {isMe && " (You)"}
                            </p>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                              accuracy: {u.accuracy}% • time:{" "}
                              {formatTime(u.timeSpentSeconds)}
                            </p>
                          </div>
                          <div className="text-right">
                            <p
                              className="text-sm font-bold text-gray-900 dark:text-white"
                              style={{
                                fontFamily: "'JetBrains Mono', monospace",
                              }}
                            >
                              {u.score}
                            </p>
                            <p className="text-[10px] text-gray-500 dark:text-gray-400 font-semibold uppercase tracking-wider">
                              score
                            </p>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <p className="text-gray-500 dark:text-gray-400 text-xs py-4 text-center font-medium">
                      Rankings available under the Global Leaderboard tab.
                    </p>
                  )}
                </div>
              </GlassCard>
            </div>
          </div>
        )}

        {/* TESTS TAB */}
        {tab === "tests" && (
          <GlassCard className="p-3.5 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
                <input
                  aria-label="Search tests"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search tests..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-sm text-gray-800 dark:text-gray-200 placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/40"
                />
              </div>
              <div className="flex items-center gap-2">
                <ExportMenu
                  label="Export Tests"
                  columns={[
                    "Test",
                    "Date",
                    "Score",
                    "Rank",
                    "Percentile",
                    "Accuracy",
                    "Time",
                  ]}
                  rows={filteredTestHistory.map((t) => [
                    t.name,
                    t.date,
                    `${t.score}/${t.maxScore}`,
                    t.rank,
                    `${t.percentile}%`,
                    `${t.accuracy}%`,
                    t.timeTaken,
                  ])}
                  filename="my-test-history"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead>
                  <tr className="text-gray-500 dark:text-gray-400 uppercase tracking-wider border-b border-gray-200 dark:border-gray-700 text-[10px] font-bold bg-gray-50 dark:bg-gray-900">
                    <th className="py-3 px-3">Test</th>
                    <th className="py-3 px-3">Date</th>
                    <th className="py-3 px-3">Score</th>
                    <th className="py-3 px-3">Rank</th>
                    <th className="py-3 px-3">Percentile</th>
                    <th className="py-3 px-3">Accuracy</th>
                    <th className="py-3 px-3">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                  {filteredTestHistory.length > 0 ? (
                    filteredTestHistory.map((t, i) => (
                      <tr
                        key={t.id || `${t.name}-${t.date}-${i}`}
                        className="hover:bg-gray-50/80 dark:hover:bg-gray-700/80 transition-colors"
                      >
                        <td className="py-3.5 px-3">
                          <p className="text-gray-900 dark:text-white font-bold text-xs">
                            {t.name}
                          </p>
                          <p
                            className="text-[10px] font-medium text-gray-400 dark:text-gray-500 mt-0.5"
                            style={{
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {t.id}
                          </p>
                        </td>
                        <td className="py-3.5 px-3 text-gray-600 dark:text-gray-300 text-xs font-medium">
                          {t.date}
                        </td>
                        <td
                          className="py-3.5 px-3 font-bold text-gray-900 dark:text-white text-xs"
                          style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        >
                          {t.score}/{t.maxScore}
                        </td>
                        <td className="py-3.5 px-3 text-xs font-medium">
                          <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                            #{t.rank}
                          </span>
                          <span className="text-gray-500 dark:text-gray-400">
                            {" "}
                            /{t.totalParticipants.toLocaleString()}
                          </span>
                        </td>
                        <td className="py-3.5 px-3 text-gray-700 dark:text-gray-300 text-xs font-bold">
                          {t.percentile}%
                        </td>
                        <td className="py-3.5 px-3">
                          <div className="flex items-center gap-2">
                            <div className="w-16 h-1.5 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                              <div
                                className="h-full bg-indigo-600"
                                style={{ width: `${t.accuracy}%` }}
                              />
                            </div>
                            <span
                              className="text-xs text-gray-700 dark:text-gray-300 font-bold"
                              style={{
                                fontFamily: "'JetBrains Mono', monospace",
                              }}
                            >
                              {t.accuracy}%
                            </span>
                          </div>
                        </td>
                        <td
                          className="py-3.5 px-3 text-gray-600 dark:text-gray-300 text-xs font-medium"
                          style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        >
                          {t.timeTaken}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td
                        colSpan="7"
                        className="py-8 text-center text-gray-500 dark:text-gray-400 text-xs font-semibold uppercase tracking-wider"
                      >
                        No test attempts recorded yet
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </GlassCard>
        )}

        {/* PRACTICE TAB */}
        {tab === "practice" && (
          <GlassCard className="p-3.5 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                Practice Questions — Subject-wise Breakdown
              </h3>
              <ExportMenu
                label="Export Practice"
                columns={[
                  "Subject",
                  "Solved",
                  "Peer Avg",
                  "Accuracy",
                  "Peer Accuracy",
                ]}
                rows={practiceSubjects.map((s) => [
                  s.subject,
                  s.solved,
                  s.avgPeer != null ? s.avgPeer : "—",
                  `${s.accuracy}%`,
                  s.peerAccuracy != null ? `${s.peerAccuracy}%` : "—",
                ])}
                filename="practice-breakdown"
              />
            </div>
            {practiceSubjects.length > 0 ? (
              <div className="space-y-4">
                {practiceSubjects.map((s, index) => (
                  <div
                    key={s.subject || index}
                    className="p-4 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-sm font-bold text-gray-900 dark:text-white">
                        {s.subject}
                      </p>
                      <span className="text-xs text-gray-500 dark:text-gray-400 font-semibold">
                        {s.solved} solved{" "}
                        {s.avgPeer != null ? `• peer avg ${s.avgPeer}` : ""}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <div className="flex justify-between text-xs text-gray-600 dark:text-gray-300 mb-1 font-semibold">
                          <span>Questions Solved</span>
                          <span
                            className="text-indigo-600 dark:text-indigo-400 font-bold"
                            style={{
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {s.avgPeer != null
                              ? `${s.solved} vs ${s.avgPeer}`
                              : s.solved}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden relative">
                          <div
                            className="h-full bg-indigo-600"
                            style={{
                              width: `${Math.min(100, (s.solved / Math.max(1, (s.avgPeer || s.solved) * 1.6)) * 100)}%`,
                            }}
                          />
                        </div>
                      </div>
                      <div>
                        <div className="flex justify-between text-xs text-gray-600 dark:text-gray-300 mb-1 font-semibold">
                          <span>Accuracy</span>
                          <span
                            className="text-emerald-600 dark:text-emerald-400 font-bold"
                            style={{
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {s.peerAccuracy != null
                              ? `${s.accuracy}% vs ${s.peerAccuracy}%`
                              : `${s.accuracy}%`}
                          </span>
                        </div>
                        <div className="h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                          <div
                            className="h-full bg-emerald-500"
                            style={{ width: `${s.accuracy}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-gray-500 dark:text-gray-400 text-xs font-semibold uppercase tracking-wider">
                No practice question data recorded yet
              </div>
            )}
          </GlassCard>
        )}

        {/* VIDEOS TAB */}
        {tab === "videos" && (
          <GlassCard className="p-3.5 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-4">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                Videos Watched
              </h3>
              <ExportMenu
                label="Export Videos"
                columns={[
                  "Title",
                  "Topic",
                  "Watched",
                  "Duration",
                  "Watched On",
                  "Completion",
                ]}
                rows={videosWatched.map((v) => [
                  v.title,
                  v.topic,
                  v.watched,
                  v.duration,
                  v.watchedOn,
                  `${v.completion}%`,
                ])}
                filename="videos-watched"
              />
            </div>
            {videosWatched.length > 0 ? (
              <div className="space-y-2.5">
                {videosWatched.map((v, index) => (
                  <div
                    key={`${v.title}-${index}`}
                    className="flex items-center gap-4 p-3.5 rounded-xl bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 hover:border-indigo-300 transition-all"
                  >
                    <div className="w-10 h-10 rounded-lg bg-indigo-100 dark:bg-indigo-900/30 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                      <Play className="w-5 h-5 text-indigo-600 dark:text-indigo-400 fill-indigo-600" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-gray-900 dark:text-white truncate">
                        {v.title}
                      </p>
                      <p className="text-xs text-gray-500 dark:text-gray-400 font-semibold">
                        {v.topic} • watched {v.watched} of {v.duration} •{" "}
                        {v.watchedOn}
                      </p>
                    </div>
                    <div className="w-28 hidden sm:block">
                      <div className="flex justify-between text-xs text-gray-600 dark:text-gray-300 mb-1 font-semibold">
                        <span>You</span>
                        <span
                          style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        >
                          {v.completion}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                        <div
                          className="h-full bg-indigo-600"
                          style={{ width: `${v.completion}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-gray-500 dark:text-gray-400 text-xs font-semibold uppercase tracking-wider">
                No video watching history recorded yet
              </div>
            )}
          </GlassCard>
        )}

        {/* GLOBAL LEADERBOARD TAB */}
        {tab === "global" && (
          <div className="space-y-4">
            {/* Top Toolbar: Categories & Search/Refresh in one compact bar */}
            <div className="bg-white dark:bg-gray-800 border border-gray-200/80 dark:border-gray-700/80 rounded-2xl p-2.5 sm:p-3 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-3">
              {/* Category Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 w-full min-w-0 -mx-0.5 px-0.5">
                {RANKING_CATEGORIES.map((category) => {
                  const Icon = category.icon;
                  const isActive = activeCategory === category.id;
                  return (
                    <button
                      key={category.id}
                      onClick={() => {
                        setActiveCategory(category.id);
                        setSelectedTestId(null);
                        setSelectedSeriesId(null);
                      }}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                        isActive
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "text-gray-600 dark:text-gray-300 hover:text-gray-900 hover:bg-gray-100 dark:hover:bg-gray-700"
                      }`}
                      title={category.description}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{category.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Right Side: Search & Actions */}
              <div className="flex items-center gap-2 w-full md:w-auto shrink-0">
                <div className="relative flex-1 md:w-56 min-w-0">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400 dark:text-gray-500" />
                  <input
                    aria-label="Search aspirant name"
                    type="text"
                    placeholder="Search aspirant..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full pl-8 pr-3 py-1.5 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-medium text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-gray-500 focus:outline-none focus:bg-white dark:focus:bg-gray-800 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 transition-all"
                  />
                </div>
                <button
                  onClick={() => refetchLeaderboard()}
                  disabled={isLoading}
                  className="p-1.5 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl text-gray-600 dark:text-gray-300 transition-all disabled:opacity-50 shrink-0"
                  title="Refresh"
                >
                  <ArrowRight
                    className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const url = window.location.href;
                    const shareData = {
                      title: "Trstprep Leaderboard",
                      text: "Check my rank on the Trstprep leaderboard",
                      url,
                    };
                    if (navigator.share) {
                      navigator.share(shareData).catch(() => {});
                    } else if (navigator.clipboard) {
                      navigator.clipboard
                        .writeText(url)
                        .then(() => toast.success("Leaderboard link copied!"))
                        .catch(() => {});
                    }
                  }}
                  className="p-1.5 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl text-gray-600 dark:text-gray-300 transition-all shrink-0"
                  title="Share leaderboard"
                  aria-label="Share leaderboard"
                >
                  <Share2 className="w-4 h-4" aria-hidden="true" />
                </button>
                <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-xl text-[10px] font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                  <div className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse" />
                  <span>LIVE</span>
                </div>
              </div>
            </div>

            {/* Test / Series Dropdowns */}
            {activeCategory === "test" && (
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-3 shadow-sm">
                <select
                  aria-label="Test"
                  value={selectedTestId || ""}
                  onChange={(e) => setSelectedTestId(e.target.value || null)}
                  className="w-full px-3.5 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">Select a test to view rankings...</option>
                  {testsData.map((test) => (
                    <option
                      key={test._id || test.id}
                      value={test._id || test.id}
                    >
                      {test.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {activeCategory === "series" && (
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-3 shadow-sm">
                <select
                  aria-label="Series"
                  value={selectedSeriesId || ""}
                  onChange={(e) => setSelectedSeriesId(e.target.value || null)}
                  className="w-full px-3.5 py-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl text-xs font-semibold text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
                  <option value="">
                    Select a test series to view rankings...
                  </option>
                  {seriesData.map((series) => (
                    <option
                      key={series._id || series.id}
                      value={series._id || series.id}
                    >
                      {series.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {activeCategory === "performance" && (
              <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl p-1.5 flex gap-1 shadow-sm">
                <button
                  onClick={() => setPerformanceView("fastest")}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition-all ${performanceView === "fastest" ? "bg-indigo-600 text-white shadow-sm" : "text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"}`}
                  title="Fastest solvers by average time per question"
                >
                  <Zap
                    className="w-3.5 h-3.5 text-amber-500"
                    aria-hidden="true"
                  />
                  <Timer className="w-3.5 h-3.5" /> Fastest Performers
                </button>
                <button
                  onClick={() => setPerformanceView("accuracy")}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-bold transition-all ${performanceView === "accuracy" ? "bg-indigo-600 text-white shadow-sm" : "text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700"}`}
                  title="Most accurate solvers by correct-answer rate"
                >
                  <Award
                    className="w-3.5 h-3.5 text-emerald-500"
                    aria-hidden="true"
                  />
                  <Target className="w-3.5 h-3.5" /> Highest Accuracy
                </button>
              </div>
            )}

            {/* Compact Your Position Card */}
            {userRanking && (
              <div className="bg-gradient-to-r from-indigo-600 via-indigo-700 to-purple-700 rounded-2xl p-3 sm:p-4 text-white shadow-md flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 sm:gap-4">
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-white/20 backdrop-blur-md flex items-center justify-center font-black text-xs sm:text-sm text-white shrink-0">
                    #{userRanking.rank}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-white font-bold text-xs sm:text-sm truncate">
                        {userRanking.userName} (You)
                      </span>
                      <span className="bg-white/20 text-white text-[9px] sm:text-[10px] font-extrabold px-1.5 sm:px-2 py-0.5 rounded-full uppercase tracking-wider flex items-center gap-1 shrink-0">
                        <Star
                          className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-amber-300"
                          aria-hidden="true"
                        />
                        Your Standing
                      </span>
                    </div>
                    <p className="text-white/80 text-[11px] sm:text-xs mt-0.5 font-medium truncate">
                      Top{" "}
                      {comparisonStats?.topPercent ??
                        (userRanking?.rank && rankings.length
                          ? Math.max(
                              1,
                              Math.round(
                                (userRanking.rank / rankings.length) * 100,
                              ),
                            )
                          : 100)}
                      % of {rankings.length} aspirants
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 w-full md:w-auto md:flex md:items-center md:gap-4 border-t md:border-t-0 md:border-l border-white/20 pt-2.5 md:pt-0 md:pl-5">
                  <div className="text-center">
                    <span className="block text-[10px] sm:text-xs text-white/70 font-bold uppercase tracking-wider">
                      Score
                    </span>
                    <span
                      className="text-sm sm:text-base font-black text-white"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {userRanking.score} pts
                    </span>
                  </div>
                  <div className="text-center">
                    <span className="block text-[10px] sm:text-xs text-white/70 font-bold uppercase tracking-wider">
                      Accuracy
                    </span>
                    <span
                      className="text-sm sm:text-base font-black text-emerald-300"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {userRanking.accuracy || 0}%
                    </span>
                  </div>
                  <div className="text-center">
                    <span className="block text-[10px] sm:text-xs text-white/70 font-bold uppercase tracking-wider">
                      Time
                    </span>
                    <span
                      className="text-sm sm:text-base font-black text-cyan-200"
                      style={{ fontFamily: "'JetBrains Mono', monospace" }}
                    >
                      {formatTime(userRanking.timeSpentSeconds)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Compact Top 3 Podium Grid */}
            {rankings.length > 0 && activeCategory !== "performance" && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
                {topThree.map((entry, idx) => {
                  const ranks = [
                    {
                      rank: 1,
                      badge: "👑 #1",
                      bg: "from-amber-400 to-amber-500",
                      border:
                        "border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-900/20",
                    },
                    {
                      rank: 2,
                      badge: "🥈 #2",
                      bg: "from-slate-300 to-slate-400",
                      border:
                        "border-slate-300 bg-slate-50/60 dark:bg-gray-800/60",
                    },
                    {
                      rank: 3,
                      badge: "🥉 #3",
                      bg: "from-amber-700 to-orange-800",
                      border:
                        "border-amber-700/20 bg-orange-50/40 dark:bg-orange-900/20",
                    },
                  ][idx] || {
                    rank: idx + 1,
                    badge: `#${idx + 1}`,
                    bg: "from-gray-400 to-gray-500",
                    border:
                      "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800",
                  };

                  return (
                    <div
                      key={entry.userId || idx}
                      className={`rounded-xl sm:rounded-2xl p-3 sm:p-3.5 border shadow-sm flex items-center justify-between gap-2.5 sm:gap-3 ${ranks.border}`}
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br ${ranks.bg} flex items-center justify-center font-black text-xs text-white shadow-sm shrink-0`}
                        >
                          {entry.userName?.charAt(0).toUpperCase() || "—"}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="font-bold text-xs text-gray-900 dark:text-white truncate"
                              title={entry.userName || "—"}
                            >
                              {entry.userName || "—"}
                            </span>
                            <span className="text-[9px] sm:text-[10px] font-extrabold text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/30 px-1.5 py-0.2 rounded flex items-center gap-1 shrink-0">
                              {idx === 0 && (
                                <Crown
                                  className="w-3 h-3 text-amber-600 dark:text-amber-400"
                                  aria-hidden="true"
                                />
                              )}
                              {ranks.badge}
                            </span>
                          </div>
                          <p className="text-[10px] text-gray-500 dark:text-gray-400 font-semibold mt-0.5 truncate">
                            {entry.percentile != null
                              ? `${Number(entry.percentile).toFixed(1)}%ile`
                              : "—"}
                          </p>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          className="block text-xs sm:text-sm font-black text-gray-900 dark:text-white"
                          style={{ fontFamily: "'JetBrains Mono', monospace" }}
                        >
                          {entry.score || 0}{" "}
                          <span className="text-[10px] text-gray-400 dark:text-gray-500 font-normal">
                            pts
                          </span>
                        </span>
                        <span className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                          {entry.accuracy || 0}% acc
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Main Compact Table */}
            <div className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl shadow-sm overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 bg-gray-50/80 dark:bg-gray-800/80 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span className="text-xs font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider">
                    Aspirant Rankings ({filteredRankings.length})
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400 font-medium">
                  <span>
                    Avg:{" "}
                    <strong className="text-gray-900 dark:text-white">
                      {rankings.length > 0
                        ? Math.round(
                            rankings.reduce(
                              (acc, r) => acc + (r.score || 0),
                              0,
                            ) / rankings.length,
                          )
                        : 0}{" "}
                      pts
                    </strong>
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-gray-50/60 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400">
                    <tr>
                      <th className="px-4 py-2.5 text-[10px] font-bold uppercase tracking-wider w-16">
                        Rank
                      </th>
                      <th className="px-4 py-2.5 text-[10px] font-bold uppercase tracking-wider">
                        Aspirant
                      </th>
                      <th className="px-4 py-2.5 text-[10px] font-bold uppercase tracking-wider text-right">
                        Score
                      </th>
                      <th className="px-4 py-2.5 text-[10px] font-bold uppercase tracking-wider text-right hidden sm:table-cell">
                        Time Spent
                      </th>
                      <th className="px-4 py-2.5 text-[10px] font-bold uppercase tracking-wider text-right">
                        Accuracy
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-700 text-xs">
                    {isLoading ? (
                      Array.from({ length: 8 }).map((_, idx) => (
                        <tr
                          key={`lb-skeleton-${idx}`}
                          {...(idx === 0
                            ? {
                                role: "status",
                                "aria-busy": "true",
                                "aria-label": "Loading leaderboard",
                              }
                            : { "aria-hidden": "true" })}
                        >
                          <td className="px-4 py-2.5">
                            {idx === 0 && (
                              <span className="sr-only">
                                Loading leaderboard...
                              </span>
                            )}
                            <div
                              aria-hidden="true"
                              className="w-7 h-7 rounded-lg skeleton-enhanced"
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <div
                                aria-hidden="true"
                                className="w-7 h-7 rounded-lg skeleton-enhanced shrink-0"
                              />
                              <div
                                aria-hidden="true"
                                className="h-3.5 w-28 sm:w-40 rounded skeleton-enhanced"
                              />
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div
                              aria-hidden="true"
                              className="h-3.5 w-12 ml-auto rounded skeleton-enhanced"
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right hidden sm:table-cell">
                            <div
                              aria-hidden="true"
                              className="h-3.5 w-14 ml-auto rounded skeleton-enhanced"
                            />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <div
                              aria-hidden="true"
                              className="h-5 w-12 ml-auto rounded-md skeleton-enhanced"
                            />
                          </td>
                        </tr>
                      ))
                    ) : filteredRankings.length > 0 ? (
                      filteredRankings.map((r, i) => {
                        const isCurrentUser = isMatchingUser(r, user);
                        const rankNum = r.rank || i + 1;
                        return (
                          <tr
                            key={r.userId ?? r.id ?? `${r.userName}-${rankNum}`}
                            className={`hover:bg-gray-50/80 dark:hover:bg-gray-700/80 transition-colors ${isCurrentUser ? "bg-indigo-50/70 dark:bg-indigo-900/30 font-semibold" : ""}`}
                          >
                            <td className="px-4 py-2.5">
                              <span
                                className={`inline-flex items-center justify-center w-7 h-7 rounded-lg text-xs font-bold ${rankNum === 1 ? "bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700" : rankNum === 2 ? "bg-slate-100 dark:bg-gray-700 text-slate-800 dark:text-gray-200 border border-slate-300 dark:border-gray-600" : rankNum === 3 ? "bg-orange-100 dark:bg-orange-900/30 text-amber-900 dark:text-amber-200 border border-orange-200 dark:border-orange-800" : isCurrentUser ? "bg-indigo-600 text-white" : "text-gray-700 dark:text-gray-300"}`}
                                style={{
                                  fontFamily: "'JetBrains Mono', monospace",
                                }}
                              >
                                #{rankNum}
                              </span>
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex items-center gap-2.5">
                                <div
                                  className={`w-7 h-7 rounded-lg bg-gradient-to-br ${getAvatarGradient(r.userName)} flex items-center justify-center font-bold text-[10px] text-white shadow-sm shrink-0`}
                                >
                                  {r.userName?.charAt(0).toUpperCase()}
                                </div>
                                <div className="min-w-0">
                                  <p
                                    title={r.userName}
                                    className={`font-bold text-xs truncate ${isCurrentUser ? "text-indigo-900 dark:text-indigo-200" : "text-gray-900 dark:text-white"}`}
                                  >
                                    {r.userName}
                                    {isCurrentUser && (
                                      <span className="ml-1.5 text-[10px] bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 px-1.5 py-0.2 rounded-full font-bold">
                                        YOU
                                      </span>
                                    )}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td
                              className="px-4 py-2.5 text-right font-bold text-gray-900 dark:text-white"
                              style={{
                                fontFamily: "'JetBrains Mono', monospace",
                              }}
                            >
                              {r.score}
                            </td>
                            <td
                              className="px-4 py-2.5 text-right text-gray-500 dark:text-gray-400 font-medium hidden sm:table-cell"
                              style={{
                                fontFamily: "'JetBrains Mono', monospace",
                              }}
                            >
                              {formatTime(r.timeSpentSeconds)}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <div className="inline-flex items-center gap-1.5 justify-end">
                                <div className="w-10 h-1.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden hidden sm:block">
                                  <div
                                    className="h-full bg-emerald-500 rounded-full"
                                    style={{ width: `${r.accuracy}%` }}
                                  />
                                </div>
                                <span
                                  className="font-bold text-emerald-600 dark:text-emerald-400"
                                  style={{
                                    fontFamily: "'JetBrains Mono', monospace",
                                  }}
                                >
                                  {r.accuracy}%
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td
                          colSpan="5"
                          className="py-8 text-center text-gray-500 dark:text-gray-400"
                        >
                          <Users className="w-8 h-8 text-gray-300 dark:text-gray-500 mx-auto mb-2" />
                          <p className="text-xs font-bold text-gray-700 dark:text-gray-300">
                            No Aspirants Found
                          </p>
                          <p className="text-[11px] text-gray-400 dark:text-gray-500 mt-0.5">
                            Try adjusting your filters or search term
                          </p>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
