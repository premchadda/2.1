import { describe, it, expect } from "vitest";
import { render, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import MathRenderer from "../shared/components/MathRenderer";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, "../..");

describe("M3 Acceptance (Frontend): MathRenderer escaped dollar, .exp-* CSS, and Devanagari font", () => {
  it.each([
    { input: "5\\$#%&1", expectedText: "5$#%&1" },
    { input: "A \\$ B", expectedText: "A $ B" },
    { input: "X \\$ Y", expectedText: "X $ Y" },
    { input: "@2#4\\$8", expectedText: "@2#4$8" },
    { input: "Z9\\$", expectedText: "Z9$" },
  ])(
    "renders escaped \\$ in '$input' as literal '$' without KaTeX errors",
    async ({ input, expectedText }) => {
      const { container } = render(<MathRenderer text={input} />);
      await waitFor(() => {
        expect(container.textContent).toContain(expectedText);
      });
      expect(container.textContent).not.toContain("\\$");
      expect(container.querySelector(".katex-error")).toBeNull();
    },
  );

  it("renders real math $x^2 + 1$ with KaTeX while keeping escaped \\$ literal in mixed text", async () => {
    const { container } = render(
      <MathRenderer text={"Cipher 5\\$#%&1 and equation $x^2 + 1$"} />,
    );
    await waitFor(
      () => {
        expect(container.querySelector(".katex")).not.toBeNull();
        expect(container.textContent).toContain("5$#%&1");
      },
      { timeout: 3000 },
    );
    expect(container.textContent).not.toContain("\\$");
    expect(container.querySelector(".katex-error")).toBeNull();
  });

  it("handles escaped backslash + dollar edges (\\\\$x^2$, 5\\\\\\$#%&1) and currency prose ($5 and $10)", async () => {
    const { container: mathAfterBackslash } = render(
      <MathRenderer text={"Line \\\\$x^2$"} />,
    );
    await waitFor(
      () => {
        expect(mathAfterBackslash.querySelector(".katex")).not.toBeNull();
      },
      { timeout: 3000 },
    );
    expect(mathAfterBackslash.querySelector(".katex-error")).toBeNull();

    const { container: tripleBackslash } = render(
      <MathRenderer text={"5\\\\\\$#%&1"} />,
    );
    await waitFor(() => {
      expect(tripleBackslash.textContent).toContain("$#%&1");
    });
    expect(tripleBackslash.querySelector(".katex")).toBeNull();
    expect(tripleBackslash.querySelector(".katex-error")).toBeNull();

    const { container: currency } = render(
      <MathRenderer text={"Prices are $5 and $10 today"} />,
    );
    await waitFor(() => {
      expect(currency.textContent).toContain("$5 and $10");
    });
    expect(currency.querySelector(".katex")).toBeNull();
    expect(currency.querySelector(".katex-error")).toBeNull();
  });

  it("preserves structured .exp-steps ul > li and .exp-fig-box markup cleanly without inline styles", async () => {
    const html =
      '<div class="exp-concept">Core rule</div>' +
      '<div class="exp-fig-box">Diagram note</div>' +
      '<div class="exp-steps"><ul><li>Step one</li><li>Step two</li></ul></div>' +
      '<div class="exp-conclusion">Result</div>';
    const { container } = render(<MathRenderer text={html} />);
    await waitFor(() => {
      const items = container.querySelectorAll(".exp-steps ul li");
      expect(items.length).toBe(2);
      expect(items[0].textContent).toBe("Step one");
      expect(items[1].textContent).toBe("Step two");
      expect(container.querySelector(".exp-fig-box")?.textContent).toBe(
        "Diagram note",
      );
    });
    expect(
      container.querySelector(".exp-steps ul")?.getAttribute("style"),
    ).toBeNull();
    expect(
      container.querySelector(".exp-fig-box")?.getAttribute("style"),
    ).toBeNull();
  });

  it("loads the shared stylesheet containing .exp-steps and .exp-fig-box rules", () => {
    const appCss = fs.readFileSync(
      path.join(FRONTEND_ROOT, "src/styles/components.css"),
      "utf8",
    );
    expect(appCss).toMatch(
      /@import\s+["']@trstprep\/shared-config\/src\/shared\.css["']/,
    );
    const main = fs.readFileSync(
      path.join(FRONTEND_ROOT, "src/main.jsx"),
      "utf8",
    );
    expect(main).toContain('import "./styles/components.css";');
    const css = fs.readFileSync(
      path.join(FRONTEND_ROOT, "../../packages/shared-config/src/shared.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.exp-steps\s+ul[^{]*\{[^}]*list-style-type\s*:\s*disc/,
    );
    expect(css).toMatch(/\.exp-fig-box\b[^{]*\{[^}]*text-align\s*:\s*center/);
  });

  it("installs and wires @fontsource-variable/noto-sans-devanagari", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(FRONTEND_ROOT, "package.json"), "utf8"),
    );
    expect(
      pkg.dependencies?.["@fontsource-variable/noto-sans-devanagari"],
    ).toBeDefined();

    const mainJsx = fs.readFileSync(
      path.join(FRONTEND_ROOT, "src/main.jsx"),
      "utf8",
    );
    expect(mainJsx).toContain("@fontsource-variable/noto-sans-devanagari");

    const indexCss = fs.readFileSync(
      path.join(FRONTEND_ROOT, "src/styles/index.css"),
      "utf8",
    );
    expect(indexCss).toContain("Noto Sans Devanagari Variable");

    const tailwindCfg = fs.readFileSync(
      path.join(FRONTEND_ROOT, "tailwind.config.js"),
      "utf8",
    );
    expect(tailwindCfg).toContain("Noto Sans Devanagari Variable");
  });
});
