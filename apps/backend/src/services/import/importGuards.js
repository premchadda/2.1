import { activeQuestionPlacementSql } from "../../modules/tests/questionPlacements.js";
import {
  getInvalidQuestionRows,
  lintQuestionImport,
} from "./questionImportLinter.js";

const MAX_EXISTING_QUESTIONS = 500;

/**
 * Coerce an optional target test id. Rejects arrays/objects/garbage instead of
 * letting them reach a parameterized query as a malformed value.
 */
export const normalizeTargetTestId = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    const err = new Error("testId must be a positive integer");
    err.statusCode = 400;
    throw err;
  }
  return parsed;
};

/**
 * The publish gate: imported questions are drafts (is_active = false), so
 * linking them into an already-live test would silently change a published
 * paper. Require the target to exist and not be live.
 */
export const assertImportTargetAllowed = async (client, testId) => {
  if (!testId) return null;
  const { rows } = await client.query(
    `SELECT id, status FROM tests WHERE id = $1 LIMIT 1`,
    [testId],
  );
  const test = rows?.[0];
  if (!test) {
    const err = new Error(`Target test ${testId} was not found`);
    err.statusCode = 400;
    throw err;
  }
  const status = String(test.status || "").toLowerCase();
  if (status === "published" || status === "active") {
    const err = new Error(
      `Target test ${testId} is ${status}. Imported questions are drafts, so they cannot be linked to a live test. Unpublish the test or import without testId.`,
    );
    err.statusCode = 400;
    throw err;
  }
  return test;
};

/**
 * Load the questions already present in the target test(s) so the import
 * linter can reject exact/near-duplicate stems, not just duplicate external ids.
 */
export const loadExistingQuestionsForTests = async (client, testIds = []) => {
  const ids = [
    ...new Set(
      testIds.map(Number).filter((id) => Number.isInteger(id) && id > 0),
    ),
  ];
  if (ids.length === 0) return [];
  const { rows } = await client.query(
    `SELECT DISTINCT q.id, q.question_text
       FROM questions q
       JOIN test_questions tq
         ON tq.question_id = q.id AND tq.test_id = ANY($1::int[])
      WHERE ${activeQuestionPlacementSql()}
        AND COALESCE(q.is_deleted, false) = false
      LIMIT ${MAX_EXISTING_QUESTIONS}`,
    [ids],
  );
  return rows || [];
};

/**
 * Lint mapped rows as one batch (so duplicates inside the file are caught too)
 * and map lint row numbers back to the original source indexes.
 */
export const buildLintFailures = (mappedRows, existingQuestions = []) => {
  const lintable = mappedRows.filter((entry) => entry.mapped);
  const report = lintQuestionImport(
    lintable.map((entry) => entry.mapped),
    existingQuestions,
  );
  const failures = new Map();
  getInvalidQuestionRows(report).forEach((messages, lintRow) => {
    const entry = lintable[lintRow - 1];
    if (entry) failures.set(entry.index, messages);
  });
  return failures;
};
