import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TestSeries from "../pages/tests/TestSeries";
import AttemptedTestsCarouselSection from "../pages/tests/components/AttemptedTestsCarouselSection";
import {
  getTestSeries,
  getTests,
  testsAPI,
  userAPI,
} from "../shared/lib/dataService";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const mockAuthState = vi.hoisted(() => ({
  user: {
    id: "user-1",
    name: "Candidate",
    enrolledSeries: ["series-1"],
    attemptedTests: { "series-1": 2 },
  },
}));

const mockAttempts = vi.hoisted(() => [
  {
    id: "attempt-1",
    testId: "test-mock-1",
    testSlug: "ssc-cgl-mock-01",
    seriesId: "series-1",
    seriesSlug: "ssc-cgl",
    title: "SSC CGL Full Mock 01",
    seriesTitle: "SSC CGL 2026",
    type: "mock",
    score: 152,
    totalMarks: 200,
    accuracy: 78,
    timeSpent: 3420,
    submittedAt: "2026-12-10T10:00:00Z",
    isLive: false,
    isReattempt: false,
  },
  {
    id: "attempt-2",
    testId: "test-quiz-1",
    testSlug: "daily-reasoning-quiz-05",
    seriesId: "series-1",
    seriesSlug: "ssc-cgl",
    title: "Daily Reasoning Quiz 05",
    seriesTitle: "SSC CGL 2026",
    type: "quiz",
    score: 18,
    totalMarks: 20,
    accuracy: 90,
    timeSpent: 480,
    submittedAt: "2026-12-11T09:00:00Z",
    isLive: false,
    isReattempt: true,
  },
]);

const mockGetAttempts = vi.hoisted(() => vi.fn());

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({
    user: mockAuthState.user,
    refreshUser: vi.fn(),
    socket: null,
    on: vi.fn(() => () => {}),
  }),
}));

vi.mock("../shared/hooks/useTestCategories", () => ({
  useTestCategories: () => ({
    getRootCategoryNames: () => ["SSC", "Banking"],
    getCategoryEmoji: () => "📘",
  }),
}));

vi.mock("../shared/lib/dataService", () => ({
  getTestSeries: vi.fn().mockResolvedValue([
    {
      _id: "series-1",
      id: "series-1",
      slug: "ssc-cgl",
      title: "SSC CGL 2026",
      category: "SSC",
      categoryName: "SSC",
      totalTests: 25,
      freeTests: 5,
      isPro: false,
      users: 1200,
    },
  ]),
  getTests: vi.fn().mockResolvedValue([]),
  userAPI: {
    getAttempts: mockGetAttempts,
    getEnrolledSeries: vi.fn().mockResolvedValue({
      data: {
        data: [
          {
            _id: "series-1",
            id: "series-1",
            slug: "ssc-cgl",
            title: "SSC CGL 2026",
            category: "SSC",
            categoryName: "SSC",
            totalTests: 25,
            freeTests: 5,
          },
        ],
      },
    }),
  },
  testsAPI: {
    getByTag: vi.fn().mockResolvedValue({ data: { data: [] } }),
  },
}));

const renderWithProviders = (ui) => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
  return render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter future={ROUTER_FUTURE_FLAGS}>{ui}</MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
};

it("uses the existing live and quiz directories without fetching the general catalog", async () => {
  mockAuthState.user = { id: "user-1", enrolledSeries: [] };
  userAPI.getEnrolledSeries.mockResolvedValueOnce({ data: { data: [] } });
  mockGetAttempts.mockResolvedValueOnce({ data: { data: [] } });
  testsAPI.getByTag.mockImplementation(async (tag) => ({
    data: {
      data: [
        ...Array.from({ length: tag === "live-tests" ? 5 : 4 }, (_, i) => ({
          id: `${tag}-${i}`,
          title: `${tag} ${i}`,
          accessType: "FREE",
          catalogKind: tag === "live-tests" ? "live" : "quiz",
        })),
        { id: "draft", status: "draft" },
        { id: "inactive", is_active: false },
        { id: "deleted", is_deleted: true },
        { id: "archived", status: "archived" },
        ...(tag === "live-tests"
          ? [{ id: "live-quiz", catalogKind: "quiz", isLive: true }]
          : []),
      ],
    },
  }));

  renderWithProviders(<TestSeries />);

  await waitFor(() => {
    expect(screen.getByText("live-tests 0")).toBeInTheDocument();
    expect(screen.getByText("quizzes 0")).toBeInTheDocument();
  });
  expect(screen.queryByText(/quizzes in directory/)).not.toBeInTheDocument();
  expect(getTests).not.toHaveBeenCalled();
  expect(testsAPI.getByTag.mock.calls.map(([tag]) => tag).sort()).toEqual([
    "live-tests",
    "quizzes",
  ]);
  testsAPI.getByTag.mockReset().mockResolvedValue({ data: { data: [] } });
});

