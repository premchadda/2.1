import { useState } from "react";
import { Helmet } from "react-helmet-async";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  AnimatedHero,
  Card,
  Badge,
  ScrollReveal,
} from "../../shared/components";
import { api } from "../../shared/lib/dataService";
import {
  ArrowLeft,
  TrendingUp,
  TrendingDown,
  BarChart3,
  PieChart,
  Activity,
  Target,
  Clock,
  Award,
  Brain,
  Zap,
  AlertTriangle,
  CheckCircle,
  BookOpen,
  ChevronRight,
  Sparkles,
} from "lucide-react";
import ExamReadinessGauge from "./components/ExamReadinessGauge";
import RecommendationCard from "../../shared/components/RecommendationCard";

const timeframeOptions = [
  "This Week",
  "This Month",
  "This Quarter",
  "All Time",
];

const TIMEFRAME_MAP = {
  "This Week": "week",
  "This Month": "month",
  "This Quarter": "quarter",
  "All Time": "all",
};

export function PerformanceInsightsPanel({ embedded = false }) {
  const { user } = useAuth();
  const userId = user?.id ?? user?._id;
  const accountKey = userId == null ? null : String(userId);
  const [timeframe, setTimeframe] = useState("This Month");
  const [expandedSection, setExpandedSection] = useState(null);

  const toggleSection = (key) => {
    setExpandedSection(expandedSection === key ? null : key);
  };

  const {
    data: perfData,
    isError: errorPerf,
    isLoading: loadingPerf,
  } = useQuery({
    queryKey: ["intelligence-performance", timeframe, accountKey],
    queryFn: async ({ signal }) => {
      const period = TIMEFRAME_MAP[timeframe] || "month";
      const res = await api.get(
        `/api/intelligence/performance?period=${period}`,
        { signal },
      );
      const data = res.data?.data || {};
      const summary = data.summary || data;
      return {
        ...data,
        totalTests: summary.testCount ?? 0,
        avgAccuracy: summary.overallAccuracy ?? 0,
        avgScore: summary.averageScore ?? 0,
        avgTimePerQuestion: summary.speedPerQuestion ?? 0,
        subjectWise: data.subjectWise || summary.subjectWise || [],
      };
    },
    staleTime: 1000 * 60 * 5,
    enabled: accountKey !== null,
  });

  const {
    data: weakTopics = [],
    isError: errorWeak = false,
    isLoading: loadingWeak,
  } = useQuery({
    queryKey: ["intelligence-weak-topics", 3, 10, accountKey],
    queryFn: async ({ signal }) => {
      const res = await api.get(
        "/api/intelligence/weak-topics?minAttempts=3&limit=10",
        { signal },
      );
      return res.data?.data || [];
    },
    staleTime: 1000 * 60 * 5,
    enabled: accountKey !== null,
  });

  const {
    data: recommendations = [],
    isError: errorRecs = false,
    isLoading: loadingRecs,
  } = useQuery({
    queryKey: ["intelligence-recommendations", "insights", 6, accountKey],
    queryFn: async ({ signal }) => {
      const res = await api.get("/api/intelligence/recommendations?limit=6", {
        signal,
      });
      return res.data?.data || [];
    },
    staleTime: 1000 * 60 * 5,
    enabled: accountKey !== null,
  });

  const { data: streakData, isLoading: loadingStreak } = useQuery({
    queryKey: ["intelligence-streak", accountKey],
    queryFn: async ({ signal }) => {
      const res = await api.get("/api/intelligence/streak", { signal });
      const data = res.data?.data || {};
      return {
        current: data.currentStreak ?? 0,
        longest: data.bestStreak ?? 0,
      };
    },
    staleTime: 1000 * 60 * 5,
    enabled: accountKey !== null,
  });

  const overviewStats = [
    {
      label: "Tests Taken",
      value: perfData?.totalTests ?? 0,
      change: perfData?.testsChange
        ? `${perfData.testsChange > 0 ? "+" : ""}${perfData.testsChange}`
        : null,
      trend: perfData?.testsChange >= 0 ? "up" : "down",
      icon: BookOpen,
      color: "text-blue-500",
      bg: "bg-blue-50 dark:bg-blue-900/20",
    },
    {
      label: "Avg. Accuracy",
      value: `${perfData?.avgAccuracy ?? 0}%`,
      change: perfData?.accuracyChange
        ? `${perfData.accuracyChange > 0 ? "+" : ""}${perfData.accuracyChange}%`
        : null,
      trend: perfData?.accuracyChange >= 0 ? "up" : "down",
      icon: Target,
      color: "text-green-500",
      bg: "bg-green-50 dark:bg-green-900/20",
    },
    {
      label: "Avg. Score",
      value: perfData?.avgScore?.toFixed(1) ?? "0.0",
      change: perfData?.scoreChange
        ? `${perfData.scoreChange > 0 ? "+" : ""}${perfData.scoreChange}`
        : null,
      trend: perfData?.scoreChange >= 0 ? "up" : "down",
      icon: Award,
      color: "text-purple-500",
      bg: "bg-purple-50 dark:bg-purple-900/20",
    },
    {
      label: "Time Spent",
      value: `${
        perfData?.totalHours ??
        (perfData?.totalTimeSpent
          ? parseFloat((Number(perfData.totalTimeSpent) / 3600).toFixed(1))
          : 0)
      }h`,
      change: perfData?.hoursChange
        ? `${perfData.hoursChange > 0 ? "+" : ""}${perfData.hoursChange}h`
        : null,
      trend: perfData?.hoursChange >= 0 ? "up" : "down",
      icon: Clock,
      color: "text-orange-500",
      bg: "bg-orange-50 dark:bg-orange-900/20",
    },
    {
      label: "Streak",
      value: `${streakData?.current ?? 0} days`,
      change: streakData?.longest ? `Best: ${streakData.longest}` : null,
      trend: "neutral",
      icon: Zap,
      color: "text-amber-500",
      bg: "bg-amber-50 dark:bg-amber-900/20",
    },
    {
      label: "Rank",
      value: perfData?.rank ? `#${perfData.rank}` : "—",
      change: perfData?.rankChange
        ? `${perfData.rankChange > 0 ? "+" : ""}${perfData.rankChange}`
        : null,
      trend: perfData?.rankChange >= 0 ? "up" : "down",
      icon: Award,
      color: "text-indigo-500",
      bg: "bg-indigo-50 dark:bg-indigo-900/20",
    },
  ];

  const subjectBreakdown = (perfData?.subjectWise || []).map((s) => ({
    name: s.name,
    accuracy: s.accuracy || 0,
    tests: s.attempted || 0,
    trend: (s.accuracy || 0) >= (s.prevAccuracy || 0) ? "up" : "down",
    color: s.color || "from-indigo-400 to-indigo-600",
  }));

  const weakAreas = weakTopics.map((t) => ({
    topic: t.topic || t.name,
    subject: t.subject,
    attempts: t.attempts || 0,
    accuracy: t.accuracy || 0,
    priority: (t.accuracy || 0) < 40 ? "high" : "medium",
  }));

  const recList = Array.isArray(recommendations)
    ? recommendations
    : recommendations?.dashboardSuggestions ||
      recommendations?.recommendedTests ||
      [];

  const recs = recList.map((r) => ({
    icon: r.icon || Brain,
    title: r.title || r.recommendation || (r.topic ? `Improve ${r.topic}` : ""),
    message: r.message || r.desc || r.reason || "",
    reason: r.reason || "",
    desc: r.description || r.reason || r.desc || "",
    action: r.actionLabel || "Practice Now",
    route: r.route || r.actionUrl || "/test-series",
    severity: r.severity || "medium",
  }));

  return (
    <div
      className={
        embedded
          ? "space-y-4"
          : "min-h-screen bg-gray-50 dark:bg-gray-900 pb-24 md:pb-8"
      }
    >
      {!embedded && (
        <>
          <Helmet>
            <title>Performance Insights | Trstprep</title>
            <meta
              name="description"
              content="Detailed performance breakdown, exam readiness cutoff predictor, weak areas, and AI-powered study recommendations."
            />
          </Helmet>

          <AnimatedHero pageType="analysis" compact>
            <div className="flex items-center gap-3">
              <Link
                to="/dashboard"
                aria-label="Back to Dashboard"
                className="min-w-[40px] min-h-[40px] w-10 h-10 flex items-center justify-center rounded-xl bg-white/15 dark:bg-white/10 hover:bg-white/25 dark:hover:bg-white/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 shrink-0"
              >
                <ArrowLeft className="w-5 h-5 text-white" aria-hidden="true" />
              </Link>
              <div className="min-w-0">
                <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold text-white">
                  Performance Insights
                </h1>
                <p className="text-blue-100 text-xs sm:text-sm mt-0.5 sm:mt-1">
                  Detailed analysis of your preparation progress
                </p>
              </div>
            </div>
          </AnimatedHero>
        </>
      )}

      <div
        className={
          embedded
            ? "relative z-10"
            : "max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 -mt-4 relative z-20"
        }
      >
        {/* Timeframe Filter */}
        <ScrollReveal>
          <Card variant="elevated" size="md" className="mb-5 sm:mb-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <BarChart3
                  className="w-5 h-5 text-brand-start shrink-0"
                  aria-hidden="true"
                />
                <span className="font-semibold text-gray-900 dark:text-white">
                  Overview
                </span>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {timeframeOptions.map((tf) => (
                  <button
                    key={tf}
                    type="button"
                    aria-pressed={timeframe === tf}
                    onClick={() => setTimeframe(tf)}
                    className={`min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-start ${
                      timeframe === tf
                        ? "bg-brand-start text-white"
                        : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                    }`}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>
          </Card>
        </ScrollReveal>

        {/* Candidate Exam Readiness & Cutoff Predictor (Wave 19) */}
        <ScrollReveal>
          <ExamReadinessGauge
            className="mb-5 sm:mb-6"
            category={user?.category}
            userId={user?.id ?? user?._id}
          />
        </ScrollReveal>

        {(errorPerf || errorWeak || errorRecs) && (
          <Card
            variant="elevated"
            size="md"
            className="mb-5 sm:mb-6 border-red-200 dark:border-red-800"
          >
            <div
              role="alert"
              className="flex items-start gap-3 bg-red-50 dark:bg-red-900/10 rounded-xl p-3"
            >
              <AlertTriangle
                className="w-5 h-5 text-red-500 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-sm font-bold text-red-700 dark:text-red-300">
                  Some insights failed to load
                </p>
                <ul className="text-xs text-red-600 dark:text-red-400 mt-1 space-y-0.5 list-disc list-inside">
                  {errorPerf && (
                    <li>Performance overview is temporarily unavailable.</li>
                  )}
                  {errorWeak && (
                    <li>Weak-area analysis is temporarily unavailable.</li>
                  )}
                  {errorRecs && (
                    <li>AI recommendations are temporarily unavailable.</li>
                  )}
                </ul>
              </div>
            </div>
          </Card>
        )}

        {/* Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4 mb-5 sm:mb-6">
          {overviewStats.map((stat, i) => (
            <ScrollReveal key={stat.label} delay={i * 0.03}>
              <Card
                variant="elevated"
                size="md"
                hover
                style={{ "--card-index": i }}
                className="card-enter h-full motion-reduce:transition-none"
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div
                    className={`w-8 h-8 rounded-lg ${stat.bg} flex items-center justify-center shrink-0`}
                  >
                    <stat.icon
                      className={`w-4 h-4 ${stat.color}`}
                      aria-hidden="true"
                    />
                  </div>
                  {stat.change && (
                    <span
                      className={`text-xs font-medium font-mono tabular-nums ${stat.trend === "up" ? "text-green-600 dark:text-green-400" : stat.trend === "down" ? "text-red-600 dark:text-red-400" : "text-gray-500 dark:text-slate-400"}`}
                    >
                      {stat.trend === "up" && (
                        <TrendingUp
                          className="w-3 h-3 inline mr-0.5"
                          aria-hidden="true"
                        />
                      )}
                      {stat.trend === "down" && (
                        <TrendingDown
                          className="w-3 h-3 inline mr-0.5"
                          aria-hidden="true"
                        />
                      )}
                      {stat.change}
                    </span>
                  )}
                </div>
                <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white font-mono tabular-nums">
                  {(stat.label === "Streak" ? loadingStreak : loadingPerf) ? (
                    <span
                      role="status"
                      aria-busy="true"
                      aria-label={`Loading ${stat.label}`}
                      className="inline-block w-12 h-6 rounded skeleton-enhanced align-middle"
                    />
                  ) : (
                    stat.value
                  )}
                </p>
                <p className="text-xs text-gray-500 dark:text-slate-400">
                  {stat.label}
                </p>
              </Card>
            </ScrollReveal>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 mb-5 sm:mb-6">
          {/* Subject Breakdown */}
          <div className="lg:col-span-7">
            <ScrollReveal>
              <Card variant="elevated" className="h-full">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <PieChart
                      className="w-4 h-4 text-brand-start shrink-0"
                      aria-hidden="true"
                    />
                    Subject-wise Performance
                  </h2>
                </div>
                {loadingPerf ? (
                  <LoadingPlaceholder variant="subjects" />
                ) : subjectBreakdown.length > 0 ? (
                  <div className="space-y-4">
                    {subjectBreakdown.map((subject, idx) => (
                      <div
                        key={subject.name}
                        style={{ "--card-index": idx }}
                        className="card-enter"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-sm font-medium text-gray-700 dark:text-gray-200 truncate">
                              {subject.name}
                            </span>
                            <span className="text-xs text-gray-500 dark:text-slate-400 font-mono tabular-nums shrink-0">
                              ({subject.tests} tests)
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`text-sm font-bold font-mono tabular-nums ${subject.accuracy >= 70 ? "text-green-600 dark:text-green-400" : subject.accuracy >= 50 ? "text-amber-600 dark:text-amber-400" : "text-red-600 dark:text-red-400"}`}
                            >
                              {subject.accuracy}%
                            </span>
                            {subject.trend === "up" ? (
                              <TrendingUp
                                className="w-3.5 h-3.5 text-green-500"
                                aria-hidden="true"
                              />
                            ) : (
                              <TrendingDown
                                className="w-3.5 h-3.5 text-red-500"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                        </div>
                        <div className="h-2 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full bg-gradient-to-r ${subject.color} transition-all duration-500 motion-reduce:transition-none`}
                            style={{ width: `${subject.accuracy}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyHint
                    icon={PieChart}
                    message="Complete tests to see subject-wise performance"
                  />
                )}
              </Card>
            </ScrollReveal>
          </div>

          {/* Weak Areas */}
          <div className="lg:col-span-5">
            <ScrollReveal delay={0.1}>
              <Card variant="elevated" className="h-full">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <AlertTriangle
                      className="w-4 h-4 text-red-500 shrink-0"
                      aria-hidden="true"
                    />
                    Areas to Improve
                  </h3>
                </div>
                {loadingWeak ? (
                  <LoadingPlaceholder variant="weak" />
                ) : weakAreas.length > 0 ? (
                  <div className="space-y-3">
                    {weakAreas.map((area, idx) => (
                      <div
                        key={area.topic}
                        style={{ "--card-index": idx }}
                        className="card-enter p-3 bg-red-50 dark:bg-red-900/15 rounded-xl border border-red-100 dark:border-red-800/70"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className="font-medium text-sm text-gray-900 dark:text-white break-words">
                            {area.topic}
                          </span>
                          <Badge
                            variant={
                              area.priority === "high" ? "error" : "warning"
                            }
                            size="xs"
                          >
                            {area.priority}
                          </Badge>
                        </div>
                        <p className="text-xs text-gray-600 dark:text-slate-400 mb-2 font-mono tabular-nums">
                          {area.subject} · {area.attempts} attempts
                        </p>
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-red-500 rounded-full transition-all motion-reduce:transition-none"
                              style={{ width: `${area.accuracy}%` }}
                            />
                          </div>
                          <span className="text-xs font-bold text-red-600 dark:text-red-400 font-mono tabular-nums">
                            {area.accuracy}%
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8">
                    <CheckCircle
                      className="w-10 h-10 text-green-400 dark:text-green-500 mx-auto mb-2"
                      aria-hidden="true"
                    />
                    <p className="text-sm text-gray-500 dark:text-slate-400">
                      No weak areas detected. Keep practicing!
                    </p>
                  </div>
                )}
              </Card>
            </ScrollReveal>
          </div>
        </div>

        {/* AI Recommendations */}
        <ScrollReveal delay={0.15}>
          <Card variant="elevated" className="mb-5 sm:mb-6">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <Sparkles
                  className="w-5 h-5 text-amber-500 shrink-0"
                  aria-hidden="true"
                />
                <h3 className="font-bold text-gray-900 dark:text-white">
                  Smart Recommendations
                </h3>
                <Badge variant="primary" size="xs">
                  AI-Powered
                </Badge>
              </div>
              <p className="text-xs text-gray-500 dark:text-slate-400 w-full sm:w-auto">
                Why we recommend: each card cites the accuracy and attempt data
                behind it.
              </p>
            </div>
            {loadingRecs ? (
              <LoadingPlaceholder variant="recs" />
            ) : recs.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {recs.map((rec) => (
                  <RecommendationCard
                    key={rec.title}
                    icon={rec.icon}
                    title={rec.title}
                    message={rec.message}
                    reason={rec.reason || rec.desc}
                    action={rec.route}
                    actionLabel={rec.action}
                    severity={rec.severity}
                    route={rec.route}
                  />
                ))}
              </div>
            ) : (
              <EmptyHint
                icon={Sparkles}
                message="Complete more tests to unlock AI recommendations"
              />
            )}
          </Card>
        </ScrollReveal>

        {/* Accordion Details */}
        <ScrollReveal delay={0.2}>
          <Card variant="elevated" className="mb-6 p-0 sm:p-2 overflow-hidden">
            {[
              {
                key: "accuracy",
                icon: Target,
                title: "Accuracy Trends",
                content:
                  perfData?.accuracyTrend ||
                  `Your accuracy is ${perfData?.avgAccuracy || 0}%. ${perfData?.avgAccuracy >= 70 ? "Great work — maintain consistency." : "Focus on weak areas to improve."}`,
              },
              {
                key: "speed",
                icon: Clock,
                title: "Speed Analysis",
                content:
                  perfData?.speedAnalysis ||
                  `Average time per question: ${perfData?.avgTimePerQuestion || 0}s. ${perfData?.avgTimePerQuestion > 60 ? "Practice speed drills to reduce time." : "Good speed — keep it up."}`,
              },
              {
                key: "consistency",
                icon: Activity,
                title: "Consistency Score",
                content:
                  perfData?.consistencyNote ||
                  `Your current streak is ${streakData?.current || 0} days (best: ${streakData?.longest || 0}). Attempt tests regularly to build momentum.`,
              },
            ].map((section) => {
              const isOpen = expandedSection === section.key;
              return (
                <div
                  key={section.key}
                  className="border-b border-gray-100 dark:border-gray-700 last:border-b-0"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`insight-panel-${section.key}`}
                    onClick={() => toggleSection(section.key)}
                    className="w-full min-h-[44px] flex items-center justify-between p-4 hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-start"
                  >
                    <div className="flex items-center gap-3">
                      <section.icon
                        className="w-4 h-4 text-brand-start shrink-0"
                        aria-hidden="true"
                      />
                      <span className="font-medium text-gray-900 dark:text-white text-sm">
                        {section.title}
                      </span>
                    </div>
                    <ChevronRight
                      className={`w-4 h-4 text-gray-400 dark:text-slate-400 transition-transform motion-reduce:transition-none ${isOpen ? "rotate-90" : ""}`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div
                      id={`insight-panel-${section.key}`}
                      className="px-4 pb-4 text-sm text-gray-600 dark:text-slate-300 pl-11 animate-fadeIn motion-reduce:animate-none"
                    >
                      {section.content}
                    </div>
                  )}
                </div>
              );
            })}
          </Card>
        </ScrollReveal>
      </div>
    </div>
  );
}

function LoadingPlaceholder({ variant = "subjects" }) {
  if (variant === "recs") {
    return (
      <div
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
        role="status"
        aria-busy="true"
        aria-label="Loading recommendations"
      >
        <span className="sr-only">Loading recommendations...</span>
        {[1, 2, 3].map((item) => (
          <div
            key={item}
            aria-hidden="true"
            className="p-4 rounded-xl border border-gray-100 dark:border-gray-700/70 space-y-2.5"
          >
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg skeleton-enhanced shrink-0" />
              <div className="h-4 w-32 rounded skeleton-enhanced" />
            </div>
            <div className="h-3 w-full rounded skeleton-enhanced" />
            <div className="h-3 w-4/5 rounded skeleton-enhanced" />
            <div className="h-7 w-24 rounded-lg skeleton-enhanced pt-1" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === "weak") {
    return (
      <div
        className="space-y-3"
        role="status"
        aria-busy="true"
        aria-label="Loading areas to improve"
      >
        <span className="sr-only">Loading weak areas...</span>
        {[1, 2, 3].map((item) => (
          <div
            key={item}
            aria-hidden="true"
            className="p-3 rounded-xl border border-gray-100 dark:border-gray-700/70 space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="h-4 w-36 rounded skeleton-enhanced" />
              <div className="h-4 w-14 rounded-full skeleton-enhanced" />
            </div>
            <div className="h-3 w-28 rounded skeleton-enhanced" />
            <div className="h-1.5 w-full rounded-full skeleton-enhanced" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="space-y-4"
      role="status"
      aria-busy="true"
      aria-label="Loading performance breakdown"
    >
      <span className="sr-only">Loading performance breakdown...</span>
      {[1, 2, 3, 4].map((row) => (
        <div key={row} aria-hidden="true" className="space-y-1.5">
          <div className="flex items-center justify-between">
            <div className="h-3.5 w-36 rounded skeleton-enhanced" />
            <div className="h-3.5 w-10 rounded skeleton-enhanced" />
          </div>
          <div className="h-2 w-full rounded-full skeleton-enhanced" />
        </div>
      ))}
    </div>
  );
}

function EmptyHint({ icon: Icon, message }) {
  return (
    <div className="text-center py-8">
      <Icon
        className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-3"
        aria-hidden="true"
      />
      <p className="text-sm text-gray-500 dark:text-slate-400">{message}</p>
      <Link
        to="/test-series"
        className="mt-3 inline-flex items-center min-h-[40px] px-3 rounded-lg text-brand-start font-bold text-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-start"
      >
        Start practicing →
      </Link>
    </div>
  );
}

function PerformanceInsights() {
  return <PerformanceInsightsPanel embedded={false} />;
}

export default PerformanceInsights;
