# Render database migrations

The backend applies pending migrations automatically before listening when
`RUN_MIGRATIONS_AT_BOOT` is unset in production or explicitly true.
A migration error prevents the new instance from serving traffic.

Boot migrations use a dedicated owner pool. It uses `DATABASE_URL` by
default or the optional `PG_MIGRATION_DATABASE_URL` when configured.
Use a direct or session-pooled PostgreSQL URL for migrations; a transaction
pooler cannot preserve the session-level advisory lock. Keep the runtime app
URL and its normal query timeouts unchanged.

The boot migration pool defaults to a 180-second PostgreSQL statement deadline
and a 210-second client deadline. If a verified migration needs more time,
set `PG_MIGRATION_STATEMENT_TIMEOUT_MS` for the deployment (maximum 600000;
the client deadline is always 30 seconds longer). This does not change a
migration's explicit lock timeout. The pool closes before API startup.

Before a migration that locks or rewrites production data, verify a fresh
backup and rehearse on a representative copy. For unusually long migrations,
use the supported `node scripts/run-migrations.mjs` command from the repo
root with the database owner URL and existing database encryption key.
It can run before the deploy in a maintenance window. Confirm the migration
ledger before deploying. Do not bypass pending schema changes by disabling boot
migrations on a new release unless they have already been applied separately.
