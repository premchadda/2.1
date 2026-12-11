import { pool } from "../../infrastructure/database/postgres-helpers.js";

const DAY_MS = 86_400_000;
const dateOnly = (value) => {
  if (!value) return null;
  const text =
    value instanceof Date ? value.toISOString().slice(0, 10) : String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(parsed.valueOf()) &&
    parsed.toISOString().slice(0, 10) === text
    ? text
    : null;
};

export function calculateExamCountdown(targetDate) {
  const targetExamDate = dateOnly(targetDate);
  const today = new Date().toISOString().slice(0, 10);
  const daysRemaining = targetExamDate
    ? Math.max(
        0,
        Math.round((Date.parse(targetExamDate) - Date.parse(today)) / DAY_MS),
      )
    : null;
  return {
    targetExamDate,
    daysRemaining,
    isUrgent: daysRemaining !== null && daysRemaining <= 30,
  };
}

export async function generatePersonalizedRoadmap(
  userId,
  { seasonId, stageId, targetDate } = {},
) {
  if (
    !/^[1-9]\d{0,8}$/.test(String(seasonId ?? "")) ||
    !/^[1-9]\d{0,8}$/.test(String(stageId ?? ""))
  ) {
    return { status: "choose-season-and-stage", subjects: [], milestones: [] };
  }

  const { rows } = await pool.query(
    `SELECT season.title, season.exam_date::text, stage.name AS stage_name,
            syllabus.subject, syllabus.topics, syllabus.syllabus_text
       FROM exam_seasons season
       JOIN exams e ON e.id = season.exam_id AND e.is_active = true AND e.is_deleted IS NOT TRUE
       JOIN stages stage ON stage.id = $2 AND stage.is_active = true AND stage.id = ANY(e.stage_ids)
       LEFT JOIN LATERAL (
         SELECT DISTINCT ON (s.subject) s.subject, s.topics, s.syllabus_text
           FROM stage_syllabi s
          WHERE s.stage_id = stage.id AND s.exam_id = e.id
            AND s.year = season.year AND s.is_active = true
          ORDER BY s.subject, s.version_number DESC, s.updated_at DESC, s.id
       ) syllabus ON true
      WHERE season.id = $1 AND season.is_active = true AND season.is_deleted IS NOT TRUE
      ORDER BY syllabus.subject`,
    [seasonId, stageId],
  );

  if (!rows.length)
    return { status: "unavailable", subjects: [], milestones: [] };
  const first = rows[0];
  const explicitDate = dateOnly(targetDate);
  const countdown = calculateExamCountdown(explicitDate ?? first.exam_date);
  const subjects = rows
    .filter((row) => row.subject)
    .map((row) => ({
      subject: row.subject,
      syllabusText: row.syllabus_text,
      topics: Array.isArray(row.topics) ? row.topics : [],
    }));
  return {
    status: subjects.length ? "syllabus-available" : "syllabus-unavailable",
    userId: String(userId),
    targetExam: `${first.title} · ${first.stage_name}`,
    ...countdown,
    targetDateSource: explicitDate
      ? "planning-input"
      : countdown.targetExamDate
        ? "season"
        : null,
    totalEstimatedHours: null,
    totalCompletedHours: null,
    baseAccuracy: null,
    overallProgressPct: null,
    subjects,
    milestones: [],
  };
}

function nonnegativeInput(value) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim()))
    return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function simulateMilestoneTimeMachine(
  roadmap,
  { dailyMinutes, remainingHours } = {},
) {
  const hours = nonnegativeInput(remainingHours);
  const minutes = Array.isArray(dailyMinutes)
    ? [
        ...new Set(
          dailyMinutes
            .map(nonnegativeInput)
            .filter((min) => min > 0 && min <= 1440),
        ),
      ].slice(0, 10)
    : [];
  if (hours === null || hours > 8760 || !minutes.length) {
    return {
      status: "planning-input-required",
      scenarios: [],
      recommendedPlan: null,
    };
  }
  const scenarios = minutes
    .sort((a, b) => a - b)
    .map((min) => {
      const projectedCompletionDays = Math.ceil((hours * 60) / min);
      return {
        dailyMinutes: min,
        projectedCompletionDays,
        isFinishedBeforeExam:
          roadmap?.daysRemaining == null
            ? null
            : projectedCompletionDays <= roadmap.daysRemaining,
      };
    });
  return {
    status: "estimate-from-planning-input",
    targetExam: roadmap?.targetExam ?? null,
    daysRemaining: roadmap?.daysRemaining ?? null,
    remainingHours: hours,
    scenarios,
    recommendedPlan:
      scenarios.find((scenario) => scenario.isFinishedBeforeExam === true) ??
      null,
  };
}
