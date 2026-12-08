/**
 * Normalizes custom API origins. The hosted Render upstream uses Vercel's
 * same-origin /api rewrite so the session cookie is first-party, including
 * in browsers that block third-party cookies. Local development continues to
 * use the Vite proxy when an explicit origin is not configured.
 */
import { logger } from "@trstprep/shared-config";

export const HOSTED_API_UPSTREAM = "https://trstprep-v-1.onrender.com";

export function resolveAdminApiOrigin(url, production = false) {
  const origin = String(url || "")
    .replace(/\/+$/, "")
    .replace(/\/api$/, "");
  return production && origin === HOSTED_API_UPSTREAM ? "" : origin;
}

/**
 * DEV-only fallback origins. Only ever use these behind an
 * `import.meta.env.DEV` guard — never in production code paths.
 * (Main student-portal origin for local dev; the admin panel itself
 * uses the same-origin Vite proxy, i.e. API_BASE_URL === "".)
 */
export const DEV_FALLBACK_URL = "http://localhost:3000";
/** DEV-only socket origin (SSR / no-window case in useWebSocket). */
export const DEV_SOCKET_FALLBACK_URL = "http://localhost:5001";
export const API_BASE_URL = (() => {
  let url =
    (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL) || "";

  if (!url && typeof window !== "undefined") {
    const devPorts = ["3000", "3002", "5173", "5174"];
    const host = window.location.hostname;
    const isLocalhost =
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]";
    if (
      devPorts.includes(window.location.port) ||
      isLocalhost ||
      import.meta.env?.DEV
    ) {
      return "";
    }
    // No fallback in production builds: VITE_API_URL is required (see
    // env-validation.js — validateEnvVars() throws a hard, catchable error
    // at app init for missing vars). Throwing HERE as well would crash
    // module evaluation and white-screen the whole bundle before that
    // validation ever runs, so degrade to same-origin + a loud log instead.
    // NOTE: localhost-served builds (e.g. `vite preview`) still return ""
    // via the branch above for same-origin proxy use.
    if (import.meta.env?.PROD) {
      logger.error(
        "[Admin apiBase] VITE_API_URL is not set — falling back to same-origin '/api'. Set VITE_API_URL to point the admin panel at the backend.",
      );
    }
    return "";
  }

  if (!url && typeof process !== "undefined" && process.env) {
    url = process.env.VITE_API_URL || process.env.API_URL || "";
  }

  return resolveAdminApiOrigin(url, import.meta.env?.PROD);
})();

/** Convenience: full /api prefix URL */
export const API_URL = API_BASE_URL ? `${API_BASE_URL}/api` : "/api";
