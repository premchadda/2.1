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
});
