import { describe, it, expect } from "@jest/globals";
import {
  maybeSanitize,
  sanitizeHtml,
  sanitizeMathHtml,
} from "../middleware/htmlSanitizer.js";

describe("authoring formatting in sanitizers", () => {
  it("keeps underline, highlight, strikethrough and table spans", () => {
    const out = sanitizeHtml(
      "<p><u>u</u> <mark>m</mark> <s>s</s></p>" +
        '<table><tr><td colspan="2">c</td></tr></table>',
    );
    expect(out).toContain("<u>u</u>");
    expect(out).toContain("<mark>m</mark>");
    expect(out).toContain("<s>s</s>");
    expect(out).toContain('colspan="2"');
  });

  it("keeps formatting in the math variant too", () => {
    const out = sanitizeMathHtml("<p><u>u</u> <mark>m</mark></p>");
    expect(out).toContain("<u>u</u>");
    expect(out).toContain("<mark>m</mark>");
  });

  it("still strips scripts, handlers, styles and javascript URLs", () => {
    const out = sanitizeHtml(
      '<p onclick="evil()">x</p><script>alert(1)</script>' +
        '<a href="javascript:alert(1)">y</a><span style="color:red">z</span>',
    );
    expect(out).not.toContain("<script");
    expect(out).not.toContain("onclick");
    expect(out).not.toContain("javascript:");
    expect(out).not.toContain("style=");
    expect(out).toContain("x");
    expect(out).toContain("z");
  });

  it("leaves plain math text untouched", () => {
    expect(maybeSanitize("if x < y then y")).toBe("if x < y then y");
  });
});
