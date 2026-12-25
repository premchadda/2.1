import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { invalidateResponseCache } from "../../middleware/responseCache.middleware.js";
import { invalidateCurriculumCaches } from "../../utils/cache.js";
import { PUBLIC_PYP_CACHE_NAMESPACE } from "../../modules/tests/publicPypScope.js";
import {
  isRolloverDraft,
  materializeSeasonRollover,
  previewSavedSeasonRollover,
  publishSeasonRollover,
  saveSeasonConfiguration,
  saveSeasonRollover,
  toAdminSeason,
} from "../../modules/exams/seasonRollover.service.js";

const router = express.Router();

const VALID_SEASON_STATUSES = new Set([
  "upcoming",
  "open",
  "closed",
  "result_out",
  "cancelled",
  "archived",
]);

const normalizeNullableDate = (val) => {
  if (val === undefined) return undefined;
  if (val === null || String(val).trim() === "") return null;
  return String(val).trim();
};

const invalidateExamCaches = async () => {
  await Promise.allSettled([
    invalidateResponseCache("exam-info"),
    invalidateResponseCache("exam-categories"),
    invalidateResponseCache("admin-sections-batch"),
    invalidateResponseCache("curriculum"),
    invalidateResponseCache("public-search-v2"),
    invalidateResponseCache("exams-list"),
    invalidateResponseCache("exams-by-slug"),
    invalidateResponseCache("exams-compare"),
    invalidateResponseCache("exams-year"),
    invalidateResponseCache("res:public:exams:year:"),
    invalidateResponseCache("res:public:exams:years:"),
    invalidateResponseCache("admin-recent-activity"),
    invalidateResponseCache(PUBLIC_PYP_CACHE_NAMESPACE),
    invalidateCurriculumCaches(),
  ]).catch(() => {});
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
      ...(!Number.isNaN(parsedYear) ? { year: parsedYear } : {}),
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
    const includeInactive = req.query.includeInactive === "true";
    const [seasons, exams, drafts] = await Promise.all([
      dbHelpers.find(
        "examSeasons",
        includeInactive ? { includeInactive: true } : { isActive: true },
      ),
      dbHelpers.find("exams", { includeInactive: true }),
      pool.query(
        `SELECT * FROM exam_seasons
         WHERE is_active = false AND NOT COALESCE(is_deleted, false)
           AND metadata #>> '{rollover,state}' = 'draft'`,
      ),
    ]);

    const seenIds = new Set();
    const combinedSeasons = [];
    for (const row of [...seasons, ...drafts.rows.map(toAdminSeason)]) {
      if (row.isDeleted || row.is_deleted) continue;
      if (seenIds.has(String(row.id))) continue;
      seenIds.add(String(row.id));
      combinedSeasons.push(row);
    }

    const seasonsWithExams = combinedSeasons
      .sort(
        (a, b) =>
          (b.year ?? 0) - (a.year ?? 0) ||
          (a.displayOrder ?? a.display_order ?? 0) -
            (b.displayOrder ?? b.display_order ?? 0),
      )
      .map((season) => {
        const sid = season.examId ?? season.exam_id;
        const exam = exams.find((e) => String(e.id) === String(sid));
        return {
          ...season,
          examTitle: exam?.title || "Unknown",
          examSlug: exam?.examId || exam?.slug || "",
        };
      });

    res.json({ success: true, data: seasonsWithExams });
  }),
);

const rolloverHandler = (handler) =>
  asyncHandler(async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (!error.status) throw error;
      res.status(error.status).json({ success: false, message: error.message });
    }
  });

router.get(
  "/exam-seasons/:id/rollover",
  rolloverHandler(async (req, res) => {
    const preview = await previewSavedSeasonRollover(
      pool,
      req.params.id,
      req.query.year,
    );
    res.json({ success: true, data: preview });
  }),
);

