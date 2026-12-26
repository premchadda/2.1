/**
 * Shared PostgreSQL TLS configuration helper for CLI & maintenance scripts.
 *
 * Why this exists:
 * Supabase's pooler/direct endpoints terminate TLS using Supabase's own Root CA
 * (`prod-ca-2021.crt`), which is absent from Node's bundled CA store. Passing
 * `{ rejectUnauthorized: true }` without `ca` causes
 * `self-signed certificate in certificate chain` — and hardcoding
 * `rejectUnauthorized: false` disables TLS verification entirely.
 *
 * Proper configuration:
 * - Supply the provider CA bundle via `NODE_EXTRA_CA_CERTS=/path/to/ca.crt`
 *   OR `PG_SSL_CA` (PEM content, literal `\n` escapes supported).
 * - Local/loopback hosts disable TLS (`false`).
 * - Remote hosts ALWAYS verify certificates by default (`rejectUnauthorized: true`).
 * - Only an explicit `PG_SSL_REJECT_UNAUTHORIZED=false` opt-out relaxes
 *   verification (rejected when `NODE_ENV === "production"`).
 */
const LOCAL_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "host.docker.internal",
]);

function extractHostname(connectionString) {
  if (!connectionString || typeof connectionString !== "string") return "";
  try {
    return new URL(connectionString).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function isLocalPostgresUrl(connectionString) {
  const host = extractHostname(connectionString);
  return LOCAL_HOSTS.has(host);
}

/**
 * Strip `sslmode`/`sslrootcert` query parameters so node-pg never replaces the
 * explicit `ssl` object constructed below.
 */
export function stripSslQueryParams(connectionString) {
  if (!connectionString || typeof connectionString !== "string") {
    return connectionString;
  }
  try {
    const parsed = new URL(connectionString);
    if (
      parsed.searchParams.has("sslmode") ||
      parsed.searchParams.has("sslrootcert")
    ) {
      parsed.searchParams.delete("sslmode");
      parsed.searchParams.delete("sslrootcert");
      return parsed.toString();
    }
    return connectionString;
  } catch {
    return connectionString;
  }
}

/**
 * Build a safe `pg` `ssl` option for a connection string.
 * @param {string} [connectionString]
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {false | { rejectUnauthorized: boolean, ca?: string }}
 */
export function buildPgSslConfig(
  connectionString = process.env.DATABASE_URL,
  env = process.env,
) {
  if (isLocalPostgresUrl(connectionString)) return false;

  const optOut = env.PG_SSL_REJECT_UNAUTHORIZED === "false";
  if (optOut && env.NODE_ENV === "production") {
    throw new Error(
      "Refusing PG_SSL_REJECT_UNAUTHORIZED=false in production. Configure NODE_EXTRA_CA_CERTS or PG_SSL_CA instead.",
    );
  }

  const rawCa = env.PG_SSL_CA;
  const ca = rawCa ? rawCa.replace(/\\n/g, "\n") : undefined;

  return {
    rejectUnauthorized: !optOut,
    ...(ca ? { ca } : {}),
  };
}
