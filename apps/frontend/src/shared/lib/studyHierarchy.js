/** Decode the compact study detail transport, retaining the legacy UI shape. */
export function decodeStudyHierarchy(data) {
  if (data?.hierarchyEncoding !== "chapter-index-v1") return data;
  const {
    hierarchyEncoding: _encoding,
    chapters,
    units = [],
    ...subject
  } = data;
  if (!Array.isArray(chapters) || !Array.isArray(units)) {
    throw new Error("Invalid study hierarchy");
  }
  const decodedUnits = units.map(({ chapterIndexes, ...unit }) => {
    if (
      !Array.isArray(chapterIndexes) ||
      !chapterIndexes.every(
        (index) =>
          Number.isInteger(index) && index >= 0 && index < chapters.length,
      )
    ) {
      throw new Error("Invalid study chapter references");
    }
    return {
      ...unit,
      chapters: chapterIndexes.map((index) => chapters[index]),
    };
  });
  return {
    ...subject,
    chapters,
    units: decodedUnits,
    parts: decodedUnits.length
      ? [{ id: "main", name: null, units: decodedUnits }]
      : [],
  };
}
