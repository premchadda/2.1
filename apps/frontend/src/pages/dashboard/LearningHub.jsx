import { useState, useEffect, useCallback, useRef } from "react";
import { Helmet } from "react-helmet-async";
import { Link, useSearchParams } from "react-router-dom";
import {
  Sparkles,
  TrendingUp,
  Brain,
  Target,
  Zap,
  Bookmark,
  Trophy,
  BarChart3,
  Clock,
  CheckCircle2,
  ChevronRight,
  Compass,
  Flame,
  Layers,
  ShieldCheck,
  ArrowUpRight,
} from "lucide-react";
import { AIStudyPlannerPanel } from "./AIStudyPlanner";
import { PerformanceInsightsPanel } from "./PerformanceInsights";
import { SpacedRepetitionPanel } from "../study/SpacedRepetition";

const VALID_TABS = new Set(["planner", "insights", "revision"]);

const TAB_CONFIG = [
  {
    id: "planner",
    label: "AI Study Planner",
    shortLabel: "Planner",
    Icon: Sparkles,
    badge: "Weekly Plan",
    title: "Adaptive Study Plan",
    desc: "Structured weekly schedule with weak-topic slots and live AI Mentor chat.",
    accent:
      "text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/60 border-purple-200/70 dark:border-purple-800/60",
    activeRing:
      "border-purple-400 dark:border-purple-500 ring-2 ring-purple-500/15 shadow-md shadow-purple-500/5",
    topBar: "from-purple-500 via-fuchsia-500 to-indigo-500",
    dot: "bg-purple-500",
  },
  {
    id: "insights",
    label: "Performance Insights",
    shortLabel: "Insights",
    Icon: TrendingUp,
    badge: "Diagnostics",
    title: "Explainable Analytics",
    desc: "Exam readiness gauge, subject accuracy breakdown, weak areas, and AI suggestions.",
    accent:
      "text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 border-indigo-200/70 dark:border-indigo-800/60",
    activeRing:
      "border-indigo-400 dark:border-indigo-500 ring-2 ring-indigo-500/15 shadow-md shadow-indigo-500/5",
    topBar: "from-indigo-500 via-sky-500 to-cyan-500",
    dot: "bg-indigo-500",
  },
  {
    id: "revision",
    label: "Spaced Repetition",
    shortLabel: "Revision",
    Icon: Brain,
    badge: "SM-2 Recall",
    title: "Memory Retention",
    desc: "Active-recall flashcards with priority tiers and keyboard shortcuts (Space / 1 / 2).",
    accent:
      "text-violet-600 dark:text-violet-400 bg-violet-50 dark:bg-violet-950/60 border-violet-200/70 dark:border-violet-800/60",
    activeRing:
      "border-violet-400 dark:border-violet-500 ring-2 ring-violet-500/15 shadow-md shadow-violet-500/5",
    topBar: "from-violet-500 via-purple-500 to-rose-500",
    dot: "bg-violet-500",
  },
];

const TOOLKIT_CARDS = [
  {
    Icon: Clock,
    title: "Speed vs. Accuracy Check",
    eyebrow: "Error Diagnosis",
    desc: "Separate speed traps (fast & wrong) from careful errors (slow & wrong) to protect negative marks.",
    cta: "Open Analysis",
    to: "/analysis",
    iconClass:
      "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 border border-amber-200/60 dark:border-amber-800/50",
    hoverAccent: "from-amber-400 to-orange-500",
  },
  {
    Icon: Layers,
    title: "Daily Retention Loop",
    eyebrow: "Recommended Flow",
    desc: "1. Clear due flashcards  ·  2. Drill your weakest topic  ·  3. Attempt one timed section.",
    cta: "Start Practice Lab",
    to: "/practice",
    iconClass:
      "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/60 dark:border-emerald-800/50",
    hoverAccent: "from-emerald-400 to-teal-500",
  },
  {
    Icon: Bookmark,
    title: "Saved Questions & Notes",
    eyebrow: "Quick Revision",
    desc: "Revisit bookmarked tough problems, formulas, and explanations before your next full mock.",
    cta: "View Bookmarks",
    to: "/bookmarks",
    iconClass:
      "text-sky-600 dark:text-sky-400 bg-sky-50 dark:bg-sky-950/60 border border-sky-200/60 dark:border-sky-800/50",
    hoverAccent: "from-sky-400 to-indigo-500",
  },
  {
    Icon: Trophy,
    title: "Peer Benchmarking",
    eyebrow: "Rank & Consistency",
    desc: "Track your study streak and compare overall mock performance with active aspirants.",
    cta: "View Leaderboard",
    to: "/leaderboard",
    iconClass:
      "text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/60 border border-rose-200/60 dark:border-rose-800/50",
    hoverAccent: "from-rose-400 to-pink-500",
  },
];

