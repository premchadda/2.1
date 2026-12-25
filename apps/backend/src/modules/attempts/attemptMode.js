// Adaptive and standard test engines share the attempts table, but must never
// resume, autosave or submit each other's sessions. Recognize legacy adaptive
// sessions as well as the explicit marker used by new sessions.
export function isAdaptiveAttempt(attempt) {
  let meta = attempt?.metadata ?? attempt?.meta;
  if (typeof meta === "string") {
    try {
      meta = JSON.parse(meta);
    } catch {
      return false;
    }
  }
  if (!meta || typeof meta !== "object") return false;
  return (
    meta.adaptiveSession === true ||
    meta.adaptiveSession === "true" ||
    (Object.prototype.hasOwnProperty.call(meta, "startingDifficulty") &&
      Array.isArray(meta.questionHistory) &&
      Array.isArray(meta.difficultyHistory))
  );
}
