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
