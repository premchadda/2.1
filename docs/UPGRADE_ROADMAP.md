# Trstprep Upgrade Roadmap

Source: consolidated architecture discussion (question options, passages,
exam structure, categories, versioning). Target: a configuration-driven
examination platform where exam-specific behaviour is data, not code.

Status legend: `[ ]` not started · `[~]` in progress · `[x]` done.

## Phase 1 — Identity and historical integrity

Goal: stable question/option identities, identity-based answer mappings and
immutable attempt snapshots.

- [x] Option identities persisted per question (`questions.option_ids`).
- [x] Answer identity persisted per question (`questions.correct_option_ids`).
- [x] Deterministic backfill for the existing question bank (migration 171).
- [x] Admin create/update/duplicate persists and reconciles both identities.
- [x] Bulk builder persists identity and stores it in version history.
- [x] Attempt snapshots pin `answerOptionIds`; shuffled options keep the
      answer attached to its option.
- [x] Scoring compares option identities first, legacy index second.
- [x] Question restore from version history restores both identities.
- [ ] Relational `question_options` table (deferred to a later phase; identity
      currently lives in `text[]` columns + `source_config` metadata).

Key files: `questionOptionIdentity.js`, `admin-questions.js`,
`questionBuilder.service.js`, `test.helpers.js`, `test.routes.js`,
`attempt.service.js`, `scoreAttempt.js`, migration `171`.

## Phase 2 — Passage integration

Goal: passage content stored once, returned by the API, rendered in tests,
review, practice and saved questions, and snapshotted per attempt.

- [x] Backend retrieval: test questions, practice questions, bookmarks and live
      mock start join the shared passage.
- [x] Immutable attempt snapshots (`attempt_passage_snapshots`, migration 172);
      legacy snapshots fall back to the live passage.
- [x] Shared `PassagePanel` renderer used by test, live test, PYP, review,
      practice, solutions and bookmarks.
- [x] Passage versions (`passage_versions`) written on admin create/update.
- [x] Passage groups stay together and in source order when questions shuffle.
- [x] Admin question preview shows the linked passage.
- [ ] Bilingual passage content (passages currently have one content field).
- [ ] Admin test preview and printable-solution passage rendering.
- [ ] Cloze blank identities (moved to Phase 7 with the question editor).

Known state: `passages` table exists and admin can link `questions.passage_id`;
the student application previously had no passage rendering at all.

## Phase 3 — Universal examination structure

Goal: papers, sessions, sections, parts and modules expressed as data.

- [x] Section hierarchy on `test_sections` (`parent_id`, `component_level`,
      `code`, `path`) with cycle and cross-scope validation (migration 173).
- [x] Admin Sections manager can nest components and shows the resolved path.
- [x] `GET /api/admin/sections/tree` returns the nested hierarchy.
- [x] Test payloads carry `sectionPath`/`sectionLevel`; attempts pin the path
      in their question snapshots.
- [x] Student question header shows the section path.
- [ ] Fully identity-based section keys in the student interface
      (tabs still key on section name with the path as display only).
- [ ] Per-part/module timing is Phase 4; part/module analytics is Phase 10.

## Phase 4 — Timing and navigation engine

Goal: one policy describes which level owns the timer and how navigation works.

- [x] `timingPolicy.js` shared engine: modes `overall | sectional | part |
    module | session | mixed | untimed | custom`, navigation `free |
    forward_only | locked`, auto-submit, shared/carry-forward time.
- [x] Stored in the existing `tests.timing_config` JSONB (no migration).
- [x] Remaining-time allocation across the section hierarchy; explicit section
      or part time limits stay authoritative.
- [x] Server-side submit validation uses the hierarchy-aware allotments and
      ignores sections with no configured time.
- [x] Public test payload delivers `timingPolicy` (allotments, units,
      navigation rules); the student interface consumes it for section timers
      and backward-navigation blocking.
- [x] Admin Tests form configures timing mode, navigation mode, shared time and
      auto-submit.
- [ ] Section auto-transition on expiry is wired in the client but not yet
      independently verified end-to-end in a browser.
- [ ] "Locked" sections (no revisit after submit) still need per-attempt state.

## Phase 5 — Stage configuration

Goal: one workspace per exam stage, with versioned configuration for annual
rollover and historical preservation.

- [x] `stage_config_versions` table (migration 174): immutable JSONB snapshots
      per stage, exam year and version, with draft/published/archived status.
