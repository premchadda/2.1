import { render, screen, within } from "@testing-library/react";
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
