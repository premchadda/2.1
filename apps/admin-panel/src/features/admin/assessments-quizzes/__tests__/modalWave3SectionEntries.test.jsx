import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SectionsManager from "../SectionsManager";
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  getSections: vi.fn(),
  getSectionAliases: vi.fn(),
  createSectionAlias: vi.fn(),
}));
vi.mock("../../../../shared/lib/dataService", () => ({
  apiClient: { get: mocks.get, post: mocks.post },
  adminAPI: mocks,
}));
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockResolvedValue({
    data: {
      data: {
        categories: [],
        tests: [],
        series: [],
        stages: [],
        examCategories: [],
        exams: [],
      },
    },
  });
  mocks.getSections.mockResolvedValue({ data: { data: [] } });
  mocks.getSectionAliases.mockResolvedValue({ data: { data: [] } });
});
const mount = () =>
  render(
    <MemoryRouter>
      <SectionsManager />
    </MemoryRouter>,
  );
function activate(trigger) {
  trigger.focus();
  fireEvent.click(trigger);
}
describe("section modal real entries", () => {
  it("ID 62 actual Section Editor retains pending create and restores trigger on save", async () => {
    let finish;
    mocks.post.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mount();
    const trigger = await screen.findByRole("button", { name: "New Section" });
    activate(trigger);
    const dialog = screen.getByRole("dialog", { name: "Create Section" });
    fireEvent.change(within(dialog).getByLabelText(/Section Name/), {
      target: { value: "Fixture Section" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create Section" }),
    );
    expect(mocks.post).toHaveBeenCalledWith(
      "/admin/sections",
      expect.objectContaining({ name: "Fixture Section" }),
    );
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    fireEvent.click(dialog);
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Close" }),
    ).toBeDisabled();
    await act(async () => finish({ data: { success: true } }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });
  it("ID 63 actual Alias form retains submitted payload and blocks dismissal during mutation", async () => {
    let finish;
    mocks.createSectionAlias.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    mount();
    const trigger = await screen.findByRole("button", { name: "Aliases" });
    activate(trigger);
    const dialog = screen.getByRole("dialog", { name: "Section Aliases" });
    fireEvent.change(within(dialog).getByLabelText(/Canonical Section/), {
      target: { value: "Quant" },
    });
    fireEvent.change(within(dialog).getByLabelText(/Alias Name/), {
      target: { value: "Numerical" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    expect(mocks.createSectionAlias).toHaveBeenCalledWith({
      canonical_name: "Quant",
      alias_name: "Numerical",
    });
    expect(dialog).toHaveAttribute("aria-busy", "true");
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    fireEvent.click(dialog);
    expect(dialog).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Close aliases modal" }),
    ).toBeDisabled();
    await act(async () => finish({ data: { success: true } }));
    await waitFor(() => expect(dialog).toHaveAttribute("aria-busy", "false"));
    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    expect(dialog).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
