import dotenv from "dotenv";
import { setTimeout as sleep } from "timers/promises";
import { randomUUID } from "crypto";
import { parseNumericId } from "../../shared/utils/db-utils.js";
import { isTransientDbError } from "../../shared/utils/db-errors.js";
import {
  ENTITY_PREFIXES,
  PUBLIC_ID_PATTERNS,
  JSONB_COLUMNS,
  TIMESTAMP_COLUMNS,
} from "./db/constants.js";
import { RELATIONSHIP_DEFINITIONS } from "./db/relationships.js";
import {
  applyIdentityGucs,
  getReadPool,
  getWritePool,
} from "../../../config/database-replicas.js";
import { ValidationError } from "../../middleware/error.middleware.js";
import { getRedisClient, isRedisReady } from "../cache/redisClient.js";
import { encryptPii, decryptPii } from "../../shared/utils/piiCrypto.js";
import logger from "../logger/logger.js";

// Configurable default row limit for query helpers. Override via the
// DEFAULT_QUERY_LIMIT env var (falls back to 1000 to avoid loading whole
// tables into memory).
const DEFAULT_QUERY_LIMIT = Number.isFinite(
  Number(process.env.DEFAULT_QUERY_LIMIT),
)
  ? Number(process.env.DEFAULT_QUERY_LIMIT)
  : 1000;

export const encryptValue = (text) => {
  if (text === null || text === undefined) return text;
  return encryptPii(text);
};

export const decryptValue = (encryptedText) => {
  if (!encryptedText || typeof encryptedText !== "string") return encryptedText;
  return decryptPii(encryptedText);
};

dotenv.config();

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const quoteIdentifier = (value) => `"${String(value).replace(/"/g, '""')}"`;

// PHASE 1: Columns that must NEVER be returned by generic reads (auth secrets / PII).
// Used by getSelectColumns() to build a safe allowlist for the `users` table.
const SENSITIVE_USER_COLUMNS = [
  "password",
  "refresh_token",
  "refresh_token_version",
  "otp",
  "otp_secret",
  "email_verification_token",
  "reset_token",
];

// Column cache per table - populated once per table at startup
const tableColumnsCache = new Map();
const selectColumnLoads = new Map();

// Helper to stringify JSONB values (objects and arrays) for PostgreSQL
const stringifyJsonbValue = (value) => {
  if (value === null || value === undefined) return value;
  if (typeof value === "object" && !(value instanceof Date)) {
    return JSON.stringify(value);
  }
  return value;
};

// Helper to prepare values for PostgreSQL insert/update based on table's JSONB columns
const prepareDbValues = (table, dbData) => {
  const jsonbCols = JSONB_COLUMNS[table] || [];
  const timestampCols = TIMESTAMP_COLUMNS[table] || [];
  const result = {};
  for (const [key, value] of Object.entries(dbData)) {
    if (jsonbCols.includes(key)) {
      result[key] = stringifyJsonbValue(value);
    } else if (
      timestampCols.includes(key) &&
      (value === "" || value === undefined)
    ) {
      result[key] = null;
    } else {
      result[key] = value;
    }
  }
  return result;
};

// Use environment-provided DATABASE_URL for credentials (safer for secrets)
// Always require SSL for Supabase connections
// CRIT-01 FIX: SSL certificate validation enabled in production
// Only skip validation in development environments
if (process.env.PG_SSL_REJECT_UNAUTHORIZED === "false") {
  if (process.env.NODE_ENV === "production") {
    logger.error(
      "WARNING: SSL certificate validation disabled in production — this is a security risk",
    );
  } else {
    logger.warn("SSL certificate validation disabled (development only)");
  }
}

// Use replica pool configuration for read/write separation
const pool = getWritePool();
const readPool = getReadPool();

let ensureTestSectionsSchemaPromise = null;

