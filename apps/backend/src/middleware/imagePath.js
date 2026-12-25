import fs from "node:fs/promises";
import path from "node:path";

export const IMAGE_EXT_RE = /\.(jpg|jpeg|png|gif|webp|avif|svg)$/i;
export const PUBLIC_PROFILE_ASSET_RE = /^(avatar|banner)_\d+_/i;

// Express.static decodes once. Reject separator tricks and dot segments instead
// of silently normalizing them to a different authorization target.
export function decodeAssetPath(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || /%2f|%5c/i.test(raw))
    return null;
  try {
    const decoded = decodeURIComponent(raw);
    if (
      decoded.includes("\\") ||
      [...decoded].some(
        (ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127,
      ) ||
      decoded.split("/").some((part) => part.startsWith("."))
    )
      return null;
    return decoded;
  } catch {
    return null;
  }
}

export function isPublicProfilePath(decoded) {
  if (typeof decoded !== "string") return false;
  const parts = decoded.split("/").filter(Boolean);
  return (
    (parts.length === 1 ||
      (parts.length === 2 && ["avatars", "images"].includes(parts[0]))) &&
    PUBLIC_PROFILE_ASSET_RE.test(parts.at(-1) || "") &&
    IMAGE_EXT_RE.test(parts.at(-1) || "")
  );
}

export function requiresAssetAuth(decoded, storage = false) {
  if (!storage && isPublicProfilePath(decoded)) return false;
  return (
    IMAGE_EXT_RE.test(decoded) ||
    (storage
      ? /\.(pdf|json|csv|xlsx|xls)$/i.test(decoded)
      : /\.(pdf|json|csv|xlsx|xls|mp4|webm|mkv)$/i.test(decoded) ||
        /\/test-imports\//i.test(decoded))
  );
}

// Fail closed for existing symlinks or path aliases; permit not-yet-existing
// canonical names so legacy missing-profile fallback continues to work.
export async function resolveAssetFile(root, decoded) {
  const candidate = path.resolve(root, "." + decoded);
  if (!candidate.startsWith(root + path.sep) && candidate !== root) return null;
  let current = candidate;
  while (true) {
    try {
      if ((await fs.realpath(current)) !== current) return null;
      return candidate;
    } catch (error) {
      if (error.code !== "ENOENT") return null;
      // Dangling symlinks must also be rejected.
      try {
        if ((await fs.lstat(current)).isSymbolicLink()) return null;
      } catch (lstatError) {
        if (lstatError.code !== "ENOENT") return null;
      }
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
}

export function guardAssetPath(root, { storage = false, requireAuth } = {}) {
  return async (req, res, next) => {
    const decoded = decodeAssetPath(req.path);
    res.set("Cache-Control", "private, no-store, must-revalidate");
    res.set("Vary", "Cookie, Authorization");
    if (!decoded || !(await resolveAssetFile(root, decoded)))
      return res.status(400).end();
    req.decodedAssetPath = decoded;
    if (requiresAssetAuth(decoded, storage)) return requireAuth(req, res, next);
    return next();
  };
}
