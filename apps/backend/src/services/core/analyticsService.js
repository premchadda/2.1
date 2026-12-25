import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { addDays, idsMatch, safeNumber, nullIfEmpty } from "./common.js";
import logger from "../../infrastructure/logger/logger.js";
import { CLOSED_ATTEMPT_STATUSES } from "../../modules/attempts/attemptGuards.js";

const REVISION_SCHEDULE_DAYS = [1, 3, 7, 14];

// Terminal statuses that mean the attempt was never submitted (cleaner,
// expiry or proctor revocation). Reuse the shared attempt lifecycle guard so
// every write/read path agrees on what "closed but not completed" means.
const COMPLETED_ATTEMPT_STATUSES = new Set(["completed", "submitted"]);
const NON_COMPLETED_ATTEMPT_STATUSES = new Set(
  CLOSED_ATTEMPT_STATUSES.filter(
    (status) => !COMPLETED_ATTEMPT_STATUSES.has(status),
  ),
);

const COMPLETED_RECORD_STATUSES = new Set([
  "completed",
  "submitted",
  "auto_submitted",
  "finish",
  "finished",
]);

export const isCompletedAttemptRecord = (attempt) => {
  if (!attempt) return false;
  const status = String(attempt.status || "").toLowerCase();
  if (NON_COMPLETED_ATTEMPT_STATUSES.has(status)) return false;
  return (
    attempt.isCompleted === true ||
    attempt.is_completed === true ||
    COMPLETED_RECORD_STATUSES.has(status)
  );
};

const normalizeOption = (value) => {
  const cleanValue = nullIfEmpty(value);
  if (cleanValue === null) return null;
  if (typeof cleanValue === "number" && Number.isFinite(cleanValue))
    return cleanValue;
  if (typeof cleanValue === "string" && /^-?[0-9]+$/.test(cleanValue.trim()))
    return Number(cleanValue);
  return cleanValue;
};

const getCorrectOption = (question) =>
  normalizeOption(
    question?.correctAnswer ??
      question?.correctOption ??
      question?.correct_option ??
      question?.correct,
  );

const getQuestionTopic = (question) =>
  question?.topic || question?.section || question?.subject || "General";

const getQuestionSubject = (question) =>
  question?.subject || question?.section || "General";

const getQuestionId = (question) => question?.id || question?._id;

const getQuestionMapForTest = async (testId) => {
  const result = await pool.query(
    `SELECT id, question_text, question_text_hi, options, options_hi, correct_answer, correct_option, explanation, explanation_hi, marks, negative_marks, difficulty, question_type, category, sub_category_id, tags, status, is_active, is_practice, question_number, test_id, series_id, section_id, subject, subject_id, chapter_id, topic_id, topic, quiz_id, study_material_id, image_asset_id, image_url, passage_id, created_by, category_id, external_question_id, language, solution_image_url, source, imported_from, is_deleted, deleted_by, deleted_at, created_at, updated_at FROM questions WHERE is_active = true AND (test_id = $1 OR "testId" = $1 OR test_id = $2 OR "testId" = $2)`,
    [Number(testId) || -1, String(testId)],
  );
  const filtered = result.rows.map((row) => dbHelpers.toCamel(row));
  const questionMap = new Map();
  filtered.forEach((question) => {
    const id = getQuestionId(question);
    if (id !== undefined && id !== null) {
      questionMap.set(String(id), question);
    }
  });
  return questionMap;
};

const evaluateAttemptAnswers = (attempt, questionMap) => {
  const answers = Array.isArray(attempt?.answers) ? attempt.answers : [];
  const evaluated = [];

  answers.forEach((entry) => {
    const questionId = entry?.questionId;
    const question =
      questionMap.get(String(questionId)) ||
      Array.from(questionMap.values()).find((candidate, index) =>
        entry?.questionIndex !== undefined
          ? Number(entry.questionIndex) === index
          : idsMatch(getQuestionId(candidate), questionId),
      );

    if (!question) return;

    const selectedOption = normalizeOption(entry?.selectedOption);
    const correctOption = getCorrectOption(question);
    const attempted = selectedOption !== null;
    const isCorrect = attempted && selectedOption === correctOption;

    evaluated.push({
      questionId: getQuestionId(question),
      testId: attempt?.testId || attempt?.test_id,
      topic: getQuestionTopic(question),
      subject: getQuestionSubject(question),
      attempted,
      isCorrect,
      isWrong: attempted && !isCorrect,
      timeSpentSeconds:
        Number(
          entry?.timeSpent ??
            entry?.time_spent ??
            entry?.timeTakenSec ??
            entry?.time_taken_sec ??
            entry?.timeSpentSeconds ??
            0,
        ) || 0,
    });
  });

  return evaluated;
};

const aggregateByTopic = (evaluatedRows) => {
  const map = new Map();
  evaluatedRows.forEach((row) => {
    const key = `${row.topic}::${row.subject}`;
    const existing = map.get(key) || {
      topic: row.topic,
      subject: row.subject,
      attempts: 0,
      correct: 0,
      wrong: 0,
      unattempted: 0,
      timeSpentSeconds: 0,
    };

    if (row.attempted) existing.attempts += 1;
    if (row.isCorrect) existing.correct += 1;
    if (row.isWrong) existing.wrong += 1;
    if (!row.attempted) existing.unattempted += 1;
    if (row.timeSpentSeconds) existing.timeSpentSeconds += row.timeSpentSeconds;

    map.set(key, existing);
  });
  return Array.from(map.values());
};

