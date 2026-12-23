// Only a just-confirmed response in the current authenticated document can
// populate the loading scorecard. Never persist it in history or storage.
let pending = null;
const TTL_MS = 60_000;

export function markCommittedResultReceipt(ownerId, testId, attemptId, data) {
  if (
    ownerId == null ||
    attemptId == null ||
    testId == null ||
    String(data?.userId) !== String(ownerId) ||
    String(data?.attemptId) !== String(attemptId) ||
    data?.isCompleted !== true ||
    data?.status !== "completed" ||
    ![
      data.score,
      data.totalMarks,
      data.totalQuestions,
      data.correct,
      data.wrong,
      data.accuracy,
      data.timeSpent,
    ].every(Number.isFinite)
  )
    return;
  pending = {
    ownerId: String(ownerId),
    testId: String(testId),
    attemptId: String(attemptId),
    expiresAt: Date.now() + TTL_MS,
    score: data.score,
    totalMarks: data.totalMarks,
    totalQuestions: data.totalQuestions,
    correct: data.correct,
    wrong: data.wrong,
    accuracy: data.accuracy,
    answeringTimeSeconds:
      data.answeringTimeSeconds ?? data.metadata?.answeringTimeSeconds ?? null,
    elapsedTimeSeconds: data.timeSpent,
    title: data.testTitle || "Test result",
  };
}

export function readCommittedResultReceipt(ownerId, testId, attemptId) {
  if (pending && pending.expiresAt <= Date.now()) pending = null;
  return pending &&
    ownerId != null &&
    testId != null &&
    attemptId != null &&
    pending.ownerId === String(ownerId) &&
    pending.testId === String(testId) &&
    pending.attemptId === String(attemptId)
    ? pending
    : null;
}

export function discardCommittedResultReceipt(ownerId, testId, attemptId) {
  if (readCommittedResultReceipt(ownerId, testId, attemptId)) pending = null;
}
