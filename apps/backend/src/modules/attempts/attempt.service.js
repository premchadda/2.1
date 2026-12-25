import { AttemptRepository } from "./attempt.repository.js";
import { isAdaptiveAttempt } from "./attemptMode.js";
import { assertMutableAttempt as assertAttemptOpen } from "./attemptGuards.js";
import { TestRepository } from "../tests/test.repository.js";
import { emitDomainEvent } from "../../infrastructure/events/eventBus.js";
import { pool } from "../../infrastructure/database/postgres-helpers.js";
import logger from "../../infrastructure/logger/logger.js";
import {
  resolveQuestionMarks,
  scoreQuestionAnswer,
  getQuestionResponseType,
  getQuestionType,
  getStoredResponseKey,
  normalizeScorerOption,
} from "../../shared/utils/scoreAttempt.js";
import { getQuestionCorrectOptionIds } from "../questions/questionOptionIdentity.js";
import {
  MAX_CUMULATIVE_PAUSE_SECONDS,
  computeAttemptResumeTiming,
  computeServerRemainingTime,
} from "./attemptResumeTiming.js";

const repo = new AttemptRepository();
const testRepo = new TestRepository();

// PostgreSQL attempts stores whole seconds in time_spent, not time_taken.
const normalizeTimeSpent = (value) => {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 2147483647) {
    throw Object.assign(new Error("Invalid elapsed time"), { statusCode: 400 });
  }
  return Math.floor(seconds);
};

const ATTEMPT_LIMITS = {
  FREE_MAX: 3,
};

