import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import responseCache from "../../middleware/responseCache.js";
import { readQuery } from "../../../config/database-replicas.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

const integerParam = (value, fallback, min, max) => {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return fallback;
  return Math.min(Math.max(Number(value), min), max);
};

// GET /api/previous-year-papers. When filtering to an exam, only its canonical
// exam_id is authoritative. Categories, tags, and title substrings are not
// evidence that a paper belongs to that exam.
router.get(
  "/",
  responseCache({ ttl: 60, prefix: "res:public:pyp:v2:", userScoped: false }),
  async (req, res) => {
    try {
      const { exam, year, limit, page } = req.query;
      const parsedLimit = integerParam(limit, 20, 1, 100);
      const parsedPage = integerParam(page, 1, 1, 100000);
      const offset = (parsedPage - 1) * parsedLimit;

      const scope = [
        "t.is_active = true",
        "NOT COALESCE(t.is_deleted, false)",
        "(t.status IS NULL OR LOWER(t.status) IN ('published', 'active'))",
        `(t.is_pyq = true OR 'pyp' = ANY(t.tags) OR 'previous-year' = ANY(t.tags)
           OR t.category = 'PYPs' OR t.type = 'Previous Year Papers')`,
      ];
      const scopeParams = [];

      if (exam !== undefined) {
        if (typeof exam !== "string" || !exam.trim()) {
          return res
            .status(400)
            .json({ success: false, message: "Invalid exam" });
        }
        scopeParams.push(exam.trim());
        scope.push(`t.exam_id = (
          SELECT e.id FROM exams e
          WHERE (to_jsonb(e)->>'is_deleted') IS DISTINCT FROM 'true'
            AND (to_jsonb(e)->>'is_active') IS DISTINCT FROM 'false'
            AND (e.id::text = $1 OR LOWER(e.slug) = LOWER($1)
              OR e.public_id::text = $1 OR to_jsonb(e)->>'public_id_uuid' = $1
              OR LOWER(to_jsonb(e)->>'exam_id') = LOWER($1)
              OR LOWER(REPLACE(e.title, ' ', '-')) = LOWER($1))
          ORDER BY (e.id::text = $1) DESC NULLS LAST, (e.public_id::text = $1) DESC NULLS LAST,
                   (LOWER(e.slug) = LOWER($1)) DESC NULLS LAST, e.id
          LIMIT 1
        )`);
      }

      const conditions = [...scope];
      const params = [...scopeParams];
      const parsedYear = integerParam(year, null, 1000, 9999);
      if (parsedYear !== null) {
        params.push(parsedYear);
        conditions.push(`COALESCE(t.pyq_year, t.year) = $${params.length}`);
      }

      const whereClause = conditions.join(" AND ");
      const [countRes, testsRes, yearsRes] = await Promise.all([
        readQuery(
          `SELECT COUNT(*) as total FROM tests t WHERE ${whereClause}`,
          params,
        ),
        readQuery(
          `SELECT t.id, t.series_id, t.slug, t.title, t.category, t.type, t.total_questions,
                  t.total_marks, t.duration, t.difficulty, t.year, t.pyq_year, t.is_pyq,
                  t.exam_category_id, t.tags, t.is_active, t.is_pro, t.created_at, t.updated_at,
                  t.exam_id, t.is_coming_soon, t.public_id, t.public_id_uuid
             FROM tests t WHERE ${whereClause}
             ORDER BY COALESCE(t.pyq_year, t.year) DESC NULLS LAST, t.id DESC
             LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, parsedLimit, offset],
        ),
        readQuery(
          `SELECT DISTINCT COALESCE(t.pyq_year, t.year) AS year FROM tests t
           WHERE ${scope.join(" AND ")} AND COALESCE(t.pyq_year, t.year) IS NOT NULL
           ORDER BY year DESC`,
          scopeParams,
        ),
      ]);

      const total = Number(countRes.rows[0]?.total) || 0;
      const pypTests = testsRes.rows.map((row) => dbHelpers.toCamel(row));
      res.json({
        success: true,
        data: pypTests,
        count: pypTests.length,
        total,
        availableYears: yearsRes.rows
          .map((row) => row.year)
          .filter((year) => typeof year === "number"),
        pagination: {
          page: parsedPage,
          limit: parsedLimit,
          total,
          totalPages: Math.ceil(total / parsedLimit),
        },
      });
    } catch (error) {
      logger.error("Get previous year papers error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

export default router;
