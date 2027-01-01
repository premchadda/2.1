import { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { adminAPI } from "../../../../shared/lib/dataService";
import MathRenderer from "../../../../shared/components/MathRenderer";
import { getTestId } from "./questionHelpers.js";

export const isJsonFileTest = (test) =>
  (test?.contentSource ?? test?.content_source) === "json-file";

const PAGE_SIZE = 20;
const initial = { page: 1, section: "", attempt: 0 };

export function useJsonTestQuestionPreview(test) {
  const testId = isJsonFileTest(test) ? String(getTestId(test) ?? "") : "";
  const [selection, setSelection] = useState({ testId: "", ...initial });
  const { page, section, attempt } =
    selection.testId === testId ? selection : initial;
  const requestKey = JSON.stringify([testId, page, section, attempt]);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!testId) return;
    let current = true;
    const controller = new AbortController();
    setResult(null);
    adminAPI.apiClient
      .get(`/admin/questions/file-preview/${encodeURIComponent(testId)}`, {
        signal: controller.signal,
        params: { page, limit: PAGE_SIZE, ...(section ? { section } : {}) },
      })
      .then((response) => {
        if (!current) return;
        if (!response.data?.success || !Array.isArray(response.data.data)) {
          throw new Error("Could not read saved JSON questions.");
        }
        setResult({ key: requestKey, data: response.data });
      })
      .catch((error) => {
        if (!current) return;
        setResult({
          key: requestKey,
          error:
            error?.response?.data?.message ||
            "Could not read saved JSON questions. Please retry.",
        });
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [testId, page, section, requestKey]);

  const matching = result?.key === requestKey ? result : null;
  return {
    enabled: Boolean(testId),
    page,
    section,
    loading: Boolean(testId) && !matching,
    data: matching?.data,
    error: matching?.error,
    choosePage: (next) =>
      setSelection({ testId, page: next, section, attempt }),
    chooseSection: (next) =>
      setSelection({ testId, page: 1, section: next, attempt }),
    retry: () => setSelection({ testId, page, section, attempt: attempt + 1 }),
  };
}

export default function JsonTestQuestionPreview({
  preview,
  onQuestionPreview,
}) {
  if (!preview?.enabled) return null;
  const { data, loading, error, page, section } = preview;
  return (
    <section aria-label="Saved JSON question preview" className="space-y-3">
      <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 p-3 text-xs text-indigo-800 dark:text-indigo-200">
        <strong>Stored JSON · Read-only preview</strong>
        <p>
          These questions are stored in the test file, not the database question
          bank. Edit or replace the original file through the import workflow.
        </p>
      </div>
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold">
            {data.totalQuestions} saved questions
          </span>
          <label className="text-xs">
            Section{" "}
            <select
              value={section}
              onChange={(event) => preview.chooseSection(event.target.value)}
              aria-label="Filter saved JSON questions by section"
              className="rounded-lg border p-2 bg-white dark:bg-gray-800"
            >
              <option value="">All sections</option>
              {data.sections?.map(({ name, count }) => (
                <option key={name} value={name}>
                  {name} ({count})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {loading ? (
        <p role="status" className="p-4 text-sm text-gray-500">
          Loading saved JSON questions…
        </p>
      ) : error ? (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 p-3 text-sm"
        >
          <p>{error}</p>
          <button
            type="button"
            onClick={preview.retry}
            className="mt-2 underline font-semibold"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {data?.declaredQuestions > 0 &&
            data.declaredQuestions !== data.totalQuestions && (
              <p
                role="status"
                className="text-xs text-amber-700 dark:text-amber-300"
              >
                Test metadata declares {data.declaredQuestions} questions; the
                saved file contains {data.totalQuestions}.
              </p>
            )}
          {data?.data?.length === 0 && (
            <p className="p-4 text-sm text-gray-500">
              No saved questions in this selection.
            </p>
          )}
          <div className="space-y-2">
            {data?.data?.map((question) => (
              <button
                type="button"
                key={question.previewKey}
                onClick={() => onQuestionPreview?.(question)}
                className="w-full text-left rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3 space-y-1 hover:border-indigo-400"
              >
                <span className="block text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                  Q{question.questionNumber} · {question.section}
                </span>
                <div className="text-sm">
                  <MathRenderer
                    content={question.questionText || question.questionTextHi}
                  />
                </div>
                <span className="block text-xs text-gray-500">
                  Preview question, options &amp; explanation
                </span>
              </button>
            ))}
          </div>
          {data?.pagination?.totalPages > 1 && (
            <nav
              aria-label="Saved JSON question pages"
              className="flex justify-between items-center gap-2 text-sm"
            >
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => preview.choosePage(page - 1)}
                className="rounded-lg border px-3 py-2 disabled:opacity-40"
              >
                Previous
              </button>
              <span>
                Page {page} of {data.pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={page >= data.pagination.totalPages}
                onClick={() => preview.choosePage(page + 1)}
                className="rounded-lg border px-3 py-2 disabled:opacity-40"
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}

JsonTestQuestionPreview.propTypes = {
  preview: PropTypes.object,
  onQuestionPreview: PropTypes.func,
};
