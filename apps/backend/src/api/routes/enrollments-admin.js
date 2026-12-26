import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import {
  restrictAdminOrigin,
  validateAdminApiKey,
} from "../../middleware/origin.middleware.js";
import {
  loadAdminPermissions,
  requireAdminPermission,
} from "../../middleware/admin-permission.middleware.js";
import { auditMiddleware } from "../../middleware/audit.middleware.js";
import { validateCsrfToken } from "../../middleware/csrf.middleware.js";
import {
  createRateLimiter,
  adminLimiter,
} from "../../middleware/rateLimiterFactory.js";
import EnrollmentService from "../../services/EnrollmentService.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const invalidateEnrollmentAnalyticsCaches = () => {
  Promise.allSettled([
    invalidateResponseCache("admin-analytics-cohort"),
    invalidateResponseCache("admin-analytics-engagement"),
  ]).catch(() => {});
};

const router = express.Router();
const adminEnrollLimiter = createRateLimiter("moderate");

// Apply full canonical admin security chain
router.use(restrictAdminOrigin);
router.use(validateAdminApiKey);
router.use(protect);
router.use(admin);
router.use(adminLimiter);
router.use(validateCsrfToken);
router.use(loadAdminPermissions);
router.use(requireAdminPermission);
router.use((req, res, next) => {
  if (req.method === "GET") return next();
  return auditMiddleware({ includeBody: true })(req, res, next);
});

