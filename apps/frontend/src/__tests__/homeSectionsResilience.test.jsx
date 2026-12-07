import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import Home from "../pages/public/Home";
import {
  getTestSeries,
  getStudyMaterials,
  examAPI,
  testsAPI,
  fetchFromAPI,
} from "../shared/lib/dataService";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null, isAuthenticated: false }),
}));

vi.mock("../shared/lib/dataService", () => ({
  getTestSeries: vi.fn(),
  getStudyMaterials: vi.fn(),
  examAPI: {
    getExams: vi.fn(),
    getCategories: vi.fn(),
    getPublicStats: vi.fn(),
  },
  testsAPI: { getByTag: vi.fn() },
  fetchFromAPI: vi.fn(),
  apiClient: { get: vi.fn().mockResolvedValue({ data: { data: [] } }) },
}));

const renderHome = (queryClient) => {
  queryClient =
    queryClient ||
    new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
  return { ...view, queryClient };
};

beforeEach(() => {
  getTestSeries.mockReset();
  getStudyMaterials.mockReset().mockResolvedValue([]);
  examAPI.getExams.mockReset().mockResolvedValue({
    data: {
      data: [
        { id: 11, title: "SSC CGL Mock Fest", isActive: true, categoryId: 1 },
      ],
    },
  });
  examAPI.getCategories.mockReset().mockResolvedValue({ data: { data: [] } });
  examAPI.getPublicStats
    .mockReset()
    .mockResolvedValue({ data: { data: { activeLearners: 10 } } });
  testsAPI.getByTag.mockReset().mockResolvedValue({ data: { data: [] } });
  fetchFromAPI.mockReset().mockResolvedValue({ data: [] });
});

describe("Home section resilience", () => {
  it("replaces a failed section's skeleton with a truthful unavailable state", async () => {
    getTestSeries.mockRejectedValue(new Error("series endpoint down"));

    const { container } = renderHome();

    expect(
      await screen.findByText(
        /Popular test series couldn't load right now/i,
        {},
        { timeout: 4000 },
      ),
    ).toBeInTheDocument();

    // Independent sections still render their data.
    expect(
      (await screen.findAllByText("SSC CGL Mock Fest")).length,
    ).toBeGreaterThan(0);

    // The popular-series skeleton is gone (hero decorations may still pulse).
    expect(
      container.querySelectorAll(".animate-pulse.w-56, .animate-pulse.w-64"),
    ).toHaveLength(0);
  });

  it("shows stats placeholders instead of 0+ while the stats request never settles", async () => {
    getTestSeries.mockResolvedValue([]);
    examAPI.getExams.mockResolvedValue({ data: { data: [] } });
    examAPI.getCategories.mockResolvedValue({ data: { data: [] } });
    // A stalled request: the promise never resolves or rejects.
    examAPI.getPublicStats.mockReturnValue(new Promise(() => {}));

    renderHome();

    await waitFor(() => {
      expect(examAPI.getCategories).toHaveBeenCalled();
    });

    expect(await screen.findAllByTestId("stat-skeleton")).toHaveLength(3);
    expect(screen.queryByText(/0\+/)).not.toBeInTheDocument();
  });

  it("keeps the last successful data when a refetch fails", async () => {
    getTestSeries.mockResolvedValue([
      { id: "series-1", title: "Last Known Series", totalTests: 5 },
    ]);

    const { queryClient } = renderHome();
    expect(
      (await screen.findAllByText("Last Known Series", {}, { timeout: 4000 }))
        .length,
    ).toBeGreaterThan(0);

    getTestSeries.mockRejectedValue(new Error("series endpoint down"));
    await queryClient.refetchQueries({
      queryKey: ["home-catalog", "series", false],
    });

    await waitFor(() => {
      expect(screen.getAllByText("Last Known Series").length).toBeGreaterThan(
        0,
      );
    });
    expect(
      screen.queryByText(/Popular test series couldn't load right now/i),
    ).not.toBeInTheDocument();
  });
});
