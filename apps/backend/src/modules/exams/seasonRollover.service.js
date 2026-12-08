import {
  buildRolloverMaterializationPlan,
  normalizeSeasonSeries,
  previewSeasonRollover,
} from "./seasonRolloverPlan.js";
import { createStageVersion } from "../stages/stageConfig.service.js";

const COLUMNS = `id, exam_id, season_slug, year, title, notification_date,
  application_start_date, application_end_date, exam_date, result_date, vacancy_total,
  status, description, metadata, is_active`;

const seasonError = (status, message) =>
  Object.assign(new Error(message), { status });
const seasonId = (raw) => {
  if (!/^\d+$/.test(String(raw)))
    throw seasonError(400, "Invalid exam season ID");
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1 || id > 2147483647) {
    throw seasonError(400, "Invalid exam season ID");
  }
  return id;
};

export const isRolloverDraft = (row) =>
  row.metadata?.rollover?.state === "draft" &&
  (row.is_active ?? row.isActive) === false;

export const toAdminSeason = (row) => ({
  ...row,
  examId: row.examId ?? row.exam_id,
  seasonSlug: row.seasonSlug ?? row.season_slug,
  notificationDate: row.notificationDate ?? row.notification_date,
  applicationStartDate: row.applicationStartDate ?? row.application_start_date,
  applicationEndDate: row.applicationEndDate ?? row.application_end_date,
  examDate: row.examDate ?? row.exam_date,
  resultDate: row.resultDate ?? row.result_date,
  vacancyTotal: row.vacancyTotal ?? row.vacancy_total,
  isActive: row.isActive ?? row.is_active,
  status: isRolloverDraft(row) ? "draft" : row.status,
});

async function findSeason(db, rawId, { lock = false } = {}) {
  const { rows } = await db.query(
    `SELECT ${COLUMNS} FROM exam_seasons
     WHERE id = $1 AND NOT COALESCE(is_deleted, false) ${lock ? "FOR UPDATE" : ""}`,
    [seasonId(rawId)],
  );
  if (!rows[0]) throw seasonError(404, "Exam season not found");
  return rows[0];
}

async function findSeriesConflicts(db, series) {
  if (!series.length) return [];
  const { rows } = await db.query(
    `SELECT DISTINCT slug FROM test_series WHERE slug = ANY($1::text[]) ORDER BY slug`,
    [series.map(({ slug }) => slug)],
  );
  return rows.map(({ slug }) => ({
    code: "series-slug-exists",
    message: `Test series slug ${slug} already exists`,
  }));
}

async function previewForSource(db, source, year) {
  if (!/^\d{4}$/.test(String(year)) || Number(year) <= source.year) {
    throw seasonError(
      400,
      "Target year must be a four-digit year later than the source season",
    );
  }
  if (isRolloverDraft(source))
    throw seasonError(409, "Publish the source draft before rolling it over");
  const targetYear = Number(year);
  const warnings = [];
  const conflicts = [];
  let draft;
  try {
    const plan = previewSeasonRollover({
      version: 1,
      source: {
        examId: source.exam_id,
        year: source.year,
        title: source.title,
        seasonSlug: source.season_slug,
        series: source.metadata?.configuration?.series,
      },
      target: { year: targetYear },
    });
    draft = { ...plan.season, configuration: { series: plan.series } };
  } catch (error) {
    conflicts.push({
      code: "invalid-source-configuration",
      message: error.message,
    });
    return {
      sourceSeasonId: source.id,
      targetYear,
      draft: null,
      warnings,
      conflicts,
      canSave: false,
    };
  }

  if (!draft.configuration.series.length) {
    warnings.push({
      code: "no-season-series",
      message: "The source season has no saved series configuration to copy",
    });
  }
  const { rows } = await db.query(
    `SELECT ${COLUMNS}, is_deleted FROM exam_seasons
     WHERE season_slug = $3
        OR (exam_id = $1 AND year = $2 AND NOT COALESCE(is_deleted, false))
     ORDER BY id`,
    [source.exam_id, targetYear, draft.seasonSlug],
  );
  const existing = rows.find(
    (row) =>
      !row.is_deleted &&
      row.exam_id === source.exam_id &&
      row.metadata?.rollover?.sourceSeasonId === source.id &&
      row.metadata?.rollover?.targetYear === targetYear,
  );
  for (const row of rows) {
    if (row.id === existing?.id) continue;
    conflicts.push({
      code:
        row.season_slug === draft.seasonSlug
          ? "season-slug-exists"
          : "season-year-exists",
      message: `An existing season reserves ${row.season_slug ?? row.year}`,
    });
  }
  conflicts.push(
    ...(await findSeriesConflicts(db, draft.configuration.series)),
  );
  return {
    sourceSeasonId: source.id,
    targetYear,
    draft,
    warnings,
    conflicts,
    existingDraftId: isRolloverDraft(existing ?? {}) ? existing.id : null,
    existingSeason: existing ? toAdminSeason(existing) : null,
    canSave: !existing && !conflicts.length,
  };
}

