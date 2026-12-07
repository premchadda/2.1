export const LIVE_EXAM_PHASES = [
  ["all", "All exams"],
  ["scheduled", "Scheduled"],
  ["ongoing", "Ongoing"],
  ["completed", "Completed"],
  ["unscheduled", "Unscheduled"],
  ["cancelled", "Cancelled"],
];

const dateMs = (value) => (value ? Date.parse(value) : NaN);

export function getLiveExamPhase(exam, now) {
  const status = String(exam.status ?? "")
    .trim()
    .toLowerCase();
  if (["cancelled", "canceled"].includes(status)) return "cancelled";
  if (["completed", "ended", "finished"].includes(status)) return "completed";
  if (["draft", "archived", "unpublished", "inactive"].includes(status))
    return "unscheduled";

  const start = dateMs(exam.startTime);
  const end = dateMs(exam.endTime);
  if (Number.isFinite(start) && Number.isFinite(end) && end < start) {
    return "unscheduled";
  }
  if (Number.isFinite(end) && now >= end) return "completed";
  if (Number.isFinite(start) && now < start) return "scheduled";
  if (["ongoing", "in_progress", "live"].includes(status)) return "ongoing";
  if (Number.isFinite(start) && Number.isFinite(end)) return "ongoing";
  return "unscheduled";
}

export function getLiveExamKey(exam) {
  return exam.liveTestId != null || exam.id != null
    ? `live:${exam.liveTestId ?? exam.id}`
    : `test:${exam.testId}`;
}
