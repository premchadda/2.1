import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDebounce } from "@trstprep/shared-hooks/useDebounce";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const advance = (ms) => act(() => vi.advanceTimersByTime(ms));

it("flushes the latest of continual changes at maxWait, then debounces a new burst", () => {
  const { result, rerender } = renderHook(
    ({ value }) => useDebounce(value, { delay: 100, maxWait: 200 }),
    { initialProps: { value: "initial" } },
  );
  advance(500);
  rerender({ value: "a" });
  advance(70);
  rerender({ value: "ab" });
  advance(70);
  rerender({ value: "abc" });
  advance(59);
  expect(result.current).toBe("initial");
  advance(1);
  expect(result.current).toBe("abc");
  rerender({ value: "abcd" });
  advance(99);
  expect(result.current).toBe("abc");
  advance(1);
  expect(result.current).toBe("abcd");
});

it("cancels pending work on unmount and when the input returns to the last output", () => {
  const { result, rerender, unmount } = renderHook(
    ({ value }) => useDebounce(value, 100),
    { initialProps: { value: "original" } },
  );
  rerender({ value: "intermediate" });
  advance(70);
  rerender({ value: "original" });
  advance(100);
  expect(result.current).toBe("original");
  expect(vi.getTimerCount()).toBe(0);
  rerender({ value: "last" });
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("does not invoke function-valued state as an updater", () => {
  const first = vi.fn();
  const second = vi.fn();
  const { result, rerender } = renderHook(
    ({ value }) => useDebounce(value, 20),
    { initialProps: { value: first } },
  );
  expect(result.current).toBe(first);
  rerender({ value: second });
  advance(20);
  expect(result.current).toBe(second);
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
});
