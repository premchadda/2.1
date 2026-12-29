import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockFindById = jest.fn();
const mockFind = jest.fn();
const mockPoolQuery = jest.fn();
const mockPoolConnect = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      findById: (...args) => mockFindById(...args),
      find: (...args) => mockFind(...args),
      toCamel: (row) => row,
    },
    pool: {
      query: (...args) => mockPoolQuery(...args),
      connect: (...args) => mockPoolConnect(...args),
    },
  }),
);

jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { warn: jest.fn(), error: jest.fn(), info: jest.fn() },
}));

const { processTestSubmissionAnalytics, isCompletedAttemptRecord } =
  await import("../services/core/analyticsService.js");

describe("Attempt analytics eligibility (#76)", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it.each(["abandoned", "expired", "revoked"])(
    "never treats a %s attempt as completed, even with is_completed set",
    (status) => {
      expect(isCompletedAttemptRecord({ status, is_completed: true })).toBe(
        false,
      );
    },
  );

  it("accepts submitted and completed attempts", () => {
    expect(isCompletedAttemptRecord({ status: "submitted" })).toBe(true);
    expect(
      isCompletedAttemptRecord({ status: "completed", isCompleted: true }),
    ).toBe(true);
  });

  it("refuses to process a queued analytics job for an abandoned attempt", async () => {
    mockFindById.mockResolvedValueOnce({
      id: 5,
      userId: 1,
      testId: 2,
      status: "abandoned",
      isCompleted: false,
    });

    const result = await processTestSubmissionAnalytics({
      userId: 1,
      testId: 2,
      attemptId: 5,
    });

    expect(result).toEqual({
      processed: false,
      reason: "attempt_not_found",
    });
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { id: 7, userId: 99, testId: 2, status: "completed" },
    { id: 7, userId: 1, testId: 99, status: "completed" },
    { id: 8, userId: 1, testId: 2, status: "completed" },
  ])(
    "refuses missing or mismatched explicit historical attempt IDs",
    async (record) => {
      mockFindById.mockResolvedValueOnce(record);
      const result = await processTestSubmissionAnalytics({
        userId: 1,
        testId: 2,
        attemptId: 7,
      });
      expect(result).toEqual({ processed: false, reason: "attempt_not_found" });
      expect(mockFind).not.toHaveBeenCalled();
      expect(mockPoolConnect).not.toHaveBeenCalled();
    },
  );

  it("does not choose an arbitrary historical attempt when event identity is missing", async () => {
    mockFind.mockResolvedValueOnce(
      [7, 8].map((id) => ({ id, userId: 1, testId: 2, status: "completed" })),
    );
    expect(
      await processTestSubmissionAnalytics({ userId: 1, testId: 2 }),
    ).toEqual({ processed: false, reason: "attempt_not_found" });
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });

  it("refuses a revoked attempt that still carries is_completed", async () => {
    mockFindById.mockResolvedValueOnce({
      id: 6,
      userId: 1,
      testId: 2,
      status: "revoked",
      is_completed: true,
    });

    const result = await processTestSubmissionAnalytics({
      userId: 1,
      testId: 2,
      attemptId: 6,
    });

    expect(result).toEqual({
      processed: false,
      reason: "attempt_not_found",
    });
    expect(mockPoolConnect).not.toHaveBeenCalled();
  });
});

