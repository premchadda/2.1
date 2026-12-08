import {
  getQuestionResponseType,
  isMultipleChoiceKey,
  normalizeBooleanResponse,
  normalizeScorerOption,
  resolveQuestionMarks,
  scoreQuestionAnswer,
} from "../../shared/utils/scoreAttempt.js";
import { getCorrectOption } from "../tests/test.helpers.js";
import {
  getQuestionCorrectOptionIds,
  getQuestionOptionIds,
  getQuestionOptions,
} from "../questions/questionOptionIdentity.js";

export const attemptQuestionId = (attemptId, position) =>
  `live:${attemptId}:${position}`;

export const liveError = (message, code, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode, code });

export const getAnswer = (entry) =>
  Object.hasOwn(entry, "selectedOption") ? entry.selectedOption : entry.answer;

const optionLabel = (option) =>
  typeof option === "object" && option !== null
    ? (option.text ?? option.en ?? option.label ?? option.value)
    : option;

const normalizeOptionId = (question, value, legacy) => {
  const ids = getQuestionOptionIds(question);
  if (typeof value === "string" && ids.includes(value)) return value;
  if (!legacy) return undefined;
  // Pre-rollout UI sent labels for MCQ and positions for MSQ.
  if (typeof value === "string") {
    const options = getQuestionOptions(question);
    const label = value.trim().toLowerCase();
    const matches = options.flatMap((option, index) =>
      String(optionLabel(option)).trim().toLowerCase() === label ? [index] : [],
    );
    if (matches.length === 1) return ids[matches[0]];
    if (matches.length > 1) return undefined;
  }
  const position = normalizeScorerOption(value);
  return Number.isInteger(position) ? ids[position] : undefined;
};

/** Keep exactly the normalized response used to grade, including clear tombstones. */
export const normalizeLiveAnswer = (question, value, legacy = false) => {
  if (value == null || value === "" || (legacy && value === -1)) return null;
  switch (getQuestionResponseType(question)) {
    case "choice": {
      if (Array.isArray(value)) {
        if (!isMultipleChoiceKey(question)) return undefined;
        if (!value.length) return null;
        const ids = value.map((v) => normalizeOptionId(question, v, legacy));
        return ids.some((id) => id === undefined)
          ? undefined
          : [...new Set(ids)];
      }
      const id = normalizeOptionId(question, value, legacy);
      if (id === undefined) return undefined;
      return isMultipleChoiceKey(question) ? [id] : id;
    }
    case "boolean": {
      const normalized = normalizeBooleanResponse(value);
      return normalized === null ? undefined : normalized;
    }
    default:
      return (typeof value === "number" && Number.isFinite(value)) ||
        (typeof value === "string" && value.length <= 4000)
        ? value
        : undefined;
  }
};

export const isAnswerVersion = (value) =>
  Number.isSafeInteger(value) && value > 0;

const resolveQuestionId = (questions, id) => {
  const matches = questions.flatMap((question, index) =>
    String(question.id) === String(id) ? [index] : [],
  );
  return matches.length === 1 ? matches[0] : -1;
};

export const answerPosition = (attemptId, key) => {
  if (typeof key !== "string") return -1;
  const bits = /^live:(\d+):(0|[1-9]\d*)$/.exec(key);
  const position = bits ? Number(bits[2]) : -1;
  return bits && bits[1] === String(attemptId) && Number.isSafeInteger(position)
    ? position
    : -1;
};

/** Normalize wire formats into a Map keyed by canonical attempt placements. */
export const normalizeLiveAnswers = (
  attemptId,
  questions,
  payload,
  { legacy = false, ignoreInvalid = false } = {},
) => {
  const invalid = () => {
    if (!ignoreInvalid) {
      throw liveError(
        "An answer does not match this attempt question",
        "INVALID_ATTEMPT_ANSWER",
        400,
      );
    }
  };
  if (!payload || typeof payload !== "object") {
    invalid();
    return new Map();
  }

  const entries = Array.isArray(payload)
    ? legacy
      ? payload.map((entry) => {
          if (!entry || typeof entry !== "object") return [-1, undefined, true];
          return [
            entry.attemptQuestionId
              ? answerPosition(attemptId, entry.attemptQuestionId)
              : entry.questionIndex != null
                ? Number(entry.questionIndex)
                : resolveQuestionId(questions, entry.questionId),
            getAnswer(entry),
            !entry.attemptQuestionId,
          ];
        })
      : [[-1, undefined, false]]
    : (() => {
        const wireEntries = Object.entries(payload);
        const oldKeys = wireEntries
          .map(([id]) => id)
          .filter((id) => !id.startsWith("live:"));
        const useIndex = oldKeys.every(
          (id) => /^(0|[1-9]\d*)$/.test(id) && Number(id) < questions.length,
        );
        return wireEntries.map(([id, value]) => {
          const oldKey = legacy && !id.startsWith("live:");
          return [
            oldKey
              ? useIndex
                ? Number(id)
                : resolveQuestionId(questions, id)
              : answerPosition(attemptId, id),
            value,
            oldKey,
          ];
        });
      })();

  const normalized = new Map();
  for (const [index, value, oldKey] of entries) {
    if (!Number.isInteger(index) || !questions[index] || value === undefined) {
      invalid();
      continue;
    }
    const answer = normalizeLiveAnswer(questions[index], value, oldKey);
    if (answer === undefined) {
      invalid();
      continue;
    }
    normalized.set(attemptQuestionId(attemptId, index), answer);
  }
  return normalized;
};

export const scoreLiveResponse = (question, answer) => {
  const choice = getQuestionResponseType(question) === "choice";
  const selectedOptionIds =
    choice && answer != null
      ? Array.isArray(answer)
        ? answer
        : [answer]
      : undefined;
  const optionIds = choice ? getQuestionOptionIds(question) : [];
  const selectedOption = selectedOptionIds
    ? Array.isArray(answer)
      ? selectedOptionIds.map((id) => optionIds.indexOf(id))
      : optionIds.indexOf(answer)
    : answer;
  return scoreQuestionAnswer({
    question,
    selectedOption,
    ...(choice
      ? {
          selectedOptionIds,
          correctOptionIds: getQuestionCorrectOptionIds(question),
        }
      : {}),
    correctOption: getCorrectOption(question),
    ...resolveQuestionMarks(question),
  });
};
