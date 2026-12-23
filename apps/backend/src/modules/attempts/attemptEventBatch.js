import { PUBLIC_ID_PATTERNS } from "../../infrastructure/database/db/constants.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Frozen attempt IDs, not current bank aliases, are authoritative for a pinned
// assessment. JSON-file questions deliberately have a null bank FK.
export async function resolveAttemptEventQuestions(db, attemptId, rawIds) {
  const ids = [
    ...new Set(
      rawIds
        .filter((id) => id != null && String(id) !== "")
        .map((id) => String(id).trim()),
    ),
  ];
  const resolved = new Map(ids.map((id) => [id, null]));
  if (!ids.length) return resolved;

  const { rows: snapshots } = await db.query(
    `SELECT s.question_id, s.metadata->>'sourceQuestionId' AS source_id,
       s.metadata->>'publicQuestionId' AS public_id,
       s.metadata->>'publicQuestionIdUuid' AS public_id_uuid
     FROM attempt_question_snapshots s WHERE s.attempt_id = $1`,
    [attemptId],
  );
  if (snapshots.length) {
    const matches = new Map();
    for (const row of snapshots) {
      for (const alias of [
        row.question_id,
        row.source_id,
        row.public_id,
        row.public_id_uuid,
      ]) {
        if (alias == null || !resolved.has(String(alias))) continue;
        const key = String(alias);
        if (!matches.has(key)) matches.set(key, new Set());
        matches.get(key).add(row.question_id ?? null);
      }
    }
    for (const [key, values] of matches) {
      if (values.size === 1) resolved.set(key, [...values][0]);
    }
    return resolved;
  }

  // Legacy attempts without snapshots retain the old identifier support.
  const numeric = ids
    .filter(
      (id) => /^[0-9]+$/.test(id) && Number(id) > 0 && Number(id) <= 2147483647,
    )
    .map(Number);
  const publicIds = ids.flatMap((id) =>
    PUBLIC_ID_PATTERNS.questions.test(id)
      ? [id]
      : UUID.test(id)
        ? [`qst_${id}`]
        : [],
  );
  if (!numeric.length && !publicIds.length) return resolved;
  const { rows } = await db.query(
    `SELECT id, public_id FROM questions WHERE id = ANY($1::int[]) OR public_id = ANY($2::text[])`,
    [numeric, publicIds],
  );
  for (const row of rows) {
    for (const id of ids) {
      if (
        (/^[0-9]+$/.test(id) && Number(id) === row.id) ||
        id === row.public_id ||
        `qst_${id}` === row.public_id
      )
        resolved.set(id, row.id);
    }
  }
  return resolved;
}

// Single set-based insert instead of up to 100 cross-region statements.
// The caller's transaction still owns the anti-cheat check and commit.
export async function insertAttemptEventBatch(client, attemptId, rows) {
  if (!rows.length) return;
  await client.query(
    `INSERT INTO attempt_events (attempt_id, event_uuid, event_type, question_id, event_data, event_timestamp)
     SELECT $1, e.event_uuid, e.event_type, e.question_id, e.event_data, e.event_timestamp
     FROM jsonb_to_recordset($2::jsonb) AS e(
       event_uuid uuid, event_type text, question_id int, event_data jsonb, event_timestamp timestamp
     )
     ON CONFLICT (event_uuid) DO NOTHING`,
    [attemptId, JSON.stringify(rows)],
  );
}
