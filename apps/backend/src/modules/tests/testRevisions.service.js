/**
 * Immutable published test revisions.
 *
 * Publishing a test freezes its full configuration (pattern inputs, timing,
 * marking fields, section hierarchy and question placements) into
 * test_revisions.snapshot. Later edits to the live test never rewrite a
 * published revision, and attempts record the revision they started from.
 * Question *content* itself is already pinned per attempt by
 * attempt_question_snapshots (Phase 1), so revisions preserve placement and
 * configuration around that content.
 */

const PLACEMENT_SELECT = `
  SELECT tq.question_id, tq.section_id, tq.question_number, tq.order_index,
         COALESCE(tq.marks, q.marks) AS marks,
         COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks,
         q.public_id, q.public_id_uuid,
         q.question_text, q.question_text_hi, q.options, q.options_hi,
         q.explanation, q.explanation_hi, q.difficulty, q.type,
         q.question_type, q.question_format, q.directions, q.directions_hi,
         q.option_ids, q.correct_option_ids, q.correct_option, q.source_config,
         q.correct_answer, q.passage_id, q.version,
         q.image_asset_id, q.image AS image_url, q.subject_id, q.chapter_id,
         q.topic_id, q.subtopic_id,
         qv.id AS question_version_id,
         pv.id AS passage_version_id,
         pv.version_number AS passage_version_number,
         p.title AS passage_title, p.content AS passage_content,
         p.content_hi AS passage_content_hi
  FROM test_questions tq
  JOIN questions q ON q.id = tq.question_id
  LEFT JOIN LATERAL (
    SELECT id FROM question_versions
    WHERE question_id = q.id AND is_current = true
    ORDER BY version_number DESC LIMIT 1
  ) qv ON true
  LEFT JOIN passages p ON p.id = q.passage_id
  LEFT JOIN LATERAL (
    SELECT id, version_number FROM passage_versions
    WHERE passage_id = q.passage_id
    ORDER BY created_at DESC, version_number DESC LIMIT 1
  ) pv ON q.passage_id IS NOT NULL
  WHERE tq.test_id = $1
    AND COALESCE(tq.is_active, true)
    AND COALESCE(tq.is_deleted, false) = false
    AND q.is_active = true
    AND COALESCE(q.is_deleted, false) = false
  ORDER BY tq.order_index NULLS LAST, tq.question_number NULLS LAST, tq.id
`;

/** Volatile fields excluded from the frozen test config. */
import { createHash } from "node:crypto";
import { readTestContentByPath } from "../../services/import/testContentStorage.js";
import {
  resolveTimingPolicy,
  isSectionalTiming,
} from "../../shared/utils/timingPolicy.js";
import {
  planFileTimingSections,
  insertFileTimingSections,
  invalidTimingConfiguration,
} from "./fileSectionTiming.js";

const VOLATILE_TEST_FIELDS = new Set([
  "created_at",
  "updated_at",
  "published_at",
  "started_at",
  "last_activity_at",
  "attempt_count",
  "total_attempts",
]);

const passageHashOf = (p) =>
  p?.passage_id == null && !p?.passage_content
    ? null
    : createHash("sha256")
        .update(
          JSON.stringify([
            p.passage_title ?? null,
            p.passage_content ?? null,
            p.passage_content_hi ?? null,
          ]),
        )
        .digest("hex");

export const buildTestRevisionSnapshot = ({
  test,
  sections = [],
  placements = [],
  source = "publish",
}) => {
  const testConfig = {};
  for (const [key, value] of Object.entries(test || {})) {
    if (!VOLATILE_TEST_FIELDS.has(key)) testConfig[key] = value;
  }
  return {
    format: 2,
    source,
    publishedAt: new Date().toISOString(),
    test: testConfig,
    sections: sections.map((s) => ({ ...s })),
    placements: placements.map((p) => ({
      ...p,
      passage_hash: passageHashOf(p),
    })),
  };
};

