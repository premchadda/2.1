import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import TestLeaderboardTab from "../pages/tests/components/TestLeaderboardTab";
import TestResult from "../pages/tests/TestResult";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

// Mock apiClient
vi.mock("../shared/lib/dataService", () => ({
  apiClient: {
    get: vi.fn((url) => {
      if (url.includes("/api/subscriptions/status")) {
        return Promise.resolve({ data: { isProUser: false } });
      }
      if (url.includes("/api/leaderboards")) {
        return Promise.resolve({
          data: {
            data: [
              {
                rank: 1,
                name: "Rahul Verma",
                score: 184,
                percentile: 99.2,
                accuracy: 94,
                isCurrentUser: false,
              },
              {
                rank: 2,
                name: "You",
                score: 172,
                percentile: 96.5,
                accuracy: 88,
                isCurrentUser: true,
              },
              {
                rank: 3,
                name: "Priya Sharma",
                score: 165,
                percentile: 93.1,
                accuracy: 84,
                isCurrentUser: false,
              },
              {
                rank: 4,
                name: "Amit Patel",
                score: 158,
                percentile: 89.0,
                accuracy: 80,
                isCurrentUser: false,
              },
            ],
          },
        });
      }
      if (url.includes("/result")) {
        return Promise.resolve({
          data: {
            data: {
              id: "test-123",
              testId: "test-123",
              testTitle: "SSC CGL Tier-1 Mock 01",
              score: 172,
              maxScore: 200,
              totalQuestions: 100,
              totalMarks: 200,
              correct: 88,
              wrong: 8,
              unattempted: 4,
              accuracy: 88,
              rank: 2,
              percentile: 96.5,
              totalParticipants: 450,
              categoryRank: 1,
              cutoffData: { userCategory: "UR" },
              questions: [
                {
                  id: "q1",
                  text: "Sample Correct MCQ",
                  section: "Quantitative",
                  type: "mcq",
                  marks: 2,
                  negativeMarks: 0.5,
                  userAnswer: 1,
                  correctAnswer: 1,
                  timeTaken: 18,
                  options: ["10", "20", "30", "40"],
                  explanation: "Correct explanation 1",
                },
                {
                  id: "q2",
                  text: "Sample Wrong Numerical",
                  section: "Quantitative",
                  type: "mcq",
                  marks: 2,
                  negativeMarks: 0.5,
                  userAnswer: 0,
                  correctAnswer: 2,
                  timeTaken: 52,
                  options: ["Wrong Opt", "Opt B", "Right Opt", "Opt D"],
                  explanation: "Wrong explanation 2",
                },
                {
                  id: "q3",
                  text: "Sample Skipped MCQ",
                  section: "Reasoning",
                  type: "mcq",
                  marks: 2,
                  negativeMarks: 0.5,
                  userAnswer: null,
                  correctAnswer: 0,
                  timeTaken: 0,
                  options: ["A", "B", "C", "D"],
                  explanation: "Skipped explanation 3",
                },
              ],
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    }),
  },
}));

// Mock math renderer and sanitizeHtml
vi.mock("../shared/components/MathRenderer", () => ({
  default: ({ text }) => <span>{text}</span>,
}));

// Isolate the result page from the chart section's render cost; the
// section's own behaviour is covered by its component tests.
vi.mock("../pages/tests/components/DistributionChartsSection", () => ({
  default: () => (
    <div data-testid="distribution-charts-section">
      <h3>Marks Distribution</h3>
      <h3>Question Distribution</h3>
    </div>
  ),
}));

vi.mock("../shared/lib/sanitizeHtml", () => ({
  default: (html) => html,
}));

describe("TestLeaderboardTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const mockResult = {
    rank: 2,
    score: 172,
    maxScore: 200,
    totalQuestions: 100,
    accuracy: 88,
    percentile: 96.5,
    totalParticipants: 450,
    categoryRank: 1,
    cutoffData: { userCategory: "UR" },
  };

  it("renders user standing, top podium, and rankings list", async () => {
    render(
      <TestLeaderboardTab
        testId="test-123"
        seriesId="ssc-cgl"
        result={mockResult}
      />,
    );

    // Check User Standing Card
    expect(screen.getByText("Your Standing")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/Rank #2/i)).toBeInTheDocument();
    });

    // Check Score & Percentile in user card
    expect(screen.getAllByText("96.5%ile").length).toBeGreaterThan(0);

    // Check Top Podium
    await waitFor(() => {
      expect(screen.getByText("Top Performers Podium")).toBeInTheDocument();
      expect(screen.getAllByText("Rahul Verma").length).toBeGreaterThan(0);
    });

    // Check filter button
    expect(screen.getByText(/Top 10/i)).toBeInTheDocument();
  });

  it("creates a valid React element for the leaderboard tab", () => {
    const element = (
      <TestLeaderboardTab testId="test-123" seriesId="ssc-cgl" result={{}} />
    );
    expect(React.isValidElement(element)).toBe(true);
    expect(element.type).toBe(TestLeaderboardTab);
  });
});

describe("TestResult Mobile Tabs", () => {
  it("renders 3 mobile tabs (Analysis, Solution, Leaderboard) and navigates to review on Solution click", async () => {
    render(
      <HelmetProvider>
        <MemoryRouter
          initialEntries={["/ssc-cgl/tests/test-123/result"]}
          future={ROUTER_FUTURE_FLAGS}
        >
          <Routes>
            <Route
              path="/:seriesSlug/tests/:testId/result"
              element={<TestResult />}
            />
            <Route
              path="/:seriesSlug/tests/:testId/review"
              element={<div data-testid="review-route-page">Review Mode</div>}
            />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("tab-analysis")).toBeInTheDocument();
    });

    const tabAnalysis = screen.getByTestId("tab-analysis");
    const tabSolution = screen.getByTestId("tab-solution");
    const tabLeaderboard = screen.getByTestId("tab-leaderboard");

    expect(tabAnalysis).toHaveTextContent("1");
    expect(tabAnalysis).toHaveTextContent("Analysis");

    expect(tabSolution).toHaveTextContent("2");
    expect(tabSolution).toHaveTextContent("Solution");

    expect(tabLeaderboard).toHaveTextContent("3");
    expect(tabLeaderboard).toHaveTextContent("Leaderboard");

    // Inline Solutions & Explanations section removed from Result page
    expect(
      screen.queryByText("Solutions & Explanations"),
    ).not.toBeInTheDocument();

    // Initial state: Analysis active
    expect(tabAnalysis.className).toContain("text-indigo-600");

    // Switching to Leaderboard tab
    fireEvent.click(tabLeaderboard);
    expect(tabLeaderboard.className).toContain("text-indigo-600");
    expect(tabAnalysis.className).not.toContain("text-indigo-600");
    await waitFor(() => {
      expect(screen.getByText("Your Standing")).toBeInTheDocument();
    });

    // Switching back to Analysis tab
    fireEvent.click(tabAnalysis);
    expect(tabAnalysis.className).toContain("text-indigo-600");
    expect(tabLeaderboard.className).not.toContain("text-indigo-600");

    // Clicking Solution tab renders the inline Mobile Solution Card with zero top gap, color coding, and filters
    fireEvent.click(tabSolution);
    expect(tabSolution.className).toContain("text-indigo-600");

    const bodyGrid = screen.getByTestId("result-body-grid");
    expect(bodyGrid.className).toContain("pt-0");
    expect(bodyGrid.querySelector("main")?.className).not.toContain(
      "space-y-5",
    );

    const solWrapper = screen.getByTestId("mobile-solution-wrapper");
    expect(solWrapper.className).toBe("lg:hidden");
    const solCard = within(solWrapper).getByTestId("mobile-solution-card");
    expect(solCard.className).toContain("result-panel");
    expect(solCard.className).toContain("border-slate-300");
    expect(bodyGrid.className).toContain("px-2.5");

    const items = within(solCard).getAllByTestId("mobile-solution-item");
    expect(items).toHaveLength(3);
    // Right = green, Wrong = red, Skipped = medium neutral gray (neither dark slate-700 nor bg-white)
    const correctItem = items.find(
      (el) => el.getAttribute("data-question-status") === "correct",
    );
    const wrongItem = items.find(
      (el) => el.getAttribute("data-question-status") === "wrong",
    );
    const skippedItem = items.find(
      (el) => el.getAttribute("data-question-status") === "skipped",
    );
    expect(correctItem).toBeDefined();
    expect(wrongItem).toBeDefined();
    expect(skippedItem).toBeDefined();
    expect(
      within(correctItem).getByTestId("mobile-solution-qnum").className,
    ).toContain("bg-emerald-600");
    expect(
      within(wrongItem).getByTestId("mobile-solution-qnum").className,
    ).toContain("bg-rose-600");
    const skippedBadgeCls = within(skippedItem).getByTestId(
      "mobile-solution-qnum",
    ).className;
    expect(skippedBadgeCls).toContain("bg-slate-300");
    expect(skippedBadgeCls).not.toContain("bg-slate-700");
    expect(skippedBadgeCls).not.toContain("bg-white");

    // Header & 3 mobile tabs scroll away on mobile (< lg), letting Section+Filter row stick right at top-0
    expect(screen.getByTestId("mobile-tabs-bar").className).not.toContain(
      "sticky",
    );
    const controlsBar = within(solCard).getByTestId("sol-controls-bar");
    expect(controlsBar.className).toContain("sticky");
    expect(controlsBar.className).toContain("top-0");

    const sectionTabs = within(solCard).getByTestId("sol-section-tabs");
    expect(sectionTabs.className).toContain("overflow-x-auto");
    expect(sectionTabs.className).toContain("whitespace-nowrap");
    expect(
      within(sectionTabs).getByTestId("sol-section-tab-all"),
    ).toHaveTextContent("All Sections (3)");
    expect(within(sectionTabs).getAllByTestId("sol-section-tab")).toHaveLength(
      2,
    );

    // Filter by clicking a section tab directly
    fireEvent.click(within(sectionTabs).getByText("Reasoning (1)"));
    expect(within(solCard).getAllByTestId("mobile-solution-item")).toHaveLength(
      1,
    );
    fireEvent.click(within(sectionTabs).getByTestId("sol-section-tab-all"));
    expect(within(solCard).getAllByTestId("mobile-solution-item")).toHaveLength(
      3,
    );

    expect(
      within(solCard).queryByText("Question Solutions"),
    ).not.toBeInTheDocument();
    expect(
      within(solCard).queryByText("Tap a question to view answer & solution"),
    ).not.toBeInTheDocument();
    expect(
      within(solCard).queryByTestId("sol-open-full-review"),
    ).not.toBeInTheDocument();
    expect(
      within(solCard).queryByTestId("sol-type-select"),
    ).not.toBeInTheDocument();
    expect(within(solCard).queryByText("MCQ")).not.toBeInTheDocument();

    // Shows 00:00s time format with pace emoji & hides section name inside question rows
    expect(
      within(correctItem).getByTestId("mobile-solution-time"),
    ).toHaveTextContent("⚡");
    expect(
      within(correctItem).getByTestId("mobile-solution-time"),
    ).toHaveTextContent("Fast");
    expect(
      within(correctItem).getByTestId("mobile-solution-time"),
    ).toHaveTextContent("00:18s");
    expect(
      within(wrongItem).getByTestId("mobile-solution-time"),
    ).toHaveTextContent("⏳");
    expect(
      within(wrongItem).getByTestId("mobile-solution-time"),
    ).toHaveTextContent("Late");
    expect(
      within(wrongItem).getByTestId("mobile-solution-time"),
    ).toHaveTextContent("00:52s");
    expect(
      within(skippedItem).getByTestId("mobile-solution-time"),
    ).toHaveTextContent("⏱️");
    expect(
      within(skippedItem).getByTestId("mobile-solution-time"),
    ).toHaveTextContent("00:00s");
    expect(
      within(correctItem).queryByText("Quantitative"),
    ).not.toBeInTheDocument();
    expect(
      within(skippedItem).queryByText("Reasoning"),
    ).not.toBeInTheDocument();

    // Open Filter dropdown and apply MULTIPLE filters simultaneously (Correct + Skipped)
    const filterBtn = within(solCard).getByTestId("sol-filter-btn");
    fireEvent.click(filterBtn);
    const dropdown = within(solCard).getByTestId("sol-filter-dropdown");

    const correctCheckbox = within(
      within(dropdown).getByTestId("sol-filter-opt-correct"),
    ).getByRole("checkbox");
    const skippedCheckbox = within(
      within(dropdown).getByTestId("sol-filter-opt-skipped"),
    ).getByRole("checkbox");

    fireEvent.click(correctCheckbox);
    expect(within(solCard).getAllByTestId("mobile-solution-item")).toHaveLength(
      1,
    );

    fireEvent.click(skippedCheckbox);
    expect(within(solCard).getAllByTestId("mobile-solution-item")).toHaveLength(
      2,
    );
    expect(
      within(solCard).getByTestId("sol-filter-active-count"),
    ).toHaveTextContent("2");

    fireEvent.click(within(dropdown).getByTestId("sol-filter-reset"));
    expect(within(solCard).getAllByTestId("mobile-solution-item")).toHaveLength(
      3,
    );

    // Expanding question shows ONLY options with correct/wrong markers (no explanation block)
    fireEvent.click(within(solCard).getByText("Sample Wrong Numerical"));
    const optsPanel = within(solCard).getByTestId("mobile-solution-options");
    expect(within(optsPanel).getByText("Wrong Opt")).toBeInTheDocument();
    expect(within(optsPanel).getByText("Right Opt")).toBeInTheDocument();
    expect(within(optsPanel).getByText("✓ Correct")).toBeInTheDocument();
    expect(within(optsPanel).getByText("✕ Your Answer")).toBeInTheDocument();
    expect(
      within(solCard).queryByText("Wrong explanation 2"),
    ).not.toBeInTheDocument();

    // Top bar Solution button is visible on mobile and launches /review route
    const topSolBtn = screen.getByTestId("top-solution-btn");
    expect(topSolBtn.className).not.toContain("hidden sm:flex");
    expect(topSolBtn).toHaveTextContent("Solution");
    fireEvent.click(topSolBtn);
    await waitFor(() => {
      expect(screen.getByTestId("review-route-page")).toBeInTheDocument();
    });
  });

  it("renders Back to Series link in top bar cleanly without inline Solutions section", async () => {
    render(
      <HelmetProvider>
        <MemoryRouter
          initialEntries={["/ssc-cgl/tests/test-123/result"]}
          future={ROUTER_FUTURE_FLAGS}
        >
          <Routes>
            <Route
              path="/:seriesSlug/tests/:testId/result"
              element={<TestResult />}
            />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("back-to-series-btn")).toBeInTheDocument();
    });

    expect(screen.getByTestId("back-to-series-btn")).toHaveTextContent(
      "Back to Series",
    );
    expect(
      screen.queryByText("Solutions & Explanations"),
    ).not.toBeInTheDocument();
  });
});

it("dismisses the actual reattempt dialog without starting a new attempt (ID 26)", async () => {
  render(
    <HelmetProvider>
      <MemoryRouter
        initialEntries={["/ssc-cgl/tests/test-123/result"]}
        future={ROUTER_FUTURE_FLAGS}
      >
        <Routes>
          <Route
            path="/:seriesSlug/tests/:testId/result"
            element={<TestResult />}
          />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );
  const opener = (
    await screen.findAllByRole("button", { name: /Reattempt Test/ })
  )[0];
  opener.focus();
  fireEvent.click(opener);
  const dialog = await screen.findByRole("dialog", {
    name: "Reattempt This Test?",
  });
  expect(
    within(dialog).getByRole("button", { name: "No, Cancel" }),
  ).toHaveFocus();
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(dialog).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
});
