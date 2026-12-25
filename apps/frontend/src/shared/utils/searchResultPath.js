// Shared by the global search palette and full-page search. Use identifiers
// returned by /api/search and the actual learner route patterns.
const segment = (value) =>
  value == null || value === "" ? "" : encodeURIComponent(String(value));

export function searchResultPath(category, item) {
  const id = segment(item?.slug || item?.id || item?._id);
  if (category === "series") return id ? `/test-series/${id}` : null;
  if (category === "tests") {
    const testId = segment(
      item?.public_id || item?.publicId || item?.id || item?._id || item?.slug,
    );
    if (!testId) return null;
    if (item?.sourceTable === "quizzes") return `/catalog-quiz/${testId}`;
    const seriesId = segment(
      item?.seriesSlug ||
        item?.seriesId ||
        item?.series_id ||
        item?.testSeriesId ||
        item?.test_series_id ||
        "all",
    );
    return `/test/${seriesId}/${testId}/instructions`;
  }
  if (category === "exams") {
    const exam = segment(item?.id || item?._id || item?.examId || item?.slug);
    return exam ? `/exam/${exam}` : null;
  }
  if (category === "studyMaterials") {
    const subject = segment(item?.subjectId || item?.subject_id) || id;
    const chapter = segment(item?.chapterId || item?.chapter_id);
    return subject ? `/study/${subject}${chapter ? `/${chapter}` : ""}` : null;
  }
  return null;
}
