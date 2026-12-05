import { useMemo } from "react";
import { MAX_CATEGORY_DEPTH } from "../../../shared/utils/testCategoryMembership";

const DEFAULT_LEVEL_LABELS = ["Category", "Subcategory"];

const pillBase =
  "px-2.5 py-1 rounded-full text-[11px] font-medium border transition-all";

function pillClass(active) {
  return `${pillBase} ${
    active
      ? "bg-brand-start text-white border-brand-start font-semibold shadow-sm ring-2 ring-brand-start/30"
      : "bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-600 hover:border-brand-start hover:text-brand-start dark:hover:text-brand-start"
  }`;
}

/**
 * Walk from a selected category up to (but excluding) the taxonomy root.
 * Cycle-safe and capped, so malformed parent chains cannot hang the render.
 */
export function buildCascadePath({
  byId,
  rootId,
  selectedId,
  maxDepth = MAX_CATEGORY_DEPTH,
}) {
  const path = [];
  const seen = new Set();
  let cur =
    selectedId !== null && selectedId !== undefined && selectedId !== "all"
      ? byId[String(selectedId)]
      : null;

  while (cur && path.length < maxDepth && !seen.has(String(cur.id))) {
    if (String(cur.id) === String(rootId)) break;
    seen.add(String(cur.id));
    path.unshift(cur);
    cur =
      cur.parentId !== null && cur.parentId !== undefined
        ? byId[String(cur.parentId)]
        : null;
  }
  return path;
}

function PypCategoryCascade({
  tiers = [],
  categories = [],
  selectedTier,
  onSelectTier,
  selectedTestCat,
  onSelectTestCat,
  levelLabels = [],
  maxDepth = MAX_CATEGORY_DEPTH,
}) {
  const { rootId, childrenOf, byId } = useMemo(() => {
    const byIdMap = {};
    const kids = {};
    categories.forEach((c) => {
      const id = String(c.id);
      byIdMap[id] = c;
      const pid =
        c.parentId !== null && c.parentId !== undefined
          ? String(c.parentId)
          : "__none__";
      if (!kids[pid]) kids[pid] = [];
      kids[pid].push(c);
    });
    const root =
      categories.find((c) => c.slug === "pyps") ||
      categories.find((c) => (c.depth || 0) === 0);
    const rootId = root ? String(root.id) : "__none__";

    const sortNodes = (arr) =>
      arr
        .slice()
        .sort(
          (a, b) =>
            (a.displayOrder || 0) - (b.displayOrder || 0) ||
            String(a.name).localeCompare(String(b.name)),
        );

    const childrenOf = (pid) => sortNodes(kids[String(pid)] || []);

    return { rootId, childrenOf, byId: byIdMap };
  }, [categories]);

  const cappedDepth = Math.min(Math.max(1, maxDepth), MAX_CATEGORY_DEPTH);

  const selectedPath = useMemo(
    () =>
      buildCascadePath({
        byId,
        rootId,
        selectedId: selectedTestCat,
        maxDepth: cappedDepth,
      }),
    [byId, rootId, selectedTestCat, cappedDepth],
  );

  const levels = [];

  // Stage (tiers) — mandatory selection, NO "All"
  if (tiers.length > 0) {
    levels.push({
      key: "stage",
      label: "Stage",
      options: tiers.map((t) => ({ id: String(t.id), name: t.name })),
      selectedId: selectedTier != null ? String(selectedTier) : null,
      onPick: (id) =>
        String(selectedTier) === id ? onSelectTier("all") : onSelectTier(id),
      showAll: false,
    });
  }

  // One row per selected level plus the next level of children. The loop is
  // bounded by cappedDepth, not by a hard-coded number of tiers.
  if (tiers.length === 0 || (selectedTier && selectedTier !== "all")) {
    const pathIds = selectedPath.map((c) => String(c.id));
    for (let depth = 0; depth <= selectedPath.length; depth += 1) {
      if (depth >= cappedDepth) break;
      const parentId = depth === 0 ? rootId : pathIds[depth - 1];
      const ancestorIds = new Set(pathIds.slice(0, depth));
      const options = childrenOf(parentId).filter(
        (c) => !ancestorIds.has(String(c.id)),
      );
      if (!options.length) break;

      const selected = pathIds[depth] ?? null;
      const fallbackLabel =
        depth === 0
          ? DEFAULT_LEVEL_LABELS[0]
          : depth === 1
            ? DEFAULT_LEVEL_LABELS[1]
            : selectedPath[depth - 1]?.name || DEFAULT_LEVEL_LABELS[1];

      levels.push({
        key: `cat-${depth + 1}`,
        label: levelLabels[depth] || fallbackLabel,
        options,
        selectedId: selected,
        onPick: (id) => {
          if (selected === id) {
            onSelectTestCat(depth === 0 ? "all" : pathIds[depth - 1]);
          } else {
            onSelectTestCat(id);
          }
        },
        showAll: false,
      });
    }
  }

  if (levels.length === 0) return null;

  const selectionPath = [];
  const selectedTierName = tiers.find(
    (t) => String(t.id) === String(selectedTier),
  )?.name;
  if (selectedTierName) selectionPath.push(selectedTierName);
  selectedPath.forEach((c) => selectionPath.push(c.name));

  return (
    <div className="space-y-2.5">
      {selectionPath.length > 0 && (
        <div className="flex items-center flex-wrap gap-1 text-[11px] text-gray-500 dark:text-gray-400">
          <span className="text-gray-400 dark:text-gray-500">Selected:</span>
          {selectionPath.map((p, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && (
                <span className="text-gray-300 dark:text-gray-600">›</span>
              )}
              <span className="font-semibold text-brand-start">{p}</span>
            </span>
          ))}
        </div>
      )}
      {levels.map((level) => (
        <div key={level.key} role="group" aria-label={level.label}>
          <div className="text-[10px] text-gray-500 dark:text-gray-400 font-bold uppercase tracking-wide mb-1">
            {level.label}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {level.options.map((opt) => {
              const active = level.selectedId === String(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => level.onPick(String(opt.id))}
                  aria-pressed={active}
                  className={pillClass(active)}
                >
                  {active ? "✓ " : ""}
                  {opt.name}
                  {opt.testCount ? (
                    <span className="ml-1 opacity-60">{opt.testCount}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export default PypCategoryCascade;
