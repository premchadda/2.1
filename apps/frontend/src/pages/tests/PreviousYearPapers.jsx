import { useState, useMemo } from "react";
import { getPypCatalogResponse } from "../../shared/lib/pypAPI.js";
import ModernPagination from "../../shared/components/ui/ModernPagination.jsx";
import { logger } from "@trstprep/shared-config";
import {
  FileText,
  Download,
  Search,
  Calendar,
  ChevronRight,
  Lock,
  Target,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import api from "../../shared/lib/api";
import { useAuth } from "../../shared/providers/AuthContext";
import { checkFeatureAccess } from "../../shared/utils/pass-helpers.js";
import { useNavigate } from "react-router-dom";
import { AnimatedHero, Breadcrumb } from "../../shared/components";
import { getPublicStats } from "../../shared/lib/dataService";
import { useEffect } from "react";

export default function PreviousYearPapers() {
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState("");
  const [examFilter, setExamFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [page, setPage] = useState(1);
  const pageSize = 20;
  const [platformStats, setPlatformStats] = useState({
    mockTests: null,
    examsCovered: null,
  });

  useEffect(() => {
    if (authLoading) return;
    const controller = new AbortController();
    const fetchStats = async () => {
      try {
        const stats = await getPublicStats();
        if (controller.signal.aborted) return;
        if (stats) {
          setPlatformStats({
            mockTests: stats.mockTests ?? null,
            examsCovered: stats.examsCovered ?? null,
          });
        }
      } catch (error) {
        if (error.name !== "AbortError")
          logger.error("Failed to fetch stats:", error);
      }
    };
    fetchStats();
    return () => controller.abort();
  }, [authLoading]);

  const hasDownloadAccess =
    checkFeatureAccess("pdf_downloads", user?.passType || "free") ||
    user?.role === "admin";

  // Fetch Categories/Exams for Filter
  const { data: categories = [] } = useQuery({
    queryKey: ["exam-categories-pyq"],
    queryFn: async () => {
      const response = await api.get("/api/exam-categories");
      return response.data?.data || [];
    },
    staleTime: 1000 * 60 * 60,
    enabled: !authLoading,
  });

  // Fetch Papers from Real API
  const {
    data: paperData,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["previous-year-papers", examFilter, yearFilter, page],
    enabled: !authLoading,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams();
      if (examFilter !== "all") params.append("exam", examFilter);
      if (yearFilter !== "all") params.append("year", yearFilter);
      params.set("page", String(page));
      params.set("limit", String(pageSize));
      const response = await getPypCatalogResponse(
        `/api/previous-year-papers?${params}`,
        { signal },
        api,
      );
      const dto = response.data;
      if (dto?.success === false || !Array.isArray(dto?.data)) {
        throw new Error("Invalid PYP archive response");
      }
      // Server totals, not the length of the first 20-row page.
      return {
        papers: dto.data,
        total: dto.total ?? null,
        availableYears: dto.availableYears ?? [],
        totalPages: dto.pagination?.totalPages ?? null,
      };
    },
    staleTime: 1000 * 60,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    refetchInterval: 1000 * 60,
    refetchIntervalInBackground: false,
  });
  const papers = useMemo(() => paperData?.papers ?? [], [paperData]);
  const total = paperData?.total ?? null;
  const totalPages = paperData?.totalPages ?? 1;

  // Derived filters
  const examsList = useMemo(() => {
    const list = ["all"];
    categories.forEach((cat) => {
      if (cat.name && !list.includes(cat.name)) list.push(cat.name);
    });
    // Also include exams from papers if any are missing from categories
    papers.forEach((p) => {
      if (p.exam && !list.includes(p.exam)) list.push(p.exam);
    });
    return list;
  }, [categories, papers]);

  const yearsList = useMemo(() => {
    const list = ["all"];
    const currentYear = new Date().getFullYear();
    for (let y = currentYear; y >= currentYear - 5; y--) {
      list.push(String(y));
    }
    // Prefer all available years from the server, not just the current page.
    (paperData?.availableYears ?? []).forEach((year) => {
      if (!list.includes(String(year))) list.push(String(year));
    });
    // Add years from actual papers
    papers.forEach((p) => {
      if (p.year && !list.includes(String(p.year))) list.push(String(p.year));
    });
    return list.sort((a, b) => b - a);
  }, [papers, paperData]);

  const filteredPapers = useMemo(() => {
    return papers.filter(
      (p) =>
        p.title?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        p.exam?.toLowerCase().includes(searchTerm.toLowerCase()),
    );
  }, [papers, searchTerm]);

  const yearsDepthLabel = useMemo(() => {
    const numericYears = (
      paperData?.availableYears?.length
        ? paperData.availableYears
        : papers.map((p) => p.year)
    )
      .map(Number)
      .filter((y) => Number.isFinite(y) && y > 1900);
    if (numericYears.length === 0) return "—";
    const span = Math.max(...numericYears) - Math.min(...numericYears) + 1;
    return String(span);
  }, [papers, paperData]);

  return (
    <div className="min-h-screen bg-[#f8fafc]">
      {/* Header & Breadcrumb */}
      <div className="hidden sm:block bg-white border-b border-gray-100">
        <div className="max-w-6xl mx-auto px-4">
          <Breadcrumb
            items={[{ label: "Home", path: "/" }, { label: "PYQ Archive" }]}
          />
        </div>
      </div>

      <AnimatedHero
        pageType="pyqPaper"
        title="Official Previous Year Papers"
        subtitle="Practice with authentic question papers to understand real exam standards and patterns."
        compact={true}
      />

      <div className="max-w-6xl mx-auto px-4 py-6">
        {/* Compact Filters */}
        <div className="bg-white dark:bg-slate-800 rounded-lg border border-gray-100 dark:border-slate-700 p-2 mb-6">
          <div className="flex flex-row items-center gap-2">
            {/* Search */}
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
              <input
                aria-label="Search papers"
                type="text"
                placeholder="Search papers..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-8 pr-8 py-1.5 text-sm border border-gray-200 rounded-md focus:ring-1 focus:ring-brand-start focus:border-brand-start transition-all"
              />
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5"
                >
                  <ChevronRight className="w-3.5 h-3.5 rotate-45" />
                </button>
              )}
            </div>

            {/* Exam Filter */}
            <select
              aria-label="Exam filter"
              value={examFilter}
              onChange={(e) => {
                setExamFilter(e.target.value);
                setPage(1);
              }}
              className="px-2 py-1.5 text-xs border border-gray-200 rounded-md bg-white focus:ring-1 focus:ring-brand-start flex-shrink-0"
            >
              {examsList.map((exam) => (
                <option key={exam} value={exam}>
                  {exam === "all" ? "All Exams" : exam}
                </option>
              ))}
            </select>

            {/* Year Filter */}
            <select
              aria-label="Year filter"
              value={yearFilter}
              onChange={(e) => {
                setYearFilter(e.target.value);
                setPage(1);
              }}
              className="px-2 py-1.5 text-xs border border-gray-200 rounded-md bg-white focus:ring-1 focus:ring-brand-start flex-shrink-0 hidden sm:block"
            >
              {yearsList.map((year) => (
                <option key={year} value={year}>
                  {year === "all" ? "All Years" : year}
                </option>
              ))}
            </select>

            {/* Results Count */}
            <span className="text-xs text-gray-500 flex-shrink-0 hidden md:inline">
              {authLoading || isLoading
                ? "Loading count…"
                : isError
                  ? "Count unavailable"
                  : searchTerm
                    ? `${filteredPapers.length} matches on this page`
                    : total === null
                      ? `${papers.length} shown`
                      : `${total} found`}
            </span>

            {/* Clear Button */}
            {(examFilter !== "all" || yearFilter !== "all" || searchTerm) && (
              <button
                onClick={() => {
                  setExamFilter("all");
                  setYearFilter("all");
                  setSearchTerm("");
                  setPage(1);
                }}
                className="text-xs text-brand-start font-medium hover:underline flex-shrink-0"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* content */}
        {authLoading || isLoading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading previous year papers"
            className="space-y-4"
          >
            <span className="sr-only">Curating Papers...</span>

            {/* Filter Results Summary Strip Skeleton */}
            <div className="flex items-center justify-between gap-3 px-1">
              <div
                aria-hidden="true"
                className="h-4 w-36 rounded skeleton-enhanced"
              />
              <div className="flex items-center gap-2">
                <div
                  aria-hidden="true"
                  className="h-6 w-20 rounded-full skeleton-enhanced"
                />
                <div
                  aria-hidden="true"
                  className="h-6 w-20 rounded-full skeleton-enhanced"
                />
              </div>
            </div>

            {/* PYP Papers Card Grid Skeleton */}
            <div className="grid gap-6">
              {[1, 2, 3, 4].map((card) => (
                <div
                  key={card}
                  className="bg-white dark:bg-slate-800 rounded-[2rem] border border-gray-100 dark:border-slate-700 p-4 sm:p-6 space-y-5"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex flex-col gap-2">
                      <div
                        aria-hidden="true"
                        className="h-6 w-24 rounded-full skeleton-enhanced"
                      />
                      <div
                        aria-hidden="true"
                        className="h-6 w-20 rounded-full skeleton-enhanced"
                      />
                    </div>
                    <div
                      aria-hidden="true"
                      className="w-12 h-12 rounded-2xl skeleton-enhanced shrink-0"
                    />
                  </div>

                  <div
                    aria-hidden="true"
                    className="h-6 w-3/4 max-w-md rounded skeleton-enhanced"
                  />

                  <div className="flex flex-wrap gap-2">
                    {[1, 2, 3].map((tag) => (
                      <div
                        key={tag}
                        aria-hidden="true"
                        className="h-6 w-20 rounded-md skeleton-enhanced"
                      />
                    ))}
                  </div>

                  <div className="flex items-center justify-between py-4 border-t border-gray-100 dark:border-slate-700">
                    <div
                      aria-hidden="true"
                      className="h-4 w-28 rounded skeleton-enhanced"
                    />
                    <div
                      aria-hidden="true"
                      className="h-4 w-20 rounded skeleton-enhanced"
                    />
                  </div>

                  <div
                    aria-hidden="true"
                    className="h-12 w-full rounded-2xl skeleton-enhanced"
                  />
                </div>
              ))}
            </div>
          </div>
        ) : isError ? (
          <div
            role="alert"
            className="text-center bg-white rounded-xl border border-gray-200 p-6"
          >
            <p className="font-semibold">
              Previous year papers could not be loaded
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="mt-3 px-4 py-2 rounded-lg bg-indigo-600 text-white"
            >
              Retry
            </button>
          </div>
        ) : filteredPapers.length > 0 ? (
          <div className="grid gap-6">
            {filteredPapers.map((paper, idx) => (
              <div
                key={paper._id || idx}
                className="group bg-white dark:bg-slate-800 rounded-[2rem] border border-gray-100 dark:border-slate-700 p-4 sm:p-6 hover:border-indigo-200 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 relative overflow-hidden"
              >
                {/* Visual Accent */}
                <div className="absolute -top-12 -right-12 w-24 h-24 bg-indigo-50 rounded-full group-hover:bg-indigo-100 transition-colors duration-300" />

                <div className="relative z-10">
                  <div className="flex items-start justify-between mb-6">
                    <div className="flex flex-col gap-2">
                      <span className="inline-flex items-center px-3 py-1 bg-indigo-50 text-indigo-600 rounded-full text-[11px] font-black uppercase tracking-widest border border-indigo-100/50">
                        {paper.exam}
                      </span>
                      <span className="inline-flex items-center px-3 py-1 bg-slate-100 text-slate-600 rounded-full text-[11px] font-black uppercase tracking-widest w-fit">
                        Year {paper.year}
                      </span>
                    </div>
                    <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center shadow-lg shadow-indigo-100 text-white">
                      <FileText className="w-6 h-6" />
                    </div>
                  </div>

                  <h3 className="font-extrabold text-gray-900 text-lg mb-4 leading-tight group-hover:text-indigo-600 transition-colors">
                    {paper.title}
                  </h3>

                  {Array.isArray(paper.subjects) &&
                    paper.subjects.length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-6">
                        {paper.subjects.slice(0, 3).map((sub, i) => (
                          <span
                            key={i}
                            className="text-[11px] font-bold text-gray-400 border border-gray-100 px-2 py-0.5 rounded-md"
                          >
                            {sub}
                          </span>
                        ))}
                      </div>
                    )}

                  <div className="flex items-center justify-between py-4 border-t border-gray-50">
                    <div className="flex items-center gap-1.5 text-gray-400">
                      <Target className="w-3.5 h-3.5" />
                      <span className="text-[11px] font-black uppercase tracking-tighter">
                        {paper.questions ? `${paper.questions} Questions` : "—"}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-gray-400">
                      <Calendar className="w-3.5 h-3.5" />
                      <span className="text-[11px] font-black uppercase tracking-tighter">
                        Official
                      </span>
                    </div>
                  </div>

                  {hasDownloadAccess ? (
                    <a
                      href={paper.pdfUrl || "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-center gap-2 w-full py-4 bg-gray-900 text-white rounded-2xl font-black text-xs hover:bg-black transition-all shadow-lg shadow-gray-200"
                    >
                      <Download className="w-4 h-4" />
                      DOWNLOAD PDF
                    </a>
                  ) : (
                    <button
                      onClick={() => navigate("/pass")}
                      className="flex items-center justify-center gap-2 w-full py-4 bg-amber-50 text-amber-600 border border-amber-100 rounded-2xl font-black text-xs hover:bg-amber-100 transition-all group/btn"
                    >
                      <Lock className="w-4 h-4 group-hover/btn:scale-110 transition-transform" />
                      UNLOCK WITH PRO PASS
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-8 bg-white dark:bg-slate-800 rounded-[3rem] border border-dashed border-gray-200 dark:border-slate-700">
            <div className="w-20 h-20 bg-gray-50 rounded-full flex items-center justify-center mx-auto mb-6">
              <Search className="w-10 h-10 text-gray-300" />
            </div>
            <h3 className="text-xl font-black text-gray-900 mb-2">
              No Papers Found
            </h3>
            <p className="text-gray-500 font-medium max-w-xs mx-auto mb-8 text-sm">
              {searchTerm
                ? "No papers match your search on this page."
                : "We couldn't find any papers matching your current filters. Try resetting them."}
            </p>
            <button
              onClick={() => {
                setExamFilter("all");
                setYearFilter("all");
                setSearchTerm("");
                setPage(1);
              }}
              className="px-8 py-3 bg-indigo-600 text-white rounded-2xl font-black text-sm hover:bg-indigo-700 transition-all shadow-xl shadow-indigo-100"
            >
              Reset Filters
            </button>
          </div>
        )}

        {!authLoading &&
          !isLoading &&
          !isError &&
          total !== null &&
          totalPages > 1 && (
            <ModernPagination
              page={page}
              totalPages={totalPages}
              total={total}
              limit={pageSize}
              onPageChange={setPage}
              itemName="papers"
            />
          )}

        {/* Global Stats Footer */}
        <div className="mt-20 bg-gray-900 dark:bg-slate-800 rounded-[3rem] p-4 md:p-6 text-white dark:text-slate-100 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-64 h-64 bg-indigo-500/10 rounded-full blur-[100px]" />
          <div className="relative z-10 grid grid-cols-2 md:grid-cols-4 gap-6 sm:gap-8 text-center">
            <div>
              <p className="text-xl sm:text-2xl md:text-3xl lg:text-5xl font-black mb-1">
                {platformStats.mockTests ?? "—"}
              </p>
              <p className="text-[11px] md:text-xs font-black text-indigo-300 uppercase tracking-[0.2em]">
                Mock Tests
              </p>
            </div>
            <div>
              <p className="text-xl sm:text-2xl md:text-3xl lg:text-5xl font-black mb-1">
                {platformStats.examsCovered ?? "—"}
              </p>
              <p className="text-[11px] md:text-xs font-black text-indigo-300 uppercase tracking-[0.2em]">
                Exams Covered
              </p>
            </div>
            <div>
              <p className="text-xl sm:text-2xl md:text-3xl lg:text-5xl font-black mb-1">
                {yearsDepthLabel}
              </p>
              <p className="text-[11px] md:text-xs font-black text-indigo-300 uppercase tracking-[0.2em]">
                Years Depth
              </p>
            </div>
            <div>
              <p className="text-xl sm:text-2xl md:text-3xl lg:text-5xl font-black mb-1">
                FREE
              </p>
              <p className="text-[11px] md:text-xs font-black text-indigo-300 uppercase tracking-[0.2em]">
                View Access
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
