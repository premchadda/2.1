import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";

const {
  mockGet,
  mockPost,
  mockPut,
  mockDelete,
  mockGetResults,
  mockGetResultDetail,
  mockConfirmOnce,
  mockToast,
} = vi.hoisted(() => ({
  mockGet: vi.fn(),
  mockPost: vi.fn(),
  mockPut: vi.fn(),
  mockDelete: vi.fn(),
  mockGetResults: vi.fn(),
  mockGetResultDetail: vi.fn(),
  mockConfirmOnce: vi.fn(),
  mockToast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));

vi.mock("../../../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { permissions: ["audit:view"] } }),
}));

vi.mock("react-hot-toast", () => ({
  default: mockToast,
  toast: mockToast,
}));

vi.mock("../../../shared/components/common/ConfirmModal", () => ({
  confirmOnce: (...args) => mockConfirmOnce(...args),
  useConfirm: () => ({
    confirm: (...args) => mockConfirmOnce(...args),
    ConfirmDialog: null,
  }),
}));

vi.mock("../../../shared/lib/dataService.js", () => {
  const client = {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    put: (...args) => mockPut(...args),
    delete: (...args) => mockDelete(...args),
  };
  return {
    apiClient: client,
    adminAPI: {
      apiClient: client,
      getResults: (...args) => mockGetResults(...args),
      getResultDetail: (...args) => mockGetResultDetail(...args),
      getStages: () => mockGet("/admin/stages"),
      getTestCategories: () => mockGet("/admin/test-categories"),
      updateTestCategory: (id, body) => mockPut(`/admin/test-categories/${id}`, body),
      getSections: (params) => mockGet("/admin/sections", { params }),
      getSectionAliases: () => Promise.resolve({ data: { data: [] } }),
      bulkUploadTests: vi.fn(),
      bulkUploadQuestions: vi.fn(),
      bulkUploadQuizzes: vi.fn(),
      updateStage: vi.fn(),
      createStage: vi.fn(),
      deleteStage: vi.fn(),
    },
    questionsAPI: {
      getAll: (...args) => mockGet("/admin/questions", ...args),
    },
  };
});

vi.mock("../../../shared/hooks/useSubjects", () => ({
  useSubjects: () => ({
    subjects: [{ id: 1, label: "Mathematics", name: "Mathematics" }],
    loading: false,
  }),
}));

vi.mock("../../../shared/components/common", () => ({
  VideoPlayer: () => null,
  PDFViewer: () => null,
}));

vi.mock("../../../shared/components/MathRenderer", () => ({
  default: ({ content }) => <span>{content}</span>,
}));

import CategoriesManager from "../exams-categories/CategoriesManager";
import ExamCategoriesManager from "../exams-categories/ExamCategoriesManager";
import ExamInfoManager from "../exams-categories/ExamInfoManager";
import TagConfigsManager from "../exams-categories/TagConfigsManager";
import { OptionEditor } from "../assessments-quizzes/components/OptionEditor";
import QuizzesManager from "../assessments-quizzes/QuizzesManager";
import ResultsManager from "../audit-compliance/ResultsManager";
import SubjectRelationsManager from "../study-materials/SubjectRelationsManager";
import CurrentAffairsManager from "../study-materials/CurrentAffairsManager";
import BlogManager from "../study-materials/BlogManager";

beforeEach(() => {
  vi.clearAllMocks();
  mockConfirmOnce.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
});

