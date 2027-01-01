import { describe, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import TestResult from "../pages/tests/TestResult";
import { markCommittedResultReceipt } from "../shared/utils/committedResultReceipt.js";
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: 42 } }),
}));
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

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

const { mockGet } = vi.hoisted(() => ({
  mockGet: vi.fn(),
}));

vi.mock("../shared/lib/dataService", () => ({
  apiClient: {
    get: mockGet,
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

function ReviewLinkFixture() {
  const { pathname, search } = useLocation();
  return (
    <div data-testid="review-url">
      {pathname}
      {search}
    </div>
  );
}

const renderTestResult = (state, search = "") =>
  render(
    <HelmetProvider>
      <MemoryRouter
        initialEntries={[
          { pathname: "/ssc-cgl/tests/test-123/result", search, state },
        ]}
        future={ROUTER_FUTURE_FLAGS}
      >
        <Routes>
          <Route
            path="/:seriesSlug/tests/:testId/review"
            element={<ReviewLinkFixture />}
          />
          <Route
            path="/:seriesSlug/tests/:testId/result"
            element={<TestResult />}
          />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );

describe("TestResult Analysis View", () => {
  it("opens exact historical results from a copied URL with no router state", async () => {
    mockGet.mockClear().mockImplementation(() => new Promise(() => {}));
    const attemptId = "att_2cfe0c63-9365-44d1-a49c-7394e5266834";
    renderTestResult(undefined, `?attemptId=${attemptId}`);
    await waitFor(() =>
      expect(mockGet).toHaveBeenCalledWith(
        `/api/tests/test-123/result/${attemptId}`,
        expect.anything(),
      ),
    );
    expect(
      mockGet.mock.calls.filter(
        ([url]) => url === "/api/tests/test-123/result",
      ),
    ).toHaveLength(0);
  });

  it("rejects a different canonical attempt returned by the exact result API", async () => {
    const id = "att_expected";
    mockGet
      .mockClear()
      .mockImplementation(async (url) =>
        url.includes("/result/")
          ? {
              data: {
                data: { attemptId: "att_other", score: 99, questions: [] },
              },
            }
          : { data: { data: {} } },
      );
    renderTestResult(undefined, `?attemptId=${id}`);
    expect(
      await screen.findByText("The returned result belongs to another attempt"),
    ).toBeInTheDocument();
    expect(screen.queryByText("99")).not.toBeInTheDocument();
  });

  it("prefers the URL attempt over stale state and rejects malformed explicit attempts", async () => {
    mockGet.mockClear().mockImplementation(() => new Promise(() => {}));
    const first = renderTestResult(
      { attemptId: "att-old" },
      "?attemptId=att-new",
    );
    await waitFor(() =>
      expect(mockGet).toHaveBeenCalledWith(
        "/api/tests/test-123/result/att-new",
        expect.anything(),
      ),
    );
    expect(
      mockGet.mock.calls.some(([url]) => url.includes("/result/att-old")),
    ).toBe(false);
    first.unmount();
    mockGet.mockClear();
    renderTestResult(undefined, "?attemptId=..%2Fwrong");
    expect(await screen.findByText("Invalid attempt ID")).toBeInTheDocument();
    expect(mockGet.mock.calls.some(([url]) => url.includes("/result"))).toBe(
      false,
    );
  });

  it("constructs a shareable historical solution link", async () => {
    const id = "att_2cfe0c63-9365-44d1-a49c-7394e5266834";
    mockGet.mockImplementation((url) =>
      Promise.resolve({
        data: {
          data: url.includes("/result")
            ? {
                attemptId: id,
                testId: "test-123",
                testTitle: "Historical source",
                score: 2,
                totalMarks: 2,
                totalQuestions: 1,
                questions: [
                  {
                    id: 1,
                    questionText: "Historic question",
                    options: ["A", "B"],
                    correctAnswer: 0,
                    userAnswer: 0,
                  },
                ],
              }
            : [],
        },
      }),
    );
    renderTestResult(undefined, "?attemptId=" + id);
    fireEvent.click(await screen.findByTestId("top-solution-btn"));
    expect(await screen.findByTestId("review-url")).toHaveTextContent(
      "/ssc-cgl/tests/test-123/review?attemptId=" + id,
    );
  });

  it("shows confirmed receipt while detailed analysis is pending, without inventing rank", () => {
    mockGet.mockImplementation(() => new Promise(() => {}));
    markCommittedResultReceipt(42, "test-123", "att-1", {
      userId: 42,
      attemptId: "att-1",
      status: "completed",
      isCompleted: true,
      score: 9,
      totalMarks: 60,
      totalQuestions: 20,
      correct: 3,
      wrong: 0,
      accuracy: 100,
      timeSpent: 24,
      answeringTimeSeconds: 20,
      testTitle: "Confirmed paper",
    });
    renderTestResult({ attemptId: "att-1" });
    expect(screen.getByText("Confirmed paper")).toBeInTheDocument();
    expect(screen.getByLabelText("Confirmed score")).toHaveTextContent("9");
    expect(
      screen.getByText("Submission confirmed. Loading detailed analysis…"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Rank 1/)).not.toBeInTheDocument();
  });

  it("keeps a committed submission safe if detailed result loading fails", async () => {
    mockGet.mockImplementation((url) =>
      url.includes("/api/subscriptions/status")
        ? Promise.resolve({ data: { isProUser: false } })
        : Promise.reject(new Error("Temporary database error")),
    );
    markCommittedResultReceipt(42, "test-123", "att-error", {
      userId: 42,
      attemptId: "att-error",
      status: "completed",
      isCompleted: true,
      score: 9,
      totalMarks: 60,
      totalQuestions: 20,
      correct: 3,
      wrong: 0,
      accuracy: 100,
      timeSpent: 24,
      answeringTimeSeconds: 20,
      testTitle: "Saved paper",
    });
    renderTestResult({ attemptId: "att-error" });
    expect(await screen.findByText("Submission saved")).toBeInTheDocument();
    expect(screen.queryByText("Take Test")).not.toBeInTheDocument();
    const before = mockGet.mock.calls.filter(([url]) =>
      url.includes("/result/att-error"),
    ).length;
    fireEvent.click(
      screen.getByRole("button", { name: "Retry loading result" }),
    );
    await waitFor(() =>
      expect(
        mockGet.mock.calls.filter(([url]) => url.includes("/result/att-error"))
          .length,
      ).toBe(before + 1),
    );
  });

  it("does not disclose a receipt from another account or attempt", () => {
    mockGet.mockImplementation(() => new Promise(() => {}));
    markCommittedResultReceipt(99, "test-123", "att-2", {
      userId: 99,
      attemptId: "att-2",
      status: "completed",
      isCompleted: true,
      score: 9,
      totalMarks: 60,
      totalQuestions: 20,
      correct: 3,
      wrong: 0,
      accuracy: 100,
      timeSpent: 20,
      testTitle: "Other account",
    });
    renderTestResult({ attemptId: "att-2" });
    expect(screen.queryByText("Other account")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Loading Test Result")).toBeInTheDocument();
  });

  it("renders full-layout skeleton while loading instead of spinner text screen", () => {
    mockGet.mockImplementation(() => new Promise(() => {}));

    const { container } = renderTestResult();
    expect(screen.getByLabelText("Loading Test Result")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    expect(container.querySelector(".skeleton-enhanced")).toBeTruthy();
    expect(container.querySelector(".animate-spin")).toBeNull();
  });

  it("renders streamlined layout with cutoff before rank in right column, no left sidebar/menus/removed sections, and no bottom PC leaderboard", async () => {
    mockGet.mockImplementation((url) => {
      if (url.includes("/api/subscriptions/status")) {
        return Promise.resolve({ data: { isProUser: false } });
      }
      if (url.includes("/api/leaderboards")) {
        return Promise.resolve({
          data: {
            data: [
              {
                rank: 1,
                name: "Student #1",
                score: 7.5,
                percentile: 99.0,
                accuracy: 95,
                isCurrentUser: false,
              },
              {
                rank: 2,
                name: "You",
                score: 5.5,
                percentile: 72.0,
                accuracy: 75,
                isCurrentUser: true,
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
              testTitle: "SSC CGL 2026 Tier 2 (Mains)",
              score: 5.5,
              maxScore: 8,
              totalQuestions: 4,
              totalMarks: 8,
              correct: 3,
              wrong: 1,
              unattempted: 0,
              accuracy: 75,
              rank: 2,
              totalParticipants: 2,
              categoryRank: 1,
              categoryParticipants: 1,
              percentile: 72.0,
              isCalibrated: true,
              timeSpent: 110,
              answeringTimeSeconds: 96,
              totalTime: 300,
              comparisonStats: {
                cohortCount: 2,
                topper: {
                  score: 7.5,
                  accuracy: 95,
                  correct: 4,
                  wrong: 0,
                  timeSpent: 80,
                },
                average: {
                  score: 6.5,
                  accuracy: 85,
                  correct: 3.5,
                  wrong: 0.5,
                  timeSpent: 88,
                },
              },
              rankPredictor: {
                predictedAllIndiaRank: 12000,
                nationalApplicants: 2800000,
                meanRatio: 0.56,
                stdRatio: 0.14,
              },
              cutoffData: {
                userCategory: "UR",
                hasCategoryCutoffs: true,
                categoryCutoff: 4,
                cutoffs: { UR: 4, OBC: 3.5 },
                isCleared: true,
                margin: 1.5,
              },
              questions: [
                {
                  id: "q1",
                  text: "Easy correct Q",
                  section: "Quantitative",
                  topic: "Algebra",
                  difficulty: "Easy",
                  marks: 2,
                  negativeMarks: 0.5,
                  userAnswer: 0,
                  correctAnswer: 0,
                  timeTaken: 15,
                },
                {
                  id: "q2",
                  text: "Medium correct Q",
                  section: "Quantitative",
                  topic: "Geometry",
                  difficulty: "Medium",
                  marks: 2,
                  negativeMarks: 0.5,
                  userAnswer: 1,
                  correctAnswer: 1,
                  timeTaken: 30,
                },
                {
                  id: "q3",
                  text: "Hard wrong Q",
                  section: "Reasoning",
                  topic: "Puzzles",
                  difficulty: "Hard",
                  marks: 2,
                  negativeMarks: 0.5,
                  userAnswer: 0,
                  correctAnswer: 2,
                  timeTaken: 40,
                },
                {
                  id: "q4",
                  text: "Easy skipped or right Q",
                  section: "Reasoning",
                  topic: "Syllogism",
                  difficulty: "Easy",
                  marks: 2,
                  negativeMarks: 0.5,
                  userAnswer: 3,
                  correctAnswer: 3,
                  timeTaken: 10,
                },
              ],
            },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    const { container } = renderTestResult();

    await waitFor(() => {
      expect(
        screen.getByText("Overall Performance Summary"),
      ).toBeInTheDocument();
    });

    // Only the right desktop column renders as <aside>; no left sidebar and no quick-jump menu nav
    const asides = container.querySelectorAll("aside");
    expect(asides).toHaveLength(1);
    expect(
      screen.queryByRole("navigation", { name: "Result sections" }),
    ).not.toBeInTheDocument();

    // Dense result surfaces: every main analysis section has a solid panel,
    // a visible neutral/indigo border and no backdrop dependency.
    const resultGrid = screen.getByTestId("result-body-grid");
    expect(resultGrid.className).toContain("gap-3");
    for (const id of ["score", "cutoff", "subjects", "strengths", "rank-predictor", "compare"]) {
      const panel = resultGrid.querySelector(`[data-section-id="${id}"] .result-panel`);
      expect(panel).toBeTruthy();
      expect(panel.className).toContain("bg-white");
      expect(panel.className).toContain("dark:bg-slate-900");
      expect(panel.className).toMatch(/border-(indigo|slate)-300/);
    }

    // Right column scrolls naturally with page and renders Cutoff Status BEFORE Your Rank / Top Rankers
    const rightCol = screen.getByTestId("desktop-right-column");
    const cutoffInRight = within(rightCol).getByText("Cutoff Status");
    const rankSidebarInRight =
      within(rightCol).getByTestId("right-rank-sidebar");
    expect(
      cutoffInRight.compareDocumentPosition(rankSidebarInRight) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(rightCol).getAllByText("Category: UR")).toHaveLength(1);
    expect(
      within(rightCol).getByText("Cleared UR Cutoff!"),
    ).toBeInTheDocument();
    expect(within(rightCol).getByText("OBC")).toBeInTheDocument();
    expect(within(rightCol).getByText("Top Rankers")).toBeInTheDocument();
    await waitFor(() => {
      expect(
        within(rightCol).getAllByText("Student #1").length,
      ).toBeGreaterThan(0);
    });

    // Always renders 10 rank slots even with < 10 participants (2 filled + 8 open slots)
    const rankSlots = within(rightCol).getAllByTestId("rank-slot-row");
    expect(rankSlots).toHaveLength(10);
    expect(rankSlots[0]).toHaveAttribute("data-slot-status", "filled");
    expect(rankSlots[1]).toHaveAttribute("data-slot-status", "filled");
    expect(rankSlots[2]).toHaveAttribute("data-slot-status", "empty");
    expect(within(rightCol).getByText("Rank #10 Open")).toBeInTheDocument();
    expect(within(rightCol).getAllByText("— / 8")).toHaveLength(8);

    // Marks Distribution & Question Distribution sit inside right column AFTER Top Rankers
    const distInRight = within(rightCol).getByTestId(
      "distribution-charts-section",
    );
    expect(
      rankSidebarInRight.compareDocumentPosition(distInRight) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      within(distInRight).getByText("Marks Distribution"),
    ).toBeInTheDocument();
    expect(
      within(distInRight).getByText("Question Distribution"),
    ).toBeInTheDocument();

    // Mobile distributions wrapper exists on < lg screens
    const mobileDist = screen.getByTestId("mobile-distributions-wrapper");
    expect(mobileDist.className).toContain("lg:hidden");
    expect(
      within(mobileDist).getByText("Marks Distribution"),
    ).toBeInTheDocument();
    expect(
      within(mobileDist).getByText("Question Distribution"),
    ).toBeInTheDocument();

    // Mobile Cutoff slot sits directly after Overall Performance Summary
    const mobileCutoff = screen.getByTestId("mobile-cutoff-wrapper");
    expect(mobileCutoff.className).toContain("lg:hidden");
    expect(within(mobileCutoff).getAllByText("Category: UR")).toHaveLength(1);

    // Bottom leaderboard container is hidden initially and stays lg:hidden when mobile tab 3 is selected
    const mobileLeaderboard = screen.getByTestId("mobile-leaderboard-wrapper");
    expect(mobileLeaderboard.className).toBe("hidden");
    fireEvent.click(screen.getByTestId("tab-leaderboard"));
    expect(mobileLeaderboard.className).toBe("lg:hidden");
    fireEvent.click(screen.getByTestId("tab-analysis"));

    // Attempted out-of button in Overall Performance Summary
    const attemptedBtn = screen.getByTestId("kpi-attempted-btn");
    expect(attemptedBtn).toHaveTextContent("Attempted");
    expect(attemptedBtn).toHaveTextContent("4/4");

    // Removed sections are not rendered
    expect(
      screen.queryByText("Solutions & Explanations"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Mistake Notebook")).not.toBeInTheDocument();
    expect(screen.queryByText("Re-Practice Mistakes")).not.toBeInTheDocument();
    expect(screen.queryByText("Reattempt Full Test")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Marks Impact & Difficulty Analysis"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Time & Speed Analysis")).not.toBeInTheDocument();

    // Section-Wise Scorecard, Weaknesses & Strengths, Rank Predictor, Compare with Topper rendered
    const scorecardHeading = screen.getByText("Section-Wise Scorecard");
    expect(scorecardHeading).toBeInTheDocument();
    const scorecardCard = scorecardHeading.closest("div.rounded-2xl");
    const mobileRows = within(scorecardCard).getAllByTestId(
      "mobile-scorecard-metrics-row",
    );
    expect(mobileRows.length).toBeGreaterThan(0);
    expect(mobileRows[0].className).toContain("flex");
    expect(mobileRows[0].className).toContain("whitespace-nowrap");
    expect(mobileRows[0]).toHaveTextContent("Right");
    expect(mobileRows[0]).toHaveTextContent("Wrong");

    const scorecardTable = scorecardCard?.querySelector("table");
    expect(scorecardTable).not.toBeNull();
    expect(scorecardTable.className).toContain("table");
    expect(scorecardTable.className).toContain("w-full");
    for (const colLabel of [
      "Section",
      "Score",
      "Attempted",
      "Correct",
      "Wrong",
      "Skipped",
      "Accuracy",
      "Section Time",
    ]) {
      expect(within(scorecardTable).getByText(colLabel)).toBeInTheDocument();
    }

    expect(screen.getByText("Your Weaknesses & Strengths")).toBeInTheDocument();
    expect(
      screen.getByRole("tab", { name: /Weak Chapters/i }),
    ).toBeInTheDocument();
    expect(screen.getByText("Puzzles")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: /Strong Chapters/i }));
    expect(screen.getByText("Algebra")).toBeInTheDocument();

    expect(
      screen.getByRole("heading", { name: "Rank Predictor" }),
    ).toBeInTheDocument();
    const slider = screen.getByLabelText(
      "Simulate target score for rank prediction",
    );
    const markerDot = screen.getByTestId("rank-predictor-marker");
    expect(markerDot.className).not.toContain("duration-150");

    // Instant update via direct touch/pointer position on bar track AND range input events
    const sliderTrack = slider.parentElement;
    sliderTrack.getBoundingClientRect = () => ({
      left: 0,
      width: 200,
      right: 200,
      top: 0,
      height: 20,
      bottom: 20,
    });
    fireEvent.pointerDown(slider, {
      button: 0,
      pointerType: "mouse",
      clientX: 150,
    });
    expect(screen.getByText("Target Score")).toBeInTheDocument();
    expect(slider).toHaveValue("6");

    fireEvent.input(slider, { target: { value: "7.5" } });
    expect(slider).toHaveValue("7.5");

    const compareHeading = screen.getByText("Compare with Topper");
    expect(compareHeading).toBeInTheDocument();
    expect(
      screen.getByText(/Section time totals only the recorded time/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Elapsed time includes time before final submission/),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Elapsed Time").length).toBeGreaterThan(0);
    const compareCard = compareHeading.closest("section");
    const compareTable = compareCard?.querySelector("table");
    expect(compareTable).not.toBeNull();
    expect(compareTable.className).toContain("table");
    expect(compareTable.className).toContain("w-full");
    expect(screen.getAllByText("Topper").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Cohort Avg").length).toBeGreaterThan(0);
  });
});

describe("Recorded assessment data", () => {
  it("never infers a familiar exam pattern from 100 questions", async () => {
    const { getRecordedInstructionSections } =
      await import("../shared/lib/questionUtils.js");
    expect(
      getRecordedInstructionSections({ totalQuestions: 100 }, 100, false),
    ).toEqual([
      {
        name: "Full Test",
        questionCount: 100,
        totalMarks: null,
        timeLimit: null,
      },
    ]);
    expect(
      getRecordedInstructionSections(
        { testSections: "English,Reasoning" },
        100,
        true,
      ),
    ).toEqual([
      {
        name: "English",
        questionCount: null,
        totalMarks: null,
        timeLimit: null,
      },
      {
        name: "Reasoning",
        questionCount: null,
        totalMarks: null,
        timeLimit: null,
      },
    ]);
    expect(
      getRecordedInstructionSections(
        {
          sections: [
            { name: "Typing", questionCount: 0, totalMarks: 0, time_limit: 45 },
          ],
        },
        0,
        true,
      ),
    ).toEqual([
      {
        id: null,
        parentId: null,
        componentLevel: null,
        sectionCode: null,
        path: null,
        isQualifying: false,
        modules: [],
        name: "Typing",
        questionCount: 0,
        totalMarks: 0,
        timeLimit: 0.75,
      },
    ]);
  });

  it("respects placement zeros, awarded marks, and absent scoring metadata", async () => {
    const { getRecordedQuestionScore, getRecordedMarking } =
      await import("../shared/lib/questionUtils.js");
    expect(
      getRecordedMarking(
        { marks: 0, negative_marks: 0 },
        { marksPerQuestion: 3, negativeMarking: 1 },
      ),
    ).toEqual({ positive: 0, negative: 0 });
    expect(getRecordedMarking(null, { negativeMarking: true })).toEqual({
      positive: null,
      negative: null,
    });
    expect(
      getRecordedQuestionScore({ marksObtained: 0.5, marks: 3 }, null, {
        skipped: false,
        correct: true,
      }),
    ).toBe(0.5);
    expect(
      getRecordedQuestionScore({}, null, { skipped: false, correct: false }),
    ).toBeNull();
  });

  it("does not fabricate rank or percentile from a missing or partial leaderboard", async () => {
    const { normalizeLeaderboardPayload } =
      await import("../pages/tests/components/TestLeaderboardTab.jsx");
    expect(normalizeLeaderboardPayload(null, { score: 25 })).toEqual([]);
    const rows = normalizeLeaderboardPayload(
      { data: { data: [{ rank: 41, name: "A", score: 25, percentile: 0 }] } },
      { score: 25 },
    );
    expect(rows[0]).toMatchObject({ rank: 41, percentile: "0.0" });
    expect(rows).toHaveLength(1);
  });
});
