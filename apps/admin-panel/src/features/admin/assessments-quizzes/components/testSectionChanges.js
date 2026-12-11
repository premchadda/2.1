// No edit to the picker means no full-set replacement on the server.
export const sectionChangesForSave = (data, editingId) => {
  if (editingId && !(data.sectionsLoaded && data.sectionsEdited)) return {};
  const raw = Array.isArray(data.sectionIds)
    ? data.sectionIds
    : String(data.sectionIds ?? "").split(",");
  const sectionIds = [
    ...new Set(
      raw
        .map((value) => String(value).trim())
        .filter((value) => /^\d+$/.test(value))
        .map(Number)
        .filter((value) => Number.isSafeInteger(value) && value > 0),
    ),
  ];
  return { sectionIds };
};
