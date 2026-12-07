import { jest, describe, it, expect, beforeEach } from "@jest/globals";

// Regression tests for issue #52: TOTP codes and 2FA temp tokens must be
// single-use. consumeTwoFactorProof() atomically claims BOTH the temp token and
// the proof (TOTP/backup code) in Redis so neither can be replayed.
//
// The fake eval below mirrors the contract of the Lua script in
// services/auth/twoFactorReplay.js: if either key already exists return 0,
// otherwise set both keys (temp token with the remaining temp-token TTL, proof
// with a fixed 120s TTL) and return 1. The real script runs atomically in Redis.

const redisStore = new Map();
let redisStatus = "ready";
const evalCalls = [];

const mockEval = jest.fn(async (_script, _numKeys, ...keysAndArgs) => {
  const [tempKey, proofKey, ttl] = keysAndArgs;
  evalCalls.push({ tempKey, proofKey, ttl });
  if (redisStore.has(tempKey) || redisStore.has(proofKey)) return 0;
  redisStore.set(tempKey, Number(ttl));
  redisStore.set(proofKey, 120);
  return 1;
});

jest.unstable_mockModule("../infrastructure/cache/redisClient.js", () => ({
  getRedisClient: () =>
    redisStatus === "ready"
      ? { status: "ready", eval: (...args) => mockEval(...args) }
      : { status: redisStatus, eval: (...args) => mockEval(...args) },
}));

const { consumeTwoFactorProof } =
  await import("../services/auth/twoFactorReplay.js");

const expIn = (seconds) => Math.floor(Date.now() / 1000) + seconds;

describe("consumeTwoFactorProof (2FA single-use enforcement)", () => {
  beforeEach(() => {
    redisStore.clear();
    evalCalls.length = 0;
    mockEval.mockClear();
    redisStatus = "ready";
  });

  it("accepts the first use and rejects a replay of the same temp token + proof", async () => {
    const exp = expIn(300);
    expect(await consumeTwoFactorProof(7, "temp-token-a", "123456", exp)).toBe(
      true,
    );
    expect(await consumeTwoFactorProof(7, "temp-token-a", "123456", exp)).toBe(
      false,
    );
  });

  it("rejects the same TOTP code replayed with a different temp token", async () => {
    const exp = expIn(300);
    expect(await consumeTwoFactorProof(7, "temp-token-a", "123456", exp)).toBe(
      true,
    );
    expect(await consumeTwoFactorProof(7, "temp-token-b", "123456", exp)).toBe(
      false,
    );
  });

  it("rejects the same temp token replayed with a different TOTP code", async () => {
    const exp = expIn(300);
    expect(await consumeTwoFactorProof(7, "temp-token-a", "123456", exp)).toBe(
      true,
    );
    expect(await consumeTwoFactorProof(7, "temp-token-a", "654321", exp)).toBe(
      false,
    );
  });

  it("scopes consumption per user (same token/code string for another user is independent)", async () => {
    const exp = expIn(300);
    expect(await consumeTwoFactorProof(7, "temp-token-a", "123456", exp)).toBe(
      true,
    );
    expect(await consumeTwoFactorProof(8, "temp-token-a", "123456", exp)).toBe(
      true,
    );
  });

  it("keeps the proof key TTL short and the temp-token key TTL bounded to the token lifetime", async () => {
    await consumeTwoFactorProof(7, "temp-token-a", "123456", expIn(30));
    const shortTtl = evalCalls[0].ttl;
    expect(shortTtl).toBeGreaterThan(0);
    expect(shortTtl).toBeLessThanOrEqual(30);

    redisStore.clear();
    await consumeTwoFactorProof(7, "temp-token-b", "123456", expIn(3600));
    expect(evalCalls[1].ttl).toBe(600);
  });

  it("fails closed with 503 when Redis is unavailable", async () => {
    redisStatus = "connecting";
    await expect(
      consumeTwoFactorProof(7, "temp-token-a", "123456", expIn(300)),
    ).rejects.toMatchObject({ statusCode: 503 });
  });
});
