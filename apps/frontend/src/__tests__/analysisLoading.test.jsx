import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import Analysis from "../pages/dashboard/Analysis";
import { getUserAnalytics, userAPI } from "../shared/lib/dataService";

const auth = vi.hoisted(() => ({ user: { id: 1, name: "First" } }));
vi.mock("../shared/providers/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../shared/components", () => ({
  AnimatedHero: ({ children }) => children,
}));
vi.mock("../shared/lib/dataService", () => ({
  getUserAnalytics: vi.fn(),
  userAPI: { getAttempts: vi.fn() },
}));

const page = () => (
  <MemoryRouter>
    <Analysis />
  </MemoryRouter>
);
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { resolve, promise };
};

beforeEach(() => {
  auth.user = { id: 1, name: "First" };
  getUserAnalytics.mockReset().mockResolvedValue({});
  userAPI.getAttempts.mockReset().mockResolvedValue({ data: [] });
});

describe("Analysis data readiness", () => {
  it("renders a real summary while attempt history is still loading", async () => {
    const history = deferred();
    userAPI.getAttempts.mockReturnValue(history.promise);
    getUserAnalytics.mockResolvedValue({ totalTests: 43, avgAccuracy: 83 });
    const start = performance.now();
    render(page());
    expect(
      await screen.findByRole("heading", { name: "Performance Analysis" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("43").length).toBeGreaterThan(0);
    expect(
      screen.getByText(/remaining performance data is loading/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Loading recent tests…")).toBeInTheDocument();
    expect(screen.queryByText("No recent tests yet")).not.toBeInTheDocument();
    console.info("Synthetic Analysis ready (history unresolved)", {
      ms: performance.now() - start,
    });
    await act(async () => history.resolve({ data: [] }));
    expect(
      screen.queryByText(/remaining performance data is loading/i),
    ).not.toBeInTheDocument();
  });

  it("never shows an older user's summary after switching accounts", async () => {
    const firstHistory = deferred();
    const firstSummary = deferred();
    getUserAnalytics.mockReturnValueOnce(firstSummary.promise);
    userAPI.getAttempts.mockReturnValueOnce(firstHistory.promise);
    const view = render(page());
    auth.user = { id: 2, name: "Second" };
    getUserAnalytics.mockResolvedValue({ totalTests: 23 });
    view.rerender(page());
    expect(
      await screen.findByRole("heading", { name: "Performance Analysis" }),
    ).toBeInTheDocument();
    await act(async () => {
      firstSummary.resolve({ totalTests: 99 });
      firstHistory.resolve({ data: [] });
    });
    expect(screen.queryByText("99")).not.toBeInTheDocument();
    expect(screen.getAllByText("23").length).toBeGreaterThan(0);
  });
});
