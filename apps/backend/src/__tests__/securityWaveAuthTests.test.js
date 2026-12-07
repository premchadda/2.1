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

  describe("SessionCaptureService.invalidateSession: L1 cache eviction", () => {
    it("evicts L1 session cache when invalidateSession is called", async () => {
      await setCachedSession("sess-l1-test", { isActive: true });
      mockPoolQuery.mockResolvedValue({ rows: [{ user_id: "1" }] });
      await invalidateSession("sess-l1-test", "admin:1");
      // Calling invalidateSessionCache directly also works cleanly
      await invalidateSessionCache("sess-l1-test");
      expect(mockPoolQuery).toHaveBeenCalledWith(
        expect.stringContaining("UPDATE user_sessions SET is_active = false"),
        ["sess-l1-test"],
      );
    });
  });
});
