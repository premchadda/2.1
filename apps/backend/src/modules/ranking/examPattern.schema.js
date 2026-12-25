import { z } from "zod";

/**
 * Rational mark representation: { num, den } eliminates floating-point drift
 * on fractional negative markings such as -1/3 (SSC CGL / UPSC Prelims).
 */
export const RationalMarkSchema = z.union([
  z.number().finite(),
  z.object({
    num: z.number().int(),
    den: z.number().int().positive(),
  }),
]);

export const SectionRuleSchema = z.object({
  key: z.string().min(1).max(80),
  label: z.string().min(1).max(160),
  questionCount: z.number().int().nonnegative(),
  durationSec: z.number().int().positive().nullable().optional(),
  maxScoredAttempts: z.number().int().positive().nullable().optional(),
  isQualifying: z.boolean().default(false),
  qualifyingCutoff: z.number().finite().nullable().optional(),
  positiveMark: RationalMarkSchema.default({ num: 2, den: 1 }),
  negativeMark: RationalMarkSchema.default({ num: 1, den: 2 }),
  partialMode: z.enum(["none", "jee_adv_step", "proportional"]).default("none"),
  numericAbsTolerance: z.number().nonnegative().nullable().optional(),
  numericRelTolerance: z.number().nonnegative().nullable().optional(),
});

export const TieBreakerRuleSchema = z.enum([
  "score_desc",
  "accuracy_desc",
  "wrong_asc",
  "attempted_desc",
  "time_asc",
  "qualifying_score_desc",
]);

export const ExamPatternSchema = z.object({
  patternKey: z.string().min(1).max(120),
  version: z.number().int().positive().default(1),
  title: z.string().min(1).max(200),
  examId: z.number().int().positive().nullable().optional(),
  stageId: z.number().int().positive().nullable().optional(),
  effectiveFrom: z.string().datetime().nullable().optional(),
  effectiveTo: z.string().datetime().nullable().optional(),
  circularRef: z.string().max(255).nullable().optional(),
  totalDurationSec: z.number().int().positive().nullable().optional(),
  allowSectionSwitching: z.boolean().default(true),
  normalizationMode: z
    .enum(["none", "nta_percentile", "ssc_equipercentile", "z_score"])
    .default("none"),
  tieBreakers: z
    .array(TieBreakerRuleSchema)
    .default(["score_desc", "accuracy_desc", "wrong_asc", "time_asc"]),
  sections: z.array(SectionRuleSchema).min(1),
});

export const CreateStudyLinkSchema = z.object({
  questionId: z.number().int().positive(),
  linkType: z.enum(["book", "note_block", "video", "pdf_page", "external_ref"]),
  studyMaterialId: z.number().int().positive().nullable().optional(),
  kbBlockUid: z.string().max(120).nullable().optional(),
  videoId: z.string().max(100).nullable().optional(),
  pageNumber: z.number().int().positive().nullable().optional(),
  videoTimestampSec: z.number().int().nonnegative().nullable().optional(),
  label: z.string().min(1).max(255),
  excerpt: z.string().max(4000).nullable().optional(),
  isVerified: z.boolean().default(false),
});

export const NormalizationRunInputSchema = z.object({
  method: z.enum(["none", "nta_percentile", "ssc_equipercentile", "z_score"]),
  attempts: z
    .array(
      z.object({
        attemptId: z.union([z.number().int(), z.string()]),
        userId: z.union([z.number().int(), z.string()]),
        shiftKey: z.string().min(1).max(80).default("default"),
        rawScore: z.number().finite(),
        accuracy: z.number().finite().default(0),
        wrong: z.number().int().nonnegative().default(0),
        attempted: z.number().int().nonnegative().default(0),
        timeTakenSec: z.number().nonnegative().default(0),
        qualifyingPassed: z.boolean().default(true),
        qualifyingScore: z.number().finite().default(0),
      }),
    )
    .min(1),
  tieBreakers: z
    .array(TieBreakerRuleSchema)
    .default(["score_desc", "accuracy_desc", "wrong_asc", "time_asc"]),
});

// ── Living Knowledge Base (canonical JSON-AST blocks) ──────────────────────
export const KbBlockTypeSchema = z.enum([
  "heading",
  "paragraph",
  "formula",
  "formula_card",
  "trap_box",
  "pyq_embed",
  "table",
  "list",
  "callout",
  "video_clip",
]);

export const KbBlockSchema = z.object({
  blockUid: z.string().min(1).max(120),
  orderIndex: z.number().int().nonnegative().default(0),
  blockType: KbBlockTypeSchema,
  contentEn: z.record(z.string(), z.unknown()).default({}),
  contentHi: z.record(z.string(), z.unknown()).nullable().optional(),
  searchText: z.string().max(8000).optional(),
});

export const CreateKbDocumentSchema = z.object({
  slug: z
    .string()
    .min(2)
    .max(180)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, "slug must be URL-safe kebab-case"),
  title: z.string().min(1).max(255),
  titleHi: z.string().max(255).nullable().optional(),
  examId: z.number().int().positive().nullable().optional(),
  subjectId: z.number().int().positive().nullable().optional(),
  chapterId: z.number().int().positive().nullable().optional(),
  topicId: z.number().int().positive().nullable().optional(),
  docType: z
    .enum(["note", "book_chapter", "formula_sheet", "current_affairs"])
    .default("note"),
  sourceRef: z.string().max(255).nullable().optional(),
  changeSummary: z.string().max(1000).nullable().optional(),
  blocks: z.array(KbBlockSchema).max(500).default([]),
});

export const CreateKbRevisionSchema = z.object({
  sourceRef: z.string().max(255).nullable().optional(),
  changeSummary: z.string().max(1000).nullable().optional(),
  blocks: z.array(KbBlockSchema).min(1).max(500),
});

export const VerifyMathSchema = z.object({
  lhs: z.string().min(1).max(256),
  rhs: z.string().min(1).max(256),
  numericTolerance: z.number().nonnegative().max(1).optional(),
});

export const CreateQuestionTemplateSchema = z.object({
  slug: z
    .string()
    .min(2)
    .max(160)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/i, "slug must be URL-safe kebab-case"),
  subjectId: z.number().int().positive().nullable().optional(),
  chapterId: z.number().int().positive().nullable().optional(),
  topicId: z.number().int().positive().nullable().optional(),
  difficulty: z.enum(["easy", "medium", "hard"]).default("medium"),
  stemEn: z.string().min(1).max(4000),
  stemHi: z.string().max(4000).nullable().optional(),
  paramsSchema: z.record(z.string(), z.unknown()).default({}),
  answerExpr: z.string().min(1).max(256),
  solutionStepsJson: z.array(z.unknown()).default([]),
});
