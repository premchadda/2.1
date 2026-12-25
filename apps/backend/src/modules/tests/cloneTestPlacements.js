// Keeps original row order/sections/marking and uses one bounded statement
// per 1000 placements. Caller owns the existing clone transaction.
const BATCH_SIZE = 1000;

export async function cloneTestPlacements(
  client,
  newTestId,
  placements,
  sectionIds,
) {
  for (let i = 0; i < placements.length; i += BATCH_SIZE) {
    const rows = placements.slice(i, i + BATCH_SIZE);
    await client.query(
      `INSERT INTO test_questions
        (test_id,question_id,section_id,question_number,order_index,marks,negative_marks)
       SELECT $1, p.question_id,p.section_id,p.question_number,p.order_index,p.marks,p.negative_marks
       FROM unnest($2::integer[],$3::integer[],$4::integer[],$5::integer[],$6::numeric[],$7::numeric[])
       WITH ORDINALITY AS p(question_id,section_id,question_number,order_index,marks,negative_marks,ordinal)
       ORDER BY p.ordinal`,
      [
        newTestId,
        rows.map((p) => p.id),
        rows.map((p) => sectionIds.get(p.placement_section_id) ?? null),
        rows.map((p) => p.placement_number),
        rows.map((p) => p.placement_order),
        rows.map((p) => p.placement_marks),
        rows.map((p) => p.placement_negative_marks),
      ],
    );
  }
}
