// Learner catalog policy. Counts use test rows (including storage-backed
// assessments), never question rows or manually maintained series counters.
// SQL aliases are internal constants, not inputs from a request.
const col = (alias, field) => alias ? `${alias}.${field}` : field;
const lower = (alias, field) =>
  `LOWER(BTRIM(COALESCE(${col(alias, field)}, '')))`;

export const publicSeriesVisibility = (alias = "") => `
  ${col(alias, "is_active")} = true
  AND COALESCE(${col(alias, "is_deleted")}, false) = false
  AND COALESCE(${col(alias, "_orphaned")}, false) = false`;

export const publicCatalogVisibility = (
  alias = "",
  { allowLiveStatus = false, allowScheduledStatus = false, extraLiveSignal = "false", checkParent = true } = {},
) => `
  ${publicSeriesVisibility(alias)}
  AND (${col(alias, "status")} IS NULL
       OR ${lower(alias, "status")} IN ('published', 'active')
       ${allowLiveStatus ? `OR ((${liveSignal(alias)} OR ${quizSignal(alias)} OR (${extraLiveSignal})) AND ${lower(alias, "status")} IN ('live'${allowScheduledStatus ? ", 'scheduled'" : ""}))` : ""})
  ${checkParent ? `AND (${col(alias || "tests", "series_id")} IS NULL
      OR EXISTS (SELECT 1 FROM test_series catalog_parent
        WHERE catalog_parent.id = ${col(alias || "tests", "series_id")}
          AND ${publicSeriesVisibility("catalog_parent")}))` : ""}`;

const matchingTag = (alias, tags) =>
  `EXISTS (SELECT 1 FROM unnest(COALESCE(${col(alias, "tags")}, ARRAY[]::text[])) AS catalog_tag(value)
    WHERE LOWER(BTRIM(catalog_tag.value)) IN (${tags.map((tag) => `'${tag}'`).join(", ")}))`;
const classification = (alias) =>
  `LOWER(CONCAT_WS(' ', ${["type", "test_type", "category", "sub_category"].map((field) => col(alias, field)).join(", ")}))`;

const quizSignal = (alias) => `(
  ${classification(alias)} ~ '(^|[^a-z])quiz(z?es)?([^a-z]|$)'
  OR ${matchingTag(alias, ["quiz", "quizzes", "live-quiz", "live-quizzes", "daily-quiz", "speed-quiz"])})`;

const liveSignal = (alias) => `(
  COALESCE(${col(alias, "is_live")}, false)
  OR COALESCE(${col(alias, "test_category_id")} = 20, false)
  OR ${classification(alias)} ~ '(^|[^a-z])live([^a-z]|$)'
  OR ${lower(alias, "title")} ~ '(^|[^a-z])live[ -]+(tests?|quiz(z?es)?)([^a-z]|$)'
  OR ${matchingTag(alias, ["live", "live-test", "live-tests", "live-quiz", "live-quizzes"])})`;

const pypSignal = (alias) => `(
  COALESCE(${col(alias, "is_pyq")}, false)
  OR ${classification(alias)} ~ '(^|[^a-z])(pyps?|pyqs?|previous[ -]year)([^a-z]|$)'
  OR ${matchingTag(alias, ["pyp", "pyq", "previous-year"])})`;

// Quiz takes precedence over live to keep breakdowns disjoint; neither is
// included in the permanent count, irrespective of legacy access type.
export const catalogKind = (alias = "") => `CASE
  WHEN ${quizSignal(alias)} THEN 'quiz'
  WHEN ${liveSignal(alias)} THEN 'live'
  WHEN ${pypSignal(alias)} THEN 'pyp'
  WHEN ${classification(alias)} ~ '(^|[^a-z])mock([^a-z]|$)' THEN 'mock'
  ELSE 'other' END`;

// Mirror the SQL precedence for fetched test cards without adding queries.
export function classifyCatalogTest(test = {}) {
  const norm = (value) => String(value ?? "").trim().toLowerCase();
  const tags = Array.isArray(test.tags) ? test.tags.map(norm) : [];
  const label = [
    test.type, test.test_type ?? test.testType, test.category,
    test.sub_category ?? test.subCategory ?? test.subcategory,
  ].map(norm).join(" ");
  const has = (values) => values.some((value) => tags.includes(value));
  if (/(^|[^a-z])quiz(z?es)?([^a-z]|$)/.test(label) ||
      has(["quiz", "quizzes", "live-quiz", "live-quizzes", "daily-quiz", "speed-quiz"])) return "quiz";
  if (test.isLive === true || test.is_live === true ||
      Number(test.testCategoryId ?? test.test_category_id ?? test.categoryId ?? test.category_id) === 20 ||
      /(^|[^a-z])live([^a-z]|$)/.test(label) ||
      /(^|[^a-z])live[ -]+(tests?|quiz(z?es)?)([^a-z]|$)/.test(norm(test.title)) ||
      has(["live", "live-test", "live-tests", "live-quiz", "live-quizzes"])) return "live";
  if (test.isPyq === true || test.is_pyq === true ||
      /(^|[^a-z])(pyps?|pyqs?|previous[ -]year)([^a-z]|$)/.test(label) ||
      has(["pyp", "pyq", "previous-year"])) return "pyp";
  return /(^|[^a-z])mock([^a-z]|$)/.test(label) ? "mock" : "other";
}

