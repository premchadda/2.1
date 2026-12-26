import "./previewIsolation.js";
import dns from "dns";
// Force IPv4-first DNS resolution globally across database connection pools
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  // Ignore on runtimes without dns.setDefaultResultOrder
}

import { AsyncLocalStorage } from "node:async_hooks";
import pg, { Pool } from "pg";
import dotenv from "dotenv";

dotenv.config();

// PostgreSQL runs with TimeZone=UTC, so `timestamp without time zone` (OID 1114)
// stores UTC wall-clock values. node-pg's default parser interprets them in the
// Node host's local timezone (e.g. Asia/Calcutta UTC+05:30), shifting every read
// back by 5h30m and causing brand-new test attempts to expire immediately with
// HTTP 409 TEST_EXPIRED. Parse OID 1114 explicitly as UTC.
const PG_TIMESTAMP_OID = 1114;
pg.types.setTypeParser(PG_TIMESTAMP_OID, (value) => {
  if (value === null || value === undefined) return value;
  const text = String(value).trim();
  if (!text) return null;
  if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(text)) return new Date(text);
  return new Date(`${text.replace(" ", "T")}Z`);
});

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const isDev =
  process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
const isProduction = process.env.NODE_ENV === "production";

// Validate TLS certificates in production by default unless explicitly opted out
// via PG_SSL_REJECT_UNAUTHORIZED=false. In dev/test, keep false unless set to 'true'.
const rejectUnauthorized =
  process.env.PG_SSL_REJECT_UNAUTHORIZED === "false"
    ? false
    : process.env.PG_SSL_REJECT_UNAUTHORIZED === "true" || !isDev;
const sslConfig = {
  rejectUnauthorized,
  ...(process.env.PG_SSL_CA ? { ca: process.env.PG_SSL_CA } : {}),
};

function sanitizeDatabaseUrl(rawUrl) {
  if (!rawUrl) return rawUrl;
  // Supabase direct connections use db.<ref>.supabase.co (legacy) or
  // db.<ref>.supabase.com (current) — both are IPv6-only per Supabase docs.
  if (
    (rawUrl.includes(".supabase.co") || rawUrl.includes(".supabase.com")) &&
    rawUrl.includes("db.")
  ) {
    console.warn(
      "⚠️ Notice: Supabase Direct Connection (db.<ref>.supabase.co) is IPv6-only. " +
        "If you see connect ENETUNREACH, switch DATABASE_URL to Supabase Connection Pooler: " +
        "e.g. postgresql://postgres.<project-ref>:<placeholder-password>@aws-0-<region>.pooler.supabase.com:6543/postgres",
    );
  }
  return rawUrl;
}

const ownerConnectionUrl = sanitizeDatabaseUrl(process.env.DATABASE_URL);
// Staged RLS enforcement (migration 147 provisions NOLOGIN trstprep_app; ops
// activates it with LOGIN + password). When set, runtime pools connect as the
// least-privilege role so RLS policies actually restrict; otherwise they keep
// today's owner connection (policies evaluate but do not restrict).
const appConnectionUrl =
  sanitizeDatabaseUrl(process.env.DATABASE_APP_URL) || null;
