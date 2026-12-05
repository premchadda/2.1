# Trstprep Question Bank Deep Report

**Original audit:** 2026-11-29

**Latest status review:** 2026-12-04

**Source baseline:** `ab96ec5` plus the local question-bank upgrade and account-erasure changes.

## Current issue status

**Resolved** means the reported code defect has a verified fix. **Partial** means an implementation preserves current behavior while a wider design or rollout remains open. **Open** means the required work remains. Deployment, database, and browser evidence are tracked separately below.

| Area                                             | Status                                     | Current behavior and remaining work                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test publish and unpublish                       | **Resolved**                               | Admin single publish, lifecycle transitions, and bulk publish use shared readiness checks. A mixed batch with an incomplete test is rejected before updates. Single and bulk unpublish agree on draft status, and spreadsheet-created tests start as drafts. [Admin test routes](../apps/backend/src/api/routes/admin-tests.js)                                                                                                                                                                                                                                                                                                                                           |
| Question save and placement updates              | **Resolved**                               | Question edits write the version and test placement in the same transaction. Moves reconcile the previous placement. Existing placement marks and section can be updated. [Admin question routes](../apps/backend/src/api/routes/admin-questions.js)                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Section ownership and quiz assignment            | **Resolved** for silent transfers          | Test saves clone sections already owned by another test. Quiz assignment preserves existing question ownership while recording the quiz's selection. A dedicated quiz placement model remains a design option if quiz reuse needs per-placement data. [Test sections](../apps/backend/src/api/routes/admin-tests.js) ? [Quiz assignment](../apps/backend/src/api/routes/admin-catalog.js)                                                                                                                                                                                                                                                                                 |
| Placement authority and legacy links             | **Partial**                                | Learner delivery, section membership, builder edits, reorder, removal, duplication, and placement totals use `test_questions`. Historical rows retain a direct-link fallback. The previous live audit found 50,738 matching direct/junction pairs and zero unmatched pairs. The junction held the only populated section ID on 50,553 placements, and 160 junction marks differed from direct marks. Verify parity after deployment and complete the remaining legacy write cutover before retiring `questions.test_id`. [Placement rules](../apps/backend/src/modules/tests/questionPlacements.js) · [Test retrieval](../apps/backend/src/modules/tests/test.helpers.js) |
| Option identity and attempt history              | **Partial**                                | Admin edits and version restores preserve saved option IDs, including reorders and translations. Standard and previous-year-paper attempts pin displayed order, option IDs, question text, scoring, explanations and available source metadata. Earlier snapshots remain readable. Dedicated option records and immutable media references across delivery paths remain open. [Option identities](../apps/backend/src/modules/questions/questionOptionIdentity.js) · [Attempt snapshots](../apps/backend/src/modules/tests/test.helpers.js)                                                                                                                               |
| Official-paper import and revisions              | **Partial**                                | Exact retries reuse the prior test. Files with `officialPaperId` and distinct question identifiers support linked draft revisions. Full-test import preflight validates nested questions before creating records and reports per-test failures in the admin dry run. Numeric, descriptive, and true/false keys retain their response types. Historical source-ID reconciliation, reusable families, and independent official occurrences remain open. [Full-test importer](../apps/backend/src/services/import/fullTestImporter.js)                                                                                                                                       |
| Answer editing and taxonomy controls             | **Resolved** for the reported form defects | Question editors preserve descriptive and numeric answer values. Question and Practice share a subtopic selector, and admin question writes check chapter/topic/subtopic consistency. Subject Hierarchy uses the subtopic endpoint. [Question form](../apps/admin-panel/src/features/admin/assessments-quizzes/components/QuestionForm.jsx) ? [Admin validation](../apps/backend/src/api/routes/admin-questions.js)                                                                                                                                                                                                                                                       |
| Historical taxonomy and multiple classifications | **Open**                                   | The fresh audit and local review queue are complete. Historical label updates require disposition of the flagged rows. A governed model for primary and secondary taxonomy, concept, and skill links remains an upgrade. See the audit below.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Series ? Stage categories                        | **Partial**                                | Admins can configure exact pairs, and category selection and test saves enforce the pair and explicit ancestor scope. Legacy independent settings still work. Per-pair labels, ordering, and independently configurable trees still require a scoped assignment model. [Migration 163](../apps/backend/src/infrastructure/database/migrations/163_test_category_series_stage_scopes.sql) ? [Scope validation](../apps/backend/src/modules/tests/categoryScope.js)                                                                                                                                                                                                         |
| Exam Seasons and year rollover                   | **Partial**                                | Exam Manager edits validated season series templates and previews, saves, and explicitly publishes a rollover draft. Drafts stay hidden from public pages; publication exposes saved season facts. Category ancestry, section durations, and pattern references are validated in the season configuration. Materializing that configuration as season-owned test-series rows and enforcing it during test delivery remain open. [Exam Manager](../apps/admin-panel/src/features/admin/exams-categories/components/SeasonRolloverPanel.jsx) · [Rollover service](../apps/backend/src/modules/exams/seasonRollover.service.js)                                              |
| Content Manager and Study Materials              | **Partial**                                | Typed selection keys distinguish resources with the same numeric ID. Video, PDF, test, and note editing now use resource-specific validation and payloads. The public detail route shares a media lookup between the hierarchy and the top-level response. Production-like timings and resolution of legacy subject/material associations remain open. [Content Manager](../apps/admin-panel/src/features/admin/study-materials/ContentManagement.jsx) · [Public Study Materials](../apps/backend/src/api/routes/study.js)                                                                                                                                                |
| Rich content, media integrity, and export        | **Partial**                                | Bilingual editors expose a sanitized rich-text and maths preview. Versioned uploads validate checksums and reuse identical explicit versions. Package import attaches primary question images automatically. New attempt snapshots retain versioned image references and can request fresh signed URLs. Other embedded media, reconciliation of existing assets, a shared structured content format, and a lossless database export remain open. [Portable package](../scripts/portable-question-bank.mjs) · [Rich editor](../apps/admin-panel/src/features/admin/assessments-quizzes/components/RichQuestionField.jsx)                                                   |

### Taxonomy audit and review queue

The latest read-only scan covered **50,738 questions**. It found 42,365 rule-classified questions and 8,373 undetermined. The counts below are rule findings, and a single question can appear in several categories.

| Finding                                               |  Count |
| ----------------------------------------------------- | -----: |
| Section/subject conflicts                             |  5,644 |
| High- or medium-confidence content/subject mismatches |  6,372 |
| High-confidence within-subject chapter mismatches     | 11,397 |
| Current Affairs / Static GK boundary cases            |    926 |

The local queue contains **31,012 unique questions**, including **12,850 candidates with a rule-supported proposal** and **18,162 needing a reviewer to select a classification**. The last check found zero decisions. The live parent-link check found zero unambiguous backfills for missing subject, chapter, or topic IDs. The local files are at `Dev Files/classification-recheck/taxonomy-review-queue.csv` and `Dev Files/classification-recheck/review-notes.md`. They contain reviewer context and taxonomy IDs and stay outside version control.

