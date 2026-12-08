import { validateSeriesStageScopes } from "./categoryScope.js";

export async function saveCategoryAssignments(db, categoryId, pairs) {
  const checked = await validateSeriesStageScopes(db, pairs);
  if (checked.error) {
    const e = new Error(checked.error);
    e.statusCode = 400;
    throw e;
  }
  const scopes = checked.scopes || [];
  await db.query(
    `UPDATE series_stage_categories a SET parent_category_id=NULL
    WHERE a.parent_category_id=$1 AND NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset($2::jsonb) p("seriesId" int,"stageId" int)
      WHERE p."seriesId"=a.series_id AND p."stageId"=a.stage_id)`,
    [categoryId, JSON.stringify(scopes)],
  );
  await db.query(
    `DELETE FROM series_stage_categories a WHERE category_id=$1 AND NOT EXISTS (
    SELECT 1 FROM jsonb_to_recordset($2::jsonb) p("seriesId" int,"stageId" int)
    WHERE p."seriesId"=a.series_id AND p."stageId"=a.stage_id)`,
    [categoryId, JSON.stringify(scopes)],
  );
  await db.query(
    `INSERT INTO series_stage_categories(series_id,stage_id,category_id,parent_category_id)
    SELECT p."seriesId",p."stageId",c.id,parent.category_id
    FROM jsonb_to_recordset($2::jsonb) p("seriesId" int,"stageId" int)
    JOIN test_categories c ON c.id=$1
    LEFT JOIN series_stage_categories parent ON parent.category_id=c.parent_id
      AND parent.series_id=p."seriesId" AND parent.stage_id=p."stageId"
    ON CONFLICT DO NOTHING`,
    [categoryId, JSON.stringify(scopes)],
  );
}

export async function getScopedCategoryTree(db, seriesId, stageId) {
  const { rows } = await db.query(
    `SELECT c.id,c.slug,COALESCE(a.local_label,c.name) AS name,
    a.parent_category_id AS parent_id,a.local_label,a.is_visible,a.sort_order,a.series_id,a.stage_id
    FROM series_stage_categories a JOIN test_categories c ON c.id=a.category_id
    WHERE a.series_id=$1 AND a.stage_id=$2 AND COALESCE(c.is_deleted,false)=false
      AND COALESCE(c.is_active,true) ORDER BY a.sort_order,c.id`,
    [seriesId, stageId],
  );
  return rows;
}
