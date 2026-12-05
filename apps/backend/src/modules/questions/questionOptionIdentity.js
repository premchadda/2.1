import { createHash, randomUUID } from "node:crypto";
import {
  getStoredResponseKey,
  normalizeScorerOption,
} from "../../shared/utils/scoreAttempt.js";

export const getQuestionOptions = (question) => {
  if (Array.isArray(question?.options)) return question.options;
  if (Array.isArray(question?.options?.en)) return question.options.en;
  return [];
};

export const sanitizeOptions = (options) => {
  if (!Array.isArray(options)) return options;
  return options.map((option) => {
    if (!option || typeof option !== "object" || Array.isArray(option)) {
      return option;
    }

    const { isCorrect, is_correct, correct, ...safeOption } = option;
    return safeOption;
  });
};

const getDisplayedOptions = (question) => {
  const options = getQuestionOptions(question);
  const hi = question.optionsHi ?? question.options_hi;
  return sanitizeOptions(
    options.length ? options : Array.isArray(hi) ? hi : [],
  );
};

export const getQuestionSourceIdentity = (question) => {
  const source = question.sourceConfig ?? question.source_config;
  return source?.officialPaperId && source?.officialQuestionId
    ? [source.officialPaperId, source.officialQuestionId]
    : [
        question.publicId ??
          question.public_id ??
          (question._id || question.id),
      ];
};

const validIds = (ids, size) =>
  Array.isArray(ids) &&
  ids.length === size &&
  ids.every(
    (id) => typeof id === "string" && id.length > 0 && id.length <= 128,
  ) &&
  new Set(ids).size === ids.length;

export const getStoredQuestionOptionIds = (question) => {
  const source = question.sourceConfig ?? question.source_config;
  const identity = source?.questionOptionIdentity;
  if (identity?.version !== 1) return null;
  return validIds(identity.ids, getDisplayedOptions(question).length)
    ? identity.ids
    : null;
};

export const getQuestionOptionIds = (question) => {
  const displayed = getDisplayedOptions(question);
  const persistedIds = question.optionIds ?? question.option_ids;
  if (validIds(persistedIds, displayed.length)) return persistedIds;
  const storedIds = getStoredQuestionOptionIds(question);
  if (storedIds) return storedIds;

  // Keep the existing content-derived IDs for questions that predate editing support.
  const questionIdentity = getQuestionSourceIdentity(question);
  const repeated = new Map();
  return displayed.map((option) => {
    const content = JSON.stringify(option);
    const occurrence = repeated.get(content) ?? 0;
    repeated.set(content, occurrence + 1);
    return createHash("sha256")
      .update(JSON.stringify([questionIdentity, content, occurrence]))
      .digest("hex");
  });
};

const validAnswerIds = (ids, optionIds) =>
  Array.isArray(ids) &&
  ids.length > 0 &&
  ids.length <= optionIds.length &&
  ids.every((id) => typeof id === "string" && optionIds.includes(id)) &&
  new Set(ids).size === ids.length;

// Identity of the correct option(s). The index-based answer key remains the
// legacy fallback; whenever identities are available they are authoritative.
export const getQuestionCorrectOptionIds = (question) => {
  const optionIds = getQuestionOptionIds(question);
  if (!optionIds.length) return [];

  const persisted = question.correctOptionIds ?? question.correct_option_ids;
  if (validAnswerIds(persisted, optionIds)) return persisted;

  const source = question.sourceConfig ?? question.source_config;
  const stored =
    source?.questionAnswerIdentity?.ids ?? source?.correctOptionIds;
  if (validAnswerIds(stored, optionIds)) return stored;

  const rawId = question.correctOptionId ?? question.correct_option_id;
  const rawIds = Array.isArray(rawId) ? rawId : rawId != null ? [rawId] : [];
  if (validAnswerIds(rawIds, optionIds)) return rawIds;

  const answer = normalizeScorerOption(
    getStoredResponseKey(question) ??
      question.correctOption ??
      question.correct_option ??
      question.correctAnswer ??
      question.correct_answer ??
      question.correct,
  );
  const positions = Array.isArray(answer) ? answer : [answer];
  if (
    !positions.length ||
    !positions.every((index) => Number.isInteger(index) && optionIds[index])
  ) {
    return [];
  }
  return positions.map((index) => optionIds[index]);
};

// Validate an explicitly submitted answer identity against the saved options.
export const reconcileQuestionAnswerIds = (next, submittedIds) => {
  const optionIds = getQuestionOptionIds(next);
  if (!optionIds.length) return { ids: [] };
  if (submittedIds === undefined) {
    return { ids: getQuestionCorrectOptionIds(next) };
  }
  if (!validAnswerIds(submittedIds, optionIds)) {
    return { error: "Answer option IDs must match the saved options" };
  }
  return { ids: submittedIds };
};

export function reconcileQuestionOptionIds(previous, next, submittedIds) {
  const before = getDisplayedOptions(previous);
  const after = getDisplayedOptions(next);
  const priorIds = getQuestionOptionIds(previous);

  if (submittedIds !== undefined) {
    const reused = Array.isArray(submittedIds)
      ? submittedIds.filter((id) => id !== null)
      : [];
    if (
      !Array.isArray(submittedIds) ||
      submittedIds.length !== after.length ||
      reused.some((id) => !priorIds.includes(id)) ||
      new Set(reused).size !== reused.length
    ) {
      return {
        error:
          "Option IDs must match the saved options or be null for new options",
      };
    }
    return { ids: submittedIds.map((id) => id ?? randomUUID()) };
  }

  const previousIndices = new Map();
  for (const [index, option] of before.entries()) {
    const content = JSON.stringify(option);
    if (!previousIndices.has(content)) previousIndices.set(content, []);
    previousIndices.get(content).push(index);
  }
  const matched = new Set();
  const ids = after.map((option) => {
    const index = previousIndices.get(JSON.stringify(option))?.shift();
    if (index === undefined) return null;
    matched.add(index);
    return priorIds[index];
  });
  // Legacy forms do not send IDs. Preserve a single in-place wording edit
  // when the surrounding choices establish which option was edited.
  if (before.length === after.length && matched.size === after.length - 1) {
    const index = ids.indexOf(null);
    if (!matched.has(index)) ids[index] = priorIds[index];
  }
  return { ids: ids.map((id) => id ?? randomUUID()) };
}
