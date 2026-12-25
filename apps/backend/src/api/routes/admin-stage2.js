import express from "express";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { pool } from "../../infrastructure/database/postgres-helpers.js";
import {
  CreateKbDocumentSchema,
  CreateKbRevisionSchema,
  CreateQuestionTemplateSchema,
  CreateStudyLinkSchema,
  ExamPatternSchema,
  NormalizationRunInputSchema,
  VerifyMathSchema,
} from "../../modules/ranking/examPattern.schema.js";
import { runNormalization } from "../../modules/ranking/normalization.service.js";
import { verifyMathEquivalence } from "../../modules/ai/mathVerifier.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { validStudyLinkTargetSql } from "../../modules/ranking/studyLinkTarget.sql.js";

function extractBlockSearchText(block) {
  if (block.searchText && block.searchText.trim())
    return block.searchText.trim();
  const parts = [];
  for (const obj of [block.contentEn, block.contentHi]) {
    if (!obj || typeof obj !== "object") continue;
    for (const val of Object.values(obj)) {
      if (typeof val === "string") parts.push(val);
      else if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "string") parts.push(item);
        }
      }
    }
  }
  return parts.join(" ").slice(0, 8000);
}

const router = express.Router();

// ── 1. Versioned Exam Pattern Profiles ─────────────────────────────────────
router.get(
  "/exam-patterns",
  asyncHandler(async (req, res) => {
    const examId = req.query.examId ? Number(req.query.examId) : null;
    const params = [];
    let where = "";
    if (Number.isInteger(examId) && examId > 0) {
      params.push(examId);
      where = "WHERE exam_id = $1";
    }
    const { rows } = await pool.query(
      `SELECT id, exam_id, stage_id, pattern_key, version, title, status,
              effective_from, effective_to, circular_ref, normalization_mode,
              schema_json, published_at, created_at, updated_at
         FROM public.exam_pattern_profiles
         ${where}
        ORDER BY pattern_key ASC, version DESC
        LIMIT 200`,
      params,
    );
    return res.json({ success: true, data: rows });
  }),
);

router.post(
  "/exam-patterns",
  asyncHandler(async (req, res) => {
    const parsed = ExamPatternSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid exam pattern schema",
        errors: parsed.error.issues,
      });
    }
    const p = parsed.data;
    const { rows } = await pool.query(
      `INSERT INTO public.exam_pattern_profiles
         (exam_id, stage_id, pattern_key, version, title, status,
          effective_from, effective_to, circular_ref, normalization_mode,
          schema_json, created_by)
       VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9,$10::jsonb,$11)
       RETURNING id, exam_id, stage_id, pattern_key, version, title, status,
                 effective_from, effective_to, circular_ref, normalization_mode,
                 schema_json, created_at`,
      [
        p.examId ?? null,
        p.stageId ?? null,
        p.patternKey,
        p.version,
        p.title,
        p.effectiveFrom ?? null,
        p.effectiveTo ?? null,
        p.circularRef ?? null,
        p.normalizationMode,
        JSON.stringify(p),
        req.user?.id ?? null,
      ],
    );
    return res.status(201).json({ success: true, data: rows[0] });
  }),
);

