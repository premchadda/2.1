export function normalizeQuestionType(value) {
  const type = String(value ?? "")
    .toLowerCase()
    .trim()
    .replaceAll("_", "-");
  switch (type) {
    case "msq":
    case "multi-correct":
    case "multiple-correct":
    case "multiple-select":
      return "msq";
    case "numeric":
    case "numerical":
    case "integer":
      return "numeric";
    case "descriptive":
    case "subjective":
      return "descriptive";
    case "true-false":
    case "boolean":
      return "true-false";
    default:
      return "mcq";
  }
}

export function getAttemptQuestionType(question) {
  const primary = question?.questionType ?? question?.question_type;
  const legacy = normalizeQuestionType(question?.type);
  const type = normalizeQuestionType(primary);
  return type === "mcq" && legacy !== "mcq" ? legacy : type;
}

export function normalizeBooleanAnswer(value) {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return null;
}

export function isAttemptAnswerBlank(question, value) {
  if (
    value == null ||
    value === "" ||
    (Array.isArray(value) && value.length === 0)
  )
    return true;
  const type = getAttemptQuestionType(question);
  return (
    ["mcq", "msq", "true-false"].includes(type) &&
    (value === -1 || value === "-1")
  );
}

export function matchesTypedAnswer(question, selected, correct) {
  const type = getAttemptQuestionType(question);
  if (!["numeric", "descriptive", "true-false"].includes(type)) return null;
  const options = question?.options;
  if (
    type === "true-false" &&
    [options, options?.en, options?.hi].some(
      (list) => Array.isArray(list) && list.length,
    )
  )
    return null;
  if (
    isAttemptAnswerBlank(question, selected) ||
    isAttemptAnswerBlank(question, correct)
  )
    return false;

  if (type === "numeric") {
    const decimal = /^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/;
    return (
      decimal.test(String(selected).trim()) &&
      decimal.test(String(correct).trim()) &&
      Number.isFinite(Number(selected)) &&
      Number(selected) === Number(correct)
    );
  }
  if (type === "true-false") {
    const answer = normalizeBooleanAnswer(selected);
    return answer !== null && answer === normalizeBooleanAnswer(correct);
  }
  const selectedText = String(selected).trim().normalize("NFC");
  const correctText = String(correct).trim().normalize("NFC");
  return selectedText === correctText;
}

// Keep the numeric selection for old servers and use option IDs when supplied.
export function serializeAttemptAnswers(questions, answers) {
  return questions.flatMap((question, index) => {
    const selectedOption = answers[index];
    if (isAttemptAnswerBlank(question, selectedOption)) return [];
    const answer = {
      questionId: question.id || question._id,
      questionIndex: index,
      selectedOption,
    };
    if (!Array.isArray(question.optionIds)) return [answer];
    const type = getAttemptQuestionType(question);
    if (
      ["mcq", "true-false"].includes(type) &&
      Number.isInteger(selectedOption)
    ) {
      const id = question.optionIds[selectedOption];
      if (typeof id === "string" && id) answer.selectedOptionId = id;
    } else if (type === "msq" && Array.isArray(selectedOption)) {
      const ids = selectedOption.map((position) =>
        Number.isInteger(position) ? question.optionIds[position] : undefined,
      );
      if (ids.every((id) => typeof id === "string" && id))
        answer.selectedOptionIds = ids;
    }
    return [answer];
  });
}
