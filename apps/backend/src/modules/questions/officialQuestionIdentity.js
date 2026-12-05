export async function registerOfficialQuestionIdentities(
  client,
  { paperKey, testId, revision, expectedQuestions },
) {
  const { rows } = await client.query(
    "SELECT to_regclass('public.official_question_occurrence_revisions') IS NOT NULL AS enabled",
  );
  if (!rows[0]?.enabled) return false;

  const parameters = [paperKey, testId, revision];
  const source = `
    SELECT q.id AS question_id,
           q.source_config->>'officialQuestionId' AS question_key,
           COALESCE(NULLIF(tq.order_index, 0), tq.question_number) AS source_position
    FROM public.test_questions tq
    JOIN public.questions q ON q.id = tq.question_id
    WHERE tq.test_id = $2
      AND q.source_config->>'officialPaperId' = $1
      AND q.source_config->>'officialRevision' = $3::integer::text`;

  await client.query(
    `INSERT INTO public.official_question_occurrences (paper_key, question_key)
     SELECT $1, question_key FROM (${source}) imported
     ON CONFLICT (paper_key, question_key) DO NOTHING`,
    parameters,
  );
  await client.query(
    `INSERT INTO public.question_families (seed_occurrence_id)
     SELECT occurrence.id FROM (${source}) imported
     JOIN public.official_question_occurrences occurrence
       ON occurrence.paper_key = $1 AND occurrence.question_key = imported.question_key
     ON CONFLICT (seed_occurrence_id) DO NOTHING`,
    parameters,
  );
  await client.query(
    `INSERT INTO public.question_variants (family_id, question_id)
     SELECT family.id, imported.question_id FROM (${source}) imported
     JOIN public.official_question_occurrences occurrence
       ON occurrence.paper_key = $1 AND occurrence.question_key = imported.question_key
     JOIN public.question_families family ON family.seed_occurrence_id = occurrence.id
     ON CONFLICT (question_id) DO NOTHING`,
    parameters,
  );
  await client.query(
    `INSERT INTO public.official_question_occurrence_revisions
       (occurrence_id, revision, variant_id, test_id, source_position)
     SELECT occurrence.id, $3, variant.id, $2, imported.source_position
     FROM (${source}) imported
     JOIN public.official_question_occurrences occurrence
       ON occurrence.paper_key = $1 AND occurrence.question_key = imported.question_key
     JOIN public.question_variants variant ON variant.question_id = imported.question_id
     ON CONFLICT (occurrence_id, revision) DO NOTHING`,
    parameters,
  );
  const {
    rows: [result],
  } = await client.query(
    `SELECT COUNT(*)::int AS registered
     FROM public.official_question_occurrence_revisions stored
     JOIN public.official_question_occurrences occurrence ON occurrence.id = stored.occurrence_id
     JOIN public.question_variants variant ON variant.id = stored.variant_id
     JOIN (${source}) imported ON imported.question_id = variant.question_id
       AND imported.question_key = occurrence.question_key
       AND imported.source_position = stored.source_position
     WHERE stored.test_id = $2 AND stored.revision = $3 AND occurrence.paper_key = $1`,
    parameters,
  );
  if (result.registered !== expectedQuestions) {
    throw new Error(
      "The official paper's saved occurrence revisions do not match its placements",
    );
  }
  return true;
}