router.post(
  "/exam-patterns/:id/publish",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, message: "Invalid id" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const target = await client.query(
        "SELECT id, pattern_key FROM public.exam_pattern_profiles WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (target.rows.length === 0) {
        await client.query("ROLLBACK");
        return res
          .status(404)
          .json({ success: false, message: "Pattern profile not found" });
      }
      await client.query(
        `UPDATE public.exam_pattern_profiles
            SET status = 'superseded', updated_at = NOW()
          WHERE pattern_key = $1 AND status = 'published' AND id <> $2`,
        [target.rows[0].pattern_key, id],
      );
      const { rows } = await client.query(
        `UPDATE public.exam_pattern_profiles
            SET status = 'published', published_at = NOW(), updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [id],
      );
      await client.query("COMMIT");
      return res.json({ success: true, data: rows[0] });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }),
);

// ── 2. Normalization Dry-Run Preview (Zero Write Side-Effects) ─────────────
router.post(
  "/normalization/preview",
  asyncHandler(async (req, res) => {
    const parsed = NormalizationRunInputSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid normalization input",
        errors: parsed.error.issues,
      });
    }
    const summary = runNormalization(parsed.data.attempts, {
      method: parsed.data.method,
      tieBreakers: parsed.data.tieBreakers,
    });
    return res.json({ success: true, data: summary });
  }),
);

// ── 3. PYP Question -> Book / Note / Video Study Links ─────────────────────
router.get(
  "/study-links",
  asyncHandler(async (req, res) => {
    const questionId = Number(req.query.questionId);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "questionId is required" });
    }
    const { rows } = await pool.query(
      `SELECT id, question_id, link_type, study_material_id, kb_block_uid,
              video_id, page_number, video_timestamp_sec, label, excerpt,
              is_verified, created_at
         FROM public.question_study_links
        WHERE question_id = $1
        ORDER BY id ASC`,
      [questionId],
    );
    return res.json({ success: true, data: rows });
  }),
);

router.post(
  "/study-links",
  asyncHandler(async (req, res) => {
    const parsed = CreateStudyLinkSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid study link payload",
        errors: parsed.error.issues,
      });
    }
    const l = parsed.data;
    const { rows } = await pool.query(
      `WITH input(question_id, link_type, study_material_id, kb_block_uid, video_id,
                    page_number, video_timestamp_sec, label, excerpt, is_verified, created_by) AS (
         VALUES ($1::int,$2::text,$3::int,$4::text,$5::text,$6::int,$7::int,$8::text,$9::text,$10::boolean,$11::int)
       )
       INSERT INTO public.question_study_links
         (question_id, link_type, study_material_id, kb_block_uid, video_id,
          page_number, video_timestamp_sec, label, excerpt, is_verified, created_by)
       SELECT * FROM input l WHERE NOT l.is_verified OR (${validStudyLinkTargetSql("l")})
       RETURNING *`,
      [
        l.questionId,
        l.linkType,
        l.studyMaterialId ?? null,
        l.kbBlockUid ?? null,
        l.videoId ?? null,
        l.pageNumber ?? null,
        l.videoTimestampSec ?? null,
        l.label,
        l.excerpt ?? null,
        l.isVerified,
        req.user?.id ?? null,
      ],
    );
    if (!rows.length) {
      return res
        .status(400)
        .json({
          success: false,
          message: "Study link target is not available for verification",
        });
    }
    await invalidateResponseCache("kb-public").catch(() => {});
    return res.status(201).json({ success: true, data: rows[0] });
  }),
);

// Review the exact persisted reference. Admin mount already enforces
// permissions, and the DB UPDATE policy independently requires admin identity.
router.patch(
  "/study-links/:id/verification",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const { isVerified } = req.body ?? {};
    if (
      !Number.isSafeInteger(id) ||
      id <= 0 ||
      typeof isVerified !== "boolean"
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid id or verification state" });
    }
    const { rows } = await pool.query(
      `UPDATE public.question_study_links l
          SET is_verified = $2::boolean
        WHERE l.id = $1
          AND (NOT $2::boolean OR (${validStudyLinkTargetSql("l")}))
        RETURNING l.*`,
      [id, isVerified],
    );
    if (!rows.length) {
      const existing = await pool.query(
        "SELECT id FROM public.question_study_links WHERE id = $1",
        [id],
      );
      return res.status(existing.rows.length ? 400 : 404).json({
        success: false,
        message: existing.rows.length
          ? "Study link target is not available for verification"
          : "Study link not found",
      });
    }
    await invalidateResponseCache("kb-public").catch(() => {});
    return res.json({ success: true, data: rows[0] });
  }),
);

router.delete(
  "/study-links/:id",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ success: false, message: "Invalid id" });
    }
    const del = await pool.query(
      "DELETE FROM public.question_study_links WHERE id = $1 RETURNING id",
      [id],
    );
    if (del.rowCount) {
      await invalidateResponseCache("kb-public").catch(() => {});
    }
    return res
      .status(del.rowCount ? 200 : 404)
      .json({ success: Boolean(del.rowCount) });
  }),
);

// ── 4. Living KB Gap Queue (HITL Review) ───────────────────────────────────
router.get(
  "/kb/gaps",
  asyncHandler(async (req, res) => {
    const status = String(req.query.status || "open");
    const allowed = new Set(["open", "drafted", "resolved", "dismissed"]);
    const safeStatus = allowed.has(status) ? status : "open";
    const { rows } = await pool.query(
      `SELECT id, source_type, source_ref, topic_label, best_similarity,
              suggested_patch_json, status, created_at, updated_at
         FROM public.kb_gaps
        WHERE status = $1
        ORDER BY created_at DESC
        LIMIT 100`,
      [safeStatus],
    );
    return res.json({ success: true, data: rows });
  }),
);

router.post(
  "/kb/gaps/:id/status",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    const status = String(req.body?.status || "");
    const allowed = new Set(["open", "drafted", "resolved", "dismissed"]);
    if (!Number.isInteger(id) || id <= 0 || !allowed.has(status)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid id or status" });
    }
    const { rows } = await pool.query(
      `UPDATE public.kb_gaps
          SET status = $1, reviewed_by = $2, updated_at = NOW()
        WHERE id = $3
        RETURNING *`,
      [status, req.user?.id ?? null, id],
    );
    return res
      .status(rows.length ? 200 : 404)
      .json({ success: Boolean(rows.length), data: rows[0] || null });
  }),
);

// ── 5. Living Knowledge Base CRUD & Atomic Revision Publishing ─────────────
router.get(
  "/kb/documents",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT d.id, d.slug, d.title, d.title_hi, d.exam_id, d.subject_id,
              d.chapter_id, d.topic_id, d.doc_type, d.status,
              d.published_revision_id, d.created_at, d.updated_at,
              r.revision_number AS published_revision_number,
              (SELECT COUNT(*)::int FROM public.kb_revisions rv WHERE rv.document_id = d.id) AS revision_count
         FROM public.kb_documents d
         LEFT JOIN public.kb_revisions r ON r.id = d.published_revision_id
        ORDER BY d.updated_at DESC
        LIMIT 200`,
    );
    return res.json({ success: true, data: rows });
  }),
);

