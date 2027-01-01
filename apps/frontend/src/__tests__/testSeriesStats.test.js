import { describe, expect, it } from "vitest";
import {
  getSeriesCompletedCount,
  getSeriesTestStats,
  testBelongsToSeries,
} from "../shared/lib/testSeriesStats.js";

const tier1 = { id: 1, slug: "ssc-cgl-2026", examId: 99 };
const tier2 = { id: 33, slug: "ssc-cgl-2026-tier-2", examId: 99 };
const makeTest = (id, seriesId, extra = {}) => ({
  id,
  seriesId,
  examId: 99,
  status: "published",
  isActive: true,
  ...extra,
});

describe("public series inventory", () => {
  it("never joins two series merely because they share an exam identity", () => {
    expect(testBelongsToSeries(makeTest(1, 1), tier1)).toBe(true);
    expect(testBelongsToSeries(makeTest(1, 1), tier2)).toBe(false);
    expect(testBelongsToSeries({ examId: 99 }, tier1)).toBe(false);
    expect(testBelongsToSeries({ seriesId: 99 }, tier1)).toBe(false);
    expect(
      testBelongsToSeries({ seriesSlug: "ssc-cgl-2026-tier-2" }, tier2),
    ).toBe(true);
  });

  it("keeps complete backend totals and category counts when catalog pages are partial or stale", () => {
    const t1 = {
      ...tier1,
      permanentTests: 295,
      total_tests: 300,
      freeTests: 0,
      free_tests: 3,
      testCounts: {
        PYPs: 213,
        "Full Mock Tests": 42,
        Sectional: 40,
        Quizzes: 5,
      },
    };
    const rows = [
      ...Array.from({ length: 400 }, (_, i) => makeTest(i + 1, 1)),
      ...Array.from({ length: 63 }, (_, i) => makeTest(i + 1000, 33)),
    ];
    expect(getSeriesTestStats(t1, rows)).toMatchObject({
      totalTests: 295,
      total_tests: 295,
      freeTests: 0,
      free_tests: 0,
      testCounts: { PYPs: 213, "Full Mock Tests": 42, Sectional: 40 },
    });
    expect(getSeriesTestStats(t1, rows.slice(0, 4))).toMatchObject({
      totalTests: 295,
      freeTests: 0,
      testCounts: { PYPs: 213, "Full Mock Tests": 42, Sectional: 40 },
    });
    expect(
      getSeriesTestStats({ ...tier2, totalTests: 63 }, rows).totalTests,
    ).toBe(63);
  });

  it("preserves authoritative zero instead of inferring a positive count", () => {
    expect(
      getSeriesTestStats(
        { ...tier1, totalTests: 0, freeTests: 0, testCounts: {} },
        [makeTest(1, 1, { type: "Free" })],
      ),
    ).toMatchObject({ totalTests: 0, freeTests: 0, testCounts: {} });
  });

  it("counts only unique published permanent rows and accurately separates access and transient categories", () => {
    const rows = [
      makeTest(1, 1, { type: "Pro", isPro: false, subCategory: "Full Mock" }),
      makeTest(2, 1, { type: "Free", isPro: true, subCategory: "Full Mock" }),
      makeTest(3, 1, {
        catalogKind: "pyp",
        year: 2024,
        contentPath: "file.json",
        is_pro: true,
      }),
      makeTest(3, 1, {
        catalogKind: "pyp",
        year: 2024,
        contentPath: "file.json",
        is_pro: true,
      }),
      makeTest(4, 1, { catalogKind: "live", type: "Free" }),
      makeTest(5, 1, { catalogKind: "quiz", isLive: true, type: "Free" }),
      makeTest(6, 1, { status: "draft" }),
      makeTest(7, 1, { is_active: false }),
      makeTest(8, 1, { is_deleted: true }),
      makeTest(9, 1, { status: "archived" }),
      makeTest(10, 33),
      makeTest(11, 1, { isPublic: false }),
      makeTest(12, 1, { status: "inactive" }),
      makeTest(13, 1, { isDeleted: true }),
    ];
    const stats = getSeriesTestStats(tier1, rows);
    expect(stats).toMatchObject({
      totalTests: 3,
      freeTests: 1,
      testCounts: {
        "Previous Year Papers (2024)": 1,
        "Full Mock Tests": 2,
      },
    });
  });

  it("does not let category live/quiz counts inflate a legacy fallback permanent total", () => {
    const stats = getSeriesTestStats({
      ...tier1,
      testCounts: {
        "Full Mock Tests": 3,
        "Previous Year Papers": 2,
        "Live Tests": 1,
        "Speed & Topic Quizzes": 5,
      },
    });
    expect(stats.totalTests).toBe(5);
    expect(stats.testCounts).toEqual({
      "Full Mock Tests": 3,
      "Previous Year Papers": 2,
    });
    expect(stats.testTypes).toEqual([
      "Full Mock Tests",
      "Previous Year Papers",
    ]);
  });
});

describe("current permanent series progress", () => {
  it("uses an authoritative completed count even if it is zero", () => {
    const attempts = [{ testId: 7, seriesId: 1, type: "mock" }];
    expect(
      getSeriesCompletedCount(
        { ...tier1, permanentCompletedTests: 0 },
        attempts,
      ),
    ).toBe(0);
    expect(
      getSeriesCompletedCount(
        { ...tier1, permanentCompletedTests: 21 },
        attempts,
      ),
    ).toBe(21);
  });

  it("requires live catalog eligibility for attempts outside the loaded sample", () => {
    const attempts = [
      { testId: 80, seriesId: 1, status: "completed" },
      {
        testId: 81,
        seriesId: 1,
        status: "completed",
        catalogProgressEligible: false,
      },
      {
        testId: 82,
        seriesId: 1,
        status: "completed",
        catalogProgressEligible: true,
      },
    ];
    expect(getSeriesCompletedCount(tier1, attempts, [])).toBe(1);
  });

  it("keeps historical quiz/live/retired attempts out of the current catalog progress without removing their history", () => {
    const attempts = [
      { testId: 1, seriesId: 1, type: "mock" },
      { testId: 1, seriesId: 1, type: "mock", isReattempt: true },
      { testId: 2, seriesId: 1, type: "quiz" },
      { testId: 3, seriesId: 1, isLive: true },
      { testId: 4, seriesId: 1, type: "mock" },
      { testId: 5, seriesId: 33, type: "mock" },
      { testId: 6, seriesId: 1, type: "mock", status: "in_progress" },
    ];
    const catalog = [
      makeTest(1, 1),
      makeTest(2, 1, { catalogKind: "quiz" }),
      makeTest(3, 1, { catalogKind: "live" }),
      makeTest(4, 1, { status: "archived" }),
      makeTest(5, 33),
      makeTest(6, 1),
    ];
    expect(getSeriesCompletedCount(tier1, attempts, catalog)).toBe(1);
    expect(getSeriesCompletedCount(tier2, attempts, catalog)).toBe(1);
    expect(attempts).toHaveLength(7);
  });
});
