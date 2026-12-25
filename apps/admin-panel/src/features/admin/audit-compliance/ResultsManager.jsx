import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect, useCallback, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import {
  FileText,
  Search,
  Download,
  Eye,
  BarChart2,
  X,
  Trophy,
} from "lucide-react";
import { adminAPI } from "../../../shared/lib/dataService.js";
import { toast } from "react-hot-toast";
import { useAuth } from "../../../shared/providers/AuthContext";
import { canAccessResource } from "../../../shared/lib/rbac";

// FIX C6: ResultsManager now has working Export CSV, View Details modal, and Analytics buttons
const formatAnswerDisplay = (
  rawVal,
  explicitLetter,
  explicitText,
  options = [],
) => {
  const isBlank =
    rawVal === "-" || rawVal === "" || rawVal === null || rawVal === undefined;
  if (isBlank && !explicitLetter && !explicitText) {
    return { letter: null, text: null, display: "—", isSkipped: true };
  }
  let letter = explicitLetter || null;
  let text = explicitText || null;

  if (!letter) {
    if (typeof rawVal === "string" && /^[A-Za-z]$/.test(rawVal.trim())) {
      letter = rawVal.trim().toUpperCase();
      const idx = letter.charCodeAt(0) - 65;
      if (!text && Array.isArray(options) && options[idx] !== undefined) {
        const opt = options[idx];
        text =
          typeof opt === "object"
            ? (opt?.text ?? opt?.label ?? opt?.value ?? "")
            : String(opt);
      }
    } else {
      const num = Number(rawVal);
      if (Number.isInteger(num) && num >= 0 && num < 26) {
        letter = String.fromCharCode(65 + num);
        if (!text && Array.isArray(options) && options[num] !== undefined) {
          const opt = options[num];
          text =
            typeof opt === "object"
              ? (opt?.text ?? opt?.label ?? opt?.value ?? "")
              : String(opt);
        }
      }
    }
  }

  const display = letter
    ? text
      ? `${letter}. ${text}`
      : letter
    : String(rawVal ?? "—");
  return { letter, text, display, isSkipped: false };
};

