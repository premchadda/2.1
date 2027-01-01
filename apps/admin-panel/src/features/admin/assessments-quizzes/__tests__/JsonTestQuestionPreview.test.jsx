import { describe, it, beforeEach, expect, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import QuestionsManager from "../QuestionsManager.jsx";
import JsonTestQuestionPreview, {
  useJsonTestQuestionPreview,
} from "../components/JsonTestQuestionPreview.jsx";
import QuestionPreviewDrawer from "../components/QuestionPreviewDrawer.jsx";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  relationship: vi.fn(),
  getAll: vi.fn(),
  getTests: vi.fn(),
  getTestSeries: vi.fn(),
  getTestCategories: vi.fn(),
}));
vi.mock("../../../../shared/lib/dataService", () => ({
  adminAPI: {
    apiClient: { get: mocks.get },
    getTests: mocks.getTests,
    getTestSeries: mocks.getTestSeries,
    getTestCategories: mocks.getTestCategories,
  },
  questionsAPI: { getAll: mocks.getAll },
}));
vi.mock("../../../../shared/hooks/useExamCategories", () => ({
  useExamCategories: () => ({
    categories: [{ id: 1, categoryId: "ssc", label: "SSC", slug: "ssc" }],
    exams: [{ id: 10, value: "10", label: "SSC CGL", slug: "ssc-cgl" }],
    examInfo: [],
    getExamsByCategory: () => [
      { id: 10, value: "10", label: "SSC CGL", slug: "ssc-cgl" },
    ],
    loading: false,
  }),
}));
vi.mock("../components/QuestionRelationships", () => ({
  default: ({ questionId }) => {
    mocks.relationship(questionId);
    return <div>Relationships</div>;
  },
}));
vi.mock("../../../../shared/components/MathRenderer", () => ({
  default: ({ content }) => <span>{content}</span>,
}));

