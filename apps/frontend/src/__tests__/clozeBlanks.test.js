import { describe, it, expect } from "vitest";
import {
  extractClozeBlankKeys,
  nextClozeBlankKey,
  renderClozeBlanks,
} from "@trstprep/shared-config";

describe("clozeBlanks", () => {
  it("extracts ordered unique blank keys", () => {
    expect(
      extractClozeBlankKeys("A {{blank:2}} B {{blank:1}} C {{blank:2}}"),
    ).toEqual(["2", "1"]);
    expect(extractClozeBlankKeys("no blanks")).toEqual([]);
    expect(extractClozeBlankKeys(null)).toEqual([]);
  });

  it("computes the next blank key", () => {
    expect(nextClozeBlankKey("")).toBe(1);
    expect(nextClozeBlankKey("{{blank:3}} {{blank:7}}")).toBe(8);
  });

  it("renders tokens as blank spans", () => {
    const html = renderClozeBlanks("Choose {{blank:1}} for this");
    expect(html).toContain('class="cloze-blank"');
    expect(html).toContain('data-blank="1"');
    expect(html).not.toContain("{{blank:1}}");
  });
});
