import { describe, expect, jest, beforeEach } from "@jest/globals";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/jest";

// Atomic in-memory Redis emulator matching the Lua script in twoFactorReplay.js.
const redisState = {
  status: "ready",
  keys: new Map(),
  lastTtl: null,
  reset() {
    this.status = "ready";
    this.keys.clear();
    this.lastTtl = null;
  },
};

const mockRedisClient = {
  get status() {
    return redisState.status;
  },
  eval: jest.fn(async (_script, numKeys, key1, key2, ttl) => {
    redisState.lastTtl = Number(ttl);
    // Single-threaded atomic Lua execution semantics.
    if (redisState.keys.has(key1) || redisState.keys.has(key2)) {
      return 0;
    }
    redisState.keys.set(key1, { value: "1", ttl: Number(ttl) });
    redisState.keys.set(key2, { value: "1", ttl: 120 });
    return 1;
  }),
};

jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () =>
    redisState.status === "missing" ? null : mockRedisClient,
}));

const { consumeTwoFactorProof } =
  await import("../services/auth/twoFactorReplay.js");

describe("Tear PBT — Authentication 2FA Replay Protection", () => {
  beforeEach(() => {
    redisState.reset();
    mockRedisClient.eval.mockClear();
  });

  propTest(
    "concurrent burst with identical (tempToken, proof) allows exactly ONE success",
    property(
      gen.int({ min: 1, max: 50 }),
      gen.int({ min: 2, max: 8 }),
      gen.int({ min: 10, max: 900 }),
      async (userId, burstSize, ttlOffset) => {
        redisState.reset();
        const expiresAt = Math.floor(Date.now() / 1000) + ttlOffset;
        const tempToken = `tok-${userId}`;
        const proof = `otp-${userId}`;

        const results = await Promise.all(
          Array.from({ length: burstSize }, () =>
            consumeTwoFactorProof(userId, tempToken, proof, expiresAt),
          ),
        );

        const successes = results.filter(Boolean).length;
        expect(successes).toBe(1);
        expect(redisState.lastTtl).toBeGreaterThanOrEqual(1);
        expect(redisState.lastTtl).toBeLessThanOrEqual(600);
      },
    ),
  );

  propTest(
    "reusing either tempToken OR proof for the same user always fails",
    property(
      gen.int({ min: 1, max: 50 }),
      gen.constantFrom("tok-a", "tok-b"),
      gen.constantFrom("otp-1", "otp-2"),
      gen.bool(),
      async (userId, tok, otp, reuseToken) => {
        redisState.reset();
        const expiresAt = Math.floor(Date.now() / 1000) + 120;

        const first = await consumeTwoFactorProof(userId, tok, otp, expiresAt);
        expect(first).toBe(true);

        const second = await consumeTwoFactorProof(
          userId,
          reuseToken ? tok : `${tok}-fresh`,
          reuseToken ? `${otp}-fresh` : otp,
          expiresAt,
        );
        expect(second).toBe(false);
      },
    ),
  );

  propTest(
    "different users have isolated replay keys and do not block each other",
    property(
      gen.int({ min: 1, max: 25 }),
      gen.int({ min: 26, max: 50 }),
      async (userA, userB) => {
        redisState.reset();
        const expiresAt = Math.floor(Date.now() / 1000) + 120;
        const a = await consumeTwoFactorProof(
          userA,
          "same-tok",
          "123456",
          expiresAt,
        );
        const b = await consumeTwoFactorProof(
          userB,
          "same-tok",
          "123456",
          expiresAt,
        );
        expect(a).toBe(true);
        expect(b).toBe(true);
      },
    ),
  );

  propTest(
    "unavailable Redis always fails closed with HTTP 503",
    property(
      gen.constantFrom("missing", "connecting", "reconnecting", "end"),
      async (status) => {
        redisState.reset();
        redisState.status = status;
        await expect(
          consumeTwoFactorProof(
            1,
            "tok",
            "123456",
            Math.floor(Date.now() / 1000) + 60,
          ),
        ).rejects.toMatchObject({ statusCode: 503 });
      },
    ),
  );
});
