import { timingSafeEqual } from "node:crypto";

// JSON bearer credentials are disabled on ordinary deployments. A trusted
// server-side integration key, never the transport preference by itself,
// authorizes the optional response format for provisioned machine clients.
// This key does not authenticate a user or replace JWT/session verification.
const hasNativeAuthClientProof = (headers) => {
  const key = process.env.TRSTPREP_NATIVE_AUTH_CLIENT_KEY;
  const presentedKey = headers["x-auth-client-key"];
  if (typeof key !== "string" || typeof presentedKey !== "string") return false;
  const expected = Buffer.from(key);
  const provided = Buffer.from(presentedKey);
  return (
    expected.length >= 32 &&
    expected.length === provided.length &&
    timingSafeEqual(expected, provided)
  );
};

export const requestsBearerSession = (req) => {
  const headers = req.headers || {};
  if (
    headers["x-auth-mode"] !== "bearer" ||
    !hasNativeAuthClientProof(headers)
  ) {
    return false;
  }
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
