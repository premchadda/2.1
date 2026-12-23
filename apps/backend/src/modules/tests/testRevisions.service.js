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
  { source = "publish" } = {},
) => {
  try {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('test_revision:' || $1::text))",
      [testId],
    );
  } catch {
    // Advisory lock is a concurrency hardening aid; proceed without it if
    // the surrounding context does not support it.
  }
  const { rows: testRows } = await client.query(
    "SELECT * FROM tests WHERE id = $1",
    [testId],
  );
  if (!testRows[0]) return null;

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

  await client.query(
    `UPDATE test_revisions SET status = 'superseded'
     WHERE test_id = $1 AND status = 'published'`,
    [testId],
  );
  const { rows } = await client.query(
    `INSERT INTO test_revisions (test_id, version_number, status, snapshot, changed_by)
     VALUES ($1, $2, 'published', $3, $4)
     RETURNING id, test_id, version_number, status, created_at`,
    [testId, versionNumber, JSON.stringify(snapshot), userId],
  );
  return rows[0];
};

export const getLatestPublishedRevision = async (
  client,
  testId,
  { includeSnapshot = false } = {},
) => {
  const { rows } = await client.query(
    `SELECT id, test_id, version_number, status, created_at${includeSnapshot ? ", snapshot" : ""}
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

export const getTestRevision = async (client, testId, revisionId) => {
  const { rows } = await client.query(
    "SELECT * FROM test_revisions WHERE id = $1 AND test_id = $2",
    [revisionId, testId],
  );
  return rows[0] || null;
};

/**
 * Backward-compatible initialization: published tests that predate
 * revisions get a baseline revision (source "backfill") from their current
 * published configuration the first time one is requested. Unpublished
 * tests return null and keep using live config.
 */
export const ensureInitialRevision = async (client, testId, userId = null) => {
  // The attempt pinning caller always needs the immutable snapshot. Return it
  // with the latest published identity instead of fetching it in a second RTT.
  const latest = await getLatestPublishedRevision(client, testId, {
    includeSnapshot: true,
  });
  if (latest) return latest;
  const { rows } = await client.query(
    "SELECT id, status FROM tests WHERE id = $1",
    [testId],
  );
  if (!rows[0] || String(rows[0].status || "").toLowerCase() !== "published") {
    return null;
  }
  return publishTestRevision(client, testId, userId, { source: "backfill" });
};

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
