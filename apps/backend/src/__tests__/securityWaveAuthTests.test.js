import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";

const mockPoolQuery = jest.fn();
const mockFindById = jest.fn();
const mockUpdateById = jest.fn();
const mockRedisStore = new Map();
let mockRedisReady = false;

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: (...args) => mockPoolQuery(...args),
      connect: jest.fn().mockResolvedValue({
        query: (...args) => mockPoolQuery(...args),
        release: jest.fn(),
      }),
    },
    dbHelpers: {
      pool: {
        query: (...args) => mockPoolQuery(...args),
        connect: jest.fn().mockResolvedValue({
          query: (...args) => mockPoolQuery(...args),
          release: jest.fn(),
        }),
      },
      findById: (...args) => mockFindById(...args),
      updateById: (...args) => mockUpdateById(...args),
      toCamel: (row) => row,
    },
  }),
);

jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () =>
    mockRedisReady
      ? {
          status: "ready",
          get: async (k) => mockRedisStore.get(k) ?? null,
          set: async (k, v) => {
            mockRedisStore.set(k, v);
          },
          del: async (k) => {
            mockRedisStore.delete(k);
          },
          eval: async (script, keyCount, k, value) => {
            expect(keyCount).toBe(1);
            const prior = JSON.parse(mockRedisStore.get(k) ?? "null");
            if (prior?.revoked === true) return 0;
            if (script.includes('redis.call("SET"')) {
              mockRedisStore.set(k, value);
              return 1;
            }
            return mockRedisStore.delete(k) ? 1 : 0;
          },
        }
      : null,
  isRedisReady: () => mockRedisReady,
}));

jest.unstable_mockModule(
  "../infrastructure/websocket/websocketManager.js",
  () => ({
    getIO: () => null,
  }),
);

