// Historical CLI name retained; deliberately read-only. Never rotate roles,
// infer a pooler username from an owner URL, print secrets, or edit env files.

function safeConnection(raw, label) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${label} must be supplied explicitly as a PostgreSQL URL`);
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    url.hash
  ) {
    throw new Error(`${label} is not a valid PostgreSQL URL`);
  }
  if (
    [...url.searchParams.keys()].some(
      (key) => !["sslmode", "application_name"].includes(key),
    )
  ) {
    throw new Error(`${label} contains unsupported connection options`);
  }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  const mode = url.searchParams.get("sslmode");
  if (!local && mode && !["require", "verify-ca", "verify-full"].includes(mode))
    throw new Error(`${label} requests unsafe TLS`);
  // pg connection URI sslmode can replace the SSL object; remove it and
  // enforce TLS certificate validation for every non-loopback connection.
  url.searchParams.delete("sslmode");
  return {
    connectionString: url.toString(),
    ssl:
      local && mode === "disable"
        ? false
        : {
            rejectUnauthorized: true,
            ...(process.env.PG_SSL_CA ? { ca: process.env.PG_SSL_CA } : {}),
          },
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
  };
}

async function verifyRole(raw, label) {
  const connection = safeConnection(raw, label);
  const { default: pg } = await import("pg");
  const client = new pg.Client(connection);
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const { rows } = await client.query(`
      SELECT current_user = 'trstprep_app' AND session_user = 'trstprep_app'
        AND NOT rolbypassrls AND NOT rolsuper AND rolcanlogin
        AND NOT EXISTS (
          SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace
            AND relkind IN ('r','p') AND pg_has_role(relowner, 'USAGE')
        ) AND NOT EXISTS (
          SELECT 1 FROM pg_roles privileged WHERE privileged.rolname <> current_user
            AND (privileged.rolsuper OR privileged.rolbypassrls)
            AND pg_has_role(privileged.oid, 'MEMBER')
        ) AS restricted,
        has_table_privilege(current_user,'public.attempts','SELECT')
          AND has_column_privilege(current_user,'public.attempts','time_spent','UPDATE')
          AND has_function_privilege(current_user,'public.current_user_id_setting()','EXECUTE')
          AND has_function_privilege(current_user,'public.doubt_accept_reply(integer,integer)','EXECUTE')
          AND NOT has_any_column_privilege(current_user,'public.doubt_replies','UPDATE') AS expected_acl
      FROM pg_roles WHERE rolname=current_user`);
    if (rows.length !== 1 || !rows[0].restricted || !rows[0].expected_acl) {
      throw new Error(
        `${label} failed restricted-role or required grant checks`,
      );
    }
    await client.query("ROLLBACK");
    console.log(
      `${label}: restricted login and core ACL verified (read-only).`,
    );
  } catch (error) {
    // PostgreSQL error messages may contain host/user/connection details; do
    // not echo them or connection strings to operational logs.
    if (error.code)
      throw new Error(
        `${label} verification failed (database error ${/^[A-Z0-9]{5}$/.test(error.code) ? error.code : "connection"})`,
      );
    throw new Error(`${label} verification failed`);
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    console.log(
      "Read-only role verification. Supply DATABASE_APP_URL and optional DATABASE_APP_READ_URL explicitly via secure environment; no role/secret/config changes.",
    );
    return;
  }
  if (args.length)
    throw new Error("No mutation or password arguments accepted; use --help.");
  if (!process.env.DATABASE_APP_URL)
    throw new Error(
      "DATABASE_APP_URL must be explicitly supplied; owner URL is not accepted.",
    );
  await verifyRole(process.env.DATABASE_APP_URL, "DATABASE_APP_URL");
  if (
    process.env.DATABASE_APP_READ_URL &&
    process.env.DATABASE_APP_READ_URL !== process.env.DATABASE_APP_URL
  ) {
    await verifyRole(
      process.env.DATABASE_APP_READ_URL,
      "DATABASE_APP_READ_URL",
    );
  }
  console.log(
    "Catalog checks passed. This does not activate a deployment or prove owner/nonowner HTTP workflow isolation.",
  );
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
