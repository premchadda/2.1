import { jest, it, expect, beforeEach } from "@jest/globals";

const addJob = jest.fn();
const isQueueEnabled = jest.fn(() => true);
const spoolQuery = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: spoolQuery },
  }),
);
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getServicePool: () => ({ query: spoolQuery }),
}));
jest.unstable_mockModule("../infrastructure/queue/queueManager.js", () => ({
  addJob,
  isQueueEnabled,
  QUEUE_NAMES: {
    ANALYTICS: "analytics",
    LEADERBOARD: "leaderboard",
    RECOMMENDATIONS: "recommendations",
    NOTIFICATIONS: "notifications",
  },
}));
jest.unstable_mockModule("../infrastructure/events/messageBroker.js", () => ({
  messageBroker: { publishRemote: jest.fn().mockResolvedValue(null) },
}));
const { emitDomainEvent, onDomainEvent } =
  await import("../infrastructure/events/eventBus.js");

beforeEach(() => {
  jest.resetAllMocks();
  isQueueEnabled.mockReturnValue(true);
});

it("replay during broker outage neither re-spools nor re-emits", async () => {
  isQueueEnabled.mockReturnValue(false);
  const local = jest.fn();
  const unsubscribe = onDomainEvent("test_submitted", local);
  try {
    expect(
      await emitDomainEvent(
        "test_submitted",
        { userId: 42, testId: 1, attemptId: 1, score: 5, totalMarks: 10 },
        { jobId: "outbox-10", replay: true },
      ),
    ).toEqual({ queuedJobs: 0, queueEnabled: false });
    expect(addJob).not.toHaveBeenCalled();
    expect(spoolQuery).not.toHaveBeenCalled();
    expect(local).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

it("partial replay does not emit before all targets acknowledge", async () => {
  const local = jest.fn();
  const unsubscribe = onDomainEvent("test_submitted", local);
  try {
    addJob.mockImplementation(async (queue) =>
      queue === "leaderboard" ? null : { id: queue },
    );
    expect(
      await emitDomainEvent(
        "test_submitted",
        { userId: 42, testId: 1, attemptId: 1, score: 5, totalMarks: 10 },
        { jobId: "outbox-10", replay: true },
      ),
    ).toEqual({ queuedJobs: 3, queueEnabled: true });
    expect(local).not.toHaveBeenCalled();
    expect(
      addJob.mock.calls.every((call) => call[3].outboxReplay === true),
    ).toBe(true);
    addJob.mockImplementation(async (queue) => ({ id: queue }));
    expect(
      await emitDomainEvent(
        "test_submitted",
        { userId: 42, testId: 1, attemptId: 1, score: 5, totalMarks: 10 },
        { jobId: "outbox-10", replay: true },
      ),
    ).toEqual({ queuedJobs: 4, queueEnabled: true });
    expect(local).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
  }
});

it("starts independent submit queue writes together and waits for their receipts", async () => {
  const finish = [];
  addJob.mockImplementation(
    () => new Promise((resolve, reject) => finish.push({ resolve, reject })),
  );

  const pending = emitDomainEvent(
    "test_submitted",
    { userId: 42, testId: 1, attemptId: 1, score: 5, totalMarks: 10 },
    {
      jobId: "outbox-10",
    },
  );
  // Resolve the pending writes, including for the serial baseline so a failed
  // assertion does not leave unresolved asynchronous work.
  const startedTogether = addJob.mock.calls.length;
  for (let i = 0; i < 4; i += 1) {
    if (i === 1) finish[i]?.reject(new Error("queue unavailable"));
    else finish[i]?.resolve({ id: i });
    await Promise.resolve();
  }

  await expect(pending).resolves.toEqual({ queuedJobs: 3, queueEnabled: true });
  expect(startedTogether).toBe(4);
  expect(addJob.mock.calls.map(([queue]) => queue)).toEqual([
    "analytics",
    "leaderboard",
    "recommendations",
    "notifications",
  ]);
  expect(addJob.mock.calls.every((call) => call[3].jobId === "outbox-10")).toBe(
    true,
  );
});

it("spools exactly one valid partially dispatched event using the original job ID and no WS replay duplication", async () => {
  addJob.mockImplementation(async (queue) => queue === "leaderboard" ? null : { id: queue });
  const payload = { userId: 42, testId: 1, attemptId: 1, score: 5, totalMarks: 10 };
  await expect(emitDomainEvent("test_submitted", payload)).resolves.toEqual({ queuedJobs: 3, queueEnabled: true });
  expect(spoolQuery).toHaveBeenCalledTimes(1);
  const [sql, [rowId, type, raw]] = spoolQuery.mock.calls[0];
  expect(sql).toContain("ON CONFLICT (id) DO NOTHING");
  expect(type).toBe("test_submitted");
  const stored = JSON.parse(raw);
  expect(stored._outboxJobId).toBe(`outbox-${rowId}`);
  expect(stored._outboxRealtimePublished).toBe(true);
  expect(addJob.mock.calls.every(call => call[3].jobId === stored._outboxJobId)).toBe(true);
  spoolQuery.mockClear();
  isQueueEnabled.mockReturnValue(false);
  await emitDomainEvent("notification:new", { userId: 42, message: "fixture" });
  expect(spoolQuery).not.toHaveBeenCalled();
});
