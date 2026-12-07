import { isSafeImageUrl } from "../../../../shared/lib/sanitizeHtml.js";

export function alignOptionTranslations(options, translations) {
  const aligned = options.map((_, index) => translations?.[index] ?? "");
  return aligned.some((translation) => String(translation).trim())
    ? aligned
    : [];
}

export const getChoiceOptionIds = (question) =>
  question.optionIds ?? question.option_ids;

export function getEditorAnswer(question) {
  const legacy =
    question.correctOption ??
    question.correct_option ??
    question.correctAnswer ??
    question.correct_answer ??
    question.correct ??
    question.answer ??
    null;

  if (question.type === "numeric" || question.type === "descriptive") {
    return legacy;
  }

  const optionIds = getChoiceOptionIds(question) ?? [];
  const persisted =
    question.correctOptionIds ??
    question.correct_option_ids ??
    question.correctOptionId ??
    question.correct_option_id;
  const answerIds = Array.isArray(persisted) ? persisted : [persisted];
  const matched = answerIds.map((id) =>
    id == null ? -1 : optionIds.indexOf(id),
  );
  if (matched.length && matched.every((index) => index >= 0)) {
    return question.type === "msq" ? matched : matched[0];
  }

  const positions = (Array.isArray(legacy) ? legacy : [legacy]).flatMap(
    (value) => {
      if (value == null || String(value).trim() === "") return [];
      const identityIndex = optionIds.indexOf(value);
      if (identityIndex >= 0) return [identityIndex];
      const index = Number(value);
      return Number.isInteger(index) && index >= 0 ? [index] : [];
    },
  );
  return question.type === "msq" ? positions : (positions[0] ?? null);
}

export function editOptionOrder(formData, order) {
  const ids = getChoiceOptionIds(formData);
  const mapSelection = (value) => {
    if (value == null || value === "") return -1;
    const index = Number(value);
    return Number.isInteger(index) && index >= 0 ? order.indexOf(index) : -1;
  };
  const correctOption = Array.isArray(formData.correctOption)
    ? formData.correctOption.map(mapSelection).filter((index) => index >= 0)
    : mapSelection(formData.correctOption);

  return {
    ...formData,
    options: order.map((index) => formData.options[index] ?? ""),
    optionsHi: order.map((index) => formData.optionsHi?.[index] ?? ""),
    ...(Array.isArray(ids) && {
      optionIds: order.map((index) => ids[index] ?? null),
    }),
    correctOption: correctOption === -1 ? null : correctOption,
  };
}

export function moveOption(options, fromIndex, toIndex) {
  const order = options.map((_, index) => index);
  if (toIndex < 0 || toIndex >= order.length) return order;
  const [moved] = order.splice(fromIndex, 1);
  order.splice(toIndex, 0, moved);
  return order;
}

export function validateQuestion({
  questionText,
  subject,
  subjectId,
  imageUrl,
  type,
  options,
  correctOption,
}) {
  if (!questionText?.trim()) {
    return { tab: "content", message: "Question text (English) is required" };
  }
  if (!String(subjectId ?? subject ?? "").trim()) {
    return { tab: "content", message: "Please select a subject" };
  }
  if (imageUrl && !isSafeImageUrl(imageUrl)) {
    return { tab: "metadata", message: "Enter a valid image URL" };
  }
  if (type === "descriptive") return null;
  if (type === "numeric") {
    return String(correctOption ?? "").trim()
      ? null
      : { tab: "options", message: "Enter the numerical answer before saving" };
  }

  if ((options?.length ?? 0) < 2) {
    return { tab: "options", message: "Enter at least two options" };
  }

  const selections = Array.isArray(correctOption)
    ? correctOption
    : [correctOption];
  const valid =
    selections.length > 0 &&
    selections.every((value) => {
      const index = Number(value);
      return (
        value != null &&
        String(value).trim() &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < options.length
      );
    });
  if (!valid || (type !== "msq" && selections.length !== 1)) {
    return {
      tab: "options",
      message:
        type === "msq"
          ? "Select at least one correct option"
          : "Select the correct option",
    };
  }
  return null;
}
