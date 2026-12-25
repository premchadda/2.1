import { pool } from "../../infrastructure/database/postgres-helpers.js";

/** Midrank percentile within observed scores for one paper revision, never a national estimate. */
export function calculateCohortPercentile(score, scores) {
  const observation = Number(score);
  if (score == null || !Number.isFinite(observation)) return null;
  let total = 0;
  let below = 0;
  let tied = 0;
  for (let i = 0; i < scores.length; i += 1) {
    const raw = scores[i];
    if (raw == null) continue;
    const value = Number(raw);
    if (!Number.isFinite(value)) continue;
    total += 1;
    if (value < observation) below += 1;
    else if (value === observation) tied += 1;
  }
  if (total < 2) return null;
  return Number((((below + tied / 2) / total) * 100).toFixed(2));
}

export async function predictRankForScore({ testId, score }) {
  if (
    !/^[1-9]\d{0,8}$/.test(String(testId ?? "")) ||
    score === null ||
    score === undefined ||
    score === "" ||
    !Number.isFinite(Number(score))
  )
    return null;

  const {
    rows: [row],
  } = await pool.query(
    `WITH paper AS (
       SELECT t.id, r.id AS revision_id FROM tests t
       JOIN LATERAL (
         SELECT id FROM test_revisions WHERE test_id = t.id AND status = 'published'
         ORDER BY version_number DESC LIMIT 1
       ) r ON true
       WHERE t.id = $1 AND t.status = 'published' AND t.is_active = true
         AND t.is_deleted IS NOT TRUE AND t.is_live IS NOT TRUE
     ), cohort AS (
       SELECT max(a.score) AS score FROM paper p JOIN attempts a
         ON a.test_id = p.id AND a.test_revision_id = p.revision_id
        WHERE lower(a.status) IN ('completed','submitted') AND a.is_deleted IS NOT TRUE
          AND a.score IS NOT NULL AND a.user_id IS NOT NULL GROUP BY a.user_id
     )
     SELECT count(*)::int AS n,
            count(*) FILTER (WHERE score > $2)::int AS above,
            count(*) FILTER (WHERE score = $2)::int AS tied,
            avg(score) AS mean, stddev_pop(score) AS spread,
            percentile_disc(0.25) WITHIN GROUP (ORDER BY score) AS p25,
            percentile_disc(0.50) WITHIN GROUP (ORDER BY score) AS p50,
            percentile_disc(0.75) WITHIN GROUP (ORDER BY score) AS p75,
            percentile_disc(0.90) WITHIN GROUP (ORDER BY score) AS p90
       FROM cohort`,
    [testId, Number(score)],
  );
  const n = Number(row?.n ?? 0);
  // Suppress the whole distribution for very small cohorts.
  if (n < 5) return { status: "insufficient-cohort", sampleSize: n };
  const pct = ((n - row.above - row.tied / 2) / n) * 100;
  return {
    status: "cohort-comparison",
    testId,
    inputScore: Number(score),
    totalStudents: n,
    sampleSize: n,
    percentile: Number(pct.toFixed(2)),
    cohortRank: Number(row.above) + 1,
    predictedRank: null,
    expectedCutoff: null,
    distribution: Object.fromEntries(
      [
        ["mean", row.mean],
        ["stdDev", row.spread],
        ["p25", row.p25],
        ["p50", row.p50],
        ["p75", row.p75],
        ["p90", row.p90],
      ].map(([key, value]) => [key, Number(Number(value).toFixed(2))]),
    ),
  };
}

export const rankPredictionService = {
  calculateCohortPercentile,
  predictRankForScore,
};
export default rankPredictionService;
