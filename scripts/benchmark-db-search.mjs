#!/usr/bin/env node
// Measured Wave4 search parity and bounded-pool latency. ONLY for a freshly
// bootstrapped, independently provisioned disposable PG17 cluster. Fixtures
// are synthetic and never touch real user data. The caller must destroy the
// cluster afterwards; this benchmark deliberately commits fixture rows for
// multi-connection tests rather than using a single rollback transaction.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { requireDisposableDatabaseUrl } from "./disposable-database.mjs";
import {
  buildTextSearchQuery,
  FTS_CANDIDATE_CAP,
} from "../apps/backend/src/data/models/search/questionSearchTextQuery.js";

if (process.env.TRSTPREP_DB_SEARCH_BENCHMARK !== "1")
  throw new Error("Explicit disposable search benchmark opt-in required.");
const url = requireDisposableDatabaseUrl();
assert.equal(url.hostname, "127.0.0.1");
assert.equal(url.pathname, "/postgres");
assert.ok(
  url.port && url.password,
  "Explicit fresh cluster connection required",
);
const connectionString = url.toString();
const pool = new pg.Pool({
  connectionString,
  ssl: false,
  max: 10,
  connectionTimeoutMillis: 60000,
  statement_timeout: 60000,
});
const token = randomBytes(8).toString("hex");
const output = {
  engine: "PG17 real restricted role",
  rows: 5000,
  parity: 0,
  measurements: [],
  burst: [],
  plans: [],
};
const percentile = (a, p) =>
  [...a].sort((a, b) => a - b)[Math.max(0, Math.ceil(a.length * p) - 1)];
const metrics = (values) => ({
  n: values.length,
  p50: +percentile(values, 0.5).toFixed(3),
  p95: +percentile(values, 0.95).toFixed(3),
  max: +Math.max(...values).toFixed(3),
});
const log = (x) => console.log(JSON.stringify(x));
const read = async (client, sql, params) =>
  (await client.query(sql, params)).rows;
const one = async (client, sql, params) => (await read(client, sql, params))[0];
const identities = {};
let batch = [];
let fixtureStarted = false;
const fixtureRows = 5000;

