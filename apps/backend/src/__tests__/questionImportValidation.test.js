import { jest, describe, it, expect } from "@jest/globals";

const mockPool = {
  connect: jest.fn().mockResolvedValue({
    query: jest.fn(),
    release: jest.fn(),
  }),
};
const applyIdentityGucs = jest.fn();
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  applyIdentityGucs,
}));

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: mockPool,
    dbHelpers: {},
    execSavepoint: jest.fn(),
  }),
);

const {
  importFullTest,
  preflightFullTestImport,
  validateJsonSchema,
  buildImportedQuestionIdentity,
} = await import("../services/import/fullTestImporter.js");

it("reports later malformed occurrences in both preview and commit without connecting", async () => {
  const paper = {
    sections: [
      {
        questions: [
          {
            questionText: "What is the value?",
            question_type: "numeric",
            answer: -1,
          },
        ],
      },
      {
        questions: [
          {
            question: "Select a translation",
            options: ["A", "B"],
            optionsHi: ["अ"],
            correctAnswer: "Z",
          },
          null,
        ],
      },
    ],
  };
  mockPool.connect.mockClear();
  const errors = preflightFullTestImport(paper);
  expect(errors.map(({ path }) => path)).toEqual([
    "sections[1].questions[0]",
    "sections[1].questions[0]",
    "sections[1].questions[1]",
  ]);
  await expect(importFullTest(paper, { dryRun: true })).resolves.toMatchObject({
    errors,
  });
  await expect(importFullTest(paper)).rejects.toMatchObject({
    details: errors,
  });
  expect(mockPool.connect).not.toHaveBeenCalled();
});

it("accepts Hindi-only options and flat full-test question lists", () => {
  expect(
    preflightFullTestImport({
      questions: [
        {
          question_text_hi: "सही उत्तर?",
          options_hi: ["एक", "दो"],
          correct_option_id: 1,
        },
      ],
    }),
  ).toEqual([]);
});

it("reuses a completed import with the same payload before inserting a test", async () => {
  const client = await mockPool.connect();
  client.query
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({
      rows: [{ id: 7, title: "Paper", total_records: 2 }],
    })
    .mockResolvedValueOnce({});

  await expect(
    importFullTest({ title: "Paper", sections: [] }),
  ).resolves.toMatchObject({
    testId: 7,
    questionsCreated: 0,
    questionsSkipped: 2,
  });
  expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
    "BEGIN",
    expect.stringContaining("pg_advisory_xact_lock"),
    expect.stringContaining("FROM import_logs"),
    "COMMIT",
  ]);
  expect(applyIdentityGucs).toHaveBeenCalledWith(client);
  expect(applyIdentityGucs.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
    client.query.mock.invocationCallOrder[0],
  );
  expect(applyIdentityGucs.mock.invocationCallOrder.at(-1)).toBeLessThan(
    client.query.mock.invocationCallOrder[1],
  );
});

it("imports revised official content as a new draft without overwriting the original paper", async () => {
  const client = await mockPool.connect();
  client.query.mockReset().mockImplementation(async (sql) => {
    if (sql.includes("JOIN tests t")) return { rows: [] };
    if (sql.includes("SELECT metadata")) {
      return { rows: [{ metadata: { testId: 7, officialRevision: 2 } }] };
    }
    if (sql.includes("information_schema.columns")) {
      return {
        rows: ["title", "slug", "status", "version", "source_test_id"].map(
          (column_name) => ({ column_name }),
        ),
      };
    }
    if (sql.includes("INSERT INTO tests")) return { rows: [{ id: 8 }] };
    return { rows: [] };
  });
  await expect(
    importFullTest({
      officialPaperId: "exam-2026-shift-2",
      title: "Corrected paper",
      sections: [],
    }),
  ).resolves.toMatchObject({
    testId: 8,
    officialPaperId: "exam-2026-shift-2",
    revision: 3,
    previousTestId: 7,
  });
  const [, values] = client.query.mock.calls.find(([sql]) =>
    sql.includes("INSERT INTO tests"),
  );
  expect(values).toEqual(
    expect.arrayContaining(["draft", 3, "exam-2026-shift-2"]),
  );
  const [, logValues] = client.query.mock.calls.find(([sql]) =>
    sql.includes("INSERT INTO import_logs"),
  );
  expect(JSON.parse(logValues[8])).toMatchObject({
    testId: 8,
    previousTestId: 7,
    officialRevision: 3,
    officialPaperId: "exam-2026-shift-2",
  });
  expect(
    client.query.mock.calls
      .filter(([sql]) => sql.includes("UPDATE tests"))
      .map(([, params]) => params[2]),
  ).toEqual([8]);
});

