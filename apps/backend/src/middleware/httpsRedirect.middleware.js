/**
 * HTTPS enforcement for the API.
 *
 * The redirect target is derived ONLY from an explicitly configured canonical
 * origin. It must never be built from req.headers.host / X-Forwarded-Host:
 * those are attacker-controllable through a misconfigured proxy and turn the
 * redirect into an open redirect / host-poisoning primitive.
 */

export function parseCanonicalApiOrigin(raw) {
  if (!raw) {
    throw new Error(
      "CANONICAL_API_ORIGIN is required when ENFORCE_HTTPS=true (e.g. https://api.trstprep.com).",
    );
  }

  let origin;
  try {
    origin = new URL(String(raw).trim());
  } catch {
    throw new Error("CANONICAL_API_ORIGIN must be a valid absolute URL.");
  }

  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new Error("CANONICAL_API_ORIGIN must be an HTTPS origin.");
  }

  return origin;
}

/**
 * Build the redirect location for an incoming request path.
 * The request supplies only path + query; scheme/host always come from the
 * validated canonical origin.
 */
export function buildHttpsRedirectLocation(canonicalOrigin, originalUrl = "/") {
  const origin =
    canonicalOrigin instanceof URL
      ? canonicalOrigin
      : parseCanonicalApiOrigin(canonicalOrigin);

  const location = new URL(origin.href);
  const incoming = originalUrl || "/";
  const queryIndex = incoming.indexOf("?");
  location.pathname = queryIndex < 0 ? incoming : incoming.slice(0, queryIndex);
  location.search = queryIndex < 0 ? "" : incoming.slice(queryIndex);
  return location.href;
}

export function createHttpsRedirectMiddleware(canonicalOrigin) {
  const origin =
    canonicalOrigin instanceof URL
      ? canonicalOrigin
      : parseCanonicalApiOrigin(canonicalOrigin);

  return (req, res, next) => {
    if (req.secure) return next();
    return res.redirect(
      308,
      buildHttpsRedirectLocation(origin, req.originalUrl || "/"),
    );
  };
}
