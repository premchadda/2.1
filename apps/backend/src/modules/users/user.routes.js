import { normalizeReservationCategory } from "../../shared/utils/reservationCategory.js";
import fs from "fs";
import { randomInt } from "node:crypto";
import path from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";
import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import {
  protect,
  invalidateUserCache,
} from "../../middleware/auth.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
} from "../../middleware/responseCache.middleware.js";
import {
  storeUploadedAssetFile,
  deleteStoredAssetFile,
} from "../../infrastructure/storage/storageProvider.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
import {
  createSchema,
  validateBody,
} from "../../middleware/validation/inputValidation.js";
import { analyticsService } from "../../services/core/index.js";
import {
  findEntityByIdentifier,
  getInternalId,
} from "../../shared/utils/identifier-utils.js";
import {
  buildPublicIdLookup,
  getPublicResponseId,
  mapLookupId,
} from "../../shared/utils/public-id-response.js";
import {
  sanitizeUser,
  getSubjectIcon,
  mapEnrolledSeriesIdsForResponse,
} from "../../shared/utils/user-utils.js";
import {
  encryptPii,
  decryptPii,
  isPiiEncryptionEnabled,
} from "../../shared/utils/piiCrypto.js";
import {
  buildDailyAttemptActivity,
  getUserAttempts,
  isCompletedAttempt,
  getAttemptedTestsPayload,
} from "../../shared/utils/attempt-utils.js";
import EnrollmentService from "../../services/EnrollmentService.js";
import { enrichPublicSeriesCounts, isPublicSeries, classifyCatalogTest } from "../tests/publicCatalogCounts.js";
import EntitlementService from "../../services/EntitlementService.js";
import {
  invalidateSession,
  getUserSessions,
} from "../../services/SessionCaptureService.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { createRateLimiter } from "../../middleware/rateLimiterFactory.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();
const seriesEnrollmentLimiter = createRateLimiter("moderate");

const recordIdentifierValues = (record, fields) =>
  fields
    .flatMap((field) => [record?.[field]])
    .filter((value) => value !== undefined && value !== null && value !== "")
    .map((value) => String(value));

const addLookupAliases = (lookup, record, fields) => {
  for (const value of recordIdentifierValues(record, fields)) {
    lookup[value] = record;
    if (/^\d+$/.test(value)) lookup[Number(value)] = record;
  }
};

const findLookupRecord = (lookup, values) => {
  for (const value of values) {
    if (lookup[value] !== undefined) return lookup[value];
    const stringValue = String(value);
    if (lookup[stringValue] !== undefined) return lookup[stringValue];
    if (
      /^\d+$/.test(stringValue) &&
      lookup[Number(stringValue)] !== undefined
    ) {
      return lookup[Number(stringValue)];
    }
  }
  return null;
};

// M14: decrypt PII shadow columns back into the user object for API responses.
// No-ops (returns the input unchanged) when PII encryption is not enabled.
const decryptUserPii = (user) => {
  if (!user || !isPiiEncryptionEnabled()) return user;
  const out = { ...user };
  const map = [
    ["phone_enc", "phone"],
    ["phone_enc", "mobile"],
    ["dob_enc", "dateOfBirth"],
    ["dob_enc", "dob"],
    ["location_enc", "location"],
    ["education_enc", "education"],
    ["bio_enc", "bio"],
  ];
  for (const [encKey, plainKey] of map) {
    const enc = user[encKey];
    if (enc) out[plainKey] = decryptPii(enc);
  }
  return out;
};

// Profile update validation schema (Issue #33)
const profileUpdateSchema = createSchema()
  .field("name", {
    type: "string",
    required: false,
    minLength: 2,
    maxLength: 100,
  })
  .field("mobile", { type: "string", required: false, maxLength: 15 }) // Pattern removed to allow empty strings
  .field("avatar", { type: "string", required: false, maxLength: 10000000 }) // Increased to 10MB for base64 images
  .field("banner", { type: "string", required: false, maxLength: 10000000 })
  .field("phone", { type: "string", required: false, maxLength: 15 })
  .field("dateOfBirth", { type: "string", required: false, maxLength: 20 })
  .field("location", { type: "string", required: false, maxLength: 200 })
  .field("education", { type: "string", required: false, maxLength: 200 })
  .field("bio", { type: "string", required: false, maxLength: 500 })
  .field("category", {
    type: "string",
    required: false,
    maxLength: 20,
    custom: (value) =>
      !value.trim() ||
      normalizeReservationCategory(value) !== null ||
      "Choose a valid exam reservation category.",
  });

/**
 * Delete old profile asset file from disk
 * @param {string} oldPath - The old file path (e.g., /assets/avatar/avatar_123_1234567890.webp)
 * @param {string|number|null} userId - The owner user ID to prevent unauthorized file deletion
 */
const deleteOldProfileAsset = (oldPath, userId = null) => {
  if (!oldPath || typeof oldPath !== "string") return;

  const fileName = path.basename(oldPath);
  const isRemoteUrl =
    oldPath.startsWith("http://") || oldPath.startsWith("https://");
  // Strict format check: must be avatar_<userId>_<timestamp>.<ext> or banner_<userId>_<timestamp>.<ext>
  // Remote storage providers (e.g. Supabase) prepend `<epochMs>-` to the stored filename.
  const fileMatch = fileName.match(
    isRemoteUrl
      ? /^(?:\d+-)?(avatar|banner)_(\d+)_\d+\.(webp|jpg|jpeg|png)$/i
      : /^(avatar|banner)_(\d+)_\d+\.(webp|jpg|jpeg|png)$/i,
  );
  if (!fileMatch) {
    return;
  }
  if (userId && String(fileMatch[2]) !== String(userId)) {
    // Attempted to delete another user's asset or non-profile file — rejected
    return;
  }

  // Full URLs (Supabase/S3) — try to extract storage key and delete via provider
  if (isRemoteUrl) {
    try {
      const url = new URL(oldPath);
      // Supabase public URL pattern: /storage/v1/object/public/<bucket>/<key>
      const publicMatch = url.pathname.match(
        /\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/,
      );
      if (publicMatch) {
        const storageKey = decodeURIComponent(publicMatch[2]);
        deleteStoredAssetFile({
          metadata: { provider: "supabase", storageKey },
        }).catch(() => {});
      }
    } catch {
      // Not a valid URL — ignore
    }
    return;
  }

  // Local paths: ONLY allow unlinking inside uploads/avatars/ matching the pattern.
  // Never touch uploads/images or other directories.
  const avatarPath = path.join(__dirname, "../../../uploads/avatars", fileName);

  try {
    if (fs.existsSync(avatarPath)) {
      fs.unlinkSync(avatarPath);
    }
  } catch (error) {
    logger.error(
      `❌ [assetDeleteError] Failed to delete ${fileName}:`,
      error.message,
    );
  }
};

/**
 * Validate and store a new profile asset, without touching the previous one.
 * @param {string} imageData - Base64 image data
 * @param {string} userId - User ID
 * @param {string} prefix - File prefix (avatar/banner)
 * @returns {Promise<string>} New file path
 */
class ProfileAssetError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

