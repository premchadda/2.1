import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { measureWebBundle } from "../measure-web-bundles.mjs";

test("measures emitted assets, deduplicates HTML refs, and inventories Workbox without execution", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bundle-measure-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "assets"), { recursive: true });
  const main = "const hello = 'world';".repeat(30);
  const lazy = "const lazy = 42;".repeat(7);
  const css = ".fixture{color:red}".repeat(50);
  writeFileSync(join(dir, "assets/main.js"), main);
  writeFileSync(join(dir, "assets/lazy.mjs"), lazy);
  writeFileSync(join(dir, "assets/site.css"), css);
  writeFileSync(join(dir, "assets/main.js.map"), "ignored");
  writeFileSync(
    join(dir, "sw.js"),
    `self.precacheAndRoute([{url:"assets/main.js",revision:null},{url:'assets/site.css',revision:null},{url:"index.html",revision:"x"}]);`,
  );
  const html = `<html><head>
    <!-- <script src="/assets/lazy.mjs"></script> -->
    <script src="./assets/main.js?rev=1" type="module"></script>
    <link href='/assets/main.js#v' rel='modulepreload'>
    <link href="/assets/site.css" rel="stylesheet">
    <link href="https://example.invalid/external.css" rel="stylesheet">
    <script src="/assets/missing.js"></script>
    <script>const tag = '<script src="/assets/lazy.mjs">';</script>
    </head></html>`;
  writeFileSync(join(dir, "index.html"), html);
  // Symlinks cannot pull bytes from outside the fixture or double-count files.
  try {
    symlinkSync(join(dir, "assets/main.js"), join(dir, "assets/alias.js"));
  } catch (error) {
    // Windows developers may not have permission to create symlinks.
    if (!["EACCES", "EPERM"].includes(error.code)) throw error;
  }

  const report = measureWebBundle(dir);
  const expected = (text) => ({
    raw: Buffer.byteLength(text),
    gzip: gzipSync(text, { level: 9 }).length,
    brotli: brotliCompressSync(text, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length,
  });
  assert.equal(report.assets.fileCount, 3);
  assert.equal(report.dist.fileCount, 4);
  assert.deepEqual(report.assets.css, expected(css));
  assert.equal(report.assets.js.raw, Buffer.byteLength(main + lazy));
  assert.equal(report.initialHtml.fileCount, 2);
  assert.equal(report.initialHtml.total.raw, Buffer.byteLength(main + css));
  assert.deepEqual(report.initialHtml.entries[0].kinds, [
    "script",
    "modulepreload",
  ]);
  assert.deepEqual(report.initialHtml.unresolved, ["/assets/missing.js"]);
  assert.deepEqual(report.initialHtml.external, [
    "https://example.invalid/external.css",
  ]);
  assert.equal(report.precache.localFileCount, 3);
  assert.equal(report.precache.raw, Buffer.byteLength(main + css + html));
});

test("fails explicitly on an incomplete build", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "bundle-measure-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.throws(() => measureWebBundle(dir), /Missing .*index\.html/);
});
