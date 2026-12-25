import React, { Suspense, lazy, useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  BookOpen,
  Calculator,
  CheckCircle2,
  Link2,
  Network,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import { adminAPI } from "../../../shared/lib/dataService.js";

const PyqGraphPanel = lazy(() => import("./components/PyqGraphPanel.jsx"));

const SAMPLE_ATTEMPTS = JSON.stringify(
  [
    {
      attemptId: 101,
      userId: 1,
      shiftKey: "S1",
      rawScore: 142.5,
      accuracy: 86,
      wrong: 6,
      timeTakenSec: 1820,
    },
    {
      attemptId: 102,
      userId: 2,
      shiftKey: "S1",
      rawScore: 142.5,
      accuracy: 86,
      wrong: 6,
      timeTakenSec: 1820,
    },
    {
      attemptId: 103,
      userId: 3,
      shiftKey: "S1",
      rawScore: 118,
      accuracy: 74,
      wrong: 12,
      timeTakenSec: 2100,
    },
    {
      attemptId: 104,
      userId: 4,
      shiftKey: "S2",
      rawScore: 105,
      accuracy: 88,
      wrong: 4,
      timeTakenSec: 1750,
    },
    {
      attemptId: 105,
      userId: 5,
      shiftKey: "S2",
      rawScore: 84,
      accuracy: 65,
      wrong: 15,
      timeTakenSec: 2200,
    },
  ],
  null,
  2,
);

const DEFAULT_PATTERN_JSON = JSON.stringify(
  {
    patternKey: "ssc-cgl-tier1",
    version: 2,
    title: "SSC CGL Tier-I (Rational -0.5 / Equipercentile)",
    circularRef: "SSC Circular 2025",
    normalizationMode: "ssc_equipercentile",
    totalDurationSec: 3600,
    allowSectionSwitching: true,
    sections: [
      {
        key: "reasoning",
        label: "General Intelligence",
        questionCount: 25,
        positiveMark: { num: 2, den: 1 },
        negativeMark: { num: 1, den: 2 },
        isQualifying: false,
      },
      {
        key: "ga",
        label: "General Awareness",
        questionCount: 25,
        positiveMark: { num: 2, den: 1 },
        negativeMark: { num: 1, den: 2 },
        isQualifying: false,
      },
      {
        key: "quant",
        label: "Quantitative Aptitude",
        questionCount: 25,
        positiveMark: { num: 2, den: 1 },
        negativeMark: { num: 1, den: 2 },
        isQualifying: false,
      },
      {
        key: "english",
        label: "English Comprehension",
        questionCount: 25,
        positiveMark: { num: 2, den: 1 },
        negativeMark: { num: 1, den: 2 },
        isQualifying: false,
      },
    ],
  },
  null,
  2,
);

const DEFAULT_KB_BLOCKS_JSON = JSON.stringify(
  [
    {
      blockUid: "sec-1",
      orderIndex: 0,
      blockType: "heading",
      contentEn: { text: "Core Formula", level: 2 },
      contentHi: { text: "मुख्य सूत्र", level: 2 },
    },
    {
      blockUid: "frm-1",
      orderIndex: 1,
      blockType: "formula_card",
      contentEn: {
        title: "Algebraic Identity",
        latex: "(a+b)^2 = a^2 + 2ab + b^2",
      },
      contentHi: {
        title: "बीजगणितीय सर्वसमिका",
        latex: "(a+b)^2 = a^2 + 2ab + b^2",
      },
    },
  ],
  null,
  2,
);

export default function AdaptiveExamsStudio() {
  const [tab, setTab] = useState("patterns");

  // Patterns state
  const [patterns, setPatterns] = useState([]);
  const [loadingPatterns, setLoadingPatterns] = useState(false);
  const [patternDraft, setPatternDraft] = useState(DEFAULT_PATTERN_JSON);

  // Normalization preview state
  const [normMethod, setNormMethod] = useState("ssc_equipercentile");
  const [normInput, setNormInput] = useState(SAMPLE_ATTEMPTS);
  const [normResult, setNormResult] = useState(null);
  const [runningNorm, setRunningNorm] = useState(false);

  // Study links state
  const [linkQueryQId, setLinkQueryQId] = useState("");
  const [studyLinks, setStudyLinks] = useState([]);
  const [newLink, setNewLink] = useState({
    questionId: "",
    linkType: "book",
    label: "",
    pageNumber: "",
    videoId: "",
    videoTimestampSec: "",
    kbBlockUid: "",
  });

  // KB gaps state
  const [gapStatus, setGapStatus] = useState("open");
  const [gaps, setGaps] = useState([]);
  const [loadingGaps, setLoadingGaps] = useState(false);

  // Living KB documents state
  const [kbDocs, setKbDocs] = useState([]);
  const [loadingKbDocs, setLoadingKbDocs] = useState(false);
  const [kbForm, setKbForm] = useState({
    slug: "",
    title: "",
    titleHi: "",
    docType: "note",
    blocksJson: DEFAULT_KB_BLOCKS_JSON,
  });

  // SymPy Math Verifier state
  const [mathLhs, setMathLhs] = useState("x^2 - 1");
  const [mathRhs, setMathRhs] = useState("(x - 1)*(x + 1)");
  const [mathResult, setMathResult] = useState(null);
  const [verifyingMath, setVerifyingMath] = useState(false);

  const loadPatterns = async () => {
    setLoadingPatterns(true);
    try {
      const res = await adminAPI.apiClient.get("/admin/stage2/exam-patterns");
      setPatterns(Array.isArray(res.data?.data) ? res.data.data : []);
    } catch (err) {
      toast.error(
        err?.response?.data?.message || "Failed to load exam patterns",
      );
    } finally {
      setLoadingPatterns(false);
    }
  };

  const loadGaps = async (status = gapStatus) => {
    setLoadingGaps(true);
    try {
      const res = await adminAPI.apiClient.get(
        `/admin/stage2/kb/gaps?status=${encodeURIComponent(status)}`,
      );
      setGaps(Array.isArray(res.data?.data) ? res.data.data : []);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to load KB gaps");
    } finally {
      setLoadingGaps(false);
    }
  };

  const loadKbDocs = async () => {
    setLoadingKbDocs(true);
    try {
      const res = await adminAPI.apiClient.get("/admin/stage2/kb/documents");
      setKbDocs(Array.isArray(res.data?.data) ? res.data.data : []);
    } catch (err) {
      toast.error(
        err?.response?.data?.message || "Failed to load KB documents",
      );
    } finally {
      setLoadingKbDocs(false);
    }
  };

  useEffect(() => {
    if (tab === "patterns") loadPatterns();
    if (tab === "gaps") loadGaps(gapStatus);
    if (tab === "kb") loadKbDocs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, gapStatus]);

  const handleCreateKbDoc = async () => {
    if (!kbForm.slug.trim() || !kbForm.title.trim()) {
      toast.error("Slug and title are required");
      return;
    }
    try {
      const blocks = JSON.parse(kbForm.blocksJson || "[]");
      await adminAPI.apiClient.post("/admin/stage2/kb/documents", {
        slug: kbForm.slug.trim(),
        title: kbForm.title.trim(),
        titleHi: kbForm.titleHi.trim() || null,
        docType: kbForm.docType,
        blocks,
      });
      toast.success("Living KB draft document created");
      setKbForm((prev) => ({ ...prev, slug: "", title: "", titleHi: "" }));
      loadKbDocs();
    } catch (err) {
      toast.error(
        err?.response?.data?.message || err?.message || "Failed to create note",
      );
    }
  };

  const handlePublishLatestKbRevision = async (docId) => {
    try {
      const revRes = await adminAPI.apiClient.get(
        `/admin/stage2/kb/documents/${docId}/revisions`,
      );
      const latest = Array.isArray(revRes.data?.data)
        ? revRes.data.data[0]
        : null;
      if (!latest?.id) {
        toast.error("No revision found for this document");
        return;
      }
      await adminAPI.apiClient.post(
        `/admin/stage2/kb/revisions/${latest.id}/publish`,
      );
      toast.success(`Published revision v${latest.revision_number}`);
      loadKbDocs();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to publish revision");
    }
  };

  const handleVerifyMath = async () => {
    if (!mathLhs.trim() || !mathRhs.trim()) {
      toast.error("Enter both expressions");
      return;
    }
    setVerifyingMath(true);
    try {
      const res = await adminAPI.apiClient.post("/admin/stage2/math/verify", {
        lhs: mathLhs.trim(),
        rhs: mathRhs.trim(),
      });
      setMathResult(res.data?.data || null);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Verification failed");
    } finally {
      setVerifyingMath(false);
    }
  };

  const handleCreatePattern = async () => {
    try {
      const parsed = JSON.parse(patternDraft);
      await adminAPI.apiClient.post("/admin/stage2/exam-patterns", parsed);
      toast.success("Draft pattern profile created");
      loadPatterns();
    } catch (err) {
      toast.error(
        err?.response?.data?.message || err?.message || "Invalid pattern JSON",
      );
    }
  };

  const handlePublishPattern = async (id) => {
    try {
      await adminAPI.apiClient.post(
        `/admin/stage2/exam-patterns/${id}/publish`,
      );
      toast.success("Pattern profile published (prior version superseded)");
      loadPatterns();
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to publish pattern");
    }
  };

  const handlePreviewNormalization = async () => {
    setRunningNorm(true);
    try {
      const attempts = JSON.parse(normInput);
      const res = await adminAPI.apiClient.post(
        "/admin/stage2/normalization/preview",
        { method: normMethod, attempts },
      );
      setNormResult(res.data?.data || null);
      toast.success("Dry-run normalization complete");
    } catch (err) {
      toast.error(
        err?.response?.data?.message || err?.message || "Preview failed",
      );
    } finally {
      setRunningNorm(false);
    }
  };

  const handleFetchLinks = async () => {
    const qId = Number(linkQueryQId);
    if (!Number.isInteger(qId) || qId <= 0) {
      toast.error("Enter a valid numeric Question ID");
      return;
    }
    try {
      const res = await adminAPI.apiClient.get(
        `/admin/stage2/study-links?questionId=${qId}`,
      );
      setStudyLinks(Array.isArray(res.data?.data) ? res.data.data : []);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to load links");
    }
  };

  const handleAddLink = async (e) => {
    e.preventDefault();
    try {
      const payload = {
        questionId: Number(newLink.questionId),
        linkType: newLink.linkType,
        label: newLink.label.trim(),
        pageNumber: newLink.pageNumber ? Number(newLink.pageNumber) : null,
        videoId: newLink.videoId.trim() || null,
        videoTimestampSec: newLink.videoTimestampSec
          ? Number(newLink.videoTimestampSec)
          : null,
        kbBlockUid: newLink.kbBlockUid.trim() || null,
      };
      await adminAPI.apiClient.post("/admin/stage2/study-links", payload);
      toast.success("Study link attached");
      setLinkQueryQId(String(payload.questionId));
      setNewLink({
        questionId: String(payload.questionId),
        linkType: newLink.linkType,
        label: "",
        pageNumber: "",
        videoId: "",
        videoTimestampSec: "",
        kbBlockUid: "",
      });
      const res = await adminAPI.apiClient.get(
        `/admin/stage2/study-links?questionId=${payload.questionId}`,
      );
      setStudyLinks(Array.isArray(res.data?.data) ? res.data.data : []);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to attach link");
    }
  };

  const handleDeleteLink = async (id) => {
    try {
      await adminAPI.apiClient.delete(`/admin/stage2/study-links/${id}`);
      setStudyLinks((prev) => prev.filter((item) => item.id !== id));
      toast.success("Link removed");
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to delete link");
    }
  };

  const handleGapAction = async (id, status) => {
    try {
      await adminAPI.apiClient.post(`/admin/stage2/kb/gaps/${id}/status`, {
        status,
      });
      toast.success(`Gap marked ${status}`);
      loadGaps(gapStatus);
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to update gap");
    }
  };

  const tabs = [
    { id: "patterns", label: "Exam Patterns", icon: Sliders },
    { id: "normalization", label: "Normalization Preview", icon: Calculator },
    { id: "links", label: "PYP Study Links", icon: Link2 },
    { id: "kb", label: "Living Notes (KB)", icon: BookOpen },
    { id: "math", label: "Math Verifier", icon: CheckCircle2 },
    { id: "gaps", label: "Living KB Gaps", icon: Sparkles },
    { id: "graph", label: "PYP Graph", icon: Network },
  ];

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <BookOpen className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
            Adaptive Exams &amp; Knowledge Studio
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Versioned exam patterns, multi-shift normalization dry-runs, PYQ
            source links, and Living KB gap review.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
                active
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              }`}
            >
              <Icon className="w-4 h-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "patterns" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Create Draft Pattern Profile
              </h2>
              <button
                type="button"
                onClick={handleCreatePattern}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Save Draft
              </button>
            </div>
            <textarea
              value={patternDraft}
              onChange={(e) => setPatternDraft(e.target.value)}
              rows={16}
              className="w-full font-mono text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-3 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Saved Pattern Versions ({patterns.length})
              </h2>
              <button
                type="button"
                onClick={loadPatterns}
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>
            {loadingPatterns ? (
              <p className="text-xs text-slate-500">Loading…</p>
            ) : patterns.length === 0 ? (
              <p className="text-xs text-slate-500">
                No pattern profiles saved yet. Run migration 199 and create a
                draft on the left.
              </p>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto">
                {patterns.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {p.title}{" "}
                        <span className="text-xs font-normal text-slate-500">
                          v{p.version}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {p.pattern_key} · {p.normalization_mode} ·{" "}
                        <span className="font-semibold uppercase">
                          {p.status}
                        </span>
                      </div>
                    </div>
                    {p.status === "draft" && (
                      <button
                        type="button"
                        onClick={() => handlePublishPattern(p.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Publish
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "normalization" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value={normMethod}
                onChange={(e) => setNormMethod(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold px-3 py-1.5 text-slate-900 dark:text-white"
              >
                <option value="ssc_equipercentile">
                  SSC June 2025 Equipercentile
                </option>
                <option value="nta_percentile">NTA Session Percentile</option>
                <option value="z_score">Z-Score Standardization</option>
                <option value="none">Raw Score Only</option>
              </select>
              <button
                type="button"
                disabled={runningNorm}
                onClick={handlePreviewNormalization}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5" />
                {runningNorm ? "Calculating…" : "Run Dry-Run Preview"}
              </button>
            </div>
            <textarea
              value={normInput}
              onChange={(e) => setNormInput(e.target.value)}
              rows={14}
              className="w-full font-mono text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-3 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 overflow-x-auto">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3">
              Ranked Output (Zero DB Writes)
            </h2>
            {!normResult ? (
              <p className="text-xs text-slate-500">
                Click &ldquo;Run Dry-Run Preview&rdquo; to inspect normalized
                scores, percentiles, RANK(), and DENSE_RANK().
              </p>
            ) : (
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500">
                    <th className="py-1.5 pr-2">Attempt</th>
                    <th className="py-1.5 pr-2">Shift</th>
                    <th className="py-1.5 pr-2">Raw</th>
                    <th className="py-1.5 pr-2">Norm</th>
                    <th className="py-1.5 pr-2">%ile</th>
                    <th className="py-1.5 pr-2">Rank</th>
                    <th className="py-1.5">Dense</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200">
                  {normResult.results.map((r) => (
                    <tr key={r.attemptId}>
                      <td className="py-1.5 pr-2 font-mono">{r.attemptId}</td>
                      <td className="py-1.5 pr-2">{r.shiftKey}</td>
                      <td className="py-1.5 pr-2">{r.rawScore}</td>
                      <td className="py-1.5 pr-2 font-bold">
                        {r.normalizedScore}
                      </td>
                      <td className="py-1.5 pr-2">{r.percentile}</td>
                      <td className="py-1.5 pr-2 font-bold">
                        #{r.rankStandard}
                      </td>
                      <td className="py-1.5">#{r.rankDense}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === "links" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form
            onSubmit={handleAddLink}
            className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Attach Book / Note / Video Link to PYQ
            </h2>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="number"
                required
                placeholder="Question ID"
                value={newLink.questionId}
                onChange={(e) =>
                  setNewLink({ ...newLink, questionId: e.target.value })
                }
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <select
                value={newLink.linkType}
                onChange={(e) =>
                  setNewLink({ ...newLink, linkType: e.target.value })
                }
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                <option value="book">Book / NCERT Page</option>
                <option value="note_block">KB Note Block</option>
                <option value="video">Video Timestamp</option>
                <option value="pdf_page">PDF Page</option>
                <option value="external_ref">External Reference</option>
              </select>
            </div>
            <input
              type="text"
              required
              placeholder="Label (e.g. Laxmikanth Ch. 19 p. 214)"
              value={newLink.label}
              onChange={(e) =>
                setNewLink({ ...newLink, label: e.target.value })
              }
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                placeholder="Page #"
                value={newLink.pageNumber}
                onChange={(e) =>
                  setNewLink({ ...newLink, pageNumber: e.target.value })
                }
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                placeholder="Video ID"
                value={newLink.videoId}
                onChange={(e) =>
                  setNewLink({ ...newLink, videoId: e.target.value })
                }
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <input
                type="number"
                placeholder="Sec"
                value={newLink.videoTimestampSec}
                onChange={(e) =>
                  setNewLink({ ...newLink, videoTimestampSec: e.target.value })
                }
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Attach Source Link
            </button>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="number"
                placeholder="Lookup Question ID"
                value={linkQueryQId}
                onChange={(e) => setLinkQueryQId(e.target.value)}
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={handleFetchLinks}
                className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-bold cursor-pointer"
              >
                Load
              </button>
            </div>
            {studyLinks.length === 0 ? (
              <p className="text-xs text-slate-500">
                No study links loaded for this question yet.
              </p>
            ) : (
              <div className="space-y-2">
                {studyLinks.map((lk) => (
                  <div
                    key={lk.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 flex items-center justify-between gap-2"
                  >
                    <div className="text-xs min-w-0">
                      <div className="font-bold text-slate-900 dark:text-white truncate">
                        {lk.label}
                      </div>
                      <div className="text-slate-500">
                        {lk.link_type}
                        {lk.page_number ? ` · p.${lk.page_number}` : ""}
                        {lk.video_timestamp_sec != null
                          ? ` · ${lk.video_timestamp_sec}s`
                          : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteLink(lk.id)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      aria-label="Delete link"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "gaps" && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5">
              {["open", "drafted", "resolved", "dismissed"].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setGapStatus(st)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold capitalize cursor-pointer ${
                    gapStatus === st
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => loadGaps(gapStatus)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Refresh
            </button>
          </div>

          {loadingGaps ? (
            <p className="text-xs text-slate-500">Loading gaps…</p>
          ) : gaps.length === 0 ? (
            <p className="text-xs text-slate-500">
              No {gapStatus} KB coverage gaps in queue.
            </p>
          ) : (
            <div className="space-y-2">
              {gaps.map((g) => (
                <div
                  key={g.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 text-xs">
                    <div className="font-bold text-slate-900 dark:text-white">
                      {g.topic_label || g.source_ref}
                    </div>
                    <div className="text-slate-500">
                      {g.source_type} · similarity:{" "}
                      {g.best_similarity != null ? g.best_similarity : "—"}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {g.status !== "resolved" && (
                      <button
                        type="button"
                        onClick={() => handleGapAction(g.id, "resolved")}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Resolve
                      </button>
                    )}
                    {g.status !== "dismissed" && (
                      <button
                        type="button"
                        onClick={() => handleGapAction(g.id, "dismissed")}
                        className="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer"
                      >
                        Dismiss
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "kb" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-indigo-600" /> New Living Note (JSON
              Blocks)
            </h2>
            <input
              type="text"
              placeholder="slug (e.g. algebra-identities-ssc)"
              value={kbForm.slug}
              onChange={(e) =>
                setKbForm((p) => ({ ...p, slug: e.target.value }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              placeholder="Title (English)"
              value={kbForm.title}
              onChange={(e) =>
                setKbForm((p) => ({ ...p, title: e.target.value }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              placeholder="शीर्षक (Hindi, optional)"
              lang="hi"
              value={kbForm.titleHi}
              onChange={(e) =>
                setKbForm((p) => ({ ...p, titleHi: e.target.value }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
            />
            <select
              value={kbForm.docType}
              onChange={(e) =>
                setKbForm((p) => ({ ...p, docType: e.target.value }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
            >
              <option value="note">Note</option>
              <option value="book_chapter">Book Chapter</option>
              <option value="formula_sheet">Formula Sheet</option>
              <option value="current_affairs">Current Affairs</option>
            </select>
            <textarea
              rows={9}
              value={kbForm.blocksJson}
              onChange={(e) =>
                setKbForm((p) => ({ ...p, blocksJson: e.target.value }))
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-[11px] text-slate-900 dark:text-slate-100"
            />
            <button
              type="button"
              onClick={handleCreateKbDoc}
              className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
            >
              Create Draft Living Note
            </button>
          </div>
          <div className="lg:col-span-7 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Knowledge Base Documents ({kbDocs.length})
              </h2>
              <button
                type="button"
                onClick={loadKbDocs}
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 dark:text-indigo-400 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh
              </button>
            </div>
            {loadingKbDocs ? (
              <p className="text-xs text-slate-500">Loading documents…</p>
            ) : kbDocs.length === 0 ? (
              <p className="text-xs text-slate-500">
                No Living KB documents yet.
              </p>
            ) : (
              <div className="space-y-2">
                {kbDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-white truncate">
                        {doc.title}
                      </div>
                      <div className="text-slate-500">
                        /{doc.slug} · {doc.doc_type} · {doc.status}
                        {doc.published_revision_number
                          ? ` · pub v${doc.published_revision_number}`
                          : ""}
                        {` · ${doc.revision_count ?? 0} rev`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handlePublishLatestKbRevision(doc.id)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer"
                    >
                      Publish Latest
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "math" && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4 max-w-2xl">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              SymPy Symbolic Equivalence Verifier
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Safely verifies answer keys and parametric question templates
              using restricted symbolic parsing (no eval).
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span>Expression A (LHS)</span>
              <input
                type="text"
                value={mathLhs}
                onChange={(e) => setMathLhs(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs text-slate-900 dark:text-white"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
              <span>Expression B (RHS)</span>
              <input
                type="text"
                value={mathRhs}
                onChange={(e) => setMathRhs(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs text-slate-900 dark:text-white"
              />
            </label>
          </div>
          <button
            type="button"
            disabled={verifyingMath}
            onClick={handleVerifyMath}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
          >
            {verifyingMath ? "Checking…" : "Verify Equivalence"}
          </button>
          {mathResult && (
            <div
              className={`rounded-xl border p-3 text-xs font-mono ${
                mathResult.equivalent === true
                  ? "border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200"
                  : mathResult.equivalent === false
                    ? "border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200"
                    : "border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200"
              }`}
            >
              {JSON.stringify(mathResult, null, 2)}
            </div>
          )}
        </div>
      )}

      {tab === "graph" && (
        <Suspense
          fallback={
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-xs text-slate-500 dark:text-slate-400">
              Loading PYP Graph…
            </div>
          }
        >
          <PyqGraphPanel />
        </Suspense>
      )}
    </div>
  );
}
