// The database CHECK constraint is the canonical set of persisted types.
// Translate only legacy names already used by routes, workers and clients.
const TYPES = new Set([
  "test_reminder", "result_declared", "rank_achieved", "live_test_starting",
  "test_scheduled", "offer", "system", "achievement", "streak", "subscription",
]);
const LEGACY = Object.freeze({
  general: "system",
  info: "system",
  news: "system",
  discussion: "system",
  content: "system",
  result: "result_declared",
  test_result: "result_declared",
  report: "system",
  reminder: "test_reminder",
  mock_reminder: "test_reminder",
  test: "test_scheduled",
  promo: "offer",
  purchase: "subscription",
  payment: "subscription",
  registration: "system",
  verification: "system",
  security: "system",
  order: "system",
});
export function normalizeNotificationType(value, metadata = {}) {
  const type = typeof value === "string" ? value.trim().toLowerCase() : null;
  const canonical = TYPES.has(type) ? type : Object.hasOwn(LEGACY, type) ? LEGACY[type] : null;
  if (!canonical) return null;
  const safeMetadata = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? metadata : {};
  return {
    type: canonical,
    metadata: canonical === type ? safeMetadata : { ...safeMetadata, notificationType: type },
  };
}
export const isResultNotification = (type) =>
  ["result_declared", "result", "test_result"].includes(type);
export const isReminderNotification = (type) =>
  ["test_reminder", "test_scheduled", "live_test_starting", "mock_reminder", "reminder"].includes(type);
