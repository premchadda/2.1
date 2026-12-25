import express from "express";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { pool } from "../../infrastructure/database/postgres-helpers.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";
import {
  activeStudyMaterialSql,
  validStudyLinkTargetSql,
} from "../../modules/ranking/studyLinkTarget.sql.js";

const router = express.Router();

/**
 * Public read-only Living Knowledge Base & Study-Link API (Stage 2)
 * Serves published canonical JSON-AST blocks for BlockNotesReader.jsx and
 * verified question -> book/note/video study links. Gracefully returns empty
 * payloads if migration 199_* has not been applied on a local environment.
 */
router.get(
  "/documents",
  responseCache("kb-public", 120),
  asyncHandler(async (req, res) => {
    const conditions = [
      "d.status = 'published'",
      "d.published_revision_id IS NOT NULL",
    ];
    const params = [];

    for (const [queryKey, col] of [
      ["examId", "d.exam_id"],
      ["subjectId", "d.subject_id"],
      ["chapterId", "d.chapter_id"],
      ["topicId", "d.topic_id"],
    ]) {
      const raw = req.query[queryKey];
      if (raw !== undefined && raw !== "") {
        const num = Number(raw);
        if (!Number.isInteger(num) || num <= 0) {
          return res
            .status(400)
            .json({ success: false, message: `Invalid ${queryKey}` });
        }
        params.push(num);
        conditions.push(`${col} = $${params.length}`);
      }
    }

    try {
      const { rows } = await pool.query(
        `SELECT d.id, d.slug, d.title, d.title_hi, d.exam_id, d.subject_id,
                d.chapter_id, d.topic_id, d.doc_type, d.updated_at,
                r.revision_number
           FROM public.kb_documents d
           JOIN public.kb_revisions r ON r.id = d.published_revision_id
          WHERE ${conditions.join(" AND ")}
          ORDER BY d.updated_at DESC
          LIMIT 100`,
        params,
      );
      return res.json({ success: true, data: rows });
    } catch (err) {
      if (err?.code === "42P01") {
        return res.json({ success: true, data: [] });
      }
      throw err;
    }
  }),
);

router.get(
  "/documents/:slug",
  responseCache("kb-public", 120),
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || "")
      .trim()
      .toLowerCase();
    if (!slug || slug.length > 180) {
      return res.status(400).json({ success: false, message: "Invalid slug" });
    }

    try {
      const docRes = await pool.query(
        `SELECT d.id, d.slug, d.title, d.title_hi, d.exam_id, d.subject_id,
                d.chapter_id, d.topic_id, d.doc_type, d.updated_at,
                d.published_revision_id, r.revision_number, r.approved_at
           FROM public.kb_documents d
           JOIN public.kb_revisions r ON r.id = d.published_revision_id
          WHERE d.slug = $1
            AND d.status = 'published'
          LIMIT 1`,
        [slug],
      );
      if (docRes.rows.length === 0) {
        return res
          .status(404)
          .json({ success: false, message: "Published note not found" });
      }
      const doc = docRes.rows[0];
      const blocksRes = await pool.query(
        `SELECT block_uid, order_index, block_type, content_en, content_hi
           FROM public.kb_blocks
          WHERE revision_id = $1
          ORDER BY order_index ASC, id ASC`,
        [doc.published_revision_id],
      );
      return res.json({
        success: true,
        data: { ...doc, blocks: blocksRes.rows },
      });
    } catch (err) {
      if (err?.code === "42P01") {
        return res
          .status(404)
          .json({ success: false, message: "Published note not found" });
      }
      throw err;
    }
  }),
);

router.get(
  "/questions/:questionId/study-links",
  responseCache("kb-public", 120),
  asyncHandler(async (req, res) => {
    const questionId = Number(req.params.questionId);
    if (!Number.isInteger(questionId) || questionId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid questionId" });
    }
    try {
      const { rows } = await pool.query(
        `SELECT l.id, l.link_type, l.study_material_id, l.kb_block_uid, l.video_id,
                l.page_number, l.video_timestamp_sec, l.label, l.excerpt,
                CASE WHEN l.link_type IN ('book','pdf_page','note_block')
                  THEN sm.public_id ELSE NULL END AS study_target_id
           FROM public.question_study_links l
           LEFT JOIN public.study_materials sm ON sm.id = l.study_material_id
             AND (${activeStudyMaterialSql("sm")})
          WHERE l.question_id = $1 AND l.is_verified = true
            AND (${validStudyLinkTargetSql("l")})
          ORDER BY l.id ASC`,
        [questionId],
      );
      return res.json({ success: true, data: rows });
    } catch (err) {
      if (err?.code === "42P01") {
        return res.json({ success: true, data: [] });
      }
      throw err;
    }
  }),
);

export default router;