// Hard-fail switch for the RLS posture checks. Default (unset/false) is
// warn-only so an existing owner-role deployment keeps booting; set
// REQUIRE_RLS_APP_ROLE=true once DATABASE_APP_URL is provisioned and verified.
const requireRlsAppRole = process.env.REQUIRE_RLS_APP_ROLE === "true";
if (isProduction && !appConnectionUrl) {
  // No credentials here: only the posture and the remediation.
  console.warn(
    "[DB][SECURITY][RLS] " +
      JSON.stringify({
        event: "rls_app_role_missing",
        message:
          "DATABASE_APP_URL is not set; runtime pools use the owner connection, so RLS policies evaluate but do not restrict.",
        remediation:
          "Activate the trstprep_app role (migration 147) and set DATABASE_APP_URL. Set REQUIRE_RLS_APP_ROLE=true to make this fatal.",
        requireRlsAppRole,
      }),
  );
  if (requireRlsAppRole) {
    throw new Error(
      "DATABASE_APP_URL is required when REQUIRE_RLS_APP_ROLE=true (owner-role fallback leaves RLS non-restrictive)",
    );
  }
}
const writeConnectionUrl = appConnectionUrl || ownerConnectionUrl;
const readConnectionUrl = sanitizeDatabaseUrl(
  (process.env.NODE_ENV === "production"
    ? process.env.DATABASE_APP_READ_URL
    : process.env.DATABASE_READ_URL) ||
    process.env.DATABASE_APP_URL ||
    process.env.DATABASE_URL,
);

const defaultQueryTimeout = isDev ? 30000 : 15000;
const defaultStatementTimeout = isDev ? 30000 : 15000;

// pgvector HNSW recall: default ef_search=40 degrades recall at higher K.
// Migration 093 tries ALTER DATABASE ... SET but that needs superuser, so the
// session default is applied here via the connection startup packet (accepted
// as a placeholder GUC even when pgvector is absent on self-hosted DBs).
const vectorSessionOptions = "-c hnsw.ef_search=100";

// Primary pool (read/write) - max 10 connections to stay within Supabase session pool limit (15)
const writePool = new Pool({
  connectionString: writeConnectionUrl,
  ssl: sslConfig,
  options: vectorSessionOptions,
  connectionTimeoutMillis: parsePositiveInt(
    process.env.PG_CONNECTION_TIMEOUT_MS,
    10000,
  ),
  idleTimeoutMillis: parsePositiveInt(process.env.PG_IDLE_TIMEOUT_MS, 60000),
  query_timeout: parsePositiveInt(
    process.env.PG_QUERY_TIMEOUT_MS,
    defaultQueryTimeout,
  ),
  max: parsePositiveInt(process.env.PG_POOL_MAX, 10),
  keepAlive: true,
  application_name: "trstprep-backend-write",
  statement_timeout: parsePositiveInt(
    process.env.PG_STATEMENT_TIMEOUT_MS,
    defaultStatementTimeout,
  ),
});

// Read replica pool - separate connection for read-heavy operations
// Falls back to primary if DATABASE_READ_URL is not configured
const readPool =
  readConnectionUrl !== writeConnectionUrl
    ? new Pool({
        connectionString: readConnectionUrl,
        ssl: sslConfig,
        options: vectorSessionOptions,
        connectionTimeoutMillis: parsePositiveInt(
          process.env.PG_CONNECTION_TIMEOUT_MS,
          10000,
        ),
        idleTimeoutMillis: parsePositiveInt(
          process.env.PG_IDLE_TIMEOUT_MS,
          60000,
        ),
        query_timeout: parsePositiveInt(
          process.env.PG_QUERY_TIMEOUT_MS,
          defaultQueryTimeout,
        ),
        max: parsePositiveInt(process.env.PG_READ_POOL_MAX, 8),
        keepAlive: true,
        application_name: "trstprep-backend-read",
        statement_timeout: parsePositiveInt(
          process.env.PG_STATEMENT_TIMEOUT_MS,
          defaultStatementTimeout,
        ),
      })
    : writePool;

// Surface background pool errors instead of unhandled promise rejections
writePool.on("error", (err) => {
  console.error("[DB writePool background error]:", err.message);
});

if (readPool !== writePool) {
  readPool.on("error", (err) => {
    console.error("[DB readPool background error]:", err.message);
  });
}

