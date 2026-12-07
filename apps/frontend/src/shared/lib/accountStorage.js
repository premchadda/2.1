export const getAccountId = (user) =>
  user?.id || user?._id || user?.email || "guest";

export const getAccountStorageKey = (baseKey, user) =>
  `${baseKey}:${getAccountId(user)}`;
