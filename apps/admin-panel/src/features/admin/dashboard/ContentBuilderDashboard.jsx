import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useOutletContext } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Clock,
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
import { formatNumber } from "@trstprep/shared-config";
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

function CategoryBreakdown({ rows }) {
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

  return (
    <section
      className={dashboardPanelClass}
      aria-label="Question bank by category"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold sm:text-base">
          Question bank by category
        </h2>
        <BarChart3
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-gray-400"
        />
      </div>
      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
        Largest categories by active questions. Percentages use all categories
        in the bank report.
      </p>
      <ul className="mt-3 space-y-2">
        {entries.slice(0, 5).map(({ label, count }) => {
          const share = (count / total) * 100;
          return (
            <li
              key={label}
              className="min-w-0 rounded-xl border border-gray-100 bg-gray-50 p-2.5 dark:border-gray-800 dark:bg-gray-800/50"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
                <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">
                  {label}
                </span>
                <span className="shrink-0 tabular-nums text-gray-700 dark:text-gray-300">
                  {formatNumber(count)} ·{" "}
                  {share < 0.1 ? "<0.1" : share.toFixed(1)}%
                </span>
              </div>
              <div
                aria-hidden="true"
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-950"
              >
                <div
                  key={share.toFixed(3)}
                  className="editorial-share-fill h-full rounded-full bg-indigo-500 dark:bg-indigo-400"
                  style={{ width: `${share}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function BankInventory({ query, overview }) {
  const counts = [
    { name: "Question records", count: overview?.total_questions },
    { name: "MCQ records", count: overview?.mcq_questions },
    { name: "Practice-tagged records", count: overview?.practice_questions },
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
      </p>
      <dl className="mt-3 space-y-2">
        {counts.map(({ name, count }) => (
          <div
            key={name}
            className="flex flex-wrap justify-between gap-x-2 rounded-xl border border-gray-100 bg-gray-50/80 px-3 py-2 text-xs dark:border-gray-800 dark:bg-gray-800/50"
          >
            <dt className="font-semibold">{name}</dt>
            <dd className="font-bold tabular-nums">
              {metricValue(query, count)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function EditorialReview({ items }) {
  return (
    <section className={dashboardPanelClass} aria-label="Editorial review">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold sm:text-base">
          Editorial review
        </h2>
        <AlertTriangle
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-gray-400"
        />
      </div>
      <ul className="space-y-2">
        {items.map(({ title, value, link, detail }) => (
          <li key={title}>
            <Link
              to={link}
              className="flex min-w-0 items-start gap-2.5 rounded-xl border border-gray-100 bg-gray-50/80 p-2.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-gray-800 dark:bg-gray-800/50"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-extrabold">{title}</span>
                <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-400">
                  {detail}
                </span>
              </span>
              <span className="shrink-0 rounded-lg bg-indigo-100 px-2 py-1 text-xs font-bold tabular-nums text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
                {value}
              </span>
              <ArrowRight
                aria-hidden="true"
                className="mt-1 h-3.5 w-3.5 shrink-0 text-gray-400"
              />
            </Link>
          </li>
        ))}
      </ul>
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
            link: "/admin/tests",
            icon: FileText,
            color:
              "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-200/50",
          },
          {
            title: "Published tests",
            value: metricValue(testSummary, testSummary.data?.published),
            detail: "In the active catalog.",
            link: "/admin/tests",
            icon: FileText,
            color:
              "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-200/50",
          },
          {
            title: "Scheduled tests",
            value: metricValue(testSummary, testSummary.data?.scheduled),
            detail: "Currently marked scheduled.",
            link: "/admin/tests",
            icon: Clock,
            color:
              "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-200/50",
          },
          {
            title: "Tests in review",
            value: metricValue(testSummary, testSummary.data?.in_review),
            detail: "Awaiting an editorial decision.",
            link: "/admin/tests",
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
            link: "/admin/questions",
            icon: FileQuestion,
            color:
              "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-200/50",
          },
          {
            title: "Draft or inactive questions",
            value: metricValue(questionStats, overview?.draft_questions),
            detail: "Marked draft or inactive in the bank.",
            link: "/admin/questions",
            icon: ClipboardList,
            color:
              "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-200/50",
          },
          {
            title: "Flagged orphan questions",
            value: metricValue(questionStats, overview?.orphaned_questions),
            detail: "Already flagged by the bank.",
            link: "/admin/questions",
            icon: AlertTriangle,
            color:
              "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-200/50",
          },
        ]
      : []),
  ];
  const reviewItems = metrics.filter(({ title }) =>
    [
      "Draft tests",
      "Tests in review",
      "Draft or inactive questions",
      "Flagged orphan questions",
    ].includes(title),
  );
  const lastUpdate = Math.max(
    canReadTests && readCount(testSummary.data?.draft) !== null
      ? testSummary.dataUpdatedAt
      : 0,
    canReadBank && readCount(overview?.active_questions) !== null
      ? questionStats.dataUpdatedAt
      : 0,
  );
  const refreshing =
    (canReadTests && testSummary.isFetching) ||
    (canReadBank && questionStats.isFetching);
  const hasError =
    (canReadTests && testSummary.isError) ||
    (canReadBank && questionStats.isError);
  const refresh = () => {
    if (canReadTests) void testSummary.refetch();
    if (canReadBank) void questionStats.refetch();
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
                <span className="sr-only items-center gap-1.5 rounded-xl border border-gray-100 bg-white px-2.5 py-1 text-[11px] font-bold text-gray-600 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400 sm:not-sr-only sm:inline-flex">
                  <Clock
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 text-indigo-500"
                  />
                  <time dateTime={new Date(lastUpdate).toISOString()}>
                    Latest update:{" "}
                    {new Date(lastUpdate).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </time>
                </span>
              )}
            </div>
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
          {hasError && (
            <p
              role="status"
              className="rounded-xl border-l-4 border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
            >
              Some counts couldn’t be refreshed. Available values may be from
              the last successful check.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5 md:gap-3">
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
          <CategoryBreakdown rows={questionStats.data?.categories} />
        )}
        {reviewItems.length > 0 && <EditorialReview items={reviewItems} />}
        {canReadBank && (
          <BankInventory query={questionStats} overview={overview} />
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
