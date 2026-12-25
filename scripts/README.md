# Trstprep Maintenance Scripts

> As of 2026-09-06. `scripts/` holds 108 files. All invocations below run
> from the **repo root**. There is no `seed-admin.js` in this directory, no
> `src/scripts/` indirection, and no `npm --prefix apps/backend run seed`
> wiring — ignore any doc that claims otherwise.

## Reviewed question taxonomy

Use `apply-reviewed-taxonomy.mjs` with a reviewed copy of the local taxonomy
review CSV. Keep the queue and reviewer notes under `Dev Files/`.

- Set `review_decision` to `approved`, `rejected`, or `deferred`. Blank decisions stay pending.
- Keep the captured `old_*` IDs. A blank `proposed_*` ID retains its current value.
  Enter `NULL` only when the reviewer explicitly approves clearing an optional level.
  The final subject is required, and the final path must have valid ancestry.
- Default mode validates and counts the CSV offline. `--check` validates the
  approved edits against the configured read database in a read-only transaction.
  Run the repository database audit before applying a reviewed batch.
- `--sample-size` writes an offline review sample of pending rows under
  `Dev Files/taxonomy-review/`. It rotates through strata defined by rule,
  confidence, review status, and subject transition. An existing sample is
  preserved so rerunning the command cannot overwrite reviews.
- `review-taxonomy-batch.mjs` lists pending batches grouped by the same strata,
  and `--batch` exports a single numbered batch. The exported batch ID binds the
  rows to the queue checksum, size, and number. Keep the export and give a copy
  to the reviewer. Validate the returned copy against the original queue before
  passing it to the apply command. Each explicit decision requires notes. A
  reviewer can correct proposed IDs on approved rows.
- Apply uses the primary database and an active admin reviewer ID. If any
  approved change is stale, inactive, or invalid, the whole batch stays pending.
  Applied taxonomy IDs and their old/new audit entries commit together. The audit
  records the CSV checksum and the review notes and batch ID when supplied.

```bash
node scripts/apply-reviewed-taxonomy.mjs "Dev Files/reviewed-batch.csv"
node scripts/apply-reviewed-taxonomy.mjs "Dev Files/classification-recheck/taxonomy-review-queue.csv" --sample-size 300
node scripts/apply-reviewed-taxonomy.mjs "Dev Files/reviewed-batch.csv" --check
node scripts/apply-reviewed-taxonomy.mjs "Dev Files/reviewed-batch.csv" --apply --reviewer <admin-id>
```

```bash
node scripts/review-taxonomy-batch.mjs "Dev Files/classification-recheck/taxonomy-review-queue.csv" --batch-size 100
node scripts/review-taxonomy-batch.mjs "Dev Files/classification-recheck/taxonomy-review-queue.csv" --batch-size 100 --batch 1
node scripts/review-taxonomy-batch.mjs "Dev Files/classification-recheck/taxonomy-review-queue.csv" --batch-size 100 --batch 1 --reviewed "Dev Files/reviewed-batch.csv" --reviewer <admin-id>
```

The offline validation report ties the reviewer ID and reviewer decisions to the
reviewed CSV checksum. Its approval rate uses approvals and rejections as the
denominator. Its correction rate uses approvals. To include stale rows, save the
`apply-reviewed-taxonomy.mjs --check` JSON for that same reviewed CSV and pass it
as `--database-check`. Until that evidence is supplied, database validation is
pending. The final apply rechecks current data in its own transaction.

## Question placement cutover audit

```bash
node scripts/audit-question-placement-cutover.mjs
node scripts/audit-question-placement-cutover.mjs --database > "Dev Files/placement-before.json"
node scripts/audit-question-placement-cutover.mjs --database --baseline "Dev Files/placement-before.json"
node scripts/audit-question-placement-cutover.mjs --database --gate
```

