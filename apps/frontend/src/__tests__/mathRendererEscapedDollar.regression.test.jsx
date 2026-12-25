import React from "react";
import { describe, it, expect } from "vitest";
import { render, waitFor } from "@testing-library/react";
import MathRenderer from "../shared/components/MathRenderer.jsx";

describe("MathRenderer regression: escaped dollar after literal backslash (\\\\\\$)", () => {
  it("renders adjacent $x+1$ as KaTeX when preceded by \\\\\\$ (literal backslash + escaped dollar)", async () => {
    const { container } = render(
      <MathRenderer text={"Path \\\\\\$ and $x+1$"} />,
    );

    await waitFor(() => {
      expect(container.querySelectorAll(".katex").length).toBe(1);
    });
    expect(container.textContent).not.toContain("$x+1$");
  });
});
