import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import QuizzesManager from "../QuizzesManager";
import PracticeQuestionsManager from "../PracticeQuestionsManager";
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  subjects: [{ id: 1, label: "Math", name: "Math" }],
}));
vi.mock("../../../../shared/lib/dataService", () => ({
  adminAPI: { apiClient: { get: mocks.get, post: mocks.post } },
}));
vi.mock("../../../../shared/hooks/useSubjects.js", () => ({
  useSubjects: () => ({ subjects: mocks.subjects, loading: false }),
}));
const quiz = {
  id: 10,
  title: "Fixture quiz",
  subject: "Math",
  subjectId: 1,
  questionIds: [],
  duration: 15,
  totalMarks: 10,
  totalQuestions: 1,
  passingMarks: 4,
  difficulty: "medium",
  status: "active",
  tags: [],
};
const question = {
  id: 12,
  questionText: "Fixture practice question",
  subject: "Math",
  subjectId: 1,
  category: "practice",
  isPractice: true,
  type: "mcq",
  options: ["A", "B"],
  correctOption: 0,
  marks: 2,
  negativeMarks: 0.5,
  difficulty: "medium",
  status: "active",
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockImplementation((url) =>
    Promise.resolve({
      data: {
        data:
          url === "/admin/quizzes"
            ? [quiz]
            : url === "/admin/questions"
              ? [question]
              : [],
        pagination: { totalCount: 1, totalPages: 1, page: 1 },
      },
    }),
  );
});
function activate(trigger) {
  trigger.focus();
  fireEvent.click(trigger);
}
function dismiss(name, trigger) {
  const dialog = screen.getByRole("dialog", { name });
  expect(dialog).toHaveAttribute("aria-modal", "true");
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(dialog).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
}
describe("quiz and practice manager modal entries", () => {
  it("ID 57 actual practice question preview Escape restores the row action", async () => {
    render(<PracticeQuestionsManager />);
    const trigger = await screen.findByTitle("Preview Question");
    activate(trigger);
    dismiss("Practice Question Preview", trigger);
  });
  it("ID 61 actual quiz preview Escape restores the row action", async () => {
    render(<QuizzesManager />);
    const trigger = await screen.findByTitle("Preview Quiz");
    activate(trigger);
    dismiss("Quiz Overview", trigger);
  });
  it("ID 59 actual quiz editor opens and restores its create action", async () => {
    render(<QuizzesManager />);
    const trigger = await screen.findByRole("button", {
      name: /Create New Quiz/i,
    });
    activate(trigger);
    dismiss("Quiz editor", trigger);
  });
  it.each([
    [
      "58",
      PracticeQuestionsManager,
      "AI Generator",
      "AI Practice Question Generator",
      "Topic or Concept Prompt",
      "Generate 3 Questions",
    ],
    [
      "60",
      QuizzesManager,
      "AI Quiz Builder",
      "AI Instant Quiz Generator",
      "Quiz Topic / Focus Area",
      "Build AI Quiz",
    ],
  ])(
    "ID %s AI generation keeps the real modal open during generation",
    async (_, Manager, triggerName, dialogName, inputName, submitName) => {
      let reject;
      mocks.post.mockImplementation(
        () =>
          new Promise((_, r) => {
            reject = r;
          }),
      );
      render(<Manager />);
      const trigger = await screen.findByRole("button", { name: triggerName });
      activate(trigger);
      const dialog = screen.getByRole("dialog", { name: dialogName });
      fireEvent.change(within(dialog).getByLabelText(new RegExp(inputName)), {
        target: { value: "Fixture topic" },
      });
      fireEvent.click(within(dialog).getByRole("button", { name: submitName }));
      expect(mocks.post).toHaveBeenCalledTimes(1);
      expect(dialog).toHaveAttribute("aria-busy", "true");
      fireEvent.keyDown(document.activeElement, { key: "Escape" });
      fireEvent.click(dialog);
      expect(dialog).toBeVisible();
      expect(
        within(dialog).getByRole("button", { name: "Cancel" }),
      ).toBeDisabled();
      await act(async () =>
        reject(new Error("disposable mocked generation failure")),
      );
      await waitFor(() => expect(dialog).toHaveAttribute("aria-busy", "false"));
      dismiss(dialogName, trigger);
    },
  );
});
