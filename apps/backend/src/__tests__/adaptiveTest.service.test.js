import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const query = jest.fn();
const historyQuery = jest.fn();
const release = jest.fn();
const updatePerformance = jest.fn();
const getDifficulty = jest.fn();
let lockTail = Promise.resolve();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      connect: async () => {
        let unlock;
        return {
          query: async (sql, params) => {
            if (/FROM attempts\s+WHERE id/.test(sql)) {
              const previous = lockTail;
              lockTail = new Promise((resolve) => {
                unlock = resolve;
              });
              await previous;
            }
            const result = await query(sql, params);
            if (sql === "COMMIT" || sql === "ROLLBACK") unlock?.();
            return result;
          },
          release,
        };
      },
      query: historyQuery,
    },
  }),
);
jest.unstable_mockModule("../modules/ai/adaptiveDifficulty.js", () => ({
  default: { getDifficulty, updatePerformance },
}));

const { default: adaptiveTestService } =
  await import("../modules/adaptive/adaptiveTest.service.js");

const user = { id: 5, role: "user" };
const test = {
  id: 21,
  series_id: 3,
  title: "Adaptive practice",
  type: "Free",
  status: "published",
  is_active: true,
  adaptive: { enabled: true },
};
const metadata = {
  adaptiveSession: true,
  totalQuestions: 4,
  startingDifficulty: "medium",
  currentDifficulty: "medium",
  questionsAnswered: 0,
  correctCount: 0,
  wrongCount: 0,
  skippedCount: 0,
  score: 0,
  questionHistory: [],
  difficultyHistory: [],
};
const attempt = {
  id: 11,
  user_id: 5,
  test_id: 21,
  status: "in_progress",
  is_completed: false,
  is_active: true,
  total_marks: 0,
  score: 0,
  metadata,
};
const question = {
  id: 45,
  question_text: "Question",
  options: ["A", "B", "C"],
  correct_option: 0,
  version: 3,
  marks: 2,
  negative_marks: 0.5,
  difficulty: "medium",
  question_type: "single_correct",
  topic_id: 4,
  topic_name: "Topic",
};

const revisionId = "00000000-0000-4000-8000-000000000021";
const asPlacement = (q) => ({ ...q, question_id: q.id, type: "mcq" });
const makeRevision = (placements = [asPlacement(question)]) => ({
  id: revisionId,
  test_id: 21,
  version_number: 3,
  status: "published",
  snapshot: { format: 2, test: { ...test }, sections: [], placements },
});

