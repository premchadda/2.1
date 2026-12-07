// PERF-05: Per-route cache-control headers based on data volatility.
const staticEndpoints = [
  "/api/series",
  "/api/test-series",
  "/api/exams",
  "/api/videos",
  "/api/subscriptions/plans",
  "/api/subscription-plans",
  "/api/exam-categories",
  "/api/test-categories",
  "/api/pyps/categories",
  "/api/public-stats",
  "/api/settings/public",
  "/api/testimonials",
  "/api/study",
  "/api/faqs",
];

const noCacheEndpoints = [
  "/api/users/",
  "/api/me",
  "/api/sessions",
  "/api/auth/",
];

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
  // User-specific data — never cache
  else if (noCacheEndpoints.some((prefix) => path.startsWith(prefix))) {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  }
  // Rarely-changing public data — cache for 5 minutes. Match the endpoint or
  // any of its sub-paths (e.g. /api/test-series/123, not just the exact path).
  else if (
    staticEndpoints.some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    )
  ) {
    res.set("Cache-Control", "public, max-age=300");
    res.set("Vary", "Accept-Encoding, Cookie, Authorization, Origin");
  }
  // SEC-EDGE-07: Default fallback for all other API endpoints
  else if (path.startsWith("/api/")) {
    res.set("Cache-Control", "no-store, no-cache, must-revalidate, private");
  }

  next();
};

export default cacheControl;
