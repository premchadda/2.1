import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { protect } from "../../middleware/auth.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimiterFactory.js";

import {
  findEntityByIdentifier,
  getInternalId,
} from "../../shared/utils/identifier-utils.js";
import {
  buildPublicIdLookup,
  mapLookupId,
} from "../../shared/utils/public-id-response.js";
import EnrollmentService from "../../services/EnrollmentService.js";
import { EntitlementService } from "../../services/EntitlementService.js";
import { redactStudyMaterialForUser } from "../../api/routes/study.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();
const enrollmentLimiter = createRateLimiter("moderate");

router.post(
  "/enroll-study-material/:materialId",
  protect,
  enrollmentLimiter,
  async (req, res) => {
    try {
      const { materialId } = req.params;
      // PII-safe: log materialId only, never userId.
      logger.debug({ materialId }, "[Enroll Study Material] Request received");

      const material = await findEntityByIdentifier(
        dbHelpers,
        "studyMaterials",
        materialId,
        {
          slugFields: ["slug"],
        },
      );

      if (!material) {
        logger.debug(
          { materialId },
          "[Enroll Study Material] Material not found",
        );
        return res.status(404).json({
          success: false,
          message: "Study material not found",
        });
      }
      logger.debug(
        { materialId, title: material.title },
        "[Enroll Study Material] Material found",
      );

      if (
        Boolean(material.isPro ?? material.is_pro) &&
        !EntitlementService.isPro(req.user)
      ) {
        return res.status(403).json({
          success: false,
          message: "Pro Pass is required to enroll in this study material",
          requiresPro: true,
        });
      }

      const canonicalMaterialId = getInternalId(material);

      const result = await EnrollmentService.enrollInStudyMaterial(
        dbHelpers,
        req.user.id,
        canonicalMaterialId,
      );

      if (result.alreadyEnrolled) {
        logger.debug(
          { materialId },
          "[Enroll Study Material] User already enrolled",
        );
        const enrolledMaterialIds =
          await EnrollmentService.getEnrolledStudyMaterialIds(
            dbHelpers,
            req.user.id,
          );
        const enrolledStudyMaterialsLookup = await buildPublicIdLookup(
          dbHelpers,
          "studyMaterials",
          enrolledMaterialIds,
        );
        return res.json({
          success: true,
          message: "Already enrolled in this study material",
          alreadyEnrolled: true,
          data: enrolledMaterialIds.map((value) =>
            mapLookupId(value, enrolledStudyMaterialsLookup, value),
          ),
        });
      }

      logger.debug(
        { materialId },
        "[Enroll Study Material] Created enrollment record",
      );

      // /me caches the enrolledStudyMaterials list — evict after enrollment.
      invalidateResponseCache("auth-me").catch(() => {});

      const enrolledMaterialIds =
        await EnrollmentService.getEnrolledStudyMaterialIds(
          dbHelpers,
          req.user.id,
        );
      const enrolledStudyMaterialsLookup = await buildPublicIdLookup(
        dbHelpers,
        "studyMaterials",
        enrolledMaterialIds,
      );

      res.json({
        success: true,
        message: "Successfully enrolled in study material",
        alreadyEnrolled: false,
        data: enrolledMaterialIds.map((value) =>
          mapLookupId(value, enrolledStudyMaterialsLookup, value),
        ),
      });
    } catch (error) {
      console.error("[Enroll Study Material] Error:", error);
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

router.delete(
  "/unenroll-study-material/:materialId",
  protect,
  async (req, res) => {
    try {
      const { materialId } = req.params;
      // PII-safe: log materialId only, never userId.
      logger.debug(
        { materialId },
        "[Unenroll Study Material] Request received",
      );

      const material = await findEntityByIdentifier(
        dbHelpers,
        "studyMaterials",
        materialId,
        {
          slugFields: ["slug"],
        },
      );

      if (!material) {
        logger.debug(
          { materialId },
          "[Unenroll Study Material] Material not found",
        );
        return res.status(404).json({
          success: false,
          message: "Study material not found",
        });
      }
      logger.debug(
        { materialId, title: material.title },
        "[Unenroll Study Material] Material found",
      );

      if (
        Boolean(material.isPro ?? material.is_pro) &&
        !EntitlementService.isPro(req.user)
      ) {
        return res.status(403).json({
          success: false,
          message: "Pro Pass is required to enroll in this study material",
          requiresPro: true,
        });
      }

      const canonicalMaterialId = getInternalId(material);

      // Archive study material reading history before unenrolling
      try {
        const studyHistory = await dbHelpers.find("studyProgress", {
          userId: req.user.id,
          materialId: canonicalMaterialId,
        });

        if (studyHistory.length > 0) {
          for (const history of studyHistory) {
            await dbHelpers.insertOne("user_history_archive", {
              userId: req.user.id,
              materialId: canonicalMaterialId,
              type: "study_material_progress",
              originalId: history._id || history.id,
              data: history,
              archivedAt: new Date().toISOString(),
            });
          }
          logger.debug(
            { count: studyHistory.length, materialId },
            "[Unenroll Study Material] Archived study progress records",
          );
        }
      } catch (archiveError) {
        console.error(
          "[Unenroll Study Material] Error archiving history:",
          archiveError,
        );
      }

      const unenrolled = await EnrollmentService.unenrollFromStudyMaterial(
        dbHelpers,
        req.user.id,
        canonicalMaterialId,
      );

      if (!unenrolled) {
        logger.debug(
          { materialId },
          "[Unenroll Study Material] User not enrolled in this material",
        );
        return res.status(400).json({
          success: false,
          message: "You are not enrolled in this study material",
        });
      }

      logger.debug(
        { materialId },
        "[Unenroll Study Material] Successfully unenrolled",
      );

      // /me caches the enrolledStudyMaterials list — evict after unenrollment.
      invalidateResponseCache("auth-me").catch(() => {});
      const enrolledMaterialIds =
        await EnrollmentService.getEnrolledStudyMaterialIds(
          dbHelpers,
          req.user.id,
        );
      const enrolledStudyMaterialsLookup = await buildPublicIdLookup(
        dbHelpers,
        "studyMaterials",
        enrolledMaterialIds,
      );

      res.json({
        success: true,
        message:
          "Successfully unenrolled from study material. Your history has been archived.",
        data: enrolledMaterialIds.map((value) =>
          mapLookupId(value, enrolledStudyMaterialsLookup, value),
        ),
      });
    } catch (error) {
      console.error("[Unenroll Study Material] Error:", error);
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

router.get("/enrolled-study-materials", protect, async (req, res) => {
  try {
    const enrolledMaterialIds =
      await EnrollmentService.getEnrolledStudyMaterialIds(
        dbHelpers,
        req.user.id,
      );

    const canAccessPro = EntitlementService.isPro(req.user);
    const populatedMaterials =
      enrolledMaterialIds.length > 0
        ? await dbHelpers.find("studyMaterials", {
            id: { $in: enrolledMaterialIds },
          })
        : [];

    res.json({
      success: true,
      data: populatedMaterials.map((item) =>
        redactStudyMaterialForUser(item, canAccessPro),
      ),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

export default router;
