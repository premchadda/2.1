import { describe, expect, it } from "@jest/globals";
import { inspectMigrationSql } from "../infrastructure/database/migrationSql.js";

describe("PostgreSQL migration statement classification", () => {
  it("keeps concurrent statements separate from surrounding DDL and session settings", () => {
    const sql = [
      "-- May mention BEGIN and CREATE INDEX CONCURRENTLY in this comment",
      "SET maintenance_work_mem = '512MB';",
      "CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx ON items(id);",
      "RESET maintenance_work_mem;",
    ].join("\n");
    const plan = inspectMigrationSql(sql);
    expect(plan.isConcurrent).toBe(true);
    expect(plan.hasTransaction).toBe(false);
    expect(plan.statements).toHaveLength(3);
    expect(plan.statements[1]).toMatch(/^CREATE UNIQUE INDEX CONCURRENTLY/);
  });

  it("does not split nested comments, dollar bodies, or escaped literals", () => {
    const body = [
      "/* ; /* nested ; */ outer */",
      "DO $body$ BEGIN RAISE NOTICE 'CREATE INDEX CONCURRENTLY;'; END $body$;",
      "SELECT E'escaped \\' quote ;', 'doubled '' quote ;', \"quoted;identifier\";",
      "CREATE INDEX CONCURRENTLY idx ON items(id);",
    ].join("\n");
    const plan = inspectMigrationSql(body);
    expect(plan.statements).toHaveLength(3);
    expect(plan.statements[0]).toContain("END $body$");
    expect(plan.statements[1]).toContain('"quoted;identifier"');
    expect(plan.isConcurrent).toBe(true);
  });

  it("recognizes explicit transactions and ignores fake concurrent indexes in comments", () => {
    expect(
      inspectMigrationSql(
        "-- doc\nSTART TRANSACTION; SELECT 'CREATE INDEX CONCURRENTLY'; COMMIT;",
      ),
    ).toMatchObject({
      hasTransaction: true,
      isConcurrent: false,
    });
    expect(
      inspectMigrationSql(
        "/* CREATE INDEX CONCURRENTLY ignored */; -- no statements",
      ).statements,
    ).toEqual([]);
  });
});
