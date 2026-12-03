import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";

const router = express.Router();

const invalidateExamCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("exam-info"),
    invalidateResponseCache("exam-categories"),
    invalidateResponseCache("admin-sections-batch"),
  ]);
};

const parseSeriesId = async (raw) => {
  if (raw === undefined) return { provided: false, value: undefined };
  if (raw === null || raw === "") return { provided: true, value: null };
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw > 0
      ? { provided: true, value: raw }
      : { provided: true, error: "seriesId must be a positive integer" };
  }
  const str = String(raw).trim();
  if (!str) return { provided: true, value: null };
  if (/^\d+$/.test(str)) {
    const parsed = parseInt(str, 10);
    return parsed > 0
      ? { provided: true, value: parsed }
      : { provided: true, error: "seriesId must be a positive integer" };
  }
  const { rows } = await pool.query(
    "SELECT id FROM test_series WHERE public_id = $1 OR slug = $1 LIMIT 1",
    [str],
  );
  if (rows[0]?.id) {
    return { provided: true, value: rows[0].id };
  }
  return {
    provided: true,
    error: "Invalid seriesId: must be a numeric ID or existing series slug",
  };
};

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

const applyImportantDatesToExamData = async (
  examData,
  rawVal,
  existingExam = null,
) => {
  if (rawVal === undefined) return;
  const normalizedStr =
    rawVal === null
      ? ""
      : typeof rawVal === "string"
        ? rawVal
        : JSON.stringify(rawVal);
  const trimmed = normalizedStr.trim();

  const hasImportantDatesCol =
    typeof dbHelpers?.columnExists === "function"
      ? await dbHelpers
          .columnExists("exams", "important_dates")
          .catch(() => false)
      : true;

  if (hasImportantDatesCol) {
    const colType =
      typeof dbHelpers?.getColumnDataType === "function"
        ? await dbHelpers
            .getColumnDataType("exams", "important_dates")
            .catch(() => null)
        : null;
    if (colType === "jsonb" || colType === "json") {
      if (!trimmed) {
        examData.important_dates = null;
      } else {
        let jsonPayload = { text: normalizedStr };
        if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
          try {
            const parsed = JSON.parse(trimmed);
            if (parsed && typeof parsed === "object") jsonPayload = parsed;
          } catch {
            /* keep wrapped { text } for plain text */
          }
        }
        examData.important_dates = JSON.stringify(jsonPayload);
      }
    } else {
      examData.important_dates = trimmed ? normalizedStr : null;
    }
    return;
  }

  const hasMetadataCol =
    typeof dbHelpers?.columnExists === "function"
      ? await dbHelpers.columnExists("exams", "metadata").catch(() => false)
      : false;
  if (hasMetadataCol) {
    const existingMeta =
      existingExam?.metadata && typeof existingExam.metadata === "object"
        ? existingExam.metadata
        : {};
    examData.metadata = {
      ...existingMeta,
      importantDates: trimmed ? normalizedStr : null,
    };
  }
};

router.use(protect);
router.use(admin);

// NOTE: exam-categories CRUD used to be duplicated here. admin-categories.js
// registers the same paths earlier in admin.js, so those copies were unreachable
// and have been removed. exam-categories is owned by admin-categories.js —
// including the legacy `/exam-categories-list` alias, which only it serves.

// ===== EXAMS CRUD =====
router.post(
  "/exams",
  asyncHandler(async (req, res) => {
    const parentCategoryId =
      req.body.parentCategoryId ??
      req.body.parent_category_id ??
      req.body.categoryId ??
      req.body.category_id;
    const { name, slug, description, icon } = req.body;
    const displayOrder = req.body.displayOrder ?? req.body.display_order;
    const isActive = req.body.isActive ?? req.body.is_active;
    const stageIds = req.body.stageIds ?? req.body.stage_ids;

    if (!name || !slug || !parentCategoryId) {
      return res.status(400).json({
        success: false,
        message: "Name, slug, and parentCategoryId are required",
      });
    }

    const existing = await dbHelpers.findOne("exams", { examId: slug });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: "An exam with this ID already exists",
      });
    }

    const newExam = await dbHelpers.insertOne("exams", {
      categoryId: parentCategoryId,
      examId: slug,
      title: name,
      fullName: name,
      description: description || "",
      isActive: isActive !== false,
      stageIds: stageIds || [],
      displayOrder: displayOrder || 0,
    });

    const categories = await dbHelpers.find("examCategories", {
      includeInactive: true,
    });
    const category = categories.find(
      (cat) =>
        String(cat.id) === String(parentCategoryId) ||
        String(cat.categoryId) === String(parentCategoryId),
    );

    await invalidateExamCaches();

    res.json({
      success: true,
      data: {
        id: slug,
        _id: newExam.id,
        name: name,
        title: name,
        slug: slug,
        description: description || "",
        parentCategoryId: parentCategoryId,
        parentCategoryName: category?.label || "",
        parentCategoryIcon: icon || category?.icon || "📋",
        isActive: isActive !== false,
        displayOrder: displayOrder || 0,
        stageIds: stageIds || [],
      },
    });
  }),
);

