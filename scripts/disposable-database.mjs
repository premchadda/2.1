// Shared guard for the local/CI schema-only checkpoint path. Loopback is a
// necessary but not sufficient ownership proof; local-db-parity.mjs additionally
// creates a uniquely labelled container and generates its own credentials.
export function requireDisposableDatabaseUrl(env = process.env) {
  if (env.TRSTPREP_DISPOSABLE_BOOTSTRAP !== "1") {
    throw new Error(
      "Set TRSTPREP_DISPOSABLE_BOOTSTRAP=1 only for a disposable local database.",
    );
  }
  let url;
  try {
    url = new URL(env.DATABASE_URL);
  } catch {
    throw new Error("Disposable bootstrap requires a valid DATABASE_URL.");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Disposable bootstrap only accepts a loopback PostgreSQL URL without query options or fragments.",
    );
  }
  if (env.DATABASE_READ_URL && env.DATABASE_READ_URL !== env.DATABASE_URL) {
    throw new Error(
      "Disposable bootstrap cannot connect to a different read database.",
    );
  }
  return url;
}
