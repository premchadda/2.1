import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import TestsManager from "../TestsManager";

const mocks = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }));
const catalog = vi.hoisted(() => ({
  categories: [],
  exams: [],
  examInfo: [],
  loading: false,
  getExamsByCategory: () => [],
}));

vi.mock("../../../../shared/hooks/useExamCategories", () => ({
  useExamCategories: () => catalog,
}));
vi.mock("../../../../shared/lib/dataService", () => ({
  adminAPI: {
    apiClient: { get: mocks.get },
    updateTest: mocks.update,
    getSectionsForTest: vi.fn(async () => ({
      data: { success: true, data: [], ownedSections: [] },
    })),
  },
}));

const testRow = {
  id: 90,
  title: "Stored Test",
  slug: "stored-test",
  type: "Free",
  status: "in_review",
  duration: 60,
  version: 7,
  testSeriesId: 500,
  stageId: null,
  stageIds: [42],
  testCategoryId: 700,
};

describe("Assessment editor persistence", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.update.mockReset();
    mocks.get.mockImplementation(async (path) => ({
      data: {
        success: true,
        data:
          path === "/admin/tests"
            ? [testRow]
            : path === "/admin/test-series"
              ? [
                  {
                    id: 501,
                    title: "Target Series",
                    examId: 1,
                    category: "target-category",
                    stages: [43],
                  },
                ]
              : path === "/admin/stages"
                ? [{ id: 43, name: "Tier II" }]
                : [],
      },
    }));
  });

  async function openEditor() {
    render(
      <MemoryRouter initialEntries={["/admin/tests?testId=90&edit=true"]}>
        <TestsManager />
      </MemoryRouter>,
    );
    await screen.findByRole("heading", { name: "Edit Test" });
    return within(await screen.findByRole("dialog"));
  }

  it("keeps saved links visible and sends no relational, URL or lifecycle changes on a title edit", async () => {
    mocks.update.mockResolvedValue({
      data: { data: { ...testRow, title: "Retitled test", version: 8 } },
    });
    const editor = await openEditor();
    expect(editor.getByLabelText(/Test Series/)).toHaveValue("500");
    expect(
      editor.getByRole("option", { name: /Saved series #500/ }),
    ).toBeInTheDocument();
    expect(editor.getAllByText(/Saved category #700/).length).toBeGreaterThan(
      0,
    );
    fireEvent.change(
      editor.getByPlaceholderText("e.g. SSC CGL Tier-I Full Mock Test 1"),
      { target: { value: "Retitled test" } },
    );
    fireEvent.click(editor.getByRole("button", { name: "Update Test" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    const [id, patch] = mocks.update.mock.calls[0];
    expect(id).toBe(90);
    expect(patch).toMatchObject({ title: "Retitled test", expectedVersion: 7 });
    for (const key of [
      "testSeriesId",
      "examId",
      "category",
      "testCategoryId",
      "subCategory",
      "stageId",
      "stageIds",
      "sectionIds",
      "slug",
      "type",
      "status",
    ]) {
      expect(patch).not.toHaveProperty(key);
    }
  });

  it("recovers a legacy live draft and offers Full, Sectional and Mini mock formats", async () => {
    const liveDraft = {
      ...testRow,
      type: "live-tests",
      status: "draft",
      isLive: false,
      scheduledAt: "2099-01-02T05:57:00.000Z",
      testCategoryId: 21,
    };
    const original = mocks.get.getMockImplementation();
    mocks.get.mockImplementation((path, config) => {
      if (path === "/admin/tests")
        return Promise.resolve({ data: { data: [liveDraft] } });
      if (path === "/admin/test-categories")
        return Promise.resolve({
          data: {
            data: [
              {
                id: 12,
                name: "Mock Tests",
                slug: "mock-tests",
                isActive: true,
              },
              {
                id: 20,
                name: "Live Tests",
                slug: "live-tests",
                isActive: true,
              },
              { id: 21, parentId: 12, name: "Full Mock Tests", isActive: true },
              { id: 22, parentId: 12, name: "Sectional Tests", isActive: true },
              { id: 23, parentId: 12, name: "Mini Tests", isActive: true },
            ],
          },
        });
      return original(path, config);
    });
    mocks.update.mockResolvedValue({
      data: { data: { ...liveDraft, isLive: true, version: 8 } },
    });
    const editor = await openEditor();
    expect(editor.getByRole("checkbox", { name: /Live Test/i })).toBeChecked();
    expect(
      editor.getByRole("option", { name: /Full Mock Tests/ }),
    ).toBeInTheDocument();
    expect(
      editor.getByRole("option", { name: /Sectional Tests/ }),
    ).toBeInTheDocument();
    expect(
      editor.getByRole("option", { name: /Mini Tests/ }),
    ).toBeInTheDocument();
    fireEvent.click(editor.getByRole("button", { name: "Update Test" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toMatchObject({ isLive: true });
    expect(mocks.update.mock.calls[0][1]).not.toHaveProperty("testCategoryId");
  });

  it("sends only deliberate relinking and clearing of placement fields", async () => {
    mocks.update.mockResolvedValue({
      data: {
        data: {
          ...testRow,
          testSeriesId: 501,
          stageId: 43,
          testCategoryId: null,
        },
      },
    });
    const editor = await openEditor();
    fireEvent.change(editor.getByLabelText(/Test Series/), {
      target: { value: "501" },
    });
    fireEvent.change(editor.getByLabelText("Stage"), {
      target: { value: "43" },
    });
    fireEvent.click(
      editor.getByRole("button", { name: "Clear saved category" }),
    );
    fireEvent.click(editor.getByRole("button", { name: "Update Test" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(mocks.update.mock.calls[0][1]).toMatchObject({
      testSeriesId: "501",
      stageId: "43",
      stageIds: [43],
      testCategoryId: null,
      examId: "1",
      category: "target-category",
    });
  });

  it("keeps the draft open and shows server validation issues in the editor", async () => {
    mocks.update.mockRejectedValue({
      response: {
        data: {
          errors: [
            {
              field: "category",
              message: "Select a category linked to this series.",
            },
          ],
        },
      },
    });
    const editor = await openEditor();
    const title = editor.getByPlaceholderText(
      "e.g. SSC CGL Tier-I Full Mock Test 1",
    );
    fireEvent.change(title, { target: { value: "Still in the editor" } });
    fireEvent.click(editor.getByRole("button", { name: "Update Test" }));
    expect(
      await editor.findByRole("alert", { name: "Test save issues" }),
    ).toHaveTextContent("category: Select a category linked to this series.");
    expect(title).toHaveValue("Still in the editor");
  });
  it("keeps the editor open with nested validation details from the API", async () => {
    mocks.update.mockRejectedValue({
      response: {
        status: 400,
        data: {
          error: {
            code: "VALIDATION_ERROR",
            message: "Validation failed",
            errors: [
              { field: "examId", message: "examId must be a positive integer" },
            ],
          },
        },
      },
    });
    const editor = await openEditor();
    const title = editor.getByPlaceholderText(
      "e.g. SSC CGL Tier-I Full Mock Test 1",
    );
    fireEvent.change(title, { target: { value: "Draft retained" } });
    fireEvent.click(editor.getByRole("button", { name: "Update Test" }));
    expect(
      await editor.findByRole("alert", { name: "Test save issues" }),
    ).toHaveTextContent("examId: examId must be a positive integer");
    expect(title).toHaveValue("Draft retained");
  });

  it("prevents editing the submitted snapshot while an update is pending", async () => {
    let finish;
    mocks.update.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const editor = await openEditor();
    const title = editor.getByPlaceholderText(
      "e.g. SSC CGL Tier-I Full Mock Test 1",
    );
    fireEvent.change(title, { target: { value: "Pending title" } });
    fireEvent.click(editor.getByRole("button", { name: "Update Test" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
    expect(title).toBeDisabled();
    finish({
      data: { data: { ...testRow, title: "Pending title", version: 8 } },
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("heading", { name: "Edit Test" }),
      ).not.toBeInTheDocument(),
    );
  });
});
