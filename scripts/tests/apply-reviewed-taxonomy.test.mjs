import assert from "node:assert/strict";
import test from "node:test";
import {
  parseTaxonomyReview,
  reviewTaxonomyTransaction,
  sampleTaxonomyReview,
} from "../apply-reviewed-taxonomy.mjs";

const header = [
  "question_id",
  "old_subject_id",
  "old_chapter_id",
  "old_topic_id",
  "old_subtopic_id",
  "proposed_subject_id",
  "proposed_chapter_id",
  "proposed_topic_id",
  "proposed_subtopic_id",
  "review_decision",
  "rule",
  "review_notes",
].join(",");
const approved =
  '11,1,10,100,1000,2,20,200,2000,approved,rule-a,"note, ""quoted""\ncontinuation"';
const parse = (...rows) => parseTaxonomyReview([header, ...rows].join("\r\n"));

test("reads only explicit approvals and preserves blank proposals", () => {
  const plan = parse(
    approved,
    "12,1,10,100,1000,,,NULL,NULL,approved,rule-a,",
    "13,1,10,100,1000,2,20,200,2000,rejected,rule-a,",
    "14,1,10,100,1000,2,20,200,2000,deferred,rule-b,",
    "15,1,10,100,1000,2,20,200,2000,,rule-b,",
  );
  assert.deepEqual(plan.summary, {
    approved: 2,
    rejected: 1,
    deferred: 1,
    unreviewed: 1,
    unchanged: 0,
  });
  assert.deepEqual(
    plan.changes.map(({ id }) => id),
    [11, 12],
  );
  assert.deepEqual(plan.changes[1].after, {
    subject_id: 1,
    chapter_id: 10,
    topic_id: null,
    subtopic_id: null,
  });
  assert.throws(() => parse(approved, approved), /Duplicate question_id/);
  assert.throws(
    () => parse(approved.replace("approved", "unrecognized")),
    /Unknown review decision/,
  );
  assert.throws(
    () => parse("12,1,10,100,1000,2,NULL,200,2000,approved,rule-a,"),
    /Incomplete proposed taxonomy/,
  );
});

test("selects pending rows across strata and keeps spreadsheet formulas inert", () => {
  const plan = parse(
    approved,
    "12,1,10,100,1000,,,,,,rule-a,",
    "13,1,10,100,1000,,,,,,rule-b,=1+1",
    "14,1,10,100,1000,,,,,,rule-a,",
  );
  const sample = sampleTaxonomyReview(plan, 2);
  assert.equal(sample.selected, 2);
  assert.equal(sample.strata, 2);
  assert.match(sample.csv, /"'=1\+1"/);
  assert.equal(parseTaxonomyReview(sample.csv).summary.unreviewed, 2);
  assert.deepEqual(sampleTaxonomyReview(plan, 2), sample);
});

function fixture({ stale = false, invalid = false, auditFails = false } = {}) {
  const calls = [];
  const rowsByTable = {
    users: [{ id: 5 }],
    questions: [
      {
        id: 11,
        subject_id: stale ? 3 : 1,
        chapter_id: 10,
        topic_id: 100,
        subtopic_id: 1000,
      },
    ],
    subjects: [{ id: 2 }],
    subject_chapters: [{ id: 20, subject_id: 2 }],
    subject_topics: [{ id: 200, chapter_id: 20, subject_id: 2 }],
    subject_subtopics: [{ id: 2000, topic_id: invalid ? 100 : 200 }],
  };
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("INSERT INTO audit_logs")) {
        if (auditFails) throw new Error("Synthetic audit failure");
        return { rowCount: 1, rows: [] };
      }
      const table = /\bFROM (\w+)/.exec(sql)?.[1];
      return { rows: rowsByTable[table] ?? [] };
    },
  };
}

test("read-only checks reject stale and invalid ancestry without a write", async () => {
  for (const [config, reason] of [
    [{ stale: true }, "stale-taxonomy"],
    [{ invalid: true }, "invalid-ancestry-or-inactive-path"],
  ]) {
    const client = fixture(config);
    const result = await reviewTaxonomyTransaction(client, parse(approved));
    assert.deepEqual(result.problems, [{ id: 11, reason }]);
    assert.equal(
      client.calls[0].sql,
      "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
    );
    assert.equal(client.calls.at(-1).sql, "ROLLBACK");
    assert(
      !client.calls.some(({ sql }) => sql.includes("INSERT INTO audit_logs")),
    );
  }
});

test("updates captured taxonomy and audit in one transaction", async () => {
  const client = fixture();
  const plan = parse(approved);
  const result = await reviewTaxonomyTransaction(client, plan, {
    apply: true,
    reviewer: 5,
  });
  assert.equal(result.applied, 1);
  const write = client.calls.find(({ sql }) =>
    sql.includes("INSERT INTO audit_logs"),
  );
  assert.deepEqual(write.params, [
    JSON.stringify(plan.changes),
    5,
    plan.fileHash,
  ]);
  assert.match(write.sql, /q\.subtopic_id IS NOT DISTINCT FROM/);
  assert.equal(client.calls.at(-1).sql, "COMMIT");
});

test("rolls back an audit failure", async () => {
  const client = fixture({ auditFails: true });
  await assert.rejects(
    () =>
      reviewTaxonomyTransaction(client, parse(approved), {
        apply: true,
        reviewer: 5,
      }),
    /Synthetic audit failure/,
  );
  assert.equal(client.calls.at(-1).sql, "ROLLBACK");
});
