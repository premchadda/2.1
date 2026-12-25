import { pool } from "../infrastructure/database/postgres-helpers.js";
import * as dbReplicas from "../../config/database-replicas.js";

/**
 * A queued job must never contact a soft-deleted or inactive user.
 *
 * Returns true when the payload names a recipient (userId or email) that is
 * unavailable. Payloads with no recipient identifier are not blocked here.
 */
export const isUnavailableRecipient = async (payload = {}) => {
  if (!payload.userId && !payload.email) return false;

  const servicePool =
    typeof dbReplicas.getServicePool === "function"
      ? dbReplicas.getServicePool()
      : pool;
  const { rows } = await servicePool.query(
    `SELECT 1 FROM users WHERE
      (($1::text IS NOT NULL AND id::text=$1) OR ($1::text IS NULL AND lower(email)=lower($2)))
      AND is_active=true AND COALESCE(is_deleted,false)=false AND deleted_at IS NULL LIMIT 1`,
    [payload.userId ? String(payload.userId) : null, payload.email || null],
  );
  return rows.length === 0;
};

// Post-submit leaderboard jobs are authorized by the exact committed
// attempt, not merely by the existence of an active user in the envelope.
// The trusted pool performs only this fixed ownership/eligibility probe.
export async function isUnavailableCompletedAttempt(payload = {}) {
  const ids = [payload.attemptId, payload.userId, payload.testId].map(Number);
  if (ids.some(id => !Number.isInteger(id) || id <= 0 || id > 2147483647)) return true;
  const servicePool = dbReplicas.getServicePool();
  const { rows } = await servicePool.query(
    `SELECT 1 FROM attempts a JOIN users u ON u.id = a.user_id
     WHERE a.id = $1 AND a.user_id = $2 AND a.test_id = $3
       AND a.is_active IS NOT FALSE AND a.is_deleted IS NOT TRUE
       AND LOWER(COALESCE(a.status, '')) NOT IN ('abandoned', 'expired', 'revoked')
       AND (a.is_completed = true OR LOWER(a.status) IN ('completed','submitted','auto_submitted','finish','finished'))
       AND u.is_active = true AND u.is_deleted IS NOT TRUE AND u.deleted_at IS NULL
     LIMIT 1`,
    ids,
  );
  return rows.length === 0;
}
