import { describe, it, expect, jest } from "@jest/globals";
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: {
      query: jest.fn(() => {
        throw new Error("DB access not allowed in benchmark");
      }),
    },
    execSavepoint: jest.fn(),
  }),
);
const { parseCSVData, parseCSVBuffer, parseExcelData, parseSpreadsheetBuffer, safeReadWorkbook } =
  await import("../services/import/enhancedImporter.js");
import { buildSectionScores } from "../modules/attempts/sectionScoreRollup.js";
import {
  prepareWeakTopics,
  scoreTestForTopics,
  firstMatchingWeakTopic,
} from "../services/core/recommendationMatching.js";
import mathService, { getMathCacheStats } from "../modules/ai/mathService.js";
import { verifyMathEquivalence } from "../modules/ai/mathVerifier.js";
import {
  scoreQuestionAnswer,
  resolveQuestionMarks,
} from "../shared/utils/scoreAttempt.js";

describe("wave4 import and math regressions", () => {
  it("CSV preserves multiline Hindi, escaped quote, BOM, zero and missing negative mark", () => {
    const csv =
      '\ufeffquestion,option_1,option_2,answer,explanation,marks,negative_marks\r\n"प्रश्न, क्या है?",0,1,1,"पहली पंक्ति\r\nदूसरी ""पंक्ति""",2,0\r\nNext,A,B,2,ok,1,\n';
    const raw = parseCSVBuffer(Buffer.from(csv));
    expect(raw).toEqual([
      {
        question: "प्रश्न, क्या है?",
        option_1: "0",
        option_2: "1",
        answer: "1",
        explanation: 'पहली पंक्ति\r\nदूसरी "पंक्ति"',
        marks: "2",
        negative_marks: "0",
      },
      {
        question: "Next",
        option_1: "A",
        option_2: "B",
        answer: "2",
        explanation: "ok",
        marks: "1",
        negative_marks: "",
      },
    ]);
    const rows = parseCSVData(csv);
    expect(rows[0]).toMatchObject({
      question: "प्रश्न, क्या है?",
      option_1: "0",
      negative_marks: 0,
      solution_text: 'पहली पंक्ति\r\nदूसरी "पंक्ति"',
    });
    expect(rows[1].negative_marks).toBe(0.5);
    expect(
      parseCSVData("question,negative_marks\na,NaN")[0].negative_marks,
    ).toBe(0.5);
    expect(() => parseCSVData('question,answer\n"never ends,1')).toThrow(
      /Unclosed/,
    );
    expect(() =>
      parseCSVBuffer(Buffer.from("question,answer\na,1,extra")),
    ).toThrow(/more fields/);
    expect(() =>
      parseCSVBuffer(Buffer.from("__proto__,question\nvalue,text")),
    ).toThrow(/Unsafe/);
  });
  it("real XLSX parser handles numeric zero choices and finite default marks", async () => {
    const X = (await import("xlsx-js-style")).default;
    const workbook = X.utils.book_new();
    X.utils.book_append_sheet(
      workbook,
      X.utils.json_to_sheet([
        {
          question: "संख्या?",
          option_1: 0,
          option_2: 1,
          answer: 1,
          marks: 2,
          negative_marks: 0,
        },
        {
          question: "Another",
          option_1: "A",
          option_2: "B",
          answer: 2,
          negative_marks: "NaN",
        },
      ]),
      "Questions",
    );
    const file = X.write(workbook, { type: "buffer", bookType: "xlsx" });
    expect((await parseSpreadsheetBuffer(file))[0]).toMatchObject({
      option_1: 0,
      negative_marks: 0,
    });
    const rows = await parseExcelData(file, "sample.xlsx");
    expect(rows[0]).toMatchObject({
      option_1: 0,
      answer: 1,
      marks: 2,
      negative_marks: 0,
    });
    expect(rows[1].negative_marks).toBe(0.5);
  });
  it("refuses SheetJS truncated or excessive sparse sheet extents", async () => {
    const X = (await import("xlsx-js-style")).default;
    const mock = (extent) => ({
      utils: X.utils,
      read: () => ({
        SheetNames: ["Q"],
        Sheets: { Q: { "!ref": "A1:B2", "!fullref": extent } },
      }),
    });
    expect(() =>
      safeReadWorkbook(mock("A1:B50002"), Buffer.from("dummy")),
    ).toThrow(/row limit/);
    expect(() =>
      safeReadWorkbook(mock("A1:XFD2"), Buffer.from("dummy")),
    ).toThrow(/column limit/);
  });
  it("section rollup preserves matching by name or ID, duplicate IDs and exact mark order", () => {
    const questions = [
      { id: 1, section_id: 99, section: "math", marks: 1 },
      { id: 2, section_id: 99, section: "99", marks: 2 },
      { id: 3, section_id: 1, section: "math", positive_marks: 3 },
      { id: 3, section_id: 99, section: "math" },
    ];
    const evaluated = [
      { questionId: 1, isCorrect: true, marks: 1 },
      { questionId: 2, isWrong: true, marks: -1 / 3 },
      { questionId: 3, isCorrect: true, marks: 0.333333333333 },
    ];
    expect(
      buildSectionScores(
        questions,
        evaluated,
        { 99: 40, MATH: 31, missing: 0 },
        4,
      ),
    ).toEqual({
      99: {
        score: 1,
        totalMarks: 7,
        correct: 2,
        wrong: 1,
        unattempted: 0,
        timeSpent: 40,
      },
      MATH: {
        score: 1.33,
        totalMarks: 8,
        correct: 2,
        wrong: 0,
        unattempted: 1,
        timeSpent: 31,
      },
      missing: {
        score: 0,
        totalMarks: 0,
        correct: 0,
        wrong: 0,
        unattempted: 0,
        timeSpent: 0,
      },
    });
  });
  it("topic matching avoids false prefix/empty matches and handles Hindi canonical equivalents", () => {
    const topics = prepareWeakTopics([
      { topic: "topic_1", subject: "", accuracy: 20, attempts: 5 },
      { topic: "क़लम", subject: "गणित", accuracy: 40, attempts: 3 },
    ]);
    expect(scoreTestForTopics({ title: "topic_10" }, topics)).toEqual({
      score: 0,
      matchedTopics: [],
    });
    expect(
      scoreTestForTopics({ title: "topic_1 practice" }, topics).matchedTopics,
    ).toHaveLength(1);
    expect(
      scoreTestForTopics({ title: "क़लम गणित" }, topics).matchedTopics,
    ).toHaveLength(1);
    expect(firstMatchingWeakTopic("topic_10", topics)).toBeUndefined();
    expect(firstMatchingWeakTopic("क़लम", topics)?.topic).toBe("क़लम");
  });
  it("preserves exact grading convention including negative numeric answer and explicit decimal penalty", () => {
    const question = { question_type: "numeric" };
    expect(
      scoreQuestionAnswer({
        question,
        selectedOption: -1,
        correctOption: -1,
        positive: 2,
        negative: 0.5,
      }),
    ).toMatchObject({ isCorrect: true, delta: 2 });
    expect(
      resolveQuestionMarks({ marks: 1, negativeMarks: 0.33 }).negative,
    ).toBe(0.33);
    expect(resolveQuestionMarks({ marks: 1 }).negative).toBe(1 / 3);
  });
  it("KaTeX deterministic cache preserves outputs, keeps size bounded and validation caps", async () => {
    expect(await mathService.renderMath("साधारण पाठ")).toBe("साधारण पाठ");
    const a = await mathService.renderMath("Solve $x^2+1$");
    const b = await mathService.renderMath("Simplify $x^2+1$");
    expect(a.slice(6)).toBe(b.slice(9));
    expect(a).toContain("katex");
    expect(getMathCacheStats().entries).toBeGreaterThanOrEqual(1);
    expect(
      await mathService.validateMathExpression("x".repeat(2001)),
    ).toMatchObject({ valid: false });
    expect(
      await mathService.validateMathExpression("\\def\\self{\\self}\\self"),
    ).toMatchObject({ valid: false });
    await expect(mathService.renderBatch(Array(51).fill("hi"))).rejects.toThrow(
      /50/,
    );
    for (let i = 0; i < 550; i++) await mathService.renderMath(`$x+${i}$`);
    expect(getMathCacheStats().entries).toBeLessThanOrEqual(512);
    expect(getMathCacheStats().estimatedBytes).toBeLessThanOrEqual(
      4 * 1024 * 1024,
    );
  });
  it("local verifier keeps correct evidence and safely rejects too-large jobs", async () => {
    const lhs = "(x+1)^2",
      rhs = "x^2+2*x+1";
    const first = await verifyMathEquivalence(lhs, rhs, { timeoutMs: 10000 });
    expect(first).toMatchObject({ available: true, equivalent: true });
    const second = await verifyMathEquivalence(lhs, rhs, { timeoutMs: 10000 });
    expect(second).toEqual(first);
    expect(await verifyMathEquivalence("x".repeat(257), "1")).toMatchObject({
      equivalent: null,
    });
  }, 20000);
});
