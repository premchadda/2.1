import express from "express";
import ExamCategory from "../../data/models/exam/ExamCategory.js";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { findEntityByIdentifier } from "../../shared/utils/identifier-utils.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logger from "../../infrastructure/logger/logger.js";

const router = express.Router();

// @route   GET /api/exam-categories
// @desc    Get all exam categories with associated exams
// @access  Public
router.get(
  "/",
  responseCache("exam-categories", 600, { userScoped: false }),
  async (req, res) => {
    try {
      // Fetch categories and exams concurrently
      let [categories, exams] = await Promise.all([
        ExamCategory.find({ isActive: true }),
        dbHelpers.find("exams", { isActive: true }),
      ]);

      if (!categories) categories = [];
      if (!exams) exams = [];

      // Sort by display_order field (column is display_order, not order)
      const sortedCategories = categories.sort(
        (a, b) =>
          (a.displayOrder ?? a.display_order ?? 0) -
          (b.displayOrder ?? b.display_order ?? 0),
      );

      const categoriesWithExams = sortedCategories.map((category) => {
        const candidateCatIds = new Set(
          [
            category.id,
            category.categoryId,
            category.category_id,
            category.slug,
          ]
            .filter((v) => v !== null && v !== undefined && v !== "")
            .map(String),
        );

        const matchedExams = exams
          .filter((exam) => {
            if (exam.isDeleted || exam.is_deleted) return false;
            const examCatId = exam.categoryId ?? exam.category_id;
            return examCatId != null && candidateCatIds.has(String(examCatId));
          })
          .sort(
            (a, b) =>
              (a.displayOrder ?? a.display_order ?? 0) -
              (b.displayOrder ?? b.display_order ?? 0),
          );

        return {
          ...category,
          exams: matchedExams.map((exam) => ({
            id: exam.examId,
            examId: exam.examId,
            title: exam.title,
            fullName: exam.fullName,
            description: exam.description,
            desc: exam.description,
            notification: exam.notification,
            eligibility: exam.eligibility,
            ageLimit: exam.ageLimit,
            syllabus: exam.syllabus,
            seriesId: exam.seriesId,
            isActive: exam.isActive,
          })),
        };
      });

      res.json({
        success: true,
        count: categoriesWithExams.length,
        data: categoriesWithExams,
      });
    } catch (error) {
      logger.error("Error fetching exam categories:", error);
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/exam-categories/exams
// @desc    Get all exams
// @access  Public
router.get("/exams/all", async (req, res) => {
  try {
    let exams = await dbHelpers.find("exams", { isActive: true });

    if (!exams) exams = [];

    const sortedExams = exams.sort(
      (a, b) =>
        (a.displayOrder ?? a.display_order ?? 0) -
        (b.displayOrder ?? b.display_order ?? 0),
    );

    res.json({
      success: true,
      count: sortedExams.length,
      data: sortedExams,
    });
  } catch (error) {
    logger.error("Error fetching exams:", error);
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/exam-categories/:id
// @desc    Get exam category by identifier (slug, public_id, or numeric ID)
// @access  Public
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    // Use unified identifier resolver (supports slug, public_id, and numeric ID)
    const category = await findEntityByIdentifier(
      dbHelpers,
      "examCategories",
      id,
      {
        slugFields: ["slug"],
      },
    );

    if (!category || !category.isActive) {
      return res.status(404).json({
        success: false,
        message: "Exam category not found",
      });
    }

    res.json({
      success: true,
      data: category,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/exam-categories/slug/:slug
// @desc    Get exam category by slug
// @access  Public
router.get("/slug/:slug", async (req, res) => {
  try {
    const { slug } = req.params;

    const categories = await ExamCategory.find({ isActive: true });
    const category = categories.find((c) => c.slug === slug);

    if (!category) {
      return res.status(404).json({
        success: false,
        message: "Exam category not found",
      });
    }

    res.json({
      success: true,
      data: category,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/exam-categories/:id/exams
// @desc    Get exams for a specific exam category
// @access  Public
router.get("/:id/exams", async (req, res) => {
  try {
    const category = await findEntityByIdentifier(
      dbHelpers,
      "examCategories",
      req.params.id,
      { slugFields: ["slug", "category_id"] },
    );

    if (
      !category ||
      !category.isActive ||
      category.isDeleted ||
      category.is_deleted
    ) {
      return res.status(404).json({
        success: false,
        message: "Exam category not found",
      });
    }

    const candidateIds = new Set(
      [
        req.params.id,
        category.id,
        category.categoryId,
        category.category_id,
        category.slug,
      ]
        .filter((v) => v !== null && v !== undefined && v !== "")
        .map(String),
    );

    const allExams = await dbHelpers.find("exams", { isActive: true });
    const exams = (allExams || []).filter((exam) => {
      if (exam.isDeleted || exam.is_deleted) return false;
      const examCat = exam.categoryId ?? exam.category_id;
      return examCat != null && candidateIds.has(String(examCat));
    });

    // Sort by display_order field
    const sortedExams = exams.sort(
      (a, b) =>
        (a.display_order ?? a.displayOrder ?? 0) -
        (b.display_order ?? b.displayOrder ?? 0),
    );

    res.json({
      success: true,
      data: sortedExams,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

export default router;
