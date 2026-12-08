const asArray = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === "string" ? value.trim() : "");
const publicEntry = (entry) =>
  entry &&
  entry.isActive !== false &&
  entry.is_active !== false &&
  !entry.isDeleted &&
  !entry.is_deleted &&
  !entry.isComingSoon &&
  !entry.is_coming_soon;

const activeCatalogExams = (category) =>
  asArray(category?.exams).filter(publicEntry);

export function getPublishedExamLinks(categories) {
  const seen = new Set();
  return asArray(categories).flatMap((category) => {
    if (!publicEntry(category) || !activeCatalogExams(category).length)
      return [];
    const id = String(
      category.slug ?? category.categoryId ?? category.id ?? "",
    ).trim();
    const label =
      text(category.label) || text(category.title) || text(category.name);
    if (!id || id === "all" || !label || seen.has(id)) return [];
    seen.add(id);
    return [{ id, label }];
  });
}

const bankPoLabel =
  /\b(?:(?:bank(?:ing)?|ibps|sbi|rrb)[ -]+(?:p\.?\s*o\.?|probationary officer)|bank staff probationary officer)\b/i;

export function getPublicTestimonials(reviews, categories) {
  const hasBankPo = asArray(categories)
    .filter(publicEntry)
    .some((category) =>
      activeCatalogExams(category).some((exam) =>
        [exam.title, exam.fullName, exam.examId, exam.slug]
          .map(text)
          .some((label) => bankPoLabel.test(label)),
      ),
    );
  return asArray(reviews).filter((review) => {
    if (!publicEntry(review)) return false;
    const quote = [review.text, review.message, review.content, review.review]
      .map(text)
      .find(Boolean);
    if (!quote) return false;
    // Keep the original quote and attribution. An unverified Bank PO claim
    // should not be relabelled as an SSC or Railways success story.
    return (
      hasBankPo ||
      ![review.role, review.exam, review.examType, review.category, quote]
        .map(text)
        .some((label) => bankPoLabel.test(label))
    );
  });
}