router.put(
  "/exams/:id",
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const parentCategoryId =
      req.body.parentCategoryId ??
      req.body.parent_category_id ??
      req.body.categoryId ??
      req.body.category_id;
    const { name, slug, description, icon } = req.body;
    const displayOrder = req.body.displayOrder ?? req.body.display_order;
    const isActive = req.body.isActive ?? req.body.is_active;
    const stageIds = req.body.stageIds ?? req.body.stage_ids;

    // Find exam by examId (slug) OR numeric id — using sequential findOne calls
    // because dbHelpers.findOne does NOT support the $or operator (it silently
    // skips it and returns the first row in the table, updating/deleting the
    // WRONG record).
    let existingExam = await dbHelpers.findOne("exams", { examId: id });
    if (!existingExam) {
      const numericId = parseInt(id);
      if (!Number.isNaN(numericId)) {
        existingExam = await dbHelpers.findOne("exams", { id: numericId });
      }
    }

    if (!existingExam) {
      return res
        .status(404)
        .json({ success: false, message: "Exam not found" });
    }

    const updateData = {};
    if (name) updateData.title = name;
    if (slug) updateData.examId = slug;
    if (description !== undefined) updateData.description = description;
    if (parentCategoryId) updateData.categoryId = parentCategoryId;
    if (isActive !== undefined) updateData.isActive = isActive;
    if (stageIds) updateData.stageIds = stageIds;
    if (displayOrder !== undefined) updateData.displayOrder = displayOrder;

    await dbHelpers.updateById("exams", existingExam.id, updateData);

    const updatedExam = await dbHelpers.findOne("exams", {
      id: existingExam.id,
    });
    const categories = await dbHelpers.find("examCategories", {
      includeInactive: true,
    });
    const category = categories.find(
      (cat) =>
        String(cat.id) === String(updatedExam.categoryId) ||
        String(cat.categoryId) === String(updatedExam.categoryId),
    );

    await invalidateExamCaches();

    res.json({
      success: true,
      data: {
        id: updatedExam.examId || updatedExam.id,
        _id: updatedExam.id,
        name: updatedExam.title,
        title: updatedExam.title,
        slug: updatedExam.examId,
        description: updatedExam.description,
        parentCategoryId: updatedExam.categoryId,
        parentCategoryName: category?.label || "",
        parentCategoryIcon: icon || category?.icon || "📋",
        isActive: updatedExam.isActive,
        displayOrder: updatedExam.displayOrder || 0,
        stageIds: updatedExam.stageIds || [],
      },
    });
  }),
);

router.delete(
  "/exams/:id",
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    // Find exam by examId (slug) OR numeric id — sequential findOne calls
    // (dbHelpers.findOne does NOT support $or — it silently ignores it).
    let existingExam = await dbHelpers.findOne("exams", { examId: id });
    if (!existingExam) {
      const numericId = parseInt(id);
      if (!Number.isNaN(numericId)) {
        existingExam = await dbHelpers.findOne("exams", { id: numericId });
      }
    }

    if (!existingExam) {
      return res
        .status(404)
        .json({ success: false, message: "Exam not found" });
    }

    await dbHelpers.updateById("exams", existingExam.id, { isActive: false });
    await invalidateExamCaches();

    res.json({
      success: true,
      message: "Exam deleted successfully",
    });
  }),
);