export async function previewSavedSeasonRollover(db, id, year) {
  return previewForSource(db, await findSeason(db, id), year);
}

export async function saveSeasonRollover(client, id, targetYear) {
  const source = await findSeason(client, id);
  // Serialize rollovers from different source years for the same permanent exam.
  const { rows } = await client.query(
    "SELECT id FROM exams WHERE id = $1 FOR UPDATE",
    [source.exam_id],
  );
  if (!rows.length)
    throw seasonError(409, "The source season needs a valid exam");
  const lockedSource = await findSeason(client, id, { lock: true });
  if (lockedSource.exam_id !== source.exam_id) {
    throw seasonError(
      409,
      "The source exam changed. Refresh the rollover preview",
    );
  }
  const preview = await previewForSource(client, lockedSource, targetYear);
  if (preview.existingSeason)
    return { season: preview.existingSeason, created: false };
  if (!preview.canSave) return { preview };

  const { draft } = preview;
  const metadata = {
    configuration: draft.configuration,
    rollover: {
      sourceSeasonId: source.id,
      targetYear: preview.targetYear,
      state: "draft",
    },
  };
  const inserted = await client.query(
    `INSERT INTO exam_seasons (exam_id, exam_internal_id, season_slug, year, title, status, is_active, metadata)
     VALUES ($1, $1, $2, $3, $4, 'upcoming', false, $5::jsonb)
     ON CONFLICT DO NOTHING RETURNING ${COLUMNS}`,
    [
      draft.examId,
      draft.seasonSlug,
      draft.year,
      draft.title,
      JSON.stringify(metadata),
    ],
  );
  if (!inserted.rows[0]) {
    const latest = await previewForSource(client, lockedSource, targetYear);
    if (latest.existingSeason)
      return { season: latest.existingSeason, created: false };
    return { preview: latest };
  }
  return { season: toAdminSeason(inserted.rows[0]), created: true };
}

