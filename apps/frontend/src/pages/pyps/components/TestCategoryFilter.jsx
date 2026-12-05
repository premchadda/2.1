import { useState } from "react";
import { ChevronDown, Folder, FolderOpen } from "lucide-react";
import { MAX_CATEGORY_DEPTH } from "../../../shared/utils/testCategoryMembership";

function TestCategoryFilter({ categories, selected, onSelect }) {
  const [expanded, setExpanded] = useState({});

  if (!categories || categories.length === 0) return null;

  // Build tree from flat list
  const byParent = {};
  categories.forEach((c) => {
    const pid = c.parentId ?? "root";
    if (!byParent[pid]) byParent[pid] = [];
    byParent[pid].push(c);
  });

  // `ancestors` is the cycle guard: duplicate ids or a self-referencing row
  // would otherwise recurse forever. `level` enforces the shared depth cap.
  const renderNode = (cat, level = 1, ancestors = new Set()) => {
    const id = String(cat.id);
    if (ancestors.has(id)) return null;

    const nextAncestors = new Set(ancestors);
    nextAncestors.add(id);

    const children = level <= MAX_CATEGORY_DEPTH ? byParent[cat.id] || [] : [];
    const hasChildren = children.length > 0;
    const isExpanded = expanded[cat.id] !== false; // default expanded
    const isSelected = selected === String(cat.id);

    return (
      <div key={cat.id} className="ml-1">
        <div className="flex items-center gap-1.5 py-1">
          {hasChildren ? (
            <button
              type="button"
              onClick={() =>
                setExpanded((e) => ({ ...e, [cat.id]: !isExpanded }))
              }
              aria-expanded={isExpanded}
              aria-label={`${isExpanded ? "Collapse" : "Expand"} ${cat.name}`}
              className="p-0.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded"
            >
              <ChevronDown
                className={`w-3 h-3 text-gray-400 transition-transform ${isExpanded ? "" : "-rotate-90"}`}
              />
            </button>
          ) : (
            <span className="w-4" />
          )}
          <button
            type="button"
            onClick={() => onSelect(isSelected ? "all" : String(cat.id))}
            aria-pressed={isSelected}
            className={`flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium transition-all flex-1 text-left ${
              isSelected
                ? "bg-brand-start text-white"
                : cat.testCount > 0
                  ? "text-gray-700 dark:text-gray-200 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
                  : "text-gray-400 dark:text-gray-500 hover:bg-gray-50 dark:hover:bg-gray-800"
            }`}
          >
            {(cat.depth || 0) === 0 ? (
              <Folder className="w-3 h-3 flex-shrink-0" />
            ) : null}
            <span className="truncate" title={cat.name}>
              {cat.name}
            </span>
            <span
              className={`ml-auto text-[10px] flex-shrink-0 ${isSelected ? "text-white/70" : "text-gray-400 dark:text-gray-500"}`}
            >
              {cat.testCount}
            </span>
          </button>
        </div>
        {hasChildren && isExpanded && (
          <div className="ml-3 border-l border-gray-100 dark:border-gray-700 pl-1">
            {children.map((child) =>
              renderNode(child, level + 1, nextAncestors),
            )}
          </div>
        )}
      </div>
    );
  };

  // Render "All" option + tree
  const roots = byParent["root"] || [];

  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={() => onSelect("all")}
        aria-pressed={selected === "all"}
        className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs font-medium transition-all w-full text-left ${
          selected === "all"
            ? "bg-brand-start text-white"
            : "text-gray-700 dark:text-gray-200 hover:bg-indigo-50 dark:hover:bg-indigo-900/30"
        }`}
      >
        <FolderOpen className="w-3.5 h-3.5" />
        All PYPs
      </button>
      <div className="border-l border-gray-100 dark:border-gray-700 pl-1 ml-1">
        {roots.map((root) => renderNode(root))}
      </div>
    </div>
  );
}

export default TestCategoryFilter;
