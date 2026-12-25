import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  GitCompareArrows,
  History,
  Loader2,
  RefreshCw,
  Snowflake,
  X,
} from "lucide-react";
import { testsAPI } from "../../../../shared/lib/api/testsAPI.js";

const VOLATILE_FIELDS = new Set([
  "id",
  "created_at",
  "updated_at",
  "published_at",
  "started_at",
  "last_activity_at",
  "attempt_count",
  "total_attempts",
]);

const unwrap = (res) => {
  if (Array.isArray(res)) return res;
  if (Array.isArray(res?.data)) return res.data;
  if (res?.data?.data !== undefined) return res.data.data;
  if (res?.data !== undefined) return res.data;
  return res;
};

const sectionLabel = (s) =>
  s?.name ||
  s?.title ||
  s?.section_name ||
  (s?.id ? `Section ${s.id}` : "Section");

const fmtValue = (v) => {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") {
    const s = JSON.stringify(v);
    return s.length > 90 ? `${s.slice(0, 90)}…` : s;
  }
  const s = String(v);
  return s.length > 90 ? `${s.slice(0, 90)}…` : s;
};

const fmtDate = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
};

/**
 * Diff two frozen revision snapshots (format 2). `base` is the older
 * revision, `target` the newer one. Pure helper so it can be unit-tested
 * without rendering.
 */
export const computeRevisionDiff = (baseSnap, targetSnap) => {
  const baseTest = baseSnap?.test || {};
  const targetTest = targetSnap?.test || {};
  const fieldChanges = [];
  const keys = new Set([...Object.keys(baseTest), ...Object.keys(targetTest)]);
  for (const key of keys) {
    if (VOLATILE_FIELDS.has(key)) continue;
    const a = baseTest[key];
    const b = targetTest[key];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) {
      fieldChanges.push({ field: key, from: a, to: b });
    }
  }

  const baseSections = new Map(
    (baseSnap?.sections || []).map((s) => [String(s.id), s]),
  );
  const targetSections = new Map(
    (targetSnap?.sections || []).map((s) => [String(s.id), s]),
  );
  const sectionsAdded = [...targetSections.entries()]
    .filter(([id]) => !baseSections.has(id))
    .map(([, s]) => sectionLabel(s));
  const sectionsRemoved = [...baseSections.entries()]
    .filter(([id]) => !targetSections.has(id))
    .map(([, s]) => sectionLabel(s));
  const sectionsRenamed = [...targetSections.entries()]
    .filter(([id]) => baseSections.has(id))
    .map(([id, s]) => ({
      id,
      from: sectionLabel(baseSections.get(id)),
      to: sectionLabel(s),
    }))
    .filter((x) => x.from !== x.to);

  const keyOf = (p) => `${p.question_id}|${p.section_id}`;
  const baseKeys = new Set((baseSnap?.placements || []).map(keyOf));
  const targetKeys = new Set((targetSnap?.placements || []).map(keyOf));
  const added = (targetSnap?.placements || []).filter(
    (p) => !baseKeys.has(keyOf(p)),
  );
  const removed = (baseSnap?.placements || []).filter(
    (p) => !targetKeys.has(keyOf(p)),
  );

  const countsBySection = (placements) => {
    const m = new Map();
    for (const p of placements) {
      const k = String(p.section_id ?? "unassigned");
      m.set(k, (m.get(k) || 0) + 1);
    }
    return m;
  };
  const baseCounts = countsBySection(baseSnap?.placements || []);
  const targetCounts = countsBySection(targetSnap?.placements || []);
  const sectionCountDeltas = [
    ...new Set([...baseCounts.keys(), ...targetCounts.keys()]),
  ]
    .map((sectionId) => {
      const section =
        targetSections.get(sectionId) || baseSections.get(sectionId) || null;
      return {
        sectionId,
        label: section ? sectionLabel(section) : `Section ${sectionId}`,
        from: baseCounts.get(sectionId) || 0,
        to: targetCounts.get(sectionId) || 0,
      };
    })
    .filter((d) => d.from !== d.to)
    .map((d) => ({ ...d, delta: d.to - d.from }));

  const questionSections = (placements) => {
    const m = new Map();
    for (const p of placements) {
      const q = String(p.question_id);
      if (!m.has(q)) m.set(q, new Set());
      m.get(q).add(String(p.section_id ?? ""));
    }
    return m;
  };
  const baseQ = questionSections(baseSnap?.placements || []);
  const targetQ = questionSections(targetSnap?.placements || []);
  let movedCount = 0;
  for (const [q, secs] of targetQ) {
    const before = baseQ.get(q);
    if (!before) continue;
    const moved = [...secs].some((s) => !before.has(s));
    if (moved) movedCount += 1;
  }

  return {
    fieldChanges: fieldChanges.slice(0, 25),
    fieldChangeTotal: fieldChanges.length,
    sectionsAdded,
    sectionsRemoved,
    sectionsRenamed,
    placementsAdded: added.length,
    placementsRemoved: removed.length,
    addedSample: added
      .slice(0, 12)
      .map((p) => p.question_number ?? p.question_id),
    removedSample: removed
      .slice(0, 12)
      .map((p) => p.question_number ?? p.question_id),
    sectionCountDeltas,
    movedCount,
  };
};

