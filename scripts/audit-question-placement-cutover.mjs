import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { getTestQuestionPlacementSql } from "../apps/backend/src/modules/tests/questionPlacements.js";

const sourceRoot = fileURLToPath(
  new URL("../apps/backend/src/", import.meta.url),
);
const requireBackend = createRequire(
  new URL("../apps/backend/package.json", import.meta.url),
);
const {
  join: placementJoin,
  filter,
  number,
  order,
  sectionId,
} = getTestQuestionPlacementSql("candidate.test_id");

export const placementParityQuery = `
WITH candidate AS (
  SELECT test_id, question_id FROM public.test_questions
  UNION
  SELECT test_id, id FROM public.questions WHERE test_id IS NOT NULL
), effective AS (
  SELECT candidate.test_id, q.id AS question_id, tq.question_id IS NULL AS uses_direct,
    q.test_id = candidate.test_id AS same_direct_test,
    ${number} AS number, ${order} AS display_order, ${sectionId} AS section_id,
    COALESCE(tq.marks, q.marks, 0) AS marks,
    COALESCE(tq.negative_marks, q.negative_marks, 0) AS negative_marks,
    tq.section_id IS NULL AS needs_section_fallback,
    NULLIF(tq.order_index, 0) IS NULL AND q.test_id = candidate.test_id
      AND NULLIF(q.question_number, 0) IS NOT NULL
      AND q.question_number IS DISTINCT FROM NULLIF(tq.question_number, 0) AS uses_legacy_order,
    tq.marks IS NULL AND q.marks IS NOT NULL AS uses_question_marks,
    tq.negative_marks IS NULL AND q.negative_marks IS NOT NULL AS uses_question_negative_marks
  FROM candidate JOIN public.questions q ON q.id = candidate.question_id
  ${placementJoin}
  WHERE ${filter}
), direct_pairs AS (
  SELECT q.id, q.test_id, q.section_id AS direct_section_id, q.question_number AS direct_number,
    tq.question_id, tq.section_id AS junction_section_id, tq.question_number AS junction_number,
    q.marks AS direct_marks, tq.marks AS junction_marks,
    q.negative_marks AS direct_negative_marks, tq.negative_marks AS junction_negative_marks,
    COALESCE(tq.is_active, true) AND NOT COALESCE(tq.is_deleted, false) AS junction_active
  FROM public.questions q
  LEFT JOIN public.test_questions tq ON tq.test_id = q.test_id AND tq.question_id = q.id
  WHERE q.test_id IS NOT NULL
), live_totals AS (
  SELECT test_id, COUNT(*) AS questions, SUM(marks) AS marks FROM effective GROUP BY test_id
), per_question AS (
  SELECT question_id, COUNT(DISTINCT test_id) AS tests,
    COUNT(DISTINCT (section_id, number, display_order, marks, negative_marks)) AS configurations
  FROM effective GROUP BY question_id
)
SELECT json_build_object(
  'directLinks', (SELECT COUNT(*) FROM public.questions WHERE test_id IS NOT NULL),
  'matchedDirectPairs', (SELECT COUNT(*) FROM direct_pairs WHERE question_id IS NOT NULL),
  'unmatchedDirectPairs', (SELECT COUNT(*) FROM direct_pairs WHERE question_id IS NULL),
  'missingDirectTests', (SELECT COUNT(*) FROM public.questions q LEFT JOIN public.tests t ON t.id = q.test_id WHERE q.test_id IS NOT NULL AND t.id IS NULL),
  'retiredMatchingPairs', (SELECT COUNT(*) FROM direct_pairs WHERE question_id IS NOT NULL AND NOT junction_active),
  'junctionOnlySection', (SELECT COUNT(*) FROM direct_pairs WHERE junction_section_id IS NOT NULL AND direct_section_id IS NULL),
  'junctionSectionDiffers', (SELECT COUNT(*) FROM direct_pairs WHERE junction_section_id IS NOT NULL AND direct_section_id IS NOT NULL AND junction_section_id <> direct_section_id),
  'junctionNumberDiffers', (SELECT COUNT(*) FROM direct_pairs WHERE junction_number > 0 AND junction_number IS DISTINCT FROM direct_number),
  'junctionMarksDiffer', (SELECT COUNT(*) FROM direct_pairs WHERE junction_marks IS NOT NULL AND junction_marks IS DISTINCT FROM direct_marks),
  'junctionNegativeMarksDiffer', (SELECT COUNT(*) FROM direct_pairs WHERE junction_negative_marks IS NOT NULL AND junction_negative_marks IS DISTINCT FROM direct_negative_marks),
  'liveDirectFallback', (SELECT COUNT(*) FROM effective WHERE uses_direct),
  'liveLegacySectionFallback', (SELECT COUNT(*) FROM effective WHERE NOT uses_direct AND same_direct_test AND needs_section_fallback AND section_id IS NOT NULL),
  'liveLegacyOrderFallback', (SELECT COUNT(*) FROM effective WHERE NOT uses_direct AND uses_legacy_order),
  'liveQuestionMarksFallback', (SELECT COUNT(*) FROM effective WHERE uses_question_marks),
  'liveQuestionNegativeMarksFallback', (SELECT COUNT(*) FROM effective WHERE uses_question_negative_marks),
  'livePlacements', (SELECT COUNT(*) FROM effective),
  'activeSharedQuestions', (SELECT COUNT(*) FROM per_question WHERE tests > 1),
  'activeSharedQuestionsWithDifferentPlacements', (SELECT COUNT(*) FROM per_question WHERE tests > 1 AND configurations > 1),
  'duplicateJunctionPairs', (SELECT COUNT(*) FROM (SELECT 1 FROM public.test_questions GROUP BY test_id, question_id HAVING COUNT(*) > 1) d),
  'missingJunctionReferences', (SELECT COUNT(*) FROM public.test_questions tq LEFT JOIN public.questions q ON q.id = tq.question_id LEFT JOIN public.tests t ON t.id = tq.test_id WHERE q.id IS NULL OR t.id IS NULL),
  'invalidJunctionSections', (SELECT COUNT(*) FROM public.test_questions tq LEFT JOIN public.test_sections s ON s.id = tq.section_id WHERE tq.section_id IS NOT NULL AND (s.id IS NULL OR s.test_id IS DISTINCT FROM tq.test_id)),
  'invalidEffectiveSections', (SELECT COUNT(*) FROM effective e LEFT JOIN public.test_sections s ON s.id = e.section_id WHERE e.section_id IS NOT NULL AND (s.id IS NULL OR s.test_id IS DISTINCT FROM e.test_id)),
  'liveTestQuestionCountDrift', (SELECT COUNT(*) FROM public.tests t LEFT JOIN live_totals l ON l.test_id = t.id WHERE t.is_active AND NOT COALESCE(t.is_deleted, false) AND t.total_questions IS DISTINCT FROM COALESCE(l.questions, 0)),
  'liveTestMarksTotalDrift', (SELECT COUNT(*) FROM public.tests t LEFT JOIN live_totals l ON l.test_id = t.id WHERE t.is_active AND NOT COALESCE(t.is_deleted, false) AND t.total_marks IS DISTINCT FROM COALESCE(l.marks, 0))
) AS parity,
(SELECT md5(COALESCE(string_agg(payload, E'\n' ORDER BY test_id, question_id, payload), ''))
 FROM (SELECT test_id, question_id,
   json_build_array(test_id, question_id, section_id, number, display_order, marks, negative_marks)::text AS payload
   FROM effective) rows_to_digest) AS effective_placement_digest`;

