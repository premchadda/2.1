#!/usr/bin/env node
import "../apps/backend/config/previewIsolation.js";
/**
 * CLI entry point for the database migration runner.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * `.github/workflows/ci.yml` used to run
 * `node apps/backend/src/infrastructure/database/run-migrations.js` — a path that
 * has never existed in this repository, so the `test-migrations` job failed
 * before it could validate anything. `migrationRunner.js` only exports
 * `runMigrations(pool, { afterMigrations })`; this wrapper supplies a pool from
 * `DATABASE_URL` and turns failures into a non-zero exit code so CI stays honest.
 *
 * USAGE
 *   DATABASE_URL=postgresql://user:YOUR_PASSWORD@host:5432/db node scripts/run-migrations.mjs
 *
 * ENV
 *   DATABASE_URL                 required (postgres:// or postgresql://)
 *   PG_SSL_CA                    PEM Root CA bundle (literal \n escapes ok)
 *   NODE_EXTRA_CA_CERTS          path to provider Root CA (e.g. prod-ca-2021.crt)
 *   PG_SSL_REJECT_UNAUTHORIZED   "false" non-prod opt-out only (refused in prod)
 */
import pg from "pg";
import dotenv from "dotenv";
import { requireDisposableDatabaseUrl } from "./disposable-database.mjs";
import { buildPgSslConfig, stripSslQueryParams } from "./lib/pg-ssl.mjs";
import { runMigrations } from "../apps/backend/src/infrastructure/database/migrationRunner.js";

// Explicit disposable mode never reads repository .env files or remote URLs.
const disposable = process.env.TRSTPREP_DISPOSABLE_BOOTSTRAP === "1";
if (disposable) {
  requireDisposableDatabaseUrl();
} else {
  dotenv.config();
}

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error("[migrations] DATABASE_URL is not set — refusing to run.");
  process.exit(1);
}

if (
  !connectionString.startsWith("postgres://") &&
  !connectionString.startsWith("postgresql://")
) {
  console.error(
    "[migrations] DATABASE_URL must start with postgres:// or postgresql://",
  );
  process.exit(1);
}

// Local/CI Postgres (docker-compose services, GitHub Actions service containers)
// has no TLS listener; hosted providers (Supabase) require verified TLS using
// NODE_EXTRA_CA_CERTS or PG_SSL_CA.
const ssl = buildPgSslConfig(connectionString);

const pool = new pg.Pool({
  connectionString: stripSslQueryParams(connectionString),
  ssl,
  max: 2,
});

try {
  console.log("[migrations] applying migrations…");
  await runMigrations(pool, {});
  console.log("[migrations] all migrations applied.");
} catch (err) {
  console.error(`[migrations] FAILED: ${err?.message || err}`);
  process.exitCode = 1;
} finally {
  await pool.end().catch(() => {});
}
