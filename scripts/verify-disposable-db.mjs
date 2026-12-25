#!/usr/bin/env node
// Verify the exact default ledger and invariants on a caller-owned disposable
// DB (CI's pinned service or an explicitly local substitute). Read-only.
import pg from "pg";
import { requireDisposableDatabaseUrl } from "./disposable-database.mjs";
import {
  expectedMigrationNames,
  preflightSql,
  bootstrapSql,
  ledgerSql,
  quotaSql,
  verifyPreflight,
  verifyBootstrap,
  verifyLedger,
  verifyQuota,
} from "./local-db-parity.mjs";

const url = requireDisposableDatabaseUrl();
const client = new pg.Client({
  connectionString: url.toString(),
  ssl: false,
  connectionTimeoutMillis: 5000,
});
try {
  await client.connect();
  const read = async (sql) =>
    Object.values((await client.query(sql)).rows[0])[0];
  verifyPreflight(await read(preflightSql));
  verifyBootstrap(await read(bootstrapSql));
  const expected = await expectedMigrationNames();
  verifyLedger(await read(ledgerSql), expected);
  verifyQuota(await read(quotaSql));
  console.log(
    `Verified default migration ledger: ${expected.length} entries, PG17 extensions/roles, bootstrap and 202 RLS/grants.`,
  );
} finally {
  await client.end().catch(() => {});
}
