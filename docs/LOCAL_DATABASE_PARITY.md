# Local database parity and disposable migration rehearsal

## Which PostgreSQL environment is supported?

The existing `docker-compose.yml` service `backend-db` uses
`pgvector/pgvector:pg16` and a persistent `pgdata` volume. It is useful for
an existing PG16-compatible development database, but is **not** a full
Supabase migration test environment. That image supplies vector support; the
historical migration chain also expects pgcrypto, uuid-ossp,
pg_stat_statements, pg_cron, and Supabase-compatible authorization roles.
A plain PG or vector-only image is not evidence that the complete deployment
schema works.

Do not change that existing service to PostgreSQL 17 in place, mount its
PG16 data into a PG17 container, delete its volume, or use
`docker compose down -v` to perform this verification. A durable PG16-to-PG17
upgrade needs a separately approved migration/backup/restore procedure.

The release migration job uses the immutable Supabase PostgreSQL 17 image:

```text
supabase/postgres:17.6.1.063@sha256:178f0976b54a39237096bfa310c1a352dbc82fb1b08dda45cdb8acb5d40c1426
```

The disposable local rehearsal uses **that same digest**. On unsupported
architectures the Docker pull/run must fail; do not substitute an unpinned
or incompatible image. The checkpoint explicitly adds pgcrypto, uuid-ossp
and vector in the `extensions` schema and requires the existing Supabase
`anon`, `authenticated`, `service_role` roles; it provides the restricted
`trstprep_app` role and a guarded local auth.uid() compatibility helper when
needed. pg_cron and pg_stat_statements must be available in the image even
though they do not need to be installed by the schema-only checkpoint.

## Run the isolated verification

Prerequisites: Node.js 22.13+, installed frozen workspace dependencies
(`pnpm install --frozen-lockfile`), and a working local Docker daemon with
a local Unix socket or local Windows named pipe. The image may require a
substantial first download. Inspect the plan without contacting Docker:

```bash
node scripts/local-db-parity.mjs --plan
node --test scripts/tests/local-db-parity.test.mjs
```

