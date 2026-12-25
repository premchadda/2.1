#!/usr/bin/env node
// Static tracked-source inventory. It does not read env files, user data,
// binaries, node_modules, databases, or ignored developer artifacts.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(
  process.argv[2] || fileURLToPath(new URL("..", import.meta.url)),
);
const git = (args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
const tracked = git(["ls-files", "-z"]).split("\0").filter(Boolean);
const suffix = /\.(?:js|jsx|ts|tsx|css|mjs|cjs|py|sql)$/;
const section = (file) => {
  if (/^apps\/backend\/src\//.test(file)) return "backend";
  if (/^apps\/frontend\/src\//.test(file)) return "learner";
  if (/^apps\/admin-panel\/src\//.test(file)) return "admin";
  if (/^packages\//.test(file)) return "shared";
  if (/^scripts\//.test(file)) return "scripts";
  return "other";
};
const isTest = (file) =>
  /(?:^|\/)(?:__tests__|test|tests|fixtures)(?:\/)|\.(?:test|spec)\./.test(
    file,
  );
const group = {};
const hashes = new Map();
for (const file of tracked) {
  if (
    !suffix.test(file) ||
    /(^|\/)(?:\.git|node_modules|dist|Dev Files)(\/|$)/.test(file)
  )
    continue;
  const path = resolve(root, file);
  try {
    if (!statSync(path).isFile()) continue;
  } catch {
    continue;
  }
  const buf = readFileSync(path);
  const text = buf.toString("utf8");
  const type = isTest(file)
    ? "tests"
    : file.endsWith(".sql")
      ? "sql"
      : "source";
  const stats = (group[section(file)] ??= {});
  const row = (stats[type] ??= { files: 0, bytes: 0, lines: 0 });
  row.files++;
  row.bytes += buf.length;
  row.lines += text.trimEnd()
    ? text.split(/\r?\n/).length - Number(text.endsWith("\n"))
    : 0;
  const digest = createHash("sha256").update(buf).digest("hex");
  const entries = hashes.get(digest) ?? [];
  entries.push({ file, bytes: buf.length });
  hashes.set(digest, entries);
}
const duplicateGroups = [...hashes.values()].filter(
  (items) => items.length > 1,
);
const dependencies = {};
for (const path of [
  "package.json",
  "apps/backend/package.json",
  "apps/frontend/package.json",
  "apps/admin-panel/package.json",
  "packages/shared-config/package.json",
  "packages/shared-hooks/package.json",
]) {
  const manifest = JSON.parse(readFileSync(resolve(root, path), "utf8"));
  dependencies[manifest.name] = {
    runtime: Object.keys(manifest.dependencies ?? {}).length,
    dev: Object.keys(manifest.devDependencies ?? {}).length,
  };
}
console.log(
  JSON.stringify(
    {
      commit: git(["rev-parse", "HEAD"]).trim(),
      trackedFiles: tracked.length,
      groups: group,
      dependencies,
      exactDuplicateGroups: duplicateGroups,
      duplicateExtraBytes: duplicateGroups.reduce(
        (sum, items) => sum + (items.length - 1) * items[0].bytes,
        0,
      ),
    },
    null,
    2,
  ),
);