describe("Daily attempt activity", () => {
  it("aggregates all completed attempts by IST submission day, not just the recent page", async () => {
    const { buildDailyAttemptActivity } =
      await import("../shared/utils/attempt-utils.js");
    const valid = {
      status: "completed",
      submittedAt: "2026-12-11T18:30:00Z",
      correct: 4,
      wrong: 2,
      skipped: 8,
      timeSpent: 90,
      score: 3,
      totalMarks: 10,
    };
    const rows = Array.from({ length: 51 }, () => ({ ...valid }));
    rows.push(
      {
        ...valid,
        submittedAt: "2026-12-11T18:29:59Z",
        score: 1,
        totalMarks: 2,
        timeSpent: 0,
        total_time_spent: 21,
      },
      {
        ...valid,
        submittedAt: "2026-12-11T19:00:00Z",
        score: 1,
        totalMarks: 2,
        timeSpent: 0,
      },
      { ...valid, status: "revoked", isCompleted: true },
      { ...valid, is_deleted: true },
      { ...valid, status: "in_progress", isCompleted: true },
      { ...valid, submittedAt: null, createdAt: "2026-12-11T19:00:00Z" },
      { ...valid, submittedAt: "2026-11-01T17:00:00Z" },
    );
    const days = buildDailyAttemptActivity(
      rows,
      new Date("2026-12-11T20:00:00Z"),
    );
    expect(days).toHaveLength(30);
    expect(days[0].date).toBe("2026-11-13");
    expect(days.at(-1)).toEqual({
      date: "2026-12-12",
      attempts: 52,
      questions: 312,
      correct: 208,
      wrong: 104,
      answeredAttempts: 52,
      accuracy: 66.7,
      timeSeconds: 4590,
      timedAttempts: 51,
      scoredAttempts: 52,
      scorePercent: 30.4,
    });
    expect(days.at(-2)).toMatchObject({
      date: "2026-12-11",
      attempts: 1,
      questions: 6,
      timeSeconds: 21,
      scorePercent: 50,
    });
  });

  it("keeps unrecorded time and scores distinct from zero activity and accepts a negative score", async () => {
    const { buildDailyAttemptActivity } =
      await import("../shared/utils/attempt-utils.js");
    const days = buildDailyAttemptActivity(
      [
        {
          status: "submitted",
          submitted_at: "2026-12-10T12:00:00Z",
          score: -1,
          total_marks: 10,
        },
        {
          is_completed: true,
          submitted_at: "2026-12-11T12:00:00Z",
          score: null,
          total_marks: 100,
          time_spent: 0,
        },
      ],
      new Date("2026-12-12T12:00:00Z"),
    );
    expect(days.at(-3)).toMatchObject({
      attempts: 1,
      scorePercent: -10,
      timeSeconds: null,
    });
    expect(days.at(-2)).toMatchObject({
      attempts: 1,
      scorePercent: null,
      timeSeconds: null,
    });
    expect(days.at(-1)).toMatchObject({
      attempts: 0,
      scorePercent: null,
      timeSeconds: 0,
    });
  });
});

describe("All-time preparation overview", () => {
  it("aggregates uncapped historical submissions, respects IST shift boundaries and recorded metric coverage", async () => {
    const { buildAttemptOverview } =
      await import("../shared/utils/attempt-utils.js");
    const row = {
      status: "completed",
      correct: 1,
      wrong: 2,
      score: 12,
      totalMarks: 20,
      timeSpent: 5,
    };
    const morning = { ...row, submittedAt: "2026-12-11T22:30:00Z" }; // 04:00 IST
    const rows = Array.from({ length: 1001 }, () => ({ ...morning }));
    rows.push(
      { ...row, submittedAt: "2026-12-12T04:30:00Z" }, // 10:00 IST
      { ...row, submittedAt: "2026-12-12T10:30:00Z" }, // 16:00 IST
      { ...row, submittedAt: "2026-12-12T16:30:00Z" }, // 22:00 IST
      { ...row, submittedAt: "2026-12-12T22:29:59Z" }, // 03:59:59 IST
      { status: "submitted", submittedAt: null, score: null, totalMarks: null },
      { ...row, status: "revoked", isCompleted: true },
      { ...row, is_deleted: true },
      { ...row, status: "in_progress", isCompleted: true },
    );
    const result = buildAttemptOverview(rows);
    expect(result).toMatchObject({
      totalAttempts: 1006,
      scoredAttempts: 1005,
      averageScorePercent: 60,
      totalTimeSeconds: 5025,
      timedAttempts: 1005,
      undatedAttempts: 1,
      focusBuckets: [
        { id: "morning", attempts: 1001, accuracy: 33.3 },
        { id: "afternoon", attempts: 1, accuracy: 33.3 },
        { id: "evening", attempts: 1, accuracy: 33.3 },
        { id: "night", attempts: 2, accuracy: 33.3 },
      ],
    });
  });

  it("does not invent time, normalized marks or answer accuracy for unmeasured attempts", async () => {
    const { buildAttemptOverview, buildDailyAttemptActivity } =
      await import("../shared/utils/attempt-utils.js");
    const rows = [
      {
        status: "submitted",
        submittedAt: "2026-12-12T01:00:00Z",
        score: null,
        totalMarks: 20,
        timeSpent: 0,
      },
    ];
    expect(buildAttemptOverview(rows)).toMatchObject({
      totalAttempts: 1,
      averageScorePercent: null,
      totalTimeSeconds: null,
      scoredAttempts: 0,
      timedAttempts: 0,
      focusBuckets: [
        { id: "morning", attempts: 1, accuracy: null },
        { attempts: 0 },
        { attempts: 0 },
        { attempts: 0 },
      ],
    });
    expect(
      buildDailyAttemptActivity(rows, new Date("2026-12-12T05:00:00Z")).at(-1),
    ).toMatchObject({
      attempts: 1,
      questions: null,
      accuracy: null,
      timeSeconds: null,
    });
  });
});