const saveProfileAsset = async (imageData, userId, prefix) => {
  // Only accept standard image mime types; reject text/html, svg, or other scriptable types
  const matches = String(imageData).match(
    /^data:image\/(jpeg|jpg|png|webp);base64,(.+)$/i,
  );

  const invalidImage = () =>
    new ProfileAssetError(
      400,
      "Choose a valid JPG, PNG or WebP photo under 5 MB.",
    );
  if (!matches) throw invalidImage();

  const buffer = Buffer.from(matches[2], "base64");
  if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
    throw invalidImage();
  }

  // Compress and transcode to WebP: avatars are square thumbnails, banners are wide.
  const maxWidth = prefix === "banner" ? 1920 : 256;
  const maxHeight = prefix === "banner" ? 640 : 256;
  const webpQuality = prefix === "banner" ? 88 : 80;
  let compressedBuffer;
  const fileName = `${prefix}_${userId}_${Date.now()}${String(randomInt(1_000_000)).padStart(6, "0")}.webp`;
  const mimetype = "image/webp";

  try {
    const sharp = (await import("sharp")).default;
    compressedBuffer = await sharp(buffer)
      .rotate()
      .resize(maxWidth, maxHeight, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: webpQuality })
      .toBuffer();
  } catch (error) {
    logger.error(
      `❌ [assetSaveError] Failed to compress and transcode ${fileName}:`,
      error.message,
    );
    throw invalidImage();
  }

  // Build a synthetic file object for the storage provider
  const syntheticFile = {
    buffer: compressedBuffer,
    mimetype,
    originalname: fileName,
    filename: fileName,
  };

  const provider = (process.env.STORAGE_PROVIDER || "local").toLowerCase();
  const storageUnavailable = () =>
    new ProfileAssetError(
      503,
      "Photo storage is temporarily unavailable. Your previous photo was kept.",
    );
  if (provider === "s3" || provider === "supabase") {
    try {
      const result = await storeUploadedAssetFile(syntheticFile, {
        category: "avatars",
        requireRemote: true,
      });
      if (result.provider !== provider || !result.publicUrl)
        throw storageUnavailable();
      return result.publicUrl;
    } catch (error) {
      logger.error(
        `[assetSaveError] Profile photo storage failed: ${error.message}`,
      );
      throw storageUnavailable();
    }
  }

  if (
    process.env.NODE_ENV === "production" &&
    process.env.PROFILE_UPLOADS_PERSISTENT !== "true"
  ) {
    throw storageUnavailable();
  }

  // Local storage: write directly to uploads/avatars and return /assets/avatar/${fileName}
  const uploadDir = path.join(__dirname, "../../../uploads/avatars");
  try {
    await fs.promises.mkdir(uploadDir, { recursive: true });
    await fs.promises.writeFile(
      path.join(uploadDir, fileName),
      compressedBuffer,
      { flag: "wx" },
    );
  } catch (error) {
    logger.error(
      `[assetSaveError] Profile photo disk write failed: ${error.message}`,
    );
    throw storageUnavailable();
  }
  return `/assets/avatar/${fileName}`;
};

