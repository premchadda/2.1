import { apiClient } from "../lib/apiClient.js";

const normalizeExamId = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replaceAll("_", "-");

const seasonFields = {
  notificationDate: "notification_date",
  applicationStart: "application_start_date",
  applicationEnd: "application_end_date",
  tier1ExamDate: "exam_date",
  resultDate: "result_date",
  vacancy: "vacancy_total",
};

export async function fetchExamSeasons({ signal } = {}) {
  const { data } = await apiClient.get("/api/exam-seasons", { signal });
  return Array.isArray(data?.data) ? data.data : [];
}

export function selectExamSeasons(seasons, ...examIds) {
  const ids = new Set(examIds.map(normalizeExamId).filter(Boolean));
  const byYear = new Map();
  for (const row of seasons) {
    if (
      ![row.exam_id, row.exam_code].some((value) =>
        ids.has(normalizeExamId(value)),
      )
    ) {
      continue;
    }
    const year = String(row.year ?? "");
    if (/^[1-9][0-9]{3}$/.test(year) && !byYear.has(year))
      byYear.set(year, row);
  }
  return [...byYear.values()].sort((a, b) => Number(b.year) - Number(a.year));
}

export function mergeExamSeasonYears(seasons, legacyYears = {}) {
  const years = { ...legacyYears };
  for (const season of seasons) {
    const datedValues = Object.fromEntries(
      Object.entries(seasonFields).flatMap(([field, key]) =>
        season[key] == null || season[key] === "" ? [] : [[field, season[key]]],
      ),
    );
    const year = String(season.year);
    years[year] = {
      ...legacyYears[year],
      ...datedValues,
      title: season.exam_title ?? legacyYears[year]?.title,
      seasonStatus: season.status ?? legacyYears[year]?.seasonStatus,
    };
  }
  return years;
}

export function listExamYears(data) {
  return Object.keys(data)
    .filter((year) => /^[1-9][0-9]{3}$/.test(year))
    .sort((a, b) => Number(b) - Number(a));
}
