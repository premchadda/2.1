import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

it("uses the authoritative archive total across paginated results instead of counting only the first page", async () => {
  api.get.mockReset().mockImplementation(async (url) => {
    if (!url.startsWith("/api/previous-year-papers")) {
      return { data: { data: [] } };
    }
    const page = new URLSearchParams(url.split("?")[1]).get("page");
    return {
      data: {
        success: true,
        data: [
          {
            id: Number(page),
            title: page === "1" ? "First Sample Paper" : "Second Sample Paper",
          },
        ],
        total: 420,
        availableYears: [2026, 2025, 2016],
        pagination: { totalPages: 21 },
      },
    };
  });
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
  try {
    expect(await screen.findByText("420 found")).toBeInTheDocument();
    expect(await screen.findByText("First Sample Paper")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Next Page" }));
    expect(await screen.findByText("Second Sample Paper")).toBeInTheDocument();
    expect(screen.getByText("420 found")).toBeInTheDocument();
    expect(screen.queryByText("First Sample Paper")).not.toBeInTheDocument();
  } finally {
    unmount();
    queryClient.clear();
  }
});
