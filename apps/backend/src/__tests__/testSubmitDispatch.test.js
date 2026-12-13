import { jest, it, expect } from "@jest/globals";

const addJob = jest.fn();
jest.unstable_mockModule("../infrastructure/queue/queueManager.js", () => ({
  addJob,
  isQueueEnabled: () => true,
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
const { emitDomainEvent } =
  await import("../infrastructure/events/eventBus.js");

it("starts independent submit queue writes together and waits for their receipts", async () => {
  const finish = [];
  addJob.mockImplementation(
    () => new Promise((resolve, reject) => finish.push({ resolve, reject })),
  );

  const pending = emitDomainEvent(
    "test_submitted",
    { userId: 42 },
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
