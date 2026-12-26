import { describe, it, expect } from "vitest";
import {
  buildTestCategoryRefs,
  recordMatchesTestCategory,
  countQuestionCategoryTabs,
  buildTestQuestionStats,
  indexFirstByEntityId,
} from "../components/questionHelpers.js";
import { idsEqual } from "../../../../shared/utils/questionHelpers.js";

const kinds = ["mock-tests", "pyp", "live-tests"];
const categories = [
  { id: 1, slug: "mock-tests" },
  { id: 2, slug: "pyp" },
  { id: 3, slug: "live-tests" },
  { id: 11, parent_id: 1, slug: "mock-subcategory" },
  { id: 22, parent_id: 2, slug: "pyp-subcategory" },
  { id: 33, parent_id: 3, slug: "live-subcategory" },
];
function reference(tests, questions) {
  const counts = {};
  for (const kind of kinds) {
    const refs = buildTestCategoryRefs(kind, categories);
    const match = (record) =>
      (kind === "live-tests" && record.isLive) ||
      recordMatchesTestCategory(record, refs);
    const total = tests
      .filter(match)
      .reduce(
        (n, t) =>
          n +
          (t.totalQuestions ||
            t.total_questions ||
            t.linked_question_count ||
            t.questions ||
            0),
        0,
      );
    counts[kind] = total > 0 ? total : questions.filter(match).length;
  }
  return counts;
}
describe("assessment scope indexing", () => {
  it("retains canonical category branch precedence, aliases, live overlap and fallback counts", () => {
    const tests = [
      { testCategoryId: 11, totalQuestions: 25, category: "pyp" },
      { category: "pyp", total_questions: 50, isLive: true },
      { test_category_id: 33, linked_question_count: 7 },
      { testCategoryId: 999, totalQuestions: 99, category: "pyp" },
    ];
    const questions = [
      { testCategoryId: 22 },
      { category: "mock-tests" },
      { category_path_ids: [11] },
      { testCategoryId: 999, category: "mock-tests" },
      { category: "live-tests", isLive: true },
    ];
    expect(
      countQuestionCategoryTabs(tests, questions, categories, kinds),
    ).toEqual(reference(tests, questions));
    expect(countQuestionCategoryTabs([], questions, categories, kinds)).toEqual(
      reference([], questions),
    );
  });
  it("normalizes numeric strings and old arrays to truthful totals", () => {
    expect(
      countQuestionCategoryTabs(
        [
          { category: "mock-tests", totalQuestions: "20" },
          { category: "mock-tests", questions: [1, 2] },
        ],
        [],
        categories,
        kinds,
      ),
    ).toMatchObject({ "mock-tests": 22 });
  });
  it("preserves first-match ID semantics for padded numerics, whitespace, missing IDs", () => {
    const rows = [
      { id: "007", name: "first" },
      { id: 7, name: "duplicate" },
      { id: " test-a " },
      { id: null },
      { id: "" },
    ];
    const find = indexFirstByEntityId(rows, (r) => r.id);
    for (const id of [
      "7",
      7,
      "007",
      "test-a",
      " test-a ",
      null,
      "",
      undefined,
      "missing",
    ])
      expect(find(id)).toEqual(rows.find((r) => idsEqual(r.id, id)));
  });
  it("fallback tally counts all available questions, without double-counting authoritative totals", () => {
    const stats = buildTestQuestionStats(
      [
        { id: 1, totalQuestions: 10 },
        { id: 2, totalQuestions: 0 },
      ],
      [
        { testId: 1, status: "active" },
        { testId: 2, status: "active" },
        { testId: 2, status: "draft" },
        { testId: 2, status: "active" },
        { testId: 3, status: "draft" },
        { testId: 3, status: "active" },
      ],
    );
    expect(stats.get("1")).toEqual({ totalCount: 10, activeCount: 10 });
    expect(stats.get("2")).toEqual({ totalCount: 3, activeCount: 2 });
    expect(stats.get("3")).toEqual({ totalCount: 2, activeCount: 1 });
  });
});