const upsertUserTopicStats = async (
  userId,
  topicRows,
  submittedAt,
  client = null,
) => {
  if (!Array.isArray(topicRows) || topicRows.length === 0) return;
  const db = client || pool;
  const topics = [];
  const subjects = [];
  const totals = [];
  const corrects = [];
  const wrongs = [];
  const unattempteds = [];
  const times = [];
  const accuracies = [];
  for (const row of topicRows) {
    const totalAttempts = row.attempts + row.unattempted;
    const attemptedAnswers = row.attempts;
    topics.push(row.topic);
    subjects.push(row.subject);
    totals.push(totalAttempts);
    corrects.push(row.correct);
    wrongs.push(row.wrong);
    unattempteds.push(row.unattempted);
    times.push(safeNumber(row.timeSpentSeconds));
    accuracies.push(
      attemptedAnswers > 0 ? (row.correct / attemptedAnswers) * 100 : 0,
    );
  }
  await db.query(
    `
    INSERT INTO user_topic_stats
      (user_id, topic, subject, total_attempts, correct_answers, wrong_answers, unattempted_answers, total_time_spent_seconds, accuracy, last_attempted_at, created_at, updated_at)
    SELECT
      $1, t.topic, t.subject, t.total_attempts, t.correct_answers, t.wrong_answers, t.unattempted_answers, t.total_time_spent_seconds, t.accuracy, $10, NOW(), NOW()
    FROM unnest($2::text[], $3::text[], $4::int[], $5::int[], $6::int[], $7::int[], $8::numeric[], $9::numeric[])
      AS t(topic, subject, total_attempts, correct_answers, wrong_answers, unattempted_answers, total_time_spent_seconds, accuracy)
    ON CONFLICT (user_id, topic)
    DO UPDATE SET
      subject = EXCLUDED.subject,
      total_attempts = user_topic_stats.total_attempts + EXCLUDED.total_attempts,
      correct_answers = user_topic_stats.correct_answers + EXCLUDED.correct_answers,
      wrong_answers = user_topic_stats.wrong_answers + EXCLUDED.wrong_answers,
      unattempted_answers = user_topic_stats.unattempted_answers + EXCLUDED.unattempted_answers,
      total_time_spent_seconds = user_topic_stats.total_time_spent_seconds + EXCLUDED.total_time_spent_seconds,
      accuracy = ROUND(((user_topic_stats.correct_answers + EXCLUDED.correct_answers)::numeric /
        NULLIF((user_topic_stats.correct_answers + EXCLUDED.correct_answers + user_topic_stats.wrong_answers + EXCLUDED.wrong_answers), 0)::numeric) * 100, 2),
      last_attempted_at = EXCLUDED.last_attempted_at,
      updated_at = NOW()
    `,
    [
      userId,
      topics,
      subjects,
      totals,
      corrects,
      wrongs,
      unattempteds,
      times,
      accuracies,
      submittedAt,
    ],
  );
};

const upsertTopicAnalytics = async (topicRows, submittedAt, client = null) => {
  if (!Array.isArray(topicRows) || topicRows.length === 0) return;
  const db = client || pool;
  const dateBucket = new Date(submittedAt || Date.now());
  dateBucket.setHours(0, 0, 0, 0);
  const bucketIso = dateBucket.toISOString().slice(0, 10);

  const topics = [];
  const subjects = [];
  const attempts = [];
  const corrects = [];
  const wrongs = [];
  const unattempteds = [];
  const accuracies = [];
  for (const row of topicRows) {
    const totalAttempts = row.attempts + row.unattempted;
    topics.push(row.topic);
    subjects.push(row.subject);
    attempts.push(row.attempts);
    corrects.push(row.correct);
    wrongs.push(row.wrong);
    unattempteds.push(row.unattempted);
    accuracies.push(
      totalAttempts > 0 ? (row.correct / totalAttempts) * 100 : 0,
    );
  }
  await db.query(
    `
    INSERT INTO topic_analytics
      (date_bucket, topic, subject, attempt_count, correct_count, wrong_count, unattempted_count, avg_accuracy, created_at, updated_at)
    SELECT
      $1, t.topic, t.subject, t.attempt_count, t.correct_count, t.wrong_count, t.unattempted_count, t.avg_accuracy, NOW(), NOW()
    FROM unnest($2::text[], $3::text[], $4::int[], $5::int[], $6::int[], $7::int[], $8::numeric[])
      AS t(topic, subject, attempt_count, correct_count, wrong_count, unattempted_count, avg_accuracy)
    ON CONFLICT (date_bucket, topic)
    DO UPDATE SET
      subject = EXCLUDED.subject,
      attempt_count = topic_analytics.attempt_count + EXCLUDED.attempt_count,
      correct_count = topic_analytics.correct_count + EXCLUDED.correct_count,
      wrong_count = topic_analytics.wrong_count + EXCLUDED.wrong_count,
      unattempted_count = topic_analytics.unattempted_count + EXCLUDED.unattempted_count,
      avg_accuracy = ROUND(((topic_analytics.correct_count + EXCLUDED.correct_count)::numeric /
        NULLIF((topic_analytics.attempt_count + topic_analytics.unattempted_count + EXCLUDED.attempt_count + EXCLUDED.unattempted_count), 0)::numeric) * 100, 2),
      updated_at = NOW()
    `,
    [
      bucketIso,
      topics,
      subjects,
      attempts,
      corrects,
      wrongs,
      unattempteds,
      accuracies,
    ],
  );
};