export async function materializeSeasonRollover(
  client,
  id,
  { lockedSeason = null } = {},
) {
  const season = lockedSeason ?? (await findSeason(client, id, { lock: true }));
  const sourceSeasonId = season.metadata?.rollover?.sourceSeasonId ?? null;
  const targetYear = Number(season.year);

  const { rows: examRows } = await client.query(
    `SELECT id, category_id, title, slug, exam_id, public_id FROM exams WHERE id = $1 LIMIT 1`,
    [season.exam_id],
  );
  const exam = examRows[0] ?? null;

  let examCategoryId = null;
  if (exam?.category_id != null && String(exam.category_id).trim() !== "") {
    const { rows: ecRows } = await client.query(
      `SELECT id FROM exam_categories
       WHERE (category_id = $1 OR slug = $1 OR id::text = $1)
         AND NOT COALESCE(is_deleted, false)
       LIMIT 1`,
      [String(exam.category_id).trim()],
    );
    examCategoryId = ecRows[0]?.id ?? null;
  }

  const [
    { rows: existingStages },
    { rows: existingCategories },
    { rows: hasSeriesStagesRows },
    { rows: hasSectionExamCatRows },
  ] = await Promise.all([
    client.query(
      `SELECT id, name, slug FROM stages s
       WHERE NOT COALESCE(is_deleted, false) AND is_active IS NOT FALSE
         AND (s.exam_id = $1 OR COALESCE(to_jsonb(s)->'exam_ids' ?| $2::text[], false))`,
      [
        season.exam_id,
        [season.exam_id, exam?.slug, exam?.exam_id, exam?.public_id]
          .filter((value) => value != null)
          .map(String),
      ],
    ),
    client.query(
      `SELECT id, slug, name, series_stage_scopes FROM test_categories WHERE NOT COALESCE(is_deleted, false)`,
    ),
    client.query(`SELECT to_regclass('public.series_stages') AS tbl`),
    client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'test_sections' AND column_name = 'exam_category_id' LIMIT 1`,
    ),
  ]);
  const hasSeriesStagesTable = Boolean(hasSeriesStagesRows[0]?.tbl);
  const hasSectionExamCategoryCol = hasSectionExamCatRows.length > 0;

  let sourceSeriesRows = [];
  let sourceYear = null;
  if (
    (!season.metadata?.configuration?.series ||
      season.metadata.configuration.series.length === 0) &&
    sourceSeasonId
  ) {
    const [{ rows: srcSeasonRows }, { rows: srcSeries }] = await Promise.all([
      client.query(`SELECT id, year FROM exam_seasons WHERE id = $1 LIMIT 1`, [
        sourceSeasonId,
      ]),
      client.query(
        `SELECT id, slug, title, description, category, stages, stage_id, exam_category_id, is_pro
         FROM test_series
         WHERE season_id = $1 AND NOT COALESCE(is_deleted, false)`,
        [sourceSeasonId],
      ),
    ]);
    sourceYear = srcSeasonRows[0]?.year ?? null;
    sourceSeriesRows = srcSeries;
  }

  const plan = buildRolloverMaterializationPlan({
    targetSeason: season,
    exam,
    examCategoryId,
    existingStages,
    existingCategories,
    sourceSeriesRows,
    sourceYear,
  });

  const materializedSeries = [];
  const materializedTests = [];
  let scopeCount = 0;

  for (const seriesPlan of plan.seriesPlans) {
    const { rows: existingSeries } = await client.query(
      `SELECT id, season_id, slug, title FROM test_series WHERE slug = $1 LIMIT 1`,
      [seriesPlan.slug],
    );

    let seriesRow;
    if (existingSeries[0]) {
      if (Number(existingSeries[0].season_id) !== Number(season.id)) {
        throw seasonError(
          409,
          `Test series slug ${seriesPlan.slug} already exists`,
        );
      }
      seriesRow = existingSeries[0];
    } else {
      const { rows: insertedSeries } = await client.query(
        `INSERT INTO test_series (
           slug, title, description, category, exam_id, exam_category_id,
           season_id, stage_id, stages, is_active, is_pro, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::int[], true, $10, NOW(), NOW())
         RETURNING id, slug, title, season_id`,
        [
          seriesPlan.slug,
          seriesPlan.title,
          seriesPlan.description,
          seriesPlan.category,
          seriesPlan.examId,
          seriesPlan.examCategoryId,
          seriesPlan.seasonId,
          seriesPlan.stageId,
          seriesPlan.stageIds,
          seriesPlan.isPro,
        ],
      );
      seriesRow = insertedSeries[0];
    }
    materializedSeries.push(seriesRow);

    if (hasSeriesStagesTable && seriesPlan.stageIds.length > 0) {
      for (const stgId of seriesPlan.stageIds) {
        await client.query(
          `INSERT INTO series_stages (series_id, stage_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [seriesRow.id, stgId],
        );
      }
    }

    for (const scope of seriesPlan.categoryScopes) {
      await client.query(
        `INSERT INTO test_category_series (test_category_id, test_series_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [scope.categoryId, seriesRow.id],
      );
      if (Array.isArray(scope.existingScopes)) {
        const alreadyPresent = scope.existingScopes.some(
          (pair) =>
            Number(pair.seriesId ?? pair.series_id) === Number(seriesRow.id) &&
            Number(pair.stageId ?? pair.stage_id) === Number(scope.stageId),
        );
        if (!alreadyPresent) {
          const nextPair = { seriesId: seriesRow.id, stageId: scope.stageId };
          scope.existingScopes.push(nextPair);
          await client.query(
            `UPDATE test_categories
             SET series_stage_scopes = COALESCE(series_stage_scopes, '[]'::jsonb) || $2::jsonb,
                 updated_at = NOW()
             WHERE id = $1`,
            [scope.categoryId, JSON.stringify([nextPair])],
          );
        }
      }
      scopeCount += 1;
    }

    // Old rollovers only appended legacy category JSON, leaving the actual
    // per-series stage tree empty. Insert every planned exact pair, carrying
    // a catalog parent only when that parent is also assigned in this stage.
    if (seriesPlan.categoryScopes.length) {
      await client.query(
        `WITH configured AS (
           SELECT DISTINCT category_id, stage_id
           FROM jsonb_to_recordset($2::jsonb) AS row(category_id int, stage_id int)
         )
         INSERT INTO series_stage_categories
           (series_id, stage_id, category_id, parent_category_id)
         SELECT $1, configured.stage_id, c.id,
                CASE WHEN c.parent_id <> c.id AND (
                  EXISTS (SELECT 1 FROM configured parent
                          WHERE parent.category_id = c.parent_id AND parent.stage_id = configured.stage_id)
                  OR EXISTS (SELECT 1 FROM series_stage_categories parent
                             WHERE parent.series_id = $1 AND parent.category_id = c.parent_id AND parent.stage_id = configured.stage_id)
                ) THEN c.parent_id END
         FROM configured JOIN test_categories c ON c.id = configured.category_id
         ON CONFLICT (series_id, stage_id, category_id) DO NOTHING`,
        [
          seriesRow.id,
          JSON.stringify(
            seriesPlan.categoryScopes.map(({ categoryId, stageId }) => ({
              category_id: categoryId,
              stage_id: stageId,
            })),
          ),
        ],
      );
    }

    for (const testShell of seriesPlan.draftTests) {
      const { rows: existingTest } = await client.query(
        `SELECT id, series_id, slug, title, status FROM tests WHERE slug = $1 LIMIT 1`,
        [testShell.slug],
      );
      let testRow = existingTest[0] ?? null;
      let createdTest = false;
      if (!testRow) {
        const { rows: insertedTest } = await client.query(
          `INSERT INTO tests (
             series_id, slug, title, category, sub_category, type,
             duration, total_questions, total_marks, passing_marks,
             stage_id, stage_ids, exam_category_id, exam_id,
             status, is_active, year, version, created_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, $10, $11::int[], $12, $13, 'draft', true, $14, 1, NOW(), NOW())
           RETURNING id, series_id, slug, title, status`,
          [
            seriesRow.id,
            testShell.slug,
            testShell.title,
            testShell.category,
            testShell.subCategory,
            testShell.type,
            testShell.duration,
            testShell.totalQuestions,
            testShell.totalMarks,
            testShell.stageId,
            testShell.stageIds,
            seriesPlan.examCategoryId,
            seriesPlan.examId,
            targetYear,
          ],
        );
        testRow = insertedTest[0];
        createdTest = Boolean(testRow);
      }
      if (testRow) {
        materializedTests.push(testRow);
      }
      if (createdTest && Array.isArray(testShell.sections)) {
        for (let idx = 0; idx < testShell.sections.length; idx += 1) {
          const sec = testShell.sections[idx];
          const secDurationSec = sec.durationSeconds ?? 900;
          const secQuestions = sec.questionCount ?? 0;
          const secMarks = secQuestions * (sec.marksPerQuestion ?? 2);
          const secCols = [
            "name",
            "test_id",
            "test_series_id",
            "stage_id",
            ...(hasSectionExamCategoryCol ? ["exam_category_id"] : []),
            "duration",
            "time_limit",
            "expected_questions",
            "total_marks",
            "marks_per_question",
            "negative_marks",
            "display_order",
            "is_active",
          ];
          const secVals = [
            sec.title,
            testRow.id,
            seriesRow.id,
            testShell.stageId,
            ...(hasSectionExamCategoryCol ? [seriesPlan.examCategoryId] : []),
            Math.max(1, Math.round(secDurationSec / 60)),
            secDurationSec,
            secQuestions,
            secMarks,
            sec.marksPerQuestion ?? 2,
            sec.negativeMarks ?? 0.5,
            sec.displayOrder ?? idx + 1,
          ];
          const secPlaceholders = secVals.map((_, i) => `$${i + 1}`).join(", ");
          await client.query(
            `INSERT INTO test_sections (${secCols.join(", ")})
             VALUES (${secPlaceholders}, true)`,
            secVals,
          );
        }
      }
    }
  }

  const materializationSummary = {
    materializedAt: new Date().toISOString(),
    seriesIds: materializedSeries.map((s) => s.id),
    testIds: materializedTests.map((t) => t.id),
    scopeCount,
  };

  // Snapshot each involved stage's configuration under the target year so the
  // new season starts from a versioned, revisable baseline. Failures are
  // recorded as warnings and never block the rollover itself.
  const stageConfigVersions = [];
  const involvedStageIds = [
    ...new Set(plan.seriesPlans.flatMap((p) => p.stageIds || [])),
  ];
  for (const stageId of involvedStageIds) {
    try {
      const version = await createStageVersion(client, stageId, {
        examYear: targetYear,
        status: "draft",
        note: `Season rollover materialization for ${season.season_slug || season.id}`,
      });
      if (version) {
        stageConfigVersions.push({
          stageId,
          versionId: version.id,
          versionNumber: version.version_number,
        });
      }
    } catch (error) {
      materializationSummary.stageConfigVersionWarnings = [
        ...(materializationSummary.stageConfigVersionWarnings || []),
        `Stage ${stageId}: ${error.message}`,
      ];
    }
  }
  if (stageConfigVersions.length) {
    materializationSummary.stageConfigVersions = stageConfigVersions;
  }

  const { rows: updatedRows } = await client.query(
    `UPDATE exam_seasons
     SET updated_at = NOW(),
         metadata = jsonb_set(
           CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END,
           '{rollover,materialized}',
           $2::jsonb,
           true
         )
     WHERE id = $1
     RETURNING ${COLUMNS}`,
    [season.id, JSON.stringify(materializationSummary)],
  );

  return {
    season: toAdminSeason(updatedRows[0] ?? season),
    materialized: {
      series: materializedSeries,
      tests: materializedTests,
      seriesCount: materializedSeries.length,
      testCount: materializedTests.length,
      scopeCount,
    },
  };
}

export async function publishSeasonRollover(
  client,
  id,
  { materialize = false } = {},
) {
  const season = await findSeason(client, id, { lock: true });
  if (season.metadata?.rollover?.state === "published" && season.is_active) {
    if (materialize && !season.metadata?.rollover?.materialized) {
      return materializeSeasonRollover(client, season.id, {
        lockedSeason: season,
      });
    }
    return { season: toAdminSeason(season) };
  }
  if (!isRolloverDraft(season))
    throw seasonError(409, "Only saved rollover drafts can be published here");
  const series = season.metadata.configuration?.series;
  if (!Array.isArray(series)) {
    throw seasonError(
      409,
      "The saved season is missing its series configuration",
    );
  }
  const conflicts = await findSeriesConflicts(client, series);
  if (conflicts.length) return { conflicts };

  const { rows } = await client.query(
    `UPDATE exam_seasons SET is_active = true, status = 'upcoming', updated_at = NOW(),
       metadata = jsonb_set(metadata, '{rollover,state}', '"published"')
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [season.id],
  );
  if (materialize) {
    return materializeSeasonRollover(client, season.id, {
      lockedSeason: rows[0],
    });
  }
  return { season: toAdminSeason(rows[0]) };
}

export async function executeSeasonRollover(
  client,
  sourceId,
  targetYear,
  { publish = true, materialize = true } = {},
) {
  const saved = await saveSeasonRollover(client, sourceId, targetYear);
  if (!saved.season) return saved;
  if (publish) {
    const published = await publishSeasonRollover(client, saved.season.id, {
      materialize,
    });
    return { ...published, created: saved.created };
  }
  if (materialize) {
    const materialized = await materializeSeasonRollover(
      client,
      saved.season.id,
    );
    return { ...materialized, created: saved.created };
  }
  return saved;
}

export async function saveSeasonConfiguration(client, id, series) {
  if (!Array.isArray(series))
    throw seasonError(400, "Expected an array of series templates");
  let configuration;
  try {
    configuration = { series: normalizeSeasonSeries(series) };
  } catch (error) {
    throw seasonError(400, error.message);
  }
  const season = await findSeason(client, id, { lock: true });
  const { rows } = await client.query(
    `UPDATE exam_seasons SET updated_at = NOW(),
       metadata = CASE WHEN jsonb_typeof(metadata) = 'object' THEN metadata ELSE '{}'::jsonb END
         || jsonb_build_object('configuration', $2::jsonb)
     WHERE id = $1 RETURNING ${COLUMNS}`,
    [season.id, JSON.stringify(configuration)],
  );
  return toAdminSeason(rows[0]);
}
