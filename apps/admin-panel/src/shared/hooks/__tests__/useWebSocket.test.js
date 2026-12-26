import { beforeEach, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
const socket = vi.hoisted(() => ({
  connected: true,
  on: vi.fn(),
  off: vi.fn(),
  emit: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock("socket.io-client", () => ({ io: () => socket }));
import { clearWebSocket, useWebSocket } from "../useWebSocket.js";

beforeEach(() => {
  clearWebSocket();
  vi.clearAllMocks();
});

it("retains registration until socket init rather than dropping it at 100ms", () => {
  const { result, rerender, unmount } = renderHook(
    ({ enabled }) => useWebSocket(enabled),
    { initialProps: { enabled: false } },
  );
  const listener = vi.fn();
  const cancel = result.current.on("fixture", listener);
  expect(socket.on).not.toHaveBeenCalledWith("fixture", listener);
  act(() => rerender({ enabled: true }));
  expect(socket.on).toHaveBeenCalledWith("fixture", listener);
  const ack = vi.fn();
  result.current.emit("fixture:join", { id: 42 }, ack);
  expect(socket.emit).toHaveBeenCalledWith("fixture:join", { id: 42 }, ack);
  cancel();
  expect(socket.off).toHaveBeenCalledWith("fixture", listener);
  unmount();
});
