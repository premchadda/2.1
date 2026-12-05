const normalize = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase();

const identifiers = (item) =>
  [
    item.id,
    item._id,
    item.numericId,
    item.slug,
    item.name,
    item.title,
    item.label,
  ]
    .map(normalize)
    .filter(Boolean);

const matches = (value, aliases) =>
  normalize(value) !== "" && aliases.includes(normalize(value));

export const getTaxonomyLabel = (item) =>
  item?.label ?? item?.name ?? item?.title ?? "";

export function quizTaxonomyOptions(
  subjects,
  chapters,
  topics,
  subjectValue,
  chapterValue,
) {
  const subject = subjects.find((item) =>
    matches(subjectValue, identifiers(item)),
  );
  const subjectAliases = subject
    ? identifiers(subject)
    : [normalize(subjectValue)];
  const scopedChapters = chapters.filter((chapter) =>
    matches(
      chapter.subjectId ?? chapter.subject_id ?? chapter.subject,
      subjectAliases,
    ),
  );
  const chapter = scopedChapters.find((item) =>
    matches(chapterValue, identifiers(item)),
  );
  const chapterAliases = chapter ? identifiers(chapter) : [];
  const scopedTopics = topics.filter((topic) =>
    matches(
      topic.chapterId ?? topic.chapter_id ?? topic.chapter,
      chapterAliases,
    ),
  );
  return { subject, chapters: scopedChapters, chapter, topics: scopedTopics };
}
