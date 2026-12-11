import {
  jest,
  describe,
  it,
  expect,
  afterEach,
  beforeEach,
} from "@jest/globals";
import express from "express";

const query = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: { pool: { query }, toCamel: (value) => value },
    withTransaction: (run) => run({ query }),
  }),
);
jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  protect: (req, _res, next) => {
    req.user = { id: 7 };
    next();
  },
  optionalAuth: (_req, _res, next) => next(),
}));
jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: { getTestEntitlement: () => ({ allowed: true }) },
}));
jest.unstable_mockModule("../modules/tests/test.helpers.js", () => ({
  enrichQuestionsWithImageAssets: async (questions) => questions,
  getCorrectOption: (question) => question.correctOption,
  getQuestionCorrectOptionIds: (question) => question.correctOptionIds ?? [],
  getQuestionId: (question) => question.id,
  getQuestionOptionIds: (question) => question.optionIds ?? [],
  sanitizeQuestionForAttempt: ({
    correctOption,
    correctOptionIds,
    ...question
  }) => question,
}));
const { default: catalogRouter } =
  await import("../modules/tests/catalogQuiz.routes.js");

const attemptId = "4f9748ba-683f-4ff0-b442-2d83b26dd127";
const quiz = {
  id: 6,
  title: "Arithmetic",
  slug: "arithmetic",
  duration: 10,
  passingMarks: 1,
  negativeMarking: 0,
};
const question = {
  id: 20,
  type: "mcq",
  questionText: "2 + 3",
  marks: 2,
  options: ["4", "5"],
  optionIds: ["option-a", "option-b"],
  correctOption: 0,
  correctOptionIds: ["option-b"],
};
let server;
let origin;

beforeEach(async () => {
  query.mockReset();
  const app = express();
  app.use(express.json());
  app.use("/api/tests/quizzes", catalogRouter);
  await new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${server.address().port}/api/tests/quizzes`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const post = (path, payload) =>
  fetch(origin + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload ?? {}),
  });

describe("catalog quiz attempts", () => {
  it("uses a slug parameter and stores questions before returning a sanitized attempt", async () => {
    query.mockImplementation(async (sql, params) => {
      if (sql.includes("FROM quizzes")) {
        expect(sql).toContain("slug = $1 OR public_id = $1");
        expect(params).toEqual(["arithmetic"]);
        return { rows: [quiz] };
      }
      if (sql.includes("to_regclass")) return { rows: [{ enabled: true }] };
      if (sql.includes("JOIN questions")) return { rows: [question] };
      if (sql.includes("INSERT INTO catalog_quiz_attempts")) {
        expect(params.slice(0, 2)).toEqual([6, 7]);
        expect(JSON.parse(params[3])).toEqual([question]);
        return {
          rows: [
            {
              id: attemptId,
              deadline_at: new Date().toISOString(),
              questions: [question],
            },
          ],
        };
      }
      return { rows: [] };
    });
    const response = await post("/arithmetic/attempts");
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.attemptId).toBe(attemptId);
    expect(data.questions[0]).not.toHaveProperty("correctOption");
    expect(data.questions[0]).not.toHaveProperty("correctOptionIds");
  });

  it("does not assign pass or fail without a configured threshold", async () => {
    query.mockImplementation(async (sql) => {
      if (sql.includes("FOR UPDATE"))
        return {
          rows: [
            {
              questions: [question],
              quiz_snapshot: { negativeMarking: 0 },
              deadline_at: new Date(Date.now() + 60_000),
            },
          ],
        };
      return { rows: [] };
    });
    const response = await post(`/attempts/${attemptId}/submit`, {
      answers: [1],
    });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toMatchObject({ score: 2, passingMarks: null, passed: null });
  });

  it("scores from the saved answer identity and keeps repeated submission idempotent", async () => {
    let savedResult;
    query.mockImplementation(async (sql, params) => {
      if (sql.includes("FOR UPDATE")) {
        expect(params).toEqual([attemptId, 7]);
        return {
          rows: [
            {
              questions: [question],
              quiz_snapshot: { passingMarks: 1, negativeMarking: 0 },
              deadline_at: new Date(Date.now() + 60_000),
              result: savedResult,
            },
          ],
        };
      }
      if (sql.includes("UPDATE catalog_quiz_attempts"))
        savedResult = JSON.parse(params[0]);
      return { rows: [] };
    });
    const response = await post(`/attempts/${attemptId}/submit`, {
      answers: [1],
    });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.data).toMatchObject({
      score: 2,
      totalMarks: 2,
      correct: 1,
      passed: true,
    });
    const retry = await post(`/attempts/${attemptId}/submit`, { answers: [0] });
    expect(await retry.json()).toEqual(result);
    expect(
      query.mock.calls.filter(([sql]) =>
        sql.includes("UPDATE catalog_quiz_attempts"),
      ),
    ).toHaveLength(1);
  });

  it("rejects unknown or expired attempts without saving a result", async () => {
    query.mockResolvedValueOnce({ rows: [] });
    expect(
      (await post(`/attempts/${attemptId}/submit`, { answers: [] })).status,
    ).toBe(404);
    query.mockResolvedValueOnce({
      rows: [{ deadline_at: new Date(Date.now() - 120_000) }],
    });
    expect(
      (await post(`/attempts/${attemptId}/submit`, { answers: [] })).status,
    ).toBe(409);
    expect(query).toHaveBeenCalledTimes(2);
  });
});
