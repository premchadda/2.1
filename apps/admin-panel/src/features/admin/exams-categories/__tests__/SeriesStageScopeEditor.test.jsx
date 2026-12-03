import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import SeriesStageScopeEditor from "../components/SeriesStageScopeEditor";

function EditorFixture() {
  const [value, setValue] = useState(null);
  return (
    <>
      <SeriesStageScopeEditor
        value={value}
        onChange={setValue}
        series={[{ id: 4, _id: "series-public-id", title: "Mock Series" }]}
        stages={[{ id: 8, _id: "stage-public-id", name: "Prelims" }]}
      />
      <output>{JSON.stringify(value)}</output>
    </>
  );
}

it("adds exact pairs with numeric IDs and distinguishes a disabled category from the legacy mode", () => {
  render(<EditorFixture />);
  expect(screen.getByRole("status")).toHaveTextContent("null");

  const toggle = screen.getByRole("checkbox", {
    name: "Restrict to exact series and stage pairs",
  });
  fireEvent.click(toggle);
  expect(screen.getByRole("status")).toHaveTextContent("[]");
  expect(
    screen.getByText(/unavailable for test assignment/),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByRole("combobox", { name: "Pair series" }), {
    target: { value: "4" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: "Pair stage" }), {
    target: { value: "8" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add pair" }));
  expect(screen.getByRole("status")).toHaveTextContent(
    '[{"seriesId":4,"stageId":8}]',
  );

  fireEvent.change(screen.getByRole("combobox", { name: "Pair stage" }), {
    target: { value: "8" },
  });
  expect(screen.getByRole("button", { name: "Add pair" })).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Mock Series / Prelims" }),
  );
  expect(screen.getByRole("status")).toHaveTextContent("[]");

  fireEvent.click(toggle);
  expect(screen.getByRole("status")).toHaveTextContent("null");
});
