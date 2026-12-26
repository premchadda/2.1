#!/usr/bin/env node
// Real PG17 transfer/round-trip benchmark. Fresh disposable cluster only;
// synthetic fixtures are committed to allow authorization/version tests.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { requireDisposableDatabaseUrl } from "./disposable-database.mjs";
import { getTestRevision } from "../apps/backend/src/modules/tests/testRevisions.service.js";
import { cloneTestPlacements } from "../apps/backend/src/modules/tests/cloneTestPlacements.js";
if (process.env.TRSTPREP_DB_PLACEMENT_BENCHMARK !== "1")
  throw new Error("Explicit disposable placement benchmark opt-in required");
const url = requireDisposableDatabaseUrl();
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/postgres");
assert.ok(url.port && url.password);
const db = new pg.Client({
  connectionString: url.toString(),
  ssl: false,
  statement_timeout: 60000,
});
const token = randomBytes(8).toString("hex");
const stats = (values) => {
  const a = [...values].sort((a, b) => a - b);
  return {
    n: a.length,
    p50: +a[Math.ceil(a.length * 0.5) - 1].toFixed(3),
    p95: +a[Math.ceil(a.length * 0.95) - 1].toFixed(3),
  };
};
const output = { revision: [], clone: [] };
let userId, adminId, testId, sectionId, questions;
const query = (sql, params) => db.query(sql, params);
const row = async (sql, params) => (await query(sql, params)).rows[0];
async function role(user, admin) {
  await query("BEGIN");
  await query("SET LOCAL ROLE trstprep_app");
  await query(
    "SELECT set_config('app.current_user_id',$1,true),set_config('app.is_admin',$2,true)",
    [String(user), String(admin)],
  );
}
async function seed() {
  assert.deepEqual(
    await row(
      "SELECT (SELECT count(*) FROM users)::int AS users,(SELECT count(*) FROM questions)::int AS questions",
    ),
    { users: 0, questions: 0 },
  );
  await query("BEGIN");
  try {
    for (const [name, r] of [
      ["user", "user"],
      ["admin", "admin"],
    ]) {
      const id = (
        await row(
          "INSERT INTO users(name,email,password,role,is_active,is_email_verified,category) VALUES($1,$2,'unusable-synthetic-password',$3,true,true,'UR') RETURNING id",
          [
            `Synthetic ${name}`,
            `placement-${name}-${token}@example.invalid`,
            r,
          ],
        )
      ).id;
      if (r === "admin") adminId = id;
      else userId = id;
    }
    testId = (
      await row(
        "INSERT INTO tests(slug,title,category,type,test_type,total_questions,total_marks,duration,is_active,status,content_source) VALUES($1,'Synthetic benchmark','ssc','Free','mock',1000,2000,60,true,'published','database') RETURNING id",
        [`synthetic-placement-${token}`],
      )
    ).id;
    sectionId = (
      await row(
        "INSERT INTO test_sections(test_id,name) VALUES($1,'Synthetic section') RETURNING id",
        [testId],
      )
    ).id;
    questions = (
      await query(
        "INSERT INTO questions(question_number,question_text,options,correct_option,category,is_practice,is_active,status) SELECT i,'Synthetic question '||i,ARRAY['A','B'],0,'practice',true,true,'active' FROM generate_series(1,1000) i RETURNING id,question_number",
      )
    ).rows;
    await query("COMMIT");
  } catch (e) {
    await query("ROLLBACK");
    throw e;
  }
}
const payload = (n) => ({
  format: 2,
  test: { id: testId, title: "Synthetic adaptive" },
  sections: [{ id: sectionId, name: "Synthetic section" }],
  placements: Array.from({ length: n }, (_, i) => ({
    question_id: i + 1,
    question_text: "Synthetic प्रश्न ".repeat(13) + i,
    question_text_hi: "नदी का नाम ".repeat(14),
    options: ["Option alpha", "Option beta", "Option gamma", "Option delta"],
    correct_option: i % 4,
    marks: 2,
    negative_marks: 0.5,
    difficulty: "medium",
    question_type: "single_correct",
    version: 1,
    explanation: "Synthetic explanation वाक्य ".repeat(16) + i,
    section_id: sectionId,
  })),
});

