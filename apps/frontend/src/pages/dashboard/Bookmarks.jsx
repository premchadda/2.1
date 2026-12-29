import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { logger } from "@trstprep/shared-config";
import { Link, useSearchParams } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import {
  Bookmark,
  Trash2,
  BookOpen,
  FileText,
  Video,
  Flag,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  Search,
  HelpCircle,
  Play,
  List,
  Grid,
  Edit3,
} from "lucide-react";
import { useAuth } from "../../shared/providers/AuthContext";
import { bookmarksAPI, apiClient } from "../../shared/lib/dataService";
import { getVideoUrl } from "../study/studyMaterialUtils";
import { toast } from "react-hot-toast";
import MathRenderer from "../../shared/components/MathRenderer";
import QuestionDetailModal from "./components/QuestionDetailModal";

const PAGE_SIZE = 20;
const PAGES_PER_WINDOW = 10;
const validTotal = (value) => Number.isSafeInteger(value) && value >= 0;
const bookmarkId = (b) => String(b?._id ?? b?.id ?? "");
const nextPageExists = (rows, page, total) =>
  validTotal(total) ? page * PAGE_SIZE < total : rows.length >= PAGE_SIZE;

const categories = [
  {
    id: "question",
    label: "Saved Questions",
    unit: "questions",
    icon: HelpCircle,
    tint: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
  },
  {
    id: "video",
    label: "Videos",
    unit: "videos",
    icon: Video,
    tint: "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300",
  },
  {
    id: "study-material",
    label: "Study Materials",
    unit: "materials",
    icon: BookOpen,
    tint: "bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300",
  },
  {
    id: "chapter",
    label: "Chapters",
    unit: "chapters",
    icon: BookOpen,
    tint: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
  },
  {
    id: "test",
    label: "Tests",
    unit: "tests",
    icon: FileText,
    tint: "bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300",
  },
  {
    id: "other",
    label: "Other Resources",
    unit: "items",
    icon: Bookmark,
    tint: "bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300",
  },
  {
    id: "reported",
    label: "My Reported Doubts",
    unit: "reports",
    icon: Flag,
    tint: "bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300",
  },
];

const card =
  "bg-white dark:bg-gray-800 border border-slate-200 dark:border-gray-700 rounded-xl";
const focus =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900";

function textValue(value) {
  if (!value || value === "[object Object]") return "";
  if (typeof value === "string") {
    if (value.trim().startsWith("{") && value.trim().endsWith("}")) {
      try {
        return textValue(JSON.parse(value));
      } catch {
        /* plain text */
      }
    }
    return value;
  }
  if (typeof value === "object")
    return textValue(
      value.en || value.hi || value.text || value.question || "",
    );
  return String(value);
}

const subjectLabel = (b) => {
  const name = textValue(
    b.item?.subjectName || b.subjectName || b.item?.subject || b.subject,
  );
  return name && !/^\d+$/.test(name) ? name : "Unclassified";
};
const questionTitle = (b) =>
  textValue(
    b.item?.questionText ||
      b.item?.question_text ||
      b.item?.question ||
      b.item?.title ||
      b.title,
  ) || (b.itemId ? `Question #${b.itemId}` : "Saved question");
const resourceTitle = (b) =>
  textValue(b.title || b.item?.title) || "Saved resource";
const dateLabel = (value) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-IN", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
};

function resourceLink(b) {
  const item = b.item;
  if (!item || item.isActive === false || item.is_active === false) return null;
  const id = item.slug || item.publicId || item.id || item._id;
  const seg = (value) => encodeURIComponent(String(value));
  if (!id) return null;
  // Historical chapter/video rows may have been resolved against the wrong
  // table. Do not silently open a different resource on an obvious mismatch.
  if (
    ["chapter", "video"].includes(b.itemType) &&
    b.title &&
    item.title &&
    textValue(b.title).trim() !== textValue(item.title).trim()
  )
    return null;
  switch (b.itemType) {
    case "test": {
      const series = item.seriesSlug || item.seriesId;
      return series
        ? `/test/${seg(series)}/${seg(item.id || item.publicId || id)}/instructions`
        : null;
    }
    case "study-material":
      return `/study/${seg(id)}`;
    case "chapter": {
      const material = item.studyMaterialSlug || item.studyMaterialId;
      return material ? `/study/${seg(material)}/${seg(id)}` : null;
    }
    case "video":
      return getVideoUrl(item);
    default:
      return null;
  }
}