const blockingMetrics = [
  "missingDirectTests",
  "duplicateJunctionPairs",
  "missingJunctionReferences",
  "invalidJunctionSections",
  "invalidEffectiveSections",
  "liveDirectFallback",
  "liveLegacySectionFallback",
  "liveLegacyOrderFallback",
  "liveTestQuestionCountDrift",
  "liveTestMarksTotalDrift",
];

// Look for stable tokens instead of storing stale source line numbers. A missing
// token removes the confirmed entry; the second pass still reports candidates.
const knownConsumers = {
  "api/routes/admin-bulk-ops.js": [
    [
      "reader",
      /FROM questions WHERE id IN[^\n]+test_id/,
      "bulk order membership",
    ],
    [
      "writer",
      /UPDATE questions SET test_id/,
      "practice/test move updates the direct relation",
    ],
  ],
  "api/routes/admin-import.js": [
    ["reader", /FROM questions WHERE test_id/, "import question matching"],
  ],
  "api/routes/admin-questions.js": [
    ["reader", /q\.test_id = \$\$\{paramIndex\}/, "legacy bank filter"],
    [
      "compatibility",
      /UNION SELECT test_id FROM questions/,
      "resynchronize direct and junction test totals",
    ],
    [
      "compatibility",
      /WHERE q\.test_id = \$1 AND q\.id = ordering\.question_id/,
      "mirror order to the legacy direct row",
    ],
    [
      "writer",
      /^\s*"test_id",\s*$/,
      "direct link accepted by create/update field allowlists",
    ],
  ],
  "api/routes/admin-sections.js": [
    ["reader", /AND q\.test_id = \$1/, "section-name source filter"],
  ],
  "api/routes/practice.js": [
    ["reader", /LEFT JOIN tests t ON q\.test_id/, "practice test-source label"],
  ],
  "modules/questions/questionBuilder.service.js": [
    ["reader", /ts\.id = q\.test_id/, "question bank test label and filter"],
    [
      "writer",
      /chapter_id, test_id, section_id/,
      "builder inserts both the direct link and a placement",
    ],
  ],
  "modules/tests/questionPlacements.js": [
    [
      "compatibility",
      /q\.test_id = \$\{testRef\}/,
      "historical fallback, order and section resolution",
    ],
  ],
  "services/import/fullTestImporter.js": [
    [
      "writer",
      /^ {12}test_id: testDbId/,
      "full-test importer constructs both schemas",
    ],
  ],
  "services/import/enhancedImporter.js": [
    ["writer", /section_id, test_id,/, "enhanced importer dual-writes"],
  ],
  "services/import/classxImporter.js": [
    [
      "writer",
      /section_id, test_id,/,
      "ClassX question and whole-test import dual-write",
    ],
  ],
};

