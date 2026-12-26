import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockPoolQuery = jest.fn();
const mockWebPoolQuery = jest.fn();

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getServicePool: () => ({ query: (...args) => mockPoolQuery(...args) }),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockWebPoolQuery(...args) },
  }),
);

const { isUnavailableRecipient, isUnavailableCompletedAttempt } = await import("../worker/recipientGuard.js");

describe("Background job recipient guard (#78)", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  it("treats a soft-deleted or inactive user as unavailable", async () => {
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });

    await expect(isUnavailableRecipient({ userId: 42 })).resolves.toBe(true);

    const [sql, params] = mockPoolQuery.mock.calls[0];
    expect(sql).toContain("is_active=true");
    expect(sql).toContain("COALESCE(is_deleted,false)=false");
    expect(sql).toContain("deleted_at IS NULL");
    expect(params).toEqual(["42", null]);
    expect(mockWebPoolQuery).not.toHaveBeenCalled();
  });

  it("allows an active, non-deleted user", async () => {
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });

    await expect(isUnavailableRecipient({ userId: 7 })).resolves.toBe(false);
  });

  it("resolves email-only recipients by email", async () => {
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ "?column?": 1 }] });

    await expect(
      isUnavailableRecipient({ email: "student@example.com" }),
    ).resolves.toBe(false);

    expect(mockPoolQuery.mock.calls[0][1]).toEqual([
      null,
      "student@example.com",
    ]);
  });

  it("does not query when the payload has no recipient identifier", async () => {
    await expect(isUnavailableRecipient({ testId: 5 })).resolves.toBe(false);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });
});

describe("Post-submit leaderboard job scope", () => {
  beforeEach(() => jest.resetAllMocks());
  it("rejects missing IDs without a privileged database read", async () => {
    expect(await isUnavailableCompletedAttempt({ userId: 1, testId: 2 })).toBe(true);
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });
  it("validates only the exact completed attempt, owner and test", async () => {
    mockPoolQuery.mockResolvedValueOnce({ rows: [{ id: 1 }] });
    expect(await isUnavailableCompletedAttempt({ userId: 5, testId: 7, attemptId: 9 })).toBe(false);
    const [sql, params] = mockPoolQuery.mock.calls[0];
    expect(sql).toContain("a.id = $1 AND a.user_id = $2 AND a.test_id = $3");
    expect(sql).toContain("NOT IN ('abandoned', 'expired', 'revoked')");
    expect(sql).toContain("u.deleted_at IS NULL");
    expect(params).toEqual([9, 5, 7]);
    mockPoolQuery.mockResolvedValueOnce({ rows: [] });
    expect(await isUnavailableCompletedAttempt({ userId: 6, testId: 7, attemptId: 9 })).toBe(true);
    expect(mockWebPoolQuery).not.toHaveBeenCalled();
  });
});
