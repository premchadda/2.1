// Shared helpers for the PWA update experience (service worker refresh).
//
// Why this exists: a deployed build only reaches an open tab/PWA when the
// service worker is (a) re-checked and (b) allowed to activate. The checks
// here decide when a reload is safe and how the "upgraded" moment is
// remembered across the reload.

// Session marker written right before a service-worker reload. The next
// mount reads and clears it to show the "interface upgraded" celebration.
export const PWA_UPDATED_AT_KEY = "trstprep:pwa-updated-at";

// Routes where a service-worker reload could destroy in-progress work:
// exam attempts, practice sessions, quizzes and PYPs all keep answers in
// component state, not just the server. Keep this list in sync with App.jsx.
const ACTIVE_TEST_PATTERNS = [
  /^\/[^/]+\/tests\/[^/]+/, // /:seriesSlug/tests/:testId(/instructions|/result|/review)
  /^\/test\/[^/]+/, // /test/:seriesId/:testId
  /^\/test-(result|review)\//, // /test-result/... and /test-review/...
  /^\/live-tests\/[^/]+/, // live test interface, review, leaderboard
  /^\/live-test-results\/[^/]+/i,
  /^\/pyp\/[^/]+\/test/, // previous-year-paper attempt
  /^\/catalog-quiz\//, // catalog quiz attempt
  /^\/quizzes\/tests\/[^/]+/, // quiz instructions
  /^\/practice(\/|$)/, // practice lab sessions
];

/**
 * True when the current route is an in-progress test-like experience where an
 * update reload is unacceptable. The test interface can additionally set
 * sessionStorage.trstprep_active_test = "true" for extra safety.
 */
export function isActiveTestPath(pathname = "") {
  if (
    ACTIVE_TEST_PATTERNS.some((pattern) => pattern.test(pathname.toLowerCase()))
  ) {
    return true;
  }
  try {
    return sessionStorage.getItem("trstprep_active_test") === "true";
  } catch {
    return false;
  }
}

export function isAuthUpdatePath(pathname = "") {
  return /^\/(login|signup|verify-email|forgot-password|reset-password)(\/|$)/i.test(
    pathname,
  );
}

/**
 * True while the user is typing or a modal is open.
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
  const dialogs = document.querySelectorAll(
    '[role="dialog"], [aria-modal="true"]',
  );
  return Array.from(dialogs).some(
    (dialog) => !dialog.closest('[hidden], [inert], [aria-hidden="true"]'),
  );
}

/** Remember that an update was applied, so the next load can celebrate it. */
export function markUpdateApplied() {
  try {
    sessionStorage.setItem(PWA_UPDATED_AT_KEY, String(Date.now()));
  } catch {
    // Storage can be unavailable (private mode / quota); the reload still works.
  }
}

/**
 * Read-and-clear the upgrade marker. Returns true only for a recent marker, so
 * a stale sessionStorage value from days ago never triggers the celebration.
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
