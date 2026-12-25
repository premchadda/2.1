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
import TestsManager from "../TestsManager";
const mocks = vi.hoisted(() => {
  const categories = [
    { id: 1, categoryId: "cat-1", label: "SSC", slug: "ssc" },
  ];
  const exams = [
    { value: "exam-1", label: "SSC CGL", id: 10, slug: "ssc-cgl" },
  ];
  return {
    get: vi.fn(),
    getSectionsForTest: vi.fn(),
    bulkUploadTests: vi.fn(),
    shufflePreviewTest: vi.fn(),
    categories,
    exams,
    getExamsByCategory: () => exams,
  };
});
vi.mock("../../../../shared/lib/dataService", () => ({
  adminAPI: {
    apiClient: { get: mocks.get },
    getSectionsForTest: mocks.getSectionsForTest,
    bulkUploadTests: mocks.bulkUploadTests,
    shufflePreviewTest: mocks.shufflePreviewTest,
  },
}));
vi.mock("../../../../shared/hooks/useExamCategories", () => ({
  useExamCategories: () => ({
    categories: mocks.categories,
    exams: mocks.exams,
    examInfo: [],
    getExamsByCategory: mocks.getExamsByCategory,
    loading: false,
  }),
}));
const series = {
  id: 5,
  title: "Fixture test series",
  category: "cat-1",
  examCategoryId: "cat-1",
  examId: "exam-1",
  isActive: true,
};
const test = {
  id: 12,
  title: "Fixture test",
  testSeriesId: 5,
  test_series_id: 5,
  seriesId: 5,
  examCategoryId: "cat-1",
  examId: "exam-1",
  type: "mock",
  status: "draft",
  duration: 30,
  totalMarks: 20,
  totalQuestions: 10,
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockImplementation((url) =>
    Promise.resolve({
      data: {
        data:
          url === "/admin/tests"
            ? [test]
            : url === "/admin/test-series"
              ? [series]
              : [],
      },
    }),
  );
  mocks.getSectionsForTest.mockResolvedValue({ data: { data: [] } });
  mocks.shufflePreviewTest.mockResolvedValue({
    data: { seed: 42, questions: [] },
  });
});
async function openWorkspace() {
  render(
    <MemoryRouter>
      <TestsManager />
    </MemoryRouter>,
  );
  const trigger = await screen.findByRole("button", {
    name: /Fixture test series/i,
  });
  trigger.focus();
  fireEvent.click(trigger);
  const workspace = screen.getByRole("dialog", {
    name: "Test Series workspace",
  });
  return { trigger, workspace };
}
describe("test workspace public modal entries", () => {
  it("ID 67 actual series card opens named workspace, Escape restores series card", async () => {
    const { trigger, workspace } = await openWorkspace();
    expect(workspace).toHaveAttribute("aria-modal", "true");
    expect(workspace.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(workspace).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
  it("ID 66 actual bulk creation validation keeps nested modal open and restores bulk trigger", async () => {
    let finish;
    mocks.bulkUploadTests.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const { trigger, workspace } = await openWorkspace();
    const bulk = within(workspace).getByRole("button", { name: "Bulk Create" });
    bulk.focus();
    fireEvent.click(bulk);
    const dialog = screen.getByRole("dialog", { name: "Bulk Create Tests" });
    fireEvent.change(dialog.querySelector("input[type=file]"), {
      target: {
        files: [new File(["title"], "tests.csv", { type: "text/csv" })],
      },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Validate" }));
    expect(mocks.bulkUploadTests).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    fireEvent.click(dialog);
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Close dialog" }),
    ).toBeDisabled();
    await act(async () =>
      finish({ data: { validation: [], totalRows: 1, validRows: 1 } }),
    );
    await waitFor(() => expect(dialog).toHaveAttribute("aria-busy", "false"));
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(bulk).toHaveFocus();
    fireEvent.keyDown(bulk, { key: "Escape" });
    expect(trigger).toHaveFocus();
  });
  it("ID 70 actual shuffle preview opens named dialog and restores workspace row action", async () => {
    const { workspace } = await openWorkspace();
    const shuffle = await within(workspace).findByTitle("Shuffle Seed Preview");
    shuffle.focus();
    fireEvent.click(shuffle);
    const dialog = screen.getByRole("dialog", {
      name: "Deterministic Shuffle Preview",
    });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(mocks.shufflePreviewTest).toHaveBeenCalledWith(12, { seed: "42" });
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(shuffle).toHaveFocus();
  });
});
