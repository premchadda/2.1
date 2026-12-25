import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import liveMockService from "../../modules/live/liveMock.service.js";
import {
  getLiveTestCandidates,
  executeProctorIntervention,
} from "../../services/core/liveProctoringConsoleService.js";
import { protect, admin } from "../../middleware/auth.middleware.js";

import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

router.use(protect);
router.use(admin);

const mapLiveTestRow = (row) => {
  const camel = dbHelpers.toCamel(row);
  const meta =
    camel.metadata && typeof camel.metadata === "object" ? camel.metadata : {};
  return {
    ...camel,
    testId: camel.testId ?? camel.test_id ?? null,
    testTitle: camel.testTitle ?? camel.name ?? null,
    startTime:
      camel.startTime ?? camel.testStartTime ?? camel.testScheduledAt ?? null,
    endTime: camel.endTime ?? camel.testEndTime ?? null,
    registrationOpen:
      meta.registrationOpen !== undefined
        ? Boolean(meta.registrationOpen)
        : true,
    maxParticipants:
      meta.maxParticipants !== undefined ? Number(meta.maxParticipants) : 10000,
    chatEnabled:
      meta.chatEnabled !== undefined ? Boolean(meta.chatEnabled) : true,
    isAllIndiaMock: Boolean(meta.isAllIndiaMock),
    isSyncedLiveTest: Boolean(camel.liveTestId ?? camel.id),
  };
};

