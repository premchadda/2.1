import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import {
  PARITY_IMAGE,
  assertCleanEnvironment,
  assertLocalDockerEndpoint,
  parseLoopbackPort,
  makeChildEnv,
  expectedMigrationNames,
  verifyPreflight,
  verifyBootstrap,
  verifyQuota,
  verifyLedger,
  rehearseLocalDatabase,
} from "../local-db-parity.mjs";
import { requireDisposableDatabaseUrl } from "../disposable-database.mjs";

const validPreflight = {
  version: 170006,
  extensions: {
    vector: "0.8.0",
    pgcrypto: "1.3",
    "uuid-ossp": "1.1",
    pg_cron: "1.6",
    pg_stat_statements: "1.11",
  },
  roles: ["anon", "authenticated", "service_role"],
};
const validBootstrap = {
  extensions: {
    vector: "extensions",
    pgcrypto: "extensions",
    "uuid-ossp": "extensions",
  },
  authUid: true,
  appRoleRestricted: true,
};
const validQuota = {
  rls: true,
  ownerNotApp: true,
  ownerPolicy: true,
  appReadWrite: true,
  noDirectDelete: true,
  noBrowserGrants: true,
  cascade: true,
  primaryKey: true,
};

test("parity image is pinned and exactly matches the disposable migration CI image", async () => {
  const workflow = await readFile(
    new URL("../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  assert.match(PARITY_IMAGE, /@sha256:[0-9a-f]{64}$/);
  assert.equal(
    workflow.match(/image:\s+(supabase\/postgres:\S+)/)?.[1],
    PARITY_IMAGE,
  );
});

test("rejects inherited real database credentials, remote Docker and non-loopback port", () => {
  for (const key of [
    "DATABASE_URL",
    "DATABASE_READ_URL",
    "DATABASE_APP_URL",
    "DATABASE_APP_READ_URL",
    "PG_MIGRATION_DATABASE_URL",
    "DOCKER_HOST",
    "DOCKER_CONTEXT",
  ]) {
    assert.throws(
      () => assertCleanEnvironment({ [key]: "redacted" }),
      new RegExp(key),
    );
  }
  for (const host of [
    "tcp://remote:2376",
    "ssh://remote",
    "unix://remote/socket",
    "npipe:////remote/pipe/docker",
    "",
  ]) {
    assert.throws(() => assertLocalDockerEndpoint(host), /remote Docker/);
  }
  assert.doesNotThrow(() =>
    assertLocalDockerEndpoint("unix:///var/run/docker.sock"),
  );
  assert.doesNotThrow(() =>
    assertLocalDockerEndpoint("npipe:////./pipe/docker_engine"),
  );
  for (const port of [
    "0.0.0.0:5432",
    "::1:5432",
    "127.0.0.1:0",
    "127.0.0.1:65536",
    "127.0.0.1:5432\n0.0.0.0:5432",
  ]) {
    assert.throws(() => parseLoopbackPort(port), /loopback-only/);
  }
  assert.equal(parseLoopbackPort("127.0.0.1:55432\n"), 55432);
});

test("disposable guard rejects external endpoints, connection options and separate replica", () => {
  const good = {
    TRSTPREP_DISPOSABLE_BOOTSTRAP: "1",
    DATABASE_URL: "postgresql://postgres@127.0.0.1:55432/postgres",
  };
  assert.equal(requireDisposableDatabaseUrl(good).hostname, "127.0.0.1");
  assert.throws(
    () =>
      requireDisposableDatabaseUrl({
        ...good,
        TRSTPREP_DISPOSABLE_BOOTSTRAP: "0",
      }),
    /only for a disposable/,
  );
  for (const url of [
    "postgresql://postgres@real.invalid/postgres",
    "postgresql://postgres@127.0.0.1/postgres?host=real.invalid",
    "postgresql://postgres@127.0.0.1/postgres#fragment",
    "not-a-url",
  ]) {
    assert.throws(() =>
      requireDisposableDatabaseUrl({ ...good, DATABASE_URL: url }),
    );
  }
  assert.throws(
    () =>
      requireDisposableDatabaseUrl({
        ...good,
        DATABASE_READ_URL: "postgresql://postgres@remote.invalid/postgres",
      }),
    /different read database/,
  );
  const child = makeChildEnv(
    {
      PATH: "/bin",
      DATABASE_URL: "redacted",
      DB_ENCRYPTION_KEY: "real",
      AWS_ACCESS_KEY_ID: "other",
    },
    55432,
    "example-local-only",
  );
  assert.equal(
    child.DATABASE_URL,
    "postgresql://postgres:example-local-only@127.0.0.1:55432/postgres",
  );
  assert.equal(child.DATABASE_READ_URL, child.DATABASE_URL);
  assert.notEqual(child.DB_ENCRYPTION_KEY, "real");
  assert.equal(child.AWS_ACCESS_KEY_ID, undefined);
  assert.equal(child.ALLOW_STAGING_MIGRATIONS, "false");
  assert.doesNotThrow(() => requireDisposableDatabaseUrl(child));
});

test("readiness and quota checks fail closed on missing capabilities", async () => {
  verifyPreflight(validPreflight);
  assert.throws(
    () => verifyPreflight({ ...validPreflight, version: 160009 }),
    /major version 17/,
  );
  assert.throws(
    () =>
      verifyPreflight({
        ...validPreflight,
        extensions: { ...validPreflight.extensions, pg_cron: null },
      }),
    /pg_cron/,
  );
  assert.throws(
    () => verifyPreflight({ ...validPreflight, roles: ["anon"] }),
    /service_role/,
  );
  verifyBootstrap(validBootstrap);
  assert.throws(
    () => verifyBootstrap({ ...validBootstrap, appRoleRestricted: false }),
    /least-privilege/,
  );
  verifyQuota(validQuota);
  assert.throws(
    () => verifyQuota({ ...validQuota, noBrowserGrants: false }),
    /noBrowserGrants/,
  );
  const expected = await expectedMigrationNames();
  assert.ok(expected.includes("202_user_streak_freeze_usage.sql"));
  assert.ok(!expected.includes("195_revision_artifact_stage.sql"));
  verifyLedger(expected, expected);
  assert.throws(() => verifyLedger(expected.slice(1), expected), /missing/);
  assert.throws(
    () =>
      verifyLedger([...expected, "195_revision_artifact_stage.sql"], expected),
    /unexpected/,
  );
});

function harness(
  ledger,
  {
    endpoint = "unix:///var/run/docker.sock",
    failScript,
    ownLabel = true,
  } = {},
) {
  const calls = [];
  let label, name, runPassword;
  const execute = async (cmd, args, options) => {
    calls.push({ cmd, args, options });
    let stdout = "";
    if (cmd === "docker") {
      if (args[0] !== "context") {
        assert.deepEqual(args.slice(0, 2), ["--context", "local"]);
        args = args.slice(2);
      }
      if (args[0] === "context" && args[1] === "show") stdout = "local";
      else if (args[0] === "context" && args[1] === "inspect")
        stdout = endpoint;
      else if (args[0] === "run") {
        name = args[args.indexOf("--name") + 1];
        label = args[args.indexOf("--label") + 1].split("=")[1];
        runPassword = options.env.POSTGRES_PASSWORD;
        assert.match(name, /^trstprep-db-parity-[a-f0-9]{12}$/);
        assert.ok(
          !args.some((arg) =>
            ["--volume", "--mount", "--network=host", "--privileged"].includes(
              arg,
            ),
          ),
        );
        assert.ok(args.includes("127.0.0.1::5432"));
        assert.ok(!args.join(" ").includes(runPassword));
        stdout = "a".repeat(64);
      } else if (args[0] === "port") stdout = "127.0.0.1:55432";
      else if (args[0] === "exec" && args.includes("psql")) {
        const sql = args.at(-1);
        stdout = JSON.stringify(
          sql.includes("server_version_num")
            ? validPreflight
            : sql.includes("authUid")
              ? validBootstrap
              : sql.includes("user_streak_freeze_usage")
                ? validQuota
                : ledger,
        );
      } else if (args[0] === "inspect")
        stdout = `${"a".repeat(64)} ${ownLabel ? label : "not-owned"}`;
      else if (args[0] === "rm")
        assert.deepEqual(args, ["rm", "--force", "--volumes", "a".repeat(64)]);
    } else {
      assert.equal(
        options.env.DATABASE_URL,
        `postgresql://postgres:${runPassword}@127.0.0.1:55432/postgres`,
      );
      assert.equal(options.env.TRSTPREP_DISPOSABLE_BOOTSTRAP, "1");
      if (basename(args[0]) === failScript)
        throw new Error("mock child failure");
    }
    return { stdout, stderr: "" };
  };
  return { calls, execute };
}

test("rehearsal orchestrates checkpoint, migration, audit, rerun and cleans only its own labelled container", async () => {
  const expected = await expectedMigrationNames();
  const { calls, execute } = harness(expected);
  await rehearseLocalDatabase({ env: {}, execute, log: () => {} });
  assert.deepEqual(
    calls.filter((c) => c.cmd !== "docker").map((c) => basename(c.args[0])),
    [
      "install-bootstrap-baseline.mjs",
      "run-migrations.mjs",
      "run-database-audit.js",
      "run-migrations.mjs",
    ],
  );
  assert.equal(calls.at(-1).args[2], "rm");
});

test("refuses remote Docker before creating anything, cleans after errors, and won't remove an unowned container", async () => {
  const expected = await expectedMigrationNames();
  const remote = harness(expected, { endpoint: "ssh://example.invalid" });
  await assert.rejects(
    rehearseLocalDatabase({ env: {}, execute: remote.execute, log: () => {} }),
    /remote Docker/,
  );
  assert.ok(remote.calls.every((call) => call.args[0] === "context"));
  const failed = harness(expected, { failScript: "run-migrations.mjs" });
  await assert.rejects(
    rehearseLocalDatabase({ env: {}, execute: failed.execute, log: () => {} }),
    /mock child failure/,
  );
  assert.equal(failed.calls.at(-1).args[2], "rm");
  const other = harness(expected, {
    failScript: "run-migrations.mjs",
    ownLabel: false,
  });
  await assert.rejects(
    rehearseLocalDatabase({ env: {}, execute: other.execute, log: () => {} }),
    /mock child failure/,
  );
  assert.ok(other.calls.every((call) => !call.args.includes("rm")));
});
