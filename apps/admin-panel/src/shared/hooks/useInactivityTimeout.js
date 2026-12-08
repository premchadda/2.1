import { useEffect, useRef } from "react";

// DOM events that prove a human is present. Anything NOT in this list
// (WebSocket frames, polling responses, storage sync, socket reconnects) must
// never reset the idle timer.
const ACTIVITY_EVENTS = [
  "mousedown",
  "mousemove",
  "keydown",
  "touchstart",
  "scroll",
  "wheel",
];

// Activity events fire dozens of times per second; one timestamp update per
// second keeps the deadline accurate without churning on every mousemove.
const ACTIVITY_THROTTLE_MS = 1000;

// How often the deadline is evaluated when no events arrive. Background tabs
// throttle this timer, which is acceptable: the deadline is wall-clock based,
// and visibilitychange re-checks immediately when the tab is shown again.
const CHECK_INTERVAL_MS = 1000;

const DEFAULT_WARNING_MS = 60 * 1000;

/**
 * Enforce an inactivity window for an authenticated session.
 *
 * - Resets on real user input only (mouse/keyboard/touch/scroll/wheel).
 * - Hidden-tab time COUNTS: visibilitychange triggers a check, it is not
 *   treated as activity, so an unattended hidden tab still expires.
 * - Fires onWarning once when the remaining time drops below warningMs and
 *   onWarningDismiss if the user becomes active again.
 * - Fires onTimeout exactly once per enabled period.
 *
 * @param {object} options
 * @param {number} options.timeoutMs Idle window in milliseconds.
 * @param {number} [options.warningMs] Warning lead time in milliseconds.
 * @param {boolean} [options.enabled] Only run while true (authenticated).
 * @param {() => void} [options.onTimeout] Called when the window elapses.
 * @param {(secondsLeft: number) => void} [options.onWarning] Called once before expiry.
 * @param {() => void} [options.onWarningDismiss] Called if activity clears the warning.
 */
export function useInactivityTimeout({
  timeoutMs,
  warningMs = DEFAULT_WARNING_MS,
  enabled = true,
  onTimeout,
  onWarning,
  onWarningDismiss,
} = {}) {
  // Latest values without re-subscribing listeners on every render: the
  // provider's logout/callback identities change on each render, and a
  // resubscribe would reset the idle clock.
  const latestRef = useRef({});
  latestRef.current = {
    timeoutMs,
    warningMs,
    onTimeout,
    onWarning,
    onWarningDismiss,
  };

  useEffect(() => {
    const initialTimeout = Number(latestRef.current.timeoutMs);
    if (!enabled || !Number.isFinite(initialTimeout) || initialTimeout <= 0) {
      return undefined;
    }

    let lastActivityAt = Date.now();
    let lastEventAt = 0;
    let warned = false;
    let expired = false;

    const checkDeadline = () => {
      if (expired) return;
      const limit = Number(latestRef.current.timeoutMs);
      if (!Number.isFinite(limit) || limit <= 0) return;
      const elapsed = Date.now() - lastActivityAt;
      if (elapsed >= limit) {
        expired = true;
        latestRef.current.onTimeout?.();
        return;
      }
      const warning = Math.min(
        Math.max(Number(latestRef.current.warningMs) || 0, 0),
        limit,
      );
      if (!warned && warning > 0 && limit - elapsed <= warning) {
        warned = true;
        latestRef.current.onWarning?.(Math.ceil((limit - elapsed) / 1000));
      }
    };

    const handleActivity = () => {
      if (expired) return;
      const now = Date.now();
      if (now - lastEventAt < ACTIVITY_THROTTLE_MS) return;
      lastEventAt = now;
      lastActivityAt = now;
      if (warned) {
        warned = false;
        latestRef.current.onWarningDismiss?.();
      }
    };

    // Only re-check on visibility change - never reset the clock here. Time
    // spent hidden must count against the deadline.
    const handleVisibilityChange = () => checkDeadline();

    ACTIVITY_EVENTS.forEach((eventName) =>
      window.addEventListener(eventName, handleActivity, {
        capture: true,
        passive: true,
      }),
    );
    document.addEventListener("visibilitychange", handleVisibilityChange);
    const interval = setInterval(checkDeadline, CHECK_INTERVAL_MS);

    return () => {
      ACTIVITY_EVENTS.forEach((eventName) =>
        window.removeEventListener(eventName, handleActivity, {
          capture: true,
        }),
      );
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      clearInterval(interval);
    };
  }, [enabled]);
}

export default useInactivityTimeout;
