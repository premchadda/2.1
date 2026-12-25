import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { getActiveManagedDialog } from "@trstprep/shared-hooks/useAccessibleDialog.js";
import Navbar from "../shared/components/layout/Navbar.jsx";
import LeftSidebar from "../shared/components/layout/LeftSidebar.jsx";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1, name: "Learner" } }),
}));
vi.mock("../shared/context/ThemeContext", () => ({
  useTheme: () => ({ isDarkMode: false, toggleDarkMode: vi.fn() }),
}));
vi.mock("../shared/components/index", () => ({
  Logo: () => <span>Trstprep</span>,
}));
vi.mock("../shared/components/layout/NavbarNotifications", () => ({
  default: () => null,
}));
vi.mock("../shared/components/layout/NavbarProfile", () => ({
  default: () => null,
}));
vi.mock("../shared/lib/dataService", () => ({
  searchAll: vi.fn(async () => []),
  isCancel: () => false,
}));

function Fixture({ sidebar = false }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {sidebar ? <LeftSidebar /> : <Navbar onMenuClick={() => {}} />}
      <button onClick={() => setOpen(true)}>Open page modal</button>
      {open && (
        <DialogSurface
          className="fixed inset-0 z-[99999]"
          label="Page modal"
          onDismiss={() => setOpen(false)}
        >
          <button>Inside modal</button>
        </DialogSurface>
      )}
    </>
  );
}
const mount = (sidebar = false) =>
  render(
    <MemoryRouter>
      <Fixture sidebar={sidebar} />
    </MemoryRouter>,
  );
const key = (name, extra = {}) =>
  fireEvent.keyDown(document.activeElement, { key: name, ...extra });
function openModal() {
  const opener = screen.getByRole("button", { name: "Open page modal" });
  opener.focus();
  fireEvent.click(opener);
  return screen.getByRole("dialog", { name: "Page modal" });
}

describe("learner navbar shortcuts respect managed modal ownership", () => {
  it("does not open global search behind a page modal, but Ctrl+K works afterward", () => {
    mount();
    const modal = openModal();
    expect(getActiveManagedDialog(document)).toBe(modal);
    key("k", { ctrlKey: true });
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(within(modal).getByRole("button")).toHaveFocus();
    key("Escape");
    expect(modal).not.toBeInTheDocument();
    key("k", { ctrlKey: true });
    const search = screen.getByRole("dialog", { name: "Search" });
    expect(getActiveManagedDialog(document)).toBe(search);
    key("Escape");
    expect(search).not.toBeInTheDocument();
  });
  it.each([
    [false, "More navigation links"],
    [true, "More"],
  ])(
    "earlier-open navigation retains its state when Escape closes a managed modal (sidebar=%s)",
    (sidebar, label) => {
      mount(sidebar);
      const more = screen.getByRole("button", { name: label });
      fireEvent.click(more);
      expect(more).toHaveAttribute("aria-expanded", "true");
      const modal = openModal();
      key("Escape");
      expect(modal).not.toBeInTheDocument();
      expect(more).toHaveAttribute("aria-expanded", "true");
      key("Escape");
      expect(more).toHaveAttribute("aria-expanded", "false");
    },
  );
});
