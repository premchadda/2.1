// Canonical placement policy. All aliases/references interpolated by callers
// are static SQL identifiers or internal parameter placeholders.
export const activeQuestionPlacementSql = (alias = "tq") =>
  `COALESCE(${alias}.is_active, true) AND NOT COALESCE(${alias}.is_deleted, false)`;

export function getTestQuestionPlacementSql(
  testRef = "$1",
  { includeInactive = false } = {},
) {
  const join = `JOIN test_questions tq ON tq.question_id = q.id AND tq.test_id = ${testRef}`;
  const activeClause = includeInactive ? "" : "q.is_active = true AND ";
  const filter = `${activeClause}NOT COALESCE(q.is_deleted, false)
    AND ${activeQuestionPlacementSql()}`;
  const number = `COALESCE(NULLIF(tq.question_number, 0), NULLIF(tq.order_index, 0))`;
  return {
    join,
    filter,
    number,
    order: `COALESCE(NULLIF(tq.order_index, 0), ${number})`,
    sectionId: "tq.section_id",
  };
}

// For legacy single-test labels only, derive one canonical placement. Never
// use this lossy projection to validate membership or content entitlement.
export const primaryQuestionTestSql = (questionRef = "q.id") => `(
  SELECT link.test_id FROM test_questions link
  JOIN tests linked_test ON linked_test.id = link.test_id
  WHERE link.question_id = ${questionRef}
    AND ${activeQuestionPlacementSql("link")} AND NOT COALESCE(linked_test.is_deleted, false)
  ORDER BY link.test_id LIMIT 1
)`;

// Restrictions follow placement history until an authorized administrator
// removes the content restriction itself. Retiring a placement must not make
// a previously paid or embargoed question discoverable through another path.
export const restrictedQuestionTestSql = (questionRef, testCondition) =>
  `EXISTS (
     SELECT 1 FROM test_questions restricted
     JOIN tests placement_test ON placement_test.id = restricted.test_id
     WHERE restricted.question_id = ${questionRef} AND ${testCondition}
   )`;

export const proQuestionTestSql = (questionRef) =>
  restrictedQuestionTestSql(
    questionRef,
    `(
    placement_test.is_pro IS TRUE OR to_jsonb(placement_test)->>'is_pro_pass' = 'true'
    OR LOWER(COALESCE(to_jsonb(placement_test)->>'access_type', '')) = 'pro'
    OR LOWER(COALESCE(placement_test.type, '')) = 'pro'
    OR LOWER(COALESCE(placement_test.test_type, '')) = 'pro'
    OR CASE WHEN (to_jsonb(placement_test)->>'price') ~ '^[0-9]+([.][0-9]+)?$'
       THEN (to_jsonb(placement_test)->>'price')::numeric > 0 ELSE false END
  )`,
  );

export const liveQuestionTestSql = (questionRef) =>
  restrictedQuestionTestSql(
    questionRef,
    `(
    placement_test.is_deleted IS NOT TRUE
    AND (COALESCE(placement_test.is_coming_soon,false) OR ((placement_test.is_live IS TRUE OR placement_test.type IN ('live', 'live-tests')
         OR placement_test.test_type IN ('live', 'live-tests'))
    AND (placement_test.end_time IS NULL OR placement_test.end_time > NOW())))
  )`,
  );

// Untested bank content can be listed independently. Content placed only in
// a hidden/unpublished test is not a standalone-bank item.
export const visibleQuestionPlacementSql = (questionRef) => `(
  NOT EXISTS (SELECT 1 FROM test_questions active_link
              WHERE active_link.question_id = ${questionRef} AND ${activeQuestionPlacementSql("active_link")})
  OR EXISTS (
    SELECT 1 FROM test_questions active_link
    JOIN tests visible_test ON visible_test.id = active_link.test_id
    WHERE active_link.question_id = ${questionRef} AND ${activeQuestionPlacementSql("active_link")}
      AND visible_test.is_deleted IS NOT TRUE AND visible_test.is_active IS NOT FALSE
      AND NOT COALESCE(visible_test.is_coming_soon,false)
      AND (visible_test.status IS NULL OR LOWER(visible_test.status) IN ('active', 'published'))
  )
)`;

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

export async function listActiveQuestionPlacements(db, questionId) {
  const { rows } = await db.query(
    `SELECT tq.test_id FROM test_questions tq
     WHERE tq.question_id = $1 AND ${activeQuestionPlacementSql()}
     ORDER BY tq.test_id`,
    [questionId],
  );
  return rows;
}

export async function updateQuestionPlacementLinks(
  db,
  questionId,
  placements,
  targetTestId,
  sourceTestId = null,
) {
  const current = new Map(
    placements.map((row) => [String(row.test_id), row.test_id]),
  );
  const source =
    sourceTestId != null
      ? current.get(String(sourceTestId))
      : current.size === 1
        ? current.values().next().value
        : null;
  const nextAlreadyLinked = targetTestId && current.has(String(targetTestId));
  const retire =
    source != null &&
    String(source) !== String(targetTestId) &&
    !nextAlreadyLinked;
  const lockIds = [
    ...new Set(
      [retire ? source : null, targetTestId]
        .filter((id) => id != null)
        .map(Number),
    ),
  ].sort((a, b) => a - b);
  if (lockIds.length)
    await db.query(
      "SELECT id FROM tests WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE",
      [lockIds],
    );
  if (retire) await retireTestQuestionPlacements(db, source, [questionId]);
  if (targetTestId && !nextAlreadyLinked)
    await appendTestQuestionPlacements(db, targetTestId, [questionId]);
  return [
    ...new Set([
      ...current.values(),
      ...(targetTestId ? [Number(targetTestId)] : []),
    ]),
  ];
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
       SELECT q.id,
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
     SELECT $1, pending.id, $3::int, current_order.last_position + pending.position,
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
}
