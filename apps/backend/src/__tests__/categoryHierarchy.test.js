import { describe, it, expect } from "@jest/globals";
import {
  MAX_CATEGORY_DEPTH,
  assertNoCycle,
  assertParentAvailable,
  assertSubtreeDepth,
  buildCategoryTree,
  deriveCategoryLevel,
  getAncestorIds,
  getDescendantIds,
  normalizeCategoryParentId,
  validateDepth,
} from "../modules/categories/categoryHierarchy.js";

const chain = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    name: `C${i + 1}`,
    parent_id: i === 0 ? null : i,
    level: i,
    is_active: true,
  }));

describe("categoryHierarchy helpers", () => {
  it("builds a tree at least six levels deep and surfaces orphans as roots", () => {
    const tree = buildCategoryTree([
      ...chain(6),
      { id: 99, name: "Orphan", parent_id: 12345, level: 0, is_active: true },
    ]);
    const names = [];
    let node = tree.find((root) => root.id === 1);
    expect(node).toBeTruthy();
    while (node) {
      names.push(node.name);
      node = node.children?.[0];
    }
    expect(names).toEqual(["C1", "C2", "C3", "C4", "C5", "C6"]);
    expect(tree.some((root) => root.id === 99)).toBe(true);
  });

  it("returns ancestors nearest-first and descendants breadth-first", () => {
    const cats = chain(5);
    expect(getAncestorIds(cats, 5)).toEqual(["4", "3", "2", "1"]);
    expect(getAncestorIds(cats, 5, { includeSelf: true })).toEqual([
      "5",
      "4",
      "3",
      "2",
      "1",
    ]);
    expect(getDescendantIds(cats, 1)).toEqual(["2", "3", "4", "5"]);
    expect(getDescendantIds(cats, 5)).toEqual([]);
  });

  it("rejects self-parenting and descendant-as-parent cycles", () => {
    const cats = chain(4);
    expect(() => assertNoCycle(cats, 2, 2)).toThrow(/own parent/);
    expect(() => assertNoCycle(cats, 1, 4)).toThrow(/descendant/);
    expect(() => assertNoCycle(cats, 4, 1)).not.toThrow();
    expect(() => assertNoCycle(cats, 4, null)).not.toThrow();
  });

  it("derives level from the parent's real depth, not a stale stored level", () => {
    const cats = [
      { id: 1, name: "Root", parent_id: null, level: 9 },
      { id: 2, name: "Child", parent_id: 1, level: 9 },
    ];
    expect(deriveCategoryLevel(cats[0], { categories: cats })).toBe(1);
    expect(deriveCategoryLevel(cats[1], { categories: cats })).toBe(2);
    expect(deriveCategoryLevel(null)).toBe(0);
  });

  it("enforces the single depth cap in validateDepth and subtree checks", () => {
    expect(validateDepth(MAX_CATEGORY_DEPTH)).toBe(MAX_CATEGORY_DEPTH);
    expect(() => validateDepth(MAX_CATEGORY_DEPTH + 1)).toThrow(/deeper/);
    expect(() => validateDepth(-1)).toThrow(/non-negative/);

    const cats = chain(4);
    // Moving the 4-deep chain under a level-8 root would push leaves past cap.
    expect(() => assertSubtreeDepth(cats, 1, 8)).toThrow(/deeper/);
    const levels = assertSubtreeDepth(cats, 1, 2);
    expect(levels.map((entry) => entry.level)).toEqual([2, 3, 4, 5]);
  });

  it("rejects missing, inactive and deleted parents", () => {
    const cats = [
      { id: 1, name: "Active", parent_id: null, is_active: true },
      { id: 2, name: "Inactive", parent_id: null, is_active: false },
      { id: 3, name: "Deleted", parent_id: null, is_deleted: true },
    ];
    expect(assertParentAvailable(cats, 1).name).toBe("Active");
    expect(() => assertParentAvailable(cats, 404)).toThrow(/not found/);
    expect(() => assertParentAvailable(cats, 2)).toThrow(/inactive/);
    expect(() => assertParentAvailable(cats, 3)).toThrow(/inactive/);
    expect(assertParentAvailable(cats, 3, { allowDeleted: true }).name).toBe(
      "Deleted",
    );
  });

  it("normalizes parent ids from request bodies", () => {
    expect(normalizeCategoryParentId(undefined)).toBeUndefined();
    expect(normalizeCategoryParentId(null)).toBeNull();
    expect(normalizeCategoryParentId("")).toBeNull();
    expect(normalizeCategoryParentId(" null ")).toBeNull();
    expect(normalizeCategoryParentId(" 12 ")).toBe("12");
    expect(normalizeCategoryParentId(12)).toBe(12);
  });
});
