import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import ExamInfoNew from "../pages/exams/ExamInfoNew";
import { api } from "../shared/lib/dataService";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("../shared/lib/dataService", () => ({
  getExamCategories: async () => [{ id: 1, label: "SSC" }],
  getExams: async () => [
    { id: 10, examId: "ssc-cgl", categoryId: 1, title: "SSC CGL" },
  ],
  getTestSeries: async () => [],
  getExamUpdates: async () => ({ data: { data: [] } }),
  getExamYearlyData: async () => ({ data: { data: {} } }),
  api: { get: vi.fn(), post: vi.fn() },
}));

const openExam = () =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={["/exam/ssc-cgl"]}>
        <Routes>
          <Route path="/exam/:examId" element={<ExamInfoNew />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );

describe("Exam details PYQ section", () => {
  beforeEach(() =>
    api.get.mockReset().mockResolvedValue({ data: { data: [] } }),
  );

  it("requests only this exam's papers, without blocking other tabs", async () => {
    api.get.mockImplementation(async (url) => ({
      data: {
        data: url?.startsWith("/api/previous-year-papers")
          ? [
              {
                id: 88,
                seriesId: 9,
                title: "SSC CGL 2025 paper",
                totalQuestions: 100,
                duration: 60,
              },
            ]
          : [],
      },
    }));
    openExam();
    const tab = await screen.findByRole("button", {
      name: "Previous Year Papers",
    });
    expect(
      api.get.mock.calls.some(([url]) =>
        url?.startsWith("/api/previous-year-papers"),
      ),
    ).toBe(false);
    await userEvent.click(tab);
    expect(
      await screen.findByRole("link", { name: /SSC CGL 2025 paper/ }),
    ).toHaveAttribute("href", "/test/9/88/instructions");
    expect(api.get).toHaveBeenCalledWith(
      "/api/previous-year-papers?exam=ssc-cgl&limit=50",
      { signal: expect.any(AbortSignal) },
    );
  });

  it("shows an error with retry rather than pretending a failed lookup is empty", async () => {
    let requests = 0;
    api.get.mockImplementation(async (url) => {
      if (url?.startsWith("/api/previous-year-papers") && requests++ === 0)
        throw new Error("Network offline");
      return { data: { data: [] } };
    });
    openExam();
    await userEvent.click(
      await screen.findByRole("button", { name: "Previous Year Papers" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Previous year papers could not be loaded",
    );
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText(/have not been published for this exam/i),
    ).toBeInTheDocument();
  });
});
