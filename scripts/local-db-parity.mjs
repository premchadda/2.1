#!/usr/bin/env node
// A fresh, labelled, disposable Docker DB matching the migration CI service.
// No compose project/volume, existing DATABASE_URL, or repository .env is used.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const exec = promisify(execFile);
const LABEL = "org.trstprep.local-db-parity";
export const PARITY_IMAGE =
  "supabase/postgres:17.6.1.063@sha256:178f0976b54a39237096bfa310c1a352dbc82fb1b08dda45cdb8acb5d40c1426";
const REQUIRED_EXTENSIONS = [
  "vector",
  "pgcrypto",
  "uuid-ossp",
  "pg_cron",
  "pg_stat_statements",
];
const BOOTSTRAP_EXTENSIONS = ["vector", "pgcrypto", "uuid-ossp"];
const REQUIRED_ROLES = ["anon", "authenticated", "service_role"];
const CONNECTION_KEYS = [
  "DATABASE_URL",
  "DATABASE_READ_URL",
  "DATABASE_APP_URL",
  "DATABASE_APP_READ_URL",
  "PG_MIGRATION_DATABASE_URL",
];
const CHILD_ENV_KEYS = [
  "PATH",
  "Path",
  "HOME",
  "USERPROFILE",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "TZ",
];

export function assertCleanEnvironment(env) {
  const present = [...CONNECTION_KEYS, "DOCKER_HOST", "DOCKER_CONTEXT"].filter(
    (key) => Boolean(env[key]),
  );
  if (present.length) {
    throw new Error(
      `Unset ${present.join(", ")} before a disposable rehearsal; it never reuses an existing database or Docker override.`,
    );
  }
}

export function assertLocalDockerEndpoint(endpoint) {
  const host = endpoint.trim();
  if (
    !host.startsWith("unix:///") &&
    !/^npipe:\/\/\/\/\.\/pipe\//i.test(host)
  ) {
    throw new Error(
      "Refusing a TCP/SSH/remote Docker context; select a local Unix socket or local Windows named pipe.",
    );
  }
}

export function parseLoopbackPort(output) {
  const match = /^127\.0\.0\.1:(\d{1,5})$/.exec(output.trim());
  const port = Number(match?.[1]);
  if (!match || port < 1 || port > 65535) {
    throw new Error(
      "Docker did not report exactly one loopback-only PostgreSQL port.",
    );
  }
  return port;
}

export function makeChildEnv(env, port, password) {
  const base = Object.fromEntries(
    CHILD_ENV_KEYS.filter((key) => env[key] !== undefined).map((key) => [
      key,
      env[key],
    ]),
  );
  const url = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
  return {
    ...base,
    NODE_ENV: "test",
    DATABASE_URL: url,
    DATABASE_READ_URL: url,
    TRSTPREP_DISPOSABLE_BOOTSTRAP: "1",
    ALLOW_STAGING_MIGRATIONS: "false",
    DB_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    JWT_SECRET: randomBytes(32).toString("hex"),
  };
}

export async function expectedMigrationNames(root = ROOT) {
  const dir = join(root, "apps/backend/src/infrastructure/database/migrations");
  const names = (await readdir(dir))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const result = [];
  for (const file of names) {
    const sql = await readFile(join(dir, file), "utf8");
    if (!/^--\s*STAGING ONLY:/i.test(sql.trim())) result.push(file);
  }
  return result;
}

export const preflightSql = `
SELECT json_build_object(
  'version', current_setting('server_version_num')::integer,
  'extensions', (SELECT json_object_agg(name, default_version) FROM pg_available_extensions
    WHERE name IN ('vector','pgcrypto','uuid-ossp','pg_cron','pg_stat_statements')),
  'roles', (SELECT json_agg(rolname) FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role'))
)`;
export const bootstrapSql = `
SELECT json_build_object(
  'extensions', (SELECT json_object_agg(e.extname, n.nspname) FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname IN ('vector','pgcrypto','uuid-ossp')),
  'authUid', to_regprocedure('auth.uid()') IS NOT NULL,
  'appRoleRestricted', COALESCE((SELECT NOT rolsuper AND NOT rolbypassrls FROM pg_roles
    WHERE rolname = 'trstprep_app'), false)
)`;
export const ledgerSql =
  "SELECT COALESCE(json_agg(migration_name ORDER BY migration_name), '[]'::json) FROM public.schema_migrations";
