import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import AttemptedTests from "../pages/dashboard/AttemptedTests";
import { apiClient } from "../shared/lib/dataService";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const mockAttempts = [
  {
    id: "attempt-1",
    testId: "test-mock-1",
    testSlug: "mock-test-1",
    seriesId: "series-1",
    seriesSlug: "ssc-cgl",
    title: "SSC CGL Full Mock 01",
    seriesTitle: "SSC CGL 2026",
    type: "mock",
    score: 150,
    totalMarks: 200,
    correct: 75,
    wrong: 25,
    skipped: 0,
    accuracy: 75,
    timeSpent: 3600,
    submittedAt: "2026-09-01T10:00:00Z",
    isLive: false,
  },
  {
    id: "attempt-2",
    testId: "test-quiz-1",
    testSlug: "daily-quiz-1",
    seriesId: "series-1",
    seriesSlug: "ssc-cgl",
    title: "Daily Reasoning Quiz 05",
    seriesTitle: "SSC CGL 2026",
    type: "quiz",
    score: 20,
    totalMarks: 20,
    correct: 10,
    wrong: 0,
    skipped: 0,
    accuracy: 100,
    timeSpent: 600,
    submittedAt: "2026-09-02T10:00:00Z",
    isLive: false,
  },
  {
    id: "attempt-3",
    testId: "test-live-1",
    testSlug: "all-india-live-test-1",
    seriesId: "series-1",
    seriesSlug: "ssc-cgl",
    title: "All-India Mega Live Test 01",
    seriesTitle: "Live Arena",
    type: "live-tests",
    score: 130,
    totalMarks: 200,
    correct: 65,
    wrong: 35,
    skipped: 0,
    accuracy: 65,
    timeSpent: 3500,
    submittedAt: "2026-09-03T10:00:00Z",
    isLive: true,
  },
];

// Must be a stable reference: AttemptedTests keys its fetch effect on `user`,
// so a factory mock would hand back a new object every render and refetch
// forever (which surfaces as a stream of act() warnings). vi.hoisted keeps the
// reference available to the hoisted mock factory.
const { mockAuthUser } = vi.hoisted(() => ({
  mockAuthUser: { id: "123", name: "Candidate" },
}));

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({
    user: mockAuthUser,
  }),
}));

vi.mock("../shared/lib/dataService", () => ({
  getTestSeries: vi.fn(() =>
    Promise.resolve([
      { id: "series-1", slug: "ssc-cgl", title: "SSC CGL 2026" },
    ]),
  ),
  apiClient: {
    get: vi.fn((url) => {
      if (url.includes("/api/users/attempts")) {
        return Promise.resolve({
          data: {
            data: mockAttempts,
          },
        });
      }
      return Promise.resolve({ data: {} });
    }),
  },
}));

