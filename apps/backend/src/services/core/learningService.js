import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import analyticsService from "./analyticsService.js";
import { idsMatch, safeNumber } from "./common.js";

const normalizeOption = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?[0-9]+$/.test(value.trim()))
    return Number(value);
  return value;
};

const getCorrectOption = (question) =>
  normalizeOption(
    question?.correctAnswer ??
      question?.correctOption ??
      question?.correct_option ??
      question?.correct,
  );

const buildQuestionMap = async (
  cachedMap = null,
  questionIds = null,
  columns = null,
) => {
  if (cachedMap instanceof Map) return cachedMap;
  const map = new Map();
  let questions;
  if (Array.isArray(questionIds)) {
    const uniqueIds = [
      ...new Set(
        questionIds
          .filter((id) => id !== undefined && id !== null && id !== "")
          .map((id) =>
            typeof id === "string" && /^[0-9]+$/.test(id.trim())
              ? parseInt(id.trim(), 10)
              : id,
          ),
      ),
    ];
    if (uniqueIds.length === 0) return map;
    questions = await dbHelpers.find(
      "questions",
      { id: { $in: uniqueIds }, isActive: true },
      uniqueIds.length,
      null,
      columns,
    );
  } else {
    questions = await dbHelpers.find(
      "questions",
      { isActive: true },
      null,
      null,
      columns,
    );
  }
  for (const question of questions) {
    const id = question.id || question._id;
    if (id !== undefined && id !== null) map.set(String(id), question);
  }
  return map;
};

export const getWrongQuestionBank = async (
  userId,
  { testId = null, limit = 200 } = {},
) => {
  const wrongRows = await dbHelpers.find("wrongQuestions", {
    userId,
    isActive: true,
  });
  const filtered = wrongRows
    .filter((row) =>
      testId ? idsMatch(row.testId || row.test_id, testId) : true,
    )
    .sort(
      (a, b) =>
        new Date(b.lastSeenAt || b.updatedAt || b.createdAt || 0) -
        new Date(a.lastSeenAt || a.updatedAt || a.createdAt || 0),
    )
    .slice(0, limit);

  const questionMap = await buildQuestionMap(
    null,
    filtered.map((row) => row.questionId || row.question_id),
  );
  return filtered.map((row) => {
    const question = questionMap.get(String(row.questionId || row.question_id));
    return {
      id: row.id || row._id,
      wrongCount: safeNumber(row.wrongCount || row.wrong_count, 1),
      lastSeenAt: row.lastSeenAt || row.last_seen_at,
      question,
    };
  });
};

export const getRevisionQueue = async (
  userId,
  { dueOnly = false, limit = 200 } = {},
) => {
  const queueRows = await dbHelpers.find("revisionQueue", { userId });
  const now = Date.now();
  const filtered = queueRows
    .filter((row) => {
      const status = String(row.status || "pending").toLowerCase();
      if (status !== "pending") return false;
      if (!dueOnly) return true;
      return new Date(row.dueAt || row.due_at || 0).getTime() <= now;
    })
    .sort(
      (a, b) =>
        new Date(a.dueAt || a.due_at || 0) - new Date(b.dueAt || b.due_at || 0),
    );

  // Dedupe: at most one pending row per question (keep the earliest due) so
  // the 4 pre-inserted SRS rows never surface the same question 4 times.
  const deduped = [];
  const seen = new Set();
  for (const row of filtered) {
    const key = String(row.questionId || row.question_id);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }

  const page = deduped.slice(0, limit);
  const questionMap = await buildQuestionMap(
    null,
    page.map((row) => row.questionId || row.question_id),
  );
  return page.map((row) => ({
    id: row.id || row._id,
    dueAt: row.dueAt || row.due_at,
    scheduleDay: safeNumber(row.scheduleDay || row.schedule_day),
    priority: safeNumber(row.priority),
    sourceAttemptId: row.sourceAttemptId || row.source_attempt_id,
    question:
      questionMap.get(String(row.questionId || row.question_id)) || null,
  }));
};

