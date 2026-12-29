import {
  act,
  render,
  screen,
  within,
  fireEvent,
  waitFor,
} from "@testing-library/react";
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

  it("uses the authoritative overview and answer totals despite an older paginated history", async () => {
    const days = Array.from({ length: 30 }, (_, index) => ({
      date: new Date(Date.UTC(2026, 11, index + 1)).toISOString().slice(0, 10),
      attempts: index === 29 ? 2 : 0,
      correct: index === 29 ? 3 : 0,
      wrong: index === 29 ? 1 : 0,
      answeredAttempts: index === 29 ? 2 : 0,
      accuracy: index === 29 ? 75 : null,
      questions: index === 29 ? 4 : 0,
      scorePercent: index === 29 ? 60 : null,
      scoredAttempts: index === 29 ? 2 : 0,
      timeSeconds: index === 29 ? 240 : 0,
      timedAttempts: index === 29 ? 2 : 0,
    }));
    const canonical = {
      totalTests: 1012,
      correct: 0,
      wrong: 42,
      skipped: 18,
      avgAccuracy: 0,
      avgScore: -4,
      dailyActivity: days,
      subjectWise: [
        {
          subjectId: 1,
          name: "Mathematics",
          attempted: 42,
          accuracy: 0,
          avgTimePerQuestion: 30,
        },
      ],
      overview: {
        totalAttempts: 1012,
        averageScorePercent: -4,
        scoredAttempts: 1012,
        totalTimeSeconds: 240,
        timedAttempts: 2,
        undatedAttempts: 1,
        focusBuckets: [
          {
            id: "morning",
            attempts: 1011,
            accuracy: 0,
            answeredAttempts: 1011,
          },
          { id: "afternoon", attempts: 0, accuracy: null, answeredAttempts: 0 },
          { id: "evening", attempts: 0, accuracy: null, answeredAttempts: 0 },
          { id: "night", attempts: 0, accuracy: null, answeredAttempts: 0 },
        ],
      },
    };
    getUserAnalytics.mockResolvedValue(canonical);
    userAPI.getAttempts.mockResolvedValue({
      data: {
        data: [
          {
            id: "old",
            testId: 1,
            title: "Older attempt",
            status: "completed",
            correct: 100,
            wrong: 0,
            accuracy: 0,
            score: 150,
          },
        ],
      },
    });
    render(page());
    await screen.findByRole("heading", { name: "Your Preparation" });
    await screen.findByText("Older attempt");
    await waitFor(() =>
      expect(
        screen.queryByText(/remaining performance data is loading/i),
      ).not.toBeInTheDocument(),
    );
    const summary = screen.getByRole("region", { name: "Test activity" });
    expect(within(summary).getByText("1,012")).toBeVisible();
    expect(within(summary).getByText("-4%")).toBeVisible();
    expect(within(summary).getByText("4m 0s")).toBeVisible();
    expect(screen.getByText("150 marks")).toBeVisible();
    expect(screen.getByText("0% acc")).toBeVisible();
    const distribution = screen.getByRole("heading", {
      name: "Answer Distribution",
    }).parentElement.parentElement.parentElement.parentElement;
    expect(within(distribution).getByText("0", { exact: true })).toBeVisible();
    expect(within(distribution).getByText("42", { exact: true })).toBeVisible();
    expect(within(distribution).getByText("18", { exact: true })).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Subject-level analysis" }),
    ).toBeVisible();
    expect(screen.getByText("2 Q/min")).toBeVisible();
    expect(screen.getByText("1,011 tests")).toBeVisible();
    expect(
      screen.getByText(/1 completed test has no recorded submission time/),
    ).toBeVisible();
    fireEvent.click(within(summary).getByRole("button", { name: "Accuracy" }));
    expect(
      within(summary).getByRole("img", { name: /Daily Accuracy/ }),
    ).toBeVisible();
    expect(getUserAnalytics).toHaveBeenCalledTimes(1);
    expect(userAPI.getAttempts).toHaveBeenCalledTimes(1);
  });
  it("distinguishes unavailable analytics and attempt history from true zero activity", async () => {
    getUserAnalytics.mockRejectedValue(
      new Error("Fixture analytics unavailable"),
    );
    userAPI.getAttempts.mockRejectedValue(
      new Error("Fixture history unavailable"),
    );
    render(page());
    expect(
      await screen.findByRole("heading", { name: "Your Preparation" }),
    ).toBeVisible();
    expect(screen.getByText("Daily activity is unavailable.")).toBeVisible();
    expect(screen.getByText("All-time summary unavailable")).toBeVisible();
    expect(
      screen.getByText(
        "Recent tests are unavailable. Try refreshing the page.",
      ),
    ).toBeVisible();
    expect(screen.queryByText("No recent tests yet")).not.toBeInTheDocument();
    expect(
      screen.queryByText("No completed attempts in this period."),
    ).not.toBeInTheDocument();
  });
});