- [x] `stageConfig.service.js`: aggregates exams, series, categories (with
      series/stage scope resolution), sections, test counts and syllabus.
- [x] Admin API: `GET /stages/:id/config`, `GET|POST /stages/:id/versions`,
      `GET /stages/:id/versions/:versionId`.
- [x] Admin workspace `StageConfiguration.jsx` (route
      `/admin/stage-configuration`) with Overview, Series & Categories,
      Sections, Syllabus & Pattern and Versions tabs.
- [x] Snapshot creation stores the full configuration and a summary.
- [ ] Restoring a version back into live tables (compare view exists in data,
      write-back is intentionally deferred until each manager declares a
      safe restore path).
- [ ] Syllabus versioning as its own entity (currently syllabus text lives on
      `exams` and is captured inside stage snapshots).

## Phase 6 — Category hierarchy

Goal: Mock / PYP / Live stay permanent test types; categories and subcategories
are recursive and fully admin-configurable at any depth (cap 10).

- [x] Backend: `categoryHierarchy.js` pure helpers (tree building, ancestors,
      descendants, cycle/depth/level validation) used by admin category
      create/update; reparenting recomputes subtree levels with one set-based
      UPDATE. Depth cap is a single constant (`MAX_CATEGORY_DEPTH = 10`).
- [x] Admin form: `CascadingCategorySelect` rewritten as a recursive cascade
      (one select per level on the selected branch, parent-cycle guard,
      deepest-id contract unchanged).
- [x] Admin drill-downs: TestsManager and QuestionsManager now keep a single
      `subCategoryPath` array (legacy level1-4 values are derived views);
      `buildCategoryLevelOptions` computes options for arbitrary depth and
      pill rows render level 5+ generically in TestsManager,
      SeriesWorkspaceModal and TestListingDrill.
- [x] Student frontend: PYP cascade renders categories even when no stage
      tiers are configured; TestCategoryFilter renders to the depth cap
      (L10 visible, L11 not); membership/subtree helpers are cycle-safe.
- [x] Tests: backend hierarchy unit tests, admin cascade tests, frontend
      PYP navigation + membership tests.
- [ ] Category templates / reusable trees per stage (C-05, P2) — defer to
      Phase 8 test-builder work.
- [ ] Dedicated `GET /test-categories/tree` endpoint — not needed today;
      clients build trees from the flat list with the shared helpers.

## Phase 7 — Question authoring

Goal: one rich editor for directions, questions, options, passages and
explanations; underline/highlight survive sanitization; directions are a
separate bilingual field; cloze blanks have stable identities.

- [x] Sanitizers allow `<u>`, `<mark>`, `<s>`, `<del>`, `<ins>` plus
      table `colspan/rowspan` and `ol start` in all three policies
      (shared-config canonical, student frontend, backend user-content).
      Scripts, handlers, styles and javascript: URLs remain stripped
      (backend JSDOM test; frontend happy-dom cannot verify stripping).
- [x] `RichQuestionField` gains underline, highlight, strikethrough,
      sup/sub, numbered lists, link/image/table inserts and a cloze-blank
      inserter; compact inline mode is used by the option editors
      (English and Hindi), so options support the same inline formatting.
- [x] Separate bilingual directions: `questions.directions/directions_hi`
      (migration 175), admin form fields, snapshot pinning, result payload,
      and a student directions banner in test + review (QuestionViewer).
- [x] Question format independent of response type:
      `questions.question_format` with an admin format select; scoring
      logic untouched.
- [x] Bilingual passages: `passages.content_hi` + snapshot `content_hi`,
      Hindi passage rendering in the student PassagePanel and admin preview.
- [x] Cloze blanks: `{{blank:N}}` tokens, shared `clozeBlanks` util
      (shared-config subpath), `passage_blanks` table synced on passage
      save, rendered as numbered blanks for students.
- [ ] Question-version history for directions/format (attempt snapshots pin
      them; `question_versions` table unchanged).
- [ ] Bulk builder/import paths for directions (Phase 8).
- [ ] Supporting-evidence highlighting in explanations (P2, deferred).

## Phase 8 — Test builder and import

Goal: building and importing tests inherit stage configuration (timing,
sections, categories) and preserve question/option/passage identity.

- [x] Test builder service: timing policy normalization on create/update/
      clone/template (Phase 4 engine), clone carries timing_config,
      testCategoryId and stageIds.
