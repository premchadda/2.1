const slugPattern = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;
const reusableRef = (value) =>
  (Number.isSafeInteger(value) && value > 0) ||
  (typeof value === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value));
const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const validYear = (year) =>
  Number.isInteger(year) && year >= 1900 && year <= 9999;

function text(value, label) {
  if (typeof value !== "string" || !value.trim())
    throw new Error(`Expected ${label}`);
  return value.trim();
}

function slug(value, label) {
  const result = text(value, label);
  if (result.length > 160 || !slugPattern.test(result))
    throw new Error(`Invalid ${label}`);
  return result;
}

function rows(value, label) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.some((item) => !object(item)))
    throw new Error(`Expected ${label} array of objects`);
  return value;
}

function uniqueBy(list, field, label) {
  const seen = new Set();
  for (const item of list) {
    if (seen.has(item[field])) throw new Error(`Duplicate ${label}`);
    seen.add(item[field]);
  }
  return list;
}

function exactNumber(value, field, integer) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    (integer && !Number.isSafeInteger(value))
  )
    throw new Error(`Invalid template setting ${field}`);
  return value;
}

function templateSettings(source, fields) {
  return Object.fromEntries(
    fields
      .filter(([field]) => source[field] != null)
      .map(([field, integer]) => [
        field,
        exactNumber(source[field], field, integer),
      ]),
  );
}

function seasonSlug(source, sourceYear, targetYear, label) {
  const suffix = `-${sourceYear}`;
  const prefix = source.endsWith(suffix)
    ? source.slice(0, -suffix.length)
    : source;
  return slug(`${prefix}-${targetYear}`, label);
}

function seasonTitle(source, sourceYear, targetYear) {
  return source.includes(String(sourceYear))
    ? source.replaceAll(String(sourceYear), String(targetYear))
    : `${source} ${targetYear}`;
}

function categoryTree(list, label) {
  const categories = uniqueBy(
    rows(list, `${label} categories`).map((category) => ({
      slug: slug(category.slug, "category slug"),
      title: text(category.title, "category title"),
      parentSlug:
        category.parentSlug == null
          ? null
          : slug(category.parentSlug, "category parent slug"),
      visibility: category.visibility === "hidden" ? "hidden" : "visible",
      ...templateSettings(category, [["displayOrder", true]]),
    })),
    "slug",
    `${label} category slug`,
  );
  const bySlug = new Map(
    categories.map((category) => [category.slug, category]),
  );
  for (const category of categories) {
    const visited = new Set([category.slug]);
    let current = category;
    while (current.parentSlug) {
      if (visited.has(current.parentSlug))
        throw new Error("Category ancestry contains a cycle");
      visited.add(current.parentSlug);
      current = bySlug.get(current.parentSlug);
      if (!current)
        throw new Error("Category parent is missing from its stage");
    }
  }
  return categories;
}

function stageDraft(source) {
  const code = slug(source.code, "stage code");
  const sectionTemplates = uniqueBy(
    rows(source.sectionTemplates, "section templates").map((section) => ({
      slug: slug(section.slug, "section template slug"),
      title: text(section.title, "section template title"),
      optional: section.optional === true,
      ...templateSettings(section, [
        ["displayOrder", true],
        ["durationSeconds", true],
        ["questionCount", true],
        ["marksPerQuestion", false],
        ["negativeMarks", false],
      ]),
    })),
    "slug",
    "section template slug",
  );
  const knownSections = new Set(
    sectionTemplates.map((section) => section.slug),
  );
  const patternTemplates = uniqueBy(
    rows(source.patternTemplates, "pattern templates").map((pattern) => {
      const sectionSlugs = pattern.sectionSlugs ?? [];
      if (
        !Array.isArray(sectionSlugs) ||
        sectionSlugs.some((id) => !knownSections.has(id)) ||
        new Set(sectionSlugs).size !== sectionSlugs.length
      ) {
        throw new Error(
          "Pattern must reference each of its stage section templates by slug at most once",
        );
      }
      return {
        slug: slug(pattern.slug, "pattern template slug"),
        title: text(pattern.title, "pattern template title"),
        sectionSlugs: [...sectionSlugs],
        ...templateSettings(pattern, [
          ["durationSeconds", true],
          ["questionCount", true],
        ]),
      };
    }),
    "slug",
    "pattern template slug",
  );
  return {
    code,
    title: text(source.title, "stage title"),
    categories: categoryTree(source.categories, code),
    sectionTemplates,
    patternTemplates,
    ...templateSettings(source, [["displayOrder", true]]),
  };
}

function inventory(value, label) {
  if (value == null) return null;
  if (!Array.isArray(value)) throw new Error(`Expected ${label} slugs array`);
  return new Set(value.map((name) => slug(name, `${label} slug`)));
}

