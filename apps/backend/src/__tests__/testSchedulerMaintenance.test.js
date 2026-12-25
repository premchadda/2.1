import { beforeEach, describe, expect, it, jest } from "@jest/globals";

const run = jest.fn().mockResolvedValue(undefined);
const set = jest.fn();
const evaluate = jest.fn();
let redis;
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {},
  }),
);
jest.unstable_mockModule("../services/core/testStateMachine.js", () => ({
  testStateMachine: {},
}));
jest.unstable_mockModule("../services/core/maintenance.js", () => ({
  runDatabaseMaintenance: (...args) => run(...args),
}));
jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () => redis,
}));
const { runScheduledMaintenance } =
  await import("../services/core/testScheduler.js");

describe("scheduled maintenance lock", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    redis = { set, eval: evaluate };
    set.mockResolvedValue("OK");
    evaluate.mockResolvedValue(1);
  });
  it("uses a separate owner-token lock and releases only its own token", async () => {
    await runScheduledMaintenance();
    expect(run).toHaveBeenCalledTimes(1);
    const [key, token] = set.mock.calls[0];
    expect(key).toBe("scheduler:daily-maintenance:lock");
    expect(set).toHaveBeenCalledWith(key, token, "PX", 600000, "NX");
    expect(evaluate).toHaveBeenCalledWith(
      expect.stringContaining("== ARGV[1]"),
      1,
      key,
      token,
    );
  });
  it("does not run when another replica has the lock", async () => {
    set.mockResolvedValueOnce(null);
    await runScheduledMaintenance();
    expect(run).not.toHaveBeenCalled();
    expect(evaluate).not.toHaveBeenCalled();
  });
  it("prevents local overlap when Redis is unavailable", async () => {
    redis = null;
    let finish;
    run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const first = runScheduledMaintenance();
    await runScheduledMaintenance();
    expect(run).toHaveBeenCalledTimes(1);
    finish();
    await first;
  });
});
