import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import TestDetails from "../pages/tests/TestDetails";
import { mapTestToFrontend } from "../shared/types/index.js";
import Contact from "../pages/public/Contact";
import StudyMaterial from "../pages/study/StudyMaterial";
import {
  getPublicTestimonials,
  getPublishedExamLinks,
} from "../shared/utils/publicCatalog";
import { getChapterResources } from "../pages/study/studyMaterialUtils";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
const catalog = vi.hoisted(() => ({
  getStudyMaterials: vi.fn(),
  getUserAnalytics: vi.fn(),
  getExamCategories: vi.fn(async () => []),
  getExams: vi.fn(async () => []),
  getTestCategories: vi.fn(async () => []),
  getTestSeries: vi.fn(),
  getTestSeriesById: vi.fn(),
  getTestsBySeriesId: vi.fn(),
  getTopPerformers: vi.fn(),
  userAPI: {
    getAttempts: vi.fn(async () => []),
    getIncompleteAttempts: vi.fn(async () => []),
  },
}));
vi.mock("../shared/lib/api", () => ({ default: api }));
vi.mock("../shared/lib/dataService", () => catalog);
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: "mock-student" } }),
}));
vi.mock("../shared/components", () => ({
  AnimatedHero: ({ children }) => <div>{children}</div>,
  TestCard: ({ test }) => <span>{test.title}</span>,
}));

// Model the shared hook's eager network behavior so reintroducing it
// alongside the page's direct stage request fails the request-count test.
vi.mock("../shared/hooks/useStages", () => ({
  useStages: () => {
    void api.get("/api/stages").catch(() => {});
    return { stages: [] };
  },
}));
vi.mock("../pages/tests/components/TestDetailsSidebar", () => ({
  default: () => null,
}));