export function normalizeSeasonSeries(seriesList) {
  return uniqueBy(
    rows(seriesList, "season series").map((series) => {
      const curriculumRefs = series.curriculumRefs ?? [];
      if (
        !Array.isArray(curriculumRefs) ||
        !curriculumRefs.every(reusableRef)
      ) {
        throw new Error("Invalid reusable curriculum references");
      }
      return {
        slug: slug(series.slug, "series slug"),
        title: text(series.title, "series title"),
        status: "draft",
        ...(typeof series.description === "string"
          ? { description: series.description }
          : {}),
        ...(typeof series.isPro === "boolean" ? { isPro: series.isPro } : {}),
        ...(reusableRef(series.sourceSeriesId)
          ? { sourceSeriesId: series.sourceSeriesId }
          : {}),
        curriculumRefs: [...new Set(curriculumRefs)],
        stages: uniqueBy(
          rows(series.stages, "series stages").map(stageDraft),
          "code",
          "stage code",
        ),
      };
    }),
    "slug",
    "season series slug",
  );
}

export function previewSeasonRollover(manifest) {
  if (
    !object(manifest) ||
    manifest.version !== 1 ||
    !object(manifest.source) ||
    !object(manifest.target)
  ) {
    throw new Error("Expected a version 1 manifest with source and target");
  }
  const { source, target } = manifest;
  if (
    !reusableRef(source.examId) ||
    !validYear(source.year) ||
    !validYear(target.year) ||
    target.year <= source.year
  ) {
    throw new Error(
      "Source requires an exam ID and a target year later than its season",
    );
  }
  const targetSlug = target.seasonSlug
    ? slug(target.seasonSlug, "target season slug")
    : seasonSlug(
        slug(source.seasonSlug, "source season slug"),
        source.year,
        target.year,
        "target season slug",
      );
  const sourceSlug = slug(source.seasonSlug, "source season slug");
  if (targetSlug === sourceSlug)
    throw new Error("Target season slug must differ from the source");
  const targetSeasonSlugs = inventory(
    target.existingSeasonSlugs,
    "existing season",
  );
  const targetSeriesSlugs = inventory(
    target.existingSeriesSlugs,
    "existing series",
  );
  const sourceSeries = normalizeSeasonSeries(source.series);
  const sourceSeriesSlugs = new Set(sourceSeries.map(({ slug }) => slug));
  const drafts = uniqueBy(
    sourceSeries.map((series) => ({
      ...series,
      slug: seasonSlug(
        series.slug,
        source.year,
        target.year,
        "target series slug",
      ),
      title: seasonTitle(series.title, source.year, target.year),
    })),
    "slug",
    "target series slug",
  );
  const conflicts = [];
  if (targetSeasonSlugs?.has(targetSlug))
    conflicts.push({ type: "season-slug-exists", slug: targetSlug });
  for (const series of drafts) {
    if (
      sourceSeriesSlugs.has(series.slug) ||
      targetSeriesSlugs?.has(series.slug)
    ) {
      conflicts.push({ type: "series-slug-exists", slug: series.slug });
    }
  }
  return {
    format: "trstprep-season-rollover-preview",
    version: 1,
    validation: {
      inventoryProvided: Boolean(targetSeasonSlugs && targetSeriesSlugs),
      conflicts,
    },
    season: {
      examId: source.examId,
      year: target.year,
      seasonSlug: targetSlug,
      title: target.title
        ? text(target.title, "target season title")
        : seasonTitle(
            text(source.title, "source season title"),
            source.year,
            target.year,
          ),
      status: "draft",
    },
    series: drafts,
  };
}

const normalizeKey = (val) =>
  String(val || "")
    .trim()
    .toLowerCase();

function resolveStageId(stageTemplate, existingStages) {
  const codeKey = normalizeKey(stageTemplate.code);
  const titleKey = normalizeKey(stageTemplate.title);
  const match = existingStages.find(
    (s) =>
      normalizeKey(s.slug) === codeKey ||
      normalizeKey(s.name) === titleKey ||
      normalizeKey(s.name) === codeKey,
  );
  return match?.id ?? null;
}

function buildSectionSum(sections) {
  const totalQuestions = sections.reduce(
    (sum, s) => sum + (Number(s.questionCount) || 0),
    0,
  );
  const totalMarks = sections.reduce(
    (sum, s) =>
      sum + (Number(s.questionCount) || 0) * (Number(s.marksPerQuestion) || 2),
    0,
  );
  const totalDurationSec = sections.reduce(
    (sum, s) => sum + (Number(s.durationSeconds) || 0),
    0,
  );
  return {
    totalQuestions,
    totalMarks,
    durationMinutes:
      totalDurationSec > 0
        ? Math.max(1, Math.round(totalDurationSec / 60))
        : 60,
  };
}

/**
 * Pure planner that turns a saved rollover season into concrete, non-destructive
 * DB materialization instructions for target test_series, stage/category scopes,
 * and draft test shells (never mutating historical seasons, series, or attempts).
 */
