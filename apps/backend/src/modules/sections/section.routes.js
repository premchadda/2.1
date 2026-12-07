import express from "express";
import { normalizeStandaloneSection } from "./section.validation.js";
import { sectionService } from "./section.service.js";
import {
  restrictAdminOrigin,
  validateAdminApiKey,
} from "../../middleware/origin.middleware.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { validateCsrfToken } from "../../middleware/csrf.middleware.js";
import {
  loadAdminPermissions,
  requireAdminPermission,
} from "../../middleware/admin-permission.middleware.js";
import { auditMiddleware } from "../../middleware/audit.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const router = express.Router();
// Standalone mount (app-port5001.js: /api/sections, outside the canonical
// /api/admin chain which already applies CSRF + permissions). Mirror the
// canonical order: origin -> apiKey -> protect -> admin -> CSRF ->
// permissions -> audit. Do NOT change protect()/admin() signatures.
const adminAuth = [
  restrictAdminOrigin,
  validateAdminApiKey,
  protect,
  admin,
  validateCsrfToken,
  loadAdminPermissions,
  requireAdminPermission,
  auditMiddleware,
];

router.get("/", ...adminAuth, async (req, res) => {
  try {
    const sections = await sectionService.list(req.query.testId);
    res.json({ success: true, data: sections });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:id", ...adminAuth, async (req, res) => {
  try {
    const section = await sectionService.getById(req.params.id);
    if (!section)
      return res
        .status(404)
        .json({ success: false, message: "Section not found" });
    res.json({ success: true, data: section });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/", ...adminAuth, async (req, res) => {
  try {
    const { data, errors } = normalizeStandaloneSection(req.body, false);
    if (errors.length)
      return res
        .status(400)
        .json({ success: false, message: errors.join("; ") });
    const section = await sectionService.create(data);
    res.status(201).json({ success: true, data: section });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.put("/:id", ...adminAuth, async (req, res) => {
  try {
    const { data, errors } = normalizeStandaloneSection(req.body, true);
    if (errors.length || !Object.keys(data).length) {
      return res
        .status(400)
        .json({
          success: false,
          message: errors.join("; ") || "No writable fields",
        });
    }
    const updated = await sectionService.update(req.params.id, data);
    if (!updated)
      return res
        .status(404)
        .json({ success: false, message: "Section not found" });
    res.json({ success: true, data: updated });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.delete("/:id", ...adminAuth, async (req, res) => {
  try {
    const result = await sectionService.remove(req.params.id, req.user.id);
    if (!result)
      return res
        .status(404)
        .json({ success: false, message: "Section not found" });
    res.json({ success: true, message: "Section moved to trash" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.put("/:id/restore", ...adminAuth, async (req, res) => {
  try {
    const restored = await sectionService.restore(req.params.id);
    if (!restored)
      return res
        .status(404)
        .json({ success: false, message: "Section not found in trash" });
    res.json({
      success: true,
      message: "Section restored successfully",
      data: restored,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
