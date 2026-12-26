import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scripts=new URL("../",import.meta.url);
const source=new URL("../../content-pipeline/raw-sources/reference-data/Master%20Syllabus.txt",import.meta.url);
test("all syllabus readers target tracked canonical input rather than deleted docs directory",async()=>{
  assert.ok((await stat(source)).size>0);
  for(const file of ["parse_master_syllabus.js","inspect-physics-node.js","import-syllabus.js","build_syllabus_brain.py"]){
    const code=await readFile(new URL(file,scripts),"utf8");
    assert.match(code,/content-pipeline[\s\S]{0,50}raw-sources[\s\S]{0,50}reference-data/);
    assert.doesNotMatch(code,/docs\/reference-data|["']docs["']\s*,\s*["']reference-data/);
  }
});
test("offline parse-only succeeds without a database and rejects conflicting write flags",()=>{
  const script=fileURLToPath(new URL("import-syllabus.js",scripts));
  const env={PATH:process.env.PATH,HOME:process.env.HOME};
  const parsed=spawnSync(process.execPath,[script,"--parse-only"],{cwd:"/tmp",env,encoding:"utf8"});
  assert.equal(parsed.status,0,parsed.stderr);
  assert.match(parsed.stdout,/3094 syllabus nodes across 8 top-level branches \(offline; no database\)/);
  const rejected=spawnSync(process.execPath,[script,"--parse-only","--execute"],{cwd:"/tmp",env,encoding:"utf8"});
  assert.notEqual(rejected.status,0);
  assert.match(rejected.stderr,/Choose only one/);
});
test("importer uses canonical relations, exact active subject-name preflight and transaction guard",async()=>{
  const code=await readFile(new URL("import-syllabus.js",scripts),"utf8");
  for(const relation of ["subject_units","subject_chapters","subject_topics","subject_subtopics"])assert.ok(code.includes("public."+relation));
  assert.doesNotMatch(code,/(?:FROM|INTO) (?:units|chapters|topics|subtopics)\b/);
  assert.match(code,/is_active IS TRUE AND is_deleted IS NOT TRUE/);
  assert.match(code,/candidates\.length!==1/);
  assert.match(code,/requireDisposableDatabaseUrl\(\)/);
  assert.match(code,/BEGIN READ ONLY/);
  assert.match(code,/dryRun\|\|rehearse\?"ROLLBACK":"COMMIT"/);
});
