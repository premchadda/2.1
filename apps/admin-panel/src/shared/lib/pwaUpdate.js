// Helpers for the admin-panel service-worker update experience.

export const PWA_UPDATED_AT_KEY = "trstprep-admin:pwa-updated-at";

/**
 * True while the admin is typing or a modal is open. The auto-update countdown
 * pauses then, so a reload never destroys a half-edited form. The prompt stays
 * visible for a manual update.
 */
export function isUserEditing() {
  if (typeof document === "undefined") return false;
  const active = document.activeElement;
  const tag = active?.tagName;
  if (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    active?.isContentEditable
  ) {
    return true;
  }
  return Boolean(
    document.querySelector('[role="dialog"], [aria-modal="true"]'),
  );
}

/** Remember that an update was applied, so the next load can celebrate it. */
export function markUpdateApplied() {
  try {
    sessionStorage.setItem(PWA_UPDATED_AT_KEY, String(Date.now()));
  } catch {
    // Storage can be unavailable; the reload still works.
  }
}

/**
 * Read-and-clear the upgrade marker. Returns true only for a recent marker, so
 * a stale sessionStorage value never triggers the celebration.
 */
export function consumeJustUpdated(maxAgeMs = 2 * 60 * 1000) {
  try {
    const raw = sessionStorage.getItem(PWA_UPDATED_AT_KEY);
    if (!raw) return false;
    sessionStorage.removeItem(PWA_UPDATED_AT_KEY);
    const at = Number(raw);
    return Number.isFinite(at) && Date.now() - at <= maxAgeMs;
  } catch {
    return false;
  }
}
