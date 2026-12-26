// The completed-attempt API supplies the public attempt ID in row.id, while
// creator quiz templates share the same list but are not completed attempts.
const validId = (value) =>
  (typeof value === "string" || typeof value === "number") &&
  /^[A-Za-z0-9_-]{1,128}$/.test(String(value))
    ? String(value)
    : null;

export function isCreatorQuizTemplate(row) {
  return (
    row?.type === "quiz" &&
    row.score == null &&
    row.accuracy == null &&
    !row.seriesId &&
    !row.seriesSlug
  );
}

export function historyAttemptId(row) {
  const explicit = row?.attemptId ?? row?.attempt_id;
  if (explicit != null) return validId(explicit);
  if (!row || isCreatorQuizTemplate(row) || !(row.testId ?? row.test_id))
    return null;
  return validId(row.id ?? row._id);
}

export function withResultAttempt(path, attemptId) {
  const id = validId(attemptId);
  return id ? `${path}?attemptId=${encodeURIComponent(id)}` : path;
}

export function historicalResultHref(row, { seriesId, testId } = {}) {
  const attemptId = historyAttemptId(row);
  // Prefer the canonical test ID from the attempt DTO, not its optional slug.
  // The exact API can join test + attempt in one query for modern public IDs.
  const target = attemptId
    ? (row?.testId ?? row?.test_id ?? testId)
    : (testId ?? row?.testSlug ?? row?.testId ?? row?.test_id);
  if (target == null || target === "") return "/attempted-tests";
  if (isCreatorQuizTemplate(row))
    return `/catalog-quiz/${encodeURIComponent(String(target))}`;
  const series =
    seriesId ?? row?.seriesSlug ?? row?.seriesId ?? row?.series_id ?? "all";
  return withResultAttempt(
    `/test-result/${encodeURIComponent(String(series))}/${encodeURIComponent(String(target))}`,
    attemptId,
  );
}

export function readResultAttempt(search, state) {
  const params = new URLSearchParams(search);
  const values = params.getAll("attemptId");
  // An explicit malformed or ambiguous ID must not silently show latest.
  if (values.length) {
    const attemptId = values.length === 1 ? validId(values[0]) : null;
    return { attemptId, invalid: !attemptId };
  }
  const fromState = state?.attemptId;
  const attemptId = validId(fromState);
  return { attemptId, invalid: fromState != null && !attemptId };
}

// Modern public attempt IDs are canonical across start/submit/result. Legacy
// numeric requests can be resolved to a different public ID by the exact API,
// but two conflicting numeric IDs must also never be treated as the same row.
export function matchesRequestedAttempt(requested, returned) {
  if (requested == null) return true;
  const expected = String(requested);
  if (expected.startsWith("att_")) return String(returned) === expected;
  if (/^\d+$/.test(expected) && /^\d+$/.test(String(returned))) {
    return String(returned) === expected;
  }
  return true;
}

// Keep review targeting in the URL: history.state is not carried by copied links.
export function reviewHref(
  path,
  { attemptId, initialQuestionIndex, initialFilter } = {},
) {
  const params = new URLSearchParams();
  const id = validId(attemptId);
  if (id) params.set("attemptId", id);
  if (Number.isInteger(initialQuestionIndex) && initialQuestionIndex >= 0)
    params.set("question", String(initialQuestionIndex));
  for (const filter of Array.isArray(initialFilter)
    ? initialFilter
    : [initialFilter]) {
    if (typeof filter === "string" && filter.length <= 32)
      params.append("filter", filter);
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

export function readReviewNavigation(search, state) {
  const params = new URLSearchParams(search);
  return {
    ...readResultAttempt(search, state),
    initialQuestionIndex: params.has("question")
      ? params.get("question")
      : state?.initialQuestionIndex,
    initialFilter: params.has("filter")
      ? params.getAll("filter")
      : state?.initialFilter,
  };
}
