import RecordHistoryDrawer from "../../../shared/components/common/RecordHistoryDrawer";
import AuditHistoryButton from "../../../shared/components/common/AuditHistoryButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { toast } from "react-hot-toast";
import {
  BookOpen,
  Clock,
  Edit2,
  ExternalLink,
  FileText,
  GitBranch,
  Layers,
  Link2,
  ListChecks,
  Plus,
  RefreshCw,
  Save,
  Tag,
  Trash2,
  Unlink,
  X,
} from "lucide-react";
import { apiClient, adminAPI } from "../../../shared/lib/dataService";
import { confirmOnce } from "../../../shared/components/common/ConfirmModal";
import {
  coerceArray,
  getEntityId,
  idsEqual,
} from "../../../shared/utils/questionHelpers";
import { logger } from "@trstprep/shared-config";

const TABS = [
  { id: "overview", label: "Overview", icon: Layers },
  { id: "series", label: "Series & Categories", icon: Tag },
  { id: "sections", label: "Sections", icon: ListChecks },
  { id: "syllabus", label: "Syllabus & Pattern", icon: BookOpen },
  { id: "versions", label: "Versions", icon: GitBranch },
];

const VALID_TABS = new Set(TABS.map((t) => t.id));
const SECTION_LEVELS = ["paper", "session", "section", "part", "module"];

const DEFAULT_SECTION_FORM = {
  name: "",
  component_level: "section",
  parent_id: "",
  test_series_id: "",
  time_limit_minutes: "15",
  marks_per_question: "2",
  negative_marks: "0.5",
  display_order: "0",
  is_active: true,
};

const STATUS_STYLES = {
  published:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900",
  draft:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900",
  archived:
    "bg-slate-100 text-slate-600 border-slate-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700",
};

const StatCard = ({ label, value, hint, icon: Icon }) => (
  <div className="rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
    <div className="flex items-center gap-2 text-slate-500 dark:text-gray-400">
      <Icon className="w-4 h-4" />
      <span className="text-[11px] font-bold uppercase tracking-wider">
        {label}
      </span>
    </div>
    <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
      {value}
    </p>
    {hint && (
      <p className="text-xs text-slate-500 dark:text-gray-400 mt-1">{hint}</p>
    )}
  </div>
);

const EmptyState = ({ children }) => (
  <p className="text-sm text-slate-500 dark:text-gray-400 py-6 text-center">
    {children}
  </p>
);