export default function ResultsManager() {
  const { user } = useAuth();
  const permissions = Array.isArray(user?.permissions) ? user.permissions : [];
  const canViewRankings = canAccessResource(
    permissions,
    "analytics",
    permissions.includes("*"),
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedType = searchParams.get("assessmentType");
  const assessmentType = ["quiz", "test", "catalog-quiz"].includes(
    requestedType,
  )
    ? requestedType
    : "all";
  const catalogResults = assessmentType === "catalog-quiz";
  const resultTitle = catalogResults
    ? "Catalog Quiz Results"
    : assessmentType === "quiz"
      ? "Quiz Results"
      : assessmentType === "test"
        ? "Test Results"
        : "Assessment Results";

  const [results, setResults] = useState([]);
  const [resultsTruncated, setResultsTruncated] = useState(null);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState(
    () => searchParams.get("search") || "",
  );
  const [filter, setFilter] = useState(
    () => searchParams.get("status") || "all",
  );
  const [testIdFilter, setTestIdFilter] = useState(
    () => searchParams.get("testId") || "all",
  );
  const [seriesIdFilter, setSeriesIdFilter] = useState(
    () => searchParams.get("seriesId") || "all",
  );
  const [fromDate, setFromDate] = useState(
    () => searchParams.get("from") || "",
  );
  const [toDate, setToDate] = useState(() => searchParams.get("to") || "");
  const [scopeFilters, setScopeFilters] = useState(() =>
    Object.fromEntries(
      ["examId", "stageId", "seasonId"].map((key) => [
        key,
        searchParams.get(key) || "all",
      ]),
    ),
  );
  const [scopeOptions, setScopeOptions] = useState({
    examId: [],
    stageId: [],
    seasonId: [],
  });
  useEffect(() => {
    if (catalogResults) return;
    let active = true;
    Promise.all(
      [
        ["examId", "getExams"],
        ["stageId", "getStages"],
        ["seasonId", "getExamSeasons"],
      ].map(async ([key, method]) => {
        if (typeof adminAPI[method] !== "function") return;
        try {
          const response = await adminAPI[method]();
          const data = response?.data?.data ?? response?.data ?? [];
          if (active && Array.isArray(data))
            setScopeOptions((previous) => ({ ...previous, [key]: data }));
        } catch {
          if (active)
            toast.error(`Unable to load ${key.replace("Id", "")} filters`);
        }
      }),
    );
    return () => {
      active = false;
    };
  }, [catalogResults]);
  const [testsList, setTestsList] = useState([]);
  const [seriesList, setSeriesList] = useState([]);
  const [selectedResult, setSelectedResult] = useState(null);
  const [showAnalytics, setShowAnalytics] = useState(null);
  const [detailAttempt, setDetailAttempt] = useState(null);
  const [questionDetail, setQuestionDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(15);
  const resultRequest = useRef(0);
  const hasRequestedResults = useRef(false);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    assessmentType,
    searchTerm,
    filter,
    testIdFilter,
    seriesIdFilter,
    scopeFilters,
    fromDate,
    toDate,
  ]);

  // Parse "85%"-style strings as well as numbers.
  const pctOf = (v) => {
    if (typeof v === "string") {
      const n = parseFloat(v);
      return Number.isFinite(n) ? n : 0;
    }
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const isResultPassed = (r) => {
    if (typeof r?.passed === "boolean") return r.passed;
    if (r?.passingMarks !== null && r?.passingMarks !== undefined) {
      return (Number(r?.score) || 0) >= Number(r.passingMarks);
    }
    return pctOf(r?.percentage) >= 50;
  };

  const fetchResults = useCallback(async () => {
    const request = ++resultRequest.current;
    try {
      const pageLimit = 500;
      const filterParams = {
        ...(!catalogResults
          ? Object.fromEntries(
              Object.entries(scopeFilters).filter(
                ([, value]) => value !== "all",
              ),
            )
          : {}),
        ...(assessmentType !== "all" ? { assessmentType } : {}),
        ...(!catalogResults && testIdFilter !== "all"
          ? { testId: testIdFilter }
          : {}),
        ...(!catalogResults && seriesIdFilter !== "all"
          ? { seriesId: seriesIdFilter }
          : {}),
        ...(filter !== "all" ? { status: filter } : {}),
        ...(searchTerm.trim() ? { search: searchTerm.trim() } : {}),
        ...(fromDate ? { from: fromDate } : {}),
        ...(toDate ? { to: toDate } : {}),
      };
      const firstRes = await adminAPI.getResults({
        page: 1,
        limit: pageLimit,
        ...filterParams,
      });
      if (!firstRes || request !== resultRequest.current) return;
      if (firstRes.data?.success) {
        let allRows = firstRes.data.data || [];
        const totalPagesCount = firstRes.data?.pagination?.totalPages || 1;
        const totalRecordsCount = firstRes.data?.pagination?.total ?? null;
        const maxPages = Math.min(totalPagesCount, 10);
        if (maxPages > 1) {
          const rest = await Promise.all(
            Array.from({ length: maxPages - 1 }, (_, i) =>
              adminAPI.getResults({
                page: i + 2,
                limit: pageLimit,
                ...filterParams,
              }),
            ),
          );
          for (const r of rest) {
            if (r?.data?.success && Array.isArray(r.data.data)) {
              allRows = allRows.concat(r.data.data);
            }
          }
        }
        if (request === resultRequest.current) {
          setResults(allRows);
          setResultsTruncated(
            totalPagesCount > 10
              ? { shown: allRows.length, total: totalRecordsCount }
              : null,
          );
        }
      }
    } catch (error) {
      if (request !== resultRequest.current) return;
      logger.error("Failed to fetch results:", error);
      toast.error("Failed to load results");
      setResults([]);
      setResultsTruncated(null);
    } finally {
      if (request === resultRequest.current) setLoading(false);
    }
  }, [
    assessmentType,
    catalogResults,
    testIdFilter,
    seriesIdFilter,
    scopeFilters,
    filter,
    searchTerm,
    fromDate,
    toDate,
  ]);

  useEffect(() => {
    if (catalogResults) return;
    let active = true;
    if (typeof adminAPI.getTests === "function") {
      Promise.resolve(adminAPI.getTests({ limit: 200 }))
        .then((res) => {
          const rows = res?.data?.data?.tests || res?.data?.data || [];
          if (active && Array.isArray(rows)) setTestsList(rows);
        })
        .catch(() => {});
    }
    if (typeof adminAPI.getTestSeries === "function") {
      Promise.resolve(adminAPI.getTestSeries({ limit: 200 }))
        .then((res) => {
          const rows = res?.data?.data || [];
          if (active && Array.isArray(rows)) setSeriesList(rows);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [catalogResults]);

  useEffect(() => {
    const timer = setTimeout(
      () => {
        hasRequestedResults.current = true;
        void fetchResults();
      },
      hasRequestedResults.current ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      resultRequest.current += 1;
    };
  }, [fetchResults]);

  // FIX C6: Export CSV handler (exports the FILTERED set, CSV-sanitized)
  const sanitizeCsvCell = (v) => {
    // Double inner quotes; prefix formula triggers (=/+/-/@) to block CSV
    // injection when opened in spreadsheets.
    const s = String(v ?? "");
    const escaped = s.replace(/"/g, '""');
    return /^[=+\-@]/.test(escaped) ? `"'${escaped}"` : `"${escaped}"`;
  };
  const handleExportCSV = () => {
    if (filteredResults.length === 0) {
      toast.error("No results to export");
      return;
    }
    const headers = [
      "User",
      "Test",
      "Score",
      "Total Marks",
      "Percentage",
      "Rank",
      "Time (min)",
      "Date",
    ];
    const csvContent = [
      headers.join(","),
      ...filteredResults.map((r) =>
        [
          sanitizeCsvCell(r.userName || ""),
          sanitizeCsvCell(r.testName || ""),
          r.score || 0,
          r.totalMarks || 0,
          `${pctOf(r.percentage) || 0}%`,
          r.rank ? `#${r.rank}` : "-",
          r.timeTaken ?? 0,
          r.attemptedAt ? new Date(r.attemptedAt).toLocaleDateString() : "-",
        ].join(","),
      ),
    ].join("\n");

    const BOM = "\uFEFF";
    const blob = new Blob([BOM + csvContent], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `results_export_${Date.now()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success(`Exported ${filteredResults.length} results to CSV`);
  };

  // FIX C6: Analytics view handler — fetch per-attempt question-wise detail
  const handleViewAnalytics = (result) => {
    setShowAnalytics(result);
  };

  useEffect(() => {
    if (!showAnalytics) {
      setDetailAttempt(null);
      setQuestionDetail(null);
      setDetailError(null);
      return;
    }
    const attemptId =
      showAnalytics?._id || showAnalytics?.id || showAnalytics?.attemptId;
    if (!attemptId || typeof adminAPI.getResultDetail !== "function") {
      setDetailError("detail-unavailable");
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    setDetailAttempt(null);
    setQuestionDetail(null);
    adminAPI
      .getResultDetail(attemptId)
      .then((res) => {
        if (cancelled) return;
        const payload = res?.data?.data ?? res?.data ?? null;
        if (payload?.attempt) {
          setDetailAttempt(payload.attempt);
        }
        const questions =
          payload?.questions ||
          payload?.answers ||
          payload?.attempt_answers ||
          payload?.items ||
          null;
        if (Array.isArray(questions) && questions.length > 0) {
          setQuestionDetail(questions);
        } else {
          // Endpoint exists but exposes no per-question rows — fall back to
          // the per-attempt summary already in hand (no fake data generated).
          setDetailError("no-question-rows");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        // Missing endpoint (404) or forbidden: surface summary-only view.
        setDetailError(
          err?.response?.status === 404 ? "endpoint-missing" : "fetch-failed",
        );
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showAnalytics]);

  const filteredResults = results.filter((r) => {
    if (assessmentType !== "all" && r.assessmentType !== assessmentType)
      return false;
    const search = searchTerm.toLowerCase();
    const matchesSearch =
      !search ||
      (r.userName || "").toLowerCase().includes(search) ||
      (r.testName || "").toLowerCase().includes(search) ||
      (r.seriesName || "").toLowerCase().includes(search) ||
      String(r.id || "").includes(search);
    const passed = isResultPassed(r);
    const matchesFilter =
      filter === "all" ||
      (filter === "passed" && passed) ||
      (filter === "failed" && !passed);
    const matchesTest =
      catalogResults ||
      testIdFilter === "all" ||
      String(r.testId ?? "") === String(testIdFilter);
    const matchesSeries =
      catalogResults ||
      seriesIdFilter === "all" ||
      String(r.seriesId ?? "") === String(seriesIdFilter);
    const attemptedTs = r.attemptedAt
      ? new Date(r.attemptedAt).getTime()
      : null;
    const matchesFrom =
      !fromDate || !attemptedTs || attemptedTs >= new Date(fromDate).getTime();
    const matchesTo =
      !toDate ||
      !attemptedTs ||
      attemptedTs <= new Date(`${toDate}T23:59:59.999Z`).getTime();
    return (
      matchesSearch &&
      matchesFilter &&
      matchesTest &&
      matchesSeries &&
      matchesFrom &&
      matchesTo
    );
  });

  const totalPages = Math.ceil(filteredResults.length / pageSize);
  // Clamp currentPage when filtering shrinks the result set.
  useEffect(() => {
    if (totalPages > 0 && currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);
  const paginatedResults = filteredResults.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  const pct = (r) => pctOf(r?.percentage);
  const stats = {
    total: results.length,
    passed: results.filter((r) => isResultPassed(r)).length,
    failed: results.filter((r) => !isResultPassed(r)).length,
    avgScore:
      results.length > 0
        ? Math.round(
            results.reduce((sum, r) => sum + pct(r), 0) / results.length,
          )
        : 0,
  };

  const getScoreColor = (percentage) => {
    const n = pctOf(percentage);
    if (n >= 75) return "text-green-600 dark:text-green-400";
    if (n >= 50) return "text-yellow-600";
    return "text-red-600 dark:text-red-400";
  };

  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading test results"
        className="p-3 sm:p-4 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 mb-2">
          <div className="space-y-2">
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-7 w-40 rounded-lg"
            />
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-4 w-56 rounded"
            />
          </div>
          <div
            aria-hidden="true"
            className="skeleton-enhanced h-10 w-32 rounded-lg"
          />
        </div>

        {/* Stats Skeleton */}
        <div className="p-3 grid grid-cols-2 md:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow border dark:border-gray-700 space-y-2"
            >
              <div
                aria-hidden="true"
                className="skeleton-enhanced h-3.5 w-24 rounded"
              />
              <div
                aria-hidden="true"
                className="skeleton-enhanced h-7 w-16 rounded-md"
              />
            </div>
          ))}
        </div>

        {/* Filters Skeleton */}
        <div className="flex flex-col sm:flex-row gap-4">
          <div
            aria-hidden="true"
            className="skeleton-enhanced h-10 flex-1 rounded-lg"
          />
          <div
            aria-hidden="true"
            className="skeleton-enhanced h-10 w-full sm:w-36 rounded-lg"
          />
        </div>

        {/* Table Skeleton */}
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 dark:bg-gray-900">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    User
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Test
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Score
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Percentage
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Rank
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Time
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Date
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {Array.from({ length: 8 }).map((_, idx) => (
                  <tr key={idx}>
                    <td className="px-4 py-3">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-4 w-28 rounded"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-4 w-40 rounded"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-4 w-14 rounded"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-4 w-12 rounded"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-6 w-12 rounded"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-4 w-16 rounded"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div
                        aria-hidden="true"
                        className="skeleton-enhanced h-4 w-20 rounded"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-2">
                        <div
                          aria-hidden="true"
                          className="skeleton-enhanced h-6 w-6 rounded"
                        />
                        <div
                          aria-hidden="true"
                          className="skeleton-enhanced h-6 w-6 rounded"
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-4">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {resultTitle}
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            {assessmentType === "quiz"
              ? "Quiz attempts recorded by the test runner"
              : "View and analyze assessment attempts"}
          </p>
        </div>
        {/* Header Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {canViewRankings && !catalogResults && (
            <Link
              to={
                testIdFilter === "all"
                  ? "/admin/leaderboards"
                  : `/admin/leaderboards?testId=${encodeURIComponent(testIdFilter)}`
              }
              className="flex items-center gap-2 px-4 py-2 border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 rounded-lg hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-sm font-semibold transition"
            >
              <Trophy className="w-4 h-4" /> Leaderboards
            </Link>
          )}
          <button
            type="button"
            onClick={handleExportCSV}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 text-sm font-semibold transition"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="p-3 grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow border">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Total Attempts
          </p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white">
            {stats.total}
          </p>
        </div>
        <div className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow border">
          <p className="text-sm text-gray-500 dark:text-gray-400">Passed</p>
          <p className="text-2xl font-bold text-green-600 dark:text-green-400">
            {stats.passed}
          </p>
        </div>
        <div className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow border">
          <p className="text-sm text-gray-500 dark:text-gray-400">Failed</p>
          <p className="text-2xl font-bold text-red-600 dark:text-red-400">
            {stats.failed}
          </p>
        </div>
        <div className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow border">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Average Score
          </p>
          <p className="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
            {stats.avgScore}%
          </p>
        </div>
      </div>

      <nav
        aria-label="Assessment result type"
        className="mb-4 flex flex-wrap gap-2"
      >
        {[
          ["all", "All Results"],
          ["test", "Test Results"],
          ["quiz", "Quiz Results"],
          ["catalog-quiz", "Catalog Quiz Results"],
        ].map(([type, label]) => (
          <button
            key={type}
            type="button"
            aria-pressed={type === assessmentType}
            onClick={() => {
              const next = new URLSearchParams(searchParams);
              if (type === "all") next.delete("assessmentType");
              else next.set("assessmentType", type);
              setSearchParams(next);
            }}
            className={`rounded-lg px-3 py-2 text-sm font-semibold ${
              type === assessmentType
                ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200"
                : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {/* Filters */}
      <div className="bg-white dark:bg-gray-800 p-3 sm:p-4 rounded-xl border border-gray-200 dark:border-gray-700 mb-6 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 dark:text-gray-500 w-4 h-4" />
            <input
              type="text"
              aria-label="Search by user or test"
              placeholder="Search by user, test, series, or attempt ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <select
            aria-label="Filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
          >
            <option value="all">All Results</option>
            <option value="passed">Passed</option>
            <option value="failed">Failed</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {!catalogResults && (
            <>
              {[
                ["examId", "Exam"],
                ["stageId", "Stage"],
                ["seasonId", "Cycle"],
              ].map(([key, label]) => (
                <select
                  key={key}
                  aria-label={`Filter by ${label.toLowerCase()}`}
                  value={scopeFilters[key]}
                  onChange={(event) => {
                    setScopeFilters((previous) => ({
                      ...previous,
                      [key]: event.target.value,
                    }));
                    setCurrentPage(1);
                  }}
                  className="px-3 py-2 bg-white dark:bg-gray-900 border rounded-lg text-sm"
                >
                  <option value="all">All {label}s</option>
                  {(scopeOptions[key] || []).map((item, index) => {
                    // /admin/exams exposes the public slug as `id` and the
                    // numeric DB id as `_id`; results filter on
                    // tests.exam_id (INTEGER), so prefer the internal id.
                    const optionId =
                      key === "examId"
                        ? (item._id ?? item.id)
                        : (item.id ?? item._id);
                    return (
                      <option
                        key={optionId ?? `${key}-${index}`}
                        value={optionId ?? ""}
                      >
                        {item.name || item.title || item.label || item.year}
                      </option>
                    );
                  })}
                </select>
              ))}

              <select
                aria-label="Filter by test series"
                value={seriesIdFilter}
                onChange={(e) => setSeriesIdFilter(e.target.value)}
                className="px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
              >
                <option value="all">All Test Series</option>
                {seriesList.map((s) => {
                  const sid = s.id ?? s._id;
                  return (
                    <option key={sid} value={sid}>
                      {s.title || s.name || `Series #${sid}`}
                    </option>
                  );
                })}
              </select>

              <select
                aria-label="Filter by test"
                value={testIdFilter}
                onChange={(e) => setTestIdFilter(e.target.value)}
                className="px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
              >
                <option value="all">All Tests</option>
                {testsList.map((t) => {
                  const tid = t.id ?? t._id;
                  return (
                    <option key={tid} value={tid}>
                      {t.title || t.name || `Test #${tid}`}
                    </option>
                  );
                })}
              </select>
            </>
          )}

          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
          />

          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-3 py-2 bg-white dark:bg-gray-900 text-gray-900 dark:text-white border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:ring-2 focus:ring-indigo-500"
          />
        </div>
      </div>

      {/* Truncation Notice */}
      {resultsTruncated && (
        <div
          role="status"
          className="mb-4 p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-xs sm:text-sm text-amber-800 dark:text-amber-300"
        >
          Showing the first{" "}
          <strong>{resultsTruncated.shown.toLocaleString()}</strong>
          {resultsTruncated.total
            ? ` of ${resultsTruncated.total.toLocaleString()}`
            : ""}{" "}
          results (10-page / 5,000-row limit reached). Narrow your date, test,
          or search filters to view older attempts.
        </div>
      )}

      {/* Table */}
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 dark:bg-gray-900">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  User
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  Test
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  Score
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  Percentage
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  Rank
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  Time
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  Date
                </th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {paginatedResults.map((result, idx) => (
                <tr
                  key={
                    result._id ?? result.id ?? result.attemptId ?? `row-${idx}`
                  }
                  className="hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900"
                >
                  <td className="px-4 py-3">
                    <p className="font-medium text-gray-900 dark:text-white">
                      {result.userName}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-gray-900 dark:text-white">
                      {result.testName}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-gray-900 dark:text-white">
                    <div>
                      {result.score}/{result.totalMarks}
                    </div>
                    {result.passingMarks !== null &&
                      result.passingMarks !== undefined && (
                        <div className="text-[11px] text-gray-500 dark:text-gray-400">
                          Pass: {result.passingMarks}
                        </div>
                      )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`font-medium ${getScoreColor(result.percentage)}`}
                    >
                      {pctOf(result.percentage)}%
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-1 bg-indigo-100 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-400 rounded text-sm font-medium">
                      {result.rank ? `#${result.rank}` : "–"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-gray-500 dark:text-gray-400">
                    {result.timeTaken ?? 0} min
                  </td>
                  <td className="px-4 py-3 text-gray-500 dark:text-gray-400">
                    {result.attemptedAt
                      ? new Date(result.attemptedAt).toLocaleDateString()
                      : "-"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      {/* FIX C6: View Details button now opens modal */}
                      <button
                        onClick={() => setSelectedResult(result)}
                        className="p-1 text-gray-400 dark:text-gray-500 hover:text-indigo-600 dark:text-indigo-400"
                        title="View Details"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      {/* FIX C6: Analytics button now opens analytics view */}
                      <button
                        onClick={() => handleViewAnalytics(result)}
                        className="p-1 text-gray-400 dark:text-gray-500 hover:text-indigo-600 dark:text-indigo-400"
                        title="Analytics"
                      >
                        <BarChart2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filteredResults.length === 0 && (
          <div className="text-center py-8">
            <FileText className="w-12 h-12 text-gray-300 mx-auto mb-4" />
            <p className="text-gray-500 dark:text-gray-400">No results found</p>
          </div>
        )}
      </div>

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <p className="text-sm text-gray-500 dark:text-gray-400">
            Showing <strong>{(currentPage - 1) * pageSize + 1}</strong>-
            <strong>
              {Math.min(currentPage * pageSize, filteredResults.length)}
            </strong>{" "}
            of <strong>{filteredResults.length}</strong> results
          </p>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            {(() => {
              const startPage = Math.max(
                1,
                Math.min(currentPage - 2, totalPages - 4),
              );
              const endPage = Math.min(totalPages, startPage + 4);
              return (
                <>
                  {Array.from({ length: endPage - startPage + 1 }, (_, i) => {
                    const pageNum = startPage + i;
                    return (
                      <button
                        key={pageNum}
                        onClick={() => setCurrentPage(pageNum)}
                        className={`w-8 h-8 text-sm rounded-lg font-medium ${currentPage === pageNum ? "bg-indigo-600 text-white" : "border hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900"}`}
                      >
                        {pageNum}
                      </button>
                    );
                  })}
                  {endPage < totalPages && (
                    <span className="px-2 text-sm text-gray-400 dark:text-gray-500">
                      …
                    </span>
                  )}
                </>
              );
            })()}
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="px-3 py-1.5 text-sm border rounded-lg disabled:opacity-40 hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* FIX C6: View Details Modal */}
      {selectedResult &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            labelledBy="admin-dialog-85-title"
            onDismiss={() => setSelectedResult(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-700">
              <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50/75 dark:bg-gray-800/75">
                <h2
                  id="admin-dialog-85-title"
                  className="text-lg font-bold text-gray-900 dark:text-white"
                >
                  Result Details
                </h2>
                <button
                  aria-label="Close dialog"
                  type="button"
                  onClick={() => setSelectedResult(null)}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-6 space-y-4">
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                    User
                  </label>
                  <p className="font-semibold text-gray-900 dark:text-white text-base">
                    {selectedResult.userName}
                  </p>
                </div>
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                    Test
                  </label>
                  <p className="font-semibold text-gray-900 dark:text-white text-base">
                    {selectedResult.testName}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-4 bg-gray-50 dark:bg-gray-700/50 p-4 rounded-xl border border-gray-100 dark:border-gray-600">
                  <div>
                    <label className="text-xs font-medium text-gray-500 dark:text-gray-400">
                      Score
                    </label>
                    <p className="font-bold text-gray-900 dark:text-white text-lg">
                      {selectedResult.score} / {selectedResult.totalMarks}
                    </p>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-gray-500 dark:text-gray-400">
                      Percentage
                    </label>
                    <p
                      className={`font-bold text-lg ${getScoreColor(selectedResult.percentage)}`}
                    >
                      {pctOf(selectedResult.percentage)}%
                    </p>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-gray-500 dark:text-gray-400">
                      Rank
                    </label>
                    <p className="font-bold text-indigo-600 dark:text-indigo-400 text-lg">
                      {selectedResult.rank ? `#${selectedResult.rank}` : "–"}
                    </p>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-gray-500 dark:text-gray-400">
                      Passing Marks
                    </label>
                    <p className="font-bold text-gray-900 dark:text-white text-lg">
                      {selectedResult.passingMarks !== null &&
                      selectedResult.passingMarks !== undefined
                        ? selectedResult.passingMarks
                        : "—"}
                      <span
                        className={`ml-2 text-xs px-2 py-0.5 rounded-full font-semibold ${
                          isResultPassed(selectedResult)
                            ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300"
                            : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                        }`}
                      >
                        {isResultPassed(selectedResult) ? "Passed" : "Failed"}
                      </span>
                    </p>
                  </div>
                  <div>
                    <label className="text-xs font-medium text-gray-500 dark:text-gray-400">
                      Time Taken
                    </label>
                    <p className="font-bold text-gray-900 dark:text-white text-lg">
                      {selectedResult.timeTaken ?? 0} min
                    </p>
                  </div>
                </div>
                <div>
                  <label className="text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                    Date
                  </label>
                  <p className="text-sm text-gray-600 dark:text-gray-300">
                    {selectedResult.attemptedAt
                      ? new Date(selectedResult.attemptedAt).toLocaleString()
                      : "-"}
                  </p>
                </div>
              </div>
              <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex justify-end bg-gray-50/50 dark:bg-gray-800/50">
                <button
                  type="button"
                  onClick={() => setSelectedResult(null)}
                  className="px-5 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 font-semibold text-sm rounded-xl transition"
                >
                  Close
                </button>
              </div>
            </div>
          </DialogSurface>,
          document.body,
        )}

      {/* FIX C6: Analytics Modal */}
      {showAnalytics &&
        typeof document !== "undefined" &&
        createPortal(
          <DialogSurface
            labelledBy="admin-dialog-86-title"
            onDismiss={() => setShowAnalytics(null)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-[9999] p-4 animate-fade-in"
          >
            <div className="bg-white dark:bg-gray-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl border border-gray-200 dark:border-gray-700">
              <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between bg-gray-50/75 dark:bg-gray-800/75">
                <h2
                  id="admin-dialog-86-title"
                  className="text-lg font-bold text-gray-900 dark:text-white"
                >
                  Result Analytics
                </h2>
                <button
                  aria-label="Close dialog"
                  type="button"
                  onClick={() => setShowAnalytics(null)}
                  className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-6 space-y-4">
                <div className="text-center">
                  <p className="text-sm text-gray-500 dark:text-gray-400 mb-1">
                    {showAnalytics.userName}
                  </p>
                  <p className="text-lg font-bold text-gray-900 dark:text-white mb-4">
                    {showAnalytics.testName}
                  </p>
                  <div className="inline-flex items-center justify-center w-24 h-24 rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 text-3xl font-black mb-2 shadow-inner">
                    {pctOf(showAnalytics.percentage)}%
                  </div>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    Overall Score: {showAnalytics.score} /{" "}
                    {showAnalytics.totalMarks}
                  </p>
                </div>
                <div className="bg-gray-50 dark:bg-gray-700/50 p-4 rounded-xl border border-gray-100 dark:border-gray-600 space-y-2">
                  <div className="flex justify-between">
                    <span className="text-sm text-gray-500 dark:text-gray-400">
                      Time Taken
                    </span>
                    <span className="font-semibold text-gray-900 dark:text-white">
                      {showAnalytics.timeTaken ?? 0} min
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-gray-500 dark:text-gray-400">
                      Rank
                    </span>
                    <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                      {(detailAttempt?.rank ?? showAnalytics.rank)
                        ? `#${detailAttempt?.rank ?? showAnalytics.rank}`
                        : "–"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-sm text-gray-500 dark:text-gray-400">
                      Passing Marks
                    </span>
                    <span className="font-semibold text-gray-900 dark:text-white">
                      {(detailAttempt?.passingMarks ??
                        showAnalytics.passingMarks) != null
                        ? (detailAttempt?.passingMarks ??
                          showAnalytics.passingMarks)
                        : "—"}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h3 className="text-sm font-bold text-gray-900 dark:text-white">
                      Question-wise breakdown
                    </h3>
                    {Array.isArray(questionDetail) &&
                      questionDetail.some((q) => q.fromSnapshot) && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                          Attempt Snapshot Verified
                        </span>
                      )}
                  </div>
                  {detailLoading && (
                    <div
                      role="status"
                      aria-busy="true"
                      aria-label="Loading question-wise detail"
                      className="space-y-2 rounded-xl border border-gray-100 dark:border-gray-600 p-3"
                    >
                      {Array.from({ length: 3 }).map((_, idx) => (
                        <div key={idx} className="flex items-center gap-3">
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-4 w-6 rounded"
                          />
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-4 flex-1 rounded"
                          />
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-4 w-12 rounded"
                          />
                          <div
                            aria-hidden="true"
                            className="skeleton-enhanced h-4 w-14 rounded"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  {!detailLoading &&
                    Array.isArray(questionDetail) &&
                    questionDetail.length > 0 && (
                      <div className="overflow-x-auto rounded-xl border border-gray-100 dark:border-gray-600">
                        <table className="w-full text-xs">
                          <thead className="bg-gray-50 dark:bg-gray-900">
                            <tr>
                              <th className="px-3 py-2 text-left font-semibold text-gray-500 dark:text-gray-400">
                                #
                              </th>
                              <th className="px-3 py-2 text-left font-semibold text-gray-500 dark:text-gray-400">
                                Question
                              </th>
                              <th className="px-3 py-2 text-left font-semibold text-gray-500 dark:text-gray-400">
                                Selected
                              </th>
                              <th className="px-3 py-2 text-left font-semibold text-gray-500 dark:text-gray-400">
                                Correct
                              </th>
                              <th className="px-3 py-2 text-left font-semibold text-gray-500 dark:text-gray-400">
                                Result
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                            {questionDetail.map((q, idx) => {
                              const qText =
                                q.questionText ||
                                q.question ||
                                q.title ||
                                `Question ${idx + 1}`;
                              const rawSelected =
                                q.selectedOption ??
                                q.selected ??
                                q.userAnswer ??
                                null;
                              const rawCorrect =
                                q.correctOption ??
                                q.correctAnswer ??
                                q.answer ??
                                null;
                              const selectedInfo = formatAnswerDisplay(
                                rawSelected,
                                q.selectedOptionLetter,
                                q.selectedOptionText,
                                q.options,
                              );
                              const correctInfo = formatAnswerDisplay(
                                rawCorrect,
                                q.correctOptionLetter,
                                q.correctOptionText,
                                q.options,
                              );
                              const isSkipped =
                                selectedInfo.isSkipped ||
                                q.isSkipped === true ||
                                q.is_skipped === true;
                              const isCorrect =
                                !isSkipped &&
                                (q.isCorrect ??
                                  q.is_correct ??
                                  (selectedInfo.letter && correctInfo.letter
                                    ? selectedInfo.letter === correctInfo.letter
                                    : String(rawSelected) ===
                                      String(rawCorrect)));
                              return (
                                <tr
                                  key={
                                    q._id ??
                                    q.id ??
                                    q.questionId ??
                                    `row-${idx}`
                                  }
                                >
                                  <td className="px-3 py-2 text-gray-500 dark:text-gray-400">
                                    {q.questionNumber ?? idx + 1}
                                  </td>
                                  <td
                                    className="px-3 py-2 text-gray-900 dark:text-white max-w-[200px] truncate"
                                    title={String(qText)}
                                  >
                                    {String(qText).slice(0, 80)}
                                  </td>
                                  <td
                                    className="px-3 py-2 text-gray-700 dark:text-gray-300 max-w-[140px] truncate"
                                    title={selectedInfo.display}
                                  >
                                    {selectedInfo.display}
                                  </td>
                                  <td
                                    className="px-3 py-2 text-gray-700 dark:text-gray-300 max-w-[140px] truncate"
                                    title={correctInfo.display}
                                  >
                                    {correctInfo.display}
                                  </td>
                                  <td className="px-3 py-2">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                        isCorrect
                                          ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400"
                                          : isSkipped
                                            ? "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400"
                                            : "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400"
                                      }`}
                                    >
                                      {isCorrect
                                        ? "Correct"
                                        : isSkipped
                                          ? "Skipped"
                                          : "Wrong"}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  {!detailLoading &&
                    (!Array.isArray(questionDetail) ||
                      questionDetail.length === 0) && (
                      <div className="rounded-xl border border-dashed border-gray-200 dark:border-gray-600 p-4 text-center">
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Per-attempt summary shown. Question-wise rows are
                          unavailable
                          {detailError === "endpoint-missing"
                            ? " — attempt detail not found (404)."
                            : detailError === "fetch-failed"
                              ? " — detail fetch failed (see list data, no fake rows generated)."
                              : " — this attempt exposes no per-question rows."}
                        </p>
                        <button
                          type="button"
                          disabled
                          title="Question-wise detail unavailable: this attempt has no stored per-question rows"
                          className="mt-3 px-4 py-2 text-xs font-bold rounded-xl bg-gray-100 dark:bg-gray-700 text-gray-400 dark:text-gray-500 cursor-not-allowed"
                        >
                          Question-wise detail unavailable
                        </button>
                      </div>
                    )}
                </div>
              </div>
              <div className="px-6 py-4 border-t border-gray-200 dark:border-gray-700 flex justify-end bg-gray-50/50 dark:bg-gray-800/50">
                <button
                  type="button"
                  onClick={() => setShowAnalytics(null)}
                  className="px-5 py-2 bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-700 dark:text-gray-200 font-semibold text-sm rounded-xl transition"
                >
                  Close
                </button>
              </div>
            </div>
          </DialogSurface>,
          document.body,
        )}
    </div>
  );
}
