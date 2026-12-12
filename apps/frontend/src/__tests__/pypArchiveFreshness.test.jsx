import { act, render, screen } from "@testing-library/react";
import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import PreviousYearPapers from "../pages/tests/PreviousYearPapers";
import api from "../shared/lib/api";

vi.mock("../shared/lib/api", () => ({
  default: { get: vi.fn() },
}));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("../shared/lib/dataService", () => ({
  getPublicStats: async () => ({}),
}));
vi.mock("../shared/components", () => ({
  AnimatedHero: ({ title }) => <h1>{title}</h1>,
  Breadcrumb: () => null,
}));

it("refreshes an open archive in the foreground, never while hidden or after leaving", async () => {
  vi.useFakeTimers();
  focusManager.setFocused(true);
  let papers = [{ id: 1, title: "Initial Sample Paper" }];
  api.get.mockReset().mockImplementation(async (url) => ({
    data: { data: url.startsWith("/api/previous-year-papers") ? papers : [] },
  }));
  const paperRequests = () =>
    api.get.mock.calls.filter(([url]) =>
      url.startsWith("/api/previous-year-papers"),
    );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const { unmount } = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PreviousYearPapers />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const advance = async (ms) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  try {
    await advance(20);
    expect(screen.getByText("Initial Sample Paper")).toBeInTheDocument();
    expect(paperRequests()).toHaveLength(1);

    papers = [{ id: 1, title: "Corrected Sample Paper" }];
    await advance(60_020);
    expect(screen.getByText("Corrected Sample Paper")).toBeInTheDocument();
    expect(paperRequests()).toHaveLength(2);

    focusManager.setFocused(false);
    papers = [];
    await advance(120_000);
    expect(screen.getByText("Corrected Sample Paper")).toBeInTheDocument();
    expect(paperRequests()).toHaveLength(2);

    focusManager.setFocused(true);
    await advance(20);
    expect(
      screen.queryByText("Corrected Sample Paper"),
    ).not.toBeInTheDocument();
    expect(paperRequests()).toHaveLength(3);

    unmount();
    await advance(120_000);
    expect(paperRequests()).toHaveLength(3);
  } finally {
    unmount();
    focusManager.setFocused(undefined);
    queryClient.clear();
    vi.useRealTimers();
  }
});
