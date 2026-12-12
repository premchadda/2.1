export async function runFullTestPreflight({
  file,
  selectedTests,
  strict,
  preview,
  loadTest,
  signal,
}) {
  const json = loadTest ? null : JSON.parse(await file.text());
  const tests = Array.isArray(json)
    ? json
    : Array.isArray(json?.tests)
      ? json.tests
      : [json];
  const results = [];

  // Send the selected tests one at a time so large uploads do not fan out.
  for (const { index, title } of selectedTests) {
    if (signal.aborted) break;

    const result = { index, title, warnings: [], errors: [] };
    results.push(result);

    let test;
    try {
      test = loadTest ? await loadTest(index) : tests[index];
    } catch (error) {
      if (signal.aborted) break;
      result.errors.push(error.response?.data?.message || error.message);
      break;
    }
    if (!test || !Array.isArray(test.sections)) {
      result.errors.push("The selected test has no sections array.");
      continue;
    }

    const payload = new FormData();
    payload.append(
      "file",
      new File([JSON.stringify(test)], `test-${index + 1}.json`, {
        type: "application/json",
      }),
    );
    payload.append("strict", String(strict));
    try {
      const { data } = await preview(payload, { signal });
      const diagnostics = data?.data;
      if (!diagnostics || data.success === false) {
        throw new Error(data?.message || "The preflight returned no results.");
      }
      result.warnings = diagnostics.warnings ?? [];
      result.errors = diagnostics.errors ?? [];
      result.questionsFound = diagnostics.questionsFound;
    } catch (error) {
      if (signal.aborted) break;
      result.errors.push(
        error.response?.data?.message || error.message || "Preflight failed.",
      );
    }
  }

  return results;
}

export function formatImportDiagnostic(diagnostic) {
  if (typeof diagnostic === "string") return diagnostic;
  const message =
    diagnostic?.message ?? diagnostic?.error ?? diagnostic?.reason;
  const location = [
    diagnostic?.sectionId != null && `Section ${diagnostic.sectionId}`,
    diagnostic?.questionId != null && `Question ${diagnostic.questionId}`,
  ].filter(Boolean);
  return [...location, message || "Unspecified import issue"].join(" — ");
}
