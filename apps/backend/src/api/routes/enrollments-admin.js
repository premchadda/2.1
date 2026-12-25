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

    const dbQuery = {};
    if (seriesId) dbQuery.seriesId = Number(seriesId) || seriesId;
    if (userId) dbQuery.userId = Number(userId) || userId;
    if (status) dbQuery.status = status;

    // Fetch enrollments bounded to 500 records max
    const enrollments = await dbHelpers.find("enrollments", dbQuery, 500);

    // Efficiently fetch only the users and series referenced by these enrollments
    const userIds = [
      ...new Set(enrollments.map((e) => e.userId).filter(Boolean)),
    ];
    const seriesIds = [
      ...new Set(enrollments.map((e) => e.seriesId).filter(Boolean)),
    ];

    const [userRows, seriesRows] = await Promise.all([
      userIds.length > 0
        ? pool
            .query(
              `SELECT id, name, email, phone, is_pro_user AS "isProUser", pro_pass_expiry AS "proPassExpiry", created_at AS "createdAt"
             FROM users WHERE id = ANY($1::int[])`,
              [userIds],
            )
            .then((r) => r.rows)
        : [],
      seriesIds.length > 0
        ? pool
            .query(
              `SELECT id, title, name FROM test_series WHERE id = ANY($1::int[])`,
              [seriesIds],
            )
            .then((r) => r.rows)
        : [],
    ]);

    const userMap = new Map(userRows.map((u) => [String(u.id), u]));
    const seriesMap = new Map(seriesRows.map((s) => [String(s.id), s]));

    let enrichedEnrollments = [];

    for (const enrollment of enrollments) {
      if (!enrollment.seriesId) continue;

      const user = userMap.get(String(enrollment.userId));
      const series = seriesMap.get(String(enrollment.seriesId));

      if (!user) continue;

      enrichedEnrollments.push({
        id: enrollment.id,
        userId: user.id,
        userName: user.name || "Unknown",
        userEmail: user.email || "",
        userPhone: user.phone || null,
        isProUser: !!user.isProUser,
        proPassExpiry: user.proPassExpiry || null,
        seriesId: enrollment.seriesId,
        seriesName:
          series?.title || series?.name || `Series #${enrollment.seriesId}`,
        enrolledAt:
          enrollment.enrolledAt ||
          enrollment.enrolled_at ||
          user.createdAt ||
          null,
        status: enrollment.status || "active",
        progress: enrollment.progress || 0,
        isPaid: enrollment.isPaid || false,
        amount: enrollment.amount || 0,
      });
    }

    if (search) {
      const searchTerm = search.toLowerCase();
      enrichedEnrollments = enrichedEnrollments.filter(
        (e) =>
          e.userName?.toLowerCase().includes(searchTerm) ||
          e.userEmail?.toLowerCase().includes(searchTerm) ||
          e.seriesName?.toLowerCase().includes(searchTerm),
      );
    }

    enrichedEnrollments.sort(
      (a, b) => new Date(b.enrolledAt || 0) - new Date(a.enrolledAt || 0),
    );

    const offset = (pageNum - 1) * limitNum;
    const paginated = enrichedEnrollments.slice(offset, offset + limitNum);

    res.json({
      success: true,
      data: paginated,
      count: paginated.length,
      total: enrichedEnrollments.length,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: enrichedEnrollments.length,
        totalPages: Math.ceil(enrichedEnrollments.length / limitNum),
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
      const seriesNames = allSeries
        .filter((s) => validSeriesIds.includes(s.id || s._id))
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

    const allEnrollments = await dbHelpers.find("enrollments", {
      userId,
      isActive: true,
    });
    const allSeries = await dbHelpers.find("testSeries", { isActive: true });

    const userEnrollments = allEnrollments.map((enrollment) => {
      const series = allSeries.find(
        (s) => String(s.id || s._id) === String(enrollment.seriesId),
      );
      return {
        id: enrollment.id,
        seriesId: enrollment.seriesId,
        seriesName:
          series?.title || series?.name || `Series #${enrollment.seriesId}`,
        enrolledAt: enrollment.enrolledAt || enrollment.enrolled_at || null,
        status: enrollment.status || "active",
        progress: enrollment.progress || 0,
        isPaid: enrollment.isPaid || false,
        amount: enrollment.amount || 0,
      };
    });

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
      const enrollments = await dbHelpers.find("enrollments", {
        seriesId: parseInt(seriesId),
        isActive: true,
      });

      const allUsers = await dbHelpers.find("users");
      const series = await dbHelpers.findById("testSeries", parseInt(seriesId));

      const enrolledUsers = allUsers.filter((u) =>
        enrollments.some((e) => String(e.userId) === String(u.id)),
      );

      res.json({
        success: true,
        data: {
          seriesId,
          seriesName: series?.title || series?.name || "Unknown",
          totalEnrollments: enrollments.length,
          activeEnrollments: enrollments.filter((e) => e.status === "active")
            .length,
          proEnrollments: enrolledUsers.filter((u) => u.isProUser).length,
        },
      });
    } else {
      const stats = await EnrollmentService.getEnrollmentStats(dbHelpers);

      const allUsers = await dbHelpers.find("users");
      const allSeries = await dbHelpers.find("testSeries");
      const enrollments = await dbHelpers.find("enrollments", {
        isActive: true,
      });

      const seriesEnrollments = {};
      enrollments.forEach((e) => {
        if (e.seriesId) {
          seriesEnrollments[e.seriesId] =
            (seriesEnrollments[e.seriesId] || 0) + 1;
        }
      });

      const topSeries = Object.entries(seriesEnrollments)
        .map(([sid, count]) => {
          const series = allSeries.find(
            (s) => String(s.id || s._id) === String(sid),
          );
          return {
            seriesId: sid,
            seriesName: series?.title || series?.name || "Unknown",
            enrollments: count,
          };
        })
        .sort((a, b) => b.enrollments - a.enrollments)
        .slice(0, 10);

      res.json({
        success: true,
        data: {
          ...stats,
          totalUsers: allUsers.filter((u) => u.isActive !== false).length,
          topEnrolledSeries: topSeries,
          seriesCount: Object.keys(seriesEnrollments).length,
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
