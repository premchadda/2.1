import express from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { findEntityByIdentifier } from "../../shared/utils/identifier-utils.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import { responseCache } from "../../middleware/responseCache.middleware.js";

const router = express.Router();

const isExamYear = (value) => /^[1-9][0-9]{3}$/.test(String(value));

async function findPublicExam(slug) {
  const [exam] = await dbHelpers.find("exams", { slug, isActive: true });
  if (exam || !/^\d+$/.test(slug)) return exam;
  const legacyExam = await dbHelpers.findById("exams", slug);
  return legacyExam?.isActive === false ? null : legacyExam;
}

async function loadExamYears(exam) {
  const scope = { examId: exam.id ?? exam._id, isActive: true };
  const [seasonRows, infoRows] = await Promise.all([
    dbHelpers.find("examSeasons", scope),
    dbHelpers.find("examInfo", scope),
  ]);
  const years = new Map();
  for (const info of infoRows) {
    if (!isExamYear(info.year)) continue;
    years.set(String(info.year), info);
  }
  for (const season of seasonRows) {
    if (!isExamYear(season.year)) continue;
    const year = String(season.year);
    // Keep each season row intact when an exam has more than one row in a year.
    if (years.get(year)?.season) continue;
    years.set(year, { ...years.get(year), season });
  }
  return years;
}

function publicYearFacts(info = {}) {
  const { season = {}, importantDates = {} } = info;
  return {
    notification: season.notificationDate ?? info.notification ?? null,
    applicationStart:
      season.applicationStartDate ??
      info.applicationStart ??
      importantDates?.applicationStart ??
      null,
    applicationEnd:
      season.applicationEndDate ??
      info.applicationEnd ??
      importantDates?.applicationEnd ??
      null,
    examDate:
      season.examDate ?? info.examDate ?? importantDates?.examDate ?? null,
    resultDate: season.resultDate ?? null,
    vacancy: season.vacancyTotal ?? info.vacancy ?? null,
    eligibility: info.eligibility ?? null,
    ageLimit: info.ageLimit ?? null,
  };
}