export const completeRevisionItem = async (
  userId,
  revisionId,
  { isCorrect = true } = {},
) => {
  const revisionRow = await dbHelpers.findById("revisionQueue", revisionId);
  if (!revisionRow) {
    return { success: false, reason: "not_found" };
  }
  if (!idsMatch(revisionRow.userId || revisionRow.user_id, userId)) {
    return { success: false, reason: "unauthorized" };
  }

  const completedAt = new Date().toISOString();
  const updated = await dbHelpers.updateById("revisionQueue", revisionId, {
    status: "completed",
    completedAt,
    updatedAt: completedAt,
  });

  // Clear the other pending rows for this question (pre-inserted SRS
  // day 1/3/7/14 rows) so the question never resurfaces as duplicates.
  await pool.query(
    `UPDATE revision_queue SET status = 'completed', completed_at = $1, updated_at = $1
     WHERE user_id = $2 AND question_id = $3 AND status = 'pending' AND id <> $4`,
    [
      completedAt,
      userId,
      revisionRow.questionId || revisionRow.question_id,
      revisionId,
    ],
  );

  // If still wrong during revision, create a follow-up 3-day reminder.
  if (!isCorrect) {
    const followUpDueAt = new Date();
    followUpDueAt.setDate(followUpDueAt.getDate() + 3);

    await pool.query(
      `
      INSERT INTO revision_queue
        (user_id, question_id, source_attempt_id, schedule_day, due_at, status, priority, metadata, created_at, updated_at)
      VALUES
        ($1, $2, $3, 3, $4, 'pending', 2, '{"source":"follow_up"}'::jsonb, NOW(), NOW())
      ON CONFLICT (user_id, question_id, source_attempt_id, schedule_day)
      DO UPDATE SET
        due_at = EXCLUDED.due_at,
        status = 'pending',
        priority = 2,
        updated_at = NOW()
      `,
      [
        revisionRow.userId || revisionRow.user_id,
        revisionRow.questionId || revisionRow.question_id,
        revisionRow.sourceAttemptId || revisionRow.source_attempt_id,
        followUpDueAt.toISOString(),
      ],
    );
  }

  await analyticsService.updateStudyStreak(userId);

  return { success: true, item: updated };
};

const getOrCreateDailyQuiz = async (date = new Date()) => {
  const dateStr = date.toISOString().slice(0, 10);
  const existing = await pool.query(
    "SELECT id, title, quiz_date, questions, is_active, created_at, updated_at FROM daily_quizzes WHERE quiz_date = $1 LIMIT 1",
    [dateStr],
  );
  if (existing.rows[0]) {
    return existing.rows[0];
  }

  const selectedResult = await pool.query(
    `SELECT id FROM questions WHERE is_active = true ORDER BY random() LIMIT 10`,
  );
  const selected = selectedResult.rows;

  // Atomic insert — ON CONFLICT DO NOTHING prevents two concurrent requests
  // from both creating a quiz for the same date (unique constraint violation).
  // If a concurrent request wins the race, we just re-read.
  const inserted = await pool.query(
    `
    INSERT INTO daily_quizzes (quiz_date, title, total_questions, metadata, is_active, created_at)
    VALUES ($1, $2, $3, '{}'::jsonb, true, NOW())
    ON CONFLICT (quiz_date) DO NOTHING
    RETURNING *
    `,
    [dateStr, `Daily Quiz - ${dateStr}`, selected.length],
  );

  // If the insert was a no-op (concurrent request won), re-read
  const quiz =
    inserted.rows[0] ||
    (
      await pool.query("SELECT * FROM daily_quizzes WHERE quiz_date = $1", [
        dateStr,
      ])
    ).rows[0];

  if (!quiz) {
    throw new Error("Failed to create or retrieve daily quiz");
  }

  let position = 1;
  for (const question of selected) {
    await pool.query(
      `
      INSERT INTO daily_quiz_questions (quiz_id, question_id, position, created_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (quiz_id, question_id) DO NOTHING
      `,
      [quiz.id, question.id || question._id, position],
    );
    position += 1;
  }

  return quiz;
};

