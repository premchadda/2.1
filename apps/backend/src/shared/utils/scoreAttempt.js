/**
 * Single source of truth for MCQ / MSQ scoring (SSC-style defaults).
 * Positive marks default: 2
 * Negative marks default: 0.5 when positive === 2, else 25% of positive.
 */

export function normalizeScorerOption(value) {
  if (value === null || value === undefined) return null;

  if (Array.isArray(value)) {
    const normalized = value
      .map(normalizeScorerOption)
      .filter((v) => v !== null && v !== undefined);
    const unique = Array.from(new Set(normalized.flat())).sort((a, b) =>
      typeof a === "number" && typeof b === "number"
        ? a - b
        : String(a).localeCompare(String(b)),
    );
    return unique.length > 0 ? unique : null;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value === -1 ? null : value;
  }

  const str = String(value).trim();
  if (str === "" || str === "-1") return null;

  // Handle JSON array representation e.g. "[0, 2]" or '["A", "C"]'
  if (str.startsWith("[") && str.endsWith("]")) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return normalizeScorerOption(parsed);
      }
    } catch {
      // Ignore malformed JSON strings; fallback to other parsing strategies below
    }
  }

  // Handle comma-separated list e.g. "A, C" or "0, 2"
  if (str.includes(",")) {
    const parts = str
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1) {
      return normalizeScorerOption(parts);
    }
  }

  if (/^[A-Za-z]$/.test(str)) {
    return str.toUpperCase().charCodeAt(0) - 65;
  }

  if (/^-?[0-9]+$/.test(str)) {
    const num = Number(str);
    return num === -1 ? null : num;
  }

  return null;
}

export function resolveQuestionMarks(question, testDefaults = {}) {
  const positive = Number(
    question?.junctionMarks ??
      question?.junction_marks ??
      question?.marks ??
      question?.positiveMarks ??
      question?.positive_marks ??
      testDefaults?.marksPerQuestion ??
      testDefaults?.positiveMarks ??
      testDefaults?.positive_marks ??
      testDefaults?.marks ??
      2,
  );

  // `0` is a valid configuration: it means negative marking is disabled.
  // Using nullish coalescing `??` prevents 0 from being overridden by fallbacks.
  const configuredNegative =
    question?.negativeMarks ??
    question?.negative_marks ??
    question?.junctionNegMarks ??
    question?.junction_neg_marks ??
    testDefaults?.negativeMarking ??
    testDefaults?.negativeMarks ??
    testDefaults?.negative_marks;

  const negative =
    configuredNegative !== undefined &&
    configuredNegative !== null &&
    configuredNegative !== ""
      ? Math.max(0, Number(configuredNegative))
      : positive === 2
        ? 0.5
        : positive === 1
          ? 0.33
          : Number((positive * 0.25).toFixed(2));

  return { positive, negative };
}

const normalizeIdList = (ids) =>
  Array.isArray(ids)
    ? Array.from(
        new Set(
          ids.filter((id) => typeof id === "string" && id.trim().length > 0),
        ),
      ).sort()
    : [];

const scoreChoiceSets = (
  selArr,
  corArr,
  { positive = 2, negative = 0.5, allowPartial = false } = {},
) => {
  const corSet = new Set(corArr);

  // Exact match (all correct options chosen, no wrong options)
  if (selArr.length === corArr.length && selArr.every((v) => corSet.has(v))) {
    return {
      delta: positive,
      correct: 1,
      wrong: 0,
      unattempted: 0,
      isCorrect: true,
      isWrong: false,
    };
  }

  // Check if any wrong options were selected
  if (selArr.some((v) => !corSet.has(v))) {
    return {
      delta: negative === 0 ? 0 : -negative,
      correct: 0,
      wrong: 1,
      unattempted: 0,
      isCorrect: false,
      isWrong: true,
    };
  }

  // Partial correctness (subset of correct options, zero wrong options)
  if (allowPartial && corArr.length > 0) {
    return {
      delta: Number(((selArr.length / corArr.length) * positive).toFixed(2)),
      correct: 1,
      wrong: 0,
      unattempted: 0,
      isCorrect: true,
      isWrong: false,
      isPartial: true,
    };
  }

  // Incomplete without partial credit enabled: counts as wrong with penalty
  return {
    delta: negative === 0 ? 0 : -negative,
    correct: 0,
    wrong: 1,
    unattempted: 0,
    isCorrect: false,
    isWrong: true,
  };
};

