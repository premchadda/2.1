import logger from "../../infrastructure/logger/logger.js";

// Match the default limit in PostgresHelpers.find. Apply it independently
// to each link scope before deduplication, as the three legacy reads did.
const defaultLimit = Number.isFinite(Number(process.env.DEFAULT_QUERY_LIMIT))
  ? Number(process.env.DEFAULT_QUERY_LIMIT)
  : 1000;

// Only static tables and SQL fragments are used; all scope IDs are bound.
// Keep the OR semantics by querying three indexed branches in one round trip.
// Each branch has its own row cap before deduplication, exactly as before.
// NOT MATERIALIZED lets PostgreSQL push branch predicates into the base table.
const SCOPED_MEDIA_QUERY = `
), matched AS (
  (SELECT media.*, 1 AS scope_rank FROM media
   WHERE study_material_id = ANY($1::int[]) ORDER BY id LIMIT $4)
  UNION ALL
  (SELECT media.*, 2 AS scope_rank FROM media
   WHERE chapter_id = ANY($2::int[]) ORDER BY id LIMIT $4)
  UNION ALL
  (SELECT media.*, 3 AS scope_rank FROM media
   WHERE topic_id = ANY($3::int[]) ORDER BY id LIMIT $4)
), unique_media AS (
  SELECT DISTINCT ON (id) * FROM matched ORDER BY id, scope_rank
)
SELECT * FROM unique_media ORDER BY scope_rank, id`;

export const STUDY_MEDIA_QUERIES = Object.freeze({
  subjectVideos: `WITH media AS NOT MATERIALIZED (
    SELECT * FROM subject_videos WHERE is_active = true
  ${SCOPED_MEDIA_QUERY}`,
  subjectPdfs: `WITH media AS NOT MATERIALIZED (
    SELECT * FROM subject_pdfs WHERE is_active = true
  ${SCOPED_MEDIA_QUERY}`,
  topicTests: `WITH media AS NOT MATERIALIZED (
    SELECT * FROM topic_tests WHERE is_active = true
  ${SCOPED_MEDIA_QUERY}`,
});

async function fetchLegacyScope(dbHelpers, name, scopes, limit) {
  const results = await Promise.all(
    ["studyMaterialId", "chapterId", "topicId"].map((field, index) =>
      scopes[index].length
        ? dbHelpers
            .find(
              name,
              { [field]: { $in: scopes[index] }, isActive: true },
              limit,
            )
            .catch(() => [])
        : [],
    ),
  );
  const seen = new Set();
  return results.flat().filter((row) => {
    const id = row.id ?? row._id;
    if (id == null) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export async function queryStudyMediaScope(
  dbHelpers,
  materialIds,
  chapterIds,
  topicIds,
  { limit = defaultLimit } = {},
) {
  const scopes = [materialIds || [], chapterIds || [], topicIds || []];
  if (!scopes.some((scope) => scope.length)) {
    return { allVideos: [], allPdfs: [], allTests: [] };
  }

  const fetchResource = async (name) => {
    try {
      const { rows } = await dbHelpers.pool.query(STUDY_MEDIA_QUERIES[name], [
        ...scopes,
        limit,
      ]);
      return rows.map(({ scope_rank: _rank, ...media }) =>
        dbHelpers.toCamel(media),
      );
    } catch (error) {
      // Preserve legacy behavior on unusual deployments (e.g. schema drift):
      // one resource failing must not empty the two other media collections.
      logger.warn(
        { err: error, collection: name },
        "Study media query fallback",
      );
      return fetchLegacyScope(dbHelpers, name, scopes, limit);
    }
  };

  const [allVideos, allPdfs, allTests] = await Promise.all([
    fetchResource("subjectVideos"),
    fetchResource("subjectPdfs"),
    fetchResource("topicTests"),
  ]);
  return { allVideos, allPdfs, allTests };
}
