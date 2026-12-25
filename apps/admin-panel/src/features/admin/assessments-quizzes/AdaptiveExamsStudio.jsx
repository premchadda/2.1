import React, { Suspense, lazy, useEffect, useState, useRef } from "react";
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
import Pagination from "../../../shared/components/common/Pagination.jsx";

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

const initialLink = () => ({
  questionId: "",
  linkType: "book",
  label: "",
  pageNumber: "",
  studyMaterialId: "",
  videoId: "",
  videoTimestampSec: "",
  kbBlockUid: "",
  excerpt: "",
  isVerified: false,
});
const positiveId = (value) =>
  /^\d+$/.test(String(value)) &&
  Number.isSafeInteger(Number(value)) &&
  Number(value) > 0 &&
  Number(value) <= 2147483647;
const targetReady = (link) => {
  const type = link.linkType ?? link.link_type;
  const material = link.studyMaterialId ?? link.study_material_id;
  const video = link.videoId ?? link.video_id;
  const block = link.kbBlockUid ?? link.kb_block_uid;
  if (type === "book" || type === "pdf_page") return positiveId(material);
  if (type === "video") return Boolean(String(video ?? "").trim());
  if (type === "note_block")
    return positiveId(material) || Boolean(String(block ?? "").trim());
  return type === "external_ref" && Boolean(String(link.label ?? "").trim());
};

