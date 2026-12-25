import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmModal } from "../shared/components/common/ConfirmModal";
import Modal from "../shared/components/ui/Modal";

describe("learner dialog keyboard safety", () => {
  it("focuses Cancel, traps Tab, dismisses only the top dialog and restores both triggers", () => {
    function Harness() {
      const [outer, setOuter] = useState(false);
      const [inner, setInner] = useState(false);
      return (
        <>
          <button onClick={() => setOuter(true)}>Open</button>
          <Modal isOpen={outer} title="Outer" onClose={() => setOuter(false)}>
            <button onClick={() => setInner(true)}>Open confirmation</button>
          </Modal>
          {inner && (
            <ConfirmModal
              title="Delete item?"
              message="Cannot be undone"
              danger
              onCancel={() => setInner(false)}
              onConfirm={vi.fn()}
            />
          )}
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open" });
    opener.focus();
    fireEvent.click(opener);
    const nestedTrigger = screen.getByRole("button", {
      name: "Open confirmation",
    });
    nestedTrigger.focus();
    fireEvent.click(nestedTrigger);
    const dialog = screen.getByRole("dialog", { name: "Delete item?" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: "Tab", shiftKey: true });
    expect(confirm).toHaveFocus();
    fireEvent.keyDown(confirm, { key: "Tab" });
    expect(cancel).toHaveFocus();
    opener.focus();
    expect(cancel).toHaveFocus();
    fireEvent.keyDown(cancel, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Delete item?" })).toBeNull();
    expect(nestedTrigger).toHaveFocus();
    fireEvent.keyDown(nestedTrigger, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Outer" })).toBeNull();
    expect(opener).toHaveFocus();
  });

  it("prevents repeated confirms and dismissal while an action is pending", async () => {
    let finish;
    const onConfirm = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const onCancel = vi.fn();
    render(
      <ConfirmModal
        title="Delete item?"
        message="Cannot be undone"
        danger
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "Delete item?" });
    const confirm = screen.getByRole("button", { name: "Confirm" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    fireEvent.click(dialog);
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => finish());
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
