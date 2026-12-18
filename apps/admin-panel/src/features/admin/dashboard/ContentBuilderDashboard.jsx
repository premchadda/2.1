import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useOutletContext } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  History,
  BookOpen,
  FileQuestion,
  FileText,
  Layers,
  FolderOpen,
  Brain,
  ClipboardList,
  RefreshCw,
} from "lucide-react";
import { exportToCSV, formatNumber } from "@trstprep/shared-config";
import { useAdminQuestionStats } from "../../../shared/hooks/useAdminQueries";
import { apiClient } from "../../../shared/lib/dataService";
import { hasPermission } from "../../../shared/lib/rbac";
import { useAuth } from "../../../shared/providers/AuthContext";
import {
  DashboardMetricCard,
  DashboardQuickActions,
  DashboardReportLinks,
  dashboardFrameClass,
  dashboardPanelClass,
} from "./DashboardBlocks";

const ImportHistoryModal = lazy(
  () => import("../assessments-quizzes/components/ImportHistoryModal"),
);

const contentActions = [
  {
    name: "AI Test Builder",
    path: "/admin/ai-test-builder",
    create: true,
    icon: Brain,
    detail: "Assemble a full, mini, sectional or module test.",
    cardBg:
      "bg-indigo-50/80 border-indigo-100 hover:border-indigo-400 dark:bg-indigo-950/20 dark:border-indigo-900/30",
    iconBg: "bg-indigo-500 text-white shadow-indigo-500/30",
    textColor: "text-indigo-700 dark:text-indigo-300",
  },
  {
    name: "New test",
    path: "/admin/tests?create=true",
    accessPath: "/admin/tests",
    create: true,
    icon: FileText,
    detail: "Create a draft in Assessments.",
    cardBg:
      "bg-pink-50/80 border-pink-100 hover:border-pink-400 dark:bg-pink-950/20 dark:border-pink-900/30",
    iconBg: "bg-pink-500 text-white shadow-pink-500/30",
    textColor: "text-pink-700 dark:text-pink-300",
  },
  {
    name: "Add question",
    path: "/admin/questions?create=true",
    accessPath: "/admin/questions",
    create: true,
    icon: FileQuestion,
    detail: "Open the Question Bank editor.",
    cardBg:
      "bg-purple-50/80 border-purple-100 hover:border-purple-400 dark:bg-purple-950/20 dark:border-purple-900/30",
    iconBg: "bg-purple-500 text-white shadow-purple-500/30",
    textColor: "text-purple-700 dark:text-purple-300",
  },
  {
    name: "Exam setup",
    path: "/admin/exam-info",
    icon: Layers,
    detail: "Manage exams, stages and recruitment years.",
    cardBg:
      "bg-blue-50/80 border-blue-100 hover:border-blue-400 dark:bg-blue-950/20 dark:border-blue-900/30",
    iconBg: "bg-blue-500 text-white shadow-blue-500/30",
    textColor: "text-blue-700 dark:text-blue-300",
  },
  {
    name: "Curriculum",
    path: "/admin/study-materials",
    icon: BookOpen,
    detail: "Manage subjects, topics and study material.",
    cardBg:
      "bg-amber-50/80 border-amber-100 hover:border-amber-400 dark:bg-amber-950/20 dark:border-amber-900/30",
    iconBg: "bg-amber-500 text-white shadow-amber-500/30",
    textColor: "text-amber-700 dark:text-amber-300",
  },
  {
    name: "Resource Library",
    path: "/admin/content-management",
    icon: FolderOpen,
    detail: "Open the notes, PDF and media library.",
    cardBg:
      "bg-teal-50/80 border-teal-100 hover:border-teal-400 dark:bg-teal-950/20 dark:border-teal-900/30",
    iconBg: "bg-teal-500 text-white shadow-teal-500/30",
    textColor: "text-teal-700 dark:text-teal-300",
  },
];

