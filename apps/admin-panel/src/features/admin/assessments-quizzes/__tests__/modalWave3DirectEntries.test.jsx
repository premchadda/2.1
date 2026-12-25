import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import ActivityLogModal from "../components/ActivityLogModal";
import FullTestImportModal from "../components/FullTestImportModal";
import PassagesModal from "../components/PassagesModal";
import QuestionForm from "../components/QuestionForm";
import QuestionPreviewDrawer from "../components/QuestionPreviewDrawer";
import SeriesWorkspaceModal from "../components/SeriesWorkspaceModal";
import TestPreviewDrawer from "../components/TestPreviewDrawer";
import TestQuestionsModal from "../components/TestQuestionsModal";

const mocks = vi.hoisted(() => ({
  uploadFullTestJson: vi.fn(),
  getPassages: vi.fn(),
  createPassage: vi.fn(),
  getQuestions: vi.fn(),
}));
vi.mock("../../../../shared/lib/dataService", () => ({ adminAPI: mocks }));
vi.mock("../../users-enrollments/UserActivityLog", () => ({
  default: () => <button>Fixture action</button>,
}));
vi.mock("../components/QuestionRelationships", () => ({
  default: () => null,
}));
vi.mock("../components/SubtopicSelect", () => ({
  default: () => null,
}));

const noop = () => {};
const test = {
  id: 12,
  title: "Mock assessment",
  duration: 30,
  totalMarks: 50,
  totalQuestions: 25,
  status: "draft",
};
const question = {
  id: 21,
  questionText: "What is 2 + 2?",
  type: "mcq",
  options: ["4", "5"],
  correctOption: 0,
  subjectId: "1",
  difficulty: "easy",
  marks: 2,
  negativeMarks: 0.5,
  status: "draft",
};

function Entry({ renderDialog }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open modal</button>
      {open && renderDialog(() => setOpen(false))}
    </>
  );
}

function openEntry(renderDialog) {
  render(
    <MemoryRouter>
      <Entry renderDialog={renderDialog} />
    </MemoryRouter>,
  );
  const trigger = screen.getByRole("button", { name: "Open modal" });
  trigger.focus();
  fireEvent.click(trigger);
  return trigger;
}

