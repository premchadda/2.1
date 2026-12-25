import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { useState, useEffect, useCallback, useMemo } from "react";
import { logger } from "@trstprep/shared-config";

import {
  Search,
  RefreshCw,
  Layers,
  BookOpen,
  FileText,
  Video,
  GitBranch,
  ArrowRightLeft,
  Database,
  AlertCircle,
  CheckCircle,
  Filter,
  Download,
  Link2,
  X,
  Play,
  Eye,
} from "lucide-react";
import { apiClient as api } from "../../../shared/lib/dataService";
import { toast } from "react-hot-toast";
import EmptyState from "../../../shared/components/ui/EmptyState";
import { VideoPlayer, PDFViewer } from "../../../shared/components/common";

const COLORS = [
  "#6366f1",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#ec4899",
  "#06b6d4",
  "#f97316",
];

export default function SubjectRelationsManager() {
  const [subjects, setSubjects] = useState([]); // canonical subjects rows
  const [studyMaterials, setStudyMaterials] = useState([]); // study_materials bridge rows
  const [allChapters, setAllChapters] = useState([]);
  const [allTopics, setAllTopics] = useState([]);
  const [allVideos, setAllVideos] = useState([]);
  const [allPdfs, setAllPdfs] = useState([]);
  const [allTests, setAllTests] = useState([]);
  const [allSeries, setAllSeries] = useState([]);

  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState("all");

  // Link detail panel
  const [selected, setSelected] = useState(null);
  const [showPanel, setShowPanel] = useState(false);
  const [panelChapters, setPanelChapters] = useState([]);
  const [panelLoading, setPanelLoading] = useState(false);

  const fetchAllData = useCallback(async () => {
    try {
      setLoading(true);
      const responses = await Promise.allSettled([
        api.get("/admin/subjects"), // canonical subjects
        api.get("/admin/chapters"),
        api.get("/admin/topics"),
        api.get("/admin/subject-videos"),
        api.get("/admin/subject-pdfs"),
        api.get("/admin/topic-tests"),
        api.get("/admin/test-series"),
        api.get("/admin/study-materials"),
      ]);

      const ok = (r) =>
        r?.status === "fulfilled" ? r.value?.data?.data || [] : [];

      setSubjects(ok(responses[0]));
      setAllChapters(ok(responses[1]));
      setAllTopics(ok(responses[2]));
      setAllVideos(ok(responses[3]));
      setAllPdfs(ok(responses[4]));
      setAllTests(ok(responses[5]));
      setAllSeries(ok(responses[6]));
      setStudyMaterials(ok(responses[7]));
    } catch (error) {
      logger.error("Failed to fetch relation data:", error);
      toast.error("Failed to load subject relations");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAllData();
  }, [fetchAllData]);

  // Map study_materials.id -> study_materials.subject_id to avoid serial ID 1..4 collisions
  const materialIdToSubjectId = useMemo(() => {
    const map = new Map();
    for (const sm of studyMaterials) {
      const matId = sm._id ?? sm.id;
      const subId = sm.subjectId ?? sm.subject_id;
      if (
        matId !== null &&
        matId !== undefined &&
        subId !== null &&
        subId !== undefined &&
        subId !== ""
      ) {
        map.set(String(matId), String(subId));
      }
    }
    return map;
  }, [studyMaterials]);

  const resolveItemSubjectId = useCallback(
    (item) => {
      if (!item) return "";
      const directSubId = item.subjectId ?? item.subject_id ?? item.subject;
      if (
        directSubId !== null &&
        directSubId !== undefined &&
        directSubId !== ""
      ) {
        return String(directSubId);
      }
      const matId = item.studyMaterialId ?? item.study_material_id;
      if (matId !== null && matId !== undefined && matId !== "") {
        if (materialIdToSubjectId.has(String(matId))) {
          return materialIdToSubjectId.get(String(matId));
        }
      }
      return "";
    },
    [materialIdToSubjectId],
  );

  // Precomputed stats map for all subjects to avoid O(subjects * items) scans during render
  const subjectStatsMap = useMemo(() => {
    const chaptersBySm = new Map();
    const topicsByChapter = new Map();
    const videosBySm = new Map();
    const pdfsBySm = new Map();
    const testsBySm = new Map();
    const seriesBySm = new Map();

    for (const c of allChapters) {
      const smId = resolveItemSubjectId(c);
      if (!chaptersBySm.has(smId)) chaptersBySm.set(smId, []);
      chaptersBySm.get(smId).push(c);
    }

    for (const t of allTopics) {
      const chId = String(t.chapterId || t.chapter_id || "");
      if (!topicsByChapter.has(chId)) topicsByChapter.set(chId, []);
      topicsByChapter.get(chId).push(t);
    }

    for (const v of allVideos) {
      const smId = resolveItemSubjectId(v);
      videosBySm.set(smId, (videosBySm.get(smId) || 0) + 1);
    }

    for (const p of allPdfs) {
      const smId = resolveItemSubjectId(p);
      pdfsBySm.set(smId, (pdfsBySm.get(smId) || 0) + 1);
    }

    for (const t of allTests) {
      const smId = resolveItemSubjectId(t);
      testsBySm.set(smId, (testsBySm.get(smId) || 0) + 1);
    }

    for (const s of allSeries) {
      const smId = resolveItemSubjectId(s);
      seriesBySm.set(smId, (seriesBySm.get(smId) || 0) + 1);
    }

    const map = new Map();
    for (const s of subjects) {
      const id = String(s._id ?? s.id ?? "");
      const chs = chaptersBySm.get(id) || [];
      let tCount = 0;
      for (const ch of chs) {
        const chNumId = String(ch._id ?? ch.id ?? "");
        const chPubId =
          ch.id && ch._id && ch.id !== ch._id ? String(ch.id) : "";
        tCount +=
          (topicsByChapter.get(chNumId) || []).length +
          (chPubId ? (topicsByChapter.get(chPubId) || []).length : 0);
      }
      const vCount = videosBySm.get(id) || 0;
      const pCount = pdfsBySm.get(id) || 0;
      const tstCount = testsBySm.get(id) || 0;
      const sCount = seriesBySm.get(id) || 0;
      const isLinked = chs.length > 0 || vCount > 0 || pCount > 0;

      map.set(id, {
        chaptersCount: chs.length,
        topicsCount: tCount,
        videosCount: vCount,
        pdfsCount: pCount,
        testsCount: tstCount,
        seriesCount: sCount,
        isLinked,
      });
    }
    return map;
  }, [
    subjects,
    allChapters,
    allTopics,
    allVideos,
    allPdfs,
    allTests,
    allSeries,
    resolveItemSubjectId,
  ]);

  // Precomputed resource lists per subject for the detail panel (avoids O(subjects * items) scans)
  const subjectResourcesMap = useMemo(() => {
    const videosBySm = new Map();
    const pdfsBySm = new Map();
    const testsBySm = new Map();
    const seriesBySm = new Map();
    const push = (map, key, item) => {
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    };
    for (const v of allVideos) push(videosBySm, resolveItemSubjectId(v), v);
    for (const p of allPdfs) push(pdfsBySm, resolveItemSubjectId(p), p);
    for (const t of allTests) push(testsBySm, resolveItemSubjectId(t), t);
    for (const s of allSeries) push(seriesBySm, resolveItemSubjectId(s), s);

    const map = new Map();
    for (const s of subjects) {
      const id = String(s._id ?? s.id ?? "");
      map.set(id, {
        videos: videosBySm.get(id) || [],
        pdfs: pdfsBySm.get(id) || [],
        tests: testsBySm.get(id) || [],
        series: seriesBySm.get(id) || [],
      });
    }
    return map;
  }, [subjects, allVideos, allPdfs, allTests, allSeries, resolveItemSubjectId]);

  // Open detail panel for a subject — load its chapters with topic counts
  const openPanel = async (subject) => {
    setSelected(subject);
    setShowPanel(true);
    setPanelLoading(true);
    try {
      const subId = subject._id ?? subject.id;
      const res = await api.get(`/admin/chapters?subjectId=${subId}`);
      const rows = res.data?.data || [];
      if (rows.length > 0) {
        setPanelChapters(rows);
      } else {
        // Fallback filter from loaded chapters using canonical subject mapping
        setPanelChapters(
          allChapters.filter((c) => resolveItemSubjectId(c) === String(subId)),
        );
      }
    } catch {
      setPanelChapters([]);
    } finally {
      setPanelLoading(false);
    }
  };

  const exportCSV = () => {
    const escapeCsvField = (val) => {
      if (val === null || val === undefined) return '""';
      let str = String(val);
      if (/^[=+\-@]/.test(str)) {
        str = "'" + str;
      }
      return `"${str.replace(/"/g, '""')}"`;
    };

    let csv =
      "Subject ID,Subject Name,Chapters,Topics,Videos,PDFs,Tests,Series\n";
    subjects.forEach((s) => {
      const id = s._id || s.id;
      const stats = subjectStatsMap.get(String(id)) || {
        chaptersCount: 0,
        topicsCount: 0,
        videosCount: 0,
        pdfsCount: 0,
        testsCount: 0,
        seriesCount: 0,
      };
      const name = s.title || s.name || "";
      csv += `${escapeCsvField(id)},${escapeCsvField(name)},${stats.chaptersCount},${stats.topicsCount},${stats.videosCount},${stats.pdfsCount},${stats.testsCount},${stats.seriesCount}\n`;
    });
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "subject_relations.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("Exported successfully");
  };

  const filteredSubjects = useMemo(() => {
    return subjects.filter((s) => {
      const id = String(s._id || s.id || "");
      const name = (s.title || s.name || "").toLowerCase();
      const matchSearch = name.includes(searchQuery.toLowerCase());
      const stats = subjectStatsMap.get(id) || {
        isLinked: false,
        videosCount: 0,
        pdfsCount: 0,
      };
      const matchFilter =
        filterType === "all" ||
        (filterType === "linked" && stats.isLinked) ||
        (filterType === "unlinked" && !stats.isLinked) ||
        (filterType === "has-videos" && stats.videosCount > 0) ||
        (filterType === "has-pdfs" && stats.pdfsCount > 0);
      return matchSearch && matchFilter;
    });
  }, [subjects, searchQuery, filterType, subjectStatsMap]);

  const getSubjectStats = (subject) =>
    subjectStatsMap.get(String(subject._id || subject.id)) || {
      chaptersCount: 0,
      topicsCount: 0,
      videosCount: 0,
      pdfsCount: 0,
      testsCount: 0,
      seriesCount: 0,
      isLinked: false,
    };

  if (loading)
    return (
      <div
        className="p-3 sm:p-5 lg:p-6 space-y-4 sm:space-y-6"
        role="status"
        aria-busy="true"
        aria-label="Loading subject relations"
      >
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3 sm:gap-4">
          <div className="space-y-2">
            <div
              className="skeleton-enhanced h-3 w-28 rounded"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-7 w-52 rounded-lg"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-4 w-80 max-w-full rounded"
              aria-hidden="true"
            />
          </div>
          <div className="flex items-center gap-2">
            <div
              className="skeleton-enhanced h-10 w-32 rounded-xl"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-10 w-10 rounded-xl"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className="bg-white dark:bg-gray-800 rounded-xl p-3 sm:p-4 border border-gray-200 dark:border-gray-700 shadow-sm flex items-center gap-3"
            >
              <div
                className="skeleton-enhanced w-9 h-9 rounded-lg shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-1.5 flex-1">
                <div
                  className="skeleton-enhanced h-6 w-14 rounded"
                  aria-hidden="true"
                />
                <div
                  className="skeleton-enhanced h-3 w-20 rounded"
                  aria-hidden="true"
                />
              </div>
            </div>
          ))}
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-3 sm:p-4 border border-gray-200 dark:border-gray-700">
          <div className="flex flex-col md:flex-row gap-2.5 sm:gap-4">
            <div
              className="skeleton-enhanced h-10 flex-1 rounded-xl"
              aria-hidden="true"
            />
            <div
              className="skeleton-enhanced h-10 md:w-56 rounded-xl"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="hidden md:block bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
          <div className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700 px-4 py-3 grid grid-cols-9 gap-4">
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((col) => (
              <div
                key={col}
                className={`skeleton-enhanced h-3 rounded ${col === 0 ? "col-span-2" : ""}`}
                aria-hidden="true"
              />
            ))}
          </div>
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <div
                key={row}
                className="px-4 py-3.5 grid grid-cols-9 gap-4 items-center"
              >
                <div className="col-span-2 flex items-center gap-3">
                  <div
                    className="skeleton-enhanced w-8 h-8 rounded-full shrink-0"
                    aria-hidden="true"
                  />
                  <div className="space-y-1.5 flex-1">
                    <div
                      className="skeleton-enhanced h-4 w-32 rounded"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced h-3 w-16 rounded"
                      aria-hidden="true"
                    />
                  </div>
                </div>
                {[0, 1, 2, 3, 4, 5].map((cell) => (
                  <div
                    key={cell}
                    className="skeleton-enhanced h-5 w-10 mx-auto rounded-full"
                    aria-hidden="true"
                  />
                ))}
                <div
                  className="skeleton-enhanced h-7 w-20 mx-auto rounded-lg"
                  aria-hidden="true"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="md:hidden space-y-2.5">
          {[0, 1, 2, 3].map((card) => (
            <div
              key={card}
              className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div
                    className="skeleton-enhanced w-9 h-9 rounded-xl shrink-0"
                    aria-hidden="true"
                  />
                  <div className="space-y-1.5">
                    <div
                      className="skeleton-enhanced h-4 w-28 rounded"
                      aria-hidden="true"
                    />
                    <div
                      className="skeleton-enhanced h-3 w-16 rounded"
                      aria-hidden="true"
                    />
                  </div>
                </div>
                <div
                  className="skeleton-enhanced h-8 w-20 rounded-lg shrink-0"
                  aria-hidden="true"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[0, 1, 2, 3, 4, 5].map((m) => (
                  <div
                    key={m}
                    className="skeleton-enhanced h-8 rounded-lg"
                    aria-hidden="true"
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    );

  return (
    <div className="p-3 sm:p-5 lg:p-6 space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <p className="text-[10px] sm:text-xs font-bold uppercase tracking-[0.14em] text-indigo-600 dark:text-indigo-400 mb-1">
            Content mapping
          </p>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-gray-900 dark:text-white">
            Subject Relations
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-1 max-w-2xl">
            View chapters, topics, videos, PDFs and tests linked to each subject
          </p>
        </div>
        <div className="flex w-full lg:w-auto items-center gap-2">
          <button
            onClick={exportCSV}
            className="flex-1 lg:flex-none inline-flex items-center justify-center gap-2 min-h-10 px-3 py-2 bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 text-xs sm:text-sm font-bold shadow-sm transition-colors"
          >
            <Download className="w-4 h-4" /> Export CSV
          </button>
          <button
            onClick={fetchAllData}
            className="min-w-10 min-h-10 p-2 rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
            title="Refresh"
            aria-label="Refresh subject relations"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {[
          {
            label: "Total Subjects",
            value: subjects.length,
            icon: Database,
            color:
              "bg-indigo-100 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400",
          },
          {
            label: "Total Chapters",
            value: allChapters.length,
            icon: BookOpen,
            color: "bg-emerald-100 text-emerald-600 dark:text-emerald-400",
          },
          {
            label: "Total Topics",
            value: allTopics.length,
            icon: Layers,
            color:
              "bg-amber-100 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400",
          },
          {
            label: "Unlinked",
            value: subjects.filter(
              (s) => !subjectStatsMap.get(String(s._id || s.id))?.isLinked,
            ).length,
            icon: GitBranch,
            color: "bg-rose-100 dark:bg-rose-900/20 text-rose-600",
          },
        ].map(({ label, value, icon: Icon, color }) => (
          <div
            key={label}
            className="bg-white dark:bg-gray-800 rounded-xl p-3 sm:p-4 border border-gray-200 dark:border-gray-700 shadow-sm"
          >
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <div className={`p-1.5 sm:p-2 rounded-lg shrink-0 ${color}`}>
                <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-xl sm:text-2xl font-black font-mono text-gray-900 dark:text-white">
                  {value}
                </p>
                <p className="text-[10px] sm:text-xs text-gray-500 dark:text-gray-400 truncate">
                  {label}
                </p>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-gray-800 rounded-xl shadow-sm p-3 sm:p-4 border border-gray-200 dark:border-gray-700">
        <div className="flex flex-col md:flex-row gap-2.5 sm:gap-4">
          <div className="flex-1 min-w-0 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
            <input
              type="text"
              aria-label="Search subjects"
              placeholder="Search subjects…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full min-h-10 pl-10 pr-4 py-2 border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
            />
          </div>
          <div className="flex items-center gap-2 md:w-56">
            <Filter className="w-4 h-4 text-gray-400 dark:text-gray-500" />
            <select
              aria-label="Type"
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="w-full min-h-10 px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-900 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
            >
              <option value="all">All Subjects</option>
              <option value="linked">Linked Only</option>
              <option value="unlinked">Unlinked Only</option>
              <option value="has-videos">Has Videos</option>
              <option value="has-pdfs">Has PDFs</option>
            </select>
          </div>
        </div>
      </div>

      {/* Table */}
      <div className="hidden md:block bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Subject
                </th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Chapters
                </th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Topics
                </th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Videos
                </th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  PDFs
                </th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Tests
                </th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Series
                </th>
                <th className="px-4 py-3 text-center text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {filteredSubjects.length === 0 ? (
                <tr>
                  <td
                    colSpan="8"
                    className="px-4 py-8 text-center text-gray-500 dark:text-gray-400"
                  >
                    <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p className="font-medium">No subjects found</p>
                    <p className="text-sm mt-1">
                      Try adjusting your search or filter
                    </p>
                  </td>
                </tr>
              ) : (
                filteredSubjects.map((subject, idx) => {
                  const id = String(subject._id || subject.id);
                  const stats = getSubjectStats(subject);
                  const isLinked = stats.isLinked;

                  return (
                    <tr
                      key={id}
                      className={`hover:bg-gray-50 dark:hover:bg-gray-700 dark:bg-gray-900 transition-colors ${!isLinked ? "bg-red-50 dark:bg-red-900/20" : ""}`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div
                            className="w-8 h-8 rounded-full flex items-center justify-center text-white font-bold text-sm shrink-0"
                            style={{
                              backgroundColor: COLORS[idx % COLORS.length],
                            }}
                          >
                            {(subject.title ||
                              subject.name ||
                              "S")[0].toUpperCase()}
                          </div>
                          <div>
                            <p className="font-semibold text-gray-900 dark:text-white text-sm">
                              {subject.title || subject.name || "Unnamed"}
                            </p>
                            {!isLinked ? (
                              <span className="inline-flex items-center gap-1 text-xs text-red-500 font-medium">
                                <AlertCircle className="w-3 h-3" />
                                Unlinked
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-xs text-emerald-500 font-medium">
                                <CheckCircle className="w-3 h-3" />
                                Linked
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <Badge value={stats.chaptersCount} color="blue" />
                      </td>
                      <td className="px-4 py-3 text-center">
                        <Badge value={stats.topicsCount} color="purple" />
                      </td>
                      <td className="px-4 py-3 text-center">
                        <Badge value={stats.videosCount} color="amber" />
                      </td>
                      <td className="px-4 py-3 text-center">
                        <Badge value={stats.pdfsCount} color="cyan" />
                      </td>
                      <td className="px-4 py-3 text-center">
                        <Badge value={stats.testsCount} color="green" />
                      </td>
                      <td className="px-4 py-3 text-center">
                        <Badge value={stats.seriesCount} color="indigo" />
                      </td>
                      <td className="px-4 py-3 text-center">
                        <button
                          onClick={() => openPanel(subject)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400 hover:bg-indigo-100 dark:bg-indigo-900/30 rounded-lg text-xs font-semibold transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" /> View Links
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobile relation cards: keep the same information without forcing a wide table. */}
      <div className="md:hidden space-y-2.5">
        {filteredSubjects.length === 0 ? (
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 px-4 py-10 text-center text-gray-500 dark:text-gray-400">
            <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-40" />
            <p className="font-semibold">No subjects found</p>
            <p className="text-xs mt-1">Try adjusting your search or filter</p>
          </div>
        ) : (
          filteredSubjects.map((subject, idx) => {
            const id = String(subject._id || subject.id);
            const stats = getSubjectStats(subject);
            const name = subject.title || subject.name || "Unnamed";
            const metricItems = [
              ["Chapters", stats.chaptersCount, "blue"],
              ["Topics", stats.topicsCount, "purple"],
              ["Videos", stats.videosCount, "amber"],
              ["PDFs", stats.pdfsCount, "cyan"],
              ["Tests", stats.testsCount, "green"],
              ["Series", stats.seriesCount, "indigo"],
            ];

            return (
              <article
                key={id}
                className={`rounded-xl border p-3 shadow-sm ${
                  stats.isLinked
                    ? "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700"
                    : "bg-rose-50/70 dark:bg-rose-950/20 border-rose-200 dark:border-rose-900/50"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center text-white font-black text-sm shrink-0"
                      style={{ backgroundColor: COLORS[idx % COLORS.length] }}
                    >
                      {name[0].toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-bold text-sm text-gray-900 dark:text-white truncate">
                        {name}
                      </h3>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                          stats.isLinked
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {stats.isLinked ? (
                          <CheckCircle className="w-3 h-3" />
                        ) : (
                          <AlertCircle className="w-3 h-3" />
                        )}
                        {stats.isLinked ? "Linked" : "Unlinked"}
                      </span>
                    </div>
                  </div>
                  <button
                    onClick={() => openPanel(subject)}
                    className="inline-flex items-center gap-1.5 min-h-9 px-2.5 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold shrink-0 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" /> Links
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5 mt-3 pt-3 border-t border-gray-100 dark:border-gray-700/80">
                  {metricItems.map(([label, value, color]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-1 rounded-lg bg-gray-50 dark:bg-gray-900/60 px-2 py-1.5"
                    >
                      <span className="text-[10px] text-gray-500 dark:text-gray-400 truncate">
                        {label}
                      </span>
                      <Badge value={value} color={color} />
                    </div>
                  ))}
                </div>
              </article>
            );
          })
        )}
      </div>

      {/* Detail Panel */}
      {showPanel &&
        selected &&
        (() => {
          const resources = subjectResourcesMap.get(
            String(selected._id || selected.id),
          ) || { videos: [], pdfs: [], tests: [], series: [] };
          return (
            <SubjectLinkPanel
              subject={selected}
              chapters={panelChapters}
              chaptersLoading={panelLoading}
              allTopics={allTopics}
              videos={resources.videos}
              pdfs={resources.pdfs}
              tests={resources.tests}
              series={resources.series}
              onClose={() => {
                setShowPanel(false);
                setSelected(null);
              }}
            />
          );
        })()}
    </div>
  );
}

// ── Badge component ──
function Badge({ value, color }) {
  const colors = {
    blue: "bg-blue-100 dark:bg-blue-900/20 text-blue-800 dark:text-blue-300",
    purple:
      "bg-purple-100 dark:bg-purple-900/20 text-purple-800 dark:text-purple-300",
    amber:
      "bg-amber-100 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300",
    cyan: "bg-cyan-100 dark:bg-cyan-900/20 text-cyan-800 dark:text-cyan-300",
    green:
      "bg-green-100 dark:bg-green-900/20 text-green-800 dark:text-green-300",
    indigo:
      "bg-indigo-100 dark:bg-indigo-900/30 text-indigo-800 dark:text-indigo-300",
  };
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold ${colors[color] || colors.blue}`}
    >
      {value}
    </span>
  );
}

// ── Link Detail Panel (slide-over) ──
function SubjectLinkPanel({
  subject,
  chapters,
  chaptersLoading,
  allTopics,
  videos,
  pdfs,
  tests,
  series,
  onClose,
}) {
  const [previewVideo, setPreviewVideo] = useState(null);
  const [previewPdf, setPreviewPdf] = useState(null);

  const topicsFor = (ch) => {
    const chIds = new Set(
      [ch?._id, ch?.id, ch?.public_id, ch]
        .filter((v) => v !== null && v !== undefined && typeof v !== "object")
        .map(String),
    );
    return allTopics.filter((t) =>
      chIds.has(String(t.chapterId ?? t.chapter_id ?? "")),
    );
  };

  return (
    <DialogSurface
      labelledBy="admin-dialog-107-title"
      onDismiss={onClose}
      closeOnBackdrop
      className="fixed inset-0 bg-black/60 backdrop-blur-xs z-[9999] flex items-start justify-end animate-fade-in"
    >
      <div
        className="bg-white dark:bg-gray-800 h-[100dvh] w-full sm:max-w-xl shadow-2xl overflow-y-auto overscroll-contain"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header intentionally scrolls away with the panel content; it is not sticky. */}
        <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-600 flex items-center justify-center text-white font-bold text-sm shrink-0">
              {(subject.title || subject.name || "S")[0].toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2
                id="admin-dialog-107-title"
                className="font-bold text-gray-900 dark:text-white truncate"
              >
                {subject.title || subject.name}
              </h2>
              <p className="text-[11px] sm:text-xs text-gray-400 dark:text-gray-500 truncate">
                Content linked to this subject
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-w-10 min-h-10 p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl shrink-0"
            aria-label="Close subject relations"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-5 sm:space-y-6">
          {/* Chapters → Topics tree */}
          <Section
            icon={BookOpen}
            title="Chapters & Topics"
            count={chapters.length}
            iconColor="text-blue-600 dark:text-blue-400"
            bgColor="bg-blue-50"
          >
            {chaptersLoading ? (
              <div
                className="space-y-2.5 py-1"
                role="status"
                aria-busy="true"
                aria-label="Loading chapters and topics"
              >
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="border border-gray-100 dark:border-gray-700 rounded-xl p-3 bg-gray-50/50 dark:bg-gray-700/30 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div
                        className="skeleton-enhanced h-4 w-44 rounded"
                        aria-hidden="true"
                      />
                      <div
                        className="skeleton-enhanced h-3 w-16 rounded"
                        aria-hidden="true"
                      />
                    </div>
                    <div className="pl-3 border-l-2 border-indigo-200 dark:border-indigo-800 space-y-1.5">
                      <div
                        className="skeleton-enhanced h-3 w-36 rounded"
                        aria-hidden="true"
                      />
                      <div
                        className="skeleton-enhanced h-3 w-28 rounded"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : chapters.length === 0 ? (
              <EmptyState title="No chapters linked to this subject." />
            ) : (
              <div className="space-y-2.5">
                {chapters.map((ch) => {
                  const topics = topicsFor(ch);
                  return (
                    <div
                      key={ch._id ?? ch.id}
                      className="border border-gray-100 dark:border-gray-700 rounded-xl p-3 bg-gray-50/50 dark:bg-gray-700/30"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-sm text-gray-800 dark:text-gray-200 min-w-0 truncate">
                          {ch.title || ch.name}
                        </span>
                        <span className="text-[11px] text-gray-400 dark:text-gray-500 shrink-0">
                          {topics.length} topics
                        </span>
                      </div>
                      {topics.length > 0 && (
                        <div className="mt-2 pl-3 border-l-2 border-indigo-200 space-y-1">
                          {topics.map((t) => (
                            <div
                              key={t.id || t._id}
                              className="text-xs text-gray-600 dark:text-gray-400 flex items-center gap-1.5 py-0.5"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400" />
                              {t.name || t.title}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Section>

          {/* Videos */}
          <Section
            icon={Video}
            title="Videos"
            count={videos.length}
            iconColor="text-red-600 dark:text-red-400"
            bgColor="bg-red-50 dark:bg-red-900/20"
          >
            {videos.length === 0 ? (
              <EmptyState title="No videos linked to this subject." />
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {videos.map((v) => {
                  const videoUrl = v.videoUrl || v.video_url || v.url;
                  return (
                    <div
                      key={v.id || v._id}
                      onClick={() =>
                        videoUrl &&
                        setPreviewVideo({
                          title: v.title,
                          url: videoUrl,
                        })
                      }
                      className="flex items-center gap-2 p-2 bg-gray-50 dark:bg-gray-700/30 rounded-lg text-xs cursor-pointer hover:bg-indigo-50 dark:hover:bg-indigo-950/30 transition-colors"
                      title="Click to preview video"
                    >
                      <Play className="w-3.5 h-3.5 text-red-500 shrink-0" />
                      <span className="truncate flex-1 font-medium text-gray-700 dark:text-gray-300">
                        {v.title}
                      </span>
                      {v.duration && (
                        <span className="text-gray-400 dark:text-gray-500 shrink-0">
                          {Math.round(v.duration / 60)}m
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Section>

          {/* PDFs */}
          <Section
            icon={FileText}
            title="PDFs"
            count={pdfs.length}
            iconColor="text-cyan-600 dark:text-cyan-400"
            bgColor="bg-cyan-50 dark:bg-cyan-900/20"
          >
            {pdfs.length === 0 ? (
              <EmptyState title="No PDFs linked." />
            ) : (
              <ul className="space-y-1">
                {pdfs.map((p) => {
                  const pdfUrl =
                    p.pdfUrl || p.pdf_url || p.fileUrl || p.file_url || p.url;
                  return (
                    <li
                      key={p._id || p.id}
                      onClick={() =>
                        pdfUrl &&
                        setPreviewPdf({
                          title: p.title || p.name,
                          url: pdfUrl,
                        })
                      }
                      className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 p-1.5 rounded-lg hover:bg-cyan-50 dark:hover:bg-cyan-950/30 cursor-pointer transition-colors"
                      title="Click to preview PDF"
                    >
                      <FileText className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                      <span className="truncate flex-1">
                        {p.title || p.name || "Untitled PDF"}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          {/* Tests */}
          <Section
            icon={CheckCircle}
            title="Tests"
            count={tests.length}
            iconColor="text-green-600 dark:text-green-400"
            bgColor="bg-green-50 dark:bg-green-900/20"
          >
            {tests.length === 0 ? (
              <EmptyState title="No tests linked." />
            ) : (
              <ul className="space-y-1">
                {tests.map((t) => (
                  <li
                    key={t._id || t.id}
                    className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"
                  >
                    <CheckCircle className="w-3.5 h-3.5 text-green-500 shrink-0" />
                    {t.title || t.name || "Untitled Test"}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {/* Test Series */}
          <Section
            icon={Layers}
            title="Test Series"
            count={series.length}
            iconColor="text-indigo-600 dark:text-indigo-400"
            bgColor="bg-indigo-50 dark:bg-indigo-900/20"
          >
            {series.length === 0 ? (
              <EmptyState title="No test series linked." />
            ) : (
              <ul className="space-y-1">
                {series.map((s) => (
                  <li
                    key={s._id || s.id}
                    className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                    {s.title || s.name || "Untitled Series"}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {/* Link hint */}
          <div className="bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-100 dark:border-indigo-900/50 rounded-xl p-3.5 sm:p-4">
            <div className="flex items-start gap-3">
              <Link2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 mt-0.5 shrink-0" />
              <div>
                <p className="text-sm font-semibold text-indigo-800 dark:text-indigo-200">
                  To add content to this subject
                </p>
                <p className="text-xs text-indigo-600 dark:text-indigo-400 mt-1">
                  Go to <strong>Content Manager</strong>, select{" "}
                  <strong>{subject.title || subject.name}</strong> from the
                  Subject dropdown, then use{" "}
                  <strong>Add Video / Add PDF / Add Test</strong>. You can also
                  use the <strong>Edit</strong> button on any existing content
                  to re-link it here.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <VideoPlayer
        isOpen={Boolean(previewVideo)}
        onClose={() => setPreviewVideo(null)}
        videoData={previewVideo}
      />
      <PDFViewer
        isOpen={Boolean(previewPdf)}
        onClose={() => setPreviewPdf(null)}
        pdfData={previewPdf}
      />
    </DialogSurface>
  );
}

function Section({ icon: Icon, title, count, iconColor, bgColor, children }) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-3">
        <div className={`p-1.5 rounded-lg ${bgColor}`}>
          <Icon className={`w-4 h-4 ${iconColor}`} />
        </div>
        <h3 className="font-semibold text-gray-900 dark:text-white text-sm">
          {title}
        </h3>
        <span className="text-xs text-gray-400 dark:text-gray-500">
          ({count})
        </span>
      </div>
      <div className="pl-2">{children}</div>
    </div>
  );
}
