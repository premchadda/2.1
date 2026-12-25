import {
  getQuestionResponseType,
  normalizeScorerOption,
  scoreQuestionAnswer,
} from "../../shared/utils/scoreAttempt.js";

const field = (row, camel, snake) => row?.[camel] ?? row?.[snake];
const identity = (id) =>
  id == null ||
  !["string", "number"].includes(typeof id) ||
  String(id).trim() === ""
    ? null
    : String(id).trim().toLowerCase();
const numeric = (value) =>
  value == null ||
  value === "" ||
  typeof value === "boolean" ||
  !Number.isFinite(Number(value))
    ? null
    : Number(value);
const optionIds = (entry) =>
  entry.selectedOptionIds ??
  entry.selected_option_ids ??
  (typeof field(entry, "selectedOptionId", "selected_option_id") === "string"
    ? [field(entry, "selectedOptionId", "selected_option_id")]
    : undefined);
const valuePresent = (value) =>
  value !== undefined && value !== null && value !== "";
const selectedValue = (entry) =>
  entry.selectedOption ??
  entry.selected_option ??
  entry.answer ??
  entry.metadata?.responseValue ??
  null;
const questionId = (entry) =>
  field(entry, "questionId", "question_id") ??
  entry?.metadata?.originalQuestionId;
const skipFlag = (entry) =>
  entry.isUnattempted ??
  entry.is_unattempted ??
  entry.isSkipped ??
  entry.is_skipped;
const recordedTime = (entry) => {
  const n = numeric(
    entry.timeSpent ??
      entry.time_spent ??
      entry.timeTakenSec ??
      entry.time_taken_sec ??
      entry.timeSpentSeconds ??
      entry.time_spent_seconds ??
      entry.timeTaken ??
      entry.time_taken,
  );
  return n != null && n >= 0 ? n : null;
};

const snapshotQuestion = (row) => {
  const meta = row?.metadata ?? {};
  return {
    id: questionId(row) ?? meta.sourceQuestionId,
    questionType: field(row, "questionType", "question_type"),
    section: row?.section,
    options: row?.options,
    answerKey:
      Number(meta.snapshotFormat) === 2
        ? meta.answerKey
        : Array.isArray(row?.options) &&
            row.options.length > 0 &&
            Number.isInteger(
              Number(field(row, "correctAnswer", "correct_answer")),
            ) &&
            field(row, "correctAnswer", "correct_answer") != null &&
            Number(field(row, "correctAnswer", "correct_answer")) >= 0 &&
            Number(field(row, "correctAnswer", "correct_answer")) <
              row.options.length
          ? field(row, "correctAnswer", "correct_answer")
          : undefined,
    answerOptionIds: meta.answerOptionIds,
    marks: row?.marks,
    negativeMarks: field(row, "negativeMarks", "negative_marks"),
    metadata: meta,
  };
};

const rawRecords = (value) => {
  if (Array.isArray(value))
    return value.filter((entry) => entry && typeof entry === "object");
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, entry]) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? [{ ...entry, questionId: questionId(entry) ?? key }]
      : [{ questionId: key, selectedOption: entry }],
  );
};

const classify = (entry, snapshot) => {
  const selected = selectedValue(entry);
  const ids = optionIds(entry);
  const explicitSkip = skipFlag(entry);
  const correct = field(entry, "isCorrect", "is_correct");
  const wrong = field(entry, "isWrong", "is_wrong");
  const marks = numeric(
    entry.marksObtained ??
      entry.marks_obtained ??
      entry.marks ??
      entry.metadata?.awardedMarks,
  );
  const question = snapshot ? snapshotQuestion(snapshot) : null;
  const type = question ? getQuestionResponseType(question) : null;
  // -1 is a skip sentinel for MCQ; for numeric/free text it may be an answer.
  // Prefer recorded flags whenever the historical response type is unknown.
  const selectedPresent =
    (Array.isArray(ids) && ids.length > 0) ||
    (Array.isArray(selected)
      ? selected.length > 0
      : valuePresent(selected) &&
        !(
          (type === "choice" || type == null) &&
          String(selected).trim() === "-1"
        ));
  if (
    explicitSkip === true &&
    correct !== true &&
    wrong !== true &&
    !(marks != null && marks !== 0)
  )
    return { outcome: "unattempted", marks, strength: 2 };
  if (explicitSkip === true || (correct === true && wrong === true))
    return { outcome: "unknown", marks, strength: 2 };
  if (correct === true || (wrong === false && marks > 0))
    return { outcome: "correct", marks, strength: 2 };
  if (
    wrong === true ||
    marks < 0 ||
    (correct === false &&
      wrong !== false &&
      (selectedPresent || explicitSkip === false))
  )
    return { outcome: "wrong", marks, strength: 2 };
  if (marks > 0) return { outcome: "correct", marks, strength: 2 };
  if (!selectedPresent) {
    // Missing selection is not evidence of a skip. An explicitly null/empty
    // selection or the known choice sentinel is, unless contradicted by flags.
    const hasSelection = [
      "selectedOption",
      "selected_option",
      "answer",
      "selectedOptionIds",
      "selected_option_ids",
    ].some((key) => Object.hasOwn(entry, key));
    if (
      explicitSkip !== false &&
      hasSelection &&
      !(type == null && String(selected).trim() === "-1")
    )
      return { outcome: "unattempted", marks, strength: 1 };
    return { outcome: "unknown", marks };
  }
  if (
    !question ||
    (Number(question.metadata.snapshotFormat) !== 2 && type !== "choice")
  )
    return { outcome: "unknown", marks };
  // Format-2 snapshots pin the actual response key (including zero, arrays,
  // numeric strings, boolean false), never the INTEGER compatibility column.
  if (!valuePresent(question.answerKey) && !question.answerOptionIds?.length)
    return { outcome: "unknown", marks };
  if (
    type === "choice" &&
    !normalizeScorerOption(question.answerKey) &&
    normalizeScorerOption(question.answerKey) !== 0 &&
    !(ids?.length && question.answerOptionIds?.length)
  )
    return { outcome: "unknown", marks };
  // Partial subset credit differs by historical submission engine. Only infer
  // exact matches and unambiguously wrong selections unless a flag was stored.
  const full = scoreQuestionAnswer({
    question,
    selectedOption: selected,
    correctOption: question.answerKey,
    selectedOptionIds: ids,
    correctOptionIds: question.answerOptionIds,
    allowPartial: false,
  });
  const partial = scoreQuestionAnswer({
    question,
    selectedOption: selected,
    correctOption: question.answerKey,
    selectedOptionIds: ids,
    correctOptionIds: question.answerOptionIds,
    allowPartial: true,
  });
  if (full.unattempted || full.isCorrect !== partial.isCorrect)
    return { outcome: "unknown", marks };
  return { outcome: full.isCorrect ? "correct" : "wrong", marks, strength: 1 };
};

