import { jest } from "@jest/globals";
import {
  planFileTimingSections,
  insertFileTimingSections,
} from "../modules/tests/fileSectionTiming.js";

const test = { duration: 30, timing_config: { mode: "sectional" } };
const fileSections = [
  {
    name: "Math",
    duration: 1200,
    questions: [{ id: "q1" }],
    maxMarks: 3,
    negativeMarking: 1,
  },
  {
    name: "English",
    duration: 600,
    questions: [{ id: "q2" }],
    qualifying: true,
  },
];

describe("file-backed sectional timing", () => {
  it("copies only proven section timings and preserves file order and qualifying status", () => {
    expect(planFileTimingSections(test, fileSections)).toMatchObject([
      {
        name: "Math",
        duration: 20,
        time_limit: 1200,
        display_order: 1,
        question_count: 1,
      },
      {
        name: "English",
        duration: 10,
        time_limit: 600,
        display_order: 2,
        qualifying: true,
      },
    ]);
    expect(
      planFileTimingSections(
        { duration: 30, timing_config: { mode: "overall" } },
        fileSections,
      ),
    ).toEqual([]);
  });

  it.each(
    [
      [],
      [{ ...fileSections[0], duration: null }, fileSections[1]],
      [fileSections[0], { ...fileSections[1], name: "math" }],
      [fileSections[0], { ...fileSections[1], duration: 599 }],
      [fileSections[0], { ...fileSections[1], parentIndex: 0 }],
    ].map((sections) => [sections]),
  )("refuses ambiguous or incomplete timing (%j)", (sections) => {
    expect(() => planFileTimingSections(test, sections)).toThrow(
      /Section timing is incomplete/,
    );
  });

  it("does not guess module or part hierarchy from a flat file", () => {
    expect(() =>
      planFileTimingSections(
        { ...test, timing_config: { mode: "module" } },
        fileSections,
      ),
    ).toThrow();
  });

  it("persists metadata in one statement and never copies question content", async () => {
    const rows = planFileTimingSections(test, fileSections);
    const client = {
      query: jest.fn(async () => ({
        rows: [
          { id: 2, display_order: 2 },
          { id: 1, display_order: 1 },
        ],
      })),
    };
    expect(await insertFileTimingSections(client, 10, 20, rows)).toEqual([
      { id: 1, display_order: 1 },
      { id: 2, display_order: 2 },
    ]);
    expect(client.query).toHaveBeenCalledTimes(1);
    const [sql, args] = client.query.mock.calls[0];
    expect(sql).toContain("INSERT INTO test_sections");
    expect(args.slice(0, 2)).toEqual([10, 20]);
    expect(args[2]).not.toContain("q1");
  });
});
