import pg from "pg";
import logger from "../../infrastructure/logger/logger.js";

const defaultLimit = Number.isFinite(Number(process.env.DEFAULT_QUERY_LIMIT))
  ? Number(process.env.DEFAULT_QUERY_LIMIT)
  : 1000;
const { types } = pg;

// Scope IDs come from the already resolved, visibility-checked subject.
// Apply each legacy LIMIT before soft-delete filtering and deduplication.
// Topics can only come from the surviving selected chapters.
export const STUDY_STRUCTURE_QUERY = `
WITH scoped_units AS (
  SELECT * FROM subject_units
  WHERE subject_id = $1::int AND is_active = true
  ORDER BY id LIMIT $3
), scoped_subject_chapters AS (
  SELECT * FROM subject_chapters
  WHERE subject_id = $1::int AND is_active = true
  ORDER BY id LIMIT $3
), scoped_material_chapters AS (
  SELECT * FROM subject_chapters
  WHERE study_material_id = $2::int AND is_active = true
  ORDER BY id LIMIT $3
), selected_chapters AS (
  SELECT DISTINCT ON (id) id, scope_rank FROM (
    SELECT id, 1 AS scope_rank FROM scoped_subject_chapters
    UNION ALL
    SELECT id, 2 AS scope_rank FROM scoped_material_chapters
  ) matched
  ORDER BY id, scope_rank
), active_chapters AS (
  SELECT selected.id, selected.scope_rank
  FROM selected_chapters selected
  JOIN subject_chapters chapter USING (id)
  WHERE chapter.is_deleted IS NOT TRUE
), scoped_topics AS (
  SELECT * FROM subject_topics
  WHERE is_active = true
    AND chapter_id IN (SELECT id FROM active_chapters)
  ORDER BY id LIMIT $3
), type_maps AS (
  SELECT attrelid,
    json_object_agg(attname, atttypid::int ORDER BY attnum) AS column_types
  FROM pg_attribute
  WHERE attrelid IN ('subject_units'::regclass, 'subject_chapters'::regclass,
                     'subject_topics'::regclass)
    AND attnum > 0 AND NOT attisdropped
  GROUP BY attrelid
)
SELECT 0 AS group_rank, 0 AS scope_rank, 0 AS id, 'types' AS kind,
  json_object_agg(
    CASE attrelid
      WHEN 'subject_units'::regclass THEN 'units'
      WHEN 'subject_chapters'::regclass THEN 'chapters'
      WHEN 'subject_topics'::regclass THEN 'topics'
    END, column_types) AS data
FROM type_maps
UNION ALL
SELECT 1, 0, u.id, 'units', row_to_json(u)
FROM scoped_units u WHERE u.is_deleted IS NOT TRUE
UNION ALL
SELECT 2, chapter.scope_rank, chapter.id, 'chapters',
  row_to_json(c)
FROM active_chapters chapter
JOIN subject_chapters c USING (id)
UNION ALL
SELECT 3, 0, t.id, 'topics', row_to_json(t)
FROM scoped_topics t WHERE t.is_deleted IS NOT TRUE
ORDER BY group_rank, scope_rank, id`;

// A JSON row preserves these native pg values. For dates, restore the pg
// text parser (JSON uses a T separator but postgres text uses a space).
// Unknown types (e.g. added numeric/bigint columns) fall back, rather than
// silently changing precision or the legacy response shape after schema drift.
const jsonSafeOids = new Set([
  16, 21, 23, 25, 114, 1042, 1043, 2950, 3802, 1000, 1005, 1007, 1009, 1014,
  1015, 2951,
]);
const timestampOids = new Set([1114, 1184]);

function decodeRows(rows, dbHelpers) {
  const typeMaps = rows.find((row) => row.kind === "types")?.data;
  const result = { units: [], chapters: [], topics: [] };
  for (const kind of Object.keys(result)) {
    const columnTypes = typeMaps?.[kind];
    if (
      !columnTypes ||
      Object.values(columnTypes).some(
        (oid) => !jsonSafeOids.has(oid) && !timestampOids.has(oid),
      )
    ) {
      throw new Error("Unsupported Study structure column type");
    }
  }
  for (const { kind, data } of rows) {
    if (kind === "types") continue;
    if (!Object.hasOwn(result, kind) || !data) {
      throw new Error("Unexpected Study structure response");
    }
    const raw = {};
    for (const [field, value] of Object.entries(data)) {
      const oid = typeMaps[kind][field];
      if (!oid) throw new Error("Unexpected Study structure field");
      raw[field] =
        value != null && timestampOids.has(oid)
          ? types.getTypeParser(oid)(value.replace("T", " "))
          : value;
    }
    result[kind].push(dbHelpers.toCamel(raw));
  }
  return result;
}

const isNotDeleted = (row) => row.isDeleted !== true && row.is_deleted !== true;

function chapterIds(chapters) {
  return [
    ...new Set(
      chapters.flatMap((c) =>
        [c.id, c._id].filter((id) => id != null && id !== ""),
      ),
    ),
  ];
}

async function legacyStructure(dbHelpers, subjectId, materialId, limit) {
  const [units, subjectChapters, materialChapters] = await Promise.all([
    subjectId == null
      ? []
      : dbHelpers.find("units", { subjectId, isActive: true }, limit),
    subjectId == null
      ? []
      : dbHelpers.find("chapters", { subjectId, isActive: true }, limit),
    materialId == null
      ? []
      : dbHelpers.find(
          "chapters",
          { studyMaterialId: materialId, isActive: true },
          limit,
        ),
  ]);
  const seen = new Set();
  const chapters = [...subjectChapters, ...materialChapters]
    .filter((row) => {
      const id = row.id ?? row._id;
      if (id == null) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .filter(isNotDeleted);
  const chapterIdCandidates = chapterIds(chapters);
  const topics = chapterIdCandidates.length
    ? await dbHelpers.find(
        "topics",
        {
          chapterId: { $in: chapterIdCandidates },
          isActive: true,
        },
        limit,
      )
    : [];
  return {
    units: units.filter(isNotDeleted),
    chapters,
    topics: topics.filter(isNotDeleted),
    chapterIdCandidates,
  };
}

export async function queryStudyStructure(
  dbHelpers,
  subject,
  { limit = defaultLimit } = {},
) {
  // Standalone material IDs must never be interpreted as subject IDs.
  const subjectId = subject.isStandaloneStudyMaterial
    ? null
    : (subject.id ?? subject._id ?? null);
  const materialId = subject.studyMaterialId ?? null;
  if (subjectId == null && materialId == null) {
    return { units: [], chapters: [], topics: [], chapterIdCandidates: [] };
  }
  try {
    const { rows } = await dbHelpers.pool.query(STUDY_STRUCTURE_QUERY, [
      subjectId,
      materialId,
      limit,
    ]);
    const result = decodeRows(rows, dbHelpers);
    return { ...result, chapterIdCandidates: chapterIds(result.chapters) };
  } catch (error) {
    logger.warn({ err: error }, "Study structure query fallback");
    return legacyStructure(dbHelpers, subjectId, materialId, limit);
  }
}
