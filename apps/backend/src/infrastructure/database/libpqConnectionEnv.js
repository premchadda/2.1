// pg_dump does not reliably expand a URI supplied as PGDATABASE; pg_restore
// needs an explicit database name. Decode into libpq environment variables
// instead of putting a credential-bearing URI in process arguments.
const ENV_KEYS = [
  "PATH",
  "Path",
  "HOME",
  "USERPROFILE",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "TZ",
  "LD_LIBRARY_PATH",
  "TRSTPREP_CI_DB_CONTAINER",
  // TLS/auth and timeout configuration may already be supplied by the operator.
  "PGSSLMODE",
  "PGSSLROOTCERT",
  "PGSSLCERT",
  "PGSSLKEY",
  "PGSSLCRL",
  "PGSSLCRLDIR",
  "PGCONNECT_TIMEOUT",
  "PGOPTIONS",
  "PGAPPNAME",
  "PGPASSFILE",
  "PGCHANNELBINDING",
];
const URL_OPTIONS = Object.freeze({
  sslmode: "PGSSLMODE",
  sslrootcert: "PGSSLROOTCERT",
  sslcert: "PGSSLCERT",
  sslkey: "PGSSLKEY",
  sslcrl: "PGSSLCRL",
  sslcrldir: "PGSSLCRLDIR",
  connect_timeout: "PGCONNECT_TIMEOUT",
  application_name: "PGAPPNAME",
  options: "PGOPTIONS",
  channel_binding: "PGCHANNELBINDING",
  target_session_attrs: "PGTARGETSESSIONATTRS",
  gssencmode: "PGGSSENCMODE",
  sslnegotiation: "PGSSLNEGOTIATION",
  ssl_min_protocol_version: "PGSSLMINPROTOCOLVERSION",
  ssl_max_protocol_version: "PGSSLMAXPROTOCOLVERSION",
});

export function buildLibpqConnectionEnv(raw, env = process.env) {
  let url, user, password, database;
  try {
    url = new URL(raw);
    user = decodeURIComponent(url.username);
    password = decodeURIComponent(url.password);
    database = decodeURIComponent(url.pathname.slice(1));
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !url.hostname ||
      url.hostname.includes(",") ||
      url.hash ||
      !user ||
      !database ||
      [user, password, database].some((part) => part.includes("\0"))
    )
      throw new Error();
  } catch {
    // Never fall back to a possibly unrelated local cluster, and don't echo DSN.
    throw new Error(
      "A valid explicit PostgreSQL DATABASE_URL is required for database tools.",
    );
  }
  const pgEnv = Object.fromEntries(
    ENV_KEYS.filter((name) => env[name] !== undefined).map((name) => [
      name,
      env[name],
    ]),
  );
  Object.assign(pgEnv, {
    PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: user,
    PGPASSWORD: password,
    PGDATABASE: database,
  });
  const seen = new Set();
  for (const [name, value] of url.searchParams) {
    if (
      !Object.hasOwn(URL_OPTIONS, name) ||
      seen.has(name) ||
      value.includes("\0")
    )
      throw new Error(
        "Unsupported or duplicate PostgreSQL URL option for database tools.",
      );
    seen.add(name);
    pgEnv[URL_OPTIONS[name]] = value;
  }
  return pgEnv;
}
