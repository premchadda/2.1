import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import FullTestImportModal from "../components/FullTestImportModal";

const mocks = vi.hoisted(() => ({
  uploadFullTestJson: vi.fn(),
  previewSingleTest: vi.fn(),
  previewFullTest: vi.fn(),
  importSelectedTests: vi.fn(),
  finishFullTestUpload: vi.fn(),
  runFullTestPreflight: vi.fn(),
  onImported: vi.fn(),
}));
vi.mock("../../../../shared/lib/dataService", () => ({ adminAPI: mocks }));
vi.mock("../components/fullTestPreflight", () => ({
  runFullTestPreflight: mocks.runFullTestPreflight,
  formatImportDiagnostic: (value) => String(value),
}));
vi.mock("../../../../shared/components/MathRenderer", () => ({
  default: ({ text }) => <span>{text}</span>,
}));

const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const tests = (count) =>
  Array.from({ length: count }, (_, index) => ({
    index,
    title: `Fixture paper ${index + 1}`,
    questionsCount: 1,
    examCategoryId: "ssc",
    examId: "cgl",
    testSeriesId: "fixture",
    stageId: "one",
  }));
const uploadResponse = (count) => ({
  data: {
    success: true,
    data: {
      tests: tests(count),
      schemaValidation: {},
      uploadSessionId: "fixture-upload",
    },
  },
});
const previewResponse = (index) => ({
  data: {
    success: true,
    data: { title: `Fixture paper ${index + 1}`, sections: [] },
  },
});
beforeEach(() => {
  vi.resetAllMocks();
  mocks.finishFullTestUpload.mockResolvedValue({ data: { success: true } });
});