it("rejects an official paper before opening a transaction when IDs are repeated", async () => {
  await expect(
    importFullTest({
      officialPaperId: "exam-2026-shift-2",
      sections: [{ questions: [{ officialQuestionId: "q1" }, { id: "q1" }] }],
    }),
  ).rejects.toThrow("unique question identifier");
});

const { default: bulkImportService } =
  await import("../modules/import/bulkImport.service.js");

describe("Question Import & Bulk Validation Engine", () => {
  describe("validateJsonSchema (fullTestImporter.js)", () => {
    it("handles null or undefined input gracefully without throwing", () => {
      const nullRes = validateJsonSchema(null);
      expect(nullRes).toEqual({
        extraFields: { test: [], section: [], question: [] },
        missingFields: { test: [], section: [], question: [] },
      });

      const undefRes = validateJsonSchema(undefined);
      expect(undefRes).toEqual({
        extraFields: { test: [], section: [], question: [] },
        missingFields: { test: [], section: [], question: [] },
      });
    });

    it("validates a fully-formed test JSON without missing fields", () => {
      const validTest = {
        title: "SSC CGL Full Mock 1",
        duration: 60,
        totalQuestions: 1,
        totalMarks: 2,
        examCategoryId: 1,
        examId: 2,
        stageId: 1,
        testSeriesId: 10,
        categoryId: 5,
        sections: [
          {
            name: "General Awareness",
            subjectId: 3,
            questions: [
              {
                question: "What is the capital of India?",
                options: ["Mumbai", "New Delhi", "Kolkata", "Chennai"],
                correctAnswer: 1,
                marks: 2,
                negativeMarks: 0.5,
              },
            ],
          },
        ],
      };

      const result = validateJsonSchema(validTest);
      expect(result.missingFields.test).toHaveLength(0);
      expect(result.missingFields.section).toHaveLength(0);
      expect(result.missingFields.question).toHaveLength(0);
      expect(result.extraFields.test).toHaveLength(0);
      expect(result.extraFields.section).toHaveLength(0);
      expect(result.extraFields.question).toHaveLength(0);
    });

    it("detects missing test-level, section-level, and question-level required fields", () => {
      const brokenTest = {
        title: "Incomplete Test",
        // missing: duration, totalQuestions, totalMarks, examCategoryId, examId, stageId, testSeriesId, categoryId
        sections: [
          {
            // missing: name, subjectId
            questions: [
              {
                // missing: question, options, correctAnswer
                difficulty: "medium",
              },
            ],
          },
        ],
      };

      const result = validateJsonSchema(brokenTest);
      expect(result.missingFields.test).toContain("duration");
      expect(result.missingFields.test).toContain("totalQuestions");
      expect(result.missingFields.test).toContain("totalMarks");
      expect(result.missingFields.section).toContain("name");
      expect(result.missingFields.section).toContain("subjectId");
      expect(result.missingFields.question).toContain("question (or text)");
      expect(result.missingFields.question).toContain(
        "options (or options_bilingual)",
      );
      expect(result.missingFields.question).toContain(
        "correctAnswer (or correct_option_id)",
      );
    });

    it("detects unrecognized extra fields at all levels", () => {
      const testWithExtras = {
        title: "Test",
        duration: 30,
        totalQuestions: 1,
        totalMarks: 2,
        examCategoryId: 1,
        examId: 1,
        stageId: 1,
        testSeriesId: 1,
        categoryId: 1,
        customRandomTestKey: "unexpected",
        sections: [
          {
            name: "Section 1",
            subjectId: 1,
            customRandomSectionKey: 123,
            questions: [
              {
                question: "Q?",
                options: ["A", "B"],
                correctAnswer: 0,
                unknownQuestionMetadata: { foo: "bar" },
              },
            ],
          },
        ],
      };

      const result = validateJsonSchema(testWithExtras);
      expect(result.extraFields.test).toContain("customRandomTestKey");
      expect(result.extraFields.section).toContain("customRandomSectionKey");
      expect(result.extraFields.question).toContain("unknownQuestionMetadata");
    });

    it("accepts bilingual structure without flagging missing fields", () => {
      const bilingualTest = {
        title: "Bilingual Test",
        duration: 60,
        totalQuestions: 1,
        totalMarks: 2,
        examCategoryId: 1,
        examId: 2,
        stageId: 1,
        testSeriesId: 10,
        categoryId: 5,
        sections: [
          {
            name: "Section A",
            subjectId: 1,
            questions: [
              {
                text: {
                  en: "Who discovered gravity?",
                  hn: "गुरुत्वाकर्षण की खोज किसने की?",
                },
                options_bilingual: {
                  en: ["Newton", "Einstein"],
                  hn: ["न्यूटन", "आइंस्टीन"],
                },
                correct_option_id: 0,
                explanationHi: "आइजैक न्यूटन ने गुरुत्वाकर्षण की खोज की।",
              },
            ],
          },
        ],
      };

      const result = validateJsonSchema(bilingualTest);
      expect(result.missingFields.question).toHaveLength(0);
      expect(result.extraFields.question).not.toContain("text");
      expect(result.extraFields.question).not.toContain("options_bilingual");
      expect(result.extraFields.question).not.toContain("explanationHi");
    });

    it("supports wrapped test payloads: array of tests or { tests: [...] }", () => {
      const testA = {
        title: "Wrapped Test",
        duration: 45,
        totalQuestions: 0,
        totalMarks: 0,
        examCategoryId: 1,
        examId: 1,
        stageId: 1,
        testSeriesId: 1,
        categoryId: 1,
        sections: [],
      };

      const arrayRes = validateJsonSchema([testA]);
      expect(arrayRes.missingFields.test).toHaveLength(0);

      const wrappedRes = validateJsonSchema({ tests: [testA] });
      expect(wrappedRes.missingFields.test).toHaveLength(0);
    });
  });

  describe("validateRows (bulkImportService)", () => {
    it("validates well-formed question rows", () => {
      const rows = [
        {
          question: "What is H2O?",
          option_1: "Water",
          option_2: "Hydrogen",
          option_3: "Oxygen",
          option_4: "Helium",
          correct_option: 0,
        },
        {
          question_text: "What is NaCl?",
          option_1: "Salt",
          option_2: "Sugar",
          answer: "Salt",
        },
      ];

      const validation = bulkImportService.validateRows(rows);
      expect(validation.total).toBe(2);
      expect(validation.valid).toBe(2);
      expect(validation.invalid).toBe(0);
      expect(validation.errors).toHaveLength(0);
    });

    it("identifies rows missing questions, insufficient options, or missing answers", () => {
      const badRows = [
        // Row 1: missing question
        {
          option_1: "A",
          option_2: "B",
          correct_option: 0,
        },
        // Row 2: only 1 option
        {
          question: "Single option question",
          option_1: "Only option",
          correct_option: 0,
        },
        // Row 3: missing correct answer
        {
          question: "No answer specified",
          option_1: "A",
          option_2: "B",
        },
      ];

      const validation = bulkImportService.validateRows(badRows);
      expect(validation.total).toBe(3);
      expect(validation.valid).toBe(0);
      expect(validation.invalid).toBe(3);

      expect(validation.errors[0].row).toBe(1);
      expect(validation.errors[0].errors).toContain("Missing question text");

      expect(validation.errors[1].row).toBe(2);
      expect(validation.errors[1].errors).toContain(
        "At least 2 options required",
      );

      expect(validation.errors[2].row).toBe(3);
      expect(validation.errors[2].errors).toContain("Missing correct answer");
    });
  });
});