export const publishTestRevision = async (
  client,
  testId,
  userId = null,
  { source = "publish", includeSnapshot = true } = {},
) => {
  // Publication and lazy initialization share the same transaction lock.
  // Recheck in a separate statement after waiting so a concurrent committed
  // publication is visible. Never supersede a revision just to pin an attempt.
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('test_revision:' || $1::text))",
    [testId],
  );
  const backfill = source === "backfill";
  if (backfill) {
    const latest = await getLatestPublishedRevision(client, testId, {
      includeSnapshot,
    });
    if (latest) return latest;
  }
  const { rows: testRows } = await client.query(
    "SELECT * FROM tests WHERE id = $1",
    [testId],
  );
  if (!testRows[0]) return null;
  if (
    backfill &&
    String(testRows[0].status || "").toLowerCase() !== "published"
  )
    return null;

  // This is one checked-out PostgreSQL client. Parallel promises would only
  // queue these queries internally and pg 9 removes that API behavior.
  const { rows: storedSections } = await client.query(
    `SELECT * FROM test_sections WHERE test_id = $1
     ORDER BY display_order NULLS LAST, id`,
    [testId],
  );
  let sections = storedSections;
  const test = testRows[0];
  let policy = resolveTimingPolicy(test, sections);
  if (
    source === "publish" &&
    isSectionalTiming(policy) &&
    !sections.length &&
    test.content_source === "json-file" &&
    test.content_path
  ) {
    // Only an explicit admin publication may restore missing metadata.
    // Existing attempts and their published revisions are not rewritten.
    const content = await readTestContentByPath(test.content_path, testId);
    const timingRows = planFileTimingSections(test, content.sections);
    sections = await insertFileTimingSections(
      client,
      testId,
      test.test_category_id,
      timingRows,
    );
    policy = resolveTimingPolicy(test, sections);
  }
  if (
    isSectionalTiming(policy) &&
    (!(policy.units || []).length ||
      policy.units.some(
        (unit) => !Number.isFinite(unit.seconds) || unit.seconds <= 0,
      ))
  ) {
    throw invalidTimingConfiguration();
  }
  const { rows: placements } = await client.query(PLACEMENT_SELECT, [testId]);
  const { rows: versionRows } = await client.query(
    `SELECT COALESCE(MAX(version_number), 0) + 1 AS next
     FROM test_revisions WHERE test_id = $1`,
    [testId],
  );

  const snapshot = buildTestRevisionSnapshot({
    test: testRows[0],
    sections,
    placements,
    source,
  });
  const versionNumber = Number(versionRows[0]?.next) || 1;

  if (!backfill) {
    await client.query(
      `UPDATE test_revisions SET status = 'superseded'
       WHERE test_id = $1 AND status = 'published'`,
      [testId],
    );
  }
  const serializedSnapshot = JSON.stringify(snapshot);
  const { rows } = await client.query(
    `INSERT INTO test_revisions (test_id, version_number, status, snapshot, changed_by)
     VALUES ($1, $2, 'published', $3, $4)
     RETURNING id, test_id, version_number, status, created_at${backfill && includeSnapshot ? ", xmin::text AS snapshot_version" : ""}`,
    [testId, versionNumber, serializedSnapshot, userId],
  );
  // Return the exact serialized payload to the attempt pinning caller,
  // without another database read. Explicit admin publication keeps its
  // existing summary-only response (the snapshot includes answer keys).
  return backfill && includeSnapshot && rows[0]
    ? { ...rows[0], snapshot: JSON.parse(serializedSnapshot) }
    : rows[0];
};

// Bounded process-local cache for the immutable payload prepared and COMMITTED
// during instructions. Authorize each read against the database's current
// published row; a republish, deletion, or even in-place DB edit cannot reuse it.
const preparedSnapshots = new Map();
const PREPARED_SNAPSHOT_BYTES = 4 * 1024 * 1024;
const PREPARED_SNAPSHOT_LIMIT = 8;
const PREPARED_SNAPSHOT_TTL_MS = 120_000;
let preparedSnapshotBytes = 0;

function discardPreparedSnapshot(key) {
  const cached = preparedSnapshots.get(key);
  if (!cached) return;
  preparedSnapshotBytes -= cached.bytes;
  preparedSnapshots.delete(key);
}

function rememberPreparedSnapshot(testId, revision, artifact) {
  if (!revision?.id || !revision.snapshot_version || !revision.snapshot) return;
  const key = String(testId);
  const serialized = JSON.stringify(revision.snapshot);
  const artifactSerialized = artifact ? JSON.stringify(artifact) : null;
  const bytes =
    Buffer.byteLength(serialized, "utf8") +
    (artifactSerialized ? Buffer.byteLength(artifactSerialized, "utf8") : 0);
  if (bytes > PREPARED_SNAPSHOT_BYTES) return;
  discardPreparedSnapshot(key);
  while (
    preparedSnapshots.size >= PREPARED_SNAPSHOT_LIMIT ||
    preparedSnapshotBytes + bytes > PREPARED_SNAPSHOT_BYTES
  ) {
    discardPreparedSnapshot(preparedSnapshots.keys().next().value);
  }
  preparedSnapshots.set(key, {
    id: String(revision.id),
    version: String(revision.snapshot_version),
    serialized,
    artifactSerialized,
    bytes,
    expiresAt: Date.now() + PREPARED_SNAPSHOT_TTL_MS,
  });
  preparedSnapshotBytes += bytes;
}

