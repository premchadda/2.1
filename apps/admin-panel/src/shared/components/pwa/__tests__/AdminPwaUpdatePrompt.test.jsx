import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AdminPwaUpdatePrompt from "../AdminPwaUpdatePrompt";

const { applyUpdate, cancelUpdate } = vi.hoisted(() => ({
  applyUpdate: vi.fn(),
  cancelUpdate: vi.fn(),
}));

vi.mock("../../../hooks/usePwaUpdate", () => ({
  default: () => ({ needRefresh: true, applyUpdate, cancelUpdate }),
}));

function renderWithEditor() {
  return render(
    <>
      <input aria-label="Heading" />
      <button type="button">Other action</button>
      <AdminPwaUpdatePrompt />
    </>,
  );
}

function editHeading(value) {
  const input = screen.getByRole("textbox", { name: "Heading" });
  input.focus();
  fireEvent.input(input, { target: { value } });
  screen.getByRole("button", { name: "Other action" }).focus();
}

describe("admin build update prompt", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(false));
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("keeps the existing automatic update when the page has not been edited", () => {
    renderWithEditor();
    act(() => vi.advanceTimersByTime(15000));
    expect(applyUpdate).toHaveBeenCalledTimes(1);
    expect(applyUpdate.mock.calls[0][0]()).toBe(true);
  });

  it("does not auto-apply after an edited input loses focus", () => {
    renderWithEditor();
    editHeading("Unsaved");
    act(() => vi.advanceTimersByTime(60000));
    expect(applyUpdate).not.toHaveBeenCalled();
    expect(screen.getByText("Update when you’re done editing")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Update now" }));
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(applyUpdate).not.toHaveBeenCalled();
  });

  it("rechecks visibility and later edits when the worker actually activates", () => {
    renderWithEditor();
    act(() => vi.advanceTimersByTime(15000));
    const [canReload] = applyUpdate.mock.calls[0];
    vi.mocked(
      Object.getOwnPropertyDescriptor(document, "visibilityState").get,
    ).mockReturnValue("hidden");
    expect(canReload()).toBe(false);
    vi.mocked(
      Object.getOwnPropertyDescriptor(document, "visibilityState").get,
    ).mockReturnValue("visible");
    editHeading("Changed after approval");
    expect(canReload()).toBe(false);
    act(() => vi.advanceTimersByTime(15000));
    expect(cancelUpdate).toHaveBeenCalledTimes(1);
  });

  it("can proceed after an explicit confirmation of existing edits", () => {
    renderWithEditor();
    editHeading("Unsaved");
    vi.mocked(window.confirm).mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Update now" }));
    const [canReload] = applyUpdate.mock.calls[0];
    expect(canReload()).toBe(true);
    editHeading("New unsaved work");
    expect(canReload()).toBe(false);
  });
});
