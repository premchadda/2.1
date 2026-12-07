import { pool } from "../infrastructure/database/postgres-helpers.js";

/**
 * A queued job must never contact a soft-deleted or inactive user.
 *
 * Returns true when the payload names a recipient (userId or email) that is
 * unavailable. Payloads with no recipient identifier are not blocked here.
 */
export const isUnavailableRecipient = async (payload = {}) => {
  if (!payload.userId && !payload.email) return false;

  const { rows } = await pool.query(
    `SELECT 1 FROM users WHERE
      (($1::text IS NOT NULL AND id::text=$1) OR ($1::text IS NULL AND lower(email)=lower($2)))
      AND is_active=true AND COALESCE(is_deleted,false)=false AND deleted_at IS NULL LIMIT 1`,
    [payload.userId ? String(payload.userId) : null, payload.email || null],
  );
  return rows.length === 0;
};
