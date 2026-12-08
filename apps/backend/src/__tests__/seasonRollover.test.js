import { describe, expect, it, jest } from "@jest/globals";
import {
  executeSeasonRollover,
  materializeSeasonRollover,
  previewSavedSeasonRollover,
  publishSeasonRollover,
  saveSeasonConfiguration,
  saveSeasonRollover,
} from "../modules/exams/seasonRollover.service.js";

const source = {
  id: 16,
  exam_id: 4,
  year: 2026,
  season_slug: "ssc-cgl-2026",
  title: "SSC CGL 2026",
  exam_date: "2026-10-01",
  vacancy_total: 800,
  is_active: true,
  status: "closed",
  metadata: {
    officialPaperId: "fixed-original-paper",
    configuration: {
      series: [
        {
          slug: "ssc-tests-2026",
          title: "SSC Tests 2026",
          curriculumRefs: [1, 2],
          stages: [{ code: "tier-1", title: "Tier I", patternTemplates: [] }],
          tests: [{ title: "Historical paper" }],
        },
      ],
    },
  },
};

const draft = {
  id: 19,
  exam_id: 4,
  year: 2027,
  season_slug: "ssc-cgl-2027",
  status: "upcoming",
  is_active: false,
  metadata: {
    configuration: { series: [{ slug: "ssc-tests-2027", status: "draft" }] },
    rollover: { state: "draft", sourceSeasonId: 16, targetYear: 2027 },
  },
};

const database = ({
  current = source,
  collisions = [],
  series = [],
  inserted = draft,
} = {}) => ({
  query: jest.fn(async (sql, params) => {
    if (sql.includes("WHERE id = $1 AND NOT COALESCE"))
      return { rows: [current] };
    if (sql.includes("SELECT id FROM exams")) return { rows: [{ id: 4 }] };
    if (sql.includes("WHERE season_slug = $3")) return { rows: collisions };
    if (sql.includes("SELECT DISTINCT slug")) return { rows: series };
    if (sql.includes("INSERT INTO exam_seasons")) return { rows: [inserted] };
    if (sql.includes("jsonb_build_object('configuration'")) {
      return {
        rows: [
          {
            ...current,
            metadata: {
              ...current.metadata,
              configuration: JSON.parse(params[1]),
            },
          },
        ],
      };
    }
    if (sql.includes("UPDATE exam_seasons")) {
      return {
        rows: [
          {
            ...current,
            is_active: true,
            metadata: {
              ...current.metadata,
              rollover: { ...current.metadata.rollover, state: "published" },
            },
          },
        ],
      };
    }
    throw new Error(`Unexpected query ${sql}`);
  }),
});