const createOrUpdateLiveSession = async (data = {}) => {
  const rawTestId = data.testId ?? data.test_id;
  const testId =
    rawTestId !== undefined && rawTestId !== null && rawTestId !== ""
      ? Number(rawTestId)
      : null;
  if (
    rawTestId !== undefined &&
    rawTestId !== null &&
    rawTestId !== "" &&
    (!Number.isInteger(testId) || testId <= 0)
  ) {
    throw new Error("Invalid testId");
  }

  let linkedTest = null;
  if (testId) {
    const tRes = await pool.query(
      `SELECT id, title, description, category, duration, total_questions, negative_marking, status, start_time, end_time, scheduled_at
       FROM tests WHERE id = $1 AND COALESCE(is_deleted, false) = false LIMIT 1`,
      [testId],
    );
    if (!tRes.rows.length) {
      throw new Error(`Test #${testId} not found`);
    }
    linkedTest = tRes.rows[0];
  }

  const startRaw =
    data.startTime ??
    data.start_time ??
    linkedTest?.start_time ??
    linkedTest?.scheduled_at ??
    new Date();
  const startDate = new Date(startRaw);
  if (Number.isNaN(startDate.getTime())) {
    throw new Error("Invalid startTime");
  }
  const durationMinutes =
    Number(
      data.durationMinutes ?? data.duration_minutes ?? linkedTest?.duration,
    ) || 60;
  const endRaw =
    data.endTime ??
    data.end_time ??
    linkedTest?.end_time ??
    new Date(startDate.getTime() + durationMinutes * 60 * 1000);
  const endDate = new Date(endRaw);
  if (Number.isNaN(endDate.getTime())) {
    throw new Error("Invalid endTime");
  }

  const metadata = {
    ...(data.metadata && typeof data.metadata === "object"
      ? data.metadata
      : {}),
    registrationOpen: data.registrationOpen !== false,
    maxParticipants: Number(data.maxParticipants) || 10000,
    chatEnabled: data.chatEnabled !== false,
    isAllIndiaMock: Boolean(data.isAllIndiaMock),
  };

  const runTx =
    typeof dbHelpers.withTransaction === "function"
      ? dbHelpers.withTransaction.bind(dbHelpers)
      : async (cb) => cb(pool);

  const row = await runTx(async (client) => {
    let saved = null;
    if (testId) {
      const existing = await client.query(
        `SELECT id FROM live_tests WHERE test_id = $1 AND COALESCE(is_deleted, false) = false ORDER BY id DESC LIMIT 1`,
        [testId],
      );
      if (existing.rows.length > 0) {
        const updated = await client.query(
          `UPDATE live_tests
           SET start_time = $2, end_time = $3, result_time = COALESCE($4, result_time),
               is_active = $5, name = COALESCE($6, name), description = COALESCE($7, description),
               category = COALESCE($8, category), duration_minutes = COALESCE($9, duration_minutes),
               total_questions = COALESCE($10, total_questions),
               negative_marking = COALESCE($11, negative_marking),
               status = COALESCE($12, status),
               show_leaderboard = COALESCE($13, show_leaderboard),
               show_explanation = COALESCE($14, show_explanation),
               metadata = COALESCE(metadata, '{}'::jsonb) || $15::jsonb,
               updated_at = NOW()
           WHERE id = $1
           RETURNING *`,
          [
            existing.rows[0].id,
            startDate.toISOString(),
            endDate.toISOString(),
            data.resultTime ?? data.result_time ?? null,
            data.isActive !== false && data.is_active !== false,
            data.name ?? data.title ?? linkedTest?.title ?? null,
            data.description ?? linkedTest?.description ?? null,
            data.category ?? linkedTest?.category ?? null,
            durationMinutes,
            data.totalQuestions ??
              data.total_questions ??
              linkedTest?.total_questions ??
              null,
            data.negativeMarking ??
              data.negative_marking ??
              linkedTest?.negative_marking ??
              null,
            data.status ?? linkedTest?.status ?? "published",
            data.showLeaderboard ?? data.show_leaderboard ?? true,
            data.showExplanation ?? data.show_explanation ?? true,
            JSON.stringify(metadata),
          ],
        );
        saved = updated.rows[0];
      }
    }

    if (!saved) {
      const inserted = await client.query(
        `INSERT INTO live_tests (
          test_id, start_time, end_time, result_time,
          is_active, is_deleted, name, description, category,
          duration_minutes, total_questions, negative_marking,
          status, show_leaderboard, show_explanation, metadata,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4,
          $5, false, $6, $7, $8,
          $9, $10, $11,
          $12, $13, $14, $15::jsonb,
          NOW(), NOW()
        ) RETURNING *`,
        [
          testId,
          startDate.toISOString(),
          endDate.toISOString(),
          data.resultTime ?? data.result_time ?? null,
          data.isActive !== false && data.is_active !== false,
          data.name ?? data.title ?? linkedTest?.title ?? "Live Test",
          data.description ?? linkedTest?.description ?? null,
          data.category ?? linkedTest?.category ?? null,
          durationMinutes,
          data.totalQuestions ??
            data.total_questions ??
            linkedTest?.total_questions ??
            null,
          data.negativeMarking ??
            data.negative_marking ??
            linkedTest?.negative_marking ??
            null,
          data.status ?? linkedTest?.status ?? "published",
          data.showLeaderboard ?? data.show_leaderboard ?? true,
          data.showExplanation ?? data.show_explanation ?? true,
          JSON.stringify(metadata),
        ],
      );
      saved = inserted.rows[0];
    }

    if (testId) {
      await client.query(
        `UPDATE tests
         SET is_live = true,
             start_time = COALESCE(start_time, $2),
             end_time = COALESCE(end_time, $3),
             updated_at = NOW()
         WHERE id = $1`,
        [testId, startDate.toISOString(), endDate.toISOString()],
      );
    }

    return saved;
  });

  await Promise.allSettled([
    invalidateResponseCache("res:public:live:v2:"),
    invalidateResponseCache("admin-tests-list"),
    invalidateResponseCache("tests-list-v2"),
  ]);
  return row;
};

