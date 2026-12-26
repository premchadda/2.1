import { describe, it, expect, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

vi.mock("../../lib/sanitizeHtml", () => {
  const sanitizeHtml = (input) => {
    if (input == null) return "";
    const str = String(input);
    if (typeof DOMParser === "undefined") return str;
    const doc = new DOMParser().parseFromString(str, "text/html");
    for (const bad of doc.querySelectorAll(
      "script, style, iframe, object, embed",
    )) {
      bad.remove();
    }
    for (const el of doc.body.querySelectorAll("*")) {
      if (!el.classList?.contains("katex") && !el.closest?.(".katex")) {
        el.removeAttribute("style");
      }
      for (const attr of [...el.attributes]) {
        if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
      }
    }
    return doc.body.innerHTML;
  };
  return { default: sanitizeHtml, sanitizeHtml };
});

import MathRenderer from "../MathRenderer";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ADMIN_ROOT = path.resolve(__dirname, "../../../..");

describe("M3 Acceptance (Admin Panel): MathRenderer escaped dollar and .exp-* CSS", () => {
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

  it("renders real math $x^2$ with KaTeX while keeping escaped \\$ literal in mixed text", async () => {
    const { container } = render(
      <MathRenderer text={"Cipher 5\\$#%&1 and $x^2$"} />,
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
    await waitFor(
      () => {
        expect(tripleBackslash.textContent).toContain("$#%&1");
      },
      { timeout: 3000 },
    );
    expect(tripleBackslash.querySelector(".katex")).toBeNull();
    expect(tripleBackslash.querySelector(".katex-error")).toBeNull();

    const { container: currency } = render(
      <MathRenderer text={"$5 and $10"} />,
    );
    await waitFor(
      () => {
        expect(currency.textContent).toContain("$5 and $10");
      },
      { timeout: 3000 },
    );
    expect(currency.querySelector(".katex")).toBeNull();
    expect(currency.querySelector(".katex-error")).toBeNull();
  });

  it("renders structured .exp-steps ul > li and .exp-fig-box HTML cleanly", async () => {
    const html =
      '<div class="exp-concept">Core rule</div>' +
      '<div class="exp-fig-box">Diagram note</div>' +
      '<div class="exp-steps"><ul><li>Step one</li><li>Step two</li></ul></div>' +
      '<div class="exp-conclusion">Done</div>';
    const { container } = render(<MathRenderer text={html} />);
    await waitFor(
      () => {
        const items = container.querySelectorAll(".exp-steps ul li");
        expect(items.length).toBe(2);
        expect(items[0].textContent).toBe("Step one");
        expect(container.querySelector(".exp-fig-box")?.textContent).toBe(
          "Diagram note",
        );
      },
      { timeout: 3000 },
    );
  });

  it("updates the rendered question on prop changes and preserves plain text", async () => {
    const { container, rerender } = render(<MathRenderer text="पुराना $x^2$" />);
    await waitFor(() => expect(container.querySelector(".katex")).not.toBeNull());
    rerender(<MathRenderer text="नया प्रश्न" />);
    expect(container.textContent).toBe("नया प्रश्न");
    expect(container.querySelector(".katex")).toBeNull();
    rerender(<MathRenderer text={'<strong>safe</strong><img src="x" onerror="bad()"><script>bad()</script>'} />);
    expect(container.querySelector("strong")?.textContent).toBe("safe");
    expect(container.querySelector("script,[onerror]")).toBeNull();
  });

  it("loads the shared stylesheet containing .exp-steps and .exp-fig-box rules", () => {
    const appCss = fs.readFileSync(
      path.join(ADMIN_ROOT, "src/styles/index.css"),
      "utf8",
    );
    expect(appCss).toMatch(
      /@import\s+["']@trstprep\/shared-config\/src\/shared\.css["']/,
    );
    const main = fs.readFileSync(path.join(ADMIN_ROOT, "src/main.jsx"), "utf8");
    expect(main).toContain('import "./styles/index.css";');
    const css = fs.readFileSync(
      path.join(ADMIN_ROOT, "../../packages/shared-config/src/shared.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.exp-steps\s+ul[^{]*\{[^}]*list-style-type\s*:\s*disc/,
    );
    expect(css).toMatch(/\.exp-fig-box\b[^{]*\{[^}]*text-align\s*:\s*center/);
  });
});
