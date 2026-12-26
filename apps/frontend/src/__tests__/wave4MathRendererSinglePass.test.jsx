import { describe, it, expect } from "vitest";
import { useLayoutEffect, useRef } from "react";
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
  it("never commits prior question text under the next question before passive effects", async () => {
    const commits = [];
    function Probe({ text }) {
      const ref = useRef(null);
      useLayoutEffect(() => {
        commits.push(ref.current.textContent);
      }, [text]);
      return (
        <div ref={ref}>
          <MathRenderer text={text} />
        </div>
      );
    }
    const { rerender, container } = render(<Probe text="Question old $x^2$" />);
    await waitFor(() =>
      expect(container.querySelector(".katex")).not.toBeNull(),
    );
    rerender(<Probe text="New question हिंदी" />);
    expect(commits.at(-1)).toBe("New question हिंदी");
    expect(container.querySelector(".katex")).toBeNull();
    rerender(<Probe text="Another $y^2$" />);
    expect(commits.at(-1)).toContain("Another");
    expect(commits.at(-1)).not.toContain("New question");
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