// @route   GET /api/exams
// @desc    Get all exams
// @access  Public
router.get("/", responseCache("exams-list", 120), async (req, res) => {
  try {
    const exams = await dbHelpers.find("exams", { isActive: true });

    // Manually sort by createdAt if needed, Postgres might default to insertion order but better to sort
    exams.sort(
      (a, b) =>
        (a.displayOrder ?? a.display_order ?? 0) -
        (b.displayOrder ?? b.display_order ?? 0),
    );

    res.json({
      success: true,
      count: exams.length,
      data: exams,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/exams/slug/:slug
// @desc    Get exam by slug
// @access  Public
router.get(
  "/slug/:slug",
  responseCache("exams-by-slug", 120),
  async (req, res) => {
    try {
      const { slug } = req.params;

      // Query by slug with WHERE clause instead of fetching all exams
      const exams = await dbHelpers.find("exams", { slug, isActive: true });
      const exam = exams[0];

      if (!exam) {
        return res.status(404).json({
          success: false,
          message: "Exam not found",
        });
      }

      res.json({
        success: true,
        data: exam,
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/exams/:slug
// @desc    Get exam by identifier (slug, public_id, or numeric ID)
// @access  Public
router.get("/:slug", async (req, res) => {
  try {
    const { slug } = req.params;

    // Use unified identifier resolver (supports slug, public_id, and numeric ID)
    const exam = await findEntityByIdentifier(dbHelpers, "exams", slug, {
      slugFields: ["slug"],
    });

    if (!exam || !exam.isActive) {
      return res.status(404).json({
        success: false,
        message: "Exam not found",
      });
    }

    res.json({
      success: true,
      data: exam,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/exams/category/:categoryId
// @desc    Get category with exams by category ID
// @access  Public
router.get("/category/:categoryId", async (req, res) => {
  try {
    const categoryId = req.params.categoryId;
    const categories = await dbHelpers.find("examCategories", {
      id: categoryId,
      isActive: true,
    });

    if (categories.length === 0) {
      return res
        .status(404)
        .json({ success: false, message: "Category not found" });
    }

    const category = categories[0];
    const exams = await dbHelpers.find("exams", {
      categoryId,
      isActive: true,
    });

    exams.sort(
      (a, b) =>
        (a.displayOrder ?? a.display_order ?? 0) -
        (b.displayOrder ?? b.display_order ?? 0),
    );

    res.json({
      success: true,
      data: {
        ...category,
        exams: exams.map((exam) => ({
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
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/exams/:slug/compare
// @desc    Get exam comparison data across multiple years
// @access  Public
router.get(
  "/:slug/compare",
  responseCache("exams-compare", 120),
  async (req, res) => {
    try {
      const { slug } = req.params;
      const requestedYears =
        typeof req.query.years === "string"
          ? [...new Set(req.query.years.split(",").map((year) => year.trim()))]
          : [];
      if (
        req.query.years !== undefined &&
        (!requestedYears.length || !requestedYears.every(isExamYear))
      ) {
        return res.status(400).json({
          success: false,
          message: "Expected a list of four-digit years",
        });
      }

      const exam = await findPublicExam(slug);
      if (!exam) {
        return res.status(404).json({
          success: false,
          message: "Exam not found",
        });
      }

      const examYears = await loadExamYears(exam);
      const years = requestedYears.length
        ? requestedYears
        : [...examYears.keys()]
            .sort((a, b) => Number(b) - Number(a))
            .slice(0, 3);
      const yearData = years
        .filter((year) => examYears.has(year))
        .map((year) => {
          const info = examYears.get(year);
          return {
            year,
            ...publicYearFacts(info),
            papers: info.papers ?? null,
            totalMarks: info.totalMarks ?? null,
          };
        });

      res.json({
        success: true,
        data: {
          examName: exam.title || exam.name,
          examId: exam.slug || exam.id || exam._id,
          years: yearData,
          comparisonFields: [
            { label: "Notification Date", key: "notification" },
            {
              label: "Application Start",
              key: "applicationStart",
              isDate: true,
            },
            { label: "Application End", key: "applicationEnd", isDate: true },
            { label: "Exam Date", key: "examDate", isDate: true },
            { label: "Total Vacancy", key: "vacancy", isNumber: true },
            { label: "Eligibility", key: "eligibility" },
            { label: "Age Limit", key: "ageLimit" },
            { label: "Number of Papers", key: "papers", isNumber: true },
            { label: "Total Marks", key: "totalMarks", isNumber: true },
          ],
        },
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

// @route   GET /api/exams/:slug/year
// @desc    Get exam details for a specific year
// @access  Public
router.get(
  "/:slug/year",
  responseCache("exams-year", 120),
  async (req, res) => {
    try {
      const { slug } = req.params;
      const { year } = req.query;

      if (typeof year !== "string" || !isExamYear(year)) {
        return res
          .status(400)
          .json({ success: false, message: "Expected a four-digit year" });
      }
      const exam = await findPublicExam(slug);
      if (!exam) {
        return res.status(404).json({
          success: false,
          message: "Exam not found",
        });
      }

      const yearInt = Number(year);
      const [years, tests] = await Promise.all([
        loadExamYears(exam),
        dbHelpers.find("tests", {
          examId: exam.id ?? exam._id,
          year: yearInt,
          isActive: true,
        }),
      ]);
      const info = years.get(year);
      const facts = publicYearFacts(info);
      const previousYearPapers = tests
        .filter(
          (test) =>
            test.status == null ||
            ["active", "published"].includes(test.status),
        )
        .slice(0, 5)
        .map((test) => ({
          id: test._id || test.id,
          title: test.title || `Test Paper`,
          date: test.date ?? null,
          questions: test.totalQuestions || test.total_questions || 0,
        }));

      res.json({
        success: true,
        data: {
          examId: exam.slug || exam.id || exam._id,
          examName: exam.title || exam.name,
          year: yearInt,
          ...facts,
          tier1ExamDate:
            info?.season?.examDate ?? info?.tier1ExamDate ?? facts.examDate,
          tier2ExamDate: info?.tier2ExamDate ?? null,
          description: info?.description ?? null,
          patternChanges: info?.patternChanges ?? null,
          syllabusChanges: info?.syllabusChanges ?? null,
          previousYearPapers,
          importantTopics: info?.importantTopics ?? [],
          preparationStrategy: info?.preparationStrategy ?? [],
        },
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: sanitizeErrorMessage(error),
      });
    }
  },
);

export default router;