// ---- Per-request Postgres identity for RLS (app.current_user_id / app.is_admin)
// The DB's RLS policies read these GUCs (migrations 000/048/116/142 provide
// current_user_id_setting() and current_is_admin()). Auth middleware
// (protect / optionalAuth / requireImageAuth) establishes the identity per
// request via runWithRequestIdentity(); the pool wrapper below and
// withTransaction() apply it with SET LOCAL, which dies with the transaction
// — so a pooled connection can never serve a later request with a stale
// identity. No identity (boot jobs, workers, public traffic, tests) keeps
// today's direct-pool path with zero behavior change.
const requestIdentityStore = new AsyncLocalStorage();

export const runWithRequestIdentity = (rawIdentity, fn) =>
  requestIdentityStore.run(normalizeRequestIdentity(rawIdentity), fn);

export const getRequestIdentity = () => requestIdentityStore.getStore() ?? null;

export const normalizeRequestIdentity = (identity) => {
  if (!identity) return null;
  const userId = Number(identity.userId);
  // Fail-closed: only positive integer user ids become GUCs. Anything else
  // (missing, non-numeric, legacy non-integer) yields no identity — i.e. the
  // pre-existing service-role behavior, never a wrong user's identity.
  if (!Number.isInteger(userId) || userId <= 0) return null;
  return {
    userId: String(userId),
    isAdmin: identity.isAdmin === true ? "true" : "false",
  };
};

const IDENTITY_GUC_SQL =
  "SELECT set_config('app.current_user_id', $1, true), set_config('app.is_admin', $2, true), set_config('app.pgcrypto_key', $3, true)";

// Apply the current request identity on an already-open transaction client.
// SET LOCAL (third set_config arg = true) scopes the GUCs to the transaction.
export const applyIdentityGucs = async (client) => {
  const identity = getRequestIdentity();
  const pgcryptoKey = process.env.DB_ENCRYPTION_KEY || "";
  if (!identity) {
    if (pgcryptoKey) {
      await client.query("SELECT set_config('app.pgcrypto_key', $1, true)", [
        pgcryptoKey,
      ]);
    }
    return false;
  }
  await client.query(IDENTITY_GUC_SQL, [
    identity.userId,
    identity.isAdmin,
    pgcryptoKey,
  ]);
  return true;
};

const queryWithIdentity = (pool, rawQuery, args) => {
  const last = args[args.length - 1];
  if (!getRequestIdentity()) return rawQuery(...args);
  // Callback-style calls used to bypass identity entirely. Preserve the
  // driver callback contract while using the same transaction-scoped path.
  if (typeof last === "function") {
    queryWithIdentity(pool, rawQuery, args.slice(0, -1)).then(
      (result) => last(null, result),
      (error) => last(error),
    );
    return;
  }
  // Dedicated client + transaction so SET LOCAL cannot leak across requests.
  // Wire floor in pg@8.23.1 (default pipeline=false) is 4 sequential RTTs:
  // BEGIN -> parameterized IDENTITY_GUC_SQL -> query -> COMMIT.
  // - Extended protocol forbids multi-statement prepared queries (SQLSTATE 42601).
  // - Simple multi-statement cannot safely bind DB_ENCRYPTION_KEY (app.pgcrypto_key).
  // - Queuing without await still sends 1 query per ReadyForQuery (0 RTT saved).
  // - Enabling client.pipeline is unsafe on Supavisor transaction pooling and
  //   changes abort/error semantics (pipelined COMMIT silently becomes ROLLBACK).
  // - Skipping COMMIT is invalid: set_config(..., true) requires a transaction.
  return (async () => {
    const client = await pool.connect();
    let releaseErr;
    try {
      await client.query("BEGIN");
      let result;
      try {
        // Runtime pools also wrap connect(), whose BEGIN already applies the
        // transaction-local identity. A pool wrapped only by patchPoolQuery
        // still needs the explicit setup. Never skip the setup on raw clients.
        if (!identityPatchedClients.has(client)) {
          await applyIdentityGucs(client);
        }
        result = await client.query(...args);
      } catch (err) {
        try {
          await client.query("ROLLBACK");
        } catch (rollbackErr) {
          // Connection broken or left in aborted tx; evict it from the pool
          // without masking the original error.
          releaseErr = rollbackErr;
        }
        throw err;
      }
      try {
        await client.query("COMMIT");
      } catch (commitErr) {
        // The transaction result can be uncertain after a transport error.
        // Do not return that client to the pool for another identity.
        releaseErr = commitErr;
        throw commitErr;
      }
      return result;
    } finally {
      if (releaseErr) client.release(releaseErr);
      else client.release();
    }
  })();
};

