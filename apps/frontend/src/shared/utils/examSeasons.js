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
  admitCardDate: "admit_card_date",
  vacancy: "vacancy_total",
};

export async function fetchExamSeasons({ examId, signal } = {}) {
  const path = examId ? `/api/exam-seasons/exam/${encodeURIComponent(examId)}` : "/api/exam-seasons";
  const { data } = await apiClient.get(path, { signal });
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
  const years = Object.fromEntries(Object.entries(legacyYears).map(
    ([year, row]) => [year, { ...row, year }],
  ));
  for (const season of seasons) {
    const datedValues = Object.fromEntries(
      Object.entries(seasonFields).flatMap(([field, key]) =>
        season[key] == null || season[key] === "" ? [] : [[field, season[key]]],
      ),
    );
    const year = String(season.year);
    years[year] = {
      ...years[year],
      ...datedValues,
      year,
      description: season.description ?? legacyYears[year]?.description,
      metadata: { ...legacyYears[year]?.metadata, ...season.metadata },
      notificationUrl: season.notification_url || legacyYears[year]?.notificationUrl,
      applicationUrl: season.application_url || legacyYears[year]?.applicationUrl,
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

export function includeDatedExamRecord(exam, years = {}) {
  const year = String(exam?.year ?? "");
  if (!/^[1-9][0-9]{3}$/.test(year) || Object.hasOwn(years, year)) return years;
  return { ...years, [year]: { year } };
}

const firstText = (...values) => values.find(
  (value) => typeof value === "string" && value.trim().length > 0,
)?.trim();

const asRecord = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

const firstList = (...values) =>
  values.find((value) => Array.isArray(value) && value.length > 0) ?? [];

const safeLink = (...values) => {
  for (const value of values) {
    if (typeof value !== "string") continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch { /* malformed or relative */ }
  }
  return null;
};

const isExamEvent = (event) => /exam|tier|cbe|cbt/i.test(event ?? "") &&
  !/result|notification|notice|admit|application|registration/i.test(event);

export const hasPublishedExamDate = (value) =>
  typeof value === "string" && value.trim() !== "" &&
  !/^(tba|tbd|n\/a|not announced|to be announced|to be notified|coming soon)\b/i.test(value.trim());

const resolveSyllabus = (raw) => {
  if (typeof raw === "string" && raw.trim()) return { text: raw.trim() };
  if (Array.isArray(raw)) {
    const text = raw.filter((value) => typeof value === "string").join("\n").trim();
    return text ? { text } : {};
  }
  const record = asRecord(raw);
  const result = {};
  for (const tier of ["tier1", "tier2"]) {
    if (Array.isArray(record[tier]) && record[tier].length) result[tier] = record[tier];
  }
  if (!Object.keys(result).length && firstText(record.text)) result.text = record.text.trim();
  return result;
};

export function getPublishedExamContent(exam, cycle) {
  const identity = asRecord(exam);
  const identityMetadata = asRecord(identity.metadata);
  const cycleRow = asRecord(cycle);
  // Some migrated exams store facts directly on the exam record plus an
  // explicit recruitment year. Only use those facts for that same year.
  const matchingIdentity = identity.year != null && cycleRow.year != null &&
    String(identity.year) === String(cycleRow.year) ? identity : {};
  const row = { ...matchingIdentity, ...cycleRow };
  const metadata = { ...asRecord(matchingIdentity.metadata), ...asRecord(cycleRow.metadata) };
  const eligibility = asRecord(row.eligibility ?? metadata.eligibility);
  const selectedDate = normalizeImportantDates(row.importantDates ?? row.important_dates ??
    metadata.importantDates ?? metadata.important_dates)
    .find((item) => isExamEvent(item.event) && hasPublishedExamDate(item.date));
  return {
    overview: firstText(
      cycleRow.description,
      asRecord(cycleRow.metadata).description,
      matchingIdentity.description,
      asRecord(matchingIdentity.metadata).description,
      identity.year == null ? identity.description : undefined,
    ),
    conductingBody: firstText(identity.conductingBody, identity.conducting_body, identityMetadata.conductingBody),
    examFrequency: firstText(identity.examFrequency, identity.exam_frequency, identityMetadata.examFrequency),
    examLevel: firstText(identity.examLevel, identity.exam_level, identityMetadata.examLevel),
    basicEligibility: firstText(row.eligibility, metadata.eligibility, eligibility.qualification, eligibility.education),
    basicAgeLimit: firstText(row.ageLimit, row.age_limit, metadata.ageLimit, metadata.age_limit, eligibility.ageLimit),
    ageRelaxation: firstText(row.ageRelaxation, row.age_relaxation, metadata.ageRelaxation, eligibility.ageRelaxation),
    selectionProcess: firstText(row.selectionProcess, row.selection_process, metadata.selectionProcess, metadata.selection_process),
    syllabus: resolveSyllabus(row.syllabus ?? metadata.syllabus),
    generalSyllabusText:
      identity.year == null ? firstText(identity.syllabus) : undefined,
    pattern: row.examPattern ?? row.exam_pattern ?? metadata.examPattern ?? metadata.exam_pattern,
    posts: firstList(row.posts, row.post_details, metadata.posts, metadata.post_details),
    preparation: asRecord(identityMetadata.preparation),
    examDate: selectedDate?.date ?? [row.tier1ExamDate, row.exam_date].find(hasPublishedExamDate),
    examDateLabel: firstText(row.examDateLabel, metadata.examDateLabel, metadata.exam_date_label, selectedDate?.event) || "Exam date",
    notificationUrl: safeLink(row.notificationUrl, row.notification_url, row.notificationPdf, metadata.notificationUrl, metadata.notification_url),
    applicationUrl: safeLink(row.applicationUrl, row.application_url, row.applyOnline, metadata.applicationUrl, metadata.application_url),
  };
}

function normalizeImportantDates(raw) {
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return [];
    if (text.startsWith("{") || text.startsWith("[")) {
      try { return normalizeImportantDates(JSON.parse(text)); } catch { /* plain text */ }
    }
    return text.split(/\r?\n+/).map((event) => ({ event: event.trim(), date: "" })).filter((item) => item.event);
  }
  if (!Array.isArray(raw)) return normalizeImportantDates(raw?.text ?? "");
  return raw.flatMap((item) => {
    if (typeof item === "string") return normalizeImportantDates(item);
    const event = firstText(item?.event, item?.title, item?.label, item?.name, item?.text);
    const date = firstText(item?.date, item?.value) || "";
    return event || date ? [{ event, date, status: firstText(item?.status), source: safeLink(item?.source, item?.url) }] : [];
  });
}

export function getPublishedExamDates(cycle, exam) {
  const identity = asRecord(exam);
  const cycleRow = asRecord(cycle);
  const sameYear = identity.year != null && String(identity.year) === String(cycleRow.year);
  const row = sameYear ? { ...identity, ...cycleRow, metadata: {
    ...asRecord(identity.metadata), ...asRecord(cycleRow.metadata),
  } } : cycleRow;
  const content = getPublishedExamContent(null, row);
  const items = normalizeImportantDates(row.importantDates ?? row.important_dates ??
    row.metadata?.importantDates ?? row.metadata?.important_dates);
  const datesToAdd = [
    ["Notification", row.notificationDate ?? row.notification_date, /notification|notice/i, content.notificationUrl],
    ["Applications open", row.applicationStart, /applications? open|registration starts/i, content.applicationUrl],
    ["Applications close", row.applicationEnd, /applications? close|registration ends|last date/i, content.applicationUrl],
    ["Admit card", row.admitCardDate, /admit card/i, null],
    [content.examDateLabel, content.examDate, { test: isExamEvent }, null],
    ["Result", row.resultDate, /result/i, null],
  ];
  for (const [event, date, sameEvent, source] of datesToAdd) {
    if (hasPublishedExamDate(date) &&
      !items.some((item) => sameEvent.test(item.event) && hasPublishedExamDate(item.date))) {
      items.push({ event, date, source });
    }
  }
  return items;
}

export function getPublishedExamStatus(cycle, now = new Date()) {
  if (!cycle) return null;
  const status = cycle.seasonStatus;
  if (status === "result_out") return { label: "Result Out", color: "emerald" };
  if (status === "cancelled") return { label: "Cancelled", color: "red" };
  if (status === "archived") return null;
  const currentDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
  const isoDate = (value) => typeof value === "string" && /^\d{4}-\d\d-\d\d(?:$|T)/.test(value) ? value.slice(0, 10) : null;
  const start = isoDate(cycle.applicationStart);
  const end = isoDate(cycle.applicationEnd);
  const exam = isoDate(getPublishedExamContent(null, cycle).examDate);
  const result = isoDate(cycle.resultDate);
  if (result && currentDate >= result) return { label: "Result Out", color: "emerald" };
  const datesAreOpen = start && end && start <= currentDate && currentDate <= end;
  const declaredOpen = status === "open" && (!start || start <= currentDate) && (!end || currentDate <= end);
  if (declaredOpen || (status !== "closed" && datesAreOpen)) {
    return { label: "Application Open", color: "emerald" };
  }
  return exam && exam >= currentDate ? { label: "Exam Soon", color: "amber" } : null;
}
