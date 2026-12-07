import { createHash } from "node:crypto";
import { getRedisClient } from "../../infrastructure/cache/redisClient.js";

// Both claims must succeed atomically, including across backend instances.
export async function consumeTwoFactorProof(
  userId,
  tempToken,
  proof,
  expiresAt,
) {
  const redis = getRedisClient();
  if (!redis || redis.status !== "ready") {
    const error = new Error("Two-factor verification temporarily unavailable");
    error.statusCode = 503;
    throw error;
  }
  const digest = (value) =>
    createHash("sha256").update(String(value)).digest("hex");
  const ttl = Math.max(
    1,
    Math.min(600, Math.ceil(Number(expiresAt) - Date.now() / 1000)),
  );
  const prefix = `2fa:{${userId}}:`;
  return (
    Number(
      await redis.eval(
        `
    if redis.call('EXISTS', KEYS[1]) == 1 or redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
    redis.call('SET', KEYS[1], '1', 'EX', ARGV[1])
    redis.call('SET', KEYS[2], '1', 'EX', 120)
    return 1`,
        2,
        prefix + digest(tempToken),
        prefix + digest(proof),
        ttl,
      ),
    ) === 1
  );
}
