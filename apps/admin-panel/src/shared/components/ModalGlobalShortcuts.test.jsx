import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
import { getActiveManagedDialog } from "@trstprep/shared-hooks/useAccessibleDialog.js";
import AdminLayout from "./AdminLayout.jsx";
import SearchInput from "./ui/SearchInput.jsx";

const auth = vi.hoisted(() => ({
  user: { id: 12, name: "Admin", permissions: ["*"] },
  logout: vi.fn(),
}));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../context/ThemeContext", () => ({
  useTheme: () => ({ isDarkMode: false, toggleDarkMode: () => {} }),
}));
vi.mock("./index.jsx", () => ({
  Logo: () => <span>Trstprep</span>,
  PageTransition: ({ children }) => children,
}));
function Fixture() {
  const [show, setShow] = useState(false);
  return (
    <>
      <SearchInput ariaLabel="Background search" />
      <button onClick={() => setShow(true)}>Open high modal</button>
      {show && (
        <DialogSurface
          className="fixed inset-0 z-[99999]"
          label="High page modal"
          onDismiss={() => setShow(false)}
        >
          <button>Inside page modal</button>
        </DialogSurface>
      )}
    </>
  );
}
const key = (name, props = {}) =>
  fireEvent.keyDown(document.activeElement, { key: name, ...props });

describe("admin shell global shortcuts respect the actual managed modal stack", () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });
  it("does not open a visually buried palette behind another modal; own palette toggles normally", async () => {
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<Fixture />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const open = screen.getByRole("button", { name: "Open high modal" });
    // Wait for lazy palette module to resolve before checking blocked opening.
    expect(key("k", { ctrlKey: true })).toBe(false);
    // Poll the dedicated surface marker rather than recalculate names for
    // every element in the shell on each retry while the lazy chunk loads.
    const palette = await waitFor(
      () => {
        const surface = document.querySelector("[data-admin-command-palette]");
        expect(surface).toBeInTheDocument();
        return surface;
      },
      { timeout: 4000 },
    );
    expect(palette).toHaveAttribute("role", "dialog");
    expect(palette).toHaveAccessibleName("Command palette");
    expect(getActiveManagedDialog(document)).toBe(palette);
    key("k", { ctrlKey: true });
    await waitFor(() => expect(palette).not.toBeInTheDocument());
    open.focus();
    fireEvent.click(open);
    const modal = screen.getByRole("dialog", { name: "High page modal" });
    expect(getActiveManagedDialog(document)).toBe(modal);
    key("k", { metaKey: true });
    expect(
      screen.queryByRole("dialog", { name: "Command palette" }),
    ).toBeNull();
    expect(within(modal).getByRole("button")).toHaveFocus();
    // '/' global background search does not prevent default/steal focus.
    expect(key("/")).toBe(true);
    expect(within(modal).getByRole("button")).toHaveFocus();
    // The active dialog still owns Escape, then ordinary search works.
    key("Escape");
    expect(modal).not.toBeInTheDocument();
    expect(getActiveManagedDialog(document)).toBeNull();
    expect(key("/")).toBe(false);
    expect(
      screen.getByRole("textbox", { name: "Background search" }),
    ).toHaveFocus();
    key("k", { ctrlKey: true });
    expect(
      await screen.findByRole("dialog", { name: "Command palette" }),
    ).toBeInTheDocument();
  });
  it("first Escape dismisses the page modal, not the earlier-open mobile navigation", async () => {
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route path="/admin" element={<AdminLayout />}>
            <Route index element={<Fixture />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
    const drawer = document.getElementById("admin-mobile-navigation");
    const opener = await screen.findByRole("button", { name: "More" });
    fireEvent.click(opener);
    expect(drawer).toHaveAttribute("aria-hidden", "false");
    const show = screen.getByRole("button", { name: "Open high modal" });
    show.focus();
    fireEvent.click(show);
    const modal = screen.getByRole("dialog", { name: "High page modal" });
    key("Escape");
    expect(modal).not.toBeInTheDocument();
    expect(drawer).toHaveAttribute("aria-hidden", "false");
    key("Escape");
    expect(drawer).toHaveAttribute("aria-hidden", "true");
  });
});