export function buildRolloverMaterializationPlan({
  targetSeason,
  exam = null,
  examCategoryId = null,
  existingStages = [],
  existingCategories = [],
  sourceSeriesRows = [],
  sourceYear = null,
}) {
  if (!targetSeason || !targetSeason.id || !validYear(targetSeason.year)) {
    throw new Error("Target season with valid id and year is required");
  }

  let seriesTemplates = rows(
    targetSeason.metadata?.configuration?.series,
    "season configuration series",
  );

  if (
    !seriesTemplates.length &&
    sourceSeriesRows.length &&
    validYear(sourceYear)
  ) {
    seriesTemplates = sourceSeriesRows.map((src) => ({
      slug: seasonSlug(
        slug(src.slug, "source series slug"),
        sourceYear,
        targetSeason.year,
        "target series slug",
      ),
      title: seasonTitle(
        text(src.title, "source series title"),
        sourceYear,
        targetSeason.year,
      ),
      description: src.description ?? undefined,
      isPro: Boolean(src.is_pro ?? src.isPro),
      sourceSeriesId: src.id,
      stages: [],
    }));
  }

  const fallbackCategory =
    exam?.category_id ||
    exam?.categoryId ||
    exam?.slug ||
    exam?.exam_id ||
    "general";

  const categoryBySlug = new Map(
    existingCategories
      .filter((c) => c.slug)
      .map((c) => [normalizeKey(c.slug), c]),
  );

  const seriesPlans = seriesTemplates.map((series) => {
    const stages = Array.isArray(series.stages) ? series.stages : [];
    const resolvedStageIds = [];
    const categoryScopes = [];
    const draftTests = [];

    for (const stg of stages) {
      const resolvedStageId = resolveStageId(stg, existingStages);
      if (
        resolvedStageId != null &&
        !resolvedStageIds.includes(resolvedStageId)
      ) {
        resolvedStageIds.push(resolvedStageId);
      }

      if (resolvedStageId != null && Array.isArray(stg.categories)) {
        for (const cat of stg.categories) {
          const matchedCat = categoryBySlug.get(normalizeKey(cat.slug));
          if (matchedCat?.id) {
            categoryScopes.push({
              categoryId: matchedCat.id,
              stageId: resolvedStageId,
              existingScopes:
                matchedCat.series_stage_scopes ?? matchedCat.seriesStageScopes,
            });
          }
        }
      }

      const sectionTemplates = Array.isArray(stg.sectionTemplates)
        ? stg.sectionTemplates
        : [];
      const sectionBySlug = new Map(
        sectionTemplates.map((sec) => [sec.slug, sec]),
      );
      const patternTemplates = Array.isArray(stg.patternTemplates)
        ? stg.patternTemplates
        : [];

      if (patternTemplates.length > 0) {
        for (const pattern of patternTemplates) {
          const matchedSections = (pattern.sectionSlugs || [])
            .map((s) => sectionBySlug.get(s))
            .filter(Boolean);
          const sums = buildSectionSum(matchedSections);
          const duration =
            pattern.durationSeconds != null
              ? Math.max(1, Math.round(pattern.durationSeconds / 60))
              : sums.durationMinutes;
          const totalQuestions =
            pattern.questionCount != null
              ? pattern.questionCount
              : sums.totalQuestions;
          draftTests.push({
            slug: `${series.slug}-${stg.code}-${pattern.slug}`.slice(0, 200),
            title: `${series.title} - ${stg.title} - ${pattern.title}`.slice(
              0,
              250,
            ),
            category: fallbackCategory,
            subCategory: stg.title,
            type: "mock",
            duration,
            totalQuestions,
            totalMarks: sums.totalMarks,
            stageId: resolvedStageId,
            stageIds: resolvedStageId != null ? [resolvedStageId] : [],
            year: targetSeason.year,
            status: "draft",
            sections: matchedSections,
          });
        }
      } else {
        const sums = buildSectionSum(sectionTemplates);
        draftTests.push({
          slug: `${series.slug}-${stg.code}-mock-1`.slice(0, 200),
          title: `${series.title} - ${stg.title} Draft`.slice(0, 250),
          category: fallbackCategory,
          subCategory: stg.title,
          type: "mock",
          duration: sums.durationMinutes,
          totalQuestions: sums.totalQuestions,
          totalMarks: sums.totalMarks,
          stageId: resolvedStageId,
          stageIds: resolvedStageId != null ? [resolvedStageId] : [],
          year: targetSeason.year,
          status: "draft",
          sections: sectionTemplates,
        });
      }
    }

    return {
      slug: series.slug,
      title: series.title,
      description: series.description ?? null,
      category: fallbackCategory,
      examId: targetSeason.exam_id,
      examCategoryId,
      seasonId: targetSeason.id,
      stageId: resolvedStageIds[0] ?? null,
      stageIds: resolvedStageIds,
      isPro: Boolean(series.isPro),
      categoryScopes,
      draftTests,
    };
  });

  return {
    seasonId: targetSeason.id,
    year: targetSeason.year,
    seriesPlans,
  };
}
