import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import AdminTable from "../common/AdminTable.jsx";
import CommandPalette from "../common/CommandPalette.jsx";

vi.mock("../../context/ThemeContext", () => ({
  useTheme: () => ({ isDarkMode: false, toggleDarkMode: vi.fn() }),
}));

it("filters the real admin table by typo and multi-column query, then restores rows", () => {
  render(
    <AdminTable
      data={[
        { id: 1, title: "Exam", subject: "Maths Café" },
        { id: 2, title: "Exam", subject: "History" },
        { id: 3, title: "Quiz", subject: "Geography" },
      ]}
      columns={[
        { key: "title", label: "Title" },
        { key: "subject", label: "Subject" },
      ]}
      searchable
    />,
  );
  const search = screen.getByRole("textbox", { name: "Search" });
  fireEvent.change(search, { target: { value: "exqm cafe" } });
  expect(screen.getByText("1 of 3")).toBeVisible();
  expect(screen.getByText("Maths Café")).toBeVisible();
  expect(screen.queryByText("History")).not.toBeInTheDocument();
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByText("3 of 3")).toBeVisible();
  expect(screen.getByText("History")).toBeVisible();
});

function PaletteFixture() {
  const [open, setOpen] = useState(true);
  const location = useLocation();
  return (
    <>
      <output data-testid="current-path">{location.pathname}</output>
      <button onClick={() => setOpen(true)}>Reopen</button>
      <CommandPalette
        isOpen={open}
        canViewItem={() => true}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

it("keeps real command palette navigation, highlights and history", () => {
  localStorage.clear();
  render(
    <MemoryRouter>
      <PaletteFixture />
    </MemoryRouter>,
  );
  const input = screen.getByRole("combobox");
  fireEvent.change(input, { target: { value: "question bank" } });
  const list = screen.getByRole("listbox", { name: "Command results" });
  const option = within(list).getByRole("option", { name: /Question Bank/i });
  expect(option.querySelector("mark")).toBeInTheDocument();
  fireEvent.click(option);
  expect(screen.getByTestId("current-path")).toHaveTextContent(
    "/admin/questions",
  );
  fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
  expect(screen.getByText("Recent Searches")).toBeVisible();
  expect(screen.getByRole("button", { name: "Question Bank" })).toBeVisible();
});