export const patchPoolQuery = (pool) => {
  const rawQuery = pool.query.bind(pool);
  pool.query = (...args) => queryWithIdentity(pool, rawQuery, args);
  return pool;
};

const identityPatchedClients = new WeakSet();

const wrapClientForIdentity = (client) => {
  if (identityPatchedClients.has(client)) return client;
  identityPatchedClients.add(client);
  const rawQuery = client.query.bind(client);
  client.query = async (...qArgs) => {
    const firstArg =
      typeof qArgs[0] === "string" ? qArgs[0].trim().toUpperCase() : "";
    if (firstArg === "BEGIN" || firstArg.startsWith("BEGIN;")) {
      const res = await rawQuery(...qArgs);
      try {
        await applyIdentityGucs(client);
      } catch (err) {
        try {
          await rawQuery("ROLLBACK");
        } catch {
          // Preserve the original identity setup error if connection dropped.
        }
        throw err;
      }
      return res;
    }
    return rawQuery(...qArgs);
  };
  return client;
};

export const patchPoolConnect = (pool) => {
  const rawConnect = pool.connect.bind(pool);
  pool.connect = function (...args) {
    const maxWaiting = parsePositiveInt(process.env.PG_MAX_WAITING, 100);
    if (pool.waitingCount >= maxWaiting) {
      const error = Object.assign(
        new Error("Database busy. Please try again."),
        {
          statusCode: 503,
          code: "DATABASE_BUSY",
          isOperational: true,
        },
      );
      if (typeof args[0] === "function")
        return queueMicrotask(() => args[0](error));
      return Promise.reject(error);
    }
    if (typeof args[0] === "function") {
      const cb = args[0];
      return rawConnect((err, client, release) => {
        if (err || !client) return cb(err, client, release);
        wrapClientForIdentity(client);
        return cb(null, client, release);
      });
    }
    return rawConnect(...args).then((client) => {
      wrapClientForIdentity(client);
      return client;
    });
  };
  return pool;
};

patchPoolQuery(writePool);
patchPoolConnect(writePool);
if (readPool !== writePool) {
  patchPoolQuery(readPool);
  patchPoolConnect(readPool);
}

/**
 * Returns a pool for read operations. Uses readPool if configured,
 * otherwise transparently falls back to writePool.
 */
export const getReadPool = () => readPool;

/**
 * Returns the primary pool for write (and transaction) operations.
 */
export const getWritePool = () => writePool;

// Dedicated service/owner pool for background workers (accountPurgeWorker,
// outboxPoller) when DATABASE_APP_URL restricts runtime pools via RLS.
const servicePool =
  appConnectionUrl &&
  ownerConnectionUrl &&
  appConnectionUrl !== ownerConnectionUrl
    ? new Pool({
        connectionString: ownerConnectionUrl,
        ssl: sslConfig,
        options: vectorSessionOptions,
        connectionTimeoutMillis: parsePositiveInt(
          process.env.PG_CONNECTION_TIMEOUT_MS,
          20000,
        ),
        idleTimeoutMillis: parsePositiveInt(
          process.env.PG_IDLE_TIMEOUT_MS,
          60000,
        ),
        query_timeout: parsePositiveInt(
          process.env.PG_QUERY_TIMEOUT_MS,
          defaultQueryTimeout,
        ),
        max: parsePositiveInt(process.env.PG_SERVICE_POOL_MAX, 4),
        keepAlive: true,
        application_name: "trstprep-backend-service",
        statement_timeout: parsePositiveInt(
          process.env.PG_STATEMENT_TIMEOUT_MS,
          defaultStatementTimeout,
        ),
      })
    : writePool;