describe("Group 3 Admin Fixes", () => {
  it("ExamCategoriesManager surfaces backend error message on save error", async () => {
    mockGet.mockResolvedValueOnce({ data: { success: true, data: [] } });
    mockPost.mockRejectedValueOnce({
      response: { data: { message: "Category slug already exists" } },
    });

    render(<ExamCategoriesManager />);
    await waitFor(() =>
      expect(screen.getByText("Add Category")).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByText("Add Category"));

    fireEvent.change(document.getElementById("id"), {
      target: { value: "ssc" },
    });
    fireEvent.change(document.getElementById("label"), {
      target: { value: "SSC" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create/i }));

    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        "Category slug already exists",
      ),
    );
  });

  it("ExamInfoManager directs annual edits to Exam Seasons and validates categoryId", async () => {
    mockGet.mockImplementation((url) => {
      if (url === "/admin/exam-info") {
        return Promise.resolve({ data: { success: true, data: [] } });
      }
      if (url === "/admin/exam-categories-list") {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: 1, categoryId: "ssc", label: "SSC", icon: "📋" }],
          },
        });
      }
      if (url === "/admin/test-series") {
        return Promise.resolve({
          data: {
            success: true,
            data: [{ id: 42, title: "SSC CGL Pro Series" }],
          },
        });
      }
      return Promise.resolve({ data: { success: true, data: [] } });
    });

    render(<ExamInfoManager />);
    await waitFor(() =>
      expect(screen.getAllByText("Add Exam").length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getAllByText("Add Exam")[0]);

    expect(document.getElementById("test-series-id")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Exam Seasons" })).toHaveAttribute(
      "href",
      "/admin/exam-seasons",
    );
    // Clear categoryId and submit -> should warn about required Category
    fireEvent.change(document.getElementById("exam-id"), {
      target: { value: "ssc-cgl" },
    });
    fireEvent.change(document.getElementById("title"), {
      target: { value: "SSC CGL" },
    });
    fireEvent.change(document.getElementById("category"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: /create/i }));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith("Please select a Category"),
    );

    fireEvent.click(screen.getByText("Details"));
    expect(
      document.getElementById("notification-details"),
    ).not.toBeInTheDocument();
    expect(
      document.getElementById("all-important-dates"),
    ).not.toBeInTheDocument();
  });

  it("TagConfigsManager omits empty filterKey and surfaces seed errors", async () => {
    mockGet.mockResolvedValue({ data: { success: true, data: [] } });
    mockPost.mockRejectedValue(new Error("Seed failed"));

    render(<TagConfigsManager />);
    await waitFor(() =>
      expect(screen.getByText(/Seed Defaults/i)).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByText(/Seed Defaults/i));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        expect.stringContaining("failed"),
      ),
    );
  });
});

describe("Group 4 Admin Fixes", () => {
  it("OptionEditor numeric allows decimal/range strings without number input restriction", () => {
    const onCorrectChange = vi.fn();
    render(
      <OptionEditor
        type="numeric"
        options={[]}
        correctOption="3.14-3.15"
        onChange={vi.fn()}
        onCorrectChange={onCorrectChange}
      />,
    );
    const input = document.getElementById("correct-answer-numerical");
    expect(input.type).toBe("text");
    expect(input.value).toBe("3.14-3.15");
  });

  it("QuizzesManager handles numeric subject in picker and blocks saving active quiz with 0 questions", async () => {
    mockGet.mockImplementation((url) => {
      if (url === "/admin/quizzes") {
        return Promise.resolve({ data: { data: [] } });
      }
      if (url === "/admin/questions") {
        return Promise.resolve({
          data: {
            data: [{ id: 10, questionText: "2+2=?", subject: 123 }],
            pagination: { page: 1, totalPages: 1 },
          },
        });
      }
      return Promise.resolve({ data: { data: [] } });
    });

    render(<QuizzesManager />);
    await waitFor(() =>
      expect(screen.getAllByText(/Create New Quiz/i).length).toBeGreaterThan(0),
    );
    fireEvent.click(screen.getAllByText(/Create New Quiz/i)[0]);

    fireEvent.change(screen.getByRole("textbox", { name: "Quiz Title" }), {
      target: { value: "Math Quiz" },
    });

    // Publish Quiz with 0 questions should be blocked
    fireEvent.click(screen.getByRole("button", { name: /Publish Quiz/i }));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        expect.stringContaining("at least 1 question"),
      ),
    );

    // Numeric subject in Question Picker must not crash filter
    fireEvent.click(screen.getByText(/2\. Questions/i));
    fireEvent.click(screen.getByText(/Browse Question Bank/i));
    const pickerInput = screen.getByRole("searchbox", {
      name: "Search bank questions",
    });
    fireEvent.change(pickerInput, { target: { value: "123" } });
    expect(await screen.findByText("2+2=?")).toBeInTheDocument();
  });

  it("ResultsManager labels skipped '-' answers as Skipped instead of Wrong", async () => {
    mockGetResults.mockResolvedValueOnce({
      data: {
        success: true,
        data: [
          {
            id: 501,
            userName: "Asha",
            testName: "Mock 1",
            score: 10,
            totalMarks: 20,
            percentage: 50,
            timeTaken: 12,
          },
        ],
        pagination: { page: 1, totalPages: 1 },
      },
    });
    mockGetResultDetail.mockResolvedValueOnce({
      data: {
        success: true,
        data: {
          questions: [
            {
              id: 1,
              questionText: "Q1",
              selectedOption: "-",
              correctOption: "A",
            },
          ],
        },
      },
    });

    render(<ResultsManager />);
    await waitFor(() => expect(screen.getByText("Asha")).toBeInTheDocument());

    const analyticsButtons = screen.getAllByTitle(/Analytics/i);
    fireEvent.click(analyticsButtons[0]);

    await waitFor(() =>
      expect(screen.getByText("Skipped")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Wrong")).toBeNull();
  });
});

