import { lazy, Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useOutletContext } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  BookOpen,
  FileQuestion,
  FileText,
  Layers,
  FolderOpen,
  RefreshCw,
} from "lucide-react";
import { formatNumber } from "@trstprep/shared-config";
import { useAdminQuestionStats } from "../../../shared/hooks/useAdminQueries";
import { apiClient } from "../../../shared/lib/dataService";
import { hasPermission } from "../../../shared/lib/rbac";
import { useAuth } from "../../../shared/providers/AuthContext";

const ImportHistoryModal = lazy(
  () => import("../assessments-quizzes/components/ImportHistoryModal"),
);

const contentActions = [
  {
    name: "New test",
    path: "/admin/tests?create=true",
    accessPath: "/admin/tests",
    create: true,
    icon: FileText,
    detail: "Create a draft in Assessments.",
  },
  {
    name: "Add question",
    path: "/admin/questions?create=true",
    accessPath: "/admin/questions",
    create: true,
    icon: FileQuestion,
    detail: "Open the Question Bank editor.",
  },
  {
    name: "Exam setup",
    path: "/admin/exam-info",
    icon: Layers,
    detail: "Manage exams, stages and recruitment years.",
  },
  {
    name: "Curriculum",
    path: "/admin/study-materials",
    icon: BookOpen,
    detail: "Manage subjects, topics and study material.",
  },
  {
    name: "Resource Library",
    path: "/admin/content-management",
    icon: FolderOpen,
    detail: "Open the notes, PDF and media library.",
  },
];

