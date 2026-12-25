// Only exact bank IDs accepted by the practice entry API. Never substitute the
// question's position in an attempt, which is not a question identifier.
const UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const questionPublic = new RegExp(`^(?:qst_)?${UUID}$`);
const attemptPublic = new RegExp(`^(?:att_)?${UUID}$`);
const positiveInt32 = (value) =>
  /^[1-9]\d*$/.test(value) &&
  Number.isInteger(Number(value)) &&
  Number(value) <= 2147483647;
export function sourceQuestionId(question) {
  for (const candidate of [
    question?._id,
    question?.questionId,
    question?.id,
    question?.public_id,
  ]) {
    const value =
      typeof candidate === "number" || typeof candidate === "string"
        ? String(candidate)
        : "";
    if (positiveInt32(value) || questionPublic.test(value)) return value;
  }
  return null;
}

const validAttempt = (attempt) =>
  (typeof attempt === "number" || typeof attempt === "string") &&
  (positiveInt32(String(attempt)) || attemptPublic.test(String(attempt)));

export function similarPracticeHref(question, attemptId) {
  const questionId = sourceQuestionId(question);
  // Result/review actions require the precise completed source attempt; the
  // protected backend checks ownership and matching pinned snapshot.
  if (!questionId || !validAttempt(attemptId)) return null;
  return (
    "/practice?" +
    new URLSearchParams({
      mode: "similar",
      questionId,
      sourceAttemptId: String(attemptId),
    }).toString()
  );
}

export function parseSimilarPractice(params) {
  const modes = params.getAll("mode");
  const ids = params.getAll("questionId");
  const attempts = params.getAll("sourceAttemptId");
  if (!modes.includes("similar") && !(modes.includes("custom") && ids.length))
    return null;
  if (
    modes.length !== 1 ||
    ids.length !== 1 ||
    !sourceQuestionId({ id: ids[0] }) ||
    attempts.length > 1 ||
    (attempts.length && !validAttempt(attempts[0]))
  ) {
    return { error: "This related-practice link is invalid." };
  }
  return {
    mode: "similar",
    questionId: ids[0],
    ...(attempts.length ? { sourceAttemptId: attempts[0] } : {}),
    targetCount: 20,
    difficulty: "mixed",
  };
}
