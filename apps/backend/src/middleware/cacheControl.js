// PERF-05: Per-route cache-control headers based on data volatility.
const staticEndpoints = new Set([
  "/api/subscriptions/plans",
  "/api/subscription-plans",
  "/api/exam-categories",
  "/api/test-categories",
  "/api/public-stats",
  "/api/settings/public",
  "/api/testimonials",
  "/api/faqs",
]);

export const isAnonymousPublicCacheRequest = (req) =>
  (req.method === "GET" || req.method === "HEAD") &&
  !req.headers?.authorization &&
  !req.headers?.cookie &&
  staticEndpoints.has(req.path);

const cacheControl = (req, res, next) => {
  const path = req.path;

  // Hashed Vite assets — immutable 1y (CDN friendly)
  if (path.startsWith("/assets/")) {
    // Vite hashed assets are immutable; 1 year + immutable for CDN
    res.set("Cache-Control", "public, max-age=31536000, immutable");
  }
  // Auth-gated uploads & storage — never allow shared/public caching
  else if (path.startsWith("/uploads/") || path.startsWith("/storage/")) {
    res.set("Cache-Control", "private, no-store, must-revalidate");
    res.set("Vary", "Cookie, Authorization");
  }
  // Only exact, audited public endpoints may be cached. Never inherit that
  // decision for nested resources, or for browsing with session credentials.
  else if (isAnonymousPublicCacheRequest(req)) {
    res.set("Cache-Control", "public, max-age=300");
    res.set("Vary", "Accept-Encoding, Cookie, Authorization, Origin");
  }
  // SEC-EDGE-07: Default fallback for all other API endpoints
  else if (path === "/api" || path.startsWith("/api/")) {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  }

  next();
};

export default cacheControl;
