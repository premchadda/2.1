import { afterEach, expect, it, vi } from "vitest";
import { startVisiblePolling } from "../visiblePolling.js";
import { createLogBatcher, mergeLogRows } from "../logBatching.js";

afterEach(()=>vi.useRealTimers());

it("zero hidden poll calls, immediate resume and no overlapping work", async () => {
  vi.useFakeTimers();
  const doc = new EventTarget();
  doc.hidden = false;
  let done;
  const callback = vi.fn(() => new Promise(resolve => { done = resolve; }));
  const stop = startVisiblePolling(callback, 1000, doc);
  await vi.advanceTimersByTimeAsync(1000);
  await vi.advanceTimersByTimeAsync(5000);
  expect(callback).toHaveBeenCalledTimes(1);
  done();
  await vi.advanceTimersByTimeAsync(0);
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(60000);
  expect(callback).toHaveBeenCalledTimes(1);
  doc.hidden = false;
  doc.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(0);
  expect(callback).toHaveBeenCalledTimes(2);
  done();
  stop();
  await vi.advanceTimersByTimeAsync(10000);
  expect(callback).toHaveBeenCalledTimes(2);
});

it("1000 live log frames become one state batch and dedupe catch-up history", async () => {
  vi.useFakeTimers();
  const callback = vi.fn();
  const batcher = createLogBatcher(callback, 250, 1000);
  for (let id=1;id<=1000;id++) batcher.push({id});
  expect(callback).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(250);
  expect(callback).toHaveBeenCalledTimes(1);
  expect(callback.mock.calls[0][0]).toHaveLength(1000);
  const merged=mergeLogRows([{id:1},{id:3}],[{id:2},{id:3},{id:4}],3);
  expect(merged.map(x=>x.id)).toEqual([2,3,4]);
  batcher.push({id:1001});
  batcher.clear();
  await vi.advanceTimersByTimeAsync(250);
  expect(callback).toHaveBeenCalledTimes(1);
});
