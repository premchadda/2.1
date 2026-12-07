import RecordHistoryDrawer from "../../../shared/components/common/RecordHistoryDrawer";
import AuditHistoryButton from "../../../shared/components/common/AuditHistoryButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "react-hot-toast";
import {
  BookOpen,
  Clock,
  FileText,
  GitBranch,
  Layers,
  ListChecks,
  RefreshCw,
  Save,
  Tag,
} from "lucide-react";
import { apiClient, adminAPI } from "../../../shared/lib/dataService";
import { logger } from "@trstprep/shared-config";

const TABS = [
  { id: "overview", label: "Overview", icon: Layers },
  { id: "series", label: "Series & Categories", icon: Tag },
  { id: "sections", label: "Sections", icon: ListChecks },
  { id: "syllabus", label: "Syllabus & Pattern", icon: BookOpen },
  { id: "versions", label: "Versions", icon: GitBranch },
];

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
  const [stages, setStages] = useState([]);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedStageId = searchParams.get("stageId");
  const stageId = requestedStageId ?? String(stages[0]?.id ?? "");
  const [loadedConfig, setLoadedConfig] = useState(null);
  const config = loadedConfig?.stageId === stageId ? loadedConfig.data : null;
  const request = useRef(null);
  const selectedStage = useRef(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState("overview");
  const [saving, setSaving] = useState(false);
  const [versionForm, setVersionForm] = useState({
    examYear: String(new Date().getFullYear()),
    note: "",
    status: "published",
  });
  const [openVersion, setOpenVersion] = useState(null);
  const [versionResult, setVersionResult] = useState(null);
  const activeVersion = openVersion?.stageId === stageId ? openVersion : null;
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
  const [syllabusForm, setSyllabusForm] = useState({
    subject: "",
    year: String(new Date().getFullYear()),
    topics: "",
    syllabusText: "",
  });

  const loadTemplates = useCallback(async () => {
    try {
      const response = await apiClient.get("/admin/test-categories/templates");
      setTemplates(response.data?.data || []);
    } catch {
      setTemplates([]);
    }
  }, []);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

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
            One workspace per exam stage: pattern, series, categories, sections,
            syllabus and version history.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <AuditHistoryButton
            entityType="stages"
            recordId={stageId || null}
            label={config?.stage?.name}
          />
          <select
            aria-label="Select stage"
            value={stageId}
            onChange={(event) => {
              const next = new URLSearchParams(searchParams);
              next.set("stageId", event.target.value);
              setSearchParams(next);
            }}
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
              hint={`${summary.activeTests} active`}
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
              <div className="space-y-3 text-sm">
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
                  <span>
                    <span className="text-slate-500 dark:text-gray-400">
                      Exams:
                    </span>{" "}
                    {config.exams.map((exam) => exam.title).join(", ") ||
                      "None"}
                  </span>
                </div>
                {config.stage.description && (
                  <p className="text-slate-600 dark:text-gray-300">
                    {config.stage.description}
                  </p>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {config.series.map((series) => (
                    <div
                      key={series.id}
                      className="rounded-lg border border-slate-200 dark:border-gray-700 p-3"
                    >
                      <p className="font-semibold text-slate-800 dark:text-gray-100">
                        {series.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-gray-400">
                        {config.tests.bySeries?.[String(series.id)]?.total || 0}{" "}
                        tests ·{" "}
                        {config.tests.bySeries?.[String(series.id)]?.active ||
                          0}{" "}
                        active
                      </p>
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
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-gray-400">
                  Categories
                </h3>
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
                  {templates.length ? (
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
              <div className="space-y-2">
                {config.sections.map((section) => (
                  <div
                    key={section.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 dark:border-gray-700 px-3 py-2 text-sm"
                  >
                    <span className="font-semibold text-slate-800 dark:text-gray-100">
                      {section.path || section.name}
                    </span>
                    <span className="text-[11px] uppercase tracking-wide text-slate-500 dark:text-gray-400">
                      {section.component_level || "section"}
                    </span>
                    <span className="ml-auto text-xs text-slate-500 dark:text-gray-400 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5" />
                      {section.time_limit
                        ? `${Math.round(section.time_limit / 60)} min`
                        : section.duration
                          ? `${section.duration} min`
                          : "no timer"}
                    </span>
                  </div>
                ))}
                {!config.sections.length && (
                  <EmptyState>
                    No sections configured for this stage.
                  </EmptyState>
                )}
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
                {!config.syllabus.length && (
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
            <p role="status">Loading snapshot?</p>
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
