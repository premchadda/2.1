import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  isolatePreviewEnvironment,
  databaseIdentity,
} from "../../apps/backend/config/previewIsolation.js";
const base = () => ({
  IS_PULL_REQUEST: "true",
  DATABASE_URL:
    "postgresql://postgres.baseproject:example-password@aws-0-us.pooler.supabase.com:6543/postgres",
  DATABASE_APP_URL:
    "postgresql://trstprep_app.baseproject:example-password@aws-0-us.pooler.supabase.com:5432/postgres",
  REDIS_URL: "rediss://base.cache.invalid:6379/0",
  REDIS_HOST: "base.cache.invalid",
  REDIS_PASSWORD: "old",
  JWT_SECRET: "base-jwt",
  JWT_REFRESH_SECRET: "base-refresh",
  DB_ENCRYPTION_KEY: "base-crypto",
  SMTP_HOST: "base.mail.invalid",
  COOKIE_SECRET: "base-cookie",
  COOKIE_DOMAIN: "base.example.invalid",
  SUPABASE_SERVICE_ROLE_KEY: "base-secret",
  TRSTPREP_PREVIEW_DATABASE_URL:
    "postgresql://postgres:example-stage-password@db.stageproject.supabase.co:5432/postgres",
  TRSTPREP_PREVIEW_DATABASE_IDENTITY: "supabase:stageproject",
  TRSTPREP_PREVIEW_JWT_SECRET: "stage-jwt",
  TRSTPREP_PREVIEW_JWT_REFRESH_SECRET: "stage-refresh",
  TRSTPREP_PREVIEW_DB_ENCRYPTION_KEY: "stage-crypto",
});
test("no changes outside explicit Render PR preview", () => {
  const env = { ...base(), IS_PULL_REQUEST: "false" };
  const original = { ...env };
  assert.equal(isolatePreviewEnvironment(env), false);
  assert.deepEqual(env, original);
});
test("preview fails before changing environment or using inherited DB", () => {
  const env = base();
  delete env.TRSTPREP_PREVIEW_DATABASE_URL;
  const original = { ...env };
  assert.throws(() => isolatePreviewEnvironment(env), /dedicated/);
  assert.deepEqual(env, original);
  for (const path of [
    "apps/backend/src/app-port5001.js",
    "apps/backend/src/worker/index.js",
    "apps/backend/config/database-replicas.js",
    "scripts/run-migrations.mjs",
  ]) {
    const content = readFileSync(path, "utf8").replace(/^#![^\n]*\n/, "");
    assert.match(content, /^import "[^"]*previewIsolation\.js";/);
  }
  const child = spawnSync(
    process.execPath,
    ["apps/backend/config/previewIsolation.js"],
    {
      env: { PATH: process.env.PATH, IS_PULL_REQUEST: "true" },
      encoding: "utf8",
      timeout: 10000,
    },
  );
  assert.notEqual(child.status, 0);
  assert.match(child.stderr, /Preview isolation refused/);
});
test("Supabase pooler/direct aliases compare project rather than role/port", () => {
  assert.equal(
    databaseIdentity(
      "postgresql://trstprep_app.baseproject:example-password@aws-0-eu.pooler.supabase.com:5432/postgres",
    ),
    "supabase:baseproject",
  );
  const env = base();
  env.TRSTPREP_PREVIEW_DATABASE_URL =
    "postgresql://postgres:example-password@db.baseproject.supabase.co:5432/postgres";
  env.TRSTPREP_PREVIEW_DATABASE_IDENTITY = "supabase:baseproject";
  assert.throws(() => isolatePreviewEnvironment(env), /overlaps/);
  assert.throws(
    () =>
      databaseIdentity(
        "postgresql://postgres:example-password@aws-0-us.pooler.supabase.com:5432/postgres",
      ),
    /does not identify/,
  );
  assert.throws(
    () =>
      databaseIdentity(
        "postgresql://stage:example-password@db.example.invalid/postgres?host=base.example.invalid",
      ),
    /unsupported/,
  );
});
test("isolated preview overrides DB, clears other inherited URLs, cache and transport", () => {
  const env = base();
  assert.equal(isolatePreviewEnvironment(env), true);
  assert.equal(env.DATABASE_URL, env.TRSTPREP_PREVIEW_DATABASE_URL);
  for (const key of [
    "DATABASE_APP_URL",
    "DATABASE_APP_READ_URL",
    "DATABASE_READ_URL",
    "PG_MIGRATION_DATABASE_URL",
    "REDIS_URL",
    "REDIS_HOST",
    "REDIS_PASSWORD",
    "SMTP_HOST",
    "COOKIE_SECRET",
    "COOKIE_DOMAIN",
    "SUPABASE_SERVICE_ROLE_KEY",
  ])
    assert.equal(env[key], "");
  assert.equal(env.EMAIL_PROVIDER, "none");
  assert.equal(env.STORAGE_PROVIDER, "local");
  assert.equal(env.JWT_SECRET, "stage-jwt");
});
test("explicit Redis and app role only on isolated target; inherited aliases rejected", () => {
  const env = { ...base(), REQUIRE_RLS_APP_ROLE: "true" };
  assert.throws(() => isolatePreviewEnvironment(env), /application role/);
  env.TRSTPREP_PREVIEW_DATABASE_APP_URL =
    "postgresql://trstprep_app.stageproject:example-password@aws-0-us.pooler.supabase.com:6543/postgres";
  env.TRSTPREP_PREVIEW_REDIS_URL = "rediss://base.cache.invalid:6380/2";
  env.TRSTPREP_PREVIEW_REDIS_HOST = "base.cache.invalid";
  assert.throws(() => isolatePreviewEnvironment(env), /overlaps/);
  env.TRSTPREP_PREVIEW_REDIS_URL = "rediss://stage.cache.invalid:6380/2";
  env.TRSTPREP_PREVIEW_REDIS_HOST = "stage.cache.invalid";
  assert.equal(isolatePreviewEnvironment(env), true);
  assert.equal(env.REDIS_URL, env.TRSTPREP_PREVIEW_REDIS_URL);
  assert.equal(env.DATABASE_APP_URL, env.TRSTPREP_PREVIEW_DATABASE_APP_URL);
});
test("activation CLI refuses legacy mutation flags and implicit owner URL", () => {
  for (const args of [["--password", "synthetic"], ["--write-env"], []]) {
    const result = spawnSync(
      process.execPath,
      ["scripts/activate-app-role.js", ...args],
      {
        env: {
          PATH: process.env.PATH,
          DATABASE_URL:
            "postgresql://postgres:example-owner-password@invalid.example/postgres",
        },
        encoding: "utf8",
      },
    );
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /No mutation or password arguments|must be explicitly supplied/,
    );
    assert.doesNotMatch(
      result.stderr + result.stdout,
      /example-owner-password|invalid\.example/,
    );
  }
});

// The Docker migration smoke copies only CLI wrappers and symlinks the
// baked runtime tree into the repository-shaped rehearsal directory.
test("baked migration rehearsal packages the early preview guard", () => {
  const dockerfile = readFileSync("apps/backend/Dockerfile", "utf8");
  const smoke = readFileSync("scripts/docker-image-smoke.sh", "utf8");
  assert.match(dockerfile, /COPY apps\/backend\/config\/ \.\/config\//);
  assert.match(smoke, /ln -s \/app\/config \/tmp\/rehearsal\/apps\/backend\/config/);
  assert.match(smoke, /ln -s \/app\/src \/tmp\/rehearsal\/apps\/backend\/src/);
  assert.match(smoke, /node scripts\/run-migrations\.mjs/);
  assert.match(
    smoke,
    /src=\$root\/scripts\/lib\/pg-ssl\.mjs,dst=\/fixture\/lib\/pg-ssl\.mjs,readonly/,
  );
  assert.match(smoke, /mkdir -p \/tmp\/rehearsal\/scripts\/lib/);
  assert.match(
    smoke,
    /cp \/fixture\/lib\/pg-ssl\.mjs \/tmp\/rehearsal\/scripts\/lib\/pg-ssl\.mjs/,
  );
});