async function measureRevisions() {
  for (const [version, n] of [
    [1, 100],
    [2, 1000],
    [3, 5000],
  ]) {
    const data = payload(n);
    const revision = (
      await row(
        "INSERT INTO test_revisions(test_id,version_number,status,snapshot,changed_by) VALUES($1,$2,'superseded',$3,$4) RETURNING id",
        [testId, version, JSON.stringify(data), adminId],
      )
    ).id;
    await role(userId, false);
    let lastRows;
    const tracked = {
      query: async (...args) => {
        const result = await db.query(...args);
        lastRows = result.rows;
        return result;
      },
    };
    try {
      const baseline = [],
        cached = [],
        bytes = [[], []];
      const warm = await getTestRevision(tracked, testId, revision, {
        usePreparedSnapshot: true,
      });
      assert.equal(warm.snapshot.placements.length, n);
      for (let i = 0; i < 6; i++)
        for (const enabled of i % 2 ? [true, false] : [false, true]) {
          const start = performance.now();
          const actual = await getTestRevision(tracked, testId, revision, {
            usePreparedSnapshot: enabled,
          });
          const elapsed = performance.now() - start;
          assert.deepEqual(actual.snapshot, warm.snapshot);
          if (i > 0) {
            (enabled ? cached : baseline).push(elapsed);
            bytes[Number(enabled)].push(
              Buffer.byteLength(JSON.stringify(lastRows), "utf8"),
            );
          }
        }
      const result = {
        questions: n,
        before: stats(baseline),
        after: stats(cached),
        beforeRowBytes: bytes[0][0],
        afterRowBytes: bytes[1][0],
      };
      output.revision.push(result);
      console.log(JSON.stringify(result));
    } finally {
      await query("ROLLBACK");
    }
    // Even a direct in-place DB edit must reject old cached content.
    await query(
      "UPDATE test_revisions SET snapshot=jsonb_set(snapshot,'{test,title}','\"Changed synthetic title\"'::jsonb) WHERE id=$1",
      [revision],
    );
    await role(userId, false);
    try {
      const updated = await getTestRevision(db, testId, revision, {
        usePreparedSnapshot: true,
      });
      assert.equal(updated.snapshot.test.title, "Changed synthetic title");
    } finally {
      await query("ROLLBACK");
    }
    // Deleted revision is not served from cache. This fixture has no attempts.
    await query("DELETE FROM test_revisions WHERE id=$1", [revision]);
    await role(userId, false);
    try {
      assert.equal(
        await getTestRevision(db, testId, revision, {
          usePreparedSnapshot: true,
        }),
        null,
      );
    } finally {
      await query("ROLLBACK");
    }
  }
}

async function measureClone() {
  for (const n of [50, 100, 1000]) {
    const placements = questions
      .slice(0, n)
      .map((q) => ({
        id: q.id,
        placement_section_id: q.question_number % 2 === 0 ? 123 : null,
        placement_number: q.question_number,
        placement_order: q.question_number,
        placement_marks: "2.00",
        placement_negative_marks: "0.50",
      }));
    const sectionIds = new Map([[123, sectionId]]);
    const times = [[], []];
    let reference;
    for (let i = 0; i < 5; i++)
      for (const enabled of i % 2 ? [true, false] : [false, true]) {
        await role(adminId, true);
        try {
          const start = performance.now();
          if (enabled)
            await cloneTestPlacements(db, testId, placements, sectionIds);
          else
            for (const p of placements)
              await query(
                "INSERT INTO test_questions(test_id,question_id,section_id,question_number,order_index,marks,negative_marks) VALUES($1,$2,$3,$4,$5,$6,$7)",
                [
                  testId,
                  p.id,
                  sectionIds.get(p.placement_section_id) ?? null,
                  p.placement_number,
                  p.placement_order,
                  p.placement_marks,
                  p.placement_negative_marks,
                ],
              );
          times[Number(enabled)].push(performance.now() - start);
          const rows = (
            await query(
              "SELECT question_id,section_id,question_number,order_index,marks,negative_marks FROM test_questions WHERE test_id=$1 ORDER BY order_index",
              [testId],
            )
          ).rows;
          assert.equal(rows.length, n);
          if (reference) assert.deepEqual(rows, reference);
          else reference = rows;
        } finally {
          await query("ROLLBACK");
        }
      }
    const result = {
      placements: n,
      before: stats(times[0]),
      after: stats(times[1]),
      beforeStatements: n,
      afterStatements: Math.ceil(n / 1000),
    };
    output.clone.push(result);
    console.log(JSON.stringify(result));
  }
}
try {
  await db.connect();
  await seed();
  await measureRevisions();
  await measureClone();
  console.log(JSON.stringify({ summary: output }));
} finally {
  await db.end();
  console.log(
    "Destroy the freshly provisioned synthetic fixture cluster after measurement.",
  );
}
