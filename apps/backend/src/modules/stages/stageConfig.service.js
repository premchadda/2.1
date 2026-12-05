import {
  isCategoryAvailableForStage,
  summarizeStageConfig,
  toIdList,
} from "./stageConfig.utils.js";

const parseJson = (value, fallback) => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const loadExams = async (pool, examIds) =>
  examIds.length
    ? (
        await pool.query(
          `SELECT id, title, slug, year, is_active, syllabus, exam_pattern
           FROM exams WHERE id = ANY($1::int[])
           ORDER BY display_order NULLS LAST, id`,
          [examIds],
        )
      ).rows
    : [];

const loadSeries = async (pool, stageId) =>
  (
    await pool.query(
      `SELECT id, title, slug, exam_id, stages, is_active
       FROM test_series
       WHERE (stages @> ARRAY[$1]::int[] OR stage_id = $1)
         AND COALESCE(is_deleted, false) = false
       ORDER BY title NULLS LAST, id`,
      [stageId],
    )
  ).rows;

const loadCategories = async (pool, seriesIds) => {
  if (!seriesIds.length) return [];
  const { rows } = await pool.query(
    `SELECT tc.id, tc.name, tc.parent_id, tc.slug, tc.is_active,
            tc.series_stage_scopes,
            array_agg(DISTINCT tcs.test_series_id)
              FILTER (WHERE tcs.test_series_id IS NOT NULL) AS series_ids
     FROM test_categories tc
     JOIN test_category_series tcs ON tcs.test_category_id = tc.id
     WHERE tcs.test_series_id = ANY($1::int[])
     GROUP BY tc.id
     ORDER BY tc.parent_id NULLS FIRST, tc.id`,
    [seriesIds],
  );
  return rows;
};

const loadSections = async (pool, stageId, seriesIds) =>
  (
    await pool.query(
      `SELECT id, name, parent_id, component_level, path, display_order,
              duration, time_limit, is_active, test_id, test_series_id, stage_id
       FROM test_sections
       WHERE stage_id = $1 OR test_series_id = ANY($2::int[])
       ORDER BY test_series_id NULLS FIRST, display_order NULLS LAST, id`,
      [stageId, seriesIds.length ? seriesIds : [-1]],
    )
  ).rows;

const loadTestCounts = async (pool, seriesIds) => {
  if (!seriesIds.length) return { total: 0, active: 0, bySeries: {} };
  const { rows } = await pool.query(
    `SELECT series_id,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE is_active)::int AS active
     FROM tests
     WHERE series_id = ANY($1::int[]) AND COALESCE(is_deleted, false) = false
     GROUP BY series_id`,
    [seriesIds],
  );
  const bySeries = {};
  let total = 0;
  let active = 0;
  for (const row of rows) {
    bySeries[String(row.series_id)] = { total: row.total, active: row.active };
    total += row.total;
    active += row.active;
  }
  return { total, active, bySeries };
};

export const getStageOverview = async (pool, stageId) => {
  const { rows } = await pool.query(
    `SELECT * FROM stages
     WHERE id = $1 AND COALESCE(is_deleted, false) = false`,
    [stageId],
  );
  if (!rows.length) return null;
  const stage = rows[0];

  const examIds = [
    ...new Set([...toIdList(stage.exam_ids), ...toIdList(stage.exam_id)]),
  ]
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0);

  const series = await loadSeries(pool, stageId);
  const seriesIds = series.map((row) => Number(row.id));

  const [exams, rawCategories, sections, tests, versions, syllabiRes] =
    await Promise.all([
      loadExams(pool, examIds),
      loadCategories(pool, seriesIds),
      loadSections(pool, stageId, seriesIds),
      loadTestCounts(pool, seriesIds),
      pool.query(
        `SELECT id, exam_year, version_number, status, note, changed_by,
              created_at, published_at
       FROM stage_config_versions
       WHERE stage_id = $1
       ORDER BY version_number DESC, created_at DESC
       LIMIT 20`,
        [stageId],
      ),
      pool.query(
        `SELECT DISTINCT ON (COALESCE(exam_id, 0), subject)
              id, exam_id, year, subject, topics, syllabus_text,
              version_number, is_active, updated_at
       FROM stage_syllabi
       WHERE stage_id = $1 AND is_active
       ORDER BY COALESCE(exam_id, 0), subject, version_number DESC`,
        [stageId],
      ),
    ]);

  const categories = rawCategories.map((row) => {
    const scopes = parseJson(row.series_stage_scopes, null);
    return {
      ...row,
      series_stage_scopes: scopes,
      available_for_stage: isCategoryAvailableForStage(
        scopes,
        seriesIds,
        stageId,
      ),
    };
  });

  return {
    stage: {
      id: stage.id,
      name: stage.name,
      slug: stage.slug,
      description: stage.description,
      exam_ids: examIds,
      is_active: stage.is_active,
    },
    exams: exams.map((exam) => ({
      ...exam,
      exam_pattern: parseJson(exam.exam_pattern, {}),
    })),
    series,
    categories,
    sections,
    tests,
    syllabus: exams
      .filter((exam) => exam.syllabus)
      .map((exam) => ({
        examId: exam.id,
        title: exam.title,
        syllabus: exam.syllabus,
      })),
    syllabi: syllabiRes.rows,
    versions: versions.rows,
  };
};