export default function Bookmarks() {
  const { user } = useAuth();
  const identity = user?.id ?? user?._id ?? user?.publicId ?? user?.email;
  return (
    <BookmarksForUser key={user ? `user:${identity}` : "guest"} user={user} />
  );
}

function BookmarksForUser({ user }) {
  const [params, setParams] = useSearchParams();
  const view = categories.some((c) => c.id === params.get("view"))
    ? params.get("view")
    : "all";
  const subject = view === "question" ? params.get("subject") || "" : "";
  const difficulty = view === "question" ? params.get("difficulty") || "" : "";
  const notesOnly = view === "question" && params.get("notes") === "1";
  const search = (params.get("q") || "").slice(0, 200);
  const detailId = params.get("question") || "";
  const [settledSearch, setSettledSearch] = useState(search);
  const [expanded, setExpanded] = useState(false);
  const [layout, setLayout] = useState("list");
  const [rows, setRows] = useState([]);
  const [loadedFilterKey, setLoadedFilterKey] = useState(null);
  const [facets, setFacets] = useState(null);
  const [total, setTotal] = useState(null);
  const [page, setPage] = useState(1);
  const [windowStart, setWindowStart] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [reports, setReports] = useState([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportError, setReportError] = useState(null);
  const [reportsTotal, setReportsTotal] = useState(null);
  const [reportsPage, setReportsPage] = useState(1);
  const [reportsMore, setReportsMore] = useState(false);
  const [directDetail, setDirectDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const bookmarkRequest = useRef(null);
  const pagingRequest = useRef(null);
  const reportRequest = useRef(null);
  const detailRequest = useRef(null);
  const removePending = useRef(new Set());
  const [removing, setRemoving] = useState([]);
  const signedIn = Boolean(user);

  const setFields = useCallback(
    (fields, options = {}) => {
      setParams((previous) => {
        const next = new URLSearchParams(previous);
        for (const [key, value] of Object.entries(fields)) {
          if (value === "" || value == null || value === false)
            next.delete(key);
          else next.set(key, String(value));
        }
        return next;
      }, options);
    },
    [setParams],
  );

  const selectView = (value) => {
    setExpanded(false);
    setSettledSearch("");
    setFields({
      view: value === "all" ? "" : value,
      subject: "",
      difficulty: "",
      notes: "",
      question: "",
      q: "",
    });
  };

  useEffect(() => {
    const timer = setTimeout(() => setSettledSearch(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  // Preserve the last catalog request while Reports is open. Switching back
  // to exactly that view does not reload all saved data unnecessarily.
  const lastCatalog = useRef(null);
  const catalogEnabled = view !== "reported" || Boolean(lastCatalog.current);
  const catalogView =
    view === "reported" ? lastCatalog.current?.view || "all" : view;
  const catalogSubject =
    view === "reported" ? lastCatalog.current?.subject || "" : subject;
  const catalogDifficulty =
    view === "reported" ? lastCatalog.current?.difficulty || "" : difficulty;
  const catalogNotes =
    view === "reported" ? lastCatalog.current?.notesOnly || false : notesOnly;
  const catalogSearch =
    view === "reported" ? lastCatalog.current?.search || "" : settledSearch;
  useEffect(() => {
    if (view !== "reported")
      lastCatalog.current = {
        view: catalogView,
        subject: catalogSubject,
        difficulty: catalogDifficulty,
        notesOnly: catalogNotes,
        search: catalogSearch,
      };
  }, [
    view,
    catalogView,
    catalogSubject,
    catalogDifficulty,
    catalogNotes,
    catalogSearch,
  ]);

  const filters = useMemo(
    () => ({
      itemType: catalogView === "all" ? "" : catalogView,
      subject: catalogSubject,
      q: catalogSearch,
      difficulty: catalogDifficulty,
      hasNotes: catalogNotes,
    }),
    [
      catalogView,
      catalogSubject,
      catalogSearch,
      catalogDifficulty,
      catalogNotes,
    ],
  );

  const filterKey = JSON.stringify(filters);
  const catalogLoading = loading || loadedFilterKey !== filterKey;

  const requestPage = useCallback(
    (target, signal, additional = {}) =>
      bookmarksAPI.getAll(target, PAGE_SIZE, {
        catalog: true,
        includeDetails: true,
        ...filters,
        ...additional,
        signal,
      }),
    [filters],
  );

  const fetchBookmarks = useCallback(
    async (signal) => {
      if (!signal || signal.aborted) return;
      setLoading(true);
      setLoadingMore(false);
      setError(null);
      try {
        const response = await requestPage(1, signal);
        if (signal.aborted) return;
        const data = Array.isArray(response?.data) ? response.data : [];
        setRows(data);
        setFacets(response.facets ?? null);
        const count = validTotal(response.total) ? response.total : null;
        setTotal(count);
        setPage(1);
        setWindowStart(1);
        setHasMore(nextPageExists(data, 1, count));
      } catch (err) {
        if (!signal.aborted) {
          logger.error("Failed to fetch bookmarks:", err?.message ?? err);
          setRows([]);
          setTotal(null);
          setFacets(null);
          setHasMore(false);
          setError("Failed to load saved items. Please try again.");
        }
      } finally {
        if (!signal.aborted) {
          setLoadedFilterKey(filterKey);
          setLoading(false);
        }
      }
    },
    [requestPage, filterKey],
  );

  useEffect(() => {
    if (!signedIn || !catalogEnabled) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    bookmarkRequest.current = controller;
    pagingRequest.current = null;
    void fetchBookmarks(controller.signal);
    return () => bookmarkRequest.current?.abort();
  }, [signedIn, catalogEnabled, fetchBookmarks]);

  const refresh = useCallback(() => {
    bookmarkRequest.current?.abort();
    pagingRequest.current = null;
    const controller = new AbortController();
    bookmarkRequest.current = controller;
    return fetchBookmarks(controller.signal);
  }, [fetchBookmarks]);

  const mounted = useRef(true);
  const refreshCurrent = useRef(refresh);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    refreshCurrent.current = refresh;
  }, [refresh]);

  const fetchReports = useCallback(async (signal, targetPage = 1) => {
    if (!signal || signal.aborted) return;
    setReportsLoading(true);
    setReportError(null);
    try {
      const response = await apiClient.get(
        targetPage === 1
          ? "/api/practice/reports/my"
          : `/api/practice/reports/my?page=${targetPage}`,
        { signal },
      );
      if (!signal.aborted) {
        const data = Array.isArray(response.data?.data)
          ? response.data.data
          : [];
        const count = validTotal(response.data?.total)
          ? response.data.total
          : null;
        setReports((previous) =>
          targetPage === 1
            ? data
            : [
                ...previous,
                ...data.filter(
                  (row) => !previous.some((old) => old.id === row.id),
                ),
              ],
        );
        setReportsTotal(count);
        setReportsPage(targetPage);
        const limit = Number(response.data?.limit) || 50;
        setReportsMore(
          validTotal(count) ? targetPage * limit < count : data.length >= limit,
        );
      }
    } catch (err) {
      if (!signal.aborted) {
        logger.error(
          "Failed to fetch reported questions:",
          err?.message ?? err,
        );
        setReportError("Failed to fetch reported questions.");
      }
    } finally {
      if (!signal.aborted) setReportsLoading(false);
    }
  }, []);
  useEffect(() => {
    if (!signedIn || view !== "reported") return;
    const controller = new AbortController();
    reportRequest.current = controller;
    void fetchReports(controller.signal);
    return () => controller.abort();
  }, [signedIn, view, fetchReports]);

  const loadPage = async (target, replace = false) => {
    const signal = bookmarkRequest.current?.signal;
    if (
      !signal ||
      signal.aborted ||
      pagingRequest.current ||
      loading ||
      target < 1
    )
      return;
    pagingRequest.current = signal;
    setLoadingMore(true);
    try {
      const response = await requestPage(target, signal);
      if (signal.aborted) return;
      const data = Array.isArray(response.data) ? response.data : [];
      setRows((previous) => {
        if (replace) return data;
        const ids = new Set(previous.map(bookmarkId));
        return [
          ...previous,
          ...data.filter((row) => !ids.has(bookmarkId(row))),
        ];
      });
      if (replace) setWindowStart(target);
      setPage(target);
      if (response.facets) setFacets(response.facets);
      if (validTotal(response.total)) setTotal(response.total);
      setHasMore(
        nextPageExists(
          data,
          target,
          validTotal(response.total) ? response.total : total,
        ),
      );
    } catch (err) {
      if (!signal.aborted) {
        logger.error("Failed to load more bookmarks:", err?.message ?? err);
        toast.error("Failed to load more items.");
      }
    } finally {
      if (pagingRequest.current === signal) pagingRequest.current = null;
      if (!signal.aborted) setLoadingMore(false);
    }
  };

  const questionRows = rows.filter((row) => row.itemType === "question");
  const activeIndex = (catalogLoading ? [] : questionRows).findIndex(
    (row) => bookmarkId(row) === detailId,
  );
  const activeDetail =
    activeIndex >= 0
      ? questionRows[activeIndex]
      : directDetail?.id === detailId
        ? directDetail.bookmark
        : null;

  // Direct URL entry can point to an older question outside the loaded page.
  // Fetch the exact owner-scoped bookmark, never substitute page 1.
  useEffect(() => {
    if (!signedIn || !detailId || activeIndex >= 0 || catalogLoading) return;
    const controller = new AbortController();
    detailRequest.current = controller;
    setDetailLoading(true);
    setDetailError(null);
    setDirectDetail(null);
    bookmarksAPI
      .getAll(1, 1, {
        catalog: true,
        itemType: "question",
        bookmarkId: detailId,
        includeDetails: true,
        signal: controller.signal,
      })
      .then((response) => {
        if (controller.signal.aborted) return;
        const item = response.data?.find(
          (row) => row.itemType === "question" && bookmarkId(row) === detailId,
        );
        if (!item) setDetailError("This saved question is unavailable.");
        else setDirectDetail({ id: detailId, bookmark: item });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setDetailError(
            "Could not open this saved question. Try reopening it.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });
    return () => controller.abort();
  }, [signedIn, detailId, activeIndex, catalogLoading]);

  const openDetail = (id, replace = false) => {
    setDetailError(null);
    setDetailLoading(false);
    setDirectDetail(null);
    setFields({ question: id }, { replace });
  };
  const closeDetail = () => {
    detailRequest.current?.abort();
    setFields({ question: "" }, { replace: true });
    setDirectDetail(null);
    setDetailLoading(false);
    setDetailError(null);
  };

  const remove = async (id) => {
    const key = String(id);
    const signal = bookmarkRequest.current?.signal;
    if (!signal || signal.aborted || removePending.current.has(key))
      return false;
    removePending.current.add(key);
    setRemoving([...removePending.current]);
    try {
      await bookmarksAPI.remove(id);
      if (!mounted.current) return false;
      setRows((prev) => prev.filter((row) => bookmarkId(row) !== key));
      if (detailId === key) closeDetail();
      toast.success("Item removed from saved list");
      await refreshCurrent.current();
      return true;
    } catch (err) {
      if (mounted.current) {
        logger.error("Failed to remove bookmark:", err?.message ?? err);
        toast.error("Failed to remove item.");
      }
      return false;
    } finally {
      removePending.current.delete(key);
      if (mounted.current) setRemoving([...removePending.current]);
    }
  };

  const updateNote = async (id, notes) => {
    const signal = bookmarkRequest.current?.signal;
    if (!signal || signal.aborted) return;
    await bookmarksAPI.update(id, { notes });
    if (signal.aborted) return;
    setRows((prev) =>
      prev.map((row) =>
        bookmarkId(row) === String(id) ? { ...row, notes } : row,
      ),
    );
    setDirectDetail((prev) =>
      prev?.id === String(id)
        ? { ...prev, bookmark: { ...prev.bookmark, notes } }
        : prev,
    );
  };

  const activeCategory = categories.find((c) => c.id === view);
  const countFor = (id) => {
    if (id === "reported") return reportsTotal;
    if (!facets || !facets.types) return null;
    if (id === "other")
      return Math.max(
        0,
        facets.totalSaved - (Number(facets.types.question) || 0),
      );
    return Number(facets.types[id]) || 0;
  };
  const subjects = Array.isArray(facets?.subjects) ? facets.subjects : [];
  const selectedSubject = subjects.find(
    (entry) => String(entry.id) === subject,
  );
  const atWindowLimit = page - windowStart + 1 >= PAGES_PER_WINDOW;
  const pageError = view === "reported" ? reportError : error;

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-gray-900 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:pb-8">
      <Helmet>
        <title>Saved Items | Trstprep</title>
      </Helmet>
      <div className="bg-white dark:bg-gray-800 border-b border-slate-200 dark:border-gray-700">
        <div className="max-w-5xl mx-auto px-4 py-4 flex items-center gap-3">
          {view !== "all" && (
            <button
              type="button"
              onClick={() => selectView("all")}
              className={`p-2 rounded-lg text-gray-700 dark:text-gray-200 hover:bg-slate-100 dark:hover:bg-gray-700 ${focus}`}
              aria-label="Back to saved items"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white">
              {selectedSubject?.label ||
                activeCategory?.label ||
                "My Saved Items"}
            </h1>
            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-0.5">
              {selectedSubject
                ? "Saved questions"
                : view === "all"
                  ? "Revisit everything you've saved."
                  : "Review your saved content."}
            </p>
          </div>
          {validTotal(facets?.totalSaved) && view === "all" && (
            <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-300 shrink-0">
              {facets.totalSaved} saved
            </span>
          )}
        </div>
      </div>
      <div className="max-w-5xl mx-auto px-3 sm:px-4 py-4 space-y-4">
        {!signedIn ? (
          <section className={`${card} p-6 text-center`}>
            <Bookmark className="w-9 h-9 mx-auto text-gray-400 mb-3" />
            <h2 className="font-bold text-gray-900 dark:text-white">
              Sign in to access saved items
            </h2>
            <Link
              to="/login"
              className="inline-block mt-4 bg-indigo-600 text-white px-4 py-2 rounded-lg text-sm font-bold"
            >
              Sign In
            </Link>
          </section>
        ) : (
          <>
            {view !== "reported" && (
              <>
                <div className="relative">
                  <Search
                    className="absolute top-1/2 -translate-y-1/2 left-3.5 w-5 h-5 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    aria-label="Search saved items"
                    type="search"
                    value={search}
                    maxLength={200}
                    onChange={(e) =>
                      setFields(
                        { q: e.target.value, question: "" },
                        { replace: true },
                      )
                    }
                    placeholder={
                      view === "question"
                        ? "Search saved questions..."
                        : "Search anything in saved items"
                    }
                    className={`w-full min-h-11 rounded-full pl-11 pr-4 bg-white dark:bg-gray-800 border border-slate-200 dark:border-gray-700 text-sm dark:text-white ${focus}`}
                  />
                </div>
                {view === "all" && (
                  <nav
                    aria-label="Saved item categories"
                    className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5"
                  >
                    {categories.map(({ id, label, unit, icon: Icon, tint }) => {
                      const count = countFor(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => selectView(id)}
                          className={`${card} ${focus} flex items-center text-left gap-2.5 p-3 sm:p-4 min-h-[78px] hover:border-indigo-400 transition-colors`}
                        >
                          <span className={`rounded-xl shrink-0 p-2 ${tint}`}>
                            <Icon className="w-5 h-5" aria-hidden="true" />
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold leading-tight text-gray-900 dark:text-white break-words">
                              {label}
                            </span>
                            <span className="block text-xs text-gray-500 dark:text-gray-400 mt-1">
                              {validTotal(count)
                                ? `${count} ${count === 1 ? unit.slice(0, -1) : unit}`
                                : id === "reported"
                                  ? "Track reports"
                                  : loading
                                    ? "Loading…"
                                    : "Browse items"}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </nav>
                )}
                {view === "question" && (
                  <>
                    <section
                      aria-label="Saved questions by subject"
                      className="space-y-3"
                    >
                      {subject && (
                        <button
                          type="button"
                          className={`text-sm text-indigo-600 dark:text-indigo-300 font-semibold flex gap-1.5 items-center ${focus}`}
                          onClick={() =>
                            setFields({ subject: "", question: "" })
                          }
                        >
                          <ArrowLeft className="w-4 h-4" /> All subjects
                        </button>
                      )}
                      {!subject && subjects.length > 0 && (
                        <>
                          <h2 className="font-semibold text-sm text-gray-700 dark:text-gray-200">
                            Browse by subject
                          </h2>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                            {(expanded ? subjects : subjects.slice(0, 6)).map(
                              (entry) => (
                                <button
                                  key={entry.id}
                                  type="button"
                                  onClick={() =>
                                    setFields({
                                      subject: entry.id,
                                      question: "",
                                    })
                                  }
                                  className={`${card} ${focus} text-left p-3.5 min-h-[80px] hover:border-indigo-400`}
                                >
                                  <span className="text-sm sm:text-base font-semibold text-gray-900 dark:text-white break-words">
                                    {entry.label}
                                  </span>
                                  <span className="block mt-1 text-xs text-gray-500 dark:text-gray-400">
                                    {entry.count}{" "}
                                    {entry.count === 1
                                      ? "Question"
                                      : "Questions"}
                                  </span>
                                </button>
                              ),
                            )}
                          </div>
                          {subjects.length > 6 && (
                            <button
                              type="button"
                              aria-expanded={expanded}
                              onClick={() => setExpanded(!expanded)}
                              className={`flex mx-auto items-center gap-1.5 text-indigo-600 dark:text-indigo-300 text-sm font-semibold p-2 ${focus}`}
                            >
                              {expanded ? (
                                <>
                                  Collapse <ChevronUp className="w-4 h-4" />
                                </>
                              ) : (
                                <>
                                  View all subjects{" "}
                                  <ChevronDown className="w-4 h-4" />
                                </>
                              )}
                            </button>
                          )}
                        </>
                      )}
                    </section>
                    <div className="flex items-center flex-wrap gap-2">
                      <select
                        aria-label="Difficulty"
                        value={difficulty}
                        onChange={(e) =>
                          setFields({
                            difficulty: e.target.value,
                            question: "",
                          })
                        }
                        className={`${card} px-2.5 py-2 text-xs font-medium dark:text-white ${focus}`}
                      >
                        <option value="">All difficulties</option>
                        <option value="easy">Easy</option>
                        <option value="medium">Medium</option>
                        <option value="hard">Hard</option>
                      </select>
                      <button
                        aria-pressed={notesOnly}
                        onClick={() =>
                          setFields({
                            notes: notesOnly ? "" : "1",
                            question: "",
                          })
                        }
                        className={`flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium border ${notesOnly ? "bg-indigo-600 text-white border-indigo-600" : "bg-white dark:bg-gray-800 border-slate-200 dark:border-gray-700 dark:text-white"} ${focus}`}
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Notes
                      </button>
                      <div className="flex gap-1 ml-auto">
                        {[
                          ["list", List, "Compact List Rows"],
                          ["grid", Grid, "Card Grid"],
                        ].map(([mode, Icon, label]) => (
                          <button
                            key={mode}
                            type="button"
                            aria-label={label}
                            aria-pressed={layout === mode}
                            onClick={() => setLayout(mode)}
                            className={`p-2 rounded-lg ${layout === mode ? "bg-indigo-600 text-white" : "bg-white dark:bg-gray-800 text-gray-500"} ${focus}`}
                          >
                            <Icon className="w-4 h-4" />
                          </button>
                        ))}
                      </div>
                      {countFor("question") > 0 && (
                        <Link
                          to="/practice?mode=bookmark"
                          className={`flex items-center justify-center gap-2 w-full sm:w-auto px-3 py-2 rounded-lg bg-indigo-600 text-white text-xs font-semibold ${focus}`}
                        >
                          <Play className="w-4 h-4" /> Practice Saved Questions
                        </Link>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
            {pageError && (
              <div
                role="alert"
                className="flex justify-between items-center gap-2 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl p-3 text-sm text-rose-800 dark:text-rose-200"
              >
                <span>{pageError}</span>
                <button
                  type="button"
                  className="font-bold underline"
                  onClick={() =>
                    view === "reported"
                      ? fetchReports(reportRequest.current?.signal)
                      : refresh()
                  }
                >
                  Retry
                </button>
              </div>
            )}
            {view === "reported" ? (
              <>
                <div
                  className={`${card} p-3.5 text-sm text-gray-600 dark:text-gray-300 flex items-center gap-2`}
                >
                  <Flag className="w-4 h-4 text-indigo-600" /> Track status and
                  resolution feedback for questions you reported.
                </div>
                {reportsLoading ? (
                  <LoadingList />
                ) : !reportError && reports.length === 0 ? (
                  <section className={`${card} p-8 text-center`}>
                    <CheckCircle2 className="w-10 h-10 mx-auto mb-3 text-emerald-500" />
                    <h2 className="font-bold dark:text-white">
                      No Reported Questions
                    </h2>
                  </section>
                ) : (
                  <div className="space-y-3">
                    {reports.map((report) => (
                      <article
                        key={report.id}
                        className={`${card} p-4 space-y-2`}
                      >
                        <div className="flex justify-between gap-2 text-xs text-gray-500 dark:text-gray-400">
                          <span className="font-bold text-indigo-600 dark:text-indigo-300">
                            {report.status === "resolved"
                              ? "Resolved"
                              : report.status === "dismissed"
                                ? "Closed / clarified"
                                : "Under review"}
                          </span>
                          <span>{dateLabel(report.createdAt)}</span>
                        </div>
                        <MathRenderer
                          text={
                            report.questionText ||
                            `Question ID: ${report.questionId}`
                          }
                        />
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          Reported reason: {report.reason}
                        </p>
                      </article>
                    ))}
                  </div>
                )}
                {reportsMore && !reportsLoading && !reportError && (
                  <button
                    type="button"
                    onClick={() =>
                      fetchReports(
                        reportRequest.current?.signal,
                        reportsPage + 1,
                      )
                    }
                    className={`${card} px-4 py-2 block mx-auto text-xs font-bold text-indigo-600 dark:text-indigo-300 ${focus}`}
                  >
                    Load More Reports
                  </button>
                )}
              </>
            ) : (
              <>
                <section aria-label="Saved items list" className="space-y-2.5">
                  <div className="border-l-4 border-indigo-500 pl-2.5 flex justify-between items-center gap-2">
                    <h2 className="font-semibold text-base text-gray-900 dark:text-white">
                      {search
                        ? "Search results"
                        : view === "all" || (view === "question" && !subject)
                          ? "Recently Saved"
                          : "Saved items"}
                    </h2>
                    {validTotal(total) && !catalogLoading && (
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        {total} {total === 1 ? "item" : "items"}
                      </span>
                    )}
                  </div>
                  {catalogLoading || settledSearch !== search ? (
                    <LoadingList />
                  ) : !error && rows.length === 0 ? (
                    <section className={`${card} text-center p-8`}>
                      <Bookmark className="w-10 h-10 mx-auto text-gray-400 mb-2" />
                      <h3 className="font-semibold text-gray-900 dark:text-white">
                        {search || subject || difficulty || notesOnly
                          ? "No matching saved items"
                          : view === "question"
                            ? "No Saved Questions Yet"
                            : "No saved items yet"}
                      </h3>
                      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                        {search || subject || difficulty || notesOnly
                          ? "Try a different search or clear your filters."
                          : "Save questions or study resources to review them here."}
                      </p>
                    </section>
                  ) : (
                    !error && (
                      <div
                        className={
                          layout === "grid" && view === "question"
                            ? "grid grid-cols-1 sm:grid-cols-2 gap-2.5"
                            : "space-y-2.5"
                        }
                      >
                        {rows.map((row, index) => (
                          <SavedRow
                            key={bookmarkId(row)}
                            bookmark={row}
                            index={index}
                            onOpen={() => openDetail(bookmarkId(row))}
                            onRemove={() => remove(row._id ?? row.id)}
                            removing={removing.includes(bookmarkId(row))}
                          />
                        ))}
                      </div>
                    )
                  )}
                </section>
                {!catalogLoading &&
                  settledSearch === search &&
                  !error &&
                  (hasMore || windowStart > 1) && (
                    <div className="text-center pt-2 space-y-2">
                      <p
                        aria-live="polite"
                        className="text-xs text-gray-500 dark:text-gray-400"
                      >
                        Showing saved items {(windowStart - 1) * PAGE_SIZE + 1}–
                        {(windowStart - 1) * PAGE_SIZE + rows.length}
                        {validTotal(total) ? ` of ${total}` : ""}.
                      </p>
                      <div className="flex justify-center flex-wrap gap-2">
                        {windowStart > 1 && (
                          <button
                            type="button"
                            disabled={loadingMore}
                            onClick={() =>
                              loadPage(
                                Math.max(1, windowStart - PAGES_PER_WINDOW),
                                true,
                              )
                            }
                            className={`${card} px-4 py-2 text-xs font-bold text-indigo-600 dark:text-indigo-300 disabled:opacity-50 ${focus}`}
                          >
                            Previous Saved Items
                          </button>
                        )}
                        {hasMore && (
                          <button
                            type="button"
                            disabled={loadingMore}
                            onClick={() => loadPage(page + 1, atWindowLimit)}
                            className={`${card} px-4 py-2 text-xs font-bold text-indigo-600 dark:text-indigo-300 disabled:opacity-50 ${focus}`}
                          >
                            {loadingMore
                              ? "Loading…"
                              : atWindowLimit
                                ? "Load Older Saved Items"
                                : view === "question"
                                  ? "Load More Questions"
                                  : view === "other"
                                    ? "Load More Resources"
                                    : "Load More Saved Items"}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
              </>
            )}
            {detailId && !activeDetail && !catalogLoading && (
              <div
                className={`${card} p-4 flex items-center justify-between gap-3`}
                role="status"
              >
                <span className="text-sm dark:text-gray-200">
                  {detailLoading
                    ? "Opening saved question…"
                    : detailError || "Opening saved question…"}
                </span>
                <button
                  type="button"
                  onClick={closeDetail}
                  className="text-indigo-600 dark:text-indigo-300 text-sm font-bold"
                >
                  Close
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {activeDetail && signedIn && (
        <QuestionDetailModal
          bookmark={activeDetail}
          currentIndex={Math.max(0, activeIndex)}
          totalCount={activeIndex >= 0 ? questionRows.length : 0}
          onClose={closeDetail}
          onPrev={() =>
            openDetail(bookmarkId(questionRows[activeIndex - 1]), true)
          }
          onNext={() =>
            openDetail(bookmarkId(questionRows[activeIndex + 1]), true)
          }
          hasPrev={activeIndex > 0}
          hasNext={activeIndex >= 0 && activeIndex < questionRows.length - 1}
          onUpdateNote={updateNote}
          onRemove={remove}
        />
      )}
    </main>
  );
}

function LoadingList() {
  return (
    <div role="status" aria-label="Loading saved items" className="space-y-2">
      {[1, 2, 3].map((i) => (
        <div key={i} className={`${card} h-20 animate-pulse`} />
      ))}
    </div>
  );
}

function SavedRow({ bookmark, index, onOpen, onRemove, removing }) {
  const question = bookmark.itemType === "question";
  const category =
    categories.find((c) => c.id === bookmark.itemType) ||
    categories.find((c) => c.id === "other");
  const Icon = category.icon;
  const topic = textValue(bookmark.item?.topic || bookmark.item?.chapter);
  const title = question ? questionTitle(bookmark) : resourceTitle(bookmark);
  const href = question ? null : resourceLink(bookmark);
  const rowBody = (
    <>
      <span className={`p-2 rounded-lg shrink-0 ${category.tint}`}>
        <Icon className="w-5 h-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1 text-left">
        <div className="text-sm sm:text-base font-medium leading-snug text-gray-900 dark:text-gray-100 line-clamp-3 break-words">
          <MathRenderer text={title} />
        </div>
        <div className="mt-1 text-xs text-gray-500 dark:text-gray-400 truncate">
          {question
            ? [subjectLabel(bookmark), topic].filter(Boolean).join(" · ")
            : category.label}
          {bookmark.createdAt && ` · ${dateLabel(bookmark.createdAt)}`}
        </div>
        {bookmark.notes && (
          <span className="inline-flex gap-1 items-center mt-1 text-[10px] text-amber-700 dark:text-amber-300">
            <Edit3 className="w-3 h-3" /> Note
          </span>
        )}
        {!question && !href && (
          <p className="text-xs text-amber-700 dark:text-amber-300 mt-1">
            Resource unavailable
          </p>
        )}
      </div>
    </>
  );
  const bodyClass = `min-w-0 flex-1 flex items-start gap-3 p-3.5 rounded-xl ${focus}`;
  return (
    <article
      className={`${card} flex items-start hover:border-indigo-300 transition-colors`}
    >
      {question ? (
        <button
          type="button"
          aria-label={`Open question #${index + 1}`}
          onClick={onOpen}
          className={bodyClass}
        >
          {rowBody}
        </button>
      ) : href ? (
        <Link to={href} className={bodyClass}>
          {rowBody}
          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-2" />
        </Link>
      ) : (
        <div className={bodyClass}>{rowBody}</div>
      )}
      <button
        type="button"
        onClick={onRemove}
        disabled={removing}
        aria-label="Remove bookmark"
        title="Remove saved item"
        className={`m-1.5 p-2.5 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50 ${focus}`}
      >
        <Trash2 className="w-4 h-4" />
      </button>
    </article>
  );
}
