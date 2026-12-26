import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import SeriesDrillGrid from "../components/SeriesDrillGrid";
import { useSeriesPagination } from "../components/useSeriesPagination";
const records = Array.from({ length: 100 }, (_, i) => ({
  id: i + 1,
  title: `Fixture series ${i + 1}`,
}));
function Harness({ onSelect }) {
  const [scope, setScope] = useState("all");
  const [selected, setSelected] = useState(null);
  const items = scope === "all" ? records : records.slice(0, 5);
  const pagination = useSeriesPagination(items, scope);
  return (
    <>
      <button onClick={() => setScope("short")}>Filter</button>
      <button onClick={() => setScope("all")}>All</button>
      {selected ? (
        <button onClick={() => setSelected(null)}>Back</button>
      ) : (
        <SeriesDrillGrid
          seriesList={items}
          pagination={pagination}
          onSelectSeries={(row) => {
            onSelect(row);
            setSelected(row);
          }}
        />
      )}
    </>
  );
}
it("bounds native drill cards, navigates all pages, retains drill page and resets filter scope", () => {
  const onSelect = vi.fn();
  render(<Harness onSelect={onSelect} />);
  expect(
    screen.getAllByRole("button", { name: /Fixture series/ }),
  ).toHaveLength(20);
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  const row = screen.getByRole("button", { name: /Fixture series 21\b/ });
  row.focus();
  fireEvent.keyDown(row, { key: "Enter" });
  expect(onSelect).toHaveBeenCalledWith(records[20]);
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(
    screen.getByRole("button", { name: /Fixture series 21\b/ }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Last page" }));
  expect(
    screen.getByRole("button", { name: /Fixture series 100\b/ }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  expect(
    screen.getAllByRole("button", { name: /Fixture series/ }),
  ).toHaveLength(5);
  fireEvent.click(screen.getByRole("button", { name: "All" }));
  expect(
    screen.getAllByRole("button", { name: /Fixture series/ }),
  ).toHaveLength(20);
  expect(
    screen.getByRole("button", { name: /Fixture series 1\b/ }),
  ).toBeVisible();
});
