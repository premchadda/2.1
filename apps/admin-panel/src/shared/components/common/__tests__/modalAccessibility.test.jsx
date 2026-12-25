import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmModal } from "../ConfirmModal";
import FormModal from "../FormModal";

describe("admin dialog keyboard safety", () => {
  it("starts destructive confirmation on Cancel and restores the opener on Escape", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Delete test</button>
          {open && (
            <ConfirmModal
              title="Delete test?"
              danger
              message="Cannot be undone"
              onCancel={() => setOpen(false)}
              onConfirm={vi.fn()}
            />
          )}
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Delete test" });
    opener.focus();
    fireEvent.click(opener);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    const confirm = screen.getByRole("button", { name: "Confirm" });
    fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true });
    expect(confirm).toHaveFocus();
    fireEvent.keyDown(confirm, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("associates the footer submit with the form and guards pending saves", async () => {
    let finish;
    const onSubmit = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const onClose = vi.fn();
    render(
      <FormModal isOpen title="New test" onClose={onClose} onSubmit={onSubmit}>
        <label>
          Title
          <input required defaultValue="Example" />
        </label>
      </FormModal>,
    );
    const dialog = screen.getByRole("dialog", { name: "New test" });
    const submit = screen.getByRole("button", { name: "Create" });
    const form = dialog.querySelector("form");
    expect(submit).toHaveAttribute("form", form.id);
    fireEvent.click(submit);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    fireEvent.submit(form);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish());
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