describe("adaptive session schema and grading", () => {
  let activeAttempt;
  let currentTest;
  let rows;
  let existingAttempts;
  let snapshots;
  let publishedRevision;
  let pinnedRevision;
  let eligibleIds;

  beforeEach(() => {
    jest.clearAllMocks();
    lockTail = Promise.resolve();
    activeAttempt = { ...attempt, metadata: { ...metadata } };
    currentTest = test;
    rows = [question];
    existingAttempts = [];
    snapshots = [];
    publishedRevision = makeRevision();
    pinnedRevision = publishedRevision;
    eligibleIds = [question.id];
    query.mockImplementation(async (sql, params) => {
      if (/FROM attempts\s+WHERE id/i.test(sql))
        return {
          rows:
            Number(params[1]) === activeAttempt.user_id &&
            Number(params[0]) === activeAttempt.id
              ? [activeAttempt]
              : [],
        };
      if (/INSERT INTO attempt_question_snapshots/.test(sql)) {
        const [
          attempt_id,
          question_id,
          question_number,
          text,
          opts,
          correct_answer,
          explanation,
          marks,
          negative_marks,
          difficulty,
          question_type,
          section,
          section_id,
          order_index,
          meta,
        ] = params;
        const snapshot = {
          id: snapshots.length + 100,
          attempt_id,
          question_id,
          question_number,
          text,
          options: JSON.parse(opts),
          correct_answer,
          explanation,
          marks,
          negative_marks,
          difficulty,
          question_type,
          section,
          section_id,
          order_index,
          metadata: JSON.parse(meta),
        };
        snapshots.push(snapshot);
        return { rows: [snapshot] };
      }
      if (/FROM attempt_question_snapshots/.test(sql))
        return {
          rows: snapshots.filter(
            (row) =>
              row.attempt_id === params[0] &&
              (params.length === 1 || row.id === params[1]),
          ),
        };
      if (/UPDATE attempts SET metadata/.test(sql))
        activeAttempt.metadata = JSON.parse(params[0]);
      if (/UPDATE attempts SET\s+metadata/.test(sql) && params.length === 13) {
        activeAttempt.metadata = JSON.parse(params[0]);
        activeAttempt.question_results = JSON.parse(params[11]);
        activeAttempt.answers = JSON.parse(params[12]);
        activeAttempt.score = params[1];
        activeAttempt.total_marks = params[7];
      }
      if (
        /FROM test_revisions\s+WHERE test_id = \$1 AND status = 'published'/.test(
          sql,
        )
      )
        return { rows: publishedRevision ? [publishedRevision] : [] };
      if (/FROM test_revisions WHERE id = \$1 AND test_id = \$2/.test(sql))
        return {
          rows:
            pinnedRevision &&
            params[0] === pinnedRevision.id &&
            String(params[1]) === String(pinnedRevision.test_id)
              ? [pinnedRevision]
              : [],
        };
      if (/SELECT DISTINCT q.id/.test(sql))
        return {
          rows: eligibleIds
            .filter((id) => params[2].includes(id))
            .map((id) => ({ id })),
        };
      if (/FROM test_questions tq\s+JOIN questions q/.test(sql))
        return { rows: rows.map(asPlacement) };
      if (/INSERT INTO test_revisions/.test(sql)) {
        publishedRevision = {
          id: revisionId,
          test_id: params[0],
          version_number: params[1],
          status: "published",
          snapshot: JSON.parse(params[2]),
        };
        pinnedRevision = publishedRevision;
        return {
          rows: [
            {
              id: revisionId,
              test_id: params[0],
              version_number: params[1],
              status: "published",
            },
          ],
        };
      }
      if (/FROM tests\s+WHERE id/i.test(sql))
        return { rows: currentTest ? [currentTest] : [] };
      if (/SELECT id, status, is_completed/.test(sql))
        return { rows: existingAttempts };
      if (/FROM questions q/.test(sql)) return { rows };
      if (/INSERT INTO attempts/.test(sql)) {
        activeAttempt = {
          ...activeAttempt,
          metadata: JSON.parse(params[5]),
          test_revision_id: params[6],
        };
        return { rows: [{ id: 11 }] };
      }
      return { rows: [] };
    });
  });

  const pending = (overrides = {}) => {
    snapshots = [
      {
        id: 100,
        attempt_id: 11,
        question_id: 45,
        text: question.question_text,
        options: question.options,
        correct_answer: question.correct_option,
        marks: question.marks,
        negative_marks:
          overrides.pendingNegativeMarks ?? question.negative_marks,
        difficulty: question.difficulty,
        question_type: question.question_type,
        metadata: {
          adaptiveIssued: true,
          originalQuestionId: 45,
          sourceVersion: 3,
          topicId: question.topic_id,
          topicName: question.topic_name,
        },
      },
    ];
    activeAttempt.metadata = {
      ...metadata,
      pendingSnapshotId: 100,
      pendingQuestionId: question.id,
      pendingQuestionVersion: question.version,
      pendingMarks: question.marks,
      pendingNegativeMarks: question.negative_marks,
      ...overrides,
    };
  };

  const writes = () =>
    query.mock.calls.filter(([sql]) => /UPDATE attempts SET/.test(sql));

  it("rejects missing test IDs instead of violating the attempts.test_id FK", async () => {
    await expect(adaptiveTestService.createSession(5)).rejects.toThrow(
      "testId",
    );
    expect(query).not.toHaveBeenCalled();
  });

  it("creates only explicitly adaptive, authorized attempts under the common start lock", async () => {
    const response = await adaptiveTestService.createSession(5, {
      testId: 21,
      totalQuestions: 4,
      user,
    });
    expect(response.sessionId).toBe(11);
    const [sql, params] = query.mock.calls.find(([statement]) =>
      statement.includes("INSERT INTO attempts"),
    );
    expect(sql).toContain("total_questions");
    expect(params.slice(0, 5)).toEqual([5, 21, 3, "Adaptive practice", 4]);
    expect(JSON.parse(params[5])).toMatchObject({
      adaptiveSession: true,
      adaptivePoolVersion: 1,
      adaptivePoolRevisionId: revisionId,
      adaptivePoolQuestionIds: [45],
    });
    expect(params).toHaveLength(6);
    expect(sql).not.toContain("test_revision_id");
    expect(response).not.toHaveProperty("adaptivePoolQuestionIds");
    expect(response).not.toHaveProperty("adaptivePoolRevisionId");
    expect(query.mock.calls[1][0]).toContain("attempt_start:");
    expect(query.mock.calls.at(-1)[0]).toBe("COMMIT");
  });

  it("pins a published legacy test through the existing locked revision backfill", async () => {
    publishedRevision = null;
    pinnedRevision = null;
    await adaptiveTestService.createSession(5, {
      testId: 21,
      totalQuestions: 1,
      user,
    });
    expect(
      query.mock.calls.some(([sql]) => sql.includes("test_revision:")),
    ).toBe(true);
    expect(
      query.mock.calls.some(([sql]) =>
        sql.includes("INSERT INTO test_revisions"),
      ),
    ).toBe(true);
    expect(activeAttempt.metadata.adaptivePoolRevisionId).toBe(revisionId);
    expect(activeAttempt.metadata.adaptivePoolQuestionIds).toEqual([45]);
    expect(pinnedRevision.snapshot.source).toBe("backfill");
  });

  it("does not serve draft additions or edited content after starting and republishing", async () => {
    const second = {
      ...question,
      id: 46,
      question_text: "Published second",
      correct_option: 2,
      marks: 4,
      version: 1,
    };
    publishedRevision = makeRevision([
      asPlacement(question),
      asPlacement(second),
    ]);
    pinnedRevision = publishedRevision;
    eligibleIds = [45, 46];
    await adaptiveTestService.createSession(5, {
      testId: 21,
      totalQuestions: 2,
      user,
    });
    const first = await adaptiveTestService.getNextQuestion(11, 5, user);
    const issued = first.id === 45 ? question : second;
    await adaptiveTestService.submitAnswer(
      11,
      5,
      issued.id,
      issued.correct_option,
      10,
    );
    const remaining = first.id === 45 ? second : question;
    // A new revision and draft bank row replace the current key, marks,
    // difficulty and membership. The old revision is now superseded.
    pinnedRevision = { ...pinnedRevision, status: "superseded" };
    publishedRevision = {
      ...makeRevision([
        asPlacement({
          ...remaining,
          question_text: "Edited",
          correct_option: 1,
          marks: 99,
        }),
        asPlacement({ ...question, id: 99 }),
      ]),
      id: "00000000-0000-4000-8000-000000000099",
      version_number: 4,
    };
    rows = [
      {
        ...remaining,
        question_text: "Edited",
        correct_option: 1,
        marks: 99,
        difficulty: "hard",
      },
      { ...question, id: 99 },
    ];
    eligibleIds = [remaining.id, 99];
    const next = await adaptiveTestService.getNextQuestion(11, 5, user);
    expect(next).toMatchObject({
      id: remaining.id,
      question_text: remaining.question_text,
      marks: remaining.marks,
    });
    expect(next).not.toHaveProperty("correct_option");
    const result = await adaptiveTestService.submitAnswer(
      11,
      5,
      remaining.id,
      remaining.correct_option,
      10,
    );
    expect(result.marks).toBe(remaining.marks);
    expect(result.score).toBe(issued.marks + remaining.marks);
    expect(activeAttempt.metadata.adaptivePoolRevisionId).toBe(revisionId);
    expect(snapshots.map((q) => q.metadata.originalQuestionId)).not.toContain(
      99,
    );
  });

  it("cannot expand the start-authorized pool when access increases or a placement is added", async () => {
    publishedRevision = makeRevision([
      asPlacement(question),
      asPlacement({ ...question, id: 46 }),
    ]);
    pinnedRevision = publishedRevision;
    eligibleIds = [45];
    await adaptiveTestService.createSession(5, {
      testId: 21,
      totalQuestions: 2,
      user,
    });
    eligibleIds = [46, 99]; // 45 withdrawn; 46 newly eligible; 99 draft-added.
    expect(
      await adaptiveTestService.getNextQuestion(11, 5, {
        ...user,
        isPro: true,
      }),
    ).toBeNull();
    expect(snapshots).toEqual([]);
    expect(activeAttempt.metadata.adaptivePoolQuestionIds).toEqual([45]);
  });

  it("fails closed if a pinned revision is deleted or current access is revoked", async () => {
    await adaptiveTestService.createSession(5, { testId: 21, user });
    pinnedRevision = null;
    await expect(
      adaptiveTestService.getNextQuestion(11, 5, user),
    ).rejects.toThrow("revision is unavailable");
    expect(snapshots).toEqual([]);
    pinnedRevision = publishedRevision;
    currentTest = { ...test, type: "Pro" };
    await expect(
      adaptiveTestService.getNextQuestion(11, 5, user),
    ).rejects.toThrow("Pro Pass");
    expect(snapshots).toEqual([]);
  });

  it("keeps issued material and its grade readable when the pinned revision disappears", async () => {
    await adaptiveTestService.createSession(5, {
      testId: 21,
      totalQuestions: 2,
      user,
    });
    const issued = await adaptiveTestService.getNextQuestion(11, 5, user);
    pinnedRevision = null;
    currentTest = null;
    snapshots[0].question_id = null;
    expect(await adaptiveTestService.getNextQuestion(11, 5, user)).toEqual(
      issued,
    );
    const grade = await adaptiveTestService.submitAnswer(
      11,
      5,
      issued.id,
      0,
      5,
    );
    expect(grade).toMatchObject({ score: 2, correctOption: 0 });
    currentTest = test;
    await expect(
      adaptiveTestService.getNextQuestion(11, 5, user),
    ).rejects.toThrow("revision is unavailable");
    const history = await adaptiveTestService.getSessionHistory(11, 5);
    expect(history).toMatchObject({
      score: 2,
      missingAnswerDetails: 0,
      recordedAnswers: [{ id: 45, awardedMarks: 2, correctOption: 0 }],
    });
    expect(await adaptiveTestService.completeSession(11, 5)).toMatchObject({
      score: 2,
      totalQuestions: 1,
    });
  });

  it("fails closed for malformed or altered adaptive pool metadata", async () => {
    await adaptiveTestService.createSession(5, { testId: 21, user });
    activeAttempt.metadata.adaptivePoolQuestionIds = [999];
    await expect(
      adaptiveTestService.getNextQuestion(11, 5, user),
    ).rejects.toThrow("inconsistent");
    activeAttempt.metadata.adaptivePoolQuestionIds = [45];
    activeAttempt.metadata.adaptivePoolRevisionVersion = 4;
    await expect(
      adaptiveTestService.getNextQuestion(11, 5, user),
    ).rejects.toThrow("revision is unavailable");
    expect(snapshots).toEqual([]);
  });

  it("rejects standard and premium tests without the appropriate adaptive access", async () => {
    currentTest = { ...test, adaptive: { enabled: false } };
    await expect(
      adaptiveTestService.createSession(5, { testId: 21, user }),
    ).rejects.toThrow("not available");
    currentTest = { ...test, type: "Pro" };
    await expect(
      adaptiveTestService.createSession(5, { testId: 21, user }),
    ).rejects.toThrow("Pro Pass");
    expect(
      query.mock.calls.some(([sql]) => sql.includes("INSERT INTO attempts")),
    ).toBe(false);
  });

  it("prevents starting another session while a test attempt is active", async () => {
    existingAttempts = [{ id: 55, status: "in_progress", is_completed: false }];
    await expect(
      adaptiveTestService.createSession(5, { testId: 21, user }),
    ).rejects.toThrow("already in progress");
  });

  it("locks the adaptive attempt, scopes questions to active test placements, and keeps correctness private", async () => {
    const output = await adaptiveTestService.getNextQuestion(11, 5, user);
    expect(output.id).toBe(45);
    expect(output).not.toHaveProperty("correct_option");
    expect(output).not.toHaveProperty("version");
    const scoped = query.mock.calls.find(([sql]) =>
      /FROM attempts\s+WHERE id/.test(sql),
    )[0];
    expect(scoped).toContain("FOR UPDATE");
    expect(scoped).toContain("adaptiveSession");
    expect(scoped).not.toMatch(/\b(?:time_taken|completed_at)\b/);
    const [select, params] = query.mock.calls.find(([sql]) =>
      sql.includes("FROM questions q"),
    );
    expect(select).toContain("JOIN test_questions tq");
    expect(select).toContain("tq.test_id = $1");
    expect(select).toContain("NOT COALESCE(tq.is_deleted, false)");
    expect(params[0]).toBe(21);
    const stored = JSON.parse(writes()[0][1][0]);
    expect(stored.pendingQuestionId).toBe(45);
    expect(stored.pendingQuestionVersion).toBe(3);
    expect(stored.pendingSnapshotId).toBe(100);
    expect(snapshots[0].correct_answer).toBe(0);
    expect(stored).not.toHaveProperty("correct_option");
  });

  it("resumes the same pending version without issuing another question", async () => {
    pending();
    const output = await adaptiveTestService.getNextQuestion(11, 5, user);
    expect(output.id).toBe(45);
    expect(
      query.mock.calls.some(([sql]) => sql.includes("FROM questions q")),
    ).toBe(false);
    expect(snapshots).toHaveLength(1);
    expect(writes()).toHaveLength(0);
  });

  it("cannot score a question other than the issued one", async () => {
    pending();
    await expect(
      adaptiveTestService.submitAnswer(11, 5, 46, 0, 20, user),
    ).rejects.toThrow("issued adaptive question");
    expect(writes()).toHaveLength(0);
    expect(query.mock.calls.at(-1)[0]).toBe("ROLLBACK");
    expect(updatePerformance).not.toHaveBeenCalled();
  });

  it("cannot re-score an already answered question", async () => {
    pending({ questionHistory: ["45"] });
    await expect(
      adaptiveTestService.submitAnswer(11, 5, 45, 0, 20, user),
    ).rejects.toThrow("already been answered");
    expect(writes()).toHaveLength(0);
  });

  it("preserves signed score and tracks canonical accuracy and time spent", async () => {
    pending();
    const output = await adaptiveTestService.submitAnswer(
      11,
      5,
      45,
      1,
      20,
      user,
    );
    expect(output.score).toBe(-0.5);
    expect(output.marks).toBe(-0.5);
    const [sql, params] = writes()[0];
    expect(sql).toContain("time_spent");
    expect(sql).toContain("total_time_spent");
    expect(params.slice(1, 11)).toEqual([-0.5, 0, 1, 0, 1, 0, 2, 20, 11, 5]);
    expect(JSON.parse(params[11])[0]).toMatchObject({
      snapshotId: 100,
      questionId: 45,
      selectedOption: 1,
      marks: -0.5,
    });
    const stored = JSON.parse(params[0]);
    expect(stored.questionHistory).toEqual([45]);
    expect(stored).not.toHaveProperty("pendingQuestionId");
  });

  it.each([null, -1, "", "not-an-option"])(
    "gives skipped response %p zero marks, not a wrong-answer penalty",
    async (selectedOption) => {
      pending({ topicId: 8 });
      const output = await adaptiveTestService.submitAnswer(
        11,
        5,
        45,
        selectedOption,
        10,
        user,
      );
      expect(output.isSkipped).toBe(true);
      expect(output.marks).toBe(0);
      expect(output.score).toBe(0);
      const params = writes()[0][1];
      expect(params.slice(2, 8)).toEqual([0, 0, 1, 0, 0, 2]);
      expect(updatePerformance).not.toHaveBeenCalled();
    },
  );

  it("preserves explicit zero negative marking and correct option zero", async () => {
    pending({ pendingNegativeMarks: 0 });
    const wrong = await adaptiveTestService.submitAnswer(11, 5, 45, 1, 2, user);
    expect(wrong.marks).toBe(0);
    activeAttempt.total_marks = 0;
    pending();
    const right = await adaptiveTestService.submitAnswer(11, 5, 45, 0, 2, user);
    expect(right.isCorrect).toBe(true);
    expect(right.score).toBe(2);
  });

  it("grades the originally issued snapshot even after bank edit, retirement or deletion", async () => {
    pending();
    rows = [];
    currentTest = null;
    snapshots[0].question_id = null;
    const questionAgain = await adaptiveTestService.getNextQuestion(
      11,
      5,
      user,
    );
    expect(questionAgain).toMatchObject({ id: 45, options: ["A", "B", "C"] });
    expect(questionAgain).not.toHaveProperty("correct_option");
    const result = await adaptiveTestService.submitAnswer(
      11,
      5,
      45,
      0,
      2,
      user,
    );
    expect(result).toMatchObject({
      isCorrect: true,
      score: 2,
      correctOption: 0,
    });
    expect(
      query.mock.calls.some(([sql]) => sql.includes("FROM questions q")),
    ).toBe(false);
    expect(updatePerformance).toHaveBeenCalledTimes(1);
    await expect(
      adaptiveTestService.submitAnswer(11, 5, 45, 0, 2, user),
    ).rejects.toThrow();
    expect(updatePerformance).toHaveBeenCalledTimes(1);
    expect(activeAttempt.question_results).toHaveLength(1);
    const inserts = query.mock.calls.filter(([sql]) =>
      /INSERT INTO attempt_answers/.test(sql),
    );
    expect(inserts).toHaveLength(1);
    expect(inserts[0][1].slice(0, 6)).toEqual([11, null, 0, true, false, 2]);
  });

  it("serializes simultaneous next and answer requests under the attempt row lock", async () => {
    const next = await Promise.all([
      adaptiveTestService.getNextQuestion(11, 5, user),
      adaptiveTestService.getNextQuestion(11, 5, user),
    ]);
    expect(next[0]).toEqual(next[1]);
    expect(snapshots).toHaveLength(1);
    const grades = await Promise.allSettled([
      adaptiveTestService.submitAnswer(11, 5, 45, 0, 2, user),
      adaptiveTestService.submitAnswer(11, 5, 45, 1, 2, user),
    ]);
    expect(grades.map((g) => g.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    expect(activeAttempt.question_results).toHaveLength(1);
    expect(
      query.mock.calls.filter(([sql]) =>
        /INSERT INTO attempt_answers/.test(sql),
      ),
    ).toHaveLength(1);
    expect(updatePerformance).toHaveBeenCalledTimes(1);
  });

  it("refuses to reconstruct a legacy pending question, preserving existing evidence", async () => {
    pending({ pendingSnapshotId: undefined });
    await expect(
      adaptiveTestService.submitAnswer(11, 5, 45, 0, 2, user),
    ).rejects.toThrow("Legacy issued question");
    expect(writes()).toHaveLength(0);
    snapshots = [];
    rows = [{ ...question, id: 46 }];
    const next = await adaptiveTestService.getNextQuestion(11, 5, user);
    expect(next.id).toBe(46);
    expect(activeAttempt.metadata.abandonedLegacyQuestions).toEqual([45]);
    expect(
      query.mock.calls.find(([sql]) => sql.includes("FROM questions q"))[1][2],
    ).toEqual([45]);
  });

  it("returns only graded snapshots to the owner; does not reveal pending keys or regrade legacy gaps", async () => {
    pending();
    snapshots.push({
      ...snapshots[0],
      id: 101,
      question_id: 46,
      metadata: { adaptiveIssued: true, originalQuestionId: 46 },
      correct_answer: 2,
    });
    activeAttempt.question_results = [
      {
        adaptiveAnswerVersion: 1,
        snapshotId: 100,
        questionId: 45,
        selectedOption: 1,
        isCorrect: false,
        marks: -0.5,
        timeSpent: 2,
      },
    ];
    activeAttempt.metadata.questionsAnswered = 2;
    activeAttempt.metadata.questionHistory = [45, 44];
    delete activeAttempt.metadata.pendingSnapshotId;
    activeAttempt.score = -0.5;
    snapshots[0].question_id = null;
    const history = await adaptiveTestService.getSessionHistory(11, 5);
    expect(history).toMatchObject({ score: -0.5, missingAnswerDetails: 1 });
    expect(history.recordedAnswers).toHaveLength(1);
    expect(history.recordedAnswers[0]).toMatchObject({
      id: 45,
      correctOption: 0,
      selectedOption: 1,
      awardedMarks: -0.5,
    });
    await expect(adaptiveTestService.getSessionHistory(11, 6)).rejects.toThrow(
      "Session not found",
    );
  });

  it("stops at the requested question count", async () => {
    pending({ questionsAnswered: 4 });
    expect(await adaptiveTestService.getNextQuestion(11, 5, user)).toBeNull();
    await expect(
      adaptiveTestService.submitAnswer(11, 5, 45, 0, 10, user),
    ).rejects.toThrow("No more questions");
    expect(writes()).toHaveLength(0);
  });

  it("records the canonical submitted_at timestamp once and leaves a completed history intact", async () => {
    activeAttempt.metadata = { ...metadata, questionsAnswered: 2, score: -0.5 };
    const output = await adaptiveTestService.completeSession(11, 5);
    expect(output).toMatchObject({ score: -0.5, totalQuestions: 2 });
    expect(writes()[0][0]).toContain(
      "submitted_at = COALESCE(submitted_at, NOW())",
    );
    expect(writes()[0][0]).not.toContain("completed_at");
    activeAttempt.is_completed = true;
    activeAttempt.status = "completed";
    await adaptiveTestService.completeSession(11, 5);
    expect(writes()).toHaveLength(1);
  });

  it("uses submitted_at for historical output and keeps existing stored scores", async () => {
    const timestamp = "2026-12-25T08:00:00Z";
    historyQuery.mockResolvedValue({
      rows: [
        {
          id: 11,
          score: "-0.50",
          correct: 0,
          wrong: 1,
          submitted_at: timestamp,
          metadata,
        },
      ],
    });
    const history = await adaptiveTestService.getHistory(5, { limit: 500 });
    expect(history[0]).toMatchObject({
      score: "-0.50",
      completedAt: timestamp,
    });
    expect(historyQuery.mock.calls[0][0]).toContain("a.submitted_at");
    expect(historyQuery.mock.calls[0][0]).not.toContain("a.completed_at");
    expect(historyQuery.mock.calls[0][1]).toEqual([5, 100]);
  });
});