const renderSeries = () =>
  render(
    <HelmetProvider>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter initialEntries={["/test-series/test-series"]}>
          <Routes>
            <Route path="/test-series/:seriesId" element={<TestDetails />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>,
  );

const renderPage = (component) =>
  render(
    <HelmetProvider>
      <MemoryRouter>{component}</MemoryRouter>
    </HelmetProvider>,
  );

describe("published catalog presentation", () => {
  const ssc = {
    id: 1,
    slug: "ssc",
    label: "SSC",
    exams: [{ title: "SSC CGL", isActive: true }],
  };
  const banking = { id: 2, slug: "banking", label: "Banking", exams: [] };
  const clerk = { ...banking, exams: [{ title: "SBI Clerk", isActive: true }] };
  const po = { ...banking, exams: [{ title: "IBPS PO", isActive: true }] };

  beforeEach(() => vi.clearAllMocks());

  it("does not publish category links for empty, deleted, or coming-soon entries", () => {
    expect(
      getPublishedExamLinks([
        ssc,
        banking,
        { ...po, isDeleted: true },
        { ...po, isComingSoon: true },
        { ...ssc, label: "Duplicate" },
      ]),
    ).toEqual([{ id: "ssc", label: "SSC" }]);
    expect(getPublishedExamLinks([ssc, po])).toHaveLength(2);
  });

  it("does not relabel a legacy Bank PO review, or infer PO support from a clerk exam", () => {
    const honest = {
      id: "A",
      role: "SSC CGL Student",
      content: "Useful practice.",
    };
    const claim = { id: "B", role: "Bank PO", content: "Good mocks." };
    const deleted = {
      id: "C",
      role: "Student",
      content: "Retired review.",
      isDeleted: true,
    };
    expect(
      getPublicTestimonials([honest, claim, deleted], [ssc, clerk]),
    ).toEqual([honest]);
    expect(getPublicTestimonials([honest, claim], [ssc, po])).toEqual([
      honest,
      claim,
    ]);
  });

  it("renders the contact form without invented phone, email, or address", async () => {
    api.get.mockResolvedValue({
      data: { success: true, data: { contactEmail: null } },
    });
    renderPage(<Contact />);
    expect(
      await screen.findByText(/use the contact form/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Phone" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/not available/i)).not.toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Send a Message" }),
    ).toBeInTheDocument();
  });

  it("only lists configured contact fields", async () => {
    api.get.mockResolvedValue({
      data: { success: true, data: { contactEmail: "contact@example.test" } },
    });
    renderPage(<Contact />);
    expect(await screen.findByText("contact@example.test")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Address" }),
    ).not.toBeInTheDocument();
  });

  it("renders real curriculum without waiting for learner analytics", async () => {
    catalog.getStudyMaterials.mockResolvedValue([
      {
        id: 7,
        slug: "general-studies",
        title: "General Studies",
        videos: 0,
        pdf: 0,
        tests: 0,
      },
    ]);
    catalog.getUserAnalytics.mockReturnValue(new Promise(() => {}));
    renderPage(<StudyMaterial />);
    expect(await screen.findByText("General Studies")).toBeInTheDocument();
    expect(
      screen.queryByRole("status", { name: "Loading study materials" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Popular Today")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        /no videos, notes, or tests have been published here yet/i,
      ),
    ).toBeInTheDocument();
  });

  it("renders the series without waiting for auxiliary catalog, rankings or analytics", async () => {
    const pending = new Promise(() => {});
    api.get.mockRejectedValue(new Error("Stages unavailable"));
    catalog.getExamCategories.mockRejectedValueOnce(
      new Error("Exam categories unavailable"),
    );
    catalog.getTestSeries.mockReturnValue(pending);
    catalog.getTopPerformers.mockReturnValue(pending);
    catalog.getUserAnalytics.mockReturnValue(pending);
    catalog.getTestSeriesById.mockResolvedValue({
      id: "test-series",
      _id: 17,
      slug: "test-series",
      title: "Published series",
      category: "ssc",
      totalTests: 1,
    });
    catalog.getTestCategories.mockResolvedValue([
      { id: 12, name: "Mock Tests", slug: "mock-tests", isActive: true },
    ]);
    catalog.getTestsBySeriesId.mockResolvedValue([
      {
        id: 42,
        title: "Actual published test",
        testCategoryId: 12,
        type: "Free",
        status: "published",
      },
    ]);

    renderSeries();
    expect(
      await screen.findByRole("heading", { name: "Published series" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Actual published test"),
    ).toBeInTheDocument();
    expect(catalog.getTestsBySeriesId).toHaveBeenCalledWith(17);
    expect(
      api.get.mock.calls.filter(([url]) => url === "/api/stages"),
    ).toHaveLength(1);
  });

  it("starts in a populated category after a delayed catalog and preserves intentional empty filters", async () => {
    let finishTests;
    let finishCategories;
    api.get.mockResolvedValue({ data: { data: [] } });
    catalog.getTestSeries.mockResolvedValue([]);
    catalog.getTopPerformers.mockResolvedValue([]);
    catalog.getUserAnalytics.mockResolvedValue(null);
    catalog.getTestSeriesById.mockResolvedValue({
      id: "test-series",
      _id: 17,
      slug: "test-series",
      title: "Delayed PYP series",
      category: "ssc",
      totalTests: 1,
    });
    catalog.getTestsBySeriesId.mockReturnValue(
      new Promise((resolve) => {
        finishTests = resolve;
      }),
    );
    catalog.getTestCategories.mockReturnValue(
      new Promise((resolve) => {
        finishCategories = resolve;
      }),
    );
    renderSeries();
    expect(screen.getByLabelText("Loading Test Series")).toBeInTheDocument();
    expect(
      screen.queryByText("No tests found in this category"),
    ).not.toBeInTheDocument();
    await act(async () =>
      finishCategories([
        {
          id: 12,
          name: "Mock Tests",
          slug: "mock-tests",
          displayOrder: 0,
          isActive: true,
        },
        { id: 13, name: "PYPs", slug: "pyps", displayOrder: 1, isActive: true },
        {
          id: 14,
          name: "Full Paper PYPs",
          slug: "year-based",
          parentId: 13,
          isActive: true,
        },
        { id: 15, name: "2022", slug: "2022", parentId: 14, isActive: true },
        { id: 16, name: "2023", slug: "2023", parentId: 14, isActive: true },
      ]),
    );
    expect(screen.getByLabelText("Loading Test Series")).toBeInTheDocument();
    await act(async () =>
      finishTests([
        {
          id: 42,
          title: "Real 2022 PYP",
          testCategoryId: 15,
          type: "Free",
          status: "published",
        },
      ]),
    );
    expect(await screen.findByText("Real 2022 PYP")).toBeInTheDocument();
    expect(
      screen.queryByText("No tests found in this category"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Mock Tests/ }));
    expect(screen.getByText("Mock tests coming soon")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /PYPs 1/ }));
    expect(screen.getByText("Real 2022 PYP")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Full Paper PYPs/ }));
    expect(screen.getByRole("button", { name: /2023/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /2023/ }));
    expect(
      screen.getByText("No full papers published yet"),
    ).toBeInTheDocument();
  });

  it("separates unavailable test data from an empty or missing series, and retries", async () => {
    api.get.mockResolvedValue({ data: { data: [] } });
    catalog.getTestSeries.mockResolvedValue([]);
    catalog.getTopPerformers.mockResolvedValue([]);
    catalog.getUserAnalytics.mockResolvedValue(null);
    catalog.getTestSeriesById.mockResolvedValue({
      id: "test-series",
      _id: 17,
      slug: "test-series",
      title: "Published series",
      category: "ssc",
      totalTests: 0,
    });
    catalog.getTestsBySeriesId
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValueOnce([]);

    renderSeries();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t load this test series",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("heading", { name: "Published series" }),
    ).toBeInTheDocument();
    expect(catalog.getTestsBySeriesId).toHaveBeenCalledTimes(2);
  });

  it("hides temporary live and quiz categories, their descendants, and non-public rows", async () => {
    api.get.mockResolvedValue({ data: { data: [] } });
    catalog.getTestSeries.mockResolvedValue([]);
    catalog.getTopPerformers.mockResolvedValue([]);
    catalog.getUserAnalytics.mockResolvedValue(null);
    catalog.getTestSeriesById.mockResolvedValue({
      _id: 17,
      id: "test-series",
      title: "Mixed published series",
      totalTests: 99,
      permanentTests: 0,
      freeTests: 0,
      allPublishedItems: 2,
    });
    catalog.getTestCategories.mockResolvedValue([
      { id: 12, name: "Mock Tests", slug: "mock-tests", isActive: true },
      { id: 13, name: "Quizzes", slug: "quizzes", isActive: true },
      { id: 20, name: "Live Tests", slug: "live-tests", isActive: true },
      {
        id: 21,
        parentId: 20,
        name: "Daily Event",
        slug: "daily-event",
        isActive: true,
      },
    ]);
    catalog.getTestsBySeriesId.mockResolvedValue([
      {
        id: 1,
        title: "Published timed quiz",
        testType: "quiz",
        isLive: true,
        testCategoryId: 13,
        status: "published",
      },
      {
        id: 2,
        title: "Scheduled public live test",
        isLive: true,
        testCategoryId: 20,
        status: "active",
      },
      {
        id: 3,
        title: "Hidden draft",
        testCategoryId: 12,
        status: "draft",
        isActive: true,
      },
      {
        id: 4,
        title: "Hidden inactive",
        testCategoryId: 12,
        status: "published",
        isActive: false,
      },
      {
        id: 5,
        title: "Hidden deleted",
        testCategoryId: 12,
        status: "published",
        is_deleted: true,
      },
      {
        id: 6,
        title: "Hidden unknown status",
        testCategoryId: 12,
        status: "pending",
        isActive: true,
      },
    ]);
    renderSeries();
    await screen.findByRole("heading", { name: "Mixed published series" });
    const counts = within(
      screen.getByRole("group", { name: "Published series counts" }),
    );
    expect(
      counts.getByText("Tests", { exact: true }).parentElement,
    ).toHaveTextContent(/^0\s*Tests$/);
    expect(
      counts.queryByText("Live Tests", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      counts.queryByText("Quizzes", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Live Tests|Quizzes|Daily Event/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Published timed quiz")).not.toBeInTheDocument();
    expect(
      screen.queryByText("Scheduled public live test"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("No permanent tests published yet"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Hidden (draft|inactive|deleted|unknown)/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Coming Soon - Tests Under Preparation/i),
    ).not.toBeInTheDocument();
  });

  it("keeps empty mocks visible and shows only scheduled public events in a separate tab", async () => {
    api.get.mockResolvedValue({ data: { data: [] } });
    catalog.getTestSeries.mockResolvedValue([]);
    catalog.getTopPerformers.mockResolvedValue([]);
    catalog.getUserAnalytics.mockResolvedValue(null);
    catalog.getTestSeriesById.mockResolvedValue({
      _id: 17,
      title: "Scheduled series",
      permanentTests: 0,
      freeTests: 0,
    });
    catalog.getTestCategories.mockResolvedValue([
      { id: 12, name: "Mock Tests", slug: "mock-tests", isActive: true },
      { id: 20, name: "Live Tests", slug: "live-tests", isActive: true },
      { id: 21, parentId: 12, name: "Full Mock Tests", slug: "full-mocks" },
      { id: 22, parentId: 12, name: "Sectional Tests", slug: "sectional" },
      { id: 23, parentId: 12, name: "Mini Tests", slug: "mini" },
    ]);
    const start = new Date(Date.now() + 86400000).toISOString();
    const scheduled = {
      id: 1,
      title: "Tomorrow's live mock",
      testCategoryId: 21,
      type: "live-tests",
      status: "scheduled",
      scheduledAt: start,
      duration: 60,
    };
    catalog.getTestsBySeriesId.mockResolvedValue([
      scheduled,
      {
        id: 1036,
        title: "Upcoming announcement",
        catalogKind: "live",
        type: "live-tests",
        status: "published",
        isComingSoon: true,
        eventWindow: "announced",
        testCategoryId: 21,
      },
      {
        ...scheduled,
        id: 7,
        title: "Scheduled live sectional",
        testCategoryId: 22,
      },
      { ...scheduled, id: 8, title: "Scheduled live mini", testCategoryId: 23 },
      { ...scheduled, id: 2, title: "Hidden draft event", status: "draft" },
      {
        ...scheduled,
        id: 3,
        title: "Hidden expired event",
        status: "published",
        scheduledAt: new Date(Date.now() - 86400000).toISOString(),
      },
      {
        ...scheduled,
        id: 4,
        title: "Hidden unscheduled event",
        scheduledAt: null,
      },
      { ...scheduled, id: 5, title: "Hidden inactive event", isActive: false },
    ]);
    renderSeries();
    await screen.findByRole("heading", { name: "Scheduled series" });
    expect(
      screen.getByRole("button", { name: /^Mock Tests 0$/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("Mock tests coming soon")).toBeInTheDocument();
    expect(screen.queryByText("Tomorrow's live mock")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Live Tests/ }));
    expect(
      screen.getByRole("region", { name: "Scheduled live events" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Tomorrow's live mock")).toBeInTheDocument();
    expect(screen.getByText("Upcoming announcement")).toBeInTheDocument();
    expect(screen.getByText("Scheduled live sectional")).toBeInTheDocument();
    expect(screen.getByText("Scheduled live mini")).toBeInTheDocument();
    expect(screen.queryByText(/Hidden .* event/)).not.toBeInTheDocument();
    const counts = within(
      screen.getByRole("group", { name: "Published series counts" }),
    );
    expect(
      counts.getByText("Tests", { exact: true }).parentElement,
    ).toHaveTextContent(/^0\s*Tests$/);
    fireEvent.click(screen.getByRole("button", { name: /^Mock Tests 0$/ }));
    expect(screen.getByText("Mock tests coming soon")).toBeInTheDocument();
  });

  it("does not replace absent assessment metrics or real zeroes with defaults", () => {
    expect(mapTestToFrontend({ id: 1 })).toMatchObject({
      duration: null,
      totalMarks: null,
      marksPerQuestion: null,
      negativeMarks: null,
    });
    expect(
      mapTestToFrontend({
        id: 1,
        marksPerQuestion: "0",
        negative_marking: "0",
        total_marks: 0,
      }),
    ).toMatchObject({
      totalMarks: 0,
      marksPerQuestion: 0,
      negativeMarking: false,
      negativeMarks: 0,
    });
    expect(mapTestToFrontend({ id: 1, negative_marking: true })).toMatchObject({
      negativeMarking: true,
      negativeMarks: null,
    });
  });

  it("does not count stale aggregates or unopenable PDF stubs, but keeps locked and usable PDFs", () => {
    const published = { id: 7, pdfUrl: "/resources/live.pdf" };
    const locked = { id: 8, isLocked: true };
    expect(getChapterResources({ pdfCount: 1 }, "pdf")).toEqual([]);
    expect(
      getChapterResources(
        {
          pdfCount: 4,
          pdfsList: [
            { id: 1 },
            { id: 2, pdfUrl: "/old.pdf", isDeleted: true },
            published,
            locked,
          ],
        },
        "pdf",
      ),
    ).toEqual([published, locked]);
  });
});