To actually run, clear any explicitly exported database URL/remote Docker
override first (ordinary project's .env files do not need to be changed):

```bash
unset DATABASE_URL DATABASE_READ_URL DATABASE_APP_URL DATABASE_APP_READ_URL PG_MIGRATION_DATABASE_URL DOCKER_HOST DOCKER_CONTEXT
node scripts/local-db-parity.mjs --run
```

The runner:

1. Refuses ambient database URLs and remote Docker contexts.
2. Creates a uniquely named, randomly labelled, disposable DB container and
   binds only a Docker-assigned loopback port. It does not use Compose or named
   data volumes, mount a checkout, or reuse PG16's persistent volume.
3. Checks actual PostgreSQL major version, extension availability and provider
   roles. It uses generated disposable credentials and only forwards the
   environment variables needed by the local child process.
4. Restores the pinned schema checkpoint through migration 182, verifying the
   original historical and bootstrap checksums before connecting.
5. Applies pending **non-staging** migrations with the ordinary migration
   runner. The artifact stage-only migration 195 is not opted in.
6. Checks the exact migration ledger, actual migration 202 table ownership
   grants, RLS policy, primary key and user foreign-key cascade, then runs the
   existing database audit. Reruns the migration runner and compares the
   ledger so a second invocation cannot silently repeat history.
7. Stops/removes only the container whose generated name and ownership label
   both match. No other containers or volumes are pruned.

The bootstrap/migration/audit scripts in disposable mode refuse remote URLs,
separate read-replica URLs, and connection URI options; they do not load
repository .env files. The ordinary scripts used with a separately
configured deployment retain their original mode, and this rehearsal does
not authorize running them against production.

If Docker is unavailable or the image cannot start, report the actual
failure. A mock test or PGlite/other embedded PostgreSQL smoke can validate
specific logic but cannot replace this multi-connection Supabase schema
rehearsal. An optional development database can be set up separately with the
same pinned image and its own **new** volume and chosen port; never reuse
the old PG16 storage.

The release gate remains the disposable Supabase PostgreSQL CI job. Do not
mark migrations fully verified until either that job or this exact-container
rehearsal has passed with the integrated candidate commit.

## Backup and restore release gate

The migration CI job verifies the default migration ledger before and after
an idempotent rerun. It then uses the PostgreSQL clients **inside the pinned
CI service** to run `node scripts/rehearse-db-backup.mjs --run`. This creates
two unpredictable, empty databases on the explicitly opted-in disposable
loopback cluster, writes synthetic parent/child rows, calls the real encrypted
exporter, verifies GCM authentication (including tampered archive and wrong
key rejection), and only then restores to the fresh target with
`pg_restore --single-transaction --exit-on-error`. It verifies restored Unicode,
bytea, data, sequence, foreign-key/check constraints, and RLS policy metadata.
Nothing is read from the maintenance database except normal database creation
control; the input and restore target are never existing application databases.
It deletes only the two databases it successfully created, and removes its
private temporary archive. The synthetic restoration is not a production restore.

```bash
node scripts/rehearse-db-backup.mjs --plan
node --test scripts/tests/backup-rehearsal.test.mjs
# On an independently created throwaway PG17 instance with matching client tools:
# set DATABASE_URL to its explicit 127.0.0.1 postgres maintenance connection,
# set TRSTPREP_DISPOSABLE_BOOTSTRAP=1 and TRSTPREP_BACKUP_REHEARSAL=1,
# then run:
node scripts/rehearse-db-backup.mjs --run
```

The opt-in is an assertion of caller ownership, not proof from a network URL.
Never point it at a port-forward/tunnel or an existing service. The normal
exporter now decodes the connection into explicit libpq fields instead of
passing a URI in PGDATABASE (which real pg_dump rejected); malformed URLs fail
closed, credentials stay out of argv, and unsupported query options are not
silently ignored.

### Independent local PostgreSQL verification (2026-12-25)

A fresh unprivileged Debian PostgreSQL 17.12 cluster, official package SHA256
verified, with real pgvector 0.8.0, pg_cron 1.6, pgcrypto, uuid-ossp and
pg_stat_statements, synthetic provider roles, no application data and a random
loopback-only credential was used as a **bounded substitute**, not the pinned
Supabase container. Schema checkpoint 182 verified 171 historical files; the
normal runner applied all 21 forward non-staging migrations through 204, and
the exact 192-entry ledger, 202 RLS/grant invariants, migration rerun and DB
audit passed. The encrypted synthetic backup/restore round trip passed; no
rehearsal databases remained. The operator backup script produced a valid
mode-0600 dump. Independently, a real custom pg_dump archive of the entire
migrated schema and migration-provided reference rows restored transactionally
to a second fresh PG17.12 cluster; the ledger, invariants and audit passed there.
The Docker/Supabase image itself and any production data, roles, managed
provider settings, or backup retention service were not tested here.


Migration 205 is forward-only: the 204 replay demonstrated anon and
authenticated retained TRUNCATE and TRIGGER on attempts, attempt_answers
and question_search_index despite RLS. Migration 205 revokes those six
role/table combinations for both privileges, preserves the backend and
service role grants, and adds restrictive direct adaptive read protection.
The answer policies require a visible nonadaptive parent, so a hidden adaptive
parent fails closed. On PG17.12, actual authenticated and anon read/write
denials, backend owner success/cross-owner denial, and an artificial
transaction-local positive control for standard owned attempts all passed.
The exact non-staging migration ledger then contained 193 entries, and the
synthetic encrypted backup/restore gate passed again. A full custom archive
of the 205 schema and reference rows also restored to another fresh PG17.12
cluster, then exact ledger, policy fixture, zero-warning database audit and
idempotent migration rerun all passed. The CI policy rehearsal
uses real privileges and rollback-only synthetic data.

The Hindi FTS fixture verified correct matching under the restricted backend
role with Pro content hidden, and the GIN index installed concurrently by 204
is valid/ready and usable in an owner plan. The restricted role still plans a
sequential scan (including when sequential scans are discouraged) because
row-security filtering must not be reordered around a non-leakproof FTS
operator. Do not claim measured restricted-role speedup from owner index
availability, or mark operators leakproof to bypass that barrier. An indexed
entitlement-safe search design and representative workload benchmark remain
separate optimization work.


A rollback-only independent PG17.12 benchmark used 5,000 synthetic indexed
questions and 50 Hindi matches, with ANALYZE: the owner used the bitmap GIN
index (1.028 ms), while trstprep_app performed a sequential scan filtering
4,950 rows (910.423 ms). Disabling sequential scans still resulted in the
security-barrier sequential scan with prohibitive planner cost. These are
single local fixture measurements, not production latency or a load-test SLA.
