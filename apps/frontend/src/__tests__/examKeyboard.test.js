import { afterEach, describe, expect, it } from "vitest";
import { shouldSkipExamShortcut } from "../shared/utils/examKeyboard";

const fixtures = [];
const append = (tag, attrs = {}) => {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs))
    element.setAttribute(name, value);
  document.body.append(element);
  fixtures.push(element);
  return element;
};

afterEach(() => fixtures.splice(0).forEach((element) => element.remove()));

describe("exam keyboard overlay dispatch guard", () => {
  it("detects an aria-hidden mobile backdrop only while it is visibly blocking the exam", () => {
    const event = { target: document.body };
    const backdrop = append("div", {
      "data-exam-shortcuts-block": "",
      "aria-hidden": "true",
    });
    expect(shouldSkipExamShortcut(event)).toBe(true);
    backdrop.style.display = "none";
    expect(shouldSkipExamShortcut(event)).toBe(false);
    backdrop.style.display = "";
    expect(shouldSkipExamShortcut(event)).toBe(true);
    backdrop.remove();
    expect(shouldSkipExamShortcut(event)).toBe(false);
  });

  it("ignores hidden modal templates and respects editable targets or consumed events", () => {
    const parent = append("div", { hidden: "" });
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    parent.append(dialog);
    expect(shouldSkipExamShortcut({ target: document.body })).toBe(false);
    parent.hidden = false;
    expect(shouldSkipExamShortcut({ target: document.body })).toBe(true);
    parent.hidden = true;
    expect(shouldSkipExamShortcut({ target: append("select") })).toBe(true);
    expect(
      shouldSkipExamShortcut({
        target: append("div", { contenteditable: "" }),
      }),
    ).toBe(true);
    expect(shouldSkipExamShortcut({ defaultPrevented: true })).toBe(true);
  });
});