const upsertWrongQuestions = async (
  attempt,
  evaluatedRows,
  submittedAt,
  client = null,
) => {
  const wrongRows = evaluatedRows.filter((row) => row.isWrong);
  if (wrongRows.length === 0) return;
  const db = client || pool;
  // Deduplicate by questionId so Postgres ON CONFLICT never hits SQLSTATE 21000.
  const questionIds = [
    ...new Set(
      wrongRows.map((row) => row.questionId).filter((id) => id != null),
    ),
  ];
  if (questionIds.length === 0) return;
  await db.query(
    `
    INSERT INTO wrong_questions
      (user_id, test_id, question_id, source_attempt_id, wrong_count, last_seen_at, metadata, is_active, created_at, updated_at)
    SELECT
      $1, $2, qid, $3, 1, $4, '{}'::jsonb, true, NOW(), NOW()
    FROM unnest($5::int[]) AS qid
    ON CONFLICT (user_id, question_id)
    DO UPDATE SET
      test_id = EXCLUDED.test_id,
      source_attempt_id = EXCLUDED.source_attempt_id,
      wrong_count = wrong_questions.wrong_count + 1,
      last_seen_at = EXCLUDED.last_seen_at,
      is_active = true,
      updated_at = NOW()
    `,
    [
      attempt.userId,
      attempt.testId,
      attempt.id || attempt._id,
      submittedAt,
      questionIds,
    ],
  );
};

const enqueueRevisionRows = async (
  attempt,
  evaluatedRows,
  submittedAt,
  client = null,
) => {
  const wrongRows = evaluatedRows.filter((row) => row.isWrong);
  if (wrongRows.length === 0) return;
  const db = client || pool;
  const baseDate = new Date(submittedAt || Date.now());
  const uniqueQuestionIds = [
    ...new Set(
      wrongRows.map((row) => row.questionId).filter((id) => id != null),
    ),
  ];
  if (uniqueQuestionIds.length === 0) return;
  const questionIds = [];
  const scheduleDays = [];
  const dueAts = [];
  const priorities = [];
  for (const qid of uniqueQuestionIds) {
    for (const day of REVISION_SCHEDULE_DAYS) {
      questionIds.push(qid);
      scheduleDays.push(day);
      dueAts.push(addDays(baseDate, day).toISOString());
      priorities.push(day <= 3 ? 2 : 1);
    }
  }
  await db.query(
    `
    INSERT INTO revision_queue
      (user_id, question_id, source_attempt_id, schedule_day, due_at, status, priority, metadata, created_at, updated_at)
    SELECT
      $1, t.question_id, $2, t.schedule_day, t.due_at::timestamptz, 'pending', t.priority, '{}'::jsonb, NOW(), NOW()
    FROM unnest($3::int[], $4::int[], $5::text[], $6::int[])
      AS t(question_id, schedule_day, due_at, priority)
    ON CONFLICT (user_id, question_id, source_attempt_id, schedule_day)
    DO UPDATE SET
      due_at = EXCLUDED.due_at,
      status = 'pending',
      priority = EXCLUDED.priority,
      updated_at = NOW()
    `,
    [
      attempt.userId,
      attempt.id || attempt._id,
      questionIds,
      scheduleDays,
      dueAts,
      priorities,
    ],
  );
};

const updateStudyStreak = async (userId, date = new Date(), client = null) => {
  const db = client || pool;
  const today = new Date(date);
  today.setHours(0, 0, 0, 0);
  const todayStr = today.toISOString().slice(0, 10);

  // Atomic upsert — uses a single query with CASE/WHEN to avoid the
  // read-compute-write race where two concurrent submissions both read
  // current_streak=5, both compute 6, and the second write wins (lost update).
  const result = await db.query(
    `
    INSERT INTO study_streaks (user_id, current_streak, best_streak, total_active_days, last_active_date, created_at, updated_at)
    VALUES ($1, 1, 1, 1, $2, NOW(), NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      current_streak = CASE
        WHEN study_streaks.last_active_date = $2 THEN study_streaks.current_streak
        WHEN study_streaks.last_active_date = ($2::date - INTERVAL '1 day')::date THEN study_streaks.current_streak + 1
        ELSE 1
      END,
      best_streak = GREATEST(
        study_streaks.best_streak,
        CASE
          WHEN study_streaks.last_active_date = $2 THEN study_streaks.current_streak
          WHEN study_streaks.last_active_date = ($2::date - INTERVAL '1 day')::date THEN study_streaks.current_streak + 1
          ELSE 1
        END
      ),
      total_active_days = CASE
        WHEN study_streaks.last_active_date = $2 THEN study_streaks.total_active_days
        ELSE study_streaks.total_active_days + 1
      END,
      last_active_date = $2,
      updated_at = NOW()
    RETURNING current_streak, best_streak, total_active_days
    `,
    [userId, todayStr],
  );

  const row = result.rows[0];
  return {
    currentStreak: safeNumber(row.current_streak),
    bestStreak: safeNumber(row.best_streak),
    totalActiveDays: safeNumber(row.total_active_days),
  };
};

