import { getServicePool } from "../../../config/database-replicas.js";

/**
 * Match liveMockService.getById's canonical resolution while returning only
 * room identifiers and an authorization boolean. Registrations are active
 * attempts (migration 186), not a live_test_registrations table. The narrow
 * trusted service query can see the global capacity without exposing quiz
 * content or other learners' attempts through the socket.
 */
export async function authorizeLiveRoom(testId, userId) {
  const cleanId = String(testId ?? "").trim();
  const user = Number(userId);
  if (!cleanId || cleanId.length > 255 || !Number.isSafeInteger(user) || user <= 0) {
    return null;
  }

  const rawUuid = cleanId.startsWith("tst_") ? cleanId.slice(4) : cleanId;
  const numericId = /^\d+$/.test(cleanId) ? Number(cleanId) : 0;
  const internalId = Number.isInteger(numericId) && numericId > 0 && numericId <= 2147483647
    ? numericId
    : null;
  const { rows } = await getServicePool().query(
    `SELECT lt.id,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM attempts a
          WHERE a.user_id = $4 AND a.test_id = lt.test_id AND a.is_active = true
            AND NOT COALESCE(a.is_deleted, false)
            AND (a.metadata->>'liveSessionId' IS NULL OR a.metadata->>'liveSessionId' = lt.id::text)
        ) THEN true
        WHEN lt.is_active = true AND lt.registration_open = true
          AND (lt.end_time IS NULL OR lt.end_time > timezone('UTC', now()))
          THEN trstprep_internal.live_registration_has_capacity(lt.id)
        ELSE false
      END AS allowed
      FROM live_tests lt
      JOIN tests t ON t.id = lt.test_id
      WHERE NOT COALESCE(lt.is_deleted, false) AND NOT COALESCE(t.is_deleted, false)
        AND (t.public_id = $1 OR t.public_id = $2 OR t.slug = $1
          OR t.public_id_uuid::text = $2 OR lt.public_id::text = $1
          OR t.id = $3::int OR lt.id = $3::int)
      ORDER BY CASE WHEN lt.id = $3 THEN 0 ELSE 1 END, lt.is_active DESC NULLS LAST, lt.id DESC
      LIMIT 1`,
    [cleanId, rawUuid, internalId, user],
  );
  return rows[0] ?? null;
}
