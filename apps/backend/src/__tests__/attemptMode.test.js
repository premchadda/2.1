import { describe, expect, it } from "@jest/globals";
import { isAdaptiveAttempt } from "../modules/attempts/attemptMode.js";

describe("isolated assessment modes", () => {
  it.each([true, "true"])(
    "recognizes new adaptive attempts (%s)",
    (adaptiveSession) => {
      expect(isAdaptiveAttempt({ metadata: { adaptiveSession } })).toBe(true);
    },
  );
  it("recognizes legacy serialized adaptive history", () => {
    expect(
      isAdaptiveAttempt({
        metadata: JSON.stringify({
          startingDifficulty: "medium",
          questionHistory: [],
          difficultyHistory: [],
        }),
      }),
    ).toBe(true);
  });
  it.each([
    {},
    { adaptiveSession: false },
    { questionHistory: [] },
    { sectionStarts: {} },
  ])("does not block unrelated standard metadata", (metadata) =>
    expect(isAdaptiveAttempt({ metadata })).toBe(false),
  );
});
