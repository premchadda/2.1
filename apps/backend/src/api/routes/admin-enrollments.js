import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import logger from "../../infrastructure/logger/logger.js";
import {
  readRevisionArtifactRows,
  artifactError,
} from "../../modules/tests/revisionArtifact.js";
import { sanitizeUser } from "../../shared/utils/user-utils.js";
import EnrollmentService from "../../services/EnrollmentService.js";
import { isAdaptiveAttempt } from "../../modules/attempts/attemptMode.js";

const router = express.Router();

router.use(protect);
router.use(admin);

// PII guard for list endpoints: mask emails (detail-by-id keeps full email)
const maskEmail = () => "***@***";

// Centralized sanitization helper to avoid PII leakage (SEC-12)

// @route   GET /api/admin/enrollments/stats
// @desc    Get aggregated enrollment statistics across series, exams, and study materials
// @access  Private/Admin
router.get("/enrollments/stats", async (req, res) => {
  try {
    const stats = await EnrollmentService.getEnrollmentStats(
      dbHelpers,
      req.query,
    );
    res.json({ success: true, data: stats });
  } catch (error) {
    logger.error("Failed to fetch enrollment stats:", error);
    res.status(500).json({
      success: false,
      message: "Failed to fetch enrollment statistics",
    });
  }
});

