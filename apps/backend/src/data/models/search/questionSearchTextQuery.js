import {
  liveQuestionTestSql,
  proQuestionTestSql,
  visibleQuestionPlacementSql,
} from "../../../modules/tests/questionPlacements.js";
export const searchColumns = `qsi.id, qsi.question_id, qsi.difficulty,
  qsi.topic_id, qsi.subtopic_id, qsi.subject, qsi.question_type, qsi.language,
  qsi.is_indexed, qsi.last_indexed_at, qsi.created_at, qsi.updated_at,
  q.question_text, q.question_text_hi`;

// Discoverable learner content must also be available in the practice
// catalog. Authorization follows canonical placement history.
export const questionAccessSql = ({ isAdmin, canAccessPro } = {}) => `
  AND q.is_active = true
  AND q.is_deleted IS NOT TRUE
  ${
    isAdmin === true
      ? ""
      : `
    AND (q.is_practice IS TRUE OR q.tags @> ARRAY['practice']::text[]
         OR LOWER(COALESCE(q.category, '')) = 'practice')
    AND ${visibleQuestionPlacementSql("q.id")}
    AND NOT ${liveQuestionTestSql("q.id")}
    ${
      canAccessPro === true
        ? ""
        : `
      AND NOT (COALESCE(q.tags, ARRAY[]::text[]) @> ARRAY['pro']::text[])
      AND LOWER(COALESCE(q.source_config->>'isPro', 'false')) <> 'true'
      AND NOT ${proQuestionTestSql("q.id")}
      AND NOT EXISTS (
        SELECT 1 FROM study_materials sm
        WHERE sm.id = q.study_material_id AND sm.is_pro IS TRUE
      )
    `
    }
  `
  }
`;

// Literal configurations are intentionally allowlisted (never interpolated
// from a request) so the planner can match each expression GIN index.
export const FTS_DICTIONARIES = Object.freeze(["english", "simple", "hindi"]);
export const isMissingHindiConfiguration = (dictionary, error) =>
  dictionary === "hindi" &&
  ["42704", "22023"].includes(String(error?.code)) &&
  /text search configuration/i.test(String(error?.message || ""));

// Cap must match migration 206's LIMIT 129; overflow triggers the exact
// original invoker query, never a partially ranked/filtered candidate page.
export const FTS_CANDIDATE_CAP = 128;
const pageColumns =
  "id, question_id, difficulty, topic_id, subtopic_id, subject, question_type, language, is_indexed, last_indexed_at, created_at, updated_at, question_text, question_text_hi, q_difficulty, rank";

export function buildTextSearchQuery(
  dictionary,
  queryText,
  options = {},
  candidateEnabled = false,
) {
  if (!FTS_DICTIONARIES.includes(dictionary))
    throw new Error("Invalid search dictionary");
  const {
    difficulty,
    topicId,
    subject,
    language,
    limit = 20,
    offset = 0,
  } = options;
  const params = [queryText];
  const filters = [];
  for (const [column, value] of [
    ["difficulty", difficulty],
    ["topic_id", topicId],
    ["subject", subject],
    ["language", language],
  ]) {
    if (value) {
      params.push(value);
      filters.push(` AND qsi.${column} = $${params.length}`);
    }
  }
  const config =
    dictionary === "hindi"
      ? "'hindi'::regconfig"
      : `'pg_catalog.${dictionary}'::regconfig`;
  const vector = `to_tsvector(${config}, COALESCE(qsi.search_text, ''))`;
  const query = `plainto_tsquery(${config}, $1)`;
  const predicate = `${vector} @@ ${query}
    ${questionAccessSql(options)}
    ${filters.join("")}`;
  const from = `FROM question_search_index qsi JOIN questions q ON q.id = qsi.question_id WHERE ${predicate}`;
  const projection = `${searchColumns}, q.difficulty AS q_difficulty, ts_rank(${vector}, ${query}) AS rank`;
  const page = `LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
  // Only mandatory indexed dictionaries; custom Hindi and owner/service
  // role retain exact original semantics. SQL CASE is evaluated inside the
  // same statement as the invoker joins, preserving snapshot consistency.
  const useCandidate =
    candidateEnabled &&
    dictionary !== "hindi" &&
    typeof queryText === "string" &&
    queryText.trim().length > 0 &&
    queryText.length <= 2000 &&
    Buffer.byteLength(queryText, "utf8") <= 8000;
  if (!useCandidate)
    return {
      sql: `SELECT ${projection} ${from} ORDER BY rank DESC, qsi.id ASC ${page}`,
      probe: `SELECT EXISTS(SELECT 1 ${from}) AS has_match`,
      params,
      pageParams: [...params, limit, offset],
    };
  const cte = `WITH candidate AS MATERIALIZED (
    SELECT CASE WHEN current_user = 'trstprep_app'
      THEN public.question_fts_candidate_ids($1,'${dictionary}')
      ELSE NULL::bigint[] END AS ids
  )`;
  const eligible = `c.ids IS NOT NULL AND cardinality(c.ids)<=${FTS_CANDIDATE_CAP}`;
  const fallback = `c.ids IS NULL OR cardinality(c.ids)>${FTS_CANDIDATE_CAP}`;
  const narrow = `FROM question_search_index qsi
    JOIN questions q ON q.id=qsi.question_id
    WHERE qsi.id=ANY(c.ids) AND ${predicate}`;
  const exact = from;
  // A WHERE guard alone is not sufficient: PostgreSQL can reorder the
  // overflow join and evaluate the entire protected scan before the guard.
  // Correlated LATERAL LIMIT forces the guard to run before its scan;
  // LIMIT 0 means the unused branch never executes. For the selected
  // branch take the exact top offset+limit after all invoker filters.
  const top = `$${params.length + 1}::bigint + $${params.length + 2}::bigint`;
  const branch = (
    body,
    guard,
  ) => `SELECT ${pageColumns} FROM candidate c CROSS JOIN LATERAL (
    SELECT ${projection} ${body} ORDER BY rank DESC,qsi.id ASC
    LIMIT CASE WHEN (${guard}) THEN (${top}) ELSE 0::bigint END
  ) guarded`;
  const existsBranch = (
    body,
    guard,
  ) => `SELECT 1 FROM candidate c CROSS JOIN LATERAL (
    SELECT 1 ${body} LIMIT CASE WHEN (${guard}) THEN 1 ELSE 0 END
  ) guarded`;
  return {
    sql: `${cte} SELECT ${pageColumns} FROM (
      ${branch(narrow, eligible)}
      UNION ALL
      ${branch(exact, fallback)}
    ) matched ORDER BY rank DESC, id ASC ${page}`,
    probe: `${cte} SELECT EXISTS(${existsBranch(narrow, eligible)} UNION ALL ${existsBranch(exact, fallback)}) AS has_match`,
    params,
    pageParams: [...params, limit, offset],
  };
}