describe("AttemptedTests page tabs and actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const renderComponent = () =>
    render(
      <HelmetProvider>
        <MemoryRouter
          initialEntries={["/attempted-tests"]}
          future={ROUTER_FUTURE_FLAGS}
        >
          <Routes>
            <Route path="/attempted-tests" element={<AttemptedTests />} />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );

  it("bounds rendered history, navigates every page and searches all attempts", async () => {
    const records = Array.from({ length: 55 }, (_, i) => ({
      ...mockAttempts[0],
      id: `history-${i}`,
      testId: `test-${i}`,
      title: `Historical Mock ${i}`,
    }));
    apiClient.get.mockResolvedValueOnce({ data: { data: records } });
    renderComponent();
    expect(await screen.findByText("Historical Mock 0")).toBeInTheDocument();
    expect(screen.queryByText("Historical Mock 54")).not.toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: "Attempt history pages" }),
    ).toHaveTextContent("1–24 of 55");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Historical Mock 24")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Historical Mock 54")).toBeInTheDocument();
    const searchInput = screen.getByRole("textbox");
    fireEvent.change(searchInput, { target: { value: "Historical Mock 0" } });
    expect(screen.getByText("Historical Mock 0")).toBeInTheDocument();
    expect(screen.queryByText("Historical Mock 54")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: "Attempt history pages" }),
    ).not.toBeInTheDocument();
  });

  it("exposes server history beyond the default first page and preserves old attempts", async () => {
    const first = {
      ...mockAttempts[0],
      id: "first-page",
      title: "Recent record",
    };
    const older = {
      ...mockAttempts[0],
      id: "second-page",
      title: "Older record",
    };
    apiClient.get
      .mockResolvedValueOnce({
        data: { data: [first], pagination: { total: 2, totalPages: 2 } },
      })
      .mockResolvedValueOnce({
        data: { data: [older], pagination: { total: 2, totalPages: 2 } },
      });
    renderComponent();
    expect(await screen.findByText("Recent record")).toBeInTheDocument();
    expect(screen.getByText(/1 of 2 attempts loaded/)).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Load older attempts" }),
    );
    expect(await screen.findByText("Older record")).toBeInTheDocument();
    expect(screen.getByText("Recent record")).toBeInTheDocument();
    expect(apiClient.get.mock.calls.at(-1)[1].params).toEqual({
      page: 2,
      limit: 50,
    });
    expect(
      screen.queryByRole("button", { name: "Load older attempts" }),
    ).not.toBeInTheDocument();
  });

  it("renders all 4 tabs with correct counts including Live Tests/Quizzes", async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText("SSC CGL Full Mock 01")).toBeInTheDocument();
    });

    // Check all 4 tab buttons
    expect(screen.getByRole("button", { name: /^all/i })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^mock tests/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^quizzes/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /live tests\/quizzes/i }),
    ).toBeInTheDocument();

    // Verify stats in tabs
    // Total: 3 (1 mock + 1 quiz + 1 live)
    expect(screen.getByRole("button", { name: /^all/i })).toHaveTextContent(
      "3",
    );
    expect(
      screen.getByRole("button", { name: /^mock tests/i }),
    ).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: /^quizzes/i })).toHaveTextContent(
      "1",
    );
    expect(
      screen.getByRole("button", { name: /live tests\/quizzes/i }),
    ).toHaveTextContent("1");
  });

  it("filters tests when Live Tests/Quizzes tab is clicked", async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText("SSC CGL Full Mock 01")).toBeInTheDocument();
    });

    // Click Live Tests/Quizzes tab
    const liveTab = screen.getByRole("button", {
      name: /live tests\/quizzes/i,
    });
    fireEvent.click(liveTab);

    // Live test should be visible
    await waitFor(() => {
      expect(
        screen.getByText("All-India Mega Live Test 01"),
      ).toBeInTheDocument();
    });

    // Standard mock and quiz should be filtered out
    expect(screen.queryByText("SSC CGL Full Mock 01")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Daily Reasoning Quiz 05"),
    ).not.toBeInTheDocument();
  });

  it("links the completed report to its exact attempt using the canonical test id", async () => {
    renderComponent();
    await screen.findByText("SSC CGL Full Mock 01");
    const reports = screen.getAllByRole("link", { name: "View Report" });
    expect(reports.map((link) => link.getAttribute("href"))).toContain(
      "/test-result/ssc-cgl/test-mock-1?attemptId=attempt-1",
    );
  });

  it("shows both 'View Report' and 'Retake' text on test cards", async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText("SSC CGL Full Mock 01")).toBeInTheDocument();
    });

    await waitFor(
      () => {
        const viewReportBtns = screen.getAllByText("View Report");
        expect(viewReportBtns.length).toBeGreaterThan(0);
      },
      { timeout: 3000 },
    );

    await waitFor(
      () => {
        const retakeBtns = screen.getAllByText("Retake");
        expect(retakeBtns.length).toBeGreaterThan(0);
      },
      { timeout: 3000 },
    );
  });

  it("opens Filter popover with series and sort options, and does not show Showing tests count", async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText("SSC CGL Full Mock 01")).toBeInTheDocument();
    });

    // Verify search input
    expect(
      screen.getByPlaceholderText("Search test or series..."),
    ).toBeInTheDocument();

    // Verify 'Showing X tests' is not shown
    expect(
      screen.queryByText(/Showing\s+\d+\s+tests/i),
    ).not.toBeInTheDocument();

    // Verify Filter button exists
    const filterBtn = screen.getByRole("button", { name: /filter/i });
    expect(filterBtn).toBeInTheDocument();

    // Open Filter popover
    fireEvent.click(filterBtn);

    // Verify Series and Sort dropdowns are visible inside popover
    expect(screen.getByText(/Series:/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Sort:/i).length).toBeGreaterThan(0);
    const selects = screen.getAllByRole("combobox");
    expect(selects.length).toBeGreaterThanOrEqual(2);

    // Verify changing sort or series works
    const sortSelect =
      selects.find((sel) => sel.id === "filter-sort-select") || selects[1];
    fireEvent.change(sortSelect, { target: { value: "score_desc" } });
    expect(sortSelect.value).toBe("score_desc");
  });

  it("shows type badge, series title, and date on the test card", async () => {
    renderComponent();

    await waitFor(
      () => {
        expect(screen.getByText("SSC CGL Full Mock 01")).toBeInTheDocument();
      },
      { timeout: 3000 },
    );
    const cardEl = screen.getByText("SSC CGL Full Mock 01").closest(".group");
    expect(cardEl.textContent).toContain("SSC CGL 2026");
    expect(screen.getAllByText(/mock/i).length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(/(1 Sep(t)? 2026|Sep 1, 2026)/i).length,
    ).toBeGreaterThan(0);
  });

  it("creates a valid React element for the AttemptedTests tree", () => {
    const element = <AttemptedTests />;
    expect(React.isValidElement(element)).toBe(true);
    expect(element.type).toBe(AttemptedTests);
  });

  it("shows error state when /api/users/attempts fails", async () => {
    apiClient.get.mockRejectedValueOnce(new Error("Network error"));
    renderComponent();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to load your attempted tests. Please try again.",
    );
  });

  it("displays '—' instead of fabricating 200 total marks when missing", async () => {
    apiClient.get.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: "attempt-no-marks",
            testId: "test-no-marks",
            title: "Mock Without Total Marks",
            seriesTitle: "General",
            type: "mock",
            score: 40,
            totalMarks: null,
            accuracy: 80,
            timeSpent: 600,
            submittedAt: "2026-09-04T10:00:00Z",
          },
        ],
      },
    });
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText("Mock Without Total Marks")).toBeInTheDocument();
    });
    const cardEl = screen
      .getByText("Mock Without Total Marks")
      .closest(".group");
    expect(cardEl.textContent).not.toContain("/200");
    expect(cardEl.textContent).toContain("—");
  });
});
