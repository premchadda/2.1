import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import PassagePanel from "../shared/components/PassagePanel";

describe("PassagePanel shared comprehension rendering", () => {
  it("renders the complete passage for each of five independent questions", () => {
    const passage =
      "<p>River conservation requires coordinated water management.</p>";

    for (let questionNumber = 1; questionNumber <= 5; questionNumber++) {
      const { unmount } = render(
        <PassagePanel
          passage={passage}
          passageHi="<p>नदी संरक्षण के लिए समन्वित जल प्रबंधन आवश्यक है।</p>"
          title={`Comprehension passage - question ${questionNumber}`}
          language="en"
        />,
      );
      expect(screen.getByRole("region", { name: "Passage" })).toBeTruthy();
      expect(
        screen.getByText(/River conservation requires coordinated/),
      ).toBeTruthy();
      unmount();
    }
  });

  it("renders the Hindi passage and preserves language-specific content", () => {
    render(
      <PassagePanel
        passage="<p>English passage</p>"
        passageHi="<p>हिंदी गद्यांश</p>"
        language="hi"
      />,
    );
    expect(screen.getByText("हिंदी गद्यांश")).toBeTruthy();
  });
});
