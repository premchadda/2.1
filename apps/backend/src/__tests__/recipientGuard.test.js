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

const { isUnavailableRecipient } = await import("../worker/recipientGuard.js");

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