export const getLatestPublishedRevision = async (
  client,
  testId,
  { includeSnapshot = false, usePreparedSnapshot = false } = {},
) => {
  const key = String(testId);
  let cached =
    includeSnapshot && usePreparedSnapshot ? preparedSnapshots.get(key) : null;
  if (cached && cached.expiresAt <= Date.now()) {
    discardPreparedSnapshot(key);
    cached = null;
  }
  if (cached) {
    const { rows } = await client.query(
      `SELECT id, test_id, version_number, status, created_at,
              xmin::text AS snapshot_version,
              CASE WHEN id = $2::uuid AND xmin::text = $3
                THEN NULL ELSE snapshot END AS snapshot
       FROM test_revisions WHERE test_id = $1 AND status = 'published'
       ORDER BY version_number DESC LIMIT 1`,
      [testId, cached.id, cached.version],
    );
    const row = rows[0];
    if (
      row &&
      String(row.id) === cached.id &&
      String(row.snapshot_version) === cached.version
    ) {
      return Object.defineProperties(
        { ...row, snapshot: JSON.parse(cached.serialized) },
        {
          preparedSnapshotHit: { value: true, enumerable: false },
          ...(cached.artifactSerialized
            ? {
                preparedArtifact: {
                  value: JSON.parse(cached.artifactSerialized),
                  enumerable: false,
                },
              }
            : {}),
        },
      );
    }
    discardPreparedSnapshot(key);
    return row || null;
  }
  const { rows } = await client.query(
    `SELECT id, test_id, version_number, status, created_at${includeSnapshot ? ", snapshot" : ""}${usePreparedSnapshot && includeSnapshot ? ", xmin::text AS snapshot_version" : ""}
     FROM test_revisions
     WHERE test_id = $1 AND status = 'published'
     ORDER BY version_number DESC LIMIT 1`,
    [testId],
  );
  return rows[0] || null;
};

export const listTestRevisions = async (client, testId) => {
  const { rows } = await client.query(
    `SELECT id, test_id, version_number, status, changed_by, created_at,
            jsonb_array_length(COALESCE(snapshot->'placements', '[]'::jsonb)) AS placement_count
     FROM test_revisions
     WHERE test_id = $1
     ORDER BY version_number DESC`,
    [testId],
  );
  return rows;
};

/**
 * Pinned adaptive revisions can be large. Optional bounded server-only reuse
 * avoids retransmitting the full immutable snapshot each question. Every
 * hit still reads the exact visible revision row under the caller's existing
 * RLS identity and verifies xmin; never return cached content for a missing,
 * inaccessible or replaced revision. Share the established 4 MiB / 8-entry
 * / 120s prepared-snapshot budget rather than adding unbounded RAM.
 */
export const getTestRevision = async (
  client,
  testId,
  revisionId,
  { usePreparedSnapshot = false } = {},
) => {
  if (!usePreparedSnapshot) {
    const { rows } = await client.query(
      "SELECT * FROM test_revisions WHERE id = $1 AND test_id = $2",
      [revisionId, testId],
    );
    return rows[0] || null;
  }
  const key = "pinned:" + String(testId) + ":" + String(revisionId);
  let cached = preparedSnapshots.get(key);
  if (cached && cached.expiresAt <= Date.now()) {
    discardPreparedSnapshot(key);
    cached = null;
  }
  // The cache key is merely a lookup hint; PostgreSQL checks RLS on every
  // request and computes the version within the same statement snapshot.
  const { rows } = await client.query(
    cached
      ? `SELECT id,test_id,version_number,status,created_at,xmin::text AS snapshot_version,
              CASE WHEN xmin::text=$3 THEN NULL ELSE snapshot END AS snapshot
         FROM test_revisions WHERE id = $1 AND test_id = $2`
      : `SELECT id,test_id,version_number,status,created_at,xmin::text AS snapshot_version,snapshot
         FROM test_revisions WHERE id = $1 AND test_id = $2`,
    cached ? [revisionId, testId, cached.version] : [revisionId, testId],
  );
  const row = rows[0];
  if (
    !row ||
    String(row.id) !== String(revisionId) ||
    String(row.test_id) !== String(testId) ||
    !["published", "superseded"].includes(row.status)
  ) {
    discardPreparedSnapshot(key);
    return row || null;
  }
  if (
    cached &&
    String(row.snapshot_version) === cached.version &&
    row.snapshot === null
  ) {
    return { ...row, snapshot: JSON.parse(cached.serialized) };
  }
  discardPreparedSnapshot(key);
  // Skip expensive serialization of very large adaptive pools before the
  // existing byte cap. Oversized revisions still return their original
  // DB payload, never a truncated or stale snapshot.
  if (
    Array.isArray(row.snapshot?.placements) &&
    row.snapshot.placements.length > 2000
  )
    return row;
  rememberPreparedSnapshot(key, row);
  return row;
};

