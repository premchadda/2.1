import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
import { randomUUID } from "node:crypto";

const query = jest.fn();
const emitDomainEvent = jest.fn();
const connect = jest.fn();
const release = jest.fn();
const isRedisReady = jest.fn();
const isQueueEnabled = jest.fn();
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getServicePool: () => ({ connect }),
  applyServiceGucs: async () => {},
}));
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({ pool: {} }),
);
jest.unstable_mockModule(
  "../modules/attempts/attemptCleaner.service.js",
  () => ({ sweepStaleAttempts: jest.fn() }),
);
jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  isRedisReady,
}));
jest.unstable_mockModule("../infrastructure/queue/queueManager.js", () => ({
  initQueues: isQueueEnabled,
  isQueueEnabled,
}));
jest.unstable_mockModule("../infrastructure/events/eventBus.js", () => ({
  emitDomainEvent,
  validateDomainEvent: () => true,
  getEventQueueMap: () => ({
    scheduled_reminder_email: [{ queue: "notifications" }],
  }),
}));
const { pollOutboxOnce, startOutboxPoller, stopOutboxPoller } =
  await import("../infrastructure/queue/outboxPoller.js");

function makeRows(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: randomUUID(),
    event_type: "scheduled_reminder_email",
    event_version: 1,
    payload: {
      source: "scheduler",
      userId: i + 1,
      notificationUuid: randomUUID(),
    },
    retry_count: 0,
    claim_token: "2026-12-25 20:00:00.123456+00",
  }));
}

describe("outbox bounded and fenced replay", () => {
  beforeEach(() => {
    jest.resetAllMocks();
    isRedisReady.mockReturnValue(true);
    isQueueEnabled.mockReturnValue(true);
    connect.mockResolvedValue({ query, release });
    emitDomainEvent.mockResolvedValue({ queueEnabled: true, queuedJobs: 1 });
  });
  afterEach(() => {
    stopOutboxPoller();
    jest.useRealTimers();
  });

  it("claims 100 rows and acknowledges in five fenced updates outside delivery I/O", async () => {
    const rows = makeRows(100);
    rows[1].payload = { source: "invalid" };
    rows[2].retry_count = 4;
    let inFlight = 0;
    let maxInFlight = 0;
    let transactions = 0;
    const finalized = [];
    query.mockImplementation(async (sql, args) => {
      if (sql === "BEGIN") transactions++;
      if (sql === "COMMIT") transactions--;
      if (sql.includes("WITH claimed AS")) return { rows };
      if (sql.includes("jsonb_to_recordset")) {
        expect(sql).toContain("o.status = 'processing'");
        expect(sql).toContain(
          "o.processed_at = result.claim_token::timestamptz",
        );
        const results = JSON.parse(args[0]);
        expect(results).toHaveLength(20);
        finalized.push(...results);
        return {
          rowCount: results.length,
          rows: results.map(({ status }) => ({ status })),
        };
      }
      return { rows: [] };
    });
    emitDomainEvent.mockImplementation(async (type, payload, opts) => {
      expect(transactions).toBe(0);
      expect(opts.replay).toBe(true);
      expect(opts.jobId).toBe(`outbox-${rows[payload.userId - 1].id}`);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight--;
      return {
        queueEnabled: true,
        queuedJobs: [3, 4].includes(payload.userId) ? 0 : 1,
      };
    });
    expect(await pollOutboxOnce()).toEqual({
      claimed: 100,
      processed: 97,
      pending: 1,
      deadLetter: 2,
    });
    expect(finalized).toHaveLength(100);
    expect(finalized.map((row) => row.id)).toEqual(rows.map((row) => row.id));
    expect(finalized[1].status).toBe("dead_letter");
    expect(finalized[2].status).toBe("dead_letter");
    expect(finalized[3].status).toBe("pending");
    expect(finalized[3].retry_count).toBe(1);
    expect(
      finalized.every((row) => row.claim_token === rows[0].claim_token),
    ).toBe(true);
    expect(maxInFlight).toBe(5);
    expect(connect).toHaveBeenCalledTimes(6);
    expect(release).toHaveBeenCalledTimes(6);
    expect(
      query.mock.calls.filter(([sql]) => sql.includes("jsonb_to_recordset")),
    ).toHaveLength(5);
    expect(emitDomainEvent).toHaveBeenCalledTimes(99);
  });

  it("does not claim or burn retries during a known broker outage", async () => {
    isRedisReady.mockReturnValue(false);
    expect(await pollOutboxOnce()).toEqual({
      claimed: 0,
      skipped: "broker_unavailable",
    });
    expect(connect).not.toHaveBeenCalled();
  });

  it("returns unstarted rows to pending without consuming a retry", async () => {
    const rows = makeRows(6);
    let stopped = false;
    const finalized = [];
    query.mockImplementation(async (sql, args) => {
      if (sql.includes("WITH claimed AS")) return { rows };
      if (sql.includes("jsonb_to_recordset")) {
        const results = JSON.parse(args[0]);
        finalized.push(...results);
        return {
          rowCount: results.length,
          rows: results.map(({ status }) => ({ status })),
        };
      }
      return { rows: [] };
    });
    emitDomainEvent.mockImplementation(async () => {
      stopped = true;
      return { queueEnabled: true, queuedJobs: 1 };
    });
    const result = await pollOutboxOnce({ stopRequested: () => stopped });
    expect(result.processed + result.pending).toBe(6);
    expect(
      finalized
        .filter((row) => row.status === "pending")
        .every((row) => row.retry_count === 0),
    ).toBe(true);
  });

  it("keeps polling after an empty claim", async () => {
    jest.useFakeTimers();
    query.mockResolvedValue({ rows: [] });
    startOutboxPoller(100);
    await jest.advanceTimersByTimeAsync(100);
    const firstCalls = connect.mock.calls.length;
    expect(firstCalls).toBe(1);
    await jest.advanceTimersByTimeAsync(100);
    expect(connect).toHaveBeenCalledTimes(2);
  });
});