const nextVersionNumber = async (pool, stageId, examYear) => {
  const { rows } = await pool.query(
    `SELECT COALESCE(MAX(version_number), 0) + 1 AS next
     FROM stage_config_versions
     WHERE stage_id = $1 AND COALESCE(exam_year, 0) = COALESCE($2, 0)`,
    [stageId, examYear],
  );
  return Number(rows[0]?.next) || 1;
};

export const createStageVersion = async (
  pool,
  stageId,
  payload = {},
  userId = null,
) => {
  const overview = await getStageOverview(pool, stageId);
  if (!overview) return null;

  const examYear =
    payload.examYear === undefined ||
    payload.examYear === null ||
    payload.examYear === ""
      ? null
      : Number(payload.examYear);
  if (examYear !== null && !Number.isInteger(examYear)) {
    throw Object.assign(new Error("examYear must be an integer"), {
      status: 400,
    });
  }
  const status = ["draft", "published", "archived"].includes(payload.status)
    ? payload.status
    : "published";

  const { versions, ...config } = overview;
  const versionNumber = await nextVersionNumber(pool, stageId, examYear);
  const { rows } = await pool.query(
    `INSERT INTO stage_config_versions
       (stage_id, exam_id, exam_year, version_number, status, config, note,
        changed_by, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, stage_id, exam_id, exam_year, version_number, status, note,
               changed_by, created_at, published_at`,
    [
      stageId,
      overview.exams[0]?.id ?? null,
      examYear,
      versionNumber,
      status,
      JSON.stringify(config),
      payload.note ? String(payload.note).slice(0, 2000) : null,
      userId,
      status === "published" ? new Date().toISOString() : null,
    ],
  );
  return { ...rows[0], summary: summarizeStageConfig(config) };
};

export const listStageVersions = async (pool, stageId) => {
  const { rows } = await pool.query(
    `SELECT id, exam_year, version_number, status, note, changed_by,
            created_at, published_at
     FROM stage_config_versions
     WHERE stage_id = $1
     ORDER BY exam_year DESC NULLS LAST, version_number DESC`,
    [stageId],
  );
  return rows;
};

export const getStageVersion = async (pool, stageId, versionId) => {
  const { rows } = await pool.query(
    `SELECT * FROM stage_config_versions
     WHERE id = $1 AND stage_id = $2`,
    [versionId, stageId],
  );
  return rows[0] ?? null;
};

export const listStageSyllabi = async (
  pool,
  stageId,
  { year, examId, history = false } = {},
) => {
  const params = [stageId];
  const where = ["stage_id = $1", "is_active"];
  if (year !== undefined && year !== null && year !== "") {
    params.push(Number(year));
    where.push(`year = $${params.length}`);
  }
  if (examId !== undefined && examId !== null && examId !== "") {
    params.push(Number(examId));
    where.push(`exam_id = $${params.length}`);
  }
  const order = history
    ? "COALESCE(exam_id, 0), subject, version_number DESC"
    : "COALESCE(exam_id, 0), subject";
  const distinct = history ? "" : "DISTINCT ON (COALESCE(exam_id, 0), subject)";
  const { rows } = await pool.query(
    `SELECT ${distinct} id, exam_id, year, subject, topics, syllabus_text,
            version_number, is_active, created_by, created_at, updated_at
     FROM stage_syllabi
     WHERE ${where.join(" AND ")}
     ORDER BY ${order}`,
    params,
  );
  return rows;
};

export const createStageSyllabus = async (
  pool,
  stageId,
  payload = {},
  userId = null,
) => {
  const subject = String(payload.subject || "").trim();
  if (!subject) {
    throw Object.assign(new Error("subject is required"), { status: 400 });
  }
  const examId =
    payload.examId === undefined ||
    payload.examId === null ||
    payload.examId === ""
      ? null
      : Number(payload.examId);
  const year =
    payload.year === undefined || payload.year === null || payload.year === ""
      ? null
      : Number(payload.year);
  if (examId !== null && !Number.isInteger(examId)) {
    throw Object.assign(new Error("examId must be an integer"), {
      status: 400,
    });
  }
  if (year !== null && !Number.isInteger(year)) {
    throw Object.assign(new Error("year must be an integer"), { status: 400 });
  }
  const topics = Array.isArray(payload.topics)
    ? payload.topics.map(String)
    : typeof payload.topics === "string" && payload.topics.trim()
      ? payload.topics
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : [];
  const syllabusText =
    typeof payload.syllabusText === "string" && payload.syllabusText.trim()
      ? payload.syllabusText
      : typeof payload.syllabus === "string" && payload.syllabus.trim()
        ? payload.syllabus
        : null;

  const { rows: versionRows } = await pool.query(
    `SELECT COALESCE(MAX(version_number), 0) + 1 AS next
     FROM stage_syllabi
     WHERE stage_id = $1
       AND COALESCE(exam_id, 0) = COALESCE($2, 0)
       AND COALESCE(year, 0) = COALESCE($3, 0)
       AND subject = $4`,
    [stageId, examId, year, subject],
  );
  const versionNumber = Number(versionRows[0]?.next) || 1;
  const { rows } = await pool.query(
    `INSERT INTO stage_syllabi
       (stage_id, exam_id, year, subject, topics, syllabus_text, version_number, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [
      stageId,
      examId,
      year,
      subject,
      JSON.stringify(topics),
      syllabusText,
      versionNumber,
      userId,
    ],
  );
  return rows[0];
};
