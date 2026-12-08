import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const {
  mockGetResults,
  mockGetResultDetail,
  mockGetTests,
  mockGetTestSeries,
  mockGetExams,
  mockGetStages,
  mockGetExamSeasons,
  mockToast,
  searchParamsHolder,
} = vi.hoisted(() => ({
  mockGetResults: vi.fn(),
  mockGetResultDetail: vi.fn(),
  mockGetTests: vi.fn(),
  mockGetTestSeries: vi.fn(),
  mockGetExams: vi.fn(),
  mockGetStages: vi.fn(),
  mockGetExamSeasons: vi.fn(),
  mockToast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  }),
  searchParamsHolder: { value: new URLSearchParams() },
}));

vi.mock("react-router-dom", () => ({
  Link: ({ children, to, ...props }) => (
    <a href={typeof to === "string" ? to : undefined} {...props}>
      {children}
    </a>
  ),
  useSearchParams: () => [searchParamsHolder.value, vi.fn()],
}));

vi.mock("../../../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { permissions: ["*"] } }),
}));

vi.mock("react-hot-toast", () => ({
  default: mockToast,
  toast: mockToast,
}));

vi.mock("../../../shared/lib/dataService.js", () => ({
  adminAPI: {
    getResults: (...args) => mockGetResults(...args),
    getResultDetail: (...args) => mockGetResultDetail(...args),
    getTests: (...args) => mockGetTests(...args),
    getTestSeries: (...args) => mockGetTestSeries(...args),
    getExams: (...args) => mockGetExams(...args),
    getStages: (...args) => mockGetStages(...args),
    getExamSeasons: (...args) => mockGetExamSeasons(...args),
  },
}));

import ResultsManager from "../audit-compliance/ResultsManager";

const resultRow = {
  id: 501,
  userName: "Asha",
  testName: "Mock 1",
  score: 10,
  totalMarks: 20,
  percentage: 50,
  timeTaken: 12,
  testId: 11,
  seriesId: 9,
  attemptedAt: "2026-02-01T10:00:00.000Z",
};

const resultsResponse = (rows = [resultRow]) => ({
  data: {
    success: true,
    data: rows,
    pagination: { page: 1, totalPages: 1 },
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  searchParamsHolder.value = new URLSearchParams();
  mockGetResults.mockResolvedValue(resultsResponse());
  mockGetResultDetail.mockResolvedValue({ data: { success: true, data: {} } });
  mockGetTests.mockResolvedValue({
    data: { success: true, data: [{ id: 11, title: "Mock 1" }] },
  });
  mockGetTestSeries.mockResolvedValue({
    data: { success: true, data: [{ id: 9, title: "Foundation Series" }] },
  });
  mockGetExams.mockResolvedValue({
    data: {
      success: true,
      data: [{ id: "ssc-cgl", _id: 7, name: "SSC CGL" }],
    },
  });
  mockGetStages.mockResolvedValue({
    data: { success: true, data: [{ id: 2, name: "Mains" }] },
  });
  mockGetExamSeasons.mockResolvedValue({
    data: {
      success: true,
      data: [{ id: 5, name: "2026 Cycle", year: 2026 }],
    },
  });
});

describe("ResultsManager scope filters", () => {
  it("maps URL-seeded filter state into the results request params", async () => {
    searchParamsHolder.value = new URLSearchParams(
      "examId=7&stageId=2&seasonId=5&seriesId=9&testId=11&status=passed&search=asha&from=2026-01-01&to=2026-12-31",
    );

    render(<ResultsManager />);

    await waitFor(
      () =>
        expect(mockGetResults).toHaveBeenCalledWith(
          expect.objectContaining({
            page: 1,
            limit: 500,
            examId: "7",
            stageId: "2",
            seasonId: "5",
            seriesId: "9",
            testId: "11",
            status: "passed",
            search: "asha",
            from: "2026-01-01",
            to: "2026-12-31",
          }),
        ),
      { timeout: 3000 },
    );
  });

  it("renders exam, stage, cycle, series and test filter options and sends selected values", async () => {
    render(<ResultsManager />);

    const examSelect = await screen.findByLabelText("Filter by exam");
    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: "SSC CGL" }),
      ).toBeInTheDocument(),
    );
    const stageSelect = screen.getByLabelText("Filter by stage");
    const cycleSelect = screen.getByLabelText("Filter by cycle");
    const seriesSelect = screen.getByLabelText("Filter by test series");
    const testSelect = screen.getByLabelText("Filter by test");

    expect(screen.getByRole("option", { name: "Mains" })).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "2026 Cycle" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "Foundation Series" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Mock 1" })).toBeInTheDocument();

    fireEvent.change(examSelect, { target: { value: "7" } });
    fireEvent.change(stageSelect, { target: { value: "2" } });
    fireEvent.change(cycleSelect, { target: { value: "5" } });
    fireEvent.change(seriesSelect, { target: { value: "9" } });
    fireEvent.change(testSelect, { target: { value: "11" } });

    await waitFor(
      () =>
        expect(mockGetResults).toHaveBeenLastCalledWith(
          expect.objectContaining({
            examId: "7",
            stageId: "2",
            seasonId: "5",
            seriesId: "9",
            testId: "11",
          }),
        ),
      { timeout: 3000 },
    );
  });

  it("still renders results when the filter option sources fail to load", async () => {
    mockGetExams.mockRejectedValue(new Error("exams down"));
    mockGetStages.mockRejectedValue(new Error("stages down"));
    mockGetExamSeasons.mockRejectedValue(new Error("seasons down"));

    render(<ResultsManager />);

    await waitFor(() => expect(screen.getByText("Asha")).toBeInTheDocument());
    expect(screen.getByLabelText("Filter by exam")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by stage")).toBeInTheDocument();
    expect(screen.getByLabelText("Filter by cycle")).toBeInTheDocument();
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
  });
});
