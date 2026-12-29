import { buildPublicIdLookup, mapLookupId } from "./public-id-response.js";

/**
 * Common attempt status check
 * @param {object} attempt
 * @returns {boolean}
 */
export const isCompletedAttempt = (attempt) => {
  if (!attempt) return false;
  const status = String(attempt.status || "").toLowerCase();
  return (
    attempt.isCompleted === true ||
    status === "completed" ||
    status === "submitted"
  );
};

const dailyTimeZone = "Asia/Kolkata";
const istDate = new Intl.DateTimeFormat("en", {
  timeZone: dailyTimeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function submissionDay(value) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = Object.fromEntries(
    istDate.formatToParts(date).map(({ type, value: part }) => [type, part]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const numericRecord = (value) => {
  if (
    value == null ||
    typeof value === "boolean" ||
    String(value).trim() === ""
  )
    return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

// Aggregate already-loaded attempt headers, not current question keys or the
// capped recent-test list. Only actual submission timestamps assign a day.
export function buildDailyAttemptActivity(attempts, now = new Date()) {
  const lastDay = Date.parse(`${submissionDay(now)}T00:00:00Z`);
  const dayMs = 86_400_000;
  const byDay = new Map(
    Array.from({ length: 30 }, (_, index) => {
      const date = new Date(lastDay - (29 - index) * dayMs)
        .toISOString()
        .slice(0, 10);
      return [
        date,
        {
          date,
          attempts: 0,
          questions: 0,
          timeSeconds: 0,
          timedAttempts: 0,
          scoredAttempts: 0,
          scoreSum: 0,
        },
      ];
    }),
  );

  for (const attempt of attempts) {
    if (
      attempt.isDeleted === true ||
      attempt.is_deleted === true ||
      ["abandoned", "expired", "revoked", "in_progress"].includes(
        String(attempt.status ?? "").toLowerCase(),
      ) ||
      !isCompletedAttempt({
        ...attempt,
        isCompleted: attempt.isCompleted ?? attempt.is_completed,
      })
    )
      continue;
    const day = byDay.get(
      submissionDay(attempt.submittedAt ?? attempt.submitted_at),
    );
    if (!day) continue;

    day.attempts += 1;
    day.questions +=
      Math.max(
        0,
        numericRecord(
          attempt.correct ?? attempt.correctAnswers ?? attempt.correct_answers,
        ) ?? 0,
      ) +
      Math.max(
        0,
        numericRecord(
          attempt.wrong ?? attempt.wrongAnswers ?? attempt.wrong_answers,
        ) ?? 0,
      );

    const seconds = [
      attempt.timeSpent ?? attempt.time_spent,
      attempt.totalTimeSpent ?? attempt.total_time_spent,
    ]
      .map(numericRecord)
      .find((value) => value !== null && value > 0);
    if (seconds !== undefined) {
      day.timeSeconds += seconds;
      day.timedAttempts += 1;
    }
    const score = numericRecord(attempt.score);
    const marks = numericRecord(attempt.totalMarks ?? attempt.total_marks);
    if (score !== null && marks > 0) {
      day.scoreSum += (score / marks) * 100;
      day.scoredAttempts += 1;
    }
  }

  return [...byDay.values()].map(({ scoreSum, ...day }) => ({
    ...day,
    timeSeconds: day.attempts && !day.timedAttempts ? null : day.timeSeconds,
    scorePercent: day.scoredAttempts
      ? Math.round((scoreSum / day.scoredAttempts) * 10) / 10
      : null,
  }));
}

/**
 * Fetches and filters attempts for a user
 * @param {string|number} userId
 * @param {object} dbHelpers
 * @param {object} options
 * @returns {Promise<Array>}
 */
export const getUserAttempts = async (
  userId,
  dbHelpers,
  { completedOnly = false, columns = null } = {},
) => {
  if (completedOnly) {
    return dbHelpers.find(
      "attempts",
      { userId, isCompleted: true },
      null,
      null,
      columns,
    );
  }
  return dbHelpers.find("attempts", { userId }, null, null, columns);
};

/**
 * Formats a single attempt for consistent API response
 * @param {object} attempt
 * @returns {object}
 */
export const formatAttemptResponse = (attempt) => {
  return {
    id: attempt._id || attempt.id,
    testId: attempt.testId,
    testTitle: attempt.testTitle || "Untitled Test",
    score: parseFloat(attempt.score) || 0,
    totalMarks: attempt.totalMarks || 0,
    totalQuestions: attempt.totalQuestions || 0,
    correct: attempt.correct || 0,
    wrong: attempt.wrong || 0,
    skipped: attempt.skipped || attempt.unattempted || 0,
    accuracy: attempt.accuracy || 0,
    rank: attempt.rank || null,
    totalParticipants: attempt.totalParticipants || null,
    timeSpent: attempt.timeSpent || 0,
    date: attempt.submittedAt || attempt.createdAt,
    submittedAt: attempt.submittedAt || attempt.createdAt,
    status: attempt.status,
    isCompleted: attempt.isCompleted || false,
  };
};

/**
 * Computes the attempted-tests payload for a user (attemptedTests map keyed by
 * series id + attemptedTestIds list mapped to public ids).
 *
 * The attempts table is the single source of truth — these fields are NOT
 * persisted on the users record. Used by both GET /api/auth/me and
 * GET /api/users/profile so the frontend TestCard can distinguish
 * "Start Now" vs "Result" correctly.
 *
 * @param {string|number} userId
 * @param {object} dbHelpers
 * @returns {Promise<{attemptedTests: Object<string, number>, attemptedTestIds: Array<string|number>}>}
 */
export const getAttemptedTestsPayload = async (userId, dbHelpers) => {
  // Single-RTT SQL JOIN path for real Postgres pools: fetches completed attempts
  // alongside resolved public_ids in one query instead of two sequential waves.
  if (typeof dbHelpers?.pool?.query === "function") {
    const numericUserId = Number(userId);
    if (Number.isInteger(numericUserId) && numericUserId > 0) {
      const { rows } = await dbHelpers.pool.query(
        `SELECT a.series_id, a.test_id, a.is_reattempt,
                COALESCE(ts.public_id, a.series_id::text) AS resolved_series_id,
                COALESCE(t.public_id, a.test_id::text) AS resolved_test_id
         FROM attempts a
         LEFT JOIN test_series ts ON ts.id = a.series_id
         LEFT JOIN tests t ON t.id = a.test_id
         WHERE a.user_id = $1 AND a.is_completed = true`,
        [numericUserId],
      );

      const attemptedTestsBySeries = new Map();
      const attemptedTestIds = new Set();

      for (const row of rows || []) {
        if (row.is_reattempt === true) continue;
        const resolvedTest = row.resolved_test_id || row.test_id;
        const resolvedSeries = row.resolved_series_id || row.series_id;

        if (resolvedSeries && row.test_id) {
          const sKey = String(resolvedSeries);
          if (!attemptedTestsBySeries.has(sKey)) {
            attemptedTestsBySeries.set(sKey, new Set());
          }
          attemptedTestsBySeries.get(sKey).add(String(row.test_id));
        }

        if (resolvedTest) {
          attemptedTestIds.add(String(resolvedTest));
        }
      }

      const attemptedTests = Object.fromEntries(
        Array.from(attemptedTestsBySeries.entries()).map(
          ([seriesId, testIds]) => [seriesId, testIds.size],
        ),
      );

      return {
        attemptedTests,
        attemptedTestIds: Array.from(attemptedTestIds),
      };
    }
  }

  const userAttempts = await getUserAttempts(userId, dbHelpers, {
    completedOnly: true,
    columns: ["series_id", "test_id", "is_reattempt"],
  });

  const attemptedTestsBySeries = new Map();
  const attemptedTestIds = new Set();

  userAttempts.forEach((attempt) => {
    if (attempt.isReattempt === true || attempt.is_reattempt === true) {
      return;
    }

    const seriesId = attempt.seriesId || attempt.series_id;
    const testId = attempt.testId || attempt.test_id;

    if (seriesId && testId) {
      const seriesKey = String(seriesId);
      if (!attemptedTestsBySeries.has(seriesKey)) {
        attemptedTestsBySeries.set(seriesKey, new Set());
      }
      attemptedTestsBySeries.get(seriesKey).add(String(testId));
    }

    if (testId) {
      attemptedTestIds.add(String(testId));
    }
  });

  const seriesKeys = Array.from(attemptedTestsBySeries.keys());
  const testKeys = Array.from(attemptedTestIds);

  const [attemptedSeriesLookup, attemptedTestsLookup] = await Promise.all([
    seriesKeys.length > 0
      ? buildPublicIdLookup(dbHelpers, "testSeries", seriesKeys)
      : new Map(),
    testKeys.length > 0
      ? buildPublicIdLookup(dbHelpers, "tests", testKeys)
      : new Map(),
  ]);

  const attemptedTests = Object.fromEntries(
    Array.from(attemptedTestsBySeries.entries()).map(([seriesId, testIds]) => [
      mapLookupId(seriesId, attemptedSeriesLookup, seriesId),
      testIds.size,
    ]),
  );

  return {
    attemptedTests,
    attemptedTestIds: Array.from(attemptedTestIds).map((testId) =>
      mapLookupId(testId, attemptedTestsLookup, testId),
    ),
  };
};
