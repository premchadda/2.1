import {
  coerceArray,
  getEntityId,
  idsEqual,
} from "../../../../shared/utils/questionHelpers";

const toIdList = (value) =>
  coerceArray(value)
    .map((item) =>
      item && typeof item === "object" ? getEntityId(item) : item,
    )
    .filter((id) => id !== null && id !== undefined && String(id).trim() !== "")
    .map((id) => String(id).trim());

const uniqueIds = (...groups) => [...new Set(groups.flat())];

const sameRef = (a, b) => {
  if (idsEqual(a, b)) return true;
  if (a === null || a === undefined || b === null || b === undefined) {
    return false;
  }
  const sa = String(a).trim().toLowerCase();
  const sb = String(b).trim().toLowerCase();
  return sa !== "" && sa === sb;
};

const matchesAnyId = (values, refs) =>
  values.some((value) => refs.some((ref) => sameRef(value, ref)));

/**
 * Stage ids explicitly linked to a series (series.stage_id + series.stages).
 * Mirrors the backend series/stage pair rule in categoryScope.js.
 */
export const getSeriesStageIds = (series = {}) =>
  uniqueIds(
    toIdList(series?.stageId),
    toIdList(series?.stage_id),
    toIdList(series?.stages),
    toIdList(series?.stageIds),
    toIdList(series?.stage_ids),
  );

/** Exam ids a series can be matched against (canonical + aliases). */
export const getSeriesExamIds = (series = {}) =>
  uniqueIds(
    toIdList(series?.examId),
    toIdList(series?.exam_id),
    toIdList(series?.exam),
    toIdList(series?.examSlug),
    toIdList(series?.exam_slug),
  );

/** Exam ids a stage can be matched against (canonical + aliases). */
export const getStageExamIds = (stage = {}) =>
  uniqueIds(
    toIdList(stage?.examIds),
    toIdList(stage?.exam_ids),
    toIdList(stage?.examId),
    toIdList(stage?.exam_id),
    toIdList(stage?.examSlug),
    toIdList(stage?.exam_slug),
    toIdList(stage?.exams),
  );

/**
 * Stages that belong to a series: the explicit series-stage links when the
 * series has them, otherwise the stages of the series' exam. Never falls back
 * to an unrelated stage list.
 */
export const getStagesForSeries = (series, stages = []) => {
  const list = Array.isArray(stages) ? stages : [];
  if (!series) return list;
  const stageIds = getSeriesStageIds(series);
  if (stageIds.length > 0) {
    return list.filter((stage) => matchesAnyId([getEntityId(stage)], stageIds));
  }
  const examIds = getSeriesExamIds(series);
  if (examIds.length === 0) return list;
  return list.filter((stage) => matchesAnyId(getStageExamIds(stage), examIds));
};

/**
 * Whether a stage may be saved under a series. An empty stage means
 * "no specific stage" and is always allowed. When the series has explicit
 * stage links only those are valid; otherwise the stage must belong to the
 * series' exam. Unknown series context stays permissive.
 */
export const isStageInSeriesScope = (series, stageId, stages = []) => {
  if (
    stageId === null ||
    stageId === undefined ||
    String(stageId).trim() === ""
  ) {
    return true;
  }
  if (!series) return true;
  const stageIds = getSeriesStageIds(series);
  if (stageIds.length > 0) return matchesAnyId([stageId], stageIds);
  const examIds = getSeriesExamIds(series);
  if (examIds.length === 0) return true;
  const stage = (Array.isArray(stages) ? stages : []).find((item) =>
    idsEqual(getEntityId(item), stageId),
  );
  if (!stage) return false;
  return matchesAnyId(getStageExamIds(stage), examIds);
};
