import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { useAuth } from "../shared/providers/AuthContext";
import { AuthProvider } from "../shared/providers/AuthProvider";
import {
  markSessionHint,
  saveUserCache,
} from "../shared/providers/authSession";
import ProtectedRoute from "../shared/components/auth/ProtectedRoute";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const { get, socket } = vi.hoisted(() => ({ get: vi.fn(), socket: vi.fn() }));
vi.mock("../shared/lib/api", () => ({ default: { get } }));
vi.mock("../shared/hooks/useWebSocket", () => ({
  useWebSocket: (enabled) => {
    socket(enabled);
    return {};
  },
}));

const openWorkspace = () =>
  render(
    <MemoryRouter initialEntries={["/dashboard"]} future={ROUTER_FUTURE_FLAGS}>
      <AuthProvider>
        <Routes>
          <Route
            path="/dashboard"
            element={<ProtectedRoute>Private workspace</ProtectedRoute>}
          />
          <Route path="/login" element={<h1>Sign in</h1>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  get.mockReset();
  socket.mockClear();
  markSessionHint();
  saveUserCache({ id: 1, name: "Student" }, true);
  sessionStorage.setItem("trstprep_token", "fixture-token");
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
});

it("preserves the session on startup failures and opens the workspace after retry", async () => {
  vi.useFakeTimers();
  get
    .mockResolvedValueOnce({ data: "<html>Starting service</html>" })
    .mockRejectedValueOnce({ status: 503 })
    .mockRejectedValueOnce({ status: 503 })
    .mockResolvedValueOnce({
      data: { success: true, data: { id: 1, name: "Student" } },
    });

  openWorkspace();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Loading your workspace",
  );
  expect(screen.queryByText("Private workspace")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(3100));
  expect(
    screen.getByRole("heading", { name: /reach Trstprep/ }),
  ).toBeInTheDocument();
  expect(sessionStorage.getItem("trstprep_token")).toBe("fixture-token");
  expect(socket).not.toHaveBeenCalledWith(true);

  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Retry connection" })),
  );
  expect(screen.getByText("Private workspace")).toBeInTheDocument();
  expect(socket).toHaveBeenCalledWith(true);
});

it("clears an expired session and asks the user to sign in", async () => {
  get.mockRejectedValueOnce({ status: 401 });
  openWorkspace();
  expect(
    await screen.findByRole("heading", { name: "Sign in" }),
  ).toBeInTheDocument();
  expect(sessionStorage.getItem("trstprep_token")).toBeNull();
  expect(get).toHaveBeenCalledTimes(1);
  expect(socket).not.toHaveBeenCalledWith(true);
});

it("clears hasSessionHint synchronously before authResolved becomes true on 401", async () => {
  const snapshots = [];
  function HintProbe() {
    const { user, authResolved, hasSessionHint } = useAuth();
    snapshots.push({ user: Boolean(user), authResolved, hasSessionHint });
    return <div>{authResolved ? "resolved" : "pending"}</div>;
  }

  get.mockRejectedValueOnce({ status: 401 });
  render(
    <AuthProvider>
      <HintProbe />
    </AuthProvider>,
  );

  expect(await screen.findByText("resolved")).toBeInTheDocument();
  // Never observe a render where authResolved is true, user is null, and hasSessionHint is still true.
  expect(
    snapshots.some((s) => s.authResolved && !s.user && s.hasSessionHint),
  ).toBe(false);
});