export default function AdaptiveExamsStudio({
  canCreateLinks = true,
  canEditLinks = true,
  canDeleteLinks = true,
}) {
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
  const [normPage, setNormPage] = useState(1);
  const [normLimit, setNormLimit] = useState(50);

  // Study links state
  const [linkQueryQId, setLinkQueryQId] = useState("");
  const [studyLinks, setStudyLinks] = useState([]);
  const [newLink, setNewLink] = useState(initialLink);
  const [loadedLinkQuestion, setLoadedLinkQuestion] = useState(null);
  const [loadingLinks, setLoadingLinks] = useState(false);
  const [linksError, setLinksError] = useState(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const linkRequestRef = useRef(null);
  const linkActionRef = useRef(false);
  useEffect(() => () => linkRequestRef.current?.abort(), []);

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
    if (!canCreateLinks) return;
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
    if (!canEditLinks) return;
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
    if (!canCreateLinks) return;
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
    if (!canCreateLinks) return;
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
    if (!canEditLinks) return;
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
    if (!canCreateLinks) return;
    setRunningNorm(true);
    setNormResult(null);
    setNormPage(1);
    try {
      const attempts = JSON.parse(normInput);
      const res = await adminAPI.apiClient.post(
        "/admin/stage2/normalization/preview",
        { method: normMethod, attempts },
      );
      if (!Array.isArray(res.data?.data?.results))
        throw new Error("Invalid normalization response");
      setNormResult(res.data.data);
      toast.success("Dry-run normalization complete");
    } catch (err) {
      toast.error(
        err?.response?.data?.message || err?.message || "Preview failed",
      );
    } finally {
      setRunningNorm(false);
    }
  };

  const loadLinks = async (qId) => {
    linkRequestRef.current?.abort();
    const controller = new AbortController();
    linkRequestRef.current = controller;
    setLoadingLinks(true);
    setLinksError(null);
    setStudyLinks([]);
    setLoadedLinkQuestion(null);
    try {
      const res = await adminAPI.apiClient.get(
        `/admin/stage2/study-links?questionId=${qId}`,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (!res.data?.success || !Array.isArray(res.data?.data))
        throw new Error("Invalid study links response");
      setStudyLinks(res.data.data);
      setLoadedLinkQuestion(qId);
    } catch (err) {
      if (controller.signal.aborted) return;
      setLinksError(
        err?.response?.data?.message || err?.message || "Failed to load links",
      );
    } finally {
      if (!controller.signal.aborted) setLoadingLinks(false);
    }
  };

  const handleFetchLinks = async () => {
    if (linkActionRef.current) return;
    if (!positiveId(linkQueryQId)) {
      toast.error("Enter a valid numeric Question ID");
      return;
    }
    await loadLinks(Number(linkQueryQId));
  };

  const handleAddLink = async (e) => {
    e.preventDefault();
    if (!canCreateLinks || linkActionRef.current) return;
    const type = newLink.linkType;
    if (!positiveId(newLink.questionId) || !newLink.label.trim()) {
      toast.error("Enter a valid question ID and source label");
      return;
    }
    if (newLink.studyMaterialId && !positiveId(newLink.studyMaterialId)) {
      toast.error("Study material ID must be a positive integer");
      return;
    }
    if (newLink.pageNumber && !positiveId(newLink.pageNumber)) {
      toast.error("Page number must be a positive integer");
      return;
    }
    if (
      newLink.videoTimestampSec &&
      (!/^\d+$/.test(newLink.videoTimestampSec) ||
        Number(newLink.videoTimestampSec) > 2147483647)
    ) {
      toast.error("Video timestamp must be nonnegative whole seconds");
      return;
    }
    if (newLink.isVerified && (!canEditLinks || !targetReady(newLink))) {
      toast.error("Provide the source target before verifying for learners");
      return;
    }
    const materialType = ["book", "pdf_page", "note_block"].includes(type);
    const pageType = ["book", "pdf_page"].includes(type);
    const payload = {
      questionId: Number(newLink.questionId),
      linkType: type,
      label: newLink.label.trim(),
      studyMaterialId:
        materialType && newLink.studyMaterialId
          ? Number(newLink.studyMaterialId)
          : null,
      pageNumber:
        pageType && newLink.pageNumber ? Number(newLink.pageNumber) : null,
      videoId: type === "video" ? newLink.videoId.trim() || null : null,
      videoTimestampSec:
        type === "video" && newLink.videoTimestampSec
          ? Number(newLink.videoTimestampSec)
          : null,
      kbBlockUid:
        type === "note_block" ? newLink.kbBlockUid.trim() || null : null,
      excerpt: newLink.excerpt.trim() || null,
      isVerified: Boolean(canEditLinks && newLink.isVerified),
    };
    linkActionRef.current = true;
    setLinkBusy(true);
    try {
      const res = await adminAPI.apiClient.post(
        "/admin/stage2/study-links",
        payload,
      );
      if (!res.data?.success)
        throw new Error(res.data?.message || "Link was not confirmed");
      toast.success(
        payload.isVerified
          ? "Verified source link attached"
          : "Source link attached (hidden from learners)",
      );
      setLinkQueryQId(String(payload.questionId));
      setNewLink({
        ...initialLink(),
        questionId: String(payload.questionId),
        linkType: type,
      });
      await loadLinks(payload.questionId);
    } catch (err) {
      toast.error(
        err?.response?.data?.message || err?.message || "Failed to attach link",
      );
    } finally {
      linkActionRef.current = false;
      setLinkBusy(false);
    }
  };

  const handleDeleteLink = async (linkId) => {
    if (!canDeleteLinks || linkActionRef.current) return;
    linkActionRef.current = true;
    setLinkBusy(true);
    try {
      const res = await adminAPI.apiClient.delete(
        `/admin/stage2/study-links/${linkId}`,
      );
      if (!res.data?.success) throw new Error("Link removal was not confirmed");
      setStudyLinks((prev) => prev.filter((item) => item.id !== linkId));
      toast.success("Link removed");
    } catch (err) {
      toast.error(
        err?.response?.data?.message || err?.message || "Failed to delete link",
      );
    } finally {
      linkActionRef.current = false;
      setLinkBusy(false);
    }
  };

  const handleVerifyLink = async (link) => {
    if (!canEditLinks || linkActionRef.current) return;
    const isVerified = !link.is_verified;
    if (isVerified && !targetReady(link)) {
      toast.error(
        "This link has no verified source target. Attach a complete source instead.",
      );
      return;
    }
    linkActionRef.current = true;
    setLinkBusy(true);
    try {
      const res = await adminAPI.apiClient.patch(
        `/admin/stage2/study-links/${link.id}/verification`,
        { isVerified },
      );
      if (!res.data?.success || res.data?.data?.is_verified !== isVerified) {
        throw new Error("Verification change was not confirmed");
      }
      setStudyLinks((previous) =>
        previous.map((item) =>
          item.id === link.id ? { ...item, ...res.data.data } : item,
        ),
      );
      toast.success(
        isVerified
          ? "Source link visible to learners"
          : "Source link hidden from learners",
      );
    } catch (err) {
      toast.error(
        err?.response?.data?.message ||
          err?.message ||
          "Could not update link verification",
      );
    } finally {
      linkActionRef.current = false;
      setLinkBusy(false);
    }
  };

  const handleGapAction = async (id, status) => {
    if (!canCreateLinks) return;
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

      {(!canCreateLinks || !canEditLinks || !canDeleteLinks) && (
        <p
          role="status"
          className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 text-xs text-slate-600 dark:text-slate-300"
        >
          Read-only or limited Stage2 access. Drafts, dry-runs, math checks and
          gap updates require create permission; publication and verification
          require edit permission; link removal requires delete permission.
        </p>
      )}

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
                disabled={!canCreateLinks}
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
                        disabled={!canEditLinks}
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
                disabled={runningNorm}
                onChange={(e) => {
                  setNormMethod(e.target.value);
                  setNormResult(null);
                  setNormPage(1);
                }}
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
                disabled={runningNorm || !canCreateLinks}
                onClick={handlePreviewNormalization}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer"
              >
                <Calculator className="w-3.5 h-3.5" />
                {runningNorm ? "Calculating…" : "Run Dry-Run Preview"}
              </button>
            </div>
            <textarea
              value={normInput}
              disabled={runningNorm}
              onChange={(e) => {
                setNormInput(e.target.value);
                setNormResult(null);
                setNormPage(1);
              }}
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
              <>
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
                    {normResult.results
                      .slice((normPage - 1) * normLimit, normPage * normLimit)
                      .map((r) => (
                        <tr key={r.attemptId}>
                          <td className="py-1.5 pr-2 font-mono">
                            {r.attemptId}
                          </td>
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
                {normResult.results.length > normLimit && (
                  <Pagination
                    page={normPage}
                    limit={normLimit}
                    total={normResult.results.length}
                    onPageChange={setNormPage}
                    onLimitChange={(limit) => {
                      setNormLimit(limit);
                      setNormPage(1);
                    }}
                  />
                )}
              </>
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
            <fieldset
              disabled={linkBusy || !canCreateLinks}
              className="m-0 min-w-0 border-0 p-0 space-y-3"
            >
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="number"
                  required
                  min="1"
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
                    setNewLink({
                      ...newLink,
                      linkType: e.target.value,
                      studyMaterialId: "",
                      pageNumber: "",
                      videoId: "",
                      videoTimestampSec: "",
                      kbBlockUid: "",
                      isVerified: false,
                    })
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {["book", "pdf_page", "note_block"].includes(
                  newLink.linkType,
                ) && (
                  <input
                    type="number"
                    min="1"
                    placeholder="Study material ID"
                    aria-label="Study material ID"
                    value={newLink.studyMaterialId}
                    onChange={(e) =>
                      setNewLink({
                        ...newLink,
                        studyMaterialId: e.target.value,
                      })
                    }
                    className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                )}
                {["book", "pdf_page"].includes(newLink.linkType) && (
                  <input
                    type="number"
                    min="1"
                    placeholder="Page #"
                    aria-label="Page number"
                    value={newLink.pageNumber}
                    onChange={(e) =>
                      setNewLink({ ...newLink, pageNumber: e.target.value })
                    }
                    className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                )}
                {newLink.linkType === "note_block" && (
                  <input
                    type="text"
                    maxLength={120}
                    placeholder="KB block UID"
                    aria-label="KB block UID"
                    value={newLink.kbBlockUid}
                    onChange={(e) =>
                      setNewLink({ ...newLink, kbBlockUid: e.target.value })
                    }
                    className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                  />
                )}
                {newLink.linkType === "video" && (
                  <>
                    <input
                      type="text"
                      maxLength={100}
                      placeholder="Video ID"
                      aria-label="Video ID"
                      value={newLink.videoId}
                      onChange={(e) =>
                        setNewLink({ ...newLink, videoId: e.target.value })
                      }
                      className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                    />
                    <input
                      type="number"
                      min="0"
                      placeholder="Sec"
                      aria-label="Video timestamp in seconds"
                      value={newLink.videoTimestampSec}
                      onChange={(e) =>
                        setNewLink({
                          ...newLink,
                          videoTimestampSec: e.target.value,
                        })
                      }
                      className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
                    />
                  </>
                )}
              </div>
              <textarea
                rows={2}
                maxLength={4000}
                placeholder="Source excerpt (optional)"
                aria-label="Source excerpt"
                value={newLink.excerpt}
                onChange={(e) =>
                  setNewLink({ ...newLink, excerpt: e.target.value })
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={Boolean(canEditLinks && newLink.isVerified)}
                  disabled={!canEditLinks}
                  onChange={(e) =>
                    setNewLink({ ...newLink, isVerified: e.target.checked })
                  }
                />
                Verified for learners
              </label>
              <p className="text-xs text-slate-500">
                Unverified links stay hidden from learners. Verify only after
                checking the source and its target.
              </p>

              <button
                type="submit"
                disabled={linkBusy || !canCreateLinks}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" /> Attach Source Link
              </button>
            </fieldset>
          </form>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="number"
                placeholder="Lookup Question ID"
                value={linkQueryQId}
                disabled={linkBusy}
                onChange={(e) => {
                  linkRequestRef.current?.abort();
                  setLoadingLinks(false);
                  setStudyLinks([]);
                  setLoadedLinkQuestion(null);
                  setLinksError(null);
                  setLinkQueryQId(e.target.value);
                }}
                className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={handleFetchLinks}
                disabled={linkBusy}
                className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-bold cursor-pointer"
              >
                Load
              </button>
            </div>
            {loadingLinks ? (
              <p role="status" className="text-xs text-slate-500">
                Loading source links…
              </p>
            ) : linksError ? (
              <p role="alert" className="text-xs text-rose-600">
                {linksError}{" "}
                <button
                  type="button"
                  className="underline"
                  onClick={handleFetchLinks}
                >
                  Retry
                </button>
              </p>
            ) : studyLinks.length === 0 ? (
              <p className="text-xs text-slate-500">
                {loadedLinkQuestion == null
                  ? "Enter a question ID and load its study links."
                  : "No study links for this question."}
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
                        {lk.link_type} ·{" "}
                        {lk.is_verified
                          ? "Verified • visible to learners"
                          : "Unverified • hidden from learners"}
                        {lk.study_material_id
                          ? ` · Material #${lk.study_material_id}`
                          : ""}
                        {lk.kb_block_uid ? ` · Block ${lk.kb_block_uid}` : ""}
                        {lk.video_id ? ` · Video ${lk.video_id}` : ""}
                        {lk.page_number ? ` · p.${lk.page_number}` : ""}
                        {lk.video_timestamp_sec != null
                          ? ` · ${lk.video_timestamp_sec}s`
                          : ""}
                      </div>
                    </div>
                    <div className="flex gap-2 shrink-0">
                      {canEditLinks && (
                        <button
                          type="button"
                          disabled={
                            linkBusy || (!lk.is_verified && !targetReady(lk))
                          }
                          onClick={() => handleVerifyLink(lk)}
                          className="px-2 py-1 rounded-lg text-xs text-indigo-600 underline disabled:opacity-50"
                        >
                          {lk.is_verified ? "Unverify" : "Verify for learners"}
                        </button>
                      )}
                      {canDeleteLinks && (
                        <button
                          type="button"
                          disabled={linkBusy}
                          onClick={() => handleDeleteLink(lk.id)}
                          className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          aria-label="Delete link"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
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
                        disabled={!canCreateLinks}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Resolve
                      </button>
                    )}
                    {g.status !== "dismissed" && (
                      <button
                        type="button"
                        onClick={() => handleGapAction(g.id, "dismissed")}
                        disabled={!canCreateLinks}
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
              disabled={!canCreateLinks}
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
                      disabled={!canEditLinks}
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
            disabled={verifyingMath || !canCreateLinks}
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
