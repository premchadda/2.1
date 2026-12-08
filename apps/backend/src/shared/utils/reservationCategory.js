const CATEGORIES = new Set(["UR", "OBC", "EWS", "SC", "ST"]);

export function normalizeReservationCategory(value) {
  const category = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (category === "GENERAL") return "UR";
  return CATEGORIES.has(category) ? category : null;
}
