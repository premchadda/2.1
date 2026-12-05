// A junction row supersedes the legacy direct link, including retired placements.
// testRef is an internal SQL parameter or an outer test-row reference.
export function getTestQuestionPlacementSql(
  testRef = "$1",
  { includeInactive = false } = {},
) {
  const join = `LEFT JOIN test_questions tq ON tq.question_id = q.id AND tq.test_id = ${testRef}`;
  const activeClause = includeInactive ? "" : "q.is_active = true AND ";
  const filter = `${activeClause}COALESCE(q.is_deleted, false) = false AND (
    (tq.question_id IS NOT NULL AND COALESCE(tq.is_active, true)
      AND COALESCE(tq.is_deleted, false) = false)
    OR (q.test_id = ${testRef} AND NOT EXISTS (
      SELECT 1 FROM test_questions existing_placement
      WHERE existing_placement.question_id = q.id
    ))
  )`;
  // Older imports stored the global number on the question and a section-local number on the placement.
  const number = `COALESCE(
    CASE WHEN NULLIF(tq.order_index, 0) IS NULL AND q.test_id = ${testRef}
         THEN NULLIF(q.question_number, 0) END,
    NULLIF(tq.question_number, 0), q.question_number
  )`;
  return {
    join,
    filter,
    number,
    order: `COALESCE(NULLIF(tq.order_index, 0), ${number})`,
    sectionId: `COALESCE(tq.section_id, CASE WHEN q.test_id = ${testRef} THEN q.section_id END)`,
  };
}

export const {
  join: testQuestionPlacementJoin,
  filter: testQuestionPlacementFilter,
  number: testQuestionNumber,
  order: testQuestionDisplayOrder,
  sectionId: testQuestionSectionId,
} = getTestQuestionPlacementSql();

export async function syncTestPlacementStats(db, testId) {
  await db.query(
    `UPDATE tests
     SET total_questions = placement.count, total_marks = placement.marks, updated_at = NOW()
     FROM (
       SELECT COUNT(*)::int AS count, COALESCE(SUM(COALESCE(tq.marks, q.marks, 0)), 0) AS marks
       FROM questions q ${testQuestionPlacementJoin}
       WHERE ${testQuestionPlacementFilter}
     ) placement
     WHERE tests.id = $1`,
    [testId],
  );
}

export async function flagQuestionsOrphanedByTest(db, testId) {
  const result = await db.query(
    `WITH orphan_candidates AS (
       SELECT q.id
       FROM questions q ${testQuestionPlacementJoin}
       WHERE ${testQuestionPlacementFilter}
         AND NOT EXISTS (
           SELECT 1 FROM test_questions other
           JOIN tests t ON t.id = other.test_id
           WHERE other.question_id = q.id AND other.test_id <> $1
             AND COALESCE(other.is_active, true) AND NOT COALESCE(other.is_deleted, false)
             AND NOT COALESCE(t.is_deleted, false)
         )
     )
     UPDATE questions q
     SET _orphaned = true, _deleted_test_id = $1, orphaned_at = NOW(), updated_at = NOW()
     FROM orphan_candidates
     WHERE q.id = orphan_candidates.id`,
    [testId],
  );
  return result.rowCount;
}

export async function appendTestQuestionPlacements(
  db,
  testId,
  questionIds,
  sectionId = null,
) {
  if (questionIds.length === 0) return;
  await db.query("SELECT id FROM tests WHERE id = $1 FOR UPDATE", [testId]);

  await db.query(
    `WITH requested AS (
       SELECT id, MIN(position) AS position
       FROM unnest($2::int[]) WITH ORDINALITY AS input(id, position)
       GROUP BY id
     ), pending AS (
       SELECT q.id, CASE WHEN q.test_id = $1 THEN q.section_id END AS section_id,
              ROW_NUMBER() OVER (ORDER BY requested.position) AS position
       FROM requested
       JOIN questions q ON q.id = requested.id
       WHERE COALESCE(q.is_deleted, false) = false
         AND NOT EXISTS (
           SELECT 1 FROM test_questions existing
           WHERE existing.test_id = $1 AND existing.question_id = q.id
             AND COALESCE(existing.is_active, true) AND NOT COALESCE(existing.is_deleted, false)
         )
     ), current_order AS (
       SELECT GREATEST(
         (SELECT COALESCE(MAX(${testQuestionDisplayOrder}), 0)
          FROM questions q ${testQuestionPlacementJoin} WHERE ${testQuestionPlacementFilter}),
         (SELECT COALESCE(MAX(COALESCE(NULLIF(order_index, 0), question_number)), 0)
          FROM test_questions WHERE test_id = $1
            AND COALESCE(is_active, true) AND NOT COALESCE(is_deleted, false))
       ) AS last_position
     )
     INSERT INTO test_questions (test_id, question_id, section_id, question_number, order_index)
     SELECT $1, pending.id, COALESCE($3::int, pending.section_id), current_order.last_position + pending.position,
            current_order.last_position + pending.position
     FROM pending CROSS JOIN current_order
     ON CONFLICT (test_id, question_id) DO UPDATE
       SET is_active = true, is_deleted = false, deleted_at = NULL, deleted_by = NULL,
           section_id = COALESCE(EXCLUDED.section_id, test_questions.section_id),
           question_number = EXCLUDED.question_number, order_index = EXCLUDED.order_index`,
    [testId, questionIds, sectionId],
  );
}

export async function retireTestQuestionPlacements(
  db,
  testId,
  questionIds = null,
) {
  if (questionIds?.length === 0) return;
  await db.query("SELECT id FROM tests WHERE id = $1 FOR UPDATE", [testId]);
  await db.query(
    `UPDATE test_questions SET is_active = false, is_deleted = true, deleted_at = NOW()
     WHERE test_id = $1 AND ($2::int[] IS NULL OR question_id = ANY($2::int[]))
       AND (COALESCE(is_active, true) OR NOT COALESCE(is_deleted, false))`,
    [testId, questionIds],
  );
  // Record retired placements for legacy direct links as well. Deleting the
  // only junction row would make the old relationship visible again.
  await db.query(
    `INSERT INTO test_questions (test_id, question_id, is_active, is_deleted, deleted_at)
     SELECT $1, q.id, false, true, NOW()
     FROM questions q
     WHERE q.test_id = $1 AND ($2::int[] IS NULL OR q.id = ANY($2::int[]))
     ON CONFLICT (test_id, question_id) DO NOTHING`,
    [testId, questionIds],
  );
}
