import { getAssetUrl } from "../config/assets-config.js";

// Vercel, the Vite proxy, and self-hosted nginx all forward this route.
// Keep local profile URLs first-party rather than applying the generic asset host.
export const resolveProfileMedia = (asset) => {
  if (typeof asset !== "string" || !asset.startsWith("/assets/avatar/")) {
    return getAssetUrl(asset);
  }
  // Older deployments advertised even a missing-photo placeholder as
  // immutable for a year. A stable cache version bypasses that old entry.
  const [pathname, query = ""] = asset.split("?", 2);
  const params = new URLSearchParams(query);
  params.set("profile-media", "2");
  return `${pathname}?${params}`;
};

const assetValue = (profile, mainKey, aliases) =>
  Object.hasOwn(profile, mainKey)
    ? profile[mainKey]
    : aliases.map((key) => profile[key]).find(Boolean);

export const profileMediaFrom = (profile) => ({
  avatar: resolveProfileMedia(
    assetValue(profile, "avatar", ["avatar_url", "avatarUrl"]),
  ),
  banner: resolveProfileMedia(
    assetValue(profile, "banner", ["banner_url", "bannerUrl"]),
  ),
});