/** Reconcile only same-attempt, same-question evidence. Bank keys are never consulted. */
export function evaluateHistoricalAnswers(attempt, questionMap, evidence = {}) {
  const attemptId = identity(attempt.id ?? attempt._id);
  const snapshots = (evidence.snapshots ?? []).filter(
    (row) => identity(field(row, "attemptId", "attempt_id")) === attemptId,
  );
  const snapshotById = new Map(snapshots.map((row) => [identity(row.id), row]));
  const snapshotByQuestion = new Map();
  const snapshotByIndex = new Map();
  for (const row of snapshots) {
    const qid = identity(snapshotQuestion(row).id);
    if (qid != null) snapshotByQuestion.set(qid, row);
    const index = field(row, "orderIndex", "order_index");
    if (index != null) snapshotByIndex.set(String(index), row);
  }
  const records = new Map();
  // JSON grading records have higher precedence than the normalized table's
  // historical default flag values. Only fill missing fields by identity.
  const sources = [
    (evidence.answers ?? []).filter(
      (row) =>
        identity(field(row, "attemptId", "attempt_id")) === attemptId &&
        !(
          skipFlag(row) === true &&
          valuePresent(selectedValue(row)) &&
          String(selectedValue(row)) !== "-1"
        ),
    ),
    rawRecords(attempt.answers),
    rawRecords(attempt.questionResults ?? attempt.question_results),
  ];
  for (const source of sources) {
    const seen = new Set();
    for (const entry of source) {
      if (!entry || typeof entry !== "object") continue;
      const explicitAttempt = field(entry, "attemptId", "attempt_id");
      if (explicitAttempt != null && identity(explicitAttempt) !== attemptId)
        continue;
      let qid = identity(questionId(entry));
      const pinnedId =
        entry.snapshotId ?? entry.snapshot_id ?? entry.metadata?.snapshotId;
      const indexed = entry.questionIndex ?? entry.question_index;
      const snapshot =
        pinnedId != null
          ? snapshotById.get(identity(pinnedId))
          : qid != null
            ? snapshotByQuestion.get(qid)
            : indexed != null
              ? snapshotByIndex.get(String(indexed))
              : null;
      if (pinnedId != null && !snapshot && qid == null) continue;
      const pinnedQid = snapshot
        ? identity(snapshotQuestion(snapshot).id)
        : null;
      if (qid != null && pinnedQid != null && qid !== pinnedQid) continue;
      qid ??= pinnedQid;
      if (qid == null || seen.has(qid)) continue;
      seen.add(qid);
      const previous = records.get(qid);
      // Keep each source's outcome as a unit; lower-priority defaults may not
      // override explicit marks/flags/selection in a later authoritative record.
      const classified = classify(entry, snapshot);
      const chosen =
        (classified.strength ?? 0) >= (previous?.strength ?? 0)
          ? classified
          : previous;
      records.set(qid, {
        outcome: chosen.outcome,
        strength: chosen.strength,
        marks: classified.marks ?? previous?.marks ?? null,
        timeSpentSeconds:
          recordedTime(entry) ?? previous?.timeSpentSeconds ?? null,
        snapshot: snapshot ?? previous?.snapshot,
      });
    }
  }
  const rows = [];
  for (const [qid, entry] of records) {
    const bank = questionMap.get(qid);
    const pin = entry.snapshot ? snapshotQuestion(entry.snapshot) : null;
    if (!bank && !pin) continue;
    // A pin establishes historical placement even after bank deletion; revision
    // queues must only reference an extant question.
    const topic =
      pin?.metadata?.topic ||
      bank?.topic ||
      pin?.section ||
      bank?.section ||
      bank?.subject ||
      "General";
    const subject =
      pin?.metadata?.subject ||
      bank?.subject ||
      pin?.section ||
      bank?.section ||
      "General";
    rows.push({
      questionId: bank?.id ?? bank?._id ?? pin.id,
      testId: field(attempt, "testId", "test_id"),
      topic,
      subject,
      attempted: ["correct", "wrong"].includes(entry.outcome),
      isCorrect: entry.outcome === "correct",
      isWrong: entry.outcome === "wrong",
      isUnattempted: entry.outcome === "unattempted",
      unknown: entry.outcome === "unknown",
      marks: entry.marks,
      timeSpentSeconds: entry.timeSpentSeconds,
      availableForRevision: Boolean(bank),
    });
  }
  return rows;
}