router.post(
  "/exam-seasons/:id/rollover",
  rolloverHandler(async (req, res) => {
    const result = await dbHelpers.withTransaction((client) =>
      saveSeasonRollover(client, req.params.id, req.body?.year),
    );
    if (!result.season) {
      return res.status(409).json({
        success: false,
        message: "Resolve rollover conflicts before saving the draft",
        data: result.preview,
      });
    }
    res
      .status(result.created ? 201 : 200)
      .json({ success: true, data: result.season });
  }),
);

router.post(
  "/exam-seasons/:id/publish",
  rolloverHandler(async (req, res) => {
    const materialize = req.body?.materialize !== false;
    const result = await dbHelpers.withTransaction((client) =>
      publishSeasonRollover(client, req.params.id, { materialize }),
    );
    if (!result.season) {
      return res.status(409).json({
        success: false,
        message: "Resolve rollover conflicts before publication",
        data: { conflicts: result.conflicts },
      });
    }
    await Promise.allSettled([
      invalidateExamCaches(),
      invalidateResponseCache("admin-test-series-list"),
      invalidateResponseCache("admin-tests-list"),
      invalidateResponseCache("tests-list-v2"),
      invalidateResponseCache("admin-test-categories"),
    ]);
    res.json({
      success: true,
      data: result.season,
      ...(result.materialized ? { materialized: result.materialized } : {}),
    });
  }),
);

router.post(
  "/exam-seasons/:id/materialize",
  rolloverHandler(async (req, res) => {
    const result = await dbHelpers.withTransaction((client) =>
      materializeSeasonRollover(client, req.params.id),
    );
    await Promise.allSettled([
      invalidateExamCaches(),
      invalidateResponseCache("admin-test-series-list"),
      invalidateResponseCache("admin-tests-list"),
      invalidateResponseCache("tests-list-v2"),
      invalidateResponseCache("admin-test-categories"),
    ]);
    res.json({
      success: true,
      data: result.season,
      materialized: result.materialized,
    });
  }),
);

router.put(
  "/exam-seasons/:id/configuration",
  rolloverHandler(async (req, res) => {
    const updated = await dbHelpers.withTransaction((client) =>
      saveSeasonConfiguration(client, req.params.id, req.body?.series),
    );
    res.json({ success: true, data: updated });
  }),
);