const panelClass =
  "rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 p-3";

function SnapshotPreview({ revision, snapshot }) {
  const grouped = useMemo(() => {
    const placements = snapshot?.placements || [];
    const sections = snapshot?.sections || [];
    const bySection = new Map();
    for (const p of placements) {
      const k = String(p.section_id ?? "unassigned");
      if (!bySection.has(k)) bySection.set(k, []);
      bySection.get(k).push(p);
    }
    const ordered = sections
      .map((s) => String(s.id))
      .filter((k) => bySection.has(k));
    for (const k of bySection.keys()) if (!ordered.includes(k)) ordered.push(k);
    const labelOf = (k) => {
      const s = sections.find((x) => String(x.id) === k);
      return s
        ? sectionLabel(s)
        : k === "unassigned"
          ? "Unassigned"
          : `Section ${k}`;
    };
    return ordered.map((k) => ({
      key: k,
      label: labelOf(k),
      items: bySection
        .get(k)
        .slice()
        .sort(
          (a, b) =>
            (a.order_index ?? a.question_number ?? 0) -
            (b.order_index ?? b.question_number ?? 0),
        ),
    }));
  }, [snapshot]);
  const placements = snapshot?.placements || [];
  const passageCount = placements.filter((p) => p.passage_id != null).length;
  const testTitle = snapshot?.test?.title || snapshot?.test?.name || "—";
  return (
    <div className={panelClass}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-gray-900 dark:text-white">
          v{revision.version_number ?? "?"} preview
        </span>
        <span className="text-gray-500 dark:text-gray-400">{testTitle}</span>
        <span className="text-xs text-gray-500 dark:text-gray-400">
          Frozen {fmtDate(snapshot?.publishedAt || revision.created_at)} ·{" "}
          {placements.length} questions · {passageCount} with passages
        </span>
      </div>
      <div className="mt-3 space-y-3 max-h-80 overflow-y-auto pr-1">
        {grouped.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">
            No placements in this snapshot.
          </p>
        ) : (
          grouped.map((g) => (
            <div key={g.key}>
              <p className="text-xs font-bold uppercase tracking-wide text-gray-600 dark:text-gray-300">
                {g.label} ({g.items.length})
              </p>
              <div className="mt-1 flex flex-wrap gap-1">
                {g.items.slice(0, 120).map((p, i) => (
                  <span
                    key={`${p.question_id}-${i}`}
                    className="inline-flex items-center gap-1 rounded-md bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-1.5 py-0.5 text-[11px] text-gray-700 dark:text-gray-200"
                    title={`Question ${p.question_id}`}
                  >
                    #{p.question_number ?? p.order_index ?? i + 1}
                    {p.passage_id != null ? (
                      <span className="text-[9px] font-bold text-indigo-600 dark:text-indigo-300">
                        PASSAGE
                      </span>
                    ) : null}
                  </span>
                ))}
                {g.items.length > 120 ? (
                  <span className="text-[11px] text-gray-500 dark:text-gray-400">
                    +{g.items.length - 120} more
                  </span>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function ComparePanel({ base, target, diff }) {
  if (!diff) return null;
  return (
    <div className={panelClass}>
      <p className="text-sm font-semibold text-gray-900 dark:text-white">
        Comparison: v{base.version_number ?? "?"} → v
        {target.version_number ?? "?"}
      </p>
      <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        {[
          ["Questions added", diff.placementsAdded],
          ["Questions removed", diff.placementsRemoved],
          ["Moved sections", diff.movedCount],
          ["Field changes", diff.fieldChangeTotal],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-2 py-2"
          >
            <p className="text-base font-bold text-gray-900 dark:text-white">
              {value}
            </p>
            <p className="text-[11px] text-gray-500 dark:text-gray-400">
              {label}
            </p>
          </div>
        ))}
      </div>
      {diff.fieldChanges.length > 0 ? (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="text-gray-500 dark:text-gray-400">
                <th className="py-1 pr-2 font-semibold">Field</th>
                <th className="py-1 pr-2 font-semibold">
                  v{base.version_number ?? "?"}
                </th>
                <th className="py-1 font-semibold">
                  v{target.version_number ?? "?"}
                </th>
              </tr>
            </thead>
            <tbody>
              {diff.fieldChanges.map((c) => (
                <tr
                  key={c.field}
                  className="border-t border-gray-200 dark:border-gray-700"
                >
                  <td className="py-1 pr-2 font-medium text-gray-800 dark:text-gray-200">
                    {c.field}
                  </td>
                  <td className="py-1 pr-2 text-gray-600 dark:text-gray-300">
                    {fmtValue(c.from)}
                  </td>
                  <td className="py-1 text-gray-600 dark:text-gray-300">
                    {fmtValue(c.to)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {diff.fieldChangeTotal > diff.fieldChanges.length ? (
            <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
              Showing first {diff.fieldChanges.length} of{" "}
              {diff.fieldChangeTotal} changed fields.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-xs text-gray-500 dark:text-gray-400">
          No test-level field changes.
        </p>
      )}
      {(diff.sectionsAdded.length > 0 ||
        diff.sectionsRemoved.length > 0 ||
        diff.sectionsRenamed.length > 0) && (
        <div className="mt-3 text-xs space-y-1 text-gray-700 dark:text-gray-200">
          {diff.sectionsAdded.length > 0 ? (
            <p>
              <strong>Sections added:</strong> {diff.sectionsAdded.join(", ")}
            </p>
          ) : null}
          {diff.sectionsRemoved.length > 0 ? (
            <p>
              <strong>Sections removed:</strong>{" "}
              {diff.sectionsRemoved.join(", ")}
            </p>
          ) : null}
          {diff.sectionsRenamed.map((r) => (
            <p key={r.id}>
              <strong>Section renamed:</strong> {r.from} → {r.to}
            </p>
          ))}
        </div>
      )}
      {diff.sectionCountDeltas.length > 0 ? (
        <div className="mt-3 text-xs text-gray-700 dark:text-gray-200">
          <p className="font-semibold">Per-section question counts</p>
          <ul className="mt-1 space-y-0.5">
            {diff.sectionCountDeltas.map((d) => (
              <li key={d.sectionId}>
                {d.label}: {d.from} → {d.to} (
                {d.delta > 0 ? `+${d.delta}` : d.delta})
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {(diff.addedSample.length > 0 || diff.removedSample.length > 0) && (
        <div className="mt-3 text-xs text-gray-600 dark:text-gray-300 space-y-1">
          {diff.addedSample.length > 0 ? (
            <p>
              <strong>Added (sample):</strong> #{diff.addedSample.join(", #")}
            </p>
          ) : null}
          {diff.removedSample.length > 0 ? (
            <p>
              <strong>Removed (sample):</strong> #
              {diff.removedSample.join(", #")}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

export default function TestRevisionsDrawer({ test, onClose }) {
  const testId = test?.id;
  const [revisions, setRevisions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [freezing, setFreezing] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [previewId, setPreviewId] = useState(null);
  const [snapshots, setSnapshots] = useState({});
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const activeTestIdRef = useRef(testId);
  activeTestIdRef.current = testId;

  useEffect(() => {
    setRevisions([]);
    setSelectedIds([]);
    setPreviewId(null);
    setSnapshots({});
    setError("");
    setSnapshotLoading(false);
  }, [testId]);

  const loadRevisions = useCallback(async () => {
    if (!testId) return;
    const requestedTestId = testId;
    setLoading(true);
    setError("");
    try {
      const res = await testsAPI.getRevisions(requestedTestId);
      if (activeTestIdRef.current !== requestedTestId) return;
      const data = unwrap(res);
      setRevisions(Array.isArray(data) ? data : []);
    } catch (e) {
      if (activeTestIdRef.current !== requestedTestId) return;
      setError(e?.message || "Failed to load revision history.");
    } finally {
      if (activeTestIdRef.current === requestedTestId) {
        setLoading(false);
      }
    }
  }, [testId]);

  useEffect(() => {
    loadRevisions();
  }, [loadRevisions]);

  const fetchSnapshot = useCallback(
    async (revisionId) => {
      if (snapshots[revisionId]) return snapshots[revisionId];
      const requestedTestId = testId;
      const res = await testsAPI.getRevision(requestedTestId, revisionId);
      if (activeTestIdRef.current !== requestedTestId) return null;
      const data = unwrap(res);
      const snap = data?.snapshot || data;
      setSnapshots((prev) =>
        activeTestIdRef.current === requestedTestId
          ? { ...prev, [revisionId]: snap }
          : prev,
      );
      return snap;
    },
    [snapshots, testId],
  );

  const toggleCompare = (id) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      return [...prev.slice(-1), id];
    });
  };

  useEffect(() => {
    if (selectedIds.length !== 2) return;
    let cancelled = false;
    setSnapshotLoading(true);
    Promise.all(selectedIds.map((id) => fetchSnapshot(id)))
      .catch((e) => {
        if (!cancelled)
          setError(e?.message || "Failed to load revisions for comparison.");
      })
      .finally(() => {
        if (!cancelled) setSnapshotLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedIds, testId]);

  const handlePreview = async (id) => {
    const requestedTestId = testId;
    setPreviewId((prev) => (prev === id ? null : id));
    try {
      await fetchSnapshot(id);
    } catch (e) {
      if (activeTestIdRef.current === requestedTestId) {
        setError(e?.message || "Failed to load revision preview.");
      }
    }
  };

  const handleFreeze = async () => {
    setFreezing(true);
    setError("");
    try {
      await testsAPI.createRevision(testId);
      await loadRevisions();
    } catch (e) {
      setError(e?.message || "Failed to freeze a new revision.");
    } finally {
      setFreezing(false);
    }
  };

  const compareRevisions = useMemo(() => {
    if (selectedIds.length !== 2) return null;
    const [a, b] = selectedIds
      .map((id) => revisions.find((r) => String(r.id) === String(id)))
      .filter(Boolean);
    if (!a || !b) return null;
    const base = (a.version_number ?? 0) <= (b.version_number ?? 0) ? a : b;
    const target = base === a ? b : a;
    const baseSnap = snapshots[base.id];
    const targetSnap = snapshots[target.id];
    if (!baseSnap || !targetSnap) return null;
    return { base, target, diff: computeRevisionDiff(baseSnap, targetSnap) };
  }, [selectedIds, revisions, snapshots]);

  if (!test) return null;

  return createPortal(
    <DialogSurface
      labelledBy="test-revisions-title"
      onDismiss={onClose}
      dismissDisabled={freezing}
      aria-busy={freezing}
      className="fixed inset-0 z-[10040] overflow-hidden"
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-xs"
        onClick={(event) => {
          if (!freezing) onClose(event);
        }}
      />
      <div className="absolute inset-y-0 right-0 w-full sm:max-w-3xl bg-white dark:bg-gray-900 shadow-2xl flex flex-col">
        <div className="flex items-start justify-between gap-3 border-b border-gray-200 dark:border-gray-800 px-5 py-4">
          <div>
            <h3
              id="test-revisions-title"
              className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white"
            >
              <History className="h-5 w-5 text-indigo-600 dark:text-indigo-300" />{" "}
              Revision History
            </h3>
            <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
              {test.title || test.name || `Test ${testId}`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleFreeze}
              disabled={freezing || loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-500/30 hover:bg-indigo-100/80 disabled:opacity-50"
            >
              {freezing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Snowflake className="h-3.5 w-3.5" />
              )}
              Freeze current config
            </button>
            <button
              disabled={freezing}
              type="button"
              onClick={(event) => {
                if (!freezing) onClose(event);
              }}
              aria-label="Close revision history"
              className="p-2 rounded-xl border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              <span>{error}</span>
              <button
                type="button"
                onClick={loadRevisions}
                className="inline-flex items-center gap-1 text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Retry
              </button>
            </div>
          ) : null}
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading revisions…
            </div>
          ) : revisions.length === 0 ? (
            <div className={panelClass}>
              <p className="text-sm text-gray-700 dark:text-gray-200">
                No frozen revisions yet for this test.
              </p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Publishing this test freezes an immutable revision
                automatically. You can also freeze the current configuration
                now.
              </p>
            </div>
          ) : (
            <>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Select two revisions to compare them, or preview a single frozen
                snapshot. Revisions are immutable — later edits never rewrite
                them.
              </p>
              <ul className="space-y-2">
                {revisions.map((r) => {
                  const selected = selectedIds.includes(r.id);
                  return (
                    <li
                      key={r.id}
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 px-3 py-2.5"
                    >
                      <span className="text-sm font-bold text-gray-900 dark:text-white">
                        v{r.version_number ?? "?"}
                      </span>
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200">
                        {r.status || "frozen"}
                      </span>
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        {fmtDate(r.created_at)}
                      </span>
                      <span className="text-xs text-gray-500 dark:text-gray-400">
                        {r.placement_count ?? "?"} questions
                      </span>
                      <span className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handlePreview(r.id)}
                          className="px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
                        >
                          Preview
                        </button>
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => toggleCompare(r.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border cursor-pointer ${selected ? "bg-indigo-600 text-white border-indigo-600" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-indigo-50 dark:hover:bg-indigo-500/15"}`}
                        >
                          <GitCompareArrows className="h-3.5 w-3.5" />{" "}
                          {selected ? "Selected" : "Compare"}
                        </button>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {snapshotLoading ? (
                <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading
                  snapshots…
                </div>
              ) : null}
              {compareRevisions ? (
                <ComparePanel
                  base={compareRevisions.base}
                  target={compareRevisions.target}
                  diff={compareRevisions.diff}
                />
              ) : null}
              {previewId && snapshots[previewId] ? (
                <SnapshotPreview
                  revision={
                    revisions.find(
                      (r) => String(r.id) === String(previewId),
                    ) || { id: previewId }
                  }
                  snapshot={snapshots[previewId]}
                />
              ) : null}
            </>
          )}
        </div>
      </div>
    </DialogSurface>,
    document.body,
  );
}