const resolveTestNegativeMarking = (test) => {
  if (!test || typeof test !== "object") return undefined;
  const primary =
    test.negativeMarking !== undefined && test.negativeMarking !== null
      ? test.negativeMarking
      : test.negative_marking;
  if (primary === false) return 0;
  if (
    primary !== undefined &&
    primary !== null &&
    typeof primary !== "boolean" &&
    String(primary).trim() !== ""
  ) {
    const num = Number(primary);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  const fallback =
    test.negativeMarks !== undefined && test.negativeMarks !== null
      ? test.negativeMarks
      : test.negative_marks;
  if (
    fallback !== undefined &&
    fallback !== null &&
    typeof fallback !== "boolean" &&
    String(fallback).trim() !== ""
  ) {
    const num = Number(fallback);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  return undefined;
};

function assertStandardAttempt(attempt) {
  if (isAdaptiveAttempt(attempt)) {
    throw Object.assign(
      new Error("Adaptive sessions must use the adaptive assessment endpoints"),
      {
        statusCode: 409,
        code: "ADAPTIVE_ATTEMPT",
      },
    );
  }
}

async function assertMutableAttempt(attempt, { checkLivePause = false } = {}) {
  assertStandardAttempt(attempt);
  // Canonical closed/expired guard shared with sync replay and the managed
  // sub-router (attemptGuards.js).
  assertAttemptOpen(attempt);
  if (checkLivePause) {
    const tId = attempt.testId || attempt.test_id;
    if (tId) {
      const test = await testRepo.findByIdentifier(tId).catch(() => null);
      if (
        test &&
        (test.isLive ||
          test.is_live ||
          test.type === "live-tests" ||
          test.type === "live" ||
          test.testType === "live-tests" ||
          test.testType === "live")
      ) {
        throw Object.assign(new Error("Live tests cannot be paused"), {
          statusCode: 403,
        });
      }
    }
  }
}

const parseAttemptMetadata = (value) => {
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
};

// Serializes the legacy managed routes against canonical submit/close writes.
// The ownership and closed-state checks are performed on the locked row.
async function withOwnedMutableAttempt(
  userId,
  attemptId,
  mutate,
  options = {},
) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT id, user_id, test_id, status, is_completed, expires_at,
              answers, marked_for_review, section_times, metadata, paused_at,
              duration, started_at, start_time, remaining_time_seconds
         FROM attempts WHERE id = $1 FOR UPDATE`,
      [attemptId],
    );
    const attempt = rows[0];
    if (!attempt || String(attempt.user_id) !== String(userId)) {
      throw new Error("Attempt not found");
    }
    await assertMutableAttempt(attempt, options);
    const result = await mutate(attempt, client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export const attemptService = {
  async start(userId, testId) {
    const test = await testRepo.findByIdentifier(testId);
    if (!test) throw new Error("Test not found");

    const existing = await repo.findActiveByUserAndTest(userId, test.id);
    if (existing) {
      assertStandardAttempt(existing);
      return { attempt: existing, resumed: true };
    }

    const attemptCount = await repo.countByUserAndTest(userId, test.id);
    if (attemptCount >= ATTEMPT_LIMITS.FREE_MAX) {
      throw new Error(
        "Attempt limit reached. Upgrade to Pro for unlimited attempts.",
      );
    }

    const questions = await testRepo.getQuestions(test.id);
    const attempt = await repo.insert({
      userId,
      testId: test.id,
      seriesId: test.seriesId || test.series_id,
      status: "in_progress",
      isCompleted: false,
      questions: questions.map((q) => q.id),
      answers: [],
      totalMarks: test.totalMarks || test.total_marks,
      totalQuestions: questions.length,
      startedAt: new Date().toISOString(),
    });

    // Analytics emit is best-effort — a queue outage must never fail start().
    try {
      await emitDomainEvent("test_started", {
        source: "attempt.service",
        userId,
        testId: test.id,
        attemptId: attempt.id,
      });
    } catch (err) {
      logger.warn(
        `[attempt.service] analytics.test-started enqueue failed (non-fatal): ${err.message}`,
      );
    }

    return { attempt, resumed: false };
  },

  async saveProgress(userId, attemptId, data) {
    return withOwnedMutableAttempt(
      userId,
      attemptId,
      async (attempt, client) => {
        const patch = {
          answers: data.answers ?? attempt.answers,
          markedForReview: data.markedForReview ?? attempt.marked_for_review,
          sectionTimes: data.sectionTimers ?? attempt.section_times,
        };
        if (data.timeSpent != null) {
          patch.timeSpent = normalizeTimeSpent(data.timeSpent);
        }
        await repo.update(attemptId, patch, client);

        if (data.answers) {
          // Keep the answer replacement and attempt update atomic. A failed
          // insert must never leave the saved attempt without its prior answers.
          await repo.saveAnswers(attemptId, data.answers, client);
        }
      },
    );
  },

  async pause(userId, attemptId) {
    return withOwnedMutableAttempt(
      userId,
      attemptId,
      (attempt, client) => {
        const meta = parseAttemptMetadata(attempt.metadata);
        const priorPause =
          Number(meta.cumulativePauseDuration ?? meta.pausedSeconds ?? 0) || 0;
        if (priorPause >= MAX_CUMULATIVE_PAUSE_SECONDS) {
          throw Object.assign(
            new Error("Maximum cumulative pause duration reached"),
            {
              statusCode: 400,
              code: "MAX_PAUSE_LIMIT_EXCEEDED",
            },
          );
        }
        const now = Date.now();
        const previousPauseMs =
          attempt.status === "paused" && attempt.paused_at
            ? new Date(attempt.paused_at).getTime()
            : NaN;
        const pausedAtMs = Number.isFinite(previousPauseMs)
          ? previousPauseMs
          : now;
        const remaining = computeServerRemainingTime(attempt, meta, pausedAtMs);
        return repo.update(
          attemptId,
          {
            status: "paused",
            pausedAt: new Date(pausedAtMs).toISOString(),
            ...(remaining !== null ? { remainingTimeSeconds: remaining } : {}),
          },
          client,
        );
      },
      { checkLivePause: true },
    );
  },

  async resume(userId, attemptId) {
    return withOwnedMutableAttempt(userId, attemptId, (attempt, client) => {
      const { nextMeta, remainingTime, serverNow } = computeAttemptResumeTiming(
        attempt,
        parseAttemptMetadata(attempt.metadata),
      );
      return repo.update(
        attemptId,
        {
          status: "in_progress",
          pausedAt: null,
          ...(attempt.status === "paused" ? { resumedAt: serverNow } : {}),
          metadata: nextMeta,
          ...(remainingTime !== null
            ? { remainingTimeSeconds: remainingTime }
            : {}),
        },
        client,
      );
    });
  },

  async submit(userId, testId, data) {
    const {
      answers = [],
      timeSpent,
      attemptId,
      markedForReview,
      sectionTimers,
    } = data;

    const test = await testRepo.findByIdentifier(testId);
    if (!test) throw new Error("Test not found");

    const questions = await testRepo.getQuestions(test.id);
    const totalQuestions = questions.length;
    const rawTestTotalMarks = Number(test.totalMarks ?? test.total_marks);
    const hasExplicitTestTotalMarks =
      Number.isFinite(rawTestTotalMarks) && rawTestTotalMarks > 0;
    let totalMarks;
    let hasAnyQuestionMarks = false;
    if (hasExplicitTestTotalMarks) {
      totalMarks = rawTestTotalMarks;
    } else if (totalQuestions > 0) {
      let sum = 0;
      for (const q of questions) {
        const qm =
          q.marks ??
          q.junctionMarks ??
          q.junction_marks ??
          q.positiveMarks ??
          q.positive_marks;
        if (qm !== undefined && qm !== null && String(qm).trim() !== "") {
          const num = Number(qm);
          if (Number.isFinite(num) && num >= 0) {
            hasAnyQuestionMarks = true;
            sum += num;
            continue;
          }
        }
        sum += 2;
      }
      totalMarks = hasAnyQuestionMarks ? sum : totalQuestions * 2;
    } else {
      totalMarks = 0;
    }
    const fallbackMarksPerQ =
      totalQuestions > 0
        ? totalMarks > 0
          ? totalMarks / totalQuestions
          : hasAnyQuestionMarks
            ? 0
            : 2
        : 2;
    const testNegRaw = resolveTestNegativeMarking(test);

    const answerById = new Map();
    const answerByIndex = new Map();
    for (const a of answers) {
      if (!a || typeof a !== "object") continue;
      const hasQid =
        a.questionId !== undefined &&
        a.questionId !== null &&
        a.questionId !== "";
      if (hasQid) {
        answerById.set(String(a.questionId), a);
      } else if (a.questionIndex !== undefined && a.questionIndex !== null) {
        const idx = Number(a.questionIndex);
        if (Number.isInteger(idx) && idx >= 0) {
          answerByIndex.set(idx, a);
        }
      }
    }

    let correct = 0,
      wrong = 0,
      unattempted = 0,
      totalScore = 0;
    const evaluatedAnswers = [];

    for (let qIdx = 0; qIdx < questions.length; qIdx++) {
      const question = questions[qIdx];
      const answer =
        answerById.get(String(question.id)) ?? answerByIndex.get(qIdx);
      const rawSelected =
        answer?.selectedOption !== undefined
          ? answer.selectedOption
          : answer?.answer;
      const selectedOption =
        getQuestionResponseType(question) === "choice"
          ? normalizeScorerOption(rawSelected)
          : (rawSelected ?? null);

      let rawCorrect =
        getStoredResponseKey(question) ??
        question.correct_option ??
        question.correctOption ??
        question.correct_answer ??
        question.correct;

      if (
        (rawCorrect === undefined ||
          rawCorrect === null ||
          rawCorrect === "") &&
        Array.isArray(question.options)
      ) {
        const correctIndices = question.options
          .map((opt, idx) =>
            opt?.isCorrect || opt?.is_correct || opt?.correct ? idx : -1,
          )
          .filter((idx) => idx >= 0);
        if (correctIndices.length > 0) {
          rawCorrect =
            correctIndices.length === 1 ? correctIndices[0] : correctIndices;
        }
      }
      const correctOption = rawCorrect;

      const { positive: qMarks, negative: qNegMarks } = resolveQuestionMarks(
        question,
        {
          marksPerQuestion: fallbackMarksPerQ,
          negativeMarking: testNegRaw,
        },
      );
      const questionType = getQuestionType(question);

      const selectedOptionIds = Array.isArray(answer?.selectedOptionIds)
        ? answer.selectedOptionIds
        : typeof answer?.selectedOptionId === "string"
          ? [answer.selectedOptionId]
          : undefined;
      const correctOptionIds =
        getQuestionResponseType(question) === "choice"
          ? getQuestionCorrectOptionIds(question)
          : undefined;

      const scored = scoreQuestionAnswer({
        question,
        selectedOption,
        correctOption,
        selectedOptionIds,
        correctOptionIds,
        positive: qMarks,
        negative: qNegMarks,
        allowPartial: ["msq", "multi_correct", "multiple_correct"].includes(
          questionType,
        ),
      });

      const isCorrect = scored.isCorrect;
      const isWrong = scored.isWrong;
      const isPartial = Boolean(scored.isPartial);
      correct += scored.correct;
      wrong += scored.wrong;
      unattempted += scored.unattempted;
      totalScore += scored.delta;

      evaluatedAnswers.push({
        questionId: question.id,
        selectedOption,
        isCorrect,
        isWrong,
        isPartial,
        isUnattempted: Boolean(scored.unattempted),
        timeSpent: answer?.timeSpent || 0,
        marks: scored.delta,
      });
    }

    const score = Number(totalScore.toFixed(2));
    const accuracy =
      correct + wrong > 0 ? (correct / (correct + wrong)) * 100 : 0;

    const attemptData = {
      userId,
      testId: test.id,
      seriesId: test.seriesId || test.series_id,
      totalQuestions,
      score,
      totalMarks,
      correct,
      wrong,
      unattempted,
      accuracy: Number(accuracy.toFixed(1)),
      ...(timeSpent != null
        ? { timeSpent: normalizeTimeSpent(timeSpent) }
        : {}),
      markedForReview,
      sectionTimers,
      status: "completed",
      isCompleted: true,
      submittedAt: new Date().toISOString(),
    };

    let client;
    let attempt;
    try {
      client = await pool.connect();
      await client.query("BEGIN");

      if (attemptId) {
        const locked = await client.query(
          `SELECT id, user_id, test_id, status, is_completed, expires_at,
                  time_spent, total_time_spent, metadata
           FROM attempts
           WHERE id = $1
           FOR UPDATE`,
          [attemptId],
        );
        if (locked && Array.isArray(locked.rows)) {
          const existing = locked.rows[0];
          if (!existing) {
            throw Object.assign(new Error("Attempt not found"), {
              statusCode: 404,
            });
          }
          const ownerId = existing.user_id ?? existing.userId;
          if (ownerId != null && String(ownerId) !== String(userId)) {
            throw Object.assign(
              new Error("Forbidden: attempt belongs to another user"),
              { statusCode: 403 },
            );
          }
          if (String(existing.test_id) !== String(test.id)) {
            throw Object.assign(new Error("Attempt belongs to another test"), {
              statusCode: 409,
              code: "ATTEMPT_TEST_MISMATCH",
            });
          }
          assertStandardAttempt(existing);
          assertAttemptOpen(existing, {
            message: "Attempt is already closed or submitted",
          });
          if (timeSpent == null) {
            // The completion request can omit a clock value; keep the already
            // recorded duration rather than overwriting it with a new zero.
            const storedTime = existing.time_spent ?? existing.total_time_spent;
            if (storedTime != null)
              attemptData.timeSpent = normalizeTimeSpent(storedTime);
          }
        }
        attempt = await repo.update(attemptId, attemptData, client);
      } else {
        attempt = await repo.insert(attemptData, client);
      }

      await repo.saveAnswers(attempt.id, evaluatedAnswers, client);

      if (sectionTimers) {
        const sectionScores = {};
        for (const [sectionId, timer] of Object.entries(sectionTimers)) {
          // FE keys sectionTimers by section name; DB may use section_id.
          // Match either so section scorecards stay accurate.
          const sectionQuestions = questions.filter((q) => {
            const key = String(sectionId);
            if (String(q.section_id ?? q.sectionId ?? "") === key) return true;
            const name = String(
              q.section || q.subject || q.section_name || "",
            ).trim();
            return name.toLowerCase() === key.toLowerCase();
          });
          const secCorrect = evaluatedAnswers.filter(
            (a) =>
              a.isCorrect &&
              sectionQuestions.some(
                (sq) => String(sq.id) === String(a.questionId),
              ),
          ).length;
          const secWrong = evaluatedAnswers.filter(
            (a) =>
              a.isWrong &&
              sectionQuestions.some(
                (sq) => String(sq.id) === String(a.questionId),
              ),
          ).length;
          const secUnattempted =
            sectionQuestions.length - secCorrect - secWrong;
          const secScore = evaluatedAnswers
            .filter((a) =>
              sectionQuestions.some(
                (sq) => String(sq.id) === String(a.questionId),
              ),
            )
            .reduce((sum, a) => sum + (a.marks || 0), 0);
          const secTotalMarks = sectionQuestions.reduce(
            (sum, q) =>
              sum +
              Number(
                q.marks ??
                  q.junctionMarks ??
                  q.junction_marks ??
                  q.positiveMarks ??
                  q.positive_marks ??
                  fallbackMarksPerQ,
              ),
            0,
          );
          sectionScores[sectionId] = {
            score: Number(secScore.toFixed(2)),
            totalMarks: secTotalMarks,
            correct: secCorrect,
            wrong: secWrong,
            unattempted: secUnattempted,
            timeSpent: timer,
          };
        }
        await repo.saveSectionScores(attempt.id, sectionScores, client);
      }

      // Persist to results table for analytics, leaderboards, and certificates.
      // A caught PostgreSQL error would otherwise abort the outer transaction;
      // isolate this optional legacy projection with a savepoint.
      await client.query("SAVEPOINT attempt_result_projection");
      try {
        const percentage =
          totalMarks > 0 ? Number(((score / totalMarks) * 100).toFixed(2)) : 0;
        await client.query(
          `INSERT INTO results (
            attempt_id, user_id, test_id, series_id, score,
            total_marks, percentage, time_taken, submitted_at, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
          ON CONFLICT DO NOTHING`,
          [
            attempt.id,
            userId,
            test.id,
            test.seriesId || test.series_id || null,
            score,
            totalMarks,
            percentage,
            attemptData.timeSpent ?? 0,
          ],
        );
      } catch (resultsErr) {
        await client.query("ROLLBACK TO SAVEPOINT attempt_result_projection");
        logger.warn(
          "[attempt.service] Failed to persist to results table:",
          resultsErr.message,
        );
      }
      await client.query("RELEASE SAVEPOINT attempt_result_projection");

      await client.query("COMMIT");
    } catch (err) {
      if (client) {
        await client.query("ROLLBACK").catch(() => {});
      }
      throw err;
    } finally {
      if (client) client.release();
    }

    // Engine signals (best-effort, batched): feed each evaluated answer into
    // NodeEngine spaced-repetition state + adaptive-difficulty EMA. A queue or
    // engine outage must never fail submission — failures only warn.
    try {
      const [{ nodeEngineService }] = await Promise.all([
        import("../../services/core/NodeEngineService.js"),
      ]);
      let adaptiveDifficultyService = null;
      try {
        ({ default: adaptiveDifficultyService } =
          await import("../ai/adaptiveDifficulty.js"));
      } catch {
        adaptiveDifficultyService = null;
      }
      const byId = new Map(questions.map((q) => [String(q.id), q]));
      const jobs = [];
      for (const a of evaluatedAnswers) {
        const q = byId.get(String(a.questionId)) || {};
        const rawTopicId = q.topic_id ?? q.topicId ?? null;
        // Only real numeric topic ids feed the engine — question ids or
        // topic-name strings would create orphan user_node_skill rows.
        const topicId = Number(rawTopicId);
        const t = Number(a.timeSpent) || 0;
        if (Number.isInteger(topicId) && topicId > 0) {
          jobs.push(
            nodeEngineService
              .recordAttempt(userId, topicId, a.isCorrect, t > 0 ? t : null)
              .catch((e) =>
                logger.warn(
                  `[attempt.service] NodeEngine bridge non-fatal: ${e.message}`,
                ),
              ),
          );
          if (adaptiveDifficultyService) {
            jobs.push(
              adaptiveDifficultyService
                .updatePerformance(userId, topicId, a.isCorrect, t)
                .catch((e) =>
                  logger.warn(
                    `[attempt.service] AdaptiveDifficulty bridge non-fatal: ${e.message}`,
                  ),
                ),
            );
          }
        }
      }
      await Promise.all(jobs);
    } catch (bridgeErr) {
      logger.warn(
        `[attempt.service] engine bridge non-fatal: ${bridgeErr.message}`,
      );
    }

    await emitDomainEvent("test_submitted", {
      userId,
      testId: test.id,
      attemptId: attempt.id,
      title: "Test Submitted",
      message: `Your ${test.title} result is ready`,
      source: test.isLive || test.is_live ? "live-tests" : undefined,
    });

    return attempt;
  },

  async getResult(attemptId, requestingUserId) {
    const attempt = await repo.findById(attemptId);
    if (!attempt) throw new Error("Attempt not found");
    if (attempt.userId !== requestingUserId) throw new Error("Unauthorized");

    assertStandardAttempt(attempt);
    const questions = await testRepo.getQuestions(attempt.testId);
    const answers = await repo.getAnswers(attemptId);
    const sectionScores = await repo.getSectionScores(attemptId);

    return { attempt, questions, answers, sectionScores };
  },

  async logEvent(attemptId, eventType, eventData) {
    return repo.logEvent(attemptId, eventType, eventData);
  },

  async getState(attemptId) {
    return repo.findById(attemptId);
  },

  async transitionAttempt(attemptId, targetState) {
    const attempt = await repo.findById(attemptId);
    if (!attempt) throw new Error("Attempt not found");

    assertStandardAttempt(attempt);
    const { isValidAttemptTransition } =
      await import("../../constants/lifecycle.constants.js");
    const currentState = attempt.status || "created";

    if (!isValidAttemptTransition(currentState, targetState)) {
      throw new Error(
        `Invalid attempt state transition from '${currentState}' to '${targetState}'`,
      );
    }

    return repo.update(attemptId, {
      status: targetState,
      updatedAt: new Date().toISOString(),
    });
  },

  async createReattempt(userId, parentAttemptId, reattemptType = "full") {
    if (!parentAttemptId) {
      throw new Error("Parent attempt ID is required");
    }

    const normalizedType =
      reattemptType === "smart_improvement"
        ? "smart"
        : reattemptType.toLowerCase();
    const validTypes = ["full", "wrong", "unattempted", "slow", "smart"];
    if (!validTypes.includes(normalizedType)) {
      throw new Error(
        `Invalid reattempt type: ${reattemptType}. Valid types: ${validTypes.join(", ")}`,
      );
    }

    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");

      // Lock parent attempt row to prevent duplicate attempt_number on concurrent requests
      const { rows: parentRows } = await client.query(
        `SELECT * FROM attempts WHERE id = $1 FOR UPDATE`,
        [parentAttemptId],
      );
      const parent = parentRows[0];
      if (!parent) {
        throw new Error("Parent attempt not found");
      }

      if (String(parent.user_id) !== String(userId) && userId !== "admin") {
        throw new Error("Not authorized to reattempt this attempt");
      }

      assertStandardAttempt(parent);
      if (parent.is_completed !== true && parent.status !== "completed") {
        throw new Error(
          "Cannot reattempt an in-progress attempt. Please complete the attempt first.",
        );
      }

      const allQuestions = await testRepo.getQuestions(parent.test_id);
      const { rows: parentAnswers } = await client.query(
        `SELECT * FROM attempt_answers WHERE attempt_id = $1`,
        [parentAttemptId],
      );

      let eligibleQuestions = [];
      let titleSuffix = "Reattempt";

      switch (normalizedType) {
        case "full":
          eligibleQuestions = allQuestions;
          titleSuffix = "Full Reattempt";
          break;

        case "wrong": {
          const wrongQIds = new Set(
            parentAnswers
              .filter((a) => a.is_correct === false)
              .map((a) => String(a.question_id)),
          );
          eligibleQuestions = allQuestions.filter((q) =>
            wrongQIds.has(String(q.id)),
          );
          titleSuffix = "Wrong Questions";
          break;
        }

        case "unattempted": {
          const answeredQIds = new Set(
            parentAnswers
              .filter(
                (a) =>
                  a.selected_option !== null && a.selected_option !== undefined,
              )
              .map((a) => String(a.question_id)),
          );
          eligibleQuestions = allQuestions.filter(
            (q) => !answeredQIds.has(String(q.id)),
          );
          titleSuffix = "Unattempted Questions";
          break;
        }

        case "slow": {
          const slowQIds = new Set(
            parentAnswers
              .filter((a) => Number(a.time_spent || 0) > 90)
              .map((a) => String(a.question_id)),
          );
          eligibleQuestions = allQuestions.filter((q) =>
            slowQIds.has(String(q.id)),
          );
          titleSuffix = "Slow Questions";
          break;
        }

        case "smart": {
          const wrongQIds = new Set(
            parentAnswers
              .filter((a) => a.is_correct === false)
              .map((a) => String(a.question_id)),
          );
          const answeredQIds = new Set(
            parentAnswers
              .filter(
                (a) =>
                  a.selected_option !== null && a.selected_option !== undefined,
              )
              .map((a) => String(a.question_id)),
          );
          const slowQIds = new Set(
            parentAnswers
              .filter((a) => Number(a.time_spent || 0) > 90)
              .map((a) => String(a.question_id)),
          );

          eligibleQuestions = allQuestions.filter(
            (q) =>
              wrongQIds.has(String(q.id)) ||
              !answeredQIds.has(String(q.id)) ||
              slowQIds.has(String(q.id)),
          );
          titleSuffix = "Smart Improvement";
          break;
        }

        default:
          eligibleQuestions = allQuestions;
      }

      if (!eligibleQuestions || eligibleQuestions.length === 0) {
        const err = new Error(
          "No eligible questions available for this reattempt mode.",
        );
        err.code = "NO_QUESTIONS_FOR_REATTEMPT";
        throw err;
      }

      const testTitle = `${parent.test_title || "Practice Test"} - ${titleSuffix}`;
      const nextAttemptNo = (Number(parent.attempt_number) || 1) + 1;

      // Atomic INSERT within locked transaction
      const { rows: newAttemptRows } = await client.query(
        `INSERT INTO attempts (
        user_id, test_id, test_title, attempt_number, is_reattempt, reattempt_type,
        parent_attempt_id, series_id, status, is_completed, started_at, created_at
      ) VALUES ($1, $2, $3, $4, true, $5, $6, $7, 'in_progress', false, NOW(), NOW())
      RETURNING *`,
        [
          parent.user_id,
          parent.test_id,
          testTitle,
          nextAttemptNo,
          normalizedType,
          parent.id,
          parent.series_id || null,
        ],
      );

      await client.query("COMMIT");

      return {
        attempt: newAttemptRows[0],
        questions: eligibleQuestions,
      };
    } catch (err) {
      if (client) {
        await client.query("ROLLBACK");
      }
      throw err;
    } finally {
      if (client) client.release();
    }
  },
};
