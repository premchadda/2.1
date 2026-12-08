// A scoped placement has its own parent, including an explicit null (root).
// Never fall through to the global parent while traversing a scoped tree.
export function indexScopedCategories(nodes = []) {
  const byStage = new Map();
  for (const node of nodes) {
    const stage = String(node.stage_id);
    if (!byStage.has(stage)) byStage.set(stage, new Map());
    byStage.get(stage).set(String(node.id), node);
  }
  return byStage;
}

export function checkScopedCategoryAncestry(
  stageNodes,
  categoryId,
  { requireVisible = true } = {},
) {
  const visited = new Set();
  let id = String(categoryId);
  while (id !== null) {
    const node = stageNodes.get(id);
    if (
      !node ||
      visited.has(id) ||
      node.available === false ||
      (requireVisible && node.is_visible === false)
    ) {
      return false;
    }
    visited.add(id);
    id = node.parent_id == null ? null : String(node.parent_id);
  }
  return true;
}
