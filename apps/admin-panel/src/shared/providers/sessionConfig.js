/**
 * Admin session policy.
 *
 * CRIT-04 in docs/admin-panel/SECURITY_AUDIT_REPORT.json documents a 30-minute
 * inactivity policy for the admin console. This is the single source of truth
 * for that value: AuthProvider feeds it to useInactivityTimeout, so changing
 * the number here changes enforcement everywhere (never hardcode a second
 * value in the hook or the provider).
 */
export const SESSION_CONFIG = Object.freeze({
  // Idle window after which an authenticated admin is signed out.
  inactivityTimeout: 30 * 60 * 1000,
  // Warning shown shortly before the sign-out (policy cap: 60 seconds).
  inactivityWarning: 60 * 1000,
});

export default SESSION_CONFIG;
