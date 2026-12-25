const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ATTEMPT_PUBLIC = new RegExp(`^att_${UUID}$`, "i");
const TEST_PUBLIC = new RegExp(`^tst_${UUID}$`, "i");

function integerId(value) {
  const raw = String(value ?? "").trim();
  if (!/^[1-9][0-9]*$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n <= 2147483647 ? n : null;
}

// Exact public/numeric IDs can be looked up on the caller's already-open
// identity transaction; aliases continue through the old generic resolver.
export function canonicalStartLookup(testId) {
  const numeric = integerId(testId);
  if (numeric) return { test: numeric, testColumn: "id" };
  if (typeof testId === "string" && TEST_PUBLIC.test(testId.trim()))
    return { test: testId.trim(), testColumn: "public_id" };
  return null;
}

export async function readCanonicalStartTest(client, key) {
  if (!key || !["id", "public_id"].includes(key.testColumn)) return null;
  const predicate = key.testColumn === "id" ? "t.id = $1" : "t.public_id = $1";
  const { rows } = await client.query(
    `SELECT t.* FROM tests t WHERE ${predicate} LIMIT 1`, [key.test],
  );
  return rows[0] ?? null;
}

// The modern frontend emits exactly these identifiers. Leave slugs, raw UUIDs
// and legacy forms to the existing generic identifier resolver.
export function canonicalAssessmentLookup(testId, attemptId) {
  const testNumber = integerId(testId);
  const testPublic =
    typeof testId === "string" && TEST_PUBLIC.test(testId.trim());
  const attemptPublic =
    typeof attemptId === "string" && ATTEMPT_PUBLIC.test(attemptId.trim());
  if ((!testNumber && !testPublic) || !attemptPublic) return null;
  return {
    test: testNumber ?? testId.trim(),
    attempt: attemptId.trim(),
    testColumn: testNumber ? "id" : "public_id",
  };
}

// Inputs eligible for the lock-first fast path must not need any external
// identifier lookup while a scarce transaction client is held.
export function answersNormalizeLocally(answers) {
  return (
    !Array.isArray(answers) ||
    answers.every((entry) => {
      const id = entry?.questionId;
      return (
        id == null ||
        Number.isSafeInteger(id) ||
        (typeof id === "string" &&
          /^[1-9][0-9]*$/.test(id) &&
          Number.isSafeInteger(Number(id)))
      );
    })
  );
}

// Use one database operation for the exact attempt/test pair. The handler still
// verifies ownership, lifecycle, entitlement (where required), and timing.
// The locked variant is only called inside the caller's identity-scoped txn.
export async function readAssessmentPair(
  client,
  key,
  { lock = false, user, includeAntiCheat = false } = {},
) {
  const userId = integerId(user?.id);
  if (!key || !userId) return null;
  const testPredicate =
    key.testColumn === "id" ? "t.id = $1" : "t.public_id = $1";
  const { rows } = await client.query(
    `SELECT to_jsonb(a) AS attempt, to_jsonb(t) AS test,
       CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object(
         'id', r.id, 'version_number', r.version_number, 'test_id', r.test_id,
         'status', r.status,
         'snapshot', CASE WHEN jsonb_typeof(r.snapshot) = 'object'
           THEN r.snapshot - 'placements' ELSE r.snapshot END
       ) END AS revision
       ${includeAntiCheat ? ", jsonb_build_object('tabSwitches', e.tab_switches, 'windowBlurs', e.window_blurs) AS anti_cheat" : ""}
     FROM attempts a
     JOIN tests t ON t.id = a.test_id
     LEFT JOIN test_revisions r ON r.id = a.test_revision_id
     ${includeAntiCheat ? `LEFT JOIN LATERAL (
       SELECT COUNT(*) FILTER (WHERE event_type IN ('tab_switch', 'visibility_hidden'))::int AS tab_switches,
              COUNT(*) FILTER (WHERE event_type = 'window_blur')::int AS window_blurs
       FROM attempt_events WHERE attempt_id = a.id
         AND event_type IN ('tab_switch', 'window_blur', 'visibility_hidden')
     ) e ON true` : ""}
     WHERE ${testPredicate} AND a.public_id = $2
       AND (a.user_id = $3 OR $4::boolean)
     ${lock ? "FOR UPDATE OF a" : ""}`,
    [key.test, key.attempt, userId, user.role === "admin"],
  );
  return rows[0] ?? null;
}

// A metadata-only resume needs the exact physical question count/format and
// pinned timing revision, not translated stems/options, explanations or
// placement payloads. Compact artifacts and mixed/legacy rows must use the
// original authoritative delivery reader.
export async function readPhysicalResumeSummary(client, attemptId, userId, testId, revisionId) {
  const { rows } = await client.query(
    `SELECT s.question_count, s.requires_full_read,
        CASE WHEN r.id IS NULL THEN NULL ELSE jsonb_build_object(
          'id', r.id, 'version_number', r.version_number, 'test_id', r.test_id,
          'status', r.status, 'snapshot',
          CASE WHEN jsonb_typeof(r.snapshot) = 'object'
            THEN r.snapshot - 'placements' ELSE r.snapshot END
        ) END AS revision
     FROM attempts a
     LEFT JOIN test_revisions r ON r.id = $4 AND r.test_id = a.test_id
     CROSS JOIN LATERAL (
       SELECT COUNT(*)::int AS question_count,
         COALESCE(BOOL_OR(
           aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb
           OR to_jsonb(aqs)->>'content_ordinal' IS NOT NULL
         ), false) AS requires_full_read
       FROM attempt_question_snapshots aqs WHERE aqs.attempt_id = a.id
     ) s
     WHERE a.id = $1 AND a.user_id = $2 AND a.test_id = $3
       AND a.is_deleted IS NOT TRUE AND to_jsonb(a)->>'artifact_hash' IS NULL`,
    [attemptId, userId, testId, revisionId],
  );
  return rows[0] ?? null;
}
