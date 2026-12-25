import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";

describe("shared dialog stack lifecycle", () => {
  it("restores the external opener when ancestor and descendant mount together", () => {
    function Harness() {
      const [outer, setOuter] = useState(false);
      const [inner, setInner] = useState(false);
      return (
        <>
          <button
            onClick={() => {
              setOuter(true);
              setInner(true);
            }}
          >
            Open pair
          </button>
          {outer && (
            <DialogSurface label="Parent" onDismiss={() => setOuter(false)}>
              <button>Parent control</button>
              {inner && (
                <DialogSurface label="Child" onDismiss={() => setInner(false)}>
                  <button>Child control</button>
                </DialogSurface>
              )}
            </DialogSurface>
          )}
        </>
      );
    }
    render(<Harness />);
    const trigger = screen.getByRole("button", { name: "Open pair" });
    trigger.focus();
    fireEvent.click(trigger);
    const child = screen.getByRole("button", { name: "Child control" });
    expect(child).toHaveFocus();
    fireEvent.keyDown(child, { key: "Escape" });
    const parent = screen.getByRole("button", { name: "Parent control" });
    expect(parent).toHaveFocus();
    fireEvent.keyDown(parent, { key: "Escape" });
    expect(trigger).toHaveFocus();
  });

  it("keeps focus and body scroll stable while a modal is replaced or busy", () => {
    const onDismiss = vi.fn();
    const prior = document.body.style.overflow;
    document.body.style.overflow = "auto";
    function Harness({ busy, handler }) {
      return (
        <DialogSurface label="Busy" onDismiss={handler} dismissDisabled={busy}>
          <button>Keep focus</button>
        </DialogSurface>
      );
    }
    const view = render(<Harness busy={false} handler={onDismiss} />);
    const button = screen.getByRole("button", { name: "Keep focus" });
    expect(button).toHaveFocus();
    expect(document.body.style.overflow).toBe("hidden");
    const next = vi.fn();
    view.rerender(<Harness busy handler={next} />);
    expect(button).toHaveFocus();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(next).not.toHaveBeenCalled();
    view.rerender(<Harness busy={false} handler={next} />);
    fireEvent.keyDown(button, { key: "Escape" });
    expect(next).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    view.unmount();
    expect(document.body.style.overflow).toBe("auto");
    document.body.style.overflow = prior;
  });
});
