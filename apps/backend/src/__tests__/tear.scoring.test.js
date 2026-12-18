import { describe, expect } from "@jest/globals";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/jest";
import {
  normalizeScorerOption,
  resolveNegativeMarking,
  resolveQuestionMarks,
  scoreMcqAnswer,
  scoreQuestionAnswer,
  normalizeBooleanResponse,
} from "../shared/utils/scoreAttempt.js";

const OPTION_INDEX = gen.int({ min: 0, max: 5 });
const POSITIVE_MARKS = gen.constantFrom(1, 2, 3, 4, 5, 10);
const NEGATIVE_MARKS = gen.constantFrom(0, 0.25, 0.33, 0.5, 1, 1.5);
const LETTER_OPTION = gen.constantFrom(
  "A",
  "B",
  "C",
  "D",
  "E",
  "a",
  "b",
  "c",
  "d",
);

describe("Tear PBT — Calculation Accuracy (scoreAttempt)", () => {
  propTest(
    "normalizeScorerOption is idempotent for valid option indices and letters",
    property(gen.oneOf(OPTION_INDEX, LETTER_OPTION), (raw, cx) => {
      const once = normalizeScorerOption(raw);
      const twice = normalizeScorerOption(once);
      cx.collect(typeof raw === "number" ? "numeric" : "letter");
      expect(once).not.toBeNull();
      expect(twice).toEqual(once);
    }),
  );

  propTest(
    "normalizeScorerOption treats sentinel -1 and blank strings as null",
    property(
      gen.constantFrom(-1, "-1", " -1 ", "", "   ", null, undefined),
      (raw) => {
        expect(normalizeScorerOption(raw)).toBeNull();
      },
    ),
  );

  propTest(
    "scoreMcqAnswer exact match always awards +positive and flags correct",
    property(
      OPTION_INDEX,
      POSITIVE_MARKS,
      NEGATIVE_MARKS,
      (opt, positive, negative) => {
        const result = scoreMcqAnswer({
          selectedOption: opt,
          correctOption: opt,
          positive,
          negative,
        });
        expect(result.delta).toBe(positive);
        expect(result.correct).toBe(1);
        expect(result.wrong).toBe(0);
        expect(result.unattempted).toBe(0);
        expect(result.isCorrect).toBe(true);
        expect(result.isWrong).toBe(false);
      },
    ),
  );

  propTest(
    "scoreMcqAnswer mismatch always deducts -negative (or 0 when disabled) and never produces -0",
    property(
      OPTION_INDEX,
      OPTION_INDEX,
      POSITIVE_MARKS,
      NEGATIVE_MARKS,
      (selected, correct, positive, negative, cx) => {
        cx.assume(selected !== correct);
        cx.collect(negative === 0 ? "zero-neg" : "positive-neg");
        const result = scoreMcqAnswer({
          selectedOption: selected,
          correctOption: correct,
          positive,
          negative,
        });
        expect(Object.is(result.delta, -0)).toBe(false);
        expect(result.delta).toBe(negative === 0 ? 0 : -negative);
        expect(result.correct).toBe(0);
        expect(result.wrong).toBe(1);
        expect(result.unattempted).toBe(0);
        expect(result.isCorrect).toBe(false);
        expect(result.isWrong).toBe(true);
      },
    ),
  );

  propTest(
    "scoreMcqAnswer never penalizes missing answer key or unattempted sentinel",
    property(
      gen.oneOf(OPTION_INDEX, gen.constantFrom(-1, null, undefined)),
      gen.constantFrom(null, undefined, "", -1),
      POSITIVE_MARKS,
      NEGATIVE_MARKS,
      (selected, correct, positive, negative) => {
        const result = scoreMcqAnswer({
          selectedOption: selected,
          correctOption: correct,
          positive,
          negative,
        });
        expect(result.delta).toBe(0);
        expect(result.wrong).toBe(0);
        expect(result.unattempted).toBe(1);
      },
    ),
  );

  propTest(
    "scoreMcqAnswer MSQ order-invariance: permuting option ids produces identical score",
    property(
      gen.uniqueArray(gen.constantFrom("optA", "optB", "optC", "optD"), {
        minLength: 1,
        maxLength: 4,
      }),
      gen.uniqueArray(gen.constantFrom("optA", "optB", "optC", "optD"), {
        minLength: 1,
        maxLength: 4,
      }),
      POSITIVE_MARKS,
      NEGATIVE_MARKS,
      gen.bool(),
      (selectedIds, correctIds, positive, negative, allowPartial) => {
        const forward = scoreMcqAnswer({
          selectedOptionIds: selectedIds,
          correctOptionIds: correctIds,
          positive,
          negative,
          allowPartial,
        });
        const reversed = scoreMcqAnswer({
          selectedOptionIds: [...selectedIds].reverse(),
          correctOptionIds: [...correctIds].reverse(),
          positive,
          negative,
          allowPartial,
        });
        expect(reversed).toEqual(forward);
      },
    ),
  );

  propTest(
    "scoreMcqAnswer MSQ score delta is bounded within [-negative, positive]",
    property(
      gen.uniqueArray(gen.constantFrom("optA", "optB", "optC", "optD"), {
        minLength: 1,
        maxLength: 4,
      }),
      gen.uniqueArray(gen.constantFrom("optA", "optB", "optC", "optD"), {
        minLength: 1,
        maxLength: 4,
      }),
      POSITIVE_MARKS,
      NEGATIVE_MARKS,
      gen.bool(),
      (selectedIds, correctIds, positive, negative, allowPartial) => {
        const result = scoreMcqAnswer({
          selectedOptionIds: selectedIds,
          correctOptionIds: correctIds,
          positive,
          negative,
          allowPartial,
        });
        expect(result.delta).toBeGreaterThanOrEqual(-negative);
        expect(result.delta).toBeLessThanOrEqual(positive);
        expect(result.correct + result.wrong + result.unattempted).toBe(1);
      },
    ),
  );

  propTest(
    "resolveNegativeMarking never returns a negative number and false always yields 0",
    property(
      gen.oneOf(
        gen.constantFrom(
          false,
          true,
          0,
          -1,
          -0.5,
          0.25,
          0.5,
          "",
          null,
          undefined,
        ),
      ),
      gen.constantFrom(0, -2, 0.33, 0.5, undefined),
      (flag, explicit) => {
        const resolved = resolveNegativeMarking(
          { negativeMarking: flag, negativeMarks: explicit },
          0.5,
        );
        expect(resolved).toBeGreaterThanOrEqual(0);
        if (flag === false) {
          expect(resolved).toBe(0);
        }
      },
    ),
  );

  propTest(
    "resolveQuestionMarks respects explicit zero negativeMarks over test defaults",
    property(
      POSITIVE_MARKS,
      gen.constantFrom(0.25, 0.5, 1),
      (positive, testNeg) => {
        const marks = resolveQuestionMarks(
          { marks: positive, negativeMarks: 0 },
          { negativeMarks: testNeg },
        );
        expect(marks.positive).toBe(positive);
        expect(marks.negative).toBe(0);
      },
    ),
  );

  propTest(
    "scoreQuestionAnswer numeric equivalence: trailing zeros and leading plus score identically",
    property(
      gen.int({ min: -50, max: 50 }),
      gen.int({ min: 0, max: 99 }),
      POSITIVE_MARKS,
      NEGATIVE_MARKS,
      (whole, frac, positive, negative) => {
        const canonical = frac === 0 ? `${whole}` : `${whole}.${frac}`;
        const padded = frac === 0 ? `${whole}.000` : `${whole}.${frac}00`;
        const signed = whole >= 0 ? `+${padded}` : padded;
        const result = scoreQuestionAnswer({
          question: { question_type: "numeric" },
          selectedOption: signed,
          correctOption: canonical,
          positive,
          negative,
        });
        expect(result.isCorrect).toBe(true);
        expect(result.delta).toBe(positive);
      },
    ),
  );

  propTest(
    "normalizeBooleanResponse maps canonical boolean literals consistently",
    property(
      gen.constantFrom(
        true,
        false,
        "true",
        "false",
        "TRUE",
        "FALSE",
        "1",
        "0",
        1,
        0,
      ),
      (val) => {
        const norm = normalizeBooleanResponse(val);
        expect(typeof norm).toBe("boolean");
        const expected =
          val === true ||
          val === 1 ||
          String(val).trim().toLowerCase() === "true" ||
          String(val).trim().toLowerCase() === "1";
        expect(norm).toBe(expected);
      },
    ),
  );
});
