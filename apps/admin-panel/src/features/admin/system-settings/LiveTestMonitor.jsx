import {
  lazy,
  Suspense,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import { useSearchParams, Link } from "react-router-dom";
import {
  Users,
  Activity,
  Wifi,
  AlertCircle,
  RefreshCw,
  Radio,
  Search,
  Filter,
  Download,
} from "lucide-react";
import { useAuth } from "../../../shared/providers/AuthContext";
import { canAccessResource } from "../../../shared/lib/rbac";
import { useWebSocket } from "../../../shared/hooks/useWebSocket";
import { adminAPI } from "../../../shared/lib/dataService";
import { toast } from "react-hot-toast";
import { timeAgo, exportToCSV } from "@trstprep/shared-config";
import {
  getLiveExamKey,
  getLiveExamPhase,
  LIVE_EXAM_PHASES,
} from "./liveExamLifecycle";

const LiveProctoringConsole = lazy(
  () => import("../assessments-quizzes/LiveProctoringConsole"),
);

// ─── Helpers ──────────────────────────────────────────────────────────────────
const EXAMS_PAGE_SIZE = 50;
const HEARTBEAT_GRACE_MS = 45000; // heartbeats arrive every ~30s

const statusColors = {
  active:
    "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  submitted: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  expired:
    "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  revoked: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
};

const StatusBadge = ({ status }) => (
  <span
    className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${statusColors[status] || "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300"}`}
  >
    {status || "unknown"}
  </span>
);

// ─── Main Component ───────────────────────────────────────────────────────────
export default function LiveTestMonitor() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedTestId = searchParams.get("testId") || "";
  const selectedLiveId = searchParams.get("liveId") || "";
  const phaseParam = searchParams.get("phase");
  const phase = LIVE_EXAM_PHASES.some(([id]) => id === phaseParam)
    ? phaseParam
    : "all";
  const viewParam = searchParams.get("view");
  const view = ["proctoring", "incidents"].includes(viewParam)
    ? viewParam
    : "participants";
  const { user } = useAuth();
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  const canViewRankings = canAccessResource(
    permissions,
    "analytics",
    permissions.includes("*"),
  );

  const [participants, setParticipants] = useState({});
  const [wsConnected, setWsConnected] = useState(false);
  const [activityLog, setActivityLog] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [liveTests, setLiveTests] = useState([]);
  const [liveTestsLoading, setLiveTestsLoading] = useState(true);
  const [liveTestsError, setLiveTestsError] = useState(false);
  const [liveTestsPage, setLiveTestsPage] = useState(1);
  const [hasMoreExams, setHasMoreExams] = useState(false);
  const [now, setNow] = useState(Date.now);
  const liveRequest = useRef(null);

  const { isConnected, on, emit } = useWebSocket(true);

  const updateParams = (changes) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value == null || value === "") next.delete(key);
      else next.set(key, String(value));
    }
    setSearchParams(next);
  };

  const fetchLiveTests = useCallback(async (page = 1) => {
    liveRequest.current?.abort();
    const controller = new AbortController();
    liveRequest.current = controller;
    try {
      setLiveTestsLoading(true);
      setLiveTestsError(false);
      const res = await adminAPI.getLiveTests(
        { page, limit: EXAMS_PAGE_SIZE },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const rows = res.data?.data || res.data || [];
      const incoming = Array.isArray(rows) ? rows : [];
      setLiveTests((previous) => {
        const entries = new Map(
          page > 1 ? previous.map((exam) => [getLiveExamKey(exam), exam]) : [],
        );
        for (const exam of incoming) entries.set(getLiveExamKey(exam), exam);
        return [...entries.values()];
      });
      setLiveTestsPage(page);
      setHasMoreExams(page < (res.data?.pagination?.totalPages ?? page));
      setNow(Date.now());
    } catch {
      if (!controller.signal.aborted) setLiveTestsError(true);
    } finally {
      if (!controller.signal.aborted) setLiveTestsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLiveTests();
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const clock = setInterval(tick, 15000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      liveRequest.current?.abort();
      clearInterval(clock);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [fetchLiveTests]);

  const focusedLiveTest = selectedLiveId
    ? liveTests.find(
        (exam) => String(exam.liveTestId ?? exam.id ?? "") === selectedLiveId,
      )
    : selectedTestId
      ? (liveTests.find(
          (exam) => String(exam.testId ?? "") === selectedTestId,
        ) ??
        liveTests.find(
          (exam) => String(exam.liveTestId ?? exam.id ?? "") === selectedTestId,
        ))
      : null;
  const focusedProctorId =
    focusedLiveTest?.liveTestId ?? focusedLiveTest?.id ?? selectedLiveId;
  const focusedTestId = focusedLiveTest?.testId ?? selectedTestId;
  const clearFocus = () =>
    updateParams({ testId: null, liveId: null, view: null });
  const visibleLiveTests =
    phase === "all"
      ? liveTests
      : liveTests.filter((exam) => getLiveExamPhase(exam, now) === phase);

  // Keep a local mirror of ws connection state
  useEffect(() => {
    setWsConnected(isConnected);
  }, [isConnected]);

  // Append entry to live activity log (capped at 50)
  const pushActivity = useCallback((type, message, testId) => {
    const entry = {
      id: `${Date.now()}-${Math.random()}`,
      time: new Date().toLocaleTimeString(),
      type,
      testId,
      message,
    };
    setActivityLog((prev) => [entry, ...prev.slice(0, 49)]);
  }, []);

  // Subscribe + listen for realtime presence / left events
  useEffect(() => {
    if (!isConnected) return;

    const unsubPresence = on("live_test:presence", (data) => {
      if (!data || data.attemptId == null) return;
      setParticipants((prev) => {
        const isNew = !prev[data.attemptId];
        if (isNew) {
          pushActivity(
            "join",
            `User #${data.userId || "Guest"} joined Test #${data.testId || "Unknown"}`,
            data.testId,
          );
        }
        return {
          ...prev,
          [data.attemptId]: {
            attemptId: data.attemptId,
            userId: data.userId,
            testId: data.testId,
            status: data.status,
            lastSeen: Date.now(),
          },
        };
      });
    });

    const unsubLeft = on("live_test:participant_left", (data) => {
      if (!data || data.attemptId == null) return;
      setParticipants((prev) => {
        const existing = prev[data.attemptId];
        if (existing) {
          pushActivity(
            "leave",
            `User #${existing.userId || "Guest"} disconnected from Test #${existing.testId || ""}`,
            existing.testId,
          );
        }
        const next = { ...prev };
        delete next[data.attemptId];
        return next;
      });
    });

    const unsubSubmitted = on("live-test:attempt_submitted", (data) => {
      if (data?.testId) {
        pushActivity(
          "submit",
          `Candidate submitted attempt for Test #${data.testId}`,
          data.testId,
        );
      }
    });

    emit("admin:live-tests:subscribe", (response) => {
      if (response?.success) {
        toast.success("Live-test monitoring connected");
        pushActivity("system", "Live proctoring feed synchronized");
      } else {
        toast.error(
          response?.message || "Failed to subscribe to live-test monitoring",
        );
      }
    });

    return () => {
      unsubPresence?.();
      unsubLeft?.();
      unsubSubmitted?.();
      try {
        emit("admin:live-tests:unsubscribe");
      } catch {
        // emit may fail if socket is disconnected — non-fatal
      }
    };
  }, [isConnected, on, emit, pushActivity]);

  // Prune stale participants (no heartbeat within grace window)
  useEffect(() => {
    const pruneStale = () => {
      if (document.hidden) return;
      setParticipants((prev) => {
        const now = Date.now();
        let changed = false;
        const next = {};
        for (const [k, v] of Object.entries(prev)) {
          if (now - v.lastSeen <= HEARTBEAT_GRACE_MS) {
            next[k] = v;
          } else {
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    };
    const interval = setInterval(pruneStale, 5000);
    document.addEventListener("visibilitychange", pruneStale);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", pruneStale);
    };
  }, []);

  const scopedEntries = useMemo(
    () =>
      Object.values(participants).filter(
        (entry) =>
          !focusedTestId ||
          String(entry.testId ?? "") === String(focusedTestId),
      ),
    [participants, focusedTestId],
  );
  const scopedActivity = activityLog.filter(
    (item) =>
      !focusedTestId ||
      !item.testId ||
      String(item.testId) === String(focusedTestId),
  );
  const activeCount = scopedEntries.filter((e) => e.status === "active").length;

  const filteredEntries = useMemo(() => {
    return scopedEntries
      .filter((e) => {
        if (statusFilter !== "all" && e.status !== statusFilter) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchAttempt = String(e.attemptId || "")
            .toLowerCase()
            .includes(q);
          const matchUser = String(e.userId || "")
            .toLowerCase()
            .includes(q);
          const matchTest = String(e.testId || "")
            .toLowerCase()
            .includes(q);
          if (!matchAttempt && !matchUser && !matchTest) return false;
        }
        return true;
      })
      .sort((a, b) => b.lastSeen - a.lastSeen);
  }, [scopedEntries, statusFilter, searchQuery]);

  const handleExportCSV = () => {
    if (scopedEntries.length === 0) return;
    const rows = [
      [
        "Attempt ID",
        "User ID",
        "Test ID",
        "Status",
        "Last Seen (Timestamp)",
        "Last Seen (Readable)",
      ],

      ...scopedEntries.map((p) => [
        p.attemptId,
        p.userId || "",
        p.testId || "",
        p.status || "unknown",
        p.lastSeen,
        new Date(p.lastSeen).toISOString(),
      ]),
    ];

    exportToCSV(`live_test_participants_${Date.now()}`, rows);
  };

  const refresh = useCallback(() => {
    fetchLiveTests();
    if (!isConnected) return;
    emit("admin:live-tests:subscribe");
    toast.success("Resubscribed to live-test monitoring");
  }, [fetchLiveTests, isConnected, emit]);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-gray-900 dark:text-white flex items-center gap-2">
            <Radio className="w-6 h-6 text-cyan-600 animate-pulse" /> Live Exam
            Control
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            Browse exam schedules, monitor participants, and review proctoring
            incidents.
          </p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <span
            className={`text-xs px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 border shadow-sm ${wsConnected ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400 dark:border-emerald-800" : "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/30 dark:text-rose-400 dark:border-rose-800"}`}
          >
            {wsConnected ? (
              <Wifi className="w-3.5 h-3.5" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5" />
            )}
            {wsConnected ? "Live Stream Active" : "Disconnected"}
          </span>
          <button
            onClick={handleExportCSV}
            disabled={scopedEntries.length === 0}
            className="flex items-center gap-1.5 text-xs sm:text-sm px-3.5 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 font-bold text-gray-700 dark:text-gray-200 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 transition-all shadow-sm"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600" /> Export CSV
          </button>
          <Link
            to="/admin/tests?tab=live-tests"
            className="rounded-xl border border-gray-200 px-3 py-1.5 text-xs font-bold dark:border-gray-700"
          >
            Manage Live Tests
          </Link>
          <button
            onClick={refresh}
            className="flex items-center gap-1.5 text-xs sm:text-sm px-3.5 py-1.5 rounded-xl border border-gray-200 dark:border-gray-700 font-bold text-gray-700 dark:text-gray-200 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 transition-all shadow-sm"
          >
            <RefreshCw className="w-3.5 h-3.5 text-indigo-500" /> Resync
          </button>
        </div>
      </div>

      <section
        aria-label="Live exam lifecycle"
        className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold">Exam schedule</h2>
          {(selectedTestId || selectedLiveId) && (
            <button
              type="button"
              onClick={clearFocus}
              className="text-sm text-indigo-700 dark:text-indigo-300"
            >
              Clear selected exam
            </button>
          )}
        </div>
        <div
          role="group"
          aria-label="Exam status"
          className="flex flex-wrap gap-2"
        >
          {LIVE_EXAM_PHASES.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={phase === id}
              onClick={() => updateParams({ phase: id === "all" ? null : id })}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${phase === id ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200" : "border-gray-200 dark:border-gray-700"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {liveTestsError && (
          <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
            Could not load live exams. Resync to retry.
          </p>
        )}
        {!visibleLiveTests.length && !liveTestsError && (
          <p role="status" className="text-sm text-gray-500">
            {liveTestsLoading
              ? "Loading exam schedules…"
              : hasMoreExams
                ? "No matching exams on the loaded pages."
                : "No exams match this status."}
          </p>
        )}
        <div
          aria-busy={liveTestsLoading}
          className="flex gap-2 overflow-x-auto pb-2"
        >
          {visibleLiveTests.map((exam) => {
            const key = getLiveExamKey(exam);
            const examPhase = getLiveExamPhase(exam, now);
            const active =
              focusedLiveTest && getLiveExamKey(focusedLiveTest) === key;
            const liveId = exam.liveTestId ?? exam.id;
            const date = exam.startTime ? new Date(exam.startTime) : null;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={Boolean(active)}
                onClick={() =>
                  updateParams({
                    testId: exam.testId,
                    liveId,
                    view: !liveId ? null : viewParam,
                  })
                }
                className={`min-w-56 max-w-72 shrink-0 space-y-1 rounded-xl border px-3 py-2 text-left ${active ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950" : "border-gray-200 dark:border-gray-700"}`}
              >
                <span className="block truncate text-sm font-semibold">
                  {exam.testTitle ||
                    exam.name ||
                    `Exam #${exam.testId ?? liveId}`}
                </span>
                <span className="block text-xs text-gray-600 dark:text-gray-300">
                  {LIVE_EXAM_PHASES.find(([id]) => id === examPhase)?.[1]}
                  {date &&
                    Number.isFinite(date.getTime()) &&
                    ` · ${date.toLocaleString("en-IN")}`}
                </span>
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  {exam.participantsCount ?? 0} recorded attempts
                </span>
              </button>
            );
          })}
        </div>
        {hasMoreExams && (
          <button
            type="button"
            onClick={() => fetchLiveTests(liveTestsPage + 1)}
            disabled={liveTestsLoading}
            className="text-sm font-semibold text-indigo-700 disabled:opacity-50 dark:text-indigo-300"
          >
            {liveTestsLoading ? "Loading…" : "Load more exams"}
          </button>
        )}
      </section>

      <nav
        aria-label="Selected exam views"
        className="flex flex-wrap items-center gap-2"
      >
        {[
          ["participants", "Participants"],
          ["proctoring", "Proctoring"],
          ["incidents", "Incidents"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            disabled={id !== "participants" && !focusedProctorId}
            onClick={() =>
              updateParams({ view: id === "participants" ? null : id })
            }
            className={`rounded-lg border px-3 py-1.5 text-sm font-semibold disabled:opacity-50 ${view === id ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200" : "border-gray-200 dark:border-gray-700"}`}
          >
            {label}
          </button>
        ))}
        {canViewRankings && focusedTestId && (
          <Link
            to={`/admin/leaderboards?testId=${encodeURIComponent(focusedTestId)}`}
            className="rounded-lg border border-gray-200 px-3 py-1.5 text-sm font-semibold dark:border-gray-700"
          >
            Rankings
          </Link>
        )}
      </nav>
      {(focusedTestId || focusedProctorId) && (
        <p className="text-sm text-gray-600 dark:text-gray-300">
          Selected exam:{" "}
          <strong>
            {focusedLiveTest?.testTitle ||
              focusedLiveTest?.name ||
              `#${focusedTestId || focusedProctorId}`}
          </strong>
        </p>
      )}
      {view !== "participants" && focusedProctorId ? (
        <Suspense fallback={<p role="status">Loading proctoring…</p>}>
          <LiveProctoringConsole
            embeddedTestId={focusedProctorId}
            incidentsOnly={view === "incidents"}
          />
        </Suspense>
      ) : (
        <>
          {/* KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400 text-xs font-bold uppercase tracking-wider">
                  Active Candidates
                </span>
                <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 flex items-center justify-center">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white mt-2">
                {activeCount}
              </div>
            </div>

            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400 text-xs font-bold uppercase tracking-wider">
                  Tracked Attempts
                </span>
                <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 flex items-center justify-center">
                  <Activity className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white mt-2">
                {scopedEntries.length}
              </div>
            </div>

            <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-gray-500 dark:text-gray-400 text-xs font-bold uppercase tracking-wider">
                  WebSocket Stream
                </span>
                <div className="w-8 h-8 rounded-xl bg-cyan-50 dark:bg-cyan-900/30 text-cyan-600 flex items-center justify-center">
                  <Radio className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-gray-900 dark:text-white mt-2">
                {wsConnected ? "Connected" : "Offline"}
              </div>
            </div>
          </div>

          {/* Main Content Grid: Candidate Table + Live Activity Feed */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Filterable Candidate List */}
            <div className="lg:col-span-2 space-y-4">
              <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 shadow-sm overflow-hidden">
                {/* Table Search & Filter Toolbar */}
                <div className="p-4 border-b border-gray-100 dark:border-gray-700/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-gray-50/50 dark:bg-gray-900/30">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      aria-label="Search by User ID, Attempt ID, or Test ID"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search by User ID, Attempt ID, or Test ID..."
                      className="w-full pl-9 pr-3 py-1.5 text-xs sm:text-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <Filter className="w-3.5 h-3.5 text-gray-400" />
                    <select
                      aria-label="Status filter"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      className="text-xs sm:text-sm px-2.5 py-1.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-medium"
                    >
                      <option value="all">
                        All Statuses ({scopedEntries.length})
                      </option>
                      <option value="active">Active Only</option>
                      <option value="submitted">Submitted</option>
                      <option value="expired">Expired</option>
                      <option value="revoked">Revoked</option>
                    </select>
                  </div>
                </div>

                {/* Candidates Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 dark:bg-gray-900/50 text-gray-500 dark:text-gray-400 text-xs uppercase tracking-wider">
                      <tr>
                        <th className="text-left px-4 py-3 font-bold">
                          Attempt ID
                        </th>
                        <th className="text-left px-4 py-3 font-bold">
                          User ID
                        </th>
                        <th className="text-left px-4 py-3 font-bold">
                          Test ID
                        </th>
                        <th className="text-left px-4 py-3 font-bold">
                          Status
                        </th>
                        <th className="text-left px-4 py-3 font-bold">
                          Last Heartbeat
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-700/50">
                      {filteredEntries.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-8 text-center text-gray-400 dark:text-gray-500 text-sm"
                          >
                            {wsConnected
                              ? "No candidate matches the selected filter."
                              : "Connect to the realtime feed to view active participants."}
                          </td>
                        </tr>
                      ) : (
                        filteredEntries.map((p) => (
                          <tr
                            key={p.attemptId}
                            className="hover:bg-gray-50/80 dark:hover:bg-gray-700/30 transition-colors"
                          >
                            <td className="px-4 py-3 font-mono text-xs font-semibold text-gray-800 dark:text-gray-200">
                              #{p.attemptId}
                            </td>
                            <td className="px-4 py-3 text-gray-800 dark:text-gray-200 font-medium">
                              {p.userId ?? "—"}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs text-indigo-600 dark:text-indigo-400 font-bold">
                              {p.testId ? (
                                <button
                                  type="button"
                                  className="hover:underline"
                                  title="Select this exam"
                                  onClick={() =>
                                    updateParams({
                                      testId: p.testId,
                                      liveId: null,
                                      view: null,
                                    })
                                  }
                                >
                                  Test #{p.testId}
                                </button>
                              ) : (
                                "Test #—"
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <StatusBadge status={p.status} />
                            </td>
                            <td className="px-4 py-3 text-xs text-gray-500 dark:text-gray-400 font-medium">
                              {timeAgo(p.lastSeen)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Right 1 Col: Live Activity Feed */}
            <div className="space-y-4">
              <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 shadow-sm flex flex-col h-[520px]">
                <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-gray-700">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-indigo-500" />
                    <h3 className="font-bold text-gray-900 dark:text-white text-sm">
                      Live Activity Feed
                    </h3>
                  </div>
                  <span className="text-[11px] font-bold text-gray-400 uppercase">
                    Stream
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto space-y-2.5 pt-3 pr-1">
                  {scopedActivity.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center p-4 text-gray-400">
                      <Radio className="w-8 h-8 text-gray-300 dark:text-gray-600 mb-2 animate-pulse" />
                      <p className="text-xs">
                        Listening for candidate presence events...
                      </p>
                    </div>
                  ) : (
                    scopedActivity.map((item) => (
                      <div
                        key={item.id}
                        className="p-2.5 rounded-xl border border-gray-100 dark:border-gray-700/60 bg-gray-50/70 dark:bg-gray-900/40 text-xs flex items-start gap-2.5 animate-fade-in"
                      >
                        <span
                          className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${item.type === "join" ? "bg-emerald-500" : item.type === "submit" ? "bg-blue-500" : item.type === "leave" ? "bg-amber-500" : "bg-indigo-500"}`}
                        />

                        <div className="min-w-0 flex-1">
                          <p className="text-gray-800 dark:text-gray-200 font-medium leading-snug">
                            {item.message}
                          </p>
                          <span className="text-[10px] text-gray-400 mt-0.5 block">
                            {item.time}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