router.post(
  "/exam-seasons",
  asyncHandler(async (req, res) => {
    const examId = req.body.examId ?? req.body.exam_id;
    const seasonSlug = String(
      req.body.seasonSlug ?? req.body.season_slug ?? "",
    ).trim();
    const year = req.body.year;
    const title = String(req.body.title ?? "").trim();
    const notificationDate = normalizeNullableDate(
      req.body.notificationDate ?? req.body.notification_date,
    );
    const applicationStartDate = normalizeNullableDate(
      req.body.applicationStartDate ?? req.body.application_start_date,
    );
    const applicationEndDate = normalizeNullableDate(
      req.body.applicationEndDate ?? req.body.application_end_date,
    );
    const examDate = normalizeNullableDate(
      req.body.examDate ?? req.body.exam_date,
    );
    const resultDate = normalizeNullableDate(
      req.body.resultDate ?? req.body.result_date,
    );
    const admitCardDate = normalizeNullableDate(
      req.body.admitCardDate ?? req.body.admit_card_date,
    );
    const vacancyTotal = req.body.vacancyTotal ?? req.body.vacancy_total;
    const status = req.body.status;

    if (!examId || !seasonSlug || !year || !title) {
      return res.status(400).json({
        success: false,
        message: "examId, seasonSlug, year, and title are required",
      });
    }

    const parsedExamId = Number(examId);
    const parsedYear = Number(year);
    if (!Number.isInteger(parsedExamId) || parsedExamId <= 0) {
      return res.status(400).json({
        success: false,
        message: "examId must be a valid positive integer",
      });
    }
    if (
      !Number.isInteger(parsedYear) ||
      parsedYear < 1900 ||
      parsedYear > 9999
    ) {
      return res.status(400).json({
        success: false,
        message: "year must be a valid four-digit year",
      });
    }

    const normalizedStatus =
      status !== undefined && status !== null && String(status).trim() !== ""
        ? String(status).trim().toLowerCase()
        : "upcoming";
    if (!VALID_SEASON_STATUSES.has(normalizedStatus)) {
      return res.status(400).json({
        success: false,
        message: `status must be one of: ${[...VALID_SEASON_STATUSES].join(", ")}`,
      });
    }

    const { rows: existingSlugRows } = await pool.query(
      "SELECT id, is_deleted FROM exam_seasons WHERE season_slug = $1 LIMIT 1",
      [seasonSlug],
    );
    if (existingSlugRows.length > 0 && !existingSlugRows[0].is_deleted) {
      return res.status(409).json({
        success: false,
        message: "A season with this slug already exists",
      });
    }
    if (existingSlugRows.length > 0 && existingSlugRows[0].is_deleted) {
      await pool.query(
        "UPDATE exam_seasons SET season_slug = $1 WHERE id = $2",
        [
          `${seasonSlug}-deleted-${existingSlugRows[0].id}-${Date.now()}`,
          existingSlugRows[0].id,
        ],
      );
    }

    const parsedVacancy = Number(vacancyTotal);
    const newSeason = await dbHelpers.insertOne("examSeasons", {
      examId: parsedExamId,
      exam_internal_id: parsedExamId,
      seasonSlug,
      year: parsedYear,
      title,
      description: req.body.description ?? null,
      notificationDate: notificationDate ?? null,
      applicationStartDate: applicationStartDate ?? null,
      applicationEndDate: applicationEndDate ?? null,
      examDate: examDate ?? null,
      resultDate: resultDate ?? null,
      admitCardDate: admitCardDate ?? null,
      notificationUrl:
        req.body.notificationUrl ?? req.body.notification_url ?? null,
      applicationUrl:
        req.body.applicationUrl ?? req.body.application_url ?? null,
      vacancyTotal:
        Number.isFinite(parsedVacancy) && parsedVacancy >= 0
          ? Math.trunc(parsedVacancy)
          : 0,
      status: normalizedStatus,
      isActive: req.body.isActive !== false && req.body.is_active !== false,
    });

    await invalidateExamCaches();
    res.status(201).json({ success: true, data: newSeason });
  }),
);

