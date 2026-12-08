export const RESERVATION_CATEGORIES = ["UR", "OBC", "EWS", "SC", "ST"];

export function savedReservationCategory(value) {
  const category = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (category === "GENERAL") return "UR";
  return RESERVATION_CATEGORIES.includes(category) ? category : "";
}
