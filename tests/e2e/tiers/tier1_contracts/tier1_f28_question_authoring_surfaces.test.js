/**
 * tests/e2e/tiers/tier1_contracts/tier1_f28_question_authoring_surfaces.test.js
 * Feature F28: Shared question surfaces (passage, directions, cloze blanks)
 * render identically in the headless DOM at mobile and desktop widths.
 */

import { describe, test, expect } from "../../harness/testContext.js";
import { DomEnvironment, screen } from "../../harness/domTester.js";
import PassagePanel from "../../../../apps/frontend/src/shared/components/PassagePanel.jsx";
import QuestionDirections from "../../../../apps/frontend/src/shared/components/QuestionDirections.jsx";

const setViewport = (env, width) => {
  Object.defineProperty(env.window, "innerWidth", {
    value: width,
    configurable: true,
  });
  env.window.dispatchEvent(new env.window.Event("resize"));
};

describe("Tier 1 - Feature F28: Shared question authoring surfaces", () => {
  test("T1.F28.01: PassagePanel renders cloze blanks and Hindi passage at mobile width", async () => {
    const env = new DomEnvironment();
    await env.init();
    setViewport(env, 375);

    await env.mount(PassagePanel, {
      passage: "The quick {{blank:1}} fox jumps over {{blank:2}} dogs.",
      passageHi: "तेज़ {{blank:1}} लोमड़ी कूदती है।",
      language: "hi",
      title: "Passage 1",
      defaultOpen: true,
    });

    expect(screen.getByText(/तेज़/)).toBeDefined();
    expect(env.document.body.innerHTML).toContain("cloze-blank");
    expect(env.document.body.innerHTML).toContain('data-blank="1"');
    env.cleanup();
  });

  test("T1.F28.02: PassagePanel renders English content at desktop width", async () => {
    const env = new DomEnvironment();
    await env.init();
    setViewport(env, 1280);

    await env.mount(PassagePanel, {
      passage: "The quick {{blank:1}} fox jumps over the lazy dog.",
      passageHi: "हिंदी संस्करण",
      language: "en",
      title: "Passage 1",
      defaultOpen: true,
    });

    expect(screen.getByText(/quick/)).toBeDefined();
    expect(screen.getByText(/\(1\)/)).toBeDefined();
    env.cleanup();
  });

  test("T1.F28.03: QuestionDirections shows Hindi label and content in Hindi mode", async () => {
    const env = new DomEnvironment();
    await env.init();
    setViewport(env, 375);

    await env.mount(QuestionDirections, {
      directions: "Choose the correct option.",
      directionsHi: "सही विकल्प चुनें।",
      language: "hi",
    });

    expect(screen.getByText(/निर्देश/)).toBeDefined();
    expect(screen.getByText(/सही विकल्प चुनें/)).toBeDefined();
    env.cleanup();
  });

  test("T1.F28.04: QuestionDirections renders nothing without directions", async () => {
    const env = new DomEnvironment();
    await env.init();

    await env.mount(QuestionDirections, {
      directions: null,
      directionsHi: null,
      language: "en",
    });

    expect(screen.queryByText(/Directions/)).toBeNull();
    env.cleanup();
  });
});
