// Bearer JSON is opt-in for scripts/native clients only. Never treat a
// browser-settable opt-in header alone as sufficient: browser POSTs carry
// Origin/Fetch Metadata (including Origin: null for opaque origins).
export const requestsBearerSession = (req) => {
  const headers = req.headers || {};
  if (headers["x-auth-mode"] !== "bearer") return false;
  if (
    Object.keys(headers).some(
      (name) =>
        name === "origin" ||
        name === "referer" ||
        name.startsWith("sec-fetch-") ||
        name.startsWith("sec-ch-ua"),
    )
  ) {
    return false;
  }
  const clientApp = String(headers["x-client-app"] || "")
    .trim()
    .toLowerCase();
  if (["student-web", "admin-web", "trstprep-web"].includes(clientApp))
    return false;
  // Existing browser cookie sessions stay cookie-only.
  return !req.cookies?.token && !req.cookies?.refreshToken;
};

export const bearerSessionFields = (req, token, refreshToken) =>
  requestsBearerSession(req) ? { token, refreshToken } : {};

export const readRefreshCredential = (req) =>
  req.cookies?.refreshToken ||
  (requestsBearerSession(req) ? req.body?.refreshToken : undefined);
