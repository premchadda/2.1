import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockConnect = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { connect: (...args) => mockConnect(...args) },
    dbHelpers: {},
  }),
);

const { default: liveMockService, anonymizeLiveLeaderboardRows } =
  await import("../modules/live/liveMock.service.js");

const makeClient = (handler) => {
  const client = {
    query: jest.fn((sql, params) => handler(sql, params)),
    release: jest.fn(),
  };
  mockConnect.mockResolvedValueOnce(client);
  return client;
};

const session = { test_id: 5, duration: 60, end_time: null };

describe("live mock attempt integrity", () => {
  beforeEach(() => {
    jest.restoreAllMocks();
    mockConnect.mockReset();
  });

  it("rejects submissions for a registered-but-never-started attempt", async () => {
    jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
    const client = makeClient((sql) => {
      if (/FROM attempts WHERE user_id/.test(sql)) {
        return { rows: [{ id: 1, status: "not_started" }] };
      }
      return { rows: [] };
    });

    await expect(
      liveMockService.submitAttempt(7, 5, { 10: "A" }),
    ).rejects.toThrow("has not been started");
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it("is idempotent when the attempt is already completed", async () => {
    jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
    const client = makeClient((sql) => {
      if (/FROM attempts WHERE user_id/.test(sql)) {
        return {
          rows: [
            {
              id: 9,
              status: "completed",
              score: 12,
              correct: 6,
              wrong: 1,
              unattempted: 3,
              total_marks: 20,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const result = await liveMockService.submitAttempt(7, 5, {});
    expect(result.alreadySubmitted).toBe(true);
    expect(result.score).toBe(12);
    expect(client.query).toHaveBeenCalledWith("ROLLBACK");
  });

  it.each([
    ["submitted", { status: "submitted" }],
    ["revoked", { status: "revoked" }],
    ["expired", { status: "expired" }],
    ["completed flag", { status: "in_progress", is_completed: true }],
  ])(
    "returns the stored result for a %s attempt instead of re-scoring",
    async (_label, overrides) => {
      jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
      const client = makeClient((sql) => {
        if (/FROM attempts WHERE user_id/.test(sql)) {
          return {
            rows: [
              {
                id: 9,
                score: 7,
                correct: 3,
                wrong: 1,
                unattempted: 2,
                total_marks: 20,
                ...overrides,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const result = await liveMockService.submitAttempt(7, 5, { 10: "A" });
      expect(result.alreadySubmitted).toBe(true);
      expect(result.score).toBe(7);
      expect(client.query).toHaveBeenCalledWith("ROLLBACK");
      // No grading queries and no UPDATE ran.
      expect(
        client.query.mock.calls.some(([sql]) =>
          /UPDATE attempts SET/.test(sql),
        ),
      ).toBe(false);
    },
  );

  it("locks the attempt row and marks it completed when submitting", async () => {
    jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
    let selectSql = "";
    let updateSql = "";
    makeClient((sql) => {
      if (/FROM attempts WHERE user_id/.test(sql)) {
        selectSql = sql;
        return {
          rows: [
            {
              id: 3,
              status: "in_progress",
              started_at: new Date().toISOString(),
              answers: {},
            },
          ],
        };
      }
      if (/FROM test_questions tq/.test(sql)) return { rows: [] };
      if (/FROM tests WHERE id/.test(sql)) return { rows: [] };
      if (/UPDATE attempts SET/.test(sql)) {
        updateSql = sql;
        return { rows: [] };
      }
      return { rows: [] };
    });

    const result = await liveMockService.submitAttempt(7, 5, {});
    expect(result.alreadySubmitted).toBeUndefined();
    expect(selectSql).toContain("FOR UPDATE");
    expect(updateSql).toContain("is_completed = true");
  });

  it("grades a late submission from the last persisted answers and caps time", async () => {
    jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
    const startedAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    let updateParams = null;
    makeClient((sql, params) => {
      if (/FROM attempts WHERE user_id/.test(sql)) {
        return {
          rows: [
            {
              id: 3,
              status: "in_progress",
              started_at: startedAt,
              answers: JSON.stringify({ 10: "A" }),
            },
          ],
        };
      }
      if (/FROM test_questions tq/.test(sql)) {
        return {
          rows: [
            {
              id: 10,
              options: ["A", "B", "C", "D"],
              correct_option: "A",
              marks: 2,
              negative_marks: 0.5,
            },
          ],
        };
      }
      if (/FROM tests WHERE id/.test(sql)) {
        return {
          rows: [
            { marks_per_question: 2, negative_marking: 0.5, total_marks: 2 },
          ],
        };
      }
      if (/UPDATE attempts SET/.test(sql)) {
        updateParams = params;
        return { rows: [] };
      }
      return { rows: [] };
    });

    const result = await liveMockService.submitAttempt(7, 5, { 10: "B" });
    expect(result.score).toBe(2);
    expect(result.correct).toBe(1);
    // Saved answer "A" was graded, not the post-deadline "B".
    expect(updateParams[6]).toBe(3600);
  });

  it("maps the result contract and hides review data before result release", async () => {
    jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
    makeClient((sql) => {
      if (/SELECT\s+a\.\*/.test(sql)) {
        return {
          rows: [
            {
              id: 4,
              test_id: 5,
              test_title: "Live Mock",
              total_questions: 10,
              score: 8,
              total_marks: 20,
              correct: 4,
              wrong: 2,
              unattempted: 4,
              rank: 7,
              total_participants: 40,
              average_score: 6.5,
              highest_score: 18,
              time_spent: 600,
              percentile: 82.5,
              answers: JSON.stringify({ 10: "A" }),
              result_time: new Date(Date.now() + 86400000).toISOString(),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const result = await liveMockService.getResults(7, 5);
    expect(result.rank).toBe(7);
    expect(result.air).toBe(7);
    expect(result.incorrect).toBe(2);
    expect(result.skipped).toBe(4);
    expect(result.averageScore).toBe(6.5);
    expect(result.resultReleased).toBe(false);
    expect(result.questions).toEqual([]);
    // The answer key and the user's raw answer map must not leak early.
    expect(result.answers).toBeUndefined();
    expect(result.solutions).toBeUndefined();
    expect(result.question_results).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("correctOption");
  });

  it("scopes results to the owner and ranks across every completed attempt", async () => {
    jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
    let capturedSql = "";
    let capturedParams = null;
    makeClient((sql, params) => {
      if (sql.includes("a.*") && sql.includes("FROM attempts a")) {
        capturedSql = sql;
        capturedParams = params;
        return {
          rows: [
            {
              id: 4,
              test_id: 5,
              test_title: "Live Mock",
              total_questions: 10,
              score: 8,
              total_marks: 20,
              rank: 3,
              total_participants: 40,
              average_score: 6.5,
              highest_score: 18,
              time_spent: 600,
              percentile: 82.5,
              answers: JSON.stringify({ 10: "A" }),
              result_time: new Date(Date.now() + 86400000).toISOString(),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const result = await liveMockService.getResults(8, 5);
    expect(result.rank).toBe(3);

    // Ownership is part of the query, not a post-filter.
    expect(capturedParams[0]).toBe(8);
    expect(capturedSql).toContain("a.user_id = $1");

    // Rank/participant/average/highest subqueries must count ALL completed
    // attempts of the test, never just this user's attempts.
    for (const alias of ["a2", "a3", "a4", "a5"]) {
      expect(capturedSql).toContain(`${alias}.test_id = a.test_id`);
      expect(capturedSql).not.toContain(`${alias}.user_id`);
    }
  });

  it("releases review data only after result_time", async () => {
    jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
    makeClient((sql) => {
      if (sql.includes("a.*") && sql.includes("FROM attempts a")) {
        return {
          rows: [
            {
              id: 4,
              test_id: 5,
              test_title: "Live Mock",
              total_questions: 1,
              score: 2,
              total_marks: 2,
              correct: 1,
              wrong: 0,
              unattempted: 0,
              rank: 1,
              total_participants: 1,
              time_spent: 60,
              answers: JSON.stringify({ 10: "A" }),
              result_time: new Date(Date.now() - 60_000).toISOString(),
            },
          ],
        };
      }
      if (/FROM test_questions tq/.test(sql)) {
        return {
          rows: [
            {
              id: 10,
              question_text: "Q10",
              options: ["A", "B"],
              correct_option: "A",
              question_type: "mcq",
              marks: 2,
              negative_marks: 0,
            },
          ],
        };
      }
      return { rows: [] };
    });

    const result = await liveMockService.getResults(7, 5);
    expect(result.resultReleased).toBe(true);
    expect(result.questions).toHaveLength(1);
    expect(result.questions[0].correctOption).toBe("A");
    expect(result.questions[0].userAnswer).toBe("A");
    expect(result.questions[0].isCorrect).toBe(true);
  });

  it("excludes opted-out learners from the public live leaderboard", async () => {
    jest.spyOn(liveMockService, "getById").mockResolvedValue(session);
    const client = makeClient((sql) => {
      if (/FROM attempts a/.test(sql)) return { rows: [] };
      return { rows: [] };
    });

    await liveMockService.getLeaderboard(5);

    const [sql] = client.query.mock.calls.find(([query]) =>
      /FROM attempts a/.test(query),
    );
    expect(sql).toContain("showOnLeaderboard");
    expect(sql).toContain("<> 'false'");
  });

  it("anonymizes public live leaderboard rows but keeps the caller's own row", () => {
    const rows = [
      {
        user_id: 7,
        user_name: "Me Real",
        avatar_url: "https://cdn.example/a.png",
        rank: 1,
        score: 10,
      },
      {
        user_id: 8,
        user_name: "Other Real",
        avatar_url: "https://cdn.example/b.png",
        rank: 2,
        score: 9,
      },
    ];

    const mine = anonymizeLiveLeaderboardRows(rows, 7);
    expect(mine[0]).toMatchObject({
      user_id: 7,
      user_name: "Me Real",
      is_current_user: true,
    });
    expect(mine[0]).not.toHaveProperty("avatar_url");
    expect(mine[1].user_name).toBe("Learner #2");
    expect(mine[1]).not.toHaveProperty("user_id");
    expect(mine[1]).not.toHaveProperty("avatar_url");

    const anonymous = anonymizeLiveLeaderboardRows(rows, null);
    expect(anonymous.every((row) => row.user_id === undefined)).toBe(true);
    expect(anonymous.map((row) => row.user_name)).toEqual([
      "Learner #1",
      "Learner #2",
    ]);
  });

  describe("BE-04 canonical question parity & active solution stripping", () => {
    it("serializes full canonical question fields and strips solutions/answers in startAttempt", async () => {
      const liveSession = {
        test_id: 5,
        duration: 60,
        start_time: new Date(Date.now() - 60_000).toISOString(),
        end_time: new Date(Date.now() + 3600_000).toISOString(),
        max_participants: 1000,
      };
      jest.spyOn(liveMockService, "getById").mockResolvedValue(liveSession);
      const startedAt = new Date(Date.now() - 30_000).toISOString();

      makeClient((sql) => {
        if (/FROM attempts WHERE user_id/.test(sql)) {
          return {
            rows: [
              {
                id: 21,
                status: "in_progress",
                is_completed: false,
                started_at: startedAt,
                answers: { 0: "Opt A" },
              },
            ],
          };
        }
        if (/SELECT id, started_at, status/.test(sql)) {
          return {
            rows: [{ id: 21, started_at: startedAt, status: "in_progress" }],
          };
        }
        if (/FROM test_questions tq/.test(sql)) {
          return {
            rows: [
              {
                id: 101,
                public_id: "qst_101",
                public_id_uuid: "00000000-0000-4000-8000-000000000101",
                question_number: 1,
                order_index: 1,
                question_text: "Fill in {{blank:1}} carefully.",
                question_text_hi: "{{blank:1}} को ध्यान से भरें।",
                options: [
                  { text: "Opt A", isCorrect: true },
                  { text: "Opt B", is_correct: false },
                ],
                options_hi: [
                  { text: "विकल्प ए", correct: true },
                  { text: "विकल्प बी", correct: false },
                ],
                option_ids: [
                  "11111111-1111-4111-8111-111111111111",
                  "22222222-2222-4222-8222-222222222222",
                ],
                correct_option: 0,
                correct_answer: 0,
                correct_option_ids: ["11111111-1111-4111-8111-111111111111"],
                explanation: "Secret solution explanation",
                explanation_hi: "गुप्त व्याख्या",
                solution: "Secret solution",
                solution_image_url: "https://cdn.example/sol.png",
                directions: "Choose the best word.",
                directions_hi: "सबसे अच्छा शब्द चुनें।",
                question_format: "cloze",
                passage_id: 77,
                passage_content: "Passage with {{blank:1}} and {{blank:2}}.",
                passage_content_hi:
                  "गद्यांश {{blank:1}} और {{blank:2}} के साथ।",
                passage_title: "Cloze Passage",
                passage_blanks: ["1", "2"],
                question_version_id: 505,
                question_version_number: 3,
                question_type: "single_correct",
                marks: 2,
                negative_marks: 0.5,
                difficulty: "medium",
                section_id: 12,
                section_name: "English",
                section_path: "English > Cloze",
                section_level: 2,
                source_config: { secretAnswer: "Opt A" },
              },
            ],
          };
        }
        return { rows: [] };
      });

      const res = await liveMockService.startAttempt(7, 5);
      expect(res.attemptId).toBe(21);
      expect(res.answers).toEqual({ 0: "Opt A" });
      expect(res.serverTime).toBeDefined();
      expect(res.questions).toHaveLength(1);

      const q = res.questions[0];
      expect(q.text).toBe("Fill in {{blank:1}} carefully.");
      expect(q.questionText).toBe("Fill in {{blank:1}} carefully.");
      expect(q.questionTextHi).toBe("{{blank:1}} को ध्यान से भरें।");
      expect(q.question_text_hi).toBe("{{blank:1}} को ध्यान से भरें।");
      expect(q.optionsHi).toEqual([
        { text: "विकल्प ए" },
        { text: "विकल्प बी" },
      ]);
      expect(q.options_hi).toEqual(q.optionsHi);
      expect(q.optionIds).toEqual([
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
      ]);
      expect(q.option_ids).toEqual(q.optionIds);
      expect(q.passageId).toBe(77);
      expect(q.passage).toBe("Passage with {{blank:1}} and {{blank:2}}.");
      expect(q.passageHi).toBe("गद्यांश {{blank:1}} और {{blank:2}} के साथ।");
      expect(q.passage_hi).toBe(q.passageHi);
      expect(q.passageTitle).toBe("Cloze Passage");
      expect(q.directions).toBe("Choose the best word.");
      expect(q.directionsHi).toBe("सबसे अच्छा शब्द चुनें।");
      expect(q.directions_hi).toBe("सबसे अच्छा शब्द चुनें।");
      expect(q.questionFormat).toBe("cloze");
      expect(q.question_format).toBe("cloze");
      expect(q.isCloze).toBe(true);
      expect(q.clozeMetadata).toMatchObject({
        format: "cloze",
        blankKeys: ["1", "2"],
        blankCount: 2,
      });
      expect(q.passageBlanks).toEqual(["1", "2"]);
      expect(q.questionVersionId).toBe(505);
      expect(q.question_version_id).toBe(505);
      expect(q.questionVersionNumber).toBe(3);
      expect(q.questionRevisionId).toEqual(expect.any(String));
      expect(q.type).toBe("single_correct");
      expect(q.questionType).toBe("single_correct");

      // All answers/solutions/correct flags must be stripped
      expect(q.correctOption).toBeUndefined();
      expect(q.correct_option).toBeUndefined();
      expect(q.correctAnswer).toBeUndefined();
      expect(q.correct_answer).toBeUndefined();
      expect(q.correctOptionIds).toBeUndefined();
      expect(q.correct_option_ids).toBeUndefined();
      expect(q.explanation).toBeUndefined();
      expect(q.explanationHi).toBeUndefined();
      expect(q.explanation_hi).toBeUndefined();
      expect(q.solution).toBeUndefined();
      expect(q.solution_image_url).toBeUndefined();
      expect(q.sourceConfig).toBeUndefined();
      expect(q.source_config).toBeUndefined();
      expect(q.options).toEqual([{ text: "Opt A" }, { text: "Opt B" }]);
    });
  });

  describe("BE-03 startAttempt timing, terminal guards & deadline enforcement", () => {
    it("preserves original started_at and enforces contest end_time on late-join/refresh", async () => {
      const originalStart = new Date(Date.now() - 25 * 60_000);
      const contestEnd = new Date(Date.now() + 10 * 60_000); // ends earlier than 60m duration!
      jest.spyOn(liveMockService, "getById").mockResolvedValue({
        test_id: 5,
        duration: 60,
        start_time: new Date(Date.now() - 50 * 60_000).toISOString(),
        end_time: contestEnd.toISOString(),
        max_participants: 1000,
      });

      const client = makeClient((sql) => {
        if (/FROM attempts WHERE user_id/.test(sql)) {
          return {
            rows: [
              {
                id: 31,
                status: "in_progress",
                is_completed: false,
                started_at: originalStart.toISOString(),
                answers: {},
              },
            ],
          };
        }
        if (/SELECT id, started_at, status/.test(sql)) {
          return {
            rows: [
              {
                id: 31,
                started_at: originalStart.toISOString(),
                status: "in_progress",
              },
            ],
          };
        }
        if (/FROM test_questions tq/.test(sql)) return { rows: [] };
        return { rows: [] };
      });

      const res = await liveMockService.startAttempt(7, 5);
      expect(res.startedAt).toBe(originalStart.toISOString());
      expect(res.deadlineAt).toBe(contestEnd.toISOString());
      expect(
        client.query.mock.calls.some(([sql]) => /UPDATE attempts/.test(sql)),
      ).toBe(false);
    });

    it.each([
      ["completed", { status: "completed" }],
      ["submitted", { status: "submitted" }],
      ["revoked", { status: "revoked" }],
      ["expired", { status: "expired" }],
      ["is_completed=true", { status: "in_progress", is_completed: true }],
    ])("blocks terminal %s attempt on startAttempt", async (_label, row) => {
      jest.spyOn(liveMockService, "getById").mockResolvedValue({
        test_id: 5,
        duration: 60,
        start_time: new Date(Date.now() - 60_000).toISOString(),
        end_time: new Date(Date.now() + 3600_000).toISOString(),
      });
      const client = makeClient((sql) => {
        if (/FROM attempts WHERE user_id/.test(sql)) {
          return {
            rows: [{ id: 40, started_at: new Date().toISOString(), ...row }],
          };
        }
        return { rows: [] };
      });

      await expect(liveMockService.startAttempt(7, 5)).rejects.toThrow(
        "already completed",
      );
      expect(
        client.query.mock.calls.some(([sql]) => /UPDATE attempts/.test(sql)),
      ).toBe(false);
    });

    it("rejects refresh when attempt deadline has passed without mutating started_at", async () => {
      const expiredStart = new Date(Date.now() - 90 * 60_000).toISOString();
      jest.spyOn(liveMockService, "getById").mockResolvedValue({
        test_id: 5,
        duration: 60,
        start_time: new Date(Date.now() - 120 * 60_000).toISOString(),
        end_time: new Date(Date.now() + 30 * 60_000).toISOString(),
      });
      const client = makeClient((sql) => {
        if (/FROM attempts WHERE user_id/.test(sql)) {
          return {
            rows: [
              {
                id: 41,
                status: "in_progress",
                is_completed: false,
                started_at: expiredStart,
              },
            ],
          };
        }
        return { rows: [] };
      });

      await expect(liveMockService.startAttempt(7, 5)).rejects.toThrow(
        "deadline has passed",
      );
      expect(
        client.query.mock.calls.some(([sql]) => /UPDATE attempts/.test(sql)),
      ).toBe(false);
    });

    it("rejects saveAnswer after server end_time deadline or on terminal attempts", async () => {
      jest.spyOn(liveMockService, "getById").mockResolvedValue({
        test_id: 5,
        duration: 60,
        end_time: new Date(Date.now() - 5_000).toISOString(),
      });
      makeClient((sql) => {
        if (/FROM attempts\s+WHERE user_id/.test(sql)) {
          return {
            rows: [
              {
                id: 50,
                status: "in_progress",
                is_completed: false,
                started_at: new Date(Date.now() - 120_000).toISOString(),
                answers: {},
              },
            ],
          };
        }
        return { rows: [] };
      });

      const expiredSave = await liveMockService.saveAnswer(7, 5, {
        questionIndex: 0,
        answer: "A",
      });
      expect(expiredSave.success).toBe(false);
      expect(expiredSave.code).toBe("DEADLINE_PASSED");

      makeClient((sql) => {
        if (/FROM attempts\s+WHERE user_id/.test(sql)) {
          return {
            rows: [
              {
                id: 51,
                status: "submitted",
                is_completed: true,
                started_at: new Date(Date.now() - 120_000).toISOString(),
                answers: {},
              },
            ],
          };
        }
        return { rows: [] };
      });
      const closedSave = await liveMockService.saveAnswer(7, 5, {
        questionIndex: 0,
        answer: "A",
      });
      expect(closedSave.success).toBe(false);
      expect(closedSave.code).toBe("ATTEMPT_ALREADY_COMPLETED");
    });
  });
});