The reviewed taxonomy CLI can prepare stratified batches, check approvals against the saved path and proposed ancestry, and apply approved changes with an audit record in one transaction. The local sample contains 300 pending questions, and the queue has zero approvals. The database verification used disposable PostgreSQL. [Taxonomy workflow](../scripts/README.md#reviewed-question-taxonomy)

The batch reviewer now checks returned CSVs against the original queue and records reviewer notes, verdict and correction rates, and optional stale-row evidence. A pending batch still requires a reviewer decision before the apply workflow can write. [Batch workflow](../scripts/review-taxonomy-batch.mjs)

### Deployment and verification

- The focused release run passed **98 backend, 160 admin, and 354 frontend tests**. Local browser smoke tests covered pinned standard and previous-year attempts, exam seasons, and Content Manager selection. These browser checks used mocked APIs.
- Migrations **163?167** are recorded in the configured database. The live CSRF probe used the restricted application role and verified insert, rotation, and rejection of cross-scope access. It rolled back the synthetic rows. Signed-in browser logs showed successful login and protected reads. A complete live attempt and admin authoring smoke test remains open.
- Vercel reported successful learner and admin deployments for `ab96ec5`. On the configured backend, the public Current Affairs list and categories returned `200`, an unknown article returned `404`, and the quizzes config returned `200`. Those public checks establish endpoint behavior. The backend commit SHA was unavailable.
- Account erasure is a separate operational issue. [Migration 168](../apps/backend/src/infrastructure/database/migrations/168_restore_account_deletion_schedule.sql) and the worker changes are prepared and tested locally. Production activation still requires the new backend release, schema rollout, and authorization for the erasure worker role.
- The local upgrade run passed **168 focused backend tests, 168 admin tests, 358 learner tests, and 15 CLI and release-runner fixture tests**. Both frontend production builds passed. Four learner browser checks passed with mocked APIs, covering standard and previous-year-paper frozen ordering and database-backed exam year views. The release smoke runner covers incomplete single and bulk publish, plus attempt ownership, answer-key access, refresh, resume, submission, and review for both standard tests and PYP. An authenticated staging run with disposable data remains open. [Release smoke setup](../scripts/README.md#question-bank-release-smoke)
- The follow-up passed **166 focused backend tests across 16 suites, 172 admin tests, 23 CLI and smoke fixture tests, and the admin production build**. Disposable PostgreSQL checks exercised migration 169 access controls and revision registration, plus rollover validation, draft persistence, retry and publication. The portable-import and release smoke HTTP checks used synthetic responses. [Release smoke setup](../scripts/README.md#question-bank-release-smoke)

## Upgrade priorities

Begin with release verification and taxonomy review preparation. Complete the placement and identity changes in compatible releases, then build the authoring, rollover, and analysis features on those contracts.

### Upgrade progress

| Area                         | Implemented locally                                                                                                                                                                                    | Remaining acceptance work                                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Release and data protection  | Smoke runner fixtures cover login and refresh, standard and PYP attempts, publishing, admin CSRF, a question subtopic edit, and exact import retry.                                                    | Run the suite against disposable authenticated staging, record deployed revisions, verify historical parity, and validate the separate erasure rollout.                                             |
| Taxonomy and review          | Deterministic stratified review batches, a 300-row sample, reviewer validation, and an approved-only apply workflow with stale-path checks and audit records.                                          | Review and disposition pending rows, execute approved batches, and add governed secondary classifications and shared validation across imports and editors.                                         |
| Placements and sections      | Canonical learner and builder reads, bulk reorder and scoped question conversion, plus a read-only cutover inventory and parity gate.                                                                  | Reconcile remaining writers and readers before removing `questions.test_id`. Add explicit quiz placements and apply section templates to delivered tests.                                           |
| Identity and history         | Migration 169 links database-backed official imports to source occurrences, revision variants, and families. Earlier attempts and imports retain compatibility.                                        | Apply and verify migration 169 in staging, reconcile historical source records, support reviewed cross-paper family links, and extend immutable answer-key and media history to all delivery paths. |
| Import and portable packages | A package import validates immutable asset versions and automatically attaches primary question images. Attempt review can renew signed URLs from pinned asset references.                             | Wire additional embedded media to learner rendering, reconcile existing assets, and verify a complete export and reimport against deployed storage and database.                                    |
| Exam configuration           | Exam Manager validates season templates, saves idempotent rollover drafts, and publishes explicitly. Stage category order and visibility and section timings are preserved in the saved configuration. | Link season configuration to actual series, patterns, and delivery rules.                                                                                                                           |
| Authoring and performance    | Bilingual rich previews, typed Content Manager payloads, one shared media lookup for the Study Materials detail response, and an indexed immutable asset lookup.                                       | Establish a shared structured content format and measure production-like list, import, delivery, and review behavior.                                                                               |
| Review and operations        | The relationship explorer shows source, family, variants, taxonomy, placements, assets, and revision data. Placement audit tooling records before and after evidence.                                  | Add reviewed duplicate suggestions and operational metrics, then verify production rollout controls.                                                                                                |

Migration 169 and the rollover service passed disposable PostgreSQL checks. On 50,738 synthetic asset records, one exact version lookup changed from a sequential scan at 13.7 ms to an index scan at 0.14 ms. These are local query timings. The configured database schema audit passed with one warning for the read-replica fallback. An aggregate provenance check found zero questions carrying `source_config.officialPaperId`; historical source IDs require reconciliation. The placement inventory found 21 confirmed references and 27 candidate references for review. It includes intentional compatibility paths. The upgraded code and migration have not been deployed, and the taxonomy queue still contains 31,012 pending rows and zero approvals.

### P1. Verify the release and protect existing data

| Change or improvement                                                                                                                                                                              | Completion check                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verify the backend release and migration state. Record the exact backend revision alongside the learner and admin deployments and the applicable schema versions.                                  | A release record links all three deployed revisions, migration results, and smoke-test outcomes.                                                                                             |
| Add authenticated staging smoke tests for admin publishing, question edits, subtopic save/reload, and import retries. Cover standard and previous-year-paper start, resume, submit, and review.    | Single and bulk publish reject incomplete tests consistently. A placement edit survives save/reload. A repeated import and a resumed attempt retain their expected identifiers and ordering. |
| Verify authentication and restricted database access across the full test workflow. Exercise login, refresh, CSRF-protected writes, and access to attempt snapshots under the application role.    | A learner can resume and submit their own attempt. Cross-account snapshot reads fail, and answer keys remain private before submission.                                                      |
| Validate older records and publish status. Check for orphaned published tests, missing links, incorrect list totals, stale caches, and series counts that disagree across admin and learner views. | The rollout has a parity report for old and new records. Confirmed discrepancies have regression tests and a repair or compatibility path.                                                   |
| Complete the production account-erasure rollout separately. Verify migration 168 and the worker's permissions in staging before activating the scheduled job.                                      | A synthetic account enters the seven-day grace period, repeat requests preserve its schedule, and an authorized staging worker erases only due accounts and records the outcome.             |

### P1. Repair taxonomy and finish the placement cutover

| Change or improvement                                                                                                                                                                                     | Completion check                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Turn the 31,012-question queue into review batches grouped by rule, confidence, and subject transition. Review a stratified sample first and capture approved, rejected, deferred, and stale decisions.   | Each batch has a reviewer, a recorded verdict, and a measured approval or correction rate.                                                     |
| Add a reviewed taxonomy apply workflow. Store the previous and proposed IDs, reason, reviewer, and applied change. Check the saved path still matches the reviewed version before writing.                | An approved change applies atomically, stale decisions fail safely, and audit results can be compared before and after the batch.              |
| Model primary and secondary curriculum classification separately from test sections. Add reviewed concept, skill, exam, and syllabus-version relationships where needed.                                  | One question can appear under multiple valid paths while keeping a deterministic primary classification for search and reporting.              |
| Use the same taxonomy validation across Question, Practice, Quiz, and import flows. Make changed parent fields clear invalid descendants and flag stale saved selections.                                 | Subject, chapter, topic, and subtopic stay consistent after edits, imports, and reloads.                                                       |
| Inventory remaining `questions.test_id` readers and writers. Switch counts, score totals, order, section membership, and delivery to canonical `test_questions` placement data.                           | Direct and junction paths reconcile for historical records. A shared question can have different marks, numbering, and section in two tests.   |
| Enforce placement integrity and retire the legacy direct link in stages. Validate test, question, and section references, define duplicate-placement rules, and keep a compatibility path during rollout. | Simultaneous or retried writes preserve placement integrity. Reporting and learner delivery stay consistent before the direct link is removed. |
| Give quizzes explicit placement records when they need reusable questions or quiz-specific order and marks. Reuse the existing question bank and preserve current quiz membership during cutover.         | Changing a question's placement in one quiz preserves other quizzes and historical attempts.                                                   |

### P1. Make identity, history, and exam configuration durable

| Change or improvement                                                                                                                                                                                                                      | Completion check                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Separate question families, variants, immutable content versions, official occurrences, test placements, and answer-key revisions. Preserve existing public IDs and reconcile legacy provenance additively.                                | Two papers can share a question family, each retains a distinct official occurrence, and a test can reuse either occurrence.                                               |
| Give options persistent editable IDs and store text, order, and media in their versioned records. Store answer keys against option IDs where appropriate and validate numeric, multiple-select, and descriptive answers by type.           | Reordering, rewording, and translating an option preserve its identity according to the edit contract. Existing attempts retain the exact old option order and answer key. |
| Extend pinned snapshots to complete bilingual content, explanations, resolved media versions, scoring rules, and source provenance. Preserve compatibility for older snapshots and attempts from separate delivery paths where applicable. | Reviewing an old attempt reproduces its content, order, scoring, and media after the question or test has changed.                                                         |
| Finish official import reconciliation. Match a paper and its occurrences by stable source identifiers, validate exam/year/shift and position, and distinguish exact retries, revised drafts, and approved near-duplicate matches.          | An exact retry reuses the existing import. A revised file creates a linked draft. Missing or ambiguous identity goes to review with diagnostics.                           |
| Add import validation, dry-run previews, and replayable error reports. Validate schema, taxonomy, answer keys, placement order, and asset references before publication.                                                                   | A failed import leaves no half-published test. Corrected retries retain stable IDs, and editors see the affected rows and reasons.                                         |
| Move annual configuration under Exam Seasons. Allow each season to own multiple series. Separate exam identity, season/year, stages, papers and patterns, and test scheduling.                                                             | A new season, series, or pattern can be added without editing the previous year's papers or historical attempts.                                                           |
| Promote exact Series × Stage pairs to configurable category assignments if stage-specific trees are needed. Support local labels, ordering, visibility, and ancestry, and validate the selected scope on both UI and backend.              | Two stages of one series expose different trees. Saves and imports reject incompatible assignments, including an excluded ancestor.                                        |
| Formalize section templates and test-owned instances. Define one duration unit, optional-section rules, question counts, and scoring inputs across authoring and delivery.                                                                 | Instantiating or modifying a section preserves the template and every other test. Totals reflect actual placement and timing settings.                                     |
| Add a draft season-rollover workflow. Copy eligible settings and templates, preserve official paper identity, and review conflicts before publishing.                                                                                      | A test rollover yields draft configuration and leaves previous release states, schedules, source data, and attempts intact.                                                |

### P2–P3. Improve authoring, delivery, performance, and reuse

| Change or improvement                                                                                                                                                                                                               | Completion check                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Split Content Manager editing by resource type and document the boundaries among curriculum subjects, study materials, and their links. Validate each form's relevant fields and keep typed IDs.                                    | Subject, chapter, video, PDF, and question forms round-trip their own fields and select the correct resource despite numeric ID overlap.                       |
| Standardize rich question authoring and rendering. Use a structured format for bilingual text, maths, emphasis, blanks, tables, and media. Sanitize rendering on admin preview, learner delivery, and review.                       | An edit round-trip preserves content and formatting in both languages and renders safely in every supported view.                                              |
| Version question and option media. Add manifests with asset IDs, checksums, MIME types, and version references. Verify uploads, deduplicate identical files, and reconcile offline/local assets with object storage.                | Replacing media preserves old attempts, identical files reuse storage, and reconciliation detects missing or changed files without exposing restricted assets. |
| Add a portable bank export and import format with explicit versioning and validation. Support local review and reproducible round-trips before adding a QTI adapter.                                                                | A representative paper retains IDs, options, equations, media references, taxonomy, scoring, and provenance through export and reimport.                       |
| Improve duplicate detection and reuse review. Use fingerprints for exact duplicates, normalized math and semantic matching for candidates, and a reviewer decision for family or variant links.                                     | The review view shows evidence for suggested links. Reuse retains distinct official occurrences and can exclude unwanted repeats during test assembly.         |
| Verify the performance work with production-like measurements. Profile Study Materials detail, large admin lists, import preflight, question delivery, and attempt review. Add indexes or batching where measurements justify them. | Before/after timings and query plans show improvements while counts and pagination remain correct.                                                             |
| Improve observability and rollout controls. Track import retries, rejected scopes, stale taxonomy decisions, placement mismatches, snapshot failures, and release regressions with non-sensitive metrics.                           | Operators can see affected workflows, confirm data parity, and stop or roll back a staged rollout before retiring legacy paths.                                |
| Add a question relationship explorer after identity and taxonomy are stable. Show families, variants, source occurrences, placements, curriculum links, and assets.                                                                 | Editors can explain where a question came from, where it is used, and which version a learner saw.                                                             |

## Historical audit and design notes

The sections below preserve the original 2026-11-29 observations and design proposals. Use the current issue status and upgrade priorities above for rollout decisions.

## Executive summary

Trstprep already has a substantial question-bank foundation, but the current model mixes three different concepts:

1. **A reusable question/family**
2. **An occurrence of that question in a test or exam paper**
3. **A classification, concept, skill, or exam relationship**

The present schema had partial support for all three through arrays and foreign keys, but not enough independent structure to guarantee stable IDs, stable option IDs, non-duplicative reuse, or primary/secondary taxonomy roles. The most important repository defect class is also not security-related: taxonomy data and imports are inconsistent, while the audit report demonstrates substantial mismatches across 45,178 existing questions.

## Original repository findings

### Question storage

- `questions` is the canonical application table and stores content, Hindi content, explanations, `options` JSONB, a correct-answer index/value, marks, difficulty, taxonomy IDs, assets, and public identifiers.
- Options are JSONB and are not represented by stable child option rows.
- The former `question_options` table was explicitly removed. Application code reads and writes `questions.options` exclusively.
- `correct_option` has historically been an integer, array, or string depending on question type. The repository has normalized handling for MCQ, MSQ, numeric, and descriptive answers.
- Migration 123 removed the fabricated `0` default and now requires unknown answers to be stored as `NULL`.

Evidence:

- [Migration 061](../apps/backend/src/infrastructure/database/migrations/061_audit_consolidation.sql)
- [Migration 067](../apps/backend/src/infrastructure/database/migrations/067_reconcile_admin_data.sql)
- [Migration 123](../apps/backend/src/infrastructure/database/migrations/123_fix_correct_option_default.sql)
- [Admin question normalization](../apps/backend/src/api/routes/admin-questions.js)

### Taxonomy

- The core hierarchy is subjects → units/chapters → topics → subtopics.
- `questions` has singular `subject_id`, `chapter_id`, `topic_id`, and `subtopic_id` columns.
- Migration 055 adds `exam_category_ids`, `exam_ids`, `question_stage_ids`, `concept_ids`, `skill_ids`, and `languages` arrays to questions.
- These arrays permit multiple values, but they do not encode relationship roles, confidence, source, or primary/secondary status.
- No dedicated question-classification junction table was found in the local source. Array storage is the current implementation for the multi-valued fields.

Evidence:

- [Migration 055](../apps/backend/src/infrastructure/database/migrations/055_full_test_import_schema.sql)
- [Full-test importer](../apps/backend/src/services/import/fullTestImporter.js)
- [Question repository](../apps/backend/src/modules/questions/question.repository.js)

### Exam occurrences

- Tests are represented by `tests`, with `test_questions` providing test-to-question linkage and per-occurrence ordering/section/marks.
- Questions also retain `test_id`, which creates two possible ownership models: direct ownership and junction ownership.
- `question_number` is generated from test context or a repository-wide maximum and is used to reorder questions. This is not a permanent question identity.
- Import and copy paths can create question rows rather than creating an occurrence relationship for an already-existing question family.

Risk: `test_id`, `test_questions.question_id`, and `question_number` may drift unless synchronization is enforced transactionally.

Evidence:

- [Question repository](../apps/backend/src/modules/questions/question.repository.js)
- [Admin question synchronization](../apps/backend/src/api/routes/admin-questions.js)
- [Question public API](../apps/backend/src/api/routes/questions.js)

### Public IDs and assets

- The repository has a public-ID mechanism based on immutable `public_id_uuid` values and generated/entity-prefixed text IDs.
- Public question IDs are already used in public API responses.
- Questions can reference an `assets` row through `image_asset_id`; the public route resolves asset URLs through the storage provider.
- Public question responses remove correct-answer fields.

Evidence:

- [Public-ID database functions](../apps/backend/src/infrastructure/database/migrations/000_baseline_functions.sql)
- [Public question route](../apps/backend/src/api/routes/questions.js)
- [Storage provider](../apps/backend/src/infrastructure/storage/storageProvider.js)

### Classification audit

The repository's full-text audit scanned 45,178 questions. It found:

| Finding                                           |  Count |
| ------------------------------------------------- | -----: |
| Classified by full-text rules                     | 38,778 |
| Undetermined                                      |  6,400 |
| Section ↔ subject conflicts                       |  5,218 |
| High/medium content-subject mismatches            |  5,659 |
| High-confidence within-subject chapter mismatches | 10,333 |

Boundary review for recency-dependent Current Affairs versus Static GK added 834 cases.

Evidence: [Question classification audit](./question_classification_audit.md)

## Original issues and risks

### P0 — Ambiguous question identity

**Risk:** `id` and `public_id` identify a question row, while `question_number` identifies an exam position. There is no separate entity for a reusable question family or exam occurrence.

**Impact:**

- The same question imported into another test may be duplicated.
- Updates can unintentionally affect every test that should or should not share the change.
- Occurrence metadata can be lost or polluted when the master row is reused.

**Recommendation:** Add a `question_families` (or `question_master`) entity and separate `question_occurrences`.

### P0 — Options have no stable IDs

**Risk:** Options are JSONB array entries. Correct answers and attempt selections are represented by integer indices or unstructured values.

**Impact:**

- Reordering options changes the correct-answer meaning unless answer indices are migrated with it.
- Option translation can diverge from the canonical option.
- There is no durable option-level asset or analytics relationship.
- Attempt snapshots can only preserve a value copy, not a stable option entity.

**Recommendation:** Add `question_options` or `question_option_versions` with UUID/public IDs, locale, option text, stable asset IDs, and a type-safe answer-key relationship.

### P0 — Multiple taxonomies are stored as arrays or singular fields

**Risk:** A question can belong to several subjects/concepts/exams, but the data model does not record:

- primary or secondary role;
- which role applies to which exam or test;
- classification source or confidence;
- effective date or stage;
- whether a relation was automatically suggested or manually approved.

**Impact:** Reuse across Mathematics, Reasoning, English, and GK becomes ambiguous.

**Recommendation:** Introduce junction tables for classifications and concepts. Preserve the existing singular fields temporarily as a migration compatibility projection, not as the final authority.

### P1 — Existing taxonomy has large mismatch volume

**Risk:** 5,659 content-subject mismatches and 10,333 chapter mismatches exceed what should be treated as manual cleanup alone.

**Impact:** Search, weak-area analytics, revision, recommendations, and AI classification will consume noisy labels.

**Recommendation:** Move into a staged correction pipeline:

1. Create proposed links and mismatches.
2. Require human review for high/medium confidence results.
3. Keep original classification and new classification auditably separate.
4. Freeze bulk recategorization until primary/secondary roles are modeled.
5. Re-run the audit and measure change acceptance over time.

### P1 — Direct `test_id` and junction duplication

**Risk:** Questions can carry `test_id` while `test_questions` also links tests and questions. These are not one canonical representation.

**Recommendation:** Make `test_questions` canonical for occurrence data. Keep `questions.test_id` only for backwards-compatible import fallback until the migration is complete. Add uniqueness for test/question/occurrence and explicit constraints for orphan prevention.

### P1 — Importer quality and ID stability

**Risk:** Bulk imports accept source IDs, array values, and `question_number` as ordering or identity. The importer's stable-ID handling needs to be validated against each source format.

**Recommendation:** Import in phases:

1. upsert source identity;
2. upsert family data;
3. upsert locale data;
4. upsert options;
5. create occurrence links;
6. validate answer keys and assets;
7. produce an import report with rejected/uncertain rows.

### P2 — Storage path consistency

**Risk:** `image` text fields, `image_asset_id`, and storage URL resolution coexist. Legacy URL values may outlive storage migrations.

**Recommendation:** Standardize question and option media around asset IDs plus immutable object keys. Keep legacy URL fields read-only for migration.

### P2 — Audit freshness

**Risk:** The knowledge graph report is stale relative to newer migrations and the report is not evidence of live database state.

**Recommendation:** Run database audit and graph refresh in the pre-migration gate, then verify schema against `information_schema` rather than migration files alone.

## Recommended target architecture

```mermaid
erDiagram
  QUESTION_FAMILY ||--o{ QUESTION_OCCURRENCE : appears_as
  QUESTION_FAMILY ||--o{ QUESTION_OPTION : has
  QUESTION_FAMILY ||--o{ QUESTION_VERSION : has
  QUESTION_FAMILY ||--o{ QUESTION_ASSET : references
  QUESTION_FAMILY ||--o{ QUESTION_CLASSIFICATION : classified_by
  QUESTION_CLASSIFICATION }o--|| CLASSIFICATION_PATH : resolves_to
  QUESTION_FAMILY ||--o{ QUESTION_CONCEPT : tests
  QUESTION_OCCURRENCE }o--|| TEST : belongs_to
  QUESTION_OCCURRENCE }o--o| TEST_SECTION : in
  QUESTION_OCCURRENCE }o--o| EXAM : published_for
  QUESTION_OCCURRENCE }o--o| EXAM_STAGE : stage
```

### Core entities

#### `question_families`

Stores stable canonical metadata: public ID, source, type, language set, status, canonical stem, and lifecycle timestamps.

#### `question_occurrences`

Represents one appearance in a test/paper/year/section. Stores test ID, exam ID, stage ID, section ID, question number, marks, negative marks, source metadata, and effective answer-key version.

#### `question_options`

Stores one locale-neutral stable option ID, family/version link, option text or asset reference, display order, and active status.

#### `question_versions`

Stores immutable snapshots of stem, options, answer key, explanation, and assets. Existing attempt snapshots should resolve to both a family and version.

#### `question_classification_links`

One row per question-to-taxonomy-path link:

- `question_id`
- `classification_path_id`
- `role` (`primary`, `secondary`, `suggested`)
- `source` (`manual`, `import`, `audit`, `ai`)
- `confidence`
- `exam_id` or `occurrence_id` when role is exam-specific
- `review_status`

This is the minimal structure needed to preserve multiple subjects while preventing silent subject confusion.

#### `classification_paths`

Stores canonical IDs for each independent hierarchy path, for example:

- Reasoning → Series → Number Series → Missing Number
- Mathematics → Sequences and Series → Number Patterns → Missing Term

Shared names do not imply shared nodes.

#### `question_concepts`

Links a question family to a concept independently of syllabus placement.

#### `assets`

Remains the canonical media registry. Questions and options should reference asset IDs; object keys and public URLs should be derived rather than duplicated.

## Permanent ID rules

1. Every family, occurrence, option, classification path, concept, and asset gets a UUID plus a public identifier.
2. Public IDs remain immutable after creation.
3. Numeric database IDs are internal only.
4. Source-paper IDs are external IDs and remain optional provenance fields.
5. Option IDs remain stable when locale or display text changes.
6. Reordering options updates display order, never option identity or answer-key identity.
7. A translated option creates a locale variant, not a replacement ID.
8. Question number is occurrence-local and must never be used as an identifier.

## Import format

Recommended canonical payload:

```json
{
  "family": {
    "publicId": "ques_...",
    "sourceId": "external-source-id",
    "type": "mcq",
    "status": "draft"
  },
  "versions": [
    {
      "locale": "en",
      "stem": "Question text",
      "explanation": "Explanation",
      "options": [
        { "optionId": "opt_...", "text": "Option A" },
        { "optionId": "opt_...", "text": "Option B" }
      ],
      "correctOptionIds": ["opt_..."]
    }
  ],
  "occurrences": [
    {
      "examId": "exam-id",
      "stageId": "stage-id",
      "testId": "test-id",
      "sectionId": "section-id",
      "questionNumber": 1,
      "marks": 2,
      "negativeMarks": 0.5
    }
  ],
  "classifications": [
    {
      "pathId": "reasoning-series-missing-number",
      "role": "primary",
      "source": "manual",
      "reviewStatus": "approved"
    }
  ],
  "conceptIds": ["concept-id"]
}
```

## Storage design

- Keep `S3`, Supabase, and local disk implementations behind `storageProvider`.
- Use an asset ID and content/object key as identity.
- Generate filenames from asset IDs or immutable content hashes, not user filenames.
- Store question-image relationships at the family, version, or occurrence level explicitly.
- Option media should also reference `assets`, not embed ad hoc URLs.
- Preserve legacy URLs read-only during migration.
- Do not expose private question assets on public endpoints unless the test is legitimately accessible.

## Migration plan

### Phase 1 — Additive identifiers and constraints

- Add family/version/option concepts without deleting existing fields.
- Add public IDs to every new entity.
- Backfill family rows from existing questions.
- Preserve old numeric IDs as external compatibility IDs.
- Add constraints and indexes only after live schema audit.

### Phase 2 — Map occurrences

- Materialize `test_questions` as the occurrence authority.
- Backfill exam/stage/section metadata where derivable.
- Record question number and marks per occurrence.
- Stop import logic from updating a global question number as if it were identity.

### Phase 3 — Create classifications

- Build classification-path records.
- Convert existing subject/chapter/topic/subtopic fields into primary classification links.
- Convert multi-value arrays into junction rows.
- Preserve every original value and source during migration.
- Mark proposed audit changes separately from approved classifications.

### Phase 4 — Stabilize options

- Backfill option rows from JSONB.
- Backfill stable option IDs for existing MCQ/MSQ data.
- Convert answer-key indices to option-ID references in version records.
- Generate a verification report for ambiguous or poisoned answer keys.

### Phase 5 — Move imports and UI

- Change full-test/importer code to emit the canonical family/version/occurrence payload.
- Show primary and secondary classifications in admin UI.
- Prevent duplicate-question insertion when an existing family/source identity matches.
- Add preview and reconciliation screens for mismatches.

### Phase 6 — Remove legacy authority

- Run reconciliation and acceptance checks.
- Keep legacy fields as read-only compatibility views.
- Remove them only after all services, imports, exports, analytics, and attempts stop using them.

## Route and UI findings

- The admin question form supports taxonomy and asset fields, but the route allows multiple field-name variants and has a large normalization surface.
- Public question APIs already sanitize correct answers.
- The public API maps image asset IDs to resolved URLs and uses public IDs instead of exposing raw question numeric IDs.
- The admin route should expose classification review/role fields and import reconciliation; no dedicated UI was found for question-family/occurrence merging.
- Public answer checks should remain server-side and should validate stable option IDs when the option-ID model is introduced.

Evidence:

- [Admin question route](../apps/backend/src/api/routes/admin-questions.js)
- [Question public route](../apps/backend/src/api/routes/questions.js)
- [Questions manager](../apps/admin-panel/src/features/admin/assessments-quizzes/QuestionsManager.jsx)

## Security and data-integrity controls

- Keep public routes free of correct-option fields.
- Keep image access behind the existing authenticated image middleware where question media is non-public.
- Validate imports for:
  - option range and answer-key presence;
  - taxonomy ancestry consistency;
  - asset IDs and storage ownership;
  - duplicate source IDs;
  - test/occurrence/section consistency.
- Use transactions for family, version, option, occurrence, and classification writes.
- Append audit-log entries for taxonomy and answer-key changes.
- Never infer a correct answer from a default; migration 123 is a positive step.

## Priority order

| Priority | Work                                                        | Success condition                                                               |
| -------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------- |
| P0       | Separate family, occurrence, version, and option identities | One question family can appear in multiple tests without option or answer drift |
| P0       | Add classification junction and role model                  | Same question can have separate approved Reasoning and Mathematics paths        |
| P0       | Stop default-answer fabrication                             | Unknown answers remain `NULL` and are surfaced in audit                         |
| P1       | Reconcile import and `test_id`/junction data                | All occurrences pass a single transaction and orphan check                      |
| P1       | Introduce staged taxonomy correction                        | Original and approved labels remain distinct and measurable                     |
| P1       | Stabilize asset/option media links                          | Option and question media survive reorder/storage migration                     |
| P2       | Remove legacy authority fields                              | Deprecated fields are unused, read-only, or removed after verification          |

## Final recommendation

Do not fix this with a new search index or by duplicating questions whenever a subject overlaps. Implement the independent concepts in the following order:

1. **Question family + stable public ID**
2. **Exam/test occurrence**
3. **Stable option IDs**
4. **Versioned answer and explanation snapshots**
5. **Classification junctions with primary/secondary roles**
6. **Concept/skill links independent of the syllabus**
7. **Staged cleanup of the 45,178-row taxonomy audit set**

This preserves existing hierarchy, supports cross-subject reuse, enables permanent IDs, and prevents an exam occurrence from becoming an accidental duplicate of the underlying question.

Can it keep list of issues on trstprep
Yes. ChatGPT Space can maintain a permanent, organized issue tracker for Trstprep, including bugs, missing features, improvements, and technical debt.

We can create a page called Trstprep — Issues & Improvements and keep updating it as we inspect the repository.

Example issue tracker
ID

Issue

Priority

Status

TRST-001

Test categories not properly scoped to series and stage

P1

Open

TRST-002

Question links may become inconsistent when moved between tests

P1

Open

TRST-003

Question-bank duplicate and variant relationships

P2

Planned

TRST-004

Cross-subject question classification

P2

Planned

TRST-005

Rich-text and mathematical question editing

P2

Under review

Illustrative entries based on our earlier audit and design discussions; these statuses are not a fresh verification of the live repository.

Each issue can contain
Unique issue ID and title

Affected admin page or feature

Detailed problem and reproduction steps

Relevant source-code files

Severity and priority

Proposed solution

Dependencies on other issues

Implementation status

Verification and testing results

Links to GitHub issues or pull requests

How it would work
Find an issue: Add it to the Space tracker.

Investigate: Attach evidence, code references, and root cause.

Implement: Mark it In Progress.

Verify: Record test results and change it to Resolved.

Discover a regression: Reopen the existing issue, preserving its history.

We can also organize separate pages for:

Admin Panel 3 — Exams & Categories

Admin Panel 4 — Assessments

Admin Panel 5 — Study Materials

Question Bank & Classification

Backend & Database

Frontend & Mobile

Security & Performance

Important limitation: Space can maintain the tracker, but it won't automatically detect every GitHub code change or confirm an issue is fixed. We would need to run audits or configure a supported recurring workflow for updates.

My recommendation
Use Space as Trstprep's central issue register and GitHub Issues for code-level implementation tracking. Link the two using the same issue IDs.

That gives us one place to see what is broken, what needs improvement, what is being worked on, and what has been verified.

Ready to organize the audit?

Create a Trstprep Space issue tracker using all issues discovered in our previous admin navigation 3, 4, 5 and question-bank audits. Organize them by module, priority, dependencies, status and proposed fix. Preserve unverified findings as needing verification.
Created successfully
I've created your Trstprep Space and populated it with a permanent issue tracker containing 73 issues and proposed improvements from our previous audits.

Trstprep Issues and Improvements Tracker

Updated 29 November 2026
73
Tracked items
5
Issue groups
2
Potential P0s
Issues organized by module
Module

Issues

3 — Exams & Categories

11

4 — Assessments

20

5 — Study Materials

12

Question Bank, Classification & Media

20

Security, Reliability & Infrastructure

10

Total

73

Every issue includes:

Unique ID (TRST-001 through TRST-073)

Priority

Verification/implementation status

Problem description

Proposed fix

Dependencies on other issues

I've also included source-code references, acceptance criteria, and a verification checklist.

What needs attention first?
The tracker highlights two provisional P0 risks:

TRST-016: Test sections potentially being reassigned between tests.

TRST-024: Quiz-question relationships potentially being overwritten.

Both are explicitly marked Needs verification. Earlier findings have not been presented as newly confirmed bugs.

The tracker also covers the question-bank architecture we discussed, including unique question/option IDs, repeated questions, cross-subject classifications, rich editing, and local/cloud image storage.

Your Space
Trstprep — Development Documentation
Trstprep Issues and Improvements Tracker
Next priority: Verify the existing P0/P1 findings against the latest repository, then update the tracker with confirmed defects, resolved issues, and their associated fixes. No source code was changed during this setup.

I want you to launch audit on frontend, backend, admin panels all pages
Trstprep full-application audit — started
Read-only source audit in progress
I'm auditing the current GitHub master revision of premchadda/2.1, at commit fdb9f35 dated 14 November 2026.

The repository inventory contains:

Application

Source files inventoried

Frontend

355

Backend

616

Admin panel

217

Total

1,188

These counts cover the three application directories, not the entire monorepo.

The frontend route configuration contains approximately 96 route declarations, including aliases. The admin navigation configuration contains 47 page destinations.

Local-folder limitation: the local execution folder is empty of project source files, so this audit is currently using the connected GitHub repository. I won't claim to have tested the Windows/local version.

Initial findings
The backend has centralized admin authentication, CSRF checks and permission middleware. Their presence is confirmed, but their effectiveness still needs verification.

The test-saving code contains statements that reassign test_sections.test_id. Section ownership and cross-test protection are a priority for further inspection.

The quiz-association code updates questions.quiz_id, suggesting that question reuse across multiple quizzes needs closer examination.

Some recently added admin form tests reproduce field-mapping logic using test fixtures. Those tests alone do not establish that the real form, API and database work correctly together.

The repository's own AGENTS.md flags historical credential and personal-data exposure. This is a security-review priority; the document's claims still require verification of remediation status.

These are source-review observations, not results from running the deployed application.

Additional findings from the source audit
The current admin question editor has several gaps relevant to your question-bank design:

Descriptive answers can be lost on save. The form converts every non-multiple-select answer with Number(...). A written answer becomes NaN, which JSON serializes as null.

Topic selection can cross chapter boundaries. The topic dropdown accepts a topic if its chapter matches or its subject matches. That can show topics belonging to a different chapter.

Subtopic classification is missing from this editor, although the backend schema supports subtopic_id.

Options have no persistent individual IDs in this form. They are edited as an indexed array of strings. That is insufficient for independently tracking an option's image, revision, or history across exam shifts.

Question and option formatting is limited. Question text supports LaTeX preview, but the option editor uses plain text inputs without image attachment or a formatting toolbar.

These are findings in the current source, not yet failures reproduced in a running deployment. I’m including their exact code locations and proposed fixes in the audit report.

Full Trstprep audit report ready
Source audit completed Live testing pending

Open the complete Trstprep audit report

The report contains:

21 prioritized findings, each with code references, proposed fixes, dependencies, and acceptance tests.

An inventory of 70 frontend pages, 51 admin page components, and 118 backend route files examined.

A proposed relational model for exam years, stages, test series, questions, options, and images.

A testing plan for forms, navigation, access controls, publishing, and 2027 rollover.

Highest-priority fixes
Priority

Area

Issue

P0 provisional

Tests

Assigning sections can overwrite another test’s section ownership

P0 provisional

Quizzes

A question can be silently reassigned from one quiz to another

P1

Live exams

Alternative question endpoint lacks the main live-test schedule checks

P1

Question bank

Descriptive answers can become null when saved

P1

Curriculum

Subtopics are submitted to the topics endpoint

P1

Classification

Topic dropdown can include topics from the wrong chapter

P1

Publishing

Empty tests can be published; bulk publishing bypasses some checks

P1

Frontend

Exam pages contain fixed 2026 references that affect 2027 rollout

The live-test information exposure findings are potential security risks, not confirmed exploitation. They need controlled testing.

Recommended implementation sequence
Protect existing data: Fix section/question ownership and add database transactions.

Secure test access: Unify publish validation, schedule checks, and explanation permissions across endpoints.

Repair admin forms: Fix descriptive answers, taxonomy fields, subtopics, and question-option handling.

Normalize the relational model: Establish question occurrences, stable option IDs, exam date/shift provenance, and media references.

Prepare for 2027: Make the year selector and series creation dependent on exam-cycle records.

Run integration and browser tests: Verify every navigation destination, nested page, add/edit form, and publish flow.

What remains unverified
This was a comprehensive source-level audit, not a claim that all production pages passed testing. The local folder available in this session did not contain a checkout of Trstprep. Consequently, I could not run builds, database migrations, browser E2E tests, or inspect live deployment behavior.

The report preserves those limitations and marks findings requiring verification accordingly. No repository code or existing Space tracker issues were changed during this audit.

My recommendation: Begin with the two provisional P0 data-integrity issues, then the live-test access paths and question editor. Those have the greatest potential impact on Trstprep's reliability as you add more exam series and previous-year papers.

Can it keep list of issues on trstprep
Yes. ChatGPT Space can maintain a permanent, organized issue tracker for Trstprep, including bugs, missing features, improvements, and technical debt.

We can create a page called Trstprep — Issues & Improvements and keep updating it as we inspect the repository.

Example issue tracker
ID

Issue

Priority

Status

TRST-001

Test categories not properly scoped to series and stage

P1

Open

TRST-002

Question links may become inconsistent when moved between tests

P1

Open

TRST-003

Question-bank duplicate and variant relationships

P2

Planned

TRST-004

Cross-subject question classification

P2

Planned

TRST-005

Rich-text and mathematical question editing

P2

Under review

Illustrative entries based on our earlier audit and design discussions; these statuses are not a fresh verification of the live repository.

Each issue can contain
Unique issue ID and title

Affected admin page or feature

Detailed problem and reproduction steps

Relevant source-code files

Severity and priority

Proposed solution

Dependencies on other issues

Implementation status

Verification and testing results

Links to GitHub issues or pull requests

How it would work
Find an issue: Add it to the Space tracker.

Investigate: Attach evidence, code references, and root cause.

Implement: Mark it In Progress.

Verify: Record test results and change it to Resolved.

Discover a regression: Reopen the existing issue, preserving its history.

We can also organize separate pages for:

Admin Panel 3 — Exams & Categories

Admin Panel 4 — Assessments

Admin Panel 5 — Study Materials

Question Bank & Classification

Backend & Database

Frontend & Mobile

Security & Performance

Important limitation: Space can maintain the tracker, but it won't automatically detect every GitHub code change or confirm an issue is fixed. We would need to run audits or configure a supported recurring workflow for updates.

My recommendation
Use Space as Trstprep's central issue register and GitHub Issues for code-level implementation tracking. Link the two using the same issue IDs.

That gives us one place to see what is broken, what needs improvement, what is being worked on, and what has been verified.

Ready to organize the audit?

Create a Trstprep Space issue tracker using all issues discovered in our previous admin navigation 3, 4, 5 and question-bank audits. Organize them by module, priority, dependencies, status and proposed fix. Preserve unverified findings as needing verification.
Created successfully
I've created your Trstprep Space and populated it with a permanent issue tracker containing 73 issues and proposed improvements from our previous audits.

Trstprep Issues and Improvements Tracker

Updated 29 November 2026
73
Tracked items
5
Issue groups
2
Potential P0s
Issues organized by module
Module

Issues

3 — Exams & Categories

11

4 — Assessments

20

5 — Study Materials

12

Question Bank, Classification & Media

20

Security, Reliability & Infrastructure

10

Total

73

Every issue includes:

Unique ID (TRST-001 through TRST-073)

Priority

Verification/implementation status

Problem description

Proposed fix

Dependencies on other issues

I've also included source-code references, acceptance criteria, and a verification checklist.

What needs attention first?
The tracker highlights two provisional P0 risks:

TRST-016: Test sections potentially being reassigned between tests.

TRST-024: Quiz-question relationships potentially being overwritten.

Both are explicitly marked Needs verification. Earlier findings have not been presented as newly confirmed bugs.

The tracker also covers the question-bank architecture we discussed, including unique question/option IDs, repeated questions, cross-subject classifications, rich editing, and local/cloud image storage.

Your Space
Trstprep — Development Documentation
Trstprep Issues and Improvements Tracker
Next priority: Verify the existing P0/P1 findings against the latest repository, then update the tracker with confirmed defects, resolved issues, and their associated fixes. No source code was changed during this setup.

I want you to launch audit on frontend, backend, admin panels all pages
Trstprep full-application audit — started
Read-only source audit in progress
I'm auditing the current GitHub master revision of premchadda/2.1, at commit fdb9f35 dated 14 November 2026.

The repository inventory contains:

Application

Source files inventoried

Frontend

355

Backend

616

Admin panel

217

Total

1,188

These counts cover the three application directories, not the entire monorepo.

The frontend route configuration contains approximately 96 route declarations, including aliases. The admin navigation configuration contains 47 page destinations.

Local-folder limitation: the local execution folder is empty of project source files, so this audit is currently using the connected GitHub repository. I won't claim to have tested the Windows/local version.

Initial findings
The backend has centralized admin authentication, CSRF checks and permission middleware. Their presence is confirmed, but their effectiveness still needs verification.

The test-saving code contains statements that reassign test_sections.test_id. Section ownership and cross-test protection are a priority for further inspection.

The quiz-association code updates questions.quiz_id, suggesting that question reuse across multiple quizzes needs closer examination.

Some recently added admin form tests reproduce field-mapping logic using test fixtures. Those tests alone do not establish that the real form, API and database work correctly together.

The repository's own AGENTS.md flags historical credential and personal-data exposure. This is a security-review priority; the document's claims still require verification of remediation status.

These are source-review observations, not results from running the deployed application.

Additional findings from the source audit
The current admin question editor has several gaps relevant to your question-bank design:

Descriptive answers can be lost on save. The form converts every non-multiple-select answer with Number(...). A written answer becomes NaN, which JSON serializes as null.

Topic selection can cross chapter boundaries. The topic dropdown accepts a topic if its chapter matches or its subject matches. That can show topics belonging to a different chapter.

Subtopic classification is missing from this editor, although the backend schema supports subtopic_id.

Options have no persistent individual IDs in this form. They are edited as an indexed array of strings. That is insufficient for independently tracking an option's image, revision, or history across exam shifts.

Question and option formatting is limited. Question text supports LaTeX preview, but the option editor uses plain text inputs without image attachment or a formatting toolbar.

These are findings in the current source, not yet failures reproduced in a running deployment. I’m including their exact code locations and proposed fixes in the audit report.

Full Trstprep audit report ready
Source audit completed Live testing pending

Open the complete Trstprep audit report

The report contains:

21 prioritized findings, each with code references, proposed fixes, dependencies, and acceptance tests.

An inventory of 70 frontend pages, 51 admin page components, and 118 backend route files examined.

A proposed relational model for exam years, stages, test series, questions, options, and images.

A testing plan for forms, navigation, access controls, publishing, and 2027 rollover.

Highest-priority fixes
Priority

Area

Issue

P0 provisional

Tests

Assigning sections can overwrite another test’s section ownership

P0 provisional

Quizzes

A question can be silently reassigned from one quiz to another

P1

Live exams

Alternative question endpoint lacks the main live-test schedule checks

P1

Question bank

Descriptive answers can become null when saved

P1

Curriculum

Subtopics are submitted to the topics endpoint

P1

Classification

Topic dropdown can include topics from the wrong chapter

P1

Publishing

Empty tests can be published; bulk publishing bypasses some checks

P1

Frontend

Exam pages contain fixed 2026 references that affect 2027 rollout

The live-test information exposure findings are potential security risks, not confirmed exploitation. They need controlled testing.

Recommended implementation sequence
Protect existing data: Fix section/question ownership and add database transactions.

Secure test access: Unify publish validation, schedule checks, and explanation permissions across endpoints.

Repair admin forms: Fix descriptive answers, taxonomy fields, subtopics, and question-option handling.

Normalize the relational model: Establish question occurrences, stable option IDs, exam date/shift provenance, and media references.

Prepare for 2027: Make the year selector and series creation dependent on exam-cycle records.

Run integration and browser tests: Verify every navigation destination, nested page, add/edit form, and publish flow.

What remains unverified
This was a comprehensive source-level audit, not a claim that all production pages passed testing. The local folder available in this session did not contain a checkout of Trstprep. Consequently, I could not run builds, database migrations, browser E2E tests, or inspect live deployment behavior.

The report preserves those limitations and marks findings requiring verification accordingly. No repository code or existing Space tracker issues were changed during this audit.

My recommendation: Begin with the two provisional P0 data-integrity issues, then the live-test access paths and question editor. Those have the greatest potential impact on Trstprep's reliability as you add more exam series and previous-year papers.

I checked the live GitHub repository: [premchadda/2.1](https://github.com/premchadda/2.1?utm_source=chatgpt.com), on its default `master` branch.

The current Trstprep admin panel uses:

- **11 navigation categories**
- **44 sidebar navigation items**
- React 18, Vite, Tailwind CSS and React Router
- A separate admin application in `apps/admin-panel/`

The navigation is defined in [adminNavConfig.js](https://github.com/premchadda/2.1/blob/master/apps/admin-panel/src/shared/config/adminNavConfig.js?utm_source=chatgpt.com), while actual page routes are registered in [App.jsx](https://github.com/premchadda/2.1/blob/master/apps/admin-panel/src/App.jsx?utm_source=chatgpt.com).

All 44 configured sidebar destinations have corresponding routes in `App.jsx`. This confirms route registration, but does not establish whether every page is fully functional.

## **Complete admin navigation map — current repository**

All paths below start with `/admin`. The table reflects the exact sidebar categories and page names in the repository.

| #   | Navigation category          | Items  | Routes                                                                                                                                                                                    |
| --- | ---------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Dashboard                    | 1      | Dashboard — `/`                                                                                                                                                                           |
| 2   | Analytics & Insights         | 3      | Analytics Dashboard — `/analytics`Leaderboards & Results — `/leaderboards`Deep Analytics — `/deep-analytics`                                                                              |
| 3   | Exams & Categories           | 6      | Exam Categories — `/exam-categories`Exam Manager — `/exam-info`Stages — `/stages`Test Categories — `/categories`Sections — `/sections`Tag Configs — `/tag-configs`                        |
| 4   | Assessments                  | 6      | Test Series — `/test-series`Tests — `/tests`Questions — `/questions`Quizzes — `/quizzes`Practice Questions — `/practice-questions`Test Results — `/results`                               |
| 5   | Study Materials              | 5      | Study Materials — `/study-materials`Subject Hierarchy — `/subject-hierarchy`Current Affairs — `/current-affairs`Blog & Articles — `/blogs`Content Manager — `/content-management`         |
| 6   | Notifications & Comms        | 4      | Email Templates — `/email-templates`Notifications — `/notifications`Banners — `/banners`FAQ Manager — `/faqs`                                                                             |
| 7   | Subscriptions & Monetization | 4      | Subscription Plans — `/subscription-plans`Coupons — `/coupons`Promotions — `/promotions`Payments — `/payments`                                                                            |
| 8   | Moderation                   | 1      | Content Moderation — `/moderation`                                                                                                                                                        |
| 9   | Users & Enrollments          | 4      | Users & Permissions — `/users`Enrollments — `/enrollments`Active Sessions — `/sessions`Two-Factor Auth — `/two-factor`                                                                    |
| 10  | Audit & Compliance           | 6      | Audit Trail — `/audit-trail`Activity Logs — `/activity-log`Live Test Monitor — `/live-monitor`Live Proctoring — `/live-proctoring`System Health — `/system-health`Terminal Logs — `/logs` |
| 11  | System & Settings            | 4      | Recycle Bin — `/recycle-bin`Backups — `/backups`Settings — `/settings`Navigation — `/navigation`                                                                                          |
|     | **Total**                    | **44** |                                                                                                                                                                                           |

## **Findings from the code**

Sidebar navigation

Configured

44 navigation destinations

Routes found

Permission-based visibility

Present

Manage / Reports toggle

Not implemented

Single shared navigation config

Duplicated

Important observations:

1. The sidebar currently displays categories as expandable groups and filters destinations according to administrator permissions.
2. The admin-panel and learner-frontend directories each contain a copy of `adminNavConfig.js`. They differ, which could cause inconsistencies.
3. The navigation comment still says eight categories even though the configuration has eleven.
4. Subjects, Topics and Curriculum have redirect routes into Study Materials rather than independent sidebar destinations.
5. Dedicated PYP management and Live Tests management are not listed in the current sidebar, although related test-monitoring and assessment features exist.
6. Our previously discussed **Manage / Reports** navigation switch is not present in the inspected `AdminLayout.jsx`.

## **My recommendation**

For the next version, I'd consolidate the 11 categories into this cleaner navigation structure:

### **TRSTPREP ADMIN**

Proposed structure

Manage

Reports

Dashboard

Exams & Assessment

Exam Categories · Exams · Stages · Test Categories · Sections · Test Series · Tests · Questions · Quizzes · Practice · PYP

Learning Content

Curriculum · Subjects · Chapters · Topics · Study Materials · Current Affairs · Blogs · Media · Tags

Users & Operations

Users · Roles · Enrollments · Sessions · Moderation · Live Monitoring

Communication & Engagement

Notifications · Email Templates · Banners · FAQs

Monetization & Payments

Subscriptions · Coupons · Promotions · Payments

System & Security

Settings · Permissions · Audit · Logs · Backups · Navigation

The Reports tab would contain Analytics Dashboard, Deep Analytics, Test Results, Leaderboards, Activity Reports and Revenue Reports. This is a proposed regrouping; those are not all separate pages today.

**Bottom line:** The existing admin panel already has a substantial navigation structure. I recommend preserving its working routes while reorganizing the sidebar, centralizing its configuration and adding dedicated assessment workflows where needed. No code changes have been made yet.

Trstprep Admin — Core Modules Dependency & Reliability Audit

Repository: premchadda/2.1 · master
Static code audit

You're right to focus on navigation categories 3, 4 and 5. These are the core of Trstprep's educational content and assessment system.

I examined all 17 sidebar screens, their supporting React components, API calls, backend route handlers, and available tests.

1. How the three modules depend on each other
   #chatgpt-mermaid-_r_21q_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_21q_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_21q_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_21q_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-_r_21q_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-_r_21q_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_21q_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_21q_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_21q_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_21q_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_21q_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_21q_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_21q_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_21q_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_21q_ p{margin:0;}#chatgpt-mermaid-_r_21q_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_21q_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_21q_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_21q_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-_r_21q_ .label text,#chatgpt-mermaid-_r_21q_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_21q_ .node rect,#chatgpt-mermaid-_r_21q_ .node circle,#chatgpt-mermaid-_r_21q_ .node ellipse,#chatgpt-mermaid-_r_21q_ .node polygon,#chatgpt-mermaid-_r_21q_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-_r_21q_ .rough-node .label text,#chatgpt-mermaid-_r_21q_ .node .label text,#chatgpt-mermaid-_r_21q_ .image-shape .label,#chatgpt-mermaid-_r_21q_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-_r_21q_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-_r_21q_ .rough-node .label,#chatgpt-mermaid-_r_21q_ .node .label,#chatgpt-mermaid-_r_21q_ .image-shape .label,#chatgpt-mermaid-_r_21q_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-_r_21q_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-_r_21q_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_21q_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-_r_21q_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-_r_21q_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-_r_21q_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_21q_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-_r_21q_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_21q_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-_r_21q_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_21q_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_21q_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_21q_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-_r_21q_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_21q_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-_r_21q_ .icon-shape,#chatgpt-mermaid-_r_21q_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_21q_ .icon-shape p,#chatgpt-mermaid-_r_21q_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-_r_21q_ .icon-shape .label rect,#chatgpt-mermaid-_r_21q_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_21q_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-_r_21q_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-_r_21q_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-_r_21q_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_21q_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_21q_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_21q_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_21q_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_21q_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_21q_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_21q_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_21q_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-_r_21q_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_21q_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_21q_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_21q_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_21q_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_21q_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_21q_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_21q_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_21q_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_21q_ .node tspan[font-weight="normal"],#chatgpt-mermaid-_r_21q_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-_r_21q_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-_r_21q_ .node rect,#chatgpt-mermaid-_r_21q_ .node circle,#chatgpt-mermaid-_r_21q_ .node ellipse,#chatgpt-mermaid-_r_21q_ .node polygon,#chatgpt-mermaid-_r_21q_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_21q_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-_r_21q_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-_r_21q_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-_r_21q_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_21q_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}3. Exams & Categories5. Study Materials4. AssessmentsStudent Test & PracticeResults & AnalyticsExam, stage, category, sectionSubjects, chapters, topicsTests, questions, quizzesNotes, PDFs, videosPerformance feedback

An important detail: the diagram represents the intended information flow. The repository does not yet enforce every relationship through one consistent database model.
Example: SSC CGL

1. Exam configuration

   SSC → SSC CGL → Tier-II → Paper-I → Section-I

2. Learning curriculum

   Mathematics → Algebra → Quadratic Equations

3. Assessment configuration

   Test Series → Full Mock Test 01 → Section-I → Mathematics questions

4. Student delivery

   Attempt Test → Submit Answers → Evaluate → Result → Topic-wise Analysis

These three modules should share references to the same exam, stage, subject and topic records. 2. Initial reliability findings 3. Exams & Categories
Some integrity risks

4. Assessments
   Publishing/linking risks
5. Study Materials
   Model consistency risks

These are code-review findings, not failure rates from production testing.

Three particularly important observations:

1. Publishing validation is inconsistent. The dedicated /tests/:id/publish endpoint permits tests with zero questions, while the separate lifecycle endpoint requires questions, marks and duration before publication.
2. Question relationships need stronger guarantees. The code supports a test_questions association table, but some counting and publishing logic reads only questions.test_id. Synchronization errors are also logged without necessarily failing the operation.
3. The learning taxonomy has overlapping models. The subjects and studyMaterials collections coexist, and the Question Manager does not consistently submit canonical subject/chapter/topic IDs.
   The first two affect test integrity; the third affects curriculum accuracy, topic-wise analysis and future AI-based adaptive practice.
4. Exams & Categories — detailed audit
   This module defines where every test belongs.
   Admin page How it works Dependencies Assessment
   Exam Categories Creates and manages SSC, Railway, Banking, etc. Exams, Test Series Caution
   Exam Manager Creates examinations and stores exam details, syllabus and eligibility Exam Categories Implemented
   Stages Configures Tier-I, Tier-II, CBT-I, CBT-II and links them to exams and series Exams, Test Series, Tests Implemented
   Test Categories Manages nested test categories and their series relationships Stages, Test Series Audited
   Sections Manages test sections, timing, aliases and scoped configurations Stages, Series, Tests, Questions Test coverage
   Tag Configs Configures reusable tags Content and search Implemented

The badges refer to source implementation and available test coverage—not production certification.
Important findings
Exam categories use two different identifiers.

The database contains a numeric primary key and a category business identifier such as ssc. The November 10 audit found that editing a category could overwrite the business identifier. The current code contains fixes, backed by contract tests.

This identifier is important because other records depend on it.

Stage deletion has a useful safeguard.

The backend checks for tests linked through the stage ID or legacy tier name before permitting deletion.

Category deletion remains a concern.

The exam-category deletion handler attempts to mark dependent test series as orphaned. However, if that operation fails, it logs a warning and can continue deleting the category.

I recommend making that operation atomic: either the category and its relationships are updated successfully together, or nothing changes.

Source: admin-categories.js

4. Assessments — detailed audit
   This is the most important module for running Trstprep as a test-preparation platform.
   Admin page Implemented workflow Dependencies
   Test Series Create, edit, classify, activate, pin and price series Exam, Stage, Categories
   Tests Create, edit, bulk import, publish, unpublish, duplicate and archive tests Series, Stage, Sections
   Questions Create/edit questions, import in bulk, review, manage versions and associate with tests Tests, Subjects, Topics, Sections
   Quizzes Create quizzes, select questions, import and request AI-generated questions Subjects, Chapters, Topics
   Practice Questions Manage practice questions and their classification Subjects, Chapters, Topics
   Test Results Retrieve attempts, inspect scores and export results Tests, Questions, Student Attempts

What works structurally
The code supports:

- Separate test-series and test records.
- Exam and stage filtering.
- Test categories and subcategories.
- Section configuration and sectional timing.
- Bulk question and test imports.
- Question review workflows.
- Test publication states.
- Test-question relationships.
- Results and attempt inspection.
  What needs correction
  P0
  Two publication paths enforce different rules

The lifecycle endpoint checks publication prerequisites, whereas the dedicated publish endpoint allows zero-question tests and does not enforce the same state-transition rules.
P0
Question association can fail without failing the operation

The syncTestQuestionsJunction helper catches database errors and logs a warning. A question operation may therefore succeed even when its association is not saved.
P1
Question-count calculation is inconsistent

Some counts use questions.test_id, although tests can also reference questions through test_questions. This can produce inconsistent counts when questions are linked through the junction table.
P1
Test-series deletion is not fully atomic

The code attempts to flag orphaned tests before deleting their series. A failure in orphan marking does not necessarily stop the series deletion.

Sources: admin-tests.js · admin-questions.js

My recommendation is to establish one authoritative test-publishing service, with one consistent validation contract regardless of which admin action invokes it.

5. Study Materials — detailed audit
   Admin page How it works Dependencies
   Study Materials Central hub with Subjects, Topics, Curriculum Builder and Subject Relations tabs Curriculum tables
   Subject Hierarchy Tree explorer and editor for subject/chapter/topic relationships Subjects, Chapters, Topics
   Current Affairs Create, edit and maintain current-affairs content Content records
   Blog & Articles Manage article categories and publish content Blog API
   Content Manager Manage videos, PDFs, notes and topic-test links Study Materials, Chapters, Topics, Assets

What I found
The Study Materials hub contains four functioning UI entry points:

1. Subjects
2. Topics
3. Curriculum Builder
4. Subject Relations
   The Curriculum Builder goes beyond a simple subject/chapter/topic model. It supports additional hierarchy levels, including subject parts, units and subtopics.

However, there is an architectural issue: subjects and studyMaterials are separate collections.

This isn't automatically wrong. Academic subjects and content collections may legitimately be different entities. The problem is that their roles and cross-references need to be explicitly defined, especially when questions and study resources refer to the same subject.

There are also overlapping editing interfaces for subjects, chapters and topics.

Specific reliability issue: the optimized curriculum GET handler can fall back to an unfiltered collection read after a database-query failure. That could return records outside the requested chapter or subject scope.

Source: admin-dynamic-content.js

6. Dependency integrity — what happens when something changes?
   Change Downstream effect Required safeguard
   Rename an exam category's business identifier Exam and series references may no longer match Immutable key or coordinated migration
   Delete an exam category Dependent series may become orphaned Transactional delete/reassignment
   Delete a stage Associated tests are affected Existing deletion block plus relationship checks
   Delete a test category Category-series associations are removed Verify cascade and recovery
   Delete a test series Tests can become orphaned Atomic reassignment or soft-delete
   Delete a subject/topic Questions and learning content may lose classification Referential-integrity checks
   Publish a test Students can access an assessment Unified publication validation
   Link a question to a test Question counts and delivery should update Transactional association and count synchronization
7. Recommended correction priority
   Priority Work Why
   P0 Unify test publication and prerequisite validation Prevent incomplete assessments from becoming available
   P0 Make question-test linking transactional Prevent missing or inconsistent questions
   P1 Standardize question-count queries Keep test counts, results and publishing consistent
   P1 Strengthen delete/reassignment transactions Prevent orphaned records
   P1 Define canonical curriculum IDs and relationships Reliable practice, analytics and AI recommendations
   P1 Define responsibilities of subjects versus studyMaterials Avoid conflicting content ownership
   P2 Consolidate duplicate editing interfaces Simpler maintenance
   P2 Add full end-to-end integration tests Verify actual admin-to-student behavior
8. Acceptance tests before production use
   Production-readiness checklist
   0/10 verified

[ ] Create SSC → SSC CGL → Tier-II and verify all references
[ ] Create a test category, series and test with valid relationships
[ ] Configure sectional timing and confirm the test receives correct sections
[ ] Add questions from the bank and confirm identical counts across admin and learner APIs
[ ] Prevent publishing an incomplete test through every endpoint
[ ] Publish a complete test and verify student attempt and scoring
[ ] Link a study topic to questions, practice and learning resources
[ ] Delete/reassign a referenced category, stage or series without leaving inconsistent records
[ ] Import bulk content and verify rollback/partial-failure reporting
[ ] Verify authorized and unauthorized admin roles across all three modules
Copy checklistCheck items only after independently verifying them. The checklist starts unchecked because these acceptance tests were not executed during this audit.
Final assessment
The codebase has a substantial implementation of all three core modules, but I would not yet call their cross-module data integrity production-proven.

The available tests are encouraging: the repository contains category contract tests, section-scoping tests, route-registration tests and lifecycle tests. But those don't replace testing the complete workflow against a real database.

The highest-value next step is a focused integration test covering the complete chain:

Exam → Stage → Test Series → Test → Sections → Questions → Student Attempt → Result, with subject and topic relationships included.

Once that passes consistently—including failure and deletion scenarios—we'll have much stronger evidence that categories 3, 4 and 5 work reliably together.

No repository changes were made during this audit.

Trstprep Admin — Subpages & Edit Forms Audit
I inspected the current master source in premchadda/2.1, concentrating on:

- 3 — Exams & Categories: six sidebar pages and their internal tabs/forms.
- 4 — Assessments: six pages, including the test and question editors.
- 5 — Study Materials: five pages, including the curriculum builder and content editor.
  Sidebar pages inspected
  17 / 17

Additional editor/support components inspected
11

Save-flow verification
Static code review

Most important findings
P0
Content Manager's topic filter does not work as intended

The frontend sends topicId to the videos, PDFs and topic-tests listing endpoints. Those backend handlers only apply study-material and chapter filters, and the frontend does not subsequently filter by topic.

Selecting a topic can therefore display content from other topics in the same chapter.

P0
Content Manager uses an incorrect shared edit payload

The same edit handler sends title, description, studyMaterialId, chapterId and topicId for videos, PDFs, study-material records and topic-test associations.

Those resource types have different fields. In particular, topic-test associations use testId and testType. Their edit form does not properly expose or save those relationships.

P1
A quiz can be published with no questions

The Quiz Manager checks for a title, but does not require attached questions before saving with active status. The matching create endpoint also only checks for a title.

P1
Tests can be created without a stage

The Test Form derives its stage from the current filter/context. There is no equivalent independent stage selector in the modal, and the backend treats stageId as optional.

These are source-confirmed contract or logic weaknesses. I have not submitted forms against a live database, so the precise runtime errors still need reproduction. 3. Exams & Categories — subpages and forms
Page Internal subpages / tabs Create/Edit form fields Audit
Exam Categories Category listing ID, Label, Icon, Slug, Display Order, Active Mostly aligned
Exam Manager Basic, Details, Eligibility, Dates, Process Exam ID, Category, Title, Series ID, Year, Description, Eligibility, Age Limit, Dates, Syllabus ID validation
Stages All Stages, Exam Relations, Test Series Relations Name, Slug, Description, Icon, Order, Active; exam/category relationships Mostly aligned
Test Categories Category Tree, Test Series Relations, Child Relations, Test Series List, Import/Export, API Docs Name, Slug, Parent, Exam Category, Stages, Display Order, Icon, Active, Description Bulk import
Sections All Sections, Linking, Exam Presets Basic Config and Linking form tabs; timing, marks, questions, instructions, exam/stage/series/test references Field mismatch
Tag Configs Listing, filtering, preset seeding Label, Description, Icon, Color, Route, Order, Filter Key/Value, Active Mostly aligned

Category 3: specific issues
A. Exam Manager — Test Series ID

The editor exposes an optional free-text Test Series ID field. The backend parses the supplied value with parseInt.

A public identifier such as ser_... is therefore not handled correctly by that conversion. The form should use a validated selector or remove this field if the intended relationship is one exam to many test series.

B. Sections — Exam Category field

The section form submits exam_category_id, but the backend section INSERT/UPDATE contract does not persist that field directly.

The UI needs to clarify whether Exam Category is only a filtering context or a stored association. If it is meant to be stored, the backend contract needs updating.

C. Test Categories — JSON hierarchy import

Categories can be created sequentially during import. A failure partway through can leave a partially imported hierarchy.

A preflight validation, transactional import and import-result summary would make this safer.

Source: ExamInfoManager.jsx · SectionsManager.jsx

4. Assessments — subpages and forms
   Page Internal views Create/Edit form fields Audit
   Test Series Series listing, stage relations, bulk actions Title, Slug, Category, Exam, Difficulty, Price, Stages, Description, Tags, Pro, Active, Pinned Mostly aligned
   Tests Hierarchy filters, test editor, section picker, exam presets, bulk import Series, Title, Slug, Category/Subcategory, Duration, Negative Marking, Difficulty, Sections, Access, Live Schedule, Tags Stage/publication
   Questions Hierarchical drilldown, previews, editor, version history, bulk import Content, Options, Metadata tabs; bilingual text, answer, explanation, subject, chapter, topic, passage, scoring Canonical IDs
   Quizzes Basic, Questions, Settings; AI Builder, Question Picker, Bulk Import Title, Subject, Chapter, Topic, Duration, Marks, Difficulty, Instructions, Shuffling, Access, Questions Validation
   Practice Questions English, Hindi, Scoring & Socratic AI; AI generation, bulk import Bilingual questions/options/explanations, image, answer, subject, topic, difficulty, marks, hints, tags Stronger validation
   Test Results Results listing, attempt details, export Read-only; user, test, score, percentage, rank, time and date No edit form expected

Category 4: additional findings
A. Test Form and publication

The test editor includes automatic question/marks displays, while the save payload does not consistently provide those totals as authoritative values. Combined with the two different backend publication paths identified earlier, this needs one shared rule for calculating and validating totals.

The Test Form should explicitly show its resolved exam, stage, paper and section relationships before saving.

B. Question Editor and Quiz Editor use names rather than consistently using IDs

The quiz form saves subject and chapter names, and the topic is free text. The Question Manager also sends textual subject/chapter/topic fields.

That is workable for display, but weak for exact topic-wise analytics. A topic rename could leave older questions classified under the previous text.

C. AI Quiz Builder — marks can disagree with generated question count

The AI builder requests a chosen number of questions, but can receive fewer. It uses the requested number to calculate total marks while using the returned number for total questions.

Example: request 15 questions, receive 10. The generated quiz can report 10 questions while retaining marks calculated for 15.

D. Quiz question picker — possible type error

The question picker calls .toLowerCase() on a subject value without first ensuring it is a string. A question with a numeric-only subject_id and no text subject could break that filtering path.

E. Practice Question Form has useful validation

It checks required question text and subject, image URL format, minimum MCQ options, and selection of a correct answer. This is a stronger starting point and should be shared with the ordinary Question Editor where appropriate.

Sources: TestsManager.jsx · QuizzesManager.jsx

5. Study Materials — subpages and forms
   Page Internal views Create/Edit form fields Audit
   Study Materials Hub Subjects, Topics, Curriculum Builder, Subject Relations Subject name, slug, icon, theme, description, order, visibility Implemented
   Subject Hierarchy Tree explorer/editor, branch cloning, snapshot export Name, Slug, Parent, Description, Icon, Display Order, Active Overlapping editors
   Current Affairs Article listing, create/edit Title, Category, Date, Summary, Content, Tags, Important flag, Source Mostly aligned
   Blog & Articles Article listing, create/edit, publication status Title, Slug, Category, Status, Excerpt, Body, Author, Tags, Featured flag Missing image control
   Content Manager Videos, PDFs, Study Materials, Tests/Quizzes Resource-specific add forms; generic edit form Needs correction

Curriculum Builder subpages
The embedded Curriculum Builder has six views:

1. Subjects
2. Units
3. Chapters
4. Topics
5. Subtopics
6. Hierarchy View
   It also includes chapter-content views for videos, PDFs, notes and tests/quizzes.

The hierarchy supports add/edit/delete and ordering actions, but multiple admin screens can edit the same underlying taxonomy. They should eventually share common form components and validation rules.
Content Manager — form-by-form analysis
Content type Add form Edit form
Videos Title, URL/upload, thumbnail, duration, location, Pro, encryption settings Metadata and location; lacks normal video-URL editing
PDFs Title, URL/upload, pages, file size, location, Pro Metadata and location; lacks normal PDF-URL editing
Study Materials Title, name, slug, description, icon, order Generic metadata fields; not a full lesson editor
Tests/Quizzes Choose existing test, study material, chapter, topic and test type Generic fields; does not properly edit test association

The Study Materials tab in Content Manager currently creates studyMaterials records. It does not provide a dedicated rich-text/Markdown lesson-authoring form. The name can therefore give an impression of more complete note editing than is implemented.

The Blog editor has another smaller mismatch: its state and save payload contain featured_image, but the form does not expose a corresponding field.

Source: ContentManagement.jsx · admin-content.js

Recommended implementation order
Order Correction Scope
1 Fix resource-specific edit forms and topic filtering Content Manager
2 Unify test and quiz publication validation Tests, Quizzes
3 Require/validate stage associations and expose them clearly in forms Tests, Stages
4 Standardize canonical subject, chapter and topic IDs Questions, Quizzes, Practice, Curriculum
5 Fix Exam Series ID handling and Section field persistence Exam Manager, Sections
6 Make category imports and relationship changes transactional Test Categories, Test Series
7 Build a proper lesson/notes editor Study Materials
8 Consolidate duplicated taxonomy forms Study Materials, Subject Hierarchy, Curriculum

My conclusion
The main admin functionality is present, but the forms have grown independently. That is the root problem: a screen may expose a field that the save handler ignores, or a shared form may submit fields inappropriate for a particular resource type.

I recommend keeping categories 3, 4 and 5 separate in navigation while sharing:

- One canonical exam/curriculum relationship model.
- Reusable selectors for Exam → Stage → Paper → Section → Subject → Topic.
- Reusable question validation.
- Resource-specific form schemas.
- Common draft/review/publish rules.
- End-to-end create → edit → reload → delete/restore tests.
  The immediate priority should be Content Manager edit forms and Test/Quiz publishing. Those are the clearest correctness weaknesses from this review.

Verification limitation: This audit inspected the repository source and backend contracts. It did not execute authenticated browser forms or database writes, so no runtime pass/fail certification is implied. No code was changed.

Trstprep admin audit — additional findings
I checked the current master branch of premchadda/2.1, focusing on how 3. Exams & Categories, 4. Assessments, and 5. Study Materials work together.

These are additional findings beyond the earlier audit. They are confirmed from the code paths; production database behavior still needs runtime verification.
High-priority issues

| Priority                                                                                         | Area                                                                                                                                                                           | Issue found                                                                                                  | Why it matters |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | -------------- |
|                                                                                                  |                                                                                                                                                                                |                                                                                                              |                |
| P0                                                                                               |                                                                                                                                                                                |                                                                                                              |                |
| 3 → 4                                                                                            | Saving a test can take sections away from another test. The API updates test_sections.test_id for every selected section ID without checking its current owner.                | One test’s exam pattern can silently change when an admin edits another test.                                |                |
| P0                                                                                               |                                                                                                                                                                                |                                                                                                              |                |
| 4                                                                                                | Saving a quiz can take questions away from another quiz. The API updates each question’s single quiz_id; it does not create a reusable quiz–question relationship.             | Editing or reusing questions in Quiz B can remove their direct association with Quiz A.                      |                |
| P0                                                                                               |                                                                                                                                                                                |                                                                                                              |                |
| 4                                                                                                | Quiz/question linking can fail while the API still reports success. The synchronization helper catches database errors and only logs a warning.                                | The admin sees “Quiz saved,” but its question list may be incomplete.                                        |                |
| P1                                                                                               |                                                                                                                                                                                |                                                                                                              |                |
| 3 → 4                                                                                            | Live tests are included in test-series totals. The series aggregation counts every active test without excluding is_live.                                                      | Series counts can contradict the intended rule that live tests should not be included in normal test totals. |                |
| P1                                                                                               |                                                                                                                                                                                |                                                                                                              |                |
| 5                                                                                                | The Subject Hierarchy subtopic form writes to /admin/topics, not /admin/subtopics. Its parent-topic fields are not accepted by the topics API.                                 | A newly created subtopic may become an unlinked topic instead of appearing beneath its parent.               |                |
| P1                                                                                               |                                                                                                                                                                                |                                                                                                              |                |
| 4                                                                                                | Moving a question between tests can leave the old relationship behind. Question edit adds/synchronizes the new test link but does not remove the previous test_questions link. | The same question can remain associated with the old test, with incorrect counts or ordering.                |                |
| Evidence: test save, quiz synchronization, series counting, subtopic edit form, question update. |                                                                                                                                                                                |                                                                                                              |                |

The common problem is that ownership and relationships are being updated as side effects of saving forms, often across multiple SQL statements without a transaction.
Further defects in the edit forms and listings
Priority Screen/API Additional finding
P0 Tests → Bulk actions Single and bulk unpublish behave differently. Single unpublish sets status=draft, isActive=true; bulk unpublish sets status=draft, is_active=false. The admin test list only fetches active records, so bulk-unpublished tests can disappear after refresh.
P1 Quiz → Duplicate The frontend sends the original quiz’s questionIds, but the duplication endpoint ignores the request body. If the original associations exist only through questions.quiz_id, the copy may be created without its questions.
P1 Content Management → Subject dropdown The component combines study_materials and subjects, then deduplicates using only the numeric ID. ID 1 from two different tables is treated as the same item. Selecting a subject can also supply the wrong type of ID to study-material filters.
P1 Sections → Linked filter The SQL appends A OR B OR C without enclosing parentheses alongside d.rn = 1. Operator precedence can bypass the deduplication condition and return duplicate or unrelated linked sections.
P1 Test Series → Delete Deletion marks linked tests as orphaned but does not change their published status. The public test-list query checks active/published status without filtering _orphaned, so orphaned published tests may remain discoverable.
P1 Test form relationships The backend checks whether a series and test category exist independently, but does not verify that they belong to the same exam/category hierarchy. Invalid combinations can be saved through direct API calls.
P2 Tests → List The API applies series/stage/category filters to the returned rows, but its total value counts all active tests, not the filtered set. Pagination totals can be misleading.
P2 Study Materials → Counts The field labeled topics is calculated from the number of chapters. The displayed topic count is therefore not a true topic count.

Sources: bulk status and listing, single unpublish, quiz duplication, subject merge, linked-section SQL, series deletion, public tests.
Performance and optimization opportunities
Most expensive path: Study Materials
High impact

The /admin/study-materials endpoint loads every material, then executes five additional database queries for each one.
Estimated query count from the route's visible database calls; not measured production timings.

07001.4K2.1K2.8K10 materials50 materials100 materials500 materials

Calculated from the current implementation: 1 listing query + 5 queries per material.
Priority Optimization Current behavior Recommended change
P1 Study-material counts Separate queries for chapters, videos, PDFs, topic tests and direct tests for every material. Use grouped SQL counts, pagination and one summary response.
P1 Test-series statistics Loads all series and aggregates a JSON object for every active test, then categorizes the JSON in JavaScript. Use PostgreSQL COUNT(*) FILTER (...) aggregates; exclude live tests from normal totals.
P1 Stage statistics Fetches all categories, tests and series, then calculates each stage’s counts in application memory. Calculate grouped counts in SQL, fetching only necessary IDs and counts.
P1 Quiz question picker Requests 200 questions, but the backend caps general queries at 100. The picker searches that limited local sample and displays at most 50 matches. Server-side search and paginated question selection.
P1 Tests list Fetches the first 1,000 tests by default and performs workspace pagination on that loaded array. Server-side filtering, sorting, pagination and accurate filtered totals.
P2 Content dropdown loading Even after loading /subjects-list, the UI also requests /study-materials and /subjects. Provide one typed, paginated subject catalog endpoint.
P2 Cache consistency Series totals are cached for 60 seconds and stage counts for 120 seconds, but changes to tests do not explicitly invalidate both derived summaries. Invalidate dependent counts when tests, questions, sections, series or categories change.
P2 Series ordering New-series creation fetches all series to calculate the maximum display order. Use a database aggregate or managed ordering mechanism.
P2 Question linking The API checks for an existing junction row, reads the maximum order, then inserts it in separate operations. Use a unique relationship constraint and atomic insert/upsert with safe ordering.

Sources: study-material queries, series aggregation, stage aggregation, question picker, question pagination limit.
How 3, 4 and 5 should depend on one another
#chatgpt-mermaid-_r_26e_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_26e_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_26e_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_26e_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-_r_26e_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-_r_26e_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_26e_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_26e_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_26e_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_26e_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_26e_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_26e_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_26e_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_26e_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_26e_ p{margin:0;}#chatgpt-mermaid-_r_26e_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_26e_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_26e_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_26e_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-_r_26e_ .label text,#chatgpt-mermaid-_r_26e_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_26e_ .node rect,#chatgpt-mermaid-_r_26e_ .node circle,#chatgpt-mermaid-_r_26e_ .node ellipse,#chatgpt-mermaid-_r_26e_ .node polygon,#chatgpt-mermaid-_r_26e_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-_r_26e_ .rough-node .label text,#chatgpt-mermaid-_r_26e_ .node .label text,#chatgpt-mermaid-_r_26e_ .image-shape .label,#chatgpt-mermaid-_r_26e_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-_r_26e_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-_r_26e_ .rough-node .label,#chatgpt-mermaid-_r_26e_ .node .label,#chatgpt-mermaid-_r_26e_ .image-shape .label,#chatgpt-mermaid-_r_26e_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-_r_26e_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-_r_26e_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_26e_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-_r_26e_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-_r_26e_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-_r_26e_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_26e_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-_r_26e_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_26e_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-_r_26e_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_26e_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_26e_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_26e_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-_r_26e_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_26e_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-_r_26e_ .icon-shape,#chatgpt-mermaid-_r_26e_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_26e_ .icon-shape p,#chatgpt-mermaid-_r_26e_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-_r_26e_ .icon-shape .label rect,#chatgpt-mermaid-_r_26e_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_26e_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-_r_26e_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-_r_26e_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-_r_26e_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_26e_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_26e_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_26e_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_26e_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_26e_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_26e_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_26e_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_26e_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-_r_26e_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_26e_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_26e_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_26e_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_26e_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_26e_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_26e_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_26e_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_26e_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_26e_ .node tspan[font-weight="normal"],#chatgpt-mermaid-_r_26e_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-_r_26e_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-_r_26e_ .node rect,#chatgpt-mermaid-_r_26e_ .node circle,#chatgpt-mermaid-_r_26e_ .node ellipse,#chatgpt-mermaid-_r_26e_ .node polygon,#chatgpt-mermaid-_r_26e_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_26e_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-_r_26e_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-_r_26e_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-_r_26e_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_26e_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}3. Exams & CategoriesExam, Stage and Series4. Tests and SectionsQuestions and Quizzes5. Subjects and CurriculumChapters, Topics and Resources

The most important design improvement is to establish one authoritative relationship for each connection.
Relationship Recommended rule
Exam → Series → Test A test must belong to a compatible series, stage and category. Validate this on the backend.
Test → Section A section template must be reusable without transferring another test’s section record.
Test → Question One consistent relationship and counting method should govern ordering, marks and publishing.
Quiz → Question Use a many-to-many association if questions can be reused across quizzes.
Subject → Chapter → Topic → Subtopic Use canonical IDs and distinct entity types; never merge unrelated tables by numeric ID alone.
Topic → Videos/PDFs/Tests Validate parent links and recalculate counts from actual linked content.

Recommended fix order

Phase 1 — Protect existing data
Do first

- Fix test-section reassignment.
- Fix quiz-question reassignment and duplication.
- Make relationship updates transactional.
- Correct single/bulk publish and unpublish consistency.
- Remove stale junction links when questions move.

Phase 2 — Repair cross-module relationships

- Fix subtopic forms and API routes.
- Separate subject IDs from study-material IDs.
- Validate exam/category/series/stage compatibility.
- Standardize question counts and exclude live tests from normal totals.
- Ensure orphaned published content is handled consistently.

Phase 3 — Improve speed and reliability

- Replace repeated counting queries with SQL aggregates.
- Add server-side pagination and search.
- Invalidate dependent caches after edits.
- Add database indexes based on actual query plans.
- Show explicit partial-save failures instead of success notifications.

Essential regression tests
These should pass before calling categories 3, 4 and 5 dependable.
Verification checklist
0/11 verified

[ ] Edit Test B using a section template already used by Test A; Test A remains unchanged.
[ ] Reuse one question in two quizzes; both quizzes retain the question after saving.
[ ] Duplicate a quiz; the new draft has the expected questions.
[ ] Move a question between tests; old links and counts are corrected.
[ ] Single and bulk unpublish both leave editable drafts and remove public visibility.
[ ] Delete a series with published tests; orphan handling and public visibility follow the same rule.
[ ] Create a subtopic, reload the hierarchy and edit it under the correct parent.
[ ] Use overlapping numeric IDs in subjects and study materials; dropdown entries remain distinct.
[ ] Check series totals with regular and live tests; counts follow the intended rules.
[ ] Simulate a database failure during linking; the entire save rolls back and reports failure.
[ ] Load hundreds of study materials; query count remains approximately constant rather than increasing fivefold per item.
Copy checklist

My assessment
Current code-level reliability
Needs hardening

The individual forms and endpoints are largely present, but the links between them are not yet reliable enough for unrestricted admin use. The highest risk is silent data misassociation during edits; the largest scaling concern is repeated counting and unbounded data loading.

This review used repository commit fdb9f35, the latest returned from master. It was a read-only source audit: I have not changed code or tested against a live production database. The table distinguishes confirmed code behavior from consequences that still need integration testing.

Recommended next implementation target: fix the section and question ownership paths first. Those carry the greatest risk of changing existing tests or quizzes when an admin merely edits another record.

For Trstprep, 3 (Exams & Categories), 4 (Assessments), and 5 (Study Materials) should work as one connected system.

My recommendation is to make 3 the structure, 5 the learning content, and 4 the testing system.

The most important rule: When 2027 arrives, Trstprep should create a new exam cycle without destroying, resetting, or unnecessarily duplicating 2026 data.

1. How the three admin modules should connect
2. Exams & Categories

Defines the exam, recruitment year, stages, series, exam pattern and test categories.

5. Study Materials

Subjects, units, chapters, topics, subtopics, notes, PDFs and videos.

4. Assessments

Tests, PYQs, live tests, sections, questions, quizzes and practice.

Study topics supply questions and learning resources to assessments. Both are filtered by the exam structure.

Example: SSC CGL 2027
Suppose an admin wants to prepare the SSC CGL Tier 1 course for 2027.
Module Admin creates/selects Example
3 Exam Category SSC
3 Exam SSC CGL
3 Exam Cycle SSC CGL 2027
3 Test Series SSC CGL 2027 Complete Test Series
3 Stage within Series Tier 1
3 Test Category Mock Tests → Full Mock
4 Test SSC CGL 2027 Full Mock 01
4 Sections Maths, Reasoning, English, General Awareness
5 Subject Mathematics
5 Chapter Algebra
5 Topic Quadratic Equations
5 Study Content Notes + Video + PDF
4 Questions Questions linked to Quadratic Equations
4 Practice Quadratic Equations Practice Quiz

All names and numbers in this example are illustrative, not claims about an announced SSC CGL 2027 exam pattern.

Now if a student opens Full Mock 01, the system gets:

1. Its exam pattern from module 3.
2. Its sections and questions from module 4.
3. The linked subjects/topics and learning resources from module 5.
   After finishing the test, the student could see weak topics such as Quadratic Equations and open the relevant notes, video or practice quiz directly.

That creates the connection you want between testing and learning.

2. What should happen when a new year arrives?
   There are actually three different dates Trstprep must understand:
   Field Meaning Example
   Recruitment/exam cycle The year to which the examination belongs SSC CGL 2026
   Conducted date The actual date on which a paper was held February 2027
   Trstprep preparation cycle The series a student is preparing through SSC CGL 2027

This distinction is essential.

If an SSC CGL 2026 paper is conducted in February 2027, it remains a 2026 exam-cycle paper, even though it was physically held in 2027.

Trstprep should not automatically rename that paper as a 2027 PYQ.
2026 → 2027 rollover
#chatgpt-mermaid-_r_28j_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_28j_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_28j_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_28j_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-_r_28j_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28j_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_28j_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_28j_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_28j_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_28j_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_28j_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_28j_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28j_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28j_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_28j_ p{margin:0;}#chatgpt-mermaid-_r_28j_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28j_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28j_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28j_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-_r_28j_ .label text,#chatgpt-mermaid-_r_28j_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28j_ .node rect,#chatgpt-mermaid-_r_28j_ .node circle,#chatgpt-mermaid-_r_28j_ .node ellipse,#chatgpt-mermaid-_r_28j_ .node polygon,#chatgpt-mermaid-_r_28j_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-_r_28j_ .rough-node .label text,#chatgpt-mermaid-_r_28j_ .node .label text,#chatgpt-mermaid-_r_28j_ .image-shape .label,#chatgpt-mermaid-_r_28j_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-_r_28j_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-_r_28j_ .rough-node .label,#chatgpt-mermaid-_r_28j_ .node .label,#chatgpt-mermaid-_r_28j_ .image-shape .label,#chatgpt-mermaid-_r_28j_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-_r_28j_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-_r_28j_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28j_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28j_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-_r_28j_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-_r_28j_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_28j_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-_r_28j_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_28j_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-_r_28j_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_28j_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28j_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28j_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-_r_28j_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28j_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-_r_28j_ .icon-shape,#chatgpt-mermaid-_r_28j_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_28j_ .icon-shape p,#chatgpt-mermaid-_r_28j_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-_r_28j_ .icon-shape .label rect,#chatgpt-mermaid-_r_28j_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_28j_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-_r_28j_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-_r_28j_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-_r_28j_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_28j_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_28j_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_28j_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28j_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_28j_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_28j_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_28j_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28j_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-_r_28j_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_28j_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28j_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_28j_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_28j_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28j_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_28j_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28j_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_28j_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_28j_ .node tspan[font-weight="normal"],#chatgpt-mermaid-_r_28j_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-_r_28j_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-_r_28j_ .node rect,#chatgpt-mermaid-_r_28j_ .node circle,#chatgpt-mermaid-_r_28j_ .node ellipse,#chatgpt-mermaid-_r_28j_ .node polygon,#chatgpt-mermaid-_r_28j_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_28j_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-_r_28j_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-_r_28j_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-_r_28j_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28j_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}2026 Exam CycleCreate 2027 CycleCopy Structure and TemplatesReview 2027 Pattern andSyllabusCreate 2027 Draft TestsValidate and PublishPreserve 2026 Papers, Resultsand Attempts

Here is the behavior I recommend.
Item On creation of the 2027 cycle Reason
SSC CGL exam master Reuse It is the same exam.
2026 exam cycle Preserve Historic data must remain intact.
2027 exam cycle Create New recruitment year.
Stage templates Reuse Tier 1/Tier 2 concepts remain usable.
Stage instances inside 2027 series Create Each series should own its stage configuration.
Test categories Reuse Mock Tests, PYQs, Full Mock, Sectional, etc.
Exam pattern Review Do not assume the rules are unchanged.
2027 test series Create New preparation offering.
Questions Reuse selectively Avoid duplicate database records.
Existing notes and videos Reuse Most conceptual material remains relevant.
Updated syllabus topics Review Add, retire or revise when required.
Mock tests Create as drafts Publish only after quality checks.
PYQ papers Verify and import Only real previous-year papers should be labeled PYQ.
Student attempts and results Preserve Never reset learning history because the calendar changed.
Live tests Keep original schedule Do not copy expired schedules to 2027.

What happens specifically on 1 January 2027?
Nothing should automatically overwrite an exam or publish new tests just because the calendar changed.

The system can automatically:

- Create a January 2027 Current Affairs content bucket.
- Update calendar labels and date filters.
- Show an admin reminder to review upcoming exam cycles.
- Prepare a draft rollover proposal for 2027.
  But the switch to SSC CGL 2027 should require an admin-approved release. Different exams have different schedules, and two exam cycles may need to remain available simultaneously.

3. A practical example of what students will see
   Imagine the following hypothetical content distribution:
   SSC CGL 2027 — Tier 1 Series
   Published
   Illustrative counts

10
Mock Tests

5
PYQ Tests

2
Live Tests

Regular series total
15 tests

Live tests are displayed separately and excluded from the regular total, as required by your Trstprep design.
When the 2027 cycle becomes available:

- A student preparing for 2027 sees the 2027 test series.
- The 2026 series can remain accessible as an older series, according to subscription and archive rules.
- Actual 2026 papers can appear inside the 2027 PYQ section, retaining their original paper year and shift.
- A user who attempted a 2026 test retains the exact questions, scores, analytics and rank context from that attempt.
  Live tests and delayed solutions
  Your earlier rule should remain independent of the year rollover:
  #chatgpt-mermaid-_r_28t_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_28t_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_28t_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_28t_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-_r_28t_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28t_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_28t_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_28t_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_28t_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_28t_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_28t_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_28t_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28t_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28t_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_28t_ p{margin:0;}#chatgpt-mermaid-_r_28t_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28t_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28t_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28t_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-_r_28t_ .label text,#chatgpt-mermaid-_r_28t_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28t_ .node rect,#chatgpt-mermaid-_r_28t_ .node circle,#chatgpt-mermaid-_r_28t_ .node ellipse,#chatgpt-mermaid-_r_28t_ .node polygon,#chatgpt-mermaid-_r_28t_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-_r_28t_ .rough-node .label text,#chatgpt-mermaid-_r_28t_ .node .label text,#chatgpt-mermaid-_r_28t_ .image-shape .label,#chatgpt-mermaid-_r_28t_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-_r_28t_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-_r_28t_ .rough-node .label,#chatgpt-mermaid-_r_28t_ .node .label,#chatgpt-mermaid-_r_28t_ .image-shape .label,#chatgpt-mermaid-_r_28t_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-_r_28t_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-_r_28t_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28t_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28t_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-_r_28t_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-_r_28t_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_28t_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-_r_28t_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_28t_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-_r_28t_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_28t_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28t_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28t_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-_r_28t_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_28t_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-_r_28t_ .icon-shape,#chatgpt-mermaid-_r_28t_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_28t_ .icon-shape p,#chatgpt-mermaid-_r_28t_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-_r_28t_ .icon-shape .label rect,#chatgpt-mermaid-_r_28t_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_28t_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-_r_28t_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-_r_28t_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-_r_28t_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_28t_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_28t_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_28t_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28t_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_28t_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_28t_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_28t_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28t_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-_r_28t_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_28t_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28t_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_28t_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_28t_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28t_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_28t_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_28t_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_28t_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_28t_ .node tspan[font-weight="normal"],#chatgpt-mermaid-_r_28t_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-_r_28t_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-_r_28t_ .node rect,#chatgpt-mermaid-_r_28t_ .node circle,#chatgpt-mermaid-_r_28t_ .node ellipse,#chatgpt-mermaid-_r_28t_ .node polygon,#chatgpt-mermaid-_r_28t_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_28t_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-_r_28t_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-_r_28t_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-_r_28t_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_28t_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Live Test ScheduledRegistration and AttemptWindowTest ExpiresResults Available7 Days After ExpirySolutions Become Available

For example, if a live test expires on 28 December 2026, its solutions become available on 4 January 2027 under a seven-day delay rule. The new calendar year must not reset that timer.

4. How module 5 should work across years
   This is particularly important for database storage and content maintenance.

Suppose you have one Mathematics topic:
Mathematics → Algebra → Quadratic Equations

- Master notes, formulas and examples
- Concept video and PDF
- Topic-level practice questions
- Links to relevant test questions and PYQs

That topic should not be duplicated as:

- Quadratic Equations 2026
- Quadratic Equations 2027
- Quadratic Equations 2028
  Instead, keep one canonical topic, then define where it is relevant.
  Content 2026 cycle 2027 cycle
  Quadratic Equations topic Linked Linked
  Core formulas Version 1 Version 1 reused
  Updated explanation Version 1 Version 2, if needed
  2026 PYQs Original papers Available as previous-year practice
  2027 mock questions Not automatically added New or selected questions
  Current Affairs 2026 collections 2027 collections

That prevents unnecessary duplication in your Supabase database while allowing year-specific changes.

For important changes, use content versions. An edit to a 2027 explanation should not silently alter the content or answer key that a student encountered in an earlier finalized attempt.

5. Recommended admin workflow
   The natural workflow is 3 → 5 → 4, even if the sidebar shows 3, 4 and 5.
   3

Create exam structure

Select exam → create 2027 cycle → attach its series and stages → confirm category hierarchy and exam-pattern version.

5

Map the syllabus and resources

Reuse existing subjects and topics. Add or revise only changed content. Link the approved syllabus to the 2027 exam cycle.

4

Build and publish assessments

Create tests and quizzes, select section templates, attach question-bank items, validate totals and explanations, then publish.

What I would add to the admin panel
A dedicated Exam Cycle Manager within navigation 3.
Proposed admin form
Create New Exam Cycle

Design preview

ExamSSC CGL

New cycle2027

Copy from2026

[x] Copy stages and category structure
[x] Link existing syllabus and study content
[x] Copy test and section templates as drafts
[ ] Prepare copies of selected published mock tests as new drafts
Safety rules

Previous-year results, attempts, paper-year labels, schedules and historical answer snapshots are never copied or overwritten. New objects start as drafts.

Copy proposed configurationThis is a configuration preview, not a working repository form. The button copies the selected settings for implementation planning. 6. The database relationships I recommend
To support this cleanly, I would introduce or standardize these relationships:
Entity Important link
exam_cycles exam_id, cycle_year, status
exam_pattern_versions exam_cycle_id, scoring and section rules
test_series exam_cycle_id
series_stages test_series_id, stage type, pattern version
tests series_stage_id, test_category_id
test_questions test_id, question_id, order, marks
quiz_questions quiz_id, question_id, order
exam_cycle_syllabus exam_cycle_id, canonical topic IDs
content_versions Canonical content ID, revision and applicability
attempts Test version and original exam cycle

This also resolves several issues identified in the repository audit:

- Sections should not be stolen from other tests.
- Questions should be reusable without changing ownership.
- Test counts should come from actual relationships.
- A new year should not require duplicating the entire curriculum.
- Published tests should retain their original versions for historical attempts.
  Final recommendation
  For Trstprep, establish these five rules:

1. Exam cycle is separate from calendar year. January 2027 must not automatically turn 2026 papers into 2027 papers.
2. A series owns its stage configuration. Reuse stage templates, but give each yearly series its own stage instance.
3. Curriculum is mostly permanent. Reuse subjects, topics, notes and questions with versioning.
4. Assessments are cycle-specific. Give 2027 its own test configurations while preserving 2026 attempts and official PYQ identities.
5. Year rollover is a draft-and-approve workflow. Automate preparation and validation, not irreversible publication.
   That will make Trstprep scalable across SSC, Railway, Banking and other exams, including overlapping recruitment cycles, without rebuilding all three admin modules every year.

Trstprep admin form audit — 3, 4 and 5
I checked the current master branch of premchadda/2.1, including the form state, edit-data loading, save payloads and relevant backend routes.

Your concern is correct: test categories and subcategories need to be configurable for each Test Series × Stage combination. The current implementation supports linking a category to multiple series, but it does not fully support different category trees for different stages inside the same series.
Category structure
Needs redesign

Current implementation

- One global hierarchical test_categories tree.
- Categories can link to multiple test series through test_category_series.
- A category also stores stageIds, independently of its series links.
- The Test editor loads subcategories from the wider category tree.
  Missing relationship: This specific category is available in this specific stage of this specific series.

For example, one SSC CGL exam can have a series containing Tier 1 and Tier 2, but their sectional-test options should differ.
Tier 1 Tier 2
Root category Mock Tests Mock Tests
Subcategory Full Mock Full Mock
Sectional tests Maths, Reasoning, English, GA Section I, Section II, Computer
PYQs Tier 1 year/shift papers Tier 2 year/shift papers
Pattern Tier 1 pattern version Tier 2 pattern version

These are illustrative admin category configurations; actual paper structures should follow the selected exam-pattern version.

The correct scope is:

Exam → Test Series → Stage → Available Category Tree → Test

A separate series should be free to use another category tree even when it belongs to the same exam and stage.
Important code findings
Priority Finding Where
Critical Category-to-series links do not include the stage. admin-categories.js
Critical The Test editor can select subcategories outside the chosen series/stage context. TestsManager.jsx / TestFormModal.jsx
High Changing a test series' exam/category does not clear its previously selected stages. TestSeriesManager.jsx
High Editing a test retains its old stage while allowing its series to change. TestsManager.jsx
High The save payload assigns the same category ID to testCategoryId and subCategory, mixing a relationship ID with a descriptive field. TestsManager.jsx
High The backend verifies category existence, but not whether it belongs to the selected series and stage. admin-tests.js

Evidence: category relationships, category update, test subcategory selection, test save payload.

1. Page-by-page audit of all three navigation groups
   Status is based on source-code inspection. “Needs change” means the current form or relationship model should be improved; it does not necessarily mean every save currently fails.
2. Exams & Categories — 6 subpages
   Subpage Assessment Fields or behavior to change
   Exam Categories Mostly correct Keep label, slug, icon, display order and status. Make the permanent category code immutable after creation.
   Exam Manager Needs change Separate permanent exam details from yearly recruitment cycles. Remove the single seriesId field from the exam master form.
   Stages Needs change Keep reusable stage definitions, but configure stage-specific patterns and categories within each series.
   Test Categories Redesign required Replace independent Series and Stages multi-selects with a series-stage scope. Support different trees for different stages.
   Sections Needs change Distinguish reusable section templates from sections actually assigned to a test. Clarify timing units and remove ineffective fields.
   Tag Configs Mostly correct Keep tags separate from test taxonomy. Validate route/filter keys against supported options.

Two specific issues stand out:

- Exam Manager: The backend already has /admin/exam-seasons routes for year-wise recruitment sessions, but the main navigation does not expose a dedicated season/cycle editor. The Exam Manager instead edits year and a single seriesId directly on the exam record. The annual fields should move into the exam-season interface.
- Sections: The form sends exam_category_id, but the examined section create handler does not persist that field. It should be derived through the series/stage relationship or explicitly supported.
  Sources: Exam Manager, exam seasons API, Sections form.

4. Assessments — 6 subpages
   Subpage Assessment Fields or behavior to change
   Test Series Needs change Add exam cycle and per-stage category configuration. Clear incompatible stage selections when the exam changes.
   Tests Critical Add an explicit Stage dropdown, filter categories by series and stage, and store one canonical category relationship.
   Questions Needs change Use canonical subject/chapter/topic IDs and a reusable test-question relationship. Preserve question versions.
   Quizzes Critical Replace single-owner question assignments with reusable links. Add proper subject/topic IDs and optional series/stage scope.
   Practice Questions Needs change Use the same canonical question bank and curriculum IDs as other assessments.
   Test Results Keep read-only Add exam-cycle, series and stage filters. Historical scores should not be editable through a normal form.

The Test editor needs particular attention. At present, its series dropdown includes the available series, but its category options are not rebuilt specifically for the selected series-stage pair. The save handler also derives the stage from surrounding workspace state or the previously linked test, rather than an explicit stage selection in that modal.

That means changing a test's series can leave an incompatible stage/category combination.

I recommend the following save fields:
Field Required? Source
Test title Yes Admin
Exam Derived Selected series
Exam cycle Derived Selected series
Test series Yes Admin selection
Stage within series Yes Filtered dropdown
Root test type Yes Mock / PYQ / Live
Subcategory Yes, where applicable Series-stage category tree
Exam-pattern version Yes Selected series-stage
Section configuration Yes Template or test-specific copy
Questions and marks Calculated Actual linked questions
Paper year and shift For PYQ Source paper metadata
Live schedule For live tests Admin
Visibility/status Yes Draft, scheduled, published, archived

Do not save subCategory as another copy of testCategoryId. Save the selected category's actual ID, derive its hierarchy and display names, and retain separate PYQ metadata such as paper year and shift.

5. Study Materials — 5 subpages, plus internal tabs
   Subpage Assessment Fields or behavior to change
   Study Materials Critical Its Subjects tab uses /admin/subjects, whereas Content Manager uses /admin/study-materials. Establish one canonical subject/content model.
   Subject Hierarchy Critical The Subtopic create/edit form writes to /admin/topics, not /admin/subtopics.
   Current Affairs Improve Add exam applicability, canonical topic links, source URL, publication status and language-specific content handling.
   Blog & Articles Needs fix The save payload supports featured_image, but the form does not expose an input for editing it. Add upload/selection and preview.
   Content Manager Needs restructuring Use separate edit forms for videos, PDFs, lesson notes and topic-test links. The current generic edit payload omits important content-specific fields.

Inside Study Materials, I also checked the four tabs:
Internal tab Finding
Subjects Functional CRUD structure, but should use the same canonical subject IDs as other curriculum screens.
Topics Chapter-linked form is appropriate; add validation that the chapter belongs to the selected curriculum context.
Curriculum Builder Has the more appropriate /admin/subtopics handling. Its subject-to-study-material parent mapping needs reconciliation.
Subject Relations Useful relationship viewer; keep it primarily read-only and add diagnostics for broken links.

A significant inconsistency is that Curriculum Builder and Subject Hierarchy do not use the same subtopic creation logic. These should share one form/component and one API contract.

Sources: Study Materials Manager, Subject Hierarchy, Curriculum Builder, Content Manager. 2. How I would redesign Test Categories
I would retain the existing global categories as reusable templates, then introduce a separate stage-scoped configuration.
#chatgpt-mermaid-_r_2c5_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_2c5_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_2c5_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_2c5_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-_r_2c5_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2c5_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_2c5_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_2c5_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_2c5_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_2c5_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_2c5_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_2c5_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2c5_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2c5_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_2c5_ p{margin:0;}#chatgpt-mermaid-_r_2c5_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2c5_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2c5_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2c5_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-_r_2c5_ .label text,#chatgpt-mermaid-_r_2c5_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2c5_ .node rect,#chatgpt-mermaid-_r_2c5_ .node circle,#chatgpt-mermaid-_r_2c5_ .node ellipse,#chatgpt-mermaid-_r_2c5_ .node polygon,#chatgpt-mermaid-_r_2c5_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-_r_2c5_ .rough-node .label text,#chatgpt-mermaid-_r_2c5_ .node .label text,#chatgpt-mermaid-_r_2c5_ .image-shape .label,#chatgpt-mermaid-_r_2c5_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-_r_2c5_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-_r_2c5_ .rough-node .label,#chatgpt-mermaid-_r_2c5_ .node .label,#chatgpt-mermaid-_r_2c5_ .image-shape .label,#chatgpt-mermaid-_r_2c5_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-_r_2c5_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-_r_2c5_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2c5_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2c5_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-_r_2c5_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-_r_2c5_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_2c5_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-_r_2c5_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_2c5_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-_r_2c5_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_2c5_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2c5_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2c5_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-_r_2c5_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2c5_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-_r_2c5_ .icon-shape,#chatgpt-mermaid-_r_2c5_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_2c5_ .icon-shape p,#chatgpt-mermaid-_r_2c5_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-_r_2c5_ .icon-shape .label rect,#chatgpt-mermaid-_r_2c5_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_2c5_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-_r_2c5_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-_r_2c5_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_2c5_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_2c5_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_2c5_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_2c5_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_2c5_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_2c5_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2c5_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_2c5_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2c5_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_2c5_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_2c5_ .node tspan[font-weight="normal"],#chatgpt-mermaid-_r_2c5_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-_r_2c5_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-_r_2c5_ .node rect,#chatgpt-mermaid-_r_2c5_ .node circle,#chatgpt-mermaid-_r_2c5_ .node ellipse,#chatgpt-mermaid-_r_2c5_ .node polygon,#chatgpt-mermaid-_r_2c5_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_2c5_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-_r_2c5_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-_r_2c5_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-_r_2c5_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2c5_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}SSC CGL2027 Test SeriesTier 1 ConfigurationTier 2 ConfigurationTier 1 Category TreeTier 2 Category TreeTier 1 TestsTier 2 Tests

The suggested database relationship is:

- test_categories: reusable templates such as Mock Tests, PYQ Tests and common subtypes.
- series_stages: a specific stage inside a specific test series, including its exam-pattern version.
- series_stage_categories: the actual category tree available within that series-stage, including local labels, parents, visibility and ordering.
- tests: reference the selected series-stage and its category assignment.
  This allows:
- The same Full Mock template to appear in multiple series.
- Tier 1 and Tier 2 to have completely different sectional categories.
- Two SSC CGL Tier 2 series to customize their subcategories independently.
- New 2027 series to copy category configurations without changing historical 2026 tests.
- The backend to reject invalid stage/category combinations.
  Revised Test Category form
  Field Suggested control
  Category name Text
  Root type Mock Tests / PYQ Tests / Live Tests
  Scope Global template / Specific series-stage
  Test Series Searchable selector, required for scoped category
  Stage Filtered by selected series
  Parent Category Filtered to the same scope
  Slug Unique within that parent and scope
  Display order Number
  Active/visible Toggle
  Copy from template Optional template selector

The existing independent stageIds[] and testSeriesId[] fields should no longer be the primary way of defining availability. They permit combinations that cannot reliably express which stage belongs to which category within a series. 3. Dropdown and edit-form behavior to enforce
Every dependent form should reset or revalidate its child fields when a parent changes.
When admin changes… The form must…
Exam Category Clear incompatible Exam, Series, Stage and Test Category
Exam Clear incompatible Series, Stage and Test Category
Test Series Reload only that series' stages and clear incompatible category selections
Stage Reload only that series-stage's category tree and section templates
Root Test Category Clear selected subcategory and load the new root's children
Parent Category Validate no circular relationship and no cross-scope parent
Subject Clear incompatible Chapter, Topic and Subtopic
Chapter Clear incompatible Topic and Subtopic
Topic Clear incompatible Subtopic

On an Edit form, load the saved IDs in dependency order. If an old relationship is now invalid, show an explicit warning rather than silently selecting the first available replacement.

Backend validation must enforce the same constraints; frontend dropdown filtering alone is not enough. 4. Implementation priority
Order Work Why
1 Add series-stage-scoped category assignments Corrects the core structural limitation you identified.
2 Rebuild Test Series and Test form dependencies Prevents incompatible exam/stage/category saves.
3 Make section and question relationships safe and transactional Prevents edits affecting other tests or quizzes.
4 Unify Subjects, Study Materials and hierarchy form contracts Prevents incorrect curriculum IDs and broken content links.
5 Expose Exam Seasons / yearly cycle management Supports 2026 → 2027 without changing the permanent exam record.
6 Improve content-specific edit forms and result filters Makes the remaining subpages operationally dependable.

My recommendation: keep the navigation groups 3, 4 and 5, but change their underlying field dependencies. The most important redesign is a series-stage-specific category tree with reusable global templates.

This was a read-only review of the repository, not a live database or browser-form acceptance test. No repository files were changed.

# Trstprep Question Bank Architecture — Identity, Relationships, Media, Formats and Editing Audit

The question bank should not be designed as a flat table of “question text + four options”. For Trstprep, it should become a **versioned graph of question families, immutable question versions, reusable concepts, academic taxonomy, source occurrences, assessment placements, options and assets**.

That distinction solves the cases you raised: the same question appearing with reordered options, a paraphrased form, different distractors, a Hindi translation, a changed answer key, the same mathematical pattern with different numbers, and even a Maths/GK/English question appearing inside an official “Reasoning” section.

The present repository already has useful pieces—question CRUD, test-question junctions, passages, image assets, bilingual fields, version-history UI, LaTeX rendering and CSV/Excel/JSON import—but these pieces currently sit on a substantially flatter question model. The admin form still stores question and option content primarily as strings; taxonomy includes legacy text fields; question-test statistics partly use direct `questions.test_id` while other code supports the `test_questions` junction. citeturn962443view0turn962443view3turn962443view5

## Question identity should have several layers, not one ID

The permanent ID you proposed is a good foundation, but **one ID cannot express all meanings of “same question.”**

I recommend six primary identity layers:

| Entity                | Meaning                                             | Changes when…                                                             | Permanent? |
| --------------------- | --------------------------------------------------- | ------------------------------------------------------------------------- | ---------- |
| `question_family`     | Same underlying concept/problem idea                | Fundamental problem/concept changes                                       | Yes        |
| `question_variant`    | A distinct way that family is asked                 | Wording, direction, distractor set or parameterisation materially changes | Yes        |
| `question_version`    | Immutable revision of a variant                     | Correction/edit is published                                              | Yes        |
| `question_option`     | Stable logical option belonging to a version        | Option content is replaced                                                | Yes        |
| `source_occurrence`   | Where an official/source question actually appeared | Another paper/shift/source occurrence exists                              | Yes        |
| `assessment_question` | Placement in one Trstprep test/quiz                 | Same variant is reused in another test/section                            | Yes        |

A seventh optional entity, `answer_concept`, is useful for GK and vocabulary questions where many variants resolve to the same concept such as “Article 21”, “Canberra”, “mitochondria”, or a canonical mathematical value.

### Rules for deciding whether IDs are reused

The important distinction is **content identity versus presentation identity versus provenance identity**.

| Situation                                        | Family                                | Variant ID                                                                  | Version ID                           | Option IDs                                                     | Source occurrence                         |
| ------------------------------------------------ | ------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------- | ----------------------------------------- |
| Exact duplicate import                           | Same                                  | Same                                                                        | Same                                 | Same                                                           | New only if source occurrence differs     |
| Same wording, options reordered                  | Same                                  | Same                                                                        | Same content version                 | Same logical option IDs; display order differs in occurrence   | Separate occurrence if official paper     |
| English ↔ Hindi translation                      | Same                                  | Usually same variant with language documents, or linked translation variant | Separate immutable language revision | Corresponding option IDs can be linked                         | Same occurrence if bilingual paper        |
| Typo/editorial correction                        | Same                                  | Same                                                                        | **New version**                      | Reuse unaffected options; new ID for materially changed option | Original occurrence remains unchanged     |
| Paraphrased question                             | Same                                  | **New variant**                                                             | New version                          | New option IDs                                                 | New occurrence if sourced                 |
| Same stem, new distractors                       | Same                                  | Usually **new variant**                                                     | New version                          | New option IDs for changed distractors                         | Separate placement/source                 |
| Reverse question                                 | Same family or closely related family | **New variant**                                                             | New version                          | New options                                                    | Separate                                  |
| Correct answer changes because old key was wrong | Same variant                          | **New version**                                                             | New version                          | Option identities may remain                                   | Preserve original official key separately |
| Same maths template, different values            | Same template/family                  | **New variant instance**                                                    | New version                          | New option IDs                                                 | Separate                                  |
| Same passage, different questions                | Shared passage                        | Different variants                                                          | Separate versions                    | Separate                                                       | Can share occurrence/passages             |
| Merely same topic                                | Different families                    | Different variants                                                          | Different                            | Different                                                      | Different                                 |

The critical rule is: **never merge two questions solely because their text is similar**.

### Examples

**GK**

Variant A:

> Who is the constitutional head of the Union executive?

Options: President, Prime Minister, Chief Justice, Speaker.

Variant B:

> The executive power of the Union is vested in whom?

These can belong to the same broad concept/family, but they should receive **different variant IDs**, because the wording and cognitive cue differ.

If an official PYQ used Variant A and a Trstprep mock independently uses the same exact wording, there should still be separate **assessment placements** and, where applicable, separate **source occurrences**, while both may point to the same canonical question version.

**English**

Original:

> Select the antonym of **SCARCE**.

Another publisher writes:

> Choose the word opposite in meaning to _scarce_.

Same vocabulary concept, likely same family, different variant.

If only `SCARCE` becomes bold rather than plain text, that is presentation/editing metadata—not a new conceptual variant. A published formatting correction should create a new immutable version if you need reproducibility.

**Mathematics**

Template:

\[
\frac{x}{3}+5=11
\]

Variant:

\[
\frac{x}{4}+7=12
\]

They share a **mathematical template/family** such as:

```text
x / a + b = c
```

but they are different variant instances because parameters and answer differ.

**Reasoning**

Suppose an official “General Intelligence & Reasoning” section unexpectedly contains:

> If the capital of Australia is asked, which option is correct?

Academically, that is GK/geography. Its **official placement** remains Reasoning because that is where the source paper placed it. Its **academic taxonomy** should nevertheless classify it under General Awareness → Geography.

Those two facts must never be forced into one `section` or `subject` field.

### Recommended graph

```mermaid
flowchart LR
    F["Question Family / Concept"] --> V1["Variant A"]
    F --> V2["Variant B"]
    F --> T["Math / linguistic template"]

    V1 --> R1["Version 1"]
    V1 --> R2["Version 2"]
    V2 --> R3["Version 1"]

    R1 --> O1["Option UUID A"]
    R1 --> O2["Option UUID B"]
    R1 --> O3["Option UUID C"]
    R1 --> O4["Option UUID D"]

    R1 --> A["Assets"]
    R1 --> TAX["Academic taxonomy"]
    R1 --> SRC["Official source occurrence"]
    R1 --> AQ["Assessment placement"]

    SRC --> EX["Exam → Stage → Paper → Shift → Section"]
    AQ --> TEST["Series → Test → Section → Question No."]
```

### Official PYQs must be preserved literally

For an official previous-year paper, store separately:

- original wording;
- original option order;
- original language;
- original question number;
- original section placement;
- exam/stage/paper/shift/date;
- marks and negative marks;
- provisional answer;
- final official answer;
- disputed/withdrawn status;
- source document/page;
- correction notices.

Do not modify an official PYQ row when SSC or another authority later changes its answer key. Instead append an answer-key event/version:

```json
{
  "occurrence_id": "occ_...",
  "question_version_id": "qv_...",
  "official_key": {
    "provisional": "opt_C",
    "final": "opt_B",
    "status": "corrected",
    "changed_at": "2026-08-14"
  }
}
```

Historical Trstprep attempts should retain the scoring policy that was used when the result was finalized. A later correction can produce a recalculation event without destroying the original result.

The current repository already exposes a Question Version History modal and restore action, but the existence of that UI does **not by itself prove immutable version snapshots or attempt-to-version binding**; those should become explicit database guarantees. citeturn889236view5

## Academic taxonomy and exam-section placement must be separate graphs

This is one of the most important structural changes for Admin groups **3, 4 and 5**.

The current Question Manager loads subjects, chapters, topics, passages and sections independently, and the backend still contains compatibility logic that may resolve a subject through an ID, a legacy numeric/text field or a subject name. That makes migration possible, but it also shows that classification is not yet consistently canonical. citeturn962443view5

The future model should separate:

```mermaid
flowchart TD
    Q["Question Version"]

    Q --> AC["Academic Classification"]
    AC --> S["Subject"]
    S --> CH["Chapter"]
    CH --> TP["Topic"]
    TP --> ST["Subtopic"]
    AC --> SK["Skill / Concept"]

    Q --> OCC["Source / Assessment Occurrence"]
    OCC --> E["Exam"]
    E --> G["Stage"]
    G --> P["Paper"]
    P --> SH["Shift"]
    SH --> SEC["Official Section"]

    Q --> PL["Trstprep Placement"]
    PL --> TS["Test Series"]
    TS --> TEST["Test"]
    TEST --> TSEC["Test Section"]
```

### Academic classification should be many-to-many

A question can have:

```text
Primary:
Mathematics → Arithmetic → Percentage

Secondary:
General Awareness → Economy → Inflation

Skill:
Data interpretation
```

Another may have:

```text
Primary:
English → Comprehension

Secondary:
General Awareness → Environment

Skill:
Inference
```

Recommended table:

```sql
question_taxonomy (
  question_version_id uuid,
  taxonomy_node_id uuid,
  relation_type text,   -- primary | secondary | prerequisite | skill
  confidence numeric,
  assigned_by uuid,
  reviewed_at timestamptz
)
```

This lets AI suggest classifications without silently making them authoritative.

### Section placement is occurrence data

For an official SSC paper:

```json
{
  "occurrence_id": "occ_bfe...",
  "question_version_id": "qv_a13...",
  "exam_id": "ssc-cgl",
  "exam_cycle_id": "2026",
  "stage_id": "tier-1",
  "paper_id": "paper-1",
  "shift_id": "2026-09-13-shift-2",
  "section_id": "general-intelligence",
  "original_question_number": 18
}
```

The academic classification might still say:

```json
{
  "primary_subject": "General Awareness",
  "topic": "Indian Polity"
}
```

Both are true.

### Why this matters in the product

A student report should be able to answer two completely different questions:

**Subject analytics**

> You answered 61% of Indian Polity questions correctly.

**Exam-section analytics**

> You answered 82% of the questions placed in Tier-I Reasoning correctly.

If subject and section are the same field, these analytics become impossible to trust.

Likewise, **section timing and scoring belong to assessment placement**, not academic subject. A Maths-classified question placed inside a Reasoning section consumes that section's timer and marks according to that test's rules.

Practice generation, however, should usually query academic taxonomy:

```text
Practice:
Subject = Maths
Topic = Percentage
Difficulty = Medium
```

A mock-test builder queries exam placement constraints:

```text
SSC CGL 2027
Tier-I
Reasoning section
25 questions
```

It can then choose from the permitted syllabus map without pretending “Reasoning section” is an academic subject.

### Relationship to Admin groups 3, 4 and 5

| Admin group                | Owns                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| **3 — Exams & Categories** | Exam, cycle, stage, paper/pattern, official section definitions, series-stage category availability |
| **4 — Assessments**        | Question variants/versions, test placement, option ordering, marks, timing, PYQ occurrence, scoring |
| **5 — Study Materials**    | Academic subjects, chapters, topics, subtopics, concepts, syllabus mappings, learning resources     |

Module 4 joins modules 3 and 5. It should **not duplicate their concepts into free-text fields**.

The current backend also illustrates why this normalization matters: one statistics helper counts questions using only `questions.test_id`, although the codebase also supports a test-question junction. The count-by-test endpoint likewise joins directly on `q.test_id`. citeturn962443view3turn962443view4

The long-term rule should be:

```text
Question belongs to question bank
        ↓
Question version is placed in assessment through a junction
        ↓
Placement owns order/section/marks/source-specific settings
```

A question itself should not “belong” to exactly one test.

## Current question-format and editor audit

The current admin Question Form is materially better at **rendering maths** than at **authoring structured rich content**.

The English question field is currently a plain `<textarea>` explicitly labelled as supporting LaTeX. It passes the text to `MathRenderer` for a live preview. citeturn962443view0

`MathRenderer` dynamically invokes KaTeX, recognises common `$...$`, `$$...$$`, `\(...\)` and `\[...\]` delimiters, limits formula expansion/size, sets `trust: false`, sanitises the final HTML and only then renders it through `dangerouslySetInnerHTML`. citeturn889236view0turn889236view1 The repository sanitizer delegates to a shared canonical policy; its documented policy disables style attributes/data attributes and strips dangerous URL schemes, while its image URL helper explicitly permits raster data URLs and rejects SVG data URLs. citeturn889236view2

That is a useful security baseline. KaTeX's own security guidance likewise treats `trust` as the control for commands capable of generating potentially dangerous HTML or external-resource behaviour, so keeping it disabled for question-bank input is appropriate. citeturn343934search18

### What is actually authorable today

| Capability                              | Admin authoring                            | Save model                           | Verified rendering                       | Assessment                              |
| --------------------------------------- | ------------------------------------------ | ------------------------------------ | ---------------------------------------- | --------------------------------------- |
| Plain English text                      | Yes                                        | String                               | Yes                                      | Good                                    |
| Hindi text                              | Yes                                        | Separate string                      | Yes in admin preview                     | Good but structurally duplicated        |
| Mixed Hindi + English                   | Yes as Unicode text                        | String                               | Likely through same renderer             | Usable                                  |
| Inline LaTeX                            | Yes, manually typed                        | String                               | Yes                                      | Good                                    |
| Display LaTeX                           | Yes, manually typed                        | String                               | Yes                                      | Good                                    |
| Fractions / roots / equations / symbols | Via LaTeX                                  | String                               | KaTeX                                    | Good                                    |
| Matrices                                | Via supported KaTeX syntax                 | String                               | Renderer capable; no dedicated editor    | Usable                                  |
| Bold / italic / underline               | No rich-text toolbar found in QuestionForm | Raw string/possible HTML             | Renderer sanitises HTML                  | **Not a dependable authoring workflow** |
| Highlighted word                        | No dedicated mark/toolbar found            | No structured mark                   | Not verified as an author feature        | Change needed                           |
| Strikethrough                           | No dedicated UI                            | No structured mark                   | Not verified                             | Change needed                           |
| Superscript/subscript text              | No toolbar; mathematical forms via LaTeX   | String                               | Maths works                              | Partial                                 |
| Lists                                   | No structured editor                       | String/manual markup                 | Renderer has block handling              | Partial/uncontrolled                    |
| Tables                                  | No question-table authoring control found  | String/manual markup                 | Renderer contains table-formatting logic | Partial                                 |
| Blank/missing word                      | Can type `____`, but no blank object       | Plain text                           | Visual only                              | **Not interactive cloze**               |
| Cloze with multiple blanks              | No structured blank IDs/rules              | —                                    | —                                        | Missing                                 |
| Question-level image                    | Existing asset/URL fields                  | `imageAssetId`, `imageUrl`           | Preview supports image                   | Present                                 |
| Inline image at exact text position     | No structured inline media                 | —                                    | —                                        | Missing                                 |
| Option images                           | Option editor is text based                | Options are strings                  | No option-image authoring found          | Missing                                 |
| Explanation image                       | No structured explanation media            | —                                    | —                                        | Missing/limited                         |
| Shared passage                          | `passageId` exists                         | Reference                            | Admin selector/preview exists            | Present foundation                      |
| MCQ                                     | Yes                                        | Options + correct option             | Yes                                      | Present                                 |
| MSQ                                     | Yes                                        | Options + multiple correct selection | Editor path exists                       | Present                                 |
| True/False                              | Yes                                        | Fixed True/False options             | Present                                  | Present                                 |
| Numeric                                 | Yes                                        | Numeric correct-answer input         | Present                                  | Present                                 |
| Descriptive/model answer                | Yes in editor                              | Text answer                          | Display/edit path exists                 | Scoring automation not established here |
| Matching                                | No dedicated interaction model found       | —                                    | —                                        | Missing                                 |
| Assertion–Reason                        | Can be represented as MCQ text             | Generic MCQ                          | Generic                                  | Presentation only                       |
| Typed short answer                      | Numeric/descriptive foundations            | String                               | Partial                                  | Needs explicit interaction rules        |
| MathML-native authoring                 | No                                         | No MathML schema found               | KaTeX configured for HTML output         | Not present                             |

The type editor explicitly branches for `numeric`, `descriptive`, `true_false`/`true-false`, `msq` and standard option-based questions. Numeric answers use an HTML numeric input; descriptive questions use a model-answer style path. citeturn889236view3turn962443view1

This reveals an important distinction:

**Assertion–Reason, “find the missing word”, statement questions, passage questions and a highlighted-word grammar question are often presentation patterns, not necessarily new scoring types.**

A proper interaction taxonomy should be separate:

```text
response_type:
single_choice
multiple_choice
boolean
numeric
short_text
long_text
cloze
matching
ordering

presentation_type:
standard
assertion_reason
passage_based
fill_blank_sentence
error_spotting
table_based
diagram_based
math_problem
```

That prevents creating 25 incompatible scoring engines merely because questions look different.

### Import/export currently loses too much information

The bulk-import UI accepts CSV, XLSX, XLS and JSON with a displayed 50 MB limit. citeturn889236view4

The backend CSV exporter currently emits fields such as question text, options, correct option, explanation, marks, negative marks, difficulty, type, category, tags, test ID, subject, chapter, topic and section. It does **not** include the richer identity/version/provenance model proposed here, and the visible export header also omits bilingual question fields, passage ID and asset relationships. citeturn962443view4

Therefore CSV should remain a **convenience interchange**, not the canonical backup/export format.

### Recommended canonical authoring format

For Trstprep I recommend:

**Versioned structured JSON document + LaTeX nodes + typed media/blank nodes**, stored as JSONB.

Tiptap/ProseMirror is a strong fit because Tiptap's editor is based on a ProseMirror document model and can serialise editor content to JSON. Its content-loading API accepts JSON/HTML/text under a defined schema. citeturn343934search21turn343934search17

That gives you deterministic objects such as:

```json
{
  "schemaVersion": 2,
  "type": "doc",
  "content": [
    {
      "type": "paragraph",
      "content": [
        { "type": "text", "text": "If " },
        {
          "type": "text",
          "marks": [{ "type": "highlight" }],
          "text": "MISSING"
        },
        { "type": "text", "text": " is replaced by " },
        {
          "type": "mathInline",
          "attrs": {
            "latex": "\\frac{x+1}{2}"
          }
        },
        { "type": "text", "text": ", find " },
        {
          "type": "blank",
          "attrs": {
            "blankId": "blank_01"
          }
        }
      ]
    },
    {
      "type": "image",
      "attrs": {
        "assetId": "ast_016...",
        "alt": "Number series diagram"
      }
    }
  ]
}
```

Then answers are independent:

```json
{
  "interaction": "cloze",
  "answers": {
    "blank_01": {
      "rule": "numeric",
      "value": 12,
      "tolerance": 0
    }
  }
}
```

That is superior to storing:

```text
"Find ___ when x = ... <img src=...>"
```

because the blank and image have stable IDs, exact positions and machine-readable semantics.

Tiptap also warns through its schema-driven behaviour that pasted/imported content is parsed into the configured document schema; unsupported content can be discarded or transformed. This means Trstprep should implement an explicit paste/import normaliser and migration tests rather than relying on arbitrary Word/HTML paste. citeturn343934search20

For external assessment exchange, **QTI should be an interchange format, not your internal authoring format**. 1EdTech QTI is specifically intended to represent assessment items, responses, scoring and exchange between item banks and assessment systems. citeturn343934search0turn343934search1

## Media and file-storage architecture

Your idea that filenames should contain question IDs is useful for human traceability, but the **database relationship must remain the source of truth**.

Do not rely on a filename alone to decide which question owns an image.

### Recommended asset identity

Every image gets its own full UUID:

```text
asset_id = 5e8d... full UUID
```

PostgreSQL has a native UUID type, so these identifiers should be stored as actual UUID columns rather than shortened strings used as database keys. citeturn343934search16

A media record should look roughly like:

```json
{
  "asset_id": "5e8d10e2-...",
  "sha256": "42c1...",
  "mime_type": "image/webp",
  "width": 920,
  "height": 480,
  "original_filename": "scan_117.png",
  "storage_key": "questions/ab/q_.../v_.../stem/ast_5e8d....webp",
  "alt_text": "Triangle ABC with altitude AD",
  "source": "official-paper-scan"
}
```

### Recommended paths

Question stem image:

```text
questions/
  ab/
    q_<question-uuid>/
      v_<version-uuid>/
        stem/
          q_<question-id>__v_<version-id>__a_<asset-id>.webp
```

Option image:

```text
questions/
  ab/
    q_<question-uuid>/
      v_<version-uuid>/
        options/
          option_<option-uuid>/
            q_<question-id>__o_<option-id>__a_<asset-id>.webp
```

Explanation image:

```text
questions/.../v_<version-id>/explanation/<asset-id>.webp
```

Passage/shared asset:

```text
shared/
  passages/<passage-uuid>/<asset-uuid>.webp
```

The directory sharding (`ab/`) can be derived from the first bytes/hash of the UUID so millions of files do not accumulate in one folder.

### Do not overwrite published files

If an admin crops or replaces an image:

```text
old asset → remains immutable
new asset → receives new asset UUID
new question version → points to new asset
```

Historical versions remain reproducible.

For a draft that is not referenced by a published version, you may permit replacement, but immutable content-addressed objects are simpler and safer overall.

### Shared assets and copy-on-write

Suppose three questions use the same chart.

The best model is:

```mermaid
flowchart LR
    A["Physical blob SHA-256 X"] --> M["Asset record"]
    M --> Q1["Question v1"]
    M --> Q2["Question v2"]
    M --> Q3["Question v3"]

    M -->|"edited"| N["New blob SHA-256 Y"]
    N --> Q4["New question version"]
```

Do not make three physical copies merely because three questions reference the same image.

The actual blob may be content-addressed:

```text
objects/sha256/42/42c1af....webp
```

while question-local paths are logical aliases/manifest references.

That gives you both:

- human-readable question-ID association;
- deduplicated physical storage.

### Local development/offline storage

For local machines:

```text
data/
  question-bank/
    questions/
      questions-000001.jsonl
      questions-000002.jsonl

    assets/
      sha256/
        42/
          42c1af....webp

    manifests/
      assets.jsonl
      taxonomy.jsonl
      occurrences.jsonl
```

Each JSONL row should contain IDs and **relative** asset paths, never `C:\Users\...` or `/home/...`.

For example:

```json
{
  "question_version_id": "qv_...",
  "assets": [
    {
      "asset_id": "ast_...",
      "role": "stem_inline",
      "path": "assets/sha256/42/42c1af.webp"
    }
  ]
}
```

This makes the same backup importable on Windows, Linux, a Docker container or cloud storage.

### Online storage

If Trstprep continues with Supabase, Supabase Storage is a reasonable fit: its Storage product supports S3-compatible access, row-level access control, signed URLs and CDN delivery. citeturn767171search1turn767171search5

Private question-bank source scans and unpublished material should normally live in a **private bucket** and be served through authenticated or time-limited signed URLs; Supabase documents both private buckets and signed URL delivery. citeturn767171search4

One important implementation detail: Supabase's S3 compatibility documentation currently says S3-protocol versioning semantics are not fully supported in the same way as native S3 object versioning. Therefore Trstprep should implement immutability using **new object keys + database version rows**, not rely on an object-store overwrite history. citeturn767171search0

### Allowed question-media formats

For authored question assets I recommend:

| Use                   | Preferred                    | Accept/import                  | Avoid as canonical                   |
| --------------------- | ---------------------------- | ------------------------------ | ------------------------------------ |
| Diagrams/screenshots  | WebP or PNG                  | PNG, JPEG, WebP                | BMP/TIFF                             |
| Photographs           | WebP/JPEG                    | JPEG, PNG, WebP                | huge raw files                       |
| Transparent diagrams  | PNG/WebP                     | PNG/WebP                       | unsanitised SVG                      |
| Vector diagram        | Sanitised SVG only if needed | SVG after strict sanitation    | arbitrary raw SVG                    |
| Animation             | Rare, controlled WebP/GIF    | GIF if source requires it      | animation for ordinary diagrams      |
| Mathematical notation | **LaTeX node**, not image    | image only for source fidelity | equation screenshots as primary data |

The current Trstprep URL-safety helper already treats SVG data URLs more strictly than PNG/JPEG/WebP/GIF because of script/XSS risk. citeturn889236view2

Always retain the original source scan where legally/operationally appropriate, but generate a normalized web derivative for delivery.

## Duplicate, variant and question-family detection

Automated duplicate detection should **suggest**, never silently merge.

The pipeline should operate in layers.

```mermaid
flowchart TD
    A["New Question"] --> B["Exact normalised hash"]
    B -->|match| C["Exact duplicate candidate"]

    B -->|no match| D["Option-set independent hash"]
    D -->|match| E["Reordered-option candidate"]

    D -->|no match| F["Math / text canonicalisation"]
    F --> G["Embedding similarity"]
    G --> H["Candidate family / paraphrase"]

    C --> I["Human review"]
    E --> I
    H --> I

    I --> J["Reuse version"]
    I --> K["Create new variant in family"]
    I --> L["Create new family"]
```

### Exact duplicate fingerprint

Normalize:

- Unicode;
- whitespace;
- punctuation variants where safe;
- HTML/rich-document representation;
- LaTeX whitespace only where semantics are unchanged;
- language.

Then compute:

```text
stem_hash = SHA256(canonical_stem)
```

For MCQs:

```text
ordered_hash =
SHA256(stem + optionA + optionB + optionC + optionD)

unordered_option_hash =
SHA256(stem + SORT(normalised option contents))
```

If `ordered_hash` matches, likely exact duplicate.

If stem + unordered option hash matches but ordered hash differs, likely same question with reordered options.

**Do not sort option IDs themselves.** Sort normalized option content only for duplicate detection.

### Maths normalization

Math requires extra care.

These are equivalent forms:

```text
x^2 + 2x + 1
(x+1)^2
```

String comparison will not detect that.

A math-deduplication pipeline can canonicalize LaTeX tokens and optionally generate symbolic features, but algebraic equivalence should be a **candidate signal**, not an automatic merge rule. Two algebraically equivalent expressions may serve very different questions.

Parameterised questions should carry a template signature such as:

```json
{
  "template_id": "tpl_linear_01",
  "parameters": {
    "a": 3,
    "b": 5,
    "c": 11
  }
}
```

Then repeated generated variants can be controlled deliberately rather than guessed from text similarity.

### Semantic embeddings

Store an embedding for a normalized representation:

```text
stem
+ answer concept
+ taxonomy
+ optionally option-set summary
```

Search only within reasonable candidate scopes:

```text
same language OR translated pair
same/adjacent subject
same interaction type
same broad concept
```

This lowers false positives.

A similarity score should produce:

```text
Possible duplicate: 0.96
Possible paraphrase: 0.88
Possible same concept: 0.78
```

not:

```text
Automatically merged.
```

### Duplicate-review UI

The Question Manager should gain a side-by-side review screen:

| Existing                | Incoming           |
| ----------------------- | ------------------ |
| Stem                    | Stem               |
| Options with stable IDs | Options            |
| Correct answer          | Correct answer     |
| Subject/topic           | Suggested taxonomy |
| Source occurrence       | New source         |
| Images                  | Images             |
| Similarity reasons      | Similarity reasons |

Actions:

**Reuse exact version** · **Add new occurrence** · **Create new version** · **Create variant in family** · **Create separate family** · **Mark unrelated**

This decision should be logged, including who approved it.

### Repetition prevention

A test generator should enforce limits at several levels:

```text
No same question_version twice
No same variant twice
Max N variants from one family
Optional cooldown on same template
Optional max same answer concept
```

For example:

```json
{
  "dedupe_policy": {
    "question_version": 1,
    "variant": 1,
    "family_max": 1,
    "template_max": 2,
    "similarity_threshold": 0.92
  }
}
```

Variant-level analytics answer:

> How hard was this particular wording?

Family-level analytics answer:

> Does the student understand this underlying concept regardless of wording?

Both should be retained.

## Recommended database model and implementation roadmap

The architecture I would use is approximately:

```mermaid
erDiagram
    QUESTION_FAMILY ||--o{ QUESTION_VARIANT : contains
    QUESTION_VARIANT ||--o{ QUESTION_VERSION : versions
    QUESTION_VERSION ||--o{ QUESTION_OPTION : owns
    QUESTION_VERSION ||--o{ QUESTION_ASSET_LINK : uses
    ASSET ||--o{ QUESTION_ASSET_LINK : referenced_by

    QUESTION_VERSION ||--o{ QUESTION_TAXONOMY : classified_as
    TAXONOMY_NODE ||--o{ QUESTION_TAXONOMY : classifies

    QUESTION_VERSION ||--o{ SOURCE_OCCURRENCE : appears_in
    SOURCE_OCCURRENCE }o--|| EXAM_SECTION : placed_in

    QUESTION_VERSION ||--o{ ASSESSMENT_QUESTION : used_as
    TEST ||--o{ ASSESSMENT_QUESTION : contains
    TEST_SECTION ||--o{ ASSESSMENT_QUESTION : positions

    PASSAGE ||--o{ QUESTION_VERSION : context_for
```

### Key integrity constraints

A minimal PostgreSQL design should enforce constraints such as:

```sql
CREATE TABLE question_version (
    id uuid PRIMARY KEY,
    question_variant_id uuid NOT NULL,
    version_no integer NOT NULL,
    content jsonb NOT NULL,
    interaction jsonb NOT NULL,
    published_at timestamptz,
    supersedes_version_id uuid,
    UNIQUE (question_variant_id, version_no)
);
```

Options:

```sql
CREATE TABLE question_option (
    id uuid PRIMARY KEY,
    question_version_id uuid NOT NULL,
    content jsonb NOT NULL,
    canonical_order integer NOT NULL,
    UNIQUE (question_version_id, id),
    UNIQUE (question_version_id, canonical_order)
);
```

A selected answer should **not** be capable of pointing to an option belonging to another question version.

For example:

```sql
FOREIGN KEY (question_version_id, option_id)
REFERENCES question_option(question_version_id, id)
```

PostgreSQL requires referenced foreign-key target columns to be backed by a primary/unique constraint, which is exactly why the composite uniqueness above matters. citeturn343934search19

That closes an important class of bugs that a simple:

```text
selected_option_id → options.id
```

cannot close.

### Assessment placement

```sql
assessment_question (
    id uuid primary key,
    test_id uuid not null,
    test_section_id uuid not null,
    question_version_id uuid not null,
    display_order integer not null,
    marks numeric,
    negative_marks numeric,
    option_order jsonb,
    UNIQUE(test_id, display_order)
)
```

This is where **randomized/reordered options belong**.

If Question X has canonical option IDs:

```text
A = opt_101
B = opt_102
C = opt_103
D = opt_104
```

one official occurrence may store:

```json
["opt_103", "opt_101", "opt_104", "opt_102"]
```

and another mock:

```json
["opt_101", "opt_102", "opt_103", "opt_104"]
```

The logical options do not need new IDs solely because display order changed.

### Historical attempt snapshot

When a student begins a test, bind the attempt to:

```text
test version
question_version_id
assessment_question_id
displayed option order
scoring rule
```

Do not resolve “current question content” later when showing an old result.

That makes historical review reproducible even after an editor fixes a question.

### Canonical offline export

Use JSONL for primary backup/interchange:

```text
questions.jsonl
question_versions.jsonl
options.jsonl
taxonomy_links.jsonl
occurrences.jsonl
assessment_links.jsonl
assets.jsonl
```

and a media directory.

CSV/XLSX can remain a user-friendly import/export layer, but the current repository's CSV export is already too narrow to preserve the full question-bank graph. citeturn962443view4

### Priority roadmap

| Priority | Work                                                                 | Why                                                                 |
| -------- | -------------------------------------------------------------------- | ------------------------------------------------------------------- |
| **P0**   | Introduce `question_variant` + immutable `question_version`          | Prevent future edits destroying historical meaning                  |
| **P0**   | Make options entities with UUIDs                                     | Required for image options, reordering and robust answer references |
| **P0**   | Replace direct test ownership with authoritative assessment junction | Stops question ownership conflicts and fixes counts                 |
| **P0**   | Bind attempts to question versions                                   | Historical result integrity                                         |
| **P0**   | Separate academic taxonomy from section placement                    | Required for the Reasoning/GK/Maths case                            |
| **P1**   | Introduce `source_occurrence` for PYQs                               | Preserves exact paper history and disputed keys                     |
| **P1**   | Introduce structured rich-document JSON                              | Highlighting, blanks, inline media, rich formatting                 |
| **P1**   | Build shared admin/student renderer                                  | Prevent author-preview/student-render divergence                    |
| **P1**   | Introduce asset UUID + hash-based storage                            | Reliable local/cloud media management                               |
| **P1**   | Add duplicate/variant review workflow                                | Prevent duplicate bank growth without false merges                  |
| **P2**   | Template/parameter support for maths/reasoning                       | Better generation and repetition control                            |
| **P2**   | QTI import/export adapter                                            | Interoperability                                                    |
| **P2**   | Embedding-assisted family suggestions                                | Scale duplicate review                                              |
| **P2**   | Migrate CSV/XLSX import into staged validation pipeline              | Safer bulk ingestion                                                |

The target Question Editor should eventually look conceptually like:

```text
IDENTITY
Family            [Search / New]
Variant ID        [auto]
Version           v3
Source            [PYQ / Original / Imported / AI-assisted]

CONTENT
Language          [English] [Hindi]
[ Bold ][ Italic ][ Underline ][ Highlight ][ Strike ]
[ Sup ][ Sub ][ Inline Math ][ Display Math ]
[ Blank ][ Image ][ Table ][ List ][ Passage ]

QUESTION
┌─────────────────────────────────────────┐
│ Rich structured editor                  │
│ ... highlighted word ...  x² ... [img] │
└─────────────────────────────────────────┘

INTERACTION
Single choice

A  [rich option editor] [image]
B  [rich option editor] [image]
C  [rich option editor] [image]
D  [rich option editor] [image]

ACADEMIC CLASSIFICATION
Primary Subject   Mathematics
Chapter           Algebra
Topic             Quadratic Equations
Secondary         Logical Reasoning
Skill             Equation manipulation

OFFICIAL OCCURRENCE
Exam              SSC CGL
Cycle             2026
Stage             Tier I
Shift             ...
Official Section  Reasoning
Question No.      18

PREVIEW
[Desktop] [Mobile] [English] [Hindi]
```

The key architectural principle is therefore:

> **A question's intellectual identity, editable content version, academic classification, official paper occurrence, assessment placement, options and media should all have separate identities.**

That gives Trstprep the flexibility to recognise that two questions are related without falsely claiming they are identical; preserve exact PYQs while correcting editorial errors; use one GK question in different exam sections; attach images safely to questions/options/passages; render maths and rich text consistently; and keep every old student attempt reproducible even years after the question bank evolves.

The repository audit above is read-only and based on the current GitHub source accessible during this research. I could verify the admin form, option editor, taxonomy loading, KaTeX/sanitisation path, version-history UI, bulk-import file types and backend export/statistics paths, but I did **not** have access to Trstprep's live production database or authenticated learner runtime. Consequently, features described as “recommended” are architectural proposals, and learner-side behaviour that was not exposed clearly in the inspected source should be treated as unverified rather than assumed.

Correct. Trstprep already has question classification down to the subtopic level, so we should preserve and reuse that system.

We don't need another subject–chapter–topic hierarchy. What we need is a relationship layer above and around the existing questions to identify repetitions, variants, and exam appearances.
Updated Trstprep question architecture
#chatgpt-mermaid-_r_2n6_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-_r_2n6_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_2n6_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-_r_2n6_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-_r_2n6_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2n6_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-_r_2n6_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-_r_2n6_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-_r_2n6_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-_r_2n6_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-_r_2n6_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-_r_2n6_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2n6_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2n6_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-_r_2n6_ p{margin:0;}#chatgpt-mermaid-_r_2n6_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2n6_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2n6_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2n6_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-_r_2n6_ .label text,#chatgpt-mermaid-_r_2n6_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2n6_ .node rect,#chatgpt-mermaid-_r_2n6_ .node circle,#chatgpt-mermaid-_r_2n6_ .node ellipse,#chatgpt-mermaid-_r_2n6_ .node polygon,#chatgpt-mermaid-_r_2n6_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-_r_2n6_ .rough-node .label text,#chatgpt-mermaid-_r_2n6_ .node .label text,#chatgpt-mermaid-_r_2n6_ .image-shape .label,#chatgpt-mermaid-_r_2n6_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-_r_2n6_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-_r_2n6_ .rough-node .label,#chatgpt-mermaid-_r_2n6_ .node .label,#chatgpt-mermaid-_r_2n6_ .image-shape .label,#chatgpt-mermaid-_r_2n6_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-_r_2n6_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-_r_2n6_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2n6_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2n6_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-_r_2n6_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-_r_2n6_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_2n6_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-_r_2n6_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_2n6_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-_r_2n6_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_2n6_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2n6_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2n6_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-_r_2n6_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-_r_2n6_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-_r_2n6_ .icon-shape,#chatgpt-mermaid-_r_2n6_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-_r_2n6_ .icon-shape p,#chatgpt-mermaid-_r_2n6_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-_r_2n6_ .icon-shape .label rect,#chatgpt-mermaid-_r_2n6_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-_r_2n6_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-_r_2n6_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-_r_2n6_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].node rect,#chatgpt-mermaid-_r_2n6_ [data-look="neo"].cluster rect,#chatgpt-mermaid-_r_2n6_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-_r_2n6_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-_r_2n6_-gradient);stroke-width:1px;}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-_r_2n6_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-_r_2n6_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2n6_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-_r_2n6_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-_r_2n6_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_2n6_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-_r_2n6_ .node tspan[font-weight="normal"],#chatgpt-mermaid-_r_2n6_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-_r_2n6_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-_r_2n6_ .node rect,#chatgpt-mermaid-_r_2n6_ .node circle,#chatgpt-mermaid-_r_2n6_ .node ellipse,#chatgpt-mermaid-_r_2n6_ .node polygon,#chatgpt-mermaid-_r_2n6_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-_r_2n6_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-_r_2n6_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-_r_2n6_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-_r_2n6_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-_r_2n6_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Question FamilyQuestion VariantsQuestion Record — Unique IDExisting ClassificationSection / Subject → Chapter →Topic → SubtopicExam PaperYear / Date / Shift / SetOptions — Unique IDs

What stays and what gets added?
Component Decision
Section classification Keep existing
Subject classification Keep existing
Chapter classification Keep existing
Topic classification Keep existing
Subtopic classification Keep existing
Question Family ID Add
Question Variant ID Add
Unique option identity Add or standardize
Exam/date/shift occurrence link Extend
Duplicate and similarity relationships Add

Important distinction: Section vs Subject
Suppose SSC CGL asks a mathematics-based question in the Reasoning section.
Field Value
Exam SSC CGL
Date 16 October 2026
Shift Shift 3
Exam section Reasoning
Actual subject Mathematics
Chapter Arithmetic
Topic Number Series
Subtopic Missing Number

These values are illustrative.

We should keep two independent relationships:

- Where the question appeared: exam → paper → section.
- What the question belongs to academically: subject → chapter → topic → subtopic.
  That way, the same question can appear in the Reasoning section of one exam and Mathematics section of another without changing its academic classification.

For questions genuinely spanning multiple subjects or subtopics, we can add secondary classification links while retaining the existing primary classification.
Final rule for repeated questions
For every occurrence:

1. Generate a new Question ID.
2. Generate unique IDs for its displayed options.
3. Preserve the existing classification.
4. Link to the appropriate Question Family and Variant.
5. Link to its exact exam, date, shift, paper, and question number.
6. Preserve its original content and answer key.
   Therefore, the database upgrade should focus on question relationships, repeated-question detection, unique option tracking, and exam occurrence history—not rebuilding Trstprep's classification system.

I'll treat the existing section-to-subtopic hierarchy as the foundation for the question-bank architecture.

You're right. My previous example incorrectly classified a typical **Number Series reasoning question under Mathematics**. That could create exactly the confusion you're trying to prevent in Trstprep.

The solution is to distinguish **question classification, exam placement, and related concepts**.

## **1. Correct classification example**

For an SSC CGL missing-number question:

| Field                         | Correct value                        |
| ----------------------------- | ------------------------------------ |
| Exam                          | SSC CGL 2026                         |
| Date                          | 16 October 2026                      |
| Shift                         | Shift 3                              |
| Exam section                  | Reasoning                            |
| **Subject**                   | **Reasoning**                        |
| Chapter                       | Number Series                        |
| Topic                         | Missing Number                       |
| Subtopic                      | Appropriate pattern type             |
| Related mathematical concepts | Arithmetic operations, if applicable |

These are illustrative classifications, not a verified record of that shift.

The question stays under the **Reasoning subject**, even if solving it requires mathematical calculations.

## **2. What if the same question belongs to different subjects?**

Consider:

**Find the missing number: 2, 6, 12, 20, 30, ?**

This could appear in:

- A Reasoning section as a Number Series question.
- A Mathematics section as a Number Pattern question.

We should allow different classification paths without losing the relationship between the questions.

\#chatgpt-mermaid-\_r_2nr\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2nr\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2nr\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2nr\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_2nr\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2nr\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2nr\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2nr\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2nr\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2nr\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2nr\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2nr\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2nr\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2nr\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_2nr\_ p{margin:0;}#chatgpt-mermaid-\_r_2nr\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2nr\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2nr\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2nr\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2nr\_ .label text,#chatgpt-mermaid-\_r_2nr\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2nr\_ .node rect,#chatgpt-mermaid-\_r_2nr\_ .node circle,#chatgpt-mermaid-\_r_2nr\_ .node ellipse,#chatgpt-mermaid-\_r_2nr\_ .node polygon,#chatgpt-mermaid-\_r_2nr\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_2nr\_ .rough-node .label text,#chatgpt-mermaid-\_r_2nr\_ .node .label text,#chatgpt-mermaid-\_r_2nr\_ .image-shape .label,#chatgpt-mermaid-\_r_2nr\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2nr\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2nr\_ .rough-node .label,#chatgpt-mermaid-\_r_2nr\_ .node .label,#chatgpt-mermaid-\_r_2nr\_ .image-shape .label,#chatgpt-mermaid-\_r_2nr\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2nr\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2nr\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2nr\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2nr\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_2nr\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_2nr\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_2nr\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2nr\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2nr\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_2nr\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2nr\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2nr\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2nr\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2nr\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2nr\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2nr\_ .icon-shape,#chatgpt-mermaid-\_r_2nr\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_2nr\_ .icon-shape p,#chatgpt-mermaid-\_r_2nr\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_2nr\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2nr\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2nr\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2nr\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2nr\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2nr\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2nr\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2nr\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2nr\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2nr\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2nr\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2nr\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_2nr\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_2nr\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2nr\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2nr\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_2nr\_ .node rect,#chatgpt-mermaid-\_r_2nr\_ .node circle,#chatgpt-mermaid-\_r_2nr\_ .node ellipse,#chatgpt-mermaid-\_r_2nr\_ .node polygon,#chatgpt-mermaid-\_r_2nr\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2nr\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2nr\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2nr\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2nr\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2nr\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Shared Question Family F-101Question Q-1001SSC CGL · ReasoningQuestion Q-2005Another Exam · MathematicsReasoning → Number Series→ Missing NumberMathematics → NumberPatterns→ Sequences

Both appearances have different Question IDs and their own valid classifications, but the same family connects them.

## **3. Preventing incorrect links**

The most important rule is:

**Never identify a chapter or topic using its name alone. Always use its unique ID and complete parent hierarchy.**

For example:

| ID       | Classification                               |
| -------- | -------------------------------------------- |
| `CH-101` | Reasoning → Number Series                    |
| `CH-205` | Mathematics → Number Series                  |
| `TP-301` | Reasoning → Number Series → Missing Number   |
| `TP-409` | Mathematics → Number Series → Missing Number |

Even if the chapter or topic names match, these are separate records.

The admin form should enforce:

1. Selecting a subject filters its available chapters.
2. Selecting a chapter filters its topics.
3. Selecting a topic filters its subtopics.
4. Changing a parent clears incompatible child selections.
5. The backend rejects invalid parent–child combinations.
6. Duplicate-question detection suggests related questions without automatically merging their classifications.

## **4. My recommendation: Three independent relationships**

| Relationship               | Purpose                                               | Example                                    |
| -------------------------- | ----------------------------------------------------- | ------------------------------------------ |
| **Primary classification** | Where this question belongs in your existing taxonomy | Reasoning → Number Series → Missing Number |
| **Exam placement**         | Where the question actually appeared                  | SSC CGL → Tier 1 → Reasoning → Shift 3     |
| **Related concepts**       | Other knowledge used to solve it                      | Addition, multiplication, differences      |

A question can have one primary classification and multiple related concepts.

For genuinely interdisciplinary questions, we can also support secondary classification links, but those should be explicit and distinguishable from the primary classification.

### **One important database decision**

Because Trstprep already stores `subject_id`, `chapter_id`, `topic_id`, and `subtopic_id`, we should retain those as the primary classification fields.

We can add a small relational table such as `question_classification_links` for secondary classifications, with fields like:

- `question_id`
- `subject_id`
- `chapter_id`
- `topic_id`
- `subtopic_id`
- `relation_type` (`primary`, `secondary`, `related_concept`)
- `verified_by`

The primary classification must be validated against the existing hierarchy. Related concepts should not silently change it.

**Final principle:** A question's subject is not determined merely by the formulas or facts used to solve it. Its classification depends on the question's actual assessment purpose and context. Related concepts and repeated appearances should be connected separately.

This will let Trstprep recognize connections between Reasoning, Maths, English, and GK questions without mixing their chapters or corrupting the existing classification system.

Yes, **Reasoning has topics such as Number Series, Coding-Decoding, Analogy, and Syllogism.** But there's an important distinction:

**SSC officially specifies Reasoning topics, not a fixed Chapter → Topic → Subtopic hierarchy.**

I checked the [official SSC CGL 2026 notification, Section 13.10.1](https://ssc.gov.in/api/attachment/uploads/masterData/NoticeBoards/Notice_of_adv_cgl_2026.pdf?utm_source=chatgpt.com). It explicitly includes Number Series, Figural Series, Semantic Series, Coding-Decoding, Numerical Operations, and other reasoning topics.&#x20;

[image](https://www.google.com/s2/favicons?domain=https://ssc.gov.in&sz=32)

ssc.gov.in

### **How Trstprep should organize Reasoning**

Since Trstprep already has Chapter → Topic → Subtopic classification, we can organize the official topics into learning chapters.

Here is a suggested structure, not SSC's official chapter structure:

| Subject   | Chapter              | Topic                 | Subtopic                   |
| --------- | -------------------- | --------------------- | -------------------------- |
| Reasoning | Series               | Number Series         | Missing Number             |
| Reasoning | Series               | Number Series         | Wrong Number               |
| Reasoning | Series               | Alphabet Series       | Letter Patterns            |
| Reasoning | Series               | Figural Series        | Missing Figure             |
| Reasoning | Analogy              | Number Analogy        | Mathematical Relationships |
| Reasoning | Analogy              | Word Analogy          | Semantic Relationships     |
| Reasoning | Classification       | Number Classification | Odd One Out                |
| Reasoning | Coding-Decoding      | Letter Coding         | Letter Shifting            |
| Reasoning | Logical Reasoning    | Syllogism             | Conclusions                |
| Reasoning | Non-Verbal Reasoning | Paper Folding         | Hole Punching              |

### **Example: Missing Number**

Question: `2, 6, 12, 20, 30, ?`

The appropriate classification would be:

Subject

**Reasoning**

Chapter

Series

Topic

Number Series

Subtopic

Missing Number

Notice that **Mathematics → Arithmetic is not part of its primary classification**.

Mathematical operations used to solve it can be connected as related concepts without changing the subject.

### **One improvement I recommend**

Before adding family IDs and duplicate-question links, we should audit Trstprep's existing classification data for:

1. Chapters incorrectly placed under another subject.
2. Topics treated as chapters in some places and subtopics in others.
3. Duplicate chapter/topic names with inconsistent parent IDs.
4. Questions classified under Mathematics merely because they contain numbers.
5. Reasoning questions requiring GK or English knowledge.
6. Missing intermediate hierarchy levels.

**My recommendation:** Keep your existing four-level taxonomy, but make its levels consistent. For SSC Reasoning, `Series → Number Series → Missing Number` is a sensible learning hierarchy.

The official SSC syllabus should determine which topics must be covered; Trstprep can decide how to group them into chapters and subtopics for learning and question management.

Exactly. **Some topics genuinely overlap between Mathematics and Reasoning.** This means Trstprep should support **multiple classifications for one question**, without mixing up the two subjects.

For example, Number Series can appear under:

- **Reasoning → Series → Number Series → Missing Number**
- **Mathematics → Sequences and Series → Number Patterns → Missing Term**

The names may overlap, but their classification IDs and parent hierarchies must remain separate.

## **How I recommend handling this**

\#chatgpt-mermaid-\_r_2pj\_{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;fill:rgb(13, 13, 13);}@keyframes edge-animation-frame{from{stroke-dashoffset:0;}}@keyframes dash{to{stroke-dashoffset:0;}}#chatgpt-mermaid-\_r_2pj\_ .edge-animation-slow{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 50s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2pj\_ .edge-animation-fast{stroke-dasharray:9,5!important;stroke-dashoffset:900;animation:dash 20s linear infinite;stroke-linecap:round;}#chatgpt-mermaid-\_r_2pj\_ .error-icon{fill:rgb(243, 243, 243);}#chatgpt-mermaid-\_r_2pj\_ .error-text{fill:rgb(13, 13, 13);stroke:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2pj\_ .edge-thickness-normal{stroke-width:1px;}#chatgpt-mermaid-\_r_2pj\_ .edge-thickness-thick{stroke-width:3.5px;}#chatgpt-mermaid-\_r_2pj\_ .edge-pattern-solid{stroke-dasharray:0;}#chatgpt-mermaid-\_r_2pj\_ .edge-thickness-invisible{stroke-width:0;fill:none;}#chatgpt-mermaid-\_r_2pj\_ .edge-pattern-dashed{stroke-dasharray:3;}#chatgpt-mermaid-\_r_2pj\_ .edge-pattern-dotted{stroke-dasharray:2;}#chatgpt-mermaid-\_r_2pj\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2pj\_ .marker.cross{stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2pj\_ svg{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:16px;}#chatgpt-mermaid-\_r_2pj\_ p{margin:0;}#chatgpt-mermaid-\_r_2pj\_ .label{font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2pj\_ .cluster-label text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2pj\_ .cluster-label span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2pj\_ .cluster-label span p{background-color:transparent;}#chatgpt-mermaid-\_r_2pj\_ .label text,#chatgpt-mermaid-\_r_2pj\_ span{fill:rgb(13, 13, 13);color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2pj\_ .node rect,#chatgpt-mermaid-\_r_2pj\_ .node circle,#chatgpt-mermaid-\_r_2pj\_ .node ellipse,#chatgpt-mermaid-\_r_2pj\_ .node polygon,#chatgpt-mermaid-\_r_2pj\_ .node path{fill:rgb(222, 234, 251);stroke:rgb(83, 154, 248);stroke-width:1px;}#chatgpt-mermaid-\_r_2pj\_ .rough-node .label text,#chatgpt-mermaid-\_r_2pj\_ .node .label text,#chatgpt-mermaid-\_r_2pj\_ .image-shape .label,#chatgpt-mermaid-\_r_2pj\_ .icon-shape .label{text-anchor:middle;}#chatgpt-mermaid-\_r_2pj\_ .node .katex path{fill:#000;stroke:#000;stroke-width:1px;}#chatgpt-mermaid-\_r_2pj\_ .rough-node .label,#chatgpt-mermaid-\_r_2pj\_ .node .label,#chatgpt-mermaid-\_r_2pj\_ .image-shape .label,#chatgpt-mermaid-\_r_2pj\_ .icon-shape .label{text-align:center;}#chatgpt-mermaid-\_r_2pj\_ .node.clickable{cursor:pointer;}#chatgpt-mermaid-\_r_2pj\_ .root .anchor path{fill:rgb(143, 143, 143)!important;stroke-width:0;stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2pj\_ .arrowheadPath{fill:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2pj\_ .edgePath .path{stroke:rgb(143, 143, 143);stroke-width:1px;}#chatgpt-mermaid-\_r_2pj\_ .flowchart-link{stroke:rgb(143, 143, 143);fill:none;}#chatgpt-mermaid-\_r_2pj\_ .edgeLabel{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_2pj\_ .edgeLabel p{background-color:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2pj\_ .edgeLabel rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2pj\_ .labelBkg{background-color:rgba(252, 252, 252, 0.5);}#chatgpt-mermaid-\_r_2pj\_ .cluster rect{fill:rgb(243, 243, 243);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2pj\_ .cluster text{fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2pj\_ .cluster span{color:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2pj\_ div.mermaidTooltip{position:absolute;text-align:center;max-width:200px;padding:2px;font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";font-size:12px;background:rgb(243, 243, 243);border:1px solid rgba(0, 0, 0, 0.1);border-radius:2px;pointer-events:none;z-index:100;}#chatgpt-mermaid-\_r_2pj\_ .flowchartTitleText{text-anchor:middle;font-size:18px;fill:rgb(13, 13, 13);}#chatgpt-mermaid-\_r_2pj\_ rect.text{fill:none;stroke-width:0;}#chatgpt-mermaid-\_r_2pj\_ .icon-shape,#chatgpt-mermaid-\_r_2pj\_ .image-shape{background-color:rgb(252, 252, 252);text-align:center;}#chatgpt-mermaid-\_r_2pj\_ .icon-shape p,#chatgpt-mermaid-\_r_2pj\_ .image-shape p{background-color:rgb(252, 252, 252);padding:2px;}#chatgpt-mermaid-\_r_2pj\_ .icon-shape .label rect,#chatgpt-mermaid-\_r_2pj\_ .image-shape .label rect{opacity:0.5;background-color:rgb(252, 252, 252);fill:rgb(252, 252, 252);}#chatgpt-mermaid-\_r_2pj\_ .label-icon{display:inline-block;height:1em;overflow:visible;vertical-align:-0.125em;}#chatgpt-mermaid-\_r_2pj\_ .node .label-icon path{fill:currentColor;stroke:revert;stroke-width:revert;}#chatgpt-mermaid-\_r_2pj\_ .node .neo-node{stroke:rgb(83, 154, 248);}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].node rect,#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].cluster rect,#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].node polygon{stroke:url(#chatgpt-mermaid-\_r_2pj\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].swimlane.cluster rect{filter:none;}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].node path{stroke:url(#chatgpt-mermaid-\_r_2pj\_-gradient);stroke-width:1px;}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].node .outer-path{filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].node .neo-line path{stroke:rgb(83, 154, 248);filter:none;}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].node circle{stroke:url(#chatgpt-mermaid-\_r_2pj\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].node circle .state-start{fill:#000000;}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].icon-shape .icon{fill:url(#chatgpt-mermaid-\_r_2pj\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2pj\_ [data-look="neo"].icon-shape .icon-neo path{stroke:url(#chatgpt-mermaid-\_r_2pj\_-gradient);filter:drop-shadow( 1px 2px 2px rgba(185,185,185,1));}#chatgpt-mermaid-\_r_2pj\_ .node text{font-size:14px;font-weight:600;letter-spacing:normal;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_2pj\_ .edgeLabels text{font-size:13px;font-weight:600;letter-spacing:-0.08px;fill:rgb(0, 79, 153);}#chatgpt-mermaid-\_r_2pj\_ .node tspan[font-weight="normal"],#chatgpt-mermaid-\_r_2pj\_ .edgeLabels tspan[font-weight="normal"]{font-weight:600;}#chatgpt-mermaid-\_r_2pj\_ .edgeLabel .label rect{opacity:1;rx:13px;ry:13px;fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-width:1px;}#chatgpt-mermaid-\_r_2pj\_ .node rect,#chatgpt-mermaid-\_r_2pj\_ .node circle,#chatgpt-mermaid-\_r_2pj\_ .node ellipse,#chatgpt-mermaid-\_r_2pj\_ .node polygon,#chatgpt-mermaid-\_r_2pj\_ .node path{fill:rgb(229, 243, 255);stroke:rgba(0, 0, 0, 0.1);stroke-width:1px;}#chatgpt-mermaid-\_r_2pj\_ .node rect{rx:16px;ry:16px;}#chatgpt-mermaid-\_r_2pj\_ .mermaid-decision .label-container{fill:rgb(245, 250, 255);stroke:rgb(206, 219, 229);stroke-dasharray:2,2;}#chatgpt-mermaid-\_r_2pj\_ .edgePaths .flowchart-link{stroke:rgb(143, 143, 143);stroke-width:1px;stroke-linecap:round;stroke-linejoin:round;}#chatgpt-mermaid-\_r_2pj\_ .marker{fill:rgb(143, 143, 143);stroke:rgb(143, 143, 143);}#chatgpt-mermaid-\_r_2pj\_ :root{--mermaid-font-family:-apple-system-body,ui-sans-serif,-apple-system,system-ui,"Segoe UI",Helvetica,"Apple Color Emoji",Arial,sans-serif,"Segoe UI Emoji","Segoe UI Symbol";}Question Q-1001Reasoning ClassificationMathematics ClassificationExam Appearance

### **Example**

**Question:** Find the missing number: 2, 6, 12, 20, 30, ?

| Field        | Classification 1 | Classification 2                     |
| ------------ | ---------------- | ------------------------------------ |
| Subject      | Reasoning        | Mathematics                          |
| Chapter      | Series           | Sequences and Series                 |
| Topic        | Number Series    | Number Patterns                      |
| Subtopic     | Missing Number   | Missing Term                         |
| Relationship | Primary          | Secondary, if educationally relevant |

If this question appears in the **Reasoning section of SSC CGL**, Reasoning is the primary classification for that exam appearance.

If it appears in the Mathematics section of another exam, that appearance can have Mathematics as its primary classification.

The question family remains shared.

## **Important: Don't duplicate questions unnecessarily**

We need two distinct mechanisms:

1. **Multiple classifications:** One question can link to two or more existing taxonomy paths.
2. **Multiple exam occurrences:** Every actual exam appearance gets a unique Question ID and unique Option IDs, as you requested.

For the database, I recommend adding a many-to-many relationship table:

`question_classification_links`

| question_id | classification_path_id   | role      |
| ----------- | ------------------------ | --------- |
| Q-1001      | REASONING-SERIES-MISSING | Primary   |
| Q-1001      | MATHS-SEQUENCES-MISSING  | Secondary |

The existing `subject_id`, `chapter_id`, `topic_id`, and `subtopic_id` fields can continue representing the primary classification.

The new table handles additional classifications.

### **One further improvement**

We should introduce a shared **Concept ID** for overlapping concepts.

For example:

- Concept: `CONCEPT-001` — Numerical Patterns
- Reasoning topic: `TOPIC-R-105`
- Mathematics topic: `TOPIC-M-207`

Both topics can reference the same concept without becoming the same topic.

That gives us three independent things:

- **Classification:** Where the question belongs in a syllabus.
- **Concept:** What knowledge or skill the question tests.
- **Exam occurrence:** Where and when the question appeared.

**This is the architecture I recommend for Trstprep.** It preserves your existing subject-to-subtopic hierarchy while allowing questions to be connected across Mathematics, Reasoning, English, and GK accurately.

# Trstprep Core Admin, Question Bank and Content Architecture Audit

## Executive summary and verification boundary

This audit covers **Admin groups 3, 4 and 5 only**—Exams & Categories, Assessments, and Study Materials—together with their 17 sidebar screens, major internal tabs and editors, backend contracts, PostgreSQL relationships, learner rendering, storage, yearly exam-cycle behaviour and the proposed long-term question-bank model. Analytics is deliberately not treated as a primary module. The repository is public and its `master` branch was directly accessible for this review on **26 November 2026**. GitHub currently shows 221 commits on `master`; the repository-authored `docs/REPO_BRAIN.md` reports `e9812f2` as its synchronised HEAD on 13 November 2026. GitHub's rendered repository page did not expose a newer SHA during this audit, so findings below should be read as **“current master files fetched on 26 November 2026” rather than a cryptographically pinned claim that e9812f2 is still today's exact HEAD**. citeturn151832view1turn939241view0

The repository is materially more developed than a prototype: it has separate learner, admin and backend applications; PostgreSQL/Supabase; pgvector; object-storage support; an admin permission chain; a content pipeline; and a Graphify-generated code graph. Repository documentation reports 60 admin manager components, 151 migration files in the latest repo-brain snapshot, and 1,159 passing tests as of its last synchronisation. Those are **repository-reported test results, not tests executed by this audit**. citeturn151832view1turn939241view0

The strongest architectural conclusion is that Trstprep should **not rebuild its existing educational taxonomy**. The current system already has subjects, chapters, topics, subtopics and section relationships; the work needed is to make those IDs authoritative and to add missing relationships around them. The largest structural changes should instead be:

| Area                | Recommendation                                                                                                                                                      |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exam configuration  | Separate permanent exam identity from yearly `exam_seasons`; make **Series × Stage** the scope for category trees and pattern versions.                             |
| Test categories     | Keep reusable global category definitions, but assign/configure them per **test-series stage**, including local parent, order and visibility.                       |
| Sections            | Separate reusable section/paper/module templates from instances attached to an actual test.                                                                         |
| Questions           | Preserve every real official appearance as a distinct occurrence with its own UUID and option UUIDs; connect repetitions by family/variant relationships.           |
| Taxonomy            | Preserve the existing Section/Subject → Chapter → Topic → Subtopic hierarchy and add only optional secondary classification/concept links.                          |
| Test/quiz placement | Make junction tables authoritative; stop relying simultaneously on `questions.test_id` and `test_questions`.                                                        |
| Rich content        | Move from plain text plus index-based options toward versioned structured rich-content JSON with stable option/blank/media IDs.                                     |
| Media               | Store relational metadata in PostgreSQL and bytes in object storage/local object directories; use ID-based logical filenames and hash-based physical deduplication. |
| Year rollover       | Never “change 2026 to 2027” on 1 January. Create a new season and draft configuration while retaining all historical papers and attempts.                           |

Several code defects deserve action before broad content import. The most serious verified ones are: two publication paths enforce different readiness rules; question-junction synchronisation can fail without failing the question operation; selected test sections can be reassigned from another test; single and bulk unpublish create different active states; Subject Hierarchy's subtopic form writes to the topic endpoint; Content Management merges rows from two different entity sets by naked numeric ID; and the study-material listing performs multiple count queries per row while labelling chapter count as `topics`. These are source-level findings, not hypothetical future-design concerns. citeturn790239view0turn790239view1turn671781view3turn613989view0turn613989view1turn580369view3

### Current and target dependency map

```mermaid
flowchart LR
    subgraph M3["3 · Exams & Categories"]
        EC["Exam Category"]
        E["Exam Master"]
        CY["Exam Season / Recruitment Cycle"]
        TS["Test Series"]
        SS["Series × Stage"]
        CAT["Scoped Test Category Tree"]
        PAT["Pattern Version"]
        STPL["Section / Paper / Module Templates"]
    end

    subgraph M5["5 · Study Materials"]
        SUB["Existing Subject"]
        CH["Existing Chapter"]
        TOP["Existing Topic"]
        ST["Existing Subtopic"]
        RES["Notes · Video · PDF"]
    end

    subgraph M4["4 · Assessments"]
        T["Test"]
        SEC["Owned Test Section Instances"]
        QP["Question Placements"]
        Q["Question Bank"]
        QUIZ["Quiz / Practice"]
        ATT["Learner Attempts"]
    end

    EC --> E
    E --> CY
    CY --> TS
    TS --> SS
    SS --> CAT
    SS --> PAT
    PAT --> STPL

    SUB --> CH --> TOP --> ST
    TOP --> RES
    ST --> RES

    SS --> T
    CAT --> T
    STPL --> SEC
    T --> SEC
    T --> QP
    Q --> QP
    Q --> QUIZ
    Q --> SUB
    Q --> CH
    Q --> TOP
    Q --> ST
    T --> ATT
```

The important distinction is that **Module 3 supplies assessment context, Module 5 supplies educational classification/content, and Module 4 creates placements and attempts**. None should “own” the other two's canonical records.

## Admin groups, subpages and form contracts

### Exams & Categories

The six screens in this group should be treated as configuration/master-data tools rather than independent CRUD islands. Current source demonstrates several aliases and compatibility layers already exist: the exam API supports both numeric and business IDs, the test-category route supports `stageIds` and separate series links, and the Sections manager contains a large preset/paper/session structure. citeturn474552view0turn474552view1turn735174view1

| Screen              | Current form / behaviour found                                                                                                                                                                                                                                                                                            | Keep                                                                                    | Change, add or derive                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Exam Categories** | `id`, label, icon, slug, display order, active; edit hydration deliberately resolves business key separately from row ID. citeturn735174view2                                                                                                                                                                          | Label, icon, order, active.                                                             | Make `category_id`/business code immutable after creation; slug may remain editable only if routes do not depend on it. Do not use UI row `id` interchangeably with the business key.           |
| **Exam Manager**    | Current form holds exam ID, title/full name, category, notification, one `seriesId`, eligibility, age limit, syllabus, display order, `year`, active. Backend persists `series_id` and `year`. citeturn613989view3                                                                                                     | Permanent exam name, code, category, description, eligibility basics, display settings. | **Remove `year` and single `seriesId` from the permanent master as authoritative fields.** A permanent exam can have many seasons and many series. Keep legacy adapters until data is migrated. |
| **Exam Seasons**    | Backend already has `/exam-seasons`: exam, season slug, year, title, notification/application/exam/result dates, vacancies and status. citeturn613989view3                                                                                                                                                             | Reuse this instead of inventing a second “cycle” system.                                | Expose it clearly in the admin UI; add optional `cycle_code`, date-range/shift metadata policy and lifecycle status.                                                                            |
| **Stages**          | Stages are reusable and can be associated with exams; Test Series code contains substantial matching logic for multiple exam ID forms. citeturn735174view0                                                                                                                                                             | Canonical stage identity: Tier I, Tier II, CBT 1, Mains, etc.                           | Do **not** make a global stage contain all series-specific categories/pattern rules. Introduce a `series_stage` instance that references the reusable stage.                                    |
| **Test Categories** | Current API stores a global hierarchy; it accepts `stageIds`, while `test_category_series` separately stores category↔series links. The GET query returns series relationships but that relationship contains no stage dimension. citeturn474552view1                                                                  | Reusable category names/types such as Full Mock, Sectional, PYQ.                        | Add **Series × Stage scoped assignment**. Independent `stageIds[]` and `testSeriesId[]` cannot precisely state “this child belongs to this stage of this series”.                               |
| **Sections**        | Manager currently includes category/test/series/stage, duration + `time_limit`, passing marks, marks/question, negative marks, expected questions, paper, session, section code, qualifying status, shuffling and instructions. It even labels `duration` as legacy and `time_limit` as preferred. citeturn735174view1 | Scoring, timing, instructions, paper/module/section identifiers.                        | Split **template** fields from **test-owned instance** fields; remove duplicate duration semantics; derive totals where possible.                                                               |
| **Tag Configs**     | Tags include route/filter behaviour and presets such as live tests/PYP. citeturn735174view3                                                                                                                                                                                                                            | Tags as discoverability/presentation metadata.                                          | Do not make tag values substitute for structural fields such as `is_live`, PYQ provenance, cycle or category. Validate route/filter keys against an allow-list.                                 |

The current Exam Manager/backend overlap is especially important. The existing API already has a proper year-wise `examSeasons` entity, yet the permanent exam record also accepts a `year` and a single `seriesId`. citeturn613989view3 This is exactly where annual rollover confusion can arise. The preferred target is:

```text
exam_category
  └── exam_master
        ├── exam_season 2026
        │     ├── series A
        │     └── series B
        └── exam_season 2027
              ├── series A
              └── series B
```

A `test_series` should belong to one season/cycle where year-specific preparation matters, while the exam master remains permanent.

### Assessments

The six assessment screens contain the largest integrity risk because their changes can affect learner-facing tests. The Test form currently has test-series/category/subcategory levels, mock/PYP/live type, duration, negative marking, difficulty, section timing, Pro/coming-soon/live flags, tags, stage IDs, section IDs and scheduling. Its category selector traverses the supplied global hierarchy by parent ID/depth; it does not itself model a `series_stage_category` assignment. citeturn671781view1turn196198view3

| Screen                 | Current direction                                                                                                                                                                                                                                   | Target field contract                                                                                                                                                                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Test Series**        | Current code resolves exam/category/stage identities using multiple aliases and representations. citeturn735174view0                                                                                                                             | `id`, title, slug, `exam_season_id` **required**, access/pricing, active/pinned, description/tags. Stages should live in `series_stage`; changing exam/season must invalidate incompatible stage selections.                                                               |
| **Tests**              | Current form contains series, category/subcategory levels, type, duration, difficulty, stage IDs, section IDs, live scheduling and flags. citeturn671781view1                                                                                    | Require `series_stage_id`; derive exam + season; require scoped category assignment; separate `test_mode` (`mock`,`pyq`,`practice`) from live delivery schedule; derive question/mark totals; PYQ metadata conditional; live fields conditional.                           |
| **Questions**          | Current Question Manager has English/Hindi text, type, category, subject, chapter, topic, section, difficulty, marks, options, correct-option index, explanation, image, passage and test/series references. citeturn196198view0turn390859view0 | Preserve current taxonomy but add visible subtopic selection, stable option UUIDs, rich-content version ID, origin/provenance, family/variant links and official occurrence metadata where applicable. Test membership belongs in placement tables, not the question core. |
| **Quizzes**            | Current quiz form has title, subject/chapter/topic, duration/marks/difficulty, shuffle, answer visibility, access, status/tags and a question picker. citeturn196198view1                                                                        | Use canonical taxonomy IDs rather than names where any text alias remains; `quiz_questions` should be many-to-many with order and marks. A question being used in Quiz B must not cease belonging to Quiz A.                                                               |
| **Practice Questions** | Current form contains bilingual text/options/explanations, subject/chapter/topic, type, scoring, hint, status/tags and image. It does not expose subtopic in the default state shown. citeturn196198view2                                        | Reuse the same question-bank entity, rich editor and complete existing taxonomy. `is_practice` should describe eligibility/placement, not fork the question schema.                                                                                                        |
| **Test Results**       | Learner attempts/results are downstream records. The learner route graph includes active attempt, result and review views. citeturn939241view0                                                                                                   | Read-only operationally. Add filters for exam season, series-stage, official section and taxonomy; corrections must be versioned/recalculated, never hand-edit historical answers.                                                                                         |

The **edit hydration rule** should be identical across all cascading forms: hydrate the top parent first, fetch allowed children, then hydrate the saved child. On user change, clear invalid descendants. For a Test that means `season → series → series_stage → scoped category path → section template/instances`; for taxonomy it means `subject → chapter → topic → subtopic`. Never silently select the first valid replacement if an old saved ID has become invalid; show an integrity warning.

Backend validation must mirror these filters. UI filtering is convenience, not integrity.

### Study Materials

The Study Material area currently contains overlapping representations. `ContentManagement.jsx` explicitly comments that `studyMaterials` replaces a previous “subjects (wrong table)” assumption, then deliberately merges `/admin/subjects-list`, `/admin/study-materials` and `/admin/subjects`; rows are deduplicated using the naked ID string. Two unrelated tables can therefore both contain numeric `1` and be treated as one object. citeturn613989view1

| Screen/tab                          | Current behaviour                                                                                                                                                                       | Target                                                                                                                                                      |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Study Materials → Subjects**      | Existing subject CRUD/hierarchy.                                                                                                                                                        | Keep as the authoritative educational subject hierarchy; stable IDs.                                                                                        |
| **Study Materials → Topics**        | Existing topic/chapter relationships.                                                                                                                                                   | Keep; enforce full parent path at API level.                                                                                                                |
| **Curriculum Builder**              | Existing richer hierarchy operations, including subtopic-capable backend/service paths found elsewhere in the repo.                                                                     | Make its API contracts the canonical hierarchy editor and reuse components elsewhere rather than maintaining parallel logic.                                |
| **Subject Relations**               | Relationship management/viewing exists.                                                                                                                                                 | Use primarily to diagnose/make explicit relations; surface orphan and cross-parent violations.                                                              |
| **Subject Hierarchy**               | Fetches subjects, topics and chapters. For `formLevel === "subtopic"` it builds `parentTopic/topicId` but posts/puts to `/admin/topics`, not `/admin/subtopics`. citeturn613989view0 | Fix to the canonical subtopic endpoint/schema and share the exact form with Curriculum Builder.                                                             |
| **Current Affairs**                 | Repository identifies current-affairs learner and admin functionality. citeturn939241view0                                                                                           | Keep article identity/date/category/body; add explicit taxonomy links, exam applicability and source/provenance without forcing each article into one exam. |
| **Blogs & Articles**                | Editorial content module.                                                                                                                                                               | Treat as publishing content, not curriculum hierarchy. Featured image, slug/status/author/tags should be explicitly editable and hydrated.                  |
| **Content Manager → Videos**        | Content type endpoint `/admin/subject-videos`; shared hierarchy filters. citeturn613989view1                                                                                         | Dedicated video edit schema: title, asset/source URL, thumbnail, duration, rights/access, hierarchy links, DRM/encryption fields where applicable.          |
| **Content Manager → PDFs**          | Endpoint `/admin/subject-pdfs`. citeturn613989view1                                                                                                                                  | Dedicated PDF schema: source asset, page count/checksum, hierarchy, language, rights and visibility.                                                        |
| **Content Manager → Notes**         | Uses `/admin/study-materials`. citeturn613989view1                                                                                                                                   | Dedicated rich-note document/version; avoid treating a curriculum container as if it were merely a note asset.                                              |
| **Content Manager → Tests/Quizzes** | Uses `/admin/topic-tests`. citeturn613989view1                                                                                                                                       | Association editor: `topic_id`, `assessment_id`, assessment type, order/visibility. It should not share an edit payload meant for a video/PDF/note.         |

The Content Manager does correctly clear chapter/topic when higher parents change and fetches topics by selected chapter. citeturn613989view2 However, its top-level data merge is architecturally unsafe, and its generic edit state begins with only `title`, `description`, `studyMaterialId`, `chapterId` and `topicId`, later adding only a few video security fields. That is insufficient as the sole editor contract for four materially different resource types. citeturn474552view3turn613989view2

## Exam cycles, series-stage categories and flexible exam structures

### The correct yearly model

Trstprep already has the right starting primitive: `exam_seasons`. The backend season contract contains `examId`, `seasonSlug`, `year`, title, notification/application dates, an exam date, result date, vacancy total and status. citeturn613989view3 Therefore the lowest-risk improvement is **extend/reuse exam seasons instead of introducing another parallel “exam cycle” table**.

Three dates/concepts must remain independent:

| Concept                 | Example                        | Rule                                                          |
| ----------------------- | ------------------------------ | ------------------------------------------------------------- |
| Recruitment/exam season | SSC CGL 2026                   | Determines official cycle identity.                           |
| Actual paper date       | 12 January 2027                | Does **not** turn the paper into “SSC CGL 2027”.              |
| Preparation offering    | “SSC CGL 2027 Complete Series” | Commercial/learning product; may include older official PYQs. |

Thus a 2026 recruitment paper conducted in 2027 keeps:

```text
exam_season = SSC CGL 2026
conducted_at = 2027-01-12
paper_year_label = 2026
```

A new 2027 preparation series can **reference** that paper as a PYQ placement without cloning it into a fake 2027 official occurrence.

### Why Test Category must be Series × Stage scoped

The current category API separates `stageIds` on a category from rows in `test_category_series`, and the latter contains only `test_category_id` and `test_series_id`. citeturn474552view1 This means the data model can express:

```text
Category A is used by Series X
Category A is relevant to Stage 1 and Stage 2
```

but not robustly:

```text
In Series X:
  Stage 1 uses Category A with children A1/A2
  Stage 2 uses Category A with different children A3/A4
```

The target should therefore introduce an assignment/configuration layer rather than duplicate global categories:

```mermaid
erDiagram
    EXAM ||--o{ EXAM_SEASON : has
    EXAM_SEASON ||--o{ TEST_SERIES : offers
    TEST_SERIES ||--o{ SERIES_STAGE : contains
    STAGE ||--o{ SERIES_STAGE : instantiates
    CATEGORY_TEMPLATE ||--o{ SERIES_STAGE_CATEGORY : reused_as
    SERIES_STAGE ||--o{ SERIES_STAGE_CATEGORY : configures
    SERIES_STAGE_CATEGORY ||--o{ SERIES_STAGE_CATEGORY : parent
    SERIES_STAGE ||--o{ PATTERN_VERSION : uses
    PATTERN_VERSION ||--o{ SECTION_TEMPLATE : defines
    TEST ||--o{ TEST_SECTION : owns
    SECTION_TEMPLATE ||--o{ TEST_SECTION : instantiated_from
```

Recommended `series_stage_category` fields:

```sql
-- Illustrative; not executed.
CREATE TABLE series_stage_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_stage_id uuid NOT NULL REFERENCES series_stages(id),
  category_template_id bigint NOT NULL REFERENCES test_categories(id),
  parent_assignment_id uuid NULL REFERENCES series_stage_categories(id),
  local_label text NULL,
  slug text NOT NULL,
  display_order integer NOT NULL DEFAULT 0,
  is_visible boolean NOT NULL DEFAULT true,
  is_active boolean NOT NULL DEFAULT true,
  UNIQUE(series_stage_id, slug)
);
```

The parent must be constrained to the same `series_stage_id`, preferably by a composite key/trigger or a deferred integrity check. That prevents a Tier II child from accidentally being attached beneath a Tier I parent.

The **root category/type** should also remain distinct from **delivery mode**. “PYQ”, “Full Mock”, “Sectional” and “Topic Test” describe content/category. “Live” describes scheduling/delivery. A PYQ or Full Mock can theoretically be delivered in a scheduled live event, so `is_live` should not have to masquerade as a test-category root.

### Flexible patterns, papers, modules and sections

`SectionsManager` already contains useful fields for `paper`, `session`, `section_code`, expected questions, total marks, marks/question, negative marks, qualifying status and time limits, and it uses exam presets. citeturn735174view1 The problem is ownership, not lack of expressiveness.

Use three layers:

```text
Pattern Version
   └─ Paper / Module template
        └─ Section template
             └─ Test Section instance
```

For SSC CGL Tier II this can represent nested Paper → Section → Module structures; for RRB NTPC, Banking or a simpler one-paper exam, unused levels can be omitted. Do not hard-code “Tier → Section only”.

An exam-pattern version should be immutable once used by a published official paper or completed learner attempt. New rules create a new version.

### Year rollover

A 2026 → 2027 rollover should be an admin command that **creates drafts**, not a midnight mutation:

```mermaid
flowchart TD
    S26["SSC CGL · Season 2026"]
    R["Rollover Wizard"]
    S27["Create Season 2027"]
    CP["Copy eligible structure as draft"]
    RV["Review syllabus / pattern / categories"]
    PUB["Approve and publish 2027 offering"]
    HIST["2026 papers + attempts remain immutable"]

    S26 --> R --> S27 --> CP --> RV --> PUB
    S26 --> HIST
```

Copy candidates: series metadata, selected series-stage definitions, category assignments, section/pattern templates and links to reusable curriculum. Never copy learner attempts, old live schedules, official paper occurrences, answer-key history or source-provenance records. Old official questions may be **placed** into the 2027 PYQ offering without new official occurrence IDs.

For another exam, such as RRB NTPC, the same model works even where CBT stages, different vacancy cycles and paper dates overlap. The point is not to encode SSC semantics into the schema; the generic chain is `exam → season → series → stage instance → pattern version`.

Delayed live-test solutions should also be policy-driven, for example `solution_release_rule = AFTER_END + 7 days`, rather than being inferred from year. A live test ending 30 December 2026 can correctly release solutions on 6 January 2027 without any rollover special case.

## Question bank, taxonomy and relationship graph

### Preserve the existing classification system

The current question tooling already references section, subject, chapter and topic; `QuestionBuilder` also accepts `subtopicId`, while the main Question Manager and Practice default forms inspected here do not currently surface subtopic in their initial state. citeturn196198view0turn196198view2turn390859view1 This means the right fix is **complete and validate the existing hierarchy across all authoring paths**, not create a second hierarchy.

Official exam placement and academic classification must remain distinct:

```mermaid
flowchart LR
    O["Official occurrence"]
    P["Paper / Date / Shift / Set"]
    S["Official Section"]
    T["Existing Trstprep Taxonomy"]
    C["Optional Related Concept"]
    F["Family / Variant"]

    O --> P
    O --> S
    O --> T
    O -.optional.-> C
    O --> F
```

A question may appear in the **Reasoning section** while its most defensible educational classification is GK, English or Mathematics. Conversely, a number-series item in Reasoning may legitimately classify as Reasoning even though arithmetic is used to solve it. Section must never mechanically determine subject.

Examples:

| Official placement                                                 | Primary educational path                                                                                      | Optional secondary/concept relation                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Reasoning section: number-pattern question                         | `Reasoning → Series → Number Series → Missing Number`                                                         | `Mathematics → Sequences/Patterns` where genuinely useful                                     |
| Maths section: sequence question                                   | `Mathematics → Sequences → Number Patterns → Missing Term`                                                    | Reasoning pattern-recognition skill                                                           |
| Reasoning section: word analogy                                    | `Reasoning → Analogy → Word Analogy`                                                                          | English vocabulary skill                                                                      |
| Reasoning section: fact-based odd-one-out using capitals/countries | Could validly be `Reasoning → Classification` **or** GK depending the actual construct; human review required | Geography/GK concept                                                                          |
| Same exact question appears in another exam's Maths section        | New official occurrence ID                                                                                    | Same family/variant; classification may differ for that occurrence if pedagogically justified |

Two rows named “Missing Number” under different parents are **not the same entity simply because the labels match**. Use full parent IDs.

The minimal extension is not another primary hierarchy. Keep one authoritative primary classification—the existing canonical IDs—and add something like:

```sql
CREATE TABLE question_secondary_taxonomy_links (
  question_id uuid NOT NULL,
  taxonomy_node_id bigint NOT NULL,
  relation_type text NOT NULL
    CHECK (relation_type IN ('secondary','related_concept','prerequisite')),
  confidence numeric(4,3),
  verified_by bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(question_id, taxonomy_node_id, relation_type)
);
```

A shared `concept_id` layer is optional for concepts that genuinely span multiple subject branches; it should **not** be mandatory for every topic.

### Official occurrence, family and variant

The user's requirement should be enforced explicitly:

> Every distinct official appearance receives a different globally unique Question Occurrence ID, and every option shown in that appearance receives its own globally unique Option Occurrence ID—even when another paper contains identical wording and identical options.

At the same time, re-importing **the same source occurrence** must be idempotent.

The recommended identity layers are:

| Entity                     | Meaning                                                      | Reused?                           |
| -------------------------- | ------------------------------------------------------------ | --------------------------------- |
| `question_family_id`       | Underlying problem/idea recognised as repeated               | Yes                               |
| `question_variant_id`      | A specific wording/option-set/type version                   | Yes                               |
| `question_occurrence_id`   | One real appearance in an official source paper              | **Never across appearances**      |
| `option_occurrence_id`     | One displayed option in that occurrence                      | **Never across occurrences**      |
| `content_version_id`       | Immutable snapshot of a question/option/editorial state      | Referred to, never mutated        |
| `source_option_content_id` | Optional reusable mapping for truly identical option content | Yes                               |
| `question_placement_id`    | Use of a bank item inside mock/quiz/practice/test            | New per placement                 |
| `exam_paper_id`            | Exact exam season/date/shift/set/paper                       | Reused by questions in that paper |

This solves an important ambiguity: **placing an old official question into a new mock does not create a new official occurrence**. It creates a new placement referencing the original bank item.

```mermaid
flowchart TD
    F["Family F1"]
    VA["Variant V1 · exact wording"]
    VB["Variant V2 · paraphrased"]
    O1["Official occurrence QO-1
2024 Shift 1"]
    O2["Official occurrence QO-2
2025 Shift 2"]
    O3["Official occurrence QO-3
2026 Shift 3"]
    M["Mock placement MP-9
2027 Series"]
    A1["Option occurrence UUIDs"]
    A2["Option occurrence UUIDs"]
    A3["Option occurrence UUIDs"]

    F --> VA
    F --> VB
    VA --> O1
    VA --> O2
    VB --> O3
    O1 --> A1
    O2 --> A2
    O3 --> A3
    O1 --> M
```

A practical variant policy:

| Change                                           |                                              New occurrence |                                          New variant |                                     Same family |
| ------------------------------------------------ | ----------------------------------------------------------: | ---------------------------------------------------: | ----------------------------------------------: |
| Exact repeat in another paper                    |                                                         Yes |                                                   No |                                             Yes |
| Same choices, shuffled order                     |                                                         Yes | Usually retain content variant; record order variant |                                             Yes |
| Reworded stem, same problem                      |                                                         Yes |                                                  Yes |                                             Yes |
| Different distractors                            |                                                         Yes |                                                  Yes |                                             Yes |
| MCQ → numeric answer                             |                                                         Yes |                                                  Yes |                                     Usually yes |
| English ↔ Hindi translation                      | Separate language content/version; do not infer new problem |                          Depends on editorial policy |                                             Yes |
| Official correction only                         |                                           No new occurrence |            New immutable content/answer-key revision |                                             Yes |
| Same topic but unrelated problem                 |                                                         Yes |                                                  Yes |                                          **No** |
| Same parameterised template with changed numbers |                                                         Yes |                                                  Yes | Optional shared family/template, human-reviewed |

AI similarity should never merge items automatically. It should only propose edges such as `probable_exact`, `probable_paraphrase`, `same_template`, `related`, each with confidence and reviewer status.

### Idempotent official-source import

Use an immutable source identity independent of text:

```sql
UNIQUE(source_document_id, source_locator)
```

where `source_locator` might encode the official PDF's page/section/question number or a verified external source key. A second import of the same PDF/question updates/reconciles the existing occurrence; it does not mint another UUID.

A separate normalized-content hash can detect cross-source repeats:

```text
source identity hash → “same imported occurrence?”
normalized semantic/content hash → “possibly same variant?”
embedding similarity → “possibly same family/related?”
```

These should never be conflated.

Normalization for candidate matching can remove irrelevant whitespace, normalise Unicode, canonicalise simple LaTeX, and compare option content as an unordered set where appropriate. Embeddings—pgvector is already part of this repository—can add semantic candidate retrieval, but **human acceptance should create the family/variant relationship**. citeturn151832view1turn939241view0

### Current question integrity gaps

Current `Question` version creation snapshots only a limited set of fields—text, options, answer, explanation, marks, negative marks, difficulty and question type—while the wider question object contains bilingual text, taxonomy, images, passage/source relations and other metadata. The migration adds `question_versions` and links attempts to a version, which is a strong base, but the snapshot is not yet complete enough for a forensic official-paper history. citeturn260948view2turn260948view3

The current learner `QuestionViewer` converts A/B/C/D or numeric answers into **option indexes** and performs index-based comparisons; numeric questions use string equality in the inspected path. citeturn390859view2 That makes stable option IDs important. Order/shuffle should be a presentation mapping:

```text
option_occurrence_uuid -> displayed position B
```

not:

```text
correct_answer = 1 forever
```

Attempts should snapshot or reference the question-content version, option IDs and displayed order so historical scoring remains reproducible.

### Graphify-style question relationship view

Trstprep already uses Graphify for repository-code relationships, with the repo-brain describing thousands of nodes/edges and graph output. citeturn939241view0 The same interaction concept would be useful in Question Bank without requiring a graph database.

A Question Relationship Explorer could display:

```text
                       [Family F-220]
                       /           \
              [Variant V1]       [Variant V2]
               /       \               |
      [CGL-24-S1-Q12] [CHSL-25-Q8] [CGL-26-S3-Q4]
            |              |             |
       [Reasoning]     [Reasoning]      [Maths]
            |              |             |
       [Subtopic A]    [Subtopic A]   [Subtopic B]
            |
      [Image Asset X]
```

PostgreSQL is sufficient initially: recursive CTEs, indexed adjacency tables and pgvector candidate search can handle this graph while keeping one source of truth. A separate Neo4j-style graph database would add dual-write consistency and operational cost; consider it only if multi-hop graph traversal becomes a measured bottleneck.

Example relational edge table:

```sql
CREATE TABLE question_relationships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_question_id uuid NOT NULL,
  to_question_id uuid NOT NULL,
  relation_type text NOT NULL,
  confidence numeric(4,3),
  detection_method text,
  review_status text NOT NULL DEFAULT 'suggested',
  reviewed_by bigint,
  evidence jsonb,
  UNIQUE(from_question_id, to_question_id, relation_type)
);
```

## Rich question editing, rendering and media storage

### Current formatting capability

The current main Question form uses ordinary text areas for English and Hindi stems and gives a MathRenderer preview. citeturn390859view0turn741985view0 The learner renderer uses KaTeX and a sanitiser and has normalisation helpers for superscripts/subscripts, roots and mathematical notation. citeturn390859view3 Therefore the current system has genuine mathematical rendering support, but the authoring format is still closer to “text containing LaTeX” than a semantic rich question document.

Current/support status from inspected source:

| Capability                   | Current evidence                                                            | Recommended state                                    |
| ---------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------- |
| Plain English                | Yes                                                                         | Keep                                                 |
| Hindi bilingual stem/options | Yes in admin forms                                                          | Keep as parallel language document/version           |
| Inline/display LaTeX         | Yes through MathRenderer/KaTeX                                              | Keep and formalise as math nodes                     |
| Superscript/subscript        | Renderer normalises these forms                                             | Add explicit editor buttons/math nodes               |
| Stem image                   | Current forms/model support image URL/asset ID                              | Convert to asset node/association                    |
| Option images                | Not established as first-class stable option media in inspected form        | Add                                                  |
| Explanation image            | Builder has `solutionImageUrl`; not consistently first-class in main editor | Add                                                  |
| Bold/italic/underline        | No rich-toolbar control verified in main form                               | Add                                                  |
| Highlight word               | No dedicated semantic/editor control verified                               | Add mark with colour token, not arbitrary inline CSS |
| Strikethrough                | Not verified                                                                | Add                                                  |
| Lists/tables                 | Not verified as editable rich structures                                    | Add structured nodes                                 |
| Missing word/blank           | No stable blank-ID interaction verified                                     | Add semantic blank nodes                             |
| MCQ single                   | Yes                                                                         | Stable option UUID                                   |
| Multi-select                 | Learner scoring code accepts arrays in inspected path                       | Formalise response schema                            |
| Numeric/typed                | Learner numeric comparison exists                                           | Add normalisation/tolerance/unit policy              |
| Cloze                        | Not verified as a formal scoring type                                       | Add only as semantic blank model                     |
| Assertion–reason             | Not verified as a first-class type                                          | Represent via schema/response rules                  |
| Match-the-following          | Not verified as first-class                                                 | Add structured pairs, stable IDs                     |
| Passage/shared set           | Passage ID exists in form/model                                             | Keep and version passage content                     |

Visual formatting and interaction type must be separate. Highlighting “NOT” is a **content mark**. A blank that expects a response is an **interaction node** with its own stable ID.

### Canonical structured content format

A ProseMirror/Tiptap-style JSON document is a better long-term primary representation than raw HTML because it can encode semantic math, blanks, images and marks while still rendering to HTML. Tiptap's official documentation supports JSON as an editor persistence format and can generate/export HTML/Markdown; QTI should be used primarily for assessment interchange rather than forcing Trstprep's internal model to mirror QTI XML. citeturn827936search3turn827936search5turn827936search6turn827936search17

Illustrative question content:

```json
{
  "schemaVersion": 1,
  "type": "doc",
  "content": [
    {
      "type": "paragraph",
      "content": [
        { "type": "text", "text": "Find the " },
        {
          "type": "text",
          "text": "missing",
          "marks": [{ "type": "highlight", "attrs": { "token": "warning" } }]
        },
        { "type": "text", "text": " term in " },
        {
          "type": "math_inline",
          "attrs": { "latex": "2,6,12,20,30,\\square" }
        }
      ]
    },
    {
      "type": "image",
      "attrs": {
        "assetId": "019abc...uuid",
        "alt": "Number-series diagram",
        "placement": "block"
      }
    }
  ]
}
```

An interactive cloze should use:

```json
{
  "type": "blank",
  "attrs": {
    "blankId": "019def...uuid",
    "responseType": "text"
  }
}
```

not a sequence of underscores. Stable blank IDs allow answer-key references and edits without depending on order.

Each option should be:

```json
{
  "optionId": "019f...uuid",
  "content": {
    "schemaVersion": 1,
    "type": "doc",
    "content": []
  }
}
```

The correct answer references the UUID. A learner shuffle stores the display map separately.

The migration can be backward-compatible: retain `question_text`, `options` and `correct_option` as generated legacy projections while new questions write `content_json` and stable IDs. Old questions can be converted lazily and reviewed.

### Media identity and file naming

The current storage layer supports local and S3-style storage, and the repository architecture explicitly describes S3/local object storage. Current upload handling uses generated filenames and validates common image/PDF/video formats; current object keys are organised around test/series context and timestamps rather than question/option identity. citeturn260948view0turn260948view1turn939241view0

The user requirement should be implemented as **logical asset naming**, while physical bytes remain deduplicable.

Generate IDs **before** creating the file:

```text
QuestionOccurrenceID = 019a8c9e-...
OptionOccurrenceID   = 019a8ca1-...
AssetID              = 019a8cb5-...
```

Recommended logical filenames:

```text
q_019a8c9e_stem_a_019a8cb5_v1.webp

q_019a8c9e_opt_019a8ca1_a_019a8cc0_v1.webp

q_019a8c9e_expl_a_019a8ce2_v1.webp
```

Do **not** encode only `option-A`, because shuffling makes A unstable. The option UUID is the identity.

Windows-friendly local tree:

```text
D:\TrstprepData\
  question-bank\
    manifest\
      assets.jsonl
    questions\
      01\
        9a\
          019a8c9e...\
            source\
              q_019a8c9e_stem_a_019a8cb5_v1.png
            derived\
              q_019a8c9e_stem_a_019a8cb5_v1.webp
              q_019a8c9e_stem_a_019a8cb5_v1.avif
            options\
              019a8ca1...\
                q_019a8c9e_opt_019a8ca1_a_019a8cc0_v1.png
    blobs\
      sha256\
        ab\
          cd\
            abcdef1234...
    source-papers\
      <source-document-uuid>\
        original.pdf
        manifest.json
```

Matching cloud logical keys:

```text
questions/01/9a/019a8c9e.../stem/019a8cb5.../v1/original.png
questions/01/9a/019a8c9e.../stem/019a8cb5.../v1/display.webp
questions/01/9a/019a8c9e.../options/019a8ca1.../019a8cc0.../v1/display.webp
source-papers/<source-document-uuid>/original.pdf
blobs/sha256/ab/cd/abcdef...
```

The database should contain `asset_id`, owner entity/type, logical purpose, MIME type, size, width/height, SHA-256, original filename, storage provider/key, visibility, licence/source metadata and alt text.

This gives both things the user wants:

**Traceability:** filenames clearly carry question/option IDs.

**Storage efficiency:** `sha256` can point multiple logical assets at one physical blob if identical bytes repeat.

Never use exam/year/subject folder names as the primary identity. Those classifications can change; UUIDs do not.

### File formats

For question imagery:

| Use                             | Recommended                                                                                        |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| Master scan/photo               | PNG where lossless detail matters; high-quality JPEG for photographic scans                        |
| Web delivery                    | WebP; optionally AVIF derivative after browser/quality validation                                  |
| Diagrams generated from vectors | Sanitised SVG only if the security pipeline is robust; otherwise rasterise to PNG/WebP             |
| PDFs                            | Preserve source PDF unchanged as provenance; produce page/figure derivatives separately            |
| Math                            | Prefer semantic LaTeX over an image where possible                                                 |
| Data interchange                | JSONL for complete records; CSV for simple imports; Parquet for bulk analytics/export              |
| Local authoring DB              | SQLite for single-user/offline capture; local PostgreSQL where exact production constraints matter |

The current upload whitelist includes JPEG, PNG, GIF and WebP plus PDF and several document formats; AVIF and SVG are not in the inspected image-extension list. citeturn260948view1 SVG should not simply be added to a public upload list without sanitisation because active SVG content has a larger attack surface.

### Object-storage options and cost

Trstprep already uses Supabase/PostgreSQL and has S3/local storage abstractions, so a wholesale platform rewrite is unnecessary. citeturn151832view1turn939241view0

As of the current vendor documentation fetched in November 2026, Supabase's paid plans include storage/egress quotas and charge for overage; its pricing page lists 250 GB included egress on paid tiers with uncached overage at $0.09/GB, while the storage docs/pricing expose file-storage allowances. Cloudflare R2 Standard lists $0.015/GB-month, $4.50/million Class A operations, $0.36/million Class B and no internet egress charge. citeturn827936search25turn827936search27turn827936search32turn827936search0

Using an **illustrative conversion assumption of ₹84 per US$**—not a live FX quotation:

| Scenario                      | Supabase                                                      | R2                                       | Recommendation                                                                     |
| ----------------------------- | ------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------- |
| Early MVP, small image bank   | Existing Supabase Storage may minimise operational complexity | Very low object-storage cost             | Use whichever is already integrated cleanly; optimise architecture before pennies. |
| Heavy learner image delivery  | Egress can become material after included quota               | R2's zero-egress model can be attractive | Consider R2/CDN for question images while retaining Supabase Postgres.             |
| Source PDFs/private originals | Private bucket + signed URLs                                  | Private bucket + signed URLs/S3 API      | Either; separate originals from public derivatives.                                |
| Local development             | Current local provider                                        | S3 emulator optional                     | Use deterministic local object root + manifest.                                    |

At ₹84/$, R2's listed Standard storage rate is roughly **₹1.26/GB-month**, Class A roughly ₹378/million and Class B roughly ₹30.24/million, before tax and any Workers/other-service charges. These are approximate conversions of the vendor's USD rates, not an India billing quote. citeturn827936search0

For protected answers/explanations, do not put predictable answer assets into a permanently public bucket before a learner is entitled to them. Keep private originals and answer/solution assets behind authenticated or short-lived signed access; public/CDN derivatives are suitable only where early disclosure is harmless.

An atomic upload flow should be:

```text
reserve DB asset UUID
→ upload bytes to temporary key
→ validate MIME/magic bytes/hash/dimensions
→ create permanent object/blob
→ commit DB association
→ delete temporary key
```

A retry with the same idempotency token should not create another asset. A scheduled orphan-cleaner can remove unreferenced temp objects after a grace period.

## Original severity-ranked defect and risk register

The historical table separates **V = verified in the source examined during the original audit**, **I = inferred risk from verified code**, and **P = proposed design gap**. Runtime behaviour was not exercised against a live database.

| Sev    | Status | Issue and evidence                                                                                                                                                                                                                                               | Impact / reproduction                                                                                                                                | Fix and acceptance criterion                                                                                  |
| ------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| **P0** | V      | **Two publish paths disagree.** The lifecycle path validates positive question count, marks and duration; the dedicated publish handler explicitly allows zero-question tests. citeturn790239view0turn790239view1                                            | Create a test with duration but no questions; call the permissive publish endpoint. Expected: reject incomplete test. Current code path: permits it. | One publication service used by all endpoints. Test: every publish route returns the same validation outcome. |
| **P0** | V      | **Question↔test junction sync errors are swallowed.** `syncTestQuestionsJunction` catches and logs rather than failing the operation. citeturn671781view3                                                                                                     | A question save can report success while its canonical placement fails.                                                                              | Transactionally save question/version/placement; rollback on relationship failure.                            |
| **P0** | V      | **Selected section IDs can be reassigned to another test.** Test create/update uses `UPDATE test_sections SET test_id = ... WHERE id = ANY(...)`; edit first detaches current test's sections then attaches selected IDs. citeturn790239view2turn790239view3 | Editing Test B and choosing a section owned by Test A can move ownership.                                                                            | Use templates + new test-section instances, or reject any selected section already owned elsewhere.           |
| **P0** | V      | **Subject Hierarchy subtopic create/edit calls `/admin/topics`.** citeturn613989view0                                                                                                                                                                         | Admin can believe a subtopic was created while the API handles it as a topic-shaped resource.                                                        | Use canonical `/subtopics` contract and shared Curriculum Builder component.                                  |
| **P1** | V      | **Single and bulk unpublish have different active-state semantics.** Bulk draft sets inactive; single unpublish leaves active true. citeturn790239view4                                                                                                       | Same user action produces different list/discovery behaviour depending on path.                                                                      | One lifecycle transition table; test single/bulk parity.                                                      |
| **P1** | V      | **Two question↔test relationship models remain.** Test counts/publish paths query direct `questions.test_id`, while model/query paths also use `test_questions`. citeturn790239view0turn260948view2                                                          | Counts, publish eligibility, ordering and moved questions can disagree.                                                                              | Make `test_questions` authoritative; migrate/backfill; legacy `test_id` read adapter only.                    |
| **P1** | V      | **Stable option identity is missing from the inspected main model.** Options are JSON and learner scoring resolves letters/numbers to indexes. citeturn260948view2turn390859view2                                                                            | Option shuffling, revised keys and historical forensic scoring are harder to reproduce.                                                              | Stable option UUIDs + display-order snapshot + answer-key UUID references.                                    |
| **P1** | V      | **Question version snapshots are too narrow for official-history preservation.** Version payload omits much of bilingual/taxonomy/media/provenance state. citeturn260948view2turn260948view3                                                                 | Editing media/taxonomy/source can make old attempt context difficult to reconstruct.                                                                 | Snapshot complete rich content + answer-key revision + provenance associations used for the attempt.          |
| **P1** | V      | **Main Question/Practice forms do not expose subtopic in inspected default state despite builder support for `subtopicId`.** citeturn196198view0turn196198view2turn390859view1                                                                              | Existing taxonomy is not consistently reachable through all authoring workflows.                                                                     | Shared taxonomy selector through subtopic on Question, Quiz/Practice/import paths.                            |
| **P1** | V      | **Test-category scope is incomplete.** `stageIds` and series relationships are separate; `test_category_series` has no stage field. citeturn474552view1                                                                                                       | One series with multiple stages cannot safely own distinct category trees.                                                                           | Introduce `series_stage_category`.                                                                            |
| **P1** | V      | **Permanent exam record still stores `year` and one `series_id` despite existing `exam_seasons`.** citeturn613989view3                                                                                                                                        | Annual rollover/multiple-series semantics become ambiguous.                                                                                          | Migrate authority to season and series relations; keep legacy fields temporarily.                             |
| **P1** | V      | **Content Manager merges study-material and subject rows by raw numeric ID.** citeturn613989view1                                                                                                                                                             | `subjects.id=1` and `study_materials.id=1` can collide in client dedupe.                                                                             | Typed IDs (`subject:1`, `material:1`) immediately; then eliminate the mixed catalogue.                        |
| **P1** | V      | **Generic Content Manager edit state is shared across heterogeneous resource types.** citeturn474552view3turn613989view2                                                                                                                                     | Video/PDF/test-link-specific fields may not be editable/hydrated consistently.                                                                       | Separate schemas/components with a shared hierarchy subcomponent.                                             |
| **P1** | V      | **Study Materials listing performs per-row count queries.** Current backend calculates chapters/videos/PDF/topic-test/direct-test counts separately for each material. citeturn580369view3                                                                    | Query count grows approximately `1 + 5N`; this is source-derived, not measured latency.                                                              | One/few grouped aggregate queries, pagination and indexes.                                                    |
| **P2** | V      | **`topics` count is populated from chapter count** in the current study-material count helper. citeturn580369view3                                                                                                                                            | Misleading admin metrics.                                                                                                                            | Count actual topic relationship or rename field.                                                              |
| **P2** | V      | Sections form retains both legacy `duration` and preferred `time_limit`. citeturn735174view1                                                                                                                                                                  | Unit ambiguity and conflicting edits.                                                                                                                | One canonical seconds field; UI converts to minutes as presentation.                                          |
| **P2** | V      | Current asset keying is not based on question/option occurrence identity. citeturn260948view0turn260948view1                                                                                                                                                 | Local/cloud reconciliation is harder than necessary for the planned bank.                                                                            | Add asset UUID + owner UUID logical keys; preserve hash dedup.                                                |
| **P2** | I      | Unscoped category selectors can expose invalid choices if upstream arrays are not perfectly constrained. The Test modal traverses supplied category trees globally. citeturn196198view3                                                                       | Potential invalid series-stage-category combinations.                                                                                                | Backend-scoped endpoint plus frontend cascade; negative API tests.                                            |
| **P2** | I      | Subject/Study Material overlap indicates historical model drift rather than one authoritative curriculum representation. The code itself comments on the wrong-table legacy and merges fallbacks. citeturn613989view1                                         | Future forms/scripts may keep referring to the wrong entity.                                                                                         | Publish a canonical data dictionary and deprecate fallbacks after reconciliation.                             |
| **P3** | P      | Rich formatting currently lacks a unified semantic editor contract.                                                                                                                                                                                              | Editing/highlight/blanks/media fidelity will fragment as content expands.                                                                            | Structured JSON + shared editor/renderer + QTI/import adapters.                                               |
| **P3** | P      | Question graph relationships have no dedicated family/variant explorer.                                                                                                                                                                                          | Repeat analysis remains manual/opaque.                                                                                                               | Add reviewed family/variant edge model and graph UI after data integrity work.                                |

Earlier hypotheses such as orphaned published tests, quiz-question ownership, topic-filter mismatch, series aggregate/live-count semantics, cache invalidation and exact pagination totals should remain **open verification items** unless their current handlers are re-read in the exact branch revision before implementation. They were not promoted above to “verified current defect” merely because they appeared in earlier conversational audits.

## Target schema, migration, testing and implementation plan

### Additive schema

The safest migration is additive. Keep existing public/internal IDs; introduce UUID identity alongside them rather than renumbering historical rows.

Illustrative core additions:

```sql
CREATE TABLE question_families (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE question_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid REFERENCES question_families(id),
  variant_kind text NOT NULL,
  normalized_hash text,
  canonical_content_version_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE exam_papers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_season_id bigint NOT NULL,
  stage_id bigint,
  conducted_at timestamptz,
  shift_code text,
  set_code text,
  paper_code text,
  source_document_id uuid,
  UNIQUE(exam_season_id, conducted_at, shift_code, set_code, paper_code)
);

CREATE TABLE question_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_question_id bigint UNIQUE,
  variant_id uuid REFERENCES question_variants(id),
  exam_paper_id uuid NOT NULL REFERENCES exam_papers(id),
  official_section_id bigint,
  question_number text,
  source_locator text NOT NULL,
  source_confidence numeric(4,3),
  provenance jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE(exam_paper_id, source_locator)
);

CREATE TABLE option_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_occurrence_id uuid NOT NULL
    REFERENCES question_occurrences(id) ON DELETE CASCADE,
  original_order integer NOT NULL,
  content_version_id uuid NOT NULL,
  source_option_content_id uuid,
  UNIQUE(question_occurrence_id, id)
);

CREATE TABLE answer_key_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_occurrence_id uuid NOT NULL REFERENCES question_occurrences(id),
  revision_no integer NOT NULL,
  answer_payload jsonb NOT NULL,
  source_document_id uuid,
  effective_at timestamptz,
  is_current boolean NOT NULL DEFAULT false,
  UNIQUE(question_occurrence_id, revision_no)
);
```

For test placement:

```sql
ALTER TABLE test_questions
  ADD COLUMN IF NOT EXISTS placement_id uuid DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS section_instance_id uuid,
  ADD COLUMN IF NOT EXISTS question_occurrence_id uuid,
  ADD COLUMN IF NOT EXISTS question_content_version_id uuid,
  ADD COLUMN IF NOT EXISTS marks numeric(8,3),
  ADD COLUMN IF NOT EXISTS negative_marks numeric(8,3),
  ADD COLUMN IF NOT EXISTS display_order integer;
```

Mocks/authored questions that have no official occurrence can reference an authored bank item/content version instead. Do **not** manufacture an `exam_paper` to satisfy a nullable relationship.

### Migration order

A pragmatic release sequence is:

| Stage              | Work                                                                                                                                       | Rollback/guard                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| **Foundation**     | Data dictionary; identify authoritative IDs; add UUID columns/tables; add indexes without changing reads.                                  | Drop unused additive objects.                         |
| **Reconciliation** | Compare `questions.test_id` against `test_questions`; detect duplicate/invalid taxonomy paths; audit subtopics; type subject/material IDs. | Dry-run reports only; no destructive writes.          |
| **Backfill**       | Mint UUIDs, create current content versions, populate placement rows and media manifests.                                                  | Keep legacy IDs and old columns untouched.            |
| **Dual read**      | New APIs prefer junction/version model, fall back to legacy where missing.                                                                 | Feature flag back to legacy reads.                    |
| **Dual write**     | Writes transactionally update new model and temporary compatibility projections.                                                           | Disable feature flag; no table drop.                  |
| **Admin UI**       | Series-stage categories, shared taxonomy selector, rich editor, resource-specific editors.                                                 | Old editor remains read-only fallback during rollout. |
| **Learner read**   | Render versioned rich content and stable option IDs; attempts snapshot version/order.                                                      | Legacy renderer supports old records.                 |
| **Cutover**        | Make new junctions authoritative; stop direct `test_id` writes.                                                                            | Compatibility view still exposes old shape.           |
| **Cleanup**        | Remove redundant fields only after multiple verified releases/backups.                                                                     | Full DB snapshot before irreversible migration.       |

Before any destructive classification correction, export a mapping:

```text
legacy_question_id
old_subject/chapter/topic/subtopic
proposed_subject/chapter/topic/subtopic
reason
confidence
reviewer
```

There should be **no automatic destructive reclassification** merely because embeddings or labels suggest a match.

### Data-integrity checks and indexes

Recommended constraints/indexes include:

```sql
CREATE UNIQUE INDEX uq_official_source_occurrence
ON question_occurrences(exam_paper_id, source_locator);

CREATE INDEX ix_test_questions_test_order
ON test_questions(test_id, display_order);

CREATE INDEX ix_question_occurrence_variant
ON question_occurrences(variant_id);

CREATE INDEX ix_question_secondary_taxonomy
ON question_secondary_taxonomy_links(question_id, taxonomy_node_id);

CREATE INDEX ix_series_stage_category_scope
ON series_stage_categories(series_stage_id, parent_assignment_id, display_order);

CREATE INDEX ix_assets_sha256
ON assets(sha256);
```

Actual index selection should follow `EXPLAIN (ANALYZE, BUFFERS)` on production-like data; no latency or query-plan measurements were executed in this audit.

### End-to-end acceptance example

A complete SSC CGL example should work as follows:

```text
Exam Category: SSC
Exam Master: SSC CGL

Season: SSC CGL 2026
  Official Paper:
    conducted 12 Jan 2027
    Shift 2
    original source PDF
    Question occurrence QO-2026-X
    Option occurrence IDs OA/OB/OC/OD
    primary taxonomy:
      Reasoning → Series → Number Series → Missing Number

Season: SSC CGL 2027
  Test Series: Complete 2027 Series
    Series Stage: Tier I
      Category assignments:
        Full Mock
        Sectional
        PYQ
      PYQ placement:
        references QO-2026-X
        DOES NOT create another official occurrence
```

If the exact question appeared in another real CHSL paper, that paper gets **another occurrence UUID**, its four options get four new occurrence UUIDs, and both occurrences may share the same variant/family.

If an editor later highlights “NOT” in the 2026 source transcription, the edit produces a new content version/editorial revision. An attempt already completed against the previous version remains tied to its old snapshot.

A learner practising “Reasoning → Number Series” sees unique bank items according to the chosen policy. Analytics can independently report:

```text
Official appearances: 7
Unique variants: 4
Unique families: 3
Student placements attempted: 12
```

That prevents “a question repeated in five shifts” from being mistaken for five unrelated concepts.

### Testing strategy

The existing repository reports a substantial automated-test suite, but this audit did not execute it. citeturn151832view1turn939241view0 The new architecture needs focused tests beyond ordinary CRUD:

| Test class        | Required cases                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit              | Hierarchy path validation; UUID option answers; content normalisation; family/variant classification; storage-key generation.                |
| API integration   | Series-stage category rejection; cross-scope parent rejection; publish prerequisites; one transaction for question+placement; subtopic CRUD. |
| Database          | FK/unique constraints; same-source import idempotency; concurrent option insertion; answer-key revision uniqueness.                          |
| E2E admin         | Create/edit/reload Test; change Series clears Stage/category; create subtopic; rich formatting survives save/reload; upload option image.    |
| E2E learner       | Rich question renders identically; Hindi/English toggle; math; image alt text; shuffled options still score by UUID.                         |
| Historical        | Old attempts reproduce original question/version/order/key.                                                                                  |
| Failure injection | Object upload succeeds but DB fails; DB succeeds but upload finalisation fails; junction insert fails; transaction rollback verified.        |
| Import/export     | JSONL/Excel/QTI round trip retains stem, options, math, blanks, images, taxonomy and provenance.                                             |
| Offline           | Local edit conflict, asset retry, duplicate reimport and checksum reconciliation.                                                            |
| Concurrency       | Two editors update same question; optimistic version conflict rather than last-write data loss.                                              |
| Security          | Sanitised paste/HTML, SVG policy, signed private assets, no answer/explanation leakage before release.                                       |

### Original implementation backlog and estimates

| Priority | Deliverable                                                                       | Indicative engineering effort* |
| -------- | --------------------------------------------------------------------------------- | -----------------------------: |
| P0       | Unify test publish lifecycle                                                      |                       1–3 days |
| P0       | Make question/test link writes transactional                                      |                       2–4 days |
| P0       | Prevent section ownership transfer                                                |                       2–4 days |
| P0       | Fix Subject Hierarchy subtopic endpoint/component                                 |                       1–2 days |
| P1       | Reconcile `questions.test_id` vs `test_questions` and make junction authoritative |                       4–8 days |
| P1       | Introduce `series_stage` and scoped category assignments                          |                      5–10 days |
| P1       | Move annual authority to existing Exam Seasons                                    |                       3–6 days |
| P1       | Shared full taxonomy selector through subtopic                                    |                       3–5 days |
| P1       | Stable option UUIDs + answer-key revisions + occurrence IDs                       |                      7–14 days |
| P1       | Question family/variant + idempotent official import                              |                      7–14 days |
| P1       | Version-complete question snapshot/attempt contract                               |                      5–10 days |
| P1       | Resource-specific Content Manager editors                                         |                       4–8 days |
| P2       | Replace Study Material N+1 aggregates                                             |                       2–4 days |
| P2       | Asset manifest + question/option ID keying + hash dedup                           |                      5–10 days |
| P2       | Structured rich editor and renderer                                               |                     10–20 days |
| P2       | Year-rollover draft wizard                                                        |                      5–10 days |
| P3       | Family/variant graph explorer                                                     |                      5–10 days |
| P3       | QTI import/export adapter                                                         |                      7–15 days |

\*These are planning estimates, not measured delivery times and assume familiarity with the existing codebase.

### Definition of done

The architecture should be considered dependable when a real integration environment proves all of the following together: an exam season can own multiple test series; each series can have multiple stages; each stage can expose a different category tree; tests cannot save incompatible series/stage/category combinations; section templates are reusable without transferring ownership; one canonical junction determines question placements and counts; official repeated questions retain distinct occurrence/option UUIDs; same-source reimport is idempotent; old PYQs can be reused in a new series without fabricating new official occurrences; existing Section/Subject→Chapter→Topic→Subtopic classification survives intact and supports reviewed secondary links; rich content survives edit/import/export/learner rendering without lossy conversion; images reconcile locally and in object storage by UUID and checksum; answer-key revisions preserve historical attempts; and the 2026→2027 rollover creates only draft configuration while leaving 2026 papers, schedules, source records and learner attempts unchanged.

The pragmatic direction is therefore **evolution, not rewrite**. Trstprep already has PostgreSQL/Supabase, pgvector, versioning foundations, rich maths rendering, object-storage abstraction, exam seasons, substantial admin CRUD and a code-relationship graph. citeturn151832view1turn939241view0turn390859view3turn260948view0 The highest-value work is to make the relationships unambiguous and transactional, then layer the richer question-occurrence, option-identity, content-version and media model on top.

Yes. ChatGPT Space can maintain a permanent, organized issue tracker for Trstprep, including bugs, missing features, improvements, and technical debt.

We can create a page called Trstprep — Issues & Improvements and keep updating it as we inspect the repository.
Example issue tracker
ID Issue Priority Status
TRST-001 Test categories not properly scoped to series and stage P1 Open
TRST-002 Question links may become inconsistent when moved between tests P1 Open
TRST-003 Question-bank duplicate and variant relationships P2 Planned
TRST-004 Cross-subject question classification P2 Planned
TRST-005 Rich-text and mathematical question editing P2 Under review

Illustrative entries based on our earlier audit and design discussions; these statuses are not a fresh verification of the live repository.
Each issue can contain

- Unique issue ID and title
- Affected admin page or feature
- Detailed problem and reproduction steps
- Relevant source-code files
- Severity and priority
- Proposed solution
- Dependencies on other issues
- Implementation status
- Verification and testing results
- Links to GitHub issues or pull requests
  How it would work

1. Find an issue: Add it to the Space tracker.
2. Investigate: Attach evidence, code references, and root cause.
3. Implement: Mark it In Progress.
4. Verify: Record test results and change it to Resolved.
5. Discover a regression: Reopen the existing issue, preserving its history.
   We can also organize separate pages for:

- Admin Panel 3 — Exams & Categories
- Admin Panel 4 — Assessments
- Admin Panel 5 — Study Materials
- Question Bank & Classification
- Backend & Database
- Frontend & Mobile
- Security & Performance
  Important limitation: Space can maintain the tracker, but it won't automatically detect every GitHub code change or confirm an issue is fixed. We would need to run audits or configure a supported recurring workflow for updates.
  My recommendation
  Use Space as Trstprep's central issue register and GitHub Issues for code-level implementation tracking. Link the two using the same issue IDs.

That gives us one place to see what is broken, what needs improvement, what is being worked on, and what has been verified.
Ready to organize the audit?
Create Trstprep Issue Tracker

Trstprep full-application audit — started
Read-only source audit in progress
I'm auditing the current GitHub master revision of premchadda/2.1, at commit fdb9f35 dated 14 November 2026.

The repository inventory contains:
Application Source files inventoried
Frontend 355
Backend 616
Admin panel 217
Total 1,188

These counts cover the three application directories, not the entire monorepo.

The frontend route configuration contains approximately 96 route declarations, including aliases. The admin navigation configuration contains 47 page destinations.

Local-folder limitation: the local execution folder is empty of project source files, so this audit is currently using the connected GitHub repository. I won't claim to have tested the Windows/local version.
Initial findings

1. The backend has centralized admin authentication, CSRF checks and permission middleware. Their presence is confirmed, but their effectiveness still needs verification.
2. The test-saving code contains statements that reassign test_sections.test_id. Section ownership and cross-test protection are a priority for further inspection.
3. The quiz-association code updates questions.quiz_id, suggesting that question reuse across multiple quizzes needs closer examination.
4. Some recently added admin form tests reproduce field-mapping logic using test fixtures. Those tests alone do not establish that the real form, API and database work correctly together.
5. The repository's own AGENTS.md flags historical credential and personal-data exposure. This is a security-review priority; the document's claims still require verification of remediation status.
   These are source-review observations, not results from running the deployed application.
   Additional findings from the source audit
   The current admin question editor has several gaps relevant to your question-bank design:

- Descriptive answers can be lost on save. The form converts every non-multiple-select answer with Number(...). A written answer becomes NaN, which JSON serializes as null.
- Topic selection can cross chapter boundaries. The topic dropdown accepts a topic if its chapter matches or its subject matches. That can show topics belonging to a different chapter.
- Subtopic classification is missing from this editor, although the backend schema supports subtopic_id.
- Options have no persistent individual IDs in this form. They are edited as an indexed array of strings. That is insufficient for independently tracking an option's image, revision, or history across exam shifts.
- Question and option formatting is limited. Question text supports LaTeX preview, but the option editor uses plain text inputs without image attachment or a formatting toolbar.
  These are findings in the current source, not yet failures reproduced in a running deployment. I’m including their exact code locations and proposed fixes in the audit report.
  Full Trstprep audit report ready

Source audit completed
Live testing pending

[Open the complete Trstprep audit report](https://chatgpt.com/library?file_id=libfile_1113980b18308191ae0355923e2636c1&account_id=personal&utm_source=chatgpt.com)

The report contains:

- 21 prioritized findings, each with code references, proposed fixes, dependencies, and acceptance tests.
- An inventory of 70 frontend pages, 51 admin page components, and 118 backend route files examined.
- A proposed relational model for exam years, stages, test series, questions, options, and images.
- A testing plan for forms, navigation, access controls, publishing, and 2027 rollover.
  Highest-priority fixes
  Priority Area Issue
  P0 provisional Tests Assigning sections can overwrite another test’s section ownership
  P0 provisional Quizzes A question can be silently reassigned from one quiz to another
  P1 Live exams Alternative question endpoint lacks the main live-test schedule checks
  P1 Question bank Descriptive answers can become null when saved
  P1 Curriculum Subtopics are submitted to the topics endpoint
  P1 Classification Topic dropdown can include topics from the wrong chapter
  P1 Publishing Empty tests can be published; bulk publishing bypasses some checks
  P1 Frontend Exam pages contain fixed 2026 references that affect 2027 rollout

The live-test information exposure findings are potential security risks, not confirmed exploitation. They need controlled testing.
Recommended implementation sequence

1. Protect existing data: Fix section/question ownership and add database transactions.
2. Secure test access: Unify publish validation, schedule checks, and explanation permissions across endpoints.
3. Repair admin forms: Fix descriptive answers, taxonomy fields, subtopics, and question-option handling.
4. Normalize the relational model: Establish question occurrences, stable option IDs, exam date/shift provenance, and media references.
5. Prepare for 2027: Make the year selector and series creation dependent on exam-cycle records.
6. Run integration and browser tests: Verify every navigation destination, nested page, add/edit form, and publish flow.
   What remains unverified
   This was a comprehensive source-level audit, not a claim that all production pages passed testing. The local folder available in this session did not contain a checkout of Trstprep. Consequently, I could not run builds, database migrations, browser E2E tests, or inspect live deployment behavior.

The report preserves those limitations and marks findings requiring verification accordingly. No repository code or existing Space tracker issues were changed during this audit.

My recommendation: Begin with the two provisional P0 data-integrity issues, then the live-test access paths and question editor. Those have the greatest potential impact on Trstprep's reliability as you add more exam series and previous-year papers.
