import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import RecycleBin from "./RecycleBin";

const mocks = vi.hoisted(() => ({
  getTrash: vi.fn(),
  restoreTrashItem: vi.fn(),
}));
vi.mock("../../../shared/lib/dataService.js", () => ({ adminAPI: mocks }));

it("preserves failed rows and distinguishes identical numeric IDs across tables", async () => {
  mocks.getTrash.mockResolvedValue({
    data: {
      success: true,
      data: [
        { id: 7, table: "tests", name: "Mock draft" },
        { id: 7, table: "questions", name: "Draft question" },
      ],
    },
  });
  mocks.restoreTrashItem
    .mockResolvedValueOnce({ data: { success: true } })
    .mockResolvedValueOnce({ data: { success: false } });
  render(
    <MemoryRouter>
      <RecycleBin />
    </MemoryRouter>,
  );

  await screen.findByText("Mock draft");
  fireEvent.click(screen.getByRole("button", { name: "Select" }));
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Select item Mock draft" }),
  );
  expect(
    screen.getByRole("checkbox", { name: "Select item Draft question" })
      .checked,
  ).toBe(false);
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Select item Draft question" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Restore selected items" }),
  );

  await waitFor(() => expect(screen.queryByText("Mock draft")).toBeNull());
  expect(
    screen.getByRole("checkbox", { name: "Select item Draft question" })
      .checked,
  ).toBe(true);
  expect(mocks.restoreTrashItem.mock.calls).toEqual([
    [7, "tests"],
    [7, "questions"],
  ]);
});