async function seed() {
  const client = await pool.connect();
  try {
    const empty = await one(
      client,
      "SELECT (SELECT count(*) FROM users)::int AS users,(SELECT count(*) FROM questions)::int AS questions,(SELECT count(*) FROM question_search_index)::int AS index",
    );
    assert.deepEqual(
      empty,
      { users: 0, questions: 0, index: 0 },
      "Refusing to seed a nonempty application database",
    );
    await client.query("BEGIN");
    const users = [
      ["free", "user", true, false, null, "free"],
      ["pro", "user", true, true, "2099-01-01", "pro_yearly"],
      ["expired", "user", true, true, "2000-01-01", "pro_yearly"],
      ["inactive", "user", false, false, null, "free"],
      ["admin", "admin", true, false, null, "free"],
    ];
    for (const [name, role, active, isPro, expiry, plan] of users) {
      const { id } = await one(
        client,
        "INSERT INTO users(name,email,password,role,is_active,is_email_verified,category,is_pro_user,pro_expiry,pass_type) VALUES($1,$2,'unusable-synthetic-password',$3,$4,true,'UR',$5,$6,$7) RETURNING id",
        [
          `Synthetic ${name}`,
          `fts-${name}-${token}@example.invalid`,
          role,
          active,
          isPro,
          expiry,
          plan,
        ],
      );
      identities[name] = {
        id,
        access: {
          isAdmin: name === "admin",
          canAccessPro: name === "pro" || name === "admin",
        },
      };
    }
    identities.guest = {
      id: "",
      access: { isAdmin: false, canAccessPro: false },
    };
    const { id: topic } = await one(
      client,
      "INSERT INTO subject_topics(name,slug,subject) VALUES('Synthetic maths','fts-synthetic-topic','Maths') RETURNING id",
    );
    identities.topic = topic;
    const { id: material } = await one(
      client,
      "INSERT INTO study_materials(slug,title,is_pro) VALUES('fts-synthetic-pro-material','Synthetic pro material',true) RETURNING id",
    );
    const tests = {};
    for (const [name, type, status, active, pro, live] of [
      ["retired", "Pro", "archived", false, true, false],
      ["live", "Free", "published", true, false, true],
      ["draft", "Free", "draft", true, false, false],
      ["visible", "Free", "published", true, false, false],
    ]) {
      const { id } = await one(
        client,
        "INSERT INTO tests(slug,title,category,type,test_type,total_questions,total_marks,duration,is_pro,is_live,is_active,status,content_source,end_time) VALUES($1,$2,'ssc',$3,'mock',1,2,60,$4,$5,$6,$7,'database',CASE WHEN $5 THEN NOW()+INTERVAL '1 day' ELSE NULL END) RETURNING id",
        [
          `fts-${name}-${token}`,
          `Synthetic ${name}`,
          type,
          pro,
          live,
          active,
          status,
        ],
      );
      tests[name] = id;
    }
    batch = await read(
      client,
      `
      INSERT INTO questions(question_number,question_text,question_text_hi,options,correct_option,difficulty,category,is_practice,is_active,is_deleted,status,tags,language,study_material_id,topic_id)
      SELECT i,'Synthetic river running '||i,CASE WHEN i%100=1 THEN 'नदी का नाम' ELSE 'सिंथेटिक प्रश्न' END,
        ARRAY['A','B'],0,CASE WHEN i%2=0 THEN 'easy' ELSE 'medium' END,
        CASE WHEN i%37=0 THEN 'mock' ELSE 'practice' END,i%37<>0,i%41<>0,i%43=0,'active',
        CASE WHEN i%7=0 OR i%17=0 THEN ARRAY['practice','pro'] WHEN i%37=0 THEN ARRAY[]::text[] ELSE ARRAY['practice'] END,
        CASE WHEN i%2=0 THEN 'en' ELSE 'hi' END,CASE WHEN i%67=0 THEN $2::integer ELSE NULL END,$3::integer
      FROM generate_series(1,$1::integer) i RETURNING id,question_number
    `,
      [fixtureRows, material, topic],
    );
    await client.query(
      `INSERT INTO question_search_index(question_id,search_text,difficulty,topic_id,subject,question_type,language,is_indexed)
       SELECT id,'algebra running '||CASE WHEN question_number%100=1 THEN 'नदी का नाम ' ELSE '' END||
        CASE WHEN question_number%17=0 THEN 'गुप्तशब्द ' ELSE '' END||
        CASE WHEN question_number%20=0 THEN 'midrange ' ELSE '' END||
        CASE WHEN question_number%40=0 THEN 'nearcap ' ELSE '' END||question_number,
        difficulty,CASE WHEN question_number%2=0 THEN $1::integer ELSE NULL END,'Maths','single_correct',language,true
       FROM questions`,
      [topic],
    );
    for (const [name, mod] of [
      ["retired", 53],
      ["live", 59],
      ["draft", 61],
      ["visible", 71],
    ]) {
      await client.query(
        "INSERT INTO test_questions(question_id,test_id,order_index,question_number,is_active,is_deleted) SELECT id,$1,question_number,question_number,$2,false FROM questions WHERE question_number % $3=0",
        [tests[name], name !== "retired", mod],
      );
    }
    await client.query("COMMIT");
    fixtureStarted = true;
    await client.query("ANALYZE question_search_index");
    await client.query("ANALYZE questions");
    await client.query("ANALYZE test_questions");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function identityClient(who, role = "trstprep_app") {
  assert.ok(
    [
      "trstprep_app",
      "postgres",
      "anon",
      "authenticated",
      "service_role",
    ].includes(role),
  );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (role !== "postgres") await client.query(`SET LOCAL ROLE ${role}`);
    const identity = identities[who];
    await client.query(
      "SELECT set_config('app.current_user_id',$1,true),set_config('app.is_admin',$2,true)",
      [String(identity.id), identity.access.isAdmin ? "true" : "false"],
    );
    return client;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    client.release();
    throw e;
  }
}
async function release(client) {
  try {
    await client.query("ROLLBACK");
  } finally {
    client.release();
  }
}
async function compare(client, who, dictionary, term, opts = {}) {
  const options = { ...identities[who].access, ...opts };
  const before = buildTextSearchQuery(dictionary, term, options, false);
  const after = buildTextSearchQuery(dictionary, term, options, true);
  const a = await read(client, before.sql, before.pageParams),
    b = await read(client, after.sql, after.pageParams);
  assert.deepEqual(
    b,
    a,
    `Parity: ${who}/${dictionary}/${term}/${JSON.stringify(opts)}`,
  );
  if (Number(opts.offset) > 0 && a.length === 0) {
    const ap = await one(client, before.probe, before.params),
      bp = await one(client, after.probe, after.params);
    assert.deepEqual(bp, ap);
  }
  output.parity++;
  return a;
}

async function aclAndParity() {
  const admin = await pool.connect();
  try {
    const acl = await read(
      admin,
      `SELECT r.rolname,has_function_privilege(r.rolname,'public.question_fts_candidate_ids(text,text)','EXECUTE') AS granted
      FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','trstprep_app') ORDER BY r.rolname`,
    );
    assert.deepEqual(acl, [
      { rolname: "anon", granted: false },
      { rolname: "authenticated", granted: false },
      { rolname: "service_role", granted: false },
      { rolname: "trstprep_app", granted: true },
    ]);
    const proc = await one(
      admin,
      `SELECT prosecdef,proconfig FROM pg_proc WHERE oid='public.question_fts_candidate_ids(text,text)'::regprocedure`,
    );
    assert.equal(proc.prosecdef, true);
    assert.ok(proc.proconfig.includes("search_path=pg_catalog, pg_temp"));
    assert.ok(proc.proconfig.includes("row_security=off"));
  } finally {
    admin.release();
  }
  for (const role of ["anon", "authenticated", "service_role"]) {
    const c = await identityClient("free", role);
    try {
      await assert.rejects(
        c.query("SELECT public.question_fts_candidate_ids('नदी','simple')"),
        { code: "42501" },
      );
    } finally {
      await release(c);
    }
  }
  for (const who of ["free", "pro", "expired", "inactive", "admin", "guest"]) {
    const c = await identityClient(who);
    try {
      const direct = await read(
        c,
        "SELECT id FROM question_search_index WHERE to_tsvector('pg_catalog.simple'::regconfig,coalesce(search_text,''::text)) @@ plainto_tsquery('pg_catalog.simple'::regconfig,$1) ORDER BY id",
        ["नदी"],
      );
      const ids = (
        await one(
          c,
          "SELECT public.question_fts_candidate_ids($1,'simple') AS ids",
          ["नदी"],
        )
      ).ids;
      assert.deepEqual(
        ids.map(String).sort(),
        direct.map((x) => String(x.id)).sort(),
      );
      const rare = await compare(c, who, "simple", "नदी", {
        limit: 20,
        offset: 10,
      });
      const hidden = await compare(c, who, "simple", "गुप्तशब्द", {
        limit: 20,
        offset: 0,
      });
      if (["free", "expired", "inactive", "guest"].includes(who))
        assert.equal(hidden.length, 0);
      if (["inactive", "guest"].includes(who)) assert.equal(rare.length, 0);
      if (["free", "pro", "admin"].includes(who)) {
        const common = await compare(c, who, "english", "running", {
          limit: 20,
          offset: 500,
        });
        if (who !== "admin" || common.length) assert.ok(common.length > 0);
      }
      log({
        role: who,
        rare: rare.length,
        hidden: hidden.length,
        candidateIds: ids.length,
        parity: "pass",
      });
    } finally {
      await release(c);
    }
  }
  const c = await identityClient("free");
  try {
    for (const [dictionary, term, opts] of [
      [
        "simple",
        "नदी",
        { difficulty: "medium", language: "hi", subject: "Maths", offset: 0 },
      ],
      [
        "english",
        "running",
        {
          difficulty: "easy",
          language: "en",
          subject: "Maths",
          topicId: identities.topic,
          offset: 40,
        },
      ],
      ["simple", "नदी algebra", { offset: 500 }],
      ["simple", "असम्भव", { offset: 500 }],
      ["simple", "midrange", { offset: 40 }],
      ["simple", "nearcap", { offset: 10 }],
      ["english", "the", { offset: 0 }],
      ["simple", "the", { offset: 0 }],
    ])
      await compare(c, "free", dictionary, term, opts);
    const cap = (
      await one(
        c,
        "SELECT cardinality(public.question_fts_candidate_ids('algebra','simple')) AS n",
      )
    ).n;
    assert.equal(cap, FTS_CANDIDATE_CAP + 1);
  } finally {
    await release(c);
  }
  for (const args of [
    [null, "simple"],
    ["x", null],
    ["x", "invalid"],
    [" ", "simple"],
    ["x".repeat(2001), "simple"],
  ]) {
    const c = await identityClient("free");
    try {
      await assert.rejects(
        c.query("SELECT public.question_fts_candidate_ids($1,$2)", args),
        { code: "22023" },
      );
    } finally {
      await release(c);
    }
  }
  const owner = await identityClient("admin", "postgres");
  try {
    await compare(owner, "admin", "simple", "नदी", { limit: 20, offset: 10 });
  } finally {
    await release(owner);
  }
  log({ parity: output.parity, acl: "passed" });
}

async function measurements() {
  const c = await identityClient("free");
  try {
    for (const [dictionary, term] of [
      ["simple", "नदी"],
      ["simple", "असम्भव"],
      ["english", "running"],
      ["simple", "nearcap"],
      ["simple", "midrange"],
    ]) {
      const values = [[], []];
      for (let i = 0; i < 6; i++) {
        for (const enabled of i % 2 ? [true, false] : [false, true]) {
          const q = buildTextSearchQuery(
              dictionary,
              term,
              identities.free.access,
              enabled,
            ),
            start = performance.now();
          await c.query(q.sql, q.pageParams);
          if (i > 0) values[Number(enabled)].push(performance.now() - start);
        }
      }
      const row = {
        term,
        dictionary,
        baseline: metrics(values[0]),
        candidate: metrics(values[1]),
      };
      output.measurements.push(row);
      log(row);
      if (["नदी", "running"].includes(term)) {
        for (const enabled of [false, true]) {
          const q = buildTextSearchQuery(
            dictionary,
            term,
            identities.free.access,
            enabled,
          );
          const plan = await read(
            c,
            "EXPLAIN (ANALYZE,BUFFERS) " + q.sql,
            q.pageParams,
          );
          output.plans.push({
            term,
            enabled,
            plan: plan.map((x) => x["QUERY PLAN"]).join("\n"),
          });
        }
      }
    }
    // Generic prepared-plan parity, including overflow.
    await c.query("SET LOCAL plan_cache_mode=force_generic_plan");
    for (const [dictionary, term] of [
      ["simple", "नदी"],
      ["english", "running"],
    ]) {
      const a = buildTextSearchQuery(
          dictionary,
          term,
          identities.free.access,
          false,
        ),
        b = buildTextSearchQuery(
          dictionary,
          term,
          identities.free.access,
          true,
        );
      const [old, newer] = await Promise.all([
        c.query({
          name: "old-" + dictionary,
          text: a.sql,
          values: a.pageParams,
        }),
        c.query({
          name: "candidate-" + dictionary,
          text: b.sql,
          values: b.pageParams,
        }),
      ]);
      assert.deepEqual(newer.rows, old.rows);
    }
    // The bound function is not itself required for custom Hindi. Verify
    // generated SQL preserves the original branch without candidate references.
    assert.equal(
      buildTextSearchQuery("hindi", "नदी", {}, true).sql,
      buildTextSearchQuery("hindi", "नदी", {}, false).sql,
    );
  } finally {
    await release(c);
  }
}

async function burstMeasurements() {
  // Small 200-row fixture for finite 1–1000 real request bursts, not the
  // 5000-row workload or app HTTP admission/Supabase SLA. Only synthetic rows.
  const owner = await pool.connect();
  try {
    await owner.query(
      "DELETE FROM question_search_index WHERE question_id IN (SELECT id FROM questions WHERE question_number>200)",
    );
    await owner.query("ANALYZE question_search_index");
  } finally {
    owner.release();
  }
  for (const count of [1, 10, 50, 100, 250, 500, 1000]) {
    for (const enabled of [false, true]) {
      const durations = [],
        waits = [],
        failures = [];
      const start = performance.now();
      await Promise.all(
        Array.from({ length: count }, async (_, i) => {
          const t = performance.now();
          let c;
          try {
            c = await identityClient("free");
            waits.push(performance.now() - t);
            const term = i % 5 === 0 ? "नदी" : "असम्भव";
            const q = buildTextSearchQuery(
              "simple",
              term,
              identities.free.access,
              enabled,
            );
            await c.query(q.sql, q.pageParams);
          } catch (e) {
            failures.push(e.code || e.name);
          } finally {
            if (c) await release(c);
            durations.push(performance.now() - t);
          }
        }),
      );
      const elapsed = performance.now() - start;
      const row = {
        requests: count,
        enabled,
        rows: 200,
        pool: 10,
        latency: metrics(durations),
        identityAcquire: metrics(waits),
        failures: failures.length,
        rps: +((count / elapsed) * 1000).toFixed(1),
      };
      output.burst.push(row);
      log(row);
      assert.equal(failures.length, 0);
    }
  }
}

try {
  await seed();
  await aclAndParity();
  await measurements();
  // Optional bounded load phase for separate CI/manual benchmark time budget.
  if (process.env.TRSTPREP_DB_SEARCH_BURST === "1") await burstMeasurements();
  log({ benchmarkSummary: output });
} finally {
  // This benchmark commits only after proving application data starts empty.
  // The mandatory caller-owned fresh instance is destroyed after measurement.
  if (fixtureStarted)
    console.log(
      "Synthetic fixture database must now be destroyed by its disposable owner.",
    );
  await pool.end();
}