export async function inventoryPlacementConsumers(root = sourceRoot) {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const confirmed = [];
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isFile() || !/\.[cm]?js$/.test(entry.name)) continue;
    const path = join(entry.parentPath ?? entry.path, entry.name);
    const file = relative(root, path).replaceAll("\\", "/");
    if (
      /(^|\/)(__tests__|migrations)\//.test(file) ||
      /\.(test|spec)\.[cm]?js$/.test(file)
    )
      continue;
    const lines = (await readFile(path, "utf8")).split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      const hits = (knownConsumers[file] ?? []).filter(([, pattern]) =>
        pattern.test(line),
      );
      if (hits.length) {
        confirmed.push(
          ...hits.map(([type, , effect]) => ({
            file,
            line: index + 1,
            type,
            effect,
          })),
        );
      } else if (
        /\b(?:q|question|questions)\.test_id\b/.test(line) ||
        /\b(?:FROM|UPDATE)\s+questions\b[^`\n]*\btest_id\b/i.test(line)
      ) {
        candidates.push({ file, line: index + 1 });
      }
    }
  }
  const byLocation = (a, b) => a.file.localeCompare(b.file) || a.line - b.line;
  return {
    confirmed: confirmed.sort(byLocation),
    candidates: candidates.sort(byLocation),
  };
}

export async function readPlacementParity(client) {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await client.query("SET LOCAL search_path = public, pg_catalog");
    await client.query("SET LOCAL statement_timeout = '30s'");
    // With this setting, PostgreSQL rejects a query instead of returning an
    // RLS-filtered snapshot that looks complete. It does not grant a bypass.
    await client.query("SET LOCAL row_security = off");
    const {
      rows: [{ parity, effective_placement_digest: effectivePlacementDigest }],
    } = await client.query(placementParityQuery);
    const { rows: dependencies } = await client.query(`
      SELECT DISTINCT identified.type, identified.identity
      FROM pg_catalog.pg_depend dep
      JOIN pg_catalog.pg_attribute col ON col.attrelid = dep.refobjid AND col.attnum = dep.refobjsubid
      CROSS JOIN LATERAL pg_catalog.pg_identify_object(dep.classid, dep.objid, dep.objsubid) identified
      WHERE dep.refclassid = 'pg_catalog.pg_class'::regclass
        AND col.attrelid = 'public.questions'::regclass AND col.attname = 'test_id'
      ORDER BY 1, 2`);
    return { parity, effectivePlacementDigest, dependencies };
  } finally {
    await client.query("ROLLBACK");
  }
}

export function comparePlacementParity(before, after) {
  if (
    !before ||
    !after ||
    Object.keys(after).some(
      (key) => !Number.isSafeInteger(before[key]) || before[key] < 0,
    )
  ) {
    throw new Error(
      "Baseline must contain the full parity counters from an earlier v1 run",
    );
  }
  return Object.fromEntries(
    Object.entries(after).map(([key, value]) => [key, value - before[key]]),
  );
}

async function main() {
  const { values } = parseArgs({
    options: {
      database: { type: "boolean" },
      baseline: { type: "string" },
      gate: { type: "boolean" },
    },
  });
  if ((values.baseline || values.gate) && !values.database)
    throw new Error("Pass --database with --baseline or --gate");
  const inventory = await inventoryPlacementConsumers();
  const result = {
    format: "trstprep-placement-cutover-audit",
    version: 1,
    inventory,
  };
  if (values.database) {
    requireBackend("dotenv").config({
      path: fileURLToPath(new URL("../apps/backend/.env", import.meta.url)),
      quiet: true,
    });
    // Always use the primary so replication lag cannot produce a false parity result.
    if (!process.env.DATABASE_URL)
      throw new Error("DATABASE_URL is required for --database");
    const { Client } = requireBackend("pg");
    const strictTls = process.env.PG_SSL_REJECT_UNAUTHORIZED;
    const client = new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 10000,
      query_timeout: 35000,
      ssl: {
        rejectUnauthorized:
          strictTls === "true" ||
          (strictTls !== "false" && process.env.NODE_ENV === "production"),
      },
    });
    try {
      await client.connect();
      Object.assign(result, await readPlacementParity(client));
    } finally {
      await client.end();
    }
    result.cutoverDataBlockers = Object.fromEntries(
      blockingMetrics
        .filter((key) => result.parity[key])
        .map((key) => [key, result.parity[key]]),
    );
    if (values.baseline) {
      const baseline = JSON.parse(
        (await readFile(values.baseline, "utf8")).replace(/^\uFEFF/, ""),
      );
      if (
        baseline.format !== result.format ||
        baseline.version !== result.version
      )
        throw new Error("Unsupported placement audit baseline");
      result.delta = comparePlacementParity(baseline.parity, result.parity);
      if (!/^[a-f0-9]{32}$/.test(baseline.effectivePlacementDigest))
        throw new Error("Baseline must include a placement digest");
      result.effectivePlacementsChanged =
        baseline.effectivePlacementDigest !== result.effectivePlacementDigest;
    }
    if (
      values.gate &&
      (Object.keys(result.cutoverDataBlockers).length ||
        inventory.confirmed.length ||
        inventory.candidates.length ||
        result.dependencies.length)
    )
      process.exitCode = 1;
  }
  console.log(JSON.stringify(result, null, 2));
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch((error) => {
    console.error(
      error.code ? `Placement audit failed (${error.code})` : error.message,
    );
    process.exitCode = 1;
  });
}
