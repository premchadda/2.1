import { describe, it, expect } from "@jest/globals";
import {
  diffStageConfigs,
  isCategoryAvailableForStage,
  summarizeStageConfig,
  toIdList,
} from "../modules/stages/stageConfig.utils.js";

describe("stage configuration helpers", () => {
  it("normalizes every id-list representation", () => {
    expect(toIdList([1, "2", " 3 "])).toEqual(["1", "2", "3"]);
    expect(toIdList("{1,2,3}")).toEqual(["1", "2", "3"]);
    expect(toIdList('{"1","2"}')).toEqual(["1", "2"]);
    expect(toIdList("1, 2")).toEqual(["1", "2"]);
    expect(toIdList(null)).toEqual([]);
  });

  it("treats missing scopes as legacy inheritance", () => {
    expect(isCategoryAvailableForStage(null, [1], 1)).toBe(true);
    expect(isCategoryAvailableForStage(undefined, [], 1)).toBe(true);
    expect(isCategoryAvailableForStage({}, [], 1)).toBe(true);
  });

  it("treats an explicit empty scope list as available nowhere", () => {
    expect(isCategoryAvailableForStage([], [1], 1)).toBe(false);
  });

  it("matches only the requested stage and series pair", () => {
    const scopes = [
      { seriesId: 1, stageId: 1 },
      { seriesId: 2, stageId: 3 },
    ];
    expect(isCategoryAvailableForStage(scopes, [1], 1)).toBe(true);
    expect(isCategoryAvailableForStage(scopes, [2], 3)).toBe(true);
    expect(isCategoryAvailableForStage(scopes, [1], 3)).toBe(false);
    expect(isCategoryAvailableForStage(scopes, [2], 1)).toBe(false);
  });

  it("accepts scopes stored as a JSON string", () => {
    expect(
      isCategoryAvailableForStage('[{"seriesId":1,"stageId":2}]', [1], 2),
    ).toBe(true);
    expect(isCategoryAvailableForStage("not-json", [1], 2)).toBe(true);
  });

  it("summarizes a configuration snapshot", () => {
    expect(
      summarizeStageConfig({
        exams: [{ id: 1 }],
        series: [{ id: 1 }, { id: 2 }],
        categories: [{ id: 5 }],
        sections: [],
        tests: { total: 42 },
        syllabus: [{ syllabus: "text" }, { syllabus: "" }],
      }),
    ).toEqual({
      exams: 1,
      series: 2,
      categories: 1,
      sections: 0,
      tests: 42,
      syllabusDocuments: 1,
    });
  });

  it("diffs two snapshots by entity id", () => {
    const diff = diffStageConfigs(
      {
        exams: [{ id: 1 }],
        series: [{ id: 10 }],
        categories: [{ id: 100 }],
        sections: [{ id: 1000 }, { id: 1001 }],
        tests: { total: 5 },
      },
      {
        exams: [{ id: 1 }],
        series: [{ id: 10 }, { id: 11 }],
        categories: [{ id: 101 }],
        sections: [{ id: 1000 }],
        tests: { total: 7 },
      },
    );
    expect(diff.exams).toEqual({ added: [], removed: [], unchanged: 1 });
    expect(diff.series).toEqual({ added: ["11"], removed: [], unchanged: 1 });
    expect(diff.categories).toEqual({
      added: ["101"],
      removed: ["100"],
      unchanged: 0,
    });
    expect(diff.sections).toEqual({
      added: [],
      removed: ["1001"],
      unchanged: 1,
    });
    expect(diff.tests).toEqual({ added: 2 });
  });
});
