import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseTaxonomyReview,
  taxonomyReviewCsv,
} from "../apply-reviewed-taxonomy.mjs";
import {
  planTaxonomyBatches,
  validateTaxonomyBatch,
} from "../review-taxonomy-batch.mjs";

const headers = [
  "question_id",
  "old_subject_id",
  "old_chapter_id",
  "old_topic_id",
  "old_subtopic_id",
  "proposed_subject_id",
  "proposed_chapter_id",
  "proposed_topic_id",
  "proposed_subtopic_id",
  "rule",
  "confidence",
  "review_decision",
  "review_notes",
];
const source = taxonomyReviewCsv(headers, [
  ["1", "4", "", "", "", "6", "", "", "", "rule-a", "high", "", ""],
  ["2", "4", "", "", "", "6", "", "", "", "rule-a", "high", "", ""],
  ["3", "4", "", "", "", "8", "", "", "", "rule-b", "low", "", ""],
  [
    "4",
    "4",
    "",
    "",
    "",
    "8",
    "",
    "",
    "",
    "rule-b",
    "high",
    "deferred",
    "Prior review",
  ],
]);
const review = parseTaxonomyReview(source);
const groups = planTaxonomyBatches(review, 2);
const [batch] = groups;

function reviewedCsv(edit) {
  const rows = batch.records.map((row) => [...row]);
  edit(rows);
  return taxonomyReviewCsv(batch.columns, rows);
}

test("plans deterministic grouped batches without editing reviewed rows", () => {
  assert.deepEqual(
    groups.flatMap(({ strata }) =>
      strata.map(({ rule, confidence, count }) => [rule, confidence, count]),
    ),
    [
      ["rule-a", "high", 2],
      ["rule-b", "low", 1],
    ],
  );
  assert.equal(groups[0].records[0].at(-1), `v1-${review.fileHash}-2-1`);
  assert.deepEqual(
    planTaxonomyBatches(review, 3)[0].strata.map(({ count }) => count),
    [2, 1],
  );
  assert.equal(review.pending.length, 3);
});

test("requires notes and rejects changed previous IDs or row membership", () => {
  assert.throws(
    () =>
      validateTaxonomyBatch(
        batch,
        reviewedCsv((rows) => {
          rows[0][11] = "approved";
        }),
        3,
      ),
    /requires notes/,
  );
  assert.throws(
    () =>
      validateTaxonomyBatch(
        batch,
        reviewedCsv((rows) => {
          rows[0][1] = "7";
        }),
        3,
      ),
    /previous IDs/,
  );
  assert.throws(
    () =>
      validateTaxonomyBatch(
        batch,
        reviewedCsv((rows) => {
          rows.pop();
        }),
        3,
      ),
    /membership/,
  );
  assert.throws(
    () =>
      validateTaxonomyBatch(
        batch,
        reviewedCsv((rows) => {
          rows[1][5] = "9";
        }),
        3,
      ),
    /only change on approved/,
  );
});

test("calculates evidence-backed verdict and correction rates", () => {
  const complete = reviewedCsv((rows) => {
    rows[0][5] = "9";
    rows[0][11] = "approved";
    rows[0][12] = "Curriculum evidence";
    rows[1][11] = "rejected";
    rows[1][12] = "No matching syllabus";
    rows.reverse();
  });
  const result = validateTaxonomyBatch(batch, complete, 3);
  assert.equal(result.status, "reviewed");
  assert.equal(result.approvalRate, 0.5);
  assert.equal(result.correctionRate, 1);
  assert.equal(result.reviewerId, 3);
  assert.equal(result.databaseValidation.status, "pending");
  const checked = {
    mode: "check",
    fileHash: result.reviewFileHash,
    applied: 0,
    checked: 1,
    problems: [{ id: 1, reason: "stale-taxonomy" }],
  };
  assert.equal(
    validateTaxonomyBatch(batch, complete, 3, checked).databaseValidation.stale,
    1,
  );
  assert.throws(
    () =>
      validateTaxonomyBatch(batch, complete, 3, {
        ...checked,
        fileHash: review.fileHash,
      }),
    /this reviewed CSV/,
  );
  assert.throws(
    () =>
      validateTaxonomyBatch(batch, complete, 3, {
        ...checked,
        problems: [{ id: 8, reason: "stale-taxonomy" }],
      }),
    /Unexpected question/,
  );
});
