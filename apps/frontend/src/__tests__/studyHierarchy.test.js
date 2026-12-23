import { describe, expect, it } from "vitest";
import { decodeStudyHierarchy } from "../shared/lib/studyHierarchy.js";

describe("compact study hierarchy", () => {
  it("keeps the canonical chapter order, metadata and gated media", () => {
    const chapters = [
      { id: 11, videosList: [{ isLocked: true, videoUrl: null }] },
      { id: 12 },
      { id: "general", isExtra: true },
    ];
    const compact = {
      hierarchyEncoding: "chapter-index-v1",
      chapters,
      units: [
        { id: 1, chapterIndexes: [1, 0] },
        { id: "general-unit", chapterIndexes: [2] },
      ],
      isLocked: true,
    };
    const result = decodeStudyHierarchy(compact);
    expect(result.chapters).toBe(chapters);
    expect(result.units[0].chapters).toEqual([chapters[1], chapters[0]]);
    expect(result.units[1].chapters).toEqual([chapters[2]]);
    expect(result.parts).toEqual([
      { id: "main", name: null, units: result.units },
    ]);
    expect(result.isLocked).toBe(true);
    expect(result).not.toHaveProperty("hierarchyEncoding");
  });

  it("uses old server responses unchanged and rejects invalid references", () => {
    const legacy = { chapters: [], parts: [] };
    expect(decodeStudyHierarchy(legacy)).toBe(legacy);
    expect(() =>
      decodeStudyHierarchy({
        hierarchyEncoding: "chapter-index-v1",
        chapters: [],
        units: [{ chapterIndexes: [0] }],
      }),
    ).toThrow("Invalid study chapter references");
  });
});