const runEnsureTestSectionsSchema = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS test_sections (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      category_id INTEGER REFERENCES test_categories(id) ON DELETE SET NULL,
      description TEXT,
      duration INTEGER DEFAULT 60,
      passing_marks INTEGER DEFAULT 0,
      is_active BOOLEAN DEFAULT true,
      display_order INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT NOW(),
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_test_sections_category ON test_sections(category_id);
    CREATE INDEX IF NOT EXISTS idx_test_sections_order ON test_sections(display_order);
  `);

  await pool.query(`
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'tests')
        AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'tests' AND column_name = 'section_id') THEN
        ALTER TABLE tests ADD COLUMN section_id INTEGER REFERENCES test_sections(id) ON DELETE SET NULL;
      END IF;

      IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'test_questions')
        AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'test_questions' AND column_name = 'section_id') THEN
        ALTER TABLE test_questions ADD COLUMN section_id INTEGER REFERENCES test_sections(id) ON DELETE SET NULL;
      END IF;

      IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'attempts')
        AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attempts' AND column_name = 'section_scores') THEN
        ALTER TABLE attempts ADD COLUMN section_scores JSONB DEFAULT '{}'::jsonb;
      END IF;

      IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'attempts')
        AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attempts' AND column_name = 'section_times') THEN
        ALTER TABLE attempts ADD COLUMN section_times JSONB DEFAULT '{}'::jsonb;
      END IF;

      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'bookmarks' AND column_name = 'item_id' AND data_type LIKE '%integer%') THEN
        ALTER TABLE bookmarks ALTER COLUMN item_id TYPE VARCHAR(255) USING item_id::varchar;
      END IF;

      IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'csrf_tokens' AND column_name = 'auth_token_hash') THEN
        ALTER TABLE csrf_tokens ALTER COLUMN auth_token_hash TYPE VARCHAR(255) USING auth_token_hash::varchar;
      END IF;
    END $$;
  `);
};

export const ensureTestSectionsSchema = async () => {
  if (!ensureTestSectionsSchemaPromise) {
    ensureTestSectionsSchemaPromise = runEnsureTestSectionsSchema().catch(
      (error) => {
        ensureTestSectionsSchemaPromise = null;
        throw error;
      },
    );
  }

  return ensureTestSectionsSchemaPromise;
};

class PostgresHelpers {
  constructor(pool) {
    this.pool = pool;
    this.columnExistsCache = new Map();
    this.foreignKeysCache = new Map();
    this.indexExistsCache = new Set();
    this.metadataPrefetched = false;
    this.tableMap = {
      users: "users",
      testSeries: "test_series",
      tests: "tests",
      questions: "questions",
      studyMaterials: "study_materials",
      examCategories: "exam_categories",
      exams: "exams",
      examInfo: "exam_info",
      navigationMenu: "navigation_config",
      tagConfigs: "tag_configs",
      uiTagConfigs: "ui_tag_configs",
      media: "media",
      assets: "assets",
      appSettings: "app_settings",
      testCategories: "test_categories",
      testSections: "test_sections",
      quizzes: "quizzes",
      quizQuestions: "quiz_questions",
      caQuizzes: "ca_quizzes",
      enrollments: "enrollments",
      results: "results",
      videos: "study_materials",
      pdfs: "study_materials",
      coupons: "coupons",
      notifications: "notifications",
      attemptEvents: "attempt_events",
      subscriptionPlans: "subscription_plans",
      subjects: "subjects",
      units: "subject_units",
      chapters: "subject_chapters",
      topics: "subject_topics",
      subtopics: "subject_subtopics",
      subjectParts: "subject_parts",
      stages: "stages",
      // Added missing tables
      liveTests: "live_tests",
      leaderboards: "leaderboards",
      examYearlyData: "exam_yearly_data",
      examUpdates: "exam_updates",
      examSeasons: "exam_seasons",
      bookmarks: "bookmarks",
      userAchievements: "user_achievements",
      attempts: "attempts",
      questionAttempts: "question_attempts",
      questionVersions: "question_versions",
      studyProgress: "study_progress",
      activityLogs: "activity_logs",
      blogs: "blogs",
      referrals: "referrals",
      doubts: "doubts",
      doubtReplies: "doubt_replies",
      questionDiscussions: "discussions",
      discussionReplies: "discussion_replies",
      discussionVotes: "discussion_votes",
      studyGroups: "study_groups",
      studyGroupMembers: "study_group_members",
      studyGroupMessages: "study_group_messages",
      // Community/group routing mappings
      communityGroups: "study_groups",
      communityPosts: "group_posts",
      communityComments: "community_comments",
      communityVotes: "community_votes",
      // Study material related tables
      subjectVideos: "subject_videos",
      subjectPdfs: "subject_pdfs",
      topicTests: "topic_tests",
      passages: "passages",
      currentAffairs: "current_affairs",
      // Admin-managed tables
      faqs: "faqs",
      backups: "backups",
      emailTemplates: "email_templates",
      promotions: "promotions",
      banners: "banners",
      auditLogs: "audit_logs",
      userRoles: "user_roles",
      rolePermissions: "role_permissions",
      permissions: "permissions",
      roles: "roles",
    };
  }

  async query(sql, params) {
    try {
      return await this.pool.query(sql, params);
    } catch (error) {
      // M3: never log bound parameters — they can contain PII (emails, phones,
      // tokens). Log only the error and a parameter COUNT so operators can still
      // diagnose without leaking user data.
      logger.error("DB Query Error:", error.message);
      logger.error("SQL:", sql);
      logger.error("Param count:", Array.isArray(params) ? params.length : 0);
      throw error;
    }
  }

  async withTransaction(callback, options = {}) {
    let client;
    try {
      client = await this.pool.connect();
      await client.query("BEGIN");
      // RLS identity for this transaction (no-op without a request identity).
      await applyIdentityGucs(client);
      // Default lock_timeout (10s, overridable via options or 'none'):
      // without it, one stuck row/advisory lock pins a pool client
      // indefinitely — repeated hits exhaust the pool and stall the app.
      const lockTimeout =
        options.lockTimeout !== undefined ? options.lockTimeout : "10s";
      if (lockTimeout && lockTimeout !== "none") {
        await client.query("SELECT set_config('lock_timeout', $1, true)", [
          String(lockTimeout),
        ]);
      }
      const result = await callback(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      if (client) {
        await client.query("ROLLBACK");
      }
      throw error;
    } finally {
      if (client) client.release();
    }
  }

  async prefetchMetadata() {
    try {
      const columnsResult = await this.pool.query(`
        SELECT table_name, column_name 
        FROM information_schema.columns 
        WHERE table_schema = 'public'
      `);
      this.columnExistsCache.clear();
      for (const row of columnsResult.rows) {
        const cacheKey = `${row.table_name}.${row.column_name}`;
        this.columnExistsCache.set(cacheKey, true);
      }

      const fkResult = await this.pool.query(`
        SELECT
            tc.table_name,
            kcu.column_name,
            tc.constraint_name,
            ccu.table_name AS foreign_table_name,
            ccu.column_name AS foreign_column_name
        FROM
            information_schema.table_constraints AS tc
            JOIN information_schema.key_column_usage AS kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            JOIN information_schema.constraint_column_usage AS ccu
              ON ccu.constraint_name = tc.constraint_name
             AND ccu.table_schema = tc.table_schema
        WHERE tc.table_schema = 'public'
          AND tc.constraint_type = 'FOREIGN KEY'
      `);
      this.foreignKeysCache = new Map();
      for (const row of fkResult.rows) {
        const cacheKey = `${row.table_name}.${row.column_name}`;
        this.foreignKeysCache.set(cacheKey, row);
      }

      const indexResult = await this.pool.query(`
        SELECT indexname 
        FROM pg_indexes 
        WHERE schemaname = 'public'
      `);
      this.indexExistsCache.clear();
      for (const row of indexResult.rows) {
        this.indexExistsCache.add(row.indexname);
      }

      this.metadataPrefetched = true;
    } catch (error) {
      logger.error("[DB] Prefetch Metadata Error:", error.message);
    }
  }

  async columnExists(tableName, columnName) {
    const cacheKey = `${tableName}.${columnName}`;
    if (this.columnExistsCache.has(cacheKey)) {
      return this.columnExistsCache.get(cacheKey);
    }
    if (this.metadataPrefetched) {
      return false;
    }

    const result = await this.pool.query(
      `
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
        LIMIT 1
      `,
      [tableName, columnName],
    );
    const exists = result.rowCount > 0;
    this.columnExistsCache.set(cacheKey, exists);
    return exists;
  }

  // Filter a prepared-values object down to columns that actually exist in
  // the table. Cached per-table in tableColumnsCache. Unknown keys are
  // silently dropped so client payloads cannot crash INSERT/UPDATE.
  async filterToExistingColumns(table, prepared, client = null) {
    if (!tableColumnsCache.has(table)) {
      try {
        const db = client || this.pool;
        const colResult = await db.query(
          `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public'`,
          [table],
        );
        if (colResult.rows.length === 0) return prepared; // view/unknown table — leave untouched
        tableColumnsCache.set(
          table,
          new Set(colResult.rows.map((r) => r.column_name)),
        );
      } catch (error) {
        logger.error(
          `[DB] filterToExistingColumns fallback for "${table}":`,
          error.message,
        );
        return prepared;
      }
    }
    const existingColumns = tableColumnsCache.get(table);
    const filtered = {};
    for (const key of Object.keys(prepared)) {
      if (existingColumns.has(key)) filtered[key] = prepared[key];
    }
    return filtered;
  }

  clearColumnExistsCache() {
    this.columnExistsCache.clear();
    if (this.foreignKeysCache) {
      this.foreignKeysCache.clear();
    }
    if (this.indexExistsCache) {
      this.indexExistsCache.clear();
    }
    this.metadataPrefetched = false;
  }

  async getColumnDataType(tableName, columnName) {
    const result = await this.pool.query(
      `
        SELECT data_type
        FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2
        LIMIT 1
      `,
      [tableName, columnName],
    );

    return result.rows[0]?.data_type || null;
  }

  async getTableRowCount(tableName) {
    const result = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(tableName)}`,
    );

    return result.rows[0]?.count || 0;
  }

  async getForeignKeyForColumn(tableName, columnName) {
    if (this.metadataPrefetched && this.foreignKeysCache) {
      const cacheKey = `${tableName}.${columnName}`;
      return this.foreignKeysCache.get(cacheKey) || null;
    }

    const result = await this.pool.query(
      `
        SELECT
          tc.constraint_name,
          ccu.table_name AS foreign_table_name,
          ccu.column_name AS foreign_column_name
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON tc.constraint_name = kcu.constraint_name
         AND tc.table_schema = kcu.table_schema
        JOIN information_schema.constraint_column_usage ccu
          ON ccu.constraint_name = tc.constraint_name
         AND ccu.table_schema = tc.table_schema
        WHERE tc.table_schema = 'public'
          AND tc.constraint_type = 'FOREIGN KEY'
          AND tc.table_name = $1
          AND kcu.column_name = $2
        LIMIT 1
      `,
      [tableName, columnName],
    );
    return result.rows[0] || null;
  }

  async ensureIndex(tableName, columnName, indexName) {
    if (!indexName) return;

    if (this.indexExistsCache.has(indexName)) {
      return;
    }

    await this.pool.query(
      `CREATE INDEX IF NOT EXISTS ${quoteIdentifier(indexName)} ON ${quoteIdentifier(tableName)} (${quoteIdentifier(columnName)})`,
    );
    this.indexExistsCache.add(indexName);
  }

  async countForeignKeyOrphans(
    tableName,
    columnName,
    foreignTable,
    foreignColumn,
  ) {
    const result = await this.pool.query(
      `
        SELECT COUNT(*)::int AS broken
        FROM ${quoteIdentifier(tableName)} child
        LEFT JOIN ${quoteIdentifier(foreignTable)} parent
          ON child.${quoteIdentifier(columnName)} = parent.${quoteIdentifier(foreignColumn)}
        WHERE child.${quoteIdentifier(columnName)} IS NOT NULL
          AND parent.${quoteIdentifier(foreignColumn)} IS NULL
      `,
    );

    return result.rows[0]?.broken || 0;
  }

  async ensureForeignKey(definition) {
    const {
      table,
      column,
      foreignTable,
      foreignColumn = "id",
      constraintName,
      onDelete = "NO ACTION",
      onUpdate = "NO ACTION",
      indexName,
      dropIfMismatch = false,
    } = definition;

    const childColumnExists = await this.columnExists(table, column);
    const parentColumnExists = await this.columnExists(
      foreignTable,
      foreignColumn,
    );

    if (!childColumnExists || !parentColumnExists) {
      return false;
    }

    const existingForeignKey = await this.getForeignKeyForColumn(table, column);
    if (existingForeignKey) {
      const isExpectedTarget =
        existingForeignKey.foreign_table_name === foreignTable &&
        existingForeignKey.foreign_column_name === foreignColumn;

      if (isExpectedTarget) {
        await this.ensureIndex(table, column, indexName);
        return false;
      }

      if (!dropIfMismatch) {
        logger.warn(
          `[DB] Skipping FK ${table}.${column}; existing constraint points to ${existingForeignKey.foreign_table_name}.${existingForeignKey.foreign_column_name}.`,
        );
        return false;
      }

      await this.pool.query(
        `ALTER TABLE ${quoteIdentifier(table)} DROP CONSTRAINT IF EXISTS ${quoteIdentifier(existingForeignKey.constraint_name)}`,
      );
    }

    const orphanCount = await this.countForeignKeyOrphans(
      table,
      column,
      foreignTable,
      foreignColumn,
    );
    if (orphanCount > 0) {
      logger.warn(
        `[DB] Skipping FK ${table}.${column} -> ${foreignTable}.${foreignColumn}; found ${orphanCount} orphaned row(s).`,
      );
      return false;
    }

    await this.pool.query(
      `
        ALTER TABLE ${quoteIdentifier(table)}
        ADD CONSTRAINT ${quoteIdentifier(constraintName)}
        FOREIGN KEY (${quoteIdentifier(column)})
        REFERENCES ${quoteIdentifier(foreignTable)} (${quoteIdentifier(foreignColumn)})
        ON UPDATE ${onUpdate}
        ON DELETE ${onDelete}
      `,
    );

    await this.ensureIndex(table, column, indexName);
    logger.info(
      `[DB] Added FK ${table}.${column} -> ${foreignTable}.${foreignColumn}`,
    );
    return true;
  }

  async reconcileRelationships() {
    await this.prefetchMetadata();

    const results = await Promise.all(
      RELATIONSHIP_DEFINITIONS.map((definition) =>
        this.ensureForeignKey(definition),
      ),
    );

    const changes = results.filter((applied) => applied).length;
    if (changes > 0)
      logger.info(
        `[DB] Finished relations reconciliation. Applied ${changes} changes.`,
      );
    return changes;
  }

  // DEAD CODE — DO NOT CALL.
  // Schema is fully managed via SQL migrations (migrations/000-0xx). This method is a
  // no-op kept for backward-compat only. Calling it does NOT create any tables. Any new
  // DDL MUST go through a migration file, never here. See migrations/048 + README.md.
  async initTables() {
    logger.info(
      "[DB] Skip runtime table creation (DDL): Database schema is managed via SQL migrations.",
    );
    return true;
  }

  getTableName(collection) {
    const table = this.tableMap[collection] || collection;
    return typeof table === "string"
      ? table.replace(/[^a-zA-Z0-9_]/g, "")
      : table;
  }

  toCamel(row) {
    if (!row) return null;
    const newRow = {};
    // PII columns: handle both `phone` and legacy `mobile` alias — both map to phoneEnc
    const sensitiveColumns = [
      "phone",
      "mobile",
      "date_of_birth",
      "location",
      "education",
      "bio",
    ];
    for (const key in row) {
      if (key === "phone_lookup") continue;
      // Preserve leading underscore on system flags like _orphaned, _deleted_series_id
      const camelKey = key.replace(/(?!^)_([a-z])/g, (g) => g[1].toUpperCase());
      let val = row[key];
      if (sensitiveColumns.includes(key) && val) {
        // *_enc columns hold ciphertext; plaintext columns must also be decrypted if they were written with encryptValue (backward compat)
        val = decryptValue(val);
      }
      // Decrypt *_enc shadow columns as well (phone_enc, dob_enc, etc.)
      if (key.endsWith("_enc") && val) {
        val = decryptValue(val);
      }
      newRow[camelKey] = val;
      if (key === "id") newRow._id = row[key];
    }
    // Alias mobile → phone for backward compat
    if (newRow.mobile && !newRow.phone) newRow.phone = newRow.mobile;
    if (newRow.phone && !newRow.mobile) newRow.mobile = newRow.phone;
    return newRow;
  }

  toSnake(obj, collection = null) {
    if (!obj) return null;
    if (typeof obj === "string") {
      return obj
        .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
        .replace(/([A-Z])([A-Z][a-z])/g, "$1_$2")
        .toLowerCase();
    }
    const newObj = {};
    // Accept both phone/mobile spellings; map to canonical `phone` column and keep *_enc in sync via DB trigger
    const sensitiveColumns = [
      "phone",
      "mobile",
      "dateOfBirth",
      "date_of_birth",
      "location",
      "education",
      "bio",
    ];
    const isUsersTable = collection === "users" || !collection;
    for (const key in obj) {
      if (key === "_id") continue;
      const snakeKey = key
        .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
        .toLowerCase();
      // Normalize mobile → phone (canonical column is `phone`; `mobile` is legacy alias retained for backfill)
      const canonicalKey = snakeKey === "mobile" ? "phone" : snakeKey;
      let val = obj[key];
      if (isUsersTable && sensitiveColumns.includes(key) && val) {
        // Encrypt once with aes-256-gcm; DB trigger syncs *_enc. For direct *_enc writes, encrypt that too.
        val = encryptValue(val);
      }
      // If caller passes *_enc explicitly, encrypt it as well (consistent *_enc pattern)
      if (
        isUsersTable &&
        canonicalKey.endsWith("_enc") &&
        val &&
        typeof val === "string" &&
        !val.includes(":")
      ) {
        val = encryptValue(val);
      }
      newObj[canonicalKey] = val;
      // Preserve alias for trigger compatibility: sync_users_pii_enc reads `mobile` legacy, so also set mobile if phone was set
      if (canonicalKey === "phone" && !newObj["mobile"]) {
        // Do not duplicate unless mobile column exists — filterToExistingColumns will drop unknown columns safely
        newObj["mobile"] = val;
      }
    }
    return newObj;
  }

  /**
   * H16 — build the column expression for a SELECT clause.
   * @param {string} table - resolved table name
   * @param {string|string[]|null} columns - optional explicit allowlist
   * @returns {Promise<string>} e.g. "*", `"a", "b"`, or the resolved column list
   *
   * - If `columns` is provided (string or array), build an explicit, identifier-quoted list.
   * - Otherwise resolve the table's real column list from the DB catalog
   *   (cached per-table in the module-level `tableColumnsCache` Map) and build an
   *   explicit `SELECT col1, col2, ...` projection. This eliminates `SELECT *` at
   *   the framework level for ALL tables.
   *   - For the `users` table only, SENSITIVE_USER_COLUMNS are excluded so
   *     password/refresh-token/otp secrets are never returned by generic reads.
   * - CRITICAL FALLBACK: if the catalog lookup throws OR resolves to zero usable
   *   columns (e.g. views/CTEs/functions not present in information_schema, or a
   *   table whose only columns are sensitive), ordinary tables retain
   *   the legacy fallback. For users, fail closed instead of returning
   *   credential columns during a catalog failure.
   */
  async getSelectColumns(table, columns) {
    if (columns) {
      const cols = Array.isArray(columns) ? columns : [columns];
      const safe = cols.filter((c) => typeof c === "string" && c.length > 0);
      if (safe.length > 0) {
        return safe.map((c) => quoteIdentifier(c)).join(", ");
      }
    }

    try {
      // Resolve (and cache) the real column list for this table from the catalog.
      if (!tableColumnsCache.has(table)) {
        // information_schema is global schema data, not learner data:
        // coalesce cold metadata lookups without sharing business rows.
        let pending = selectColumnLoads.get(table);
        if (!pending) {
          pending = this.pool
            .query(
              `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND table_schema = 'public'`,
              [table],
            )
            .then((result) => {
              const cols = new Set(result.rows.map((r) => r.column_name));
              if (cols.size) tableColumnsCache.set(table, cols);
            });
          selectColumnLoads.set(table, pending);
        }
        try {
          await pending;
        } finally {
          if (selectColumnLoads.get(table) === pending)
            selectColumnLoads.delete(table);
        }
      }

      const cols = tableColumnsCache.get(table);
      // For ordinary unknown tables the legacy fallback is retained.
      if (!cols || cols.size === 0) {
        if (table === "users")
          throw Object.assign(
            new Error("User lookup temporarily unavailable"),
            { code: "DATABASE_BUSY", statusCode: 503 },
          );
        return "*";
      }

      // Only the users table strips secrets; every other table keeps all columns.
      const allowed =
        table === "users"
          ? [...cols].filter((c) => !SENSITIVE_USER_COLUMNS.includes(c))
          : [...cols];

      if (allowed.length > 0) {
        return allowed.map((c) => quoteIdentifier(c)).join(", ");
      }
    } catch (error) {
      if (isTransientDbError(error)) throw error;
      if (table === "users")
        throw Object.assign(
          new Error("User lookup temporarily unavailable", { cause: error }),
          { code: "DATABASE_BUSY", statusCode: 503 },
        );
      // Unknown non-user table shape retains the legacy fallback.
      logger.error(
        `[DB] getSelectColumns fallback to * for "${table}":`,
        error.message,
      );
    }

    if (table === "users")
      throw Object.assign(new Error("User lookup temporarily unavailable"), {
        code: "DATABASE_BUSY",
        statusCode: 503,
      });
    // FALLBACK: nothing usable resolved -> SELECT * for non-user tables.
    return "*";
  }

  async prepareFilterQuery(collection, query = {}) {
    const table = this.getTableName(collection);
    const cleanQuery = query && typeof query === "object" ? { ...query } : {};
    const includeInactive =
      cleanQuery.includeInactive === true ||
      cleanQuery.include_inactive === true;
    // Strip virtual control keys so they are never emitted as SQL column filters
    delete cleanQuery.includeInactive;
    delete cleanQuery.include_inactive;
    delete cleanQuery.includeDeleted;
    delete cleanQuery.include_deleted;

    // Default isActive: true scope if the table contains 'is_active'
    const hasActive = await this.columnExists(table, "is_active").catch(
      () => false,
    );
    if (
      hasActive &&
      !includeInactive &&
      cleanQuery.isActive === undefined &&
      cleanQuery.is_active === undefined
    ) {
      cleanQuery.is_active = true;
    }

    return { table, cleanQuery };
  }

  async find(
    collection,
    query = {},
    limit = null,
    offset = null,
    columns = null,
    client = null,
  ) {
    const { table, cleanQuery } = await this.prepareFilterQuery(
      collection,
      query,
    );

    const selectCols = await this.getSelectColumns(table, columns);
    let sql = `SELECT ${selectCols} FROM "${table}"`;
    const values = [];
    const conditions = [];
    let i = 1;

    const snakeQuery = this.toSnake(cleanQuery, collection);

    for (const key in snakeQuery) {
      const value = snakeQuery[key];

      if (
        (key === "id" || key === "_id") &&
        typeof value === "string" &&
        value.includes("-")
      ) {
        continue;
      }

      let processedValue = value;
      if (
        (key === "id" || key === "_id") &&
        typeof value === "string" &&
        /^[0-9]+$/.test(value)
      ) {
        processedValue = parseInt(value, 10);
      }
      if (processedValue === null) {
        conditions.push(`"${key}" IS NULL`);
      } else if (typeof processedValue !== "object") {
        conditions.push(`"${key}" = $${i}`);
        values.push(processedValue);
        i++;
      } else {
        // Handle operators
        if (processedValue.$gt) {
          conditions.push(`"${key}" > $${i}`);
          values.push(processedValue.$gt);
          i++;
        } else if (processedValue.$lt) {
          conditions.push(`"${key}" < $${i}`);
          values.push(processedValue.$lt);
          i++;
        } else if (processedValue.$gte) {
          conditions.push(`"${key}" >= $${i}`);
          values.push(processedValue.$gte);
          i++;
        } else if (processedValue.$lte) {
          conditions.push(`"${key}" <= $${i}`);
          values.push(processedValue.$lte);
          i++;
        } else if (processedValue.$in && Array.isArray(processedValue.$in)) {
          if (processedValue.$in.length > 0) {
            const placeholders = processedValue.$in
              .map(() => `$${i++}`)
              .join(", ");
            conditions.push(`"${key}" IN (${placeholders})`);
            values.push(...processedValue.$in);
          } else {
            conditions.push("1=0"); // Always false for empty IN
          }
        }
      }
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }

    // Default ordering to ensure consistent pagination if limit/offset is used
    sql += ` ORDER BY id ASC`;

    // Default limit of 1000 to prevent loading entire tables into memory
    const effectiveLimit = limit !== null ? limit : DEFAULT_QUERY_LIMIT;
    sql += ` LIMIT $${i}`;
    values.push(effectiveLimit);
    i++;
    if (offset !== null) {
      sql += ` OFFSET $${i}`;
      values.push(offset);
      i++;
    }

    try {
      const conn = client || this.pool;
      const result = await conn.query(sql, values);
      return result.rows.map((row) => this.toCamel(row));
    } catch (error) {
      // Log full error (not just message) so DB bugs are visible in logs.
      // Callers receive [] to avoid crashing, but the error is not silent.
      logger.error(`DB Find Error (${collection}):`, error);
      return [];
    }
  }

  async findReadOnly(
    collection,
    query = {},
    limit = null,
    offset = null,
    columns = null,
  ) {
    const { table, cleanQuery } = await this.prepareFilterQuery(
      collection,
      query,
    );

    const selectCols = await this.getSelectColumns(table, columns);
    let sql = `SELECT ${selectCols} FROM "${table}"`;
    const values = [];
    const conditions = [];
    let i = 1;

    const snakeQuery = this.toSnake(cleanQuery, collection);

    for (const key in snakeQuery) {
      const value = snakeQuery[key];

      if (
        (key === "id" || key === "_id") &&
        typeof value === "string" &&
        value.includes("-")
      ) {
        continue;
      }

      let processedValue = value;
      if (
        (key === "id" || key === "_id") &&
        typeof value === "string" &&
        /^[0-9]+$/.test(value)
      ) {
        processedValue = parseInt(value, 10);
      }
      if (processedValue === null) {
        conditions.push(`"${key}" IS NULL`);
      } else if (typeof processedValue !== "object") {
        conditions.push(`"${key}" = $${i}`);
        values.push(processedValue);
        i++;
      } else {
        // Handle operators
        if (processedValue.$gt) {
          conditions.push(`"${key}" > $${i}`);
          values.push(processedValue.$gt);
          i++;
        } else if (processedValue.$lt) {
          conditions.push(`"${key}" < $${i}`);
          values.push(processedValue.$lt);
          i++;
        } else if (processedValue.$gte) {
          conditions.push(`"${key}" >= $${i}`);
          values.push(processedValue.$gte);
          i++;
        } else if (processedValue.$lte) {
          conditions.push(`"${key}" <= $${i}`);
          values.push(processedValue.$lte);
          i++;
        } else if (processedValue.$in && Array.isArray(processedValue.$in)) {
          if (processedValue.$in.length > 0) {
            const placeholders = processedValue.$in
              .map(() => `$${i++}`)
              .join(", ");
            conditions.push(`"${key}" IN (${placeholders})`);
            values.push(...processedValue.$in);
          } else {
            conditions.push("1=0"); // Always false for empty IN
          }
        }
      }
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }

    // Default ordering to ensure consistent pagination if limit/offset is used
    sql += ` ORDER BY id ASC`;

    // Default limit of 1000 to prevent loading entire tables into memory
    const effectiveLimit = limit !== null ? limit : DEFAULT_QUERY_LIMIT;
    sql += ` LIMIT $${i}`;
    values.push(effectiveLimit);
    i++;
    if (offset !== null) {
      sql += ` OFFSET $${i}`;
      values.push(offset);
      i++;
    }

    try {
      const result = await readPool.query(sql, values);
      return result.rows.map((row) => this.toCamel(row));
    } catch (error) {
      logger.error(`DB FindReadOnly Error (${collection}):`, error.message);
      return [];
    }
  }

  async findById(collection, id, columns = null, client = null) {
    const table = this.getTableName(collection);

    if (typeof id === "string") {
      const trimmedId = id.trim();
      if (!trimmedId) {
        return null;
      }

      if (this.isValidPublicId(trimmedId, table)) {
        return this.findByPublicId(collection, trimmedId);
      }

      if (trimmedId.includes("-")) {
        return null;
      }
    }

    const numericId = parseNumericId(id);
    if (numericId === null) {
      return null;
    }

    try {
      const selectCols = await this.getSelectColumns(table, columns);
      const conn = client || this.pool;
      const result = await conn.query(
        `SELECT ${selectCols} FROM "${table}" WHERE id = $1`,
        [numericId],
      );
      return this.toCamel(result.rows[0]);
    } catch (error) {
      // An overloaded/unavailable database is not evidence that a user or
      // assessment no longer exists. Let callers return a retryable error.
      if (isTransientDbError(error)) throw error;
      logger.error(`DB FindById Error (${collection}):`, error.message);
      return null;
    }
  }

  async findByIdReadOnly(collection, id, columns = null) {
    const table = this.getTableName(collection);

    if (typeof id === "string") {
      const trimmedId = id.trim();
      if (!trimmedId) {
        return null;
      }

      if (this.isValidPublicId(trimmedId, table)) {
        return this.findByPublicIdReadOnly(collection, trimmedId);
      }

      if (trimmedId.includes("-")) {
        return null;
      }
    }

    const numericId = parseNumericId(id);
    if (numericId === null) {
      return null;
    }

    try {
      const selectCols = await this.getSelectColumns(table, columns);
      const result = await readPool.query(
        `SELECT ${selectCols} FROM "${table}" WHERE id = $1`,
        [numericId],
      );
      return this.toCamel(result.rows[0]);
    } catch (error) {
      logger.error(`DB FindByIdReadOnly Error (${collection}):`, error.message);
      return null;
    }
  }

  async findOne(collection, query, columns = null) {
    const { table, cleanQuery } = await this.prepareFilterQuery(
      collection,
      query,
    );

    const selectCols = await this.getSelectColumns(table, columns);
    let sql = `SELECT ${selectCols} FROM "${table}"`;
    const values = [];
    const conditions = [];
    let i = 1;

    const snakeQuery = this.toSnake(cleanQuery, collection);

    for (const key in snakeQuery) {
      const value = snakeQuery[key];

      if (
        (key === "id" || key === "_id") &&
        typeof value === "string" &&
        value.includes("-")
      ) {
        continue;
      }

      let processedValue = value;
      if (
        (key === "id" || key === "_id") &&
        typeof value === "string" &&
        /^[0-9]+$/.test(value)
      ) {
        processedValue = parseInt(value, 10);
      }
      if (processedValue === null) {
        conditions.push(`"${key}" IS NULL`);
      } else if (typeof processedValue !== "object") {
        conditions.push(`"${key}" = $${i}`);
        values.push(processedValue);
        i++;
      } else {
        if (processedValue.$gt) {
          conditions.push(`"${key}" > $${i}`);
          values.push(processedValue.$gt);
          i++;
        } else if (processedValue.$lt) {
          conditions.push(`"${key}" < $${i}`);
          values.push(processedValue.$lt);
          i++;
        } else if (processedValue.$gte) {
          conditions.push(`"${key}" >= $${i}`);
          values.push(processedValue.$gte);
          i++;
        } else if (processedValue.$lte) {
          conditions.push(`"${key}" <= $${i}`);
          values.push(processedValue.$lte);
          i++;
        } else if (processedValue.$in && Array.isArray(processedValue.$in)) {
          if (processedValue.$in.length > 0) {
            const placeholders = processedValue.$in
              .map(() => `$${i++}`)
              .join(", ");
            conditions.push(`"${key}" IN (${placeholders})`);
            values.push(...processedValue.$in);
          } else {
            conditions.push("1=0");
          }
        }
      }
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }

    sql += ` ORDER BY id ASC LIMIT 1`;

    try {
      const result = await this.pool.query(sql, values);
      return this.toCamel(result.rows[0]) || null;
    } catch (error) {
      logger.error(`DB FindOne Error (${collection}):`, error.message);
      return null;
    }
  }

  /**
   * Generate prefixed public_id for an entity (ELITE: UUID + GENERATED pattern)
   * @param {string} entityType - Entity type (e.g., 'users', 'tests')
   * @returns {object} { uuid, publicId } - Both UUID and prefixed ID
   */
  generatePublicId(entityType) {
    const prefix = ENTITY_PREFIXES[entityType] || "ent_";
    const uuid = randomUUID();
    return {
      uuid,
      publicId: `${prefix}${uuid}`,
    };
  }

  /**
   * Generate raw UUID (for public_id_uuid column)
   * @returns {string} UUID v4
   */
  generateUuid() {
    return randomUUID();
  }

  /**
   * Parse public_id into components (for routing, logging, debugging)
   * @param {string} publicId - The public_id to parse
   * @returns {object|null} { prefix, uuid, entityType } or null if invalid
   */
  parsePublicId(publicId) {
    if (!publicId || typeof publicId !== "string") return null;

    const underscoreIndex = publicId.indexOf("_");
    if (underscoreIndex === -1) return null;

    const prefix = publicId.substring(0, underscoreIndex + 1);
    const uuid = publicId.substring(underscoreIndex + 1);

    // Find entity type from prefix
    const entityType =
      Object.entries(ENTITY_PREFIXES).find(([_, p]) => p === prefix)?.[0] ||
      "unknown";

    return { prefix, uuid, entityType };
  }

  /**
   * Insert with auto-generated public_id (ELITE: UUID + GENERATED pattern)
   * With GENERATED column, we only need to set public_id_uuid
   * The public_id TEXT column is computed automatically: 'prefix' || public_id_uuid::text
   * @param {string} collection - Collection name
   * @param {object} data - Record data
   * @param {string} entityType - Entity type for prefix (defaults to collection name)
   */
  async insertWithPublicId(collection, data) {
    // For UUID + GENERATED pattern, we set public_id_uuid, not public_id
    // The GENERATED column will compute public_id = prefix + uuid automatically,
    // so the prefix is resolved by the database and never needed here.
    let uuid = data.publicIdUuid || data.public_id_uuid;

    // If caller provided a prefixed ID, extract the UUID
    if (!uuid && (data.publicId || data.public_id)) {
      const publicId = data.publicId || data.public_id;
      const parsed = this.parsePublicId(publicId);
      if (parsed) {
        uuid = parsed.uuid;
      }
    }

    // Generate new UUID if not provided
    if (!uuid) {
      uuid = this.generateUuid();
    }

    // Remove public_id fields (GENERATED column handles this)
    const {
      publicId: _,
      public_id: __,
      publicIdUuid: ___,
      public_id_uuid: ____,
      ...rest
    } = data;

    // Insert with public_id_uuid (GENERATED column computes public_id automatically)
    return this.insertOne(collection, { ...rest, public_id_uuid: uuid });
  }

  /**
   * Validate public_id format for an entity type
   * @param {string} publicId - The public_id to validate
   * @param {string} entityType - Expected entity type (optional)
   * @returns {boolean} True if valid format
   */
  isValidPublicId(publicId, entityType = null) {
    if (!publicId || typeof publicId !== "string") return false;

    // If entity type specified, validate against its pattern
    if (entityType && PUBLIC_ID_PATTERNS[entityType]) {
      return PUBLIC_ID_PATTERNS[entityType].test(publicId);
    }

    // Otherwise, check if it matches any known prefix pattern
    for (const pattern of Object.values(PUBLIC_ID_PATTERNS)) {
      if (pattern.test(publicId)) return true;
    }
    return false;
  }

  /**
   * Find by public_id (exact match only - ELITE: uses GENERATED column)
   * The public_id TEXT column has a unique index for fast lookups.
   * @param {string} collection - Collection name
   * @param {string} publicId - Public ID (must be full prefixed ID)
   */
  async findByPublicId(collection, publicId) {
    const table = this.getTableName(collection);

    if (!publicId) return null;

    if (!(await this.columnExists(table, "public_id"))) {
      return null;
    }

    // Validate format before querying (fail fast)
    if (!this.isValidPublicId(publicId)) {
      logger.warn(`Invalid public_id format: ${publicId}`);
      return null;
    }

    try {
      // CRITICAL: Use exact match only - NEVER use LIKE or partial matching
      // The public_id TEXT column has a unique index for fast lookups
      const selectCols = await this.getSelectColumns(table);
      const result = await this.pool.query(
        `SELECT ${selectCols} FROM "${table}" WHERE public_id = $1 LIMIT 1`,
        [publicId],
      );
      return this.toCamel(result.rows[0]);
    } catch (error) {
      if (isTransientDbError(error)) throw error;
      logger.error(`DB findByPublicId Error (${collection}):`, error.message);
      return null;
    }
  }

  async findByPublicIdReadOnly(collection, publicId) {
    const table = this.getTableName(collection);

    if (!publicId) return null;

    if (!(await this.columnExists(table, "public_id"))) {
      return null;
    }

    // Validate format before querying (fail fast)
    if (!this.isValidPublicId(publicId)) {
      logger.warn(`Invalid public_id format: ${publicId}`);
      return null;
    }

    try {
      const selectCols = await this.getSelectColumns(table);
      const result = await readPool.query(
        `SELECT ${selectCols} FROM "${table}" WHERE public_id = $1 LIMIT 1`,
        [publicId],
      );
      return this.toCamel(result.rows[0]);
    } catch (error) {
      if (isTransientDbError(error)) throw error;
      logger.error(
        `DB findByPublicIdReadOnly Error (${collection}):`,
        error.message,
      );
      return null;
    }
  }

  /**
   * Find by public_id_uuid (fastest lookup - direct UUID binary comparison)
   * Use this when you have the raw UUID without prefix.
   * @param {string} collection - Collection name
   * @param {string} uuid - Raw UUID (without prefix)
   */
  async findByPublicIdUuid(collection, uuid) {
    const table = this.getTableName(collection);

    if (!uuid) return null;

    if (!(await this.columnExists(table, "public_id_uuid"))) {
      return null;
    }

    try {
      // Direct UUID lookup - fastest possible (16 bytes binary index)
      const selectCols = await this.getSelectColumns(table);
      const result = await this.pool.query(
        `SELECT ${selectCols} FROM "${table}" WHERE public_id_uuid = $1 LIMIT 1`,
        [uuid],
      );
      return this.toCamel(result.rows[0]);
    } catch (error) {
      logger.error(
        `DB findByPublicIdUuid Error (${collection}):`,
        error.message,
      );
      return null;
    }
  }

  /**
   * Check if public_id mode is enabled (kill switch for emergency rollback)
   * @returns {boolean} True if should use public_id in API responses
   */
  shouldUsePublicId() {
    // Environment variable kill switch - instant rollback without DB changes
    // Set USE_PUBLIC_ID=false to instantly revert to integer IDs
    return process.env.USE_PUBLIC_ID !== "false";
  }

  async resolveInternalId(collection, identifier, client = null) {
    const table = this.getTableName(collection);

    if (typeof identifier === "string") {
      const trimmedIdentifier = identifier.trim();
      if (!trimmedIdentifier) {
        return null;
      }

      if (this.isValidPublicId(trimmedIdentifier, table)) {
        if (client) {
          const hasPublicId = await this.columnExists(table, "public_id").catch(
            () => false,
          );
          if (!hasPublicId) return null;
          const res = await client.query(
            `SELECT id FROM "${table}" WHERE public_id = $1 LIMIT 1`,
            [trimmedIdentifier],
          );
          return res.rows[0]?.id ?? null;
        }
        const record = await this.findByPublicId(collection, trimmedIdentifier);
        return record?.id ?? record?._id ?? null;
      }

      return parseNumericId(trimmedIdentifier);
    }

    return parseNumericId(identifier);
  }

  /**
   * Transform record for API response (ELITE: UUID + GENERATED pattern)
   * With GENERATED column: public_id is computed from public_id_uuid
   * @param {object|Array} record - Database record(s)
   * @param {string} entityType - Entity type (REQUIRED for proper prefix validation)
   * @param {object} options - Options { allowFallback: false }
   */
  toApi(record, entityType = null, options = { allowFallback: false }) {
    if (!record) return null;
    if (Array.isArray(record))
      return record.map((r) => this.toApi(r, entityType, options));

    const { id, publicId, publicIdUuid, deletedAt, ...rest } = record;

    // KILL SWITCH: Instant rollback via environment variable
    // Set USE_PUBLIC_ID=false to instantly revert to integer IDs
    if (!this.shouldUsePublicId()) {
      this.incrementMetric("legacy_id.lookup");
      return {
        id: id,
        _publicId: publicId,
        ...rest,
      };
    }

    this.incrementMetric("public_id.lookup");

    const prefix = ENTITY_PREFIXES[entityType] || "ent_";
    const effectivePublicId =
      publicId || (publicIdUuid ? `${prefix}${publicIdUuid}` : null);

    if (!effectivePublicId) {
      throw new Error(
        `Missing public_id for ${entityType || "unknown"} entity with id=${id}.`,
      );
    }

    const response = {
      id: effectivePublicId,
      _id: id, // CRITICAL: Preserve internal integer ID for relationship mapping
      publicId: effectivePublicId,
      ...rest,
    };

    return response;
  }

  /**
   * Increment metrics for observability.
   *
   * No metrics provider (Prometheus/DataDog/CloudWatch) is wired into the
   * codebase yet, so this is a best-effort, fire-and-forget increment in
   * Redis (key: `metrics:<metricName>`). It never throws and is safe to call
   * from hot paths like toApi().
   *
   * TODO: replace with a real metrics provider if/when one is adopted.
   *
   * @param {string} metricName - Name of metric to increment
   */
  incrementMetric(metricName) {
    if (!metricName) return;
    try {
      if (isRedisReady && isRedisReady()) {
        const client = getRedisClient();
        if (client && typeof client.incr === "function") {
          client
            .incr(`metrics:${metricName}`)
            .catch((err) =>
              logger.error(`[metrics] incr failed: ${err?.message || err}`),
            );
        }
      }
    } catch (err) {
      logger.error(`[metrics] check failed: ${err?.message || err}`);
    }
  }

  async count(table, filter = {}) {
    let tableName = table;
    let filterObj = filter;

    if (typeof table === "object" && table !== null) {
      tableName = filter;
      filterObj = table;
    }

    const collection = typeof tableName === "string" ? tableName : "bookmarks";
    const { table: resolvedTable, cleanQuery } = await this.prepareFilterQuery(
      collection,
      filterObj,
    );
    const quotedTable = quoteIdentifier(resolvedTable);
    const conditions = [];
    const values = [];
    let paramIndex = 1;

    const snakeFilter = this.toSnake(cleanQuery, collection) || {};
    for (const [key, value] of Object.entries(snakeFilter)) {
      if (value === null) {
        conditions.push(`${quoteIdentifier(key)} IS NULL`);
      } else if (typeof value !== "object") {
        conditions.push(`${quoteIdentifier(key)} = $${paramIndex}`);
        values.push(value);
        paramIndex++;
      } else if (value.$gt !== undefined) {
        conditions.push(`${quoteIdentifier(key)} > $${paramIndex}`);
        values.push(value.$gt);
        paramIndex++;
      } else if (value.$lt !== undefined) {
        conditions.push(`${quoteIdentifier(key)} < $${paramIndex}`);
        values.push(value.$lt);
        paramIndex++;
      } else if (value.$gte !== undefined) {
        conditions.push(`${quoteIdentifier(key)} >= $${paramIndex}`);
        values.push(value.$gte);
        paramIndex++;
      } else if (value.$lte !== undefined) {
        conditions.push(`${quoteIdentifier(key)} <= $${paramIndex}`);
        values.push(value.$lte);
        paramIndex++;
      } else if (Array.isArray(value.$in)) {
        if (value.$in.length > 0) {
          const placeholders = value.$in
            .map(() => `$${paramIndex++}`)
            .join(", ");
          conditions.push(`${quoteIdentifier(key)} IN (${placeholders})`);
          values.push(...value.$in);
        } else {
          conditions.push("1=0");
        }
      }
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await this.pool.query(
      `SELECT COUNT(*)::int AS count FROM ${quotedTable} ${whereClause}`,
      values,
    );
    return result.rows[0]?.count || 0;
  }

  async resolveForeignKeys(table, dbData, client = null) {
    const relationships = RELATIONSHIP_DEFINITIONS.filter(
      (r) => r.table === table,
    );
    for (const rel of relationships) {
      const value = dbData[rel.column];
      if (typeof value === "string" && this.isValidPublicId(value)) {
        const collection =
          Object.keys(this.tableMap).find(
            (key) => this.tableMap[key] === rel.foreignTable,
          ) || rel.foreignTable;

        const resolvedId = await this.resolveInternalId(
          collection,
          value,
          client,
        );
        if (resolvedId !== null) {
          dbData[rel.column] = resolvedId;
        }
      }
    }
  }

  async insertOne(collection, data, client = null) {
    const table = this.getTableName(collection);
    const dbData = this.toSnake(data, collection);

    await this.resolveForeignKeys(table, dbData, client);

    delete dbData.id;
    delete dbData.created_at;
    delete dbData.updated_at;

    // Filter stage_ids arrays to only contain integers (remove UUID strings)
    if (Array.isArray(dbData.stage_ids)) {
      dbData.stage_ids = dbData.stage_ids.filter(
        (id) => typeof id === "number" || /^\d+$/.test(String(id)),
      );
    }

    // Prepare values - stringify JSONB columns, keep PostgreSQL arrays as-is
    const prepared = prepareDbValues(table, dbData);
    // Filter to only columns that actually exist in the table (same behavior
    // as updateById; unknown fields from client payloads must not crash inserts)
    const filteredPrepared = await this.filterToExistingColumns(
      table,
      prepared,
      client,
    );
    const keys = Object.keys(filteredPrepared);
    const values = Object.values(filteredPrepared);

    if (keys.length === 0) return null;

    const placeholders = keys.map((_, i) => `$${i + 1}`).join(", ");
    const sql = `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${placeholders}) RETURNING *`;

    try {
      const db = client || this.pool;
      const result = await db.query(sql, values);
      const inserted = this.toCamel(result.rows[0]);
      if (["units", "chapters", "topics", "subtopics"].includes(collection)) {
        this.getSubjectIdForCurriculumItem(
          collection,
          inserted.id || inserted._id,
          inserted,
        )
          .then((subjectId) => {
            if (subjectId)
              this.resequenceAndPrefixCurriculum(subjectId).catch((err) =>
                logger.error(err),
              );
          })
          .catch((err) => logger.error(err));
      }
      return inserted;
    } catch (error) {
      logger.error(`DB Insert Error (${collection}):`, error.message);
      throw error;
    }
  }

  async insertMany(collection, items, client = null) {
    if (!items || items.length === 0) return [];

    const table = this.getTableName(collection);
    // Process all items to get consistent column sets
    const processedItems = items.map((item) => {
      const dbData = this.toSnake(item, collection);
      delete dbData.id;
      delete dbData.created_at;
      delete dbData.updated_at;
      if (Array.isArray(dbData.stage_ids)) {
        dbData.stage_ids = dbData.stage_ids.filter(
          (id) => typeof id === "number" || /^\d+$/.test(String(id)),
        );
      }
      return prepareDbValues(table, dbData);
    });

    // Use the column set from the first item, restricted to columns that
    // actually exist in the table (unknown fields from client payloads must
    // not crash bulk inserts — same behavior as updateById)
    await this.filterToExistingColumns(table, {}); // warms tableColumnsCache
    const firstKeys = Object.keys(processedItems[0]);
    if (firstKeys.length === 0) return [];
    const existingColumns = tableColumnsCache.get(table);
    const keys = existingColumns
      ? firstKeys.filter((k) => existingColumns.has(k))
      : firstKeys;
    if (keys.length === 0) return [];

    const allValues = [];
    const valuePlaceholders = processedItems
      .map((item, rowIdx) => {
        const placeholders = keys.map(
          (_, colIdx) => `$${rowIdx * keys.length + colIdx + 1}`,
        );
        keys.forEach((key) => allValues.push(item[key]));
        return `(${placeholders.join(", ")})`;
      })
      .join(", ");

    const sql = `INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES ${valuePlaceholders} RETURNING *`;

    const db = client || this.pool;
    try {
      const result = await db.query(sql, allValues);
      return result.rows.map((row) => this.toCamel(row));
    } catch (error) {
      logger.error(`DB InsertMany Error (${collection}):`, error.message);
      throw error;
    }
  }

  async updateById(collection, id, data, client = null) {
    const table = this.getTableName(collection);
    const dbData = this.toSnake(data, collection);

    await this.resolveForeignKeys(table, dbData, client);

    // Remove fields that shouldn't be updated
    delete dbData.id;
    delete dbData._id;
    delete dbData.created_at;
    dbData.updated_at = new Date();

    // Filter stage_ids arrays to only contain integers (remove UUID strings)
    if (Array.isArray(dbData.stage_ids)) {
      dbData.stage_ids = dbData.stage_ids.filter(
        (id) => typeof id === "number" || /^\d+$/.test(String(id)),
      );
    }

    // Prepare values - stringify JSONB columns, keep PostgreSQL arrays as-is
    const prepared = prepareDbValues(table, dbData);

    // Filter to only columns that actually exist in the table (cached per table)
    const filtered = await this.filterToExistingColumns(
      table,
      prepared,
      client,
    );
    const keys = Object.keys(filtered);
    const values = keys.map((k) => filtered[k]);

    if (keys.length === 0) return null;

    const setClause = keys.map((key, i) => `"${key}" = $${i + 1}`).join(", ");

    const numericId = await this.resolveInternalId(collection, id, client);
    if (numericId === null) return null;
    values.push(numericId);

    const sql = `UPDATE "${table}" SET ${setClause} WHERE id = $${values.length} RETURNING *`;

    // Log database update operations in camelCase (opt-in: blocks event loop otherwise)
    if (process.env.DB_LOG_QUERIES === "true") {
      const camelKeys = keys.map((key) =>
        key.replace(/_([a-z])/g, (_, c) => c.toUpperCase()),
      );
      logger.info(
        `\n🗄️  [DB Update] collection: ${collection} | table: ${table}`,
      );
      logger.info(`   📝 fields: ${camelKeys.join(", ")}`);
      logger.info(`   🔑 id: ${id} (numericId: ${numericId})`);
      logger.info(`   📊 sql: ${sql.substring(0, 150)}...`);
      logger.info(`   ──`.repeat(25));
    }

    try {
      const db = client || this.pool;
      const result = await db.query(sql, values);
      if (result.rows.length === 0) return null;
      if (process.env.DB_LOG_QUERIES === "true") {
        logger.info(`   ✅ Updated 1 row in ${table}`);
      }
      const updated = this.toCamel(result.rows[0]);
      if (["units", "chapters", "topics", "subtopics"].includes(collection)) {
        this.getSubjectIdForCurriculumItem(
          collection,
          numericId || id || updated.id || updated._id,
          updated,
        )
          .then((subjectId) => {
            if (subjectId)
              this.resequenceAndPrefixCurriculum(subjectId).catch((err) =>
                logger.error(err),
              );
          })
          .catch((err) => logger.error(err));
      }
      return updated;
    } catch (error) {
      logger.error(`   ❌ DB Update Error (${collection}):`, error.message);
      throw error;
    }
  }

  async deleteById(collection, id) {
    const table = this.getTableName(collection);
    if (!table || !/^[a-zA-Z0-9_]+$/.test(table)) {
      return false;
    }
    try {
      const numericId = await this.resolveInternalId(collection, id);
      if (numericId === null) {
        return false;
      }
      let subjectId = null;
      if (["units", "chapters", "topics", "subtopics"].includes(collection)) {
        subjectId = await this.getSubjectIdForCurriculumItem(
          collection,
          numericId || id,
        );
      }
      const deleteSql = `DELETE FROM ${quoteIdentifier(table)} WHERE id = $1`;
      await this.pool.query(deleteSql, [numericId]);
      if (subjectId) {
        this.resequenceAndPrefixCurriculum(subjectId).catch((err) =>
          logger.error(err),
        );
      }
      return true;
    } catch (error) {
      logger.error(`DB Delete Error (${collection}):`, error.message);
      return false;
    }
  }

  async deleteMany(collection, query = {}) {
    const table = this.getTableName(collection);
    let sql = `DELETE FROM "${table}"`;
    const values = [];
    const conditions = [];
    let i = 1;

    const snakeQuery = this.toSnake(query, collection);

    for (const key in snakeQuery) {
      const value = snakeQuery[key];

      if (typeof value !== "object" || value === null) {
        conditions.push(`"${key}" = $${i}`);
        values.push(value);
        i++;
      } else {
        // Handle operators
        if (value.$gt) {
          conditions.push(`"${key}" > $${i}`);
          values.push(value.$gt);
          i++;
        } else if (value.$lt) {
          conditions.push(`"${key}" < $${i}`);
          values.push(value.$lt);
          i++;
        } else if (value.$gte) {
          conditions.push(`"${key}" >= $${i}`);
          values.push(value.$gte);
          i++;
        } else if (value.$lte) {
          conditions.push(`"${key}" <= $${i}`);
          values.push(value.$lte);
          i++;
        } else if (value.$in && Array.isArray(value.$in)) {
          if (value.$in.length > 0) {
            const placeholders = value.$in.map(() => `$${i++}`).join(", ");
            conditions.push(`"${key}" IN (${placeholders})`);
            values.push(...value.$in);
          } else {
            conditions.push("1=0"); // Always false for empty IN
          }
        }
      }
    }

    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(" AND ")}`;
    }

    try {
      const result = await this.pool.query(sql, values);
      return result.rowCount;
    } catch (error) {
      logger.error(`DB DeleteMany Error (${collection}):`, error.message);
      return 0;
    }
  }

  async softDelete(collection, id, userId, client = null) {
    // USE STANDARDIZED SOFT-DELETE PATTERN (Migration 032)
    // Keep is_deleted and is_active/isActive in sync to support consistent queries.
    return await this.updateById(
      collection,
      id,
      {
        is_deleted: true,
        is_active: false,
        isActive: false,
        deleted_by: userId || null,
        deleted_at: new Date(),
      },
      client,
    );
  }

  async getTrashItems(filter = {}) {
    const collections = [
      "testSeries",
      "tests",
      "questions",
      "studyMaterials",
      "units",
      "chapters",
      "subtopics",
      "examCategories",
      "exams",
      "testCategories",
      "topics",
      "liveTests",
      "coupons",
      "notifications",
      "leaderboards",
      "subscriptionPlans",
      "videos",
      "subjects",
      "media",
      "navigationMenu",
      "tagConfigs",
    ];

    const results = await Promise.all(
      collections.map(async (collection) => {
        try {
          const items = await this.find(collection, { isActive: false });
          return items.map((item) => ({
            ...item,
            originalCollection: collection,
            deletedAt: item.updatedAt || item.updated_at,
          }));
        } catch {
          return [];
        }
      }),
    );

    const allTrashItems = results.flat();

    // Apply filter if type is specified
    if (filter.originalCollection) {
      return allTrashItems.filter(
        (item) => item.originalCollection === filter.originalCollection,
      );
    }

    return allTrashItems;
  }

  async restoreFromTrash(id) {
    const collections = [
      "testSeries",
      "tests",
      "questions",
      "studyMaterials",
      "units",
      "chapters",
      "subtopics",
      "examCategories",
      "exams",
      "testCategories",
      "topics",
      "liveTests",
      "coupons",
      "notifications",
      "leaderboards",
      "subscriptionPlans",
      "videos",
      "subjects",
      "media",
      "navigationMenu",
      "tagConfigs",
    ];

    for (const collection of collections) {
      try {
        const item = await this.findById(collection, id);
        if (item && (item.is_deleted === true || item.isActive === false)) {
          const restored = await this.updateById(collection, id, {
            is_deleted: false,
            isActive: true,
            deleted_by: null,
            deleted_at: null,
          });
          return { ...restored, originalCollection: collection };
        }
      } catch {
        // Continue to next collection
      }
    }
    return null;
  }

  async deleteFromTrash(id) {
    const collections = [
      "testSeries",
      "tests",
      "questions",
      "studyMaterials",
      "units",
      "chapters",
      "subtopics",
      "examCategories",
      "exams",
      "examInfo",
      "testCategories",
      "topics",
      "liveTests",
      "coupons",
      "notifications",
      "leaderboards",
      "subscriptionPlans",
      "videos",
      "subjects",
      "media",
      "navigationMenu",
      "tagConfigs",
    ];

    for (const collection of collections) {
      try {
        const item = await this.findById(collection, id);
        if (item && item.isActive === false) {
          await this.deleteById(collection, id);
          return true;
        }
      } catch {
        // Continue to next collection
      }
    }
    return false;
  }

  async emptyTrash() {
    const collections = [
      "testSeries",
      "tests",
      "questions",
      "studyMaterials",
      "units",
      "chapters",
      "subtopics",
      "examCategories",
      "exams",
      "examInfo",
      "testCategories",
      "topics",
      "liveTests",
      "coupons",
      "notifications",
      "leaderboards",
      "subscriptionPlans",
      "videos",
      "subjects",
      "media",
      "navigationMenu",
      "tagConfigs",
    ];

    for (const collection of collections) {
      try {
        const table = this.getTableName(collection);
        if (!table || !/^[a-zA-Z0-9_]+$/.test(table)) continue;
        const purgeSql = `DELETE FROM ${quoteIdentifier(table)} WHERE is_active = false`;
        await this.pool.query(purgeSql);
      } catch {
        // Collection might not exist, skip
      }
    }
    return true;
  }

  async getSubjectIdForCurriculumItem(collection, id, data) {
    try {
      if (collection === "units") {
        if (data && (data.subjectId || data.subject_id))
          return data.subjectId || data.subject_id;
        const unit = await this.findById("units", id);
        return unit?.subjectId || unit?.subject_id;
      }
      if (collection === "chapters") {
        if (data && (data.subjectId || data.subject_id))
          return data.subjectId || data.subject_id;
        if (data && (data.unitId || data.unit_id)) {
          const unit = await this.findById(
            "units",
            data.unitId || data.unit_id,
          );
          if (unit?.subjectId || unit?.subject_id)
            return unit.subjectId || unit.subject_id;
        }
        const ch = await this.findById("chapters", id);
        if (ch?.subjectId || ch?.subject_id)
          return ch.subjectId || ch.subject_id;
        if (ch?.unitId || ch?.unit_id) {
          const unit = await this.findById("units", ch.unitId || ch.unit_id);
          return unit?.subjectId || unit?.subject_id;
        }
      }
      if (collection === "topics") {
        let chId = data?.chapterId || data?.chapter_id;
        if (!chId && id) {
          const t = await this.findById("topics", id);
          chId = t?.chapterId || t?.chapter_id;
        }
        if (chId) {
          const ch = await this.findById("chapters", chId);
          if (ch?.subjectId || ch?.subject_id)
            return ch.subjectId || ch.subject_id;
          if (ch?.unitId || ch?.unit_id) {
            const unit = await this.findById("units", ch.unitId || ch.unit_id);
            return unit?.subjectId || unit?.subject_id;
          }
        }
      }
      if (collection === "subtopics") {
        let topicId = data?.topicId || data?.topic_id;
        if (!topicId && id) {
          const st = await this.findById("subtopics", id);
          topicId = st?.topicId || st?.topic_id;
        }
        if (topicId) {
          const t = await this.findById("topics", topicId);
          if (t?.chapterId || t?.chapter_id) {
            const ch = await this.findById(
              "chapters",
              t.chapterId || t.chapter_id,
            );
            if (ch?.subjectId || ch?.subject_id)
              return ch.subjectId || ch.subject_id;
            if (ch?.unitId || ch?.unit_id) {
              const unit = await this.findById(
                "units",
                ch.unitId || ch.unit_id,
              );
              return unit?.subjectId || unit?.subject_id;
            }
          }
        }
      }
    } catch {
      // ignore — non-fatal; returns null below
    }
    return null;
  }

  async resequenceAndPrefixCurriculum(subjectId) {
    if (!subjectId) return;
    const prefixRegex =
      /^(?:Unit|Chapter|Topic|Subtopic|Ch|U|T|St)\s*\d+[\s:]\s*/i;
    const cleanName = (name) =>
      name ? name.replace(prefixRegex, "").trim() : "";
    try {
      await this.withTransaction(async (client) => {
        // Helper: bulk update via UNNEST — single round-trip per entity level
        const bulkUpdate = async (table, idCol, nameCol, orderCol, rows) => {
          if (!rows.length) return;
          const ids = rows.map((r) => r.id);
          const names = rows.map((r) => r.newName);
          const orders = rows.map((r) => r.newOrder);
          await client.query(
            `UPDATE ${quoteIdentifier(table)} AS t
               SET ${quoteIdentifier(nameCol)} = data.new_name,
                   ${quoteIdentifier(orderCol)} = data.new_order,
                   updated_at = NOW()
             FROM (SELECT unnest($1::int[]) AS id, unnest($2::text[]) AS new_name, unnest($3::int[]) AS new_order) AS data
             WHERE t.${quoteIdentifier(idCol)} = data.id`,
            [ids, names, orders],
          );
        };

        // 1. Units — ordered by order_index, id
        const unitsRes = await client.query(
          `SELECT id, name, order_index FROM subject_units
           WHERE subject_id = $1 AND (is_deleted = false OR is_deleted IS NULL)
           ORDER BY order_index, id`,
          [subjectId],
        );
        const units = unitsRes.rows;
        const unitUpdates = units.map((u, idx) => ({
          id: u.id,
          newOrder: idx + 1,
          newName: `Unit ${idx + 1}: ${cleanName(u.name)}`,
        }));
        await bulkUpdate(
          "subject_units",
          "id",
          "name",
          "order_index",
          unitUpdates,
        );

        // 2. Chapters — continuous global index, ordered by unit order then chapter order
        const chaptersRes = await client.query(
          `SELECT c.id, c.title, c.order_index, c.unit_id, u.order_index AS unit_order
           FROM subject_chapters c
           LEFT JOIN subject_units u ON c.unit_id = u.id
           WHERE c.subject_id = $1 AND (c.is_deleted = false OR c.is_deleted IS NULL)
           ORDER BY COALESCE(u.order_index, 9999), c.order_index, c.id`,
          [subjectId],
        );
        const chapters = chaptersRes.rows;
        const chapterUpdates = chapters.map((c, idx) => ({
          id: c.id,
          newOrder: idx + 1,
          newName: `Chapter ${idx + 1}: ${cleanName(c.title)}`,
        }));
        await bulkUpdate(
          "subject_chapters",
          "id",
          "title",
          "order_index",
          chapterUpdates,
        );

        // 3. Topics — per-chapter index
        const chapterIds = chapters.map((c) => c.id);
        let topics = [];
        if (chapterIds.length > 0) {
          const topicsRes = await client.query(
            `SELECT id, name, order_index, chapter_id FROM subject_topics
             WHERE chapter_id = ANY($1) AND (is_deleted = false OR is_deleted IS NULL)
             ORDER BY chapter_id, order_index, id`,
            [chapterIds],
          );
          topics = topicsRes.rows;
          const topicsByChapter = new Map();
          for (const t of topics) {
            if (!topicsByChapter.has(t.chapter_id))
              topicsByChapter.set(t.chapter_id, []);
            topicsByChapter.get(t.chapter_id).push(t);
          }
          const topicUpdates = [];
          for (const [, chTopics] of topicsByChapter) {
            chTopics.forEach((t, idx) => {
              topicUpdates.push({
                id: t.id,
                newOrder: idx + 1,
                newName: `Topic ${idx + 1}: ${cleanName(t.name)}`,
              });
            });
          }
          await bulkUpdate(
            "subject_topics",
            "id",
            "name",
            "order_index",
            topicUpdates,
          );
        }

        // 4. Subtopics — per-topic index (bulk WITH)
        const topicIds = topics.map((t) => t.id);
        if (topicIds.length > 0) {
          const subRes = await client.query(
            `SELECT id, name, order_index, topic_id FROM subject_subtopics
             WHERE topic_id = ANY($1) AND (is_deleted = false OR is_deleted IS NULL)
             ORDER BY topic_id, order_index, id`,
            [topicIds],
          );
          const subtopics = subRes.rows;
          const subByTopic = new Map();
          for (const st of subtopics) {
            if (!subByTopic.has(st.topic_id)) subByTopic.set(st.topic_id, []);
            subByTopic.get(st.topic_id).push(st);
          }
          const subUpdates = [];
          for (const [, tSubs] of subByTopic) {
            tSubs.forEach((st, idx) => {
              subUpdates.push({
                id: st.id,
                newOrder: idx + 1,
                newName: `Subtopic ${idx + 1}: ${cleanName(st.name)}`,
              });
            });
          }
          await bulkUpdate(
            "subject_subtopics",
            "id",
            "name",
            "order_index",
            subUpdates,
          );
        }
      });
    } catch (err) {
      logger.error(
        "Error auto-prefixing/resequencing curriculum (transaction rolled back):",
        err.message,
      );
    }
  }

  /**
   * Gracefully close the underlying connection pools (write + read replicas).
   * Safe to call multiple times; no-ops if a pool is already closed. Used by the
   * process graceful-shutdown handler (app-port5001.js).
   * @returns {Promise<void>}
   */
  async close() {
    if (this._closed) return;
    this._closed = true;
    const errors = [];
    // Deduplicate pools: readPool defaults to writePool (this.pool) when DATABASE_READ_URL is unset
    const uniquePools = new Set([readPool, this.pool].filter(Boolean));
    for (const p of uniquePools) {
      if (typeof p.end !== "function" || p.ending || p.ended) continue;
      try {
        await p.end();
      } catch (err) {
        if (
          err &&
          err.message &&
          err.message.includes("Called end on pool more than once")
        ) {
          continue;
        }
        errors.push(err && err.message ? err.message : String(err));
      }
    }
    if (errors.length > 0) {
      logger.error("[DB] Error while closing pools:", errors.join("; "));
    }
  }
}