const contentReports = [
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

const panelClass =
  "min-w-0 rounded-2xl border border-gray-100 bg-white p-3.5 dark:border-gray-800 dark:bg-gray-900 sm:p-4";
const actionClass =
  "inline-flex min-h-10 items-center gap-1.5 rounded-xl bg-indigo-50 px-3 text-xs font-bold text-indigo-700 hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 dark:bg-indigo-950 dark:text-indigo-300";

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
    <section className={panelClass} aria-label="Question bank by category">
      <h2 className="text-sm font-extrabold">Question bank by category</h2>
      <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
        Largest categories by active questions. Percentages use all categories
        in the bank report.
      </p>
      <ul className="mt-3 grid gap-3 min-[1100px]:grid-cols-2">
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

function DashboardLinks({ title, entries }) {
  return (
    <section className={panelClass} aria-label={title}>
      <h2 className="mb-2.5 text-sm font-extrabold">{title}</h2>
      <div className="grid gap-2 min-[1100px]:grid-cols-2">
        {entries.map(({ name, path, icon: Icon, detail }) => (
          <Link
            key={path}
            to={path}
            className="flex min-w-0 items-center gap-2.5 rounded-xl border border-gray-100 bg-gray-50 p-2.5 hover:border-indigo-300 focus-visible:outline focus-visible:outline-2 dark:border-gray-800 dark:bg-gray-800/50 dark:hover:border-indigo-700"
          >
            {Icon && (
              <Icon
                aria-hidden="true"
                className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300"
              />
            )}
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-bold">{name}</p>
              <p className="break-words text-xs text-gray-600 dark:text-gray-400">
                {detail}
              </p>
            </div>
            <ArrowRight
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-300"
            />
          </Link>
        ))}
      </div>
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
  const draftTests = useQuery({
    queryKey: [
      "admin",
      "tests",
      "content-dashboard-draft-count",
      user?.id ?? user?._id ?? null,
    ],
    ...refreshOptions,
    enabled: canReadTests,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const response = await apiClient.get("/admin/tests", {
        signal,
        params: { status: "draft", limit: 1 },
      });
      return readCount(response.data?.total);
    },
  });

  const refreshQuestionStats = questionStats.refetch;
  const refreshDraftTests = draftTests.refetch;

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
            void refreshDraftTests({ cancelRefetch: false });
        }
        pending.clear();
      }, 400);
    };
    window.addEventListener("admin:cache-invalidate", queueRefresh);
    return () => {
      window.removeEventListener("admin:cache-invalidate", queueRefresh);
      clearTimeout(timer);
    };
  }, [canReadBank, canReadTests, refreshQuestionStats, refreshDraftTests]);

  const actions = contentActions.filter(
    ({ path, accessPath, create }) =>
      (!create || canCreate) && canViewItem({ path: accessPath || path }),
  );
  const reports = contentReports.filter(canViewItem);
  const overview = questionStats.data?.overview;
  const metrics = [
    ...(canReadTests
      ? [
          {
            title: "Draft tests",
            value: metricValue(draftTests, draftTests.data),
            detail: "Draft tests in the active assessments catalog.",
            path: "/admin/tests",
          },
        ]
      : []),
    ...(canReadBank
      ? [
          {
            title: "Active bank questions",
            value: metricValue(questionStats, overview?.active_questions),
            detail: "Questions marked active in the existing bank report.",
            path: "/admin/questions",
          },
          {
            title: "Flagged orphan questions",
            value: metricValue(questionStats, overview?.orphaned_questions),
            detail: "Existing orphan flags; not a full link audit.",
            path: "/admin/questions",
          },
        ]
      : []),
  ];
  const lastUpdate = Math.max(
    canReadTests && readCount(draftTests.data) !== null
      ? draftTests.dataUpdatedAt
      : 0,
    canReadBank && readCount(overview?.active_questions) !== null
      ? questionStats.dataUpdatedAt
      : 0,
  );
  const refreshing =
    (canReadTests && draftTests.isFetching) ||
    (canReadBank && questionStats.isFetching);
  const hasError =
    (canReadTests && draftTests.isError) ||
    (canReadBank && questionStats.isError);
  const refresh = () => {
    if (canReadTests) void draftTests.refetch();
    if (canReadBank) void questionStats.refetch();
  };

  return (
    <div className="min-w-0 space-y-3.5 p-3 sm:space-y-5 sm:p-4">
      <p className="text-sm text-gray-600 dark:text-gray-300">
        Review assessment drafts, check the question bank, and open the tools
        you use to prepare content.
      </p>

      {(canReadTests || canReadBank) && (
        <section className={panelClass} aria-label="Editorial overview">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-extrabold">Editorial overview</h2>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-600 dark:text-gray-400">
                <Activity
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-300"
                />
                Refreshes every minute while this tab is visible
                {lastUpdate > 0 && (
                  <time dateTime={new Date(lastUpdate).toISOString()}>
                    Latest update:{" "}
                    {new Date(lastUpdate).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </time>
                )}
              </p>
            </div>
            <button
              type="button"
              className={actionClass}
              onClick={refresh}
              disabled={refreshing}
            >
              <RefreshCw
                aria-hidden="true"
                className={`h-3.5 w-3.5 ${refreshing ? "motion-safe:animate-spin" : ""}`}
              />
              {refreshing ? "Refreshing…" : "Refresh overview"}
            </button>
          </div>
          {hasError && (
            <p
              role="status"
              className="mb-3 text-xs text-amber-700 dark:text-amber-300"
            >
              Some counts couldn’t be refreshed. Available values may be from
              the last successful check.
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2 min-[1100px]:grid-cols-3">
            {metrics.map(({ title, value, detail, path }) => (
              <Link
                key={title}
                to={path}
                className="min-w-0 rounded-xl border border-gray-100 bg-gray-50 p-3 hover:border-indigo-300 focus-visible:outline focus-visible:outline-2 dark:border-gray-800 dark:bg-gray-800/50"
              >
                <p className="text-xs font-bold text-gray-600 dark:text-gray-300">
                  {title}
                </p>
                <p
                  key={value}
                  className={`my-1.5 text-xl font-black tabular-nums ${
                    value !== "Loading…" && value !== "Unavailable"
                      ? "editorial-value-change"
                      : ""
                  }`}
                >
                  {value}
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-400">
                  {detail}
                </p>
              </Link>
            ))}
          </div>
          {canReadBank && (
            <button
              type="button"
              className={`${actionClass} mt-3`}
              onClick={() => setShowImportHistory(true)}
            >
              View import history
            </button>
          )}
        </section>
      )}

      {canReadBank && (
        <CategoryBreakdown rows={questionStats.data?.categories} />
      )}

      {actions.length > 0 && (
        <DashboardLinks title="Content tools" entries={actions} />
      )}
      {reports.length > 0 && (
        <DashboardLinks title="Content reports" entries={reports} />
      )}
      {!metrics.length && !actions.length && !reports.length && (
        <p className={panelClass}>
          No content tools are available with your current permissions.
        </p>
      )}

      {canReadBank && showImportHistory && (
        <Suspense
          fallback={
            <p role="status" className={panelClass}>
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
