import { pool } from "../../infrastructure/database/postgres-helpers.js";
import logger from "../../infrastructure/logger/logger.js";

/**
 * Stale-attempt sweep used by the background Attempt Cleaner.
 *
 * An attempt that never reached a terminal state is ABANDONED, never completed:
 * - status = 'abandoned' (a terminal, non-completed status)
 * - is_completed = false
 * - submitted_at = NULL
 *
 * Marking these as completed used to leak never-submitted attempts into
 * leaderboards and performance analytics.
 */

export const STALE_ATTEMPT_SWEEP_LIMIT = 500;

export const STALE_ATTEMPT_SWEEP_SQL = `
  UPDATE attempts
  SET status = 'abandoned', is_completed = false, submitted_at = NULL, updated_at = NOW()
  WHERE id IN (
    SELECT id
    FROM attempts
    WHERE (
      ((LOWER(status) = 'in_progress')
       AND COALESCE(last_heartbeat_at, last_activity_at, updated_at, created_at) < NOW() - INTERVAL '30 minutes')
      OR
      ((LOWER(status) = 'paused')
       AND COALESCE(last_heartbeat_at, last_activity_at, updated_at, created_at) < NOW() - INTERVAL '24 hours')
    )
    ORDER BY COALESCE(last_heartbeat_at, last_activity_at, updated_at, created_at) ASC
    LIMIT $1
    FOR UPDATE SKIP LOCKED
  )
  RETURNING id
`;

/**
 * Abandon stale in-progress/paused attempts.
 *
 * @param {object} [options]
 * @param {{query: Function, release?: Function}|null} [options.client] Existing
 *   pool client (the caller owns it). When omitted a client is checked out and
 *   released here.
 * @param {number} [options.limit] Max rows per sweep.
 * @returns {Promise<number>} Number of attempts abandoned.
 */
export const sweepStaleAttempts = async ({
  client = null,
  limit = STALE_ATTEMPT_SWEEP_LIMIT,
} = {}) => {
  const runner = client || (await pool.connect());
  const ownsClient = !client;

  try {
    const result = await runner.query(STALE_ATTEMPT_SWEEP_SQL, [limit]);
    const abandoned = result.rows?.length || 0;

    if (abandoned > 0) {
      logger.info(
        `🧹 [Attempt Cleaner] Auto-abandoned ${abandoned} inactive or orphaned test attempts:`,
        result.rows.map((row) => row.id),
      );
    }

    return abandoned;
  } finally {
    if (ownsClient && typeof runner.release === "function") {
      runner.release();
    }
  }
};

export default { sweepStaleAttempts, STALE_ATTEMPT_SWEEP_SQL };
