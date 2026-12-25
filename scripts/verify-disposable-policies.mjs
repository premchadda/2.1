#!/usr/bin/env node
// Real rollback-only synthetic fixture for migrations 203/204. Caller MUST own
// the disposable server; never use a tunnel or existing application instance.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { requireDisposableDatabaseUrl } from "./disposable-database.mjs";
import { verifyDoubtForum } from "./lib/verify-doubt-forum.mjs";
import { buildTextSearchQuery, FTS_CANDIDATE_CAP } from "../apps/backend/src/data/models/search/questionSearchTextQuery.js";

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
  // Bounded common-term fallback gate on the real planner: 130 synthetic,
  // entitled rows exceed the candidate cap, whereas the Hindi hit is rare.
  // Test semantic equality and skipped plan branches, not unstable timing.
  await role("postgres",owner);
  await query(`WITH fixture AS (
    INSERT INTO public.questions(question_number,question_text,options,correct_option,category,is_practice,is_active,is_deleted,status,tags,language)
    SELECT i,'Synthetic common question',ARRAY['A','B'],0,'practice',true,true,false,'active',ARRAY['practice'],'en'
    FROM generate_series(1001,1000+$1::integer) i RETURNING id
  )
  INSERT INTO public.question_search_index(question_id,search_text,language,is_indexed)
  SELECT id,'wavefivecommontoken','en',true FROM fixture`,[FTS_CANDIDATE_CAP+2]);
  await role("trstprep_app",owner);
  const capped=await one("SELECT cardinality(public.question_fts_candidate_ids('wavefivecommontoken','simple')) AS count");
  assert.equal(capped.count,FTS_CANDIDATE_CAP+1);
  for(const [term,offset,expected] of [["नदी",0,1],["wavefivecommontoken",10,20]]) {
    const options={limit:20,offset,isAdmin:false,canAccessPro:false};
    const original=buildTextSearchQuery("simple",term,options,false);
    const accelerated=buildTextSearchQuery("simple",term,options,true);
    const a=await query(original.sql,original.pageParams);
    const b=await query(accelerated.sql,accelerated.pageParams);
    assert.equal(a.rowCount,expected);
    assert.deepEqual(b.rows,a.rows);
    const result=await one("EXPLAIN (ANALYZE,FORMAT JSON) "+accelerated.sql,accelerated.pageParams);
    const rootPlan=result["QUERY PLAN"][0];
    const scans=[];
    const walk=(node)=>{
      if(node["Relation Name"]==="question_search_index")scans.push(node);
      for(const child of node.Plans||[])walk(child);
    };
    walk(rootPlan.Plan);
    assert.equal(scans.filter(scan=>scan["Actual Loops"]>0).length,1,`Only selected search branch may scan index (${term})`);
    assert.ok(scans.some(scan=>scan["Actual Loops"]===0),`Unused search branch not gated (${term})`);
    console.log(`Migration 206 ${offset===0?"rare":"common overflow"} exact page + single executed scan plan passed`);
  }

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

  // 207 application-only catalog and real role checks. No direct destructive
  // action is ever attempted outside this caller-owned rollback fixture.
  const migration207=await readFile(new URL("../apps/backend/src/infrastructure/database/migrations/207_browser_nonrow_acl_and_invoker_views.sql",import.meta.url),"utf8");
  const inventory=migration207.match(/app_relations constant text\[\] := ARRAY\[([\s\S]*?)\];/)[1];
  const names=[...inventory.matchAll(/'([a-z0-9_]+)'/g)].map(m=>m[1]);
  assert.ok(names.length>180);
  const browserNonrow=await query(`SELECT r.rolname,c.relname
    FROM pg_roles r CROSS JOIN pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE r.rolname IN ('anon','authenticated') AND n.nspname='public'
      AND c.relname=ANY($1::text[]) AND c.relkind IN ('r','p','v','m','f')
      AND has_table_privilege(r.rolname,c.oid,'TRUNCATE,TRIGGER,MAINTAIN')`,[names]);
  assert.deepEqual(browserNonrow.rows,[]);
  const views=await query(`SELECT c.relname,c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind='v' AND c.relname IN ('ai_logs','study_material_stats','v_group_messages')`);
  assert.equal(views.rowCount,3);
  for(const view of views.rows) assert.ok(view.reloptions.includes("security_invoker=true"),view.relname);
  const loginMarker=`policy-login-${token}@example.invalid`;
  await query("INSERT INTO login_attempts(email,ip_address,successful) VALUES($1,'192.0.2.1',false)",[loginMarker]);
  const logMarker=`synthetic-207-${token.slice(0,12)}`;
  const logId=(await one("INSERT INTO ai_generation_logs(entity_type,prompt) VALUES($1,'synthetic protected fixture') RETURNING id",[logMarker])).id;
  for(const directRole of ["anon","authenticated"]) {
    await role(directRole,owner);
    await denied("TRUNCATE public.login_attempts");
    await denied("CREATE TRIGGER synthetic_policy_probe BEFORE UPDATE ON public.login_attempts FOR EACH ROW EXECUTE FUNCTION pg_catalog.suppress_redundant_updates_trigger()");
    await denied("SELECT id FROM public.ai_logs WHERE id=$1",[logId]);
  }
  await role("trstprep_app",owner);
  await denied("SELECT id FROM public.ai_logs WHERE id=$1",[logId]);
  // A real backend admin identity still reads the protected view and its base
  // relation consistently; privilege on the runtime role is not revoked.
  await query("SELECT set_config('app.is_admin','true',true)");
  const baseLog=await query("SELECT id,prompt FROM public.ai_generation_logs WHERE id=$1",[logId]);
  const viewLog=await query("SELECT id,prompt FROM public.ai_logs WHERE id=$1",[logId]);
  assert.equal(baseLog.rowCount,1);
  assert.deepEqual(viewLog.rows,baseLog.rows);
  await role("postgres",owner);
  assert.equal((await query("SELECT id FROM login_attempts WHERE email=$1",[loginMarker])).rowCount,1);
  const serviceStill=await one("SELECT has_table_privilege('service_role','public.login_attempts','TRUNCATE') AS truncate, has_table_privilege('service_role','public.login_attempts','TRIGGER') AS trigger, has_table_privilege('service_role','public.login_attempts','MAINTAIN') AS maintain");
  assert.deepEqual(serviceStill,{truncate:true,trigger:true,maintain:true});
  console.log("Migration 207 browser nonrow ACL and security-invoker compatibility view checks passed.");
  await verifyDoubtForum(client, token);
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
