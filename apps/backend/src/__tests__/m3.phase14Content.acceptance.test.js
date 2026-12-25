import { afterAll, describe, it, expect, jest } from "@jest/globals";
import { createPhase14SyntheticFixture } from "../../test/fixtures/phase14Synthetic.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mockPool = {
  connect: jest.fn().mockResolvedValue({
    query: jest.fn(),
    release: jest.fn(),
  }),
};

jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  applyIdentityGucs: jest.fn(),
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: mockPool,
    dbHelpers: {},
    execSavepoint: jest.fn(),
  }),
);

const { validateJsonSchema } =
  await import("../services/import/fullTestImporter.js");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "../../../..");
// Public CI deliberately has no private/generated content-pipeline files.
// Exercise the actual extractor and combiner with a synthetic corpus by
// default. To audit real generated bundles (a separate release prerequisite),
// explicitly provide TRSTPREP_PHASE14_CONTENT_DIR; missing/invalid content then
// fails the suite instead of silently falling back to synthetic data.
const realContentDir = process.env.TRSTPREP_PHASE14_CONTENT_DIR;
const fixture = realContentDir ? null : createPhase14SyntheticFixture(REPO_ROOT);
const P14_DIR = realContentDir ? path.resolve(realContentDir) : fixture.contentDir;
afterAll(() => fixture?.cleanup());

function countUnescapedSingleDollars(str) {
  if (typeof str !== "string" || !str.includes("$")) return 0;
  // Strip $$...$$ display math blocks first, then count remaining unescaped $
  const withoutDisplay = str.replace(/\$\$[\s\S]*?\$\$/g, "");
  let count = 0;
  for (let i = 0; i < withoutDisplay.length; i++) {
    if (withoutDisplay[i] === "$" && withoutDisplay[i - 1] !== "\\") {
      count += 1;
    }
  }
  return count;
}

function collectQuestions(tests) {
  const out = [];
  for (const t of tests) {
    for (const sec of t.sections || []) {
      for (const q of sec.questions || []) {
        out.push({ testId: t.id || t.title, q });
      }
    }
  }
  return out;
}

