import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { findEntityByIdentifier } from "../../shared/utils/identifier-utils.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimiterFactory.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

const formatImportantDatesForClient = (val) => {
  if (val === null || val === undefined) return "";
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          if (typeof parsed.text === "string") return parsed.text;
          if (Object.keys(parsed).length === 0) return "";
        }
      } catch {
        /* plain string */
      }
    }
    return val;
  }
  if (typeof val === "object") {
    if (typeof val.text === "string") return val.text;
    if (Object.keys(val).length === 0) return "";
    return JSON.stringify(val);
  }
  return String(val);
};

const normalizeExamInfoResponse = (e) => {
  const importantDates = formatImportantDatesForClient(
    e.important_dates ??
      e.importantDates ??
      e.metadata?.importantDates ??
      e.metadata?.important_dates,
  );
  return {
    ...e,
    categoryId: e.categoryId ?? e.category_id,
    examId: e.examId ?? e.exam_id,
    fullName: e.fullName ?? e.full_name,
    isActive: e.isActive ?? e.is_active,
    displayOrder: e.displayOrder ?? e.display_order,
    importantDates,
    important_dates: importantDates,
  };
};

// @route   GET /api/exam-info
// @desc    Get all exam information
// @access  Public
router.get("/", responseCache("exam-info", 120), async (req, res) => {
  try {
    // Query the exams table directly with snake_case columns via raw query
    // to avoid toCamel transformation that loses snake_case fields
    const result = await pool.query(
      // Intentional SELECT * — the response spreads all exam columns (...e)
      // and adds camelCase aliases for frontend compatibility. Listing columns
      // here would silently drop fields the frontend depends on if the schema
      // gains columns in a later migration.
      "SELECT * FROM exams WHERE (is_active = true OR is_active IS NULL) AND NOT COALESCE(is_deleted, false) ORDER BY display_order ASC, id ASC",
    );
    const exams = result.rows;
    // Add camelCase aliases for frontend compatibility and unwrap important_dates
    const examsWithAliases = exams.map(normalizeExamInfoResponse);
    res.json({
      success: true,
      count: examsWithAliases.length,
      data: examsWithAliases,
    });
  } catch (error) {
    logger.error("Error fetching exam info:", error);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/exam-info/report-error
// @desc    Submit a content-error report from the public exam page
// @access  Public
// NOTE: this is a public, unauthenticated INSERT. It is rate-limited with the
// strict tier (5/min/IP) so it cannot be used as a storage-growth DoS vector.
router.post("/report-error", createRateLimiter("strict"), async (req, res) => {
  const { examId, examTitle, year, category, details } = req.body || {};
  const reason = String(category || "").slice(0, 100);
  if (!reason) {
    return res
      .status(400)
      .json({ success: false, message: "Report category is required" });
  }
  try {
    const parsedExamId =
      Number.isInteger(Number(examId)) && Number(examId) > 0
        ? Number(examId)
        : null;

    const reportPayload = [
      reason,
      JSON.stringify({
        examId: examId ?? null,
        examTitle: examTitle ?? "",
        year: year ?? null,
        details: String(details || "").slice(0, 2000),
      }),
      "open",
    ];

    try {
      await pool.query(
        "INSERT INTO question_reports (question_id, exam_id, reason, notes, status) VALUES (NULL, $1, $2, $3, $4)",
        [parsedExamId, ...reportPayload],
      );
    } catch (colErr) {
      if (colErr.code === "42703") {
        // Fallback if exam_id column is not yet present
        await pool.query(
          "INSERT INTO question_reports (question_id, reason, notes, status) VALUES (NULL, $1, $2, $3)",
          reportPayload,
        );
      } else {
        throw colErr;
      }
    }
    res.status(201).json({ success: true, message: "Report submitted" });
  } catch (error) {
    logger.error("POST /report-error error:", error.message);
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/exam-info/:id
// @desc    Get exam information by ID
// @access  Public
router.get("/:id", async (req, res) => {
  try {
    const exam = await findEntityByIdentifier(
      dbHelpers,
      "exams",
      req.params.id,
      {
        slugFields: ["slug", "exam_id"],
      },
    );
    if (
      !exam ||
      exam.isActive === false ||
      exam.is_active === false ||
      exam.isDeleted ||
      exam.is_deleted
    ) {
      return res
        .status(404)
        .json({ success: false, message: "Exam information not found" });
    }
    res.json({ success: true, data: normalizeExamInfoResponse(exam) });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/exam-info/category/:categoryId
// @desc    Get exam information by category
// @access  Public
router.get("/category/:categoryId", async (req, res) => {
  try {
    const exams = await dbHelpers.find("exams", {
      categoryId: req.params.categoryId,
      isActive: true,
    });
    const activeExams = exams
      .filter((e) => !e.isDeleted && !e.is_deleted)
      .sort(
        (a, b) =>
          (a.display_order ?? a.displayOrder ?? 0) -
          (b.display_order ?? b.displayOrder ?? 0),
      )
      .map(normalizeExamInfoResponse);
    res.json({ success: true, count: activeExams.length, data: activeExams });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// Helper to resolve numeric exam_id from integer, slug, or public_id
async function resolveExamId(identifier) {
  if (!identifier) return null;
  const numId = parseInt(identifier, 10);
  if (!isNaN(numId) && String(numId) === String(identifier).trim()) {
    return numId;
  }
  const exam = await findEntityByIdentifier(dbHelpers, "exams", identifier, {
    slugFields: ["slug", "exam_id"],
  });
  return exam ? (exam.id ?? exam._id ?? null) : null;
}

// @route   GET /api/exam-info/:examId/updates
// @desc    Get latest updates for a specific exam
// @access  Public
router.get("/:examId/updates", async (req, res) => {
  try {
    const examId = await resolveExamId(req.params.examId);
    if (!examId) {
      return res.json({ success: true, count: 0, data: [] });
    }
    const updates = await dbHelpers.find(
      "exam_updates",
      {
        exam_id: examId,
        is_active: true,
      },
      { order: "update_date DESC" },
    );
    res.json({
      success: true,
      count: updates.length,
      data: updates.map((u) => ({
        id: u.id,
        type: u.type,
        title: u.title,
        description: u.description,
        priority: u.priority,
        date: u.update_date,
      })),
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/exam-info/:examId/yearly-data
// @desc    Get yearly data (vacancy, cutoff, dates) for a specific exam
// @access  Public
router.get("/:examId/yearly-data", async (req, res) => {
  try {
    const examId = await resolveExamId(req.params.examId);
    if (!examId) {
      return res.json({ success: true, data: {}, list: [] });
    }
    const yearlyData = await dbHelpers.find(
      "exam_yearly_data",
      {
        exam_id: examId,
        is_active: true,
      },
      { order: "year DESC" },
    );
    const dataByYear = {};
    yearlyData.forEach((item) => {
      dataByYear[item.year] = {
        notification: item.notification,
        notificationDate: item.notification_date,
        applicationStart: item.application_start,
        applicationEnd: item.application_end,
        tier1ExamDate: item.tier1_exam_date,
        tier2ExamDate: item.tier2_exam_date,
        vacancy: item.vacancy_total,
        vacancyBreakup: item.vacancy_breakup,
        cutoff: item.cutoff,
        syllabusChanges: item.syllabus_changes,
        patternChanges: item.pattern_changes,
        importantDates: item.important_dates,
        result: item.result_status,
      };
    });
    res.json({ success: true, data: dataByYear, list: yearlyData });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
