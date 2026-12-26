import { pool } from "../../infrastructure/database/postgres-helpers.js";
import { getServicePool } from "../../../config/database-replicas.js";
import { idsMatch, safeNumber } from "./common.js";
import logger from "../../infrastructure/logger/logger.js";
import { getLeaderboardDateWindow } from "./leaderboardDateWindow.js";

const getCompletedAttempts = async (filter = {}, runner = pool, strict = false) => {
  // Build a targeted WHERE clause with parameterized bindings (SQLi-safe via $ placeholders).
  // `filter` accepts: { testId, seriesId, startDate, endDate }
  // Terminal non-completed statuses (cleaner/expiry/proctor revoke) must never
  // rank, even when a legacy row still carries submitted_at or is_completed.
  // Learners who opted out of leaderboards (Settings -> Privacy) are
  // excluded from every ranking read and recalculation.
  const conditions = [
    "LOWER(COALESCE(a.status, '')) NOT IN ('abandoned', 'expired', 'revoked')",
    "a.is_active IS NOT FALSE AND a.is_deleted IS NOT TRUE",
    "EXISTS (SELECT 1 FROM users u WHERE u.id=a.user_id AND u.is_active=true AND COALESCE(u.is_deleted,false)=false AND u.deleted_at IS NULL AND COALESCE(to_jsonb(u)->'privacy'->>'showOnLeaderboard','true') <> 'false')",
  ];
  const params = [];
  let paramIdx = 1;

  // Status conditions — match completed/submitted status text or presence of submitted_at
  conditions.push(
    `(LOWER(a.status) IN ('completed', 'submitted') OR a.submitted_at IS NOT NULL)`,
  );

  if (filter.testId !== undefined && filter.testId !== null) {
    conditions.push(`a.test_id = $${paramIdx++}`);
    params.push(filter.testId);
  }
  if (filter.seriesId !== undefined && filter.seriesId !== null) {
    conditions.push(`t.series_id = $${paramIdx++}`);
    params.push(filter.seriesId);
  }
  // Bind actual timestamp strings, not epoch-millisecond numbers to a
  // timestamptz column. Recalculation historically accepted legacy completed
  // rows without a submit date via updated_at/created_at; preserve that fallback
  // solely for those recalculation paths, not live ranking reads.
  const submitted = filter.includeLegacyTimestamps
    ? "COALESCE(a.submitted_at, a.updated_at, a.created_at)"
    : "a.submitted_at";
  if (filter.startDate != null) {
    conditions.push(`${submitted} >= $${paramIdx++}`);
    params.push(new Date(filter.startDate).toISOString());
  }
  if (filter.endExclusive != null) {
    conditions.push(`${submitted} < $${paramIdx++}`);
    params.push(new Date(filter.endExclusive).toISOString());
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const query = `
    SELECT 
      a.id,
      a.user_id,
      a.test_id,
      t.series_id,
      COALESCE(a.score, 0) AS score,
      COALESCE(a.accuracy, 0) AS accuracy,
      COALESCE(a.time_spent, 0) AS time_spent,
      COALESCE(a.time_spent, 0) AS time_spent_seconds,
      a.status,
      a.submitted_at,
      a.created_at,
      a.updated_at
    FROM attempts a
    LEFT JOIN tests t ON a.test_id = t.id
    ${whereClause}
  `;

  try {
    const { rows } = await runner.query(query, params);
    return rows.map((row) => ({
      ...row,
      userId: row.user_id,
      testId: row.test_id,
      seriesId: row.series_id,
      isCompleted: true,
      timeSpent: Number(row.time_spent) || 0,
      timeSpentSeconds: Number(row.time_spent_seconds) || 0,
      submittedAt: row.submitted_at,
      updatedAt: row.updated_at,
      createdAt: row.created_at,
    }));
  } catch (error) {
    logger.error("[getCompletedAttempts] Database error:", error.message);
    if (strict) throw error; // background refresh must retry, not overwrite with empty state
    return [];
  }
};

const getBestAttemptByUser = (attempts) => {
  const bestByUser = new Map();
  attempts.forEach((attempt) => {
    const userId = attempt.userId;
    if (!userId) return;
    const existing = bestByUser.get(String(userId));
    if (!existing) {
      bestByUser.set(String(userId), attempt);
      return;
    }

    const scoreDiff = safeNumber(attempt.score) - safeNumber(existing.score);
    if (scoreDiff > 0) {
      bestByUser.set(String(userId), attempt);
      return;
    }
    if (
      scoreDiff === 0 &&
      safeNumber(attempt.timeSpent, Number.MAX_SAFE_INTEGER) <
        safeNumber(existing.timeSpent, Number.MAX_SAFE_INTEGER)
    ) {
      bestByUser.set(String(userId), attempt);
    }
  });
  return Array.from(bestByUser.values());
};

const rankEntries = (entries) => {
  const sorted = [...entries].sort((left, right) => {
    const scoreDiff = safeNumber(right.score) - safeNumber(left.score);
    if (scoreDiff !== 0) return scoreDiff;
    return (
      safeNumber(left.timeSpentSeconds, Number.MAX_SAFE_INTEGER) -
      safeNumber(right.timeSpentSeconds, Number.MAX_SAFE_INTEGER)
    );
  });

  const total = sorted.length;
  return sorted.map((entry, index) => {
    const rank = index + 1;
    const percentile = total > 1 ? ((total - rank) / (total - 1)) * 100 : 100;
    return {
      ...entry,
      rank,
      percentile: Number(percentile.toFixed(2)),
    };
  });
};

const attemptTimeSpent = (attempt) =>
  safeNumber(
    attempt.timeSpent ?? attempt.timeTaken ?? attempt.timeSpentSeconds,
  );

const attemptSubmittedAt = (attempt) =>
  new Date(
    attempt.submittedAt ||
      attempt.submitted_at ||
      attempt.updatedAt ||
      attempt.updated_at ||
      attempt.createdAt ||
      attempt.created_at ||
      0,
  ).getTime();

const getLocalDateParts = (date) => {
  const normalized = new Date(date || Date.now());
  return {
    year: normalized.getFullYear(),
    month: normalized.getMonth(),
    day: normalized.getDate(),
  };
};

const aggregateAttemptsByUser = (attempts) => {
  const aggregateByUser = new Map();
  attempts.forEach((attempt) => {
    if (!attempt.userId) return;
    const userId = String(attempt.userId);
    const aggregate = aggregateByUser.get(userId) || {
      userId: attempt.userId,
      score: 0,
      accuracyTotal: 0,
      entries: 0,
      timeSpentSeconds: 0,
    };
    aggregate.score += safeNumber(attempt.score);
    aggregate.accuracyTotal += safeNumber(attempt.accuracy);
    aggregate.entries += 1;
    aggregate.timeSpentSeconds += attemptTimeSpent(attempt);
    aggregateByUser.set(userId, aggregate);
  });

  return Array.from(aggregateByUser.values()).map((entry) => ({
    userId: entry.userId,
    score: Number(entry.score.toFixed(2)),
    accuracy:
      entry.entries > 0
        ? Number((entry.accuracyTotal / entry.entries).toFixed(2))
        : 0,
    timeSpentSeconds: entry.timeSpentSeconds,
  }));
};

const buildAttemptLeaderboard = ({
  attempts,
  type,
  scopeKey,
  batchDate,
  page,
  limit,
  sortBy = null,
}) => {
  const ranked = rankEntries(aggregateAttemptsByUser(attempts));
  const sorted =
    sortBy === "time"
      ? [...ranked].sort(
          (left, right) =>
            safeNumber(left.timeSpentSeconds, Number.MAX_SAFE_INTEGER) -
            safeNumber(right.timeSpentSeconds, Number.MAX_SAFE_INTEGER),
        )
      : sortBy === "accuracy"
        ? [...ranked].sort(
            (left, right) =>
              safeNumber(right.accuracy) - safeNumber(left.accuracy) ||
              safeNumber(right.score) - safeNumber(left.score),
          )
        : ranked;

  const total = sorted.length;
  const offset = (page - 1) * limit;
  const displayPage = sorted.slice(offset, offset + limit);
  // Default score order already contains the exact rank+percentile. Other
  // sort modes historically re-rank by displayed index; do that only for
  // the requested page, retaining ranks, ties, and rounding unchanged.
  const entries =
    sorted === ranked
      ? displayPage
      : displayPage.map((entry, index) => {
          const rank = Math.trunc(offset) + index + 1;
          const percentile =
            total > 1 ? ((total - rank) / (total - 1)) * 100 : 100;
          return { ...entry, rank, percentile: Number(percentile.toFixed(2)) };
        });
  return {
    type,
    scopeKey,
    batchDate,
    page,
    limit,
    entries,
    total,
  };
};

const withUserNames = async (leaderboard) => {
  if (!leaderboard || !Array.isArray(leaderboard.entries)) {
    return leaderboard || { entries: [], total: 0 };
  }

  // Fetch only the user IDs present in the leaderboard (not ALL users).
  const rawUserIds = [
    ...new Set(leaderboard.entries.map((e) => e.userId).filter(Boolean)),
  ];
  if (rawUserIds.length === 0) {
    return {
      ...leaderboard,
      entries: leaderboard.entries.map((e) => ({ ...e, userName: "User" })),
    };
  }

  const numericIds = rawUserIds
    .map((id) => Number(id))
    .filter((n) => Number.isInteger(n) && n > 0);

  const userMap = new Map();
  if (numericIds.length > 0) {
    try {
      const { rows } = await pool.query(
        `SELECT id, name FROM users WHERE id = ANY($1::int[])`,
        [numericIds],
      );
      rows.forEach((user) => {
        userMap.set(String(user.id), user);
      });
    } catch (e) {
      logger.error(
        "[Leaderboard withUserNames] Error fetching users:",
        e.message,
      );
    }
  }

  return {
    ...leaderboard,
    entries: leaderboard.entries.map((entry) => {
      const user = userMap.get(String(entry.userId)) || null;
      return {
        ...entry,
        userName: user?.name || "User",
      };
    }),
  };
};

// Recalculation necessarily reads cross-learner scores and writes a public
// projection. Keep the trusted pool confined to these fixed, scope-limited
// materializations; request-time reads retain their existing runtime identity.
async function withLeaderboardProjection(scopeKey, task) {
  const runner = await getServicePool().connect();
  try {
    await runner.query("BEGIN");
    // Two queued submissions for the same scope must not race an older
    // snapshot over a newer one. Locks are scoped to the projection key.
    await runner.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      `leaderboard-projection:${scopeKey}`,
    ]);
    const result = await task(runner);
    await runner.query("COMMIT");
    return result;
  } catch (err) {
    await runner.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    runner.release();
  }
}

