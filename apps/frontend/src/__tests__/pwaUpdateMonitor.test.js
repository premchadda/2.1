import { afterEach, describe, expect, it, vi } from "vitest";
import {
  monitorPwaUpdates,
  UPDATE_CHECK_INTERVAL_MS,
} from "../shared/hooks/usePwaUpdate";

function setup({ controller = {}, waiting = null } = {}) {
  vi.useFakeTimers();
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const win = Object.assign(new EventTarget(), { setInterval, clearInterval });
  const active = controller;
  const serviceWorker = Object.assign(new EventTarget(), { controller });
  const registration = Object.assign(new EventTarget(), {
    active,
    waiting,
    installing: null,
    update: vi.fn().mockResolvedValue(undefined),
  });
  let online = true;
  const onAvailable = vi.fn();
  const monitor = monitorPwaUpdates(registration, serviceWorker, onAvailable, {
    doc,
    win,
    isOnline: () => online,
  });
  return {
    doc,
    win,
    registration,
    serviceWorker,
    onAvailable,
    monitor,
    setOnline(value) {
      online = value;
    },
  };
}

afterEach(() => vi.useRealTimers());

describe("native PWA update monitor", () => {
  it("offers an already waiting release immediately without requesting activation", () => {
    const waiting = { postMessage: vi.fn() };
    const { monitor, onAvailable } = setup({ waiting });
    expect(onAvailable).toHaveBeenCalledTimes(1);
    expect(waiting.postMessage).not.toHaveBeenCalled();
    monitor.dispose();
  });

  it("detects a newly installed waiting release without a refresh", async () => {
    const { registration, onAvailable, monitor } = setup();
    await vi.advanceTimersByTimeAsync(0);
    const installing = new EventTarget();
    registration.installing = installing;
    registration.dispatchEvent(new Event("updatefound"));
    registration.waiting = installing;
    registration.installing = null;
    installing.dispatchEvent(new Event("statechange"));
    expect(onAvailable).toHaveBeenCalledTimes(1);
    monitor.dispose();
  });

  it("rechecks early, each foreground minute, and on network recovery without doing hidden/offline work", async () => {
    const { registration, doc, win, monitor, setOnline } = setup();
    await vi.advanceTimersByTimeAsync(0);
    expect(registration.update).toHaveBeenCalledTimes(1);
    win.dispatchEvent(new Event("focus"));
    doc.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(registration.update).toHaveBeenCalledTimes(2);
    doc.visibilityState = "hidden";
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(registration.update).toHaveBeenCalledTimes(2);
    doc.visibilityState = "visible";
    setOnline(false);
    win.dispatchEvent(new Event("pageshow"));
    await vi.advanceTimersByTimeAsync(0);
    expect(registration.update).toHaveBeenCalledTimes(2);
    setOnline(true);
    win.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(registration.update).toHaveBeenCalledTimes(3);
    monitor.dispose();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_INTERVAL_MS);
    expect(registration.update).toHaveBeenCalledTimes(3);
  });

  it("does not mistake gaining a first controller for a new release", () => {
    const { monitor, serviceWorker, onAvailable } = setup({ controller: null });
    serviceWorker.controller = {};
    serviceWorker.dispatchEvent(new Event("controllerchange"));
    expect(onAvailable).not.toHaveBeenCalled();
    monitor.dispose();
  });

  it("prompts, but never reloads automatically after another tab activates a release", () => {
    const { monitor, serviceWorker, onAvailable } = setup();
    serviceWorker.controller = {};
    serviceWorker.dispatchEvent(new Event("controllerchange"));
    expect(onAvailable).toHaveBeenCalledTimes(1);
    const authorizedReload = vi.fn();
    expect(authorizedReload).not.toHaveBeenCalled();
    monitor.apply(authorizedReload);
    expect(authorizedReload).toHaveBeenCalledTimes(1);
    monitor.dispose();
  });

  it("completes an approved update only when its controller takes over", () => {
    const waiting = { postMessage: vi.fn() };
    const { monitor, registration, serviceWorker } = setup({ waiting });
    const reload = vi.fn();
    monitor.apply(reload);
    expect(reload).not.toHaveBeenCalled();
    registration.waiting = null;
    serviceWorker.controller = {};
    serviceWorker.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledTimes(1);
    serviceWorker.controller = {};
    serviceWorker.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledTimes(1);
    monitor.dispose();
  });

  it.each([false, true])(
    "applies a waiting update in an uncontrolled tab (claims tab: %s)",
    (claimsTab) => {
      const waiting = Object.assign(new EventTarget(), {
        state: "installed",
        postMessage: vi.fn(),
      });
      const { monitor, registration, serviceWorker } = setup({
        controller: null,
        waiting,
      });
      registration.active = {};
      const reload = vi.fn();
      monitor.apply(reload);
      expect(reload).not.toHaveBeenCalled();

      registration.waiting = null;
      registration.active = waiting;
      if (claimsTab) {
        serviceWorker.controller = waiting;
        serviceWorker.dispatchEvent(new Event("controllerchange"));
      }
      waiting.state = "activated";
      waiting.dispatchEvent(new Event("statechange"));
      expect(reload).toHaveBeenCalledTimes(1);
      monitor.dispose();
    },
  );

  it("does not reload after approval is withdrawn while the worker activates", () => {
    const waiting = Object.assign(new EventTarget(), {
      state: "installed",
      postMessage: vi.fn(),
    });
    const { monitor, registration } = setup({ waiting });
    const reload = vi.fn();
    monitor.apply(reload);
    monitor.cancel();
    registration.waiting = null;
    registration.active = waiting;
    waiting.state = "activated";
    waiting.dispatchEvent(new Event("statechange"));
    expect(reload).not.toHaveBeenCalled();
    monitor.apply(reload);
    expect(reload).toHaveBeenCalledTimes(1);
    monitor.dispose();
  });

  it("activates only on explicit request, and cancellation clears reload permission", () => {
    const waiting = { postMessage: vi.fn() };
    const { monitor, registration, serviceWorker } = setup({ waiting });
    const reload = vi.fn();
    monitor.apply(reload);
    expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
    expect(reload).not.toHaveBeenCalled();
    monitor.cancel();
    registration.waiting = null;
    serviceWorker.controller = {};
    serviceWorker.dispatchEvent(new Event("controllerchange"));
    expect(reload).not.toHaveBeenCalled();
    monitor.apply(reload);
    expect(reload).toHaveBeenCalledTimes(1);
    monitor.dispose();
  });
});
