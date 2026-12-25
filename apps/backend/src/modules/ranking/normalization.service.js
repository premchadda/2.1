/**
 * Adaptive Rational Scoring & Multi-Shift Normalization Engine (Stage 2)
 *
 * Zero-dependency pure functions:
 * - Exact rational arithmetic ({ num, den }) eliminates 0.33 vs 1/3 drift
 * - Supports optional-N-of-M section caps (JEE/NEET/SSC Tier changes)
 * - Excludes `isQualifying` sections from merit total while tracking pass/fail
 * - Implements NTA session percentile & SSC June 2025 equipercentile normalization
 * - Computes standard RANK(), DENSE_RANK(), and configurable tie-breaker chains
 */

const gcd = (a, b) => {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
};

/**
 * Normalize a numeric mark or { num, den } into a reduced integer fraction.
 */
export function toRational(mark, fallbackNum = 0, fallbackDen = 1) {
  if (
    mark &&
    typeof mark === "object" &&
    Number.isInteger(mark.num) &&
    Number.isInteger(mark.den) &&
    mark.den > 0
  ) {
    const g = gcd(mark.num, mark.den);
    return { num: mark.num / g, den: mark.den / g };
  }
  if (typeof mark === "number" && Number.isFinite(mark)) {
    // Scale up to 10,000 (4 decimal places) to preserve exact decimal input
    const scale = 10000;
    const num = Math.round(mark * scale);
    const g = gcd(num, scale);
    return { num: num / g, den: scale / g };
  }
  return { num: fallbackNum, den: fallbackDen };
}

export function addRational(a, b) {
  const den = (a.den / gcd(a.den, b.den)) * b.den;
  const num = a.num * (den / a.den) + b.num * (den / b.den);
  const g = gcd(num, den);
  return { num: num / g, den: den / g };
}

export function subRational(a, b) {
  return addRational(a, { num: -b.num, den: b.den });
}

export function rationalToNumber(r, decimals = 4) {
  const factor = 10 ** decimals;
  return Math.round((r.num / r.den) * factor) / factor;
}

/**
 * Score a single question attempt with rational marks, numeric tolerance,
 * and optional MSQ proportional/step partial credit.
 */
export function scoreQuestionWithRule(answer, rule = {}) {
  const pos = toRational(rule.positiveMark, 2, 1);
  const neg = toRational(rule.negativeMark, 1, 2);

  if (
    !answer ||
    answer.isSkipped ||
    answer.selected === null ||
    answer.selected === undefined ||
    answer.selected === "" ||
    answer.selected === -1 ||
    (Array.isArray(answer.selected) && answer.selected.length === 0)
  ) {
    return { status: "skipped", delta: { num: 0, den: 1 } };
  }

  // Numeric range tolerance grading
  if (answer.type === "numeric") {
    const expected = Number(answer.expected);
    const given = Number(answer.selected);
    if (!Number.isFinite(expected) || !Number.isFinite(given)) {
      return { status: "wrong", delta: { num: -neg.num, den: neg.den } };
    }
    const diff = Math.abs(given - expected);
    const absTol = Number(rule.numericAbsTolerance ?? 0);
    const relTol = Number(rule.numericRelTolerance ?? 0) * Math.abs(expected);
    if (diff <= Math.max(absTol, relTol, 1e-9)) {
      return { status: "correct", delta: pos };
    }
    return { status: "wrong", delta: { num: -neg.num, den: neg.den } };
  }

  // Multi-select (MSQ) with optional partial credit
  if (Array.isArray(answer.expected) && Array.isArray(answer.selected)) {
    const expSet = new Set(answer.expected.map(String));
    const selSet = new Set(answer.selected.map(String));
    let correctHits = 0;
    let wrongHits = 0;
    for (const v of selSet) {
      if (expSet.has(v)) correctHits++;
      else wrongHits++;
    }
    if (wrongHits === 0 && correctHits === expSet.size) {
      return { status: "correct", delta: pos };
    }
    if (wrongHits === 0 && correctHits > 0) {
      if (
        rule.partialMode === "proportional" ||
        rule.partialMode === "jee_adv_step"
      ) {
        const g = gcd(pos.num * correctHits, pos.den * expSet.size);
        return {
          status: "partial",
          delta: {
            num: (pos.num * correctHits) / g,
            den: (pos.den * expSet.size) / g,
          },
        };
      }
    }
    return { status: "wrong", delta: { num: -neg.num, den: neg.den } };
  }

  const isCorrect =
    String(answer.selected).trim() === String(answer.expected).trim();
  return isCorrect
    ? { status: "correct", delta: pos }
    : { status: "wrong", delta: { num: -neg.num, den: neg.den } };
}