const entryArrays = (entries) => [
  entries.map(e => Number(e.userId)),
  entries.map(e => e.score),
  entries.map(e => e.accuracy),
  entries.map(e => e.timeSpentSeconds),
  entries.map(e => e.rank),
  entries.map(e => e.percentile),
];

const upsertLeaderboardEntries = async (
  entries,
  { type, scopeKey, batchDate, testId = null },
  runner,
) => {
  const arrays = entryArrays(entries);
  // Remove only stale materialized rows for this precise scope/batch — e.g.
  // a former participant who opted out since the previous projection.
  await runner.query(
    `DELETE FROM leaderboard_entries WHERE leaderboard_type = $1
       AND scope_key = $2 AND batch_date = $3 AND user_id IS NOT NULL
       AND NOT (user_id = ANY($4::int[]))`,
    [type, scopeKey, batchDate, arrays[0]],
  );
  if (!entries.length) return;
  await runner.query(
    `INSERT INTO leaderboard_entries
       (leaderboard_type, scope_key, user_id, test_id, score, accuracy, time_spent_seconds, rank, percentile, batch_date, metadata, created_at, updated_at)
     SELECT $1, $2, e.user_id, $4, e.score, e.accuracy, e.time_spent_seconds,
            e.rank, e.percentile, $3, '{}'::jsonb, NOW(), NOW()
     FROM unnest($5::int[], $6::numeric[], $7::numeric[], $8::int[], $9::int[], $10::numeric[])
       AS e(user_id, score, accuracy, time_spent_seconds, rank, percentile)
     ON CONFLICT (leaderboard_type, scope_key, user_id, batch_date)
     DO UPDATE SET test_id = EXCLUDED.test_id, score = EXCLUDED.score,
       accuracy = EXCLUDED.accuracy, time_spent_seconds = EXCLUDED.time_spent_seconds,
       rank = EXCLUDED.rank, percentile = EXCLUDED.percentile, updated_at = NOW()`,
    [type, scopeKey, batchDate, testId, ...arrays],
  );
};