export function scoreMcqAnswer({
  selectedOption,
  correctOption,
  selectedOptionIds,
  correctOptionIds,
  positive = 2,
  negative = 0.5,
  allowPartial = false,
}) {
  const normSelectedIds = normalizeIdList(selectedOptionIds);
  const normCorrectIds = normalizeIdList(correctOptionIds);
  if (normSelectedIds.length && normCorrectIds.length) {
    return scoreChoiceSets(normSelectedIds, normCorrectIds, {
      positive,
      negative,
      allowPartial,
    });
  }

  const normSelected = normalizeScorerOption(selectedOption);
  const normCorrect = normalizeScorerOption(correctOption);

  if (normSelected === null) {
    return {
      delta: 0,
      correct: 0,
      wrong: 0,
      unattempted: 1,
      isCorrect: false,
      isWrong: false,
    };
  }

  const isSelectedArray = Array.isArray(normSelected);
  const isCorrectArray = Array.isArray(normCorrect);

  if (isSelectedArray || isCorrectArray) {
    const selArr = isSelectedArray ? normSelected : [normSelected];
    const corArr = isCorrectArray ? normCorrect : [normCorrect];
    return scoreChoiceSets(selArr, corArr, {
      positive,
      negative,
      allowPartial,
    });
  }

  // Single MCQ comparison
  if (normCorrect !== null && normSelected === normCorrect) {
    return {
      delta: positive,
      correct: 1,
      wrong: 0,
      unattempted: 0,
      isCorrect: true,
      isWrong: false,
    };
  }

  return {
    delta: negative === 0 ? 0 : -negative,
    correct: 0,
    wrong: 1,
    unattempted: 0,
    isCorrect: false,
    isWrong: true,
  };
}

export const getQuestionType = (question = {}) => {
  const primary = String(question.questionType ?? question.question_type ?? "")
    .trim()
    .toLowerCase();
  const legacy = String(question.type ?? "")
    .trim()
    .toLowerCase();
  if (
    ["", "mcq", "single_correct", "single-correct"].includes(primary) &&
    [
      "numeric",
      "numerical",
      "integer",
      "descriptive",
      "subjective",
      "msq",
      "multi_correct",
      "multiple_correct",
      "true_false",
      "true-false",
      "boolean",
    ].includes(legacy)
  ) {
    return legacy;
  }
  return primary || legacy || "single_correct";
};

export const getQuestionResponseType = (question = {}) => {
  const type = getQuestionType(question);
  if (["numeric", "numerical", "integer"].includes(type)) return "numeric";
  if (["descriptive", "subjective"].includes(type)) return "descriptive";
  if (
    ["true_false", "true-false", "boolean"].includes(type) &&
    ![
      question.options,
      question.options?.en,
      question.optionsHi,
      question.options_hi,
      ...Object.values(question.options_bilingual ?? {}),
    ].some((options) => Array.isArray(options) && options.length)
  )
    return "boolean";
  return "choice";
};

export const isMultipleChoiceKey = (question) =>
  ["msq", "multi_correct", "multiple_correct"].includes(
    getQuestionType(question),
  );

export const normalizeBooleanResponse = (value) => {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return null;
};

export const getStoredResponseKey = (question) => {
  const source = question?.sourceConfig ?? question?.source_config;
  return getQuestionResponseType(question ?? {}) === "choice" &&
    !isMultipleChoiceKey(question ?? {})
    ? undefined
    : source?.correctAnswerValue;
};

export function scoreQuestionAnswer({
  question,
  selectedOption,
  correctOption,
  selectedOptionIds,
  correctOptionIds,
  positive = 2,
  negative = 0.5,
  allowPartial,
}) {
  const type = getQuestionResponseType(question);
  if (type === "choice") {
    return scoreMcqAnswer({
      selectedOption,
      correctOption,
      selectedOptionIds,
      correctOptionIds,
      positive,
      negative,
      allowPartial,
    });
  }

  const text = (value) =>
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
      ? String(value).trim().normalize("NFC")
      : "";
  const selected =
    type === "boolean"
      ? normalizeBooleanResponse(selectedOption)
      : text(selectedOption);
  const key =
    type === "boolean"
      ? normalizeBooleanResponse(correctOption)
      : text(correctOption);
  if (selected === null || selected === "") {
    return {
      delta: 0,
      correct: 0,
      wrong: 0,
      unattempted: 1,
      isCorrect: false,
      isWrong: false,
    };
  }

  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const isCorrect =
    type === "numeric"
      ? decimal.test(selected) &&
        decimal.test(key) &&
        Number.isFinite(Number(selected)) &&
        Number(selected) === Number(key)
      : key !== "" && key !== null && selected === key;
  return {
    delta: isCorrect ? positive : negative === 0 ? 0 : -negative,
    correct: Number(isCorrect),
    wrong: Number(!isCorrect),
    unattempted: 0,
    isCorrect,
    isWrong: !isCorrect,
  };
}