if (servicePool !== writePool) {
  servicePool.on("error", (err) => {
    console.error("[DB servicePool background error]:", err.message);
  });
}

/**
 * Returns the owner/service-role pool for trusted background workers.
 */
export const getServicePool = () => servicePool;

/**
 * Short-lived owner pool for schema releases. Keep web/worker query timeouts
 * unchanged: production backfills can legitimately take longer than a request.
 * The runner needs two sessions (advisory lock holder and migration client).
 */
export function createMigrationPool() {
  const connectionString =
    sanitizeDatabaseUrl(process.env.PG_MIGRATION_DATABASE_URL) ||
    ownerConnectionUrl;
  if (!connectionString) {
    throw new Error("A database owner URL is required for migrations");
  }
  const statementTimeout = Math.min(
    parsePositiveInt(process.env.PG_MIGRATION_STATEMENT_TIMEOUT_MS, 180000),
    600000,
  );
  const migrationPool = new Pool({
    connectionString,
    ssl: sslConfig,
    max: 2,
    connectionTimeoutMillis: parsePositiveInt(
      process.env.PG_CONNECTION_TIMEOUT_MS,
      20000,
    ),
    keepAlive: true,
    application_name: "trstprep-backend-migration",
    statement_timeout: statementTimeout,
    // Give PostgreSQL time to return its error before node-postgres stops
    // waiting. This also leaves room to receive successful query results.
    query_timeout: statementTimeout + 30000,
  });
  migrationPool.on("error", (err) => {
    console.error("[DB migration pool background error]:", err.message);
  });
  return migrationPool;
}

/**
 * Sets transaction-local service-role GUCs on a worker transaction client so
 * RLS policies checking is_service_role() or current_is_admin() allow worker
 * operations even under FORCE ROW LEVEL SECURITY.
 */
export const applyServiceGucs = async (client) => {
  const pgcryptoKey = process.env.DB_ENCRYPTION_KEY || "";
  await client.query(
    "SELECT set_config('app.is_admin', 'true', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('app.pgcrypto_key', $1, true)",
    [pgcryptoKey],
  );
};

/**
 * Helper to execute read queries using the replica pool when available
 */
export const readQuery = async (text, params) => {
  return readPool.query(text, params);
};

/**
 * Helper to execute write queries using the primary pool
 */
export const writeQuery = async (text, params) => {
  return writePool.query(text, params);
};

/**
 * Health check for both pools
 */
export const checkPoolsHealth = async () => {
  const result = {
    writePool: { healthy: false, latencyMs: 0 },
    readPool: {
      healthy: false,
      latencyMs: 0,
      isReplica: readPool !== writePool,
    },
  };

  const startWrite = Date.now();
  try {
    await writePool.query("SELECT 1");
    result.writePool.healthy = true;
    result.writePool.latencyMs = Date.now() - startWrite;
  } catch (err) {
    result.writePool.error = err.message;
  }

  if (readPool !== writePool) {
    const startRead = Date.now();
    try {
      await readPool.query("SELECT 1");
      result.readPool.healthy = true;
      result.readPool.latencyMs = Date.now() - startRead;
    } catch (err) {
      result.readPool.error = err.message;
    }
  } else {
    result.readPool = { ...result.writePool, isReplica: false };
  }

  return result;
};