export const quotaSql = `
SELECT json_build_object(
  'rls', (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.user_streak_freeze_usage'::regclass),
  'ownerNotApp', (SELECT relowner <> (SELECT oid FROM pg_roles WHERE rolname = 'trstprep_app')
    FROM pg_class WHERE oid = 'public.user_streak_freeze_usage'::regclass),
  'ownerPolicy', EXISTS (SELECT 1 FROM pg_policy
    WHERE polrelid = 'public.user_streak_freeze_usage'::regclass
      AND polname = 'user_streak_freeze_usage_owner' AND polcmd = '*'
      AND (SELECT oid FROM pg_roles WHERE rolname = 'trstprep_app') = ANY(polroles)
      AND pg_get_expr(polqual, polrelid) LIKE '%current_user_id_setting()%'
      AND pg_get_expr(polwithcheck, polrelid) LIKE '%current_user_id_setting()%'),
  'appReadWrite', has_table_privilege('trstprep_app','public.user_streak_freeze_usage','SELECT')
    AND has_table_privilege('trstprep_app','public.user_streak_freeze_usage','INSERT')
    AND has_table_privilege('trstprep_app','public.user_streak_freeze_usage','UPDATE'),
  'noDirectDelete', NOT has_table_privilege('trstprep_app','public.user_streak_freeze_usage','DELETE'),
  'noBrowserGrants', NOT has_table_privilege('anon','public.user_streak_freeze_usage','SELECT,INSERT,UPDATE,DELETE')
    AND NOT has_table_privilege('authenticated','public.user_streak_freeze_usage','SELECT,INSERT,UPDATE,DELETE'),
  'cascade', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.user_streak_freeze_usage'::regclass
    AND confrelid = 'public.users'::regclass AND contype = 'f' AND confdeltype = 'c'),
  'primaryKey', EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.user_streak_freeze_usage'::regclass
    AND contype = 'p' AND pg_get_constraintdef(oid) = 'PRIMARY KEY (user_id, month_start)')
)`;

export function verifyPreflight(state) {
  if (Math.floor(state.version / 10000) !== 17)
    throw new Error("Parity requires PostgreSQL major version 17.");
  const missing = REQUIRED_EXTENSIONS.filter(
    (name) => !state.extensions?.[name],
  );
  const missingRoles = REQUIRED_ROLES.filter(
    (role) => !state.roles?.includes(role),
  );
  if (missing.length || missingRoles.length) {
    throw new Error(
      `Database image lacks extensions [${missing.join(", ")}] or roles [${missingRoles.join(", ")}].`,
    );
  }
}
export function verifyBootstrap(state) {
  for (const name of BOOTSTRAP_EXTENSIONS) {
    if (state.extensions?.[name] !== "extensions")
      throw new Error(
        `Bootstrap did not install ${name} in extensions schema.`,
      );
  }
  if (state.authUid !== true || state.appRoleRestricted !== true) {
    throw new Error(
      "Bootstrap did not provide auth.uid() and a least-privilege trstprep_app role.",
    );
  }
}
export function verifyLedger(actual, expected) {
  if (!Array.isArray(actual))
    throw new Error("Invalid migration ledger response.");
  const missing = expected.filter((name) => !actual.includes(name));
  const unexpected = actual.filter((name) => !expected.includes(name));
  if (
    missing.length ||
    unexpected.length ||
    actual.length !== expected.length
  ) {
    throw new Error(
      `Migration ledger mismatch: missing [${missing.join(", ")}], unexpected [${unexpected.join(", ")}].`,
    );
  }
}
export function verifyQuota(state) {
  for (const key of [
    "rls",
    "ownerNotApp",
    "ownerPolicy",
    "appReadWrite",
    "noDirectDelete",
    "noBrowserGrants",
    "cascade",
    "primaryKey",
  ]) {
    if (state[key] !== true)
      throw new Error(
        `Migration 202 ownership/grant invariant failed: ${key}.`,
      );
  }
}

