import { describe, it, expect } from "vitest";
import sanitizeHtml from "../shared/lib/sanitizeHtml";

describe("question formatting sanitizer", () => {
  it("keeps underline, highlight and strikethrough markup", () => {
    const out = sanitizeHtml(
      "<p><u>under</u> <mark>marked</mark> <s>gone</s></p>",
    );
    expect(out).toContain("<u>under</u>");
    expect(out).toContain("<mark>marked</mark>");
    expect(out).toContain("<s>gone</s>");
  });

  it("keeps table span attributes", () => {
    const out = sanitizeHtml(
      '<table><tr><td colspan="2" rowspan="1">cell</td></tr></table>',
    );
    expect(out).toContain('colspan="2"');
    expect(out).toContain('rowspan="1"');
  });

  it("FE-01: preserves leading text and nested spans without leaking an unclosed <span>", () => {
    expect(sanitizeHtml("Hello world")).toBe("Hello world");
    expect(sanitizeHtml("2 + 2 = 4")).toBe("2 + 2 = 4");
    expect(sanitizeHtml("Intro <p>Body</p>")).toBe("Intro <p>Body</p>");
    expect(sanitizeHtml("A <span>B</span> C")).toBe("A <span>B</span> C");
  });

  it("FE-02: strips UI-redressing CSS on class=katex while preserving valid KaTeX layout styles", () => {
    const overlay = sanitizeHtml(
      '<div class="katex" style="position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:9999;background:red">Fake Login</div>',
    );
    expect(overlay).not.toContain("position:fixed");
    expect(overlay).not.toContain("z-index");
    expect(overlay).not.toContain("background");
    expect(overlay).not.toContain("100vw");
    expect(overlay).not.toContain("100vh");

    const legit = sanitizeHtml(
      '<span class="katex"><span class="vlist" style="height:2.1408em;vertical-align:-0.7693em;position:relative"><span class="frac-line" style="border-bottom-width:0.04em"></span></span></span>',
    );
    expect(legit).toContain("height:2.1408em");
    expect(legit).toContain("vertical-align:-0.7693em");
    expect(legit).toContain("position:relative");
    expect(legit).toContain("border-bottom-width:0.04em");
  });
});
