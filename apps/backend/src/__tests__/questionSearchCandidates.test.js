import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import {
  buildTextSearchQuery,
  FTS_CANDIDATE_CAP,
} from "../data/models/search/questionSearchTextQuery.js";

describe("bounded question text search candidate optimization", () => {
  it("limits the definer to existing policy-entitled IDs and revokes browser execution", () => {
    const migration = readFileSync(
      new URL(
        "../infrastructure/database/migrations/206_bounded_question_fts_candidates.sql",
        import.meta.url,
      ),
      "utf8",
    );
    expect(migration).toContain("RETURNS bigint[]");
    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain("SET search_path = pg_catalog, pg_temp");
    expect(migration).toContain("SET row_security = off");
    expect(
      migration.match(/public\.can_read_question_search\(i\.question_id\)/g),
    ).toHaveLength(2);
    expect(
      migration.match(new RegExp("LIMIT " + (FTS_CANDIDATE_CAP + 1), "g")),
    ).toHaveLength(2);
    expect(migration).toMatch(/FROM PUBLIC, anon, authenticated, service_role/);
    expect(migration).toMatch(/GRANT EXECUTE.*TO trstprep_app/);
    expect(migration).not.toMatch(
      /LEAKPROOF|DISABLE ROW LEVEL SECURITY|GRANT SELECT/,
    );
  });
  it("opt-in uses same-snapshot exclusive branches, exact invoker filters and stable pagination", () => {
    const options = {
      difficulty: "medium",
      topicId: "5",
      subject: "Maths",
      language: "hi",
      limit: 20,
      offset: 500,
      isAdmin: false,
      canAccessPro: false,
    };
    const old = buildTextSearchQuery("simple", "प्रतिशत", options, false);
    const fast = buildTextSearchQuery("simple", "प्रतिशत", options, true);
    expect(fast.params).toEqual(old.params);
    expect(fast.pageParams).toEqual([
      "प्रतिशत",
      "medium",
      "5",
      "Maths",
      "hi",
      20,
      500,
    ]);
    for (const sql of [fast.sql, fast.probe]) {
      expect(sql).toContain("WITH candidate AS MATERIALIZED");
      expect(sql).toContain("current_user = 'trstprep_app'");
      expect(sql).toContain("public.question_fts_candidate_ids($1,'simple')");
      expect(sql).toContain("qsi.id=ANY(c.ids)");
      expect(sql).toContain("c.ids IS NULL OR cardinality(c.ids)>128");
      expect(sql).toContain("cardinality(c.ids)<=128");
      expect(sql).toContain("UNION ALL");
      expect(sql).toContain("CROSS JOIN LATERAL");
      expect(sql).toContain("LIMIT CASE WHEN");
      expect(sql.match(/qsi\.difficulty = \$2/g)).toHaveLength(2);
      expect(
        sql.match(/FROM test_questions active_link/g).length,
      ).toBeGreaterThanOrEqual(2);
      expect(sql.match(/q\.is_active = true/g)).toHaveLength(2);
    }
    expect(fast.sql).toContain("ORDER BY rank DESC, id ASC LIMIT $6 OFFSET $7");
    expect(fast.sql).not.toContain("SELECT *");
    expect(fast.sql).not.toMatch(
      /qsi\.embedding|q\.correct_option|q\.explanation/,
    );
  });
  it("does not accelerate custom dictionaries or invalid input and never interpolates caller dictionary", () => {
    for (const [dict, term] of [
      ["hindi", "प्रतिशत"],
      ["english", ""],
      ["simple", "x".repeat(2001)],
    ])
      expect(buildTextSearchQuery(dict, term, {}, true)).toEqual(
        buildTextSearchQuery(dict, term, {}, false),
      );
    expect(() =>
      buildTextSearchQuery("english'); DROP TABLE questions;--", "a", {}, true),
    ).toThrow("Invalid search dictionary");
    const normal = buildTextSearchQuery("english", "test", {}, false);
    expect(normal.sql).not.toContain("question_fts_candidate_ids");
    expect(normal.probe).not.toContain("question_fts_candidate_ids");
  });
});
