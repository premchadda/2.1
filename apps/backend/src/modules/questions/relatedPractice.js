// An eligible topic drill is a real relation, not a random fallback. The
// official family graph is admin-scoped; do not use privileged graph reads
// to infer protected question content for a learner.
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function lookupId(raw, prefix) {
  const value = String(raw ?? "").trim();
  if (/^[1-9][0-9]*$/.test(value)) {
    const id = Number(value);
    if (Number.isSafeInteger(id) && id <= 2147483647) return { column: "id", value: id };
  }
  const tag = `${prefix}_`;
  if (value.slice(0, tag.length).toLowerCase() === tag && uuidPattern.test(value.slice(tag.length)))
    return { column: "public_id", value: value.toLowerCase() };
  if (uuidPattern.test(value))
    return { column: "public_id", value: `${prefix}_${value.toLowerCase()}` };
  return null;
}

function error(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}
const unavailable = () => error(404, "RELATED_SOURCE_UNAVAILABLE", "The source question is unavailable for related practice.");
const noRelated = () => error(404, "NO_RELATED_PRACTICE_QUESTIONS", "No eligible related practice questions are available for this question.");

export async function findRelatedPracticeQuestions(db, {
  questionId, sourceAttemptId, userId, isPro, count, difficulty,
  eligibleSql, practiceSourceLiveLockSql,
}) {
  const key = lookupId(questionId, "qst");
  const hasAttempt = sourceAttemptId != null && sourceAttemptId !== "";
  const attemptKey = hasAttempt ? lookupId(sourceAttemptId, "att") : null;
  if (!key || (hasAttempt && !attemptKey))
    throw error(400, "INVALID_RELATED_SOURCE", "A valid source question and, for results, attempt ID are required.");

  let seed;
  if (attemptKey) {
    // Only an issued bank question from this learner's committed standard
    // attempt is valid. Use the frozen topic and stem; do not infer a current
    // taxonomy or map a file-local ID to an unrelated bank question.
    const attemptPredicate = attemptKey.column === "id" ? "a.id = $1" : "a.public_id = $1";
    const questionPredicate = key.column === "id" ? "s.question_id = $3" :
      "(s.metadata->>'publicQuestionId' = $3 OR q.public_id = $3)";
    const { rows } = await db.query(
      `SELECT s.question_id AS id,
              s.metadata->'provenance'->'taxonomy'->>'topic' AS topic_id,
              s.text AS source_text
       FROM attempts a
       JOIN attempt_question_snapshots s ON s.attempt_id = a.id
       JOIN questions q ON q.id = s.question_id
       WHERE ${attemptPredicate} AND a.user_id = $2 AND ${questionPredicate}
         AND a.is_deleted IS NOT TRUE
         AND LOWER(COALESCE(a.status, '')) IN ('completed', 'submitted')
         AND jsonb_typeof(a.metadata) = 'object'
         AND COALESCE(a.metadata->>'adaptiveSession', 'false') <> 'true'
         AND NOT COALESCE((a.metadata ? 'startingDifficulty'
           AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
           AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)
         AND NOT ${practiceSourceLiveLockSql}
         AND NOT EXISTS (
           SELECT 1 FROM tests source_test WHERE source_test.id = a.test_id
             AND source_test.is_deleted IS NOT TRUE
             AND (source_test.is_live IS TRUE OR source_test.type IN ('live','live-tests')
                  OR source_test.test_type IN ('live','live-tests'))
             AND (source_test.end_time IS NULL OR source_test.end_time > NOW())
         )
       ORDER BY s.id ASC LIMIT 2`,
      [attemptKey.value, userId, key.value],
    );
    if (rows.length !== 1) throw unavailable();
    seed = rows[0];
  } else {
    const predicate = key.column === "id" ? "q.id = $1" : "q.public_id = $1";
    const { rows } = await db.query(
      `SELECT q.id, q.topic_id, q.question_text AS source_text
       FROM questions q WHERE ${predicate} AND ${eligibleSql("$2")} LIMIT 1`,
      [key.value, Boolean(isPro)],
    );
    if (!rows.length) throw unavailable();
    seed = rows[0];
  }
  const topic = lookupId(seed.topic_id, "topic");
  if (!topic || topic.column !== "id" || typeof seed.source_text !== "string" || !seed.source_text.trim())
    throw noRelated();

  const { rows } = await db.query(
    `SELECT q.id FROM questions q
     WHERE q.topic_id = $1 AND q.id <> $2
       AND LOWER(BTRIM(REGEXP_REPLACE(REGEXP_REPLACE(q.question_text, '<[^>]*>', ' ', 'g'), '[[:space:]]+', ' ', 'g')))
           <> LOWER(BTRIM(REGEXP_REPLACE(REGEXP_REPLACE($3::text, '<[^>]*>', ' ', 'g'), '[[:space:]]+', ' ', 'g')))
       AND ${eligibleSql("$4")}
       AND ($5::text IS NULL OR LOWER(q.difficulty) = LOWER($5))
     ORDER BY q.id ASC LIMIT $6`,
    [topic.value, seed.id, seed.source_text, Boolean(isPro),
      difficulty && difficulty !== "mixed" ? difficulty : null, Math.min(200, Math.max(1, Number(count) || 20))],
  );
  if (!rows.length) throw noRelated();
  return { ids: rows.map((r) => r.id), topicId: topic.value };
}