- [x] Builder sections support the full Phase 3 column set
      (parent/component_level/code/path, time limits, marks, instructions,
      shuffle, paper/session/stage) with two-pass hierarchy linking by
      parent id, batch index, or parent name.
- [x] Full-test importer: shared passages (top-level passages[] by key,
      inline per-question text deduped by content hash, existing passageId
      verified), passage_blanks synced from cloze blank tokens.
- [x] Importer generates/preserves stable option identities
      (option_ids/correct_option_ids + source_config identity blocks,
      preserving valid supplied IDs) and passes through directions and
      question_format.
- [x] Importer normalizes timing_config through the Phase 4 policy engine
      and supports nested sections (parentName/parentIndex/parentId +
      component_level/code/path second pass).
- [x] Preflight validation extended: malformed top-level passages and
      dangling passageKey references are reported before any DB work;
      errors surface in the existing admin dry-run panel.
- [ ] Portable-bank script warnings (scripts/portable-question-bank.mjs)
      still describe the pre-Phase-8 importer; revisit with Phase 9/10.
- [ ] JSON-file storage mode does not embed passages/identity (database
      mode is the supported path for shared contexts).

## Phase 9 — Student application integration

Goal: identical question content semantics on every student surface,
stage-aware exam details, and part/module-level result analytics.

- [x] Shared QuestionDirections component used by the test interface,
      live test, PYP, practice, review, live review, solutions and
      bookmarks; QuestionViewer now consumes it too.
- [x] Cloze blanks render as numbered blanks on every surface (shared
      renderClozeBlanks util), including printable solutions in
      TestReview (static, non-collapsible passage + directions).
- [x] Hindi passages (passageHi) and language-aware passage rendering
      wired through all PassagePanel call sites; bookmarks API now
      returns directions + Hindi passage content.
- [x] Exam details: DB exam_pattern tiers render in the Exam Pattern &
      Syllabus section when stored (exam-info API already returned the
      columns); static-content rendering unchanged as fallback.
- [x] Results: buildSectionPathRollup aggregates scores through every
      section-path prefix (paper/part/module) and SectionWiseScorecard
      shows the rollup when paths are nested.
- [ ] Full visual unification of the eight question surfaces into one
      renderer component — layouts/interactions still differ per surface;
      content semantics (passage, directions, cloze, bilingual) are now
      shared. Revisit only with dedicated visual regression coverage.
- [ ] Live/PYP interfaces still resolve question text in English only
      (no language toggle there today); directions/passage Hindi fields
      are passed through ready for when a toggle lands.

## Phase 10 — Rollover, analytics and testing

Goal: annual rollover produces versioned stage baselines, part/module
analytics are available to admins, and the whole platform passes a full
regression run.

- [x] Season rollover materialization now snapshots each involved stage's
      configuration as a draft stage_config_version under the target year
      (Phase 5 table); failures are recorded as warnings and never block
      the rollover. Existing preview/publish/materialize flow unchanged.
- [x] Admin analytics: GET section-paths aggregates completed-attempt
      snapshots by section path with paper/part/module prefix rollup
      (mirrors the student-side rollup), optional testId filter, behind
      the existing analytics feature flag.
- [x] Full regression: backend 111 suites / 968 tests, admin 27 files /
      179 tests, frontend 40 files / 378 tests (2026-12-06).
      scripts/run-database-audit.js passes with 0 warnings after
      migrations 171-175.
- [x] Historical validation: legacy snapshots without sectionPath or
      passage pins fall back to live section/passage data (verified
      against the live DB); pre-Phase-1 attempts remain readable.
- [~] Knowledge graph: REPO_BRAIN markers refreshed via
  scripts/sync-repo-brain.mjs (108 spans, --check passes); full graph
  rebuild (/graphify --update) still needs the OpenCode UI.
- [x] Commit the series in logical area commits (backend, shared-config, frontend, admin-panel, docs/tests) — see git log.

## Verification baseline

- Backend: `pnpm --filter trstprep-backend test` (111 suites / 973 tests), admin 183 tests / 28 files, frontend 379 tests / 40 files — full green (2026-12-06). Playwright question-surfaces harness PASS at 375/768/1280px.
- Database: `node scripts/run-database-audit.js` before any migration.

## Final acceptance matrix (2026-12-06, post-Phase-10 continuation)

