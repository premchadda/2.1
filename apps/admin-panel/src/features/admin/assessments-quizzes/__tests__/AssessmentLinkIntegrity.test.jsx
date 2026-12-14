import { MemoryRouter } from "react-router-dom";
import SectionsManager from "../SectionsManager";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import QuestionForm from "../components/QuestionForm.jsx";
import { sectionChangesForSave } from "../components/testSectionChanges.js";

vi.mock("../components/SubtopicSelect.jsx", () => ({
  default: ({ topicId }) => <div data-testid="subtopic-parent">{topicId}</div>,
}));
vi.mock("../components/RichQuestionField", () => ({ default: () => null }));

import { questionLinkAndPlacementPatch } from "../components/assessmentEditorState.js";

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

  it("uses the saved section ID when different sections have the same title", () => {
    const setFormData = vi.fn();
    render(
      <QuestionForm
        {...props}
        setFormData={setFormData}
        formData={{
          ...formData,
          testId: 7,
          sectionId: 13,
          section: "Reasoning",
        }}
        sections={[
          { id: 12, test_id: 7, name: "Reasoning" },
          { id: 13, testId: 7, name: "Reasoning" },
          { id: 14, test_id: 8, name: "Reasoning" },
        ]}
      />,
    );
    const select = screen.getByLabelText("Section");
    expect(select).toHaveValue("13");
    expect(select.querySelector('option[value="14"]')).toBeNull();
    fireEvent.change(select, { target: { value: "12" } });
    expect(setFormData).toHaveBeenCalledWith(
      expect.objectContaining({ sectionId: 12, section: "Reasoning" }),
    );
  });

  it("shows missing saved sections and passages rather than falsely implying no link", () => {
    render(
      <QuestionForm
        {...props}
        formData={{ ...formData, sectionId: 25, passageId: 85 }}
      />,
    );
    expect(screen.getByLabelText("Section")).toHaveValue("25");
    fireEvent.click(screen.getByRole("tab", { name: "Metadata" }));
    expect(screen.getByLabelText("Passage")).toHaveValue("85");
  });

  it("omits untouched links and placement overrides, but retains explicit clears", () => {
    const before = {
      ...formData,
      sectionId: 5,
      passageId: 9,
      testId: 10,
      marks: 3,
      negativeMarks: 1,
    };
    const after = { ...before, questionText: "New stem" };
    expect(questionLinkAndPlacementPatch(after, before, after)).toEqual({
      questionText: "New stem",
      options: before.options,
      correctOption: 0,
      type: "mcq",
    });
    expect(
      questionLinkAndPlacementPatch(
        { ...after, sectionId: null, passageId: null, subtopicId: null },
        before,
        { ...after, sectionId: null, passageId: null, subtopicId: null },
      ),
    ).toMatchObject({
      sectionId: null,
      passageId: null,
      subtopicId: null,
      topicId: 572,
    });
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

const { get, put, getSections, getSectionAliases } = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  getSections: vi.fn(),
  getSectionAliases: vi.fn(),
}));
vi.mock("../../../../shared/lib/dataService", () => ({
  apiClient: { get, put },
  adminAPI: { getSections, getSectionAliases },
}));

it("keeps Section editor actions outside the scrolling fields and submits to the saved section", async () => {
  get.mockResolvedValue({ data: { data: {} } });
  getSectionAliases.mockResolvedValue({ data: { success: true, data: [] } });
  getSections.mockResolvedValue({
    data: {
      success: true,
      data: [
        {
          id: 93,
          name: "Computer Knowledge",
          display_order: 1,
          marks_per_question: 3,
          negative_marks: 1,
          question_count: 1,
          is_active: true,
          time_limit: 900,
          expected_questions: 1,
          total_marks: 3,
        },
      ],
    },
  });
  put.mockResolvedValue({ data: { success: true } });

  const { container } = render(
    <MemoryRouter>
      <SectionsManager />
    </MemoryRouter>,
  );
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Edit section Computer Knowledge",
    }),
  );
  const modal = screen.getByRole("dialog", { name: "Edit Section" });
  expect(container).not.toContainElement(modal);
  const ui = within(modal);
  const name = ui.getByLabelText(/Section Name/);
  expect(name).toHaveValue("Computer Knowledge");
  fireEvent.change(name, { target: { value: "Computer Knowledge II" } });
  const save = ui.getByRole("button", { name: "Update Section" });
  const form = modal.querySelector("form");
  expect(form).not.toContainElement(save);
  expect(save).toHaveAttribute("form", form.id);
  fireEvent.click(save);
  await screen.findByRole("button", {
    name: "Edit section Computer Knowledge",
  });
  expect(put).toHaveBeenCalledWith(
    "/admin/sections/93",
    expect.objectContaining({ name: "Computer Knowledge II" }),
  );
});
