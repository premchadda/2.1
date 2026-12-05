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
});
