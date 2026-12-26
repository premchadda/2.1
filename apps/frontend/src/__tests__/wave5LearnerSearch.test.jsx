import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SearchPage from "../pages/public/SearchPage";
import NavbarSearch from "../shared/components/layout/NavbarSearch";
import { searchResultPath } from "../shared/utils/searchResultPath";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

const { search, paletteSearch } = vi.hoisted(() => ({
  search: vi.fn(),
  paletteSearch: vi.fn(),
}));
vi.mock("../shared/lib/dataService.js", () => ({
  api: { get: search },
  searchAll: paletteSearch,
  isCancel: () => false,
}));

describe("wave5 learner search actual routes and cancellation", () => {
  beforeEach(() => {
    search.mockReset();
  });
  const show = (query) =>
    render(
      <MemoryRouter
        initialEntries={[`/search?q=${query}`]}
        future={ROUTER_FUTURE_FLAGS}
      >
        <SearchPage />
      </MemoryRouter>,
    );
  it("uses real instruction, study chapter, exam and series routes", async () => {
    search.mockResolvedValue({
      data: {
        success: true,
        data: {
          tests: [
            { id: 1, public_id: "uuid", seriesId: 9, title: "Mock test" },
          ],
          exams: [{ id: 12, title: "CGL Exam" }],
          studyMaterials: [
            { id: 5, subjectId: 2, chapterId: 3, title: "Chapter note" },
          ],
          series: [{ id: 7, slug: "ssc", title: "Series pack" }],
        },
      },
    });
    show("SSC");
    expect(
      await screen.findByRole("link", { name: "Mock test" }),
    ).toHaveAttribute("href", "/test/9/uuid/instructions");
    expect(screen.getByRole("link", { name: "CGL Exam" })).toHaveAttribute(
      "href",
      "/exam/12",
    );
    expect(screen.getByRole("link", { name: "Chapter note" })).toHaveAttribute(
      "href",
      "/study/2/3",
    );
    expect(screen.getByRole("link", { name: "Series pack" })).toHaveAttribute(
      "href",
      "/test-series/ssc",
    );
    expect(searchResultPath("tests", { id: "a/b", series_id: 4 })).toBe(
      "/test/4/a%2Fb/instructions",
    );
    expect(searchResultPath("exams", {})).toBeNull();
  });
  it("clearing an in-flight query aborts request and cannot restore old results", async () => {
    let finish;
    search.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    show("SSC");
    await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
    const signal = search.mock.calls[0][1].signal;
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(signal.aborted).toBe(true);
    finish({
      data: { success: true, data: { tests: [{ id: 1, title: "Stale" }] } },
    });
    await waitFor(() =>
      expect(
        screen.queryByRole("status", { name: "Searching" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByText("Stale")).not.toBeInTheDocument();
  });
  it("clears active palette requests, including external hotkey close", async () => {
    let finish;
    paletteSearch.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const content = (open) => (
      <MemoryRouter future={ROUTER_FUTURE_FLAGS}>
        <NavbarSearch isOpen={open} onClose={() => {}} />
      </MemoryRouter>
    );
    const { rerender } = render(content(true));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "SSC" } });
    await waitFor(() => expect(paletteSearch).toHaveBeenCalledTimes(1));
    const signal = paletteSearch.mock.calls[0][2].signal;
    rerender(content(false));
    expect(signal.aborted).toBe(true);
    finish({ tests: [{ id: 1, title: "Old test" }] });
    rerender(content(true));
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.queryByText("Old test")).not.toBeInTheDocument();
    paletteSearch.mockReset();
  });
  it("skips rejected short queries and retries unchanged failed query", async () => {
    show("x");
    expect(await screen.findByRole("alert")).toHaveTextContent("at least 2");
    expect(search).not.toHaveBeenCalled();
    search
      .mockRejectedValueOnce(new Error("temporary"))
      .mockResolvedValueOnce({ data: { success: true, data: {} } });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "SSC" } });
    fireEvent.click(
      screen.getByRole("button", { name: "Search", exact: true }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("temporary");
    fireEvent.click(
      screen.getByRole("button", { name: "Search", exact: true }),
    );
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
  });
});
