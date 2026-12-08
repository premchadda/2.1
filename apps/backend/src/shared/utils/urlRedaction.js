/**
 * Redact secrets from request URLs before they reach logs (issue #83).
 *
 * Tokens can arrive as a bare path segment (GET /api/auth/verify-email/<jwt>)
 * or as a query parameter (?token=...). Key-prefixed redaction cannot see the
 * path form, so path segments are masked by route name and, as a fallback, by
 * JWT shape. Everything that is not a secret is preserved for debugging.
 */

export const URL_REDACTION_MASK = "[MASKED]";

// Routes whose next path segment is a single-use secret.
const SECRET_PATH_SEGMENT =
  /(\/(?:verify-email|confirm-email|reset-password|unsubscribe|magic-link|invite)\/)[^/?#]+/gi;

// Fallback: a JWT-shaped segment anywhere in the path.
const JWT_PATH_SEGMENT =
  /\/(eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,})(?=[/?#]|$)/g;

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "email",
  "phone",
  "otp",
  "password",
  "key",
  "api_key",
  "apikey",
  "code",
  "secret",
  "signature",
  "sig",
]);

/**
 * Return a log-safe copy of a request URL: secret path segments and sensitive
 * query values are replaced with [MASKED], the rest of the URL is kept.
 */
export const redactUrlForLogging = (rawUrl) => {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) return rawUrl;

  const sanitized = rawUrl
    .replace(SECRET_PATH_SEGMENT, `$1${URL_REDACTION_MASK}`)
    .replace(JWT_PATH_SEGMENT, `/${URL_REDACTION_MASK}`);

  const queryIndex = sanitized.indexOf("?");
  if (queryIndex === -1) return sanitized;

  const path = sanitized.slice(0, queryIndex);
  try {
    const params = new URLSearchParams(sanitized.slice(queryIndex + 1));
    let changed = false;
    for (const key of [...params.keys()]) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        params.set(key, URL_REDACTION_MASK);
        changed = true;
      }
    }
    return changed ? `${path}?${params.toString()}` : sanitized;
  } catch {
    return sanitized;
  }
};

export default redactUrlForLogging;
