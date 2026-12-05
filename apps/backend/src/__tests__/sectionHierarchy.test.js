import { describe, it, expect } from "@jest/globals";
import {
  SECTION_COMPONENT_LEVELS,
  buildSectionTree,
  createsSectionCycle,
  joinSectionPath,
  sectionScopeMismatch,
} from "../shared/utils/sectionHierarchy.js";

describe("section hierarchy helpers", () => {
  it("defines the supported component levels in order", () => {
    expect(SECTION_COMPONENT_LEVELS).toEqual([
      "paper",
      "session",
      "section",
      "part",
      "module",
    ]);
  });

  it("nests children under their parent and keeps orphans as roots", () => {
    const tree = buildSectionTree([
      { id: 1, name: "Paper-I", parent_id: null },
      { id: 2, name: "Part A", parent_id: 1 },
      { id: 3, name: "English", parent_id: 2 },
      { id: 4, name: "Orphan", parent_id: 99 },
    ]);
    expect(tree.map((node) => node.name)).toEqual(["Paper-I", "Orphan"]);
    expect(tree[0].children[0].name).toBe("Part A");
    expect(tree[0].children[0].children[0].name).toBe("English");
  });

  it("builds a root-first display path from child-first ancestors", () => {
    expect(
      joinSectionPath([
        { id: 3, name: "English" },
        { id: 2, name: "Part A" },
        { id: 1, name: "Paper-I" },
      ]),
    ).toBe("Paper-I / Part A / English");
    expect(joinSectionPath([])).toBe("");
  });

  it("detects cycles only when the section is its own ancestor", () => {
    expect(createsSectionCycle([{ id: 5 }, { id: 2 }], 2)).toBe(true);
    expect(createsSectionCycle([{ id: 5 }], 2)).toBe(false);
    expect(createsSectionCycle([{ id: 5 }], null)).toBe(false);
  });

  it("rejects a parent from another test scope but ignores partial updates", () => {
    const parent = { test_id: 1, test_series_id: null, stage_id: null };
    expect(sectionScopeMismatch(parent, { test_id: 2 })).toBe("test_id");
    expect(sectionScopeMismatch(parent, { test_id: 1 })).toBe(null);
    expect(sectionScopeMismatch(parent, {})).toBe(null);
  });
});
