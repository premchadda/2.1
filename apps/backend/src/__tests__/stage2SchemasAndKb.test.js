import {
  CreateKbDocumentSchema,
  CreateKbRevisionSchema,
  CreateQuestionTemplateSchema,
  VerifyMathSchema,
} from "../modules/ranking/examPattern.schema.js";
import { verifyMathEquivalence } from "../modules/ai/mathVerifier.js";

describe("Stage 2 Living KB, Template & Math Verifier schemas", () => {
  test("validates kebab-case bilingual KB document with blocks", () => {
    const parsed = CreateKbDocumentSchema.safeParse({
      slug: "algebra-identities-ssc",
      title: "Algebra Identities",
      titleHi: "बीजगणितीय सर्वसमिकाएं",
      docType: "formula_sheet",
      blocks: [
        {
          blockUid: "b1",
          orderIndex: 0,
          blockType: "formula_card",
          contentEn: { latex: "(a+b)^2 = a^2 + 2ab + b^2" },
          contentHi: { latex: "(a+b)^2 = a^2 + 2ab + b^2" },
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  test("rejects invalid KB slug and unsupported block type", () => {
    expect(
      CreateKbDocumentSchema.safeParse({
        slug: "Bad Slug With Spaces!",
        title: "Invalid",
      }).success,
    ).toBe(false);
    expect(
      CreateKbRevisionSchema.safeParse({
        blocks: [{ blockUid: "x", blockType: "raw_script", contentEn: {} }],
      }).success,
    ).toBe(false);
  });

  test("validates parametric question template schema", () => {
    const res = CreateQuestionTemplateSchema.safeParse({
      slug: "profit-loss-markup-v1",
      difficulty: "medium",
      stemEn: "If CP is {{cp}} and profit is {{p}}%, find SP.",
      paramsSchema: { cp: [100, 500], p: [10, 25] },
      answerExpr: "cp * (1 + p/100)",
    });
    expect(res.success).toBe(true);
  });

  test("VerifyMathSchema enforces non-empty bounded strings", () => {
    expect(VerifyMathSchema.safeParse({ lhs: "", rhs: "1" }).success).toBe(
      false,
    );
    expect(VerifyMathSchema.safeParse({ lhs: "x+1", rhs: "1+x" }).success).toBe(
      true,
    );
  });

  test("verifyMathEquivalence checks algebraic identity and blocks unsafe tokens", async () => {
    // Exercise the actual Python integration. Allow a cold SymPy import on
    // CI runners without altering the application's production timeout.
    const options = { timeoutMs: 10000 };
    const eq = await verifyMathEquivalence("(x + 1)^2", "x^2 + 2*x + 1", options);
    expect(eq.available).toBe(true);
    expect(eq.equivalent).toBe(true);

    const blocked = await verifyMathEquivalence("__import__('os')", "0", options);
    expect(blocked.available).toBe(true);
    expect(blocked.equivalent).toBeNull();
    expect(blocked.reason).toContain("Unsupported token");
  }, 25000);
});
