import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import responseCache from "../../middleware/responseCache.js";
import { readQuery } from "../../../config/database-replicas.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// PERF-02: SQL-level filtering + read replica + cache for Live Tests & Live Quizzes.
// @route   GET /api/live-tests
router.get(
  "/",
  // Public identical-for-everyone roster: cache once globally, not per user.
  responseCache({ ttl: 30, prefix: "res:public:live:v2:", userScoped: false }),
  async (req, res) => {
    try {
      const { limit = 50, page = 1, type, difficulty } = req.query;
      const parsedLimit = Math.min(parseInt(limit, 10) || 50, 100);
      const offset = ((parseInt(page, 10) || 1) - 1) * parsedLimit;

      // Conditions matching live tests, live quizzes, and scheduled sessions
      const conditions = [
        `t.is_active = true`,
        `COALESCE(t.is_deleted, false) = false`,
        `(t.status IN ('published', 'active', 'scheduled') OR t.status IS NULL)`,
        `(
        t.is_live = true 
        OR lt.id IS NOT NULL
        OR t.type IN ('live-tests', 'live', 'quiz', 'quizzes', 'live-quiz', 'live-quizzes') 
        OR t.test_type IN ('live-tests', 'live', 'quiz', 'quizzes', 'live-quiz', 'live-quizzes') 
        OR t.category ILIKE '%live%' 
        OR t.category ILIKE '%quiz%' 
        OR t.sub_category ILIKE '%live%' 
        OR t.sub_category ILIKE '%quiz%' 
        OR t.test_category_id = 20 
        OR 'live-tests' = ANY(t.tags) 
        OR 'live' = ANY(t.tags) 
        OR 'quiz' = ANY(t.tags) 
        OR 'quizzes' = ANY(t.tags) 
        OR 'live-quiz' = ANY(t.tags) 
        OR 'live-quizzes' = ANY(t.tags)
        OR t.scheduled_at IS NOT NULL 
        OR t.start_time IS NOT NULL 
        OR t.live_schedule IS NOT NULL
      )`,
        `(
        COALESCE(lt.end_time, t.end_time) IS NULL 
        OR COALESCE(lt.end_time, t.end_time) >= NOW() - INTERVAL '7 days'
        OR (COALESCE(lt.start_time, t.scheduled_at, t.start_time) IS NOT NULL AND COALESCE(lt.start_time, t.scheduled_at, t.start_time) >= NOW() - INTERVAL '7 days')
      )`,
      ];
      const params = [];

      // Optional Type filter in query
      if (type === "quiz" || type === "quizzes") {
        params.push("%quiz%");
        conditions.push(
          `(t.type ILIKE $${params.length} OR t.test_type ILIKE $${params.length} OR t.category ILIKE $${params.length} OR t.sub_category ILIKE $${params.length} OR 'quiz' = ANY(t.tags) OR 'quizzes' = ANY(t.tags) OR 'live-quiz' = ANY(t.tags))`,
        );
      } else if (type === "test" || type === "tests" || type === "mock") {
        conditions.push(
          `(t.type NOT ILIKE '%quiz%' AND (t.test_type IS NULL OR t.test_type NOT ILIKE '%quiz%') AND (t.category IS NULL OR t.category NOT ILIKE '%quiz%') AND NOT ('quiz' = ANY(t.tags)))`,
        );
      }

      if (difficulty && difficulty !== "all") {
        params.push(difficulty.toLowerCase());
        conditions.push(`LOWER(t.difficulty) = $${params.length}`);
      }

      const WHERE_CLAUSE = `WHERE ${conditions.join(" AND ")}`;

      const queryParams = [...params, parsedLimit, offset];
      // Materialize only the matching keys and sort columns. Page first so
      // wide test rows and participant counts are read only for displayed items.
      const testsRes = await readQuery(
        `WITH matching AS MATERIALIZED (
          SELECT t.id AS test_id, lt.id AS live_test_id,
            CASE
              WHEN COALESCE(lt.start_time, t.scheduled_at, t.start_time) <= NOW()
                AND (COALESCE(lt.end_time, t.end_time) IS NULL OR COALESCE(lt.end_time, t.end_time) >= NOW()) THEN 0
              WHEN COALESCE(lt.start_time, t.scheduled_at, t.start_time) > NOW() THEN 1
              ELSE 2
            END AS sort_priority,
            COALESCE(lt.start_time, t.scheduled_at, t.start_time, t.created_at) AS sort_date
          FROM tests t
          LEFT JOIN live_tests lt ON lt.test_id = t.id AND COALESCE(lt.is_deleted, false) = false AND lt.is_active = true
          ${WHERE_CLAUSE}
        ), page_matches AS (
          SELECT test_id, live_test_id, sort_priority, sort_date
          FROM matching
          ORDER BY sort_priority, sort_date DESC NULLS LAST, test_id, live_test_id
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}
        )
        SELECT t.*,
               lt.id AS live_test_id,
               COALESCE(lt.start_time, t.start_time, t.scheduled_at) AS start_time,
               COALESCE(lt.end_time, t.end_time) AS end_time,
               lt.result_time,
               lt.show_leaderboard,
               ts.title AS series_title,
               ts.slug AS series_slug,
               CASE WHEN t.id IS NULL THEN 0 ELSE (
                 SELECT COUNT(DISTINCT a.user_id)::integer
                 FROM attempts a
                 WHERE a.test_id = t.id AND a.is_active = true AND COALESCE(a.is_deleted, false) = false
               ) END AS participants_count,
               totals.live_listing_total
        FROM (SELECT COUNT(*) AS live_listing_total FROM matching) totals
        LEFT JOIN page_matches pm ON true
        LEFT JOIN tests t ON t.id = pm.test_id
        LEFT JOIN live_tests lt ON lt.id = pm.live_test_id
        LEFT JOIN test_series ts ON t.series_id = ts.id
        ORDER BY pm.sort_priority, pm.sort_date DESC NULLS LAST, pm.test_id, pm.live_test_id`,
        queryParams,
      );

      // The total remains available even for empty or out-of-range pages.
      const total = Number(testsRes.rows[0]?.live_listing_total) || 0;
      const liveItems = testsRes.rows
        .filter((row) => row.id != null)
        .map((row) => {
          // Existing live cards consume test metadata, not moderation/audit
          // internals, storage paths, or the server-side shuffle seed.
          const {
            live_listing_total: _total,
            content_path: _contentPath,
            review_notes: _reviewNotes,
            reviewed_by: _reviewedBy,
            reviewed_at: _reviewedAt,
            state_updated_by: _stateUpdatedBy,
            deleted_by: _deletedBy,
            deleted_reason: _deletedReason,
            shuffle_seed: _shuffleSeed,
            ...item
          } = row;
          const camel = dbHelpers.toCamel(item);
          const isQuiz = Boolean(
            camel.type === "quiz" ||
            camel.type === "quizzes" ||
            camel.testType === "quiz" ||
            camel.testType === "quizzes" ||
            String(camel.category || "")
              .toLowerCase()
              .includes("quiz") ||
            String(camel.subCategory || "")
              .toLowerCase()
              .includes("quiz") ||
            (Array.isArray(camel.tags) &&
              camel.tags.some((t) => String(t).toLowerCase().includes("quiz"))),
          );

          const realParticipants = Number(row.participants_count) || 0;

          return {
            ...camel,
            participants: realParticipants,
            participantsCount: realParticipants,
            itemType: isQuiz ? "quiz" : "test",
            isQuiz,
          };
        });

      res.json({
        success: true,
        data: liveItems,
        count: liveItems.length,
        total,
        pagination: {
          page: parseInt(page, 10) || 1,
          limit: parsedLimit,
          total,
          totalPages: Math.ceil(total / parsedLimit),
        },
      });
    } catch (error) {
      logger.error("Get live tests/quizzes error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

import liveMockRoutes from "../../modules/live/liveMock.routes.js";
router.use("/", liveMockRoutes);

export default router;
