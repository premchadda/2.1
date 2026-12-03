// A junction row supersedes the legacy direct link, including retired placements.
export const testQuestionPlacementJoin = `
  LEFT JOIN test_questions tq ON tq.question_id = q.id AND tq.test_id = $1
`;

export const testQuestionPlacementFilter = `
  q.is_active = true AND COALESCE(q.is_deleted, false) = false AND (
    (tq.question_id IS NOT NULL AND COALESCE(tq.is_active, true)
      AND COALESCE(tq.is_deleted, false) = false)
    OR (q.test_id = $1 AND NOT EXISTS (
      SELECT 1 FROM test_questions existing_placement
      WHERE existing_placement.question_id = q.id
    ))
  )
`;

// When order_index is absent, older imports used a global direct question number
// and stored a section-local number in the junction.
export const testQuestionNumber = `COALESCE(
  CASE WHEN NULLIF(tq.order_index, 0) IS NULL AND q.test_id = $1
       THEN NULLIF(q.question_number, 0) END,
  NULLIF(tq.question_number, 0), q.question_number
)`;

export const testQuestionDisplayOrder = `COALESCE(NULLIF(tq.order_index, 0), ${testQuestionNumber})`;
