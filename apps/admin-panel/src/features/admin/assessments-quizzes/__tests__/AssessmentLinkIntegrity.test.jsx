import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import QuestionForm from "../components/QuestionForm.jsx";
import { sectionChangesForSave } from "../components/testSectionChanges.js";

vi.mock("../components/SubtopicSelect.jsx", () => ({
  default: ({ topicId }) => <div data-testid="subtopic-parent">{topicId}</div>,
}));
vi.mock("../components/RichQuestionField", () => ({ default: () => null }));

const formData = {
  questionText: "Remainder when 987654321 is divided by 9?",
  options: ["0", "1"],
  correctOption: 0,
  type: "mcq",
  subject: "Quantitative Aptitude",
  subjectId: 2,
  chapter: "Chapter 1: Number System",
  chapterId: 280,
  topic: "Basic Remainder",
  topicId: 572,
  subtopicId: 826,
};

const props = {
  isOpen: true,
  editingId: 25825,
  formData,
  setFormData: vi.fn(),
  onClose: vi.fn(),
  onSubmit: vi.fn(),
  subjects: [{ id: 2, name: "Quantitative Aptitude" }],
  chapters: [{ id: 280, subject_id: 2, title: "Number System" }],
  topics: [
    { id: 572, chapter_id: 280, name: "Basic Remainder" },
    { id: 573, chapter_id: 281, name: "Unrelated chapter" },
  ],
  passages: [],
  sections: [],
};

describe("Assessment link integrity", () => {
  it("opens a saved question using canonical IDs, not competing legacy labels", () => {
    render(<QuestionForm {...props} />);
    expect(screen.getByLabelText("Chapter")).toHaveValue("280");
    expect(screen.getByLabelText("Topic")).toHaveValue("572");
    expect(screen.getByTestId("subtopic-parent")).toHaveTextContent("572");
    expect(
      screen.queryByRole("option", { name: "Unrelated chapter" }),
    ).toBeNull();
  });

  it("keeps saved links visible while option catalogs are unavailable", () => {
    const { rerender } = render(
      <QuestionForm {...props} chapters={[]} topics={[]} />,
    );
    expect(screen.getByLabelText("Chapter")).toHaveValue("280");
    expect(
      screen.getByRole("option", { name: /saved: basic remainder/i }),
    ).toBeInTheDocument();
    expect(props.setFormData).not.toHaveBeenCalled();
    rerender(<QuestionForm {...props} />);
    expect(screen.getByLabelText("Topic")).toHaveValue("572");
  });

  it("does not replace an existing test's section links on an unrelated edit", () => {
    expect(sectionChangesForSave({ sectionIds: "" }, 7)).toEqual({});
    expect(
      sectionChangesForSave({ sectionsLoaded: false, sectionsEdited: true }, 7),
    ).toEqual({});
    expect(
      sectionChangesForSave({ sectionsLoaded: true, sectionIds: "12, 13" }, 7),
    ).toEqual({});
  });

  it("supports deliberate link edits, an explicit clear, and new tests", () => {
    expect(
      sectionChangesForSave(
        {
          sectionsLoaded: true,
          sectionsEdited: true,
          sectionIds: "12, 13, 12, 14oops",
        },
        7,
      ),
    ).toEqual({ sectionIds: [12, 13] });
    expect(
      sectionChangesForSave(
        {
          sectionsLoaded: true,
          sectionsEdited: true,
          sectionIds: "",
        },
        7,
      ),
    ).toEqual({ sectionIds: [] });
    expect(sectionChangesForSave({ sectionIds: "12" }, null)).toEqual({
      sectionIds: [12],
    });
  });
});