const contentReports = [
  {
    name: "Question Intelligence",
    path: "/admin/question-intelligence",
    detail: "Inspect question families and review suggested practice formats.",
  },
  {
    name: "Diagnostic Health",
    path: "/admin/diagnostic-health",
    detail:
      "Question difficulty, assessment reliability and practice performance.",
  },
  {
    name: "Subject Hierarchy",
    path: "/admin/subject-hierarchy",
    detail: "Inspect the curriculum and existing topic relationships.",
  },
  {
    name: "Question Bank",
    path: "/admin/questions",
    detail: "Review questions, classifications and relationships.",
  },
];

const AUTO_REFRESH_MS = 60_000;
const refreshOptions = {
  refetchInterval: AUTO_REFRESH_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
  refetchOnReconnect: true,
};

const refreshButtonClass =
  "inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-2.5 text-xs font-extrabold text-gray-700 shadow-xs transition-colors hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800";

function readCount(value) {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || value.trim() === "")
  )
    return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
}

function metricValue(query, value) {
  const count = readCount(value);
  if (count !== null) return formatNumber(count);
  return query.isPending ? "Loading…" : "Unavailable";
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function FeedTimestamp({ label, timestamp }) {
  if (!timestamp) return null;
  return (
    <span>
      {label}:{" "}
      <time dateTime={new Date(timestamp).toISOString()}>
        {formatTime(timestamp)}
      </time>
    </span>
  );
}

const CATEGORY_BAR_COLORS = [
  "bg-indigo-500 dark:bg-indigo-400",
  "bg-violet-500 dark:bg-violet-400",
  "bg-sky-500 dark:bg-sky-400",
  "bg-teal-500 dark:bg-teal-400",
  "bg-amber-500 dark:bg-amber-400",
];

function formatPercent(part, total) {
  if (!total || part === null) return null;
  const pct = (part / total) * 100;
  return pct > 0 && pct < 0.1 ? "<0.1%" : `${pct.toFixed(1)}%`;
}

function TestPipelineBar({ summary }) {
  const segments = [
    {
      key: "published",
      label: "Published",
      count: readCount(summary?.published),
      barClass: "bg-teal-500 dark:bg-teal-400",
      dotClass: "bg-teal-500 dark:bg-teal-400",
      href: "/admin/tests?status=published",
    },
    {
      key: "scheduled",
      label: "Scheduled",
      count: readCount(summary?.scheduled),
      barClass: "bg-indigo-500 dark:bg-indigo-400",
      dotClass: "bg-indigo-500 dark:bg-indigo-400",
      href: "/admin/tests?status=scheduled",
    },
    {
      key: "in_review",
      label: "In review",
      count: readCount(summary?.in_review),
      barClass: "bg-pink-500 dark:bg-pink-400",
      dotClass: "bg-pink-500 dark:bg-pink-400",
      href: "/admin/tests?status=in_review",
    },
    {
      key: "draft",
      label: "Draft",
      count: readCount(summary?.draft),
      barClass: "bg-emerald-500 dark:bg-emerald-400",
      dotClass: "bg-emerald-500 dark:bg-emerald-400",
      href: "/admin/tests?status=draft",
    },
  ];
  const populated = segments.filter((segment) => segment.count !== null);
  const total = populated.reduce((sum, segment) => sum + segment.count, 0);
  if (!total || populated.length < 2) return null;

  const publishedPct = formatPercent(readCount(summary?.published) ?? 0, total);

  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-3 shadow-xs dark:border-gray-800 dark:bg-gray-900 sm:p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-extrabold text-gray-800 dark:text-gray-100">
          Catalog publish pipeline
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-teal-50 px-2 py-0.5 text-[11px] font-bold tabular-nums text-teal-700 dark:bg-teal-950/50 dark:text-teal-300">
          {publishedPct} live · {formatNumber(total)} total tests
        </span>
      </div>
      <div
        className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800"
        role="img"
        aria-label={`Test pipeline: ${populated
          .map((s) => `${s.label} ${formatPercent(s.count, total)}`)
          .join(", ")}`}
      >
        {populated.map((segment) => {
          const width = (segment.count / total) * 100;
          if (width <= 0) return null;
          return (
            <Link
              key={segment.key}
              to={segment.href}
              style={{ width: `${width}%` }}
              title={`${segment.label}: ${formatNumber(segment.count)} (${formatPercent(segment.count, total)})`}
              className={`block h-full transition-opacity hover:opacity-80 ${segment.barClass}`}
            />
          );
        })}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5">
        {populated.map((segment) => (
          <Link
            key={segment.key}
            to={segment.href}
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-gray-600 transition-colors hover:text-indigo-600 dark:text-gray-400 dark:hover:text-indigo-300"
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${segment.dotClass}`}
            />
            <span>{segment.label}</span>
            <span className="tabular-nums text-gray-500 dark:text-gray-400">
              {formatPercent(segment.count, total)}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function CategoryBreakdown({ rows, updatedAt }) {
  const entries = Array.isArray(rows)
    ? rows
        .flatMap((entry) => {
          const label = String(entry?.category_name ?? "").trim();
          const count = readCount(entry?.count);
          return label && count !== null && count > 0 ? [{ label, count }] : [];
        })
        .sort((left, right) => right.count - left.count)
    : [];
  const total = entries.reduce((sum, { count }) => sum + count, 0);
  if (!total) return null;
  const visible = entries.slice(0, 5);
  const remaining = entries.slice(5);
  const otherCount = remaining.reduce((sum, { count }) => sum + count, 0);

  return (
    <section
      className={dashboardPanelClass}
      aria-label="Question bank by category"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-sm font-extrabold sm:text-base">
            Question bank by category
          </h2>
          <span className="rounded-lg bg-indigo-50 px-2 py-0.5 text-[11px] font-bold tabular-nums text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
            {formatNumber(total)} active
          </span>
        </div>
        <BarChart3
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-gray-400"
        />
      </div>
      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
        Largest categories by active questions. Percentages use all categories
        in the bank report.
        {updatedAt > 0 && (
          <>
            {" "}
            <FeedTimestamp label="Question bank counts" timestamp={updatedAt} />
          </>
        )}
      </p>
      <ul className="mt-3 space-y-2">
        {visible.map(({ label, count }, index) => {
          const share = (count / total) * 100;
          const barColor =
            CATEGORY_BAR_COLORS[index % CATEGORY_BAR_COLORS.length];
          return (
            <li
              key={label}
              className="min-w-0 rounded-xl border border-gray-100 bg-gray-50/80 p-2.5 transition-colors hover:border-indigo-200 dark:border-gray-800 dark:bg-gray-800/40 dark:hover:border-indigo-800/60"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="flex min-w-0 flex-1 items-center gap-2 font-semibold [overflow-wrap:anywhere]">
                  <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-md bg-white text-[10px] font-extrabold text-gray-500 shadow-2xs dark:bg-gray-900 dark:text-gray-400">
                    {index + 1}
                  </span>
                  <span className="min-w-0 truncate">{label}</span>
                </span>
                <span className="shrink-0 tabular-nums text-gray-700 dark:text-gray-300">
                  {formatNumber(count)} ·{" "}
                  {share < 0.1 ? "<0.1" : share.toFixed(1)}%
                </span>
              </div>
              <div
                aria-hidden="true"
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-200/70 dark:bg-gray-700/70"
              >
                <div
                  key={share.toFixed(3)}
                  className={`editorial-share-fill h-full rounded-full ${barColor}`}
                  style={{ width: `${share}%` }}
                />
              </div>
            </li>
          );
        })}
        {otherCount > 0 && (
          <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-gray-200 px-3 py-2 text-xs text-gray-600 dark:border-gray-700 dark:text-gray-400">
            <span className="font-semibold">
              Other ({remaining.length}{" "}
              {remaining.length === 1 ? "category" : "categories"})
            </span>
            <span className="tabular-nums font-bold">
              {formatNumber(otherCount)} · {formatPercent(otherCount, total)}
            </span>
          </li>
        )}
      </ul>
    </section>
  );
}

function BankInventory({ query, overview, updatedAt }) {
  const totalQuestions = readCount(overview?.total_questions);
  const activeCount = readCount(overview?.active_questions);
  const mcqCount = readCount(overview?.mcq_questions);
  const practiceCount = readCount(overview?.practice_questions);

  const counts = [
    {
      name: "Question records",
      count: overview?.total_questions,
      share:
        totalQuestions > 0 && activeCount !== null
          ? {
              pct: (activeCount / totalQuestions) * 100,
              note: `${formatPercent(activeCount, totalQuestions)} active`,
            }
          : null,
      barClass: "bg-emerald-500 dark:bg-emerald-400",
      link: "/admin/questions",
    },
    {
      name: "MCQ records",
      count: overview?.mcq_questions,
      share:
        totalQuestions > 0 && mcqCount !== null
          ? {
              pct: (mcqCount / totalQuestions) * 100,
              note: `${formatPercent(mcqCount, totalQuestions)} of bank`,
            }
          : null,
      barClass: "bg-indigo-500 dark:bg-indigo-400",
      link: "/admin/questions?type=mcq",
    },
    {
      name: "Practice-tagged records",
      count: overview?.practice_questions,
      share:
        totalQuestions > 0 && practiceCount !== null
          ? {
              pct: (practiceCount / totalQuestions) * 100,
              note: `${formatPercent(practiceCount, totalQuestions)} of bank`,
            }
          : null,
      barClass: "bg-violet-500 dark:bg-violet-400",
      link: "/admin/questions?isPractice=true",
    },
  ];
  return (
    <section className={dashboardPanelClass} aria-label="Question inventory">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold sm:text-base">
          Question inventory
        </h2>
        <ClipboardList
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-gray-400"
        />
      </div>
      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
        Bank-wide counts from the same report. Groups may overlap.
        {updatedAt > 0 && (
          <>
            {" "}
            <FeedTimestamp label="Question bank counts" timestamp={updatedAt} />
          </>
        )}
      </p>
      <dl className="mt-3 space-y-2.5">
        {counts.map(({ name, count, share, barClass, link }) => (
          <div
            key={name}
            className="rounded-xl border border-gray-100 bg-gray-50/80 p-3 dark:border-gray-800 dark:bg-gray-800/40"
          >
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
              <dt className="font-semibold text-gray-800 dark:text-gray-200">
                <Link
                  to={link}
                  className="hover:text-indigo-600 hover:underline dark:hover:text-indigo-300"
                >
                  {name}
                </Link>
              </dt>
              <dd className="flex items-center gap-2 font-bold tabular-nums text-gray-900 dark:text-white">
                {share && (
                  <span className="text-[11px] font-medium text-gray-500 dark:text-gray-400">
                    {share.note}
                  </span>
                )}
                <span>{metricValue(query, count)}</span>
              </dd>
            </div>
            {share && (
              <div
                aria-hidden="true"
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-gray-200/70 dark:bg-gray-700/70"
              >
                <div
                  className={`editorial-share-fill h-full rounded-full ${barColorOrFallback(barClass)}`}
                  style={{ width: `${Math.min(100, Math.max(0, share.pct))}%` }}
                />
              </div>
            )}
          </div>
        ))}
      </dl>
    </section>
  );
}

function barColorOrFallback(cls) {
  return cls || "bg-indigo-500 dark:bg-indigo-400";
}

function EditorialReview({ items, testUpdatedAt, questionUpdatedAt }) {
  const knownCounts = items
    .map(({ rawCount }) => rawCount)
    .filter((count) => count !== null);
  const totalPending = knownCounts.reduce((sum, count) => sum + count, 0);
  const hasPending = totalPending > 0;

  return (
    <section className={dashboardPanelClass} aria-label="Editorial review">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-sm font-extrabold sm:text-base">
            Editorial review
          </h2>
          {knownCounts.length > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold tabular-nums ${
                hasPending
                  ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                  : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
              }`}
            >
              {hasPending ? (
                <>
                  <AlertTriangle aria-hidden="true" className="h-3 w-3" />
                  {formatNumber(totalPending)} open
                </>
              ) : (
                <>
                  <CheckCircle2 aria-hidden="true" className="h-3 w-3" />
                  All clear
                </>
              )}
            </span>
          )}
        </div>
        <AlertTriangle
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-gray-400"
        />
      </div>
      <p className="mb-3 mt-1 text-xs text-gray-600 dark:text-gray-400">
        Actionable triage queue for items needing review, completion, or
        cleanup.
      </p>
      <ul className="space-y-2">
        {items.map(
          ({ title, value, rawCount, link, detail, sourceLabel, tone }) => {
            const clear = rawCount === 0;
            const badgeClass = clear
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
              : tone === "pink"
                ? "bg-pink-50 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300"
                : tone === "amber"
                  ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                  : tone === "sky"
                    ? "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300"
                    : "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200";
            const accentClass = clear
              ? "border-l-emerald-400 dark:border-l-emerald-500"
              : tone === "pink"
                ? "border-l-pink-400 dark:border-l-pink-500"
                : tone === "amber"
                  ? "border-l-amber-400 dark:border-l-amber-500"
                  : tone === "sky"
                    ? "border-l-sky-400 dark:border-l-sky-500"
                    : "border-l-indigo-400 dark:border-l-indigo-500";
            return (
              <li key={title}>
                <Link
                  to={link}
                  className={`group flex min-w-0 items-start gap-2.5 rounded-xl border border-l-4 border-gray-100 bg-gray-50/80 p-2.5 transition-colors hover:border-indigo-200 hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-gray-800 dark:bg-gray-800/40 dark:hover:bg-gray-800/70 ${accentClass}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-extrabold text-gray-900 dark:text-white">
                      {title}
                    </span>
                    <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-400">
                      {detail}
                    </span>
                    {sourceLabel && (
                      <span className="mt-0.5 block text-[11px] font-medium text-gray-500 dark:text-gray-400">
                        {sourceLabel}
                      </span>
                    )}
                  </span>
                  <span
                    className={`shrink-0 rounded-lg px-2 py-1 text-xs font-bold tabular-nums ${badgeClass}`}
                  >
                    {value}
                  </span>
                  <ArrowRight
                    aria-hidden="true"
                    className="mt-1 h-3.5 w-3.5 shrink-0 text-gray-400 transition-transform group-hover:translate-x-0.5 group-hover:text-indigo-500"
                  />
                </Link>
              </li>
            );
          },
        )}
      </ul>
      {(testUpdatedAt > 0 || questionUpdatedAt > 0) && (
        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1 border-t border-gray-100 pt-2.5 text-[11px] text-gray-500 dark:border-gray-800 dark:text-gray-400">
          <FeedTimestamp label="Test status counts" timestamp={testUpdatedAt} />
          <FeedTimestamp
            label="Question bank counts"
            timestamp={questionUpdatedAt}
          />
        </div>
      )}
    </section>
  );
}

export default function ContentBuilderDashboard() {
  const { canViewItem } = useOutletContext();
  const { user } = useAuth();
  const [showImportHistory, setShowImportHistory] = useState(false);
  const canReadBank = canViewItem({ path: "/admin/questions" });
  const canReadTests = canViewItem({ path: "/admin/tests" });
  const canCreate = hasPermission(
    Array.isArray(user?.permissions) ? user.permissions : [],
    "tests:create",
  );

  const questionStats = useAdminQuestionStats({
    ...refreshOptions,
    enabled: canReadBank,
  });
  const testSummary = useQuery({
    queryKey: [
      "admin",
      "tests",
      "content-dashboard-status-summary",
      user?.id ?? user?._id ?? null,
    ],
    ...refreshOptions,
    enabled: canReadTests,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get("/admin/tests", {
        signal,
        params: { statusSummary: "true", status: "draft", limit: 1 },
      });
      return (
        response.data?.data?.statusSummary ?? {
          draft: readCount(response.data?.total),
        }
      );
    },
  });

  const refreshQuestionStats = questionStats.refetch;
  const refreshTestSummary = testSummary.refetch;

  useEffect(() => {
    if (!canReadBank && !canReadTests) return;
    let timer;
    const pending = new Set();
    const queueRefresh = (event) => {
      const scopes = event.detail?.scopes;
      if (!Array.isArray(scopes)) return;
      if (scopes.includes("questions") && canReadBank) pending.add("questions");
      if (scopes.includes("tests") && canReadTests) pending.add("tests");
      if (!pending.size) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState !== "hidden") {
          if (pending.has("questions"))
            void refreshQuestionStats({ cancelRefetch: false });
          if (pending.has("tests"))
            void refreshTestSummary({ cancelRefetch: false });
        }
        pending.clear();
      }, 400);
    };
    window.addEventListener("admin:cache-invalidate", queueRefresh);
    return () => {
      window.removeEventListener("admin:cache-invalidate", queueRefresh);
      clearTimeout(timer);
    };
  }, [canReadBank, canReadTests, refreshQuestionStats, refreshTestSummary]);

  const actions = contentActions
    .filter(
      ({ path, accessPath, create }) =>
        (!create || canCreate) && canViewItem({ path: accessPath || path }),
    )
    .map(({ name, path, ...style }) => ({ ...style, title: name, link: path }));
  if (canReadBank)
    actions.push({
      title: "View import history",
      icon: History,
      onClick: () => setShowImportHistory(true),
      detail: "Review recent test and question imports.",
      cardBg:
        "bg-indigo-50/80 border-indigo-100 hover:border-indigo-400 dark:bg-indigo-950/20 dark:border-indigo-900/30",
      iconBg: "bg-indigo-500 text-white shadow-indigo-500/30",
      textColor: "text-indigo-700 dark:text-indigo-300",
    });
  const reports = contentReports.filter(canViewItem);
  const overview = questionStats.data?.overview;
  const metrics = [
    ...(canReadTests
      ? [
          {
            title: "Draft tests",
            value: metricValue(testSummary, testSummary.data?.draft),
            detail: "In the active catalog.",
            link: "/admin/tests?status=draft",
            icon: FileText,
            color:
              "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200/50",
          },
          {
            title: "Published tests",
            value: metricValue(testSummary, testSummary.data?.published),
            detail: "In the active catalog.",
            link: "/admin/tests?status=published",
            icon: FileText,
            color:
              "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-200/50",
          },
          {
            title: "Scheduled tests",
            value: metricValue(testSummary, testSummary.data?.scheduled),
            detail: "Currently marked scheduled.",
            link: "/admin/tests?status=scheduled",
            icon: Clock,
            color:
              "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-200/50",
          },
          {
            title: "Tests in review",
            value: metricValue(testSummary, testSummary.data?.in_review),
            detail: "Awaiting an editorial decision.",
            link: "/admin/tests?status=in_review",
            icon: ClipboardList,
            color:
              "bg-pink-500/10 text-pink-600 dark:text-pink-400 border-pink-200/50",
          },
        ]
      : []),
    ...(canReadBank
      ? [
          {
            title: "Active bank questions",
            value: metricValue(questionStats, overview?.active_questions),
            detail: "Marked active in the bank.",
            link: "/admin/questions?status=active",
            icon: FileQuestion,
            color:
              "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-200/50",
          },
          {
            title: "Draft or inactive questions",
            value: metricValue(questionStats, overview?.draft_questions),
            detail: "Marked draft or inactive in the bank.",
            link: "/admin/questions?status=draft",
            icon: ClipboardList,
            color:
              "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-200/50",
          },
          {
            title: "Flagged orphan questions",
            value: metricValue(questionStats, overview?.orphaned_questions),
            detail: "Already flagged by the bank.",
            link: "/admin/questions?orphaned=true",
            icon: AlertTriangle,
            color:
              "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-200/50",
          },
        ]
      : []),
  ];
  const reviewItems = [
    ...(canReadTests
      ? [
          {
            title: "Finish draft tests",
            value: metricValue(testSummary, testSummary.data?.draft),
            rawCount: readCount(testSummary.data?.draft),
            detail: "Open draft tests that still need content or review.",
            link: "/admin/tests?status=draft",
            sourceLabel: "Source: Test status counts",
            tone: "indigo",
          },
          {
            title: "Review submitted tests",
            value: metricValue(testSummary, testSummary.data?.in_review),
            rawCount: readCount(testSummary.data?.in_review),
            detail: "Open tests awaiting an editorial approve or return step.",
            link: "/admin/tests?status=in_review",
            sourceLabel: "Source: Test status counts",
            tone: "pink",
          },
        ]
      : []),
    ...(canReadBank
      ? [
          {
            title: "Triage draft or inactive questions",
            value: metricValue(questionStats, overview?.draft_questions),
            rawCount: readCount(overview?.draft_questions),
            detail: "Activate ready items or finish incomplete bank records.",
            link: "/admin/questions?status=draft",
            sourceLabel: "Source: Question bank counts",
            tone: "sky",
          },
          {
            title: "Resolve flagged orphan questions",
            value: metricValue(questionStats, overview?.orphaned_questions),
            rawCount: readCount(overview?.orphaned_questions),
            detail: "Link unassigned questions to a valid topic or archive.",
            link: "/admin/questions?orphaned=true",
            sourceLabel: "Source: Question bank counts",
            tone: "amber",
          },
        ]
      : []),
  ];
  const testUpdatedAt =
    canReadTests && readCount(testSummary.data?.draft) !== null
      ? testSummary.dataUpdatedAt
      : 0;
  const questionUpdatedAt =
    canReadBank && readCount(overview?.active_questions) !== null
      ? questionStats.dataUpdatedAt
      : 0;
  const activeTimestamps = [testUpdatedAt, questionUpdatedAt].filter(
    (timestamp) => timestamp > 0,
  );
  const lastUpdate = activeTimestamps.length
    ? Math.min(...activeTimestamps)
    : 0;
  const refreshing =
    (canReadTests && testSummary.isFetching) ||
    (canReadBank && questionStats.isFetching);
  const failedFeeds = [
    ...(canReadTests && testSummary.isError ? ["Test status counts"] : []),
    ...(canReadBank && questionStats.isError ? ["Question bank counts"] : []),
  ];
  const refresh = () => {
    if (canReadTests) void testSummary.refetch();
    if (canReadBank) void questionStats.refetch();
  };
  const canExport =
    (canReadTests && testUpdatedAt > 0) ||
    (canReadBank && questionUpdatedAt > 0);
  const handleExportSnapshot = () => {
    const rows = [
      ["Metric", "Value", "Source"],
      ...(canReadTests
        ? [
            [
              "Draft tests",
              testSummary.data?.draft ?? "",
              "Test status counts",
            ],
            [
              "Published tests",
              testSummary.data?.published ?? "",
              "Test status counts",
            ],
            [
              "Scheduled tests",
              testSummary.data?.scheduled ?? "",
              "Test status counts",
            ],
            [
              "Tests in review",
              testSummary.data?.in_review ?? "",
              "Test status counts",
            ],
          ]
        : []),
      ...(canReadBank
        ? [
            [
              "Total questions",
              overview?.total_questions ?? "",
              "Question bank counts",
            ],
            [
              "Active bank questions",
              overview?.active_questions ?? "",
              "Question bank counts",
            ],
            [
              "Draft or inactive questions",
              overview?.draft_questions ?? "",
              "Question bank counts",
            ],
            [
              "MCQ records",
              overview?.mcq_questions ?? "",
              "Question bank counts",
            ],
            [
              "Practice-tagged records",
              overview?.practice_questions ?? "",
              "Question bank counts",
            ],
            [
              "Flagged orphan questions",
              overview?.orphaned_questions ?? "",
              "Question bank counts",
            ],
          ]
        : []),
      ["Exported At", new Date().toISOString(), "Content Builder Dashboard"],
    ];
    exportToCSV(`content_builder_snapshot_${Date.now()}`, rows);
  };

  return (
    <div className={dashboardFrameClass}>
      {(canReadTests || canReadBank) && (
        <section
          className="min-w-0 space-y-2.5"
          aria-label="Editorial overview"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h2 className="sr-only">Editorial overview</h2>
              <span
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-extrabold text-emerald-700 dark:border-emerald-700/50 dark:bg-emerald-500/10 dark:text-emerald-400"
                title="Refreshes every minute while this tab is visible"
              >
                <Activity aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                Auto-refresh · 60s
              </span>
              {lastUpdate > 0 && (
                <span
                  className="sr-only items-center gap-1.5 rounded-xl border border-gray-100 bg-white px-2.5 py-1 text-[11px] font-bold text-gray-600 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400 sm:not-sr-only sm:inline-flex"
                  title="Oldest successful update across enabled overview feeds"
                >
                  <Clock
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 text-indigo-500"
                  />
                  <time dateTime={new Date(lastUpdate).toISOString()}>
                    Latest update: {formatTime(lastUpdate)}
                  </time>
                </span>
              )}
              {testUpdatedAt > 0 && questionUpdatedAt > 0 && (
                <span className="sr-only items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400 sm:not-sr-only sm:inline-flex">
                  <FeedTimestamp
                    label="Test status counts"
                    timestamp={testUpdatedAt}
                  />
                  <span aria-hidden="true">·</span>
                  <FeedTimestamp
                    label="Question bank counts"
                    timestamp={questionUpdatedAt}
                  />
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {canExport && (
                <button
                  type="button"
                  className={refreshButtonClass}
                  onClick={handleExportSnapshot}
                  aria-label="Export snapshot CSV"
                >
                  <Download
                    aria-hidden="true"
                    className="h-3.5 w-3.5 text-gray-500 dark:text-gray-400"
                  />
                  <span className="hidden sm:inline">Export</span>
                </button>
              )}
              <button
                type="button"
                className={refreshButtonClass}
                onClick={refresh}
                disabled={refreshing}
                aria-label={refreshing ? "Refreshing…" : "Refresh overview"}
              >
                <RefreshCw
                  aria-hidden="true"
                  className={`h-3.5 w-3.5 text-indigo-500 ${refreshing ? "motion-safe:animate-spin" : ""}`}
                />
                {refreshing ? "Refreshing…" : "Refresh"}
              </button>
            </div>
          </div>
          {failedFeeds.length > 0 && (
            <p
              role="status"
              className="rounded-xl border-l-4 border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
            >
              Couldn’t refresh {failedFeeds.join(" and ")}. Available values may
              be from the last successful check.
            </p>
          )}
          {canReadTests && <TestPipelineBar summary={testSummary.data} />}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 sm:gap-2.5 md:gap-3">
            {metrics.map((card) => (
              <DashboardMetricCard
                key={card.title}
                card={card}
                animate={
                  card.value !== "Loading…" && card.value !== "Unavailable"
                }
              />
            ))}
          </div>
        </section>
      )}

      <DashboardReportLinks title="Content reports" entries={reports} />
      <DashboardQuickActions
        entries={actions}
        label="Content tools"
        subtitle="Editorial workflows"
      />

      <div className="grid min-w-0 grid-cols-1 gap-3.5 empty:hidden sm:gap-5 lg:grid-cols-2 lg:[&>*:only-child]:col-span-2">
        {canReadBank && (
          <CategoryBreakdown
            rows={questionStats.data?.categories}
            updatedAt={questionUpdatedAt}
          />
        )}
        {reviewItems.length > 0 && (
          <EditorialReview
            items={reviewItems}
            testUpdatedAt={testUpdatedAt}
            questionUpdatedAt={questionUpdatedAt}
          />
        )}
        {canReadBank && (
          <BankInventory
            query={questionStats}
            overview={overview}
            updatedAt={questionUpdatedAt}
          />
        )}
      </div>
      {!metrics.length && !actions.length && !reports.length && (
        <p className={dashboardPanelClass}>
          No content tools are available with your current permissions.
        </p>
      )}

      {canReadBank && showImportHistory && (
        <Suspense
          fallback={
            <p role="status" className={dashboardPanelClass}>
              Loading import history…
            </p>
          }
        >
          <ImportHistoryModal
            isOpen
            onClose={() => setShowImportHistory(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
