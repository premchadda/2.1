import { jest, describe, it, expect, beforeEach } from "@jest/globals";

// Regression coverage for #54: ClassX-style imports must run the question
// linter before writing, must never insert invalid rows, and must not link
// freshly imported draft questions into an already-live test.

const mockClientQuery = jest.fn();
const mockRelease = jest.fn();
const mockClient = {
  query: (...args) => mockClientQuery(...args),
  release: mockRelease,
};
const mockPool = {
  connect: jest.fn(async () => mockClient),
};

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: mockPool,
    execSavepoint: jest.fn(async (client, action, name) =>
      client.query(`${action} ${name}`),
    ),
  }),
);

const { importClassXQuestions } =
  await import("../services/import/classxImporter.js");
const { batchImport } = await import("../services/import/enhancedImporter.js");

const insertCalls = () =>
  mockClientQuery.mock.calls.filter(([sql]) =>
    String(sql).includes("INSERT INTO questions"),
  );

const installClientResponses = ({
  testStatus = "draft",
  existing = [],
} = {}) => {
  let nextId = 900;
  mockClientQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (/FROM tests WHERE id = \$1/.test(text)) {
      return { rows: [{ id: 5, status: testStatus }] };
    }
    if (/FROM questions q/.test(text)) {
      return { rows: existing };
    }
    if (/FROM questions\s+WHERE external_question_id/.test(text)) {
      return { rows: [] };
    }
    if (text.includes("INSERT INTO questions")) {
      return { rows: [{ id: nextId++ }] };
    }
    return { rows: [] };
  });
};

const validRow = {
  id: "ok-1",
  question: "What is the capital of India?",
  option_1: "Mumbai",
  option_2: "New Delhi",
  option_3: "Kolkata",
  answer: "2",
  solution_text: "New Delhi is the capital of India.",
};

const invalidRows = [
  {
    id: "bad-options",
    question: "Only one option?",
    option_1: "A",
    answer: "1",
  },
  {
    id: "bad-answer",
    question: "Answer outside the option range?",
    option_1: "A",
    option_2: "B",
    answer: "9",
  },
];

beforeEach(() => {
  jest.clearAllMocks();
  mockClientQuery.mockReset();
  installClientResponses();
});

describe("batchImport lint gate (#54)", () => {
  it("skips invalid rows and inserts only lint-clean questions", async () => {
    const results = await batchImport([validRow, ...invalidRows], {
      testId: 5,
    });

    expect(results.imported).toBe(1);
    expect(results.skipped).toBe(2);
    expect(results.errors).toHaveLength(2);
    expect(results.errors.every((e) => /Lint failed/.test(e.message))).toBe(
      true,
    );

    const inserts = insertCalls();
    expect(inserts).toHaveLength(1);
    expect(inserts[0][1]).toContain(validRow.question);
  });

  it("inserts questions as drafts, never live/active rows", async () => {
    await batchImport([validRow], { testId: 5 });
    const [[sql]] = insertCalls();
    expect(sql).toMatch(/is_active,\s*status/);
    expect(sql).toMatch(/false,\s*'draft'/);
  });

  it("rejects a duplicate of a question already in the target test", async () => {
    installClientResponses({
      existing: [{ id: 42, question_text: validRow.question }],
    });
    const results = await batchImport([validRow], { testId: 5 });
    expect(results.imported).toBe(0);
    expect(results.skipped).toBe(1);
    expect(insertCalls()).toHaveLength(0);
  });

  it("refuses to link imported drafts into a published test", async () => {
    installClientResponses({ testStatus: "published" });
    await expect(batchImport([validRow], { testId: 5 })).rejects.toThrow(
      /live test/,
    );
    expect(insertCalls()).toHaveLength(0);
  });
});

describe("importClassXQuestions lint gate (#54)", () => {
  it("skips invalid rows instead of inserting them", async () => {
    const results = await importClassXQuestions([validRow, ...invalidRows], {
      testId: 5,
    });

    expect(results.imported).toBe(1);
    expect(results.skipped).toBe(2);
    expect(insertCalls()).toHaveLength(1);
  });

  it("refuses to link imported drafts into a published test", async () => {
    installClientResponses({ testStatus: "published" });
    await expect(
      importClassXQuestions([validRow], { testId: 5 }),
    ).rejects.toThrow(/live test/);
    expect(insertCalls()).toHaveLength(0);
  });
});
