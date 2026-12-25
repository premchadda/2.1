import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import QuestionPicker from "../components/QuestionPicker";
import BulkImportModal from "../components/BulkImportModal";

vi.mock("../../../../shared/lib/dataService", () => ({
  adminAPI: {
    getImportHistory: vi.fn().mockResolvedValue({ data: { data: [] } }),
  },
}));

function PickerHarness() {
  const [outer, setOuter] = useState(false);
  const [picker, setPicker] = useState(false);
  return (
    <>
      <button onClick={() => setOuter(true)}>Open editor</button>
      {outer && (
        <DialogSurface label="Edit questions" onDismiss={() => setOuter(false)}>
          <button onClick={() => setPicker(true)}>Open bank</button>
          <button onClick={() => setOuter(false)}>Close editor</button>
          {picker && (
            <QuestionPicker
              description="Choose"
              search=""
              onSearch={() => {}}
              questions={[]}
              loading={false}
              onLoadMore={() => {}}
              onClose={() => setPicker(false)}
              renderAction={() => null}
              renderMetadata={() => ""}
            />
          )}
        </DialogSurface>
      )}
    </>
  );
}

function ImportHarness({ onImport }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open import</button>
      <BulkImportModal
        isOpen={open}
        onClose={() => setOpen(false)}
        onImport={onImport}
      />
    </>
  );
}

describe("assessment modal entry points (wave 3)", () => {
  it("nested QuestionPicker has a named modal, traps Tab, consumes Escape and restores the opener", async () => {
    render(<PickerHarness />);
    const opener = screen.getByRole("button", { name: "Open editor" });
    opener.focus();
    fireEvent.click(opener);
    const bank = screen.getByRole("button", { name: "Open bank" });
    bank.focus();
    fireEvent.click(bank);
    const picker = screen.getByRole("dialog", {
      name: "Select questions from Question Bank",
    });
    expect(picker).toHaveAttribute("aria-modal", "true");
    const search = within(picker).getByRole("searchbox");
    expect(search).toHaveFocus();
    const close = within(picker).getByRole("button", {
      name: /close question picker/i,
    });
    close.focus();
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(picker.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", {
        name: "Select questions from Question Bank",
      }),
    ).toBeNull();
    expect(bank).toHaveFocus();
    fireEvent.keyDown(bank, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Edit questions" })).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("BulkImportModal suppresses Escape and backdrop while submitting, then restores trigger", async () => {
    let finish;
    const onImport = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<ImportHarness onImport={onImport} />);
    const opener = screen.getByRole("button", { name: "Open import" });
    opener.focus();
    fireEvent.click(opener);
    const modal = screen.getByRole("dialog", { name: "Bulk Import Questions" });
    fireEvent.change(within(modal).getByLabelText("Upload file"), {
      target: {
        files: [new File(["question"], "questions.csv", { type: "text/csv" })],
      },
    });
    fireEvent.click(within(modal).getByRole("button", { name: /^Import$/ }));
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(modal).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    fireEvent.click(modal);
    expect(
      screen.getByRole("dialog", { name: "Bulk Import Questions" }),
    ).toBeVisible();
    expect(
      within(modal).getByRole("button", { name: "Close dialog" }),
    ).toBeDisabled();
    await act(async () => finish());
    await waitFor(() => expect(modal).toHaveAttribute("aria-busy", "false"));
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(
      screen.queryByRole("dialog", { name: "Bulk Import Questions" }),
    ).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("Import History opens as a nested portal, closes only itself, and restores its trigger", async () => {
    render(<ImportHarness onImport={vi.fn()} />);
    const opener = screen.getByRole("button", { name: "Open import" });
    opener.focus();
    fireEvent.click(opener);
    const historyTrigger = screen.getByRole("button", {
      name: /View Import History/i,
    });
    historyTrigger.focus();
    fireEvent.click(historyTrigger);
    const history = await screen.findByRole("dialog", {
      name: "Import History",
    });
    expect(history).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Import History" })).toBeNull();
    expect(historyTrigger).toHaveFocus();
    fireEvent.keyDown(historyTrigger, { key: "Escape" });
    expect(opener).toHaveFocus();
  });
});
