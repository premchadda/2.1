import { describe, it, expect, jest } from "@jest/globals";
import {
  diffStageConfigs,
  summarizeStageConfig,
  toIdList,
} from "../modules/stages/stageConfig.utils.js";
import { getStageOverview } from "../modules/stages/stageConfig.service.js";

describe("stage configuration helpers", () => {
  it("normalizes every id-list representation", () => {
    expect(toIdList([1, "2", " 3 "])).toEqual(["1", "2", "3"]);
    expect(toIdList("{1,2,3}")).toEqual(["1", "2", "3"]);
    expect(toIdList('{"1","2"}')).toEqual(["1", "2"]);
    expect(toIdList("1, 2")).toEqual(["1", "2"]);
    expect(toIdList(null)).toEqual([]);
  });

  it("reports placement-only categories and respects scoped parents and legacy stage membership", async () => {
    const category = (id, extra) => ({ id, parent_id: null, ...extra });
    const placement = (id, parentId, visible) => ({
      id,
      parent_id: parentId,
      series_id: 7,
      stage_id: 8,
      is_visible: visible,
    });
    const db = {
      query: jest.fn(async (sql) => {
        if (sql.includes("SELECT * FROM stages")) return { rows: [{ id: 8 }] };
        if (sql.includes("FROM test_series")) return { rows: [{ id: 7 }] };
        if (sql.includes("FROM test_categories"))
          return {
            rows: [
              category(10, { parent_id: 90, series_stage_scopes: [] }),
              category(11, { series_ids: [7] }),
              category(12, { series_ids: [7], stage_ids: [9] }),
              category(13, { stage_ids: [8] }),
              category(90, { is_active: false }),
            ],
          };
        if (sql.includes("FROM series_stage_categories"))
          return {
            rows: [placement(10, null, true), placement(11, 10, false)],
          };
        return { rows: [] };
      }),
    };

    const { categories } = await getStageOverview(db, 8);
    expect(categories).toEqual([
      expect.objectContaining({
        id: 10,
        available_for_stage: true,
        scoped_placements: [expect.objectContaining({ parent_id: null })],
      }),
      expect.objectContaining({ id: 11, available_for_stage: false }),
      expect.objectContaining({ id: 12, available_for_stage: false }),
      expect.objectContaining({ id: 13, available_for_stage: true }),
    ]);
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
