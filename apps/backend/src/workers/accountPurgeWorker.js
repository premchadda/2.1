/**
 * DPDP Act 2023 Account Purge Worker
 *
 * Implements statutory personal data erasure under India's Digital Personal
 * Data Protection (DPDP) Act 2023:
 * - Section 8(7): Retention Limitation (personal data must be erased once purpose is served)
 * - Section 12(3): Right to Erasure upon withdrawal of consent
 *
 * Workflow:
 * 1. User requests deletion in DELETE /api/users/profile, which marks:
 *    deletion_requested = true, deletion_date = NOW() + 7 days (grace period)
 * 2. This worker queries users where:
 *    (deletion_requested = true OR deletion_requested = 'true')
 *    AND deletion_date IS NOT NULL
 *    AND deletion_date <= NOW()
 * 3. Securely purges personal data, clears active sessions/tokens, anonymizes
 *    audit logs (preserving non-PII operational integrity), and deletes the user record.
 */

import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  execSavepoint,
  pool,
} from "../infrastructure/database/postgres-helpers.js";
import * as dbReplicas from "../../config/database-replicas.js";
import { getRedisClient } from "../infrastructure/cache/redisClient.js";
import logger from "../infrastructure/logger/logger.js";

let purgeIntervalHandle = null;

// Optional legacy relations may be absent. PostgreSQL requires rolling back
// the failed statement to a savepoint before the main transaction can continue.
async function withOptionalLegacyRelation(client, callback) {
  const name = "purge_legacy_relation";
  await execSavepoint(client, "SAVEPOINT", name);
  try {
    await callback();
  } catch (error) {
    await execSavepoint(client, "ROLLBACK TO SAVEPOINT", name);
    if (!["42P01", "42703"].includes(error.code)) throw error;
  }
  await execSavepoint(client, "RELEASE SAVEPOINT", name);
}

/**
 * Execute secure purging for a single user account in an isolated transaction.
 */
export async function purgeSingleUser(client, user) {
  const userId = user.id;

  // 1. Invalidate & remove all active sessions
  const { rows: sessions } = await client.query(
    "DELETE FROM user_sessions WHERE user_id = $1 RETURNING session_id",
    [userId],
  );

  // 2. Anonymize audit logs (retain security event trail without personal data linkage)
  await withOptionalLegacyRelation(client, async () => {
    await client.query(
      `UPDATE audit_logs 
       SET user_id = NULL,
           admin_email = NULL,
           admin_name = NULL,
           details = CASE 
             WHEN details IS NOT NULL THEN details - 'email' - 'phone' - 'mobile' - 'name'
             ELSE NULL 
           END
       WHERE user_id = $1`,
      [userId],
    );
  });

  // 3. Nullify audit/creator NO ACTION foreign keys that would block deletion
  const noActionTables = [
    { table: "study_groups", column: "user_id" },
    { table: "tests", column: "state_updated_by" },
    { table: "tests", column: "reviewed_by" },
    { table: "questions", column: "reviewed_by" },
    { table: "questions", column: "submitted_by" },
    { table: "ai_api_usage", column: "user_id" },
    { table: "referrals", column: "referee_id" },
    { table: "app_settings", column: "updated_by" },
    // Soft-delete audit references (ON DELETE NO ACTION in 04_constraints_01.sql)
    { table: "coupons", column: "deleted_by" },
    { table: "current_affairs", column: "deleted_by" },
    { table: "exam_categories", column: "deleted_by" },
    { table: "exams", column: "deleted_by" },
    { table: "leaderboards", column: "deleted_by" },
    { table: "live_tests", column: "deleted_by" },
    { table: "media", column: "deleted_by" },
    { table: "notifications", column: "deleted_by" },
    { table: "study_materials", column: "deleted_by" },
    { table: "subscription_plans", column: "deleted_by" },
    { table: "test_sections", column: "deleted_by" },
    { table: "ui_tag_configs", column: "deleted_by" },
  ];

  for (const { table, column } of noActionTables) {
    await withOptionalLegacyRelation(client, () =>
      client.query(
        `UPDATE ${table} SET ${column} = NULL WHERE ${column} = $1`,
        [userId],
      ),
    );
  }

  // study_groups.created_by is NOT NULL REFERENCES users(id) (NO ACTION)
  await withOptionalLegacyRelation(client, () =>
    client.query("DELETE FROM study_groups WHERE created_by = $1", [userId]),
  );

  // 4. Cascade delete dependent student records (bookmarks, recommendations, notifications, sessions)
  const userDependentTables = [
    "user_recommendations",
    "user_achievements",
    "bookmarks",
    "notifications",
    "device_tokens",
  ];

  for (const table of userDependentTables) {
    await withOptionalLegacyRelation(client, () =>
      client.query(`DELETE FROM "${table}" WHERE user_id = $1`, [userId]),
    );
  }

  // 5. Delete the user row permanently
  const deleteResult = await client.query(
    "DELETE FROM users WHERE id = $1 RETURNING id",
    [userId],
  );

  if (deleteResult.rowCount !== 1) {
    throw new Error("Account erasure did not delete the scheduled row");
  }

  await client.query(
    `INSERT INTO audit_logs (action, entity_type, entity_id, status, details, created_at)
     VALUES ($1, $2, $3, $4, $5, NOW())`,
    [
      "DPDP_ACCOUNT_PURGED",
      "user",
      String(userId),
      "success",
      JSON.stringify({ purgedAt: new Date().toISOString() }),
    ],
  );
  return (sessions || []).map(({ session_id }) => session_id).filter(Boolean);
}