function assertCloseAndRestore(name, trigger) {
  const dialog = screen.getByRole("dialog", { name });
  expect(dialog).toHaveAttribute("aria-modal", "true");
  expect(dialog.contains(document.activeElement)).toBe(true);
  // Tab at either end cannot leave the active dialog.
  const controls = within(dialog)
    .getAllByRole("button")
    .filter((button) => !button.disabled);
  if (controls.length) {
    controls[0].focus();
    fireEvent.keyDown(controls[0], { key: "Tab", shiftKey: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
  }
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(screen.queryByRole("dialog", { name })).toBeNull();
  expect(trigger).toHaveFocus();
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getPassages.mockResolvedValue({ data: { data: [] } });
  mocks.getQuestions.mockResolvedValue({
    data: { data: [question], pagination: { page: 1, totalPages: 1 } },
  });
});

describe("assessment dialog direct component entries", () => {
  it.each([
    [
      "71",
      "Activity Log",
      (close) => <ActivityLogModal isOpen onClose={close} />,
    ],
    [
      "75",
      "Reading Passages",
      (close) => <PassagesModal isOpen onClose={close} />,
    ],
    [
      "78",
      "Question preview",
      (close) => (
        <QuestionPreviewDrawer
          previewQuestion={question}
          onClose={close}
          onEdit={noop}
        />
      ),
    ],
    [
      "79",
      "Test Series workspace",
      (close) => (
        <SeriesWorkspaceModal
          isOpen
          selectedSeries={{ id: 2, title: "Sample series" }}
          onClose={close}
          setSelectedTest={noop}
          setSelectedTestSubCategoryId={noop}
          getCategoryTestCount={() => 0}
          getCategoryLabel={() => ""}
        />
      ),
    ],
    [
      "81",
      "Test Configuration Preview",
      (close) => (
        <TestPreviewDrawer
          previewTest={test}
          onClose={close}
          onEditTest={noop}
        />
      ),
    ],
  ])(
    "ID %s opens a named keyboard-dismissible dialog and restores the trigger",
    (_, name, renderDialog) => {
      const trigger = openEntry(renderDialog);
      assertCloseAndRestore(name, trigger);
    },
  );

  it("ID 73 full-test upload is not dismissible until the actual upload settles", async () => {
    let finish;
    mocks.uploadFullTestJson.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const trigger = openEntry((close) => (
      <FullTestImportModal isOpen onClose={close} onImported={noop} />
    ));
    const dialog = screen.getByRole("dialog", { name: "Full Test Import" });
    fireEvent.change(dialog.querySelector("input[type=file]"), {
      target: {
        files: [new File(["{}"], "test.json", { type: "application/json" })],
      },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Upload & Validate/i }),
    );
    expect(mocks.uploadFullTestJson).toHaveBeenCalledTimes(1);
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    fireEvent.click(dialog);
    expect(dialog).toBeVisible();
    expect(within(dialog).getByTitle("Close")).toBeDisabled();
    await act(async () =>
      finish({
        data: {
          data: { tests: [], schemaValidation: {}, uploadSessionId: "fixture" },
        },
      }),
    );
    await waitFor(() => expect(dialog).toHaveAttribute("aria-busy", "false"));
    assertCloseAndRestore("Full Test Import", trigger);
  });

  it("ID 76 keeps the question payload and status while saving and blocks dismissal", async () => {
    let finish;
    const onSubmit = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    function Form({ close }) {
      const [formData, setFormData] = useState(question);
      const [saving, setSaving] = useState(false);
      return (
        <QuestionForm
          isOpen
          onClose={close}
          onSubmit={async (...args) => {
            setSaving(true);
            try {
              await onSubmit(...args);
            } finally {
              setSaving(false);
            }
          }}
          formData={formData}
          setFormData={setFormData}
          subjects={[{ id: 1, name: "Math" }]}
          chapters={[]}
          topics={[]}
          passages={[]}
          saving={saving}
        />
      );
    }
    const trigger = openEntry((close) => <Form close={close} />);
    const dialog = screen.getByRole("dialog", { name: "Create Question" });
    const content = dialog.querySelector("#question-text");
    act(() => {
      fireEvent.submit(dialog.querySelector("form"));
      fireEvent.submit(dialog.querySelector("form"));
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(content).toBeDisabled();
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      questionText: question.questionText,
      correctOption: 0,
    });
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    fireEvent.click(dialog);
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Close", exact: true }),
    ).toBeDisabled();
    await act(async () => finish());
    assertCloseAndRestore("Create Question", trigger);
  });

  it("ID 82/77 actual nested bank attachment keeps both dialogs open during the write", async () => {
    let finish;
    const attach = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const trigger = openEntry((close) => (
      <TestQuestionsModal
        isOpen
        selectedTest={test}
        handleBackToTests={close}
        selectedSection="all"
        setSelectedSection={noop}
        setCurrentPage={noop}
        onAttachQuestions={attach}
      />
    ));
    const outer = screen.getByRole("dialog", { name: "Test Questions" });
    const addBank = within(outer).getByRole("button", {
      name: /Add from Bank/i,
    });
    addBank.focus();
    fireEvent.click(addBank);
    const picker = screen.getByRole("dialog", {
      name: /Select questions from Question Bank/i,
    });
    fireEvent.click(
      await within(picker).findByRole("checkbox", {
        name: "Select question 21",
      }),
    );
    fireEvent.click(within(picker).getByRole("button", { name: "Attach (1)" }));
    expect(attach).toHaveBeenCalledWith([21]);
    expect(picker).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(picker).toBeVisible();
    expect(
      within(picker).getByRole("button", { name: "Close question picker" }),
    ).toBeDisabled();
    await act(async () => finish());
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", {
          name: /Select questions from Question Bank/i,
        }),
      ).toBeNull(),
    );
    expect(addBank).toHaveFocus();
    assertCloseAndRestore("Test Questions", trigger);
  });
});
