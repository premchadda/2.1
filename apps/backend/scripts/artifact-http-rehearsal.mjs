import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { performance } from "node:perf_hooks";
import pg from "pg";
const fail = (x) => {
  throw new Error(x);
};
if (
  process.env.TRSTPREP_ARTIFACT_HTTP_DISPOSABLE !== "1" ||
  process.env.TRSTPREP_DISPOSABLE_BOOTSTRAP !== "1" ||
  process.env.NODE_ENV !== "test"
)
  fail("explicit disposable staging flags required");
const url = new URL(process.env.DATABASE_URL || "");
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
  !["/postgres", "/trstprep_artifact_http"].includes(url.pathname) ||
  [...url.searchParams].some(([k, v]) => k !== "sslmode" || v !== "disable")
)
  fail("loopback disposable PostgreSQL only");
for (const k of [
  "DATABASE_APP_URL",
  "DATABASE_APP_READ_URL",
  "DATABASE_READ_URL",
  "REDIS_URL",
  "UPSTASH_REDIS_REST_URL",
  "SUPABASE_URL",
])
  if (process.env[k]) fail("refuse preconfigured connector " + k);
url.searchParams.set("sslmode", "disable");
process.env.DATABASE_URL = url.href;
process.env.JWT_SECRET = "Aa1!" + randomBytes(32).toString("hex");
process.env.JWT_REFRESH_SECRET = "Bb2@" + randomBytes(32).toString("hex");
process.env.REQUIRE_RLS_APP_ROLE = "false";
process.env.PG_POOL_MAX = "5";
const role = process.env.TRSTPREP_ARTIFACT_HTTP_ROLE || "owner";
if (!["owner", "restricted"].includes(role)) fail("invalid role mode");
const db = new pg.Client({ connectionString: url.href, ssl: false });
await db.connect();
let server;
const q = (sql, args) => db.query(sql, args);
const prefix = "artifact-http-" + randomBytes(5).toString("hex");
try {
  const guard = (
    await q(
      "SELECT to_regclass('public.assessment_revision_artifacts') artifact,(SELECT count(*)::int FROM tests WHERE slug NOT LIKE 'artifact-http-%') other_tests,(SELECT count(*)::int FROM attempts a JOIN tests t ON t.id=a.test_id WHERE t.slug NOT LIKE 'artifact-http-%') other_attempts",
    )
  ).rows[0];
  assert(
    guard.artifact && guard.other_tests === 0 && guard.other_attempts === 0,
    "staged migration and empty synthetic schema required",
  );
  if (role === "restricted") {
    const pw = randomBytes(32).toString("hex");
    await q(`ALTER ROLE trstprep_app LOGIN PASSWORD '${pw}'`);
    const appUrl = new URL(url);
    appUrl.username = "trstprep_app";
    appUrl.password = pw;
    process.env.DATABASE_APP_URL = appUrl.href;
  }
  const N = 200,
    P = 11;
  await q("BEGIN");
  const series = (
    await q(
      "INSERT INTO test_series(slug,title,category,is_pro,is_active,total_tests) VALUES($1,'Synthetic artifact series','ssc',false,true,1) RETURNING id",
      [prefix + "-series"],
    )
  ).rows[0].id;
  const test = (
    await q(
      "INSERT INTO tests(series_id,slug,title,category,type,test_type,total_questions,total_marks,duration,negative_marking,is_pro,is_active,status,content_source,shuffle_questions,shuffle_options,published_at,timing_config) VALUES($1,$2,'Synthetic artifact benchmark','ssc','Free','mock',$3,$4,60,1,false,true,'published','database',true,true,now(),'{\"mode\":\"overall\",\"navigationMode\":\"free\"}'::jsonb) RETURNING id,public_id",
      [series, prefix + "-test", N, N * 3],
    )
  ).rows[0];
  const section = (
    await q(
      "INSERT INTO test_sections(test_id,name,duration,marks_per_question,negative_marks,expected_questions,total_questions,total_marks,display_order,component_level) VALUES($1,'English',60,3,1,$2,$2,$3,1,'section') RETURNING id",
      [test.id, N, N * 3],
    )
  ).rows[0].id;
  const passages = [];
  for (let i = 0; i < P; i++)
    passages.push(
      (
        await q(
          "INSERT INTO passages(title,content,content_hi) VALUES($1,$2,$3) RETURNING id",
          [
            "Passage " + i,
            "Original passage " + i + " " + "ordinary text ".repeat(80),
            "मूल अनुच्छेद " + i,
          ],
        )
      ).rows[0].id,
    );
  const seeded = (
    await q(
      `WITH source AS (SELECT i,ARRAY[gen_random_uuid()::text,gen_random_uuid()::text,gen_random_uuid()::text,gen_random_uuid()::text] AS ids FROM generate_series(1,$1::int) i)
 INSERT INTO questions(series_id,question_number,question_text,question_text_hi,options,options_hi,correct_option,correct_answer,marks,negative_marks,section,explanation,explanation_hi,status,type,question_type,is_active,option_ids,correct_option_ids,passage_id)
 SELECT $3::int,i,'Original question '||i||' '||repeat('sample text ',20),'मूल प्रश्न '||i,ARRAY['A-'||i,'B-'||i,'C-'||i,'D-'||i],ARRAY['क-'||i,'ख-'||i,'ग-'||i,'घ-'||i],(i-1)%4,(i-1)%4,3,1,'English','Original explanation '||i||' '||repeat('sample review ',25),'मूल विवरण '||i,'published','mcq','single_correct',true,ids,ARRAY[ids[(i-1)%4+1]],CASE WHEN i<=55 THEN ($2::int[])[(i-1)/5+1] ELSE NULL END FROM source ORDER BY i RETURNING id,public_id,question_number,question_text,explanation,correct_option,correct_option_ids,passage_id`,
      [N, passages, series],
    )
  ).rows;
  await q(
    "INSERT INTO test_questions(test_id,question_id,section_id,question_number,order_index,marks,negative_marks) SELECT $1,q.id,$2,q.question_number,q.question_number,3,1 FROM questions q WHERE q.id=ANY($3::int[])",
    [test.id, section, seeded.map((x) => x.id)],
  );
  await q("COMMIT");
  console.log("[artifact-http] seeded fixture", {
    role,
    questions: seeded.length,
    passages: passages.length,
  });
  const { app } = await import("../src/app-port5001.js");
  const { generateToken } = await import("../src/modules/auth/auth.service.js");
  const { getWritePool } = await import("../config/database-replicas.js");
  const actualRole = (
    await getWritePool().query(
      "SELECT current_user AS role,rolbypassrls FROM pg_roles WHERE rolname=current_user",
    )
  ).rows[0];
  assert.equal(
    actualRole.role,
    role === "restricted" ? "trstprep_app" : decodeURIComponent(url.username),
  );
  if (role === "restricted") assert.equal(actualRole.rolbypassrls, false);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  let userSeq = 0;
  async function createUser() {
    const n = ++userSeq;
    const user = (
      await q(
        "INSERT INTO users(name,email,password,role,is_active,is_email_verified,category) VALUES($1,$2,'unusable-synthetic-password','user',true,true,'UR') RETURNING id",
        ["Synthetic " + n, prefix + "-" + n + "@example.invalid"],
      )
    ).rows[0];
    const sid = randomUUID();
    await q(
      "INSERT INTO user_sessions(id,session_id,user_id,is_active,expires_at,created_at,last_active,last_activity,session_type) VALUES($1,$1,$2,true,now()+interval '1 day',now(),now(),now(),'web')",
      [sid, user.id],
    );
    return {
      ...user,
      token: generateToken(user.id, "user", {
        claims: { sessionId: sid, type: "web" },
        expiresIn: "1h",
      }),
      csrf: null,
    };
  }
  async function req(user, path, method = "GET", body, expected = 200) {
    const t = performance.now();
    const response = await fetch(base + path, {
      method,
      signal: AbortSignal.timeout(30000),
      headers: {
        authorization: "Bearer " + user.token,
        origin: base,
        "content-type": "application/json",
        ...(user.csrf ? { "x-csrf-token": user.csrf } : {}),
        ...(method === "GET" ? { "cache-control": "no-cache" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = await response.json();
    const ms = performance.now() - t;
    user.csrf = response.headers.get("x-csrf-token") || user.csrf;
    assert(
      (Array.isArray(expected) ? expected : [expected]).includes(
        response.status,
      ),
      method +
        " " +
        path +
        " -> " +
        response.status +
        " " +
        (json.code ?? json.message ?? ""),
    );
    if (response.status < 400)
      assert.equal(json.success, true, method + " " + path);
    return { json, ms, status: response.status };
  }
  const byId = new Map(
    seeded.flatMap((row) => [
      [String(row.id), row],
      [row.public_id, row],
    ]),
  );
  const keyFor = (q) => byId.get(String(q.id ?? q._id));
  const privateKeys = new Set([
    "artifactHash",
    "artifact_hash",
    "preparedArtifact",
    "sourcePlacementOrdinal",
    "contentOrdinal",
    "content_ordinal",
  ]);
  const noPrivate = (o) => {
    if (Array.isArray(o)) {
      o.forEach(noPrivate);
      return;
    }
    if (o && typeof o === "object") {
      for (const [k, v] of Object.entries(o)) {
        assert(!privateKeys.has(k), "private field leaked: " + k);
        noPrivate(v);
      }
    }
  };
  function verifyDelivery(qs) {
    assert.equal(qs.length, N);
    const ids = new Set();
    for (const item of qs) {
      const source = keyFor(item);
      assert(source, "unknown question");
      ids.add(source.id);
      assert(
        !Object.hasOwn(item, "correctAnswer") &&
          !Object.hasOwn(item, "correctOption") &&
          !Object.hasOwn(item, "explanation") &&
          !Object.hasOwn(item, "correctOptionIds"),
        "answer leaked",
      );
      assert.equal(item.optionIds.length, 4);
    }
    assert.equal(ids.size, N);
    noPrivate(qs);
  }
  const normalizedDelivery = (qs) =>
    qs.map((x) => ({
      id: x.id,
      text: x.questionText ?? x.question,
      options: x.options,
      optionIds: x.optionIds,
      passage: x.passage ?? null,
    }));
  async function begin(compact) {
    console.log("[artifact-http] begin", { role, compact });
    process.env.TRSTPREP_REVISION_ARTIFACTS = compact ? "true" : "false";
    const user = await createUser();
    await req(user, "/api/tests/" + test.id);
    assert(user.csrf, "CSRF not bootstrapped");
    const prepared = await req(
      user,
      "/api/tests/" + test.id + "/prepare",
      "POST",
      {},
    );
    assert.equal(
      prepared.json.prepared,
      true,
      "revision preparation did not complete",
    );
    const start = await req(user, "/api/tests/" + test.id + "/start", "POST", {
      includeQuestions: true,
    });
    const data = start.json.data;
    assert.equal(data.action, "created");
    assert(data.attemptId);
    assert.equal(data.questionsPinned, true);
    noPrivate(start.json);
    const persisted = (
      await q(
        "SELECT id,user_id,test_id,test_revision_id,artifact_hash,metadata,started_at FROM attempts WHERE user_id=$1 AND test_id=$2 ORDER BY id DESC LIMIT 1",
        [user.id, test.id],
      )
    ).rows[0];
    assert(persisted && persisted.test_revision_id);
    assert.equal(
      Boolean(persisted.artifact_hash),
      compact,
      "unexpected writer mode",
    );
    assert.equal(Number(persisted.metadata.questionSnapshotCount), N);
    const preload = data.preloadedQuestions;
    assert(Array.isArray(preload), "start preload missing");
    verifyDelivery(preload);
    const get = await req(
      user,
      "/api/tests/" +
        test.id +
        "/questions?attemptId=" +
        encodeURIComponent(data.attemptId),
    );
    verifyDelivery(get.json.data);
    assert.deepEqual(
      normalizedDelivery(preload),
      normalizedDelivery(get.json.data),
    );
    return {
      user,
      data,
      persisted,
      questions: preload,
      metrics: {
        prepare: prepared.ms,
        startFirstQuestion: start.ms,
        sectionLoad: get.ms,
      },
    };
  }
  async function finish(run) {
    console.log("[artifact-http] finish", {
      role,
      compact: Boolean(run.persisted.artifact_hash),
    });
    const { user, data, persisted, questions } = run;
    const answers = [];
    for (const item of questions) {
      const src = keyFor(item);
      const i = src.question_number;
      if (i > 160) continue;
      const correct = item.optionIds.indexOf(src.correct_option_ids[0]);
      assert(correct >= 0);
      const chosen = i <= 140 ? correct : (correct + 1) % 4;
      answers.push({
        questionId: item.id,
        selectedOption: chosen,
        selectedOptionIds: [item.optionIds[chosen]],
        timeSpent: 1,
      });
    }
    const clientSeq = Number(data.clientSeq ?? 0) + 1;
    const payload = {
      attemptId: data.attemptId,
      answers,
      timeSpent: 2,
      markedForReview: [],
      sectionTimers: {},
      currentSection: String(section),
    };
    const saved = await req(
      user,
      "/api/tests/" + test.id + "/autosave",
      "PUT",
      { ...payload, clientSeq, baseClientSeq: clientSeq - 1 },
    );
    assert.equal(
      Number(saved.json.clientSeq ?? saved.json.data?.clientSeq),
      clientSeq,
    );
    noPrivate(saved.json);
    const before = (
      await q(
        "SELECT client_seq,answers,current_section FROM attempts WHERE id=$1",
        [persisted.id],
      )
    ).rows[0];
    assert.equal(Number(before.client_seq), clientSeq);
    assert.equal(before.answers.length, 160);
    assert.equal(String(before.current_section), String(section));
    const submitted = await req(
      user,
      "/api/tests/" + test.id + "/submit",
      "PUT",
      { ...payload, answeringTimeSeconds: 2 },
    );
    noPrivate(submitted.json);
    const graded = (
      await q(
        "SELECT status,is_completed,score,correct,wrong,unattempted,artifact_hash,test_revision_id FROM attempts WHERE id=$1",
        [persisted.id],
      )
    ).rows[0];
    assert.equal(graded.status, "completed");
    assert.equal(graded.is_completed, true);
    assert.equal(Number(graded.score), 400);
    assert.equal(Number(graded.correct), 140);
    assert.equal(Number(graded.wrong), 20);
    assert.equal(Number(graded.unattempted), 40);
    assert.equal(graded.artifact_hash, persisted.artifact_hash);
    assert.equal(graded.test_revision_id, persisted.test_revision_id);
    const result = await req(
      user,
      "/api/tests/" + test.id + "/result/" + encodeURIComponent(data.attemptId),
    );
    noPrivate(result.json);
    const r = result.json.data;
    assert.equal(r.questionsPinned, true);
    assert.equal(Number(r.score), 400);
    assert.equal(Number(r.correct), 140);
    assert.equal(Number(r.wrong), 20);
    assert.equal(Number(r.unattempted), 40);
    assert.equal(r.questions.length, N);
    for (const item of r.questions) {
      const src = keyFor(item);
      assert(src);
      assert.equal(item.questionText, src.question_text);
      assert.equal(item.explanation, src.explanation);
    }
    const latest = await req(user, "/api/tests/" + test.id + "/result");
    assert.equal(String(latest.json.data.attemptId), String(r.attemptId));
    assert.equal(Number(latest.json.data.score), 400);
    noPrivate(latest.json);
    return {
      ...run.metrics,
      autosave: saved.ms,
      submit: submitted.ms,
      exactResult: result.ms,
      latestResult: latest.ms,
      total:
        run.metrics.startFirstQuestion +
        run.metrics.sectionLoad +
        saved.ms +
        submitted.ms +
        result.ms,
    };
  }
  const sample = { legacy: [], artifact: [] };
  for (let i = 0; i < 4; i++) {
    for (const compact of i % 2 ? [true, false] : [false, true]) {
      const m = await finish(await begin(compact));
      if (i > 0) sample[compact ? "artifact" : "legacy"].push(m);
    }
  }
  const oldRun = await begin(true);
  const src = seeded[0],
    original = { ...src };
  const updatedText = "Edited synthetic question " + src.question_number,
    updatedExplanation = "Edited synthetic explanation " + src.question_number;
  const edited = (
    await q(
      "UPDATE questions SET question_text=$1,explanation=$2,correct_option=(correct_option+1)%4,correct_answer=(correct_option+1)%4,correct_option_ids=ARRAY[option_ids[(correct_option+1)%4+1]],updated_at=now() WHERE id=$3 RETURNING id,public_id,question_number,question_text,explanation,correct_option,correct_option_ids,passage_id",
      [updatedText, updatedExplanation, src.id],
    )
  ).rows[0];
  const { publishTestRevision } =
    await import("../src/modules/tests/testRevisions.service.js");
  await q("BEGIN");
  let newRev;
  try {
    newRev = await publishTestRevision(db, test.id, oldRun.user.id);
    await q("COMMIT");
  } catch (e) {
    await q("ROLLBACK");
    throw e;
  }
  assert.notEqual(String(newRev.id), oldRun.persisted.test_revision_id);
  const oldGet = await req(
    oldRun.user,
    "/api/tests/" +
      test.id +
      "/questions?attemptId=" +
      encodeURIComponent(oldRun.data.attemptId),
  );
  assert.equal(
    oldGet.json.data.find((item) => keyFor(item).id === original.id)
      .questionText,
    original.question_text,
  );
  await finish(oldRun);
  byId.set(String(edited.id), edited);
  byId.set(edited.public_id, edited);
  const newRun = await begin(true);
  assert.notEqual(
    newRun.persisted.test_revision_id,
    oldRun.persisted.test_revision_id,
  );
  assert.notEqual(
    newRun.persisted.artifact_hash,
    oldRun.persisted.artifact_hash,
  );
  assert.equal(
    newRun.questions.find((item) => keyFor(item).id === edited.id).questionText,
    updatedText,
  );
  await finish(newRun);
  const intruder = await createUser();
  await req(intruder, "/api/tests/" + test.id);
  await req(
    intruder,
    "/api/tests/" +
      test.id +
      "/questions?attemptId=" +
      encodeURIComponent(oldRun.data.attemptId),
    "GET",
    null,
    [403, 404],
  );
  await req(
    intruder,
    "/api/tests/" +
      test.id +
      "/result/" +
      encodeURIComponent(oldRun.data.attemptId),
    "GET",
    null,
    [403, 404],
  );
  const median = (items) =>
    Object.fromEntries(
      Object.keys(items[0]).map((k) => [
        k,
        +[...items.map((x) => x[k])]
          .sort((a, b) => a - b)
          [Math.floor(items.length / 2)].toFixed(2),
      ]),
    );
  console.log(
    JSON.stringify(
      {
        actualSchemaHttp: true,
        role,
        questions: N,
        passages: P,
        pairsMeasured: 3,
        correctness: {
          score: 400,
          correct: 140,
          wrong: 20,
          skipped: 40,
          ownerIsolation: true,
          revisionPin: true,
          preloadAndGetParity: true,
          artifactWriterExercised: true,
        },
        medianMs: {
          legacy: median(sample.legacy),
          artifact: median(sample.artifact),
        },
      },
      null,
      2,
    ),
  );
} finally {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  await db.end();
}
process.exit(0);