/**
 * Score a full attempt under a versioned ExamPatternSchema object.
 * - Caps optional-N-of-M sections (`maxScoredAttempts`)
 * - Excludes `isQualifying` sections from merit total while computing pass/fail
 */
export function scoreAttemptWithPattern(answers, pattern) {
  const sectionsByKey = new Map(
    (pattern.sections || []).map((s) => [s.key, s]),
  );
  const sectionBuckets = new Map();
  for (const s of pattern.sections || []) {
    sectionBuckets.set(s.key, []);
  }
  for (const ans of answers || []) {
    const key = ans.sectionKey || pattern.sections?.[0]?.key;
    if (!sectionBuckets.has(key)) sectionBuckets.set(key, []);
    sectionBuckets.get(key).push(ans);
  }

  let meritTotal = { num: 0, den: 1 };
  let qualifyingPassed = true;
  let totalCorrect = 0;
  let totalWrong = 0;
  let totalSkipped = 0;
  let totalAttempted = 0;
  const sectionScores = {};

  for (const [key, list] of sectionBuckets.entries()) {
    const rule = sectionsByKey.get(key) || {
      key,
      label: key,
      isQualifying: false,
      positiveMark: { num: 2, den: 1 },
      negativeMark: { num: 1, den: 2 },
    };
    const cap = rule.maxScoredAttempts ?? Infinity;
    let countedAttempts = 0;
    let secTotal = { num: 0, den: 1 };
    let secCorrect = 0;
    let secWrong = 0;
    let secSkipped = 0;

    for (const ans of list) {
      const graded = scoreQuestionWithRule(ans, rule);
      if (graded.status === "skipped") {
        secSkipped++;
        continue;
      }
      if (countedAttempts >= cap) {
        // Excess optional questions beyond N-of-M cap are ignored cleanly
        secSkipped++;
        continue;
      }
      countedAttempts++;
      secTotal = addRational(secTotal, graded.delta);
      if (graded.status === "correct" || graded.status === "partial")
        secCorrect++;
      else secWrong++;
    }

    const secNumeric = rationalToNumber(secTotal, 4);
    const passed =
      rule.qualifyingCutoff === null || rule.qualifyingCutoff === undefined
        ? true
        : secNumeric >= Number(rule.qualifyingCutoff);
    if (rule.isQualifying && !passed) qualifyingPassed = false;
    if (!rule.isQualifying) meritTotal = addRational(meritTotal, secTotal);

    totalCorrect += secCorrect;
    totalWrong += secWrong;
    totalSkipped += secSkipped;
    totalAttempted += secCorrect + secWrong;

    sectionScores[key] = {
      score: secNumeric,
      rational: secTotal,
      correct: secCorrect,
      wrong: secWrong,
      skipped: secSkipped,
      isQualifying: Boolean(rule.isQualifying),
      qualifyingPassed: passed,
    };
  }

  return {
    meritScore: rationalToNumber(meritTotal, 4),
    meritRational: meritTotal,
    qualifyingPassed,
    correct: totalCorrect,
    wrong: totalWrong,
    skipped: totalSkipped,
    attempted: totalAttempted,
    accuracy:
      totalAttempted > 0
        ? Math.round((totalCorrect / totalAttempted) * 10000) / 100
        : 0,
    sections: sectionScores,
  };
}

/**
 * Linear interpolation of quantile `p` (0..1) on a sorted ascending array.
 */
function interpolateQuantile(sortedScores, p) {
  const n = sortedScores.length;
  if (n === 0) return 0;
  if (n === 1) return sortedScores[0];
  const clamped = Math.min(1, Math.max(0, p));
  const idx = clamped * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sortedScores[lo];
  const frac = idx - lo;
  return sortedScores[lo] + frac * (sortedScores[hi] - sortedScores[lo]);
}

function compareByTieBreakers(a, b, tieBreakers) {
  for (const rule of tieBreakers) {
    let diff = 0;
    if (rule === "score_desc") diff = b.normalizedScore - a.normalizedScore;
    else if (rule === "accuracy_desc")
      diff = (b.accuracy || 0) - (a.accuracy || 0);
    else if (rule === "wrong_asc") diff = (a.wrong || 0) - (b.wrong || 0);
    else if (rule === "attempted_desc")
      diff = (b.attempted || 0) - (a.attempted || 0);
    else if (rule === "time_asc")
      diff = (a.timeTakenSec || 0) - (b.timeTakenSec || 0);
    else if (rule === "qualifying_score_desc")
      diff = (b.qualifyingScore || 0) - (a.qualifyingScore || 0);
    if (Math.abs(diff) > 1e-9) return diff;
  }
  return 0;
}

/**
 * Run multi-shift normalization & compute RANK() + DENSE_RANK() + percentiles.
 *
 * Methods:
 * - `none`: raw score only
 * - `nta_percentile`: 100 * count(shift score <= x) / N_shift
 * - `ssc_equipercentile`: June 2025 style percentile mapping onto reference/largest shift
 * - `z_score`: standardized across global mean/std
 */