// List users with pagination
// List enrollments — one row per user with aggregated enrollment details
// CRIT-06 FIX: Sanitize user data to prevent PII leakage (SEC-12)
router.get("/enrollments", async (req, res) => {
  try {
    const { limit = 50, page = 1 } = req.query;
    const isExport = req.query.export === "true";
    // export=true → single 5000-row page, no pagination slicing
    let limitNum = isExport ? 5000 : parseInt(limit, 10) || 50;
    limitNum = Math.min(Math.max(limitNum, 1), 5000);
    const pageNum = isExport ? 1 : Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * limitNum;

    // Get total count of distinct users with enrollments
    const countResult = await dbHelpers.pool.query(
      `SELECT COUNT(DISTINCT user_id) as count 
       FROM enrollments 
       WHERE is_active = true`,
    );
    const total = parseInt(countResult.rows[0]?.count || 0, 10);

    // Get distinct users who have active enrollments, paginated
    const usersResult = await dbHelpers.pool.query(
      `SELECT DISTINCT u.id, u.name, u.email, u.is_active as "isActive", u.is_active, u.created_at as "createdAt", 
              u.pass_type as "passType", u.pass_type, u.pro_pass_expiry as "passExpiry", u.pro_pass_expiry, 
              u.is_pro_user as "isProUser", u.is_pro_user
       FROM users u
       JOIN enrollments e ON e.user_id = u.id
       WHERE e.is_active = true
       ORDER BY u.id DESC
       LIMIT $1 OFFSET $2`,
      [limitNum, offset],
    );

    const paginatedUsers = usersResult.rows;

    if (paginatedUsers.length === 0) {
      return res.json({
        success: true,
        data: [],
        total,
        pagination: {
          page: pageNum,
          limit: limitNum,
          total,
          totalPages: Math.ceil(total / limitNum),
        },
      });
    }

    const userIds = paginatedUsers.map((u) => u.id);

    // Fetch only this page's enrollments first, then load catalog records
    // referenced by those rows instead of loading every catalog table.
    const enrollmentsResult = await dbHelpers.pool.query(
      `SELECT id, user_id, series_id, enrolled_at, expires_at, status, progress, exam_id, study_material_id, is_paid, payment_id, amount, is_active, updated_at, created_at, is_deleted, deleted_at, deleted_by FROM enrollments
       WHERE is_active = true AND user_id = ANY($1)`,
      [userIds],
    );
    const allEnrollments = enrollmentsResult.rows;

    const seriesIds = [
      ...new Set(
        allEnrollments.map((e) => e.seriesId || e.series_id).filter(Boolean),
      ),
    ];
    const materialIds = [
      ...new Set(
        allEnrollments
          .map((e) => e.studyMaterialId || e.study_material_id)
          .filter(Boolean),
      ),
    ];
    const examIds = [
      ...new Set(
        allEnrollments.map((e) => e.examId || e.exam_id).filter(Boolean),
      ),
    ];

    const [allSeries, allStudyMaterials, allExams, allPlans] =
      await Promise.all([
        seriesIds.length
          ? dbHelpers.find("testSeries", { id: { $in: seriesIds } }, 5000)
          : [],
        materialIds.length
          ? dbHelpers.find("studyMaterials", { id: { $in: materialIds } }, 5000)
          : [],
        examIds.length
          ? dbHelpers.find("exams", { id: { $in: examIds } }, 5000)
          : [],
        dbHelpers.find("subscriptionPlans", {}, 500),
      ]);

    const seriesMap = {};
    for (const s of allSeries) seriesMap[s.id || s._id] = s;

    const materialMap = {};
    for (const m of allStudyMaterials) materialMap[m.id || m._id] = m;

    const examMap = {};
    for (const e of allExams) examMap[e.id || e._id] = e;

    const planMap = {};
    for (const p of allPlans) planMap[p.plan_id || p.planId] = p;

    const records = [];

    for (const user of paginatedUsers) {
      const safeUser = sanitizeUser(user);
      const userId = safeUser.id;

      // Collect all enrollments for this user
      const userEnrollments = allEnrollments.filter(
        (e) => String(e.userId || e.user_id) === String(userId),
      );

      const enrolledSeries = [];
      const enrolledMaterials = [];
      const enrolledExams = [];

      for (const enrollment of userEnrollments) {
        if (enrollment.seriesId || enrollment.series_id) {
          const sid = enrollment.seriesId || enrollment.series_id;
          const series = seriesMap[sid];
          if (series) {
            enrolledSeries.push({
              id: sid,
              name: series.title || series.name || `Series #${sid}`,
              status: enrollment.status || "active",
              progress: enrollment.progress || 0,
              enrolledAt:
                enrollment.enrolledAt || enrollment.enrolled_at || null,
            });
          }
        }

        if (enrollment.studyMaterialId || enrollment.study_material_id) {
          const mid =
            enrollment.studyMaterialId || enrollment.study_material_id;
          const material = materialMap[mid];
          if (material) {
            enrolledMaterials.push({
              id: mid,
              name: material.title || material.name || `Material #${mid}`,
              status: enrollment.status || "active",
              progress: enrollment.progress || 0,
              enrolledAt:
                enrollment.enrolledAt || enrollment.enrolled_at || null,
            });
          }
        }

        if (enrollment.examId || enrollment.exam_id) {
          const eid = enrollment.examId || enrollment.exam_id;
          const exam = examMap[eid];
          if (exam) {
            enrolledExams.push({
              id: eid,
              name: exam.title || exam.name || `Exam #${eid}`,
              status: enrollment.status || "active",
              enrolledAt:
                enrollment.enrolledAt || enrollment.enrolled_at || null,
            });
          }
        }
      }

      // Skip users with no enrollments on this slice (highly unlikely due to query structure, but safe to keep)
      if (
        enrolledSeries.length === 0 &&
        enrolledMaterials.length === 0 &&
        enrolledExams.length === 0
      )
        continue;

      // Determine pass type label from users.pass_type field
      const rawPassType = safeUser.passType || safeUser.pass_type || "free";
      const plan = planMap[rawPassType];
      const passLabel =
        safeUser.isProUser || safeUser.is_pro_user
          ? plan
            ? `${plan.name} (${plan.period})`
            : "Pro Pass"
          : "Free";
      const passBadge =
        safeUser.isProUser || safeUser.is_pro_user
          ? plan?.period === "yearly"
            ? "Pro Yearly"
            : plan?.period === "monthly"
              ? "Pro Monthly"
              : "Pro Pass"
          : "Free";

      // Find earliest enrollment date
      const allDates = [
        ...enrolledSeries.map((e) => e.enrolledAt),
        ...enrolledMaterials.map((e) => e.enrolledAt),
        ...enrolledExams.map((e) => e.enrolledAt),
      ].filter(Boolean);
      const enrolledAt =
        allDates.length > 0
          ? allDates.sort((a, b) => new Date(a) - new Date(b))[0]
          : safeUser.createdAt || null;

      records.push({
        userId: safeUser.id,
        userName: safeUser.name || "Unknown",
        userEmail: safeUser.email ? maskEmail() : "",
        isActive: safeUser.isActive !== false,
        isProUser: !!(safeUser.isProUser || safeUser.is_pro_user),
        proPassExpiry:
          safeUser.proPassExpiry ||
          safeUser.proExpiry ||
          safeUser.pro_expiry ||
          null,
        passType: passLabel,
        passBadge,
        passPeriod: plan?.period || null,
        planId: rawPassType,
        series: enrolledSeries,
        seriesCount: enrolledSeries.length,
        studyMaterials: enrolledMaterials,
        studyMaterialCount: enrolledMaterials.length,
        exams: enrolledExams,
        examCount: enrolledExams.length,
        totalEnrollments:
          enrolledSeries.length +
          enrolledMaterials.length +
          enrolledExams.length,
        enrolledAt,
      });
    }

    records.sort(
      (a, b) => new Date(b.enrolledAt || 0) - new Date(a.enrolledAt || 0),
    );

    res.json({
      success: true,
      data: records,
      total,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (err) {
    logger.error("Failed to fetch enrollments list with pagination", err);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// Catalog quizzes have an independent ID space. Results in attempts are
// associated only through tests.id, including tests configured as quizzes.
// Read optional legacy classification fields through the row JSON because the
// shipped tests baseline declares test_type and tags, but not these fields.
const IS_QUIZ_ASSESSMENT = `(
  LOWER(BTRIM(COALESCE(to_jsonb(t)->>'type', ''))) IN ('quiz', 'quizzes', 'live-quiz', 'live-quizzes')
  OR LOWER(BTRIM(COALESCE(t.test_type, ''))) IN ('quiz', 'quizzes', 'live-quiz', 'live-quizzes')
  OR COALESCE(to_jsonb(t)->>'category', '') ILIKE '%quiz%'
  OR COALESCE(to_jsonb(t)->>'sub_category', '') ILIKE '%quiz%'
  OR EXISTS (
    SELECT 1 FROM unnest(COALESCE(t.tags, ARRAY[]::text[])) AS tag(value)
    WHERE LOWER(BTRIM(tag.value)) IN ('quiz', 'quizzes', 'live-quiz', 'live-quizzes', 'daily-quiz', 'speed-quiz')
  )
)`;

function formatCatalogResult(row) {
  const score = Number(row.result.score);
  const totalMarks = Number(row.result.totalMarks);
  return {
    id: `catalog-quiz:${row.id}`,
    assessmentType: "catalog-quiz",
    userId: row.user_id,
    userName: row.user_name || `User ${row.user_id}`,
    testId: row.quiz_id,
    testName: row.quiz_snapshot.title,
    score,
    totalMarks,
    percentage: totalMarks > 0 ? Math.round((score / totalMarks) * 100) : 0,
    passingMarks: row.quiz_snapshot.passingMarks ?? totalMarks / 2,
    passed: row.result.passed,
    status: "completed",
    isCompleted: true,
    timeTaken: Math.max(
      0,
      Math.round(
        (new Date(row.submitted_at) - new Date(row.started_at)) / 60000,
      ),
    ),
    attemptedAt: row.submitted_at,
  };
}

async function listCatalogResults(req, res) {
  const { limit, page, search, status, from, to } = req.query;
  const limitNum = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const params = [];
  const bind = (value) => {
    params.push(value);
    return `$${params.length}`;
  };
  const predicates = ["qa.submitted_at IS NOT NULL"];
  const statusKey = String(status ?? "").toLowerCase();
  if (["passed", "pass", "failed", "fail"].includes(statusKey)) {
    predicates.push(
      `(qa.result->>'passed')::boolean = ${bind(statusKey.startsWith("pass"))}`,
    );
  } else if (
    statusKey &&
    !["all", "completed", "submitted"].includes(statusKey)
  ) {
    predicates.push("FALSE");
  }
  if (String(search ?? "").trim()) {
    const searchParam = bind(`%${String(search).trim()}%`);
    predicates.push(
      `(u.name ILIKE ${searchParam} OR (qa.quiz_snapshot->>'title') ILIKE ${searchParam} OR qa.id::text ILIKE ${searchParam})`,
    );
  }
  for (const [boundary, operator] of [
    [from, ">="],
    [to, "<="],
  ]) {
    if (typeof boundary !== "string") continue;
    const date = new Date(boundary);
    if (!Number.isNaN(date.getTime())) {
      predicates.push(
        `qa.submitted_at ${operator} ${bind(date.toISOString())}::timestamptz`,
      );
    }
  }
  const source = `FROM catalog_quiz_attempts qa LEFT JOIN users u ON u.id = qa.user_id
    WHERE ${predicates.join(" AND ")}`;
  const [count, attempts] = await Promise.all([
    dbHelpers.pool.query(`SELECT COUNT(*)::int AS total ${source}`, params),
    dbHelpers.pool.query(
      `SELECT qa.id, qa.quiz_id, qa.user_id, qa.quiz_snapshot, qa.started_at, qa.submitted_at,
              qa.result - 'questions' AS result, u.name AS user_name ${source}
       ORDER BY qa.submitted_at DESC, qa.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limitNum, (pageNum - 1) * limitNum],
    ),
  ]);
  const total = count.rows[0]?.total ?? 0;
  return res.json({
    success: true,
    data: attempts.rows.map(formatCatalogResult),
    total,
    pagination: {
      page: pageNum,
      limit: limitNum,
      total,
      totalPages: Math.ceil(total / limitNum),
    },
  });
}

// List results - filtered SQL pagination with rank, passingMarks & series metadata
router.get("/results", async (req, res) => {
  try {
    if (req.query.assessmentType === "catalog-quiz")
      return await listCatalogResults(req, res);
    const {
      limit = 100,
      page = 1,
      testId,
      seriesId,
      examId,
      stageId,
      seasonId,
      status,
      search,
      from,
      to,
      includeIncomplete,
      assessmentType,
    } = req.query;
    if (
      assessmentType !== undefined &&
      !["all", "test", "quiz"].includes(assessmentType)
    ) {
      return res.status(400).json({
        success: false,
        message: "assessmentType must be all, test, or quiz",
      });
    }
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * limitNum;

    const conditions = ["NOT COALESCE(a.is_deleted, false)"];
    if (String(includeIncomplete || "").toLowerCase() !== "true") {
      conditions.push("a.is_completed = true");
    }
    if (assessmentType === "quiz") conditions.push(IS_QUIZ_ASSESSMENT);
    if (assessmentType === "test") conditions.push(`NOT ${IS_QUIZ_ASSESSMENT}`);

    const params = [];
    const addParam = (val) => {
      params.push(val);
      return `$${params.length}`;
    };

    if (testId && testId !== "all") {
      const p = addParam(String(testId).trim());
      if (/^\d+$/.test(String(testId).trim())) {
        conditions.push(`a.test_id = ${p}::int`);
      } else {
        conditions.push(`(t.slug = ${p} OR t.public_id = ${p})`);
      }
    }
    if (seriesId && seriesId !== "all") {
      const p = addParam(String(seriesId).trim());
      if (/^\d+$/.test(String(seriesId).trim())) {
        conditions.push(`COALESCE(a.series_id, t.series_id) = ${p}::int`);
      } else {
        conditions.push(`(ts.slug = ${p} OR ts.public_id = ${p})`);
      }
    }
    for (const [value, column] of [
      [examId, "COALESCE(t.exam_id::text, to_jsonb(ts)->>'exam_id')"],
      [stageId, "t.stage_id::text"],
      [
        seasonId,
        "COALESCE(to_jsonb(t)->>'season_id', to_jsonb(ts)->>'season_id')",
      ],
    ]) {
      if (value !== undefined && value !== "all") {
        if (typeof value !== "string" || !value.trim() || value.length > 128) {
          return res.status(400).json({
            success: false,
            message: "Invalid assessment scope identifier",
          });
        }
        conditions.push(`${column} = ${addParam(value.trim())}`);
      }
    }
    if (status && status !== "all") {
      const st = String(status).trim().toLowerCase();
      if (st === "passed" || st === "pass") {
        conditions.push(
          `(LOWER(COALESCE(a.qualifying_status, '')) = 'passed' OR (t.passing_marks IS NOT NULL AND a.score >= t.passing_marks) OR (t.passing_marks IS NULL AND COALESCE(a.total_marks, t.total_marks, 0) > 0 AND (a.score / COALESCE(a.total_marks, t.total_marks)) >= 0.5))`,
        );
      } else if (st === "failed" || st === "fail") {
        conditions.push(
          `(LOWER(COALESCE(a.qualifying_status, '')) = 'failed' OR (t.passing_marks IS NOT NULL AND COALESCE(a.score, 0) < t.passing_marks) OR (t.passing_marks IS NULL AND COALESCE(a.total_marks, t.total_marks, 0) > 0 AND (COALESCE(a.score, 0) / COALESCE(a.total_marks, t.total_marks)) < 0.5))`,
        );
      } else {
        conditions.push(
          `LOWER(COALESCE(a.status, '')) = LOWER(${addParam(st)})`,
        );
      }
    }
    if (search && String(search).trim() !== "") {
      const p = addParam(`%${String(search).trim()}%`);
      conditions.push(
        `(u.name ILIKE ${p} OR t.title ILIKE ${p} OR ts.title ILIKE ${p} OR a.id::text ILIKE ${p})`,
      );
    }
    if (from) {
      const fromDate = new Date(from);
      if (!Number.isNaN(fromDate.getTime())) {
        conditions.push(
          `COALESCE(a.submitted_at, a.created_at) >= ${addParam(fromDate.toISOString())}::timestamptz`,
        );
      }
    }
    if (to) {
      const toStr = String(to).trim();
      const toDate = /^\d{4}-\d{2}-\d{2}$/.test(toStr)
        ? new Date(`${toStr}T23:59:59.999Z`)
        : new Date(toStr);
      if (!Number.isNaN(toDate.getTime())) {
        conditions.push(
          `COALESCE(a.submitted_at, a.created_at) <= ${addParam(toDate.toISOString())}::timestamptz`,
        );
      }
    }

    const whereSql = `WHERE ${conditions.join(" AND ")}`;
    const baseJoins = `
      FROM attempts a
      LEFT JOIN tests t ON a.test_id = t.id
      LEFT JOIN test_series ts ON ts.id = COALESCE(a.series_id, t.series_id)
      LEFT JOIN users u ON a.user_id = u.id
    `;

    const [countResult, resultsResult] = await Promise.all([
      dbHelpers.pool.query(
        `SELECT COUNT(*)::int AS total ${baseJoins} ${whereSql}`,
        params,
      ),
      dbHelpers.pool.query(
        `SELECT 
           a.id, a.user_id, a.test_id,
           COALESCE(a.series_id, t.series_id) AS series_id,
           a.score, a.total_marks, a.time_spent, a.rank, a.percentile,
           a.status, a.is_completed, a.qualifying_status,
           a.correct, a.wrong, a.unattempted, a.accuracy,
           a.submitted_at, a.created_at,
           CASE WHEN ${IS_QUIZ_ASSESSMENT} THEN 'quiz' ELSE 'test' END AS assessment_type,
           t.title AS test_title, t.total_marks AS test_total_marks, t.passing_marks,
           ts.title AS series_title,
           u.name AS user_name
         ${baseJoins}
         ${whereSql}
         ORDER BY COALESCE(a.submitted_at, a.created_at) DESC, a.id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limitNum, offset],
      ),
    ]);

    const total = parseInt(countResult.rows[0]?.total || 0, 10);

    const data = resultsResult.rows.map((a) => {
      const score = parseFloat(a.score) || 0;
      const resolvedTotal = parseFloat(a.total_marks ?? a.test_total_marks);
      const totalMarks =
        Number.isFinite(resolvedTotal) && resolvedTotal > 0 ? resolvedTotal : 0;
      const passingMarks =
        a.passing_marks !== null && a.passing_marks !== undefined
          ? parseFloat(a.passing_marks)
          : null;
      const percentage =
        totalMarks > 0 ? Math.round((score / totalMarks) * 100) : 0;
      const passed =
        a.qualifying_status != null
          ? String(a.qualifying_status).toLowerCase() === "passed"
          : passingMarks != null
            ? score >= passingMarks
            : percentage >= 50;

      return {
        _id: a.id,
        id: a.id,
        userId: a.user_id,
        testId: a.test_id,
        seriesId: a.series_id ?? null,
        // PII: never leak user_email into userName fallback on list endpoint
        userName: a.user_name || "User " + a.user_id,
        testName: a.test_title || "Mock Test",
        assessmentType: a.assessment_type,
        seriesName: a.series_title || null,
        score,
        totalMarks,
        passingMarks,
        passed,
        percentage,
        rank: a.rank ?? 0,
        percentile: a.percentile != null ? parseFloat(a.percentile) : null,
        status: a.status || (a.is_completed ? "completed" : "in_progress"),
        isCompleted: Boolean(a.is_completed),
        timeTaken: Math.max(
          0,
          Math.round((parseFloat(a.time_spent) || 0) / 60),
        ),
        attemptedAt: a.submitted_at || a.created_at,
      };
    });

    res.json({
      success: true,
      data,
      total,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    logger.error("Failed to fetch results", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

const extractSnapshotOptions = (rawOptions) => {
  if (Array.isArray(rawOptions)) return rawOptions;
  if (rawOptions && typeof rawOptions === "object") {
    if (Array.isArray(rawOptions.en)) return rawOptions.en;
    if (Array.isArray(rawOptions.hi)) return rawOptions.hi;
  }
  return [];
};

const formatOptionLabel = (option) => {
  if (option === null || option === undefined) return null;
  if (typeof option === "object") {
    return (
      option.text ??
      option.optionText ??
      option.label ??
      option.value ??
      JSON.stringify(option)
    );
  }
  return String(option);
};

const resolveOptionMetadata = (rawVal, options = [], optionIds = []) => {
  if (rawVal === null || rawVal === undefined || rawVal === "") {
    return { index: null, letter: null, text: null };
  }
  let idx = null;
  if (Array.isArray(optionIds) && typeof rawVal === "string") {
    const foundIdx = optionIds.indexOf(rawVal);
    if (foundIdx >= 0) idx = foundIdx;
  }
  if (idx === null) {
    const num = Number(rawVal);
    if (Number.isInteger(num) && num >= 0) {
      idx = num;
    } else if (typeof rawVal === "string" && /^[A-Za-z]$/.test(rawVal.trim())) {
      idx = rawVal.trim().toUpperCase().charCodeAt(0) - 65;
    }
  }
  if (idx !== null && Number.isInteger(idx) && idx >= 0) {
    const letter = idx < 26 ? String.fromCharCode(65 + idx) : String(idx + 1);
    const text = idx < options.length ? formatOptionLabel(options[idx]) : null;
    return { index: idx, letter, text };
  }
  return { index: null, letter: null, text: String(rawVal) };
};

// Get single result detail with per-question rows (reads snapshots first, preserving historical attempts)
router.get("/results/:id", async (req, res) => {
  try {
    const catalogId =
      /^catalog-quiz:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(
        req.params.id,
      );
    if (catalogId) {
      const { rows } = await dbHelpers.pool.query(
        `SELECT qa.*, u.name AS user_name FROM catalog_quiz_attempts qa
         LEFT JOIN users u ON u.id = qa.user_id WHERE qa.id = $1 AND qa.submitted_at IS NOT NULL`,
        [catalogId[1]],
      );
      if (!rows.length)
        return res
          .status(404)
          .json({ success: false, message: "Attempt not found" });
      return res.json({
        success: true,
        data: {
          attempt: formatCatalogResult(rows[0]),
          questions: rows[0].result.questions,
        },
      });
    }
    const attemptId = Number(req.params.id);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid attempt id" });
    }

    const attemptResult = await dbHelpers.pool.query(
      `SELECT
         a.id, a.user_id, a.test_id, a.artifact_hash,
         COALESCE(a.series_id, t.series_id) AS series_id,
         a.score, a.total_marks, a.rank, a.percentile,
         a.time_spent, a.answers, a.status, a.is_completed,
         a.metadata, a.question_results, a.correct, a.wrong, a.unattempted,
         a.submitted_at, a.created_at,
         u.name AS user_name,
         t.title AS test_title,
         t.total_marks AS test_total_marks,
         t.passing_marks,
         ts.title AS series_title
       FROM attempts a
       LEFT JOIN users u ON u.id = a.user_id
       LEFT JOIN tests t ON t.id = a.test_id
       LEFT JOIN test_series ts ON ts.id = COALESCE(a.series_id, t.series_id)
       WHERE a.id = $1 AND NOT COALESCE(a.is_deleted, false)`,
      [attemptId],
    );

    if (attemptResult.rows.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Attempt not found" });
    }

    const a = attemptResult.rows[0];
    const score = parseFloat(a.score) || 0;
    const adaptive = isAdaptiveAttempt(a);
    const resolvedTotal = parseFloat(a.total_marks ?? a.test_total_marks);
    const totalMarks =
      Number.isFinite(resolvedTotal) &&
      (resolvedTotal > 0 || (adaptive && resolvedTotal === 0))
        ? resolvedTotal
        : adaptive
          ? null
          : 100;
    const attemptAnswersJson = Array.isArray(a.answers)
      ? Object.fromEntries(
          a.answers
            .filter((answer) => answer?.questionId != null)
            .map((answer) => [String(answer.questionId), answer]),
        )
      : a.answers && typeof a.answers === "object"
        ? a.answers
        : {};
    const adaptiveBySnapshot = new Map(
      (Array.isArray(a.question_results) ? a.question_results : [])
        .filter(
          (record) =>
            record?.adaptiveAnswerVersion === 1 &&
            record.snapshotId != null &&
            String(record.snapshotId) !==
              String(a.metadata?.pendingSnapshotId ?? ""),
        )
        .map((record) => [String(record.snapshotId), record]),
    );

    const answersResult = await dbHelpers.pool.query(
      `WITH snap_or_ans AS (
         SELECT
           COALESCE(aqs.question_id, aa.question_id) AS question_id,
           aqs.id AS snapshot_id,
           aqs.question_number,
           aqs.order_index,
           aqs.question_version_id,
           aqs.section,
           aqs.section_id,
           aqs.text AS snap_text,
           aqs.options AS snap_options,
           aqs.correct_answer AS snap_correct_answer,
           aqs.explanation AS snap_explanation,
           aqs.marks AS snap_marks,
           aqs.negative_marks AS snap_negative_marks,
           aqs.metadata AS snap_metadata,
           aa.id AS answer_row_id,
           aa.selected_option,
           aa.selected_option_id,
           aa.is_correct,
           aa.is_unattempted
         FROM attempt_question_snapshots aqs
         FULL OUTER JOIN attempt_answers aa
           ON aa.attempt_id = aqs.attempt_id AND aa.question_id = aqs.question_id
         WHERE COALESCE(aqs.attempt_id, aa.attempt_id) = $1
       )
       SELECT s.*,
              q.question_text AS live_question_text,
              q.options AS live_options,
              q.correct_option AS live_correct_option,
              q.correct_answer AS live_correct_answer,
              q.marks AS live_marks,
              q.negative_marks AS live_negative_marks,
              q.explanation AS live_explanation
       FROM snap_or_ans s
       LEFT JOIN questions q ON q.id = s.question_id
       ORDER BY COALESCE(NULLIF(s.order_index, 0), NULLIF(s.question_number, 0), s.question_id) ASC NULLS LAST, s.snapshot_id ASC NULLS LAST, s.answer_row_id ASC NULLS LAST`,
      [attemptId],
    );

    const compact = a.artifact_hash
      ? await readRevisionArtifactRows(
          dbHelpers.pool,
          attemptId,
          a.artifact_hash,
          { ownerId: a.user_id, testId: a.test_id },
        )
      : null;
    const frozenById = new Map(
      compact?.questions.map((q) => [String(q.id), q]) ?? [],
    );
    if (
      compact &&
      (answersResult.rows.length !== frozenById.size ||
        new Set(answersResult.rows.map((r) => String(r.snapshot_id))).size !==
          frozenById.size ||
        answersResult.rows.some((r) => !frozenById.has(String(r.snapshot_id))))
    )
      throw artifactError();
    // Adaptive reports must never recreate missing details from today's bank
    // or display an issued-but-unanswered snapshot. The durable result record
    // remains authoritative even after a bank question and normalized answer
    // row have been removed by their legacy FK lifecycle.
    const reportRows = adaptive
      ? answersResult.rows.filter((row) => {
          const record = adaptiveBySnapshot.get(String(row.snapshot_id));
          return (
            row.snap_metadata?.adaptiveIssued === true &&
            record &&
            String(record.questionId) ===
              String(row.snap_metadata.originalQuestionId)
          );
        })
      : answersResult.rows;
    const questions = reportRows.map((sourceRow) => {
      const frozen = compact
        ? frozenById.get(String(sourceRow.snapshot_id))
        : null;
      const row = frozen
        ? {
            ...sourceRow,
            snap_text: frozen.text,
            snap_explanation: frozen.explanation,
            snap_metadata: frozen.metadata,
            snap_options: frozen.options,
            snap_correct_answer: frozen.correct_answer,
            snap_marks: frozen.marks,
            snap_negative_marks: frozen.negative_marks,
            live_question_text: null,
            live_options: null,
            live_correct_option: null,
            live_correct_answer: null,
            live_marks: null,
            live_negative_marks: null,
            live_explanation: null,
          }
        : sourceRow;
      const snapMeta =
        row.snap_metadata && typeof row.snap_metadata === "object"
          ? row.snap_metadata
          : {};
      const snapOpts = extractSnapshotOptions(row.snap_options);
      const liveOpts = extractSnapshotOptions(row.live_options);
      const options =
        adaptive || frozen || snapOpts.length > 0 ? snapOpts : liveOpts;
      const optionIds = Array.isArray(snapMeta.optionIds)
        ? snapMeta.optionIds
        : [];

      const adaptiveRecord = adaptive
        ? adaptiveBySnapshot.get(String(row.snapshot_id))
        : null;
      const originalQuestionId = adaptiveRecord?.questionId ?? row.question_id;
      const jsonFallbackAnswer =
        attemptAnswersJson[String(originalQuestionId)] ?? null;
      const rawSelected = adaptiveRecord
        ? adaptiveRecord.selectedOption
        : (row.selected_option ??
          row.selected_option_id ??
          (jsonFallbackAnswer !== null && typeof jsonFallbackAnswer === "object"
            ? (jsonFallbackAnswer.selectedOption ??
              jsonFallbackAnswer.optionIndex ??
              jsonFallbackAnswer.answer ??
              null)
            : jsonFallbackAnswer));

      const rawCorrect = adaptive
        ? (row.snap_correct_answer ?? snapMeta.correctAnswer ?? null)
        : ((frozen ? snapMeta.answerKey : undefined) ??
          row.snap_correct_answer ??
          snapMeta.correctAnswer ??
          row.live_correct_option ??
          row.live_correct_answer ??
          null);

      const selectedMeta = resolveOptionMetadata(
        rawSelected,
        options,
        optionIds,
      );
      const correctMeta = resolveOptionMetadata(rawCorrect, options, optionIds);

      const selectedOption = selectedMeta.index ?? rawSelected ?? null;
      const correctOption = correctMeta.index ?? rawCorrect ?? null;

      const skipped = adaptiveRecord
        ? adaptiveRecord.isSkipped === true
        : row.is_unattempted === true ||
          selectedOption === null ||
          selectedOption === undefined ||
          selectedOption === "";
      const isCorrect = skipped
        ? false
        : adaptiveRecord
          ? adaptiveRecord.isCorrect === true
          : row.is_correct !== null && row.is_correct !== undefined
            ? row.is_correct === true
            : selectedMeta.index !== null &&
              correctMeta.index !== null &&
              selectedMeta.index === correctMeta.index;

      const marks =
        row.snap_marks !== null && row.snap_marks !== undefined
          ? parseFloat(row.snap_marks)
          : row.live_marks !== null && row.live_marks !== undefined
            ? parseFloat(row.live_marks)
            : null;
      const negativeMarks =
        row.snap_negative_marks !== null &&
        row.snap_negative_marks !== undefined
          ? parseFloat(row.snap_negative_marks)
          : row.live_negative_marks !== null &&
              row.live_negative_marks !== undefined
            ? parseFloat(row.live_negative_marks)
            : 0;

      return {
        questionId: originalQuestionId,
        questionNumber: row.question_number ?? null,
        questionVersionId: row.question_version_id ?? null,
        section: row.section || null,
        sectionId: row.section_id ?? null,
        fromSnapshot: Boolean(row.snapshot_id),
        questionText: adaptive
          ? (row.snap_text ?? "")
          : (row.snap_text ?? row.live_question_text ?? ""),
        options,
        selectedOption,
        selectedOptionIndex: selectedMeta.index,
        selectedOptionLetter: selectedMeta.letter,
        selectedOptionText: selectedMeta.text,
        correctOption,
        correctOptionIndex: correctMeta.index,
        correctOptionLetter: correctMeta.letter,
        correctOptionText: correctMeta.text,
        isCorrect,
        marks,
        negativeMarks,
        explanation: adaptive
          ? (row.snap_explanation ?? "")
          : (row.snap_explanation ?? row.live_explanation ?? ""),
        ...(adaptiveRecord
          ? {
              awardedMarks: adaptiveRecord.marks,
              timeSpent: adaptiveRecord.timeSpent,
            }
          : {}),
      };
    });

    const detailedTotal = questions.length;
    const detailedCorrect = questions.filter((q) => q.isCorrect).length;
    const detailedSkipped = questions.filter((q) => {
      const s = q.selectedOption;
      return s === null || s === undefined || s === "";
    }).length;
    const countOr = (n, fallback) =>
      Number.isFinite(Number(n)) && n != null && Number(n) >= 0
        ? Number(n)
        : fallback;
    const correct = adaptive
      ? countOr(a.correct, detailedCorrect)
      : detailedCorrect;
    const skipped = adaptive
      ? countOr(a.unattempted, detailedSkipped)
      : detailedSkipped;
    const wrong = adaptive
      ? countOr(a.wrong, detailedTotal - detailedCorrect - detailedSkipped)
      : detailedTotal - correct - skipped;
    const total = adaptive ? correct + wrong + skipped : detailedTotal;
    const passingMarks =
      a.passing_marks !== null && a.passing_marks !== undefined
        ? parseFloat(a.passing_marks)
        : null;

    return res.json({
      success: true,
      data: {
        attempt: {
          id: a.id,
          userId: a.user_id,
          userName: a.user_name || "User " + a.user_id,
          testId: a.test_id,
          testName: a.test_title || "Mock Test",
          seriesId: a.series_id ?? null,
          seriesName: a.series_title || null,
          score,
          totalMarks,
          passingMarks,
          passed: passingMarks != null ? score >= passingMarks : null,
          rank: a.rank ?? 0,
          percentile: a.percentile != null ? parseFloat(a.percentile) : null,
          submittedAt: a.submitted_at || a.created_at,
        },
        questions,
        summary: {
          total,
          correct,
          wrong,
          skipped,
          ...(adaptive
            ? { missingAnswerDetails: Math.max(0, total - detailedTotal) }
            : {}),
        },
      },
    });
  } catch (error) {
    if (error?.code === "REVISION_UNAVAILABLE")
      return res.status(409).json({
        success: false,
        code: error.code,
        message: "Pinned attempt questions are unavailable",
      });
    logger.error("Failed to fetch result detail", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

export default router;