const syncLegacyLeaderboardTable = async (entries, { testId, batchDate }, runner) => {
  if (!testId) return;
  const arrays = entryArrays(entries);
  // Do not touch admin-authored configuration rows (user_id IS NULL).
  await runner.query(
    `DELETE FROM leaderboards WHERE test_id = $1 AND batch_date = $2
       AND user_id IS NOT NULL AND NOT (user_id = ANY($3::int[]))`,
    [testId, batchDate, arrays[0]],
  );
  if (!entries.length) return;
  await runner.query(
    `INSERT INTO leaderboards
       (test_id, user_id, score, accuracy, time_spent_seconds, rank, percentile, batch_date, created_at, updated_at)
     SELECT $1, e.user_id, e.score, e.accuracy, e.time_spent_seconds,
            e.rank, e.percentile, $2, NOW(), NOW()
     FROM unnest($3::int[], $4::numeric[], $5::numeric[], $6::int[], $7::int[], $8::numeric[])
       AS e(user_id, score, accuracy, time_spent_seconds, rank, percentile)
     ON CONFLICT (test_id, user_id, batch_date)
     DO UPDATE SET score = EXCLUDED.score, accuracy = EXCLUDED.accuracy,
       time_spent_seconds = EXCLUDED.time_spent_seconds, rank = EXCLUDED.rank,
       percentile = EXCLUDED.percentile, updated_at = NOW()`,
    [testId, batchDate, ...arrays],
  );
};

