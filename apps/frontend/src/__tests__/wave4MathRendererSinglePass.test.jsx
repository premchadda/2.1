import { describe, it, expect } from "vitest";
import { render, waitFor } from "@testing-library/react";
import MathRenderer from "../shared/components/MathRenderer.jsx";

describe("wave4 KaTeX generated markup isolation", () => {
  it("keeps a delimited fraction to exactly one render and preserves original annotation", async () => {
    const { container } = render(
      <MathRenderer text={"प्रश्न $x^2+\\frac{2}{3}$"} />,
    );
    await waitFor(
      () => expect(container.querySelector(".katex")).not.toBeNull(),
      { timeout: 3000 },
    );
    expect(container.querySelectorAll(".katex")).toHaveLength(1);
    expect(container.querySelector("annotation")?.textContent).toBe(
      "x^2+\\frac{2}{3}",
    );
  });
  it("renders explicit and standalone formulas separately without marker collision", async () => {
    const { container } = render(
      <MathRenderer text={"<!--trst-math:0--> सवाल $x^2$ और \\frac{1}{2}"} />,
    );
    await waitFor(
      () => expect(container.querySelectorAll(".katex")).toHaveLength(2),
      { timeout: 3000 },
    );
    expect(container.querySelectorAll(".katex-error")).toHaveLength(0);
    expect(container.querySelector("annotation")?.textContent).toBe("x^2");
  });
});
