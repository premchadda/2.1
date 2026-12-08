#!/usr/bin/env node
// Restore a reviewed schema-only checkpoint on a disposable local database.
// Never run against an existing or remote application database.
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";

const dir = new URL(
  "../apps/backend/src/infrastructure/database/",
  import.meta.url,
);
const bootstrapDir = new URL("bootstrap/", dir);
const manifestPath = new URL("bootstrap/182.manifest.json", dir);
const checksum = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function main() {
  if (process.env.TRSTPREP_DISPOSABLE_BOOTSTRAP !== "1") {
    throw new Error(
      "Set TRSTPREP_DISPOSABLE_BOOTSTRAP=1 only for a disposable local database.",
    );
  }
  const url = new URL(process.env.DATABASE_URL);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    [...url.searchParams].length
  ) {
    throw new Error(
      "Bootstrap only accepts a loopback PostgreSQL URL without query options.",
    );
  }

  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const sqlFiles = Object.keys(manifest.sections ?? {}).sort();
  if (
    manifest.through !== 182 ||
    !sqlFiles.length ||
    sqlFiles.some((name) => !/^0[1-7]_[a-z_]+_\d{2}\.sql$/.test(name))
  ) {
    throw new Error(
      "The bootstrap manifest does not identify a valid versioned schema.",
    );
  }
  const sqlSections = await Promise.all(
    sqlFiles.map(async (file) => {
      const bytes = await readFile(new URL(file, bootstrapDir));
      if (manifest.sections[file] !== checksum(bytes)) {
        throw new Error(`Bootstrap schema checksum mismatch: ${file}`);
      }
      return bytes.toString("utf8");
    }),
  );
  const names = (await readdir(new URL("migrations/", dir)))
    .filter(
      (f) =>
        /^\d{3}[a-z]?[-_].*\.sql$/i.test(f) &&
        Number(f.slice(0, 3)) <= manifest.through,
    )
    .sort();
  if (
    JSON.stringify(names) !==
    JSON.stringify(Object.keys(manifest.migrations ?? {}).sort())
  ) {
    throw new Error(
      "Bootstrap manifest does not identify every historical migration.",
    );
  }
  for (const file of names) {
    if (
      manifest.migrations[file] !==
      checksum(await readFile(new URL(`migrations/${file}`, dir)))
    ) {
      throw new Error(
        `Historical migration changed since the baseline: ${file}`,
      );
    }
  }

  const client = new pg.Client({
    connectionString: url.toString(),
    ssl: false,
  });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [727274266]);
    const { rows } = await client.query(`
      SELECT 1 FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'trstprep_internal')
        AND c.relkind IN ('r','p','v','m','S')
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_depend d
          WHERE d.classid = 'pg_catalog.pg_class'::regclass
            AND d.objid = c.oid
            AND d.refclassid = 'pg_catalog.pg_extension'::regclass
            AND d.deptype = 'e'
        ) LIMIT 1
    `);
    if (rows.length)
      throw new Error("Bootstrap requires an empty application schema.");
    // The database-only Supabase image may not ship the GoTrue helpers.
    // Never replace a provider implementation. This compatibility function
    // is only installed on the guarded disposable target.
    const auth = await client.query(
      "SELECT to_regprocedure('auth.uid()') AS uid",
    );
    if (!auth.rows[0].uid) {
      await client.query(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
        SET search_path = pg_catalog AS $uid$
          SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''),
            NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid
        $uid$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);
    }
    for (const section of sqlSections) await client.query(section);
    const result = await client.query(`
      SELECT to_regclass('public.users') AS users,
        to_regclass('public.tests') AS tests,
        to_regclass('public.test_questions') AS test_questions,
        to_regclass('public.attempts') AS attempts,
        to_regclass('public.test_revisions') AS test_revisions
    `);
    if (Object.values(result.rows[0]).some((x) => x === null)) {
      throw new Error(
        "The baseline is missing a required Trstprep schema object.",
      );
    }
    const ledger = await client.query(
      "SELECT 1 FROM public.schema_migrations LIMIT 1",
    );
    if (ledger.rowCount !== 0)
      throw new Error(
        "The schema-only baseline must contain an empty migration ledger.",
      );
    await client.query(
      "INSERT INTO public.schema_migrations (migration_name) SELECT unnest($1::text[])",
      [names],
    );
    await client.query("COMMIT");
    console.log(
      `Installed a schema-only checkpoint through migration ${manifest.through} (${names.length} historical migrations).`,
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  // Report SQLSTATE, not raw SQL/database details.
  console.error(
    `[bootstrap] ${error.code ? `failed (${error.code})` : error.message}`,
  );
  process.exitCode = 1;
});
