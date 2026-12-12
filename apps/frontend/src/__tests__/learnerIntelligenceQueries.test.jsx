import { render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AIStudyPlanner from "../pages/dashboard/AIStudyPlanner";
import PerformanceInsights from "../pages/dashboard/PerformanceInsights";
import Leaderboard from "../pages/tests/Leaderboard";

const { get, on } = vi.hoisted(() => ({
  get: vi.fn(),
  on: vi.fn(() => () => {}),
}));

vi.mock("../shared/lib/dataService", () => ({ api: { get } }));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1, role: "admin" }, on }),
}));

const response = (data) => ({ data: { data } });
const streak = { currentStreak: 4, bestStreak: 7 };
const overview = {
  dashboardSuggestions: [{ title: "Insights suggestion" }],
  recommendedTests: [],
};
const planner = {
  recommendedTests: [{ title: "Reasoning practice" }],
};

function mount(Page, client) {
  return render(
    <QueryClientProvider client={client}>
      <HelmetProvider>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </HelmetProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset().mockImplementation(async (url) => {
    if (url.includes("recommendations?limit=6")) return response(overview);
    if (url.includes("recommendations?limit=10")) return response(planner);
    if (url.includes("/streak")) return response(streak);
    return response([]);
  });
});

describe("learner intelligence data across pages", () => {
  it("loads each page's data even while another page's suggestions are fresh", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const insight = mount(PerformanceInsights, client);
    await waitFor(() =>
      expect(
        client.getQueryData(["intelligence-recommendations", "insights", 6]),
      ).toEqual(overview),
    );
    insight.unmount();

    mount(AIStudyPlanner, client);
    await waitFor(() =>
      expect(
        client.getQueryData(["intelligence-recommendations", "planner", 10]),
      ).toEqual([
        expect.objectContaining({ title: "Practice Test: Reasoning practice" }),
      ]),
    );
    expect(get).toHaveBeenCalledWith(
      "/api/intelligence/weak-topics?minAttempts=3&limit=5",
    );
    expect(get).toHaveBeenCalledWith(
      "/api/intelligence/weak-topics?minAttempts=3&limit=10",
    );
  });

  it("stores the same streak shape when the leaderboard loads first", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mount(Leaderboard, client);
    await waitFor(() =>
      expect(client.getQueryData(["intelligence-streak"])).toEqual({
        current: 4,
        longest: 7,
      }),
    );
  });
});
