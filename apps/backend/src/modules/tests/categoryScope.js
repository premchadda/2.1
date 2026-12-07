const normalizeIds = (values) => [
  ...new Set(
    (Array.isArray(values) ? values : [values])
      .filter((value) => value !== undefined && value !== null && value !== "")
      .map(String),
  ),
];

export const getTestCategoryScopeError = async (
  db,
  categoryId,
  seriesId,
  stages,
) => {
  if (!categoryId) return null;

  const { rows } = await db.query(
    `WITH RECURSIVE lineage AS (
       SELECT tc.id, tc.parent_id, tc.stage_ids,
              to_jsonb(tc)->'series_stage_scopes' AS scopes,
              COALESCE(tc.is_active, true) AND COALESCE(tc.is_deleted, false) = false AS available,
              ARRAY[tc.id] AS visited, 0 AS depth
       FROM test_categories tc WHERE tc.id = $1
       UNION ALL
       SELECT parent.id, parent.parent_id, parent.stage_ids,
              to_jsonb(parent)->'series_stage_scopes',
              COALESCE(parent.is_active, true) AND COALESCE(parent.is_deleted, false) = false,
              lineage.visited || parent.id, lineage.depth + 1
       FROM lineage
       JOIN test_categories parent ON parent.id = lineage.parent_id
       WHERE parent.id <> ALL(lineage.visited)
     )
     SELECT selected.stage_ids, selected.scopes AS series_stage_scopes,
            (SELECT jsonb_agg(jsonb_build_object('stageId', stage_id, 'visible', is_visible))
             FROM series_stage_categories WHERE category_id = selected.id AND series_id = $2) AS assignments,
            ARRAY(SELECT test_series_id FROM test_category_series WHERE test_category_id = selected.id) AS series_ids,
            COALESCE((SELECT jsonb_agg(scopes) FROM lineage WHERE depth > 0), '[]') AS ancestor_scopes,
            EXISTS (
              SELECT 1 FROM lineage
              WHERE NOT available OR parent_id = ANY(visited)
            ) AS blocked_ancestry
     FROM lineage selected WHERE selected.depth = 0`,
    [categoryId, seriesId || null],
  );
  const scope = rows[0];
  if (!scope || scope.blocked_ancestry)
    return "The specified test category is unavailable";

  const selectedStages = normalizeIds(stages);
  const matchesPair = (pairs) => {
    const allowedStages = new Set(
      pairs
        .filter((pair) => String(pair.seriesId) === String(seriesId))
        .map((pair) => String(pair.stageId)),
    );
    return (
      selectedStages.length > 0 &&
      selectedStages.every((id) => allowedStages.has(id))
    );
  };
  const ancestorScopes = (scope.ancestor_scopes ?? []).filter(Array.isArray);
  if (ancestorScopes.some((pairs) => !matchesPair(pairs))) {
    return "A parent category is unavailable for this series and stage combination";
  }
  if (Array.isArray(scope.assignments) && scope.assignments.length) {
    return matchesPair(
      scope.assignments
        .filter((item) => item.visible)
        .map((item) => ({ ...item, seriesId })),
    )
      ? null
      : "The selected category is unavailable in the assigned series-stage tree";
  }
  if (Array.isArray(scope.series_stage_scopes)) {
    return matchesPair(scope.series_stage_scopes)
      ? null
      : "The selected category is unavailable for this series and stage combination";
  }

  const allowedSeries = normalizeIds(scope.series_ids);
  if (allowedSeries.length && !allowedSeries.includes(String(seriesId))) {
    return "The selected category is unavailable for this test series";
  }

  const allowedStages = normalizeIds(scope.stage_ids);
  if (
    allowedStages.length &&
    (selectedStages.length === 0 ||
      selectedStages.some((id) => !allowedStages.includes(id)))
  ) {
    return "The selected category is unavailable for one or more of the selected stages";
  }

  return null;
};

const positiveId = (value) => {
  if (
    typeof value !== "number" &&
    (typeof value !== "string" || !/^\d+$/.test(value))
  ) {
    return null;
  }
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 && numeric <= 2147483647
    ? numeric
    : null;
};

export const validateSeriesStageScopes = async (db, value) => {
  if (value === null) return { scopes: null };
  if (!Array.isArray(value))
    return { error: "Series and stage scopes must be an array or null" };

  const pairs = new Map();
  for (const item of value) {
    const seriesId = positiveId(item?.seriesId ?? item?.series_id);
    const stageId = positiveId(item?.stageId ?? item?.stage_id);
    if (!seriesId || !stageId) {
      return {
        error: "Each scope must specify a valid test series ID and stage ID",
      };
    }
    pairs.set(`${seriesId}:${stageId}`, { seriesId, stageId });
  }

  const scopes = [...pairs.values()];
  if (!scopes.length) return { scopes };
  const { rows } = await db.query(
    `SELECT 1 FROM jsonb_to_recordset($1::jsonb) AS pair("seriesId" int, "stageId" int)
     LEFT JOIN test_series s ON s.id = pair."seriesId"
     LEFT JOIN stages st ON st.id = pair."stageId"
     WHERE s.id IS NULL OR st.id IS NULL
       OR to_jsonb(s)->>'is_deleted' = 'true' OR to_jsonb(st)->>'is_deleted' = 'true'
       OR s.is_active IS FALSE OR st.is_active IS FALSE
       OR s.exam_id IS DISTINCT FROM st.exam_id
       OR NOT (st.id = COALESCE(s.stage_id,0) OR st.id = ANY(COALESCE(s.stages,'{}'::int[])))
     LIMIT 1`,
    [JSON.stringify(scopes)],
  );
  return rows.length
    ? {
        error:
          "A selected stage is unavailable or does not belong to its test series",
      }
    : { scopes };
};
