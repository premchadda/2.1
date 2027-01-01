const comparable = (value) =>
  value == null || value === "" ? "" : String(value).trim();

export const fieldsChanged = (before, after, keys) =>
  !before ||
  keys.some((key) => comparable(before[key]) !== comparable(after[key]));

export const testCategoryFields = [
  "testCategoryId",
  "subCategoryLevel1",
  "subCategoryLevel2",
  "subCategoryLevel3",
  "subCategoryLevel4",
];

export const testLinkChanges = (before, after) => ({
  series: fieldsChanged(before, after, ["testSeriesId"]),
  stages: fieldsChanged(before, after, ["stageId", "stageIds"]),
  category: fieldsChanged(before, after, testCategoryFields),
});

export const questionLinkAndPlacementPatch = (payload, before, after) => {
  const patch = { ...payload };
  const groups = [
    [
      "subject",
      "subjectId",
      "chapter",
      "chapterId",
      "topic",
      "topicId",
      "subtopicId",
    ],
    ["section", "sectionId"],
    ["passageId"],
    ["questionNumber"],
    ["marks"],
    ["negativeMarks"],
    ["testId"],
    ["testSeriesId"],
  ];
  for (const keys of groups) {
    if (!fieldsChanged(before, after, keys)) {
      for (const key of keys) delete patch[key];
    }
  }
  return patch;
};

export const editorErrorBody = (error) =>
  error?.response?.data ??
  (error?.code === "NETWORK_ERROR" ? null : error?.details);

export function editorErrorMessages(error, fallback) {
  const body = editorErrorBody(error);
  const items = [
    ...(Array.isArray(body?.errors) ? body.errors : []),
    ...(Array.isArray(body?.error?.errors) ? body.error.errors : []),
  ];
  const details = items
    .map((issue) => {
      if (typeof issue === "string") return issue;
      if (!issue?.message) return "";
      return issue.field ? `${issue.field}: ${issue.message}` : issue.message;
    })
    .filter(Boolean);
  return [
    ...new Set(
      details.length
        ? details
        : [body?.message || body?.error?.message || fallback],
    ),
  ];
}
