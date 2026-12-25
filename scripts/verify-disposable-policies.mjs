#!/usr/bin/env node
// Real rollback-only synthetic fixture for migrations 203/204. Caller MUST own
// the disposable server; never use a tunnel or existing application instance.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { requireDisposableDatabaseUrl } from "./disposable-database.mjs";

if (process.env.TRSTPREP_DB_POLICY_REHEARSAL !== "1")
  throw new Error("Explicit disposable policy rehearsal opt-in required.");
const url = requireDisposableDatabaseUrl();
const client = new pg.Client({connectionString:url.toString(),ssl:false,connectionTimeoutMillis:5000,statement_timeout:30000});
const token = randomBytes(8).toString("hex");
const query = (sql,values) => client.query(sql,values);
const one = async (sql,values) => (await query(sql,values)).rows[0];
const role = async (name,id) => {
  assert.ok(["authenticated","anon","trstprep_app","postgres"].includes(name));
  await query("RESET ROLE");
  await query("SELECT set_config('app.current_user_id',$1,true),set_config('app.is_admin','false',true)",[String(id)]);
  if(name !== "postgres") await query(`SET LOCAL ROLE ${name}`);
};
const denied = async (sql,values) => {
  await query("SAVEPOINT denied_mutation");
  let result, error;
  try { result = await query(sql,values); } catch (e) { error=e; }
  await query("ROLLBACK TO SAVEPOINT denied_mutation");
  await query("RELEASE SAVEPOINT denied_mutation");
  if (error) assert.equal(error.code,"42501",error.message);
  else assert.equal(result.rowCount,0,"Forbidden mutation changed a row");
};
let initialSetPrivilege;
try {
  await client.connect();
  initialSetPrivilege = (await one("SELECT pg_has_role(session_user,'trstprep_app','SET') AS allowed")).allowed;
  await query("BEGIN");
  // A non-superuser provider creator can lack SET membership. The hosted
  // disposable CI service prepares that single membership via its local
  // provider admin and verifies restoration in an EXIT trap. Never self-grant
  // here: the pinned Supabase build crashes on that particular operation.
  assert.equal(initialSetPrivilege,true,"Disposable fixture SET role membership must be prepared by the owner");
  const idx = await one(`SELECT i.indisvalid, i.indisready, am.amname, pg_get_indexdef(i.indexrelid) AS def
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam
    WHERE i.indexrelid='public.idx_search_text_fts_simple'::regclass`);
  assert.equal(idx.indisvalid,true);
  assert.equal(idx.indisready,true);
  assert.equal(idx.amname,"gin");
  assert.match(idx.def,/simple/);
  const owner = (await one("INSERT INTO users(name,email,password,role,is_active,is_email_verified,category) VALUES($1,$2,'unusable-synthetic-password','user',true,true,'UR') RETURNING id",["Synthetic owner",`policy-owner-${token}@example.invalid`])).id;
  const other = (await one("INSERT INTO users(name,email,password,role,is_active,is_email_verified,category) VALUES($1,$2,'unusable-synthetic-password','user',true,true,'UR') RETURNING id",["Synthetic other",`policy-other-${token}@example.invalid`])).id;
  const test = (await one("INSERT INTO tests(slug,title,category,type,test_type,total_questions,total_marks,duration,is_pro,is_active,status,content_source) VALUES($1,'Synthetic policy test','ssc','Free','mock',1,2,60,false,true,'published','database') RETURNING id",[`synthetic-policy-${token}`])).id;
  const free = (await one("INSERT INTO questions(question_number,question_text,question_text_hi,options,correct_option,category,is_practice,is_active,is_deleted,status,tags,language) VALUES(1,'Synthetic river','नदी का नाम',ARRAY['a','b'],0,'practice',true,true,false,'active',ARRAY['practice'],'hi') RETURNING id")).id;
  const pro = (await one("INSERT INTO questions(question_number,question_text,question_text_hi,options,correct_option,category,is_practice,is_active,is_deleted,status,tags,language) VALUES(2,'Synthetic restricted','नदी गुप्त',ARRAY['a','b'],0,'practice',true,true,false,'active',ARRAY['practice','pro'],'hi') RETURNING id")).id;
  await query("INSERT INTO question_search_index(question_id,search_text,language,is_indexed) VALUES($1,'नदी का नाम','hi',true),($2,'नदी गुप्त','hi',true)",[free,pro]);
  const modern = {adaptiveSession:true};
  const legacy = {startingDifficulty:"medium",questionHistory:[],difficultyHistory:[]};
  const attempt = async (user,metadata,status="in_progress") => (await one("INSERT INTO attempts(user_id,test_id,metadata,status) VALUES($1,$2,$3,$4) RETURNING id",[user,test,metadata,status])).id;
  const own = await attempt(owner,modern);
  const old = await attempt(owner,legacy,"paused");
  const normal = await attempt(owner,{},"paused");
  const someoneElse = await attempt(other,modern);
  const answer = (await one("INSERT INTO attempt_answers(attempt_id,question_id,selected_option,is_correct) VALUES($1,$2,0,true) RETURNING id",[own,free])).id;

  const directHelper = (await one("SELECT has_function_privilege('authenticated','public.current_user_id_setting()','EXECUTE') AS granted")).granted;
  await role("authenticated",owner);
  // Existing ACL may already deny all direct client attempts; don't grant
  // privileges merely to exercise a more permissive hypothetical environment.
  if (directHelper) {
    assert.equal((await query("UPDATE attempts SET time_spent=12 WHERE id=$1",[normal])).rowCount,1);
    assert.equal((await query("SELECT id FROM attempts WHERE id=$1",[normal])).rowCount,1);
  } else await denied("UPDATE attempts SET time_spent=12 WHERE id=$1",[normal]);
  for (const id of [own,old]) {
    await denied("SELECT metadata FROM attempts WHERE id=$1",[id]);
    await denied("UPDATE attempts SET time_spent=999 WHERE id=$1",[id]);
    await denied("DELETE FROM attempts WHERE id=$1",[id]);
  }
  await denied("UPDATE attempts SET metadata=$2 WHERE id=$1",[normal,modern]);
  await denied("INSERT INTO attempts(user_id,test_id,metadata,status) VALUES($1,$2,$3,'paused')",[owner,test,modern]);
  await denied("INSERT INTO attempts(user_id,test_id,metadata,status) VALUES($1,$2,$3,'paused')",[owner,test,legacy]);
  await denied("SELECT is_correct FROM attempt_answers WHERE id=$1",[answer]);
  await denied("UPDATE attempt_answers SET selected_option=1 WHERE id=$1",[answer]);
  await denied("DELETE FROM attempt_answers WHERE id=$1",[answer]);
  await denied("INSERT INTO attempt_answers(attempt_id,question_id,selected_option) VALUES($1,$2,1)",[own,pro]);
  await denied("SELECT * FROM question_search_index WHERE question_id=$1",[free]);
  await denied("SELECT public.question_fts_candidate_ids($1,'simple')",["नदी"]);

  await role("anon",owner);
  await denied("SELECT public.question_fts_candidate_ids($1,'simple')",["नदी"]);
  await denied("SELECT metadata FROM attempts WHERE id=$1",[own]);
  await denied("UPDATE attempts SET time_spent=999 WHERE id=$1",[own]);
  await denied("DELETE FROM attempts WHERE id=$1",[own]);

  await role("trstprep_app",owner);
  assert.equal((await query("UPDATE attempts SET time_spent=13 WHERE id=$1",[own])).rowCount,1);
  assert.equal((await query("UPDATE attempts SET time_spent=13 WHERE id=$1",[normal])).rowCount,1);
  assert.equal((await query("UPDATE attempts SET time_spent=13 WHERE id=$1",[someoneElse])).rowCount,0);
  assert.equal((await query("INSERT INTO attempt_answers(attempt_id,question_id,selected_option) VALUES($1,$2,1)",[own,pro])).rowCount,1);
  await denied("INSERT INTO attempt_answers(attempt_id,question_id,selected_option) VALUES($1,$2,1)",[someoneElse,pro]);
  const match = await query("SELECT question_id FROM question_search_index WHERE to_tsvector('pg_catalog.simple'::regconfig,COALESCE(search_text,''::text)) @@ plainto_tsquery('pg_catalog.simple'::regconfig,$1) AND question_id=ANY($2::bigint[]) ORDER BY question_id",["नदी",[free,pro]]);
  assert.deepEqual(match.rows.map(row=>Number(row.question_id)),[free]);
  // 206: the bounded definer returns exactly the caller's raw-index-policy
  // eligible IDs in this narrow fixture, never the hidden Pro candidate.
  const candidateIds=(await one("SELECT public.question_fts_candidate_ids($1,'simple') AS ids",["नदी"])).ids;
  const visibleIds=await query("SELECT id FROM question_search_index WHERE to_tsvector('pg_catalog.simple'::regconfig,COALESCE(search_text,''::text)) @@ plainto_tsquery('pg_catalog.simple'::regconfig,$1)",["नदी"]);
  assert.deepEqual(candidateIds.map(String).sort(),visibleIds.rows.map(r=>String(r.id)).sort());
  assert.equal(candidateIds.length,1);
  console.log("Migration 206 actual restricted candidate ACL/ID equality passed.");
  // RLS is a security barrier: the non-leakproof FTS operator may not be
  // pushed ahead of policy evaluation. Verify owner index capability, NOT
  // an unsupported restricted-role speed claim.
  const restrictedPlan = await query("EXPLAIN SELECT question_id FROM question_search_index WHERE to_tsvector('pg_catalog.simple'::regconfig,COALESCE(search_text,''::text)) @@ plainto_tsquery('pg_catalog.simple'::regconfig,$1)",["नदी"]);
  console.log("Restricted search plan:",restrictedPlan.rows[0]["QUERY PLAN"]);
  await role("postgres",owner);
  // Transaction-local artificial positive control: even if the preexisting
  // helper ACL were relaxed, 205 blocks direct adaptive rows while standard
  // owned attempts still work. These grants are rolled back with all fixtures.
  if (!directHelper) {
    await query("GRANT EXECUTE ON FUNCTION public.current_user_id(), public.current_user_id_setting(), public.current_is_admin(), public.is_service_role() TO authenticated");
    await role("authenticated",owner);
    assert.equal((await query("SELECT id FROM attempts WHERE id=$1",[normal])).rowCount,1);
    assert.equal((await query("UPDATE attempts SET time_spent=14 WHERE id=$1",[normal])).rowCount,1);
    for (const id of [own,old]) {
      await denied("SELECT metadata FROM attempts WHERE id=$1",[id]);
      await denied("UPDATE attempts SET time_spent=999 WHERE id=$1",[id]);
    }
    await denied("SELECT is_correct FROM attempt_answers WHERE id=$1",[answer]);
    await denied("INSERT INTO attempt_answers(attempt_id,question_id,selected_option) VALUES($1,$2,1)",[own,pro]);
    await role("postgres",owner);
  }
  await query("SET LOCAL enable_seqscan=off");
  const plan = await query("EXPLAIN SELECT question_id FROM question_search_index WHERE to_tsvector('pg_catalog.simple'::regconfig,COALESCE(search_text,''::text)) @@ plainto_tsquery('pg_catalog.simple'::regconfig,$1)",["नदी"]);
  assert.match(plan.rows.map(row=>row["QUERY PLAN"]).join("\n"),/idx_search_text_fts_simple/);
  await role("postgres",owner);
  const dangerous = await query(`SELECT r.rolname,t.relname FROM pg_roles r CROSS JOIN pg_class t
    WHERE r.rolname IN ('anon','authenticated','trstprep_app')
      AND t.oid IN ('public.attempts'::regclass,'public.attempt_answers'::regclass,'public.question_search_index'::regclass)
      AND (has_table_privilege(r.rolname,t.oid,'TRUNCATE') OR has_table_privilege(r.rolname,t.oid,'TRIGGER'))`);
  console.log("Migration 203 adaptive guards + owner runtime and 204 Hindi FTS/index checks passed; owner GIN plan available.");
  assert.deepEqual(dangerous.rows,[],"Nonowner TRUNCATE/TRIGGER grants bypass row protections");
  const service = await one("SELECT has_table_privilege('service_role','public.attempts','TRUNCATE') AS can_truncate, has_table_privilege('service_role','public.attempts','TRIGGER') AS can_trigger");
  assert.equal(service.can_truncate,true);
  assert.equal(service.can_trigger,true);
  const candidateAcl=await query("SELECT rolname,has_function_privilege(rolname,'public.question_fts_candidate_ids(text,text)','EXECUTE') AS granted FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role','trstprep_app') ORDER BY rolname");
  assert.deepEqual(candidateAcl.rows,[{rolname:"anon",granted:false},{rolname:"authenticated",granted:false},{rolname:"service_role",granted:false},{rolname:"trstprep_app",granted:true}]);
  console.log("Migration 205 direct adaptive reads and nonowner TRUNCATE/TRIGGER protection passed.");
} finally {
  try {
    await query("ROLLBACK");
    if(initialSetPrivilege!==undefined) {
      const restored=(await one("SELECT pg_has_role(session_user,'trstprep_app','SET') AS allowed")).allowed;
      assert.equal(restored,initialSetPrivilege,"Disposable SET role grant must roll back");
    }
  } finally {
    await client.end().catch(()=>{});
  }
}