The default inventory scans backend runtime source offline. Confirmed entries
identify known readers, writers, and compatibility paths; candidate entries
give line locations for further review. Catalog dependencies appear with
`--database`. Review generated SQL, external consumers, and procedural function
bodies alongside the inventory because they can evade static or catalog matching.

`--database` takes a read-only, repeatable snapshot on `DATABASE_URL` and fails
if row-level security would truncate results. Use the same environment before
and after deploy. Review deltas alongside any imports or edits made during the
interval. Metrics include active legacy fallbacks, retired matches, orphaned
junctions, invalid sections, duplicate pairs, shared placements, and stored
count and marks drift. Junction/legacy value differences are reported for
comparison since placement-specific marks and numbers can legitimately differ.
`--gate` exits nonzero while data blockers, source references, or catalog
dependencies remain. A compatibility release can retain intentional dependencies
while recording the parity snapshot.

## Portable official-question packages

`portable-question-bank.mjs` packages a single, existing full-test JSON paper as
its exact original bytes. Use the existing `officialPaperId` and unique
per-paper question IDs. Keep local exports and assets under `Dev Files/`.

```bash
node scripts/portable-question-bank.mjs pack "Dev Files/paper.json" "Dev Files/bank.json" "Dev Files/media.json"
node scripts/portable-question-bank.mjs check "Dev Files/bank.json"
node scripts/portable-question-bank.mjs unpack "Dev Files/bank.json" "Dev Files/review-copy"
node scripts/portable-question-bank.mjs import "Dev Files/bank.json"
```

The media manifest is optional. Each entry has an `assetId`, a `versionId`, a
safe `fileName`, a `mimeType`, and a `sourcePath` relative to the manifest.
It can also specify the expected `sha256`. The package hashes every media
version and verifies identity, byte count, checksum, filename, and MIME
signature before extraction. Supported carriers are PNG, JPEG, WebP, GIF, and
PDF. Extraction creates a new directory containing the unchanged `paper.json`,
media files, and a reusable `media.json` manifest.

`pack`, `check` and `unpack` work offline. `import` uses the admin API on a
loopback server or explicitly configured HTTPS staging. Set
`QUESTION_BANK_IMPORT_URL`, `QUESTION_BANK_IMPORT_TOKEN` and
`QUESTION_BANK_IMPORT_CSRF_TOKEN` in the environment. For a remote target, also
set `QUESTION_BANK_IMPORT_TARGET=staging`. Set `QUESTION_BANK_IMPORT_ORIGIN` and
`QUESTION_BANK_IMPORT_ADMIN_API_KEY` if the target requires them.

`import` previews the paper, verifies and reuses matching asset versions, then
imports the paper. A versioned `image`, `imageAsset`, `questionImage`, or first
top-level `media` image becomes the question's primary image. Other question
references are retained as metadata. Paper and section attachments require
separate handling. If the final import fails after uploads, uploaded versions
can be reused on retry. Review compatibility findings and the target taxonomy
before applying a package.

## Exam season rollover preview

`preview-season-rollover.mjs` reads a version 1 planning manifest and prints a
draft-only JSON preview. It works offline and preserves the supplied source
file. The manifest can include a target inventory of existing season and series
slugs, and a conflict exits nonzero with the draft and conflicting slugs.

```json
{
  "version": 1,
  "source": {
    "examId": 22,
    "year": 2026,
    "seasonSlug": "cgl-2026",
    "title": "CGL 2026",
    "series": [
      {
        "slug": "paper-practice-2026",
        "title": "Paper practice 2026",
        "curriculumRefs": ["arithmetic"],
        "stages": [{ "code": "tier-1", "title": "Tier 1" }]
      }
    ]
  },
  "target": {
    "year": 2027,
    "existingSeasonSlugs": [],
    "existingSeriesSlugs": []
  }
}
```

Each stage can include its `categories`, `sectionTemplates`, and
`patternTemplates`. Reference a category's parent with `parentSlug` and a
pattern's sections with `sectionSlugs`. These references stay within the same
stage. Section timing uses `durationSeconds`. The preview copies reusable
configuration and curriculum links. Existing test, attempt, schedule, and
official occurrence IDs stay in the source.

