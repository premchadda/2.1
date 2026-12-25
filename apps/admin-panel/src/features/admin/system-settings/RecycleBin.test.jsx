import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import RecycleBin from "./RecycleBin";

const mocks = vi.hoisted(() => ({
  getTrash: vi.fn(),
  restoreTrashItem: vi.fn(),
  deleteTrashItem: vi.fn(),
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

it("keeps a destructive confirmation open and prevents duplicate deletes while pending", async () => {
  mocks.getTrash.mockResolvedValue({
    data: {
      success: true,
      data: [{ id: 7, table: "tests", name: "Mock draft" }],
    },
  });
  let complete;
  mocks.deleteTrashItem.mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  render(
    <MemoryRouter>
      <RecycleBin />
    </MemoryRouter>,
  );
  await screen.findByText("Mock draft");
  const opener = screen.getAllByRole("button", {
    name: "Delete",
    exact: true,
  })[0];
  opener.focus();
  fireEvent.click(opener);
  const dialog = screen.getByRole("dialog", { name: "Delete Permanently" });
  const cancel = within(dialog).getByRole("button", { name: "Cancel" });
  expect(cancel).toHaveFocus();
  const deleteButton = within(dialog).getByRole("button", { name: "Delete" });
  fireEvent.click(deleteButton);
  fireEvent.click(deleteButton);
  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(mocks.deleteTrashItem).toHaveBeenCalledTimes(1);
  expect(mocks.deleteTrashItem).toHaveBeenCalledWith(7, "tests");
  expect(cancel).toBeDisabled();
  expect(dialog).toBeInTheDocument();
  await act(async () => complete({ data: { success: true } }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
