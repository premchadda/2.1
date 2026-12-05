import assert from "node:assert/strict";
import { mkdir, mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  comparePlacementParity,
  inventoryPlacementConsumers,
  placementParityQuery,
  readPlacementParity,
} from "../audit-question-placement-cutover.mjs";
import { devOutputPath } from "../lib/dev-files.cjs";

test("explicit parity transaction is read-only and rolls back errors", async () => {
  const statements = [];
  const expected = { matchedDirectPairs: 8, liveDirectFallback: 1 };
  const client = {
    query: async (statement) => {
      statements.push(statement);
      if (statement === placementParityQuery)
        return {
          rows: [{ parity: expected, effective_placement_digest: "abc" }],
        };
      return { rows: [{ type: "view", identity: "public.example" }] };
    },
  };
  const result = await readPlacementParity(client);
  assert.deepEqual(result.parity, expected);
  assert.equal(result.effectivePlacementDigest, "abc");
  assert.deepEqual(result.dependencies, [
    { type: "view", identity: "public.example" },
  ]);
  assert.equal(
    statements[0],
    "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
  );
  assert.ok(statements.includes("SET LOCAL row_security = off"));
  assert.equal(statements.at(-1), "ROLLBACK");
  await assert.rejects(
    readPlacementParity({
      query: async (statement) => {
        statements.push(statement);
        if (statement === placementParityQuery)
          throw new Error("row-level security");
      },
    }),
    /row-level security/,
  );
  assert.equal(statements.at(-1), "ROLLBACK");
});

test("compares full baselines and rejects missing counters", () => {
  assert.deepEqual(
    comparePlacementParity(
      { matched: 8, unmatched: 1 },
      { matched: 9, unmatched: 0 },
    ),
    { matched: 1, unmatched: -1 },
  );
  assert.throws(
    () => comparePlacementParity({ matched: 8 }, { matched: 9, unmatched: 0 }),
    /full parity counters/,
  );
});

test("inventory locates verified source cues and excludes migrations and tests", async (t) => {
  const root = await mkdtemp(devOutputPath("placement-audit-test", "fixture-"));
  const directories = ["api", "api/routes", "__tests__", "migrations"].map(
    (folder) => join(root, folder),
  );
  const files = [
    [
      join(root, "api/routes/admin-bulk-ops.js"),
      "\nUPDATE questions SET test_id = $1",
    ],
    [join(root, "unclassified.js"), "SELECT q.test_id FROM questions q"],
    [join(root, "__tests__/source.js"), "SELECT q.test_id FROM questions q"],
    [join(root, "migrations/history.js"), "SELECT q.test_id FROM questions q"],
  ];
  t.after(async () => {
    await Promise.all(files.map(([file]) => unlink(file)));
    for (const directory of directories.reverse()) await rmdir(directory);
    await rmdir(root);
  });
  for (const directory of directories) await mkdir(directory);
  await Promise.all(files.map(([file, source]) => writeFile(file, source)));
  const { confirmed, candidates } = await inventoryPlacementConsumers(root);
  assert.deepEqual(
    confirmed.map(({ file, type, line }) => [file, type, line]),
    [["api/routes/admin-bulk-ops.js", "writer", 2]],
  );
  assert.deepEqual(candidates, [{ file: "unclassified.js", line: 1 }]);
});
