export function alignOptionTranslations(options, translations) {
  const aligned = options.map((_, index) => translations?.[index] ?? "");
  return aligned.some((translation) => String(translation).trim())
    ? aligned
    : [];
}

export const getChoiceOptionIds = (question) =>
  question.optionIds ?? question.option_ids;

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
