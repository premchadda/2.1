import { useCallback, useEffect, useRef, useState } from "react";
import { logger } from "@trstprep/shared-config";
import { markUpdateApplied } from "../lib/pwaUpdate";

export const UPDATE_CHECK_INTERVAL_MS = 60_000;
const MIN_CHECK_GAP_MS = 15_000;

// Watch native waiting workers: Workbox's window heuristic can confuse a fast
// second deploy with the first installation when both happen within a minute.
export function monitorPwaUpdates(registration, serviceWorker, onAvailable, {
  doc = document,
  win = window,
  isOnline = () => navigator.onLine !== false,
} = {}) {
  let currentController = serviceWorker.controller;
  let installing;
  let lastCheck = -Infinity;
  let checking = false;
  let disposed = false;
  let controllerChanged = false;
  let approvedReload = null;

  const reportWaiting = () => {
    if (disposed) return;
    if (registration.waiting && (currentController || registration.active)) onAvailable();
  };

  const watchInstalling = () => {
    installing?.removeEventListener("statechange", reportWaiting);
    installing = registration.installing;
    installing?.addEventListener("statechange", reportWaiting);
    reportWaiting();
  };

  const onControllerChange = () => {
    const previous = currentController;
    currentController = serviceWorker.controller;
    if (!previous || !currentController || previous === currentController) return;
    controllerChanged = true;
    onAvailable();
    // Activation in another tab is never consent to reload this tab.
    const reload = approvedReload;
    approvedReload = null;
    reload?.();
  };

  const check = (resume = false) => {
    if (
      disposed || checking || !isOnline() || registration.installing ||
      registration.waiting || doc.visibilityState === "hidden"
    ) return;
    const now = Date.now();
    if (!resume && now - lastCheck < MIN_CHECK_GAP_MS) return;
    lastCheck = now;
    checking = true;
    Promise.resolve()
      .then(() => !disposed && registration.update())
      .then(reportWaiting)
      .catch(() => {}) // Unregistered or temporarily offline.
      .finally(() => { checking = false; });
  };

  const onVisible = () => check();
  const onOnline = () => check(true);
  registration.addEventListener("updatefound", watchInstalling);
  serviceWorker.addEventListener("controllerchange", onControllerChange);
  doc.addEventListener("visibilitychange", onVisible);
  win.addEventListener("focus", onVisible);
  win.addEventListener("pageshow", onVisible);
  win.addEventListener("online", onOnline);
  const timer = win.setInterval(onVisible, UPDATE_CHECK_INTERVAL_MS);
  watchInstalling();
  check(true);

  return {
    apply(reload) {
      if (controllerChanged && !registration.waiting) {
        reload();
        return;
      }
      if (!registration.waiting) throw new Error("No waiting update found");
      approvedReload = reload;
      try {
        // Workbox's generated worker accepts this message in prompt mode.
        registration.waiting.postMessage({ type: "SKIP_WAITING" });
      } catch (error) {
        approvedReload = null;
        throw error;
      }
    },
    cancel() {
      approvedReload = null;
    },
    dispose() {
      disposed = true;
      approvedReload = null;
      win.clearInterval(timer);
      registration.removeEventListener("updatefound", watchInstalling);
      installing?.removeEventListener("statechange", reportWaiting);
      serviceWorker.removeEventListener("controllerchange", onControllerChange);
      doc.removeEventListener("visibilitychange", onVisible);
      win.removeEventListener("focus", onVisible);
      win.removeEventListener("pageshow", onVisible);
      win.removeEventListener("online", onOnline);
    },
  };
}

export default function usePwaUpdate() {
  const monitorRef = useRef(null);
  const [needRefresh, setNeedRefresh] = useState(false);

  useEffect(() => {
    if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
    let active = true;
    const sw = navigator.serviceWorker;
    const base = import.meta.env.BASE_URL;
    sw.register(`${base}sw.js`, { updateViaCache: "none" })
      .then((registration) => {
        if (active) monitorRef.current = monitorPwaUpdates(
          registration, sw, () => setNeedRefresh(true),
        );
      })
      .catch((error) => {
        if (active) logger.error("[PWA] Service worker registration failed", error);
      });
    return () => {
      active = false;
      monitorRef.current?.dispose();
      monitorRef.current = null;
    };
  }, []);

  const cancelUpdate = useCallback(() => monitorRef.current?.cancel(), []);

  const applyUpdate = useCallback((canReload, onBlocked) => {
    if (!monitorRef.current) throw new Error("Service worker is not ready");
    monitorRef.current.apply(() => {
      if (!canReload()) {
        onBlocked?.();
        return;
      }
      markUpdateApplied();
      window.location.reload();
    });
  }, []);

  return { needRefresh, applyUpdate, cancelUpdate };
}
