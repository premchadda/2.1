const asRecord = (value) =>
  value && typeof value === "object" && !Array.isArray(value) ? value : {};

const asGuidanceValue = (value) => {
  if (typeof value === "string") return value.trim().slice(0, 1200) || null;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

/** Only author-provided guidance. Never infer expected exam weight or time. */
export const getReviewSpeedGuidance = (question) => {
  const source = asRecord(
    question.sourceConfig ?? question.source_config ?? question.source,
  );
  const speedDrill = asRecord(source.speedDrill ?? source.speed_drill);
  const pinned = asRecord(question.metadata?.reviewSpeedGuidance);
  const fields = [
    ["speedTip", "speed_tip"],
    ["predictedWeight", "predicted_weight"],
    ["method", "method"],
    ["trap", "trap"],
    ["targetSeconds", "target_seconds"],
  ];
  const result = {};
  for (const [key, alias] of fields) {
    const value = asGuidanceValue(
      pinned[key] ??
        question[key] ??
        question[alias] ??
        speedDrill[key] ??
        speedDrill[alias] ??
        source[key] ??
        source[alias],
    );
    if (key === "targetSeconds") {
      const seconds = Number(value);
      if (Number.isInteger(seconds) && seconds > 0 && seconds <= 3600)
        result[key] = seconds;
    } else if (value !== null) {
      result[key] = value;
    }
  }
  return result;
};
