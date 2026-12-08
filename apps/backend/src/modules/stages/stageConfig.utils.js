/**
 * Pure helpers for the stage configuration workspace.
 * Aggregation and persistence live in stageConfig.service.js.
 */

/** Accepts [1,2], ["1","2"], "{1,2}" or "1,2" and returns clean string ids. */
export const toIdList = (value) => {
  if (value === null || value === undefined) return [];
  const raw = Array.isArray(value)
    ? value
    : String(value).replace(/[{}]/g, "").split(",");
  return raw
    .map((id) =>
      String(id)
        .trim()
        .replace(/^["']|["']$/g, ""),
    )
    .filter(Boolean);
};

/** Compact counts for version lists and summary cards. */
export const summarizeStageConfig = (config = {}) => ({
  exams: Array.isArray(config.exams) ? config.exams.length : 0,
  series: Array.isArray(config.series) ? config.series.length : 0,
  categories: Array.isArray(config.categories) ? config.categories.length : 0,
  sections: Array.isArray(config.sections) ? config.sections.length : 0,
  tests: Number(config.tests?.total) || 0,
  syllabusDocuments: Array.isArray(config.syllabus)
    ? config.syllabus.filter((item) => item?.syllabus).length
    : 0,
});

const idsOf = (items) =>
  new Set(
    (Array.isArray(items) ? items : [])
      .map((item) => String(item?.id ?? ""))
      .filter(Boolean),
  );

const diffCollection = (previous, next) => {
  const before = idsOf(previous);
  const after = idsOf(next);
  return {
    added: [...after].filter((id) => !before.has(id)),
    removed: [...before].filter((id) => !after.has(id)),
    unchanged: [...after].filter((id) => before.has(id)).length,
  };
};

/** Structural diff between two stage configuration snapshots. */
export const diffStageConfigs = (previous = {}, next = {}) => ({
  exams: diffCollection(previous.exams, next.exams),
  series: diffCollection(previous.series, next.series),
  categories: diffCollection(previous.categories, next.categories),
  sections: diffCollection(previous.sections, next.sections),
  tests: {
    added:
      (Number(next.tests?.total) || 0) - (Number(previous.tests?.total) || 0),
  },
});
