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

function isChoiceSentinelBlank(value) {
  if (value === -1 || value === -2) return true;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "-1" || trimmed === "-2";
  }
  return false;
}

function toOptionPosition(value) {
  if (Number.isInteger(value) && value >= 0) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
    }
  }
  return null;
}

// Multiple-select keyboard and checkbox actions must share one toggle rule.
export function getMsqOptionIndexes(value) {
  const values = Array.isArray(value) ? value : [value];
  return [
    ...new Set(values.map(toOptionPosition).filter((index) => index !== null)),
  ];
}

export function toggleMsqOption(value, index) {
  const selected = getMsqOptionIndexes(value);
  return selected.includes(index)
    ? selected.filter((entry) => entry !== index)
    : [...selected, index];
}

export function isAttemptAnswerBlank(question, value) {
  if (value == null) return true;
  if (typeof value === "string" && value.trim() === "") return true;
  const type = getAttemptQuestionType(question);
  const isChoiceType = ["mcq", "msq", "true-false"].includes(type);
  if (Array.isArray(value)) {
    if (value.length === 0) return true;
    return value.every((item) => {
      if (item == null) return true;
      if (typeof item === "string" && item.trim() === "") return true;
      return isChoiceType && isChoiceSentinelBlank(item);
    });
  }
  return isChoiceType && isChoiceSentinelBlank(value);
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
    const numericPattern =
      /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
    const selectedStr = String(selected).trim();
    const correctStr = String(correct).trim();
    if (!numericPattern.test(selectedStr) || !numericPattern.test(correctStr)) {
      return false;
    }
    const selectedNum = Number(selectedStr);
    const correctNum = Number(correctStr);
    if (!Number.isFinite(selectedNum) || !Number.isFinite(correctNum)) {
      return false;
    }
    const scale = Math.max(1, Math.abs(selectedNum), Math.abs(correctNum));
    return Math.abs(selectedNum - correctNum) <= 1e-9 * scale;
  }
  if (type === "true-false") {
    const answer = normalizeBooleanAnswer(selected);
    return answer !== null && answer === normalizeBooleanAnswer(correct);
  }
  const selectedText = String(selected)
    .trim()
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .toLowerCase();
  const correctText = String(correct)
    .trim()
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .toLowerCase();
  return selectedText === correctText;
}

// Keep the numeric selection for old servers and use option IDs when supplied.
export function serializeAttemptAnswers(
  questions,
  answers,
  questionTimers = {},
  { preferInternalId = false } = {},
) {
  const hasTimers = questionTimers && typeof questionTimers === "object";
  return questions.flatMap((question, index) => {
    const selectedOption = answers[index];
    if (isAttemptAnswerBlank(question, selectedOption)) return [];
    const answer = {
      questionId:
        preferInternalId &&
        Number.isSafeInteger(question._id) &&
        question._id > 0
          ? question._id
          : question.id || question._id,
      questionIndex: index,
      selectedOption,
    };
    if (hasTimers) {
      const rawTime = questionTimers[index];
      if (rawTime !== undefined && rawTime !== null && rawTime !== "") {
        const numericTime = Number(rawTime);
        if (Number.isFinite(numericTime) && numericTime >= 0) {
          answer.timeSpent = Math.round(numericTime);
        }
      }
    }
    if (!Array.isArray(question.optionIds)) return [answer];
    const type = getAttemptQuestionType(question);
    if (["mcq", "true-false"].includes(type)) {
      const position = toOptionPosition(selectedOption);
      if (position !== null) {
        const id = question.optionIds[position];
        if (typeof id === "string" && id) answer.selectedOptionId = id;
      }
    } else if (type === "msq" && Array.isArray(selectedOption)) {
      const ids = selectedOption.map((entry) => {
        const position = toOptionPosition(entry);
        return position !== null ? question.optionIds[position] : undefined;
      });
      if (ids.every((id) => typeof id === "string" && id))
        answer.selectedOptionIds = ids;
    }
    return [answer];
  });
}
