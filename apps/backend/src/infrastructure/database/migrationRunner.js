import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import logger from "../logger/logger.js";
import { inspectMigrationSql } from "./migrationSql.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Fixed 64-bit key for the migration advisory lock. Any value works as long as
// every instance uses the same one. Chosen arbitrarily but kept constant.
const MIGRATION_ADVISORY_LOCK_KEY = 727274266; // "trstprep-migrations"
const LOCK_TIMEOUT_RE = /^\d+(ms|s|min)$/;

function resolveMigrationLockTimeout() {
  const raw = process.env.PG_MIGRATION_LOCK_TIMEOUT;
  const value = raw === undefined || raw === "" ? "5s" : String(raw).trim();
  if (!LOCK_TIMEOUT_RE.test(value)) {
    throw new Error(
      `[Migrations] Invalid PG_MIGRATION_LOCK_TIMEOUT="${value}". Expected <digits>(ms|s|min), e.g. "5s".`,
    );
  }
  return value;
}

/**
 * Canonical identity for a migration, used for the "already applied?" check.
 * Lowercases and strips every non-alphanumeric character, so separator and case
 * variants of the same filename collapse to one key. The leading numeric prefix
 * survives, keeping genuinely different migrations distinct.
 */
function migrationIdentity(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export async function runMigrations(
  pool,
  { afterMigrations, dryRun = false } = {},
) {
  if (dryRun) {
    const preview = await previewMigrations(pool);
    logger.info(
      `[Migrations] Dry run: ${preview.pending.length} pending of ${preview.total} (${preview.applied} applied).`,
    );
    if (preview.pending.length > 0) {
      logger.info(`[Migrations] Pending: ${preview.pending.join(", ")}`);
    }
    return preview;
  }

  const migrationsDir = path.join(__dirname, "migrations");
  logger.info(`[Migrations] Scanning migrations from: ${migrationsDir}`);

  // H18 FIX: acquire a session-level advisory lock BEFORE doing any migration
  // work. Without it, two instances booting simultaneously (e.g. rolling deploy,
  // horizontal scaling) can both attempt to apply the same pending migration,
  // producing duplicate/partial application and confusing errors. The lock is
  // held on a dedicated client for the whole run and released in `finally`.
  // Other instances block here until the holder finishes, then see the
  // migrations as already applied.
  let lockClient;
  let acquired = false;
  try {
    lockClient = await pool.connect();
    logger.info("[Migrations] Acquiring advisory lock...");
    for (let attempt = 1; attempt <= 10; attempt++) {
      const res = await lockClient.query("SELECT pg_try_advisory_lock($1)", [
        MIGRATION_ADVISORY_LOCK_KEY,
      ]);
      if (res.rows[0]?.pg_try_advisory_lock) {
        acquired = true;
        break;
      }
      logger.info(
        `[Migrations] Another process holds migration lock. Waiting 1s (attempt ${attempt}/10)...`,
      );
      await new Promise((r) => setTimeout(r, 1000));
    }

    if (!acquired) {
      throw new Error(
        "[Migrations] Could not acquire exclusive advisory lock after 10s. Refusing to run migrations concurrently.",
      );
    }
    logger.info("[Migrations] Advisory lock acquired.");

    await runMigrationsLocked(pool, lockClient, migrationsDir, {
      afterMigrations,
    });
  } finally {
    let lockReleaseError;
    if (acquired) {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1)", [
          MIGRATION_ADVISORY_LOCK_KEY,
        ]);
      } catch (unlockError) {
        // A pooled session may still hold the lock; evict rather than recycle it.
        lockReleaseError = unlockError;
        logger.error(
          "[Migrations] Failed to release advisory lock:",
          unlockError.message,
        );
      }
    }
    if (lockClient) {
      if (lockReleaseError) lockClient.release(lockReleaseError);
      else lockClient.release();
    }
  }
}

