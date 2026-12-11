import { pool } from "../../infrastructure/database/postgres-helpers.js";
import { normalizeReservationCategory } from "../../shared/utils/reservationCategory.js";

const MIN_COMPLETED_ATTEMPTS = 3;
const benchmarkSql = `
  SELECT t.id, t.title, t.total_marks, t.category_cutoffs,
         s.year, s.title AS season_title, t.stage_id, version.id AS revision_id
    FROM tests t
    JOIN test_series series ON series.id = t.series_id
    JOIN exam_seasons s ON s.id = series.season_id
    JOIN exams e ON e.id = s.exam_id
    JOIN LATERAL (
      SELECT r.id FROM test_revisions r
       WHERE r.test_id = t.id AND r.status = 'published'
       ORDER BY r.version_number DESC LIMIT 1
    ) version ON true
   WHERE t.status = 'published' AND t.is_active = true
     AND t.is_deleted IS NOT TRUE AND t.is_live IS NOT TRUE
     AND series.is_active = true AND series.is_deleted IS NOT TRUE
     AND s.is_active = true AND s.is_deleted IS NOT TRUE
     AND e.is_active = true AND e.is_deleted IS NOT TRUE
     AND t.stage_id IS NOT NULL AND t.total_marks > 0
     AND jsonb_typeof(t.category_cutoffs) = 'object'
     AND t.category_cutoffs <> '{}'::jsonb
`;

const finite = (value) =>
  value !== null &&
  value !== undefined &&
  value !== "" &&
  Number.isFinite(Number(value))
    ? Number(value)
    : null;

function benchmarkFromRow(row) {
  const totalMarks = finite(row.total_marks);
  const cutoffs = Object.fromEntries(
    Object.entries(row.category_cutoffs ?? {}).flatMap(
      ([rawCategory, rawValue]) => {
        const category = normalizeReservationCategory(rawCategory);
        const value = finite(rawValue);
        return category && value !== null && value >= 0 && value <= totalMarks
          ? [[category, value]]
          : [];
      },
    ),
  );

  return {
    id: row.id,
    label: `${row.season_title} · ${row.title}`,
    year: row.year,
    stageId: row.stage_id,
    totalMarks,
    categories: Object.keys(cutoffs),
    cutoffs,
  };
}

export async function listExamReadinessBenchmarks() {
  const { rows } = await pool.query(
    `${benchmarkSql} ORDER BY s.year DESC, s.title, t.title, t.id`,
  );
  return rows
    .map(benchmarkFromRow)
    .filter((row) => row.categories.length > 0)
    .map(({ cutoffs: _cutoffs, ...row }) => row);
}

export async function calculateExamReadiness(
  userId,
  { benchmarkId, category } = {},
) {
  const savedCategory = normalizeReservationCategory(category);
  if (!savedCategory || !/^[1-9]\d{0,8}$/.test(String(benchmarkId ?? "")))
    return null;

  const {
    rows: [paper],
  } = await pool.query(`${benchmarkSql} AND t.id = $1`, [benchmarkId]);
  if (!paper) return null;
  const benchmark = benchmarkFromRow(paper);
  const targetCutoff = benchmark.cutoffs[savedCategory];
  if (targetCutoff === undefined) return null;

  const {
    rows: [stats],
  } = await pool.query(
    `SELECT count(*)::int AS attempts, avg(score)::numeric AS mean_score,
            sum(correct)::int AS correct, sum(wrong)::int AS wrong
       FROM (
         SELECT score, correct, wrong FROM attempts
          WHERE user_id = $1 AND test_id = $2 AND test_revision_id = $3
            AND lower(status) IN ('completed', 'submitted')
            AND is_deleted IS NOT TRUE AND score IS NOT NULL
          ORDER BY submitted_at DESC NULLS LAST, id DESC LIMIT 10
       ) recent`,
    [userId, paper.id, paper.revision_id],
  );
  const attempts = Number(stats?.attempts ?? 0);
  if (attempts < MIN_COMPLETED_ATTEMPTS) {
    return {
      status: "insufficient-attempts",
      attempts,
      minimumAttempts: MIN_COMPLETED_ATTEMPTS,
    };
  }
  const averageScore = Number(Number(stats.mean_score).toFixed(2));
  const correct = Number(stats.correct);
  const answered = correct + Number(stats.wrong);
  return {
    status: "measured",
    label: benchmark.label,
    category: savedCategory,
    totalMarks: benchmark.totalMarks,
    averageScore,
    targetCutoff,
    cutoffMargin: Number((averageScore - targetCutoff).toFixed(2)),
    accuracy: answered > 0 ? Math.round((correct / answered) * 100) : null,
    attempts,
  };
}
