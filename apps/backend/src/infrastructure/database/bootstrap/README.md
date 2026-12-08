# PostgreSQL schema checkpoint: through migration 182

This checkpoint recreates the application schema on a blank disposable
Supabase PostgreSQL service. It reconstructs reviewed SQL objects from the
application catalog at the verified 182 checkpoint: types and sequences,
table definitions, functions, constraints, indexes, views, trigger definitions,
row-level security and app role grants. Provider schemas, global database
settings, cron state, extension-owned objects (except required extension
declarations), table contents, sequence runtime values and credentials are
not part of it.

The manifest binds the checked-in SQL and 171 original migration files to
their hashes. Historical files remain in place for existing deployments and
audits. Do not edit the checkpoint simply to silence a new migration failure:
write a new migration. Do not use this CI fixture as a restore of production
data or add seeds, secrets, or hosted connection details here.

Local verification uses an empty PostgreSQL 17 database with the Supabase
provider roles/auth helpers already provisioned. Set
`TRSTPREP_DISPOSABLE_BOOTSTRAP=1` and use a loopback database URL, then run
`node scripts/install-bootstrap-baseline.mjs`,
`node scripts/run-migrations.mjs`, and `node scripts/run-database-audit.js`.