router.put(
  "/exam-seasons/:id",
  asyncHandler(async (req, res) => {
    const current = await dbHelpers.findById("examSeasons", req.params.id);
    if (!current || current.isDeleted || current.is_deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Exam season not found" });
    }
    if (isRolloverDraft(current)) {
      const editableFields = [
        "title",
        "description",
        "notificationDate",
        "applicationStartDate",
        "applicationEndDate",
        "examDate",
        "resultDate",
        "admitCardDate",
        "notificationUrl",
        "applicationUrl",
        "vacancyTotal",
      ];
      const dateFields = new Set([
        "notificationDate",
        "applicationStartDate",
        "applicationEndDate",
        "examDate",
        "resultDate",
        "admitCardDate",
      ]);
      const payload = { updated_at: new Date().toISOString() };
      for (const field of editableFields) {
        if (!Object.hasOwn(req.body, field)) continue;
        payload[field] = dateFields.has(field)
          ? normalizeNullableDate(req.body[field])
          : req.body[field];
      }
      const updated = await dbHelpers.updateById(
        "examSeasons",
        current.id,
        payload,
      );
      await invalidateExamCaches();
      return res.json({
        success: true,
        data: toAdminSeason(updated ?? current),
      });
    }

    const payload = { updated_at: new Date().toISOString() };

    const rawExamId = req.body.examId ?? req.body.exam_id;
    if (rawExamId !== undefined) {
      const parsedExamId = Number(rawExamId);
      if (!Number.isInteger(parsedExamId) || parsedExamId <= 0) {
        return res.status(400).json({
          success: false,
          message: "examId must be a valid positive integer",
        });
      }
      payload.exam_id = parsedExamId;
      payload.exam_internal_id = parsedExamId;
    }

    const rawSeasonSlug = req.body.seasonSlug ?? req.body.season_slug;
    if (rawSeasonSlug !== undefined) {
      const trimmedSlug = String(rawSeasonSlug).trim();
      if (!trimmedSlug) {
        return res.status(400).json({
          success: false,
          message: "seasonSlug cannot be empty",
        });
      }
      const { rows: dupSlug } = await pool.query(
        "SELECT id FROM exam_seasons WHERE season_slug = $1 AND id != $2 AND NOT COALESCE(is_deleted, false) LIMIT 1",
        [trimmedSlug, current.id],
      );
      if (dupSlug.length > 0) {
        return res.status(409).json({
          success: false,
          message: "A season with this slug already exists",
        });
      }
      payload.season_slug = trimmedSlug;
    }

    if (req.body.year !== undefined) {
      const parsedYear = Number(req.body.year);
      if (
        !Number.isInteger(parsedYear) ||
        parsedYear < 1900 ||
        parsedYear > 9999
      ) {
        return res.status(400).json({
          success: false,
          message: "year must be a valid four-digit year",
        });
      }
      payload.year = parsedYear;
    }

    if (req.body.title !== undefined) {
      const trimmedTitle = String(req.body.title).trim();
      if (!trimmedTitle) {
        return res.status(400).json({
          success: false,
          message: "title cannot be empty",
        });
      }
      payload.title = trimmedTitle;
    }

    if (req.body.description !== undefined) {
      payload.description = req.body.description ?? null;
    }

    const dateMapping = [
      ["notificationDate", "notification_date"],
      ["applicationStartDate", "application_start_date"],
      ["applicationEndDate", "application_end_date"],
      ["examDate", "exam_date"],
      ["resultDate", "result_date"],
      ["admitCardDate", "admit_card_date"],
    ];
    for (const [camel, snake] of dateMapping) {
      if (req.body[camel] !== undefined || req.body[snake] !== undefined) {
        payload[snake] = normalizeNullableDate(
          req.body[camel] !== undefined ? req.body[camel] : req.body[snake],
        );
      }
    }

    const urlMapping = [
      ["notificationUrl", "notification_url"],
      ["applicationUrl", "application_url"],
    ];
    for (const [camel, snake] of urlMapping) {
      if (req.body[camel] !== undefined || req.body[snake] !== undefined) {
        const raw =
          req.body[camel] !== undefined ? req.body[camel] : req.body[snake];
        payload[snake] =
          raw === null || String(raw).trim() === "" ? null : String(raw).trim();
      }
    }

    const rawVacancy = req.body.vacancyTotal ?? req.body.vacancy_total;
    if (rawVacancy !== undefined) {
      const parsedVacancy = Number(rawVacancy);
      if (!Number.isFinite(parsedVacancy) || parsedVacancy < 0) {
        return res.status(400).json({
          success: false,
          message: "vacancyTotal must be a non-negative number",
        });
      }
      payload.vacancy_total = Math.trunc(parsedVacancy);
    }

    if (req.body.status !== undefined) {
      const normalizedStatus = String(req.body.status).trim().toLowerCase();
      if (!VALID_SEASON_STATUSES.has(normalizedStatus)) {
        return res.status(400).json({
          success: false,
          message: `status must be one of: ${[...VALID_SEASON_STATUSES].join(", ")}`,
        });
      }
      payload.status = normalizedStatus;
    }

    const rawIsActive = req.body.isActive ?? req.body.is_active;
    if (rawIsActive !== undefined) {
      payload.is_active = Boolean(rawIsActive);
    }

    const updated = await dbHelpers.updateById(
      "examSeasons",
      req.params.id,
      payload,
    );
    if (!updated) {
      return res
        .status(404)
        .json({ success: false, message: "Exam season not found" });
    }
    await invalidateExamCaches();
    res.json({ success: true, data: toAdminSeason(updated) });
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
    await invalidateExamCaches();
    res.json({ success: true, message: "Exam season deleted" });
  }),
);

export default router;