const test = { id: 981, content_source: "json-file" };
const row = {
  previewKey: "file:1",
  readOnly: true,
  contentSource: "json-file",
  section: "Maths",
  questionNumber: 1,
  questionText: "Original maths stem",
  questionTextHi: "गणित",
  options: ["One", "Two"],
  optionsHi: ["एक", "दो"],
  optionIds: ["one", "two"],
  correctOptionIds: ["two"],
  correctOption: "two",
  explanation: "Verified explanation",
};
const payload = (data = [row], page = 1) => ({
  data: {
    success: true,
    data,
    totalQuestions: 21,
    declaredQuestions: 21,
    sections: [{ name: "Maths", count: 21 }],
    pagination: { page, limit: 20, totalCount: 21, totalPages: 2 },
  },
});
function Harness({ record = test, onQuestionPreview }) {
  const preview = useJsonTestQuestionPreview(record);
  return (
    <JsonTestQuestionPreview
      preview={preview}
      onQuestionPreview={onQuestionPreview}
    />
  );
}
describe("JSON-backed question preview", () => {
  beforeEach(() => {
    mocks.get.mockReset();
    mocks.relationship.mockReset();
  });
  it("fetches only the protected file preview and navigates actual pages", async () => {
    const onQuestionPreview = vi.fn();
    mocks.get.mockResolvedValueOnce(payload()).mockResolvedValueOnce(
      payload(
        [
          {
            ...row,
            previewKey: "file:21",
            questionNumber: 21,
            questionText: "Last question",
          },
        ],
        2,
      ),
    );
    render(<Harness onQuestionPreview={onQuestionPreview} />);
    expect(await screen.findByText("Original maths stem")).toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledWith(
      "/admin/questions/file-preview/981",
      expect.objectContaining({ params: { page: 1, limit: 20 } }),
    );
    fireEvent.click(screen.getByText("Original maths stem"));
    expect(onQuestionPreview).toHaveBeenCalledWith(row);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Last question")).toBeInTheDocument();
    expect(mocks.get).toHaveBeenLastCalledWith(
      "/admin/questions/file-preview/981",
      expect.objectContaining({ params: { page: 2, limit: 20 } }),
    );
    expect(
      screen.queryByRole("button", { name: /edit|delete|attach/i }),
    ).not.toBeInTheDocument();
  });
  it("shows storage failure and retries rather than reporting zero questions", async () => {
    mocks.get
      .mockRejectedValueOnce({
        response: { data: { message: "Storage unavailable" } },
      })
      .mockResolvedValueOnce(payload());
    render(<Harness />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Storage unavailable",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Original maths stem")).toBeInTheDocument();
  });
  it("discards a late response from another test and leaves DB-backed tests untouched", async () => {
    let resolve;
    mocks.get
      .mockReturnValueOnce(
        new Promise((r) => {
          resolve = r;
        }),
      )
      .mockResolvedValueOnce(payload([{ ...row, questionText: "New test" }]));
    const { rerender } = render(<Harness />);
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));
    rerender(<Harness record={{ id: 982, contentSource: "json-file" }} />);
    expect(await screen.findByText("New test")).toBeInTheDocument();
    resolve(payload());
    await waitFor(() =>
      expect(screen.queryByText("Original maths stem")).not.toBeInTheDocument(),
    );
    rerender(<Harness record={{ id: 983, contentSource: "database" }} />);
    expect(
      screen.queryByLabelText("Saved JSON question preview"),
    ).not.toBeInTheDocument();
    expect(mocks.get).toHaveBeenCalledTimes(2);
  });
  it("loads the file preview in the real Question Bank deep link instead of querying database questions", async () => {
    const series = {
      id: 5,
      title: "CGL mains",
      category: "ssc",
      examId: 10,
      stages: [2],
      isActive: true,
    };
    const file = {
      id: 981,
      title: "Saved CGL mains file",
      testSeriesId: 5,
      stageId: 2,
      type: "mock-tests",
      status: "published",
      contentSource: "json-file",
      totalQuestions: 21,
    };
    mocks.getTests.mockResolvedValue({ data: { data: [file] } });
    mocks.getTestSeries.mockResolvedValue({ data: { data: [series] } });
    mocks.getTestCategories.mockResolvedValue({ data: { data: [] } });
    mocks.getAll.mockResolvedValue({ data: { success: true, data: [] } });
    mocks.get.mockImplementation(async (url) =>
      url === "/admin/questions/file-preview/981"
        ? payload()
        : {
            data: {
              success: true,
              data:
                url === "/admin/stages"
                  ? [{ id: 2, name: "Tier 2 (Mains)", examId: 10 }]
                  : [],
            },
          },
    );
    render(
      <MemoryRouter
        initialEntries={[
          "/admin/questions?seriesId=5&testId=981&examCategoryId=ssc&examId=10&stageId=2",
        ]}
      >
        <QuestionsManager />
      </MemoryRouter>,
    );
    const modal = await screen.findByRole("dialog", { name: "Test Questions" });
    expect(
      await within(modal).findByText("Original maths stem"),
    ).toBeInTheDocument();
    expect(
      within(modal).queryByRole("button", { name: "Add Question" }),
    ).not.toBeInTheDocument();
    fireEvent.click(within(modal).getByText("Original maths stem"));
    const drawer = await screen.findByRole("dialog", {
      name: "Question preview",
    });
    expect(
      within(drawer).getByText("Verified explanation"),
    ).toBeInTheDocument();
    expect(within(drawer).queryByText("Edit Question")).not.toBeInTheDocument();
    expect(
      mocks.getAll.mock.calls.some(([params]) => params?.testId === 981),
    ).toBe(false);
  });
  it("never marks Option A correct when the file has no answer", () => {
    render(
      <QuestionPreviewDrawer
        previewQuestion={{
          ...row,
          correctOption: null,
          correctOptionIds: null,
        }}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />,
    );
    expect(screen.queryByText("Correct")).not.toBeInTheDocument();
  });
  it("shows actual question details but no DB relationship fetch or edit for a file row", () => {
    const edit = vi.fn();
    render(
      <QuestionPreviewDrawer
        previewQuestion={{ ...row, id: 123 }}
        onClose={vi.fn()}
        onEdit={edit}
      />,
    );
    expect(screen.getByText("Verified explanation")).toBeInTheDocument();
    expect(screen.getByText("Correct")).toBeInTheDocument();
    expect(screen.queryByText("Edit Question")).not.toBeInTheDocument();
    expect(mocks.relationship).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
  });
});
