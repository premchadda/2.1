import { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { confirmOnce } from "../../../../shared/components/common/ConfirmModal";
import { apiClient } from "../../../../shared/lib/dataService.js";

const basePath = "/admin/exam-seasons";
const inputStyle =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-900 dark:text-white";
const buttonStyle =
  "rounded-lg border border-indigo-300 px-3 py-2 min-h-[40px] text-sm font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-50 dark:border-indigo-700 dark:text-indigo-300 dark:hover:bg-indigo-950/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500";
const dangerButtonStyle =
  "rounded-lg border border-red-300 px-3 py-2 min-h-[40px] text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-950/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500";

const SEASON_STATUSES = [
  { value: "upcoming", label: "Upcoming" },
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "result_out", label: "Result Out" },
  { value: "cancelled", label: "Cancelled" },
  { value: "archived", label: "Archived" },
];

const isDraft = (season) =>
  season.status === "draft" || season.metadata?.rollover?.state === "draft";
const errorMessage = (error, fallback) =>
  error.response?.data?.message || fallback;

const toDateInput = (value) => {
  if (!value) return "";
  const str = String(value);
  const match = str.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : "";
};

const toSlug = (text) =>
  String(text || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

const emptySeasonForm = () => ({
  examId: "",
  title: "",
  seasonSlug: "",
  year: String(new Date().getFullYear() + 1),
  status: "upcoming",
  vacancyTotal: "0",
  notificationDate: "",
  applicationStartDate: "",
  applicationEndDate: "",
  admitCardDate: "",
  examDate: "",
  resultDate: "",
  notificationUrl: "",
  applicationUrl: "",
  description: "",
  isActive: true,
});

function messages(items) {
  return items.map(({ code, message }, index) => (
    <li key={code + "-" + index}>{message}</li>
  ));
}

export default function SeasonRolloverPanel({ exams: propExams = [] }) {
  const [seasons, setSeasons] = useState([]);
  const [exams, setExams] = useState(propExams);
  const [sourceId, setSourceId] = useState("");
  const [year, setYear] = useState("");
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState("load");
  const [error, setError] = useState("");
  const [publishConflicts, setPublishConflicts] = useState([]);
  const [configuration, setConfiguration] = useState(null);
  const [seasonForm, setSeasonForm] = useState(null);
  const [materializationReport, setMaterializationReport] = useState(null);
  const sources = seasons.filter((season) => !isDraft(season));
  const drafts = seasons.filter(isDraft);
  const source = sources.find((season) => String(season.id) === sourceId);

  useEffect(() => {
    if (Array.isArray(propExams) && propExams.length > 0) {
      setExams(propExams);
    }
  }, [propExams]);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get(basePath, {
        params: { includeInactive: true },
        signal: controller.signal,
      })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(data?.data)) throw new Error("Invalid season list");
        setSeasons(data.data);
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(errorMessage(failure, "Could not load exam seasons."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy("");
      });
    return () => controller.abort();
  }, []);

  const ensureExamOptions = async () => {
    if (exams.length > 0) return;
    try {
      const { data } = await apiClient.get("/admin/exam-info");
      if (Array.isArray(data?.data)) {
        setExams(data.data);
      }
    } catch {
      /* optional fallback; manual Exam ID input remains available */
    }
  };

  const start = (operation) => {
    setBusy(operation);
    setError("");
    setPublishConflicts([]);
  };

  const updateSeason = (season) => {
    setSeasons((previous) => [
      ...previous.filter((item) => String(item.id) !== String(season.id)),
      season,
    ]);
  };

  const openCreateSeason = async () => {
    setError("");
    setConfiguration(null);
    await ensureExamOptions();
    setSeasonForm({
      mode: "create",
      id: null,
      isRolloverDraft: false,
      data: emptySeasonForm(),
    });
  };

  const openEditSeason = async (season) => {
    setError("");
    setConfiguration(null);
    await ensureExamOptions();
    setSeasonForm({
      mode: "edit",
      id: season.id,
      isRolloverDraft: isDraft(season),
      data: {
        examId: String(season.examId ?? season.exam_id ?? ""),
        title: season.title || "",
        seasonSlug: season.seasonSlug || season.season_slug || "",
        year: String(season.year ?? new Date().getFullYear()),
        status: season.status || "upcoming",
        vacancyTotal: String(season.vacancyTotal ?? season.vacancy_total ?? 0),
        notificationDate: toDateInput(
          season.notificationDate ?? season.notification_date,
        ),
        applicationStartDate: toDateInput(
          season.applicationStartDate ?? season.application_start_date,
        ),
        applicationEndDate: toDateInput(
          season.applicationEndDate ?? season.application_end_date,
        ),
        admitCardDate: toDateInput(
          season.admitCardDate ?? season.admit_card_date,
        ),
        examDate: toDateInput(season.examDate ?? season.exam_date),
        resultDate: toDateInput(season.resultDate ?? season.result_date),
        notificationUrl:
          season.notificationUrl ?? season.notification_url ?? "",
        applicationUrl: season.applicationUrl ?? season.application_url ?? "",
        description: season.description || "",
        isActive:
          season.isActive !== undefined
            ? season.isActive
            : season.is_active !== false,
      },
    });
  };

  const saveSeasonForm = async (event) => {
    event.preventDefault();
    if (!seasonForm || busy) return;
    const d = seasonForm.data;
    if (!d.title.trim()) {
      setError("Season title is required.");
      return;
    }
    const slug = (d.seasonSlug || toSlug(d.title)).trim();
    if (!seasonForm.isRolloverDraft && (!d.examId || !slug || !d.year)) {
      setError("Exam, season slug, and 4-digit year are required.");
      return;
    }
    start("season-save");
    try {
      const payload = seasonForm.isRolloverDraft
        ? {
            title: d.title.trim(),
            description: d.description.trim() || null,
            notificationDate: d.notificationDate || null,
            applicationStartDate: d.applicationStartDate || null,
            applicationEndDate: d.applicationEndDate || null,
            admitCardDate: d.admitCardDate || null,
            examDate: d.examDate || null,
            resultDate: d.resultDate || null,
            notificationUrl: d.notificationUrl.trim() || null,
            applicationUrl: d.applicationUrl.trim() || null,
            vacancyTotal: Math.max(0, parseInt(d.vacancyTotal, 10) || 0),
          }
        : {
            examId: Number(d.examId),
            title: d.title.trim(),
            seasonSlug: slug,
            year: Number(d.year),
            status: d.status || "upcoming",
            vacancyTotal: Math.max(0, parseInt(d.vacancyTotal, 10) || 0),
            notificationDate: d.notificationDate || null,
            applicationStartDate: d.applicationStartDate || null,
            applicationEndDate: d.applicationEndDate || null,
            admitCardDate: d.admitCardDate || null,
            examDate: d.examDate || null,
            resultDate: d.resultDate || null,
            notificationUrl: d.notificationUrl.trim() || null,
            applicationUrl: d.applicationUrl.trim() || null,
            description: d.description.trim() || null,
            isActive: Boolean(d.isActive),
          };
      const matchedExam = exams.find(
        (ex) => String(ex.id ?? ex._id) === String(d.examId),
      );
      if (seasonForm.mode === "create") {
        const { data } = await apiClient.post(basePath, payload);
        updateSeason({
          ...data.data,
          examTitle: matchedExam?.title || data.data?.examTitle,
        });
        toast.success("Exam season created.");
      } else {
        const { data } = await apiClient.put(
          `${basePath}/${encodeURIComponent(seasonForm.id)}`,
          payload,
        );
        updateSeason({
          ...data.data,
          examTitle: matchedExam?.title || data.data?.examTitle,
        });
        toast.success("Exam season updated.");
      }
      setSeasonForm(null);
    } catch (failure) {
      setError(errorMessage(failure, "Could not save the exam season."));
    } finally {
      setBusy("");
    }
  };

  const deleteSeason = async (season) => {
    if (busy) return;
    start("delete");
    try {
      const confirmed = await confirmOnce({
        title: "Delete exam season",
        message: `Move "${season.title}" to trash?`,
        confirmText: "Delete season",
        confirmStyle: "danger",
      });
      if (!confirmed) return;
      await apiClient.delete(`${basePath}/${encodeURIComponent(season.id)}`);
      setSeasons((previous) =>
        previous.filter((item) => String(item.id) !== String(season.id)),
      );
      if (sourceId === String(season.id)) {
        setSourceId("");
        setPreview(null);
      }
      toast.success("Exam season deleted.");
    } catch (failure) {
      setError(errorMessage(failure, "Could not delete the exam season."));
    } finally {
      setBusy("");
    }
  };

  const materializeSeason = async (season) => {
    if (busy) return;
    start("materialize");
    setMaterializationReport(null);
    try {
      const confirmed = await confirmOnce({
        title: "Materialize rollover season",
        message: `Create target-year test series, stage scopes, and draft test shells for "${season.title}" without modifying prior-year data?`,
        confirmText: "Materialize rollover",
      });
      if (!confirmed) return;
      const { data } = await apiClient.post(
        `${basePath}/${encodeURIComponent(season.id)}/materialize`,
      );
      if (data?.data) {
        updateSeason({ ...season, ...data.data });
      }
      const m = data?.materialized || {};
      setMaterializationReport({
        seasonTitle: season.title,
        seriesCount: m.seriesCount ?? 0,
        testCount: m.testCount ?? 0,
        scopeCount: m.scopeCount ?? 0,
      });
      toast.success(
        `Materialized ${m.seriesCount ?? 0} series, ${m.testCount ?? 0} draft tests, and ${m.scopeCount ?? 0} scopes.`,
      );
    } catch (failure) {
      setError(errorMessage(failure, "Could not materialize the season."));
    } finally {
      setBusy("");
    }
  };

  const editConfiguration = (season) => {
    setError("");
    setSeasonForm(null);
    setConfiguration({
      season,
      value: JSON.stringify(
        season.metadata?.configuration?.series ?? [],
        null,
        2,
      ),
    });
  };

  const saveConfiguration = async (event) => {
    event.preventDefault();
    if (!configuration || busy) return;
    let series;
    try {
      series = JSON.parse(configuration.value);
      if (!Array.isArray(series)) throw new TypeError("Expected an array");
    } catch {
      setError("Enter a valid JSON array of season series templates.");
      return;
    }
    start("configuration");
    try {
      const { data } = await apiClient.put(
        `${basePath}/${encodeURIComponent(configuration.season.id)}/configuration`,
        { series },
      );
      updateSeason({ ...configuration.season, ...data.data });
      setConfiguration(null);
      setPreview(null);
      toast.success("Season configuration saved.");
    } catch (failure) {
      setError(errorMessage(failure, "Could not save season configuration."));
    } finally {
      setBusy("");
    }
  };

  const previewDraft = async (event) => {
    event.preventDefault();
    if (!sourceId || busy) return;
    start("preview");
    setPreview(null);
    try {
      const { data } = await apiClient.get(
        basePath + "/" + encodeURIComponent(sourceId) + "/rollover",
        {
          params: { year: Number(year) },
        },
      );
      setPreview(data.data);
    } catch (failure) {
      setError(errorMessage(failure, "Could not preview the rollover."));
    } finally {
      setBusy("");
    }
  };

  const saveDraft = async () => {
    if (!preview?.canSave || busy) return;
    start("save");
    try {
      const { data } = await apiClient.post(
        basePath + "/" + encodeURIComponent(sourceId) + "/rollover",
        {
          year: preview.targetYear,
        },
      );
      updateSeason({ ...data.data, examTitle: source?.examTitle });
      setPreview(null);
      toast.success("Rollover draft saved.");
    } catch (failure) {
      const revisedPreview = failure.response?.data?.data;
      if (revisedPreview?.conflicts) setPreview(revisedPreview);
      setError(errorMessage(failure, "Could not save the rollover draft."));
    } finally {
      setBusy("");
    }
  };

  const publishDraft = async (season) => {
    if (busy) return;
    start("publish");
    try {
      const confirmed = await confirmOnce({
        title: "Publish exam season",
        message: "Publish " + season.title + " as an upcoming exam season?",
        confirmText: "Publish season",
      });
      if (!confirmed) return;
      const { data } = await apiClient.post(
        basePath + "/" + encodeURIComponent(season.id) + "/publish",
      );
      updateSeason({ ...season, ...data.data });
      if (data?.materialized) {
        setMaterializationReport({
          seasonTitle: season.title,
          seriesCount: data.materialized.seriesCount ?? 0,
          testCount: data.materialized.testCount ?? 0,
          scopeCount: data.materialized.scopeCount ?? 0,
        });
      }
      toast.success("Upcoming exam season published.");
    } catch (failure) {
      setError(errorMessage(failure, "Could not publish the season."));
      setPublishConflicts(failure.response?.data?.data?.conflicts ?? []);
    } finally {
      setBusy("");
    }
  };

  return (
    <section
      className="mb-5 space-y-4 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800"
      aria-label="Exam season rollover"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-gray-900 dark:text-white">
            Exam Seasons &amp; Year Rollover
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Create/manage year sessions and safely roll 2026 templates into 2027
            drafts &amp; materialized series
          </p>
        </div>
        <button
          type="button"
          className={buttonStyle}
          disabled={Boolean(busy)}
          onClick={openCreateSeason}
        >
          New season
        </button>
      </div>

      {busy === "load" && (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading exam seasons"
          className="space-y-2.5"
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-10 rounded-lg"
            />
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-10 rounded-lg"
            />
            <div
              aria-hidden="true"
              className="skeleton-enhanced h-10 w-32 rounded-lg"
            />
          </div>
          <div
            aria-hidden="true"
            className="skeleton-enhanced h-16 rounded-lg"
          />
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-300">
          {error}
        </p>
      )}
      {materializationReport && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300"
        >
          Materialized <strong>{materializationReport.seasonTitle}</strong>:{" "}
          <span className="font-mono tabular-nums">
            {materializationReport.seriesCount}
          </span>{" "}
          series,{" "}
          <span className="font-mono tabular-nums">
            {materializationReport.testCount}
          </span>{" "}
          draft tests,{" "}
          <span className="font-mono tabular-nums">
            {materializationReport.scopeCount}
          </span>{" "}
          category-stage scopes created cleanly.
        </div>
      )}
      {publishConflicts.length > 0 && (
        <ul className="ml-5 list-disc text-sm">{messages(publishConflicts)}</ul>
      )}
      <form
        onSubmit={previewDraft}
        className="grid items-end gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]"
      >
        <label className="space-y-1 text-sm font-medium text-gray-700 dark:text-gray-200">
          <span>Source season</span>
          <select
            className={inputStyle}
            value={sourceId}
            required
            disabled={Boolean(busy)}
            onChange={(event) => {
              const selected = sources.find(
                (season) => String(season.id) === event.target.value,
              );
              setSourceId(event.target.value);
              setYear(selected?.year ? String(Number(selected.year) + 1) : "");
              setPreview(null);
              setError("");
            }}
          >
            <option value="">Select a season</option>
            {sources.map((season) => (
              <option key={season.id} value={season.id}>
                {season.title} ({season.year})
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm font-medium text-gray-700 dark:text-gray-200">
          <span>Target year</span>
          <input
            className={`${inputStyle} font-mono tabular-nums`}
            type="number"
            step="1"
            required
            value={year}
            disabled={Boolean(busy)}
            onChange={(event) => {
              setYear(event.target.value);
              setPreview(null);
              setError("");
            }}
          />
        </label>
        <button
          className={buttonStyle}
          type="submit"
          disabled={!sourceId || !year || Boolean(busy)}
        >
          {busy === "preview" ? "Checking…" : "Preview rollover"}
        </button>
      </form>
      {source && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={buttonStyle}
            disabled={Boolean(busy)}
            onClick={() => editConfiguration(source)}
          >
            Edit source templates
          </button>
          <button
            type="button"
            className={buttonStyle}
            disabled={Boolean(busy)}
            onClick={() => openEditSeason(source)}
          >
            Edit source season
          </button>
          {(source.metadata?.configuration?.series?.length > 0 ||
            source.metadata?.rollover) && (
            <button
              type="button"
              className={buttonStyle}
              disabled={Boolean(busy)}
              onClick={() => materializeSeason(source)}
            >
              {busy === "materialize"
                ? "Materializing…"
                : "Materialize rollover"}
            </button>
          )}
        </div>
      )}

      {seasonForm && (
        <form
          onSubmit={saveSeasonForm}
          className="space-y-3 rounded-lg border border-indigo-200 bg-indigo-50/30 p-3 dark:border-indigo-800 dark:bg-indigo-950/20"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              {seasonForm.mode === "create"
                ? "Create Exam Season"
                : `Edit Season: ${seasonForm.data.title}`}
            </h3>
            <button
              type="button"
              className="text-xs font-semibold text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
              onClick={() => setSeasonForm(null)}
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {!seasonForm.isRolloverDraft && (
              <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
                <span>Exam *</span>
                {exams.length > 0 ? (
                  <select
                    className={inputStyle}
                    required
                    value={seasonForm.data.examId}
                    onChange={(e) =>
                      setSeasonForm((prev) => ({
                        ...prev,
                        data: { ...prev.data, examId: e.target.value },
                      }))
                    }
                  >
                    <option value="">Select exam</option>
                    {exams.map((ex) => (
                      <option key={ex.id ?? ex._id} value={ex.id ?? ex._id}>
                        {ex.title} ({ex.year || "—"})
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className={inputStyle}
                    type="number"
                    min="1"
                    required
                    placeholder="Numeric Exam ID"
                    value={seasonForm.data.examId}
                    onChange={(e) =>
                      setSeasonForm((prev) => ({
                        ...prev,
                        data: { ...prev.data, examId: e.target.value },
                      }))
                    }
                  />
                )}
              </label>
            )}
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Season Title *</span>
              <input
                className={inputStyle}
                type="text"
                required
                placeholder="e.g., SSC CGL 2027"
                value={seasonForm.data.title}
                onChange={(e) => {
                  const title = e.target.value;
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: {
                      ...prev.data,
                      title,
                      seasonSlug:
                        prev.mode === "create"
                          ? toSlug(title)
                          : prev.data.seasonSlug,
                    },
                  }));
                }}
              />
            </label>
            {!seasonForm.isRolloverDraft && (
              <>
                <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
                  <span>Season Slug *</span>
                  <input
                    className={`${inputStyle} font-mono`}
                    type="text"
                    required
                    placeholder="e.g., ssc-cgl-2027"
                    value={seasonForm.data.seasonSlug}
                    onChange={(e) =>
                      setSeasonForm((prev) => ({
                        ...prev,
                        data: { ...prev.data, seasonSlug: e.target.value },
                      }))
                    }
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
                  <span>Year *</span>
                  <input
                    className={`${inputStyle} font-mono tabular-nums`}
                    type="number"
                    min="1900"
                    max="9999"
                    required
                    value={seasonForm.data.year}
                    onChange={(e) =>
                      setSeasonForm((prev) => ({
                        ...prev,
                        data: { ...prev.data, year: e.target.value },
                      }))
                    }
                  />
                </label>
                <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
                  <span>Status</span>
                  <select
                    className={inputStyle}
                    value={seasonForm.data.status}
                    onChange={(e) =>
                      setSeasonForm((prev) => ({
                        ...prev,
                        data: { ...prev.data, status: e.target.value },
                      }))
                    }
                  >
                    {SEASON_STATUSES.map((st) => (
                      <option key={st.value} value={st.value}>
                        {st.label}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Vacancies</span>
              <input
                className={`${inputStyle} font-mono tabular-nums`}
                type="number"
                min="0"
                value={seasonForm.data.vacancyTotal}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, vacancyTotal: e.target.value },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Notification Date</span>
              <input
                className={inputStyle}
                type="date"
                value={seasonForm.data.notificationDate}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, notificationDate: e.target.value },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Application Start</span>
              <input
                className={inputStyle}
                type="date"
                value={seasonForm.data.applicationStartDate}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: {
                      ...prev.data,
                      applicationStartDate: e.target.value,
                    },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Application End</span>
              <input
                className={inputStyle}
                type="date"
                value={seasonForm.data.applicationEndDate}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, applicationEndDate: e.target.value },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Admit Card Date</span>
              <input
                className={inputStyle}
                type="date"
                value={seasonForm.data.admitCardDate}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, admitCardDate: e.target.value },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Exam Date</span>
              <input
                className={inputStyle}
                type="date"
                value={seasonForm.data.examDate}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, examDate: e.target.value },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Result Date</span>
              <input
                className={inputStyle}
                type="date"
                value={seasonForm.data.resultDate}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, resultDate: e.target.value },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Notification URL</span>
              <input
                className={inputStyle}
                type="url"
                placeholder="https://..."
                value={seasonForm.data.notificationUrl}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, notificationUrl: e.target.value },
                  }))
                }
              />
            </label>
            <label className="space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
              <span>Application URL</span>
              <input
                className={inputStyle}
                type="url"
                placeholder="https://..."
                value={seasonForm.data.applicationUrl}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, applicationUrl: e.target.value },
                  }))
                }
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300">
            <span>Description</span>
            <textarea
              className={inputStyle}
              rows={2}
              value={seasonForm.data.description}
              onChange={(e) =>
                setSeasonForm((prev) => ({
                  ...prev,
                  data: { ...prev.data, description: e.target.value },
                }))
              }
            />
          </label>
          {!seasonForm.isRolloverDraft && (
            <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={seasonForm.data.isActive}
                onChange={(e) =>
                  setSeasonForm((prev) => ({
                    ...prev,
                    data: { ...prev.data, isActive: e.target.checked },
                  }))
                }
              />
              <span>Active season</span>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={buttonStyle}
              disabled={Boolean(busy)}
            >
              {busy === "season-save"
                ? "Saving…"
                : seasonForm.mode === "create"
                  ? "Create season"
                  : "Save season"}
            </button>
            <button
              type="button"
              className={buttonStyle}
              disabled={Boolean(busy)}
              onClick={() => setSeasonForm(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {configuration && (
        <form
          onSubmit={saveConfiguration}
          className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700"
        >
          <label
            className="block text-sm font-medium"
            htmlFor="rollover-configuration"
          >
            Series templates for {configuration.season.title}
          </label>
          <p
            className="text-sm text-gray-600 dark:text-gray-300"
            id="rollover-configuration-help"
          >
            Use a JSON array. Each series has a slug, title, and stages. A stage
            can define categories, sectionTemplates and patternTemplates. Use
            seconds for template durations.
          </p>
          <textarea
            id="rollover-configuration"
            aria-describedby="rollover-configuration-help"
            className={`${inputStyle} font-mono`}
            value={configuration.value}
            rows={8}
            spellCheck={false}
            disabled={Boolean(busy)}
            onChange={(event) =>
              setConfiguration({ ...configuration, value: event.target.value })
            }
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={buttonStyle}
              disabled={Boolean(busy)}
            >
              Save templates
            </button>
            <button
              type="button"
              className={buttonStyle}
              disabled={Boolean(busy)}
              onClick={() => setConfiguration(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {busy !== "load" && !sources.length && (
        <p className="text-sm">No published source seasons are available.</p>
      )}
      {preview && (
        <div className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
          <h3 className="font-semibold">
            {preview.draft?.title ?? "Rollover preview"}
          </h3>
          {preview.draft && (
            <>
              <p className="text-sm">
                {preview.draft.seasonSlug} · {preview.targetYear}
              </p>
              <ul className="ml-5 list-disc text-sm">
                {preview.draft.configuration.series.map((series) => (
                  <li key={series.slug}>
                    {series.title} ({series.stages.length}{" "}
                    {series.stages.length === 1 ? "stage" : "stages"})
                  </li>
                ))}
              </ul>
            </>
          )}
          {preview.existingSeason && (
            <p className="text-sm">
              This rollover already exists as {preview.existingSeason.status}.
            </p>
          )}
          {preview.warnings.length > 0 && (
            <ul
              aria-label="Rollover warnings"
              className="ml-5 list-disc text-sm"
            >
              {messages(preview.warnings)}
            </ul>
          )}
          {preview.conflicts.length > 0 && (
            <ul
              aria-label="Rollover conflicts"
              className="ml-5 list-disc text-sm text-red-600 dark:text-red-300"
            >
              {messages(preview.conflicts)}
            </ul>
          )}
          <button
            className={buttonStyle}
            type="button"
            disabled={!preview.canSave || Boolean(busy)}
            onClick={saveDraft}
          >
            {busy === "save" ? "Saving…" : "Save draft"}
          </button>
        </div>
      )}
      {drafts.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-semibold">Saved rollover drafts</h3>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {drafts.map((draft) => (
              <li
                key={draft.id}
                className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
              >
                <span>
                  {draft.title} ({draft.year})
                </span>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    className={buttonStyle}
                    disabled={Boolean(busy)}
                    onClick={() => openEditSeason(draft)}
                  >
                    Edit dates
                  </button>
                  <button
                    type="button"
                    className={buttonStyle}
                    disabled={Boolean(busy)}
                    onClick={() => editConfiguration(draft)}
                  >
                    Edit draft templates
                  </button>
                  <button
                    className={buttonStyle}
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => publishDraft(draft)}
                  >
                    Publish season
                  </button>
                  <button
                    type="button"
                    className={dangerButtonStyle}
                    disabled={Boolean(busy)}
                    onClick={() => deleteSeason(draft)}
                  >
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {sources.length > 0 && (
        <div>
          <h3 className="mb-1 text-sm font-semibold text-gray-900 dark:text-white">
            All active &amp; published seasons
          </h3>
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {sources.map((season) => {
              const hasMaterialized = Boolean(
                season.metadata?.rollover?.materialized,
              );
              const canMaterialize = Boolean(
                season.metadata?.configuration?.series?.length > 0 ||
                season.metadata?.rollover,
              );
              return (
                <li
                  key={season.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <span className="font-medium text-gray-900 dark:text-white">
                      {season.title} ({season.year})
                    </span>
                    <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                      {season.status}
                    </span>
                    {hasMaterialized && (
                      <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                        Materialized
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      className={buttonStyle}
                      disabled={Boolean(busy)}
                      onClick={() => openEditSeason(season)}
                    >
                      Edit
                    </button>
                    {canMaterialize && (
                      <button
                        type="button"
                        className={buttonStyle}
                        disabled={Boolean(busy)}
                        onClick={() => materializeSeason(season)}
                      >
                        Materialize
                      </button>
                    )}
                    <button
                      type="button"
                      className={dangerButtonStyle}
                      disabled={Boolean(busy)}
                      onClick={() => deleteSeason(season)}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
