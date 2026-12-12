import { expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { apiClient } from "../shared/lib/apiClient";
import SeriesLeaderboard from "../pages/tests/SeriesLeaderboard";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: "owner" } }),
}));

it("requests rankings by series and renders the server's anonymized result", async () => {
  const get = vi.spyOn(apiClient, "get").mockImplementation(async (path) => ({
    data: {
      data: path.startsWith("/api/leaderboards?")
        ? [
            {
              rank: 1,
              name: "Test Candidate",
              score: "88.00",
              testsCompleted: 2,
              accuracy: 92,
              percentile: "100.0",
              isCurrentUser: true,
            },
          ]
        : [{ id: 41, slug: "cgl-tier-2", title: "CGL Tier II" }],
    },
  }));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/test-series/cgl-tier-2/leaderboard"]}>
        <Routes>
          <Route
            path="/test-series/:id/leaderboard"
            element={<SeriesLeaderboard />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  try {
    expect(await screen.findByText("Your standing")).toBeInTheDocument();
    expect(screen.getAllByText("Test Candidate").length).toBeGreaterThan(0);
    expect(get).toHaveBeenCalledWith("/api/leaderboards?seriesId=cgl-tier-2");
    expect(get.mock.calls.some(([path]) => path.includes("testId="))).toBe(
      false,
    );
  } finally {
    view.unmount();
    client.clear();
    get.mockRestore();
  }
});