describe("saved season rollover", () => {
  it("previews reusable templates and reports season and series slug collisions", async () => {
    const db = database({
      collisions: [
        { id: 17, year: 2027, exam_id: 4, season_slug: "another-season" },
      ],
      series: [{ slug: "ssc-tests-2027" }],
    });
    const result = await previewSavedSeasonRollover(db, "16", "2027");
    expect(result).toMatchObject({
      canSave: false,
      conflicts: [
        { code: "season-year-exists" },
        { code: "series-slug-exists" },
      ],
      draft: {
        year: 2027,
        seasonSlug: "ssc-cgl-2027",
        status: "draft",
        configuration: {
          series: [{ slug: "ssc-tests-2027", curriculumRefs: [1, 2] }],
        },
      },
    });
    expect(result.draft.configuration.series[0]).not.toHaveProperty("tests");
    expect(JSON.stringify(result.draft)).not.toMatch(
      /fixed-original-paper|2026-10-01|vacancy_total/,
    );
    expect(
      db.query.mock.calls.every(([sql]) =>
        sql.trimStart().startsWith("SELECT"),
      ),
    ).toBe(true);
  });

  it("creates an inactive draft with a permanent exam lock and reuses it on retry", async () => {
    const fresh = database();
    await expect(saveSeasonRollover(fresh, 16, 2027)).resolves.toMatchObject({
      created: true,
      season: { id: 19, status: "draft", isActive: false },
    });
    const commands = fresh.query.mock.calls;
    const lock = commands.findIndex(
      ([sql]) => sql.includes("FROM exams") && sql.includes("FOR UPDATE"),
    );
    const insert = commands.findIndex(([sql]) =>
      sql.includes("INSERT INTO exam_seasons"),
    );
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(insert).toBeGreaterThan(lock);
    expect(JSON.parse(commands[insert][1][4])).toMatchObject({
      rollover: { state: "draft", sourceSeasonId: 16, targetYear: 2027 },
    });
    expect(commands[insert][0]).toContain("'upcoming', false");
    const retry = database({ collisions: [draft] });
    await expect(saveSeasonRollover(retry, 16, 2027)).resolves.toMatchObject({
      created: false,
      season: { id: 19 },
    });
    expect(
      retry.query.mock.calls.some(([sql]) => sql.includes("INSERT INTO")),
    ).toBe(false);
  });

  it("rechecks conflicts before publishing and activates only the target season", async () => {
    const conflict = database({
      current: draft,
      series: [{ slug: "ssc-tests-2027" }],
    });
    await expect(publishSeasonRollover(conflict, 19)).resolves.toMatchObject({
      conflicts: [{ code: "series-slug-exists" }],
    });
    expect(
      conflict.query.mock.calls.some(([sql]) =>
        sql.includes("UPDATE exam_seasons"),
      ),
    ).toBe(false);
    const clear = database({ current: draft });
    await expect(publishSeasonRollover(clear, 19)).resolves.toMatchObject({
      season: {
        id: 19,
        status: "upcoming",
        isActive: true,
        metadata: { rollover: { state: "published" } },
      },
    });
    expect(
      clear.query.mock.calls.find(([sql]) =>
        sql.includes("UPDATE exam_seasons"),
      )[1],
    ).toEqual([19]);
  });

  it("validates and persists stage category and pattern templates without changing season lifecycle", async () => {
    const db = database({ current: draft });
    const series = [
      {
        slug: "tier-tests-2027",
        title: "Tier Tests",
        stages: [
          {
            code: "tier-1",
            title: "Tier 1",
            categories: [
              {
                slug: "reasoning",
                title: "Reasoning",
                visibility: "hidden",
                displayOrder: 2,
              },
            ],
            sectionTemplates: [
              { slug: "logic", title: "Logic", durationSeconds: 600 },
            ],
            patternTemplates: [
              { slug: "core", title: "Core", sectionSlugs: ["logic"] },
            ],
          },
        ],
      },
    ];
    await expect(
      saveSeasonConfiguration(db, 19, series),
    ).resolves.toMatchObject({
      id: 19,
      status: "draft",
      metadata: { rollover: { state: "draft" }, configuration: { series } },
    });

    const bad = database({ current: draft });
    const invalid = structuredClone(series);
    invalid[0].stages[0].patternTemplates[0].sectionSlugs = ["wrong"];
    await expect(
      saveSeasonConfiguration(bad, 19, invalid),
    ).rejects.toMatchObject({ status: 400 });
    expect(bad.query).not.toHaveBeenCalled();
  });

  it("materializes 2027 test_series, category/stage scopes, and draft test shells without mutating 2026 rows", async () => {
    const richDraft = {
      id: 19,
      exam_id: 4,
      year: 2027,
      season_slug: "ssc-cgl-2027",
      title: "SSC CGL 2027",
      status: "upcoming",
      is_active: false,
      metadata: {
        rollover: { state: "draft", sourceSeasonId: 16, targetYear: 2027 },
        configuration: {
          series: [
            {
              slug: "ssc-tests-2027",
              title: "SSC Tests 2027",
              description: "Cloned 2027 series",
              stages: [
                {
                  code: "tier-1",
                  title: "Tier I",
                  categories: [{ slug: "reasoning", title: "Reasoning" }],
                  sectionTemplates: [
                    {
                      slug: "logic",
                      title: "Logic",
                      durationSeconds: 1800,
                      questionCount: 25,
                      marksPerQuestion: 2,
                      negativeMarks: 0.5,
                    },
                  ],
                  patternTemplates: [
                    {
                      slug: "full-mock",
                      title: "Full Mock",
                      sectionSlugs: ["logic"],
                      durationSeconds: 3600,
                      questionCount: 25,
                    },
                  ],
                },
              ],
            },
          ],
        },
      },
    };

    const queries = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        queries.push({ sql, params });
        if (
          sql.includes("FROM exam_seasons") &&
          sql.includes("WHERE id = $1")
        ) {
          return { rows: [richDraft] };
        }
        if (sql.includes("FROM exams WHERE id = $1")) {
          return {
            rows: [
              { id: 4, category_id: "ssc", title: "SSC CGL", slug: "ssc-cgl" },
            ],
          };
        }
        if (sql.includes("FROM exam_categories")) {
          return { rows: [{ id: 2 }] };
        }
        if (sql.includes("FROM stages")) {
          return { rows: [{ id: 11, name: "Tier I", slug: "tier-1" }] };
        }
        if (sql.includes("FROM test_categories")) {
          return {
            rows: [
              {
                id: 31,
                slug: "reasoning",
                name: "Reasoning",
                series_stage_scopes: [{ seriesId: 500, stageId: 11 }],
              },
            ],
          };
        }
        if (sql.includes("to_regclass('public.series_stages')")) {
          return { rows: [{ tbl: "series_stages" }] };
        }
        if (
          sql.includes("information_schema.columns") &&
          sql.includes("exam_category_id")
        ) {
          return { rows: [{ "?column?": 1 }] };
        }
        if (sql.includes("SELECT DISTINCT slug")) return { rows: [] };
        if (sql.includes("UPDATE exam_seasons SET is_active = true")) {
          return {
            rows: [
              {
                ...richDraft,
                is_active: true,
                metadata: {
                  ...richDraft.metadata,
                  rollover: {
                    ...richDraft.metadata.rollover,
                    state: "published",
                  },
                },
              },
            ],
          };
        }
        if (
          sql.includes("SELECT id, season_id, slug, title FROM test_series")
        ) {
          return { rows: [] };
        }
        if (sql.includes("INSERT INTO test_series")) {
          return {
            rows: [
              {
                id: 701,
                slug: "ssc-tests-2027",
                title: "SSC Tests 2027",
                season_id: 19,
              },
            ],
          };
        }
        if (sql.includes("INSERT INTO series_stages")) return { rows: [] };
        if (sql.includes("INSERT INTO test_category_series"))
          return { rows: [] };
        if (sql.includes("UPDATE test_categories")) return { rows: [] };
        if (sql.includes("INSERT INTO series_stage_categories"))
          return { rows: [] };
        if (
          sql.includes("SELECT id, series_id, slug, title, status FROM tests")
        ) {
          return { rows: [] };
        }
        if (sql.includes("INSERT INTO tests")) {
          return {
            rows: [
              {
                id: 901,
                series_id: 701,
                slug: "ssc-tests-2027-tier-1-full-mock",
                title: "SSC Tests 2027 - Tier I - Full Mock",
                status: "draft",
              },
            ],
          };
        }
        if (sql.includes("INSERT INTO test_sections")) return { rows: [] };
        if (
          sql.includes("UPDATE exam_seasons") &&
          sql.includes("materialized")
        ) {
          return {
            rows: [
              {
                ...richDraft,
                is_active: true,
                metadata: {
                  ...richDraft.metadata,
                  rollover: {
                    state: "published",
                    sourceSeasonId: 16,
                    targetYear: 2027,
                    materialized: JSON.parse(params[1]),
                  },
                },
              },
            ],
          };
        }
        throw new Error(`Unexpected query ${sql}`);
      }),
    };

    const published = await publishSeasonRollover(client, 19, {
      materialize: true,
    });
    expect(published.materialized).toMatchObject({
      seriesCount: 1,
      testCount: 1,
      scopeCount: 1,
      series: [{ id: 701, slug: "ssc-tests-2027", season_id: 19 }],
      tests: [{ id: 901, series_id: 701, status: "draft" }],
    });
    expect(published.season.metadata.rollover.materialized).toMatchObject({
      seriesIds: [701],
      testIds: [901],
      scopeCount: 1,
    });

    const scopeWrite = queries.find(({ sql }) =>
      sql.includes("INSERT INTO series_stage_categories"),
    );
    expect(scopeWrite.params).toEqual([
      701,
      '[{"category_id":31,"stage_id":11}]',
    ]);
    // Verify historical 2026 series/tests/attempts are never mutated or deleted
    expect(
      queries.some(({ sql }) =>
        /UPDATE\s+(test_series|tests|attempts)\b|DELETE\s+FROM\s+(test_series|tests|attempts)\b/i.test(
          sql,
        ),
      ),
    ).toBe(false);

    // Verify category scope append preserves 2026 pair [{ seriesId: 500, stageId: 11 }]
    const scopeUpdate = queries.find(({ sql }) =>
      sql.includes("UPDATE test_categories"),
    );
    expect(JSON.parse(scopeUpdate.params[1])).toEqual([
      { seriesId: 701, stageId: 11 },
    ]);

    // Verify executeSeasonRollover and materializeSeasonRollover are exported functions
    expect(typeof executeSeasonRollover).toBe("function");
    expect(typeof materializeSeasonRollover).toBe("function");
  });
});
