import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AIStudyPlanner from "../pages/dashboard/AIStudyPlanner";
import PerformanceInsights from "../pages/dashboard/PerformanceInsights";
import Leaderboard from "../pages/tests/Leaderboard";

const { get, on, auth } = vi.hoisted(() => ({
  get: vi.fn(),
  on: vi.fn(() => () => {}),
  auth: { user: { id: 1, role: "admin" } },
}));

vi.mock("../shared/lib/dataService", () => ({ api: { get } }));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ ...auth, on }),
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

function page(Page, client) {
  return (
    <QueryClientProvider client={client}>
      <HelmetProvider>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </HelmetProvider>
    </QueryClientProvider>
  );
}
const mount = (Page, client) => render(page(Page, client));

beforeEach(() => {
  auth.user = { id: 1, role: "admin" };
  get.mockReset().mockImplementation(async (url) => {
    if (url.includes("recommendations?limit=6")) return response(overview);
    if (url.includes("recommendations?limit=10")) return response(planner);
    if (url.includes("/streak")) return response(streak);
    return response([]);
  });
});

describe("learner intelligence data across pages", () => {
  it("shows performance KPIs without waiting for recommendations and weak topics", async () => {
    get.mockImplementation(async (url) => {
      if (url.includes("/performance"))
        return response({ summary: { testCount: 23 } });
      if (url.includes("/streak")) return response(streak);
      return new Promise(() => {});
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const start = performance.now();
    mount(PerformanceInsights, client);
    expect(await screen.findByText("23")).toBeInTheDocument();
    expect(await screen.findByText("4 days")).toBeInTheDocument();
    console.info("Synthetic insight KPI ready (slow calls unresolved)", {
      ms: performance.now() - start,
    });
  });

  it("does not show another account's cached KPIs even without a cache clear", async () => {
    get.mockImplementation(async (url) => {
      const id = auth.user.id;
      if (url.includes("/performance"))
        return response({ summary: { testCount: id === 1 ? 23 : 37 } });
      if (url.includes("/streak"))
        return response({ currentStreak: id === 1 ? 4 : 8 });
      return response([]);
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const view = mount(PerformanceInsights, client);
    expect(await screen.findByText("23")).toBeInTheDocument();
    auth.user = { id: 2, role: "admin" };
    view.rerender(page(PerformanceInsights, client));
    expect(screen.queryByText("23")).not.toBeInTheDocument();
    expect(await screen.findByText("37")).toBeInTheDocument();
    expect(await screen.findByText("8 days")).toBeInTheDocument();
    expect(
      client.getQueryData(["intelligence-performance", "This Month", "1"]),
    ).toMatchObject({ totalTests: 23 });
    expect(
      client.getQueryData(["intelligence-performance", "This Month", "2"]),
    ).toMatchObject({ totalTests: 37 });
    await client.invalidateQueries({
      queryKey: ["intelligence-performance"],
      refetchType: "none",
    });
    expect(
      client.getQueryState(["intelligence-performance", "This Month", "2"])
        .isInvalidated,
    ).toBe(true);
  });

  it("loads each page's data even while another page's suggestions are fresh", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const insight = mount(PerformanceInsights, client);
    await waitFor(() =>
      expect(
        client.getQueryData([
          "intelligence-recommendations",
          "insights",
          6,
          "1",
        ]),
      ).toEqual(overview),
    );
    insight.unmount();

    mount(AIStudyPlanner, client);
    await waitFor(() =>
      expect(
        client.getQueryData([
          "intelligence-recommendations",
          "planner",
          10,
          "1",
        ]),
      ).toEqual([
        expect.objectContaining({ title: "Practice Test: Reasoning practice" }),
      ]),
    );
    expect(get).toHaveBeenCalledWith(
      "/api/intelligence/weak-topics?minAttempts=3&limit=5",
      expect.objectContaining({ signal: expect.anything() }),
    );
    expect(get).toHaveBeenCalledWith(
      "/api/intelligence/weak-topics?minAttempts=3&limit=10",
      expect.objectContaining({ signal: expect.anything() }),
    );
  });

  it("stores the same streak shape when the leaderboard loads first", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    mount(Leaderboard, client);
    await waitFor(() =>
      expect(client.getQueryData(["intelligence-streak", "1"])).toEqual({
        current: 4,
        longest: 7,
      }),
    );
  });
});

it("reuses streak for the same viewer but not for a different planner or leaderboard viewer", async () => {
  get.mockImplementation(async (url) =>
    response(
      url.includes("/streak")
        ? {
            currentStreak: auth.user.id === 1 ? 4 : 9,
            bestStreak: auth.user.id === 1 ? 7 : 11,
          }
        : [],
    ),
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const plannerView = mount(AIStudyPlanner, client);
  await waitFor(() =>
    expect(client.getQueryData(["intelligence-streak", "1"])).toEqual({
      current: 4,
      longest: 7,
    }),
  );
  plannerView.unmount();
  const leaderboardView = mount(Leaderboard, client);
  await waitFor(() =>
    expect(
      client.getQueryState([
        "leaderboard",
        { limit: 100, type: "overall" },
        "1",
      ])?.status,
    ).toBe("success"),
  );
  expect(
    get.mock.calls.filter(([url]) => url.includes("/streak")),
  ).toHaveLength(1);
  auth.user = { id: 2, role: "admin" };
  leaderboardView.rerender(page(Leaderboard, client));
  await waitFor(() =>
    expect(client.getQueryData(["intelligence-streak", "2"])).toEqual({
      current: 9,
      longest: 11,
    }),
  );
  expect(
    get.mock.calls.filter(([url]) => url.includes("/streak")),
  ).toHaveLength(2);
  leaderboardView.unmount();
  mount(AIStudyPlanner, client);
  await waitFor(() =>
    expect(
      client.getQueryState(["intelligence-recommendations", "planner", 10, "2"])
        ?.status,
    ).toBe("success"),
  );
  expect(
    get.mock.calls.filter(([url]) => url.includes("/streak")),
  ).toHaveLength(2);
});