async function runMigrationsLocked(
  pool,
  client,
  migrationsDir,
  { afterMigrations } = {},
) {
  const lockTimeout = resolveMigrationLockTimeout();

  // 1. Ensure schema_migrations table exists
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id SERIAL PRIMARY KEY,
      migration_name VARCHAR(255) UNIQUE NOT NULL,
      applied_at TIMESTAMP DEFAULT NOW()
    );
  `);

  // 2. Read migration files
  if (!fs.existsSync(migrationsDir)) {
    logger.warn(`[Migrations] Directory not found: ${migrationsDir}`);
    return;
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort((a, b) =>
      a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }),
    );

  // 2a. Detect duplicate numeric prefixes (e.g., 038_a.sql + 038_b.sql,
  //     or letter-suffixed 038a_x.sql colliding with 038_x.sql, or
  //     hyphen/underscore separator variants like 038-x.sql vs 038_x.sql).
  //     Lexicographic sort alone does not prevent the runner from applying both,
  //     but humans + tooling rely on a unique prefix. Fail fast with a
  //     descriptive error pointing at the conflicting files.
  //     Letter suffixes are forbidden going forward: use the next free numeric
  //     prefix instead (e.g., prefer 136_ over 135b_).
  const prefixMap = new Map();
  for (const file of files) {
    const match = file.match(/^(\d{3})[a-z]?[-_]/i);
    if (!match) continue;
    const prefix = match[1];
    if (!prefixMap.has(prefix)) prefixMap.set(prefix, []);
    prefixMap.get(prefix).push(file);
  }
  // Grandfathered intentional pairs (historical convention in migration history):
  // 000_baseline_functions.sql + 000a_enable_rls_policies.sql,
  // 056a_* + 056b_* (no bare 056_* exists). Never add new pairs.
  const GRANDFATHERED_PREFIXES = new Set(["000", "056"]);
  const duplicates = [...prefixMap.entries()].filter(
    ([prefix, list]) => list.length > 1 && !GRANDFATHERED_PREFIXES.has(prefix),
  );
  if (duplicates.length > 0) {
    const details = duplicates
      .map(([prefix, list]) => `  ${prefix}_: ${list.join(", ")}`)
      .join("\n");
    throw new Error(
      `[Migrations] Duplicate numeric prefix detected. Rename one of each pair so prefixes are unique.\n${details}`,
    );
  }

  // 3. Get applied migrations
  const { rows } = await client.query(
    "SELECT migration_name FROM schema_migrations;",
  );
  // Migration identity is punctuation-insensitive. The ledger accumulated rows
  // that differ only by separator/case — e.g. 018-fix-all-remaining-schema-
  // issues.sql alongside 018_fix_all_remaining_schema_issues.sql — so an exact
  // string match could re-apply a migration that had already run under its
  // other spelling, or skip a renamed one. The numeric prefix is always kept,
  // so distinct migrations (038_ / 046_ / 060_ create_remaining_missing_tables)
  // remain distinct.
  const applied = new Set(rows.map((r) => migrationIdentity(r.migration_name)));

  logger.info(
    `[Migrations] Found ${files.length} migration files. ${applied.size} already applied.`,
  );

  // 4. Run pending migrations sequentially
  for (const file of files) {
    if (applied.has(migrationIdentity(file))) {
      continue;
    }

    logger.info(`[Migrations] Applying pending migration: ${file}...`);
    const filePath = path.join(migrationsDir, file);
    const sql = fs.readFileSync(filePath, "utf8");

    const trimmedSql = sql.trim();
    if (
      /^--\s*STAGING ONLY:/i.test(trimmedSql) &&
      process.env.ALLOW_STAGING_MIGRATIONS !== "true"
    ) {
      logger.warn(
        `[Migrations] Skipping staging-only migration ${file} (set ALLOW_STAGING_MIGRATIONS=true to apply).`,
      );
      continue;
    }
    const { hasTransaction, isConcurrent, statements } =
      inspectMigrationSql(trimmedSql);
    if (hasTransaction && isConcurrent) {
      throw new Error(
        `[Migrations] ${file} mixes CONCURRENTLY with an explicit transaction`,
      );
    }

    let client;
    let discardClientError;
    try {
      client = await pool.connect();
      // Prefer DB_ENCRYPTION_KEY (canonical) then PGCRYPTO_KEY (legacy alias); never use JWT_SECRET
      const cryptoKey =
        process.env.DB_ENCRYPTION_KEY ||
        process.env.PGCRYPTO_KEY ||
        "dev-fallback-trstprep-pgcrypto-key-32bytes";
      if (
        cryptoKey.startsWith("dev-fallback") &&
        process.env.NODE_ENV === "production"
      ) {
        throw new Error(
          "FATAL: DB_ENCRYPTION_KEY/PGCRYPTO_KEY must be configured in production — refusing dev fallback",
        );
      }
      if (cryptoKey.startsWith("dev-fallback")) {
        logger.warn(
          "[Migrations] Using dev fallback pgcrypto key — set DB_ENCRYPTION_KEY for prod",
        );
      }
      await client.query("SELECT set_config('app.pgcrypto_key', $1, false);", [
        cryptoKey,
      ]);

      if (hasTransaction) {
        await client.query(`SET lock_timeout = '${lockTimeout}'`);
        await client.query(trimmedSql);
      } else if (isConcurrent) {
        await client.query(`SET lock_timeout = '${lockTimeout}'`);
        for (const statement of statements) await client.query(statement);
      } else {
        await client.query("BEGIN");
        await client.query(`SET LOCAL lock_timeout = '${lockTimeout}'`);
        await client.query(trimmedSql);
        await client.query("COMMIT");
      }
      await client.query(
        "INSERT INTO schema_migrations (migration_name) VALUES ($1);",
        [file],
      );
      logger.info(`[Migrations] Successfully applied: ${file}`);
    } catch (error) {
      if (client && !isConcurrent) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackError) {
          // The session might still be in a failed transaction.
          discardClientError = rollbackError;
          logger.error("[Migrations] Rollback failed:", rollbackError.message);
        }
      }
      logger.error(`[Migrations] Failed to apply migration: ${file}`);
      logger.error(error);
      throw error; // halt backend startup on migration failure
    } finally {
      if (client) {
        // Even SQL wrapped in BEGIN/COMMIT can contain a session-level SET
        // (e.g. migration 201). Reset on every path, but only on this dedicated
        // migration client, so no history file needs to be rewritten.
        for (const reset of [
          "RESET app.pgcrypto_key",
          "RESET lock_timeout",
          "RESET maintenance_work_mem",
        ]) {
          try {
            await client.query(reset);
          } catch (cleanupError) {
            discardClientError ??= cleanupError;
            logger.error(
              `[Migrations] Session cleanup failed (${reset}):`,
              cleanupError.message,
            );
          }
        }
        // Passing the error to pg.Pool.release evicts a possibly dirty session.
        // A cleanup failure must not replace the original migration exception.
        if (discardClientError) client.release(discardClientError);
        else client.release();
      }
    }
  }

  logger.info("[Migrations] All migrations verified up-to-date.");

  if (typeof afterMigrations === "function") {
    afterMigrations();
  }
}

/**
 * Report which migrations are pending without applying any of them.
 *
 * Read-only: it only lists files and reads schema_migrations. Used at boot when
 * migrations are gated off, so a developer editing a .sql file sees the pending
 * list instead of having it silently applied to whatever DATABASE_URL resolves
 * to. Takes no advisory lock and writes nothing.
 *
 * @returns {Promise<{pending: string[], applied: number, total: number}>}
 */
export async function previewMigrations(pool) {
  const migrationsDir = path.join(__dirname, "migrations");
  if (!fs.existsSync(migrationsDir)) {
    return { pending: [], applied: 0, total: 0 };
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith(".sql"))
    .sort((a, b) =>
      a.localeCompare(b, "en", { numeric: true, sensitivity: "base" }),
    );

  let appliedNames = new Set();
  try {
    const { rows } = await pool.query(
      "SELECT migration_name FROM schema_migrations;",
    );
    appliedNames = new Set(
      rows.map((r) => migrationIdentity(r.migration_name)),
    );
  } catch (error) {
    // Never let a preview failure stop the server from booting.
    logger.warn(
      `[Migrations] Preview could not read schema_migrations: ${error.message}`,
    );
    return { pending: files, applied: 0, total: files.length };
  }

  const pending = files.filter(
    (file) => !appliedNames.has(migrationIdentity(file)),
  );
  return { pending, applied: appliedNames.size, total: files.length };
}
