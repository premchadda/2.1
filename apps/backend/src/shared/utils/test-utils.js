import {
  testQuestionPlacementJoin,
  testQuestionPlacementFilter,
  testQuestionDisplayOrder,
  testQuestionNumber,
} from "../../modules/tests/questionPlacements.js";
import { findEntityByIdentifier, getInternalId } from "./identifier-utils.js";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";

export async function findTestByIdentifier(testId, dbHelpers) {
  return findEntityByIdentifier(dbHelpers, "tests", testId, {
    slugFields: ["slug"],
  });
}

export const getTestQuestionIds = async (testId) => {
  const result = await dbHelpers.query(
    `SELECT q.id FROM questions q ${testQuestionPlacementJoin}
     WHERE ${testQuestionPlacementFilter}`,
    [testId],
  );
  return new Set((result?.rows ?? []).map((row) => String(row.id)));
};

export const filterQuestionsByTestId = async (questions, testId) => {
  const targetTestId =
    typeof testId === "object" ? getInternalId(testId) : testId;
  const questionIds = await getTestQuestionIds(targetTestId);
  return questions.filter((question) =>
    questionIds.has(String(getInternalId(question))),
  );
};

export async function getQuestionsByTestId(testId) {
  const result = await dbHelpers.query(
    `SELECT q.*, tq.test_id, tq.section_id, ${testQuestionNumber} AS question_number,
              ${testQuestionDisplayOrder} AS order_index, COALESCE(tq.marks, q.marks) AS marks,
              COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks, tq.marks AS junction_marks, tq.negative_marks AS junction_neg_marks
       FROM questions q ${testQuestionPlacementJoin}
       WHERE ${testQuestionPlacementFilter}
       ORDER BY ${testQuestionDisplayOrder} NULLS LAST, q.id`,
    [testId],
  );
  return (result?.rows || []).map((row) => dbHelpers.toCamel(row));
}