router.get("/admin/list", async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      status,
      seriesId,
      userId,
      search,
    } = req.query;

    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 500);
    const offset = (pageNum - 1) * limitNum;

    const conditions = ["e.series_id IS NOT NULL"];
    const params = [];
    if (seriesId) {
      params.push(String(seriesId));
      conditions.push(`e.series_id::text = $${params.length}`);
    }
    if (userId) {
      params.push(String(userId));
      conditions.push(`e.user_id::text = $${params.length}`);
    }
    if (status) {
      params.push(String(status));
      conditions.push(`e.status = $${params.length}`);
    }
    if (search && typeof search === "string" && search.trim()) {
      params.push(`%${search.trim()}%`);
      const p = `$${params.length}`;
      conditions.push(
        `(u.name ILIKE ${p} OR u.email ILIKE ${p} OR ts.title ILIKE ${p} OR ts.name ILIKE ${p})`,
      );
    }
    const whereSql = conditions.join(" AND ");

    const [countRes, pageRes] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS total
           FROM enrollments e
           JOIN users u ON u.id = e.user_id
           LEFT JOIN test_series ts ON ts.id = e.series_id
          WHERE ${whereSql}`,
        params,
      ),
      pool.query(
        `SELECT
           e.id,
           u.id AS user_id,
           u.name AS user_name,
           u.email AS user_email,
           u.phone AS user_phone,
           u.is_pro_user AS is_pro_user,
           u.pro_pass_expiry AS pro_pass_expiry,
           e.series_id,
           COALESCE(ts.title, ts.name) AS series_name,
           COALESCE(e.enrolled_at, u.created_at) AS enrolled_at,
           COALESCE(e.status, 'active') AS status,
           COALESCE(e.progress, 0) AS progress,
           COALESCE(e.is_paid, false) AS is_paid,
           COALESCE(e.amount, 0) AS amount
         FROM enrollments e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN test_series ts ON ts.id = e.series_id
        WHERE ${whereSql}
        ORDER BY COALESCE(e.enrolled_at, u.created_at) DESC NULLS LAST, e.id DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limitNum, offset],
      ),
    ]);

    const total = Number(countRes.rows[0]?.total) || 0;
    const paginated = pageRes.rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      userName: row.user_name || "Unknown",
      userEmail: row.user_email || "",
      userPhone: row.user_phone || null,
      isProUser: !!row.is_pro_user,
      proPassExpiry: row.pro_pass_expiry || null,
      seriesId: row.series_id,
      seriesName: row.series_name || `Series #${row.series_id}`,
      enrolledAt: row.enrolled_at || null,
      status: row.status || "active",
      progress: Number(row.progress) || 0,
      isPaid: !!row.is_paid,
      amount: Number(row.amount) || 0,
    }));

    res.json({
      success: true,
      data: paginated,
      count: paginated.length,
      total,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/admin/enroll", adminEnrollLimiter, async (req, res) => {
  try {
    const { userId, seriesId, seriesIds, sendNotification } = req.body;

    if (!userId || (!seriesId && !seriesIds)) {
      return res.status(400).json({
        success: false,
        message: "userId and seriesId or seriesIds are required",
      });
    }

    const user = await dbHelpers.findById("users", userId);
    if (!user || !user.isActive) {
      return res.status(404).json({
        success: false,
        message: "User not found or inactive",
      });
    }

    const targetSeriesIds = seriesIds || [seriesId];
    const allSeries = await dbHelpers.find("testSeries", { isActive: true });
    const validSeriesIds = targetSeriesIds.filter((sid) =>
      allSeries.some((s) => String(s.id || s._id) === String(sid)),
    );

    if (validSeriesIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid series found",
      });
    }

    const enrolledSeries = [];
    for (const seriesId of validSeriesIds) {
      const result = await EnrollmentService.enrollInSeries(
        dbHelpers,
        userId,
        seriesId,
      );
      if (!result.alreadyEnrolled) {
        enrolledSeries.push(seriesId);
      }
    }

    await dbHelpers.insertOne("activityLogs", {
      userId,
      action: "admin_enrollment",
      description: `Admin ${req.user.name || req.user.id} enrolled user ${user.name || user.email} in series: ${validSeriesIds.join(", ")}`,
      metadata: {
        adminId: req.user.id,
        targetUserId: userId,
        seriesIds: validSeriesIds,
        enrolledSeries,
      },
      createdAt: new Date().toISOString(),
    });

    if (sendNotification) {
      const validSeriesIdSet = new Set(validSeriesIds.map(String));
      const seriesNames = allSeries
        .filter((s) => validSeriesIdSet.has(String(s.id || s._id)))
        .map((s) => s.title || s.name);

      await dbHelpers.insertOne("notifications", {
        userId,
        title: "New Enrollment",
        message: `You have been enrolled in: ${seriesNames.join(", ")}`,
        type: "enrollment",
        isRead: false,
        createdAt: new Date().toISOString(),
      });
    }

    invalidateEnrollmentAnalyticsCaches();
    res.json({
      success: true,
      data: { userId, enrolledSeriesIds: validSeriesIds },
      message: `Successfully enrolled user in ${validSeriesIds.length} series`,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.delete("/admin/:userId/:seriesId", async (req, res) => {
  try {
    const { userId, seriesId } = req.params;

    const user = await dbHelpers.findById("users", userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const unenrolled = await EnrollmentService.unenrollFromSeries(
      dbHelpers,
      userId,
      parseInt(seriesId),
    );

    if (!unenrolled) {
      return res.status(400).json({
        success: false,
        message: "User is not enrolled in this series",
      });
    }

    await dbHelpers.insertOne("activityLogs", {
      userId,
      action: "admin_unenrollment",
      description: `Admin ${req.user.name || req.user.id} unenrolled user ${user.name || user.email} from series #${seriesId}`,
      metadata: {
        adminId: req.user.id,
        targetUserId: userId,
        seriesId,
      },
      createdAt: new Date().toISOString(),
    });

    invalidateEnrollmentAnalyticsCaches();
    res.json({
      success: true,
      message: "User unenrolled successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/admin/bulk-enroll", async (req, res) => {
  try {
    // NOTE: a `sendNotification` flag used to be accepted here and never acted
    // on. It was removed rather than left implying notifications are sent.
    const { userIds, seriesId } = req.body;

    if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "userIds array is required",
      });
    }

    if (!seriesId) {
      return res.status(400).json({
        success: false,
        message: "seriesId is required",
      });
    }

    const series = await dbHelpers.findById("testSeries", seriesId);
    if (!series || !series.isActive) {
      return res.status(404).json({
        success: false,
        message: "Series not found or inactive",
      });
    }

    let enrolledCount = 0;
    let failedCount = 0;
    const errors = [];

    for (const userId of userIds) {
      try {
        const user = await dbHelpers.findById("users", userId);
        if (!user || !user.isActive) {
          failedCount++;
          errors.push({ userId, reason: "User not found or inactive" });
          continue;
        }

        const result = await EnrollmentService.enrollInSeries(
          dbHelpers,
          userId,
          seriesId,
        );
        if (result.alreadyEnrolled) {
          failedCount++;
          errors.push({ userId, reason: "Already enrolled" });
        } else {
          enrolledCount++;
        }
      } catch (err) {
        failedCount++;
        errors.push({ userId, reason: err.message });
      }
    }

    await dbHelpers.insertOne("activityLogs", {
      action: "admin_bulk_enrollment",
      description: `Admin ${req.user.name || req.user.id} bulk enrolled ${enrolledCount} users in ${series.name || series.title}`,
      metadata: {
        adminId: req.user.id,
        seriesId,
        enrolledCount,
        failedCount,
        userIds,
      },
      createdAt: new Date().toISOString(),
    });

    invalidateEnrollmentAnalyticsCaches();
    res.json({
      success: true,
      data: { enrolledCount, failedCount, errors },
      message: `Enrolled ${enrolledCount} users, ${failedCount} failed`,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/user/:userId", async (req, res) => {
  try {
    const { userId } = req.params;

    const user = await dbHelpers.findById("users", userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const { rows } = await pool.query(
      `SELECT
         e.id,
         e.series_id,
         COALESCE(ts.title, ts.name) AS series_name,
         e.enrolled_at,
         COALESCE(e.status, 'active') AS status,
         COALESCE(e.progress, 0) AS progress,
         COALESCE(e.is_paid, false) AS is_paid,
         COALESCE(e.amount, 0) AS amount
       FROM enrollments e
       LEFT JOIN test_series ts ON ts.id = e.series_id
      WHERE e.user_id = $1 AND e.is_active = true
      ORDER BY e.enrolled_at DESC NULLS LAST, e.id DESC`,
      [user.id],
    );

    const userEnrollments = rows.map((row) => ({
      id: row.id,
      seriesId: row.series_id,
      seriesName: row.series_name || `Series #${row.series_id}`,
      enrolledAt: row.enrolled_at || null,
      status: row.status || "active",
      progress: Number(row.progress) || 0,
      isPaid: !!row.is_paid,
      amount: Number(row.amount) || 0,
    }));

    res.json({
      success: true,
      data: {
        userId: user.id,
        userName: user.name || "Unknown",
        userEmail: user.email || "",
        isProUser: !!user.isProUser,
        enrollments: userEnrollments,
        totalEnrollments: userEnrollments.length,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/admin/stats", async (req, res) => {
  try {
    const { seriesId } = req.query;

    if (seriesId) {
      const parsedSeriesId = parseInt(seriesId, 10);
      if (!Number.isInteger(parsedSeriesId) || parsedSeriesId <= 0) {
        return res
          .status(400)
          .json({ success: false, message: "Invalid seriesId" });
      }
      const [aggRes, series] = await Promise.all([
        pool.query(
          `SELECT
             COUNT(*)::int AS total_enrollments,
             COUNT(*) FILTER (WHERE e.status = 'active')::int AS active_enrollments,
             COUNT(*) FILTER (WHERE u.is_pro_user IS TRUE)::int AS pro_enrollments
           FROM enrollments e
           LEFT JOIN users u ON u.id = e.user_id
          WHERE e.series_id = $1 AND e.is_active = true`,
          [parsedSeriesId],
        ),
        dbHelpers.findById("testSeries", parsedSeriesId),
      ]);
      const row = aggRes.rows[0] || {};
      res.json({
        success: true,
        data: {
          seriesId,
          seriesName: series?.title || series?.name || "Unknown",
          totalEnrollments: Number(row.total_enrollments) || 0,
          activeEnrollments: Number(row.active_enrollments) || 0,
          proEnrollments: Number(row.pro_enrollments) || 0,
        },
      });
    } else {
      const [stats, usersRes, seriesCountRes, topSeriesRes] = await Promise.all(
        [
          EnrollmentService.getEnrollmentStats(dbHelpers),
          pool.query(
            `SELECT COUNT(*)::int AS total_users FROM users WHERE is_active IS NOT FALSE`,
          ),
          pool.query(
            `SELECT COUNT(DISTINCT series_id)::int AS series_count
               FROM enrollments WHERE is_active = true AND series_id IS NOT NULL`,
          ),
          pool.query(
            `SELECT
               e.series_id,
               COALESCE(ts.title, ts.name, 'Unknown') AS series_name,
               COUNT(*)::int AS enrollments
             FROM enrollments e
             LEFT JOIN test_series ts ON ts.id = e.series_id
            WHERE e.is_active = true AND e.series_id IS NOT NULL
            GROUP BY e.series_id, ts.title, ts.name
            ORDER BY enrollments DESC, e.series_id ASC
            LIMIT 10`,
          ),
        ],
      );

      res.json({
        success: true,
        data: {
          ...stats,
          totalUsers: Number(usersRes.rows[0]?.total_users) || 0,
          topEnrolledSeries: topSeriesRes.rows.map((r) => ({
            seriesId: String(r.series_id),
            seriesName: r.series_name,
            enrollments: Number(r.enrollments) || 0,
          })),
          seriesCount: Number(seriesCountRes.rows[0]?.series_count) || 0,
        },
      });
    }
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/admin/bulk-unenroll", async (req, res) => {
  try {
    const { userIds, seriesId } = req.body;

    if (!userIds || !Array.isArray(userIds) || userIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "userIds array is required",
      });
    }

    if (!seriesId) {
      return res.status(400).json({
        success: false,
        message: "seriesId is required",
      });
    }

    let unenrolledCount = 0;
    let failedCount = 0;
    const errors = [];

    for (const userId of userIds) {
      try {
        const user = await dbHelpers.findById("users", userId);
        if (!user) {
          failedCount++;
          errors.push({ userId, reason: "User not found" });
          continue;
        }

        const unenrolled = await EnrollmentService.unenrollFromSeries(
          dbHelpers,
          userId,
          parseInt(seriesId),
        );
        if (unenrolled) {
          unenrolledCount++;
        } else {
          failedCount++;
          errors.push({ userId, reason: "Not enrolled in this series" });
        }
      } catch (err) {
        failedCount++;
        errors.push({ userId, reason: err.message });
      }
    }

    invalidateEnrollmentAnalyticsCaches();
    res.json({
      success: true,
      data: { unenrolledCount, failedCount, errors },
      message: `Unenrolled ${unenrolledCount} users, ${failedCount} failed`,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
