import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

const database=new URL("../../apps/backend/src/infrastructure/database/",import.meta.url);
const migration=await readFile(new URL("migrations/207_browser_nonrow_acl_and_invoker_views.sql",database),"utf8");
const names=new Set([...migration.match(/app_relations constant text\[\] := ARRAY\[([\s\S]*?)\];/)[1].matchAll(/'([a-z0-9_]+)'/g)].map(m=>m[1]));

test("207 explicit app-only allowlist covers historical checkpoint and app forward tables without provider schemas",async()=>{
  const files=(await readdir(new URL("bootstrap/",database))).filter(n=>n.startsWith("02_tables"));
  for(const file of files) {
    const sql=await readFile(new URL("bootstrap/"+file,database),"utf8");
    for(const match of sql.matchAll(/CREATE TABLE public\.([a-z0-9_]+)\s*\(/g))assert.ok(names.has(match[1]),match[1]);
  }
  for(const file of (await readdir(new URL("migrations/",database))).filter(n=>/^\d{3}[a-z]?_/.test(n)&&Number(n.slice(0,3))<=206)) {
    const sql=await readFile(new URL("migrations/"+file,database),"utf8");
    for(const match of sql.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi))assert.ok(names.has(match[1].toLowerCase()),match[1]);
  }
  for(const view of ["ai_logs","v_group_messages","study_material_stats","v_user_topic_performance"])assert.ok(names.has(view));
  assert.match(migration,/n\.nspname='public' AND c\.relname=ANY\(app_relations\)/);
  assert.doesNotMatch(migration,/ON ALL TABLES IN SCHEMA|ALTER SCHEMA|REVOKE ALL/);
});
test("207 revokes only nonrow browser privileges and fails closed on effective inherited access",()=>{
  assert.match(migration,/REVOKE TRUNCATE, TRIGGER, MAINTAIN ON TABLE public\.%I FROM anon, authenticated/);
  assert.match(migration,/REVOKE TRUNCATE, TRIGGER, MAINTAIN ON TABLES FROM anon, authenticated/);
  assert.match(migration,/Browser nonrow privileges still present/);
  assert.match(migration,/ALTER VIEW public\.%I SET \(security_invoker=true\)/);
  assert.match(migration,/BEGIN;\s*SET LOCAL lock_timeout = '5s';/);
  assert.doesNotMatch(migration,/REVOKE[^;\n]*(SELECT|INSERT|UPDATE|DELETE|REFERENCES|service_role|trstprep_app)/);
  assert.doesNotMatch(migration,/DISABLE ROW LEVEL SECURITY|DROP POLICY|DROP VIEW/);
});
test("disposable role gate exercises real nonrow denial and compatibility view positive control",async()=>{
  const testFile=await readFile(new URL("../verify-disposable-policies.mjs",import.meta.url),"utf8");
  assert.match(testFile,/TRSTPREP_DB_POLICY_REHEARSAL/);
  assert.match(testFile,/await denied\("TRUNCATE public\.login_attempts"\)/);
  assert.match(testFile,/await denied\("CREATE TRIGGER synthetic_policy_probe/);
  assert.match(testFile,/assert\.deepEqual\(viewLog\.rows,baseLog\.rows\)/);
  assert.match(testFile,/await query\("ROLLBACK"\)/);
  assert.match(testFile,/assert\.deepEqual\(serviceStill,\{truncate:true,trigger:true,maintain:true\}\)/);
});