export default function StageConfiguration() {
  const { stageId: paramStageId } = useParams();
  const navigate = useNavigate();
  const [stages, setStages] = useState([]);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedStageId = paramStageId ?? searchParams.get("stageId");
  const stageId = requestedStageId || String(stages[0]?.id ?? "");
  const requestedTab = searchParams.get("tab");
  const tab = VALID_TABS.has(requestedTab) ? requestedTab : "overview";

  const [loadedConfig, setLoadedConfig] = useState(null);
  const config = loadedConfig?.stageId === stageId ? loadedConfig.data : null;
  const request = useRef(null);
  const selectedStage = useRef(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Stage metadata inline edit (Overview tab)
  const [editingStageMeta, setEditingStageMeta] = useState(false);
  const [stageMetaForm, setStageMetaForm] = useState({
    name: "",
    description: "",
    isActive: true,
  });
  const [savingStageMeta, setSavingStageMeta] = useState(false);

  // Test series state (Series & Categories tab)
  const [allSeries, setAllSeries] = useState([]);
  const [seriesLoading, setSeriesLoading] = useState(true);
  const [seriesLoadError, setSeriesLoadError] = useState(false);
  const [linkSeriesId, setLinkSeriesId] = useState("");
  const [linkingSeries, setLinkingSeries] = useState(false);

  // Section CRUD state (Sections tab)
  const [showSectionForm, setShowSectionForm] = useState(false);
  const [editingSectionId, setEditingSectionId] = useState(null);
  const [sectionForm, setSectionForm] = useState(DEFAULT_SECTION_FORM);
  const [savingSection, setSavingSection] = useState(false);

  const [versionForm, setVersionForm] = useState({
    examYear: String(new Date().getFullYear()),
    note: "",
    status: "published",
  });
  const [openVersion, setOpenVersion] = useState(null);
  const [versionResult, setVersionResult] = useState(null);
  const activeVersion = openVersion?.stageId === stageId ? openVersion : null;

  const setTab = useCallback(
    (nextTab) => {
      const next = new URLSearchParams(searchParams);
      if (nextTab === "overview") next.delete("tab");
      else next.set("tab", nextTab);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleStageSelect = (nextStageId) => {
    setEditingStageMeta(false);
    setShowSectionForm(false);
    setEditingSectionId(null);
    if (paramStageId) {
      const next = new URLSearchParams(searchParams);
      if (nextStageId) next.set("stageId", nextStageId);
      else next.delete("stageId");
      const query = next.toString();
      navigate(`/admin/stage-configuration${query ? `?${query}` : ""}`);
      return;
    }
    const next = new URLSearchParams(searchParams);
    if (nextStageId) next.set("stageId", nextStageId);
    else next.delete("stageId");
    setSearchParams(next);
  };

  useEffect(() => {
    if (!activeVersion) return;
    const controller = new AbortController();
    apiClient
      .get(
        `/admin/stages/${encodeURIComponent(stageId)}/versions/${encodeURIComponent(activeVersion.id)}`,
        { signal: controller.signal },
      )
      .then(({ data }) => {
        if (!controller.signal.aborted)
          setVersionResult({ request: activeVersion, data: data?.data });
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setVersionResult({ request: activeVersion, error: true });
      });
    return () => controller.abort();
  }, [activeVersion, stageId]);

  const [templates, setTemplates] = useState([]);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [templatesLoadError, setTemplatesLoadError] = useState(false);
  const [syllabusForm, setSyllabusForm] = useState({
    subject: "",
    year: String(new Date().getFullYear()),
    topics: "",
    syllabusText: "",
  });

  const loadTemplates = useCallback(async () => {
    setTemplatesLoading(true);
    setTemplatesLoadError(false);
    try {
      const response = await apiClient.get("/admin/test-categories/templates");
      if (!response.data?.success) throw new Error("Failed to load templates");
      setTemplates(response.data?.data || []);
    } catch {
      setTemplatesLoadError(true);
    } finally {
      setTemplatesLoading(false);
    }
  }, []);

  const loadAllSeries = useCallback(async () => {
    setSeriesLoading(true);
    setSeriesLoadError(false);
    try {
      const response =
        typeof adminAPI.getTestSeries === "function"
          ? await adminAPI.getTestSeries({ includeInactive: true })
          : await apiClient.get("/admin/test-series", {
              params: { includeInactive: true },
            });
      if (!response.data?.success)
        throw new Error("Failed to load test series");
      setAllSeries(response.data?.data || []);
    } catch {
      setSeriesLoadError(true);
    } finally {
      setSeriesLoading(false);
    }
  }, []);

  const loadStages = useCallback(async () => {
    try {
      const response = await adminAPI.getStages();
      const rows = response.data?.success
        ? response.data.data
        : response.data || [];
      setStages(rows);
    } catch (error) {
      logger.error("Failed to load stages:", error);
      toast.error("Failed to load stages");
    }
  }, []);

  // Overview, syllabus, and versions already have all data in stage config.
  // The full catalogue and category templates are only needed by linking tabs.
  const needsSeries =
    Boolean(stageId) && (tab === "series" || tab === "sections");
  const needsTemplates = Boolean(stageId) && tab === "series";
  useEffect(() => {
    if (needsTemplates) loadTemplates();
  }, [needsTemplates, loadTemplates]);
  useEffect(() => {
    if (needsSeries) loadAllSeries();
  }, [needsSeries, loadAllSeries]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await adminAPI.getStages();
        if (cancelled) return;
        const rows = response.data?.success
          ? response.data.data
          : response.data || [];
        setStages(rows);
      } catch (error) {
        if (cancelled) return;
        logger.error("Failed to load stages:", error);
        toast.error("Failed to load stages");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadConfig = useCallback(async (id) => {
    if (selectedStage.current !== id) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const response = await apiClient.get(
        `/admin/stages/${encodeURIComponent(id)}/config`,
        {
          signal: controller.signal,
        },
      );
      if (!controller.signal.aborted) {
        setLoadedConfig({ stageId: id, data: response.data?.data ?? null });
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      logger.error("Failed to load stage configuration:", error);
      toast.error(
        error.response?.data?.message || "Failed to load stage configuration",
      );
      setLoadedConfig(null);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    selectedStage.current = stageId;
    if (stageId) loadConfig(stageId);
    else setLoading(false);
    return () => {
      selectedStage.current = null;
      request.current?.abort();
    };
  }, [stageId, loadConfig]);

  const summary = useMemo(
    () => ({
      exams: config?.exams?.length || 0,
      series: config?.series?.length || 0,
      categories: config?.categories?.length || 0,
      availableCategories:
        config?.categories?.filter((row) => row.available_for_stage).length ||
        0,
      sections: config?.sections?.length || 0,
      tests: config?.tests?.total || 0,
      activeTests: config?.tests?.active || 0,
    }),
    [config],
  );

  const seriesById = useMemo(() => {
    const map = new Map();
    for (const s of allSeries) {
      const id = getEntityId(s);
      if (id != null) map.set(String(id), s);
    }
    for (const s of config?.series || []) {
      const id = getEntityId(s);
      if (id != null && !map.has(String(id))) map.set(String(id), s);
    }
    return map;
  }, [allSeries, config?.series]);

  const unlinkedSeries = useMemo(() => {
    const linkedIds = config?.series || [];
    return allSeries.filter(
      (s) =>
        !linkedIds.some((linked) =>
          idsEqual(getEntityId(linked), getEntityId(s)),
        ),
    );
  }, [allSeries, config?.series]);

  const startEditStageMeta = () => {
    if (!config?.stage) return;
    setStageMetaForm({
      name: config.stage.name || "",
      description: config.stage.description || "",
      isActive:
        config.stage.is_active !== undefined
          ? Boolean(config.stage.is_active)
          : config.stage.isActive !== undefined
            ? Boolean(config.stage.isActive)
            : true,
    });
    setEditingStageMeta(true);
  };

  const saveStageMeta = async (event) => {
    event.preventDefault();
    if (!stageId || !stageMetaForm.name.trim()) {
      toast.error("Stage name is required");
      return;
    }
    setSavingStageMeta(true);
    try {
      await adminAPI.updateStage(stageId, {
        name: stageMetaForm.name.trim(),
        description: stageMetaForm.description,
        isActive: stageMetaForm.isActive,
      });
      toast.success("Stage details updated");
      setEditingStageMeta(false);
      await Promise.all([loadStages(), loadConfig(stageId)]);
    } catch (error) {
      logger.error("Failed to update stage details:", error);
      toast.error(
        error.response?.data?.message || "Failed to update stage details",
      );
    } finally {
      setSavingStageMeta(false);
    }
  };

  const handleLinkSeriesToStage = async () => {
    if (!stageId || !linkSeriesId) return;
    const targetSeries = seriesById.get(String(linkSeriesId));
    if (!targetSeries) return;

    const currentStages = coerceArray(
      targetSeries.stages ?? targetSeries.stageIds,
    );
    if (currentStages.some((id) => idsEqual(id, stageId))) {
      toast.error("Series is already linked to this stage");
      return;
    }
    const stageNumeric = Number(stageId);
    const stageRef = Number.isInteger(stageNumeric) ? stageNumeric : stageId;
    const nextStages = [...currentStages, stageRef];

    setLinkingSeries(true);
    try {
      await adminAPI.updateTestSeries(getEntityId(targetSeries), {
        stages: nextStages,
      });
      toast.success("Test series linked to stage");
      setLinkSeriesId("");
      await Promise.all([loadConfig(stageId), loadAllSeries()]);
    } catch (error) {
      logger.error("Failed to link test series:", error);
      toast.error(
        error.response?.data?.message || "Failed to link test series",
      );
    } finally {
      setLinkingSeries(false);
    }
  };

  const handleUnlinkSeriesFromStage = async (seriesItem) => {
    const sid = getEntityId(seriesItem);
    if (!stageId || sid == null) return;
    const fullSeries = seriesById.get(String(sid)) || seriesItem;
    const currentStages = coerceArray(
      fullSeries.stages ?? fullSeries.stageIds ?? [],
    );
    const nextStages = currentStages.filter((id) => !idsEqual(id, stageId));

    setLinkingSeries(true);
    try {
      await adminAPI.updateTestSeries(sid, { stages: nextStages });
      toast.success("Test series unlinked from stage");
      await Promise.all([loadConfig(stageId), loadAllSeries()]);
    } catch (error) {
      logger.error("Failed to unlink test series:", error);
      toast.error(
        error.response?.data?.message || "Failed to unlink test series",
      );
    } finally {
      setLinkingSeries(false);
    }
  };

  const openCreateSection = () => {
    setEditingSectionId(null);
    setSectionForm(DEFAULT_SECTION_FORM);
    setShowSectionForm(true);
  };

  const openEditSection = (section) => {
    const minutes = section.time_limit
      ? Math.round(Number(section.time_limit) / 60)
      : section.duration
        ? Number(section.duration)
        : 0;
    setEditingSectionId(section.id);
    setSectionForm({
      name: section.name || "",
      component_level: section.component_level || "section",
      parent_id: section.parent_id != null ? String(section.parent_id) : "",
      test_series_id:
        section.test_series_id != null ? String(section.test_series_id) : "",
      time_limit_minutes: String(minutes),
      marks_per_question: String(section.marks_per_question ?? 2),
      negative_marks: String(section.negative_marks ?? 0.5),
      display_order: String(section.display_order ?? 0),
      is_active: section.is_active !== false,
    });
    setShowSectionForm(true);
  };

  const saveSection = async (event) => {
    event.preventDefault();
    if (!stageId) return;
    const trimmedName = sectionForm.name.trim();
    if (!trimmedName) {
      toast.error("Section name is required");
      return;
    }
    const minutes = Number(sectionForm.time_limit_minutes);
    const marksPerQ = Number(sectionForm.marks_per_question);
    const negMarks = Number(sectionForm.negative_marks);
    const displayOrder = Number(sectionForm.display_order);

    if (!Number.isFinite(minutes) || minutes < 0) {
      toast.error("Time limit must be 0 or more minutes");
      return;
    }
    if (!Number.isFinite(marksPerQ) || marksPerQ < 0) {
      toast.error("Marks per question must be 0 or more");
      return;
    }
    if (!Number.isFinite(negMarks) || negMarks < 0 || negMarks > marksPerQ) {
      toast.error("Negative marks must be between 0 and marks per question");
      return;
    }

    const numericStage = Number(stageId);
    const payload = {
      name: trimmedName,
      component_level: sectionForm.component_level || "section",
      parent_id: sectionForm.parent_id ? Number(sectionForm.parent_id) : null,
      test_series_id: sectionForm.test_series_id
        ? Number(sectionForm.test_series_id)
        : null,
      stage_id: Number.isInteger(numericStage) ? numericStage : stageId,
      time_limit: Math.round(minutes * 60),
      duration: Math.round(minutes),
      marks_per_question: marksPerQ,
      negative_marks: negMarks,
      display_order: Number.isFinite(displayOrder) ? displayOrder : 0,
      is_active: Boolean(sectionForm.is_active),
    };

    setSavingSection(true);
    try {
      if (editingSectionId) {
        await adminAPI.updateSection(editingSectionId, payload);
        toast.success("Section updated");
      } else {
        await adminAPI.createSection(payload);
        toast.success("Section created");
      }
      setShowSectionForm(false);
      setEditingSectionId(null);
      setSectionForm(DEFAULT_SECTION_FORM);
      await loadConfig(stageId);
    } catch (error) {
      logger.error("Failed to save section:", error);
      toast.error(error.response?.data?.message || "Failed to save section");
    } finally {
      setSavingSection(false);
    }
  };

  const deleteSection = async (section) => {
    const confirmed = await confirmOnce({
      title: "Delete Section",
      message: `Delete section "${section.path || section.name}"?`,
      confirmText: "Delete",
      confirmStyle: "danger",
    });
    if (!confirmed) return;

    try {
      await adminAPI.deleteSection(section.id);
      toast.success("Section deleted");
      await loadConfig(stageId);
    } catch (error) {
      logger.error("Failed to delete section:", error);
      toast.error(error.response?.data?.message || "Failed to delete section");
    }
  };

  const saveTemplateFromStage = async () => {
    const root = (config?.categories || []).find((c) => c.parent_id == null);
    if (!root) {
      toast.error("No root category in this stage to save as template");
      return;
    }
    const name = window.prompt("Template name", root.name || "Category tree");
    if (!name) return;
    try {
      await apiClient.post("/admin/test-categories/templates", {
        name,
        rootId: root.id,
      });
      toast.success("Template saved");
      await loadTemplates();
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to save template");
    }
  };

  const applyTemplate = async (template) => {
    try {
      const response = await apiClient.post(
        `/admin/test-categories/templates/${template.id}/apply`,
        { stageIds: stageId ? [Number(stageId)] : [] },
      );
      const { createdCount, skippedCount } = response.data?.data || {};
      toast.success(
        `Template applied: ${createdCount} created, ${skippedCount} already existed`,
      );
      if (stageId) await loadConfig(stageId);
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to apply template");
    }
  };

  const saveSyllabusEntry = async () => {
    if (!stageId || !syllabusForm.subject.trim()) {
      toast.error("Subject is required");
      return;
    }
    try {
      await apiClient.post(`/admin/stages/${stageId}/syllabus`, {
        subject: syllabusForm.subject.trim(),
        year: syllabusForm.year ? Number(syllabusForm.year) : null,
        topics: syllabusForm.topics,
        syllabusText: syllabusForm.syllabusText,
      });
      toast.success("Syllabus entry saved");
      setSyllabusForm({
        subject: "",
        year: String(new Date().getFullYear()),
        topics: "",
        syllabusText: "",
      });
      await loadConfig(stageId);
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to save syllabus");
    }
  };

  const createVersion = async () => {
    if (!stageId) return;
    setSaving(true);
    try {
      await apiClient.post(`/admin/stages/${stageId}/versions`, {
        examYear: versionForm.examYear || null,
        note: versionForm.note || null,
        status: versionForm.status,
      });
      toast.success("Stage configuration version saved");
      setVersionForm((prev) => ({ ...prev, note: "" }));
      await loadConfig(stageId);
    } catch (error) {
      logger.error("Failed to save stage version:", error);
      toast.error(error.response?.data?.message || "Failed to save version");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
            Stage Configuration
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-gray-400">
            Single stage workspace: series, categories, sections, syllabus and
            version history.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/admin/stages"
            className="px-3 py-2 text-xs sm:text-sm font-medium rounded-lg border border-slate-300 dark:border-gray-600 text-slate-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700"
          >
            All Stages
          </Link>
          {stageId && (
            <Link
              to={`/admin/tests?stageId=${encodeURIComponent(stageId)}&assignMode=true`}
              className="px-3 py-2 text-xs sm:text-sm font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
            >
              Assign Tests
            </Link>
          )}
          <AuditHistoryButton
            entityType="stages"
            recordId={stageId || null}
            label={config?.stage?.name}
          />
          <select
            aria-label="Select stage"
            value={stageId}
            onChange={(event) => handleStageSelect(event.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-slate-900 dark:text-white"
          >
            <option value="">Select stage</option>
            {stages.map((stage) => (
              <option key={stage.id} value={stage.id}>
                {stage.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => stageId && loadConfig(stageId)}
            disabled={!stageId || loading}
            className="p-2 rounded-lg border border-slate-300 dark:border-gray-600 text-slate-600 dark:text-gray-300 hover:bg-slate-50 dark:hover:bg-gray-700 disabled:opacity-50"
            aria-label="Refresh"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {!stageId ? (
        <EmptyState>Select a stage to inspect its configuration.</EmptyState>
      ) : loading && !config ? (
        <EmptyState>Loading configuration…</EmptyState>
      ) : !config ? (
        <EmptyState>No configuration found for this stage.</EmptyState>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <StatCard label="Exams" value={summary.exams} icon={Layers} />
            <StatCard
              label="Series"
              value={summary.series}
              hint="linked to this stage"
              icon={GitBranch}
            />
            <StatCard
              label="Categories"
              value={summary.availableCategories}
              hint={`${summary.categories} mapped`}
              icon={Tag}
            />
            <StatCard
              label="Tests"
              value={summary.tests}
              hint={`${summary.activeTests} active · ${summary.sections} sections`}
              icon={ListChecks}
            />
          </div>

          <div className="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-gray-700">
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium whitespace-nowrap border-b-2 transition-colors ${
                  tab === id
                    ? "border-indigo-500 text-indigo-600 dark:text-indigo-400"
                    : "border-transparent text-slate-500 hover:text-slate-700 dark:text-gray-400 dark:hover:text-gray-200"
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-4">
            {tab === "overview" && (
              <div className="space-y-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-slate-700 dark:text-gray-200">
                    <span>
                      <span className="text-slate-500 dark:text-gray-400">
                        Stage:
                      </span>{" "}
                      <strong>{config.stage.name}</strong>
                    </span>
                    {config.stage.slug && (
                      <span>
                        <span className="text-slate-500 dark:text-gray-400">
                          Slug:
                        </span>{" "}
                        {config.stage.slug}
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                        config.stage.is_active !== false
                          ? STATUS_STYLES.published
                          : STATUS_STYLES.archived
                      }`}
                    >
                      {config.stage.is_active !== false ? "Active" : "Inactive"}
                    </span>
                    <span>
                      <span className="text-slate-500 dark:text-gray-400">
                        Exams:
                      </span>{" "}
                      {config.exams.map((exam) => exam.title).join(", ") ||
                        "None"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link
                      to="/admin/stages?tab=relations"
                      className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Manage exam links
                    </Link>
                    {!editingStageMeta && (
                      <button
                        type="button"
                        onClick={startEditStageMeta}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-300 dark:border-gray-600 text-xs font-medium text-slate-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                        Edit stage info
                      </button>
                    )}
                  </div>
                </div>

                {editingStageMeta ? (
                  <form
                    onSubmit={saveStageMeta}
                    className="rounded-lg border border-slate-200 dark:border-gray-700 p-3 space-y-3 bg-slate-50/50 dark:bg-gray-900/40"
                  >
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Stage Name
                        <input
                          type="text"
                          value={stageMetaForm.name}
                          onChange={(e) =>
                            setStageMetaForm((prev) => ({
                              ...prev,
                              name: e.target.value,
                            }))
                          }
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                          required
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-gray-300 sm:pt-5">
                        <input
                          type="checkbox"
                          checked={stageMetaForm.isActive}
                          onChange={(e) =>
                            setStageMetaForm((prev) => ({
                              ...prev,
                              isActive: e.target.checked,
                            }))
                          }
                          className="rounded text-indigo-600"
                        />
                        Active (visible to candidates)
                      </label>
                    </div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-gray-300">
                      Description
                      <textarea
                        rows={2}
                        value={stageMetaForm.description}
                        onChange={(e) =>
                          setStageMetaForm((prev) => ({
                            ...prev,
                            description: e.target.value,
                          }))
                        }
                        className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                      />
                    </label>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingStageMeta(false)}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-gray-600 text-slate-600 dark:text-gray-300"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingStageMeta}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {savingStageMeta ? "Saving…" : "Save details"}
                      </button>
                    </div>
                  </form>
                ) : (
                  config.stage.description && (
                    <p className="text-slate-600 dark:text-gray-300">
                      {config.stage.description}
                    </p>
                  )
                )}

                <div className="flex items-center justify-between pt-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                    Linked Test Series
                  </h3>
                  <button
                    type="button"
                    onClick={() => setTab("series")}
                    className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    Manage series & categories
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {config.series.map((series) => (
                    <div
                      key={series.id}
                      className="rounded-lg border border-slate-200 dark:border-gray-700 p-3 flex items-start justify-between gap-2"
                    >
                      <div>
                        <p className="font-semibold text-slate-800 dark:text-gray-100">
                          {series.title}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-gray-400">
                          {config.tests.bySeries?.[String(series.id)]?.total ||
                            0}{" "}
                          tests ·{" "}
                          {config.tests.bySeries?.[String(series.id)]?.active ||
                            0}{" "}
                          active
                        </p>
                      </div>
                      <Link
                        to={`/admin/test-series?seriesId=${encodeURIComponent(series.id)}&edit=stages`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400 shrink-0"
                      >
                        Series settings
                        <ExternalLink className="w-3 h-3" />
                      </Link>
                    </div>
                  ))}
                  {!config.series.length && (
                    <EmptyState>
                      No test series linked to this stage.
                    </EmptyState>
                  )}
                </div>
              </div>
            )}

            {tab === "series" && (
              <div className="space-y-6">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                      Linked Test Series ({config.series.length})
                    </h3>
                    <Link
                      to="/admin/test-series"
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Open Test Series Manager
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>

                  {config.series.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {config.series.map((series) => (
                        <div
                          key={series.id}
                          className="rounded-lg border border-slate-200 dark:border-gray-700 p-3 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-slate-800 dark:text-gray-100 truncate">
                              {series.title}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-gray-400">
                              {config.tests.bySeries?.[String(series.id)]
                                ?.total || 0}{" "}
                              tests ·{" "}
                              {config.tests.bySeries?.[String(series.id)]
                                ?.active || 0}{" "}
                              active
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Link
                              to={`/admin/test-series?seriesId=${encodeURIComponent(series.id)}&edit=stages`}
                              className="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                            >
                              Edit series
                            </Link>
                            <button
                              type="button"
                              disabled={linkingSeries}
                              onClick={() =>
                                handleUnlinkSeriesFromStage(series)
                              }
                              aria-label={`Unlink ${series.title} from stage`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                            >
                              <Unlink className="w-3 h-3" />
                              Unlink
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <EmptyState>
                      No test series linked to this stage yet.
                    </EmptyState>
                  )}

                  {seriesLoading ? (
                    <p role="status" className="text-sm text-slate-500">
                      Loading test series…
                    </p>
                  ) : seriesLoadError ? (
                    <p role="alert" className="text-sm">
                      Could not load test series.{" "}
                      <button
                        type="button"
                        className="text-indigo-600 underline"
                        onClick={loadAllSeries}
                      >
                        Retry
                      </button>
                    </p>
                  ) : (
                    unlinkedSeries.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-gray-600 p-3">
                        <select
                          aria-label="Link test series"
                          value={linkSeriesId}
                          onChange={(e) => setLinkSeriesId(e.target.value)}
                          className="flex-1 min-w-[200px] px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                        >
                          <option value="">
                            Select a test series to link to {config.stage.name}…
                          </option>
                          {unlinkedSeries.map((series) => {
                            const sid = getEntityId(series);
                            return (
                              <option key={sid} value={sid}>
                                {series.title || series.name}
                              </option>
                            );
                          })}
                        </select>
                        <button
                          type="button"
                          disabled={!linkSeriesId || linkingSeries}
                          onClick={handleLinkSeriesToStage}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          Link series
                        </button>
                      </div>
                    )
                  )}
                </div>

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                      Categories
                    </h3>
                    <Link
                      to="/admin/categories"
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Manage Category Scopes
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-slate-500 dark:text-gray-400 border-b border-slate-200 dark:border-gray-700">
                          <th className="py-2 pr-4">Category</th>
                          <th className="py-2 pr-4">Parent</th>
                          <th className="py-2 pr-4">Series</th>
                          <th className="py-2">For this stage</th>
                        </tr>
                      </thead>
                      <tbody>
                        {config.categories.map((category) => (
                          <tr
                            key={category.id}
                            className="border-b border-slate-100 dark:border-gray-800"
                          >
                            <td className="py-2 pr-4 font-medium text-slate-800 dark:text-gray-100">
                              {category.name}
                            </td>
                            <td className="py-2 pr-4 text-slate-500 dark:text-gray-400">
                              {category.parent_id ?? "—"}
                            </td>
                            <td className="py-2 pr-4 text-slate-500 dark:text-gray-400">
                              {(category.series_ids || []).join(", ") || "—"}
                            </td>
                            <td className="py-2">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                                  category.available_for_stage
                                    ? STATUS_STYLES.published
                                    : STATUS_STYLES.archived
                                }`}
                              >
                                {category.available_for_stage
                                  ? "Allowed"
                                  : "Scoped out"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {!config.categories.length && (
                      <EmptyState>
                        No categories mapped through this stage's series.
                      </EmptyState>
                    )}
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 dark:border-gray-700 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                      Category templates
                    </h4>
                    <button
                      type="button"
                      onClick={saveTemplateFromStage}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-800 dark:text-indigo-400"
                    >
                      Save stage tree as template
                    </button>
                  </div>
                  {templatesLoading ? (
                    <p role="status" className="text-xs text-slate-500">
                      Loading templates…
                    </p>
                  ) : templatesLoadError ? (
                    <p role="alert" className="text-xs">
                      Could not load templates.{" "}
                      <button
                        type="button"
                        className="text-indigo-600 underline"
                        onClick={loadTemplates}
                      >
                        Retry
                      </button>
                    </p>
                  ) : templates.length ? (
                    <ul className="space-y-1.5">
                      {templates.map((template) => (
                        <li
                          key={template.id}
                          className="flex items-center gap-2 text-sm"
                        >
                          <span className="font-medium text-slate-800 dark:text-gray-100">
                            {template.name}
                          </span>
                          <button
                            type="button"
                            onClick={() => applyTemplate(template)}
                            className="ml-auto text-xs font-medium text-indigo-600 hover:text-indigo-800 dark:text-indigo-400"
                          >
                            Apply to this stage
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500 dark:text-gray-400">
                      No templates yet.
                    </p>
                  )}
                </div>
              </div>
            )}

            {tab === "sections" && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                    Stage & Series Sections ({config.sections.length})
                  </h3>
                  <div className="flex items-center gap-2">
                    <Link
                      to={`/admin/sections?tab=linking&stage=${encodeURIComponent(stageId)}`}
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Open Section Manager
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                    {!showSectionForm && (
                      <button
                        type="button"
                        onClick={openCreateSection}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add section
                      </button>
                    )}
                  </div>
                </div>

                {showSectionForm && (
                  <form
                    onSubmit={saveSection}
                    className="rounded-lg border border-indigo-200 dark:border-indigo-900/60 bg-slate-50/60 dark:bg-gray-900/40 p-3 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-gray-200">
                        {editingSectionId ? "Edit section" : "Create section"}
                      </h4>
                      <button
                        type="button"
                        onClick={() => {
                          setShowSectionForm(false);
                          setEditingSectionId(null);
                        }}
                        aria-label="Close section form"
                        className="p-1 text-slate-400 hover:text-slate-600 dark:hover:text-gray-200"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Section Name
                        <input
                          type="text"
                          value={sectionForm.name}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              name: e.target.value,
                            }))
                          }
                          placeholder="e.g. Quantitative Aptitude"
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                          required
                        />
                      </label>

                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Level
                        <select
                          value={sectionForm.component_level}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              component_level: e.target.value,
                            }))
                          }
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                        >
                          {SECTION_LEVELS.map((level) => (
                            <option key={level} value={level}>
                              {level}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Test Series
                        <select
                          value={sectionForm.test_series_id}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              test_series_id: e.target.value,
                            }))
                          }
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                        >
                          <option value="">Stage-wide (all series)</option>
                          {config.series.map((series) => (
                            <option key={series.id} value={series.id}>
                              {series.title}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Parent Section
                        <select
                          value={sectionForm.parent_id}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              parent_id: e.target.value,
                            }))
                          }
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                        >
                          <option value="">None (top level)</option>
                          {config.sections
                            .filter(
                              (s) => !idsEqual(s.id, editingSectionId ?? -1),
                            )
                            .map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.path || s.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-4 items-end">
                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Time Limit (min)
                        <input
                          type="number"
                          min="0"
                          value={sectionForm.time_limit_minutes}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              time_limit_minutes: e.target.value,
                            }))
                          }
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                        />
                      </label>
                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Marks / Q
                        <input
                          type="number"
                          min="0"
                          step="0.25"
                          value={sectionForm.marks_per_question}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              marks_per_question: e.target.value,
                            }))
                          }
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                        />
                      </label>
                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Negative Marks
                        <input
                          type="number"
                          min="0"
                          step="0.25"
                          value={sectionForm.negative_marks}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              negative_marks: e.target.value,
                            }))
                          }
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                        />
                      </label>
                      <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                        Order
                        <input
                          type="number"
                          value={sectionForm.display_order}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              display_order: e.target.value,
                            }))
                          }
                          className="mt-1 block w-full px-2.5 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-gray-300">
                        <input
                          type="checkbox"
                          checked={sectionForm.is_active}
                          onChange={(e) =>
                            setSectionForm((prev) => ({
                              ...prev,
                              is_active: e.target.checked,
                            }))
                          }
                          className="rounded text-indigo-600"
                        />
                        Active section
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShowSectionForm(false);
                            setEditingSectionId(null);
                          }}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-gray-600 text-slate-600 dark:text-gray-300"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={savingSection}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          {savingSection
                            ? "Saving…"
                            : editingSectionId
                              ? "Update section"
                              : "Create section"}
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                <div className="space-y-2">
                  {config.sections.map((section) => {
                    const linkedSeries =
                      section.test_series_id != null
                        ? seriesById.get(String(section.test_series_id))
                        : null;
                    return (
                      <div
                        key={section.id}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-gray-700 px-3 py-2 text-sm"
                      >
                        <span className="font-semibold text-slate-800 dark:text-gray-100">
                          {section.path || section.name}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-gray-700 text-[11px] uppercase tracking-wide text-slate-600 dark:text-gray-300">
                          {section.component_level || "section"}
                        </span>
                        {linkedSeries && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-900/30 text-[11px] font-medium text-indigo-700 dark:text-indigo-300">
                            {linkedSeries.title || linkedSeries.name}
                          </span>
                        )}
                        <span className="ml-auto text-xs text-slate-500 dark:text-gray-400 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          {section.time_limit
                            ? `${Math.round(section.time_limit / 60)} min`
                            : section.duration
                              ? `${section.duration} min`
                              : "no timer"}
                        </span>
                        <button
                          type="button"
                          onClick={() => openEditSection(section)}
                          aria-label={`Edit section ${section.name}`}
                          className="p-1.5 rounded text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteSection(section)}
                          aria-label={`Delete section ${section.name}`}
                          className="p-1.5 rounded text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                  {!config.sections.length && (
                    <EmptyState>
                      No sections configured for this stage.
                    </EmptyState>
                  )}
                </div>
              </div>
            )}

            {tab === "syllabus" && (
              <div className="space-y-4">
                {config.syllabus.map((item) => (
                  <div
                    key={item.examId}
                    className="rounded-lg border border-slate-200 dark:border-gray-700 p-3"
                  >
                    <p className="font-semibold text-slate-800 dark:text-gray-100 mb-1">
                      {item.title}
                    </p>
                    <p className="text-sm text-slate-600 dark:text-gray-300 whitespace-pre-wrap">
                      {item.syllabus}
                    </p>
                  </div>
                ))}
                {(config.syllabi || []).map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-lg border border-slate-200 dark:border-gray-700 p-3"
                  >
                    <p className="font-semibold text-slate-800 dark:text-gray-100 mb-1">
                      {entry.subject}
                      {entry.year ? ` (${entry.year})` : ""} · v
                      {entry.version_number}
                    </p>
                    {Array.isArray(entry.topics) && entry.topics.length > 0 && (
                      <p className="text-xs text-slate-500 dark:text-gray-400 mb-1">
                        {entry.topics.join(", ")}
                      </p>
                    )}
                    {entry.syllabus_text && (
                      <p className="text-sm text-slate-600 dark:text-gray-300 whitespace-pre-wrap">
                        {entry.syllabus_text}
                      </p>
                    )}
                  </div>
                ))}

                <div className="rounded-lg border border-slate-200 dark:border-gray-700 p-3 space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                    Add stage syllabus entry
                  </h4>
                  <div className="flex flex-wrap gap-2 items-end">
                    <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                      Subject
                      <input
                        value={syllabusForm.subject}
                        onChange={(e) =>
                          setSyllabusForm((prev) => ({
                            ...prev,
                            subject: e.target.value,
                          }))
                        }
                        className="mt-1 block w-44 px-2 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                      />
                    </label>
                    <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                      Year
                      <input
                        type="number"
                        value={syllabusForm.year}
                        onChange={(e) =>
                          setSyllabusForm((prev) => ({
                            ...prev,
                            year: e.target.value,
                          }))
                        }
                        className="mt-1 block w-24 px-2 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                      />
                    </label>
                    <label className="text-xs font-medium text-slate-600 dark:text-gray-300 flex-1 min-w-[200px]">
                      Topics (comma separated)
                      <input
                        value={syllabusForm.topics}
                        onChange={(e) =>
                          setSyllabusForm((prev) => ({
                            ...prev,
                            topics: e.target.value,
                          }))
                        }
                        className="mt-1 block w-full px-2 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                      />
                    </label>
                  </div>
                  <textarea
                    value={syllabusForm.syllabusText}
                    onChange={(e) =>
                      setSyllabusForm((prev) => ({
                        ...prev,
                        syllabusText: e.target.value,
                      }))
                    }
                    rows={3}
                    placeholder="Syllabus text for this subject..."
                    className="w-full px-2 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={saveSyllabusEntry}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save entry
                  </button>
                </div>

                {config.exams
                  .filter((exam) => Object.keys(exam.exam_pattern || {}).length)
                  .map((exam) => (
                    <div
                      key={`pattern-${exam.id}`}
                      className="rounded-lg border border-slate-200 dark:border-gray-700 p-3"
                    >
                      <p className="font-semibold text-slate-800 dark:text-gray-100 mb-1 flex items-center gap-1.5">
                        <FileText className="w-4 h-4" />
                        {exam.title} pattern
                      </p>
                      <pre className="text-xs overflow-x-auto text-slate-600 dark:text-gray-300">
                        {JSON.stringify(exam.exam_pattern, null, 2)}
                      </pre>
                    </div>
                  ))}
                {!config.syllabus.length && !(config.syllabi || []).length && (
                  <EmptyState>
                    No syllabus text stored on the linked exams.
                  </EmptyState>
                )}
              </div>
            )}

            {tab === "versions" && (
              <div className="space-y-4">
                <div className="rounded-lg border border-slate-200 dark:border-gray-700 p-3 space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                    Create version
                  </h3>
                  <div className="flex flex-wrap gap-2 items-end">
                    <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                      Exam year
                      <input
                        type="number"
                        value={versionForm.examYear}
                        onChange={(event) =>
                          setVersionForm((prev) => ({
                            ...prev,
                            examYear: event.target.value,
                          }))
                        }
                        className="mt-1 block w-28 px-2 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                      />
                    </label>
                    <label className="text-xs font-medium text-slate-600 dark:text-gray-300">
                      Status
                      <select
                        value={versionForm.status}
                        onChange={(event) =>
                          setVersionForm((prev) => ({
                            ...prev,
                            status: event.target.value,
                          }))
                        }
                        className="mt-1 block px-2 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                      >
                        <option value="published">Published</option>
                        <option value="draft">Draft</option>
                        <option value="archived">Archived</option>
                      </select>
                    </label>
                    <label className="text-xs font-medium text-slate-600 dark:text-gray-300 flex-1 min-w-[200px]">
                      Note
                      <input
                        type="text"
                        value={versionForm.note}
                        onChange={(event) =>
                          setVersionForm((prev) => ({
                            ...prev,
                            note: event.target.value,
                          }))
                        }
                        placeholder="e.g. 2026 pattern revision"
                        className="mt-1 block w-full px-2 py-1.5 text-sm rounded-lg border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-900 text-slate-900 dark:text-white"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={createVersion}
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <Save className="w-4 h-4" />
                      {saving ? "Saving…" : "Snapshot"}
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {config.versions.map((version) => (
                    <div
                      key={version.id}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-gray-700 px-3 py-2 text-sm"
                    >
                      <span className="font-semibold text-slate-800 dark:text-gray-100">
                        v{version.version_number}
                      </span>
                      <span className="text-slate-500 dark:text-gray-400">
                        {version.exam_year ?? "No year"}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${STATUS_STYLES[version.status] || STATUS_STYLES.draft}`}
                      >
                        {version.status}
                      </span>
                      {version.note && (
                        <span className="text-slate-500 dark:text-gray-400 truncate max-w-[320px]">
                          {version.note}
                        </span>
                      )}
                      <button
                        type="button"
                        className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                        onClick={() => setOpenVersion({ ...version, stageId })}
                      >
                        View snapshot
                      </button>
                      <span className="ml-auto text-xs text-slate-400 dark:text-gray-500">
                        {new Date(version.created_at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                  {!config.versions.length && (
                    <EmptyState>
                      No versions saved for this stage yet.
                    </EmptyState>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
      {activeVersion && (
        <RecordHistoryDrawer
          title={`Stage Version ${activeVersion.version_number}`}
          description={activeVersion.note}
          onClose={() => setOpenVersion(null)}
        >
          {versionResult?.request !== activeVersion ? (
            <p role="status">Loading snapshot…</p>
          ) : versionResult.error || !versionResult.data?.config ? (
            <EmptyState>Snapshot unavailable.</EmptyState>
          ) : (
            <pre className="whitespace-pre-wrap break-words rounded-lg bg-gray-50 p-3 text-xs dark:bg-gray-800">
              {JSON.stringify(versionResult.data.config, null, 2)}
            </pre>
          )}
        </RecordHistoryDrawer>
      )}
    </div>
  );
}
