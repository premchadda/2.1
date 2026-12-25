import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import ContentReader from "../shared/components/common/ContentReader";

vi.mock("../shared/lib/dataService", () => ({
  apiClient: {
    get: vi.fn().mockResolvedValue({ data: { isBookmarked: false } }),
  },
}));

it("frames rich notes in a bounded scrollable reader while preserving heading and table content", async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(
    <ContentReader
      isOpen
      onClose={onClose}
      contentData={{
        title: "Quantitative aptitude notes",
        content:
          "<h2>Worked example</h2><table><tbody><tr><td>Revenue</td></tr></tbody></table><pre>multi-line example</pre>",
      }}
    />,
  );

  const dialog = screen.getByRole("dialog", {
    name: "Quantitative aptitude notes",
  });
  const body = within(dialog).getByRole("table").parentElement;
  expect(body).toHaveTextContent("Worked example");
  expect(dialog).toHaveClass("overscroll-contain");
  expect(body).toHaveClass(
    "max-w-prose",
    "[&_table]:overflow-x-auto",
    "dark:prose-invert",
  );
  expect(
    within(dialog).getByRole("cell", { name: "Revenue" }),
  ).toBeInTheDocument();
  expect(within(dialog).getByText("multi-line example")).toBeInTheDocument();
  await user.click(
    within(dialog).getByRole("button", { name: "Close reader" }),
  );
  expect(onClose).toHaveBeenCalledOnce();
});

it("restores the trigger after keyboard closing the actual reader (ID 42)", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open notes</button>
        <ContentReader
          isOpen={open}
          onClose={() => setOpen(false)}
          contentData={{ title: "Fixture notes", content: "<p>Fixture</p>" }}
        />
      </>
    );
  }
  render(<Harness />);
  const opener = screen.getByRole("button", { name: "Open notes" });
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Fixture notes" });
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(dialog).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
});
