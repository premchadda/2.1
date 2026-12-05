import assert from "node:assert/strict";
import test from "node:test";
import { previewSeasonRollover } from "../preview-season-rollover.mjs";

const input = {
  version: 1,
  source: {
    id: 41,
    examId: 22,
    year: 2026,
    seasonSlug: "cgl-2026",
    title: "CGL 2026",
    attempts: [{ id: "historical-attempt" }],
    scheduledAt: "historical-schedule",
    series: [
      {
        id: "historical-series",
        slug: "paper-practice-2026",
        title: "Paper practice 2026",
        status: "published",
        tests: [{ id: "historical-test" }],
        officialOccurrences: [{ id: "historical-occurrence" }],
        curriculumRefs: ["arithmetic"],
        stages: [
          {
            id: "historical-stage",
            code: "tier-1",
            title: "Tier 1",
            categories: [
              { slug: "mocks", title: "Mocks", parentSlug: null },
              {
                slug: "full",
                title: "Full",
                parentSlug: "mocks",
                displayOrder: 1,
              },
            ],
            sectionTemplates: [
              {
                slug: "math",
                title: "Maths",
                id: "historical-section",
                durationSeconds: 600,
                questionCount: 10,
                negativeMarks: 0.25,
              },
            ],
            patternTemplates: [
              {
                slug: "short",
                title: "Short",
                sectionSlugs: ["math"],
                durationSeconds: 600,
                questionCount: 10,
              },
            ],
          },
        ],
      },
    ],
  },
  target: { year: 2027, existingSeasonSlugs: [], existingSeriesSlugs: [] },
};

test("copies reusable configuration to a draft without mutating source or carrying historical IDs", () => {
  const snapshot = structuredClone(input);
  const result = previewSeasonRollover(input);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(result.season, {
    examId: 22,
    year: 2027,
    seasonSlug: "cgl-2027",
    title: "CGL 2027",
    status: "draft",
  });
  assert.deepEqual(result.validation, {
    inventoryProvided: true,
    conflicts: [],
  });
  assert.equal(result.series[0].slug, "paper-practice-2027");
  assert.equal(result.series[0].status, "draft");
  assert.deepEqual(result.series[0].curriculumRefs, ["arithmetic"]);
  assert.equal(result.series[0].stages[0].categories[1].parentSlug, "mocks");
  assert.equal(
    result.series[0].stages[0].sectionTemplates[0].negativeMarks,
    0.25,
  );
  assert.deepEqual(
    result.series[0].stages[0].patternTemplates[0].sectionSlugs,
    ["math"],
  );
  assert.doesNotMatch(
    JSON.stringify(result),
    /historical-|published|scheduledAt/,
  );
});

test("reports the exact target collisions supplied in the manifest inventory", () => {
  const manifest = structuredClone(input);
  manifest.target.existingSeasonSlugs = ["cgl-2027"];
  manifest.target.existingSeriesSlugs = ["paper-practice-2027"];
  assert.deepEqual(previewSeasonRollover(manifest).validation.conflicts, [
    { type: "season-slug-exists", slug: "cgl-2027" },
    { type: "series-slug-exists", slug: "paper-practice-2027" },
  ]);
  assert.equal(
    previewSeasonRollover({ ...manifest, target: { year: 2027 } }).validation
      .inventoryProvided,
    false,
  );
});

test("rejects category ancestry outside its stage and cyclic parentage", () => {
  const manifest = structuredClone(input);
  const categories = manifest.source.series[0].stages[0].categories;
  categories[1].parentSlug = "within-another-stage";
  assert.throws(() => previewSeasonRollover(manifest), /parent is missing/);
  categories[1].parentSlug = "mocks";
  categories[0].parentSlug = "full";
  assert.throws(() => previewSeasonRollover(manifest), /contains a cycle/);
});

test("rejects rollover to a previous season and unresolved section templates", () => {
  assert.throws(
    () => previewSeasonRollover({ ...input, target: { year: 2025 } }),
    /later than/,
  );
  assert.throws(
    () =>
      previewSeasonRollover({
        ...input,
        target: { year: 2027, seasonSlug: "cgl-2026" },
      }),
    /differ from/,
  );
  const manifest = structuredClone(input);
  manifest.source.series[0].stages[0].patternTemplates[0].sectionSlugs = [
    "missing",
  ];
  assert.throws(
    () => previewSeasonRollover(manifest),
    /section templates by slug/,
  );
});