// @route   GET /api/users/profile
// @desc    Get user profile
// @access  Private
router.get("/profile", protect, async (req, res) => {
  try {
    const user = await dbHelpers.findById("users", req.user.id);
    const profileUser = isPiiEncryptionEnabled() ? decryptUserPii(user) : user;

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Fetch enrolled series from enrollments table
    const enrolledSeriesIds = await EnrollmentService.getEnrolledSeriesIds(
      dbHelpers,
      req.user.id,
    );
    const populatedSeries =
      enrolledSeriesIds.length > 0
        ? await dbHelpers.find("testSeries", {
            id: { $in: enrolledSeriesIds },
            isActive: true,
          })
        : [];

    // Fetch user's completed test attempts to calculate progress and provide attempted tests info
    // (shared helper — same computation used by GET /api/auth/me)
    const { attemptedTests, attemptedTestIds } = await getAttemptedTestsPayload(
      req.user.id,
      dbHelpers,
    );

    res.json({
      success: true,
      data: {
        ...sanitizeUser(profileUser),
        enrolledSeries: await enrichPublicSeriesCounts(
          populatedSeries.filter(isPublicSeries),
          (...args) => dbHelpers.pool.query(...args),
          req.user.id,
        ),
        attemptedTests,
        attemptedTestIds,
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   PUT /api/users/profile
// @desc    Update user profile
// @access  Private
router.put(
  "/profile",
  express.json({ limit: "10mb" }),
  protect,
  validateBody(profileUpdateSchema),
  async (req, res) => {
    try {
      const {
        name,
        mobile,
        avatar,
        banner,
        phone,
        dateOfBirth,
        location,
        education,
        bio,
        category,
        notificationPreferences,
        privacy,
      } = req.body;

      // Sanitize inputs (Issue #33)
      const sanitizedData = {};
      if (Object.hasOwn(req.body, "category")) {
        sanitizedData.category = normalizeReservationCategory(category);
      }
      if (name !== undefined)
        sanitizedData.name = String(name).trim().substring(0, 100);
      // Handle both 'mobile' and 'phone' fields (frontend sends 'phone')
      const phoneValue = mobile ?? phone;
      if (phoneValue !== undefined)
        sanitizedData.mobile = String(phoneValue).trim().substring(0, 15);

      // Now that the columns exist in the database, we can update them without 500 errors
      if (dateOfBirth !== undefined)
        sanitizedData.dateOfBirth = String(dateOfBirth).trim().substring(0, 20);
      if (location !== undefined)
        sanitizedData.location = String(location).trim().substring(0, 200);
      if (education !== undefined)
        sanitizedData.education = String(education).trim().substring(0, 200);
      if (bio !== undefined)
        sanitizedData.bio = String(bio).trim().substring(0, 500);

      // M14: encrypt PII into the dedicated *_enc columns so it is not stored as
      // plaintext. The plaintext columns are retained for backward compat but the
      // encrypted copies are the source of truth.
      if (isPiiEncryptionEnabled()) {
        if (phoneValue !== undefined)
          sanitizedData.phone_enc = encryptPii(phoneValue);
        if (dateOfBirth !== undefined)
          sanitizedData.dob_enc = encryptPii(dateOfBirth);
        if (location !== undefined)
          sanitizedData.location_enc = encryptPii(location);
        if (education !== undefined)
          sanitizedData.education_enc = encryptPii(education);
        if (bio !== undefined) sanitizedData.bio_enc = encryptPii(bio);
      }

      const oldAssets = [];
      if (avatar !== undefined || banner !== undefined) {
        const currentUser = await dbHelpers.findById("users", req.user.id);
        for (const [kind, value] of [
          ["avatar", avatar],
          ["banner", banner],
        ]) {
          if (value === "") {
            sanitizedData[kind] = null;
          } else if (value !== undefined && value !== null) {
            if (typeof value !== "string") {
              throw new ProfileAssetError(400, `Invalid ${kind} URL.`);
            }
            const trimmed = value.trim();
            if (trimmed === "") {
              sanitizedData[kind] = null;
            } else if (/^data:/i.test(trimmed)) {
              sanitizedData[kind] = await saveProfileAsset(
                trimmed,
                req.user.id,
                kind,
              );
            } else {
              const isRelativePath =
                trimmed.startsWith("/") &&
                !trimmed.startsWith("//") &&
                !/[\\\r\n\t\0]/.test(trimmed);
              let isHttpUrl = false;
              if (!isRelativePath) {
                try {
                  const parsed = new URL(trimmed);
                  isHttpUrl =
                    parsed.protocol === "http:" || parsed.protocol === "https:";
                } catch {
                  isHttpUrl = false;
                }
              }
              if (!isRelativePath && !isHttpUrl) {
                throw new ProfileAssetError(
                  400,
                  `Invalid ${kind} URL. Use an http(s) URL, relative path, or supported image upload.`,
                );
              }
              sanitizedData[kind] = trimmed.substring(0, 500);
            }
          }
          if (
            Object.hasOwn(sanitizedData, kind) &&
            currentUser?.[kind] &&
            currentUser[kind] !== sanitizedData[kind]
          ) {
            oldAssets.push(currentUser[kind]);
          }
        }
      }

      if (
        notificationPreferences &&
        typeof notificationPreferences === "object" &&
        !Array.isArray(notificationPreferences)
      ) {
        sanitizedData.notificationPreferences = {
          email: Boolean(notificationPreferences.email),
          push: Boolean(notificationPreferences.push),
          sms: Boolean(notificationPreferences.sms),
          testReminders: Boolean(notificationPreferences.testReminders),
          promotional: Boolean(notificationPreferences.promotional),
          weeklyReport: Boolean(notificationPreferences.weeklyReport),
        };
      }

      if (privacy && typeof privacy === "object" && !Array.isArray(privacy)) {
        sanitizedData.privacy = {
          profileVisibility: ["public", "friends", "private"].includes(
            privacy.profileVisibility,
          )
            ? privacy.profileVisibility
            : "public",
          showProgress: privacy.showProgress !== false,
          showOnLeaderboard: privacy.showOnLeaderboard !== false,
          allowMessages: privacy.allowMessages !== false,
        };
      }

      // SECURITY: Strip admin-only fields from the request body so a regular user
      // cannot self-modify isActive (self-deactivation), role, isProUser, proExpiry,
      // or other privileged fields via the profile update endpoint.
      const ADMIN_ONLY_FIELDS = [
        "isActive",
        "role",
        "isProUser",
        "proExpiry",
        "pro_expiry",
        "passType",
        "pass_type",
        "deactivatedAt",
        "refreshTokenVersion",
        "refresh_token_version",
        "emailVerified",
        "isEmailVerified",
        "phoneVerified",
      ];
      for (const field of ADMIN_ONLY_FIELDS) {
        delete sanitizedData[field];
      }
      // `isActive` from req.body is intentionally ignored — self-deactivation
      // must go through the dedicated DELETE /profile endpoint (account deletion).

      const user = await dbHelpers.updateById(
        "users",
        req.user.id,
        sanitizedData,
      );
      if (!user) {
        return res
          .status(404)
          .json({ success: false, message: "User not found" });
      }
      // The durable profile pointer must commit before removing its old file.
      for (const asset of oldAssets) deleteOldProfileAsset(asset, req.user.id);
      const decryptedUser = isPiiEncryptionEnabled()
        ? decryptUserPii(user)
        : user;
      const enrolledSeries = await mapEnrolledSeriesIdsForResponse(
        user.enrolledSeries ?? user.enrolled_series ?? [],
        dbHelpers,
      );

      // PERF/CORRECTNESS: /api/auth/me now serves a long-lived SWR-cached body.
      // Profile changes must evict it immediately or users see stale name/avatar.
      await invalidateUserCache(req.user.id).catch(() => {});
      await invalidateResponseCache("auth-me").catch(() => {});

      res.json({
        success: true,
        data: {
          ...sanitizeUser(decryptedUser),
          enrolledSeries,
        },
      });
    } catch (error) {
      if (error instanceof ProfileAssetError) {
        return res
          .status(error.statusCode)
          .json({ success: false, message: error.message });
      }
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   DELETE /api/users/profile
// @desc    Delete user account (soft delete)
// @access  Private
router.delete("/profile", protect, async (req, res) => {
  try {
    const [hasRequestField, hasDateField] = await Promise.all([
      dbHelpers.columnExists("users", "deletion_requested"),
      dbHelpers.columnExists("users", "deletion_date"),
    ]);
    if (!hasRequestField || !hasDateField) {
      return res.status(503).json({
        success: false,
        message: "Account deletion scheduling is currently unavailable.",
      });
    }

    const scheduled = await dbHelpers.withTransaction(async (client) => {
      await client.query(
        "SELECT set_config('app.account_deletion_request', 'true', true)",
      );
      const { rows } = await client.query(
        `UPDATE users
         SET is_active = false, deletion_requested = true,
             deletion_date = NOW() + interval '7 days'
         WHERE id = $1 AND deletion_requested IS NOT TRUE
         RETURNING deletion_date`,
        [req.user.id],
      );
      return rows[0]?.deletion_date;
    });
    if (!scheduled) {
      return res.status(503).json({
        success: false,
        message: "Account deletion could not be scheduled.",
      });
    }

    await invalidateUserCache(req.user.id).catch(() => {});
    await invalidateResponseCache("auth-me").catch(() => {});
    res.json({
      success: true,
      message:
        "Account deactivation requested. Your account will be deleted in 7 days.",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   POST /api/users/enroll/:seriesId
// @desc    Enroll in a test series (supports both numeric ID and slug)
// @access  Private
router.post(
  "/enroll/:seriesId",
  protect,
  seriesEnrollmentLimiter,
  async (req, res) => {
    try {
      const { seriesId } = req.params;
      // PII-safe: log seriesId only, never userId.
      logger.debug({ seriesId }, "[Enroll] Request received");

      const series = await findEntityByIdentifier(
        dbHelpers,
        "testSeries",
        seriesId,
        {
          slugFields: ["slug"],
        },
      );

      if (!series) {
        logger.debug({ seriesId }, "[Enroll] Series not found");
        return res.status(404).json({
          success: false,
          message: "Test series not found",
        });
      }
      logger.debug({ seriesId, title: series.title }, "[Enroll] Series found");

      // Check if series is Pro and user has Pro access via centralized EntitlementService
      const entitlement = EntitlementService.canEnrollSeries(req.user, series);
      if (!entitlement.allowed) {
        // PII-safe: log reason + seriesId only, never userId.
        logger.debug(
          { reason: entitlement.reason, seriesId },
          "[Enroll] Entitlement check failed",
        );
        return res.status(403).json({
          success: false,
          message:
            entitlement.message ||
            "Pro Pass required to enroll in this test series",
          requiresPro: entitlement.requiresPro === true,
        });
      }

      const canonicalSeriesId = getInternalId(series);

      // Use EnrollmentService - primary source is enrollments table
      const result = await EnrollmentService.enrollInSeries(
        dbHelpers,
        req.user.id,
        canonicalSeriesId,
      );

      if (result.alreadyEnrolled) {
        logger.debug({ seriesId }, "[Enroll] User already enrolled");
        const enrolledSeriesIds = await EnrollmentService.getEnrolledSeriesIds(
          dbHelpers,
          req.user.id,
        );
        const enrolledSeriesResponse = await mapEnrolledSeriesIdsForResponse(
          enrolledSeriesIds,
          dbHelpers,
        );
        return res.json({
          success: true,
          message: "Already enrolled in this series",
          alreadyEnrolled: true,
          data: enrolledSeriesResponse,
        });
      }

      logger.debug({ seriesId }, "[Enroll] Created enrollment record");

      // AUTO-ENROLLMENT: Enroll user in all exams related to this series
      try {
        logger.debug(
          { seriesId },
          "[Enroll] Starting auto-enrollment in related exams...",
        );

        const seriesData = await dbHelpers.findById(
          "testSeries",
          canonicalSeriesId,
        );
        if (seriesData && seriesData.stages && seriesData.stages.length > 0) {
          logger.debug(
            { seriesId, stages: seriesData.stages },
            "[Enroll] Series has stages",
          );

          const currentEnrolledExamIds =
            await EnrollmentService.getEnrolledExamIds(dbHelpers, req.user.id);

          const examIdsToAdd = [];
          for (const stageId of seriesData.stages) {
            const stage = await dbHelpers.findById("stages", stageId);
            if (stage && stage.examIds && Array.isArray(stage.examIds)) {
              for (const examId of stage.examIds) {
                const examIdNum = parseInt(examId);
                if (
                  !isNaN(examIdNum) &&
                  !currentEnrolledExamIds.includes(examIdNum) &&
                  !examIdsToAdd.includes(examIdNum)
                ) {
                  examIdsToAdd.push(examIdNum);
                }
              }
            }
          }

          logger.debug(
            { seriesId, examIdsToAdd },
            "[Enroll] Exams to auto-enroll",
          );

          for (const examId of examIdsToAdd) {
            try {
              await EnrollmentService.enrollInExam(
                dbHelpers,
                req.user.id,
                examId,
              );
              logger.debug(
                { seriesId, examId },
                "[Enroll] Created enrollment record for exam",
              );
            } catch (err) {
              logger.error("[Enroll] Error creating exam enrollment:", err);
            }
          }
        }
      } catch (autoEnrollError) {
        logger.error("[Enroll] Error during auto-enrollment:", autoEnrollError);
      }

      try {
        await Promise.allSettled([
          invalidateResponseCache("auth-me"),
          invalidateResponseCache("user-enrolled-series"),
          invalidateResponseCache("series-detail"),
          invalidateResponseCache("user-stats"),
        ]);
      } catch {
        // Non-fatal cache invalidation
      }

      const enrolledSeriesIds = await EnrollmentService.getEnrolledSeriesIds(
        dbHelpers,
        req.user.id,
      );
      const enrolledSeriesLookup = await buildPublicIdLookup(
        dbHelpers,
        "testSeries",
        enrolledSeriesIds,
      );

      res.json({
        success: true,
        message: "Successfully enrolled",
        alreadyEnrolled: false,
        data: enrolledSeriesIds.map((value) =>
          mapLookupId(value, enrolledSeriesLookup, value),
        ),
      });
    } catch (error) {
      logger.error("[Enroll] Error:", error);
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   DELETE /api/users/unenroll/:seriesId
// @desc    Unenroll from a test series (archives user history)
// @access  Private
router.delete("/unenroll/:seriesId", protect, async (req, res) => {
  try {
    const { seriesId } = req.params;
    // PII-safe: log seriesId only, never userId.
    logger.debug({ seriesId }, "[Unenroll] Request received");

    const series = await findEntityByIdentifier(
      dbHelpers,
      "testSeries",
      seriesId,
      {
        slugFields: ["slug"],
      },
    );

    if (!series) {
      logger.debug({ seriesId }, "[Unenroll] Series not found");
      return res.status(404).json({
        success: false,
        message: "Test series not found",
      });
    }
    logger.debug({ seriesId, title: series.title }, "[Unenroll] Series found");

    const canonicalSeriesId = getInternalId(series);

    // 1. Archive user history before deleting
    try {
      const attempts = await dbHelpers.find("attempts", {
        userId: req.user.id,
        seriesId: canonicalSeriesId,
      });

      if (attempts.length > 0) {
        for (const attempt of attempts) {
          await dbHelpers.insertOne("user_history_archive", {
            userId: req.user.id,
            seriesId: canonicalSeriesId,
            type: "test_attempt",
            originalId: attempt._id || attempt.id,
            data: attempt,
            archivedAt: new Date().toISOString(),
          });
        }
        // PII-safe: log counts + seriesId only.
        logger.debug(
          { count: attempts.length, seriesId: canonicalSeriesId },
          "[Unenroll] Archived test attempts",
        );
      }

      const studyHistory = await dbHelpers.find("studyProgress", {
        userId: req.user.id,
        seriesId: canonicalSeriesId,
      });

      if (studyHistory.length > 0) {
        for (const history of studyHistory) {
          await dbHelpers.insertOne("user_history_archive", {
            userId: req.user.id,
            seriesId: canonicalSeriesId,
            type: "study_progress",
            originalId: history._id || history.id,
            data: history,
            archivedAt: new Date().toISOString(),
          });
        }
        logger.debug(
          { count: studyHistory.length, seriesId: canonicalSeriesId },
          "[Unenroll] Archived study progress records",
        );
      }
    } catch (archiveError) {
      logger.error("[Unenroll] Error archiving history:", archiveError);
    }

    // 2. Delete test attempts, quiz attempts and study progress for this series & its tests
    try {
      await dbHelpers.pool.query(
        `DELETE FROM attempts 
         WHERE user_id = $1 
           AND (series_id = $2 OR test_id IN (SELECT id FROM tests WHERE series_id = $2))`,
        [req.user.id, canonicalSeriesId],
      );

      try {
        await dbHelpers.pool.query(
          `DELETE FROM test_attempts 
           WHERE user_id = $1 
             AND (series_id = $2 OR test_id IN (SELECT id FROM tests WHERE series_id = $2))`,
          [req.user.id, canonicalSeriesId],
        );
      } catch (legacyErr) {
        // test_attempts is a read-only VIEW in newer schemas (migrations 039/048)
        if (!["42P01", "55000", "0A000"].includes(legacyErr?.code)) {
          logger.warn(
            { code: legacyErr?.code },
            "[Unenroll] Skipping legacy test_attempts delete",
          );
        }
      }

      await dbHelpers.pool.query(
        `DELETE FROM study_progress 
         WHERE user_id = $1 
           AND series_id = $2`,
        [req.user.id, canonicalSeriesId],
      );
      // PII-safe: log seriesId only, never userId.
      logger.debug(
        { seriesId: canonicalSeriesId },
        "[Unenroll] Deleted previous attempt history for series",
      );
    } catch (deleteError) {
      logger.error("[Unenroll] Error deleting attempts:", deleteError);
    }

    // 3. Use EnrollmentService to unenroll
    const unenrolled = await EnrollmentService.unenrollFromSeries(
      dbHelpers,
      req.user.id,
      canonicalSeriesId,
    );

    if (!unenrolled) {
      logger.debug(
        { seriesId: canonicalSeriesId },
        "[Unenroll] User not enrolled in this series",
      );
      return res.status(400).json({
        success: false,
        message: "You are not enrolled in this series",
      });
    }

    logger.debug(
      { seriesId: canonicalSeriesId },
      "[Unenroll] Successfully unenrolled",
    );

    // 4. Invalidate caches for instant real-time sync
    try {
      await Promise.allSettled([
        invalidateResponseCache("auth-me"),
        invalidateResponseCache("user-enrolled-series"),
        invalidateResponseCache("series-detail"),
        invalidateResponseCache("user-analytics"),
        invalidateResponseCache("user-stats"),
        invalidateResponseCache("dashboard"),
        invalidateResponseCache("series-list"),
      ]);
    } catch (cacheErr) {
      logger.error("[Unenroll] Error invalidating cache:", cacheErr);
    }

    const enrolledSeriesIds = await EnrollmentService.getEnrolledSeriesIds(
      dbHelpers,
      req.user.id,
    );
    const enrolledSeriesLookup = await buildPublicIdLookup(
      dbHelpers,
      "testSeries",
      enrolledSeriesIds,
    );

    res.json({
      success: true,
      message:
        "Successfully unenrolled. All previous attempt history has been deleted.",
      data: enrolledSeriesIds.map((value) =>
        mapLookupId(value, enrolledSeriesLookup, value),
      ),
      enrolledSeries: enrolledSeriesIds.map((value) =>
        mapLookupId(value, enrolledSeriesLookup, value),
      ),
      unenrolledSeriesId: canonicalSeriesId,
    });
  } catch (error) {
    logger.error("[Unenroll] Error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/users/enrolled-series
// @desc    Get user's enrolled series
// @access  Private
router.get(
  "/enrolled-series",
  protect,
  responseCache("user-enrolled-series", 30),
  async (req, res) => {
    try {
      // Primary: get enrolled series IDs from enrollments table (reuse req.user fallback)
      const enrolledSeriesIds = await EnrollmentService.getEnrolledSeriesIds(
        dbHelpers,
        req.user.id,
        req.user,
      );

      // Populate series details using explicit column projection
      const populatedSeries =
        enrolledSeriesIds.length > 0
          ? await dbHelpers.find(
              "testSeries",
              {
                id: { $in: enrolledSeriesIds },
                isActive: true,
              },
              null,
              null,
              [
                "id",
                "public_id",
                "public_id_uuid",
                "slug",
                "title",
                "category",
                "subcategory",
                "description",
                "image",
                "thumbnail",
                "icon",
                "active_users",
                "users_count",
                "rating",
                "tags",
                "test_types",
                "is_pro",
                "price",
                "difficulty",
                "is_active",
                "is_deleted",
                "_orphaned",
                "sections",
                "languages",
                "colour_hex",
                "total_attempts",
                "stages",
                "is_coming_soon",
                "order",
                "exam_id",
                "stage_id",
                "exam_category_id",
                "banner_asset_id",
              ],
            )
          : [];

      res.json({
        success: true,
        data: await enrichPublicSeriesCounts(
          populatedSeries.filter(isPublicSeries),
          (...args) => dbHelpers.pool.query(...args),
          req.user.id,
        ),
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/users/analytics
// @desc    Get user's performance analytics
// @access  Private
router.get(
  "/analytics",
  protect,
  responseCache("user-analytics", 60),
  async (req, res) => {
    try {
      const includeDaily = req.query.daily === "true";
      const ANALYTICS_ATTEMPT_COLUMNS = [
        "id",
        "public_id",
        "public_id_uuid",
        "status",
        "is_completed",
        "score",
        ...(includeDaily ? ["total_marks"] : []),
        "correct",
        "wrong",
        "unattempted",
        "skipped",
        "total_questions",
        "time_spent",
        "total_time_spent",
        "accuracy",
        "test_title",
        "submitted_at",
        "created_at",
      ];

      // Summarize the stored grading once instead of re-evaluating each
      // answer twice against the current question-bank answer key.
      const [attemptsOutcome, gradedOutcome] = await Promise.allSettled([
        getUserAttempts(req.user.id, dbHelpers, {
          columns: [...ANALYTICS_ATTEMPT_COLUMNS, "is_deleted"],
        }),
        dbHelpers.pool.query(
          `WITH graded AS (
             SELECT q.subject_id, q.topic_id, lower(q.difficulty::text) AS difficulty,
                    answer.is_correct, answer.is_unattempted,
                    COALESCE(NULLIF(answer.time_spent_seconds, 0), NULLIF(answer.time_spent, 0)) AS seconds
               FROM attempts a
               JOIN attempt_answers answer ON answer.attempt_id = a.id
               JOIN questions q ON q.id = answer.question_id
              WHERE a.user_id = $1 AND a.is_deleted IS NOT TRUE
                AND (a.is_completed OR lower(a.status) IN ('completed', 'submitted'))
                AND COALESCE(lower(a.status), '') NOT IN ('abandoned', 'expired', 'revoked', 'in_progress')
                AND (answer.is_unattempted IS TRUE OR answer.is_correct IS NOT NULL)
           ), counts AS (
             SELECT CASE WHEN GROUPING(difficulty) = 0 THEN 'difficulty'
                         WHEN GROUPING(topic_id) = 0 THEN 'topic' ELSE 'subject' END AS level,
                    subject_id, topic_id, difficulty,
                    count(*) FILTER (WHERE is_unattempted IS NOT TRUE AND is_correct IS TRUE)::int AS correct,
                    count(*) FILTER (WHERE is_unattempted IS NOT TRUE AND is_correct IS FALSE)::int AS wrong,
                    count(*) FILTER (WHERE is_unattempted IS TRUE)::int AS skipped,
                    avg(seconds) FILTER (WHERE is_unattempted IS NOT TRUE AND seconds > 0) AS avg_seconds
               FROM graded GROUP BY GROUPING SETS ((subject_id), (subject_id, topic_id), (difficulty))
           )
           SELECT c.*, s.name AS subject_name, t.name AS topic_name
             FROM counts c
             LEFT JOIN subjects s ON s.id = c.subject_id
             LEFT JOIN subject_topics t ON t.id = c.topic_id
            ORDER BY correct + wrong DESC, subject_id, topic_id`,
          [req.user.id],
        ),
      ]);

      if (attemptsOutcome.status === "rejected") {
        throw attemptsOutcome.reason;
      }
      const userAttempts = attemptsOutcome.value || [];

      // Sort all user attempts by date (newest first)
      const allAttempts = [...userAttempts].sort(
        (a, b) =>
          new Date(
            b.submitted_at || b.created_at || b.submittedAt || b.createdAt || 0,
          ) -
          new Date(
            a.submitted_at || a.created_at || a.submittedAt || a.createdAt || 0,
          ),
      );

      // Filter out completed/submitted ones for performance calculation
      const results = allAttempts.filter((attempt) => {
        const status = String(attempt.status ?? "").toLowerCase();
        return (
          attempt.isDeleted !== true &&
          attempt.is_deleted !== true &&
          !["abandoned", "expired", "revoked", "in_progress"].includes(
            status,
          ) &&
          isCompletedAttempt(attempt)
        );
      });

      // Calculate analytics
      const totalTests = results.length;
      let totalQuestions = 0;
      let totalCorrect = 0;
      let totalWrong = 0;
      let totalSkipped = 0;
      let totalScore = 0;
      let totalTimeSpent = 0;

      const graded =
        gradedOutcome.status === "fulfilled" ? gradedOutcome.value.rows : [];
      if (gradedOutcome.status === "rejected") {
        logger.warn(
          "[Analytics] Stored grading summary unavailable:",
          gradedOutcome.reason?.message,
        );
      }
      const summarize = (row) => {
        const attempted = row.correct + row.wrong;
        return {
          attempted,
          correct: row.correct,
          wrong: row.wrong,
          skipped: row.skipped,
          accuracy:
            attempted > 0 ? Math.round((row.correct / attempted) * 100) : null,
          avgTimePerQuestion:
            row.avg_seconds == null
              ? null
              : Math.round(Number(row.avg_seconds)),
        };
      };
      const subjectWise = graded
        .filter((row) => row.level === "subject" && row.subject_id != null)
        .map((row) => ({
          subjectId: row.subject_id,
          name: row.subject_name,
          icon: getSubjectIcon(row.subject_name),
          ...summarize(row),
        }));
      const topicWise = graded
        .filter((row) => row.level === "topic" && row.topic_id != null)
        .slice(0, 20)
        .map((row) => ({
          topicId: row.topic_id,
          topicName: row.topic_name,
          subjectName: row.subject_name,
          ...summarize(row),
        }));
      const difficultyBreakdown = {};
      for (const row of graded) {
        if (
          row.level !== "difficulty" ||
          !["easy", "medium", "hard"].includes(row.difficulty)
        )
          continue;
        const stats = summarize(row);
        difficultyBreakdown[row.difficulty] = stats.attempted;
        difficultyBreakdown[`${row.difficulty}Acc`] = stats.accuracy;
      }

      const recentTests = [];
      results.forEach((result, index) => {
        // Aggregate totals handling both camelCase and snake_case properties
        const c =
          Number(
            result.correct ?? result.correctAnswers ?? result.correct_answers,
          ) || 0;
        const w =
          Number(result.wrong ?? result.wrongAnswers ?? result.wrong_answers) ||
          0;
        const s =
          Number(
            result.unattempted ?? result.skipped ?? result.skipped_questions,
          ) || 0;
        const q =
          Number(result.totalQuestions ?? result.total_questions) || c + w + s;
        const sc = parseFloat(result.score) || 0;
        const t =
          Number(result.time_spent ?? result.timeSpent ?? result.timeTaken) ||
          0;

        totalQuestions += q;
        totalCorrect += c;
        totalWrong += w;
        totalSkipped += s;
        totalScore += sc;
        totalTimeSpent += t;

        // Recent tests (last 10)
        if (index < 10) {
          recentTests.push({
            id: getPublicResponseId(
              dbHelpers,
              "attempts",
              result,
              result._id || result.id,
            ),
            title:
              result.testTitle ||
              result.test_title ||
              result.title ||
              `Test ${index + 1}`,
            score: Math.round(sc),
            accuracy:
              result.accuracy !== null && result.accuracy !== undefined
                ? Math.round(Number(result.accuracy))
                : c + w > 0
                  ? Math.round((c / (c + w)) * 100)
                  : 0,
            date:
              result.submittedAt ||
              result.submitted_at ||
              result.createdAt ||
              result.created_at,
          });
        }
      });

      // Calculate averages
      const avgAccuracy =
        totalCorrect + totalWrong > 0
          ? Math.round((totalCorrect / (totalCorrect + totalWrong)) * 100)
          : results.some((r) => Number(r.accuracy) > 0)
            ? Math.round(
                results.reduce((acc, r) => acc + (Number(r.accuracy) || 0), 0) /
                  results.length,
              )
            : 0;
      const avgScore =
        totalTests > 0 ? parseFloat((totalScore / totalTests).toFixed(1)) : 0;

      // Determine strong and weak subjects
      const sortedSubjects = [...subjectWise].sort(
        (a, b) => b.accuracy - a.accuracy,
      );
      const strongSubjects = sortedSubjects
        .filter((s) => s.attempted > 0 && s.accuracy >= 60)
        .map((s) => s.name);
      const weakSubjects = sortedSubjects
        .filter((s) => s.attempted > 0 && s.accuracy < 60)
        .map((s) => s.name);

      const rank =
        totalTests > 0
          ? await analyticsService.calculateUserRank(req.user.id, avgScore)
          : 0;
      const streak = await analyticsService.getStudyStreak(req.user.id);

      const analytics = {
        ...(includeDaily
          ? { dailyActivity: buildDailyAttemptActivity(userAttempts) }
          : {}),
        totalTests,
        totalQuestions,
        totalHours: Math.round(totalTimeSpent / 3600), // Convert seconds to hours
        correct: totalCorrect,
        wrong: totalWrong,
        skipped: totalSkipped,
        avgAccuracy,
        avgScore,
        rank: rank > 0 ? rank : null,
        percentile: null,
        timePerQuestion:
          totalQuestions > 0
            ? Math.round(totalTimeSpent / totalQuestions)
            : null,
        streak: streak.currentStreak,
        bestStreak: streak.bestStreak,
        strongSubjects,
        weakSubjects,
        recentTests,
        subjectWise,
        topicWise,
        difficultyBreakdown: Object.keys(difficultyBreakdown).length
          ? difficultyBreakdown
          : null,
        weakTopics: topicWise
          .filter((t) => t.accuracy != null && t.accuracy < 50)
          .slice(0, 5)
          .map((t) => t.topicName),
        strongTopics: topicWise
          .filter((t) => t.accuracy >= 70)
          .slice(0, 5)
          .map((t) => t.topicName),
      };

      res.json({
        success: true,
        data: analytics,
      });
    } catch (error) {
      logger.error("Analytics error:", error);
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/users/attempts/incomplete
// @desc    Get user's in-progress / paused (resumable) test attempts
// @access  Private
router.get(
  "/attempts/incomplete",
  protect,
  responseCache("user-incomplete-attempts", 30, {
    userScoped: true,
    excludePaths: [],
  }),
  async (req, res) => {
    try {
      const userId = Number(req.user.id);

      // Resume cards require only identity, status, and progress. Never fetch
      // completed question results or explanations for this lightweight list.
      const userAttempts = await dbHelpers.find(
        "attempts",
        { userId },
        null,
        null,
        [
          "id",
          "public_id",
          "public_id_uuid",
          "test_id",
          "series_id",
          "status",
          "is_completed",
          "answers",
          "last_activity_at",
          "updated_at",
          "created_at",
          "remaining_time_seconds",
          "total_time_spent",
          "total_questions",
          "test_title",
        ],
      );

      // Set of test IDs that the user has already completed
      const completedTestIds = new Set(
        userAttempts
          .filter((a) => {
            const st = String(a.status || "").toUpperCase();
            return st === "COMPLETED" || a.isCompleted || a.is_completed;
          })
          .flatMap((a) =>
            recordIdentifierValues(a, [
              "testId",
              "test_id",
              "testPublicId",
              "test_public_id",
              "testUuid",
              "test_uuid",
              "testSlug",
              "test_slug",
            ]),
          ),
      );

      const incompleteAttempts = userAttempts.filter((a) => {
        const status = String(a.status || "").toUpperCase();
        const isPausedOrInProgress =
          status === "IN_PROGRESS" || status === "PAUSED";
        if (!isPausedOrInProgress) return false;

        const testId = String(a.testId || a.test_id);
        let answersArr = [];
        if (Array.isArray(a.answers)) {
          answersArr = a.answers;
        } else if (typeof a.answers === "string" && a.answers.trim()) {
          try {
            const parsed = JSON.parse(a.answers);
            answersArr = Array.isArray(parsed) ? parsed : [];
          } catch {
            answersArr = [];
          }
        }

        // If the test has already been completed and this incomplete attempt has 0 answers, ignore it
        if (
          completedTestIds.has(testId) &&
          (!answersArr || answersArr.length === 0)
        ) {
          return false;
        }
        return true;
      });

      if (incompleteAttempts.length === 0) {
        return res.json({ success: true, data: [] });
      }

      // Most recently active first
      incompleteAttempts.sort(
        (a, b) =>
          new Date(b.lastActivityAt || b.updatedAt || b.createdAt || 0) -
          new Date(a.lastActivityAt || a.updatedAt || a.createdAt || 0),
      );

      const testIds = [
        ...new Set(
          incompleteAttempts.map((a) => a.testId || a.test_id).filter(Boolean),
        ),
      ];
      const seriesIds = [
        ...new Set(
          incompleteAttempts
            .map((a) => a.seriesId || a.series_id)
            .filter(Boolean),
        ),
      ];

      const [tests, series] = await Promise.all([
        testIds.length > 0
          ? dbHelpers.find("tests", { id: { $in: testIds } })
          : Promise.resolve([]),
        seriesIds.length > 0
          ? dbHelpers.find("testSeries", { id: { $in: seriesIds } })
          : Promise.resolve([]),
      ]);

      const testMap = {};
      tests.forEach((test) =>
        addLookupAliases(testMap, test, [
          "_id",
          "id",
          "publicId",
          "public_id",
          "publicIdUuid",
          "public_id_uuid",
          "uuid",
          "slug",
        ]),
      );

      const seriesMap = {};
      series.forEach((entry) =>
        addLookupAliases(seriesMap, entry, [
          "_id",
          "id",
          "publicId",
          "public_id",
          "publicIdUuid",
          "public_id_uuid",
          "uuid",
          "slug",
        ]),
      );

      // Some test rows don't carry total_questions (legacy imports) — derive the
      // count from active questions so the resume card shows "0/100 Qs Answered"
      // instead of "0/0". dbHelpers rows are camelCased, so `total_questions`
      // must be read as `totalQuestions`.
      const missingCountTestIds = tests
        .filter(
          (t) =>
            !Number(t.totalQuestions || t.total_questions || 0) &&
            Number(t.id || t._id),
        )
        .map((t) => Number(t.id || t._id));

      const questionCountMap = {};
      if (missingCountTestIds.length > 0) {
        try {
          const { rows: countRows } = await dbHelpers.pool.query(
            `SELECT test_id, COUNT(*)::int AS question_count
           FROM questions
           WHERE test_id = ANY($1::int[]) AND is_active = true
           GROUP BY test_id`,
            [missingCountTestIds],
          );
          countRows.forEach((r) => {
            questionCountMap[Number(r.test_id)] = Number(r.question_count);
          });
        } catch (countErr) {
          logger.warn(
            "[incomplete-attempts] Failed to count test questions:",
            countErr.message,
          );
        }
      }

      const formatted = incompleteAttempts.map((attempt) => {
        const test =
          findLookupRecord(
            testMap,
            recordIdentifierValues(attempt, [
              "testId",
              "test_id",
              "testPublicId",
              "test_public_id",
              "testUuid",
              "test_uuid",
              "testSlug",
              "test_slug",
            ]),
          ) || {};
        const resolvedSeriesId =
          attempt.seriesId ||
          attempt.series_id ||
          attempt.seriesPublicId ||
          attempt.series_public_id ||
          test.seriesId ||
          test.series_id;
        const testSeries =
          findLookupRecord(
            seriesMap,
            recordIdentifierValues(test, ["seriesId", "series_id"]).concat(
              recordIdentifierValues(attempt, [
                "seriesId",
                "series_id",
                "seriesPublicId",
                "series_public_id",
                "seriesSlug",
                "series_slug",
              ]),
            ),
          ) || {};

        const totalDuration = test.duration
          ? test.duration * 60
          : attempt.remainingTimeSeconds || 0;
        const timeSpent = attempt.totalTimeSpent || 0;
        const progressPct =
          totalDuration > 0
            ? Math.min(100, Math.round((timeSpent / totalDuration) * 100))
            : 0;

        // answers can be an array, a JSON string, or a JSONB object keyed by
        // question id — normalize before counting.
        let answersArr = [];
        if (Array.isArray(attempt.answers)) {
          answersArr = attempt.answers;
        } else if (
          typeof attempt.answers === "string" &&
          attempt.answers.trim()
        ) {
          try {
            const parsed = JSON.parse(attempt.answers);
            if (Array.isArray(parsed)) answersArr = parsed;
            else if (parsed && typeof parsed === "object")
              answersArr = Object.values(parsed);
          } catch {
            answersArr = [];
          }
        } else if (attempt.answers && typeof attempt.answers === "object") {
          answersArr = Object.values(attempt.answers);
        }

        // Count entries with an actual selection; fall back to raw length for
        // legacy entries that don't carry a selection field.
        const withSelection = answersArr.filter((a) => {
          const sel = a?.selectedOption ?? a?.selected_option;
          return sel !== null && sel !== undefined && sel !== -1 && sel !== "";
        }).length;
        const answeredCount =
          withSelection > 0 ? withSelection : answersArr.length;

        const resolvedTotalQuestions =
          Number(
            attempt.totalQuestions ||
              test.totalQuestions ||
              test.total_questions ||
              0,
          ) ||
          questionCountMap[Number(test.id || test._id)] ||
          0;

        return {
          attemptId: getPublicResponseId(
            dbHelpers,
            "attempts",
            attempt,
            attempt._id || attempt.id,
          ),
          testId: getPublicResponseId(
            dbHelpers,
            "tests",
            test,
            attempt.testId || attempt.test_id || test.id || test._id,
          ),
          testSlug: test.slug || attempt.testSlug || attempt.test_slug || null,
          seriesId: getPublicResponseId(
            dbHelpers,
            "testSeries",
            testSeries,
            resolvedSeriesId,
          ),
          seriesSlug:
            testSeries.slug ||
            attempt.seriesSlug ||
            attempt.series_slug ||
            null,
          title: attempt.testTitle || test.title || "Unknown Test",
          seriesTitle: testSeries.title || "Unknown Series",
          status: attempt.status,
          totalQuestions: resolvedTotalQuestions,
          answeredQuestions: answeredCount,
          timeSpentSeconds: timeSpent,
          remainingTimeSeconds: attempt.remainingTimeSeconds || 0,
          totalDurationSeconds: totalDuration,
          progressPct,
          lastQuestionIndex: attempt.lastQuestionIndex || 0,
        };
      });

      res.json({ success: true, data: formatted });
    } catch (error) {
      logger.error("Get incomplete attempts error:", error);
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

// @route   GET /api/users/attempts
// @desc    Get user's test attempts (completed only)
// @access  Private
router.get("/attempts", protect, async (req, res) => {
  // This bounded private query is a mutable ordered history. Do not allow
  // cached pages on another instance to hide newly committed attempts/quizzes.
  res.set("Cache-Control", "private, no-store");
  try {
    const rawLimit = parseInt(req.query.limit, 10);
    const rawPage = parseInt(req.query.page, 10);
    const limit = Math.min(
      100,
      Math.max(
        1,
        Number.isSafeInteger(rawLimit) && rawLimit !== 0 ? rawLimit : 50,
      ),
    );
    const page = Math.max(1, Number.isSafeInteger(rawPage) ? rawPage : 1);
    const offset = Math.min(Number.MAX_SAFE_INTEGER, (page - 1) * limit);
    const userId = Number(req.user.id);

    // Share one read-only transaction across the history query and its
    // test/series hydration lookups so Postgres only executes BEGIN /
    // set_config / COMMIT once instead of 5 separate 4-RTT cycles.
    const { rows, total, completedAttemptTotal, completedAttempts, quizzes, tests, series } =
      await dbHelpers.withTransaction(
        async (client) => {
          const { rows } = await client.query(
            `WITH history_keys AS MATERIALIZED (
                 SELECT id, 0 AS source, COALESCE(submitted_at, created_at, TIMESTAMP 'epoch') AS activity_at
                 FROM attempts
                 WHERE user_id = $1 AND is_active = true
                   AND NOT COALESCE(is_deleted, false)
                   AND (is_completed = true OR LOWER(COALESCE(status, '')) IN ('completed', 'submitted', 'finish', 'finished'))
                 UNION ALL
                 SELECT id, 1 AS source, COALESCE(created_at, TIMESTAMP 'epoch') AS activity_at
                 FROM quizzes WHERE created_by = $1 AND is_active = true
               ), page_keys AS (
                 SELECT id, source, activity_at FROM history_keys
                 ORDER BY activity_at DESC, source ASC, id ASC
                 LIMIT $2 OFFSET $3
               )
               SELECT k.source AS _source, k.id,
                 c.total AS _history_total, c.completed_attempt_total AS _completed_attempt_total,
                 a.public_id, a.public_id_uuid, a.user_id, a.test_id, a.series_id,
                 a.test_title, a.status, a.is_completed, a.score, a.total_marks,
                 a.correct, a.wrong, a.unattempted, a.accuracy, a.rank, a.time_spent,
                 a.total_time_spent, a.submitted_at, a.created_at, a.is_reattempt,
                 q.slug, q.title AS quiz_title, cardinality(q.question_ids) AS quiz_question_count,
                 q.created_at AS quiz_created_at
               FROM (SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE source = 0)::int AS completed_attempt_total FROM history_keys) c
               LEFT JOIN page_keys k ON true
               LEFT JOIN attempts a ON k.source = 0 AND a.id = k.id AND a.user_id = $1
               LEFT JOIN quizzes q ON k.source = 1 AND q.id = k.id AND q.created_by = $1
               ORDER BY k.activity_at DESC, k.source ASC, k.id ASC`,
            [userId, limit, offset],
          );
          const totalCount = Number(rows[0]?._history_total);
          if (!Number.isSafeInteger(totalCount) || totalCount < 0) {
            throw new Error("Attempt history unavailable");
          }
          const completedTotal = Number(rows[0]?._completed_attempt_total);
          if (!Number.isSafeInteger(completedTotal) || completedTotal < 0 || completedTotal > totalCount) {
            throw new Error("Completed attempt count unavailable");
          }
          const completed = rows
            .filter((row) => row._source === 0 && row.id != null)
            .map((row) => dbHelpers.toCamel(row));
          const quizRows = rows.filter(
            (row) => row._source === 1 && row.id != null,
          );

          // Collect ONLY the specific test and series IDs needed for completed attempts
          const rawTestIds = completed.flatMap((a) =>
            recordIdentifierValues(a, [
              "testId",
              "test_id",
              "testPublicId",
              "test_public_id",
              "testUuid",
              "test_uuid",
              "testSlug",
              "test_slug",
            ]),
          );
          const numTestIds = rawTestIds
            .filter((id) => typeof id === "number" || /^\d+$/.test(id))
            .map(Number);
          const strTestIds = rawTestIds.filter(
            (id) => typeof id === "string" && !/^\d+$/.test(id),
          );

          const TEST_LIGHT_COLS = [
            "id",
            "public_id",
            "public_id_uuid",
            "slug",
            "title",
            "series_id",
            "status",
            "is_active",
            "is_deleted",
            "_orphaned",
            "test_type",
            "sub_category",
            "test_category_id",
            "is_pyq",
            "total_marks",
            "is_live",
            "category",
            "tags",
            "type",
          ];
          const numTests = numTestIds.length
            ? await dbHelpers.find(
                "tests",
                { id: { $in: [...new Set(numTestIds)] }, includeInactive: true },
                null,
                null,
                TEST_LIGHT_COLS,
                client,
              )
            : [];
          const strTests = strTestIds.length
            ? await dbHelpers.find(
                "tests",
                {
                  public_id: { $in: [...new Set(strTestIds)] },
                  includeInactive: true,
                },
                null,
                null,
                TEST_LIGHT_COLS,
                client,
              )
            : [];
          const testRows = [...numTests, ...strTests];

          const rawSeriesIds = [
            ...completed.flatMap((a) =>
              recordIdentifierValues(a, [
                "seriesId",
                "series_id",
                "seriesPublicId",
                "series_public_id",
                "seriesSlug",
                "series_slug",
              ]),
            ),
            ...testRows.flatMap((t) =>
              recordIdentifierValues(t, ["seriesId", "series_id"]),
            ),
          ];
          const numSeriesIds = rawSeriesIds
            .filter((id) => typeof id === "number" || /^\d+$/.test(id))
            .map(Number);
          const strSeriesIds = rawSeriesIds.filter(
            (id) => typeof id === "string" && !/^\d+$/.test(id),
          );

          const SERIES_LIGHT_COLS = [
            "id",
            "public_id",
            "public_id_uuid",
            "slug",
            "title",
            "is_active",
            "is_deleted",
            "_orphaned",
          ];
          const numSeries = numSeriesIds.length
            ? await dbHelpers.find(
                "testSeries",
                {
                  id: { $in: [...new Set(numSeriesIds)] },
                  includeInactive: true,
                },
                null,
                null,
                SERIES_LIGHT_COLS,
                client,
              )
            : [];
          const strSeries = strSeriesIds.length
            ? await dbHelpers.find(
                "testSeries",
                {
                  public_id: { $in: [...new Set(strSeriesIds)] },
                  includeInactive: true,
                },
                null,
                null,
                SERIES_LIGHT_COLS,
                client,
              )
            : [];
          const seriesRows = [...numSeries, ...strSeries];

          return {
            rows,
            total: totalCount,
            completedAttemptTotal: completedTotal,
            completedAttempts: completed,
            quizzes: quizRows,
            tests: testRows,
            series: seriesRows,
          };
        },
        { lockTimeout: "none" },
      );

    const testMap = {};
    tests.forEach((test) =>
      addLookupAliases(testMap, test, [
        "_id",
        "id",
        "publicId",
        "public_id",
        "publicIdUuid",
        "public_id_uuid",
        "uuid",
        "slug",
      ]),
    );

    const seriesMap = {};
    series.forEach((entry) =>
      addLookupAliases(seriesMap, entry, [
        "_id",
        "id",
        "publicId",
        "public_id",
        "publicIdUuid",
        "public_id_uuid",
        "uuid",
        "slug",
      ]),
    );

    // Format attempts with test and series details
    const formattedAttempts = completedAttempts.map((attempt) => {
      const test =
        findLookupRecord(
          testMap,
          recordIdentifierValues(attempt, [
            "testId",
            "test_id",
            "testPublicId",
            "test_public_id",
            "testUuid",
            "test_uuid",
            "testSlug",
            "test_slug",
          ]),
        ) || {};

      const resolvedSeriesId =
        attempt.seriesId ||
        attempt.series_id ||
        attempt.seriesPublicId ||
        attempt.series_public_id ||
        test.seriesId ||
        test.series_id;
      const testSeries =
        findLookupRecord(
          seriesMap,
          recordIdentifierValues(test, ["seriesId", "series_id"]).concat(
            recordIdentifierValues(attempt, [
              "seriesId",
              "series_id",
              "seriesPublicId",
              "series_public_id",
              "seriesSlug",
              "series_slug",
            ]),
          ),
        ) || {};

      const catalogKind = classifyCatalogTest(test);
      const catalogParentId = test.seriesId ?? test.series_id;
      const catalogParent = catalogParentId != null
        ? findLookupRecord(seriesMap, [String(catalogParentId)])
        : null;
      const catalogProgressEligible = Boolean(
        (test.id || test._id) &&
        (test.isActive === true || test.is_active === true) && isPublicSeries(test) &&
        (test.status == null || ["published", "active"].includes(String(test.status).trim().toLowerCase())) &&
        !["live", "quiz"].includes(catalogKind) &&
        (catalogParentId == null ||
          (catalogParent && (catalogParent.isActive === true || catalogParent.is_active === true) && isPublicSeries(catalogParent))),
      );

      const formatted = {
        id: getPublicResponseId(
          dbHelpers,
          "attempts",
          attempt,
          attempt._id || attempt.id,
        ),
        testId: getPublicResponseId(
          dbHelpers,
          "tests",
          test,
          attempt.testId || attempt.test_id || test.id || test._id,
        ),
        testSlug: test.slug || attempt.testSlug || attempt.test_slug || null,
        seriesId: getPublicResponseId(
          dbHelpers,
          "testSeries",
          testSeries,
          resolvedSeriesId,
        ),
        seriesSlug:
          testSeries.slug || attempt.seriesSlug || attempt.series_slug || null,
        title: attempt.testTitle || test.title || "Unknown Test",
        seriesTitle: testSeries.title || "Unknown Series",
        score: attempt.score || 0,
        totalMarks: attempt.totalMarks || test.totalMarks || 200,
        correct: attempt.correct || attempt.correctAnswers || 0,
        wrong: attempt.wrong || attempt.wrongAnswers || 0,
        skipped: attempt.unattempted || attempt.skippedQuestions || 0,
        accuracy: attempt.accuracy || 0,
        rank: attempt.rank || null,
        totalParticipants: attempt.totalParticipants || 0,
        timeSpent: attempt.timeSpent || attempt.timeTaken || 0,
        date: attempt.submittedAt || attempt.createdAt,
        submittedAt: attempt.submittedAt || attempt.createdAt,
        catalogKind,
        catalogProgressEligible,
        isReattempt: !!(attempt.isReattempt || attempt.is_reattempt),
        is_reattempt: !!(attempt.isReattempt || attempt.is_reattempt),
        isLive: Boolean(
          test.isLive ||
          test.is_live ||
          attempt.isLive ||
          attempt.is_live ||
          attempt.source === "live-tests" ||
          test.source === "live-tests" ||
          (Array.isArray(test.tags) &&
            (test.tags.includes("live-tests") ||
              test.tags.includes("live") ||
              test.tags.includes("live-quizzes"))) ||
          test.category === "live-tests" ||
          String(test.title || attempt.testTitle || "")
            .toLowerCase()
            .includes("live test") ||
          String(test.title || attempt.testTitle || "")
            .toLowerCase()
            .includes("live quiz"),
        ),
        is_live: Boolean(
          test.isLive ||
          test.is_live ||
          attempt.isLive ||
          attempt.is_live ||
          attempt.source === "live-tests" ||
          test.source === "live-tests" ||
          (Array.isArray(test.tags) &&
            (test.tags.includes("live-tests") ||
              test.tags.includes("live") ||
              test.tags.includes("live-quizzes"))) ||
          test.category === "live-tests" ||
          String(test.title || attempt.testTitle || "")
            .toLowerCase()
            .includes("live test") ||
          String(test.title || attempt.testTitle || "")
            .toLowerCase()
            .includes("live quiz"),
        ),
        type:
          attempt.type ||
          test.type ||
          (test.category === "quiz" ||
          String(test.title || "")
            .toLowerCase()
            .includes("quiz")
            ? "quiz"
            : test.is_live || test.isLive
              ? "live"
              : "mock"),
      };
      return formatted;
    });

    // Created quizzes remain in history. The former camel/snake mismatch
    // lost their created date and count; use the selected raw SQL values.
    const formattedQuizzes = quizzes.map((q) => ({
      id: q.id,
      type: "quiz",
      catalogKind: "quiz",
      catalogProgressEligible: false,
      testId: q.id,
      testSlug: q.slug,
      seriesId: null,
      seriesSlug: null,
      title: q.quiz_title || "Quiz",
      seriesTitle: "Practice Quiz",
      score: null,
      totalMarks: q.quiz_question_count || 0,
      correct: null,
      wrong: null,
      skipped: null,
      accuracy: null,
      rank: null,
      totalParticipants: null,
      timeSpent: null,
      date: q.quiz_created_at,
      submittedAt: q.quiz_created_at,
    }));

    // Preserve SQL ordering even when the page interleaves sources.
    const bySource = [formattedAttempts, formattedQuizzes];
    const positions = [0, 0];
    const paginatedAttempts = rows
      .filter(
        (row) => row.id != null && (row._source === 0 || row._source === 1),
      )
      .map((row) => bySource[row._source][positions[row._source]++]);

    res.json({
      success: true,
      data: paginatedAttempts,
      total,
      completedAttemptTotal,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (error) {
    logger.error("Get attempts error:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/users/sessions
// @desc    Get user's active sessions
// @access  Private
router.get("/sessions", protect, async (req, res) => {
  try {
    // Use raw SQL via getUserSessions — dbHelpers.find doesn't handle snake_case PG columns correctly
    const sessions = await getUserSessions(req.user.id);
    // Map to camelCase for frontend
    const formattedSessions = (sessions || []).map((s) => ({
      id: s.id,
      sessionId: s.session_id,
      device: s.device_type,
      ip: s.ip_address || "Unknown",
      location:
        s.city && s.country
          ? `${s.city}, ${s.country}`
          : s.country || s.city || "Unknown",
      lastActive: s.last_active,
      isCurrent: s.is_active,
      browser: s.browser || "Unknown",
      os: s.os || "Unknown",
      createdAt: s.created_at,
    }));

    // Sort by most recently active
    formattedSessions.sort(
      (a, b) => new Date(b.lastActive) - new Date(a.lastActive),
    );

    res.json({ success: true, data: formattedSessions });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   DELETE /api/users/sessions/:sessionId
// @desc    Revoke a specific session (soft delete)
// @access  Private
router.delete("/sessions/:sessionId", protect, async (req, res) => {
  try {
    const { sessionId } = req.params;

    // Validate ownership before revoking — search both id and session_id columns
    const { pool } =
      await import("../../infrastructure/database/postgres-helpers.js");
    const sessionResult = await pool.query(
      "SELECT user_id, session_id FROM user_sessions WHERE (session_id = $1 OR id::text = $1) AND is_active = true",
      [sessionId],
    );
    const session = sessionResult.rows[0];
    if (!session) {
      return res
        .status(404)
        .json({ success: false, message: "Session not found" });
    }

    if (String(session.user_id) !== String(req.user.id)) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    // Use service to invalidate (soft delete) and emit WebSocket event
    const revoked = await invalidateSession(
      session.session_id || session.id || sessionId,
      String(req.user.id),
      { expectedUserId: req.user.id },
    );
    if (!revoked)
      return res
        .status(404)
        .json({ success: false, message: "Active session not found" });

    res.json({ success: true, message: "Session revoked" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/users/change-email
// @desc    Request email change with verification
// @access  Private
router.post("/change-email", protect, async (req, res) => {
  try {
    const { newEmail } = req.body;
    if (!newEmail || !/^\S+@\S+\.\S+$/.test(newEmail)) {
      return res
        .status(400)
        .json({ success: false, message: "Valid email required" });
    }
    // In production, would send verification email
    const user = await dbHelpers.findById("users", req.user.id);
    if (user.email === newEmail) {
      return res
        .status(400)
        .json({ success: false, message: "New email must be different" });
    }
    res.json({
      success: true,
      message: "Verification email sent to new address",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/users/top-performers
// @desc    Get top performers leaderboard
// @access  Public
router.get("/top-performers", async (req, res) => {
  try {
    const { limit = 10 } = req.query;
    const parsedLimit = Math.min(Math.max(parseInt(limit) || 10, 1), 50);

    const topPerformers = await analyticsService.getTopPerformers(parsedLimit);

    res.json({ success: true, data: topPerformers });
  } catch (error) {
    logger.error("Top performers error:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