jest.unstable_mockModule("../infrastructure/logger/logger.js", () => ({
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const { getClientIp } = await import("../shared/utils/clientIp.js");
const { default: cacheControl } = await import("../middleware/cacheControl.js");
const {
  createHandoffSession,
  claimHandoffSession,
  getHandoffStatus,
  isSourceSessionEvicted,
  _clearHandoffStore,
} = await import("../services/core/sessionHandoffService.js");
const { processSyncReplay, clearIdempotencyCache } =
  await import("../services/core/syncReplayService.js");
const { invalidateSession } =
  await import("../services/SessionCaptureService.js");
const { setCachedSession, invalidateSessionCache } =
  await import("../middleware/auth.middleware.js");

describe("Security Wave: Auth, Tests & Attempts Hardening", () => {
  const origTrustCf = process.env.TRUST_CF_CONNECTING_IP;

  beforeEach(() => {
    jest.clearAllMocks();
    _clearHandoffStore();
    clearIdempotencyCache();
    mockRedisStore.clear();
    mockRedisReady = false;
    delete process.env.TRUST_CF_CONNECTING_IP;
  });

  afterEach(() => {
    if (origTrustCf === undefined) delete process.env.TRUST_CF_CONNECTING_IP;
    else process.env.TRUST_CF_CONNECTING_IP = origTrustCf;
  });

  describe("clientIp: CF-Connecting-IP trust", () => {
    it("ignores spoofed cf-connecting-ip when TRUST_CF_CONNECTING_IP is not true", () => {
      const req = {
        ip: "198.51.100.10",
        headers: { "cf-connecting-ip": "1.2.3.4" },
      };
      expect(getClientIp(req)).toBe("198.51.100.10");
    });

    it("uses cf-connecting-ip only when TRUST_CF_CONNECTING_IP=true and IP is valid", () => {
      process.env.TRUST_CF_CONNECTING_IP = "true";
      const validReq = {
        ip: "198.51.100.10",
        headers: { "cf-connecting-ip": "203.0.113.42" },
      };
      expect(getClientIp(validReq)).toBe("203.0.113.42");

      const invalidReq = {
        ip: "198.51.100.10",
        headers: { "cf-connecting-ip": "not-an-ip" },
      };
      expect(getClientIp(invalidReq)).toBe("198.51.100.10");
    });
  });

  describe("cacheControl: auth-gated /uploads and /storage", () => {
    it("sets private, no-store and Vary: Cookie, Authorization on /uploads and /storage", () => {
      const invokeCacheControl = (path) => {
        const headers = {};
        const req = { path };
        const res = {
          set: (k, v) => {
            headers[k.toLowerCase()] = v;
          },
        };
        const next = jest.fn();
        cacheControl(req, res, next);
        expect(next).toHaveBeenCalled();
        return headers;
      };

      const up = invokeCacheControl("/uploads/q.png");
      expect(up["cache-control"]).toContain("private");
      expect(up["cache-control"]).toContain("no-store");
      expect(up["vary"]).toContain("Cookie");
      expect(up["vary"]).toContain("Authorization");

      const st = invokeCacheControl("/storage/doc.pdf");
      expect(st["cache-control"]).toContain("private");
      expect(st["cache-control"]).toContain("no-store");
      expect(st["vary"]).toContain("Cookie");

      const as = invokeCacheControl("/assets/app.js");
      expect(as["cache-control"]).toContain("public");
    });
  });

  describe("sessionHandoffService: ownership & device fencing", () => {
    it("rejects cross-user getHandoffStatus and fences evicted source session on claim", async () => {
      const session = await createHandoffSession(
        "user-1",
        "attempt-10",
        {},
        { sourceSessionId: "sess-desktop" },
      );

      expect(() => getHandoffStatus(session.handoffToken, "user-2")).toThrow(
        /Unauthorized/i,
      );
      expect(getHandoffStatus(session.handoffToken, "user-1").status).toBe(
        "active",
      );

      await claimHandoffSession("user-1", {
        handoffToken: session.handoffToken,
        targetDevice: "mobile",
        targetSessionId: "sess-mobile",
      });

      expect(isSourceSessionEvicted("attempt-10", "sess-desktop")).toBe(true);
      expect(isSourceSessionEvicted("attempt-10", "sess-mobile")).toBe(false);
    });
  });

  describe("syncReplayService: scoped idempotency & lifecycle", () => {
    it("rejects closed attempts and scopes idempotency keys per user and attempt", async () => {
      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          {
            id: "att-closed",
            user_id: "user-1",
            status: "submitted",
            is_completed: true,
            answers: [],
          },
        ],
      });

      await expect(
        processSyncReplay("att-closed", "user-1", {
          idempotencyKey: "shared-key",
          answers: [],
        }),
      ).rejects.toMatchObject({ statusCode: 409 });

      // User 1 succeeds with idempotencyKey "k1" on att-1
      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          {
            id: "att-1",
            user_id: "user-1",
            status: "in_progress",
            is_completed: false,
            answers: [],
          },
        ],
      });
      // Guarded UPDATE returns the row it wrote.
      mockPoolQuery.mockResolvedValueOnce({ rows: [{ id: "att-1" }] });
      const res1 = await processSyncReplay("att-1", "user-1", {
        idempotencyKey: "k1",
        answers: [{ questionId: "q1", selectedOption: 0 }],
      });
      expect(res1.success).toBe(true);
      expect(res1.alreadyProcessed).toBeUndefined();

      // User 2 using the same idempotencyKey "k1" on att-2 must NOT receive User 1's cached response
      mockPoolQuery.mockResolvedValueOnce({
        rows: [
          {
            id: "att-2",
            user_id: "user-2",
            status: "in_progress",
            is_completed: false,
            answers: {},
          },
        ],
      });
      mockPoolQuery.mockResolvedValueOnce({ rows: [{ id: "att-2" }] });
      const res2 = await processSyncReplay("att-2", "user-2", {
        idempotencyKey: "k1",
        answers: [],
      });
      expect(res2.attemptId).toBe("att-2");
      expect(res2.alreadyProcessed).toBeUndefined();
    });
  });

  describe("SessionCaptureService.invalidateSession: revocation tombstones", () => {
    it("revokes the owned legacy alias and canonical session, blocking delayed cache writes", async () => {
      mockRedisReady = true;
      const aliases = ["sess-primary-test", "sess-canonical-test"];
      const active = { isActive: true, userId: 1 };
      for (const alias of aliases) {
        expect(await setCachedSession(alias, active)).toBe(true);
      }
      mockPoolQuery.mockResolvedValueOnce({
        rows: [{ id: aliases[0], session_id: aliases[1], user_id: 1 }],
      });
      expect(
        await invalidateSession(aliases[0], "1", { expectedUserId: 1 }),
      ).toBe(true);
      expect(mockPoolQuery).toHaveBeenCalledTimes(1);
      const [sql, params] = mockPoolQuery.mock.calls[0];
      expect(sql).toContain("(session_id = $1 OR id = $1)");
      expect(sql).toContain("user_id = $2");
      expect(sql).toContain("ORDER BY CASE WHEN session_id = $1");
      expect(sql).toContain("UPDATE user_sessions s SET is_active = false");
      expect(sql).toContain("RETURNING s.id, s.session_id, s.user_id");
      expect(params).toEqual([aliases[0], 1]);

      for (const alias of aliases) {
        const tombstone = { isActive: false, revoked: true };
        expect(JSON.parse(mockRedisStore.get(`session:${alias}`))).toEqual(tombstone);
        // An ordinary cache clear cannot erase a confirmed revocation.
        await invalidateSessionCache(alias);
        expect(await setCachedSession(alias, active)).toBe(false);
        expect(JSON.parse(mockRedisStore.get(`session:${alias}`))).toEqual(tombstone);
      }
      // Without Redis, the local tombstone still rejects an active write.
      mockRedisReady = false;
      expect(await setCachedSession(aliases[0], active)).toBe(false);
    });

    it("does not revoke another user's session or write a tombstone for an unmatched owner", async () => {
      mockRedisReady = true;
      const alias = "sess-other-owner-test";
      const active = { isActive: true, userId: 2 };
      expect(await setCachedSession(alias, active)).toBe(true);
      mockPoolQuery.mockResolvedValueOnce({ rows: [] });
      expect(await invalidateSession(alias, "1", { expectedUserId: 1 })).toBe(false);
      expect(mockPoolQuery).toHaveBeenCalledWith(expect.stringContaining("user_id = $2"), [alias, 1]);
      expect(JSON.parse(mockRedisStore.get(`session:${alias}`))).toEqual(expect.objectContaining({ ...active, validUntil: expect.any(Number) }));
    });
  });
});
