#!/usr/bin/env node
// Real PostgreSQL RLS, transactional replacement, PDF extraction + FTS.
// Use ONLY a fresh, disposable local schema restored/migrated by the reviewed
// bootstrap. Generate synthetic PDFs with rag-pdf-fixtures.py; install a
// supported parser in the selected Python environment, not the backend image.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const fixtureDir = resolve(process.argv[2] || ".");
const originalCwd = process.cwd();
const dir = await mkdtemp(resolve(tmpdir(), "trstprep-rag-fixture-"));
const slug = `rag_fixture_${randomBytes(6).toString("hex")}`;
const names = {
  mixed: `${slug}_mixed`,
  large: `${slug}_large`,
  rollback: `${slug}_rollback`,
};
const trigger = `${slug}_reject`;
let app;
let owner;
let prepared = false;
const originalFetch = globalThis.fetch;

function localUrl(value, username) {
  const url = new URL(value);
  assert.equal(url.protocol, "postgresql:");
  assert.equal(url.hostname, "127.0.0.1");
  assert.equal(url.username, username);
  assert.ok(url.port && url.password);
  assert.equal(url.hash, "");
  assert.ok(url.search === "" || url.search === "?sslmode=disable");
  return url;
}

try {
  assert.equal(process.env.TRSTPREP_RAG_DISPOSABLE, "1");
  const ownerUrl = localUrl(process.env.DATABASE_URL, "postgres");
  const appUrl = localUrl(process.env.DATABASE_APP_URL, "trstprep_app");
  assert.equal(appUrl.host, ownerUrl.host);
  assert.equal(appUrl.pathname, ownerUrl.pathname);
  for (const key of [
    "DATABASE_READ_URL",
    "DATABASE_APP_READ_URL",
    "PG_MIGRATION_DATABASE_URL",
  ]) assert.ok(!process.env[key], `Unset ${key} for this private fixture`);
  // Ensure no provider calls or repository dotenv secrets enter the test.
  for (const key of Object.keys(process.env)) {
    if (/^(OPENAI_|OPENROUTER_|AI_API_|AI_BASE_URL|SUPABASE_|SENTRY_|AWS_)/.test(key)) {
      delete process.env[key];
    }
  }
  globalThis.fetch = () => {
    throw new Error("External provider calls are forbidden by the fixture");
  };
  process.env.ENABLE_PDF_INGESTION = "true";
  process.env.NODE_ENV = "test";
  process.chdir(dir);
  const { getWritePool, getServicePool, runWithRequestIdentity } =
    await import("../config/database-replicas.js");
  app = getWritePool();
  owner = getServicePool();
  assert.notEqual(app, owner);
  assert.equal((await app.query("SELECT current_user AS role")).rows[0].role, "trstprep_app");
  assert.equal((await owner.query("SELECT current_user AS role")).rows[0].role, "postgres");
  assert.equal(
    (await owner.query("SELECT relrowsecurity AS rls FROM pg_class WHERE oid='public.document_chunks'::regclass")).rows[0].rls,
    true,
  );
  assert.equal(
    (await owner.query("SELECT count(*)::int AS n FROM document_chunks")).rows[0].n,
    0,
    "Rehearsal requires an empty disposable corpus; existing data is never touched",
  );
  prepared = true;
  const { ragService } = await import("../src/modules/ai/rag.service.js");
  const { pdfProcessor } = await import("../src/modules/ai/pdfProcessor.js");
  const admin = (fn) => runWithRequestIdentity({ userId: 42, isAdmin: true }, fn);
  const learner = (fn) => runWithRequestIdentity({ userId: 43, isAdmin: false }, fn);
  const rows = async (name) => (
    await owner.query(
      "SELECT chunk_index, content, tsv_content IS NOT NULL AS indexed FROM document_chunks WHERE document_name=$1 ORDER BY chunk_index",
      [name],
    )
  ).rows;

  await assert.rejects(
    learner(() => ragService.addDocument(names.mixed, "not authorized")),
    (error) => error.code === "RAG_INGESTION_FORBIDDEN",
  );
  const smallPdf = await readFile(resolve(fixtureDir, "mixed.pdf"));
  const small = await admin(() => pdfProcessor.processFile(names.mixed, smallPdf));
  assert.deepEqual(small, { success: true, chunksCount: 1 });
  const smallText = (await rows(names.mixed))[0].content;
  assert.match(smallText, /EVIDENCESTART/);
  assert.match(smallText, /हिन्दी गणित परीक्षा अभ्यास/);
  assert.match(smallText, /PARSEREND/);
  assert.doesNotMatch(smallText, /Document parser messages|Using Tesseract for OCR/);
  const hindi = await admin(() => ragService.retrieveContext("गणित"));
  assert.match(hindi, /हिन्दी गणित परीक्षा अभ्यास/);
  assert.match(await admin(() => ragService.retrieveContext("EVIDENCESTART")), /EVIDENCESTART/);
  assert.equal(await learner(() => ragService.retrieveContext("EVIDENCESTART")), "");
  assert.equal(await ragService.retrieveContext("EVIDENCESTART"), "");
  console.log("PASS: real English/Hindi PDF, clean extraction, restricted admin FTS retrieval, existing learner RLS denial.");

  const blankPdf = await readFile(resolve(fixtureDir, "blank.pdf"));
  await assert.rejects(
    admin(() => pdfProcessor.processFile(names.mixed, blankPdf)),
    /No readable text/,
  );
  assert.equal((await rows(names.mixed))[0].content, smallText);

  const largePdf = await readFile(resolve(fixtureDir, "large.pdf"));
  const start = Date.now();
  const large = await admin(() => pdfProcessor.processFile(names.large, largePdf));
  const actual = await rows(names.large);
  assert.equal(large.success, true);
  assert.ok(large.chunksCount > 200, "actual PDF exceeds the historical 200-chunk cap");
  assert.equal(actual.length, large.chunksCount);
  assert.deepEqual(actual.map((chunk) => chunk.chunk_index), Array.from({ length: actual.length }, (_, n) => n));
  assert.ok(actual.every((chunk) => chunk.indexed && Buffer.byteLength(chunk.content, "utf8") <= 8000));
  const allText = actual.map((chunk) => chunk.content).join("\n");
  const expectedMarkers = new Set();
  for (let page = 1; page <= 32; page++) {
    for (let row = 1; row <= 55; row++) {
      expectedMarkers.add(`PAGE${String(page).padStart(3, "0")}ROW${String(row).padStart(3, "0")}`);
    }
  }
  const markers = new Set(allText.match(/PAGE\d{3}ROW\d{3}/g));
  assert.deepEqual(markers, expectedMarkers);
  assert.match(actual.at(-1).content, /EXCLUSIVETAILMARKER/);
  assert.match(await admin(() => ragService.retrieveContext("EXCLUSIVETAILMARKER")), /EXCLUSIVETAILMARKER/);
  console.log(`PASS: real 33-page PDF → ${actual.length} ordered indexed chunks, all ${markers.size} source sentinels and searchable tail (${Date.now() - start}ms).`);

  const mixed = "ROLLBACKMARKER हिन्दी गणित क्षत्रिय English 👩🏽‍💻. ".repeat(6000) + "ENDUNICODE";
  const expected = ragService.chunkText(mixed);
  assert.ok(expected.length > 200);
  const old = await admin(() => ragService.addDocument(names.rollback, "previous complete version"));
  assert.equal(old.success, true);
  // Inject a database failure in the SECOND batch; the real advisory lock
  // and transaction must preserve the complete old document, not half of
  // the new one. The name prefix is generated from random hex above.
  await owner.query(`CREATE FUNCTION ${trigger}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.document_name = '${names.rollback}' AND NEW.chunk_index = 51 THEN
        RAISE EXCEPTION 'synthetic later batch failure' USING ERRCODE = '23514';
      END IF;
      RETURN NEW;
    END $$`);
  await owner.query(`CREATE TRIGGER ${trigger} BEFORE INSERT ON document_chunks FOR EACH ROW EXECUTE FUNCTION ${trigger}()`);
  await assert.rejects(admin(() => ragService.addDocument(names.rollback, mixed)), /synthetic later batch failure/);
  assert.deepEqual((await rows(names.rollback)).map((row) => row.content), ["previous complete version"]);
  await owner.query(`DROP TRIGGER ${trigger} ON document_chunks`);
  await owner.query(`DROP FUNCTION ${trigger}()`);
  const saved = await admin(() => ragService.addDocument(names.rollback, mixed));
  assert.deepEqual(saved, { success: true, chunksCount: expected.length });
  assert.deepEqual((await rows(names.rollback)).map((row) => row.content), expected);
  assert.match(await admin(() => ragService.retrieveContext("ENDUNICODE")), /ENDUNICODE/);
  assert.deepEqual(await rows(names.large), actual);
  console.log(`PASS: actual PostgreSQL rollback on batch 2, exact Unicode replacement ${expected.length} chunks, unrelated PDF intact.`);
} finally {
  globalThis.fetch = originalFetch;
  if (prepared && owner) {
    await owner.query(`DROP TRIGGER IF EXISTS ${trigger} ON document_chunks`).catch(() => {});
    await owner.query(`DROP FUNCTION IF EXISTS ${trigger}()`).catch(() => {});
    await owner.query("DELETE FROM document_chunks WHERE document_name = ANY($1::text[])", [Object.values(names)]).catch(() => {});
  }
  await app?.end();
  await owner?.end();
  process.chdir(originalCwd);
  await rm(dir, { recursive: true, force: true });
}