async function open(count = 2) {
  mocks.uploadFullTestJson.mockResolvedValue(uploadResponse(count));
  render(
    <FullTestImportModal
      isOpen
      onClose={vi.fn()}
      onImported={mocks.onImported}
    />,
  );
  const dialog = screen.getByRole("dialog", { name: "Full Test Import" });
  fireEvent.change(dialog.querySelector("input[type=file]"), {
    target: {
      files: [new File(["[]"], "fixture.json", { type: "application/json" })],
    },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Upload & Validate" }),
  );
  await screen.findByRole("heading", { name: "Select Tests to Import" });
  return dialog;
}

it("does not display a stale paper when earlier preview resolves after a new preview", async () => {
  const first = deferred();
  const second = deferred();
  mocks.previewSingleTest.mockImplementation((index) =>
    index === 0 ? first.promise : second.promise,
  );
  const dialog = await open();
  // Baseline hierarchy did not auto-expand due to mismatched keys.
  for (let i = 0; i < 4; i++) {
    const collapsed = dialog.querySelector(
      '[role="button"][aria-expanded="false"]',
    );
    if (collapsed) fireEvent.click(collapsed);
  }
  fireEvent.click(
    within(dialog).getAllByRole("button", { name: "Preview" })[0],
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Back to List" }));
  fireEvent.click(
    within(dialog).getAllByRole("button", { name: "Preview" })[1],
  );
  await act(async () => second.resolve(previewResponse(1)));
  expect(
    await screen.findByRole("heading", { name: "Preview: Fixture paper 2" }),
  ).toBeInTheDocument();
  await act(async () => first.resolve(previewResponse(0)));
  expect(
    screen.getByRole("heading", { name: "Preview: Fixture paper 2" }),
  ).toBeInTheDocument();
  expect(mocks.importSelectedTests).not.toHaveBeenCalled();
});

it("does not issue later write batches after Stop import, even when current request resolves", async () => {
  const first = deferred();
  mocks.importSelectedTests
    .mockImplementationOnce(() => first.promise)
    .mockResolvedValue({
      data: {
        data: {
          imported: [{ index: 5, testTitle: "Fixture paper 6" }],
          failed: [],
        },
      },
    });
  const dialog = await open(6);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Import Selected (6)" }),
  );
  await waitFor(() =>
    expect(mocks.importSelectedTests).toHaveBeenCalledTimes(1),
  );
  fireEvent.click(within(dialog).getByTitle(/Abort import/));
  await act(async () =>
    first.resolve({
      data: {
        data: {
          imported: tests(5).map(({ index, title }) => ({
            index,
            testTitle: title,
          })),
          failed: [],
        },
      },
    }),
  );
  expect(mocks.importSelectedTests).toHaveBeenCalledTimes(1);
  expect(mocks.finishFullTestUpload).not.toHaveBeenCalled();
  expect(mocks.onImported).toHaveBeenCalledTimes(1);
  expect(
    await screen.findByText("Not attempted because import was stopped."),
  ).toBeInTheDocument();
  expect(screen.getByText(/1 not attempted/i)).toBeInTheDocument();
});

it("auto-expands small imports with named keyboard-accessible folder and paper selections", async () => {
  const dialog = await open();
  expect(
    within(dialog).getAllByRole("button", { name: "Preview" }),
  ).toHaveLength(2);
  const paper = within(dialog).getByRole("checkbox", {
    name: "Select Fixture paper 1",
  });
  const folder = within(dialog).getByRole("checkbox", {
    name: "Select all tests in one",
  });
  expect(paper).toHaveAttribute("aria-checked", "true");
  fireEvent.click(paper);
  expect(folder).toHaveAttribute("aria-checked", "mixed");
  fireEvent.click(folder);
  expect(paper).toHaveAttribute("aria-checked", "true");
});

it("bounds large expanded folders, retains whole-folder selection, and finds hidden papers", async () => {
  const dialog = await open(120);
  for (const label of ["ssc", "cgl", "fixture", "one"]) {
    fireEvent.click(
      within(dialog).getByRole("button", { name: `Expand ${label}` }),
    );
  }
  expect(
    within(dialog).getAllByRole("button", { name: "Preview" }),
  ).toHaveLength(50);
  const folder = within(dialog).getByRole("checkbox", {
    name: "Select all tests in one",
  });
  fireEvent.click(folder);
  expect(screen.getByText("Selected: 0 / 120")).toBeInTheDocument();
  fireEvent.click(folder);
  expect(screen.getByText("Selected: 120 / 120")).toBeInTheDocument();
  fireEvent.click(
    within(dialog).getByRole("button", { name: /Show 50 more in one/ }),
  );
  expect(
    within(dialog).getAllByRole("button", { name: "Preview" }),
  ).toHaveLength(100);
  fireEvent.change(
    within(dialog).getByLabelText("Search by title or subcategory"),
    { target: { value: "Fixture paper 120" } },
  );
  expect(
    within(dialog).getAllByRole("button", { name: "Preview" }),
  ).toHaveLength(1);
  expect(
    within(dialog).getByRole("checkbox", { name: "Select Fixture paper 120" }),
  ).toHaveAttribute("aria-checked", "true");
  expect(screen.getByText("Selected: 120 / 120")).toBeInTheDocument();
});

it("invalidates dry-run results when the selected papers change", async () => {
  const dialog = await open();
  mocks.runFullTestPreflight.mockResolvedValue([
    { index: 0, title: "Fixture paper 1", errors: [], warnings: [] },
    { index: 1, title: "Fixture paper 2", errors: [], warnings: [] },
  ]);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Dry run selected" }),
  );
  expect(
    await screen.findByRole("heading", { name: "Dry-run results" }),
  ).toBeInTheDocument();
  fireEvent.click(
    within(dialog).getByRole("checkbox", { name: "Select Fixture paper 1" }),
  );
  expect(
    screen.queryByRole("heading", { name: "Dry-run results" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("Selected: 1 / 2")).toBeInTheDocument();
});

it("pins the local dry-run file to the upload request while validation is pending", async () => {
  const upload = deferred();
  mocks.uploadFullTestJson.mockReturnValue(upload.promise);
  mocks.runFullTestPreflight.mockResolvedValue([]);
  render(<FullTestImportModal isOpen onClose={vi.fn()} />);
  const dialog = screen.getByRole("dialog", { name: "Full Test Import" });
  const input = dialog.querySelector("input[type=file]");
  const original = new File(["[]"], "original.json", {
    type: "application/json",
  });
  const replacement = new File(["{}"], "replacement.json", {
    type: "application/json",
  });
  fireEvent.change(input, { target: { files: [original] } });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Upload & Validate" }),
  );
  expect(input).toBeDisabled();
  fireEvent.change(input, { target: { files: [replacement] } });
  fireEvent.drop(input.parentElement, {
    dataTransfer: { files: [replacement] },
  });
  await act(async () => upload.resolve(uploadResponse(2)));
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Dry run selected" }),
  );
  await waitFor(() =>
    expect(mocks.runFullTestPreflight).toHaveBeenCalledWith(
      expect.objectContaining({ file: original }),
    ),
  );
});