// Lightweight runtime RLS posture check (production only). Reports which role
// the pools actually connected as and whether that role can bypass RLS; it
// never logs connection strings or credentials. The first two columns are the
// canonical role check; `restricted` additionally catches a role that owns
// public tables (RLS is bypassed for owners unless the table has FORCE RLS).
// With REQUIRE_RLS_APP_ROLE=true a non-restrictive posture is fatal; otherwise
// it is a loud warning so an existing deployment keeps running.
async function verifyRuntimeRole(pool) {
  if (!isProduction) return null;
  const { rows } =
    await pool.query(`SELECT current_user, COALESCE(rolbypassrls, false) AS bypassrls,
    (current_user = 'trstprep_app' AND NOT rolsuper AND NOT rolbypassrls
      AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace
        AND relkind IN ('r','p') AND pg_has_role(relowner, 'USAGE'))) AS restricted
    FROM pg_roles WHERE rolname = current_user`);
  const {
    current_user: currentUser = "unknown",
    bypassrls = false,
    restricted = false,
  } = rows[0] ?? {};
  const appRoleConfigured = Boolean(appConnectionUrl);
  const rlsRestricts = appRoleConfigured && restricted === true;
  const report = {
    event: "rls_runtime_role_check",
    currentUser,
    bypassrls,
    appRoleConfigured,
    rlsRestricts,
  };
  const line = "[DB][SECURITY][RLS] " + JSON.stringify(report);
  if (rlsRestricts) console.log(line);
  else console.warn(line);
  if (!rlsRestricts && requireRlsAppRole) {
    throw Object.assign(
      new Error(
        `RLS is not enforced at runtime (current_user=${currentUser}, bypassrls=${bypassrls}, DATABASE_APP_URL ${appRoleConfigured ? "is set" : "is missing"}). Set DATABASE_APP_URL to the restricted trstprep_app role or unset REQUIRE_RLS_APP_ROLE.`,
      ),
      { code: "RLS_NOT_ENFORCED" },
    );
  }
  return report;
}

export async function verifyRuntimeDatabaseRoles() {
  const reports = [];
  for (const pool of [...new Set([writePool, readPool])]) {
    try {
      reports.push(await verifyRuntimeRole(pool));
    } catch (err) {
      if (err.code === "RLS_NOT_ENFORCED") throw err;
      // A role-check failure is not evidence that the runtime is restricted.
      // With strict enforcement enabled, do not start the listener or worker
      // unless every runtime pool has positively passed the check.
      if (requireRlsAppRole) {
        throw Object.assign(
          new Error("Could not verify restricted runtime database role"),
          { code: "RLS_NOT_ENFORCED" },
        );
      }
      // A pool/query failure must not take startup down in warn-only mode.
      console.warn(
        "[DB][SECURITY][RLS] runtime role check could not complete:",
        err.message,
      );
      reports.push({
        event: "rls_runtime_role_check_failed",
        error: err.message,
      });
    }
  }
  return reports;
}

/**
 * Pre-warms pool connections so the first user request doesn't pay
 * the cold-connection establishment latency.
 */
export const warmPools = async () => {
  let writeWarmed = false;
  let readWarmed = false;
  console.log(
    `[DB] runtime pools use ${
      appConnectionUrl
        ? "restricted role (DATABASE_APP_URL) — RLS enforced"
        : "owner role (DATABASE_URL) — RLS evaluates but does not restrict"
    }.`,
  );
  try {
    const promises = [
      writePool.query("SELECT 1").then(() => {
        writeWarmed = true;
      }),
    ];
    if (readPool !== writePool) {
      promises.push(
        readPool.query("SELECT 1").then(() => {
          readWarmed = true;
        }),
      );
    } else {
      readWarmed = true;
    }
    await Promise.all(promises);
    console.log("[DB] Connection pools warmed successfully.");
  } catch (err) {
    console.warn(
      "[DB] Pool pre-warming encountered an issue (non-fatal):",
      err.message,
    );
  }
  // Verify the RLS posture once the pools exist. Warn-only by default; with
  // REQUIRE_RLS_APP_ROLE=true a non-restrictive role throws here.
  await verifyRuntimeDatabaseRoles();
  return { writeWarmed, readWarmed };
};
