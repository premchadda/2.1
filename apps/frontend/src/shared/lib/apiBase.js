/**
 * Centralized API base URL resolver.
 * Normalizes hostnames and handles with or without trailing /api cleanly.
 *
 * In production, defaults to same-origin relative `/api` (proxied securely via Vercel rewrites),
 * so browsers can use first-party session cookies. Custom API origins can
 * still be configured explicitly.
 */
export const API_BASE_URL = (() => {
  let url =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL) || "";

  if (!url && typeof process !== "undefined" && process.env) {
    url = process.env.VITE_API_URL || process.env.API_URL || "";
  }

  const baseURL = url.replace(/\/+$/, "").replace(/\/api$/, "");

  // Existing deployments may still set VITE_API_URL to the exact upstream
  // in vercel.json. Going directly to Render makes the session cookie
  // third-party and causes browsers such as Safari to drop it at login.
  if (
    import.meta.env?.PROD &&
    baseURL === "https://trstprep-v-1.onrender.com"
  ) {
    return "";
  }

  return baseURL;
})();

/** Convenience: full /api prefix URL */
export const API_URL = API_BASE_URL ? `${API_BASE_URL}/api` : "/api";