export const catalogFree = (alias = "") => `(
  LOWER(COALESCE(NULLIF(BTRIM(${col(alias, "type")}), ''), BTRIM(${col(alias, "test_type")}), '')) = 'free'
  OR (COALESCE(${col(alias, "is_pro")}, false) = false
      AND LOWER(COALESCE(NULLIF(BTRIM(${col(alias, "type")}), ''), BTRIM(${col(alias, "test_type")}), '')) <> 'pro'))`;

export const CATALOG_COUNT_SQL = `
  COUNT(*)::int AS all_published_items,
  COUNT(*) FILTER (WHERE catalog_kind NOT IN ('live', 'quiz'))::int AS permanent_tests,
  COUNT(*) FILTER (WHERE catalog_kind = 'live')::int AS live_tests,
  COUNT(*) FILTER (WHERE catalog_kind = 'quiz')::int AS quizzes,
  COUNT(*) FILTER (WHERE catalog_kind = 'pyp')::int AS previous_year_papers,
  COUNT(*) FILTER (WHERE catalog_kind = 'mock')::int AS mock_tests,
  COUNT(*) FILTER (WHERE catalog_kind NOT IN ('live', 'quiz') AND catalog_free)::int AS free_tests,
  COUNT(*) FILTER (WHERE catalog_kind = 'mock' AND catalog_free)::int AS free_mock_tests`;

export const toCatalogCounts = (row = {}) => ({
  allPublishedItems: Number(row.all_published_items) || 0,
  permanentTests: Number(row.permanent_tests) || 0,
  liveTests: Number(row.live_tests) || 0,
  quizzes: Number(row.quizzes) || 0,
  previousYearPapers: Number(row.previous_year_papers) || 0,
  mockTests: Number(row.mock_tests) || 0,
  freeTests: Number(row.free_tests) || 0,
  freeMockTests: Number(row.free_mock_tests) || 0,
});

// Reusable across legacy, search and authenticated enrollment endpoints.
// One grouped round trip, no extra queries for an empty page.
export async function enrichPublicSeriesCounts(series, query, userId = null) {
  const ids = [...new Set(series.map((row) => Number(row.dbId ?? row.id ?? row._id)))]
    .filter((value) => Number.isSafeInteger(value) && value > 0);
  const includeProgress = userId != null;
  const { rows } = ids.length ? await query(`
    SELECT series_id, ${CATALOG_COUNT_SQL}
      ${includeProgress ? ", COUNT(*) FILTER (WHERE catalog_kind NOT IN ('live', 'quiz') AND completed)::int AS permanent_completed_tests" : ""}
    FROM (
      SELECT t.series_id, ${catalogKind("t")} AS catalog_kind,
             ${catalogFree("t")} AS catalog_free
             ${includeProgress ? `, EXISTS (SELECT 1 FROM attempts a
               WHERE a.user_id = $2 AND a.test_id = t.id
                 AND a.is_active = true AND NOT COALESCE(a.is_deleted, false)
                 AND (a.is_completed = true OR LOWER(a.status) IN ('completed','submitted','finish','finished'))
                 AND COALESCE(LOWER(a.status), '') NOT IN ('abandoned','expired','revoked','in_progress')) AS completed` : ""}
      FROM tests t
      WHERE ${publicCatalogVisibility("t")} AND t.series_id = ANY($1::int[])
    ) counted GROUP BY series_id`, includeProgress ? [ids, userId] : [ids]) : { rows: [] };
  const lookup = new Map(rows.map((row) => [
    Number(row.series_id), {
      ...toCatalogCounts(row),
      ...(includeProgress ? { permanentCompletedTests: Number(row.permanent_completed_tests) || 0 } : {}),
    },
  ]));
  return series.map((row) => {
    const counts = lookup.get(Number(row.dbId ?? row.id ?? row._id)) ?? {
      ...toCatalogCounts(),
      ...(includeProgress ? { permanentCompletedTests: 0 } : {}),
    };
    return {
      ...row,
      ...counts,
      totalTests: counts.permanentTests,
      total_tests: counts.permanentTests,
      free_tests: counts.freeTests,
    };
  });
}

export const isPublicSeries = (series) =>
  series && series.isActive !== false && series.is_active !== false &&
  series.isDeleted !== true && series.is_deleted !== true && series._orphaned !== true;
