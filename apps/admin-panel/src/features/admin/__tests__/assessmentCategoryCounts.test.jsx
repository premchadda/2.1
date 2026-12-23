import { describe, expect, it } from "vitest";
import { getTestCategoryTabCounts } from "../assessments-quizzes/TestsManager";

describe("Assessment category count computation", () => {
  it("retains descendant, legacy label, mixed membership, and explicit live counts", () => {
    const flat = [
      { id: 1, slug: "mock-tests", name: "Mock Tests" },
      { id: 2, parentId: 1, slug: "full", name: "Full tests" },
      { id: 3, parent_id: 2, slug: "timed" },
      { id: 4, slug: "live-tests" },
      { id: 5, parentId: 4, slug: "weekend" },
      { id: 6, slug: "pyps" },
      { id: 7, parentId: 6, slug: "year-2025" },
      { id: 8, slug: "quizzes" },
    ];
    const tests = [
      { testCategoryId: 3 },
      { category_name: "Full tests" },
      { test_category_id: 5 },
      { isLive: true, category: "mock-tests" },
      { testCategoryId: 7 },
      { testCategoryId: 8 },
      { testCategoryId: 999, category: "quizzes" },
      {},
    ];
    expect(getTestCategoryTabCounts(tests, flat)).toEqual({
      "mock-tests": 3,
      pyp: 1,
      "live-tests": 2,
    });
    expect(getTestCategoryTabCounts([], flat)).toEqual({
      "mock-tests": 0,
      pyp: 0,
      "live-tests": 0,
    });
  });
});
