import { describe, it, expect, jest, afterEach } from "@jest/globals";
import fs from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectMigrationSql } from "../infrastructure/database/migrationSql.js";
import { runMigrations } from "../infrastructure/database/migrationRunner.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.resolve(
  __dirname,
  "../infrastructure/database/migrations",
);

describe("M2 Acceptance: RLS grants (169-176) and lock_timeout guards", () => {
  describe("Migration 200_trstprep_app_rls_grants_169_176.sql contract", () => {
    const migration200Path = path.join(
      MIGRATIONS_DIR,
      "200_trstprep_app_rls_grants_169_176.sql",
    );

    it("exists and applies SET LOCAL lock_timeout with role & table existence guards", () => {
      expect(fs.existsSync(migration200Path)).toBe(true);
      const sql = fs.readFileSync(migration200Path, "utf8");

      expect(sql).toMatch(
        /SET\s+LOCAL\s+lock_timeout\s*=\s*['"]\d+(?:ms|s|min)['"]/i,
      );
      expect(sql).toMatch(/pg_roles[\s\S]*rolname\s*=\s*['"]trstprep_app['"]/i);
      expect(sql).toMatch(/to_regclass\s*\(/i);
    });

    it("covers all 11 tables from migrations 169-176 with trstprep_app grants and RLS policies without IS NULL bypass", () => {
      const sql = fs.readFileSync(migration200Path, "utf8");
      const lower = sql.toLowerCase();

      const allTables = [
        "official_question_occurrences",
        "question_families",
        "question_variants",
        "official_question_occurrence_revisions",
        "passage_versions",
        "attempt_passage_snapshots",
        "stage_config_versions",
        "passage_blanks",
        "test_revisions",
        "stage_syllabi",
        "category_templates",
      ];

      for (const table of allTables) {
        expect(lower).toContain(table);
        const directGrantRe = new RegExp(
          `grant\\s+select\\s*,\\s*insert\\s*,\\s*update\\s*,\\s*delete[\\s\\S]*?\\b${table}\\b[\\s\\S]*?to\\s+trstprep_app`,
          "i",
        );
        const foreachGrantRe = new RegExp(
          `foreach\\s+tbl\\s+in\\s+array\\s+array\\s*\\[[\\s\\S]*?'${table}'[\\s\\S]*?\\]\\s*loop[\\s\\S]*?grant\\s+select\\s*,\\s*insert\\s*,\\s*update\\s*,\\s*delete[\\s\\S]*?to\\s+trstprep_app[\\s\\S]*?end\\s+loop`,
          "i",
        );
        expect(directGrantRe.test(sql) || foreachGrantRe.test(sql)).toBe(true);
      }

      const rlsRequiredTables = [
        "passage_versions",
        "attempt_passage_snapshots",
        "stage_config_versions",
        "passage_blanks",
        "test_revisions",
        "stage_syllabi",
        "category_templates",
      ];

      for (const table of rlsRequiredTables) {
        const directRlsRe = new RegExp(
          `alter\\s+table[\\s\\S]*?\\b${table}\\b[\\s\\S]*?enable\\s+row\\s+level\\s+security`,
          "i",
        );
        const foreachRlsRe = new RegExp(
          `foreach\\s+tbl\\s+in\\s+array\\s+array\\s*\\[[\\s\\S]*?'${table}'[\\s\\S]*?\\]\\s*loop[\\s\\S]*?alter\\s+table[\\s\\S]*?enable\\s+row\\s+level\\s+security[\\s\\S]*?end\\s+loop`,
          "i",
        );
        expect(directRlsRe.test(sql) || foreachRlsRe.test(sql)).toBe(true);
      }

      // Policies must use initPlan scalar subqueries and never IS NULL bypass
      expect(sql).toMatch(/\(\s*SELECT\s+public\.current_is_admin\(\)\s*\)/i);
      expect(sql).not.toMatch(/current_user_id_setting\(\)\s+IS\s+NULL/i);
    });
  });

  describe("Immutable historical SQL and migration lock coverage", () => {
    const names = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => /^\d{3}[a-z]?[-_].*\.sql$/i.test(f))
      .sort();
    const prefix = (file) => Number(file.slice(0, 3));
    const read = (file) => fs.readFileSync(path.join(MIGRATIONS_DIR, file));
    const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

    // The SQL inspector preserves comments in the statements it returns. Strip
    // only leading comments for checking the actual top-level statement order,
    // rather than matching BEGIN/SET text in a comment or PL/pgSQL body.
    const statementBody = (statement) =>
      statement
        .replace(/^(?:\s|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)*/, "")
        .trimStart();
    const lockSetting =
      /^SET\s+(LOCAL\s+)?lock_timeout\s*=\s*['"]\d+(?:ms|s|min)['"]$/i;

    it("matches the reviewed bootstrap hashes and historical name set without rewriting history", () => {
      const bootstrapDir = path.resolve(MIGRATIONS_DIR, "../bootstrap");
      const manifest = JSON.parse(
        fs.readFileSync(path.join(bootstrapDir, "182.manifest.json"), "utf8"),
      );
      expect(manifest.through).toBe(182);
      const pinnedNames = Object.keys(manifest.migrations).sort();
      expect(names.filter((file) => prefix(file) <= manifest.through)).toEqual(
        pinnedNames,
      );
      const mismatches = [
        ...pinnedNames.filter(
          (file) => sha256(read(file)) !== manifest.migrations[file],
        ),
        ...Object.keys(manifest.sections).filter(
          (file) =>
            sha256(fs.readFileSync(path.join(bootstrapDir, file))) !==
            manifest.sections[file],
        ),
      ];
      expect(mismatches).toEqual([]);
    });

    it("keeps historical transactions/concurrent SQL valid without requiring retroactive inline guards", () => {
      const historical = names.filter(
        (file) => prefix(file) >= 150 && prefix(file) <= 197,
      );
      expect(historical.length).toBeGreaterThanOrEqual(19);

      const mixedConcurrent = [];
      const badOrderInExplicitTx = [];
      const invalidConcurrentLocal = [];

      for (const file of historical) {
        const { statements, hasTransaction, isConcurrent } =
          inspectMigrationSql(read(file).toString("utf8"));
        const bodies = statements.map(statementBody);
        const localLock = bodies.findIndex((sql) =>
          /^SET\s+LOCAL\s+lock_timeout\b/i.test(sql),
        );

        if (hasTransaction && isConcurrent) mixedConcurrent.push(file);
        if (isConcurrent && localLock !== -1) invalidConcurrentLocal.push(file);
        // Some legacy files predate inline guards. Their protection is the
        // runner's dedicated transaction/session lock, tested below.
        if (
          hasTransaction &&
          localLock !== -1 &&
          (localLock !== 1 || !lockSetting.test(bodies[localLock]))
        ) {
          badOrderInExplicitTx.push(file);
        }
      }

      expect(mixedConcurrent).toEqual([]);
      expect(invalidConcurrentLocal).toEqual([]);
      expect(badOrderInExplicitTx).toEqual([]);
    });

    it("requires forward-only 198+ migrations to declare a bounded lock before DDL", () => {
      const forward = names.filter((file) => prefix(file) >= 198);
      expect(forward.length).toBeGreaterThanOrEqual(4);
      expect(forward.map(prefix).slice(0, 4)).toEqual([198, 199, 200, 201]);
      expect(new Set(forward.map(prefix)).size).toBe(forward.length);
      const invalid = [];
      for (const file of forward) {
        const { statements, hasTransaction, isConcurrent } =
          inspectMigrationSql(read(file).toString("utf8"));
        const bodies = statements.map(statementBody);
        const expectedGuard = hasTransaction ? 1 : 0;
        const match = lockSetting.exec(bodies[expectedGuard] ?? "");
        // A concurrent migration must use a session guard. Ordinary forward
        // migrations should use LOCAL. Migration 201 was already published
        // with a session SET; runner cleanup is explicitly tested below.
        const correctScope = isConcurrent
          ? match && !match[1]
          : match && (Boolean(match[1]) || prefix(file) === 201);
        if ((hasTransaction && isConcurrent) || !correctScope) {
          invalid.push(file);
        }
      }
      expect(invalid).toEqual([]);
    });
  });

  describe("migrationRunner.js lock_timeout behavior", () => {
    const prevTimeout = process.env.PG_MIGRATION_LOCK_TIMEOUT;

    afterEach(() => {
      if (prevTimeout === undefined) {
        delete process.env.PG_MIGRATION_LOCK_TIMEOUT;
      } else {
        process.env.PG_MIGRATION_LOCK_TIMEOUT = prevTimeout;
      }
    });

    function buildMockPool(
      alreadyAppliedNames,
      { migrationFailure, unlockFailure } = {},
    ) {
      const recordedQueries = [];
      const lockClient = {
        query: jest.fn(async (sql) => {
          if (sql.includes("pg_try_advisory_lock")) {
            return { rows: [{ pg_try_advisory_lock: true }] };
          }
          if (sql.includes("pg_advisory_unlock") && unlockFailure) {
            throw unlockFailure;
          }
          if (sql.includes("FROM schema_migrations")) {
            return {
              rows: alreadyAppliedNames.map((name) => ({
                migration_name: name,
              })),
            };
          }
          return { rows: [] };
        }),
        release: jest.fn(),
      };
      const migrationClient = {
        query: jest.fn(async (sql) => {
          recordedQueries.push(sql);
          const error = migrationFailure?.(sql);
          if (error) throw error;
          return { rows: [] };
        }),
        release: jest.fn(),
      };
      let connectCount = 0;
      const pool = {
        connect: jest.fn(async () => {
          connectCount += 1;
          return connectCount === 1 ? lockClient : migrationClient;
        }),
      };
      return { pool, recordedQueries, lockClient, migrationClient };
    }

    function allMigrationFilesExcept(targetPrefix) {
      return fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((f) => f.endsWith(".sql") && !f.startsWith(targetPrefix));
    }

    it("executes SET LOCAL lock_timeout inside BEGIN...COMMIT for implicit-transaction migrations", async () => {
      delete process.env.PG_MIGRATION_LOCK_TIMEOUT;
      const { pool, recordedQueries, lockClient, migrationClient } =
        buildMockPool(allMigrationFilesExcept("150_"));

      await runMigrations(pool);

      const beginIdx = recordedQueries.indexOf("BEGIN");
      const lockIdx = recordedQueries.findIndex((q) =>
        /SET\s+LOCAL\s+lock_timeout\s*=\s*'5s'/i.test(q),
      );
      const commitIdx = recordedQueries.indexOf("COMMIT");

      expect(beginIdx).toBeGreaterThanOrEqual(0);
      expect(lockIdx).toBeGreaterThan(beginIdx);
      const history = fs
        .readFileSync(
          path.join(
            MIGRATIONS_DIR,
            "150_tests_active_status_created_index.sql",
          ),
          "utf8",
        )
        .trim();
      const sqlIdx = recordedQueries.indexOf(history);
      expect(sqlIdx).toBeGreaterThan(lockIdx);
      expect(commitIdx).toBeGreaterThan(sqlIdx);
      expect(recordedQueries.indexOf("RESET lock_timeout")).toBeGreaterThan(
        commitIdx,
      );
      expect(
        lockClient.query.mock.calls.some(([sql]) => /^RESET/.test(sql)),
      ).toBe(false);
      expect(migrationClient.release).toHaveBeenCalledWith();
    });

    it("respects valid PG_MIGRATION_LOCK_TIMEOUT override and sets session lock_timeout + RESET for explicit BEGIN migrations", async () => {
      process.env.PG_MIGRATION_LOCK_TIMEOUT = "12s";
      const { pool, recordedQueries } = buildMockPool(
        allMigrationFilesExcept("151_"),
      );

      await runMigrations(pool);

      const setIdx = recordedQueries.indexOf("SET lock_timeout = '12s'");
      const resetIdx = recordedQueries.indexOf("RESET lock_timeout");
      const explicitSql = fs
        .readFileSync(
          path.join(
            MIGRATIONS_DIR,
            "151_reconcile_test_categories_and_pro_flags.sql",
          ),
          "utf8",
        )
        .trim();
      const migrationIdx = recordedQueries.indexOf(explicitSql);

      expect(recordedQueries).not.toContain("BEGIN");
      expect(recordedQueries).not.toContain("COMMIT");
      expect(setIdx).toBeGreaterThanOrEqual(0);
      expect(migrationIdx).toBeGreaterThan(setIdx);
      expect(resetIdx).toBeGreaterThan(migrationIdx);
    });

    it("uses a session guard for concurrent SQL and resets it afterwards without a runner transaction", async () => {
      process.env.PG_MIGRATION_LOCK_TIMEOUT = "12s";
      const { pool, recordedQueries } = buildMockPool(
        allMigrationFilesExcept("079_"),
      );
      await runMigrations(pool);
      expect(recordedQueries).not.toContain("BEGIN");
      expect(recordedQueries).not.toContain("COMMIT");
      const setIdx = recordedQueries.indexOf("SET lock_timeout = '12s'");
      const resetIdx = recordedQueries.indexOf("RESET lock_timeout");
      const file = fs
        .readdirSync(MIGRATIONS_DIR)
        .find((file) => file.startsWith("079_"));
      const { statements } = inspectMigrationSql(
        fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"),
      );
      expect(setIdx).toBeGreaterThanOrEqual(0);
      for (const statement of statements) {
        const i = recordedQueries.indexOf(statement);
        expect(i).toBeGreaterThan(setIdx);
        expect(i).toBeLessThan(resetIdx);
      }
      expect(recordedQueries).toContain("RESET maintenance_work_mem");
    });

    it("resets session lock_timeout after migration 201's implicit transaction and leaves the lock client untouched", async () => {
      const { pool, recordedQueries, lockClient, migrationClient } =
        buildMockPool(allMigrationFilesExcept("201_"));
      await runMigrations(pool);
      const sql = fs
        .readFileSync(
          path.join(
            MIGRATIONS_DIR,
            "201_backups_parity_and_default_privileges.sql",
          ),
          "utf8",
        )
        .trim();
      expect(sql).toMatch(/SET lock_timeout = '5s'/);
      const migrationIdx = recordedQueries.indexOf(sql);
      expect(migrationIdx).toBeGreaterThan(recordedQueries.indexOf("BEGIN"));
      expect(recordedQueries.indexOf("COMMIT")).toBeGreaterThan(migrationIdx);
      expect(recordedQueries.indexOf("RESET lock_timeout")).toBeGreaterThan(
        recordedQueries.indexOf("COMMIT"),
      );
      expect(
        lockClient.query.mock.calls.some(([query]) => /^RESET/.test(query)),
      ).toBe(false);
      expect(migrationClient.release).toHaveBeenCalledWith();
    });

    it("evicts dirty migration/lock clients without masking the original migration error", async () => {
      const originalError = new Error("migration failed");
      const rollbackError = new Error("rollback failed");
      const unlockError = new Error("unlock failed");
      const { pool, recordedQueries, lockClient, migrationClient } =
        buildMockPool(allMigrationFilesExcept("150_"), {
          migrationFailure: (sql) =>
            sql === "ROLLBACK"
              ? rollbackError
              : sql.includes("idx_tests_active_status_created")
                ? originalError
                : null,
          unlockFailure: unlockError,
        });
      await expect(runMigrations(pool)).rejects.toBe(originalError);
      expect(recordedQueries).toContain("RESET lock_timeout");
      expect(migrationClient.release).toHaveBeenCalledWith(rollbackError);
      expect(lockClient.release).toHaveBeenCalledWith(unlockError);
    });

    it("keeps the migration failure if rollback succeeds but resetting the session fails", async () => {
      const originalError = new Error("migration failed");
      const resetError = new Error("reset failed");
      const { pool, recordedQueries, migrationClient } = buildMockPool(
        allMigrationFilesExcept("150_"),
        {
          migrationFailure: (sql) =>
            sql === "RESET lock_timeout"
              ? resetError
              : sql.includes("idx_tests_active_status_created")
                ? originalError
                : null,
        },
      );
      await expect(runMigrations(pool)).rejects.toBe(originalError);
      expect(recordedQueries.indexOf("RESET lock_timeout")).toBeGreaterThan(
        recordedQueries.indexOf("ROLLBACK"),
      );
      expect(migrationClient.release).toHaveBeenCalledWith(resetError);
    });

    it("evicts a migration connection even if cleanup fails after successful commit", async () => {
      const resetError = new Error("reset failed");
      const { pool, recordedQueries, lockClient, migrationClient } =
        buildMockPool(allMigrationFilesExcept("201_"), {
          migrationFailure: (sql) =>
            sql === "RESET lock_timeout" ? resetError : null,
        });
      await expect(runMigrations(pool)).resolves.toBeUndefined();
      expect(recordedQueries).toContain("COMMIT");
      expect(recordedQueries).toContain("RESET maintenance_work_mem");
      expect(migrationClient.release).toHaveBeenCalledWith(resetError);
      expect(lockClient.release).toHaveBeenCalledWith();
    });

    it("never interpolates an invalid PG_MIGRATION_LOCK_TIMEOUT string into SQL", async () => {
      process.env.PG_MIGRATION_LOCK_TIMEOUT = "5s; DROP TABLE users;--";
      const { pool, recordedQueries } = buildMockPool(
        allMigrationFilesExcept("150_"),
      );

      await expect(runMigrations(pool)).rejects.toThrow(
        "Invalid PG_MIGRATION_LOCK_TIMEOUT",
      );
      expect(recordedQueries).toEqual([]);
    });
  });
});