const getCompletedAttempt = async ({ userId, testId, attemptId }) => {
  if (attemptId) {
    const byId = await dbHelpers.findById("attempts", attemptId);
    // A queued analytics job must not process an attempt that was abandoned,
    // expired or revoked: those are never-submitted and would pollute the
    // user's performance analytics. Return null instead of falling back to a
    // different attempt.
    if (byId) return isCompletedAttemptRecord(byId) ? byId : null;
  }

  const attempts = await dbHelpers.find("attempts", { userId });
  const completed = attempts
    .filter((attempt) => {
      return (
        (testId ? idsMatch(attempt.testId, testId) : true) &&
        isCompletedAttemptRecord(attempt)
      );
    })
    .sort(
      (a, b) =>
        new Date(b.submittedAt || b.updatedAt || b.createdAt || 0) -
        new Date(a.submittedAt || a.updatedAt || a.createdAt || 0),
    );

  return completed[0] || null;
};

export const processTestSubmissionAnalytics = async ({
  userId,
  testId,
  attemptId,
}) => {
  const attempt = await getCompletedAttempt({ userId, testId, attemptId });
  if (!attempt) {
    return { processed: false, reason: "attempt_not_found" };
  }

  const effectiveUserId = attempt.userId;
  const effectiveTestId = attempt.testId;
  const questionMap = await getQuestionMapForTest(effectiveTestId);
  const evaluated = evaluateAttemptAnswers(attempt, questionMap);
  const topicRows = aggregateByTopic(evaluated);
  const submittedAt =
    attempt.submittedAt || attempt.updatedAt || new Date().toISOString();

  // Wrap the 5-step analytics pipeline in a transaction so a crash mid-pipeline
  // doesn't leave partial analytics (wrong questions tracked but no revision queue,
  // etc.). Was: 5 independent awaits with no atomicity.
  let client;
  let released = false;
  const releaseOnce = () => {
    if (client && !released) {
      released = true;
      client.release();
    }
  };
  try {
    client = await pool.connect();
    await client.query("BEGIN");

    await upsertUserTopicStats(effectiveUserId, topicRows, submittedAt, client);
    await upsertTopicAnalytics(topicRows, submittedAt, client);
    await upsertWrongQuestions(attempt, evaluated, submittedAt, client);
    await enqueueRevisionRows(attempt, evaluated, submittedAt, client);

    await client.query("COMMIT");
  } catch (err) {
    if (client) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // ignore rollback error on disconnected client
      }
    }
    throw err;
  } finally {
    releaseOnce();
  }

  // Streak update is outside the transaction — it's a best-effort counter
  // and shouldn't roll back the analytics pipeline if it fails.
  const streak = await updateStudyStreak(effectiveUserId, submittedAt);

  return {
    processed: true,
    userId: effectiveUserId,
    testId: effectiveTestId,
    topicsProcessed: topicRows.length,
    wrongQuestions: evaluated.filter((row) => row.isWrong).length,
    streak,
  };
};

export const getUserWeakTopics = async (
  userId,
  { minAttempts = 3, limit = 5 } = {},
) => {
  const result = await pool.query(
    `
    SELECT topic, subject, total_attempts, correct_answers, wrong_answers, unattempted_answers, accuracy, last_attempted_at
    FROM user_topic_stats
    WHERE user_id = $1 AND total_attempts >= $2
    ORDER BY accuracy ASC, total_attempts DESC
    LIMIT $3
    `,
    [userId, minAttempts, limit],
  );

  return result.rows.map((row) => ({
    topic: row.topic,
    subject: row.subject,
    attempts: safeNumber(row.total_attempts),
    correct: safeNumber(row.correct_answers),
    wrong: safeNumber(row.wrong_answers),
    unattempted: safeNumber(row.unattempted_answers),
    accuracy: safeNumber(row.accuracy),
    weaknessScore: Math.max(0, 100 - safeNumber(row.accuracy)),
    lastAttemptedAt: row.last_attempted_at,
  }));
};

