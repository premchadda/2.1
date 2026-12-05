import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CascadingCategorySelect } from "../components/TestFormModal";

const ROOT = { id: "root", name: "Mock Tests", parentId: null };

const makeChain = (depth, prefix = "cat") =>
  Array.from({ length: depth }, (_, i) => {
    const level = i + 1;
    return {
      id: `${prefix}-${level}`,
      name: `${prefix.toUpperCase()} Level ${level}`,
      parentId: level === 1 ? "root" : `${prefix}-${level - 1}`,
    };
  });

const renderCascade = (props = {}) => {
  const onChange = props.onChange ?? vi.fn();
  const utils = render(
    <CascadingCategorySelect
      allSubCategories={[]}
      flatTestCategories={[]}
      value=""
      onChange={onChange}
      {...props}
    />,
  );
  return { ...utils, onChange };
};

describe("CascadingCategorySelect", () => {
  it("renders one select per level for a 6-level branch", () => {
    const chain = makeChain(6);
    renderCascade({
      allSubCategories: chain,
      flatTestCategories: [ROOT, ...chain],
      value: "cat-6",
    });

    expect(screen.getAllByRole("combobox")).toHaveLength(6);
    expect(screen.getByLabelText("Subcategory level 6")).toHaveValue("cat-6");
    expect(
      screen.getByText(
        "✓ Mock Tests / CAT Level 1 / CAT Level 2 / CAT Level 3 / CAT Level 4 / CAT Level 5 / CAT Level 6",
      ),
    ).toBeInTheDocument();
  });

  it("caps the cascade at 10 levels", () => {
    const chain = makeChain(14);
    renderCascade({
      allSubCategories: chain,
      flatTestCategories: [ROOT, ...chain],
      value: "cat-12",
    });

    const selects = screen.getAllByRole("combobox");
    expect(selects).toHaveLength(10);
    expect(screen.getByLabelText("Subcategory level 10")).toHaveValue("cat-10");
    expect(
      screen.queryByLabelText("Subcategory level 11"),
    ).not.toBeInTheDocument();
  });

  it("resets deeper levels when a parent is selected", async () => {
    const user = userEvent.setup();
    const chainA = makeChain(4, "a");
    const chainB = makeChain(2, "b");
    const all = [...chainA, ...chainB];
    const flat = [ROOT, ...all];
    const onChange = vi.fn();
    const { rerender } = renderCascade({
      allSubCategories: all,
      flatTestCategories: flat,
      value: "a-4",
      onChange,
    });

    expect(screen.getAllByRole("combobox")).toHaveLength(4);

    await user.selectOptions(
      screen.getByLabelText("Subcategory level 1"),
      "b-1",
    );
    expect(onChange).toHaveBeenCalledWith("b-1");

    rerender(
      <CascadingCategorySelect
        allSubCategories={all}
        flatTestCategories={flat}
        value="b-1"
        onChange={onChange}
      />,
    );

    expect(screen.getAllByRole("combobox")).toHaveLength(2);
    expect(
      screen.queryByLabelText("Subcategory level 3"),
    ).not.toBeInTheDocument();
  });

  it("clears levels below a newly selected node", async () => {
    const user = userEvent.setup();
    const catalog = [
      { id: "a-1", name: "A1", parentId: "root" },
      { id: "a-2", name: "A2", parentId: "a-1" },
      { id: "a-2b", name: "A2b", parentId: "a-1" },
      { id: "a-3", name: "A3", parentId: "a-2" },
      { id: "a-4", name: "A4", parentId: "a-3" },
      { id: "a-3b", name: "A3b", parentId: "a-2b" },
    ];
    const onChange = vi.fn();
    const { rerender } = renderCascade({
      allSubCategories: catalog,
      flatTestCategories: [ROOT, ...catalog],
      value: "a-4",
      onChange,
    });

    expect(screen.getAllByRole("combobox")).toHaveLength(4);

    await user.selectOptions(
      screen.getByLabelText("Subcategory level 2"),
      "a-2b",
    );
    expect(onChange).toHaveBeenCalledWith("a-2b");

    rerender(
      <CascadingCategorySelect
        allSubCategories={catalog}
        flatTestCategories={[ROOT, ...catalog]}
        value="a-2b"
        onChange={onChange}
      />,
    );

    expect(screen.getAllByRole("combobox")).toHaveLength(3);
    expect(
      screen.queryByLabelText("Subcategory level 4"),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Subcategory level 3")).toHaveDisplayValue(
      "-- Select Subcategory (Level 3) --",
    );
    expect(screen.getByText("A3b")).toBeInTheDocument();
  });

  it("emits the deepest selected id and falls back to the parent when cleared", async () => {
    const user = userEvent.setup();
    const chain = makeChain(3);
    const flat = [ROOT, ...chain];
    const onChange = vi.fn();
    const { rerender } = renderCascade({
      allSubCategories: chain,
      flatTestCategories: flat,
      value: "",
      onChange,
    });

    await user.selectOptions(
      screen.getByLabelText("Subcategory level 1"),
      "cat-1",
    );
    expect(onChange).toHaveBeenLastCalledWith("cat-1");

    rerender(
      <CascadingCategorySelect
        allSubCategories={chain}
        flatTestCategories={flat}
        value="cat-1"
        onChange={onChange}
      />,
    );

    await user.selectOptions(
      screen.getByLabelText("Subcategory level 2"),
      "cat-2",
    );
    expect(onChange).toHaveBeenLastCalledWith("cat-2");

    rerender(
      <CascadingCategorySelect
        allSubCategories={chain}
        flatTestCategories={flat}
        value="cat-2"
        onChange={onChange}
      />,
    );

    await user.selectOptions(screen.getByLabelText("Subcategory level 2"), "");
    expect(onChange).toHaveBeenLastCalledWith("cat-1");
  });

  it("guards against parent cycles", () => {
    const cyclic = [
      { id: "cycle-a", name: "Cycle A", parentId: "cycle-b" },
      { id: "cycle-b", name: "Cycle B", parentId: "cycle-a" },
    ];

    renderCascade({
      allSubCategories: cyclic,
      flatTestCategories: cyclic,
      value: "cycle-a",
    });

    const selects = screen.getAllByRole("combobox");
    expect(selects.length).toBeGreaterThan(0);
    expect(selects.length).toBeLessThanOrEqual(10);
  });
});
