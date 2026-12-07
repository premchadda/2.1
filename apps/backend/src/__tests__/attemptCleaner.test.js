import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();
const mockConnect = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      connect: (...args) => mockConnect(...args),
      query: jest.fn(),
    },
  }),
);

const { sweepStaleAttempts, STALE_ATTEMPT_SWEEP_SQL } =
  await import("../modules/attempts/attemptCleaner.service.js");

describe("Attempt cleaner (#76)", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  it("abandons stale attempts with a terminal non-completed status", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [{ id: 11 }, { id: 12 }] });

    const abandoned = await sweepStaleAttempts();

    expect(abandoned).toBe(2);
    const [sql, params] = mockClientQuery.mock.calls[0];
    expect(sql).toContain("status = 'abandoned'");
    expect(sql).toContain("is_completed = false");
    expect(sql).toContain("submitted_at = NULL");
    expect(sql).not.toContain("status = 'completed'");
    expect(sql).not.toContain("is_completed = true");
    expect(params).toEqual([500]);
    expect(mockClientRelease).toHaveBeenCalledTimes(1);
  });

  it("keeps the 30-minute in-progress and 24-hour paused thresholds", () => {
    expect(STALE_ATTEMPT_SWEEP_SQL).toContain("INTERVAL '30 minutes'");
    expect(STALE_ATTEMPT_SWEEP_SQL).toContain("INTERVAL '24 hours'");
    expect(STALE_ATTEMPT_SWEEP_SQL).toContain("FOR UPDATE SKIP LOCKED");
  });

  it("does not release a caller-owned client and respects the sweep limit", async () => {
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [] }),
      release: jest.fn(),
    };

    const abandoned = await sweepStaleAttempts({ client, limit: 25 });

    expect(abandoned).toBe(0);
    expect(client.query.mock.calls[0][1]).toEqual([25]);
    expect(client.release).not.toHaveBeenCalled();
    expect(mockConnect).not.toHaveBeenCalled();
  });
});