export const testConnection = async (maxAttempts = 1, initialDelayMs = 0) => {
  const attempts = Math.max(1, parsePositiveInt(maxAttempts, 1));
  const baseDelayMs = Math.max(0, parsePositiveInt(initialDelayMs, 0));

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const res = await pool.query("SELECT NOW()");
      logger.info(
        { databaseTime: res.rows[0]?.now },
        "PostgreSQL database connected",
      );
      return true;
    } catch (err) {
      // Error strings can contain connection details. Keep the driver code
      // for diagnosis without emitting credentials or the full connection URL.
      const code = String(err?.code ?? "");
      logger.error(
        {
          attempt,
          attempts,
          code: /^[A-Z0-9_]{2,32}$/.test(code) ? code : "DB_CONNECT_ERROR",
        },
        "PostgreSQL connection attempt failed",
      );
      const isLastAttempt = attempt === attempts;
      if (!isLastAttempt && baseDelayMs > 0) {
        await sleep(baseDelayMs * attempt);
      }
    }
  }

  return false;
};

// Run a set of operations atomically on a single connection. The callback
// receives the live `client` and should pass it to dbHelpers methods that
// accept an optional `client` argument (e.g. insertOne/updateById) so every
// write shares the same transaction. Automatically rolls back on error.
export const withTransaction = async (fn, options = {}) => {
  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    // RLS identity for this transaction (no-op without a request identity).
    await applyIdentityGucs(client);
    if (options.lockTimeout) {
      const lockTimeoutStr = String(options.lockTimeout).trim();
      if (!/^\d+(ms|s|min|h|d)?$/i.test(lockTimeoutStr)) {
        throw new ValidationError(
          `Invalid lockTimeout value: ${lockTimeoutStr}`,
        );
      }
      await client.query("SELECT set_config('lock_timeout', $1, true)", [
        lockTimeoutStr,
      ]);
    }
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    if (client) {
      await client.query("ROLLBACK");
    }
    throw err;
  } finally {
    if (client) client.release();
  }
};

export const execSavepoint = async (client, action, name) => {
  const safeName = String(name).trim();
  if (!/^[a-zA-Z0-9_]+$/.test(safeName)) {
    throw new ValidationError(`Invalid savepoint name: ${safeName}`);
  }
  const validActions = [
    "SAVEPOINT",
    "RELEASE SAVEPOINT",
    "ROLLBACK TO SAVEPOINT",
  ];
  if (!validActions.includes(action)) {
    throw new ValidationError(`Invalid savepoint action: ${action}`);
  }
  const sql = [action, safeName].join(" ");
  return client.query(sql);
};

export const dbHelpers = new PostgresHelpers(pool);
export { pool };