// ===== EXAM INFO (Detailed exam information) =====
router.get(
  "/exam-info",
  asyncHandler(async (req, res) => {
    const includeInactive = req.query.includeInactive !== "false";
    const rawExams = await dbHelpers.find(
      "exams",
      includeInactive ? { includeInactive: true } : { isActive: true },
    );
    const rawCategories = await dbHelpers.find(
      "examCategories",
      includeInactive ? { includeInactive: true } : { isActive: true },
    );
    const exams = rawExams.filter((e) => !e.isDeleted && !e.is_deleted);
    const categories = rawCategories.filter(
      (c) => !c.isDeleted && !c.is_deleted,
    );

    const examInfoWithCategories = exams
      .sort(
        (a, b) =>
          (a.displayOrder ?? a.display_order ?? 0) -
          (b.displayOrder ?? b.display_order ?? 0),
      )
      .map((exam) => {
        const catId = exam.categoryId ?? exam.category_id;
        const category = categories.find(
          (cat) =>
            String(cat.id) === String(catId) ||
            String(cat.categoryId ?? cat.category_id) === String(catId) ||
            (cat.slug && String(cat.slug) === String(catId)),
        );
        const examSlug =
          exam.slug ?? exam.examId ?? exam.exam_id ?? String(exam.id ?? "");
        const activeFlag = exam.isActive ?? exam.is_active;
        const importantDates = formatImportantDatesForClient(
          exam.importantDates ??
            exam.important_dates ??
            exam.metadata?.importantDates ??
            exam.metadata?.important_dates,
        );
        return {
          _id: exam._id || exam.id,
          id: exam.id,
          examId: exam.examId ?? exam.exam_id ?? exam.id,
          slug: examSlug,
          title: exam.title,
          fullName: exam.fullName ?? exam.full_name,
          description: exam.description,
          categoryId: catId,
          notification: exam.notification,
          importantDates,
          seriesId: exam.seriesId ?? exam.series_id,
          eligibility: exam.eligibility,
          ageLimit: exam.ageLimit ?? exam.age_limit,
          syllabus: exam.syllabus,
          year: exam.year ?? null,
          icon: exam.icon ?? null,
          isActive: activeFlag !== false,
          displayOrder: exam.displayOrder ?? exam.display_order ?? 0,
          categoryLabel: category
            ? category.label || category.name
            : catId || "Uncategorized",
          categoryIcon: category ? category.icon || "📋" : "📋",
        };
      });

    res.json({ success: true, data: examInfoWithCategories });
  }),
);

router.post(
  "/exam-info",
  asyncHandler(async (req, res) => {
    const body = req.body;

    let categoryId = null;
    const rawCategory = body.categoryId ?? body.category_id ?? body.category;
    if (
      rawCategory !== undefined &&
      rawCategory !== null &&
      rawCategory !== ""
    ) {
      categoryId = rawCategory;
    }

    const rawSeries =
      body.seriesId !== undefined ? body.seriesId : body.series_id;
    const seriesParsed = await parseSeriesId(rawSeries);
    if (seriesParsed.error) {
      return res.status(400).json({
        success: false,
        message: seriesParsed.error,
      });
    }

    const parsedYear = parseInt(body.year, 10);
    const examData = {
      title: (body.title || body.fullName || "Untitled Exam").trim(),
      full_name: (body.fullName || body.full_name || body.title || "").trim(),
      slug: (
        body.slug ||
        body.examId ||
        (body.title || "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/(^-|-$)/g, "")
      ).trim(),
      exam_id: (body.examId || body.exam_id || body.slug || "").trim(),
      description: body.description || null,
      notification: body.notification || null,
      series_id: seriesParsed.provided ? seriesParsed.value : null,
      eligibility: body.eligibility || null,
      age_limit: body.ageLimit ?? body.age_limit ?? null,
      syllabus: body.syllabus || null,
      display_order: Number(body.displayOrder ?? body.display_order) || 0,
      year: !Number.isNaN(parsedYear) ? parsedYear : new Date().getFullYear(),
      icon: body.icon || null,
      category_id: categoryId,
      is_active: body.isActive !== false && body.is_active !== false,
      created_at: new Date().toISOString(),
    };

    const rawImportantDates =
      body.importantDates !== undefined
        ? body.importantDates
        : body.important_dates;
    await applyImportantDatesToExamData(examData, rawImportantDates);

    const newExam = await dbHelpers.insertOne("exams", examData);
    await invalidateExamCaches();
    res.status(201).json({
      success: true,
      data: newExam
        ? {
            ...newExam,
            importantDates: formatImportantDatesForClient(
              newExam.importantDates ??
                newExam.important_dates ??
                newExam.metadata?.importantDates ??
                rawImportantDates,
            ),
          }
        : newExam,
    });
  }),
);

router.put(
  "/exam-info/:id",
  asyncHandler(async (req, res) => {
    const body = req.body;

    let categoryId = undefined;
    const rawCategory = body.categoryId ?? body.category_id ?? body.category;
    if (rawCategory !== undefined) {
      if (rawCategory === null || rawCategory === "") {
        categoryId = null;
      } else {
        categoryId = rawCategory;
      }
    }

    const examData = {};
    if (body.title !== undefined) {
      examData.title = String(body.title).trim();
    }
    if (body.fullName !== undefined || body.full_name !== undefined) {
      examData.full_name = String(body.fullName ?? body.full_name).trim();
    }
    if (
      body.slug !== undefined ||
      body.examId !== undefined ||
      body.exam_id !== undefined
    ) {
      const s = String(body.slug || body.examId || body.exam_id).trim();
      examData.slug = s;
      examData.exam_id = s;
    }
    if (body.description !== undefined) examData.description = body.description;
    if (body.notification !== undefined)
      examData.notification = body.notification;
    if (body.seriesId !== undefined || body.series_id !== undefined) {
      const rawSer =
        body.seriesId !== undefined ? body.seriesId : body.series_id;
      const seriesParsed = await parseSeriesId(rawSer);
      if (seriesParsed.error) {
        return res.status(400).json({
          success: false,
          message: seriesParsed.error,
        });
      }
      examData.series_id = seriesParsed.value;
    }
    if (body.eligibility !== undefined) examData.eligibility = body.eligibility;
    if (body.ageLimit !== undefined || body.age_limit !== undefined) {
      examData.age_limit = body.ageLimit ?? body.age_limit;
    }
    if (body.syllabus !== undefined) examData.syllabus = body.syllabus;
    if (body.displayOrder !== undefined || body.display_order !== undefined) {
      examData.display_order =
        Number(body.displayOrder ?? body.display_order) || 0;
    }
    if (body.year !== undefined) {
      const parsedYear = parseInt(body.year, 10);
      examData.year = !Number.isNaN(parsedYear) ? parsedYear : null;
    }
    if (body.icon !== undefined) examData.icon = body.icon;
    if (categoryId !== undefined) examData.category_id = categoryId;
    if (body.isActive !== undefined || body.is_active !== undefined) {
      examData.is_active = Boolean(body.isActive ?? body.is_active);
    }

    const rawImportantDates =
      body.importantDates !== undefined
        ? body.importantDates
        : body.important_dates;
    if (rawImportantDates !== undefined) {
      const existingExam =
        typeof dbHelpers.findById === "function"
          ? await dbHelpers.findById("exams", req.params.id)
          : null;
      await applyImportantDatesToExamData(
        examData,
        rawImportantDates,
        existingExam,
      );
    }
    examData.updated_at = new Date().toISOString();

    const updated = await dbHelpers.updateById(
      "exams",
      req.params.id,
      examData,
    );

    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Exam not found" });
    }
    await invalidateExamCaches();
    res.json({
      success: true,
      data: {
        ...updated,
        importantDates: formatImportantDatesForClient(
          updated.importantDates ??
            updated.important_dates ??
            updated.metadata?.importantDates ??
            rawImportantDates,
        ),
      },
    });
  }),
);