describe(`M3 Acceptance: Phase-14 ${realContentDir ? "real content audit" : "synthetic pipeline fixture (not real exam content)"}`, () => {
  const jsonFiles = fs
    .readdirSync(P14_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort();

  it("contains all 8 Phase-14 test JSON bundles", () => {
    expect(jsonFiles).toEqual([
      "p14-10th-full-tests.json",
      "p14-10th-sectional-tests.json",
      "p14-12th-full-tests.json",
      "p14-12th-sectional-tests.json",
      "p14-ALL-full-tests.json",
      "p14-ALL-sectional-tests.json",
      "p14-grad-full-tests.json",
      "p14-grad-sectional-tests.json",
    ]);
  });

  it("preserves combined PYP counts, taxonomy and recruitment year", () => {
    for (const [kind, count, questionsPerTest] of [
      ["full", 27, 100],
      ["sectional", 108, 25],
    ]) {
      const tests = JSON.parse(
        fs.readFileSync(path.join(P14_DIR, `p14-ALL-${kind}-tests.json`), "utf8"),
      );
      expect(tests).toHaveLength(count);
      expect(new Set(tests.map((t) => t.id)).size).toBe(count);
      const questions = collectQuestions(tests);
      expect(questions).toHaveLength(count * questionsPerTest);
      expect(new Set(questions.map(({ q }) => q.id)).size).toBe(questions.length);
      for (const t of tests) {
        expect(t.totalQuestions).toBe(questionsPerTest);
        expect(t.testSeriesId).toBe("ssc-selection-post-2027");
        expect(t.pyqYear).toBe(2026);
        expect(t.isPyq).toBe(true);
      }
    }
  });

  it("validates every Phase-14 JSON file via validateJsonSchema with zero missing fields", () => {
    for (const file of jsonFiles) {
      const data = JSON.parse(
        fs.readFileSync(path.join(P14_DIR, file), "utf8"),
      );
      const res = validateJsonSchema(data);
      expect(res.missingFields.test).toEqual([]);
      expect(res.missingFields.section).toEqual([]);
      expect(res.missingFields.question).toEqual([]);
    }
  });

  it("has zero inline style= attributes (including <ul> and exp-fig-box) and zero unbalanced unescaped $ across all 8 JSON files", () => {
    const inlineStyleViolations = [];
    const unbalancedDollarViolations = [];

    for (const file of jsonFiles) {
      const tests = JSON.parse(
        fs.readFileSync(path.join(P14_DIR, file), "utf8"),
      );
      for (const { q } of collectQuestions(tests)) {
        const solutionFields = [
          q.solution,
          q.explanation,
          q.solution_bilingual?.en,
          q.solution_bilingual?.hi,
        ];
        for (const s of solutionFields) {
          if (
            typeof s === "string" &&
            /<[a-z0-9-]+\b[^>]*\bstyle\s*=/i.test(s)
          ) {
            inlineStyleViolations.push(`${file}:${q.id}`);
            break;
          }
        }

        const textFields = [
          ["question", q.question],
          ["question_text_hi", q.question_text_hi],
          ["text.en", q.text?.en],
          ["text.hi", q.text?.hi],
          ["solution", q.solution],
          ["explanation", q.explanation],
          ["solution_bilingual.en", q.solution_bilingual?.en],
          ["solution_bilingual.hi", q.solution_bilingual?.hi],
          ...(q.options || []).map((opt, idx) => [`options[${idx}]`, opt]),
          ...(q.options_hi || []).map((opt, idx) => [
            `options_hi[${idx}]`,
            opt,
          ]),
          ...(q.options_bilingual?.en || []).map((opt, idx) => [
            `options_bilingual.en[${idx}]`,
            opt,
          ]),
          ...(q.options_bilingual?.hi || []).map((opt, idx) => [
            `options_bilingual.hi[${idx}]`,
            opt,
          ]),
        ];

        for (const [field, val] of textFields) {
          if (typeof val !== "string") continue;
          const cnt = countUnescapedSingleDollars(val);
          if (cnt % 2 !== 0) {
            unbalancedDollarViolations.push(`${file}:${q.id}:${field}`);
          }
        }
      }
    }

    expect(inlineStyleViolations).toEqual([]);
    expect(unbalancedDollarViolations).toEqual([]);
  });

  it("defines .exp-steps ul and .exp-fig-box CSS rules in both frontend and admin-panel stylesheets", () => {
    const feCss = fs.readFileSync(
      path.join(REPO_ROOT, "apps/frontend/src/styles/components.css"),
      "utf8",
    );
    const apCss = fs.readFileSync(
      path.join(REPO_ROOT, "apps/admin-panel/src/styles/index.css"),
      "utf8",
    );
    const sharedCss = fs.readFileSync(
      path.join(REPO_ROOT, "packages/shared-config/src/shared.css"),
      "utf8",
    );
    for (const css of [feCss, apCss]) {
      // Verify the import is present in BOTH entry stylesheets, not just the
      // extracted source file in isolation.
      expect(css).toMatch(/@import\s+["']@trstprep\/shared-config\/src\/shared\.css["']/);
      expect(sharedCss).toMatch(/\.exp-steps\s+ul/);
      expect(sharedCss).toMatch(/\.exp-fig-box\b/);
    }
  });

  it("escapes literal $ in the 3 cipher questions and 2 sibling option-cipher questions in ALL bundles", () => {
    const fullAll = JSON.parse(
      fs.readFileSync(path.join(P14_DIR, "p14-ALL-full-tests.json"), "utf8"),
    );
    const secAll = JSON.parse(
      fs.readFileSync(
        path.join(P14_DIR, "p14-ALL-sectional-tests.json"),
        "utf8",
      ),
    );
    const byId = new Map(
      [...collectQuestions(fullAll), ...collectQuestions(secAll)].map(
        ({ q }) => [q.id, q],
      ),
    );

    const cipherIds = [
      "p14-10th-full-01-reasoning-q10",
      "p14-10th-reasoning-sec-01-q10",
      "p14-12th-full-08-reasoning-q24",
      "p14-12th-reasoning-sec-08-q24",
      "p14-grad-full-08-reasoning-q07",
      "p14-grad-reasoning-sec-08-q07",
    ];
    for (const id of cipherIds) {
      const q = byId.get(id);
      expect(q).toBeDefined();
      for (const field of [
        q.question,
        q.question_text_hi,
        q.text?.en,
        q.text?.hi,
      ]) {
        expect(field).toContain("\\$");
        expect(countUnescapedSingleDollars(field)).toBe(0);
      }
    }

    for (const id of [
      "p14-10th-full-03-reasoning-q20",
      "p14-10th-reasoning-sec-03-q20",
      "p14-grad-full-08-reasoning-q06",
      "p14-grad-reasoning-sec-08-q06",
    ]) {
      const q = byId.get(id);
      expect(q).toBeDefined();
      const joined = (q.options || []).join(" ");
      expect(joined).toContain("\\$");
      for (const opt of q.options || []) {
        expect(countUnescapedSingleDollars(opt)).toBe(0);
      }
    }
  });

  it("keeps phase-14-tests/README.md synced with actual sizes, series, taxonomy, and solutions", () => {
    const readme = fs.readFileSync(path.join(P14_DIR, "README.md"), "utf8");
    const fullSizeMb =
      fs.statSync(path.join(P14_DIR, "p14-ALL-full-tests.json")).size / 1e6;
    const secSizeMb =
      fs.statSync(path.join(P14_DIR, "p14-ALL-sectional-tests.json")).size /
      1e6;

    const fullRow = readme.match(
      /`p14-ALL-full-tests\.json`[^\n]*?([\d.]+)\s*MB/i,
    );
    const secRow = readme.match(
      /`p14-ALL-sectional-tests\.json`[^\n]*?([\d.]+)\s*MB/i,
    );
    expect(fullRow).not.toBeNull();
    expect(secRow).not.toBeNull();
    expect(Math.abs(Number(fullRow[1]) - fullSizeMb)).toBeLessThanOrEqual(0.25);
    expect(Math.abs(Number(secRow[1]) - secSizeMb)).toBeLessThanOrEqual(0.25);

    expect(readme).toContain("ssc-selection-post-2027");
    expect(readme).not.toContain("ssc-selection-post-phase-14-");
    expect(readme).not.toMatch(/category:\s*Mock Tests/i);
    expect(readme).not.toMatch(/isPyq:\s*false/i);
    expect(readme).not.toMatch(/No solutions\/explanations exist/i);
    expect(readme).toMatch(/PYPs/);
  });
});
