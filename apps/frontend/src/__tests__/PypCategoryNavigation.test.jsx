import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi } from "vitest";
import PypCategoryCascade, {
  buildCascadePath,
} from "../pages/pyps/components/PypCategoryCascade";
import TestCategoryFilter from "../pages/pyps/components/TestCategoryFilter";

// Root plus N descendants, each one a child of the previous row.
const makeChain = (length) => [
  {
    id: 1,
    name: "PYPs",
    slug: "pyps",
    parentId: null,
    depth: 0,
    displayOrder: 0,
  },
  ...Array.from({ length }, (_, i) => ({
    id: i + 2,
    name: `L${i + 1}`,
    slug: `l${i + 1}`,
    parentId: i === 0 ? 1 : i + 1,
    depth: i + 1,
    displayOrder: i + 1,
    testCount: 1,
  })),
];

describe("PypCategoryCascade", () => {
  it("renders one row per selected level, capped at ten", () => {
    const categories = makeChain(12);
    // L10 is id 11 and sits at level 10: the shared cap.
    render(
      <PypCategoryCascade
        tiers={[]}
        categories={categories}
        selectedTier="all"
        selectedTestCat="11"
        onSelectTestCat={() => {}}
      />,
    );

    expect(screen.getAllByRole("group")).toHaveLength(10);
    expect(screen.getByRole("button", { name: /L10/ })).toBeInTheDocument();
    // L11 is the next child but would be level 11, past the cap.
    expect(
      screen.queryByRole("button", { name: /L11/ }),
    ).not.toBeInTheDocument();
  });

  it("keeps the deepest-selected-id contract when a pill is toggled", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const categories = makeChain(3);
    categories[1].name = "Alpha";
    categories[2].name = "Beta";
    categories[3].name = "Delta";

    const { rerender } = render(
      <PypCategoryCascade
        tiers={[]}
        categories={categories}
        selectedTier="all"
        selectedTestCat="all"
        onSelectTestCat={onSelect}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Alpha/ }));
    expect(onSelect).toHaveBeenLastCalledWith("2");

    // Selecting Beta (id 3) makes it the deepest id; the row below shows its
    // children. Clicking the selected pill again falls back to the parent id.
    rerender(
      <PypCategoryCascade
        tiers={[]}
        categories={categories}
        selectedTier="all"
        selectedTestCat="3"
        onSelectTestCat={onSelect}
      />,
    );
    // Rows: children of the root, children of Alpha, and children of the
    // selected Beta (so Delta below remains clickable).
    expect(screen.getAllByRole("group")).toHaveLength(3);

    await user.click(screen.getByRole("button", { name: /Beta/ }));
    expect(onSelect).toHaveBeenLastCalledWith("2");

    await user.click(screen.getByRole("button", { name: /Delta/ }));
    expect(onSelect).toHaveBeenLastCalledWith("4");

    await user.click(screen.getByRole("button", { name: /Alpha/ }));
    expect(onSelect).toHaveBeenLastCalledWith("all");
  });

  it("walks parent chains cycle-safely", () => {
    const byId = {
      2: { id: 2, parentId: 3 },
      3: { id: 3, parentId: 2 },
    };
    expect(buildCascadePath({ byId, rootId: 1, selectedId: 2 })).toEqual([
      byId[3],
      byId[2],
    ]);
  });
});

describe("TestCategoryFilter", () => {
  it("renders deeply nested categories but stops at the cap", () => {
    render(
      <TestCategoryFilter
        categories={makeChain(12)}
        selected="all"
        onSelect={() => {}}
      />,
    );
    expect(screen.getByText("L10")).toBeInTheDocument();
    expect(screen.queryByText("L11")).not.toBeInTheDocument();
  });

  it("guards against a repeated id in the parent map", () => {
    render(
      <TestCategoryFilter
        categories={[
          { id: 1, name: "Root", parentId: null, depth: 0, testCount: 1 },
          { id: 1, name: "Loop", parentId: 1, depth: 1, testCount: 1 },
        ]}
        selected="all"
        onSelect={() => {}}
      />,
    );
    expect(screen.getByText("Root")).toBeInTheDocument();
    expect(screen.queryByText("Loop")).not.toBeInTheDocument();
  });

  it("labels the expand control for keyboard and screen-reader use", () => {
    render(
      <TestCategoryFilter
        categories={makeChain(2)}
        selected="all"
        onSelect={() => {}}
      />,
    );
    const toggle = screen.getByRole("button", { name: /collapse pyps/i });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });
});
