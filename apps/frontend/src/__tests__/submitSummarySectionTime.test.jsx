import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import SubmitSummaryModal from "../pages/tests/components/SubmitSummaryModal";

describe("SubmitSummaryModal recorded section attribution", () => {
  it("renders 35s section and 36s answering time for a one-section test", () => {
    render(
      <SubmitSummaryModal
        isOpen
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        questions={Array.from({ length: 20 }, (_, i) => ({
          id: i + 1,
          section: "Computer Knowledge",
          options: ["A", "B"],
        }))}
        sections={["Computer Knowledge"]}
        answers={{ 0: 0, 1: 0, 2: 0 }}
        visitedQuestions={new Set([0, 1, 2, 3])}
        answeringTimeSeconds={36}
        sectionTimers={{ "Computer Knowledge": 35 }}
      />,
    );
    const dialog = screen.getByRole("dialog");
    const row = within(dialog)
      .getAllByText("Computer Knowledge")
      .find((el) => el.closest("tr"))
      .closest("tr");
    expect(within(row).getByText("00m 35s")).toBeInTheDocument();
    expect(within(dialog).getAllByText("00m 36s").length).toBeGreaterThan(0);
  });
});

it("traps summary keyboard focus, rejects dismissal during submission, and restores focus when cancelled (ID 36)", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    const [pending, setPending] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Review submission</button>
        <SubmitSummaryModal
          isOpen={open}
          isSubmitting={pending}
          onClose={() => setOpen(false)}
          onSubmit={() => setPending(true)}
        />
      </>
    );
  }
  render(<Harness />);
  const opener = screen.getByRole("button", { name: "Review submission" });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Submit Test Summary" });
  const close = within(dialog).getByRole("button", { name: "Close dialog" });
  const submit = within(dialog).getByRole("button", {
    name: "Confirm & Submit",
  });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  expect(submit).toHaveFocus();
  fireEvent.keyDown(submit, { key: "Tab" });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Escape" });
  expect(dialog).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
  fireEvent.click(opener);
  fireEvent.click(screen.getByRole("button", { name: "Confirm & Submit" }));
  const pendingDialog = screen.getByRole("dialog", {
    name: "Submit Test Summary",
  });
  fireEvent.keyDown(pendingDialog, { key: "Escape" });
  expect(pendingDialog).toBeInTheDocument();
  expect(
    within(pendingDialog).getByRole("button", { name: "Close dialog" }),
  ).toBeDisabled();
});
