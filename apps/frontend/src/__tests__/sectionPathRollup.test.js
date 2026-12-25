import { describe, it, expect } from "vitest";
import {
  buildSectionPathRollup,
  buildSectionSubjectRollup,
  buildSubjectBreakdown,
} from "../pages/tests/TestResult";

const q = (path, userAnswer, correctOption, extra = {}) => ({
  sectionPath: path,
  section: path.split(" / ").pop(),
  userAnswer,
  correctOption,
  marks: 2,
  negativeMarks: 0.5,
  timeTaken: 30,
  ...extra,
});

describe("recorded section time", () => {
  const questions = Array.from({ length: 20 }, (_, index) =>
    q("Computer Knowledge", index < 3 ? 0 : null, 0, {
      timeTaken: [10, 9, 10][index] ?? null,
    }),
  );
  const result = {
    questions,
    answeringTimeSeconds: 36,
    timeSpent: 43,
    sectionTimers: { "Computer Knowledge": 35 },
  };

  it("prefers saved section attribution over a partial answer-only sum", () => {
    expect(buildSubjectBreakdown(result)["Computer Knowledge"]).toMatchObject({
      timeSpent: 35,
      attemptedTimeSpent: 29,
    });
    expect(result.answeringTimeSeconds).toBe(36);
    expect(result.timeSpent).toBe(43);
  });

  it("honors a recorded zero and preserves legacy per-answer fallback", () => {
    for (const [sectionTimers, expected] of [
      [{ "Computer Knowledge": 0 }, 0],
      [{}, 29],
      [{ "Computer Knowledge": null }, 29],
    ]) {
      expect(
        buildSubjectBreakdown({ ...result, sectionTimers })[
          "Computer Knowledge"
        ],
      ).toMatchObject({ timeSpent: expected, attemptedTimeSpent: 29 });
    }
  });

  it("uses only the corresponding recorded total for each section", () => {
    const multi = {
      ...result,
      questions: [...questions, q("Reasoning", 0, 0, { timeTaken: 4 })],
      sectionTimers: { "Computer Knowledge": 35, Reasoning: 7 },
    };
    const breakdown = buildSubjectBreakdown(multi);
    expect(breakdown["Computer Knowledge"].timeSpent).toBe(35);
    expect(breakdown.Reasoning).toMatchObject({
      timeSpent: 7,
      attemptedTimeSpent: 4,
    });
  });
});

describe("buildSectionPathRollup", () => {
  it("rolls questions up through every path prefix", () => {
    const rows = buildSectionPathRollup({
      questions: [
        q("Paper-I / Part A / English", 0, 0),
        q("Paper-I / Part A / English", 1, 0),
        q("Paper-I / Part B / Maths", null, 0),
      ],
    });
    const byPath = Object.fromEntries(rows.map((r) => [r.path, r]));

    expect(byPath["Paper-I"]).toMatchObject({
      total: 3,
      correct: 1,
      wrong: 1,
      unattempted: 1,
      score: 1.5,
      maxScore: 6,
      depth: 0,
    });
    expect(byPath["Paper-I / Part A"]).toMatchObject({
      total: 2,
      correct: 1,
      wrong: 1,
      depth: 1,
      label: "Part A",
    });
    expect(byPath["Paper-I / Part A / English"]).toMatchObject({
      total: 2,
      depth: 2,
      label: "English",
    });
    expect(byPath["Paper-I / Part B / Maths"].total).toBe(1);
  });

  it("falls back to the section name when no path exists", () => {
    const rows = buildSectionPathRollup({
      questions: [
        {
          section: "Reasoning",
          userAnswer: 2,
          correctOption: 2,
          marks: 2,
          negativeMarks: 0.5,
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ path: "Reasoning", correct: 1, depth: 0 });
  });

  it("returns empty rows without questions", () => {
    expect(buildSectionPathRollup(null)).toEqual([]);
    expect(buildSectionPathRollup({})).toEqual([]);
  });
});

describe("buildSectionSubjectRollup", () => {
  it("crosses path prefixes with academic subjects", () => {
    const rows = buildSectionSubjectRollup({
      questions: [
        q("Paper-I / Part A / English", 0, 0, { subject: "Grammar" }),
        q("Paper-I / Part A / English", 1, 0, { subject: "Grammar" }),
        q("Paper-I / Part A / English", 0, 0, { subject: "Vocabulary" }),
      ],
    });
    const leaf = rows.filter(
      (r) => r.path === "Paper-I / Part A / English" && r.depth === 2,
    );
    expect(leaf).toHaveLength(2);
    expect(leaf.find((r) => r.subject === "Grammar")).toMatchObject({
      total: 2,
      correct: 1,
      wrong: 1,
      score: 1.5,
    });
    expect(leaf.find((r) => r.subject === "Vocabulary")).toMatchObject({
      total: 1,
      correct: 1,
    });
    const paperGrammar = rows.find(
      (r) => r.path === "Paper-I" && r.subject === "Grammar",
    );
    expect(paperGrammar.total).toBe(2);
  });
});

describe("indexed rollup preserves recorded timing precedence and row order", () => {
  it("uses exact timer before normalized key, first finite positive normalized value and parent recorded time", () => {
    const input = {
      questions: [
        q("Paper / Part A / Leaf 1", 0, 0, { timeTaken: 0, subject: "Math" }),
        q("Paper / Part A / Leaf 1", 1, 0, {
          timeTaken: 0,
          subject: "English",
        }),
        q("Paper / Part A / Leaf 2", null, 0, {
          timeTaken: 0,
          subject: "Math",
        }),
        q("Paper / Part B", 0, 0, { timeTaken: 1.25, subject: "Math" }),
      ],
      sectionTimers: {
        " paper / part a / leaf 1 ": 7,
        "Paper / Part A / Leaf 1": 5,
        "leaf 2": -1,
        " LEAF 2 ": 3,
        "Leaf 2 ": 11,
        Math: 6,
      },
      score: 3.5,
      attemptId: 501,
    };
    const path = buildSectionPathRollup(input);
    expect(path.map((row) => [row.path, row.timeSpent])).toEqual([
      ["Paper", 1.25],
      ["Paper / Part A", 8],
      ["Paper / Part A / Leaf 1", 5],
      ["Paper / Part A / Leaf 2", 3],
      ["Paper / Part B", 1.25],
    ]);
    expect(path[0]).toMatchObject({ correct: 2, wrong: 1, unattempted: 1 });
    const subject = buildSectionSubjectRollup(input);
    expect(
      subject
        .filter((row) => row.path.endsWith("Leaf 1"))
        .map((row) => [row.subject, row.timeSpent]),
    ).toEqual([
      ["Math", 6],
      ["English", 0],
    ]);
    expect(input.score).toBe(3.5);
    expect(input.attemptId).toBe(501);
  });
});
