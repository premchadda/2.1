# Trstprep — Agent Operating Rules

Turborepo monorepo with `pnpm` workspaces: `apps/frontend` (React/Vite), `apps/backend` (Express/Node),
`apps/admin-panel` (React), `packages/*` (shared-config, shared-hooks).
Python AI & document parsing tooling managed via `uv` (`.venv`).
Backend → PostgreSQL (Supabase) + Redis (BullMQ, Socket.IO adapter).

## Temporary files for AI agents

Every AI agent working in this repository must create temporary files for checks
under `Dev Files/` at the repository root. This includes one-off scripts,
sample inputs, screenshots, logs, and generated reports. Create the directory
as needed and point commands that produce these files at it before running them.
Use a task subfolder when a check produces several files. Quote the path in shell
commands because the folder name contains a space. Keep the entire directory
local. Never stage, force-add, commit, or upload it or its contents to GitHub.

## START HERE — use the knowledge graph, do NOT search from scratch

A knowledge graph of this repo lives in `graphify-out/`. Before exploring the
codebase, consult it first — it is the accumulated map of architecture, secrets,
and cross-cutting connections.

- `graphify-out/GRAPH_REPORT.md` — audit report (god nodes, surprising
  connections, hyperedges, suggested questions).
- `graphify-out/graph.json` — raw graph data (`node_link_graph` format).
- Query it instead of grepping blindly:
  - `/graphify query "<question>"` — broad BFS context
  - `/graphify explain "<node>"` — everything connected to a concept
  - `/graphify path "<A>" "<B>"` — shortest path between two concepts
- After any code change, refresh the graph: `/graphify --update`
  (code-only changes are re-extracted for free; docs need LLM re-extraction).
- Benchmark (Sep 6, 2026): the graph answers queries in ~44k tokens vs ~724k
  naive for the whole 1744-file / ~5.9M-word corpus (~16x cheaper).

## AUTO-SYNC — graph + REPO_BRAIN refresh themselves after every commit

- `.husky/post-commit` → `.husky/graphify-sync.sh` (background, log:
  `~/.cache/graphify-rebuild.log`): rebuilds `graphify-out/graph.json` +
  `GRAPH_REPORT.md` from changed code files (no LLM), then runs
  `scripts/sync-repo-brain.mjs` which refreshes every
  `<span data-brain="…">` marker in `docs/REPO_BRAIN.html` (HEAD, counts,
  graph metrics, god-node edges). Prose is never touched.
- After doc/image changes only, the hook logs a reminder: run
  `/graphify --update` (LLM re-extraction) — the hook handles code only.
- Manual refresh anytime: `node scripts/sync-repo-brain.mjs` (in-place) or
  `--check` (CI staleness guard, exit 1 when stale).
- After changing architecture prose (new routes/tables/sections) in
  REPO_BRAIN.html, edit the prose directly — the sync only updates
  `data-brain` spans, so human-written sections stay authoritative.

## PRE-FLIGHT AUDIT — verify BEFORE writing code or running migrations

These are real, graph-surfaced landmines. Check them every session:

1. **Credential / PII hygiene & historical exposure notes**
   (`docs/SECURITY_AI_REMEDIATION.md`, `docs/SECURITY_POSTURE.md`, `docs/TRSTPREP_SECURITY_AUDIT_2026-11-13.md`, `.github/workflows/data-guard.yml`)
   - Earlier docs reported `apps/backend/.env` and `M3 Key.txt` in git history.
     Re-verified on 2026-12-18 across the full 593-commit history
     (`is-shallow-repository = false`): **0 commits** contain any `.env` file
     (other than `.env.example`) or `M3 Key.txt` — consistent with
     `docs/TRSTPREP_SECURITY_AUDIT_2026-11-13.md` (either history was previously
     rewritten/replaced or earlier notes were stale). Never log, echo, or commit
     secrets; treat pre-rewrite credential rotation as an ops attestation per
     `docs/REMEDIATION_PLAN.md` `T0.6`.
   - Legacy `test_attempts` data (528 rows, later converted to a VIEW in
     migrations 039/048) + 196 real user IDs (Indian names) were flagged in
     earlier audits → keep DPDP Act 2023 "Notice" obligations verified.
   - Guard rails: `.gitignore` + pre-commit PII hook + CI `data-guard.yml`
     (fails build on PII keys). After any secret touch, run
     `git filter-repo` scrub + rotation runbook.

2. **Database schema state before ANY migration/DDL**
   (`docs/legacy-migrations/README.md`, `docs/ARCHITECTURE.md`)
   - `migration_008` standardizes `user_id` UUID→INTEGER, adds
     `test_category_series` junction table, soft-delete pattern, audit trail.
   - 004–017 are retired-number gaps; `003_baseline_harmonization.sql` stands
     alone and `098_reconstructed_baseline.sql` re-creates only 14 core tables
     from that era (not the full 003–017 surface).
   - Migrations 094–101 added (certificates, missing tables, soft-delete
     columns, exam_id type fix, RLS policies, duplicate table reconciliation,
     achievement consolidation).