/**
 * Backward-compatible initialization: published tests that predate
 * revisions get a baseline revision (source "backfill") from their current
 * published configuration the first time one is requested. Unpublished
 * tests return null and keep using live config.
 */
export const ensureInitialRevision = async (
  client,
  testId,
  userId = null,
  { includeSnapshot = true, usePreparedSnapshot = false } = {},
) => {
  // The attempt pinning caller always needs the immutable snapshot. Return it
  // with the latest published identity instead of fetching it in a second RTT.
  const latest = await getLatestPublishedRevision(client, testId, {
    includeSnapshot,
    usePreparedSnapshot,
  });
  if (latest) return latest;
  return publishTestRevision(client, testId, userId, {
    source: "backfill",
    includeSnapshot,
  });
};

// Instruction-only work is optional and bounded. No speculative attempts,
// timers, or question responses. Existing revisions are never rewritten.
const preparationCooldown = new Map();
const PREPARE_COOLDOWN_MS = 60_000;
const PREPARE_MAX_USERS = 256;
let preparationBusy = false;

export async function prepareInitialTestRevision(
  pool,
  testId,
  userId,
  { prepareArtifact } = {},
) {
  const now = Date.now();
  const key = String(userId);
  if (
    preparationBusy ||
    now - (preparationCooldown.get(key) ?? 0) < PREPARE_COOLDOWN_MS
  ) {
    return { prepared: false, reason: "busy_or_recent" };
  }
  preparationBusy = true;
  preparationCooldown.delete(key);
  while (preparationCooldown.size >= PREPARE_MAX_USERS) {
    preparationCooldown.delete(preparationCooldown.keys().next().value);
  }
  preparationCooldown.set(key, now);
  let client;
  let began = false;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    began = true;
    // Speculative work yields immediately to an actual start/publication.
    const { rows } = await client.query(
      "SELECT pg_try_advisory_xact_lock(hashtext('test_revision:' || $1::text)) AS locked",
      [testId],
    );
    if (!rows[0]?.locked) {
      await client.query("ROLLBACK");
      began = false;
      return { prepared: false, reason: "busy" };
    }
    const revision = await ensureInitialRevision(client, testId, userId, {
      includeSnapshot: true,
      usePreparedSnapshot: true,
    });
    const artifact =
      revision?.preparedArtifact ??
      (revision?.id && revision?.snapshot && prepareArtifact
        ? await prepareArtifact(client, revision)
        : null);
    await client.query("COMMIT");
    began = false;
    rememberPreparedSnapshot(testId, revision, artifact);
    return { prepared: Boolean(revision?.id) };
  } catch (error) {
    if (began) await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    try {
      client?.release();
    } finally {
      preparationBusy = false;
    }
  }
}

export const getTestRevisionById = async (
  client,
  revisionId,
  { includePlacements = true } = {},
) => {
  if (!revisionId) return null;
  const sql = includePlacements
    ? "SELECT * FROM test_revisions WHERE id = $1"
    : `SELECT id, test_id, version_number, status, changed_by, created_at,
              CASE
                WHEN jsonb_typeof(snapshot) = 'object' THEN snapshot - 'placements'
                ELSE snapshot
              END AS snapshot
       FROM test_revisions
       WHERE id = $1`;
  const { rows } = await client.query(sql, [revisionId]);
  return rows[0] || null;
};
