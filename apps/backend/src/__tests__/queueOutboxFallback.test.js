import { jest, describe, it, expect, beforeEach } from "@jest/globals";

/**
 * Regression coverage for tracker issue #93.
 *
 * When Redis is down, addJob() must never spool a "<queue>.<job>" row into
 * outbox_events: the poller validates domain-event names (no dots) and would
 * dead-letter it forever. Only a real domain-event envelope is replayable.
 */

const mockPoolQuery = jest.fn();

jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: jest.fn(),
  getRedisStatus: () => ({ enabled: false }),
  isRedisReady: () => false,
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
  }),
);

const { addJob, isQueueEnabled } =
  await import("../infrastructure/queue/queueManager.js");

describe("queue outbox fallback (#93)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("drops a raw queue job instead of spooling an unreplayable poison row", async () => {
    expect(isQueueEnabled()).toBe(false);

    const result = await addJob("analytics", "analytics.test-started", {
      userId: 1,
      testId: 2,
      attemptId: 3,
    });

    expect(result).toBeNull();
    expect(mockPoolQuery).not.toHaveBeenCalled();
  });

  it("spools a domain-event envelope as a replayable outbox row", async () => {
    mockPoolQuery.mockResolvedValue({ rows: [] });

    const envelope = {
      name: "test_started",
      payload: { userId: 1, testId: 2, attemptId: 3 },
      emittedAt: new Date().toISOString(),
    };

    await addJob("analytics", "analytics.test-started", envelope);

    expect(mockPoolQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockPoolQuery.mock.calls[0];
    expect(sql).toContain("INSERT INTO outbox_events");
    expect(params[0]).toBe("test_started");
    expect(params[0]).not.toContain(".");
    expect(JSON.parse(params[1])).toEqual(envelope.payload);
  });
});
