import { expect, it } from "vitest";
import { mapQuestionToFrontend } from "../shared/types/index.js";
import {
  matchesTypedAnswer,
  serializeAttemptAnswers,
} from "../shared/utils/attemptAnswers.js";

it("preserves the snapshot type, number and option identities through submission", () => {
  const rows = [
    mapQuestionToFrontend({
      id: 1,
      question_type: "single_correct",
      question_number: 3,
      optionIds: ["a", "b"],
    }),
    mapQuestionToFrontend({
      id: 2,
      question_type: "multiple_correct",
      optionIds: ["c", "d"],
    }),
    mapQuestionToFrontend({ id: 3, question_type: "integer" }),
    mapQuestionToFrontend({ id: 4, question_type: "descriptive" }),
    mapQuestionToFrontend({ id: 5, question_type: "true_false" }),
  ];
  expect(rows.map((row) => row.type)).toEqual([
    "mcq",
    "msq",
    "numeric",
    "descriptive",
    "true-false",
  ]);
  expect(rows[0].questionNumber).toBe(3);
  expect(
    serializeAttemptAnswers(rows, {
      0: 1,
      1: [1, 0],
      2: "-1",
      3: "A",
      4: false,
    }),
  ).toEqual([
    {
      questionId: "1",
      questionIndex: 0,
      selectedOption: 1,
      selectedOptionId: "b",
    },
    {
      questionId: "2",
      questionIndex: 1,
      selectedOption: [1, 0],
      selectedOptionIds: ["d", "c"],
    },
    { questionId: "3", questionIndex: 2, selectedOption: "-1" },
    { questionId: "4", questionIndex: 3, selectedOption: "A" },
    { questionId: "5", questionIndex: 4, selectedOption: false },
  ]);
  expect(serializeAttemptAnswers(rows, { 1: [], 2: "" })).toEqual([]);
});

it("keeps typed legacy rows and submits true/false option identities in display order", () => {
  const rows = [
    mapQuestionToFrontend({
      id: 7,
      question_type: "single_correct",
      type: "multi_correct",
    }),
    mapQuestionToFrontend({
      id: 8,
      question_type: "true_false",
      optionIds: ["false", "true"],
    }),
  ];
  expect(rows[0].type).toBe("msq");
  expect(serializeAttemptAnswers(rows, { 1: 0 })).toEqual([
    {
      questionId: "8",
      questionIndex: 1,
      selectedOption: 0,
      selectedOptionId: "false",
    },
  ]);
  expect(matchesTypedAnswer({ type: "true-false" }, false, 0)).toBe(true);
  expect(
    matchesTypedAnswer(
      { type: "true-false", options: ["False", "True"] },
      0,
      0,
    ),
  ).toBeNull();
});

it("uses canonical numeric identity for saves without changing final submission", () => {
  const rows = [
    mapQuestionToFrontend({
      id: 42,
      public_id: "q_123",
      optionIds: ["a", "b"],
    }),
    { id: "file-local", _id: "file-local", options: ["A", "B"] },
  ];
  const answers = { 0: 1, 1: 0 };
  expect(
    serializeAttemptAnswers(rows, answers, {}, { preferInternalId: true }),
  ).toEqual([
    {
      questionId: 42,
      questionIndex: 0,
      selectedOption: 1,
      selectedOptionId: "b",
    },
    { questionId: "file-local", questionIndex: 1, selectedOption: 0 },
  ]);
  expect(serializeAttemptAnswers(rows, answers)[0].questionId).toBe("q_123");
});

it("retains the actual internal ID after the public id middleware rewrites id", () => {
  const rows = [
    mapQuestionToFrontend({
      id: "q_123",
      _id: 42,
      optionIds: ["a", "b"],
    }),
    mapQuestionToFrontend({
      id: "file-local-uuid",
      _id: "file-local-uuid",
      optionIds: ["x", "y"],
    }),
  ];
  expect(rows[0].id).toBe("q_123");
  expect(rows[0]._id).toBe(42);
  expect(
    serializeAttemptAnswers(
      rows,
      { 0: 1, 1: 0 },
      {},
      { preferInternalId: true },
    ).map((a) => a.questionId),
  ).toEqual([42, "file-local-uuid"]);
  expect(
    serializeAttemptAnswers(rows, { 0: 1, 1: 0 }).map((a) => a.questionId),
  ).toEqual(["q_123", "file-local-uuid"]);
});
