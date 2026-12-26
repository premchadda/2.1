import { act, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AnimatedHero from "../shared/components/common/AnimatedHero";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("stops decorative canvas frames offscreen, resumes once, and cleans up when motion is reduced or unmounted", () => {
  let intersection;
  let preferenceChange;
  const frames = new Map();
  let nextId = 0;
  let idle;
  const disconnect = vi.fn();
  const clearRect = vi.fn();
  const context = {
    clearRect,
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  vi.spyOn(
    HTMLCanvasElement.prototype,
    "getBoundingClientRect",
  ).mockReturnValue({
    top: 0,
    bottom: 300,
    left: 0,
    right: 500,
    width: 500,
    height: 300,
  });
  vi.stubGlobal("requestAnimationFrame", (fn) => {
    const id = ++nextId;
    frames.set(id, fn);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id) => frames.delete(id));
  vi.stubGlobal("requestIdleCallback", (fn) => {
    idle = fn;
    return 1;
  });
  vi.stubGlobal("cancelIdleCallback", () => {
    idle = null;
  });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(fn) {
        intersection = fn;
      }
      observe() {}
      disconnect() {
        disconnect();
      }
    },
  );
  vi.stubGlobal("ResizeObserver", undefined);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: (_name, fn) => {
      preferenceChange = fn;
    },
    removeEventListener: vi.fn(),
  }));

  const runIdle = () =>
    act(() => {
      const fn = idle;
      idle = null;
      fn?.();
    });
  const runFrame = () =>
    act(() => {
      const snapshot = [...frames.values()];
      frames.clear();
      snapshot.forEach((fn) => fn());
    });

  const { unmount } = render(<AnimatedHero pageType="home" title="Fixture" />);
  runIdle();
  expect(frames.size).toBe(1);
  runFrame();
  expect(clearRect).toHaveBeenCalledTimes(1);
  expect(frames.size).toBe(1);

  act(() => intersection([{ isIntersecting: false }]));
  expect(frames.size).toBe(0);
  runIdle();
  runFrame();
  expect(clearRect).toHaveBeenCalledTimes(1);

  act(() => intersection([{ isIntersecting: true }]));
  runIdle();
  expect(frames.size).toBe(1);
  runFrame();
  expect(clearRect).toHaveBeenCalledTimes(2);

  act(() => preferenceChange({ matches: true }));
  expect(frames.size).toBe(0);
  expect(clearRect).toHaveBeenCalledTimes(3);
  runFrame();
  expect(clearRect).toHaveBeenCalledTimes(3);
  unmount();
  expect(disconnect).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});