describe("full test import passages and identity", () => {
  const validQuestion = {
    questionText: "What is the theme?",
    options: ["A", "B"],
    correctAnswer: 0,
  };

  it("flags malformed top-level passages in preflight", () => {
    const errors = preflightFullTestImport({
      passages: [{ id: "p1" }],
      sections: [{ questions: [validQuestion] }],
    });
    expect(errors.map(({ path }) => path)).toContain("passages[0]");
  });

  it.each([undefined, [], [{ id: "p1", content: "Shared text" }]])(
    "flags dangling passage keys even when the catalog is absent or empty (%j)",
    (passages) => {
      const errors = preflightFullTestImport({
        passages,
        sections: [
          {
            passageKey: "missing-section",
            questions: [{ ...validQuestion, passageKey: "missing" }],
          },
        ],
      });
      expect(errors.map(({ path }) => path)).toEqual([
        "sections[0]",
        "sections[0].questions[0]",
      ]);
    },
  );

  it("rejects ambiguous passage keys and invalid database passage IDs", () => {
    const errors = preflightFullTestImport({
      passages: [
        { key: "p1", content: "Alpha" },
        { id: "p1", content: "Beta" },
      ],
      sections: [
        { passageKey: "p1", questions: [{ ...validQuestion, passageId: -1 }] },
      ],
    });
    expect(errors.map(({ path }) => path)).toEqual([
      "passages[1]",
      "sections[0].questions[0]",
    ]);
  });

  it("checks database passage references before writing a test", async () => {
    const client = await mockPool.connect();
    client.query.mockReset().mockResolvedValue({ rows: [] });
    const paper = {
      sections: [{ questions: [{ ...validQuestion, passageId: 404 }] }],
    };
    await expect(
      importFullTest(paper, { dryRun: true }),
    ).resolves.toMatchObject({
      errors: [
        {
          path: "sections[0].questions[0]",
          message: expect.stringContaining('Unknown passageId "404"'),
        },
      ],
    });
    await expect(importFullTest(paper)).rejects.toThrow(
      'Unknown passageId "404"',
    );
    expect(client.query.mock.calls.map(([sql]) => sql)).not.toContain(
      expect.stringContaining("INSERT INTO"),
    );
  });

  it("accepts inline passage text without top-level passages", () => {
    const errors = preflightFullTestImport({
      sections: [
        {
          questions: [{ ...validQuestion, passage: "Inline passage" }],
        },
      ],
    });
    expect(errors).toEqual([]);
  });

  it("generates stable option identities and maps the answer key", () => {
    const q = { options: ["A", "B", "C", "D"] };
    const { optionIds, correctOptionIds } = buildImportedQuestionIdentity(
      q,
      {},
      1,
    );
    expect(optionIds).toHaveLength(4);
    expect(new Set(optionIds).size).toBe(4);
    expect(
      optionIds.every((id) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          id,
        ),
      ),
    ).toBe(true);
    expect(correctOptionIds).toEqual([optionIds[1]]);
  });

  it("preserves valid supplied option ids and multi-answer keys", () => {
    const q = {
      options: ["A", "B", "C"],
      optionIds: [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
      ],
    };
    const { optionIds, correctOptionIds } = buildImportedQuestionIdentity(
      q,
      {},
      [0, 2],
    );
    expect(optionIds).toEqual(q.optionIds);
    expect(correctOptionIds).toEqual([q.optionIds[0], q.optionIds[2]]);
  });
});
