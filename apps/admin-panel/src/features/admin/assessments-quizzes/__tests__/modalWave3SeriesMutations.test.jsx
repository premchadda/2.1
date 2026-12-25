import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import TestSeriesManager from "../TestSeriesManager";
import { GlobalConfirmHost } from "../../../../shared/components/common/ConfirmModal";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  getTestSeries: vi.fn(),
  getExamSeasons: vi.fn(),
  createTestSeries: vi.fn(),
  updateTestSeries: vi.fn(),
  deleteTestSeries: vi.fn(),
  deleteTest: vi.fn(),
}));
vi.mock("../../../../shared/hooks/useExamCategories", () => ({
  useExamCategories: () => ({
    categories: [{ id: 1, categoryId: "cat-1", label: "SSC", slug: "ssc" }],
    examInfo: [],
    exams: [],
    examSubCategories: [],
    getExamsByCategory: () => [
      { value: "exam-1", label: "SSC CGL", id: 10, slug: "ssc-cgl" },
    ],
    loading: false,
    error: null,
  }),
}));
vi.mock("../../../../shared/lib/dataService.js", () => ({
  adminAPI: {
    apiClient: { get: mocks.get, put: mocks.put },
    getTestSeries: mocks.getTestSeries,
    getExamSeasons: mocks.getExamSeasons,
    createTestSeries: mocks.createTestSeries,
    updateTestSeries: mocks.updateTestSeries,
    deleteTestSeries: mocks.deleteTestSeries,
    deleteTest: mocks.deleteTest,
  },
}));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockImplementation((url) =>
    Promise.resolve({
      data: {
        success: true,
        data:
          url === "/admin/tests/orphaned"
            ? [{ id: 88, title: "Orphan test", createdAt: "2026-01-01" }]
            : [],
      },
    }),
  );
  mocks.getTestSeries.mockResolvedValue({
    data: {
      success: true,
      data: [
        {
          id: 22,
          title: "Destination series",
          slug: "destination",
          category: "cat-1",
          examId: "exam-1",
          isActive: true,
        },
      ],
    },
  });
  mocks.getExamSeasons.mockResolvedValue({ data: { data: [] } });
});
const mount = () =>
  render(
    <MemoryRouter>
      <TestSeriesManager />
      <GlobalConfirmHost />
    </MemoryRouter>,
  );
async function openOrphan() {
  mount();
  const trigger = await screen.findByRole("button", {
    name: /Review & Reassign/i,
  });
  trigger.focus();
  fireEvent.click(trigger);
  return {
    trigger,
    dialog: screen.getByRole("dialog", { name: "Orphaned Tests Resolution" }),
  };
}
describe("actual series mutation entries", () => {
  it("ID 65 reassigning an orphan retains modal until the write finishes", async () => {
    let finish;
    mocks.put.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { trigger, dialog } = await openOrphan();
    fireEvent.change(within(dialog).getByRole("combobox"), {
      target: { value: "22" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reassign" }));
    expect(mocks.put).toHaveBeenCalledWith("/admin/tests/88/reassign", {
      seriesId: "22",
    });
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    fireEvent.click(dialog);
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Close modal" }),
    ).toBeDisabled();
    await act(async () => finish({ data: { success: true } }));
    await waitFor(() => expect(dialog).toHaveAttribute("aria-busy", "false"));
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "Orphaned Tests Resolution" }),
    ).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("ID 65 nested delete confirmation Escape cancels without touching the test; confirmed delete remains guarded", async () => {
    let finish;
    mocks.deleteTest.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { trigger, dialog } = await openOrphan();
    const deleteButton = within(dialog).getByRole("button", { name: "Delete" });
    deleteButton.focus();
    fireEvent.click(deleteButton);
    const confirm = await screen.findByRole("dialog", {
      name: "Delete Orphaned Test",
    });
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(confirm).not.toBeInTheDocument();
    expect(mocks.deleteTest).not.toHaveBeenCalled();
    expect(deleteButton).toHaveFocus();
    fireEvent.click(deleteButton);
    const second = await screen.findByRole("dialog", {
      name: "Delete Orphaned Test",
    });
    fireEvent.click(within(second).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(mocks.deleteTest).toHaveBeenCalledWith(88));
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Close modal" }),
    ).toBeDisabled();
    await act(async () => finish({ data: { success: true } }));
    await waitFor(() => expect(dialog).toHaveAttribute("aria-busy", "false"));
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(trigger).toHaveFocus();
  });

  it("ID 64 actual series editor protects pending submission and restores opener after success", async () => {
    let finish;
    mocks.createTestSeries.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mount();
    const trigger = (
      await screen.findAllByRole("button", { name: /Add Test Series/i })
    )[0];
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Create Test Series" });
    fireEvent.change(within(dialog).getByLabelText(/Category/), {
      target: { value: "cat-1" },
    });
    fireEvent.change(within(dialog).getByLabelText("Exam"), {
      target: { value: "exam-1" },
    });
    fireEvent.change(within(dialog).getByLabelText("Title *"), {
      target: { value: "New Series" },
    });
    fireEvent.change(within(dialog).getByLabelText("Slug *"), {
      target: { value: "new-series" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create", exact: true }),
    );
    expect(mocks.createTestSeries).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    fireEvent.click(dialog);
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Close modal" }),
    ).toBeDisabled();
    await act(async () => finish({ data: { success: true } }));
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Create Test Series" }),
      ).toBeNull(),
    );
    expect(trigger).toHaveFocus();
  });
});
