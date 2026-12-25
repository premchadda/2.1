import {
  scoreQuestionWithRule,
  scoreAttemptWithPattern,
  runNormalization,
  buildRescoreDiff,
} from "../modules/ranking/normalization.service.js";
import { ExamPatternSchema } from "../modules/ranking/examPattern.schema.js";

describe("Stage 2 adaptive scoring & normalization engine", () => {
  test("exact rational -1/3 marking eliminates 0.33 floating-point drift", () => {
    const rule = {
      positiveMark: { num: 1, den: 1 },
      negativeMark: { num: 1, den: 3 },
    };
    const r1 = scoreQuestionWithRule({ selected: "B", expected: "A" }, rule);
    const r2 = scoreQuestionWithRule({ selected: "C", expected: "A" }, rule);
    const r3 = scoreQuestionWithRule({ selected: "D", expected: "A" }, rule);
    // 3 wrong answers under -1/3 must equal EXACTLY -1.0000 (not -0.99!)
    const total = scoreAttemptWithPattern(
      [
        { sectionKey: "gs", selected: "B", expected: "A" },
        { sectionKey: "gs", selected: "C", expected: "A" },
        { sectionKey: "gs", selected: "D", expected: "A" },
      ],
      { sections: [{ key: "gs", label: "GS", ...rule }] },
    );
    expect(r1.delta).toEqual({ num: -1, den: 3 });
    expect(r2.delta).toEqual({ num: -1, den: 3 });
    expect(r3.delta).toEqual({ num: -1, den: 3 });
    expect(total.meritScore).toBe(-1);
    expect(total.meritRational).toEqual({ num: -1, den: 1 });
  });

  test("treats -1, null, empty, and undefined as skipped (no penalty)", () => {
    const rule = { positiveMark: 2, negativeMark: 0.5 };
    for (const sel of [-1, null, undefined, "", []]) {
      expect(
        scoreQuestionWithRule({ selected: sel, expected: 1 }, rule),
      ).toEqual({
        status: "skipped",
        delta: { num: 0, den: 1 },
      });
    }
  });

  test("caps optional-N-of-M sections & excludes qualifying section from merit total", () => {
    const pattern = {
      sections: [
        {
          key: "math",
          label: "Maths",
          maxScoredAttempts: 2,
          positiveMark: 4,
          negativeMark: 1,
          isQualifying: false,
        },
        {
          key: "comp",
          label: "Computer (Qualifying)",
          positiveMark: 3,
          negativeMark: 1,
          isQualifying: true,
          qualifyingCutoff: 6,
        },
      ],
    };
    const res = scoreAttemptWithPattern(
      [
        { sectionKey: "math", selected: "A", expected: "A" },
        { sectionKey: "math", selected: "B", expected: "B" },
        // 3rd attempted question exceeds maxScoredAttempts=2 -> ignored
        { sectionKey: "math", selected: "C", expected: "D" },
        // Qualifying section scores 3 (< cutoff 6) -> fail, excluded from merit total
        { sectionKey: "comp", selected: "A", expected: "A" },
      ],
      pattern,
    );
    expect(res.meritScore).toBe(8);
    expect(res.qualifyingPassed).toBe(false);
    expect(res.sections.comp.score).toBe(3);
  });

  test("supports MSQ proportional partial credit & numeric tolerance", () => {
    const msq = scoreQuestionWithRule(
      { selected: ["A", "B"], expected: ["A", "B", "C", "D"] },
      { positiveMark: 4, negativeMark: 2, partialMode: "jee_adv_step" },
    );
    expect(msq).toEqual({ status: "partial", delta: { num: 2, den: 1 } });

    const numOk = scoreQuestionWithRule(
      { type: "numeric", selected: 9.81, expected: 9.8 },
      { positiveMark: 3, negativeMark: 1, numericAbsTolerance: 0.02 },
    );
    expect(numOk.status).toBe("correct");
  });

  test("computes SSC equipercentile normalization, RANK(), DENSE_RANK(), and rescore diff", () => {
    const out = runNormalization(
      [
        {
          attemptId: 1,
          userId: 10,
          shiftKey: "S1",
          rawScore: 120,
          accuracy: 80,
          wrong: 5,
          timeTakenSec: 1800,
        },
        {
          attemptId: 2,
          userId: 11,
          shiftKey: "S1",
          rawScore: 120,
          accuracy: 80,
          wrong: 5,
          timeTakenSec: 1800,
        },
        {
          attemptId: 3,
          userId: 12,
          shiftKey: "S1",
          rawScore: 100,
          accuracy: 70,
          wrong: 10,
          timeTakenSec: 2000,
        },
        {
          attemptId: 4,
          userId: 13,
          shiftKey: "S2",
          rawScore: 90,
          accuracy: 85,
          wrong: 3,
          timeTakenSec: 1700,
        },
        {
          attemptId: 5,
          userId: 14,
          shiftKey: "S2",
          rawScore: 70,
          accuracy: 60,
          wrong: 12,
          timeTakenSec: 2100,
        },
      ],
      { method: "ssc_equipercentile" },
    );
    expect(out.shiftCount).toBe(2);
    // Shift 2 topper (attempt 4, 90 raw -> 120 equipercentile) beats Shift 1
    // toppers on tie-breaker accuracy (85% > 80%)!
    expect(out.results[0].attemptId).toBe(4);
    expect(out.results[0].normalizedScore).toBe(120);
    expect(out.results[0].rankStandard).toBe(1);
    expect(out.results[0].rankDense).toBe(1);
    // Attempts 1 & 2 tie identically -> both RANK 2 / DENSE_RANK 2
    expect(out.results[1].rankStandard).toBe(2);
    expect(out.results[2].rankStandard).toBe(2);
    expect(out.results[2].rankDense).toBe(2);
    // Next distinct score gets RANK 4 (competition gap!) and DENSE_RANK 3
    expect(out.results[3].rankStandard).toBe(4);
    expect(out.results[3].rankDense).toBe(3);

    const diff = buildRescoreDiff(
      [{ attemptId: 4, rawScore: 90 }],
      new Map([
        ["4", out.results.find((r) => r.attemptId === 4).normalizedScore],
      ]),
    );
    expect(diff.changed).toBe(1);
  });

  test("validates ExamPatternSchema via Zod v4", () => {
    const parsed = ExamPatternSchema.safeParse({
      patternKey: "ssc-cgl-tier1",
      version: 2,
      title: "SSC CGL Tier-I (2025 Circular)",
      normalizationMode: "ssc_equipercentile",
      sections: [
        {
          key: "quant",
          label: "Quantitative Aptitude",
          questionCount: 25,
          positiveMark: { num: 2, den: 1 },
          negativeMark: { num: 1, den: 2 },
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });
});