router.post(
  "/kb/documents",
  asyncHandler(async (req, res) => {
    const parsed = CreateKbDocumentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid KB document payload",
        errors: parsed.error.issues,
      });
    }
    const d = parsed.data;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const docRes = await client.query(
        `INSERT INTO public.kb_documents
           (slug, title, title_hi, exam_id, subject_id, chapter_id, topic_id,
            doc_type, status, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9)
         RETURNING *`,
        [
          d.slug.toLowerCase(),
          d.title,
          d.titleHi ?? null,
          d.examId ?? null,
          d.subjectId ?? null,
          d.chapterId ?? null,
          d.topicId ?? null,
          d.docType,
          req.user?.id ?? null,
        ],
      );
      const doc = docRes.rows[0];
      const revRes = await client.query(
        `INSERT INTO public.kb_revisions
           (document_id, revision_number, status, source_ref, change_summary, created_by)
         VALUES ($1, 1, 'draft', $2, $3, $4)
         RETURNING *`,
        [
          doc.id,
          d.sourceRef ?? null,
          d.changeSummary ?? "Initial draft",
          req.user?.id ?? null,
        ],
      );
      const rev = revRes.rows[0];
      for (let i = 0; i < d.blocks.length; i += 1) {
        const b = d.blocks[i];
        await client.query(
          `INSERT INTO public.kb_blocks
             (revision_id, block_uid, order_index, block_type, content_en, content_hi, search_text)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
          [
            rev.id,
            b.blockUid,
            b.orderIndex ?? i,
            b.blockType,
            JSON.stringify(b.contentEn || {}),
            b.contentHi ? JSON.stringify(b.contentHi) : null,
            extractBlockSearchText(b),
          ],
        );
      }
      await client.query("COMMIT");
      return res.status(201).json({
        success: true,
        data: { document: doc, revision: rev, blockCount: d.blocks.length },
      });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      if (err?.code === "23505") {
        return res.status(409).json({
          success: false,
          message: "A KB document with this slug already exists",
        });
      }
      throw err;
    } finally {
      client.release();
    }
  }),
);

router.get(
  "/kb/documents/:id/revisions",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid document id" });
    }
    const { rows } = await pool.query(
      `SELECT r.id, r.document_id, r.revision_number, r.status, r.source_ref,
              r.change_summary, r.approved_at, r.created_at,
              (SELECT COUNT(*)::int FROM public.kb_blocks b WHERE b.revision_id = r.id) AS block_count
         FROM public.kb_revisions r
        WHERE r.document_id = $1
        ORDER BY r.revision_number DESC`,
      [id],
    );
    return res.json({ success: true, data: rows });
  }),
);

router.post(
  "/kb/documents/:id/revisions",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid document id" });
    }
    const parsed = CreateKbRevisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid KB revision payload",
        errors: parsed.error.issues,
      });
    }
    const payload = parsed.data;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const docCheck = await client.query(
        "SELECT id FROM public.kb_documents WHERE id = $1 FOR UPDATE",
        [id],
      );
      if (docCheck.rows.length === 0) {
        await client.query("ROLLBACK");
        return res
          .status(404)
          .json({ success: false, message: "KB document not found" });
      }
      const nextNumRes = await client.query(
        "SELECT COALESCE(MAX(revision_number), 0)::int + 1 AS next_num FROM public.kb_revisions WHERE document_id = $1",
        [id],
      );
      const revRes = await client.query(
        `INSERT INTO public.kb_revisions
           (document_id, revision_number, status, source_ref, change_summary, created_by)
         VALUES ($1,$2,'draft',$3,$4,$5)
         RETURNING *`,
        [
          id,
          nextNumRes.rows[0].next_num,
          payload.sourceRef ?? null,
          payload.changeSummary ?? null,
          req.user?.id ?? null,
        ],
      );
      const rev = revRes.rows[0];
      for (let i = 0; i < payload.blocks.length; i += 1) {
        const b = payload.blocks[i];
        await client.query(
          `INSERT INTO public.kb_blocks
             (revision_id, block_uid, order_index, block_type, content_en, content_hi, search_text)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
          [
            rev.id,
            b.blockUid,
            b.orderIndex ?? i,
            b.blockType,
            JSON.stringify(b.contentEn || {}),
            b.contentHi ? JSON.stringify(b.contentHi) : null,
            extractBlockSearchText(b),
          ],
        );
      }
      await client.query(
        "UPDATE public.kb_documents SET updated_at = NOW() WHERE id = $1",
        [id],
      );
      await client.query("COMMIT");
      return res.status(201).json({
        success: true,
        data: { revision: rev, blockCount: payload.blocks.length },
      });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }),
);

