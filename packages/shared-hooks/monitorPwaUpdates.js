export const UPDATE_CHECK_INTERVAL_MS = 60_000;
const MIN_CHECK_GAP_MS = 15_000;

// Watch native waiting workers: Workbox's window heuristic can confuse a fast
// second deploy with the first installation when both happen within a minute.
export function monitorPwaUpdates(
  registration,
  serviceWorker,
  onAvailable,
  {
    doc = document,
    win = window,
    isOnline = () => navigator.onLine !== false,
  } = {},
) {
  let currentController = serviceWorker.controller;
  let installing;
  let lastCheck = -Infinity;
  let checking = false;
  let disposed = false;
  let controllerChanged = false;
  let approvedReload = null;
  let waitingWorker;

  const finishActivation = () => {
    controllerChanged = true;
    onAvailable();
    // Activation in another tab is never consent to reload this tab.
    const reload = approvedReload;
    approvedReload = null;
    reload?.();
  };

  const onWaitingState = () => {
    // An open tab without a controller may never get controllerchange.
    // Wait for this exact worker to become the registration's activated worker.
    if (!waitingWorker || waitingWorker.state !== "activated") return;
    if (registration.active === waitingWorker) finishActivation();
  };

  const watchWaiting = (worker) => {
    if (worker === waitingWorker) return;
    waitingWorker?.removeEventListener?.("statechange", onWaitingState);
    waitingWorker = worker;
    waitingWorker?.addEventListener?.("statechange", onWaitingState);
  };

  const reportWaiting = () => {
    if (disposed) return;
    if (registration.waiting && (currentController || registration.active)) {
      watchWaiting(registration.waiting);
      onAvailable();
    }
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
    if (!currentController || previous === currentController) return;
    if (!previous && currentController !== waitingWorker) return;
    finishActivation();
  };

  const check = (resume = false) => {
    if (
      disposed ||
      checking ||
      !isOnline() ||
      registration.installing ||
      registration.waiting ||
      doc.visibilityState === "hidden"
    )
      return;
    const now = Date.now();
    if (!resume && now - lastCheck < MIN_CHECK_GAP_MS) return;
    lastCheck = now;
    checking = true;
    Promise.resolve()
      .then(() => !disposed && registration.update())
      .then(reportWaiting)
      .catch(() => {}) // Unregistered or temporarily offline.
      .finally(() => {
        checking = false;
      });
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
      const waiting = registration.waiting;
      if (!waiting) throw new Error("No waiting update found");
      watchWaiting(waiting);
      approvedReload = reload;
      try {
        // Workbox's generated worker accepts this message in prompt mode.
        waiting.postMessage({ type: "SKIP_WAITING" });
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
      watchWaiting(undefined);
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
