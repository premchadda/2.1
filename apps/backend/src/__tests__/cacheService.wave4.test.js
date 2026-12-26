import {
  jest,
  describe,
  test,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
const mockExec = jest.fn();
const mockSet = jest.fn();
const mockScan = jest.fn();
const mockDel = jest.fn();
const pipeline = {
  get: jest.fn(() => pipeline),
  pttl: jest.fn(() => pipeline),
  exec: mockExec,
};
const redis = {
  pipeline: jest.fn(() => pipeline),
  set: mockSet,
  scan: mockScan,
  del: mockDel,
};
let ready = true;
jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () => redis,
  isRedisReady: () => ready,
  recordRedisSuccess: jest.fn(),
  recordRedisFailure: jest.fn(),
}));
jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { warn: jest.fn(), info: jest.fn() },
}));
const { getCache, setCache, deleteCacheByPrefix } =
  await import("../infrastructure/cache/cacheService.js");
describe("bounded response cache I/O and expiry", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    ready = true;
    mockSet.mockResolvedValue("OK");
    mockScan.mockResolvedValue(["0", []]);
    mockDel.mockResolvedValue(1);
    process.env.FILE_CACHE_ENABLED = "false";
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test("completed cold Redis reads/writes release timeout timers immediately", async () => {
    jest.useFakeTimers();
    const before = jest.getTimerCount();
    mockExec.mockResolvedValue([
      [null, JSON.stringify({ ok: true })],
      [null, 3000],
    ]);
    for (let i = 0; i < 100; i++) {
      await getCache("timer-read", String(i), 5);
      await setCache("timer-write", String(i), { ok: true }, 5);
    }
    await Promise.resolve();
    expect(jest.getTimerCount()).toBe(before);
  });

  test("near-expiry Redis entry cannot linger in L1; removed keys fail closed", async () => {
    mockExec.mockResolvedValueOnce([
      [null, '"first"'],
      [null, 0],
    ]);
    expect(await getCache("ttl-zero", "key", 90)).toBe("first");
    mockExec.mockResolvedValueOnce([
      [null, '"expired"'],
      [null, -2],
    ]);
    expect(await getCache("ttl-zero", "key", 90)).toBeNull();
    mockExec.mockResolvedValueOnce([
      [null, '"new"'],
      [null, 1000],
    ]);
    expect(await getCache("ttl-zero", "key", 90)).toBe("new");
    expect(mockExec).toHaveBeenCalledTimes(3);
    expect(await getCache("ttl-zero", "key", 90)).toBe("new");
    expect(mockExec).toHaveBeenCalledTimes(3);
  });

  test("caller TTL and millisecond Redis expiry both bound local warming", async () => {
    const clock = jest.spyOn(Date, "now").mockReturnValue(1000);
    try {
      mockExec.mockResolvedValueOnce([
        [null, '"short"'],
        [null, 250],
      ]);
      expect(await getCache("short-pttl", "key", 30)).toBe("short");
      clock.mockReturnValue(1251);
      mockExec.mockResolvedValueOnce([
        [null, null],
        [null, -2],
      ]);
      expect(await getCache("short-pttl", "key", 30)).toBeNull();
      mockExec.mockResolvedValueOnce([
        [null, '"long"'],
        [null, 90000],
      ]);
      expect(await getCache("caller-ttl", "key", 1)).toBe("long");
      clock.mockReturnValue(2252);
      mockExec.mockResolvedValueOnce([
        [null, null],
        [null, -2],
      ]);
      expect(await getCache("caller-ttl", "key", 1)).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  test("prefix invalidation clears L1 immediately even if Redis scan fails", async () => {
    await setCache("scan-failure", "one", { stale: true });
    mockScan.mockRejectedValueOnce(new Error("offline"));
    await expect(deleteCacheByPrefix("scan-failure")).rejects.toThrow(
      "offline",
    );
    ready = false;
    expect(await getCache("scan-failure", "one")).toBeNull();
  });

  test("prefix invalidation deletes Redis scan results in bounded batches", async () => {
    mockScan.mockResolvedValueOnce([
      "0",
      Array.from({ length: 250 }, (_, i) => `bounded:${i}`),
    ]);
    mockDel.mockImplementation(async (...keys) => keys.length);
    expect(await deleteCacheByPrefix("bounded")).toBe(250);
    expect(mockDel.mock.calls.map((args) => args.length)).toEqual([
      100, 100, 50,
    ]);
  });
});
