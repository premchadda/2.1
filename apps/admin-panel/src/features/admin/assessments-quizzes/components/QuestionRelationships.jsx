import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiClient } from "../../../../shared/lib/dataService.js";

const taxonomy = ["subject", "chapter", "topic", "subtopic"];
const occurrenceFields = [
  ["Official paper", "officialPaperId"],
  ["Official question", "officialQuestionId"],
  ["Official revision", "officialRevision"],
  ["External question", "externalQuestionId"],
  ["Import source", "importedFrom"],
];

function ReferenceList({ rows, empty }) {
  const populated = rows.filter(([, value]) => value != null && value !== "");
  if (!populated.length) return <p>{empty}</p>;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      {populated.map(([label, value]) => (
        <div className="contents" key={label}>
          <dt className="font-medium capitalize">{label}</dt>
          <dd className="break-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Group({ title, children }) {
  return (
    <section className="space-y-1">
      <h4 className="font-semibold text-gray-900 dark:text-gray-100">
        {title}
      </h4>
      {children}
    </section>
  );
}

function QuestionRelationshipData({ questionId }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    apiClient
      .get(
        "/admin/questions/" + encodeURIComponent(questionId) + "/relationships",
        {
          signal: controller.signal,
        },
      )
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (!data?.data) throw new Error("Invalid relationship response");
        setResult({ data: data.data });
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setResult({
            error:
              error.response?.data?.message ||
              "Could not load question relationships.",
          });
        }
      });
    return () => controller.abort();
  }, [questionId, attempt]);

  if (!result)
    return (
      <p role="status" className="text-sm">
        Loading relationships…
      </p>
    );
  if (result.error) {
    return (
      <div className="space-y-2 text-sm">
        <p role="alert">{result.error}</p>
        <button
          type="button"
          className="text-indigo-700 underline dark:text-indigo-300"
          onClick={() => {
            setResult(null);
            setAttempt((count) => count + 1);
          }}
        >
          Retry
        </button>
      </div>
    );
  }

  const {
    publicId,
    occurrence,
    classification,
    placements,
    assets,
    revisions,
    deliveryRevisions = [],
    families = [],
    variants = [],
    identityGraphStatus,
  } = result.data;

  return (
    <div className="space-y-4 text-sm text-gray-700 dark:text-gray-300">
      <Group title="Origin">
        <ReferenceList
          rows={[
            ["Public question ID", publicId],
            ...occurrenceFields.map(([label, field]) => [
              label,
              occurrence?.[field],
            ]),
          ]}
          empty="No origin references recorded."
        />
      </Group>
      <Group title="Classification">
        <ReferenceList
          rows={taxonomy.map((level) => [
            level,
            classification?.[level]?.title ?? classification?.[level]?.id,
          ])}
          empty="No taxonomy links recorded."
        />
      </Group>
      <Group title="Question family">
        {families.length ? (
          <ul className="ml-5 list-disc space-y-1">
            {families.map((family) => (
              <li key={family.id}>{family.title || "Family " + family.id}</li>
            ))}
          </ul>
        ) : identityGraphStatus === "unavailable" ? (
          <p role="status">
            Question families could not be loaded. Close and reopen to retry.
          </p>
        ) : identityGraphStatus === "not_configured" ? (
          <p>Question family data is not configured in this environment.</p>
        ) : (
          <p>No question family recorded.</p>
        )}
        {variants.length > 0 && (
          <ul
            aria-label="Question variants"
            className="divide-y divide-gray-200 dark:divide-gray-700"
          >
            {variants.map((variant) => (
              <li key={variant.id} className="space-y-1 py-2">
                <div className="font-medium">
                  Variant question {variant.questionId}
                </div>
                <ReferenceList
                  rows={[
                    ["Official occurrence", variant.occurrenceId],
                    ["Official paper", variant.officialPaperId],
                    ["Official question", variant.officialQuestionId],
                    ["Official revision", variant.officialRevision],
                    ["Test", variant.testId],
                    ["Source position", variant.sourcePosition],
                  ]}
                  empty="No occurrence references recorded for this variant."
                />
              </li>
            ))}
          </ul>
        )}
      </Group>
      <Group title="Test placements">
        {placements.length ? (
          <ul className="divide-y divide-gray-200 dark:divide-gray-700">
            {placements.map((placement) => (
              <li
                key={[
                  placement.testId,
                  placement.sectionId,
                  placement.orderIndex,
                ].join(":")}
                className="py-2"
              >
                <div className="font-medium">
                  {placement.testTitle ?? "Test " + placement.testId}
                </div>
                <div>
                  {[
                    placement.sectionTitle,
                    placement.questionNumber != null
                      ? "Question " + placement.questionNumber
                      : null,
                    placement.marks != null ? "Marks " + placement.marks : null,
                    placement.negativeMarks != null
                      ? "Penalty " + placement.negativeMarks
                      : null,
                    placement.status,
                    placement.source === "legacy" ? "legacy link" : null,
                    placement.isDeliverable === false
                      ? "not currently delivered"
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p>No test placements recorded.</p>
        )}
      </Group>
      <Group title="Assets">
        {assets.length ? (
          <ul className="ml-5 list-disc space-y-1">
            {assets.map((asset) => (
              <li key={asset.source + ":" + asset.id} className="break-all">
                {[
                  (asset.mimeType ?? asset.type ?? "Asset") +
                    " " +
                    (asset.publicId ?? asset.id),
                  asset.version != null ? "Version " + asset.version : null,
                  asset.status,
                  asset.checksum,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ul>
        ) : (
          <p>No assets recorded.</p>
        )}
      </Group>
      <Group title="Authoring revisions">
        {revisions.length ? (
          <ul className="ml-5 list-disc space-y-1">
            {revisions.map((revision) => (
              <li key={revision.id}>
                {[
                  "Version " + revision.versionNumber,
                  revision.isCurrent ? "current" : null,
                  revision.createdAt,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ul>
        ) : (
          <p>No authoring revisions recorded.</p>
        )}
      </Group>
      {deliveryRevisions.length > 0 && (
        <Group title="Delivered revisions">
          <ul className="ml-5 list-disc space-y-1 break-all">
            {deliveryRevisions.map((revision) => (
              <li
                key={[
                  revision.questionVersionId,
                  revision.questionRevisionId,
                  revision.answerKeyRevisionId,
                ].join(":")}
              >
                {[
                  revision.questionVersionId
                    ? "Version " + revision.questionVersionId
                    : null,
                  revision.questionRevisionId
                    ? "Question " + revision.questionRevisionId
                    : null,
                  revision.answerKeyRevisionId
                    ? "Answer key " + revision.answerKeyRevisionId
                    : null,
                  revision.lastUsedAt,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ul>
        </Group>
      )}
    </div>
  );
}

export default function QuestionRelationships({ questionId }) {
  const [expanded, setExpanded] = useState(false);

  return (
    <section className="space-y-3 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls="question-relationships"
        className="text-sm font-semibold text-indigo-700 dark:text-indigo-300"
        onClick={() => setExpanded((previous) => !previous)}
      >
        Question relationships
      </button>
      {questionId != null && (
        <Link
          to={`/admin/question-intelligence?questionId=${encodeURIComponent(questionId)}`}
          className="ml-3 inline-flex min-h-9 items-center text-sm text-indigo-700 underline dark:text-indigo-300"
        >
          Open in Question Intelligence
        </Link>
      )}
      <div id="question-relationships" hidden={!expanded}>
        {expanded && <QuestionRelationshipData questionId={questionId} />}
      </div>
    </section>
  );
}
