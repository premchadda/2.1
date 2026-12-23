import {
  ensureInitialRevision,
  getTestRevisionById,
} from "./testRevisions.service.js";
import { saveAttemptQuestionSnapshots } from "./test.helpers.js";

export class AttemptRevisionUnavailable extends Error {
  constructor(reason) {
    super(
      reason === "missing-publication"
        ? "Published test revision could not be pinned"
        : "Pinned test revision snapshot is unavailable",
    );
    this.name = "AttemptRevisionUnavailable";
    this.reason = reason;
    this.code = "REVISION_UNAVAILABLE";
    this.status = 409;
  }
}

/**
 * Read the full published revision before preparing any attempt questions.
 * Only callers retaining legacy behavior opt into a savepoint/fallback. The
 * live engine and published standard tests never swallow storage failures.
 */
export const resolveAttemptStartRevision = async (
  client,
  testId,
  userId,
  { required = false, onLegacyInitializationError } = {},
) => {
  let summary;
  if (onLegacyInitializationError) {
    try {
      await client.query("SAVEPOINT revision_pin");
      summary = await ensureInitialRevision(client, testId, userId, {
        usePreparedSnapshot: true,
      });
      await client.query("RELEASE SAVEPOINT revision_pin");
    } catch (error) {
      try {
        await client.query("ROLLBACK TO SAVEPOINT revision_pin");
      } catch {
        // The caller still owns its outer transaction.
      }
      onLegacyInitializationError(error);
      return null;
    }
  } else {
    summary = await ensureInitialRevision(client, testId, userId, {
      usePreparedSnapshot: true,
    });
  }

  if (!summary?.id) {
    if (required) throw new AttemptRevisionUnavailable("missing-publication");
    return null;
  }
  if (summary.snapshot && typeof summary.snapshot === "object") return summary;

  const revision = await getTestRevisionById(client, summary.id);
  if (!revision && !onLegacyInitializationError) {
    throw new AttemptRevisionUnavailable("missing-snapshot");
  }
  return revision;
};

/** Columns and JSON metadata are separate persistence formats for the same pin. */
export const attemptRevisionMetadata = (revision) =>
  revision
    ? {
        testRevisionId: revision.id,
        testRevisionVersion: revision.version_number,
      }
    : {};

/**
 * Freeze the already prepared question ordering in the current transaction.
 * Standard and live tests intentionally keep their own preparation policies.
 * Return the same metadata the storage layer has just recorded, so later
 * metadata writes (e.g. sectional timer seeding) cannot lose the snapshot pin.
 */
export const persistAttemptSnapshot = async (
  client,
  attemptId,
  questions,
  testConfig,
  revision,
  {
    newlyInsertedAttempt = false,
    onFreshDeliveryQuestions,
    allowArtifact = false,
    ownerId,
    testId,
  } = {},
) => {
  let artifactHash;
  const deliveryQuestions = await saveAttemptQuestionSnapshots(
    client,
    attemptId,
    questions,
    {
      newlyInsertedAttempt,
      ...(allowArtifact && revision?.preparedArtifact
        ? {
            ownerId,
            testId,
            preparedArtifact: revision.preparedArtifact,
            revisionId: revision.id,
            onArtifactPinned: (hash) => {
              artifactHash = hash;
            },
          }
        : {}),
      returnDeliveryQuestions: typeof onFreshDeliveryQuestions === "function",
      jsonContent:
        (testConfig.contentSource ?? testConfig.content_source) === "json-file",
    },
  );
  if (deliveryQuestions?.length) onFreshDeliveryQuestions?.(deliveryQuestions);
  return {
    ...attemptRevisionMetadata(revision),
    ...(artifactHash ? { artifactSnapshot: true, artifactHash } : {}),
    ...(questions.length > 0
      ? { questionSnapshotCount: questions.length }
      : {}),
  };
};
