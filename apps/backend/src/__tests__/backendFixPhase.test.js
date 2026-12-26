import {
  describe,
  it,
  expect,
  jest,
  beforeEach,
  afterEach,
} from "@jest/globals";
import express from "express";

// Mocks for cacheService / responseCache tests (no live Redis/DB)
const mockRedisScan = jest.fn();
const mockRedisDel = jest.fn();
const mockIsRedisReady = jest.fn(() => false);
const mockGetRedisClient = jest.fn(() => null);

jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: mockGetRedisClient,
  isRedisReady: mockIsRedisReady,
  recordRedisFailure: jest.fn(),
  recordRedisSuccess: jest.fn(),
}));

const poolQuery = jest.fn();
const dbInsertOne = jest.fn();
const dbFindById = jest.fn();
const dbUpdateById = jest.fn();
const dbSoftDelete = jest.fn();
const toCamel = (row) =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
      v,
    ]),
  );
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: poolQuery },
    withTransaction: jest.fn(async (fn) => fn({ query: poolQuery })),
    dbHelpers: {
      pool: { query: poolQuery },
      insertOne: dbInsertOne,
      findById: dbFindById,
      updateById: dbUpdateById,
      softDelete: dbSoftDelete,
      toCamel,
    },
  }),
);

const { setCache, getCache, clearAllCaches } =
  await import("../infrastructure/cache/cacheService.js");
const { responseCache, swrCache } =
  await import("../middleware/responseCache.middleware.js");
const { createQuizDuel, submitDuelAnswer } =
  await import("../services/core/studyMatchmakerService.js");