/**
 * Queries users where deletionRequested = true AND deletionDate <= NOW()
 * and executes secure data purging.
 *
 * @param {Object} options
 * @param {number} [options.batchSize=50] - Number of records to process per batch
 * @param {boolean} [options.dryRun=false] - If true, only reports records to be purged
 * @returns {Promise<{ success: boolean, totalFound: number, purgedCount: number, failedCount: number, errors: Array }>}
 */
export async function purgeExpiredAccounts(options = {}) {
  const batchSize = Math.max(1, Math.min(500, Number(options.batchSize) || 50));
  const maxBatches = Math.max(
    1,
    Math.min(100, Number(options.maxBatches) || 20),
  );
  const dryRun = Boolean(options.dryRun);

  logger.info(
    `[DPDP Purge] Starting account purge run (batchSize: ${batchSize}, maxBatches: ${maxBatches}, dryRun: ${dryRun})...`,
  );

  const workerPool =
    typeof dbReplicas.getServicePool === "function"
      ? dbReplicas.getServicePool()
      : pool;
  let client;
  try {
    client = await workerPool.connect();
  } catch (connErr) {
    logger.error(
      "[DPDP Purge] Failed to acquire database client:",
      connErr.message,
    );
    return {
      success: false,
      totalFound: 0,
      purgedCount: 0,
      failedCount: 0,
      errors: [connErr.message],
    };
  }

  try {
    let totalFound = 0;
    let purgedCount = 0;
    let failedCount = 0;
    let batchesProcessed = 0;
    const errors = [];
    const attemptedIds = [];

    for (let batch = 0; batch < maxBatches; batch++) {
      // Query users where deletion has been requested and grace period has elapsed.
      // Exclude IDs already attempted in this run so failing rows never starve newer
      // accounts behind the batch limit. Run inside a short read transaction with
      // service-role GUCs so RLS on users does not hide scheduled erasures.
      await client.query("BEGIN");
      if (typeof dbReplicas.applyServiceGucs === "function") {
        await dbReplicas.applyServiceGucs(client);
      }
      const query =
        attemptedIds.length > 0
          ? `
        SELECT id, deletion_date
        FROM users
        WHERE deletion_requested IS TRUE
          AND deletion_date IS NOT NULL
          AND deletion_date <= NOW()
          AND NOT (id = ANY($2::int[]))
        ORDER BY deletion_date ASC, id ASC
        LIMIT $1
      `
          : `
        SELECT id, deletion_date
        FROM users
        WHERE deletion_requested IS TRUE
          AND deletion_date IS NOT NULL
          AND deletion_date <= NOW()
        ORDER BY deletion_date ASC, id ASC
        LIMIT $1
      `;
      const params =
        attemptedIds.length > 0 ? [batchSize, attemptedIds] : [batchSize];
      const { rows: expiredUsers } = await client.query(query, params);
      await client.query("COMMIT");

      if (expiredUsers.length === 0) break;
      batchesProcessed++;
      totalFound += expiredUsers.length;

      logger.info(
        `[DPDP Purge] Batch ${batchesProcessed}: found ${expiredUsers.length} user account(s) due for permanent erasure.`,
      );

      if (dryRun) {
        return {
          success: true,
          totalFound: expiredUsers.length,
          purgedCount: 0,
          failedCount: 0,
          batchesProcessed,
          dryRunUsers: expiredUsers.map((u) => ({
            id: u.id,
            deletionDate: u.deletion_date,
          })),
          errors: [],
        };
      }

      for (const user of expiredUsers) {
        attemptedIds.push(user.id);
        try {
          await client.query("BEGIN");
          if (typeof dbReplicas.applyServiceGucs === "function") {
            await dbReplicas.applyServiceGucs(client);
          }
          const { rows } = await client.query(
            `SELECT id FROM users WHERE id = $1 AND deletion_requested IS TRUE
               AND deletion_date <= NOW() FOR UPDATE`,
            [user.id],
          );
          if (rows.length === 0) {
            await client.query("ROLLBACK");
            continue;
          }
          const sessionIds = await purgeSingleUser(client, user);
          await client.query("COMMIT");
          purgedCount++;
          try {
            const redis = getRedisClient();
            if (redis?.status === "ready") {
              await redis.del(
                `user:cache:${user.id}`,
                `user:cache:v2:${user.id}`,
                ...sessionIds.map((id) => `session:${id}`),
              );
            }
          } catch (err) {
            logger.warn(
              { err },
              "[DPDP Purge] Post-commit cache cleanup failed",
            );
          }
          logger.info(
            `[DPDP Purge] Successfully purged user ID ${user.id} in compliance with DPDP Act 2023.`,
          );
        } catch (userErr) {
          await client.query("ROLLBACK");
          failedCount++;
          errors.push({ userId: user.id, error: userErr.message });
          logger.error(
            `[DPDP Purge] Failed to purge user ID ${user.id}:`,
            userErr.message,
          );
        }
      }

      if (expiredUsers.length < batchSize) break;
    }

    logger.info(
      `[DPDP Purge] Account purge completed. Batches: ${batchesProcessed}, Purged: ${purgedCount}, Failed: ${failedCount}.`,
    );

    return {
      success: true,
      totalFound,
      purgedCount,
      failedCount,
      batchesProcessed,
      errors,
    };
  } catch (error) {
    logger.error(
      { err: error },
      "[DPDP Purge] Unhandled exception during account purge run",
    );
    return {
      success: false,
      totalFound: 0,
      purgedCount: 0,
      failedCount: 0,
      errors: [error.message],
    };
  } finally {
    client.release();
  }
}

