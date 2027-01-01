import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import responseCache from "../../middleware/responseCache.js";
import { readQuery } from "../../../config/database-replicas.js";
import logger from "../../infrastructure/logger/logger.js";

import { isComingSoonAnnouncement, toAnnouncementDTO, catalogKind, classifyCatalogTest, publicCatalogVisibility } from "../../modules/tests/publicCatalogCounts.js";

const router = express.Router();
const LIVE_ROSTER_KIND = catalogKind("t");

// PERF-02: SQL-level filtering + read replica + cache for Live Tests & Live Quizzes.
// @route   GET /api/live-tests
router.get(
  "/",
  // Public identical-for-everyone roster: cache once globally, not per user.
  responseCache({ ttl: 30, prefix: "res:public:live:v2:", userScoped: false }),
  async (req, res) => {
    try {
      const { limit = 50, page = 1, type, difficulty } = req.query;
      const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 100);
      const parsedPage = Math.max(parseInt(page, 10) || 1, 1);
      const offset = Math.min(Number.MAX_SAFE_INTEGER, (parsedPage - 1) * parsedLimit);

      // Conditions matching live tests, live quizzes, and scheduled sessions
      const conditions = [
        publicCatalogVisibility("t", { allowLiveStatus: true, allowScheduledStatus: true, extraLiveSignal: "lt.id IS NOT NULL" }),
        `(${LIVE_ROSTER_KIND} IN ('live', 'quiz') OR lt.id IS NOT NULL)`,
        `(
        COALESCE(t.is_coming_soon,false) OR COALESCE(lt.end_time, t.end_time) IS NULL
        OR COALESCE(lt.end_time, t.end_time) >= NOW() - INTERVAL '7 days'
        OR (COALESCE(lt.start_time, t.scheduled_at, t.start_time) IS NOT NULL AND COALESCE(lt.start_time, t.scheduled_at, t.start_time) >= NOW() - INTERVAL '7 days')
      )`,
      ];
      const params = [];

      // Optional Type filter in query
      if (type === "quiz" || type === "quizzes") {
        conditions.push(`${LIVE_ROSTER_KIND} = 'quiz'`);
      } else if (type === "test" || type === "tests" || type === "mock") {
        conditions.push(`${LIVE_ROSTER_KIND} <> 'quiz'`);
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
              WHEN COALESCE(t.is_coming_soon,false) THEN 1
              WHEN COALESCE(lt.start_time, t.scheduled_at, t.start_time) <= NOW()
                AND (COALESCE(lt.end_time, t.end_time) IS NULL OR COALESCE(lt.end_time, t.end_time) >= NOW()) THEN 0
              WHEN COALESCE(lt.start_time, t.scheduled_at, t.start_time) > NOW() THEN 1
              ELSE 2
            END AS sort_priority,
            COALESCE(lt.start_time, t.scheduled_at, t.start_time, t.created_at) AS sort_date
          FROM tests t
          LEFT JOIN LATERAL (
            SELECT l.id, l.start_time, l.end_time FROM live_tests l
            WHERE l.test_id = t.id AND l.is_active = true
              AND NOT COALESCE(l.is_deleted, false) AND NOT COALESCE(l.is_archived, false)
              AND (l.status IS NULL OR LOWER(BTRIM(l.status)) IN
                ('scheduled', 'live', 'active', 'published', 'completed', 'ended', 'expired'))
              AND (COALESCE(t.is_coming_soon,false) OR l.end_time >= NOW() - INTERVAL '7 days')
            -- A test may have many scheduled instances. Choose exactly one:
            -- running first, nearest future second, most recent past last.
            ORDER BY CASE WHEN l.start_time <= NOW() AND l.end_time >= NOW() THEN 0
                          WHEN l.start_time > NOW() THEN 1 ELSE 2 END,
                     CASE WHEN l.start_time > NOW() THEN l.start_time END ASC NULLS LAST,
                     l.start_time DESC, l.id DESC
            LIMIT 1
          ) lt ON true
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
                   AND (lt.id IS NULL OR a.metadata->>'liveSessionId' = lt.id::text)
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
          const isQuiz = classifyCatalogTest(camel) === "quiz";
          if (isComingSoonAnnouncement(camel)) {
            return { ...toAnnouncementDTO(camel), itemType: isQuiz ? "quiz" : "test" };
          }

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
          page: parsedPage,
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
