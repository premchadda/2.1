import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "../shared/providers/AuthProvider";
import { useAuth } from "../shared/providers/AuthContext";
import {
  EXPLICIT_SIGNOUT_KEY,
  hasExplicitSignOut,
  saveUserCache,
  markSessionHint,
} from "../shared/providers/authSession";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("../shared/lib/api", () => ({ default: { get, post } }));
vi.mock("../shared/hooks/useWebSocket", () => ({
  useWebSocket: () => ({}),
}));

function Probe() {
  const { user, logout, logoutStatus, login } = useAuth();
  const [result, setResult] = useState(null);
  return (
    <div>
      <span data-testid="user">{user?.name || "none"}</span>
      <span data-testid="status">{logoutStatus}</span>
      <button onClick={async () => setResult(await logout())} type="button">
        Logout
      </button>
      <button
        onClick={async () => {
          const res = await login("next@example.com", "secret");
          setResult(res);
        }}
        type="button"
      >
        Login
      </button>
      <pre data-testid="result">{JSON.stringify(result)}</pre>
    </div>
  );
}

// useState must be imported explicitly in this file's JSX scope.
import { useState } from "react";

const renderProvider = () =>
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );

beforeEach(() => {
  get.mockReset();
  post.mockReset();
  localStorage.clear();
  sessionStorage.clear();
  markSessionHint();
  saveUserCache({ id: 1, name: "Student" }, true);
  get.mockResolvedValue({
    data: { success: true, data: { id: 1, name: "Student" } },
  });
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe("logout state machine", () => {
  it("signs out locally and suppresses restoration when the server logout fails", async () => {
    post.mockRejectedValueOnce({ status: 503, message: "network down" });
    const view = renderProvider();

    await screen.findByText("Student");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    });

    await waitFor(() =>
      expect(screen.getByTestId("user").textContent).toBe("none"),
    );
    expect(screen.getByTestId("status").textContent).toBe(
      "server_revocation_failed",
    );
    expect(hasExplicitSignOut()).toBe(true);
    expect(localStorage.getItem(EXPLICIT_SIGNOUT_KEY)).toBe("1");
    const result = JSON.parse(screen.getByTestId("result").textContent);
    expect(result.localSignout).toBe(true);
    expect(result.serverRevoked).toBe(false);

    // A reload must NOT resurrect the httpOnly-cookie session.
    view.unmount();
    get.mockClear();
    renderProvider();
    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe("local_signout"),
    );
    expect(get).not.toHaveBeenCalled();
    expect(screen.getByTestId("user").textContent).toBe("none");
  });

  it("reports confirmed revocation after a successful server logout", async () => {
    post.mockResolvedValueOnce({ data: { success: true } });
    renderProvider();

    await screen.findByText("Student");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    });

    await waitFor(() =>
      expect(screen.getByTestId("status").textContent).toBe(
        "server_revocation_confirmed",
      ),
    );
    expect(hasExplicitSignOut()).toBe(false);
    const result = JSON.parse(screen.getByTestId("result").textContent);
    expect(result.serverRevoked).toBe(true);
  });

  it("purges the query cache and authenticated service-worker caches on logout", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["user-private"], { secret: "A" });
    const clearSpy = vi.spyOn(queryClient, "clear");
    const deleted = [];
    const originalCaches = globalThis.caches;
    globalThis.caches = {
      keys: async () => ["api-user-state-v2", "static-assets"],
      delete: async (key) => {
        deleted.push(key);
        return true;
      },
    };
    post.mockResolvedValueOnce({ data: { success: true } });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </QueryClientProvider>,
    );
    await screen.findByText("Student");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    });

    await waitFor(() => expect(clearSpy).toHaveBeenCalled());
    expect(deleted).toContain("api-user-state-v2");
    expect(deleted).not.toContain("static-assets");
    globalThis.caches = originalCaches;
  });

  it("clears the sign-out marker on a subsequent explicit login", async () => {
    post.mockRejectedValueOnce({ status: 503 });
    renderProvider();
    await screen.findByText("Student");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    });
    await waitFor(() => expect(hasExplicitSignOut()).toBe(true));

    post.mockResolvedValueOnce({
      data: {
        data: {
          user: { id: 2, name: "Next Account" },
          token: "t",
          refreshToken: "r",
          csrfToken: "c",
        },
      },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Login" }));
    });

    await waitFor(() =>
      expect(screen.getByTestId("user").textContent).toBe("Next Account"),
    );
    expect(hasExplicitSignOut()).toBe(false);
  });

  it("purges the query cache BEFORE committing the new user on login", async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(["user-private"], { secret: "previous-account" });
    let cachedDataWhenNextUserRendered = "unset";

    function CacheObserver() {
      const { user } = useAuth();
      if (user?.name === "Next Account") {
        cachedDataWhenNextUserRendered = queryClient.getQueryData([
          "user-private",
        ]);
      }
      return null;
    }

    post.mockResolvedValueOnce({
      data: {
        data: {
          user: { id: 2, name: "Next Account" },
          csrfToken: "c",
        },
      },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <CacheObserver />
          <Probe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await screen.findByText("Student");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Login" }));
    });

    await waitFor(() =>
      expect(screen.getByTestId("user").textContent).toBe("Next Account"),
    );
    expect(cachedDataWhenNextUserRendered).toBeUndefined();
  });
});