```bash
node scripts/preview-season-rollover.mjs "Dev Files/season-rollover-source.json"
```

## Question-bank release smoke

Run `node tests/e2e/question-bank-release-smoke.mjs` against a disposable backend
with the restricted application database role configured. The runner logs in,
refreshes sessions, and creates and submits attempts on both published fixtures.

- Set `QUESTION_BANK_SMOKE_URL` to the API origin and `QUESTION_BANK_SMOKE_ORIGIN`
  to the allowed frontend origin if they differ. For a remote disposable staging
  target also set `QUESTION_BANK_SMOKE_TARGET=staging`.
- Set `QUESTION_BANK_SMOKE_TEST` and `QUESTION_BANK_SMOKE_PYP_TEST` to distinct,
  published standard and previous-year-paper fixture IDs. Set
  `QUESTION_BANK_SMOKE_INCOMPLETE_TEST` to an incomplete draft's internal integer ID.
- Set the `_EMAIL` and `_PASSWORD` values under `QUESTION_BANK_SMOKE_ADMIN`,
  `QUESTION_BANK_SMOKE_LEARNER`, and `QUESTION_BANK_SMOKE_OBSERVER` for three
  disposable accounts with API login access. Set `QUESTION_BANK_SMOKE_ADMIN_API_KEY`
  if the staging admin router requires it.
- Optionally set `QUESTION_BANK_SMOKE_AUTHORING_FIXTURE` to a disposable JSON
  fixture with `questionId`, `subtopicId`, and `paper`. The alternate subtopic
  must belong to the question's current topic. The runner checks CSRF, saves
  and restores the subtopic, and previews and imports the same official paper
  twice to verify idempotence.

Run `node --test tests/e2e/question-bank-release-smoke.test.mjs` for fixture
verification without a running server.

## Admin account

