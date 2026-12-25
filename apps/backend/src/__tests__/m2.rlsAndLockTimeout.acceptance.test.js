import { describe, it, expect, jest, afterEach } from "@jest/globals";
import fs from "node:fs";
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

  describe("Historical migrations 150..197 lock_timeout invariant", () => {
    it("every non-concurrent migration in 150..197 declares SET LOCAL lock_timeout without mixing CONCURRENTLY and transactions", () => {
      const files = fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((f) => f.endsWith(".sql"))
        .filter((f) => {
          const m = f.match(/^(\d{3})[a-z]?[-_]/i);
          if (!m) return false;
          const num = Number.parseInt(m[1], 10);
          return num >= 150 && num <= 197;
        })
        .sort();

      expect(files.length).toBeGreaterThanOrEqual(19);

      const missingLockTimeout = [];
      const badOrderInExplicitTx = [];
      const mixedConcurrent = [];

      for (const file of files) {
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
        const { hasTransaction, isConcurrent } = inspectMigrationSql(sql);

        if (hasTransaction && isConcurrent) {
          mixedConcurrent.push(file);
          continue;
        }
        if (isConcurrent) {
          // Concurrent migrations cannot run inside a transaction block
          expect(sql).not.toMatch(/^\s*SET\s+LOCAL\s+lock_timeout/im);
          continue;
        }

        if (!/SET\s+LOCAL\s+lock_timeout\s*=/i.test(sql)) {
          missingLockTimeout.push(file);
        }

        if (hasTransaction) {
          const beginIdx = sql.search(/\bBEGIN\s*;/i);
          const lockIdx = sql.search(/SET\s+LOCAL\s+lock_timeout\s*=/i);
          if (beginIdx === -1 || lockIdx === -1 || lockIdx < beginIdx) {
            badOrderInExplicitTx.push(file);
          }
        }
      }

      expect(mixedConcurrent).toEqual([]);
      expect(missingLockTimeout).toEqual([]);
      expect(badOrderInExplicitTx).toEqual([]);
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

    function buildMockPool(alreadyAppliedNames) {
      const recordedQueries = [];
      const lockClient = {
        query: jest.fn(async (sql) => {
          if (sql.includes("pg_try_advisory_lock")) {
            return { rows: [{ pg_try_advisory_lock: true }] };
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
      return { pool, recordedQueries };
    }

    function allMigrationFilesExcept(targetPrefix) {
      return fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((f) => f.endsWith(".sql") && !f.startsWith(targetPrefix));
    }

    it("executes SET LOCAL lock_timeout inside BEGIN...COMMIT for implicit-transaction migrations", async () => {
      delete process.env.PG_MIGRATION_LOCK_TIMEOUT;
      const { pool, recordedQueries } = buildMockPool(
        allMigrationFilesExcept("150_"),
      );

      await runMigrations(pool);

      const beginIdx = recordedQueries.indexOf("BEGIN");
      const lockIdx = recordedQueries.findIndex((q) =>
        /SET\s+LOCAL\s+lock_timeout\s*=\s*'5s'/i.test(q),
      );
      const commitIdx = recordedQueries.indexOf("COMMIT");

      expect(beginIdx).toBeGreaterThanOrEqual(0);
      expect(lockIdx).toBeGreaterThan(beginIdx);
      expect(commitIdx).toBeGreaterThan(lockIdx);
    });

    it("respects valid PG_MIGRATION_LOCK_TIMEOUT override and sets session lock_timeout + RESET for explicit BEGIN migrations", async () => {
      process.env.PG_MIGRATION_LOCK_TIMEOUT = "12s";
      const { pool, recordedQueries } = buildMockPool(
        allMigrationFilesExcept("151_"),
      );

      await runMigrations(pool);

      const setIdx = recordedQueries.findIndex((q) =>
        /SET\s+(?:LOCAL\s+)?lock_timeout\s*=\s*'12s'/i.test(q),
      );
      const resetIdx = recordedQueries.findIndex((q) =>
        /RESET\s+lock_timeout/i.test(q),
      );

      expect(setIdx).toBeGreaterThanOrEqual(0);
      expect(resetIdx).toBeGreaterThan(setIdx);
    });

    it("never interpolates an invalid PG_MIGRATION_LOCK_TIMEOUT string into SQL", async () => {
      process.env.PG_MIGRATION_LOCK_TIMEOUT = "5s; DROP TABLE users;--";
      const { pool, recordedQueries } = buildMockPool(
        allMigrationFilesExcept("150_"),
      );

      try {
        await runMigrations(pool);
      } catch {
        // Throwing on invalid env format is also acceptable
      }

      const injected = recordedQueries.some((q) => q.includes("DROP TABLE"));
      expect(injected).toBe(false);
    });
  });
});