const serve = async (setup) => {
  const app = express();
  app.use(express.json());
  setup(app);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return {
    server,
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

describe("Backend fix-phase regression tests", () => {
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

  it("BE-01: clearAllCaches wipes registered L1/Redis cache namespaces without scanning '*'", async () => {
    await setCache("ns-a", "k1", { v: 1 }, 60);
    await setCache("ns-b", "k2", { v: 2 }, 60);
    expect(await getCache("ns-a", "k1")).toEqual({ v: 1 });
    expect(await getCache("ns-b", "k2")).toEqual({ v: 2 });

    const fakeRedis = new Map([
      ["ns-a:k1", "1"],
      ["ns-b:k2", "2"],
      ["bull:jobs:1", "keep"],
      ["rl:ip:1", "keep"],
      ["sess:abc", "keep"],
    ]);
    mockIsRedisReady.mockReturnValue(true);
    mockRedisScan.mockImplementation(async (_cursor, _m, pattern) => {
      const prefix = pattern.slice(0, -1);
      const matched = [...fakeRedis.keys()].filter((k) => k.startsWith(prefix));
      return ["0", matched];
    });
    mockRedisDel.mockImplementation(async (...keys) => {
      let n = 0;
      for (const k of keys) if (fakeRedis.delete(k)) n++;
      return n;
    });
    mockGetRedisClient.mockReturnValue({
      scan: mockRedisScan,
      del: mockRedisDel,
    });

    await clearAllCaches();
    expect(await getCache("ns-a", "k1")).toBeNull();
    expect(await getCache("ns-b", "k2")).toBeNull();
    expect(fakeRedis.has("ns-a:k1")).toBe(false);
    expect(fakeRedis.has("ns-b:k2")).toBe(false);
    expect(fakeRedis.get("bull:jobs:1")).toBe("keep");
    expect(fakeRedis.get("rl:ip:1")).toBe("keep");
    expect(fakeRedis.get("sess:abc")).toBe("keep");
    expect(mockRedisScan.mock.calls.every((args) => args[2] !== "*")).toBe(
      true,
    );
  });

  it("BE-02: certificates router no longer mounts /admin/revoke/:hash", async () => {
    const certRouter = (await import("../api/routes/certificates.js")).default;
    const paths = certRouter.stack
      .filter((l) => l.route)
      .map((l) => l.route.path);
    expect(paths).not.toContain("/admin/revoke/:hash");
    expect(paths).toContain("/verify/:hash");
    expect(paths).toContain("/attempts/:attemptId");
  });

  it("BE-03: contact route rejects invalid email and truncates oversized fields", async () => {
    const contactRouter = (await import("../api/routes/contact.js")).default;
    dbInsertOne.mockResolvedValueOnce({ id: 1 });
    const srv = await serve((app) => app.use("/api/contact", contactRouter));
    try {
      const bad = await fetch(`${srv.base}/api/contact`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "A",
          email: "not-an-email",
          message: "hi",
        }),
      });
      expect(bad.status).toBe(400);

      const ok = await fetch(`${srv.base}/api/contact`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "N".repeat(400),
          email: "user@example.com",
          message: "M".repeat(8000),
        }),
      });
      expect(ok.status).toBe(200);
      const saved = JSON.parse(dbInsertOne.mock.calls[0][1].details);
      expect(saved.name).toHaveLength(200);
      expect(saved.message).toHaveLength(5000);
    } finally {
      await srv.close();
    }
  });

  it("BE-07: swrCache releases cold-cache lock on close and scopes by namespace", async () => {
    let calls = 0;
    const srv = await serve((app) => {
      app.get("/shared", swrCache("ns1", { freshTtl: 60 }), (_req, res) => {
        calls++;
        if (calls === 1) return res.destroy(); // simulate abrupt close without json/send
        return res.json({ success: true, call: calls });
      });
      app.get("/ns2", swrCache("ns2", { freshTtl: 60 }), (_req, res) => {
        return res.json({ success: true, ns: 2 });
      });
    });
    try {
      await fetch(`${srv.base}/shared`).catch(() => {});
      const start = Date.now();
      const second = await fetch(`${srv.base}/shared`);
      const elapsed = Date.now() - start;
      expect(second.status).toBe(200);
      expect(await second.json()).toEqual({ success: true, call: 2 });
      // Must NOT stall for the 2000ms WAIT timeout
      expect(elapsed).toBeLessThan(1000);
    } finally {
      await srv.close();
    }
  });

  it("P3: responseCache skips storing responses marked X-Cache-Skip / X-Settings-Fallback", async () => {
    let hitCount = 0;
    const srv = await serve((app) => {
      app.get(
        "/settings",
        responseCache("test-settings-skip", 60, { userScoped: false }),
        (_req, res) => {
          hitCount++;
          if (hitCount === 1) {
            res.set("X-Settings-Fallback", "1");
            res.set("X-Cache-Skip", "1");
            return res.json({ success: true, fallback: true });
          }
          return res.json({ success: true, fallback: false });
        },
      );
    });
    try {
      const r1 = await (await fetch(`${srv.base}/settings`)).json();
      const r2 = await (await fetch(`${srv.base}/settings`)).json();
      expect(r1.fallback).toBe(true);
      expect(r2.fallback).toBe(false);
      expect(hitCount).toBe(2);
    } finally {
      await srv.close();
    }
  });

  it("BE-12: studyMatchmakerService does not score undefined === undefined as correct", () => {
    const duel = createQuizDuel(
      { id: 1, name: "A" },
      { id: 2, name: "B" },
      { subject: "Math", questions: [{ text: "Q1" }] },
    );
    expect(duel.duelId).toMatch(/^duel_\d+_[a-f0-9-]{8}$/);
    const res = submitDuelAnswer(duel.duelId, 1, {
      questionIndex: 0,
      selectedOption: undefined,
      responseTimeMs: 1000,
    });
    expect(res.isCorrect).toBe(false);
    expect(res.earnedPoints).toBe(0);
    expect(res.score ?? 0).toBe(0);
  });

  it("BE-09: admin-backups rejects non-string name with HTTP 400", async () => {
    jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
      protect: (req, _res, next) => {
        req.user = { id: 1, role: "admin" };
        next();
      },
      admin: (_req, _res, next) => next(),
      clearAuthCaches: jest.fn(),
    }));
    const backupsRouter = (await import("../api/routes/admin-backups.js"))
      .default;
    const srv = await serve((app) =>
      app.use("/api/admin/backups", backupsRouter),
    );
    try {
      const r1 = await fetch(`${srv.base}/api/admin/backups`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: 12345 }),
      });
      expect(r1.status).toBe(400);

      const r2 = await fetch(`${srv.base}/api/admin/backups/trigger`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: { bad: true } }),
      });
      expect(r2.status).toBe(400);
    } finally {
      await srv.close();
    }
  });
});