/**
 * Start periodic DPDP account purge cron.
 * Defaults to once every 24 hours.
 */
export function startAccountPurgeCron(intervalMs = 24 * 60 * 60 * 1000) {
  if (purgeIntervalHandle) {
    clearInterval(purgeIntervalHandle);
  }

  // Run initial pass shortly after boot (e.g. after 30 seconds)
  setTimeout(() => {
    purgeExpiredAccounts().catch((e) =>
      logger.warn(`[DPDP Purge] Initial background pass failed: ${e.message}`),
    );
  }, 30 * 1000).unref();

  purgeIntervalHandle = setInterval(() => {
    purgeExpiredAccounts().catch((e) =>
      logger.warn(`[DPDP Purge] Scheduled run failed: ${e.message}`),
    );
  }, intervalMs);

  purgeIntervalHandle.unref();
  logger.info(
    `[DPDP Purge] Purge cron scheduled every ${Math.round(intervalMs / 1000 / 60)} minutes.`,
  );
}

/**
 * Stop periodic DPDP account purge cron.
 */
export function stopAccountPurgeCron() {
  if (purgeIntervalHandle) {
    clearInterval(purgeIntervalHandle);
    purgeIntervalHandle = null;
    logger.info("[DPDP Purge] Purge cron stopped.");
  }
}

// Allow direct CLI invocation: `node src/workers/accountPurgeWorker.js`
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  logger.info("[DPDP Purge] Running direct CLI execution...");
  purgeExpiredAccounts()
    .then((result) => {
      logger.info("[DPDP Purge] CLI run result:", result);
      process.exit(0);
    })
    .catch((err) => {
      logger.error("[DPDP Purge] CLI run failed:", err);
      process.exit(1);
    });
}

export default {
  purgeExpiredAccounts,
  purgeSingleUser,
  startAccountPurgeCron,
  stopAccountPurgeCron,
};
