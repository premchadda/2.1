import rateLimit from "express-rate-limit";

// Uploads are an expensive, abuse-prone operation (multipart parsing, disk /
// memory buffering, virus-scan pipeline). 10 per 15 minutes per IP is the
// baseline the limiter shipped with; it was briefly relaxed 10x to 100 in the
// same change that removed the admin bypass, which is the opposite of
// defense-in-depth. Keep the strict default and let deployments opt into a
// higher value explicitly via UPLOAD_RATE_LIMIT_MAX.
export const UPLOAD_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
export const DEFAULT_UPLOAD_RATE_LIMIT_MAX = 10;

export function getUploadRateLimitConfig(env = process.env) {
  const parsed = parseInt(env.UPLOAD_RATE_LIMIT_MAX ?? "", 10);
  const max =
    Number.isFinite(parsed) && parsed > 0
      ? parsed
      : DEFAULT_UPLOAD_RATE_LIMIT_MAX;
  return { windowMs: UPLOAD_RATE_LIMIT_WINDOW_MS, max };
}

export function createUploadLimiter(env = process.env) {
  const { windowMs, max } = getUploadRateLimitConfig(env);
  return rateLimit({
    windowMs,
    max,
    message: {
      success: false,
      message: "Too many uploads from this IP, please try again later.",
    },
    standardHeaders: true,
    legacyHeaders: false,
    // Deliberately no admin bypass: an admin session is the most valuable
    // thing to abuse, so it must not skip an abuse limit.
  });
}
