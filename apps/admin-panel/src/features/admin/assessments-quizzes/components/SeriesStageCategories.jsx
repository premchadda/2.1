import { useEffect, useState } from "react";
import { adminAPI } from "../../../../shared/lib/dataService.js";

const path = "/admin/test-categories";
const internalId = (row) => String(row?.numericId ?? row?._id ?? row?.id ?? "");
const initialForm = {
  categoryId: "",
  localLabel: "",
  parentCategoryId: "",
  isVisible: true,
  sortOrder: 0,
};

export default function SeriesStageCategories({ seriesId, stages, onClose }) {
  const [stageId, setStageId] = useState(() => internalId(stages[0]));
  const [catalog, setCatalog] = useState([]);
  const [assignments, setAssignments] = useState([]);
  const [form, setForm] = useState(initialForm);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    if (!stageId) return () => controller.abort();
    const api = adminAPI.apiClient;
    setBusy(true);
    setError("");
    Promise.all([
      api.get(path, { signal: controller.signal }),
      api.get(`${path}/scoped`, {
        params: { seriesId, stageId },
        signal: controller.signal,
      }),
    ])
      .then(([all, scoped]) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(all.data?.data) || !Array.isArray(scoped.data?.data))
          throw new Error("Invalid category list");
        setCatalog(all.data.data);
        setAssignments(scoped.data.data);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setCatalog([]);
        setAssignments([]);
        setError(
          failure.response?.data?.message || "Could not load stage categories.",
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [seriesId, stageId, reload]);

  const choose = (categoryId) => {
    const row = assignments.find((item) => internalId(item) === categoryId);
    setForm({
      categoryId,
      localLabel: row?.local_label ?? "",
      parentCategoryId: String(row?.parent_id ?? ""),
      isVisible: row?.is_visible !== false,
      sortOrder: row?.sort_order ?? 0,
    });
    setStatus("");
    setError("");
  };

  const save = async (event) => {
    event.preventDefault();
    if (!form.categoryId || !stageId || saving || busy) return;
    setSaving(true);
    setError("");
    setStatus("");
    try {
      await adminAPI.apiClient.put(`${path}/${form.categoryId}/scoped`, {
        seriesId: Number(seriesId),
        stageId: Number(stageId),
        localLabel: form.localLabel.trim() || null,
        parentCategoryId: form.parentCategoryId
          ? Number(form.parentCategoryId)
          : null,
        isVisible: form.isVisible,
        sortOrder: Number(form.sortOrder),
      });
      setStatus("Stage category saved. Other stages were not changed.");
      setReload((value) => value + 1);
    } catch (failure) {
      setError(
        failure.response?.data?.message || "Could not save stage category.",
      );
    } finally {
      setSaving(false);
    }
  };

  const options = new Map(
    catalog.map((category) => [internalId(category), category]),
  );
  for (const row of assignments)
    if (!options.has(internalId(row))) options.set(internalId(row), row);

  return (
    <section
      className="mt-3 rounded-xl border p-3"
      aria-label="Stage category configuration"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Stage categories</h3>
        <button type="button" onClick={onClose} disabled={saving}>
          Close
        </button>
      </div>
      <p className="text-xs text-gray-500">
        Set each stage’s category hierarchy independently. Hiding a category
        keeps its assignment.
      </p>
      {!stages.length ? (
        <p className="text-sm">Link a stage to this series first.</p>
      ) : (
        <form className="grid gap-2 text-sm" onSubmit={save}>
          <label>
            Stage
            <select
              value={stageId}
              disabled={saving}
              onChange={(event) => {
                setStageId(event.target.value);
                setForm(initialForm);
                setStatus("");
              }}
            >
              {stages.map((stage) => (
                <option key={internalId(stage)} value={internalId(stage)}>
                  {stage.name || stage.title}
                </option>
              ))}
            </select>
          </label>
          {busy && <p role="status">Loading stage categories…</p>}
          {error && <p role="alert">{error}</p>}
          {status && <p role="status">{status}</p>}
          <fieldset disabled={busy || saving} className="grid gap-2">
            <label>
              Category
              <select
                required
                value={form.categoryId}
                onChange={(event) => choose(event.target.value)}
              >
                <option value="">Select a category</option>
                {Array.from(options, ([id, row]) => (
                  <option key={id} value={id}>
                    {row.name || row.title || row.slug}
                    {assignments.some((item) => internalId(item) === id)
                      ? " (assigned)"
                      : ""}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Label for this stage
              <input
                value={form.localLabel}
                maxLength={255}
                onChange={(event) =>
                  setForm({ ...form, localLabel: event.target.value })
                }
              />
            </label>
            <label>
              Parent category
              <select
                value={form.parentCategoryId}
                onChange={(event) =>
                  setForm({ ...form, parentCategoryId: event.target.value })
                }
              >
                <option value="">None (root)</option>
                {assignments
                  .filter((row) => internalId(row) !== form.categoryId)
                  .map((row) => (
                    <option key={internalId(row)} value={internalId(row)}>
                      {row.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Sort order
              <input
                type="number"
                value={form.sortOrder}
                onChange={(event) =>
                  setForm({ ...form, sortOrder: event.target.value })
                }
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={form.isVisible}
                onChange={(event) =>
                  setForm({ ...form, isVisible: event.target.checked })
                }
              />{" "}
              Available in this stage
            </label>
            <button type="submit" disabled={!form.categoryId || busy || saving}>
              Save stage category
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