const META_BY_TAB = {
  planner: {
    title: "AI Study Planner | AI Learning Hub | Trstprep",
    desc: "Build a personalized weekly study schedule with AI recommendations, weak-topic drills, and live mentor chat.",
  },
  insights: {
    title: "Performance Insights | AI Learning Hub | Trstprep",
    desc: "Detailed performance breakdown, exam readiness gauge, weak areas, and AI-powered study recommendations.",
  },
  revision: {
    title: "Spaced Repetition | AI Learning Hub | Trstprep",
    desc: "Smart active recall with spaced repetition — review questions at optimal cognitive intervals.",
  },
};

export function LearningHubSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading AI Learning Hub"
      className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-20 md:pb-8"
    >
      <span className="sr-only">Loading AI Learning Hub...</span>
      <div className="bg-white dark:bg-slate-900 border-b border-gray-200/80 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 py-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2.5">
              <div className="h-5 w-44 rounded-full skeleton-enhanced" />
              <div className="h-8 w-56 rounded-lg skeleton-enhanced" />
              <div className="h-4 w-96 max-w-full rounded skeleton-enhanced" />
            </div>
            <div className="flex gap-2">
              <div className="h-9 w-28 rounded-lg skeleton-enhanced" />
              <div className="h-9 w-28 rounded-lg skeleton-enhanced" />
              <div className="h-9 w-24 rounded-lg skeleton-enhanced" />
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {[0, 1, 2].map((i) => (
              <div
                key={`hub-tab-skel-${i}`}
                className="p-3.5 rounded-xl border border-gray-200/80 dark:border-slate-800 space-y-2.5"
              >
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg skeleton-enhanced" />
                  <div className="space-y-1.5 flex-1">
                    <div className="h-3.5 w-28 rounded skeleton-enhanced" />
                    <div className="h-2.5 w-16 rounded skeleton-enhanced" />
                  </div>
                </div>
                <div className="h-3 w-full rounded skeleton-enhanced" />
                <div className="h-3 w-4/5 rounded skeleton-enhanced" />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="max-w-7xl mx-auto px-4 py-5 space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={`hub-kpi-skel-${i}`}
              className="h-24 rounded-xl skeleton-enhanced"
            />
          ))}
        </div>
        <div className="h-72 rounded-xl skeleton-enhanced" />
      </div>
    </div>
  );
}

