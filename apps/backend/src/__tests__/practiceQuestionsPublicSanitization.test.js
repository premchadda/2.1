import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  beforeAll,
  afterAll,
} from "@jest/globals";
import express from "express";
import http from "http";

const mockQuery = jest.fn();
let authUser = null;

const toCamel = (row) => {
  if (!row) return null;
  const out = {};
  for (const key of Object.keys(row)) {
    const camelKey = key.replace(/(?!^)_([a-z])/g, (g) => g[1].toUpperCase());
    out[camelKey] = row[key];
    if (key === "id") out._id = row[key];
  }
  return out;
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockQuery(...args) },
    dbHelpers: { toCamel },
  }),
);

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  optionalAuth: (req, _res, next) => {
    if (authUser) req.user = authUser;
    next();
  },
}));

const { default: practiceQuestionsRouter } =
  await import("../api/routes/practice-questions-public.js");

const questionRow = {
  id: 11,
  question_text: "What is 2 + 2?",
  question_text_hi: "2 + 2 क्या है?",
  options: [
    { text: "4", isCorrect: true },
    { text: "5", is_correct: false },
    { text: "6" },
  ],
  options_hi: [{ text: "4", is_correct: true }, { text: "5" }],
  correct_option: 0,
  correct_answer: "4",
  explanation: "Because 2 + 2 = 4.",
  explanation_hi: "क्योंकि 2 + 2 = 4।",
  solution_image_url: "https://cdn.example/solution-11.png",
  passage_id: null,
  difficulty: "easy",
};

describe("GET /api/practice-questions public payload", () => {
  let server;
  let baseUrl;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/practice-questions", practiceQuestionsRouter);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api/practice-questions`;
  });

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    authUser = null;
    mockQuery.mockImplementation(async (sql) => {
      if (/^\s*SELECT COUNT/i.test(sql)) return { rows: [{ total: "1" }] };
      if (/FROM questions/i.test(sql)) return { rows: [questionRow] };
      return { rows: [] };
    });
  });

  it("never returns explanation or solution fields (English or Hindi)", async () => {
    const res = await fetch(baseUrl);
    expect(res.status).toBe(200);
    const body = await res.json();
    const q = body.data[0];

    expect(q.questionText).toBe("What is 2 + 2?");
    for (const key of [
      "explanation",
      "explanationHi",
      "explanation_hi",
      "solutionImageUrl",
      "solution_image_url",
      "correctOption",
      "correctAnswer",
      "correct_option",
      "correct_answer",
    ]) {
      expect(q).not.toHaveProperty(key);
    }
  });

  it("strips correctness flags embedded in option objects", async () => {
    const res = await fetch(baseUrl);
    const body = await res.json();
    const q = body.data[0];

    expect(q.options).toEqual([{ text: "4" }, { text: "5" }, { text: "6" }]);
    expect(q.optionsHi).toEqual([{ text: "4" }, { text: "5" }]);
  });

  it("clamps the page size to the 1-100 range", async () => {
    await fetch(`${baseUrl}?limit=1000&page=1`);
    let questionParams = mockQuery.mock.calls[1][1];
    expect(questionParams.at(-2)).toBe(100);

    mockQuery.mockClear();
    await fetch(`${baseUrl}?limit=-5&page=1`);
    questionParams = mockQuery.mock.calls[1][1];
    expect(questionParams.at(-2)).toBe(1);

    mockQuery.mockClear();
    await fetch(`${baseUrl}?limit=10&page=3`);
    questionParams = mockQuery.mock.calls[1][1];
    expect(questionParams.at(-2)).toBe(10);
    expect(questionParams.at(-1)).toBe(20);
  });

  it("filters Pro questions for free callers but not for Pro callers", async () => {
    await fetch(baseUrl);
    expect(mockQuery.mock.calls[0][0]).toContain(
      "placement_test.is_pro IS TRUE",
    );
    expect(mockQuery.mock.calls[0][0]).toContain(
      "restricted.question_id = questions.id",
    );

    mockQuery.mockClear();
    authUser = { id: 3, role: "user", isProUser: true };
    await fetch(baseUrl);
    expect(mockQuery.mock.calls[0][0]).not.toContain(
      "placement_test.is_pro IS TRUE",
    );
  });
});
