// Preserve recorded mark arithmetic and question order. The previous rollup
// joined section questions with every evaluated answer via nested .some()
// three times. Index identities once but sum in the original iteration order
// so floating-point rounding is unchanged.
export function buildSectionScores(
  questions,
  evaluatedAnswers,
  sectionTimers,
  fallbackMarksPerQ,
) {
  const byId = new Map();
  const byName = new Map();
  const append = (map, key, index) => {
    const values = map.get(key);
    if (values) values.push(index);
    else map.set(key, [index]);
  };
  questions.forEach((q, index) => {
    append(byId, String(q.section_id ?? q.sectionId ?? ""), index);
    append(
      byName,
      String(q.section || q.subject || q.section_name || "")
        .trim()
        .toLowerCase(),
      index,
    );
  });
  const sectionScores = {};
  for (const [sectionId, timer] of Object.entries(sectionTimers)) {
    // Section timer keys may be IDs or human-readable names, and a question
    // may match both. Union by original position, not question ID, retaining
    // the historical count and exact arithmetic order for duplicate rows.
    const indexes = new Set([
      ...(byId.get(sectionId) || []),
      ...(byName.get(sectionId.toLowerCase()) || []),
    ]);
    const questionIds = new Set();
    let totalMarks = 0;
    for (const index of [...indexes].sort((a, b) => a - b)) {
      const q = questions[index];
      questionIds.add(String(q.id));
      totalMarks += Number(
        q.marks ??
          q.junctionMarks ??
          q.junction_marks ??
          q.positiveMarks ??
          q.positive_marks ??
          fallbackMarksPerQ,
      );
    }
    let correct = 0,
      wrong = 0,
      score = 0;
    for (const answer of evaluatedAnswers) {
      if (!questionIds.has(String(answer.questionId))) continue;
      if (answer.isCorrect) correct += 1;
      if (answer.isWrong) wrong += 1;
      score += answer.marks || 0;
    }
    sectionScores[sectionId] = {
      score: Number(score.toFixed(2)),
      totalMarks,
      correct,
      wrong,
      unattempted: indexes.size - correct - wrong,
      timeSpent: timer,
    };
  }
  return sectionScores;
}
