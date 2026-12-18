import express from "express";
import rateLimit from "express-rate-limit";
import { normalizeFields } from "../../middleware/normalize-fields.js";
import {
  restrictAdminOrigin,
  validateAdminApiKey,
} from "../../middleware/origin.middleware.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { adminLimiter } from "../../middleware/rateLimiterFactory.js";
import { validateCsrfToken } from "../../middleware/csrf.middleware.js";
import {
  loadAdminPermissions,
  requireAdminPermission,
} from "../../middleware/admin-permission.middleware.js";
import { auditMiddleware } from "../../middleware/audit.middleware.js";
import testBuilderService from "./testBuilder.service.js";
import {
  AI_CONFIG,
  FALLBACK_CONFIG,
  callAIWithFallback,
} from "../ai/aiClient.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const router = express.Router();
const blueprintFormats = new Set([
  "full",
  "mini",
  "sectional",
  "module",
  "topic",
  "custom",
]);
const blueprintAdviceLimiter = rateLimit({
  windowMs: 60_000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `blueprint-admin-${req.user?.id}`,
  message: {
    success: false,
    message: "AI review is limited to five requests per minute.",
  },
});

// Enforce canonical admin security pipeline even when mounted standalone at /api/test-builder
router.use(normalizeFields({ methods: ["POST", "PUT", "PATCH"] }));
router.use(restrictAdminOrigin);
router.use(validateAdminApiKey);
router.use(protect);
router.use(admin);
router.use(adminLimiter);
router.use(validateCsrfToken);
router.use(loadAdminPermissions);
router.use(requireAdminPermission);
router.use(auditMiddleware({ includeBody: true }));

const getErrorStatus = (error, fallback = 400) => {
  if (error?.statusCode && Number.isInteger(error.statusCode)) {
    return error.statusCode;
  }
  if (/not found/i.test(error?.message || "")) return 404;
  if (/draft/i.test(error?.message || "")) return 409;
  return fallback;
};

router.get("/", async (req, res) => {
  try {
    const { status, difficulty, seriesId, limit = 50, offset = 0 } = req.query;
    const query = { limit, offset };
    if (status) query.status = status;
    if (difficulty) query.difficulty = difficulty;
    if (seriesId) query.seriesId = seriesId;

    const tests = await testBuilderService.list(query);
    res.json({ success: true, data: tests });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Advisory only: share counts and the format with the configured provider.
router.post("/blueprint-advice", blueprintAdviceLimiter, async (req, res) => {
  const { format, sections } = req.body || {};
  if (
    !blueprintFormats.has(format) ||
    !Array.isArray(sections) ||
    sections.length < 1 ||
    sections.length > 8 ||
    sections.some(
      (section) =>
        !section ||
        !Number.isInteger(section.requested) ||
        section.requested < 1 ||
        section.requested > 100 ||
        !Number.isInteger(section.selected) ||
        section.selected < 0 ||
        section.selected > section.requested,
    )
  ) {
    return res
      .status(400)
      .json({ success: false, message: "Invalid blueprint counts or format." });
  }
  if (!AI_CONFIG.apiKey && !FALLBACK_CONFIG.apiKey) {
    return res.status(503).json({
      success: false,
      message:
        "The AI provider is not configured. You can still review and save this draft.",
    });
  }
  try {
    const summary = sections.map(({ requested, selected }, index) => ({
      section: index + 1,
      requested,
      selected,
    }));
    const result = await callAIWithFallback(
      [
        {
          role: "system",
          content:
            "Review this exam-prep blueprint's counts only. In up to three short points, identify shortages or uneven section counts and suggest editorial checks. Do not claim alignment with an official exam or predict future questions. Do not suggest specific questions. Refer to sections by their number.",
        },
        {
          role: "user",
          content: JSON.stringify({ format, sections: summary }),
        },
      ],
      { maxTokens: 220, temperature: 0.2 },
    );
    return res.json({
      success: true,
      data: { advice: result.text.slice(0, 1800) },
    });
  } catch {
    return res.status(503).json({
      success: false,
      message:
        "AI review is temporarily unavailable. You can still review and save this draft.",
    });
  }
});

router.get("/:id", async (req, res) => {
  try {
    const test = await testBuilderService.getById(req.params.id);
    res.json({ success: true, data: test });
  } catch (error) {
    res
      .status(getErrorStatus(error, 500))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/", async (req, res) => {
  try {
    const validation = testBuilderService.validate(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        message: "Validation failed",
        errors: validation.errors,
      });
    }

    const test = await testBuilderService.create(req.body);
    res.status(201).json({ success: true, data: test });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/from-template/:templateId", async (req, res) => {
  try {
    const test = await testBuilderService.createFromTemplate(
      req.params.templateId,
      req.body,
    );
    res.status(201).json({ success: true, data: test });
  } catch (error) {
    res
      .status(getErrorStatus(error, 400))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.put("/:id", async (req, res) => {
  try {
    const test = await testBuilderService.update(req.params.id, req.body);
    res.json({ success: true, data: test });
  } catch (error) {
    res
      .status(getErrorStatus(error, 400))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/:id/clone", async (req, res) => {
  try {
    const test = await testBuilderService.clone(req.params.id, req.body);
    res.status(201).json({ success: true, data: test });
  } catch (error) {
    res
      .status(getErrorStatus(error, 400))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.get("/:id/questions", async (req, res) => {
  try {
    const questions = await testBuilderService.getQuestions(req.params.id);
    res.json({ success: true, data: questions });
  } catch (error) {
    res
      .status(getErrorStatus(error, 500))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/:id/questions", async (req, res) => {
  try {
    const { questionIds } = req.body;
    if (!questionIds || !Array.isArray(questionIds)) {
      return res.status(400).json({
        success: false,
        message: "questionIds array is required",
      });
    }

    await testBuilderService.linkQuestions(req.params.id, questionIds);
    res.json({ success: true, message: "Questions linked" });
  } catch (error) {
    res
      .status(getErrorStatus(error, 400))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.delete("/:id/questions", async (req, res) => {
  try {
    const { questionIds } = req.body;
    await testBuilderService.unlinkQuestions(req.params.id, questionIds);
    res.json({ success: true, message: "Questions unlinked" });
  } catch (error) {
    res
      .status(getErrorStatus(error, 400))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.post("/:id/sections", async (req, res) => {
  try {
    const section = await testBuilderService.createSection(
      req.params.id,
      req.body,
    );
    res.status(201).json({ success: true, data: section });
  } catch (error) {
    res
      .status(getErrorStatus(error, 400))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

router.put("/:id/sections", async (req, res) => {
  try {
    if (!Array.isArray(req.body?.sections)) {
      return res.status(400).json({
        success: false,
        message: "sections array is required",
      });
    }
    await testBuilderService.updateSections(req.params.id, req.body.sections);
    res.json({ success: true, message: "Sections updated" });
  } catch (error) {
    res
      .status(getErrorStatus(error, 400))
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
