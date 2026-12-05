import { prepareAttemptQuestions } from "../modules/tests/test.helpers.js";

const question = (id, passageId) => ({
  id,
  questionText: `Question ${id}`,
  options: ["A", "B", "C", "D"],
  correct_option: 0,
  passageId,
  sectionId: 1,
});

describe("passage-aware attempt preparation", () => {
  it("keeps passage questions together and in source order when shuffling", () => {
    const input = [
      question(1, null),
      question(2, 10),
      question(3, 10),
      question(4, null),
      question(5, 10),
      question(6, 20),
      question(7, 20),
    ];
    const prepared = prepareAttemptQuestions(
      input,
      { shuffleQuestions: true, shuffleOptions: false },
      99,
    );

    expect(prepared.map((q) => q.id).sort()).toEqual([1, 2, 3, 4, 5, 6, 7]);

    for (const passageId of [10, 20]) {
      const positions = prepared
        .map((q, index) => (q.passageId === passageId ? index : -1))
        .filter((index) => index >= 0);
      expect(positions[positions.length - 1] - positions[0]).toBe(
        positions.length - 1,
      );
    }

    const passage10 = prepared
      .filter((q) => q.passageId === 10)
      .map((q) => q.id);
    expect(passage10).toEqual([2, 3, 5]);
  });

  it("preserves the passage on the prepared question", () => {
    const [prepared] = prepareAttemptQuestions(
      [{ ...question(1, 5), passage: "<p>Shared context</p>" }],
      { shuffleQuestions: true, shuffleOptions: false },
      7,
    );
    expect(prepared.passage).toBe("<p>Shared context</p>");
  });
});