export default function LearningHub({ defaultTab = "planner" }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get("tab");
  const initialTab = VALID_TABS.has(urlTab) ? urlTab : defaultTab;

  const [activeTab, setActiveTab] = useState(initialTab);
  const [tabTransitioning, setTabTransitioning] = useState(false);
  const transitionTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current) clearTimeout(transitionTimerRef.current);
    };
  }, []);

  // Sync tab when navigating directly between /dashboard/ai-planner, /dashboard/insights, /spaced-repetition
  useEffect(() => {
    const paramTab = searchParams.get("tab");
    if (VALID_TABS.has(paramTab)) {
      setActiveTab(paramTab);
    } else {
      setActiveTab(defaultTab);
    }
  }, [defaultTab, searchParams]);

  const handleTabChange = useCallback(
    (tabId) => {
      if (tabId === activeTab) return;
      setActiveTab(tabId);
      setTabTransitioning(true);
      if (transitionTimerRef.current) clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = setTimeout(() => {
        setTabTransitioning(false);
      }, 280);

      const next = new URLSearchParams(searchParams);
      if (tabId === defaultTab) {
        next.delete("tab");
      } else {
        next.set("tab", tabId);
      }
      setSearchParams(next, { replace: true });
    },
    [activeTab, defaultTab, searchParams, setSearchParams],
  );

  const meta = META_BY_TAB[activeTab] || META_BY_TAB.planner;
  const activeConfig =
    TAB_CONFIG.find((t) => t.id === activeTab) || TAB_CONFIG[0];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 pb-20 md:pb-8">
      <Helmet>
        <title>{meta.title}</title>
        <meta name="description" content={meta.desc} />
      </Helmet>

      {/* Ambient Unified Workspace Header */}
      <section className="relative overflow-hidden bg-white dark:bg-slate-900 border-b border-gray-200/80 dark:border-slate-800">
        {/* Subtle decorative ambient orbs */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-indigo-400/10 dark:bg-indigo-500/10 blur-3xl animate-float motion-reduce:animate-none"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 left-1/4 w-72 h-72 rounded-full bg-purple-400/10 dark:bg-purple-500/10 blur-3xl animate-pulse-subtle motion-reduce:animate-none"
        />

        <div className="relative z-10 max-w-7xl mx-auto px-4 py-4 sm:py-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="min-w-0 animate-fade-in motion-reduce:animate-none">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gradient-to-r from-indigo-50 to-purple-50 dark:from-indigo-950/70 dark:to-purple-950/70 border border-indigo-200/70 dark:border-indigo-800/60 text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300 mb-2">
                <Compass className="w-3 h-3" aria-hidden="true" />
                Adaptive Learning Workspace
              </div>
              <h1 className="text-xl sm:text-2xl lg:text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white">
                AI Learning Hub
              </h1>
              <p className="text-xs sm:text-sm text-gray-600 dark:text-slate-400 mt-1 max-w-2xl">
                Plan your week, diagnose weak spots, and lock concepts into
                long-term memory — all connected in one dashboard.
              </p>
            </div>

            {/* Quick Action Pills */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                to="/practice"
                className="animate-shine motion-reduce:after:hidden min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white text-xs font-semibold shadow-sm hover:shadow-md hover:-translate-y-0.5 transition-all motion-reduce:transition-none motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                Practice Lab
              </Link>
              <Link
                to="/test-series"
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-800 dark:text-slate-200 text-xs font-semibold hover:-translate-y-0.5 transition-all motion-reduce:transition-none motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Target className="w-3.5 h-3.5" aria-hidden="true" />
                Mock Tests
              </Link>
              <Link
                to="/bookmarks"
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gray-100 dark:bg-slate-800 hover:bg-gray-200 dark:hover:bg-slate-700 text-gray-800 dark:text-slate-200 text-xs font-semibold hover:-translate-y-0.5 transition-all motion-reduce:transition-none motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              >
                <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
                Saved Qs
              </Link>
            </div>
          </div>

          {/* Interactive 3-Pillar Cycle Cards (also act as Tab Switchers) */}
          <div
            role="tablist"
            aria-label="AI Learning Hub sections"
            className="grid grid-cols-1 md:grid-cols-3 gap-3"
          >
            {TAB_CONFIG.map(
              (
                {
                  id,
                  label,
                  Icon,
                  badge,
                  title,
                  desc,
                  accent,
                  activeRing,
                  topBar,
                  dot,
                },
                idx,
              ) => {
                const isActive = activeTab === id;
                return (
                  <button
                    key={id}
                    id={`hub-tab-${id}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-controls={`hub-panel-${id}`}
                    style={{ "--card-index": idx }}
                    onClick={() => handleTabChange(id)}
                    className={`group relative overflow-hidden text-left p-3.5 rounded-xl border card-enter hover:-translate-y-0.5 transition-all duration-200 motion-reduce:transition-none motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                      isActive
                        ? `bg-white dark:bg-slate-900 ${activeRing}`
                        : "bg-slate-50/80 dark:bg-slate-800/40 border-gray-200/80 dark:border-slate-800 hover:bg-white dark:hover:bg-slate-800/70 hover:border-gray-300 dark:hover:border-slate-700"
                    }`}
                  >
                    {/* Animated gradient top accent bar */}
                    <span
                      aria-hidden="true"
                      className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${topBar} origin-left transition-transform duration-300 motion-reduce:transition-none ${
                        isActive
                          ? "scale-x-100"
                          : "scale-x-0 group-hover:scale-x-100"
                      }`}
                    />
                    <div className="flex items-start justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100 ${accent}`}
                        >
                          <Icon className="w-4 h-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-xs sm:text-sm font-bold text-gray-900 dark:text-white truncate">
                            {isActive && (
                              <span
                                aria-hidden="true"
                                className={`w-1.5 h-1.5 rounded-full ${dot} animate-pulse motion-reduce:animate-none shrink-0`}
                              />
                            )}
                            <span className="truncate">{label}</span>
                          </div>
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 dark:text-slate-400">
                            {badge}
                          </div>
                        </div>
                      </div>
                      {isActive ? (
                        <CheckCircle2
                          className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      ) : (
                        <ArrowUpRight
                          className="w-3.5 h-3.5 text-gray-300 dark:text-slate-600 group-hover:text-indigo-500 dark:group-hover:text-indigo-400 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all motion-reduce:transition-none shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <p className="text-[11px] sm:text-xs text-gray-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                      <span className="font-semibold text-gray-700 dark:text-slate-300">
                        {title}:
                      </span>{" "}
                      {desc}
                    </p>
                  </button>
                );
              },
            )}
          </div>
        </div>

        {/* Slim animated tab-switch progress shimmer bar */}
        <div
          aria-hidden="true"
          className="h-0.5 w-full overflow-hidden bg-transparent"
        >
          {tabTransitioning && (
            <div
              className={`h-full w-full bg-gradient-to-r ${activeConfig.topBar} animate-shimmer motion-reduce:animate-none`}
            />
          )}
        </div>
      </section>

      {/* Main Active Workspace Panel */}
      <main className="max-w-7xl mx-auto px-4 py-5 space-y-6">
        <div
          key={activeTab}
          className="animate-fade-in motion-reduce:animate-none"
        >
          {activeTab === "planner" && (
            <section
              id="hub-panel-planner"
              role="tabpanel"
              aria-labelledby="hub-tab-planner"
            >
              <AIStudyPlannerPanel embedded />
            </section>
          )}

          {activeTab === "insights" && (
            <section
              id="hub-panel-insights"
              role="tabpanel"
              aria-labelledby="hub-tab-insights"
            >
              <PerformanceInsightsPanel embedded />
            </section>
          )}

          {activeTab === "revision" && (
            <section
              id="hub-panel-revision"
              role="tabpanel"
              aria-labelledby="hub-tab-revision"
            >
              <SpacedRepetitionPanel embedded />
            </section>
          )}
        </div>

        {/* Smart Study Playbook & Action Cards */}
        <section
          aria-labelledby="smart-toolkit-heading"
          className="pt-2 space-y-3.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3
                className="w-4 h-4 text-indigo-600 dark:text-indigo-400"
                aria-hidden="true"
              />
              <h2
                id="smart-toolkit-heading"
                className="text-base sm:text-lg font-bold text-gray-900 dark:text-white"
              >
                Smart Study Toolkit
              </h2>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-gray-500 dark:text-slate-400">
              <Flame
                className="w-3.5 h-3.5 text-amber-500 animate-pulse-subtle motion-reduce:animate-none"
                aria-hidden="true"
              />
              Built for consistent score growth
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {TOOLKIT_CARDS.map(
              (
                { Icon, title, eyebrow, desc, cta, to, iconClass, hoverAccent },
                idx,
              ) => (
                <Link
                  key={title}
                  to={to}
                  style={{ "--card-index": idx }}
                  className="group relative overflow-hidden bg-white dark:bg-slate-900 border border-gray-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700/70 rounded-xl p-4 shadow-sm hover:shadow-md hover:-translate-y-0.5 flex flex-col transition-all duration-200 motion-reduce:transition-none motion-reduce:hover:translate-y-0 card-enter focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r ${hoverAccent} origin-left scale-x-0 group-hover:scale-x-100 transition-transform duration-300 motion-reduce:transition-none`}
                  />
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-110 motion-reduce:transition-none motion-reduce:group-hover:scale-100 ${iconClass}`}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider text-gray-400 dark:text-slate-500">
                      {eyebrow}
                    </span>
                  </div>
                  <h3 className="text-sm font-bold text-gray-900 dark:text-white mb-1 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors motion-reduce:transition-none">
                    {title}
                  </h3>
                  <p className="text-xs text-gray-600 dark:text-slate-400 leading-relaxed mb-3 flex-1">
                    {desc}
                  </p>
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 pt-2.5 border-t border-gray-100 dark:border-slate-800">
                    {cta}
                    <ChevronRight
                      className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform motion-reduce:transition-none"
                      aria-hidden="true"
                    />
                  </span>
                </Link>
              ),
            )}
          </div>
        </section>

        {/* Explainable Recommendations Promise Banner */}
        <section className="relative overflow-hidden rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-purple-700 dark:from-indigo-950 dark:via-slate-900 dark:to-purple-950 border border-indigo-500/30 p-4 sm:p-5 text-white shadow-sm">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 -top-12 w-48 h-48 rounded-full bg-white/10 blur-3xl animate-pulse-subtle motion-reduce:animate-none"
          />
          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0 animate-pulse-subtle motion-reduce:animate-none">
                <ShieldCheck
                  className="w-5 h-5 text-emerald-300"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-bold text-white">
                  Explainable Learning Loop
                </h2>
                <p className="text-xs sm:text-sm text-indigo-100 mt-0.5 max-w-2xl">
                  Every recommendation ties directly to your real attempts,
                  accuracy, and recall schedule — switch seamlessly between
                  planning, analysis, and revision without losing context.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {TAB_CONFIG.filter((t) => t.id !== activeTab).map((t) => (
                <button
                  key={`jump-${t.id}`}
                  type="button"
                  onClick={() => handleTabChange(t.id)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-semibold hover:-translate-y-0.5 transition-all motion-reduce:transition-none motion-reduce:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                >
                  <t.Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t.shortLabel}</span>
                </button>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
