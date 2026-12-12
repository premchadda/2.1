import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import LiveTestLeaderboard from "../pages/tests/LiveTestLeaderboard";

const ws = vi.hoisted(() => {
  const listeners = new Map();
  const socket = { connected: true };
  const push = (event, data) => listeners.get(event)?.forEach((cb) => cb(data));
  return {
    socket,
    listeners,
    push,
    ready: true,
    useAuth: { id: "learner" },
    on: (event, cb) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(cb);
      return () => listeners.get(event).delete(cb);
    },
    emit: vi.fn(),
    get: vi.fn(),
  };
});

vi.mock("../shared/hooks/useWebSocket", () => ({
  useWebSocket: () => ws,
}));
vi.mock("../shared/lib/websocket", () => ({
  isLiveLeaderboardSocketReady: () => ws.socket.connected && ws.ready,
}));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: ws.useAuth }),
}));
vi.mock("../shared/lib/dataService", () => ({ api: { get: ws.get } }));

const row = (score) => ({
  rank: 1,
  user_id: "learner",
  user_name: "Test Learner",
  is_current_user: true,
  score,
});
const response = (...rows) => ({ data: { data: rows } });

function openLeaderboard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/live-tests/cgl-night/leaderboard"]}>
        <Routes>
          <Route
            path="/live-tests/:liveTestId/leaderboard"
            element={<LiveTestLeaderboard />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return {
    close: () => {
      view.unmount();
      client.clear();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  ws.socket.connected = true;
  ws.ready = true;
  ws.useAuth = { id: "learner" };
  ws.emit.mockReset();
  ws.get.mockReset();
  ws.listeners.clear();
});

it("refreshes slug-based standby once for a same-session burst and after reconnect", async () => {
  ws.emit.mockImplementation((event, data, ack) => {
    if (event === "live-tests:join") {
      expect(data).toEqual({ testId: "cgl-night", scope: "leaderboard" });
      ack({
        success: true,
        scope: "leaderboard",
        testId: 81,
        participantCount: 2,
      });
    }
  });
  ws.get.mockResolvedValue(response(row(50)));
  const { close } = openLeaderboard();
  try {
    expect(await screen.findByText("Test Learner")).toBeInTheDocument();
    expect(screen.getByText("Your Position")).toBeInTheDocument();
    expect(screen.getByText("2 online")).toBeInTheDocument();
    expect(ws.get).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();

    act(() => ws.push("live-leaderboard:changed", { testId: 82 }));
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(ws.get).toHaveBeenCalledTimes(1);

    ws.get.mockResolvedValue(response(row(75)));
    act(() => {
      for (let i = 0; i < 20; i++) {
        ws.push("live-leaderboard:changed", { testId: 81 });
      }
    });
    await act(() => vi.advanceTimersByTimeAsync(249));
    expect(ws.get).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(ws.get).toHaveBeenCalledTimes(2);
    expect(ws.get.mock.calls[1][0]).toBe(
      "/api/live-tests/cgl-night/leaderboard",
    );
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getAllByText("75 pts")).toHaveLength(2);

    act(() => {
      ws.socket.connected = false;
      ws.push("disconnect");
      ws.push("live-leaderboard:changed", { testId: 81 });
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(ws.get).toHaveBeenCalledTimes(2);
    act(() => {
      ws.socket.connected = true;
      ws.push("connect");
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(ws.get).toHaveBeenCalledTimes(2);
    act(() => ws.push("live-leaderboard:ready"));
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(
      ws.emit.mock.calls.filter(([event]) => event === "live-tests:join"),
    ).toHaveLength(2);
    expect(ws.get).toHaveBeenCalledTimes(3);

    // A slow response is allowed to complete even if more signals come in.
    let finish;
    ws.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    act(() => ws.push("live-leaderboard:changed", { testId: 81 }));
    await act(() => vi.advanceTimersByTimeAsync(250));
    act(() => ws.push("live-leaderboard:changed", { testId: 81 }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(ws.get).toHaveBeenCalledTimes(4);
    await act(async () => finish(response(row(80))));
    await act(() => vi.advanceTimersByTimeAsync(250));
    expect(ws.get).toHaveBeenCalledTimes(5);
  } finally {
    close();
  }
  expect([...ws.listeners.values()].every((handlers) => !handlers.size)).toBe(
    true,
  );
  expect(ws.emit.mock.calls.at(-1)[0]).toBe("live-tests:leave");
});

it("keeps HTTP standings current on the previous backend, only while visible", async () => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  ws.emit.mockImplementation((event, _data, ack) => {
    if (event === "live-tests:join")
      ack({ success: true, room: "test:81", testId: 81 });
  });
  ws.get.mockResolvedValue(response(row(50)));
  const { close } = openLeaderboard();
  try {
    await act(() => vi.advanceTimersByTimeAsync(2));
    expect(screen.getByText("Test Learner")).toBeInTheDocument();
    expect(screen.getByText("Your Position")).toBeInTheDocument();
    expect(ws.get).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("2 online")).not.toBeInTheDocument();

    act(() => focusManager.setFocused(false));
    await act(() => vi.advanceTimersByTimeAsync(30_001));
    expect(ws.get).toHaveBeenCalledTimes(1);

    act(() => focusManager.setFocused(true));
    await act(() => vi.advanceTimersByTimeAsync(2));
    const afterFocus = ws.get.mock.calls.length;
    ws.get.mockResolvedValue(response(row(85)));
    await act(() => vi.advanceTimersByTimeAsync(30_001));
    expect(ws.get).toHaveBeenCalledTimes(afterFocus + 1);
    expect(screen.getAllByText("85 pts")).toHaveLength(2);
  } finally {
    close();
    focusManager.setFocused(undefined);
  }
});

it("allows the anonymous HTTP fallback and never joins the socket room", async () => {
  ws.useAuth = null;
  ws.get.mockResolvedValue(
    response({
      rank: 1,
      user_name: "Learner #1",
      is_current_user: false,
      score: 50,
    }),
  );
  const { close } = openLeaderboard();
  try {
    expect(await screen.findByText("Learner #1")).toBeInTheDocument();
    expect(screen.queryByText("Your Position")).not.toBeInTheDocument();
    expect(ws.emit).not.toHaveBeenCalled();
  } finally {
    close();
  }
});
