import { useCallback, useEffect, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { useRegisterSW } from "virtual:pwa-register/react";
import { markUpdateApplied } from "../lib/pwaUpdate";

// How often an open tab/app re-checks sw.js for a new deploy.
const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
// Coalesce bursts of focus/visibility events into a single network check.
const MIN_CHECK_GAP_MS = 60 * 1000;

/**
 * Keeps the service worker fresh and exposes the update state to the UI.
 *
 * A new deploy is detected by re-running registration.update(): on mount, on
 * focus/visibility/online, and every 5 minutes while the tab is visible.
 * The previous prompt-only implementation checked once per HOUR, so an open
 * tab or installed PWA could keep the old bundle for a long time.
 */
export default function usePwaUpdate() {
  const registrationRef = useRef(null);
  const lastCheckRef = useRef(0);

  const checkForUpdate = useCallback((force = false) => {
    const registration = registrationRef.current;
    if (!registration) return;
    const now = Date.now();
    if (!force && now - lastCheckRef.current < MIN_CHECK_GAP_MS) return;
    lastCheckRef.current = now;
    // Resolves when no new SW exists; rejects when offline or unregistered.
    registration.update().catch(() => {});
  }, []);

  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      registrationRef.current = registration || null;
      // Check immediately: a deploy may have landed while the tab was closed
      // or the installed PWA was suspended in the background.
      if (registration) checkForUpdate(true);
    },
    onRegisterError(error) {
      logger.error("[PWA] Service worker registration failed", error);
    },
  });

  useEffect(() => {
    const checkWhenVisible = () => {
      if (document.visibilityState === "visible") checkForUpdate();
    };
    const checkOnOnline = () => checkForUpdate(true);

    window.addEventListener("focus", checkWhenVisible);
    window.addEventListener("online", checkOnOnline);
    document.addEventListener("visibilitychange", checkWhenVisible);

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") checkForUpdate();
    }, UPDATE_CHECK_INTERVAL_MS);

    return () => {
      window.removeEventListener("focus", checkWhenVisible);
      window.removeEventListener("online", checkOnOnline);
      document.removeEventListener("visibilitychange", checkWhenVisible);
      clearInterval(interval);
    };
  }, [checkForUpdate]);

  const applyUpdate = useCallback(async () => {
    markUpdateApplied();
    // true = reload the page once the new worker takes control.
    await updateServiceWorker(true);
  }, [updateServiceWorker]);

  return { needRefresh, offlineReady, applyUpdate };
}