- Migrations 102–154 present (143 `.sql` files, numbered 0–154 with
  retired gaps 004–017): attempt numbering, bookmarks, Node Engine V2
  tables, practice redesign, `test_category_series` junction ensure,
  webhook events, RLS waves, taxonomy cascades, lifecycle/shuffle seed,
  performance backfills, audit follow-up, subject_topics index rename,
  138 practice revision pipeline reconciliation, 139 user recommendations reconciliation,
  140 practice_sessions/practice_answers updated_at column fix,
  141 subject_videos FortSpy columns, 142 audit-drift hardening,
  143 remaining drift fixes, 144 single-admin convergence, 145 convergence
  backstops, 146 stale-bypass cleanup, 147 NOLOGIN `trstprep_app` role +
  grants, 148 question section/active aggregate index, 149 CSRF + section
  alias indexes, 150 tests(active,status,created) index, 151 test-category
  and pro-flag reconciliation, 152 orphan-test retirement + junction dedupe,
  153 test dedupe + category-link repair, 154 error reports and video progress fix —
  next file is `155_*`).
  - NOTE: the live DB has drifted ahead of shipped migrations (verified
    Sept 2026 via information_schema) — e.g. `revision_queue.priority` is
    INTEGER, `practice_answers` carries `is_skipped`/`time_taken_sec`/`mode`.
    Always confirm against the live DB, not just migration files.
  - Run `scripts/run-database-audit.js` first; do NOT assume tables/indexes
    exist. Read/write split: write pool = `DATABASE_URL`, read pool =
    `DATABASE_READ_URL` (falls back to primary).
  - Per-request RLS identity: `protect()`/`optionalAuth`/`requireImageAuth`
    establish `{userId, isAdmin}` via AsyncLocalStorage and both pools +
    `withTransaction()` apply `app.current_user_id`/`app.is_admin` with
    SET LOCAL (`config/database-replicas.js`, `applyIdentityGucs`). No
    identity (workers, boot, public traffic) keeps the service-role path.
  - Staged enforcement: migration 147 provisions NOLOGIN `trstprep_app` +
    grants (additive, safe). Activation is ops-gated: `ALTER ROLE ...
LOGIN PASSWORD`, set `DATABASE_APP_URL` (pools prefer it over
    `DATABASE_URL`; unset = today's owner path), verify live with
    `scripts/run-database-audit.js`, then deploy. Unset = RLS evaluates
    but does not restrict.

3. **Route ownership is load-bearing — never re-register a path**
   `api/routes/admin.js` mounts 38 sub-routers in a fixed order, and Express
   resolves the FIRST matching registration. Several resources were
   historically declared in 2–3 files at once, where only the earliest mount
   ever served requests and the rest was dead code (banners/FAQs, exam
   categories, subjects/units/chapters/topics/subtopics). Current owners:
   banners+FAQs → `admin-catalog.js`; exam-categories → `admin-categories.js`;
   subjects/units/chapters/topics/subtopics → `admin-dynamic-content.js`;
   `/api/exams/:slug/compare` → `modules/exams/exam.routes.js` (has a numeric-ID
   fallback). Before adding an admin route, confirm no sibling router already
   declares that verb+path. Verified state: 941 effective routes, 1 intentional
   duplicate (`/api/live-tests`, also reachable via `/api/live-mock`).
4. **Security middleware wiring**
   `middleware/htmlSanitizer.js` is mounted via `sanitizeUserContent()` on the
   user-authored routers only (`community.js`, `doubts.js`, `discussions.js`,
   `studyGroups.js`). Do NOT extend it to admin curriculum/question content —
   that path relies on KaTeX markup the strict allowlist would strip. It skips
   values that do not look like markup, so math like `x < y` survives.
   Upload magic-number checks live in `infrastructure/storage/upload.js`
   (`validateFileContent`), applied in `admin-assets.js` — the old
   `middleware/upload-validation.js` was deleted as strictly weaker.
5. **Optional integrations**
   `src/integrations/optionalIntegrations.js` lazily loads `modules/ai/pdfProcessor.js`
   and `services/taxonomyClassifier.service.mjs` behind `ENABLE_PDF_INGESTION` /
   `CLASSIFIER_ENDPOINT` + `ENABLE_TAXONOMY_CLASSIFIER`. They report state via
   `GET /api/health` in non-production. Both need external infrastructure, so
   they must stay gated — never mount them unconditionally.

6. **Core abstractions you will likely touch (god nodes)**
   `PostgresHelpers` (283 edges), `DataService` (186), `pool` (143),
   `dbHelpers` (136), `protect()` (103), `admin()`, `useAuth()`,
   `apiClient`, `getRedisClient()`.
   Edits ripple across ~70 modules — trace edges in the graph before changing.

7. **Write/guard rails**
   Respect `aiRateLimiter`, publish to `MessageBroker` (Redis Pub/Sub +
   BullMQ), and write `audit_logs` entries (`audit_logs` is canonical —
   there is no `audit_trail` table). The admin router enforces
   `normalizeFields → restrictAdminOrigin → validateAdminApiKey → protect →
admin → auditMiddleware` — do not bypass.

## Multi-agent deployment (global rule)

Before fanning out work to multiple agents, follow
`.agents/rules/MULTI_AGENT_DEPLOYMENT_RULE.md` — one orchestrator, exclusive
write territories, pre-flight checks, dispatch protocol, and verify gates.

## AI features (read before touching AI code)

- AI gateway: OpenRouter (multi-provider) via `apps/backend/src/modules/ai/aiClient.js` (`/api/ai/mentor|explanation|logs`). Admin `generate-questions` (`admin-catalog.js`) makes a LIVE OpenRouter call with `aiRateLimiter` + `correctAnswer ∈ options` validation + real insert-only results; if AI keys are absent it falls back to a structured template generator.
- Semantic search: pgvector (`vector(1536)` + ivfflat cosine indexes).
- "Node Engine" evolves V1 (flat `nodes` table) → V2 (learning graph +
  spaced repetition) → V3 (Socratic AI tutor) → V4 (autonomous education OS).
- Practice Lab (`apps/frontend/src/pages/tests/PracticeLab.jsx`) and Test Engine feed each other
  via the Practice↔Test bridge; AI extras cached in `practice_ai_cache`.
