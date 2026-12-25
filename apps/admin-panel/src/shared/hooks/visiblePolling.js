// Suspend interval work while the tab is hidden. Refresh immediately when
// visible again, and avoid overlapping slow requests from the same poller.
// Initial foreground data loading remains the caller's responsibility.
export function startVisiblePolling(callback, intervalMs, doc = document) {
  let timer;
  let inFlight = false;
  let stopped = false;

  const tick = async () => {
    if (stopped || doc.hidden || inFlight) return;
    inFlight = true;
    try {
      await callback();
    } finally {
      inFlight = false;
    }
  };
  // Existing API callbacks handle their errors. Never leave a timer rejection
  // unhandled if a caller throws before its own catch.
  const run = () => void tick().catch(() => {});
  const sync = (refresh = false) => {
    clearInterval(timer);
    if (stopped || doc.hidden) return;
    if (refresh) run();
    timer = setInterval(run, intervalMs);
  };
  const visibilityChanged = () => sync(true);
  doc.addEventListener("visibilitychange", visibilityChanged);
  sync();
  return () => {
    stopped = true;
    clearInterval(timer);
    doc.removeEventListener("visibilitychange", visibilityChanged);
  };
}
