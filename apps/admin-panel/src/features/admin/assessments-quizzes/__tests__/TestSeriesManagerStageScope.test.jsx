import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  apiClientGet: vi.fn(),
  getExamSeasons: vi.fn(),
  getTestSeries: vi.fn(),
  createTestSeries: vi.fn(),
  updateTestSeries: vi.fn(),
  deleteTestSeries: vi.fn(),
}));

vi.mock("../../../../shared/hooks/useExamCategories", () => ({
  useExamCategories: () => ({
    categories: [
      { id: 1, categoryId: "cat-1", label: "SSC", slug: "ssc" },
      { id: 2, categoryId: "cat-2", label: "Banking", slug: "banking" },
    ],
    examInfo: [],
    exams: [],
    examSubCategories: [],
    getExamsByCategory: (category) =>
      String(category) === "cat-1"
        ? [
            { value: "exam-1", label: "SSC CGL", id: 10, slug: "ssc-cgl" },
            { value: "exam-2", label: "SSC CHSL", id: 20, slug: "ssc-chsl" },
          ]
        : [],
    loading: false,
    error: null,
  }),
}));

vi.mock("../../../../shared/lib/dataService.js", () => ({
  adminAPI: {
    apiClient: { get: mocks.apiClientGet, put: vi.fn() },
    getExamSeasons: mocks.getExamSeasons,
    getTestSeries: mocks.getTestSeries,
    createTestSeries: mocks.createTestSeries,
    updateTestSeries: mocks.updateTestSeries,
    deleteTestSeries: mocks.deleteTestSeries,
    deleteTest: vi.fn(),
  },
}));

import TestSeriesManager from "../TestSeriesManager";

const openCreateForm = async (user) => {
  render(
    <MemoryRouter>
      <TestSeriesManager />
    </MemoryRouter>,
  );
  await waitFor(() => expect(mocks.getTestSeries).toHaveBeenCalled());

  const addButtons = await screen.findAllByRole("button", {
    name: /Add Test Series/i,
  });
  await user.click(addButtons[0]);
  await screen.findByRole("heading", { name: "Create Test Series" });
  await user.selectOptions(screen.getByLabelText(/Category/), "cat-1");
};

describe("TestSeriesManager stage selection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.apiClientGet.mockImplementation((url) => {
      if (url === "/admin/stages") {
        return Promise.resolve({
          data: {
            success: true,
            data: [
              { id: 11, name: "Tier 1", examIds: ["exam-1"] },
              { id: 21, name: "Mains", examIds: ["exam-2"] },
            ],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });
    mocks.getExamSeasons.mockResolvedValue({ data: { data: [] } });
    mocks.getTestSeries.mockResolvedValue({
      data: { success: true, data: [] },
    });
    mocks.createTestSeries.mockResolvedValue({
      data: { success: true, data: {} },
    });
  });

  it("clears checked stages when the exam changes", async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    await user.selectOptions(screen.getByLabelText("Exam"), "exam-1");
    await user.click(await screen.findByRole("checkbox", { name: /Tier 1/ }));
    expect(screen.getByRole("checkbox", { name: /Tier 1/ })).toBeChecked();

    await user.selectOptions(screen.getByLabelText("Exam"), "exam-2");
    expect(
      screen.queryByRole("checkbox", { name: /Tier 1/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Mains/ })).toBeInTheDocument();

    // Going back must not resurrect the old selection.
    await user.selectOptions(screen.getByLabelText("Exam"), "exam-1");
    expect(screen.getByRole("checkbox", { name: /Tier 1/ })).not.toBeChecked();
  });

  it("clears checked stages when the category changes", async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    await user.selectOptions(screen.getByLabelText("Exam"), "exam-1");
    await user.click(await screen.findByRole("checkbox", { name: /Tier 1/ }));

    await user.selectOptions(screen.getByLabelText(/Category/), "cat-2");
    expect(screen.getByLabelText("Exam")).toHaveValue("");
    expect(
      screen.queryByRole("checkbox", { name: /Tier 1/ }),
    ).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Category/), "cat-1");
    await user.selectOptions(screen.getByLabelText("Exam"), "exam-1");
    expect(screen.getByRole("checkbox", { name: /Tier 1/ })).not.toBeChecked();
  });

  it("does not submit stages from a previously selected exam", async () => {
    const user = userEvent.setup();
    await openCreateForm(user);

    await user.selectOptions(screen.getByLabelText("Exam"), "exam-1");
    await user.click(await screen.findByRole("checkbox", { name: /Tier 1/ }));

    await user.selectOptions(screen.getByLabelText("Exam"), "exam-2");
    await user.click(screen.getByRole("checkbox", { name: /Mains/ }));

    await user.type(screen.getByLabelText("Title *"), "SSC Series");
    await user.type(screen.getByLabelText("Slug *"), "ssc-series");
    await user.click(screen.getByRole("button", { name: /^Create$/ }));

    await waitFor(() => expect(mocks.createTestSeries).toHaveBeenCalled());
    const payload = mocks.createTestSeries.mock.calls[0][0];
    expect(payload.stages).toEqual(["21"]);
  });
});