router.get(
  "/kb/revisions/:revisionId/blocks",
  asyncHandler(async (req, res) => {
    const revisionId = Number(req.params.revisionId);
    if (!Number.isInteger(revisionId) || revisionId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid revisionId" });
    }
    const { rows } = await pool.query(
      `SELECT id, revision_id, block_uid, order_index, block_type,
              content_en, content_hi, search_text
         FROM public.kb_blocks
        WHERE revision_id = $1
        ORDER BY order_index ASC, id ASC`,
      [revisionId],
    );
    return res.json({ success: true, data: rows });
  }),
);

router.post(
  "/kb/revisions/:revisionId/publish",
  asyncHandler(async (req, res) => {
    const revisionId = Number(req.params.revisionId);
    if (!Number.isInteger(revisionId) || revisionId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid revisionId" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const target = await client.query(
        "SELECT id, document_id FROM public.kb_revisions WHERE id = $1 FOR UPDATE",
        [revisionId],
      );
      if (target.rows.length === 0) {
        await client.query("ROLLBACK");
        return res
          .status(404)
          .json({ success: false, message: "Revision not found" });
      }
      const docId = target.rows[0].document_id;
      await client.query(
        `UPDATE public.kb_revisions
            SET status = 'superseded'
          WHERE document_id = $1 AND status = 'approved' AND id <> $2`,
        [docId, revisionId],
      );
      const approved = await client.query(
        `UPDATE public.kb_revisions
            SET status = 'approved', approved_by = $1, approved_at = NOW()
          WHERE id = $2
          RETURNING *`,
        [req.user?.id ?? null, revisionId],
      );
      await client.query(
        `UPDATE public.kb_documents
            SET published_revision_id = $1, status = 'published', updated_at = NOW()
          WHERE id = $2`,
        [revisionId, docId],
      );
      await client.query("COMMIT");
      await invalidateResponseCache("kb-public").catch(() => {});
      return res.json({ success: true, data: approved.rows[0] });
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }),
);