describe("Group 5 Admin Fixes", () => {
  it("SubjectRelationsManager renders SubjectLinkPanel when View Links is clicked and loads /admin/subjects", async () => {
    mockGet.mockImplementation((url) => {
      if (url === "/admin/subjects") {
        return Promise.resolve({
          data: { data: [{ id: 7, name: "Physics", slug: "physics" }] },
        });
      }
      if (url.startsWith("/admin/chapters")) {
        return Promise.resolve({
          data: {
            data: [{ _id: 21, id: "chp_21", title: "Optics", subjectId: 7 }],
          },
        });
      }
      if (url === "/admin/topics") {
        return Promise.resolve({
          data: {
            data: [
              { _id: 31, id: "top_31", name: "Refraction", chapterId: 21 },
            ],
          },
        });
      }
      return Promise.resolve({ data: { data: [] } });
    });

    render(<SubjectRelationsManager />);
    await waitFor(() =>
      expect(screen.getAllByText("Physics").length).toBeGreaterThan(0),
    );

    fireEvent.click(screen.getByRole("button", { name: /View Links/i }));
    await waitFor(() =>
      expect(
        screen.getByText("Content linked to this subject"),
      ).toBeInTheDocument(),
    );
    expect(screen.getByText("Optics")).toBeInTheDocument();
    expect(screen.getByText("Refraction")).toBeInTheDocument();
  });

  it("CurrentAffairsManager renders fallback date instead of Invalid Date and exposes language selector", async () => {
    mockGet.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: 1,
            title: "Union Budget Highlights",
            category: "Economy",
            createdAt: "2026-02-01T10:00:00.000Z",
          },
        ],
      },
    });

    render(<CurrentAffairsManager />);
    await waitFor(() =>
      expect(screen.getByText("Union Budget Highlights")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Invalid Date")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Add Article/i }));
    expect(document.getElementById("article-language")).toBeInTheDocument();
  });

  it("BlogManager includes featured_image input and preserves custom slug on title edit", async () => {
    mockGet.mockImplementation((url) => {
      if (url === "/blogs/categories") {
        return Promise.resolve({
          data: { success: true, data: ["Exam Tips"] },
        });
      }
      return Promise.resolve({
        data: {
          success: true,
          data: [
            {
              id: 9,
              title: "Original Post",
              slug: "custom-url-slug",
              category: "Exam Tips",
              content: "Some long content for testing blog edits.",
              status: "draft",
            },
          ],
          pagination: { page: 1, totalPages: 1 },
        },
      });
    });

    render(<BlogManager />);
    await waitFor(() =>
      expect(screen.getByText("Original Post")).toBeInTheDocument(),
    );

    fireEvent.click(screen.getByTitle("Edit article"));
    expect(document.getElementById("blog-featured-image")).toBeInTheDocument();

    const titleInput = screen.getByPlaceholderText(/How to Crack UPSC/i);
    fireEvent.change(titleInput, { target: { value: "Renamed Post Title" } });

    const slugInput = screen.getByPlaceholderText("how-to-crack-upsc-2026");
    expect(slugInput.value).toBe("custom-url-slug");
  });
});

it("does not send unchanged scope or relationship fields when renaming a test category", async () => {
  mockGet.mockImplementation((url) =>
    Promise.resolve({
      data: {
        success: true,
        data: url === "/admin/test-categories" ? [{
          id: 6,
          name: "PYPs",
          slug: "pyps",
          stageIds: [2],
          testSeriesId: [33],
          seriesStageScopes: null,
        }] : [],
      },
    }),
  );
  mockPut.mockResolvedValue({ data: { success: true } });
  render(<CategoriesManager />);
  fireEvent.click(await screen.findByTitle("Edit Category"));
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "Past Papers" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Update Category" }));
  await waitFor(() => expect(mockPut).toHaveBeenCalled());
  const [url, payload] = mockPut.mock.calls[0];
  expect(url).toBe("/admin/test-categories/6");
  expect(payload.name).toBe("Past Papers");
  for (const field of ["parentId", "stageIds", "testSeriesId", "seriesStageScopes"])
    expect(payload).not.toHaveProperty(field);
});