export function runNormalization(
  attempts,
  {
    method = "none",
    tieBreakers = ["score_desc", "accuracy_desc", "wrong_asc", "time_asc"],
  } = {},
) {
  if (!Array.isArray(attempts) || attempts.length === 0) {
    return { method, shiftCount: 0, totalAttempts: 0, results: [] };
  }

  // Group scores by shift
  const shiftMap = new Map();
  for (const a of attempts) {
    const key = a.shiftKey || "default";
    if (!shiftMap.has(key)) shiftMap.set(key, []);
    shiftMap.get(key).push(Number(a.rawScore) || 0);
  }
  for (const arr of shiftMap.values()) arr.sort((x, y) => x - y);

  // Reference shift for equipercentile = largest shift (stable anchor)
  let refScores = [];
  for (const arr of shiftMap.values()) {
    if (arr.length > refScores.length) refScores = arr;
  }

  // Global stats for z_score fallback
  const allScores = attempts.map((a) => Number(a.rawScore) || 0);
  const globalMean = allScores.reduce((s, v) => s + v, 0) / allScores.length;
  const globalStd =
    Math.sqrt(
      allScores.reduce((s, v) => s + (v - globalMean) ** 2, 0) /
        allScores.length,
    ) || 1;

  // Binary search upper bound: count(sorted <= x)
  const countLE = (sorted, x) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const enriched = attempts.map((a) => {
    const raw = Number(a.rawScore) || 0;
    const shiftScores = shiftMap.get(a.shiftKey || "default") || [raw];
    const m = countLE(shiftScores, raw);
    const shiftPct = shiftScores.length > 0 ? m / shiftScores.length : 1;

    let normalizedScore = raw;
    if (method === "ssc_equipercentile") {
      normalizedScore = interpolateQuantile(refScores, shiftPct);
    } else if (method === "z_score") {
      const shiftMean =
        shiftScores.reduce((s, v) => s + v, 0) / shiftScores.length;
      const shiftStd =
        Math.sqrt(
          shiftScores.reduce((s, v) => s + (v - shiftMean) ** 2, 0) /
            shiftScores.length,
        ) || 1;
      normalizedScore = globalMean + ((raw - shiftMean) / shiftStd) * globalStd;
    } else if (method === "nta_percentile") {
      normalizedScore = shiftPct * 100;
    }

    return {
      ...a,
      rawScore: Math.round(raw * 10000) / 10000,
      normalizedScore: Math.round(normalizedScore * 10000) / 10000,
      percentile: Math.round(shiftPct * 10000) / 100,
    };
  });

  // Sort using tie-breaker chain
  enriched.sort((a, b) => compareByTieBreakers(a, b, tieBreakers));

  // Assign standard RANK() and DENSE_RANK()
  let dense = 0;
  const results = enriched.map((row, idx) => {
    const isTieWithPrev =
      idx > 0 &&
      compareByTieBreakers(enriched[idx - 1], row, tieBreakers) === 0;
    if (!isTieWithPrev) dense++;
    const rankStandard = isTieWithPrev
      ? enriched[idx - 1]._rankStandard
      : idx + 1;
    row._rankStandard = rankStandard;
    return {
      attemptId: row.attemptId,
      userId: row.userId,
      shiftKey: row.shiftKey || "default",
      rawScore: row.rawScore,
      normalizedScore: row.normalizedScore,
      percentile: row.percentile,
      rankStandard,
      rankDense: dense,
      qualifyingPassed: row.qualifyingPassed !== false,
    };
  });

  return {
    method,
    shiftCount: shiftMap.size,
    totalAttempts: results.length,
    results,
  };
}

/**
 * Shadow Re-Score Diff: compare newly normalized results against legacy scores
 * before publishing a pattern change.
 */
export function buildRescoreDiff(legacyAttempts, newScoredMap) {
  let changed = 0;
  let maxDelta = 0;
  const samples = [];
  for (const leg of legacyAttempts || []) {
    const key = String(leg.attemptId ?? leg.id);
    const next = newScoredMap.get(key);
    if (next === undefined) continue;
    const oldVal = Number(leg.rawScore ?? leg.score ?? 0);
    const delta = Math.round((next - oldVal) * 10000) / 10000;
    if (Math.abs(delta) > 1e-6) {
      changed++;
      maxDelta = Math.max(maxDelta, Math.abs(delta));
      if (samples.length < 25)
        samples.push({ attemptId: key, oldVal, newVal: next, delta });
    }
  }
  return {
    totalChecked: (legacyAttempts || []).length,
    changed,
    maxDelta,
    samples,
  };
}