// ── 6. Parametric Question Templates & Safe SymPy Math Verifier ────────────
router.get(
  "/question-templates",
  asyncHandler(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, slug, subject_id, chapter_id, topic_id, difficulty,
              stem_en, stem_hi, params_schema, answer_expr, status, updated_at
         FROM public.question_templates
        ORDER BY updated_at DESC
        LIMIT 200`,
    );
    return res.json({ success: true, data: rows });
  }),
);

router.post(
  "/question-templates",
  asyncHandler(async (req, res) => {
    const parsed = CreateQuestionTemplateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid question template payload",
        errors: parsed.error.issues,
      });
    }
    const t = parsed.data;
    const { rows } = await pool.query(
      `INSERT INTO public.question_templates
         (slug, subject_id, chapter_id, topic_id, difficulty, stem_en, stem_hi,
          params_schema, answer_expr, solution_steps_json, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,'draft',$11)
       RETURNING *`,
      [
        t.slug.toLowerCase(),
        t.subjectId ?? null,
        t.chapterId ?? null,
        t.topicId ?? null,
        t.difficulty,
        t.stemEn,
        t.stemHi ?? null,
        JSON.stringify(t.paramsSchema || {}),
        t.answerExpr,
        JSON.stringify(t.solutionStepsJson || []),
        req.user?.id ?? null,
      ],
    );
    return res.status(201).json({ success: true, data: rows[0] });
  }),
);

router.post(
  "/math/verify",
  asyncHandler(async (req, res) => {
    const parsed = VerifyMathSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        message: "Invalid math verification payload",
        errors: parsed.error.issues,
      });
    }
    const result = await verifyMathEquivalence(
      parsed.data.lhs,
      parsed.data.rhs,
      {
        numericTolerance: parsed.data.numericTolerance,
      },
    );
    return res.json({ success: true, data: result });
  }),
);

// ── 7. PYP Relationship Summary (Family / Variant / Study-Link Coverage) ───
router.get(
  "/pyq-analysis/summary",
  asyncHandler(async (_req, res) => {
    try {
      const [linksRes, gapsRes, familiesRes] = await Promise.all([
        pool.query(
          `SELECT COUNT(*)::int AS total_links,
                  COUNT(*) FILTER (WHERE is_verified)::int AS verified_links,
                  COUNT(DISTINCT question_id)::int AS linked_questions
             FROM public.question_study_links`,
        ),
        pool.query(
          `SELECT status, COUNT(*)::int AS count
             FROM public.kb_gaps
            GROUP BY status`,
        ),
        pool
          .query(
            `SELECT
               (SELECT COUNT(*)::int FROM public.question_families) AS families,
               (SELECT COUNT(*)::int FROM public.question_variants) AS variants`,
          )
          .catch(() => ({ rows: [{ families: 0, variants: 0 }] })),
      ]);
      return res.json({
        success: true,
        data: {
          studyLinks: linksRes.rows[0] || {
            total_links: 0,
            verified_links: 0,
            linked_questions: 0,
          },
          kbGapsByStatus: gapsRes.rows || [],
          identityGraph: familiesRes.rows[0] || { families: 0, variants: 0 },
        },
      });
    } catch (err) {
      if (err?.code === "42P01") {
        return res.json({
          success: true,
          data: {
            studyLinks: {
              total_links: 0,
              verified_links: 0,
              linked_questions: 0,
            },
            kbGapsByStatus: [],
            identityGraph: { families: 0, variants: 0 },
            migrationPending: true,
          },
        });
      }
      throw err;
    }
  }),
);

export default router;
