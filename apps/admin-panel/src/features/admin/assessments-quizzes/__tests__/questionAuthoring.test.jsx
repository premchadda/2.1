import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import { OptionEditor } from "../components/OptionEditor";
import RichQuestionField from "../components/RichQuestionField";
import { quizTaxonomyOptions } from "../components/quizTaxonomy";
import {
  alignOptionTranslations,
  editOptionOrder,
} from "../components/questionOptionEdits";

const bilingual = {
  options: ["First", "Second", "Third"],
  optionsHi: ["Translation 1", "", "Translation 3"],
  optionIds: ["id-1", "id-2", "id-3"],
  correctOption: 0,
};

it("authors formatted source and keeps active markup out of the preview DOM", async () => {
  function Harness() {
    const [value, setValue] = useState(
      "Hindi source <script>unsafe content</script>",
    );
    return (
      <RichQuestionField
        id="hindi-stem"
        label="Question (Hindi)"
        value={value}
        onChange={setValue}
      />
    );
  }

  const { container } = render(<Harness />);
  const input = screen.getByRole("textbox", { name: "Question (Hindi)" });
  input.setSelectionRange(0, 12);
  fireEvent.click(screen.getByRole("button", { name: "Bold" }));
  expect(input.value).toBe(
    "<strong>Hindi source</strong> <script>unsafe content</script>",
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Preview question (hindi)" }),
  );
  const preview = container.querySelector("#hindi-stem-preview");
  expect(await within(preview).findByText(/Hindi source/)).toBeTruthy();
  expect(preview.querySelector("script")).toBeNull();
});

it("reorders bilingual choices, answer indexes and option IDs together", () => {
  const onOptionOrderChange = vi.fn();
  render(
    <OptionEditor
      {...bilingual}
      type="mcq"
      onChange={vi.fn()}
      onCorrectChange={vi.fn()}
      onOptionOrderChange={onOptionOrderChange}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Move Option A down" }));
  const [order] = onOptionOrderChange.mock.calls[0];
  expect(editOptionOrder(bilingual, order)).toEqual({
    options: ["Second", "First", "Third"],
    optionsHi: ["", "Translation 1", "Translation 3"],
    optionIds: ["id-2", "id-1", "id-3"],
    correctOption: 1,
  });
});

it("clears a deleted correct answer and preserves retained multiple-select answers", () => {
  expect(editOptionOrder(bilingual, [1, 2]).correctOption).toBeNull();
  const multi = editOptionOrder(
    { ...bilingual, correctOption: [0, "2"] },
    [2, 1, -1],
  );
  expect(multi.correctOption).toEqual([0]);
  expect(multi.optionIds).toEqual(["id-3", "id-2", null]);
  expect(multi.optionsHi).toEqual(["Translation 3", "", ""]);
});

it("keeps missing translations aligned and omits all-empty Hindi data", () => {
  expect(alignOptionTranslations(bilingual.options, ["", "Hindi B"])).toEqual([
    "",
    "Hindi B",
    "",
  ]);
  expect(alignOptionTranslations(bilingual.options, ["", " "])).toEqual([]);
});

it("scopes quiz chapter and topic choices to the selected subject and chapter", () => {
  const subjects = [
    { id: 1, name: "Mathematics", slug: "math" },
    { id: 2, name: "Physics" },
  ];
  const chapters = [
    { id: 10, subjectId: 1, name: "Introduction" },
    { id: 20, subject_id: 2, name: "Introduction" },
  ];
  const topics = [
    { chapterId: 10, name: "Numbers" },
    { chapter_id: 20, name: "Motion" },
  ];
  expect(
    quizTaxonomyOptions(subjects, chapters, topics, "math", "Introduction"),
  ).toEqual({
    subject: subjects[0],
    chapter: chapters[0],
    chapters: [chapters[0]],
    topics: [topics[0]],
  });
  expect(
    quizTaxonomyOptions(subjects, chapters, topics, "2", "Saved label").topics,
  ).toEqual([]);
});
