import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import Home from "../pages/public/Home";
import Footer from "../shared/components/layout/Footer";
import {
  getTestSeries,
  getStudyMaterials,
  getExamCategories,
  examAPI,
  testsAPI,
  fetchFromAPI,
} from "../shared/lib/dataService";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null, isAuthenticated: false }),
}));

vi.mock("../shared/lib/dataService", () => ({
  getTestSeries: vi.fn(),
  getStudyMaterials: vi.fn(),
  getExamCategories: vi.fn(),
  examAPI: {
    getExams: vi.fn(),
    getCategories: vi.fn(),
    getPublicStats: vi.fn(),
  },
  testsAPI: { getByTag: vi.fn() },
  fetchFromAPI: vi.fn(),
  apiClient: { get: vi.fn().mockResolvedValue({ data: { data: [] } }) },
}));

const renderHome = (queryClient, withFooter = false) => {
  queryClient =
    queryClient ||
    new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Home />
          {withFooter && <Footer />}
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );
  return { ...view, queryClient };
};

beforeEach(() => {
  getTestSeries.mockReset();
  getStudyMaterials.mockReset().mockResolvedValue([]);
  examAPI.getExams.mockReset().mockResolvedValue({
    data: {
      data: [
        { id: 11, title: "SSC CGL Mock Fest", isActive: true, categoryId: 1 },
      ],
    },
  });
  getExamCategories.mockReset().mockResolvedValue([]);
  examAPI.getPublicStats
    .mockReset()
    .mockResolvedValue({ data: { data: { activeLearners: 10 } } });
  testsAPI.getByTag.mockReset().mockResolvedValue({ data: { data: [] } });
  fetchFromAPI.mockReset().mockResolvedValue({ data: [] });
});

describe("Home section resilience", () => {
  it("hides temporary counts on permanent cards, showing only current events in their own section", async () => {
    getTestSeries.mockResolvedValue([
      {
        id: "ssc-series",
        title: "SSC Series With Events",
        totalTests: 3,
        permanentTests: 3,
        freeTests: 0,
        testTypes: ["Full Mock Tests", "Live Tests", "Speed & Topic Quizzes"],
        testCounts: {
          "Full Mock Tests": 3,
          "Live Tests": 1,
          "Speed & Topic Quizzes": 5,
        },
      },
    ]);
    const now = Date.now();
    const timed = (id, title, catalogKind, start, end, extra = {}) => ({
      id,
      title,
      catalogKind,
      status: "published",
      isActive: true,
      scheduledAt: new Date(now + start).toISOString(),
      endTime: new Date(now + end).toISOString(),
      ...extra,
    });
    testsAPI.getByTag.mockImplementation(async (tag) => ({
      data: {
        data:
          tag === "live-tests"
            ? [
                timed(
                  "active-live",
                  "Current live event",
                  "live",
                  -60_000,
                  60_000,
                ),
                timed(
                  "past-live",
                  "Expired live event",
                  "live",
                  -100_000,
                  -60_000,
                ),
                timed(
                  "future-live",
                  "Future live event",
                  "live",
                  60_000,
                  180_000,
                ),
                timed(
                  "wrong-kind",
                  "Quiz in wrong feed",
                  "quiz",
                  -60_000,
                  60_000,
                ),
              ]
            : [
                timed(
                  "active-quiz",
                  "Current quiz event",
                  "quiz",
                  -60_000,
                  60_000,
                ),
                timed(
                  "past-quiz",
                  "Expired quiz event",
                  "quiz",
                  -100_000,
                  -60_000,
                ),
                timed(
                  "future-quiz",
                  "Future quiz event",
                  "quiz",
                  60_000,
                  180_000,
                ),
                timed(
                  "draft-quiz",
                  "Draft quiz event",
                  "quiz",
                  -60_000,
                  60_000,
                  { status: "draft" },
                ),
              ],
      },
    }));
    renderHome();
    const card = await screen.findByRole(
      "link",
      {
        name: /SSC Series With Events.*3 Tests/,
      },
      { timeout: 5000 },
    );
    expect(card).toHaveTextContent("Full Mock Tests");
    expect(card).not.toHaveTextContent(/Live Tests|Speed & Topic Quizzes/);
    expect(await screen.findByText("Current live event")).toBeInTheDocument();
    expect(await screen.findByText("Current quiz event")).toBeInTheDocument();
    expect(
      screen.queryByText(
        /Expired (live|quiz) event|Future (live|quiz) event|Draft quiz event|Quiz in wrong feed/,
      ),
    ).not.toBeInTheDocument();
  });

  it("shares one pending exam categories request between Home and Footer", async () => {
    getTestSeries.mockResolvedValue([]);
    let resolveCategories;
    getExamCategories.mockReturnValue(
      new Promise((resolve) => {
        resolveCategories = resolve;
      }),
    );

    renderHome(undefined, true);

    await waitFor(() => expect(getExamCategories).toHaveBeenCalledTimes(1));
    resolveCategories([
      {
        id: 1,
        slug: "ssc",
        name: "SSC Exams",
        exams: [{ id: 11, title: "SSC CGL Mock Fest", isActive: true }],
      },
    ]);
    expect(
      await screen.findByRole("link", { name: "SSC Exams" }),
    ).toBeInTheDocument();
    expect(getExamCategories).toHaveBeenCalledTimes(1);
  });

  it("replaces a failed section's skeleton with a truthful unavailable state", async () => {
    getTestSeries.mockRejectedValue(new Error("series endpoint down"));

    const { container } = renderHome();

    expect(
      await screen.findByText(
        /Popular test series couldn't load right now/i,
        {},
        { timeout: 4000 },
      ),
    ).toBeInTheDocument();

    // Independent sections still render their data.
    expect(
      (await screen.findAllByText("SSC CGL Mock Fest")).length,
    ).toBeGreaterThan(0);

    // The popular-series skeleton is gone (hero decorations may still pulse).
    expect(
      container.querySelectorAll(".animate-pulse.w-56, .animate-pulse.w-64"),
    ).toHaveLength(0);
  });

  it("shows stats placeholders instead of 0+ while the stats request never settles", async () => {
    getTestSeries.mockResolvedValue([]);
    examAPI.getExams.mockResolvedValue({ data: { data: [] } });
    getExamCategories.mockResolvedValue([]);
    // A stalled request: the promise never resolves or rejects.
    examAPI.getPublicStats.mockReturnValue(new Promise(() => {}));

    renderHome();

    await waitFor(() => {
      expect(getExamCategories).toHaveBeenCalled();
    });

    expect(await screen.findAllByTestId("stat-skeleton")).toHaveLength(3);
    expect(screen.queryByText(/0\+/)).not.toBeInTheDocument();
  });

  it("keeps the last successful data when a refetch fails", async () => {
    getTestSeries.mockResolvedValue([
      { id: "series-1", title: "Last Known Series", totalTests: 5 },
    ]);

    const { queryClient } = renderHome();
    expect(
      (await screen.findAllByText("Last Known Series", {}, { timeout: 4000 }))
        .length,
    ).toBeGreaterThan(0);

    getTestSeries.mockRejectedValue(new Error("series endpoint down"));
    await queryClient.refetchQueries({
      queryKey: ["home-catalog", "series", false],
    });

    await waitFor(() => {
      expect(screen.getAllByText("Last Known Series").length).toBeGreaterThan(
        0,
      );
    });
    expect(
      screen.queryByText(/Popular test series couldn't load right now/i),
    ).not.toBeInTheDocument();
  });
});
