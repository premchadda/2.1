/**
 * Search Utilities - Fuzzy matching and multi-token ranking
 */

/**
 * Normalizes text for search comparison (lowercasing, trimming, removing accents)
 */
export function normalizeSearchText(text) {
  if (!text) return "";
  return String(text)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/**
 * Computes a fuzzy match score between query and target string.
 * Higher scores rank first; zero means no match.
 */
export function calculateFuzzyScore(query, target, allowTypos = false) {
  if (!query || !target) return 0;
  return scoreNormalized(
    normalizeSearchText(query),
    normalizeSearchText(target),
    allowTypos,
  );
}

function scoreNormalized(q, t, allowTypos) {
  if (q === t) return 100;
  if (t.startsWith(q)) return 90 + Math.max(0, 10 - (t.length - q.length));

  // Word prefix match
  const words = t.split(/[\s\-_/]+/);
  if (words.some((w) => w.startsWith(q))) return 80;

  // Substring match
  const index = t.indexOf(q);
  if (index !== -1) {
    return 70 - Math.min(20, index);
  }

  // Character-by-character subsequence match (Fuzzy)
  let qIdx = 0;
  let tIdx = 0;
  let consecutiveMatches = 0;
  let maxConsecutive = 0;

  while (qIdx < q.length && tIdx < t.length) {
    if (q[qIdx] === t[tIdx]) {
      qIdx++;
      consecutiveMatches++;
      if (consecutiveMatches > maxConsecutive)
        maxConsecutive = consecutiveMatches;
    } else {
      consecutiveMatches = 0;
    }
    tIdx++;
  }

  if (qIdx === q.length) {
    const coverage = qIdx / t.length;
    return 30 + maxConsecutive * 5 + Math.round(coverage * 20);
  }

  if (allowTypos && q.length >= 3 && Math.abs(q.length - t.length) <= 2) {
    const limit = q.length >= 5 ? 2 : 1;
    const distance = editDistance(q, t.slice(0, q.length + 1), limit);
    if (distance <= 1) return 40;
    if (distance <= 2 && limit === 2) return 25;
  }

  return 0;
}

/**
 * Exact edit distance by default, or a bounded distance for typo matching.
 * Values above the limit return limit + 1. Only two rows are retained;
 * bounded mode evaluates the diagonal band and exits once no path can fit.
 */
export function levenshteinDistance(a, b) {
  return editDistance(a, b, Infinity);
}

function editDistance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: a.length + 1 }, (_, i) => i);
  let current = new Array(a.length + 1);
  for (let i = 1; i <= b.length; i++) {
    const start = Math.max(1, i - limit);
    const end = Math.min(a.length, i + limit);
    current[0] = i;
    if (start > 1) current[start - 1] = limit + 1;
    if (end < a.length) current[end + 1] = limit + 1;
    let minimum = start === 1 ? i : limit + 1;
    for (let j = start; j <= end; j++) {
      current[j] = Math.min(
        previous[j - 1] + Number(a[j - 1] !== b[i - 1]),
        current[j - 1] + 1,
        previous[j] + 1,
      );
      minimum = Math.min(minimum, current[j]);
    }
    if (minimum > limit) return limit + 1;
    [previous, current] = [current, previous];
  }
  return Math.min(previous[a.length], limit + 1);
}

/**
 * Multi-token search with ranking across multiple fields.
 */
export function filterAndRank(items, query, getFields, options = {}) {
  if (!items || !Array.isArray(items)) return [];
  const rawQuery = (query || "").trim();
  if (!rawQuery) return items;

  const threshold = options.threshold ?? 20;
  const maxResults = options.maxResults ?? 100;
  const fullQuery = normalizeSearchText(rawQuery);
  const tokens = fullQuery.split(/\s+/).filter(Boolean);
  const allowTypos = options.allowTypos === true;

  const scoredItems = [];

  for (const item of items) {
    const rawFields = getFields(item) || [];
    const fields = (Array.isArray(rawFields) ? rawFields : [rawFields])
      .filter((f) => f !== null && f !== undefined && f !== "")
      .map((f) => {
        const text = String(f);
        return text ? normalizeSearchText(text) : null;
      });

    if (fields.length === 0) continue;

    let totalItemScore = 0;
    let allTokensMatched = true;

    for (const token of tokens) {
      let maxTokenScore = 0;
      for (const field of fields) {
        const score =
          field === null ? 0 : scoreNormalized(token, field, allowTypos);
        if (score > maxTokenScore) {
          maxTokenScore = score;
        }
      }

      if (maxTokenScore < threshold) {
        allTokensMatched = false;
        break;
      }
      totalItemScore += maxTokenScore;
    }

    if (allTokensMatched) {
      for (let i = 0; i < fields.length; i++) {
        const fullScore =
          fields[i] === null
            ? 0
            : scoreNormalized(fullQuery, fields[i], allowTypos);
        const weight = Math.max(0.5, 1 - i * 0.15);
        totalItemScore += fullScore * weight;
      }

      scoredItems.push({ item, score: totalItemScore });
    }
  }

  scoredItems.sort((a, b) => b.score - a.score);
  return scoredItems.slice(0, maxResults).map((s) => s.item);
}