const toDateString = (date) => {
  const { year, month, day } = getLocalDateParts(date);
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

export const recalculateTestLeaderboard = async (
  testId,
  batchDate = toDateString(),
) => {
  const numericTestId = Number(testId);
  if (!Number.isInteger(numericTestId) || numericTestId <= 0 || numericTestId > 2147483647) {
    throw new Error("Invalid leaderboard test identifier");
  }
  return withLeaderboardProjection(`test:${numericTestId}:${batchDate}`, async runner => {
    const completed = await getCompletedAttempts({ testId: numericTestId }, runner, true);
    const attemptsForTest = completed.filter((attempt) =>
      idsMatch(attempt.testId, numericTestId),
    );
    const bestAttempts = getBestAttemptByUser(attemptsForTest);
    const rankedEntries = rankEntries(
      bestAttempts.map((attempt) => ({
        userId: attempt.userId,
        score: safeNumber(attempt.score),
        accuracy: safeNumber(attempt.accuracy),
        timeSpentSeconds: safeNumber(attempt.timeSpent),
      })),
    );

    await upsertLeaderboardEntries(rankedEntries, {
      type: "test",
      scopeKey: `test:${numericTestId}`,
      batchDate,
      testId: numericTestId,
    }, runner);
    await syncLegacyLeaderboardTable(rankedEntries, { testId: numericTestId, batchDate }, runner);

    return {
      type: "test",
      scopeKey: `test:${numericTestId}`,
      batchDate,
      totalEntries: rankedEntries.length,
    };
  });
};

export const recalculateDailyLeaderboard = async (date = new Date()) => {
  const { batchDate, start, endExclusive } = getLeaderboardDateWindow(date);
  return withLeaderboardProjection(`daily:${batchDate}`, async runner => {
    const completed = await getCompletedAttempts({
      startDate: start,
      endExclusive,
      includeLegacyTimestamps: true,
    }, runner, true);
    const dailyAttempts = completed.filter((attempt) => {
      const submitted = attemptSubmittedAt(attempt);
      return submitted >= start && submitted < endExclusive;
    });

    const aggregateByUser = new Map();
    dailyAttempts.forEach((attempt) => {
      const userId = String(attempt.userId);
      const aggregate = aggregateByUser.get(userId) || {
        userId,
        score: 0,
        accuracyTotal: 0,
        entries: 0,
        timeSpentSeconds: 0,
      };
      aggregate.score += safeNumber(attempt.score);
      aggregate.accuracyTotal += safeNumber(attempt.accuracy);
      aggregate.entries += 1;
      aggregate.timeSpentSeconds += safeNumber(attempt.timeSpent);
      aggregateByUser.set(userId, aggregate);
    });

    const rankedEntries = rankEntries(
      Array.from(aggregateByUser.values()).map((entry) => ({
        userId: Number(entry.userId),
        score: Number(entry.score.toFixed(2)),
        accuracy:
          entry.entries > 0
            ? Number((entry.accuracyTotal / entry.entries).toFixed(2))
            : 0,
        timeSpentSeconds: entry.timeSpentSeconds,
      })),
    );

    await upsertLeaderboardEntries(rankedEntries, {
      type: "daily",
      scopeKey: `daily:${batchDate}`,
      batchDate,
    }, runner);

    return {
      type: "daily",
      scopeKey: `daily:${batchDate}`,
      batchDate,
      totalEntries: rankedEntries.length,
    };
  });
};

export const recalculateWeeklyLeaderboard = async (date = new Date()) => {
  const { batchDate, scopeDate, start, endExclusive } =
    getLeaderboardDateWindow(date, true);
  const scopeKey = `weekly:${scopeDate}`;
  return withLeaderboardProjection(`${scopeKey}:${batchDate}`, async runner => {
    const completed = await getCompletedAttempts({
      startDate: start,
      endExclusive,
      includeLegacyTimestamps: true,
    }, runner, true);
    const weeklyAttempts = completed.filter((attempt) => {
      const submitted = attemptSubmittedAt(attempt);
      return submitted >= start && submitted < endExclusive;
    });

    const aggregateByUser = new Map();
    weeklyAttempts.forEach((attempt) => {
      const userId = String(attempt.userId);
      const aggregate = aggregateByUser.get(userId) || {
        userId,
        score: 0,
        accuracyTotal: 0,
        entries: 0,
        timeSpentSeconds: 0,
      };
      aggregate.score += safeNumber(attempt.score);
      aggregate.accuracyTotal += safeNumber(attempt.accuracy);
      aggregate.entries += 1;
      aggregate.timeSpentSeconds += safeNumber(attempt.timeSpent);
      aggregateByUser.set(userId, aggregate);
    });

    const rankedEntries = rankEntries(
      Array.from(aggregateByUser.values()).map((entry) => ({
        userId: Number(entry.userId),
        score: Number(entry.score.toFixed(2)),
        accuracy:
          entry.entries > 0
            ? Number((entry.accuracyTotal / entry.entries).toFixed(2))
            : 0,
        timeSpentSeconds: entry.timeSpentSeconds,
      })),
    );

    await upsertLeaderboardEntries(rankedEntries, {
      type: "weekly",
      scopeKey,
      batchDate,
    }, runner);

    return {
      type: "weekly",
      scopeKey,
      batchDate,
      totalEntries: rankedEntries.length,
    };
  });
};

export const recalculateLeaderboards = async ({ testId = null } = {}) => {
  const results = [];
  if (testId) {
    results.push(await recalculateTestLeaderboard(testId));
  }
  results.push(await recalculateDailyLeaderboard());
  results.push(await recalculateWeeklyLeaderboard());

  // Rank predictions are computed live on demand via
  // rankPredictionService.predictRankForScore() directly from PostgreSQL.
  return results;
};

export const getLeaderboard = async ({
  type = "test",
  testId = null,
  seriesId = null,
  sortBy = null,
  page = 1,
  limit = 50,
  date = null,
} = {}) => {
  const normalizedType = [
    "overall",
    "test",
    "series",
    "daily",
    "weekly",
  ].includes(type)
    ? type
    : "overall";
  const normalizedPage = Math.max(1, Number(page) || 1);
  const normalizedLimit = Math.max(1, Math.min(200, Number(limit) || 50));

  const referenceDate = date ? new Date(date) : new Date();
  const batchDate = toDateString(referenceDate);

  if (normalizedType === "overall" || normalizedType === "series") {
    const filter = normalizedType === "series" ? { seriesId } : {};
    const completed = await getCompletedAttempts(filter);
    const filtered =
      normalizedType === "series"
        ? completed.filter((attempt) => idsMatch(attempt.seriesId, seriesId))
        : completed;

    return withUserNames(
      buildAttemptLeaderboard({
        attempts: filtered,
        type: normalizedType,
        scopeKey:
          normalizedType === "series" ? `series:${seriesId}` : "overall",
        batchDate,
        page: normalizedPage,
        limit: normalizedLimit,
        sortBy,
      }),
    );
  }

  if (normalizedType === "daily" || normalizedType === "weekly") {
    const range = getLeaderboardDateWindow(
      referenceDate,
      normalizedType === "weekly",
    );
    const completed = await getCompletedAttempts({
      startDate: range.start,
      endExclusive: range.endExclusive,
    });
    const filtered = completed.filter((attempt) => {
      const submitted = attemptSubmittedAt(attempt);
      return submitted >= range.start && submitted < range.endExclusive;
    });

    return withUserNames(
      buildAttemptLeaderboard({
        attempts: filtered,
        type: normalizedType,
        scopeKey: `${normalizedType}:${range.scopeDate}`,
        batchDate: range.batchDate,
        page: normalizedPage,
        limit: normalizedLimit,
        sortBy,
      }),
    );
  }

  const scopeKey = `test:${testId}`;

  if (!testId) {
    return {
      type: normalizedType,
      scopeKey,
      batchDate,
      entries: [],
      total: 0,
      page: normalizedPage,
      limit: normalizedLimit,
    };
  }

  const completed = await getCompletedAttempts({ testId });
  const attemptsForTest = completed.filter((attempt) =>
    idsMatch(attempt.testId, testId),
  );
  const bestAttempts = getBestAttemptByUser(attemptsForTest);
  const leaderboard = buildAttemptLeaderboard({
    attempts: bestAttempts,
    type: "test",
    scopeKey,
    batchDate,
    page: normalizedPage,
    limit: normalizedLimit,
    sortBy,
  });
  return withUserNames(leaderboard);
};

export const leaderboardService = {
  recalculateTestLeaderboard,
  recalculateDailyLeaderboard,
  recalculateWeeklyLeaderboard,
  recalculateLeaderboards,
  getLeaderboard,
};

export default leaderboardService;