export async function rehearseLocalDatabase({
  env = process.env,
  execute = exec,
  log = console.log,
  signal,
  root = ROOT,
  wait = sleep,
} = {}) {
  assertCleanEnvironment(env);
  const docker = (args, options = {}) =>
    execute("docker", args, {
      timeout: 15000,
      maxBuffer: 4 * 1024 * 1024,
      signal,
      ...options,
    });
  const { stdout: contextOutput } = await docker(["context", "show"]);
  const context = contextOutput.trim();
  if (!context || /\s/.test(context))
    throw new Error("Docker returned an unexpected context name.");
  const { stdout: endpoint } = await docker([
    "context",
    "inspect",
    context,
    "--format",
    "{{.Endpoints.docker.Host}}",
  ]);
  assertLocalDockerEndpoint(endpoint);
  // Pin all later operations to the checked context. A concurrent change to
  // Docker's default context can't redirect creation, execution, or cleanup.
  const localDocker = (args, options) =>
    docker(["--context", context, ...args], options);

  const token = randomBytes(16).toString("hex");
  const name = `trstprep-db-parity-${token.slice(0, 12)}`;
  const password = randomBytes(24).toString("hex");
  const scratch = await mkdtemp(join(tmpdir(), "trstprep-db-parity-"));
  let containerId;
  let failed = false;
  try {
    const { stdout } = await localDocker(
      [
        "run",
        "--detach",
        "--rm",
        "--name",
        name,
        "--label",
        `${LABEL}=${token}`,
        "--publish",
        "127.0.0.1::5432",
        "--env",
        "POSTGRES_PASSWORD",
        "--env",
        "POSTGRES_DB=postgres",
        PARITY_IMAGE,
      ],
      { env: { ...env, POSTGRES_PASSWORD: password }, timeout: 600000 },
    );
    containerId = stdout.trim();
    if (!/^[0-9a-f]{64}$/.test(containerId))
      throw new Error("Docker returned an unexpected container ID.");

    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        await localDocker([
          "exec",
          containerId,
          "pg_isready",
          "-h",
          "127.0.0.1",
          "-U",
          "postgres",
          "-d",
          "postgres",
        ]);
        ready = true;
        break;
      } catch (error) {
        if (signal?.aborted) throw error;
        await wait(2000, undefined, { signal });
      }
    }
    if (!ready) throw new Error("Disposable PostgreSQL did not become ready.");

    const port = parseLoopbackPort(
      (await localDocker(["port", containerId, "5432/tcp"])).stdout,
    );
    const sql = async (statement) => {
      const result = await localDocker([
        "exec",
        containerId,
        "psql",
        "-X",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-At",
        "-c",
        statement,
      ]);
      return JSON.parse(result.stdout.trim());
    };
    const preflight = await sql(preflightSql);
    verifyPreflight(preflight);
    log(
      `Disposable PostgreSQL ${preflight.version}: all required extensions and roles available.`,
    );

    const childEnv = makeChildEnv(env, port, password);
    const runScript = async (filename) => {
      try {
        const { stdout } = await execute(
          process.execPath,
          [join(root, "scripts", filename)],
          {
            cwd: scratch,
            env: childEnv,
            timeout: 600000,
            maxBuffer: 8 * 1024 * 1024,
            signal,
          },
        );
        log(stdout.trim());
      } catch (error) {
        // Preserve useful disposable diagnostics, but not even throwaway
        // credentials. There is no real project environment in this child.
        for (const output of [error.stdout, error.stderr]) {
          if (!output) continue;
          let safe = String(output);
          for (const value of [
            password,
            childEnv.DB_ENCRYPTION_KEY,
            childEnv.JWT_SECRET,
          ]) {
            safe = safe.replaceAll(value, "[redacted]");
          }
          log(safe.slice(-12000));
        }
        throw error;
      }
    };
    await runScript("install-bootstrap-baseline.mjs");
    verifyBootstrap(await sql(bootstrapSql));
    await runScript("run-migrations.mjs");
    const expected = await expectedMigrationNames(root);
    verifyLedger(await sql(ledgerSql), expected);
    if (expected.includes("202_user_streak_freeze_usage.sql"))
      verifyQuota(await sql(quotaSql));
    await runScript("run-database-audit.js");

    // Same container, same ledger. No second application should rerun history.
    await runScript("run-migrations.mjs");
    verifyLedger(await sql(ledgerSql), expected);
    log(
      `Verified ${expected.length} non-staging migrations, database audit and idempotent rerun on the pinned image.`,
    );
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    try {
      // Cleanup targets only the randomly generated name AND ownership label.
      // Do not inherit an aborted signal, and never touch compose or named volumes.
      let ownedId;
      try {
        const result = await localDocker(
          [
            "inspect",
            "--format",
            `{{.Id}} {{index .Config.Labels "${LABEL}"}}`,
            name,
          ],
          { signal: undefined },
        );
        const [id, label] = result.stdout.trim().split(/\s+/);
        if (
          !/^[0-9a-f]{64}$/.test(id) ||
          label !== token ||
          (containerId && id !== containerId)
        ) {
          throw new Error(
            "Refusing to remove a container without the rehearsal ID and ownership label.",
          );
        }
        ownedId = id;
      } catch (error) {
        if (!/No such (?:object|container)/i.test(error.stderr ?? ""))
          throw error;
      }
      if (ownedId)
        await localDocker(["rm", "--force", "--volumes", ownedId], {
          signal: undefined,
        });
    } catch (error) {
      log(
        `Disposable cleanup failed for ${name}; check its ownership label before manual removal.`,
      );
      if (!failed) throw error;
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (!args.length || (args.length === 1 && args[0] === "--plan")) {
    console.log(
      `Plan only — no Docker or database action.\nImage: ${PARITY_IMAGE}\nCreate a fresh loopback-only container, verify PG17/extensions/roles, restore checkpoint 182, apply forward-only non-staging migrations, verify ledger/202 RLS and grants, run database audit, rerun migrations, remove only the rehearsal container.\nRun with --run for the actual disposable verification.`,
    );
  } else if (args.length === 1 && args[0] === "--run") {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    try {
      await rehearseLocalDatabase({ signal: controller.signal });
    } catch (error) {
      // No child environment or database credentials are rendered here.
      console.error(`[local-db-parity] ${error.message.split("\n")[0]}`);
      process.exitCode = 1;
    } finally {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    }
  } else {
    console.error("Usage: node scripts/local-db-parity.mjs [--plan | --run]");
    process.exitCode = 1;
  }
}
