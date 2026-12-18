import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { apiClient } from "../../../shared/lib/dataService.js";

const panel =
  "min-w-0 space-y-3 rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-900";
const control =
  "min-h-11 min-w-0 max-w-full rounded-lg border border-gray-300 px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-800";
const labels = {
  content_match: "Matching content",
  numeric_variant_candidate: "Changed-data candidate",
  official_revision: "Same occurrence, different revision",
  family_variant: "Related family variant",
};
const levels = ["subject", "chapter", "topic", "subtopic"];
const identifier =
  /^(?:[1-9][0-9]{0,9}|(?:[a-z]{2,8}_)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function isValidSearchTerm(term) {
  return (
    term.length >= 3 &&
    /[\p{Letter}\p{Number}]/u.test(term) &&
    !/[%_]/.test(term)
  );
}

function decodeHtmlEntities(text) {
  return text.replace(
    /&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));/gi,
    (match, hex, dec, name) => {
      if (hex) {
        const codePoint = parseInt(hex, 16);
        return codePoint >= 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      if (dec) {
        const codePoint = parseInt(dec, 10);
        return codePoint >= 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      const key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key)
        ? NAMED_ENTITIES[key]
        : match;
    },
  );
}

function formatQuestionExcerpt(raw) {
  const stripped = String(raw ?? "").replace(/<[^>]*>/g, " ");
  return decodeHtmlEntities(stripped).replace(/\s+/g, " ").trim().slice(0, 160);
}

