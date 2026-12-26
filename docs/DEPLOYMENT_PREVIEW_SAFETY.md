# Preview isolation and application-role release verification

Render service previews copy the base service's environment, including
database/cache credentials. A pull request using copied secrets is **not** an
isolated preview. See [Render service previews](https://render.com/docs/service-previews).

## Default operational policy

Use disposable CI for PRs without a separately provisioned, synthetic staging
database. Choose a PR title containing [skip preview] when preview isolation is
not available (do not use [skip render], which can suppress the merge deploy).
This repository does not change Render account settings or create resources.

Backend web, worker and migration entrypoints now enforce the same early
environment guard only when Render's documented IS_PULL_REQUEST is exactly
true. Ordinary production, local development and GitHub CI are unchanged.
Invalid or missing staging configuration stops before application DB/cache
initialization. There is no production-data fallback.

For an intentionally isolated preview, supply these values **on that preview
only**, never on the base production service:

- TRSTPREP_PREVIEW_DATABASE_URL: dedicated staging owner/migration connection
  for a database containing synthetic data only.
- TRSTPREP_PREVIEW_DATABASE_IDENTITY: expected target, e.g.
  supabase:stageprojectref or host:stage-db.example.invalid.
- TRSTPREP_PREVIEW_DATABASE_APP_URL: optional staging restricted role URL;
  mandatory if REQUIRE_RLS_APP_ROLE is true. It must use the same staging
  identity as the owner connection.
- TRSTPREP_PREVIEW_REDIS_URL and TRSTPREP_PREVIEW_REDIS_HOST: optional isolated
  Redis endpoint and expected hostname. Omit both to disable Redis.
- TRSTPREP_PREVIEW_JWT_SECRET, TRSTPREP_PREVIEW_JWT_REFRESH_SECRET,
  TRSTPREP_PREVIEW_DB_ENCRYPTION_KEY: dedicated preview secrets, distinct
  from inherited credentials. Use the same independently generated keys for
  components of one preview; follow the ordinary environment validation.

The guard compares inherited DB targets with the staging target, including
Supabase direct/pooler project references regardless of role/port, and rejects
same-host Redis even with a different database index/credentials/port.
Ambiguous Supabase pooler URLs and unsupported query overrides are rejected.
Inherited DB app/read/migration overrides and all Redis connection settings
are cleared before applying explicit staging values. Known outbound email/SMS,
AI, payment and object storage credentials are removed; storage is local
and email/SMS providers disabled. This is a defensive startup configuration,
not network isolation. It cannot prove that arbitrary custom host aliases or
DNS endpoints refer to different services. Operators must verify staging
resource identity and access rules separately, use synthetic data, and ensure
other external integrations or custom startup/import scripts cannot reach
production. Repository code is not a security boundary against malicious PR
code with copied secrets: do not provision inherited production credentials on
untrusted previews. A preview can use only the supported local/disabled
transport modes until a dedicated integration design is approved.

## Restricted database role verification (read-only)

The historical script name scripts/activate-app-role.js now performs only
read-only verification. It intentionally does not authenticate with an owner
URL, provision/rotate a password, write an environment file, print a URL, or
change a deployment. Supply an existing DATABASE_APP_URL explicitly via a
secure environment, with separate DATABASE_APP_READ_URL if applicable:

    node scripts/activate-app-role.js

The script validates actual session/current role, LOGIN, non-super/non-BYPASSRLS
posture, absence of inherited public table ownership, and core table/function
grants (including migration 208). Remote TLS certificate validation is
required; local disposable tests may explicitly use sslmode=disable. The
script does not infer provider/pooler usernames from an owner URL. Use --help
for usage; legacy --password and --write-env options are intentionally rejected.

A successful catalog check is not deployment activation, HTTP correctness,
credential-provisioning approval, or authorization for remote changes.
Before release, rehearse scoped owner/nonowner operations, migration/backup,
and service/worker paths using synthetic data. Deploy compatible code before
activating the restricted app connection. Set the strict role flag only with
a verified application URL and require positive startup role/health checks.
Coordinate rollback: clear restricted read/write URL and strict flag together
before reverting to incompatible older code, confirm fallback health; do not
roll back already-applied forward migrations just to revert application code.
