import http from "node:http";
import zlib from "node:zlib";
import {
  describe,
  it,
  expect,
  jest,
  beforeEach,
  afterEach,
} from "@jest/globals";
import express from "express";

const mockScan = jest.fn();
const mockDel = jest.fn();
const mockIsRedisReady = jest.fn(() => false);
const mockGetRedisClient = jest.fn(() => null);

jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: mockGetRedisClient,
  isRedisReady: mockIsRedisReady,
  recordRedisFailure: jest.fn(),
  recordRedisSuccess: jest.fn(),
}));

const { setCache, getCache, clearAllCaches } =
  await import("../infrastructure/cache/cacheService.js");
const { default: compressionMiddleware } =
  await import("../middleware/compression.js");
const { validateDomainEvent, EVENT_VERSION } =
  await import("../infrastructure/events/eventSchemas.js");

const rawGet = (port, path, headers = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path, method: "GET", headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });

describe("Wave A backend hardening & OSS upgrades", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsRedisReady.mockReturnValue(false);
    mockGetRedisClient.mockReturnValue(null);
  });

  afterEach(async () => {
    mockIsRedisReady.mockReturnValue(false);
    mockGetRedisClient.mockReturnValue(null);
    await clearAllCaches();
  });

  it("BE-01: clearAllCaches deletes app cache prefixes and preserves bull/rl/sess/socket keys", async () => {
    const store = new Map([
      ["admin-stats:u:1:/api/admin/stats", "cached"],
      ["public-settings:global:/api/settings", "cached"],
      ["res:public:home", "cached"],
      ["bull:jobs:1", "queue-job"],
      ["rl:ip:1", "rate-limit"],
      ["sess:abc", "user-session"],
      ["socket.io#/#", "ws-adapter"],
      ["scheduler:lock", "lock"],
    ]);

    mockIsRedisReady.mockReturnValue(true);
    mockScan.mockImplementation(async (_cursor, _match, pattern) => {
      const prefix = pattern.slice(0, -1);
      return ["0", [...store.keys()].filter((k) => k.startsWith(prefix))];
    });
    mockDel.mockImplementation(async (...keys) => {
      let deleted = 0;
      for (const k of keys) if (store.delete(k)) deleted++;
      return deleted;
    });
    mockGetRedisClient.mockReturnValue({ scan: mockScan, del: mockDel });

    await clearAllCaches();

    // App caches cleared
    expect(store.has("admin-stats:u:1:/api/admin/stats")).toBe(false);
    expect(store.has("public-settings:global:/api/settings")).toBe(false);
    expect(store.has("res:public:home")).toBe(false);
    // Shared Redis infrastructure keys untouched
    expect(store.get("bull:jobs:1")).toBe("queue-job");
    expect(store.get("rl:ip:1")).toBe("rate-limit");
    expect(store.get("sess:abc")).toBe("user-session");
    expect(store.get("socket.io#/#")).toBe("ws-adapter");
    expect(store.get("scheduler:lock")).toBe("lock");
    expect(mockScan.mock.calls.every((c) => c[2] !== "*")).toBe(true);
  });

  it("LRU: L1 Map promotes hits so least-recently-used key (not oldest-inserted) is evicted", async () => {
    for (let i = 0; i < 1000; i++) {
      await setCache("lru-test", `k${i}`, i, 300);
    }
    // Promote k0 to MRU; k1 is now the least-recently-used entry.
    expect(await getCache("lru-test", "k0")).toBe(0);
    // Inserting 1001st entry must evict k1, keeping k0.
    await setCache("lru-test", "k1000", 1000, 300);
    expect(await getCache("lru-test", "k0")).toBe(0);
    expect(await getCache("lru-test", "k1")).toBeNull();
    expect(await getCache("lru-test", "k1000")).toBe(1000);
  });

  it("Zod z.compile(): validateDomainEvent accepts valid events and rejects invalid payloads", () => {
    const valid = validateDomainEvent("test_submitted", {
      userId: 42,
      testId: 7,
      attemptId: 99,
      score: 14.5,
      totalMarks: 20,
    });
    expect(valid.eventVersion).toBe(EVENT_VERSION);
    expect(valid.payload.source).toBe("api");
    expect(() =>
      validateDomainEvent("test_submitted", {
        userId: 42,
        testId: 7,
        attemptId: 99,
        score: 14.5,
        totalMarks: -5,
      }),
    ).toThrow(/Invalid payload/);
  });

  it("Compression: negotiates zstd-1, br-4, gzip-4 and respects threshold, SSE, no-transform, q=0", async () => {
    const bigPayload = JSON.stringify({
      ok: true,
      items: Array.from({ length: 80 }, (_, i) => ({
        id: i,
        text: "Quantitative Aptitude Question Number " + i,
      })),
    });
    const app = express();
    app.use(compressionMiddleware);
    app.get("/big", (_req, res) =>
      res.type("application/json").send(bigPayload),
    );
    app.get("/small", (_req, res) => res.json({ ok: true }));
    app.get("/sse", (_req, res) => {
      res.setHeader("Content-Type", "text/event-stream");
      res.write(`data: ${bigPayload}\n\n`);
      res.end();
    });
    app.get("/no-transform", (_req, res) => {
      res.setHeader("Cache-Control", "no-transform");
      res.type("application/json").send(bigPayload);
    });
    app.get("/stream", (_req, res) => {
      res.setHeader("Content-Type", "application/json");
      const mid = Math.floor(bigPayload.length / 2);
      res.write(bigPayload.slice(0, mid));
      res.end(bigPayload.slice(mid));
    });

    const server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = server.address().port;
    try {
      // zstd-1 (Node 24)
      const zstdRes = await rawGet(port, "/big", {
        "accept-encoding": "zstd, br, gzip",
      });
      expect(zstdRes.headers["content-encoding"]).toBe("zstd");
      expect(zstdRes.headers.vary).toMatch(/accept-encoding/i);
      expect(zlib.zstdDecompressSync(zstdRes.body).toString("utf8")).toBe(
        bigPayload,
      );
      expect(zstdRes.body.length).toBeLessThan(bigPayload.length);

      // Streaming zstd-1
      const streamRes = await rawGet(port, "/stream", {
        "accept-encoding": "zstd",
      });
      expect(streamRes.headers["content-encoding"]).toBe("zstd");
      expect(zlib.zstdDecompressSync(streamRes.body).toString("utf8")).toBe(
        bigPayload,
      );

      // br-4 fallback
      const brRes = await rawGet(port, "/big", {
        "accept-encoding": "br, gzip",
      });
      expect(brRes.headers["content-encoding"]).toBe("br");
      expect(zlib.brotliDecompressSync(brRes.body).toString("utf8")).toBe(
        bigPayload,
      );

      // gzip-4 fallback when zstd;q=0
      const gzRes = await rawGet(port, "/big", {
        "accept-encoding": "zstd;q=0, gzip",
      });
      expect(gzRes.headers["content-encoding"]).toBe("gzip");
      expect(zlib.gunzipSync(gzRes.body).toString("utf8")).toBe(bigPayload);

      // Small payload < 1024 B threshold stays uncompressed
      const smallRes = await rawGet(port, "/small", {
        "accept-encoding": "zstd, br, gzip",
      });
      expect(smallRes.headers["content-encoding"]).toBeUndefined();

      // SSE bypass
      const sseRes = await rawGet(port, "/sse", {
        "accept-encoding": "zstd, br, gzip",
      });
      expect(sseRes.headers["content-encoding"]).toBeUndefined();

      // Cache-Control: no-transform bypass
      const ntRes = await rawGet(port, "/no-transform", {
        "accept-encoding": "zstd, br, gzip",
      });
      expect(ntRes.headers["content-encoding"]).toBeUndefined();
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