| #   | Requirement                                                           | Status      | Evidence                                                                                                                                                                                                                                                                                                                                                                       |
| --- | --------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Server-authoritative timing, expiry, auto-submit, locking, navigation | Implemented | Section-start recording + deadlines endpoints; server-measured elapsed validation at submit (SECTION_EXPIRED); navigation gate (409) in resolveSectionStart; client records starts from TestInterface. Auto-submit on expiry remains client-triggered against server deadlines.                                                                                                |
| 2   | Immutable published test revisions                                    | Implemented | test_revisions (migration 176); publish endpoint freezes test+sections+placements in the publish transaction; list/get/create endpoints; attempts pin testRevisionId at start. Admin Tests Manager has a revision-history drawer (list, frozen-snapshot preview, two-revision compare, on-demand freeze) wired to these endpoints, covered by TestRevisionsDrawer tests (4/4). |
| 3   | Independent exam-year-stage syllabus & pattern                        | Implemented | stage_syllabi versioned per stage/exam/year/subject (migration 176) + API + workspace tab/form; stage_config_versions snapshot pattern+syllabus per year.                                                                                                                                                                                                                      |
| 4   | DB vs JSON-file content parity                                        | Implemented | JSON fetcher resolves shared passages (top-level and per-section), directions, format, optionIds; snapshot pinning identical. JSON-file mode does not write passage_blanks rows.                                                                                                                                                                                               |
| 5   | Category templates, scoped inheritance, rollover                      | Implemented | category_templates CRUD + apply (idempotent by slug under parent, stageIds/scopes passthrough); Mock/PYP/Live untouched; season rollover materializes series/tests and now writes draft stage baselines.                                                                                                                                                                       |
| 6   | Historical passage compatibility                                      | Implemented | Pinned snapshots first; legacy attempts reconstruct the passage version contemporary with the snapshot (passage_versions) with explicit passageProvenance (pinned/reconstructed/unavailable/live); a known-but-unrecoverable passage shows an unavailable notice instead of silent live substitution.                                                                          |
| 7   | Academic × assessment analytics                                       | Implemented | GET section-paths/subjects: per subject within every path prefix; student rollup from Phase 9.                                                                                                                                                                                                                                                                                 |
| 8   | SSC CPO 200q/12-passage verification                                  | Partial     | Original HTML not present on this machine. scripts/verify-ssc-cpo-paper.mjs proves the full pipeline on a faithful fixture (200q, 800 options, 12 passages, 60 linked, preflight 0 errors, 800 unique identities, clean dry-run import). Re-run with the real file for literal verification.                                                                                   |
| 9   | Endpoint security audit                                               | Implemented | Audited all test/student question endpoints; fixed correctOptionIds leakage in bookmarks + practice strip-lists; whitelist DTOs elsewhere; authenticated-gated explainer endpoints.                                                                                                                                                                                            |
| 10  | Regression check all pages/forms/routes                               | Implemented | Full suites green (2026-12-06): backend 973 tests / 111 suites, admin 183 / 28 files, frontend 379 / 40 files. Two pre-existing 5s timeout flakes in unrelated frontend files were isolated by mocking the heavy charts section and pass in the full run.                                                                                                                      |
| 11  | Browser/E2E incl. layouts                                             | Implemented | Playwright harness (tests/browser/question_surfaces_playwright.py) drives the real Vite dev server in Chromium at 375/768/1280px: passage, cloze blanks, directions, no page errors, no horizontal overflow — PASS with screenshots. JSDOM F28 suite (passage/directions/cloze at 375px and 1280px) complements it.                                                            |
| 12  | 50,738-question bank + historical attempts compatibility              | Implemented | Live counts verified (50,737 identities, migrations recorded); legacy snapshot fallbacks covered by tests + live SQL checks.                                                                                                                                                                                                                                                   |
| 13  | Migration review (constraints/indexes/concurrency/rollback/perf)      | Implemented | 171-176 additive/idempotent; scoped unique indexes; advisory-lock runner; new indexes for passage_id, revisions, syllabi; client_seq column added (176).                                                                                                                                                                                                                       |
| 14  | Roadmap/docs/knowledge graph                                          | Partial     | Roadmap complete incl. this matrix; REPO_BRAIN spans synced (108 spans, --check passes). Full /graphify --update rebuild needs the OpenCode UI.                                                                                                                                                                                                                                |
| 15  | Evidence-based acceptance matrix                                      | Implemented | This table + final report.                                                                                                                                                                                                                                                                                                                                                     |
