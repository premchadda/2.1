import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Login from "../features/auth/Login";
import Signup from "../features/auth/Signup";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const { stats } = vi.hoisted(() => ({
  stats: vi.fn(async () => ({ activeLearners: 123, mockTests: 45 })),
}));
vi.mock("../shared/lib/dataService", () => ({ getPublicStats: stats }));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null, loading: false, authResolved: true }),
}));
vi.mock("../shared/hooks/usePublicSettings", () => ({
  usePublicSettings: () => ({ isFeatureEnabled: () => true }),
}));
vi.mock("../shared/components/common/AnimatedHero", () => ({
  default: ({ children }) => <div data-testid="auth-hero">{children}</div>,
}));
vi.mock("../shared/components", () => ({ Logo: () => <span>Logo</span> }));

describe("desktop-only auth marketing hero", () => {
  let desktop, listeners;
  beforeEach(() => {
    stats.mockClear();
    desktop = false;
    listeners = new Set();
    vi.spyOn(window, "matchMedia").mockImplementation((q) => ({
      media: q,
      get matches() {
        return desktop;
      },
      addEventListener: (_, fn) => listeners.add(fn),
      removeEventListener: (_, fn) => listeners.delete(fn),
    }));
  });
  afterEach(() => vi.restoreAllMocks());
  it.each([Login, Signup])(
    "does not render or fetch desktop stats on mobile; resizing enables it",
    async (Page) => {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter future={ROUTER_FUTURE_FLAGS}>
            <Page />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(screen.queryByTestId("auth-hero")).not.toBeInTheDocument();
      expect(stats).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
      act(() => {
        desktop = true;
        listeners.forEach((fn) => fn());
      });
      expect(await screen.findByTestId("auth-hero")).toBeInTheDocument();
      await waitFor(() => expect(stats).toHaveBeenCalledTimes(1));
      if (Page === Signup) {
        expect(await screen.findByText("45 Mock Tests")).toBeInTheDocument();
        expect(screen.queryByText(/Free Mock Tests/i)).not.toBeInTheDocument();
      }
      act(() => {
        desktop = false;
        listeners.forEach((fn) => fn());
      });
      expect(screen.queryByTestId("auth-hero")).not.toBeInTheDocument();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    },
  );
});