| Script           | Purpose                                                                                                            | Env                                                                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reset-admin.js` | Upserts the admin user (update if exists, else create) with a strong random password, or a fixed one when provided | `ADMIN_EMAIL` (default `admin@trstprep.com`), `ADMIN_PASSWORD` / `ADMIN_DEFAULT_PASSWORD` (fixed password override), `ADMIN_ROLE` (default `admin`) |
| `debug-user.js`  | Read-only check of the admin row + optional password verification. Never prints hashes                             | `ADMIN_DEFAULT_PASSWORD` (password to test; without it, prints a hint instead of testing)                                                           |

```bash
node scripts/reset-admin.js
ADMIN_EMAIL=ops@example.com ADMIN_DEFAULT_PASSWORD=ChangeMe123! node scripts/reset-admin.js
node scripts/debug-user.js
```

## Database audit (mandatory gate)

```bash
node scripts/run-database-audit.js
```

Run before ANY migration, DDL change, or schema assumption. (A backend copy
exists at `apps/backend/scripts/run-database-audit.js`; the repo-root copy
above is canonical for operators.)

## Seeders (no `SeedService.js` — use this)

There is no `SeedService.js` class. Seeding entry point is
`apps/backend/src/infrastructure/database/seeders/index.js` (`runSeeders`),
idempotent via upserts, order: subjects → tests → questions → live_tests →
exam_rooms → app_settings (parents before children for FKs). Runs migrations
first by default.

```bash
node apps/backend/src/infrastructure/database/seeders/index.js
```

## Audit / integrity / inspection tooling

- **Table/data audits:** `audit-all-tables-missing-data.mjs` generates the local
  `Dev Files/audits/full_db_missing_data_audit.json` used by `categorize-tables.mjs`,
  `parse-core-audit.mjs`, and `parse-tests-audit.mjs`. Other tools include
  `audit-all-questions.mjs`, `check-table-counts.mjs`, `list-all-tables*.mjs`,
  `list-db-duplicates.js`, `reconcile-duplicates.js`.
- **Schema checks:** `check-questions-schema.mjs`, `check-tests-schema.mjs`,
  `check-marks-sync.mjs`, `sync-test-questions-marks.mjs`,
  `check-taxonomy-integrity.mjs`, `check-taxonomy-fks.mjs`,
  `inspect-*-fks.js`, `inspect-unique-constraints.js`, `validate-routes.js`.
- **Mock-data cleanup:** `check-db-mock-data.mjs`,
  `fix-database-mock-data.mjs`, `verify-mock-cleanup.mjs`,
  `find-mock-hardcoded-data.mjs`, `deep-scan-hardcoded.mjs`,
  `check-frontend-data-sources.mjs`, `verify-real-services.mjs`.
- **One-shot inspectors:** `inspect-db-ids.js`, `inspect-public-ids.js`,
  `inspect-user-attempts.js`, `query-stages.js`, `query-tests-order.mjs`,
  `list-users.mjs`, `export-db.js`, `dump-subjects-units.js`.

## Taxonomy / syllabus tooling

`apply-cascade-taxonomy.mjs`, `fix-cascade-nulls.js`,
`fix-deep-cascade-nulls*.js`, `audit-cascade-nulls.js`,
`show-full-taxonomy.mjs`, `import-syllabus.js`, `parse_master_syllabus.js`,
`build_syllabus_brain.py`, `generate_taxonomy_html.py`,
`inspect-syllabus-tables.js`, `test-chrono-pyp.mjs`.

## Dev / build / verify

`dev-sequential.mjs`, `build.mjs`, `wait-for-backend.mjs`,
`validate-routes.js`, `verify-reindex-results.mjs`,
`execute-reindex-tests.mjs`, `dry-run-reindex.mjs`, `verify-updated-exams.mjs`,
`sync-repo-brain.mjs`, `organize-docs.mjs`, `opencode-usage.mjs`,
`load-test-telemetry.js`, `scale.sh`, `test-query.js`.

## Document-parsing experiments (Python, `uv`-managed)

`chunk_files.py`, `extract_ast.py`, `get_noncode.py`, `write_ast.py`,
`test_docling.py`, `test_extract.py`, `test_marker.py`,
`split_languages.cjs`, `format-schema-artifact.mjs`,
`generate-schema-dictionary.mjs`.

## Environment variables

- `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_DEFAULT_PASSWORD` / `ADMIN_ROLE`
  — admin account scripts (above).
- `DATABASE_URL` — required by anything touching Postgres (audit, seeders,
  inspectors, fix scripts).
- `PGCRYPTO_KEY` — required by `reset-admin.js` session (`app.pgcrypto_key`).

## Security

- Keep these scripts out of production web-accessible directories.
- Never commit or log secret values; `debug-user.js` never prints hashes.
- Data-mutating scripts (`fix-*`, `backfill-*`, `reconcile-*`,
  `clean-stale-paused-attempts.js`) are one-shot tools — review before
  running, prefer dry-run variants where available.

## Phase-14 generated-content release audit

The ordinary backend test suite uses a deterministic synthetic corpus built
through the actual extractor and combiner. This proves the pipeline shape,
counts, recruitment-year/taxonomy mapping, delimiter handling and shared
explanation styles without including privately held or generated exam data.
It does **not** certify the actual exam content.

Before publishing Phase-14 material, run the same acceptance audit on all
eight real JSON bundles and their README (no database access is needed):

```bash
TRSTPREP_PHASE14_CONTENT_DIR="$PWD/content-pipeline/output-json/phase-14-tests" \
  pnpm --filter trstprep-backend run test --runInBand m3.phase14Content.acceptance
```

An explicitly selected missing/incomplete directory fails the audit. Keep the
real corpus out of the repository and do not publish it from a synthetic-only
pass. Use the same directory override with `scripts/phase14-combine.cjs`.