export const getDailyQuizForUser = async (userId, date = new Date()) => {
  const quiz = await getOrCreateDailyQuiz(date);
  const questionsResult = await pool.query(
    `
    SELECT dq.question_id, dq.position
    FROM daily_quiz_questions dq
    WHERE dq.quiz_id = $1
    ORDER BY dq.position ASC
    `,
    [quiz.id],
  );

  const questionMap = await buildQuestionMap(
    null,
    questionsResult.rows.map((row) => row.question_id),
    ["id", "question_text", "options", "section", "subject"],
  );
  const questions = questionsResult.rows
    .map((row) => questionMap.get(String(row.question_id)))
    .filter(Boolean)
    .map((question) => ({
      id: question.id || question._id,
      questionText:
        question.questionText || question.question_text || question.text || "",
      options: question.options || [],
      section: question.section || question.subject || "General",
      subject: question.subject || "General",
    }));

  const existingAttempt = await pool.query(
    "SELECT id, score, accuracy, submitted_at FROM daily_quiz_attempts WHERE quiz_id = $1 AND user_id = $2 LIMIT 1",
    [quiz.id, userId],
  );

  return {
    quiz: {
      id: quiz.id,
      date: quiz.quiz_date,
      title: quiz.title,
      totalQuestions: safeNumber(quiz.total_questions),
      alreadySubmitted: Boolean(existingAttempt.rows[0]),
      previousResult: existingAttempt.rows[0] || null,
    },
    questions,
  };
};

export const submitDailyQuiz = async (userId, quizId, answers = []) => {
  const quizQuestions = await pool.query(
    "SELECT question_id FROM daily_quiz_questions WHERE quiz_id = $1",
    [quizId],
  );
  const questionIds = quizQuestions.rows.map((row) => row.question_id);
  if (questionIds.length === 0) {
    return { success: false, reason: "quiz_not_found" };
  }

  const questionMap = await buildQuestionMap(null, questionIds, [
    "id",
    "correct_answer",
    "correct_option",
  ]);
  let correct = 0;
  let attempted = 0;

  const normalizedAnswers = Array.isArray(answers) ? answers : [];
  normalizedAnswers.forEach((entry) => {
    const question = questionMap.get(String(entry?.questionId));
    if (!question) return;
    const selectedOption = normalizeOption(entry?.selectedOption);
    if (selectedOption === null) return;
    attempted += 1;
    if (selectedOption === getCorrectOption(question)) {
      correct += 1;
    }
  });

  const totalQuestions = questionIds.length;
  const accuracy = totalQuestions > 0 ? (correct / totalQuestions) * 100 : 0;
  const score = correct;

  const { upsert, streak } = await dbHelpers.withTransaction(async (client) => {
    const upsert = await client.query(
      `
      INSERT INTO daily_quiz_attempts
        (quiz_id, user_id, answers, score, accuracy, submitted_at, created_at, updated_at)
      VALUES
        ($1, $2, $3::jsonb, $4, $5, NOW(), NOW(), NOW())
      ON CONFLICT (quiz_id, user_id)
      DO UPDATE SET
        answers = EXCLUDED.answers,
        score = EXCLUDED.score,
        accuracy = EXCLUDED.accuracy,
        submitted_at = NOW(),
        updated_at = NOW()
      RETURNING *
      `,
      [quizId, userId, JSON.stringify(normalizedAnswers), score, accuracy],
    );

    const streak = await analyticsService.updateStudyStreak(
      userId,
      new Date(),
      client,
    );

    return { upsert, streak };
  });

  return {
    success: true,
    result: {
      ...upsert.rows[0],
      totalQuestions,
      correct,
      attempted,
      streak,
    },
  };
};

export const learningService = {
  getWrongQuestionBank,
  getRevisionQueue,
  completeRevisionItem,
  getDailyQuizForUser,
  submitDailyQuiz,
};

export default learningService;
