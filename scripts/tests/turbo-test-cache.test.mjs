import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";

const root = fileURLToPath(new URL("../..", import.meta.url));
const config = JSON.parse(readFileSync(resolve(root, "turbo.json"), "utf8"));

test("test cache includes default package inputs, not just JS in src or test/", () => {
  // Turborepo defaults hash all non-ignored package inputs. Narrowing the list
  // excluded tests/apiClientRefresh.test.js, Vitest configuration and TS tests.
  assert.deepEqual(config.tasks.test.inputs, ["$TURBO_DEFAULT$"]);
});

test("declared Vite variables used in tracked application code affect build cache", () => {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "apps/frontend", "apps/admin-panel", "packages"],
    { cwd: root, encoding: "utf8" },
  ).split("\0");
  const hashed = new Set(config.globalEnv);
  const missing = new Set();
  for (const file of files) {
    if (!/\.(?:js|jsx|ts|tsx|mjs|cjs)$/.test(file)) continue;
    const code = readFileSync(resolve(root, file), "utf8");
    for (const match of code.matchAll(
      /\b(?:import\.meta\.env|process\.env)\.(VITE_[A-Z0-9_]+)\b/g,
    )) {
      if (!hashed.has(match[1])) missing.add(match[1]);
    }
  }
  assert.deepEqual([...missing].sort(), []);
});