describe("TestSeries Attempted Tests horizontal section", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = {
      id: "user-1",
      name: "Candidate",
      enrolledSeries: ["series-1"],
      attemptedTests: { "series-1": 2 },
    };
    mockGetAttempts.mockResolvedValue({
      data: { data: mockAttempts },
    });
  });

  it("renders Attempted Tests section immediately after Enrolled Test Series for logged-in users", async () => {
    renderWithProviders(<TestSeries />);

    const enrolledHeading = await screen.findByRole("heading", {
      name: /Enrolled Test Series/i,
    });
    const attemptedHeading = await screen.findByRole("heading", {
      name: /Attempted Tests/i,
    });

    // Enrolled section must appear before Attempted section in document order
    const position = enrolledHeading.compareDocumentPosition(attemptedHeading);
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await waitFor(() => {
      expect(
        screen.getAllByText("SSC CGL Full Mock 01").length,
      ).toBeGreaterThan(0);
    });
    expect(
      screen.getAllByText("Daily Reasoning Quiz 05").length,
    ).toBeGreaterThan(0);

    // Option to navigate to /attempted-tests
    const attemptedPageLink = screen.getByRole("link", {
      name: /Go to Attempted Tests page/i,
    });
    expect(attemptedPageLink).toHaveAttribute("href", "/attempted-tests");
  });

  it("keeps current permanent progress separate from legacy all-time attempts", async () => {
    mockAuthState.user = {
      id: "user-1",
      name: "Candidate",
      enrolledSeries: ["series-1", "series-2"],
      attemptedTests: { "series-1": 301, "series-2": 10 },
    };
    const series = [
      {
        id: "series-1",
        _id: "series-1",
        slug: "tier1",
        title: "CGL Tier 1",
        examId: 99,
        category: "SSC",
        permanentTests: 295,
        totalTests: 300,
        freeTests: 0,
      },
      {
        id: "series-2",
        _id: "series-2",
        slug: "tier2",
        title: "CGL Tier 2",
        examId: 99,
        category: "SSC",
        permanentTests: 0,
        totalTests: 10,
        freeTests: 0,
      },
    ];
    getTestSeries.mockResolvedValueOnce(series);
    userAPI.getEnrolledSeries.mockResolvedValueOnce({
      data: {
        data: [
          { ...series[0], permanentCompletedTests: 2 },
          { ...series[1], permanentCompletedTests: 0 },
        ],
      },
    });
    renderWithProviders(<TestSeries />);
    expect(await screen.findByText("2/295 tests completed")).toBeInTheDocument();
    expect(await screen.findByText("0/0 tests completed")).toBeInTheDocument();
    expect(screen.queryByText("301/300 tests completed")).not.toBeInTheDocument();
    expect(
      (await screen.findAllByText("Daily Reasoning Quiz 05")).length,
    ).toBeGreaterThan(0);
  });

  it("uses the full completed-attempt count, not the first-page length or created quiz templates", async () => {
    const creator = { ...mockAttempts[1], id: "creator", type: "quiz", score: null, accuracy: null, title: "My created quiz" };
    mockGetAttempts.mockResolvedValueOnce({data: {data: [...mockAttempts, creator], total: 1208, completedAttemptTotal: 1200}});
    renderWithProviders(<TestSeries />);
    expect(await screen.findByText("1200 Completed Attempts")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View All 1208 History Entries/i })).toBeInTheDocument();
    expect(screen.getByText(/Retakes count as separate completed attempts/i)).toBeInTheDocument();
    expect(screen.getByText("Series progress counts each test once")).toBeInTheDocument();
    for (const title of ["Enrolled Test Series", "Attempted Tests"]) {
      expect(screen.getByRole("heading", {name: title}).className).not.toContain("truncate");
    }
  });

  it("hides Attempted Tests section for guest users", async () => {
    mockAuthState.user = null;
    renderWithProviders(<TestSeries />);

    await screen.findByRole("heading", { name: /Popular Test Series/i });
    expect(
      screen.queryByTestId("attempted-tests-section"),
    ).not.toBeInTheDocument();
  });

  it("renders left-to-right scrollable attempted cards with score, accuracy, time, report and retake links", () => {
    renderWithProviders(
      <AttemptedTestsCarouselSection attempts={mockAttempts} />,
    );

    const scrollRow = screen.getByTestId("attempted-tests-scroll-row");
    expect(scrollRow.className).toContain("overflow-x-auto");
    expect(scrollRow.className).toContain("flex");

    expect(screen.getByText("152/200")).toBeInTheDocument();
    expect(screen.getByText("78%")).toBeInTheDocument();
    expect(screen.getByText("57m")).toBeInTheDocument();

    const reportLinks = screen.getAllByRole("link", { name: /View Report/i });
    expect(reportLinks[0]).toHaveAttribute(
      "href",
      "/test-result/ssc-cgl/test-mock-1?attemptId=attempt-1",
    );

    const retakeLink = screen.getByRole("link", {
      name: /Retake SSC CGL Full Mock 01/i,
    });
    expect(retakeLink).toHaveAttribute(
      "href",
      "/test/ssc-cgl/ssc-cgl-mock-01/instructions",
    );
  });

  it("scrolls left and right when scroll buttons are clicked", () => {
    renderWithProviders(
      <AttemptedTestsCarouselSection attempts={mockAttempts} />,
    );

    const scrollRow = screen.getByTestId("attempted-tests-scroll-row");
    const scrollBySpy = vi.fn();
    scrollRow.scrollBy = scrollBySpy;

    const rightBtn = screen.getByRole("button", {
      name: /Scroll attempted tests right/i,
    });
    const leftBtn = screen.getByRole("button", {
      name: /Scroll attempted tests left/i,
    });

    fireEvent.click(rightBtn);
    expect(scrollBySpy).toHaveBeenCalledWith({
      left: 300,
      behavior: "smooth",
    });

    fireEvent.click(leftBtn);
    expect(scrollBySpy).toHaveBeenCalledWith({
      left: -300,
      behavior: "smooth",
    });
  });

  it("shows trailing View All card when user has more than 12 attempts and keeps header link in empty state", () => {
    const manyAttempts = Array.from({ length: 14 }, (_, i) => ({
      ...mockAttempts[0],
      id: `attempt-${i + 1}`,
      testSlug: `mock-${i + 1}`,
      title: `Mock Test ${i + 1}`,
    }));

    const { rerender } = render(
      <HelmetProvider>
        <MemoryRouter future={ROUTER_FUTURE_FLAGS}>
          <AttemptedTestsCarouselSection attempts={manyAttempts} />
        </MemoryRouter>
      </HelmetProvider>,
    );

    const viewAllCard = screen.getByRole("link", {
      name: /View All 14 Attempts/i,
    });
    expect(viewAllCard).toHaveAttribute("href", "/attempted-tests");

    rerender(
      <HelmetProvider>
        <MemoryRouter future={ROUTER_FUTURE_FLAGS}>
          <AttemptedTestsCarouselSection attempts={[]} />
        </MemoryRouter>
      </HelmetProvider>,
    );

    expect(screen.getByText(/No Attempted Tests Yet/i)).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: /Attempted/i });
    expect(links.length).toBeGreaterThanOrEqual(2);
    links.forEach((link) => {
      expect(link).toHaveAttribute("href", "/attempted-tests");
    });
  });
});
