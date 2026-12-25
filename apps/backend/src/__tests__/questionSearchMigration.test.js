import { readFileSync } from "node:fs";
import { describe, expect, it } from "@jest/globals";
import { inspectMigrationSql } from "../infrastructure/database/migrationSql.js";

describe("Hindi/simple FTS migration 204", () => {
  const sql = readFileSync(
    new URL(
      "../infrastructure/database/migrations/204_question_search_simple_fts.sql",
      import.meta.url,
    ),
    "utf8",
  );
  it("runs concurrent DROP/CREATE top-level with a separate atomic policy statement", () => {
    const plan = inspectMigrationSql(sql);
    expect(plan.hasTransaction).toBe(false);
    expect(plan.isConcurrent).toBe(true);
    expect(plan.statements).toHaveLength(4);
    expect(plan.statements[0]).toContain("SET lock_timeout = '5s'");
    expect(plan.statements[1]).toContain(
      "DROP INDEX CONCURRENTLY IF EXISTS public.idx_search_text_fts_simple",
    );
    expect(plan.statements[2]).toContain("CREATE INDEX CONCURRENTLY");
    expect(plan.statements[2]).toContain(
      "to_tsvector('pg_catalog.simple'::regconfig, COALESCE(search_text, ''::text))",
    );
    expect(plan.statements[3]).toContain("DO $migration$");
  });

  it("adds only backend SELECT visibility with a pinned, fail-closed boolean helper", () => {
    expect(sql).toContain("RETURNS boolean");
    expect(sql).toContain("SET search_path = pg_catalog, pg_temp");
    expect(sql).toContain("SET row_security = off");
    expect(sql).toContain("public.current_user_id_setting()");
    expect(sql).toContain("FOR SELECT TO trstprep_app");
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.can_read_question_search(bigint) FROM PUBLIC",
    );
    expect(sql).not.toMatch(
      /GRANT\s+(?:ALL|SELECT|EXECUTE)[^;]+TO\s+(?:PUBLIC|anon|authenticated)\b/i,
    );
    expect(sql).not.toMatch(
      /FOR\s+(?:ALL|INSERT|UPDATE|DELETE)\s+TO trstprep_app/i,
    );
  });
});
