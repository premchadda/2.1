import { describe, expect, it } from "@jest/globals";
import { evaluateHistoricalAnswers } from "../services/core/historicalAnswerEvidence.js";

const bank = new Map(
  [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => [
    String(id),
    { id, correctOption: 3, subject: "Maths", topic: "Current" },
  ]),
);
const snapshot = (id, answerKey, extra = {}) => ({
  id: 100 + id,
  attempt_id: 8,
  question_id: id,
  order_index: id - 1,
  question_type: "single_correct",
  correct_answer: 0,
  section: "Old Section",
  metadata: { snapshotFormat: 2, answerKey },
  ...extra,
});
const evaluate = (answers, evidence = {}, questionResults) =>
  evaluateHistoricalAnswers(
    { id: 8, testId: 4, answers, questionResults },
    bank,
    evidence,
  );
const byId = (rows, id) => rows.find((r) => r.questionId === id);

describe("historical answer analytics", () => {
  it("trusts stored flags/marks/time over revised bank or even a conflicting pinned key", () => {
    const rows = evaluate(
      [
        {
          questionId: 1,
          selectedOption: 0,
          isCorrect: true,
          marksObtained: 2,
          timeSpent: 0,
        },
        {
          questionId: 2,
          selectedOption: 3,
          isCorrect: false,
          marksObtained: -0.5,
          timeSpent: 17,
        },
        {
          questionId: 3,
          selectedOption: null,
          isUnattempted: true,
          timeSpent: 9,
        },
      ],
      { snapshots: [snapshot(1, 3), snapshot(2, 3)] },
    );
    expect(byId(rows, 1)).toMatchObject({
      isCorrect: true,
      marks: 2,
      timeSpentSeconds: 0,
    });
    expect(byId(rows, 2)).toMatchObject({
      isWrong: true,
      marks: -0.5,
      timeSpentSeconds: 17,
    });
    expect(byId(rows, 3)).toMatchObject({
      isUnattempted: true,
      isWrong: false,
      timeSpentSeconds: 9,
    });
  });

  it("grades only pinned answer keys, including zero, negative numeric, ordered-independent multiple options and option IDs", () => {
    const rows = evaluate(
      [
        { questionId: 1, selectedOption: 0 },
        { questionId: 2, selectedOption: "-1" },
        { questionId: 3, selectedOption: [2, 0] },
        { questionId: 4, selectedOptionIds: ["c", "a"] },
        { questionId: 5, selectedOption: 0 },
        { questionId: 6, selectedOption: 1 },
        { questionId: 7, selectedOption: 0 },
        { questionId: 8, selectedOption: false },
      ],
      {
        snapshots: [
          snapshot(1, 0),
          snapshot(2, "-1", { question_type: "numeric" }),
          snapshot(3, [0, 2], { question_type: "msq" }),
          snapshot(4, [0, 2], {
            question_type: "msq",
            metadata: {
              snapshotFormat: 2,
              answerKey: [0, 2],
              answerOptionIds: ["a", "c"],
            },
          }),
          snapshot(5, [0, 2], { question_type: "msq" }),
          snapshot(6, [0, 2], { question_type: "msq" }),
          snapshot(8, false, { question_type: "boolean" }),
        ],
      },
    );
    for (const id of [1, 2, 3, 4, 8])
      expect(byId(rows, id)).toMatchObject({ isCorrect: true, marks: null });
    expect(byId(rows, 5)).toMatchObject({ unknown: true, isWrong: false });
    expect(byId(rows, 6)).toMatchObject({ isWrong: true });
    expect(byId(rows, 7)).toMatchObject({
      unknown: true,
      isWrong: false,
      timeSpentSeconds: null,
    });
  });

  it("never transfers a snapshot or question index from another attempt, and never falls back to bank ordering", () => {
    const rows = evaluate(
      [
        { questionIndex: 0, selectedOption: 0 },
        { questionId: 3, questionIndex: 1, selectedOption: 0 },
        { questionId: 4, attemptId: 99, isCorrect: true, selectedOption: 0 },
        { questionId: 5, snapshotId: 102, isCorrect: true },
      ],
      { snapshots: [snapshot(1, 0, { attempt_id: 9 }), snapshot(2, 0)] },
    );
    expect(rows).toEqual([
      expect.objectContaining({ questionId: 3, unknown: true }),
    ]);
  });

  it("supports keyed adaptive answers and versioned adaptive results with skip timing, using original snapshot identity", () => {
    const rows = evaluate(
      {
        1: { questionId: 1, selectedOption: 0, isCorrect: true, timeSpent: 30 },
        2: {
          questionId: 2,
          selectedOption: null,
          isCorrect: false,
          isUnattempted: true,
          timeSpent: 8,
        },
        3: { questionId: 3, selectedOption: 1 },
      },
      {
        snapshots: [snapshot(1, 2), snapshot(2, 3), snapshot(3, 1)],
        answers: [
          {
            attempt_id: 8,
            question_id: 1,
            selected_option: 0,
            is_correct: false,
            is_unattempted: false,
            time_spent: 1,
          },
          {
            attempt_id: 9,
            question_id: 3,
            selected_option: 1,
            is_correct: false,
            is_unattempted: false,
          },
        ],
      },
      [
        {
          adaptiveAnswerVersion: 1,
          snapshotId: 101,
          questionId: 1,
          selectedOption: 0,
          isCorrect: true,
          marks: 1.5,
          timeSpent: 30,
        },
        {
          adaptiveAnswerVersion: 1,
          snapshotId: 102,
          questionId: 2,
          selectedOption: null,
          isSkipped: true,
          isCorrect: false,
          marks: 0,
          timeSpent: 8,
        },
      ],
    );
    expect(byId(rows, 1)).toMatchObject({
      isCorrect: true,
      marks: 1.5,
      timeSpentSeconds: 30,
    });
    expect(byId(rows, 2)).toMatchObject({
      isUnattempted: true,
      marks: 0,
      timeSpentSeconds: 8,
    });
    expect(byId(rows, 3)).toMatchObject({ isCorrect: true });
  });

  it("keeps authoritative normalized outcomes over inferred fallback and distinguishes unknown", () => {
    const rows = evaluate(
      [
        { questionId: 1, selectedOption: 0 },
        { questionId: 2, selectedOption: 0, timeSpent: 10 },
        { questionId: 3, selectedOption: 0, marksObtained: 0 },
      ],
      {
        snapshots: [snapshot(1, 3)],
        answers: [
          {
            attempt_id: 8,
            question_id: 1,
            selected_option: 0,
            is_correct: true,
            is_unattempted: false,
            time_spent_seconds: 7,
          },
          {
            attempt_id: 8,
            question_id: 2,
            selected_option: 0,
            is_correct: false,
            is_unattempted: true,
            time_spent_seconds: 10,
          },
        ],
      },
    );
    expect(byId(rows, 1)).toMatchObject({
      isCorrect: true,
      timeSpentSeconds: 7,
    });
    expect(byId(rows, 2)).toMatchObject({
      unknown: true,
      timeSpentSeconds: 10,
    });
    expect(byId(rows, 3)).toMatchObject({ unknown: true, marks: 0 });
  });
});