export const getUserPerformanceAnalytics = async (
  userId,
  { period = "month" } = {},
) => {
  let completed = [];
  const normalizedPeriod = String(period).toLowerCase();
  const intervalClause =
    normalizedPeriod === "week"
      ? " AND COALESCE(submitted_at, created_at) >= NOW() - INTERVAL '7 days'"
      : normalizedPeriod === "month"
        ? " AND COALESCE(submitted_at, created_at) >= NOW() - INTERVAL '30 days'"
        : normalizedPeriod === "quarter"
          ? " AND COALESCE(submitted_at, created_at) >= NOW() - INTERVAL '90 days'"
          : "";

  try {
    const attemptsResult = await pool.query(
      `SELECT * FROM attempts WHERE (user_id = $1 OR user_id = $2) AND (is_completed = true OR LOWER(status) IN ('completed', 'submitted')) AND LOWER(COALESCE(status, '')) NOT IN ('abandoned', 'expired', 'revoked')${intervalClause} ORDER BY submitted_at ASC, created_at ASC`,
      [Number(userId) || -1, String(userId)],
    );
    completed = attemptsResult.rows.map((r) => ({
      ...r,
      totalQuestions: r.total_questions ?? r.totalQuestions ?? 0,
      correct: r.correct ?? 0,
      wrong: r.wrong ?? r.incorrect ?? 0,
      timeSpent: r.time_spent ?? r.time_taken ?? r.timeSpentSeconds ?? 0,
      score: r.score ?? 0,
      accuracy: r.accuracy ?? 0,
      submittedAt: r.submitted_at ?? r.created_at,
    }));
  } catch (err) {
    logger.warn(
      "Failed to query attempts for user performance analytics:",
      err.message,
    );
    const attempts = await dbHelpers.find("attempts", { userId });
    const cutoffDate =
      normalizedPeriod === "week"
        ? new Date(Date.now() - 7 * 86400000)
        : normalizedPeriod === "month"
          ? new Date(Date.now() - 30 * 86400000)
          : normalizedPeriod === "quarter"
            ? new Date(Date.now() - 90 * 86400000)
            : null;

    completed = attempts
      .filter((attempt) => {
        if (!isCompletedAttemptRecord(attempt)) return false;
        if (cutoffDate) {
          const attemptDate = new Date(
            attempt.submittedAt || attempt.createdAt || 0,
          );
          if (attemptDate < cutoffDate) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(a.submittedAt || a.createdAt || 0) -
          new Date(b.submittedAt || b.createdAt || 0),
      );
  }

  const testCount = completed.length;
  const totalQuestions = completed.reduce(
    (sum, attempt) => sum + safeNumber(attempt.totalQuestions),
    0,
  );
  const totalCorrect = completed.reduce(
    (sum, attempt) => sum + safeNumber(attempt.correct),
    0,
  );
  const totalWrong = completed.reduce(
    (sum, attempt) => sum + safeNumber(attempt.wrong),
    0,
  );
  const totalAttempted = totalCorrect + totalWrong;
  const totalTimeSpent = completed.reduce(
    (sum, attempt) => sum + safeNumber(attempt.timeSpent),
    0,
  );
  const averageScore =
    testCount > 0
      ? completed.reduce((sum, attempt) => sum + safeNumber(attempt.score), 0) /
        testCount
      : 0;
  const overallAccuracy =
    totalAttempted > 0
      ? (totalCorrect / totalAttempted) * 100
      : testCount > 0 && totalQuestions > 0
        ? (totalCorrect / totalQuestions) * 100
        : 0;
  const speedPerQuestion =
    totalAttempted > 0 ? totalTimeSpent / totalAttempted : 0;

  const performanceTrend = completed.map((attempt) => ({
    submittedAt: attempt.submittedAt || attempt.createdAt,
    score: safeNumber(attempt.score),
    accuracy: safeNumber(attempt.accuracy),
    speed:
      safeNumber(attempt.timeSpent) /
      Math.max(safeNumber(attempt.totalQuestions, 1), 1),
  }));

  const weakTopics = await getUserWeakTopics(userId, {
    minAttempts: 2,
    limit: 10,
  });
  const rank = await calculateUserRank(userId, averageScore);

  // Subject-wise stats from user_topic_stats
  let subjectWise = [];
  try {
    const subResult = await pool.query(
      `SELECT COALESCE(subject, 'General') as name, SUM(total_attempts) as attempted, SUM(correct_answers) as correct, AVG(accuracy) as accuracy FROM user_topic_stats WHERE user_id = $1 GROUP BY COALESCE(subject, 'General')`,
      [Number(userId) || -1],
    );
    subjectWise = subResult.rows.map((r) => ({
      name: r.name,
      attempted: parseInt(r.attempted) || 0,
      correct: parseInt(r.correct) || 0,
      accuracy: Math.round(parseFloat(r.accuracy) || 0),
    }));
  } catch (subErr) {
    logger.warn("Failed to fetch subjectWise stats:", subErr.message);
  }

  const roundedAvgScore = Number(averageScore.toFixed(2));
  const roundedAccuracy = Number(overallAccuracy.toFixed(2));

  // Topic Mastery Radar classification
  const topicMasteryRadar = {
    mastered: [],
    developing: [],
    criticalWeak: [],
  };

  (weakTopics || []).forEach((t) => {
    const acc = safeNumber(t.accuracy ?? 100 - (t.wrongPercentage ?? 0));
    const entry = {
      topic: t.topic || t.name,
      subject: t.subject || "General",
      accuracy: acc,
      attempts: safeNumber(t.totalAttempts ?? t.total ?? 0),
    };
    if (acc >= 80) {
      topicMasteryRadar.mastered.push(entry);
    } else if (acc >= 50) {
      topicMasteryRadar.developing.push(entry);
    } else {
      topicMasteryRadar.criticalWeak.push(entry);
    }
  });

  // Speed vs Accuracy Efficiency Matrix
  let paceCategory = "Balanced";
  if (testCount > 0) {
    if (overallAccuracy >= 75 && speedPerQuestion <= 50) {
      paceCategory = "Optimal & Fast";
    } else if (overallAccuracy >= 75 && speedPerQuestion > 50) {
      paceCategory = "Accurate but Cautious";
    } else if (overallAccuracy < 75 && speedPerQuestion <= 50) {
      paceCategory = "Fast but Error-Prone";
    } else {
      paceCategory = "Needs Foundational Review";
    }
  }

  const efficiencyMatrix = {
    paceCategory,
    accuracy: roundedAccuracy,
    speedPerQuestion: Number(speedPerQuestion.toFixed(2)),
    efficiencyScore:
      speedPerQuestion > 0
        ? Number(((overallAccuracy / speedPerQuestion) * 10).toFixed(1))
        : 0,
  };

  return {
    period: normalizedPeriod,
    totalTests: testCount,
    testCount,
    avgScore: roundedAvgScore,
    averageScore: roundedAvgScore,
    avgAccuracy: roundedAccuracy,
    overallAccuracy: roundedAccuracy,
    speedPerQuestion: Number(speedPerQuestion.toFixed(2)),
    totalQuestions,
    totalAttempted,
    rank: rank ?? null,
    subjectWise,
    topicMasteryRadar,
    efficiencyMatrix,
    summary: {
      period: normalizedPeriod,
      testCount,
      totalTests: testCount,
      averageScore: roundedAvgScore,
      avgScore: roundedAvgScore,
      overallAccuracy: roundedAccuracy,
      avgAccuracy: roundedAccuracy,
      speedPerQuestion: Number(speedPerQuestion.toFixed(2)),
      totalQuestions,
      totalAttempted,
      rank: rank ?? null,
      paceCategory,
    },
    trends: performanceTrend,
    weakTopics,
  };
};

export const getQuestionAnalytics = async ({
  testId = null,
  subject = null,
  topic = null,
  limit = 500,
} = {}) => {
  let queryStr = `SELECT id, question_text, question_text_hi, options, options_hi, correct_answer, correct_option, explanation, explanation_hi, marks, negative_marks, difficulty, question_type, category, sub_category_id, tags, status, is_active, is_practice, question_number, test_id, series_id, section_id, subject, subject_id, chapter_id, topic_id, topic, quiz_id, study_material_id, image_asset_id, image_url, passage_id, created_by, category_id, external_question_id, language, solution_image_url, source, imported_from, is_deleted, deleted_by, deleted_at, created_at, updated_at FROM questions WHERE is_active = true`;
  const params = [];
  if (testId) {
    params.push(String(testId), Number(testId) || -1);
    queryStr += ` AND (test_id = $1 OR "testId" = $1 OR test_id = $2 OR "testId" = $2)`;
  }
  const result = await pool.query(queryStr, params);
  const questions = result.rows.map((r) => dbHelpers.toCamel(r));

  const filteredQuestions = questions.filter((question) => {
    if (
      subject &&
      String(question.subject || "").toLowerCase() !==
        String(subject).toLowerCase()
    )
      return false;
    const derivedTopic = getQuestionTopic(question);
    if (
      topic &&
      String(derivedTopic).toLowerCase() !== String(topic).toLowerCase()
    )
      return false;
    return true;
  });

  const attemptsResult = await pool.query(
    `SELECT id, user_id, test_id, series_id, status, score, total_marks, time_taken, is_completed, is_reattempt, is_active, started_at, submitted_at, completed_at, last_activity, last_question_id, marked_for_review, question_results, solutions, section_scores, section_times, section_timers, percentile, rank, attempted, incorrect, skipped, created_at, updated_at FROM attempts WHERE (is_completed = true OR status ILIKE 'completed' OR status ILIKE 'submitted') AND LOWER(COALESCE(status, '')) NOT IN ('abandoned', 'expired', 'revoked')`,
  );
  const completed = attemptsResult.rows.map((r) => dbHelpers.toCamel(r));

  const statsByQuestion = new Map();
  filteredQuestions.forEach((question) => {
    statsByQuestion.set(String(getQuestionId(question)), {
      questionId: getQuestionId(question),
      questionText:
        question.questionText || question.question_text || question.text || "",
      subject: question.subject || "General",
      topic: getQuestionTopic(question),
      attemptCount: 0,
      correctCount: 0,
      wrongCount: 0,
    });
  });

  const questionById = new Map();
  filteredQuestions.forEach((item) => {
    const qid = getQuestionId(item);
    if (qid !== undefined && qid !== null) questionById.set(String(qid), item);
  });

  completed.forEach((attempt) => {
    const answers = Array.isArray(attempt.answers) ? attempt.answers : [];
    answers.forEach((answer) => {
      const key = String(answer?.questionId);
      const stats = statsByQuestion.get(key);
      if (!stats) return;

      const question = questionById.get(key);
      if (!question) return;

      stats.attemptCount += 1;
      const selected = normalizeOption(answer?.selectedOption);
      const correct = getCorrectOption(question);
      if (selected !== null && selected === correct) {
        stats.correctCount += 1;
      } else if (selected !== null) {
        stats.wrongCount += 1;
      }
    });
  });

  return Array.from(statsByQuestion.values())
    .map((item) => {
      const accuracy =
        item.attemptCount > 0
          ? (item.correctCount / item.attemptCount) * 100
          : 0;
      return {
        ...item,
        accuracy: Number(accuracy.toFixed(2)),
        attemptRate: Number(item.attemptCount.toFixed(2)),
        difficultyScore: Number((100 - accuracy).toFixed(2)),
      };
    })
    .sort((a, b) => b.attemptCount - a.attemptCount)
    .slice(0, limit);
};

export const getStudyStreak = async (userId) => {
  const result = await pool.query(
    "SELECT user_id, current_streak, best_streak, total_active_days, last_active_date FROM study_streaks WHERE user_id = $1 LIMIT 1",
    [userId],
  );
  const row = result.rows[0];
  if (!row) {
    return {
      currentStreak: 0,
      bestStreak: 0,
      totalActiveDays: 0,
      lastActiveDate: null,
    };
  }

  return {
    currentStreak: safeNumber(row.current_streak),
    bestStreak: safeNumber(row.best_streak),
    totalActiveDays: safeNumber(row.total_active_days),
    lastActiveDate: row.last_active_date,
  };
};

export const calculateUserRank = async (userId, _userAvgScore) => {
  try {
    const result = await pool.query(
      `
      WITH UserAverages AS (
        SELECT user_id as uid, AVG(score::numeric) as avg_score
        FROM attempts
        WHERE (is_completed = true OR status ILIKE 'completed' OR status ILIKE 'submitted')
          AND is_deleted IS NOT TRUE
          AND score IS NOT NULL
          AND LOWER(COALESCE(status, '')) NOT IN ('abandoned', 'expired', 'revoked')
        GROUP BY user_id
      ),
      RankedUsers AS (
        SELECT uid, avg_score, RANK() OVER (ORDER BY avg_score DESC) as rank
        FROM UserAverages
      )
      SELECT rank FROM RankedUsers WHERE uid::text = $1
    `,
      [String(userId)],
    );

    if (result.rows.length > 0) {
      return parseInt(result.rows[0].rank);
    }

    return null;
  } catch (error) {
    logger.error("Error calculating rank:", error);
    return null;
  }
};

export const getTopPerformers = async (limit = 10, filter = {}) => {
  try {
    let seriesFilter = "";
    const params = [];
    if (filter.seriesId) {
      const parsedSeriesId = Number.parseInt(filter.seriesId, 10);
      if (!Number.isNaN(parsedSeriesId)) {
        params.push(parsedSeriesId);
        seriesFilter = `AND a.series_id = $${params.length}`;
      } else {
        params.push(String(filter.seriesId));
        seriesFilter = `AND a.series_id::text = $${params.length}`;
      }
    }
    params.push(Math.max(1, Math.min(50, Number(limit) || 10)));
    const limitIndex = params.length;

    const result = await pool.query(
      `
      SELECT 
        a.user_id as uid, 
        COUNT(*) as tests_attempted, 
        SUM(a.score::numeric) as total_score,
        COALESCE(u.name, u.email, 'Aspirant') as user_name,
        u.email as user_email
      FROM attempts a
      LEFT JOIN users u ON u.id = a.user_id
      WHERE (a.is_completed = true OR a.status IN ('completed', 'submitted'))
        AND LOWER(COALESCE(a.status, '')) NOT IN ('abandoned', 'expired', 'revoked')
        AND COALESCE(to_jsonb(u)->'privacy'->>'showOnLeaderboard', 'true') <> 'false'
      ${seriesFilter}
      GROUP BY a.user_id, u.name, u.email
      ORDER BY tests_attempted DESC, (SUM(a.score::numeric) / COUNT(*)) DESC
      LIMIT $${limitIndex}
    `,
      params,
    );

    if (result.rows.length === 0) return [];

    const formatSafeName = (name, email) => {
      const raw = (name || email?.split("@")[0] || "Aspirant").trim();
      const parts = raw.split(/\s+/);
      if (parts.length > 1) {
        return `${parts[0]} ${parts[1].charAt(0).toUpperCase()}.`;
      }
      if (raw.length > 3) {
        return `${raw.slice(0, 3)}***`;
      }
      return raw || "Aspirant";
    };

    return result.rows.map((r, index) => {
      const safeName = formatSafeName(r.user_name, r.user_email);
      const attemptsCount = parseInt(r.tests_attempted, 10) || 0;
      const totalScore = parseFloat(r.total_score) || 0;
      return {
        id: `rank-${index + 1}`,
        name: safeName,
        testsAttempted: attemptsCount,
        avgScore:
          attemptsCount > 0 ? Math.round(totalScore / attemptsCount) : 0,
        avatar: safeName.charAt(0).toUpperCase() || "A",
      };
    });
  } catch (error) {
    logger.error("Error getting top performers:", error);
    return [];
  }
};

const resolveTopicName = async (topic) => {
  if (topic === null || topic === undefined || topic === "") return null;
  const isNumeric =
    typeof topic === "number" || /^-?[0-9]+$/.test(String(topic).trim());
  if (!isNumeric) return topic;
  const r = await pool.query(
    `SELECT name FROM subject_topics WHERE id = $1 LIMIT 1`,
    [Number(topic)],
  );
  return r.rows[0]?.name ?? topic;
};

const resolveSubjectName = async (subject) => {
  if (subject === null || subject === undefined || subject === "") return null;
  const isNumeric =
    typeof subject === "number" || /^-?[0-9]+$/.test(String(subject).trim());
  if (!isNumeric) return subject;
  const r = await pool.query(
    `SELECT name FROM subjects WHERE id = $1 LIMIT 1`,
    [Number(subject)],
  );
  return r.rows[0]?.name ?? subject;
};

/**
 * Bridge a completed Practice Lab session into the analytics pipeline so that
 * streaks, weak-area detection, the recommendation engine, and the SRS
 * revision queue also reflect practice activity. Previously only test
 * submissions fed these systems, leaving practice-only users with no durable
 * progress, no weak-area signal, and no spaced-repetition scheduling.
 *
 * Failures here are non-fatal: a practice session completion must still succeed
 * even if analytics enrichment is temporarily unavailable.
 */
export const recordPracticeAnalytics = async (
  userId,
  sessionId,
  { topic, subject } = {},
) => {
  try {
    // Resolve numeric IDs to display names so user_topic_stats.topic/subject
    // hold names (weak-area detection joins on LOWER(name) = LOWER(topic)).
    const resolvedTopic = await resolveTopicName(topic);
    const resolvedSubject = await resolveSubjectName(subject);

    // 1. Study streak (dashboard reads study_streaks, not orphaned practice_streaks)
    await updateStudyStreak(userId);

    // 2. Aggregate this session's answers into user_topic_stats so weak-area
    //    detection and recommendations pick up practice performance.
    if (resolvedTopic) {
      const agg = await pool.query(
        `SELECT
           COUNT(*) FILTER (WHERE is_correct) AS correct,
           COUNT(*) FILTER (WHERE NOT is_correct AND NOT is_skipped) AS wrong,
           COUNT(*) FILTER (WHERE is_skipped) AS skipped,
           COUNT(*) AS total,
           COALESCE(SUM(time_taken_sec), 0) AS time_spent_seconds
         FROM practice_answers
         WHERE user_id = $1 AND session_id = $2`,
        [userId, sessionId],
      );
      const a = agg.rows[0];
      const attempts = parseInt(a.total, 10) || 0;
      if (attempts > 0) {
        const correct = parseInt(a.correct, 10) || 0;
        const wrong = parseInt(a.wrong, 10) || 0;
        const unattempted = parseInt(a.skipped, 10) || 0;
        const timeSpentSeconds = parseInt(a.time_spent_seconds, 10) || 0;
        const accuracy = attempts > 0 ? (correct / attempts) * 100 : 0;
        await pool.query(
          `INSERT INTO user_topic_stats
             (user_id, topic, subject, total_attempts, correct_answers, wrong_answers, unattempted_answers, total_time_spent_seconds, accuracy, last_attempted_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW(), NOW())
           ON CONFLICT (user_id, topic)
           DO UPDATE SET
             subject = EXCLUDED.subject,
             total_attempts = user_topic_stats.total_attempts + EXCLUDED.total_attempts,
             correct_answers = user_topic_stats.correct_answers + EXCLUDED.correct_answers,
             wrong_answers = user_topic_stats.wrong_answers + EXCLUDED.wrong_answers,
             unattempted_answers = user_topic_stats.unattempted_answers + EXCLUDED.unattempted_answers,
             total_time_spent_seconds = user_topic_stats.total_time_spent_seconds + EXCLUDED.total_time_spent_seconds,
             accuracy = ROUND(((user_topic_stats.correct_answers + EXCLUDED.correct_answers)::numeric /
               NULLIF((user_topic_stats.total_attempts + EXCLUDED.total_attempts), 0)::numeric) * 100, 2),
             last_attempted_at = EXCLUDED.last_attempted_at,
             updated_at = NOW()`,
          [
            userId,
            resolvedTopic,
            resolvedSubject || null,
            attempts,
            correct,
            wrong,
            unattempted,
            timeSpentSeconds,
            accuracy,
          ],
        );
      }
    }

    // 3. Enqueue wrong (non-skipped) answers into the spaced-repetition queue.
    const wrong = await pool.query(
      `SELECT DISTINCT question_id FROM practice_answers
       WHERE user_id = $1 AND session_id = $2 AND is_correct = false AND is_skipped = false`,
      [userId, sessionId],
    );
    if (wrong.rows.length > 0) {
      const baseDate = new Date();
      const questionIds = [];
      const scheduleDays = [];
      const dueAts = [];
      const priorities = [];
      for (const row of wrong.rows) {
        for (const day of REVISION_SCHEDULE_DAYS) {
          questionIds.push(row.question_id);
          scheduleDays.push(day);
          dueAts.push(addDays(baseDate, day).toISOString());
          priorities.push(day <= 3 ? 2 : 1);
        }
      }
      await pool.query(
        `INSERT INTO revision_queue
           (user_id, question_id, source_attempt_id, schedule_day, due_at, status, priority, metadata, created_at, updated_at)
         SELECT $1, t.question_id, NULL, t.schedule_day, t.due_at::timestamptz, 'pending', t.priority, '{}'::jsonb, NOW(), NOW()
         FROM unnest($2::int[], $3::int[], $4::text[], $5::int[])
           AS t(question_id, schedule_day, due_at, priority)
         ON CONFLICT (user_id, question_id, schedule_day) WHERE source_attempt_id IS NULL
         DO UPDATE SET
           due_at = EXCLUDED.due_at,
           status = 'pending',
           priority = EXCLUDED.priority,
           updated_at = NOW()`,
        [userId, questionIds, scheduleDays, dueAts, priorities],
      );
    }
  } catch (err) {
    logger.error("recordPracticeAnalytics failed (non-fatal):", err);
  }
};

export const analyticsService = {
  processTestSubmissionAnalytics,
  getUserWeakTopics,
  getUserPerformanceAnalytics,
  getQuestionAnalytics,
  getStudyStreak,
  updateStudyStreak,
  recordPracticeAnalytics,
  calculateUserRank,
  getTopPerformers,
};

export default analyticsService;
