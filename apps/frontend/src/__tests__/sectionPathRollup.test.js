import { describe, it, expect } from "vitest";
import {
  buildSectionPathRollup,
  buildSectionSubjectRollup,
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
