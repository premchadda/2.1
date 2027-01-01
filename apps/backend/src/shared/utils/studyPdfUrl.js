// Old local uploads persisted the backend's loopback origin. A browser must
// use our first-party proxy instead, which keeps the existing file auth guard
// and session cookie. Never rewrite a loopback API or arbitrary host path.
export function normalizeStudyPdfUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  value = value.trim();
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return value;
  }
  const host = parsed.hostname.toLowerCase();
  const loopback =
    host === "localhost" ||
    host === "localhost." ||
    host === "[::1]" ||
    /^127(?:\.\d{1,3}){3}$/.test(host);
  if (!loopback || !["http:", "https:"].includes(parsed.protocol)) return value;
  const raw = value.split(/[?#]/, 1)[0];
  if (
    parsed.username ||
    parsed.password ||
    raw.includes("\\") ||
    [...raw].some((ch) => ch.charCodeAt(0) < 32) ||
    /%2f|%5c|%2e|\/\.{1,2}(?:\/|$)/i.test(raw) ||
    !/^\/(uploads|storage)\/.+\.pdf$/i.test(parsed.pathname)
  ) {
    return "";
  }
  return parsed.pathname + parsed.search + parsed.hash;
}
