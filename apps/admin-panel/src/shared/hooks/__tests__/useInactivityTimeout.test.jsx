// @vitest-environment happy-dom
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useInactivityTimeout } from "../useInactivityTimeout.js";

const TIMEOUT = 30_000;

const advance = (ms) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

const fire = (target, eventName) =>
  act(() => {
    target.dispatchEvent(new Event(eventName));
  });

const renderTimer = (overrides = {}) => {
  const onTimeout = vi.fn();
  const onWarning = vi.fn();
  const onWarningDismiss = vi.fn();
  const view = renderHook((props) => useInactivityTimeout(props), {
    initialProps: {
      timeoutMs: TIMEOUT,
      warningMs: 5_000,
      enabled: true,
      onTimeout,
      onWarning,
      onWarningDismiss,
      ...overrides,
    },
  });
  return { ...view, onTimeout, onWarning, onWarningDismiss };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useInactivityTimeout", () => {
  test("times out once the inactivity window elapses", () => {
    const { onTimeout } = renderTimer();

    advance(TIMEOUT - 1_000);
    expect(onTimeout).not.toHaveBeenCalled();

    advance(1_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);

    // Never fires twice for the same idle period.
    advance(60_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  test("activity resets the timer", () => {
    const { onTimeout } = renderTimer();

    advance(20_000);
    fire(window, "mousemove");

    advance(20_000);
    expect(onTimeout).not.toHaveBeenCalled();

    // 30s after the last activity, not 30s after mount.
    advance(10_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  test("does not log out while the admin keeps interacting", () => {
    const { onTimeout } = renderTimer();

    for (let i = 0; i < 10; i++) {
      advance(10_000);
      fire(window, i % 2 === 0 ? "keydown" : "mousemove");
    }

    expect(onTimeout).not.toHaveBeenCalled();
  });

  test("hidden-tab time counts: returning to the tab does not reset the clock", () => {
    const { onTimeout } = renderTimer();

    advance(20_000);
    fire(document, "visibilitychange"); // tab hidden
    advance(5_000);
    fire(document, "visibilitychange"); // tab visible again
    expect(onTimeout).not.toHaveBeenCalled();

    // Only 5s left even though the tab was returned to just now.
    advance(5_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  test("expires while the tab stays hidden", () => {
    const { onTimeout } = renderTimer();

    advance(25_000);
    fire(document, "visibilitychange");
    advance(5_000);

    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  test("re-checks immediately on visibilitychange", () => {
    const { onTimeout } = renderTimer({ timeoutMs: 1_500 });

    // Interval ticks at 1000ms only; 1500ms has elapsed but not been checked.
    advance(1_500);
    expect(onTimeout).not.toHaveBeenCalled();

    fire(document, "visibilitychange");
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  test("background traffic does not count as activity", () => {
    const { onTimeout } = renderTimer();

    advance(20_000);
    fire(window, "message"); // websocket / polling payload
    fire(window, "online");
    fire(window, "focus");

    advance(10_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  test("warns once before expiry and dismisses the warning on activity", () => {
    const { onWarning, onWarningDismiss, onTimeout } = renderTimer({
      timeoutMs: 10_000,
      warningMs: 3_000,
    });

    advance(7_000);
    expect(onWarning).toHaveBeenCalledTimes(1);

    advance(1_000);
    expect(onWarning).toHaveBeenCalledTimes(1); // once per idle period

    fire(window, "touchstart");
    expect(onWarningDismiss).toHaveBeenCalledTimes(1);

    advance(5_000);
    expect(onWarning).toHaveBeenCalledTimes(1); // 5s < 7s threshold

    advance(2_000);
    expect(onWarning).toHaveBeenCalledTimes(2);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  test("does nothing when disabled", () => {
    const { onTimeout } = renderTimer({ enabled: false });

    advance(TIMEOUT * 2);
    expect(onTimeout).not.toHaveBeenCalled();
  });

  test("stops checking after unmount", () => {
    const { onTimeout, unmount } = renderTimer();

    advance(10_000);
    unmount();
    advance(TIMEOUT * 2);

    expect(onTimeout).not.toHaveBeenCalled();
  });
});