// GET /api/admin/live-tests - List all live test sessions (unified with live tests)
router.get("/", async (req, res) => {
  try {
    const { limit = 50, page = 1, testId } = req.query;
    const parsedLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (Math.max(1, parseInt(page, 10) || 1) - 1) * parsedLimit;

    const params = [];
    const filterConds = [
      `((lt.id IS NOT NULL AND COALESCE(lt.is_deleted, false) = false) OR (t.id IS NOT NULL AND t.is_live = true AND t.is_active = true AND COALESCE(t.is_deleted, false) = false))`,
    ];
    if (
      testId !== undefined &&
      testId !== null &&
      String(testId).trim() !== ""
    ) {
      params.push(Number(testId));
      filterConds.push(`COALESCE(lt.test_id, t.id) = $${params.length}`);
    }
    const whereClause = `WHERE ${filterConds.join(" AND ")}`;

    const baseFrom = `
      FROM live_tests lt
      FULL OUTER JOIN tests t
        ON t.id = lt.test_id AND COALESCE(t.is_deleted, false) = false
      ${whereClause}
    `;

    const countRes = await pool.query(
      `SELECT COUNT(*)::int as total ${baseFrom}`,
      params,
    );
    const total = countRes.rows[0]?.total || 0;

    const query = `
      SELECT 
        lt.id,
        lt.id AS live_test_id,
        COALESCE(lt.test_id, t.id) AS test_id,
        COALESCE(lt.start_time, t.start_time, t.scheduled_at) AS start_time,
        COALESCE(lt.end_time, t.end_time) AS end_time,
        lt.result_time,
        COALESCE(lt.is_active, t.is_live, false) AS is_active,
        COALESCE(lt.name, t.title) AS name,
        COALESCE(t.title, lt.name) AS test_title,
        t.slug AS test_slug,
        COALESCE(lt.duration_minutes, t.duration) AS duration,
        t.total_marks,
        t.passing_marks,
        t.exam_id,
        t.series_id,
        COALESCE(lt.status, t.status) AS status,
        lt.show_leaderboard,
        lt.show_explanation,
        lt.metadata,
        COALESCE(lt.created_at, t.created_at) AS created_at,
        COALESCE(lt.updated_at, t.updated_at) AS updated_at,
        t.start_time AS test_start_time,
        t.end_time AS test_end_time,
        t.scheduled_at AS test_scheduled_at,
        (SELECT COUNT(*)::int FROM attempts a WHERE a.test_id = COALESCE(lt.test_id, t.id) AND COALESCE(a.is_deleted, false) = false) as participants_count
      ${baseFrom}
      ORDER BY COALESCE(lt.start_time, t.start_time, t.scheduled_at, lt.created_at, t.created_at) DESC NULLS LAST
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const result = await pool.query(query, [...params, parsedLimit, offset]);
    const liveTests = result.rows.map(mapLiveTestRow);

    res.json({
      success: true,
      data: liveTests,
      total,
      pagination: {
        page: parseInt(page, 10) || 1,
        limit: parsedLimit,
        total,
        totalPages: Math.ceil(total / parsedLimit),
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/live-tests - Create a live test session
router.post("/", async (req, res) => {
  try {
    const session = await createOrUpdateLiveSession(req.body);
    res.status(201).json({
      success: true,
      data: mapLiveTestRow(session),
      message: "Live test created successfully",
    });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/live-tests/bulk - Bulk create live tests
router.post("/bulk", async (req, res) => {
  try {
    const { items = [] } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      return res
        .status(400)
        .json({ success: false, message: "Array of live tests is required" });
    }

    const created = [];
    for (const item of items) {
      try {
        const session = await createOrUpdateLiveSession(item);
        created.push(mapLiveTestRow(session));
      } catch (err) {
        logger.warn("[AdminLiveTests] Bulk item error:", err.message);
      }
    }

    res.status(201).json({
      success: true,
      data: created,
      count: created.length,
      message: `Created ${created.length} of ${items.length} live tests`,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /api/admin/live-tests/:id - Get live test by ID
router.get("/:id", async (req, res) => {
  try {
    const test = await liveMockService.getById(req.params.id);
    if (!test) {
      return res
        .status(404)
        .json({ success: false, message: "Live test not found" });
    }
    res.json({ success: true, data: mapLiveTestRow(test) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// PUT /api/admin/live-tests/:id - Update live test
router.put("/:id", async (req, res) => {
  try {
    const idParam = String(req.params.id || "").trim();
    const numericId = Number(idParam);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid live test ID" });
    }

    const existingRes = await pool.query(
      `SELECT * FROM live_tests
       WHERE (id = $1 OR test_id = $1) AND COALESCE(is_deleted, false) = false
       ORDER BY id DESC LIMIT 1`,
      [numericId],
    );
    if (!existingRes.rows.length) {
      return res
        .status(404)
        .json({ success: false, message: "Live test not found" });
    }
    const existing = existingRes.rows[0];
    const body = req.body || {};

    const metaPatch = {};
    if (body.registrationOpen !== undefined)
      metaPatch.registrationOpen = Boolean(body.registrationOpen);
    if (body.maxParticipants !== undefined)
      metaPatch.maxParticipants = Number(body.maxParticipants);
    if (body.chatEnabled !== undefined)
      metaPatch.chatEnabled = Boolean(body.chatEnabled);
    if (body.isAllIndiaMock !== undefined)
      metaPatch.isAllIndiaMock = Boolean(body.isAllIndiaMock);

    const payload = {
      updatedAt: new Date().toISOString(),
    };
    const fieldMap = {
      startTime: "start_time",
      start_time: "start_time",
      endTime: "end_time",
      end_time: "end_time",
      resultTime: "result_time",
      result_time: "result_time",
      isActive: "is_active",
      is_active: "is_active",
      name: "name",
      title: "name",
      description: "description",
      category: "category",
      durationMinutes: "duration_minutes",
      duration_minutes: "duration_minutes",
      totalQuestions: "total_questions",
      total_questions: "total_questions",
      negativeMarking: "negative_marking",
      negative_marking: "negative_marking",
      status: "status",
      showLeaderboard: "show_leaderboard",
      show_leaderboard: "show_leaderboard",
      showExplanation: "show_explanation",
      show_explanation: "show_explanation",
    };
    for (const [inKey, colKey] of Object.entries(fieldMap)) {
      if (body[inKey] !== undefined) {
        payload[colKey] = body[inKey];
      }
    }
    if (
      Object.keys(metaPatch).length > 0 ||
      (body.metadata && typeof body.metadata === "object")
    ) {
      payload.metadata = {
        ...(existing.metadata && typeof existing.metadata === "object"
          ? existing.metadata
          : {}),
        ...(body.metadata && typeof body.metadata === "object"
          ? body.metadata
          : {}),
        ...metaPatch,
      };
    }

    const updated = await dbHelpers.updateById(
      "liveTests",
      existing.id,
      payload,
    );
    if (existing.test_id && payload.is_active !== undefined) {
      await pool.query(
        `UPDATE tests SET is_live = $2, updated_at = NOW() WHERE id = $1`,
        [existing.test_id, Boolean(payload.is_active)],
      );
    }

    await Promise.allSettled([
      invalidateResponseCache("res:public:live:v2:"),
      invalidateResponseCache("admin-tests-list"),
      invalidateResponseCache("tests-list-v2"),
    ]);
    res.json({
      success: true,
      data: mapLiveTestRow(updated),
      message: "Live test updated",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// DELETE /api/admin/live-tests/:id - Delete live test (soft-delete)
router.delete("/:id", async (req, res) => {
  try {
    const numericId = Number(req.params.id);
    if (!Number.isInteger(numericId) || numericId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid live test ID" });
    }
    const existingRes = await pool.query(
      `SELECT id, test_id FROM live_tests
       WHERE (id = $1 OR test_id = $1) AND COALESCE(is_deleted, false) = false
       ORDER BY id DESC LIMIT 1`,
      [numericId],
    );
    if (!existingRes.rows.length) {
      return res
        .status(404)
        .json({ success: false, message: "Live test not found" });
    }
    const target = existingRes.rows[0];
    await pool.query(
      `UPDATE live_tests
       SET is_deleted = true, is_active = false, deleted_at = NOW(), deleted_by = $2, updated_at = NOW()
       WHERE id = $1`,
      [target.id, req.user?.id || null],
    );
    if (target.test_id) {
      await pool.query(
        `UPDATE tests SET is_live = false, updated_at = NOW() WHERE id = $1`,
        [target.test_id],
      );
    }
    await Promise.allSettled([
      invalidateResponseCache("res:public:live:v2:"),
      invalidateResponseCache("admin-tests-list"),
      invalidateResponseCache("tests-list-v2"),
    ]);
    res.json({ success: true, message: "Live test deleted" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// GET /api/admin/live-tests/:id/proctoring/candidates - Live candidate integrity monitoring
router.get("/:id/proctoring/candidates", async (req, res) => {
  try {
    const { minRiskScore = 0 } = req.query;
    const data = await getLiveTestCandidates(req.params.id, { minRiskScore });
    res.json({ success: true, data });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// POST /api/admin/live-tests/:id/proctoring/intervene - Real-time proctor intervention command
router.post("/:id/proctoring/intervene", async (req, res) => {
  try {
    const attemptId = req.body?.attempt_id ?? req.body?.attemptId;
    const action = req.body?.action;
    const reason = req.body?.reason;
    if (!attemptId || !action) {
      return res
        .status(400)
        .json({ success: false, message: "attemptId and action are required" });
    }
    const proctorId = req.user?.id || "admin";
    const result = await executeProctorIntervention(req.params.id, attemptId, {
      action,
      reason,
      proctorId,
    });
    res.json({ success: true, data: result });
  } catch (error) {
    const status = error.statusCode || 500;
    res
      .status(status)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