function QuestionGraph({ data, onExplore }) {
  const [filter, setFilter] = useState("all");
  const variants = data.variants ?? [];
  const related = variants.filter(
    (row) => String(row.questionId) !== String(data.questionId),
  );
  const visible = related.filter(
    (row) =>
      filter === "all" || (row.relationshipType ?? "family_variant") === filter,
  );
  const breadcrumb = levels
    .map((level) => data.classification?.[level]?.title)
    .filter(Boolean);
  const families = Array.isArray(data.families)
    ? data.families.filter(Boolean)
    : [];
  const family = families[0];
  const subjectId = data.classification?.subject?.id;
  const topicId = data.classification?.topic?.id;
  const builderScope =
    subjectId == null
      ? null
      : new URLSearchParams({
          subjectId: String(subjectId),
          ...(topicId == null ? {} : { topicId: String(topicId) }),
        });
  const changed = related.find(
    (row) => row.relationshipType === "numeric_variant_candidate",
  );
  const repeated = related.find(
    (row) => row.relationshipType === "content_match",
  );
  const distinct = new Set(
    variants.map((row) => row.occurrenceId).filter(Boolean),
  ).size;

  return (
    <div className="space-y-4">
      <section className={panel}>
        <h2 className="text-lg font-semibold">Question #{data.questionId}</h2>
        <p className="break-words text-sm">
          {breadcrumb.join(" / ") || "No taxonomy linked"}
        </p>
        {families.length > 1 ? (
          <div className="space-y-1 text-sm">
            <p className="font-medium">Question families ({families.length})</p>
            <ul
              aria-label="Question families"
              className="list-disc space-y-0.5 pl-5"
            >
              {families.map((item, index) => (
                <li
                  key={item.id ?? `${item.title ?? "family"}-${index}`}
                  className="break-words"
                >
                  {item.title || "Untitled question family"}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="break-words text-sm">
            {family?.title ||
              (family ? "Untitled question family" : "No family loaded")}
          </p>
        )}
        <p className="break-words text-sm">
          {
            variants.find((row) => row.relationshipType === "anchor")
              ?.questionExcerpt
          }
        </p>
        {data.occurrence?.officialPaperId && (
          <p className="break-all text-sm">
            Imported paper reference: {data.occurrence.officialPaperId}. A
            reference alone is not verification.
          </p>
        )}
      </section>
      {data.identityGraphStatus === "ready" && family && (
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[
            ["Related variants", related.length],
            [
              "Matching content",
              related.filter((row) => row.relationshipType === "content_match")
                .length,
            ],
            ["Recorded occurrences", distinct],
            [
              "Variants without sources",
              related.filter((row) => !row.occurrenceId).length,
            ],
          ].map(([label, count]) => (
            <div className={panel} key={label}>
              <dt className="text-sm">{label}</dt>
              <dd className="text-2xl font-semibold">{count}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={panel}>
          <h2 className="text-lg font-semibold">Family relationships</h2>
          {data.identityGraphStatus !== "ready" ? (
            <p role="status" className="text-sm">
              {data.identityGraphStatus === "not_configured"
                ? "The question graph is not configured in this environment."
                : "The family graph is unavailable. Try refreshing."}
            </p>
          ) : (
            <>
              <p className="text-sm">
                Matching wording and options do not prove a cross-shift repeat.
                Occurrences are stored source references, not independent
                verification.
              </p>
              {data.identityGraphTruncated && (
                <p role="status" className="text-sm">
                  Showing the first 50 family records. Counts apply only to this
                  sample.
                </p>
              )}
              {!related.length ? (
                <p className="text-sm">
                  {family
                    ? "No other questions in this family sample."
                    : "This question has no recorded family."}
                </p>
              ) : (
                <>
                  <label className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center">
                    Relationship type
                    <select
                      className={control}
                      value={filter}
                      onChange={(event) => setFilter(event.target.value)}
                    >
                      <option value="all">All relationships</option>
                      {Object.entries(labels).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!visible.length ? (
                    <p className="text-sm">
                      No matching relationship type in this sample.
                    </p>
                  ) : (
                    <ol className="space-y-2 border-l-2 border-indigo-200 pl-3 dark:border-indigo-800">
                      {visible.map((row) => (
                        <li
                          key={row.id}
                          className="space-y-1 rounded-lg bg-gray-50 p-3 text-sm dark:bg-gray-800"
                        >
                          <p className="font-semibold">
                            {labels[row.relationshipType] ??
                              labels.family_variant}
                          </p>
                          <p className="break-words">
                            {row.questionExcerpt ||
                              (row.questionId
                                ? "Question #" + row.questionId
                                : "Question no longer linked")}
                          </p>
                          <p className="break-all text-xs">
                            {row.occurrenceId
                              ? [
                                  row.testTitle || row.officialPaperId,
                                  row.officialQuestionId &&
                                    "Official question " +
                                      row.officialQuestionId,
                                  row.officialRevision &&
                                    "Revision " + row.officialRevision,
                                ]
                                  .filter(Boolean)
                                  .join(" · ") || "Source occurrence recorded"
                              : "No source occurrence recorded"}
                          </p>
                          {row.questionId && (
                            <button
                              type="button"
                              className="min-h-11 text-indigo-700 underline dark:text-indigo-300"
                              onClick={() => onExplore(row.questionId)}
                            >
                              Explore question #{row.questionId}
                            </button>
                          )}
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              )}
            </>
          )}
        </section>
        <section className={panel}>
          <h2 className="text-lg font-semibold">New-format practice ideas</h2>
          <p className="text-sm">
            Editorial suggestions, not predictions or PYQs. Review the result
            and label it Original practice.
          </p>
          {builderScope && (
            <Link
              to={`/admin/ai-test-builder?${builderScope}`}
              className="inline-flex min-h-11 items-center text-sm font-semibold text-indigo-700 underline dark:text-indigo-300"
            >
              Build a test from this topic
            </Link>
          )}
          {!family && !breadcrumb.length ? (
            <p className="text-sm">
              Record a classification or family before using this question as a
              practice blueprint.
            </p>
          ) : (
            <ul className="space-y-3 text-sm">
              <li>
                <strong>Change the inputs, keep the skill</strong>
                <p>
                  {changed
                    ? "Compare the changed values in question #" +
                      changed.questionId +
                      " before drafting an example."
                    : "Draft a fresh example for " +
                      (breadcrumb.at(-1) ||
                        family?.title ||
                        "the same concept") +
                      "."}{" "}
                  Validate the new answer and distractors.
                </p>
              </li>
              <li>
                <strong>Ask from a different angle</strong>
                <p>
                  Try a short scenario, choosing the reason, or spotting an
                  error. Check difficulty separately from wording changes.
                </p>
              </li>
              {repeated && (
                <li>
                  <strong>Test understanding rather than recall</strong>
                  <p>
                    Question #{repeated.questionId} has matching content. Test
                    the concept through a new application instead of repeating
                    the wording.
                  </p>
                </li>
              )}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

export default function QuestionIntelligence() {
  const [params, setParams] = useSearchParams();
  const rawId = params.get("questionId") ?? params.get("question");
  const question = identifier.test(rawId ?? "") ? rawId : null;
  const rawSearch = params.get("search")?.trim() ?? "";
  const search = !question && isValidSearchTerm(rawSearch) ? rawSearch : "";
  const [input, setInput] = useState(question ?? search);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setInput(question ?? search);
    setInvalid(false);
  }, [question, search]);
  const openQuestion = (id) => {
    if (!identifier.test(String(id))) return;
    setInput(String(id));
    setInvalid(false);
    setParams({ questionId: String(id) });
  };
  const graph = useQuery({
    queryKey: ["admin", "question-intelligence", question],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get(
        "/admin/questions/" + encodeURIComponent(question) + "/relationships",
        { signal },
      );
      if (!response.data?.data)
        throw new Error("No relationship data returned");
      return response.data.data;
    },
    enabled: Boolean(question),
    retry: false,
    staleTime: 60_000,
  });
  const results = useQuery({
    queryKey: ["admin", "question-intelligence-search", search],
    queryFn: async ({ signal }) => {
      const response = await apiClient.get("/admin/questions", {
        signal,
        params: { search, limit: 12 },
      });
      if (!Array.isArray(response.data?.data))
        throw new Error("No question data returned");
      return response.data.data;
    },
    enabled: Boolean(search),
    retry: false,
    staleTime: 60_000,
  });

  return (
    <section className="min-w-0 space-y-4 text-gray-900 dark:text-gray-100">
      <header>
        <h1 className="text-2xl font-semibold">Question Intelligence</h1>
        <p className="text-sm">
          Trace question families and use observed variants to plan new
          practice.
        </p>
      </header>
      <form
        className={panel}
        onSubmit={(event) => {
          event.preventDefault();
          const term = input.trim();
          if (identifier.test(term)) {
            openQuestion(term);
            return;
          }
          if (!isValidSearchTerm(term)) {
            setInvalid(true);
            return;
          }
          setInvalid(false);
          setParams({ search: term });
        }}
      >
        <label
          htmlFor="question-intelligence-search"
          className="block font-medium"
        >
          Question ID or search text
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="question-intelligence-search"
            className={control + " min-w-0 flex-1"}
            value={input}
            maxLength={120}
            onChange={(event) => {
              setInput(event.target.value);
              setInvalid(false);
            }}
          />
          <button
            type="submit"
            className="min-h-11 rounded-lg bg-indigo-700 px-4 font-medium text-white hover:bg-indigo-800"
          >
            Find question
          </button>
        </div>
        {invalid && (
          <p role="alert" className="text-sm">
            Enter a question ID or at least three characters without wildcard
            symbols.
          </p>
        )}
      </form>
      {search && (
        <section className={panel}>
          <h2 className="font-semibold">Search results</h2>
          {results.isFetching ? (
            <p role="status">Searching the question bank…</p>
          ) : results.isError ? (
            <p role="alert">
              Search could not be loaded.{" "}
              <button
                type="button"
                className="underline"
                onClick={() => results.refetch()}
              >
                Retry search
              </button>
            </p>
          ) : results.data?.length ? (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {results.data.map((row) => (
                <li key={row.id ?? row._id}>
                  <button
                    type="button"
                    className="min-h-11 w-full break-words py-2 text-left text-sm text-indigo-700 dark:text-indigo-300"
                    onClick={() => openQuestion(row.id ?? row._id)}
                  >
                    #{row.id ?? row._id} ·{" "}
                    {formatQuestionExcerpt(
                      row.question_text ?? row.questionText ?? "",
                    ) || "Open relationships"}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p>No active questions matched that search.</p>
          )}
        </section>
      )}
      {!question && !search && (
        <p className="text-sm">
          Find a question to see its classification, recorded occurrences, and
          related formats.
        </p>
      )}
      {question && graph.isPending && (
        <p role="status">Loading question relationships…</p>
      )}
      {question && graph.isError && (
        <p role="alert">
          {graph.error?.response?.status === 404
            ? "Question not found."
            : "Could not load this question."}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => graph.refetch()}
          >
            Retry relationships
          </button>
        </p>
      )}
      {question && graph.data && (
        <>
          <button
            type="button"
            className={control}
            disabled={graph.isFetching}
            onClick={() => graph.refetch()}
          >
            {graph.isFetching ? "Refreshing…" : "Refresh relationships"}
          </button>
          <QuestionGraph
            key={question}
            data={graph.data}
            onExplore={openQuestion}
          />
        </>
      )}
    </section>
  );
}