router.delete(
  "/exam-info/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "exams",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Exam info not found" });
    }
    await invalidateExamCaches();
    res.json({ success: true, message: "Exam info moved to trash" });
  }),
);

// ===== EXAM SEASONS (Year-wise exam sessions) =====
router.get(
  "/exam-seasons",
  asyncHandler(async (req, res) => {
    const seasons = await dbHelpers.find("examSeasons", { isActive: true });
    const exams = await dbHelpers.find("exams", { isActive: true });

    const seasonsWithExams = seasons
      .sort(
        (a, b) =>
          (a.displayOrder ?? a.display_order ?? 0) -
          (b.displayOrder ?? b.display_order ?? 0),
      )
      .map((season) => {
        const exam = exams.find((e) => e.id === season.examId);
        return {
          ...season,
          examTitle: exam?.title || "Unknown",
          examSlug: exam?.examId || "",
        };
      });

    res.json({ success: true, data: seasonsWithExams });
  }),
);

router.post(
  "/exam-seasons",
  asyncHandler(async (req, res) => {
    const {
      examId,
      seasonSlug,
      year,
      title,
      notificationDate,
      applicationStartDate,
      applicationEndDate,
      examDate,
      resultDate,
      vacancyTotal,
      status,
    } = req.body;

    if (!examId || !seasonSlug || !year || !title) {
      return res.status(400).json({
        success: false,
        message: "examId, seasonSlug, year, and title are required",
      });
    }

    const existing = await dbHelpers.findOne("examSeasons", { seasonSlug });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: "A season with this slug already exists",
      });
    }

    const newSeason = await dbHelpers.insertOne("examSeasons", {
      examId: parseInt(examId),
      seasonSlug,
      year: parseInt(year),
      title,
      notificationDate: notificationDate || null,
      applicationStartDate: applicationStartDate || null,
      applicationEndDate: applicationEndDate || null,
      examDate: examDate || null,
      resultDate: resultDate || null,
      vacancyTotal: vacancyTotal || 0,
      status: status || "upcoming",
      isActive: true,
    });

    res.status(201).json({ success: true, data: newSeason });
  }),
);

router.put(
  "/exam-seasons/:id",
  asyncHandler(async (req, res) => {
    const updated = await dbHelpers.updateById(
      "examSeasons",
      req.params.id,
      req.body,
    );
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Exam season not found" });
    }
    res.json({ success: true, data: updated });
  }),
);

router.delete(
  "/exam-seasons/:id",
  asyncHandler(async (req, res) => {
    const deleted = await dbHelpers.softDelete(
      "examSeasons",
      req.params.id,
      req.user?.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Exam season not found" });
    }
    res.json({ success: true, message: "Exam season deleted" });
  }),
);

export default router;
