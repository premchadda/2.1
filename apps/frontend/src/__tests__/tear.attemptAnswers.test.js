import { describe, expect } from "vitest";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";
import { mapQuestionToFrontend } from "../shared/types/index.js";
import {
  matchesTypedAnswer,
  serializeAttemptAnswers,
} from "../shared/utils/attemptAnswers.js";

describe("Tear PBT — Frontend Attempt Answer Serialization", () => {
  propTest(
    "serializeAttemptAnswers drops empty MSQ/string entries and preserves answered indices",
    property(
      gen.int({ min: 1, max: 5 }),
      gen.array(gen.constantFrom(undefined, null, "", -1, 0, 1, 2), {
        minLength: 5,
        maxLength: 5,
      }),
      (count, rawAnswers) => {
        const questions = Array.from({ length: count }, (_, idx) =>
          mapQuestionToFrontend({
            id: idx + 1,
            question_type: "single_correct",
            question_number: idx + 1,
            optionIds: [`opt-${idx}-a`, `opt-${idx}-b`, `opt-${idx}-c`],
          }),
        );
        const answerMap = {};
        for (let i = 0; i < count; i++) {
          if (rawAnswers[i] !== undefined) {
            answerMap[i] = rawAnswers[i];
          }
        }
        const before = structuredClone(answerMap);
        const serialized = serializeAttemptAnswers(questions, answerMap);

        // Input map must never be mutated.
        expect(answerMap).toEqual(before);

        for (const entry of serialized) {
          expect(entry.selectedOption).not.toBe("");
          expect(entry.selectedOption).not.toBeNull();
          expect(entry.selectedOption).not.toBeUndefined();
          expect(entry.questionIndex).toBeGreaterThanOrEqual(0);
          expect(entry.questionIndex).toBeLessThan(count);
          expect(entry.selectedOptionId).toBe(
            questions[entry.questionIndex].optionIds[entry.selectedOption],
          );
        }

        // Serialization must be deterministic across repeated calls.
        expect(serializeAttemptAnswers(questions, answerMap)).toEqual(
          serialized,
        );
      },
    ),
  );

  propTest(
    "serializeAttemptAnswers preserves MSQ option identity ordering",
    property(
      gen.uniqueArray(gen.int({ min: 0, max: 3 }), {
        minLength: 1,
        maxLength: 4,
      }),
      (indices) => {
        const questions = [
          mapQuestionToFrontend({
            id: 99,
            question_type: "multiple_correct",
            optionIds: ["a", "b", "c", "d"],
          }),
        ];
        const serialized = serializeAttemptAnswers(questions, { 0: indices });
        expect(serialized).toHaveLength(1);
        expect(serialized[0].selectedOption).toEqual(indices);
        expect(serialized[0].selectedOptionIds).toEqual(
          indices.map((i) => questions[0].optionIds[i]),
        );
      },
    ),
  );

  propTest(
    "matchesTypedAnswer handles true/false booleans consistently",
    property(gen.bool(), gen.bool(), (selected, expected) => {
      const key = expected ? 1 : 0;
      expect(matchesTypedAnswer({ type: "true-false" }, selected, key)).toBe(
        selected === expected,
      );
    }),
  );
});
