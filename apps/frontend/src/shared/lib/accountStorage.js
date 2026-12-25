export const getAccountId = (user) =>
  user?.id || user?._id || user?.email || "guest";

export const getAccountStorageKey = (baseKey, user) =>
  `${baseKey}:${getAccountId(user)}`;

// Cache/React scope for entitlement-filtered study content. Role or Pro-status
// updates for the same account must discard content from the previous view.
export function getStudyViewerScope(user) {
  if (!user) return "guest";
  const pro =
    Boolean(user.isProUser ?? user.is_pro_user) &&
    (!user.proPassExpiry || Date.parse(user.proPassExpiry) > Date.now());
  return JSON.stringify([getAccountId(user), user.role || "", pro]);
}
