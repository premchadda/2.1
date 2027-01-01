import { act, render, screen, waitFor } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Dashboard from "../pages/dashboard/Dashboard";
import {
  getTests,
  getExams,
  getUserAnalytics,
  getTestSeries,
  testsAPI,
  userAPI,
} from "../shared/lib/dataService";
import {
  clearDashboardCache,
  getDashboardCache,
} from "../shared/lib/dashboardCache";

const auth = vi.hoisted(() => ({ user: null }));

vi.mock("../shared/providers/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../shared/components", () => ({
  HeroBackdrop: () => null,
  ScrollReveal: ({ children }) => children,
}));
vi.mock("../shared/lib/dataService", () => ({
  getTestSeries: vi.fn(),
  getTests: vi.fn(),
  getUserAnalytics: vi.fn(async () => ({})),
  getTopPerformers: vi.fn(async () => []),
  getExams: vi.fn(async () => []),
  testsAPI: { getByTag: vi.fn() },
  userAPI: {
    getAttempts: vi.fn(),
    getEnrolledSeries: vi.fn(async () => ({ data: [] })),
  },
  aiAPI: { getDueRevisions: vi.fn(async () => []) },
}));

const page = () => (
  <HelmetProvider>
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>
  </HelmetProvider>
);

function deferred() {
  let resolve;
  const promise = new Promise((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

const makeAttempt = (title) => ({ id: 81, testId: 12, title, score: 5 });

beforeEach(() => {
  clearDashboardCache();
  auth.user = { id: 1, name: "First Learner" };
  getTests.mockReset().mockResolvedValue([]);
  getExams.mockReset().mockResolvedValue([]);
  getUserAnalytics.mockReset().mockResolvedValue({});
  getTestSeries
    .mockReset()
    .mockResolvedValue([
      { id: 42, slug: "legacy-series", title: "Legacy Series", totalTests: 3 },
    ]);
  testsAPI.getByTag.mockReset().mockResolvedValue({ data: { data: [] } });
  userAPI.getAttempts
    .mockReset()
    .mockResolvedValue({ data: [makeAttempt("First Learner's Attempt")] });
});

describe("Dashboard catalog isolation", () => {
  it("never shows an empty Recent Activity while attempts are pending", async () => {
    const response = deferred();
    userAPI.getAttempts.mockReturnValue(response.promise);
    render(page());
    expect(screen.queryByText("No Recent Tests")).not.toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Loading recent activity" }),
    ).toBeInTheDocument();
    await act(async () =>
      response.resolve({
        data: { data: [makeAttempt("Actual recent attempt")] },
      }),
    );
    expect(
      await screen.findByText("Actual recent attempt"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Actual recent attempt/ }),
    ).toHaveAttribute("href", "/test-result/all/12?attemptId=81");
    expect(screen.queryByText("No Recent Tests")).not.toBeInTheDocument();
  });

  it("shows true empty only after success and distinguishes failure", async () => {
    userAPI.getAttempts.mockResolvedValue({ data: { data: [] } });
    const view = render(page());
    expect(await screen.findByText("No Recent Tests")).toBeInTheDocument();
    view.unmount();
    clearDashboardCache();
    userAPI.getAttempts.mockRejectedValue(new Error("network unavailable"));
    render(page());
    expect(
      await screen.findByText("Could not load recent activity"),
    ).toBeInTheDocument();
    expect(screen.queryByText("No Recent Tests")).not.toBeInTheDocument();
  });

  it("renders recent attempts and focused quizzes before slow exams and analytics", async () => {
    const exams = deferred();
    const analytics = deferred();
    getExams.mockReturnValue(exams.promise);
    getUserAnalytics.mockReturnValue(analytics.promise);
    testsAPI.getByTag.mockImplementation(async (tag) =>
      tag === "quizzes"
        ? {
            data: {
              data: [{ id: 9, title: "Independent Quiz", type: "quiz" }],
            },
          }
        : { data: { data: [] } },
    );
    const start = performance.now();
    render(page());
    expect(
      await screen.findByText("First Learner's Attempt"),
    ).toBeInTheDocument();
    const attemptsMs = performance.now() - start;
    expect(await screen.findByText("Independent Quiz")).toBeInTheDocument();
    console.info("Synthetic dashboard ready (slow calls unresolved)", {
      attemptsMs,
      quizMs: performance.now() - start,
    });
    expect(getExams).toHaveBeenCalledTimes(1);
    await act(async () => {
      exams.resolve([]);
      analytics.resolve({});
    });
  });

  it("renders attempts and focused quizzes before the catalog, but retains legacy and live fallbacks", async () => {
    const catalog = deferred();
    getTests.mockReturnValue(catalog.promise);
    testsAPI.getByTag.mockImplementation(async (tag) =>
      tag === "quizzes"
        ? { data: { data: [{ id: 9, title: "Focused Quiz", type: "quiz" }] } }
        : { data: { data: [] } },
    );

    render(page());

    expect(
      await screen.findByText("First Learner's Attempt"),
    ).toBeInTheDocument();
    expect(await screen.findByText("Focused Quiz")).toBeInTheDocument();
    expect(screen.queryByText("Catalog Live Test")).not.toBeInTheDocument();
    expect(getTests).toHaveBeenCalledTimes(1);

    await act(async () => {
      catalog.resolve([
        { id: 12, seriesId: 42 },
        { id: 13, seriesId: 42, isLive: true, title: "Catalog Live Test" },
      ]);
    });
    expect(await screen.findByText("Catalog Live Test")).toBeInTheDocument();
    expect(getDashboardCache(1)?.allTests).toHaveLength(2);
    expect(screen.getAllByText("Legacy Series").length).toBeGreaterThan(1);
  });

  it("shows authoritative series inventory and permanent completion despite historical counts", async () => {
    auth.user = {
      id: 1,
      name: "Learner",
      enrolledSeries: [1, 33],
      attemptedTests: { 1: 300, 33: 20 },
    };
    const catalog = [
      {
        id: 1,
        slug: "cgl-tier-1",
        examId: 99,
        title: "CGL Tier 1",
        permanentTests: 295,
        totalTests: 300,
      },
      {
        id: 33,
        slug: "cgl-tier-2",
        examId: 99,
        title: "CGL Tier 2",
        permanentTests: 0,
        totalTests: 20,
      },
    ];
    getTestSeries.mockResolvedValue(catalog);
    getTests.mockResolvedValue([
      {
        id: 23,
        seriesId: 1,
        examId: 99,
        catalogKind: "quiz",
        status: "published",
      },
      {
        id: 24,
        seriesId: 33,
        examId: 99,
        catalogKind: "mock",
        status: "draft",
      },
      {
        id: 25,
        seriesId: 1,
        examId: 99,
        catalogKind: "pyp",
        status: "published",
      },
    ]);
    userAPI.getEnrolledSeries.mockResolvedValueOnce({
      data: {
        data: [
          { ...catalog[0], permanentCompletedTests: 2 },
          { ...catalog[1], permanentCompletedTests: 0 },
        ],
      },
    });
    userAPI.getAttempts.mockResolvedValue({
      data: {
        data: [
          { id: 81, seriesId: 1, testId: 23, type: "quiz", title: "Past quiz" },
        ],
      },
    });
    render(page());
    expect(await screen.findByText("2/295 tests")).toBeInTheDocument();
    expect(await screen.findByText("0/0 tests")).toBeInTheDocument();
    expect(screen.queryByText("300/300 tests")).not.toBeInTheDocument();
    expect(await screen.findByText("Past quiz")).toBeInTheDocument();
  });

  it("uses the exact all-page submission count rather than bounded analytics or recent history", async () => {
    getUserAnalytics.mockResolvedValue({ totalTests: 1000, avgAccuracy: 72 });
    userAPI.getAttempts.mockResolvedValue({ data: { total: 1208, completedAttemptTotal: 1200, data: Array.from({ length: 50 }, (_, i) => ({ ...makeAttempt(`Attempt ${i}`), id: i + 1 })) } });
    const view = render(page());
    const badge = await screen.findByTestId("dashboard-completed-attempts");
    await waitFor(() => expect(badge).toHaveTextContent(/^1200$/));
    await waitFor(() => expect(getDashboardCache(1)?.completedAttemptTotal).toBe(1200));
    expect(userAPI.getAttempts).toHaveBeenCalledTimes(1);
    view.unmount();
    const response = deferred();
    userAPI.getAttempts.mockReturnValue(response.promise);
    render(page());
    expect(screen.getByTestId("dashboard-completed-attempts")).toHaveTextContent(/^1200$/);
    await act(async () => response.resolve({ data: { data: [], total: 0, completedAttemptTotal: 0 } }));
    await waitFor(() => expect(screen.getByTestId("dashboard-completed-attempts")).toHaveTextContent(/^0$/));
  });

  it("uses authoritative zero over a stale positive profile or analytics count and never leaks the prior account total", async () => {
    auth.user = { id: 1, name: "First Learner", testsTaken: 21 };
    getUserAnalytics.mockResolvedValue({ totalTests: 21 });
    userAPI.getAttempts.mockResolvedValue({ data: { data: [], total: 0, completedAttemptTotal: 0 } });
    const view = render(page());
    await waitFor(() => expect(screen.getByTestId("dashboard-completed-attempts")).toHaveTextContent(/^0$/));
    await waitFor(() => expect(getDashboardCache(1)?.completedAttemptTotal).toBe(0));
    auth.user = { id: 2, name: "Second Learner", testsTaken: 7 };
    getUserAnalytics.mockResolvedValue({});
    const pending = deferred();
    userAPI.getAttempts.mockReturnValue(pending.promise);
    view.rerender(page());
    expect(await screen.findByTestId("dashboard-completed-attempts")).toHaveTextContent(/^7$/);
    await act(async () => pending.resolve({ data: { data: [], total: 0 } }));
    expect(screen.getByTestId("dashboard-completed-attempts")).toHaveTextContent(/^7$/);
  });

  it("immediately drops previous attempts and ignores that account's late catalog", async () => {
    const firstCatalog = deferred();
    getTests.mockReturnValueOnce(firstCatalog.promise);
    const view = render(page());
    expect(
      await screen.findByText("First Learner's Attempt"),
    ).toBeInTheDocument();

    auth.user = { id: 2, name: "Second Learner" };
    userAPI.getAttempts.mockResolvedValue({
      data: [makeAttempt("Second Learner's Attempt")],
    });
    view.rerender(page());
    expect(
      screen.queryByText("First Learner's Attempt"),
    ).not.toBeInTheDocument();
    expect(
      await screen.findByText("Second Learner's Attempt"),
    ).toBeInTheDocument();

    await act(async () => {
      firstCatalog.resolve([
        { id: 13, seriesId: 42, isLive: true, title: "Old Catalog Test" },
      ]);
    });
    expect(screen.queryByText("Old Catalog Test")).not.toBeInTheDocument();
    expect(getDashboardCache(1)).toBeNull();
    expect(getDashboardCache(2)?.attemptsData[0].title).toBe(
      "Second Learner's Attempt",
    );
  });

  it("retains visible content during refresh and ignores overtaken catalog loads", async () => {
    const firstCatalog = deferred();
    getTests.mockReturnValueOnce(firstCatalog.promise);
    render(page());
    expect(
      await screen.findByText("First Learner's Attempt"),
    ).toBeInTheDocument();
    getTests.mockResolvedValue([
      { id: 15, isLive: true, title: "Latest Catalog Test" },
    ]);
    await act(async () => {
      window.dispatchEvent(new Event("trstprep:data-invalidated"));
      expect(screen.getByText("First Learner's Attempt")).toBeInTheDocument();
    });
    expect(await screen.findByText("Latest Catalog Test")).toBeInTheDocument();

    await act(async () => {
      firstCatalog.resolve([
        { id: 13, isLive: true, title: "Overtaken Catalog Test" },
      ]);
    });
    expect(
      screen.queryByText("Overtaken Catalog Test"),
    ).not.toBeInTheDocument();
    expect(getDashboardCache(1)?.allTests[0].id).toBe(15);
  });
});
