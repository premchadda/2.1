import { useCallback, useEffect, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { useRegisterSW } from "virtual:pwa-register/react";
import { markUpdateApplied } from "../lib/pwaUpdate";

// How often an open admin tab re-checks sw.js for a new deploy.
const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
// Coalesce bursts of focus/visibility events into one network check.
const MIN_CHECK_GAP_MS = 60 * 1000;

/**
 * Keeps the admin service worker fresh and exposes the update state to the UI.
 *
 * Checks on mount, on focus/visibility/online and every 5 minutes while the
 * tab is visible. Previously the panel relied on the plugin's autoUpdate
 * registration, which only checked when the page happened to reload, so a
 * long-lived admin tab could run a stale bundle indefinitely.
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
    registration.update().catch(() => {});
  }, []);

  const {
    needRefresh: [needRefresh],
    offlineReady: [offlineReady],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      registrationRef.current = registration || null;
      if (registration) checkForUpdate(true);
    },
    onRegisterError(error) {
      logger.error("[Admin PWA] Service worker registration failed", error);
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
    await updateServiceWorker(true);
  }, [updateServiceWorker]);

  return { needRefresh, offlineReady, applyUpdate };
}
