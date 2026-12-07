export function curriculumEditorPath(
  entity,
  { record, parentId, chapterId } = {},
) {
  const params = new URLSearchParams({ tab: "curriculum", entity });
  if (record != null) params.set("record", record);
  else params.set("create", "true");
  if (parentId) params.set("parentId", parentId);
  if (chapterId) params.set("chapterId", chapterId);
  return `/admin/study-materials?${params}`;
}
