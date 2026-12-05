import {
  getQuestionCorrectOptionIds,
  getQuestionOptionIds,
  reconcileQuestionOptionIds,
} from "../modules/questions/questionOptionIdentity.js";
import { scoreMcqAnswer } from "../shared/utils/scoreAttempt.js";
import {
  prepareAttemptQuestions,
  sanitizeQuestionForAttempt,
} from "../modules/tests/test.helpers.js";

const question = (overrides = {}) => ({
  id: 7,
  options: ["Indore", "Bhopal", "Jabalpur", "Gwalior"],
  correct_option: 1,
  ...overrides,
});

describe("question answer identity", () => {
  it("prefers persisted option identities from the column", () => {
    const ids = ["a", "b", "c", "d"];
    expect(getQuestionOptionIds(question({ option_ids: ids }))).toEqual(ids);
  });

  it("derives the correct option identity from the legacy index", () => {
    const ids = ["a", "b", "c", "d"];
    expect(getQuestionCorrectOptionIds(question({ option_ids: ids }))).toEqual([
      "b",
    ]);
  });

  it("keeps the answer attached to its option when options are reordered", () => {
    const previous = question({
      option_ids: ["a", "b", "c", "d"],
    });
    const reordered = {
      ...previous,
      options: ["Bhopal", "Indore", "Jabalpur", "Gwalior"],
      correct_option: 0,
    };
    const { ids } = reconcileQuestionOptionIds(previous, reordered, [
      "b",
      "a",
      "c",
      "d",
    ]);
    expect(ids).toEqual(["b", "a", "c", "d"]);
    expect(
      getQuestionCorrectOptionIds({ ...reordered, option_ids: ids }),
    ).toEqual(["b"]);
  });

  it("scores by identity when identities are available", () => {
    const exact = scoreMcqAnswer({
      selectedOptionIds: ["b"],
      correctOptionIds: ["b"],
      positive: 2,
      negative: 0.5,
    });
    expect(exact.isCorrect).toBe(true);
    expect(exact.delta).toBe(2);

    const wrong = scoreMcqAnswer({
      selectedOptionIds: ["a"],
      correctOptionIds: ["b"],
      positive: 2,
      negative: 0.5,
    });
    expect(wrong.isWrong).toBe(true);
    expect(wrong.delta).toBe(-0.5);

    const partial = scoreMcqAnswer({
      selectedOptionIds: ["a"],
      correctOptionIds: ["a", "b"],
      positive: 2,
      negative: 0.5,
      allowPartial: true,
    });
    expect(partial.isPartial).toBe(true);
    expect(partial.delta).toBe(1);
  });

  it("never exposes answer identity in the attempt payload", () => {
    const sanitized = sanitizeQuestionForAttempt(
      question({
        option_ids: ["a", "b", "c", "d"],
        correct_option_ids: ["b"],
        correct_option: 1,
      }),
    );
    expect(sanitized.correctOptionIds).toBeUndefined();
    expect(sanitized.correct_option_ids).toBeUndefined();
    expect(sanitized.optionIds).toEqual(["a", "b", "c", "d"]);
  });

  it("pins the answer identity when options are shuffled", () => {
    const q = question({
      option_ids: ["a", "b", "c", "d"],
      correct_option: 1,
    });
    const [prepared] = prepareAttemptQuestions(
      [q],
      {
        shuffleQuestions: false,
        shuffleOptions: true,
      },
      42,
    );
    expect(prepared.correctOptionIds).toEqual(["b"]);
    expect(prepared.optionIds).toHaveLength(4);
    expect(prepared.optionIds).toContain("b");
  });
});
