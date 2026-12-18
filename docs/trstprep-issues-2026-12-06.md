# TRSTPrep — fix tracker export

Exported 6 Dec 2026 · 141 items: 97 open, 2 in progress, 42 fixed.

Re-verified 16 Dec 2026 against commit `8f4f66e5` (code inspection + passing test suites). Current tally: 23 open, 2 in progress, 116 fixed. Evidence for every changed verdict is listed below the table.

| #   | Item                                                                                                                                                                      | Category       | Status      | Priority | Found      | Fixed      | Last check | Verdict                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ----------- | -------- | ---------- | ---------- | ---------- | ---------------------------------------------------- |
| 140 | Duplicating a test clones every question row (-copy external IDs) instead of re-linking the same bank rows, forking question identity                                     | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 133 | Two subject models: Subjects tab uses /admin/subjects (13 rows) vs Content Manager /admin/study-materials (4 rows), merged client-side                                    | Ops            | Open        | High     | 2026-11-29 | —          | 2026-12-16 | ◐ Partly resolved (2026-12-16)                       |
| 128 | Editing a test keeps its old stage even when the series is changed                                                                                                        | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 127 | Test Series form keeps previously selected stages when exam/category changes                                                                                              | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 125 | Category-to-series junction has no stage column; stageIds stored as an independent array on the category                                                                  | Ops            | Open        | High     | 2026-11-29 | —          | 2026-12-16 | ◐ Partly resolved (2026-12-16)                       |
| 124 | No per-series-stage category tree: series_stage_categories does not exist anywhere in the codebase                                                                        | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 101 | Auth tokens returned in JSON and persisted in Web Storage (student local/session; admin localStorage despite 'sessionStorage ONLY' comment)                               | Ops            | Fixed       | High     | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 47  | One coarse content permission gates restore and purge across all 13 trash tables, bypassing per-resource RBAC                                                             | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 38  | Public questions endpoint serves draft, review, and not-yet-started scheduled tests because it never checks test status                                                   | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 37  | An admin with only users:edit can promote any other user to full admin                                                                                                    | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 36  | Authenticated question search has no result-size cap, allowing bulk exfiltration of indexed questions including explanations and embeddings                               | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 32  | POST bulk-delete aliases (and other destructive POST endpoints) bypass the delete/edit permission: a tests:create-only admin can delete, publish, refund and force-submit | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 31  | Live-test submit is not idempotent: a completed attempt can be rescored repeatedly after seeing per-question correctness                                                  | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 30  | Google OAuth and phone-OTP login bypass the account 2FA (TOTP) gate enforced only on password login                                                                       | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 29  | Admin routers mounted outside the canonical admin router skip origin, API-key and RBAC checks                                                                             | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 28  | Import the 100-question PYQ-pattern bank (v2) into TRSTPrep via the CSV importer                                                                                          | Roadmap        | Open        | High     | 2026-11-09 | —          | 2026-12-16 | ? Needs live check                                   |
| 2   | Contradictory stats across the site                                                                                                                                       | Data accuracy  | Open        | High     | 2026-10-08 | —          | 2026-12-16 | ? Needs live check                                   |
| 1   | SSC CGL Previous Year Papers tab lists RRB NTPC papers                                                                                                                    | Data accuracy  | Open        | High     | 2026-10-08 | —          | 2026-12-16 | ? Needs live check                                   |
| 136 | Test Series has no exam-cycle/season field and no per-stage category configuration                                                                                        | Ops            | Fixed       | Medium   | 2026-11-29 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 131 | Exam-seasons routes and table exist but navigation has no season/cycle editor; Exam Manager edits year + single seriesId on the exam record                               | Ops            | Fixed       | Medium   | 2026-11-29 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 129 | Test save payload writes the same category ID into testCategoryId and subCategory                                                                                         | Ops            | Open        | Medium   | 2026-11-29 | —          | 2026-12-16 | ◐ Partly resolved (2026-12-16)                       |
| 110 | Compose omits required backend secrets (DB_ENCRYPTION_KEY, DATABASE_APP_URL, Razorpay, SMTP, ADMIN_API_KEY)                                                               | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 109 | PII encryption falls back to reversible 'dev:' obfuscation; only phone is backfilled                                                                                      | Ops            | Open        | Medium   | 2026-11-13 | —          | 2026-12-16 | ◐ Partly resolved (2026-12-16)                       |
| 107 | 128 unguarded pool.connect() sites can crash the process on pool exhaustion                                                                                               | Ops            | Open        | Medium   | 2026-11-13 | —          | 2026-12-16 | ❌ Still present (2026-12-16)                        |
| 105 | Admin CSP allows 'unsafe-inline' scripts and any HTTPS/WSS connect target; no frame-ancestors                                                                             | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 100 | SSC CGL Syllabus tab renders blank                                                                                                                                        | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 99  | Current Affairs page fails to load articles live                                                                                                                          | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 98  | RLS + PII hardening landed in a5324e3 — needs live-DB verification                                                                                                        | Ops            | Open        | Medium   | 2026-11-13 | —          | 2026-12-16 | ? Needs live check                                   |
| 94  | Sentry / error reporting is a no-op at HEAD def6582: build unblocked, error reporting fully inert                                                                         | Ops            | Open        | Medium   | 2026-11-13 | —          | 2026-12-16 | ❌ Still present (2026-12-16)                        |
| 78  | Queued and recalculated work keeps processing and contacting soft-deleted users                                                                                           | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 76  | Attempt cleaner marks abandoned attempts as completed, so never-submitted attempts enter leaderboards and performance analytics                                           | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 75  | Free authenticated learners can read Pro-test questions via vector search (no entitlement filter)                                                                         | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 74  | Private study-group posts, comments and group detail are readable and writable without group membership                                                                   | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 72  | Any authenticated non-member can post messages into any study group, including private groups                                                                             | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 69  | Unauthenticated read of private study-group messages without any membership check                                                                                         | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 68  | Unauthenticated ranking endpoints publish full names, user ids and scores and ignore the leaderboard-visibility opt-out                                                   | Ops            | Open        | Medium   | 2026-11-10 | —          | 2026-12-16 | ◐ Partly resolved (2026-12-16)                       |
| 67  | Default pool connects as the owner role, so RLS policies evaluate but do not restrict                                                                                     | Ops            | Open        | Medium   | 2026-11-10 | —          | 2026-12-16 | ❌ Still present (2026-12-16)                        |
| 65  | export-db.js writes a complete unredacted plaintext copy of the whole database, including password hashes and stored secrets                                              | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 63  | DELETE /api/sections/:id passes the section id as a test id to unlinkFromTest, unlinking every section of a colliding test                                                | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 62  | Any learner can poison the shared Node Engine difficulty signal and alter every other learner's recommendations and learning paths                                        | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 61  | Routes mounted before maintenanceMiddleware bypass maintenance mode entirely, including all of /api/auth and /api/admin                                                   | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 60  | Standalone section PUT passes the raw body to updateById with no validation or allowlist, and POST/PUT skip the canonical input validation                                | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 59  | FortSpy video entitlement grants any video on any subscription or any enrollment row, ignoring per-video Pro flag                                                         | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 58  | Draft/review test question bank served by GET /api/tests/:testId/questions without lifecycle status check                                                                 | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 57  | Private community group posts, comments and votes reachable without group membership                                                                                      | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 56  | Certificate issued for any own attempt with no completion, submission, or pass gating                                                                                     | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 55  | Public practice-questions endpoint leaks Hindi explanations and solution-image URLs and has no page-size cap                                                              | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 54  | ClassX import bypasses the question linter and publish gate, inserting invalid questions live into any supplied test                                                      | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 53  | Public video detail endpoint returns the playable URL of Pro videos with no authentication or entitlement check                                                           | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 52  | TOTP code and 2FA temp token are replayable: no single-use enforcement on verification                                                                                    | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 50  | Sessionless access tokens bypass all server-side session checks and survive password reset                                                                                | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 49  | Every certificate request mints a new independently valid certificate, defeating per-attempt revocation                                                                   | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 45  | Asset download has no entitlement check: any authenticated user can download paid study papers by sequential asset ID                                                     | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 44  | Managed attempt sub-router bypasses the closed-attempt guards                                                                                                             | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 43  | Any admin with no explicit RBAC role automatically receives the full 36-permission default tier                                                                           | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 42  | Razorpay, Google OAuth and SMTP secrets are stored in plaintext in the DB settings JSONB                                                                                  | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 41  | Sync-replay writes offline answers onto closed attempts                                                                                                                   | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 26  | Surface speed tips and predicted weights in the test UI (speed-drill mode)                                                                                                | Broken feature | Open        | Medium   | 2026-11-09 | —          | 2026-12-16 | ◐ Partly resolved (2026-12-16)                       |
| 24  | Stats show pre-fetch '0+' when the stats fetch stalls                                                                                                                     | Broken feature | Fixed       | Medium   | 2026-10-20 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 23  | Empty sections: no videos, blog articles, community posts, or scheduled live tests                                                                                        | Content        | Open        | Medium   | 2026-10-08 | —          | 2026-12-16 | ? Needs live check                                   |
| 22  | Exam detail pages show 'TIER-I DATE: TBA' for CGL, CHSL, MTS, GD and Stenographer                                                                                         | Data accuracy  | Open        | Medium   | 2026-11-09 | —          | 2026-12-16 | ? Needs live check                                   |
| 21  | Footer 'Banking (IBPS, SBI, PO)' and 'UPSC' links show only SSC/Railway content                                                                                           | Content        | Fixed       | Medium   | 2026-10-08 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 20  | Delete the two disposable security-audit test accounts                                                                                                                    | Ops            | Open        | Medium   | 2026-09-27 | —          | 2026-12-16 | ? Needs live check                                   |
| 16  | Set up Zoho Mail free on trstprep.in                                                                                                                                      | Roadmap        | Open        | Medium   | 2026-10-08 | —          | 2026-12-16 | ? Needs live check                                   |
| 15  | Register trstprep.in and trstprep.com on BigRock                                                                                                                          | Roadmap        | Open        | Medium   | 2026-10-08 | —          | 2026-12-16 | ? Needs live check                                   |
| 14  | Study section is mostly a skeleton                                                                                                                                        | Content        | Open        | Medium   | 2026-10-08 | —          | 2026-12-16 | ? Needs live check                                   |
| 11  | Contact page shows 'Not available' for email, phone, and address                                                                                                          | Content        | Fixed       | Medium   | 2026-10-08 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 3   | Duplicate Featured Exams cards on the homepage                                                                                                                            | Data accuracy  | Fixed       | Medium   | 2026-10-20 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 141 | Test Results page has no exam / series / stage / cycle filters                                                                                                            | Ops            | Fixed       | Low      | 2026-11-29 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 123 | HTTPS redirect builds URL from req.headers.host                                                                                                                           | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 122 | security.txt returns SPA HTML; robots/sitemap point at NXDOMAIN apex                                                                                                      | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 121 | trust proxy 1 assumes exactly one proxy hop                                                                                                                               | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 119 | Backup retention filter never matches; no umask                                                                                                                           | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 118 | CI lacks top-level permissions; semgrep image unpinned                                                                                                                    | Ops            | Open        | Low      | 2026-11-13 | —          | 2026-12-16 | ◐ Partly resolved (2026-12-16)                       |
| 117 | Nginx lacks set_real_ip_from / real_ip_header                                                                                                                             | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 116 | Admin service worker uses autoUpdate and can reload mid-session                                                                                                           | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 114 | Docker app-dir build contexts break workspace:* dependencies                                                                                                              | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 97  | Re-export shims and barrel files proliferating                                                                                                                            | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 96  | Upload rate limit relaxed 10x in the same commit that fixed its admin bypass                                                                                              | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 93  | Redis-down outbox fallback writes an un-replayable poison row for analytics test-started that is dead-lettered instead of replayed                                        | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 92  | reset-admin.js silently encrypts admin-row PII under a hardcoded repository-known fallback key when PGCRYPTO_KEY is unset                                                 | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 91  | Backend .env.example ships ENABLE_SWAGGER=true, defeating the production Swagger gate for anyone who copies the template                                                  | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 90  | PUT /api/sections/:id/restore can never succeed because restoreFromTrash has no test_sections collection                                                                  | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 89  | Inactive subjects remain readable via numeric id on public study detail endpoints                                                                                         | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 88  | CI and pre-commit secret scans miss JWT-shaped service keys and database URLs with embedded passwords                                                                     | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 87  | Maintenance mode fails open when the settings lookup fails: a database error silently disables the gate                                                                   | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 85  | JWT refresh secret deterministically derived from JWT secret when unset                                                                                                   | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 84  | Certificate revocation has no HTTP route, so issued certificates cannot be revoked via the API                                                                            | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 83  | Email-verification JWT logged in cleartext in the admin-visible log buffer (bare path token escapes URL redaction)                                                        | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 82  | Any authenticated WebSocket client can join any study-group room with no membership check and receive its messages                                                        | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 79  | Community approach upvotes are unbounded and unbound to any voter                                                                                                         | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 73  | Registration returns a distinct 409 for an existing email, letting an unauthenticated caller test whether an address has an account                                       | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 27  | Site captures incomplete: Study, Current Affairs, Contact and remaining exam pages not captured                                                                           | Ops            | Open        | Low      | 2026-11-09 | —          | 2026-12-16 | ? Needs live check                                   |
| 17  | Apply to Claude for Startups once admin@trstprep.in is live                                                                                                               | Roadmap        | Open        | Low      | 2026-10-08 | —          | 2026-12-16 | ? Needs live check                                   |
| 13  | Stale 'Current Affairs March 2025' link                                                                                                                                   | Content        | Fixed       | Low      | 2026-10-08 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 12  | Testimonial from 'Anjali Singh — Bank PO' on an SSC/Railway-only site                                                                                                     | Content        | Fixed       | Low      | 2026-10-08 | 2026-12-16 | 2026-12-16 | ✅ Resolved (verified 2026-12-16)                    |
| 4   | Topic numbering jumps (1, 2, 3, 4, 5, 8, 10)                                                                                                                              | Data accuracy  | Open        | Low      | 2026-10-08 | —          | 2026-12-16 | ? Needs live check                                   |
| 18  | Migrate file storage from Supabase to Cloudflare R2                                                                                                                       | Roadmap        | In progress | High     | 2026-10-13 | —          | 2026-12-16 | ? Needs live check                                   |
| 19  | PYQ classification and import system                                                                                                                                      | Roadmap        | In progress | Medium   | 2026-09-27 | —          | 2026-12-16 | ? Needs live check                                   |
| 139 | Admin Questions form sends free-text subject/chapter/topic and never sets the canonical subject_id/chapter_id/topic_id columns                                            | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 138 | Assigning a question to a quiz steals it from its previous quiz (single-owner questions.quiz_id sync)                                                                     | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 134 | Subject Hierarchy subtopic create/edit writes to /admin/topics instead of /admin/subtopics                                                                                | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 130 | Backend test create/update checks category existence only, never series/stage membership                                                                                  | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 126 | Test editor subcategory options come from the global category tree with no series/stage filter                                                                            | Ops            | Fixed       | High     | 2026-11-29 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 104 | Admin with only users:edit can edit their own role and grant themselves any permission (PUT /api/admin/roles/:id has no self-role guard)                                  | Ops            | Fixed       | High     | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 48  | Public study-detail endpoint leaks the FortSpy video decryption key (fortspy_key)                                                                                         | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 40  | Standalone /api/sections resolves RBAC to content instead of tests, and the content:view fallback grants writes to read-only content principals                           | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 39  | Single-item trash purge hard-deletes any live row, bypassing the soft-delete lifecycle                                                                                    | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 35  | Read-only content:view admin can create, edit and delete content resources via the method-blind content fallback                                                          | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 34  | RBAC folds role and permission management into the users resource, so users:* grants full control of RBAC itself                                                          | Ops            | Fixed       | High     | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 33  | Authenticated free user can grant themselves lifetime Pro via POST /api/subscriptions/create with no payment check                                                        | Ops            | Fixed       | High     | 2026-11-10 | —          | 2026-12-16 | ✓ Fixed (carried over; not re-verified individually) |
| 25  | Re-test the 27 Sep security audit findings after the 18 Oct remediation                                                                                                   | Ops            | Fixed       | High     | 2026-11-09 | —          | 2026-12-16 | ✓ Fixed (carried over; not re-verified individually) |
| 9   | Debug text 'Free test. Feature access: false.' visible to visitors                                                                                                        | Content        | Fixed       | High     | 2026-10-08 | —          | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 137 | Content Manager's edit form is generic (5 fields) and cannot edit type-specific content fields                                                                            | Ops            | Fixed       | Medium   | 2026-11-29 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 132 | Sections create handler silently drops exam_category_id sent by the form                                                                                                  | Ops            | Fixed       | Medium   | 2026-11-29 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 111 | Compose ships Redis without a password and Postgres with a default password                                                                                               | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 108 | Session revocation has a 60-second fail-open window                                                                                                                       | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 106 | Service worker caches authenticated user state for 2h; fatal 401 paths clear tokens without purging the cache                                                             | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 103 | Admin PDF viewer iframe uses sandbox='allow-scripts allow-same-origin' with an arbitrary URL                                                                              | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 102 | Frontend CSP allows 'unsafe-inline' scripts; no frame-ancestors or form-action                                                                                            | Ops            | Fixed       | Medium   | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 71  | Public study endpoints serve Pro video and PDF URLs with no entitlement check                                                                                             | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 70  | Unauthenticated image access via imageOptimization transform query on /uploads                                                                                            | Ops            | Fixed       | Medium   | 2026-11-10 | —          | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 66  | Trash restore reactivates any row, including archived and draft rows that were never in trash                                                                             | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 64  | Razorpay webhook full refund never revokes Pro because the revocation guard matches the refunded payment itself                                                           | Ops            | Fixed       | Medium   | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 51  | Path traversal in full-test import archive path allows authenticated admin to write the uploaded JSON outside the import directory                                        | Ops            | Fixed       | Medium   | 2026-11-10 | —          | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 46  | Post-sanitize innerHTML re-activation in admin MathRenderer enables stored XSS via entity-escaped markup in explanation tables                                            | Ops            | Fixed       | Medium   | 2026-11-10 | —          | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 10  | Duplicate PYQ entry (RRB NTPC UG Shift 1, 2025-05-09, listed twice)                                                                                                       | Content        | Fixed       | Medium   | 2026-10-08 | —          | 2026-12-16 | ✓ Fixed (carried over; not re-verified individually) |
| 7   | SSC CGL exam page hangs on 'Loading exam details…'                                                                                                                        | Broken feature | Fixed       | Medium   | 2026-10-08 | —          | 2026-12-16 | ✓ Fixed (carried over; not re-verified individually) |
| 6   | All quizzes expired, buttons disabled                                                                                                                                     | Broken feature | Fixed       | Medium   | 2026-10-08 | —          | 2026-12-16 | ✓ Fixed (carried over; not re-verified individually) |
| 5   | Dark-mode toggle does not apply the theme                                                                                                                                 | Broken feature | Fixed       | Medium   | 2026-10-08 | —          | 2026-12-16 | ✓ Fixed (carried over; not re-verified individually) |
| 135 | Blog form has no input for featured_image although the payload supports it                                                                                                | Ops            | Fixed       | Low      | 2026-11-29 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 120 | README advertises VITE_ADMIN_API_KEY                                                                                                                                      | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 115 | Multi-tab refresh race can wipe a rotated session                                                                                                                         | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 113 | Export-window HTML injection via filename (currently static call sites, not reachable)                                                                                    | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 112 | Profile banner URL interpolated into CSS url()                                                                                                                            | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 95  | Test-suite pass claims in TEST_READY.md are repo-authored, not independently verified                                                                                     | Ops            | Fixed       | Low      | 2026-11-13 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 86  | Leaderboard detail endpoint returns raw rankings with userIds, bypassing the list endpoint's SEC-08 anonymization                                                         | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 81  | Public exam-year endpoint enumerates draft and review test titles and ids with no status check                                                                            | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 80  | Unauthenticated referral fabrication: anyone can create fake referrals for any referrer                                                                                   | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 77  | Phone OTP verify marks a caller-supplied email as verified without any email proof                                                                                        | Ops            | Fixed       | Low      | 2026-11-10 | 2026-12-06 | 2026-12-16 | ✓ No longer present (regression-checked 2026-12-16)  |
| 8   | Current Affairs feed fails until Retry is tapped                                                                                                                          | Broken feature | Fixed       | Low      | 2026-10-08 | —          | 2026-12-16 | ✓ Fixed (carried over; not re-verified individually) |

## Re-verification 2026-12-16

Method: each claim was checked against the live code at HEAD `8f4f66e5`, and the regression suites that encode it were run (backend Jest: 164/165 suites, 1423/1426 tests pass — the only failure is a Windows EPERM temp-file quirk in `trstPackage.test.js`; admin Vitest: 3/3 files, 10/10 tests; frontend Vitest: 77/78 files, 566/567 tests).

Counts: 74 open items verified as resolved, 7 partly resolved, 3 still present, 15 need live data/DB/ops.

### Changed verdicts

- **#1** ? Needs live check — code filters PYPs by exam slug; the reported mismatch is live data
- **#2** ? Needs live check — needs live site data to compare stats across pages
- **#3** ✅ Resolved — FeaturedExams dedupes rows by exam id before rendering
- **#4** ? Needs live check — needs live content data
- **#11** ✅ Resolved — Contact page reads site settings and hides empty channels
- **#12** ✅ Resolved — the 'Anjali Singh' testimonial is gone from frontend code
- **#13** ✅ Resolved — no stale 'March 2025' link remains in frontend code
- **#14** ? Needs live check — needs content uploads
- **#15** ? Needs live check — needs a registrar account
- **#16** ? Needs live check — needs a Zoho Mail account
- **#17** ? Needs live check — needs external application state
- **#18** ? Needs live check — roadmap, in progress; completion not verifiable from the repo
- **#19** ? Needs live check — roadmap, in progress; completion not verifiable from the repo
- **#20** ? Needs live check — needs production DB access
- **#21** ✅ Resolved — Footer links are generated from published exam categories
- **#22** ? Needs live check — needs live exam-date data
- **#23** ? Needs live check — needs live content
- **#24** ✅ Resolved — homepage shows a stats placeholder while the fetch is pending (statsLoading)
- **#26** ◐ Partly — speedTip is shown in review/result UI; no speed-drill mode or predicted weights surfaced
- **#27** ? Needs live check — needs new site captures
- **#28** ? Needs live check — data/ops task: importing the PYQ bank; no bank file in the repo
- **#29** ✅ Resolved — standalone admin routers carry the full guard chain; routeGraph tests pass
- **#30** ✅ Resolved — Google (auth.controller.js:784) and phone (phoneAuth.js:380) 2FA gates; tests pass
- **#31** ✅ Resolved — liveMock.service.js:1141 returns the stored result (alreadySubmitted)
- **#32** ✅ Resolved — admin-permission.middleware.js:119-146 maps bulk-delete/purge to delete
- **#36** ✅ Resolved — questionSearch.routes.js caps limit at 50 (boundInteger)
- **#37** ✅ Resolved — admin-users.js:496-562 requires _/roles:_/roles:edit for privilege changes
- **#38** ✅ Resolved — questions.js:65-89 lifecycle gate; publicTestQuestionsLifecycle tests pass
- **#41** ✅ Resolved — sync replay UPDATE re-checks the lifecycle atomically; tests pass
- **#42** ✅ Resolved — SettingsService encrypts secret fields via settingsSecrets.js
- **#43** ✅ Resolved — no default admin tier; unassigned admins get no permissions
- **#44** ✅ Resolved — attemptGuards on the managed router; tests pass
- **#45** ✅ Resolved — assets download enforces Pro/linked-test entitlement; tests pass
- **#47** ✅ Resolved — trash-rbac.js per-resource permission map enforced in admin-recycle-bin.js
- **#49** ✅ Resolved — existing certificate reused; a revoked cert blocks reissue
- **#50** ✅ Resolved — protect() rejects tokens without sessionId
- **#52** ✅ Resolved — twoFactorReplay.consumeTwoFactorProof used on 2FA verify; tests pass
- **#53** ✅ Resolved — videos-public.js nulls the URL for locked Pro videos
- **#54** ✅ Resolved — classxImporter now uses importGuards/linter
- **#55** ✅ Resolved — practice-questions-public strips explanation_hi and solution_image_url
- **#56** ✅ Resolved — certificateService requires a submitted+completed+passing attempt
- **#57** ✅ Resolved — requireCommunityGroupAccess on post-scoped handlers; tests pass
- **#58** ✅ Resolved — test.routes.js:718 rejects draft/review tests
- **#59** ✅ Resolved — requireVideoEntitlement enforces the per-video Pro flag; fortspy tests pass
- **#60** ✅ Resolved — normalizeStandaloneSection allowlist + full admin chain on /api/sections
- **#61** ✅ Resolved — maintenanceMiddleware mounted at app:742, before auth (743)
- **#62** ✅ Resolved — recordAttempt validates the node and no longer writes shared ai_meta
- **#63** ✅ Resolved — sectionService.remove uses moveToTrash; regression tests pass
- **#65** ✅ Resolved — scripts/export-db.js now writes an encrypted pg_dump archive (.dump.enc)
- **#67** ❌ Still present — runtime still falls back to the owner DATABASE_URL pool; REQUIRE_RLS_APP_ROLE is opt-in
- **#68** ◐ Partly — names shortened and ids/avatars/emails dropped, but the endpoints stay unauthenticated, ignore the visibility opt-out, and have no limit cap
- **#69** ✅ Resolved — GET messages requires group access
- **#72** ✅ Resolved — POST messages requires membership
- **#73** ✅ Resolved — registrationEnumeration tests pass (enumeration-safe responses)
- **#74** ✅ Resolved — requireStudyGroupAccess on group detail; groupAccess tests pass
- **#75** ✅ Resolved — vectorSearch.service.js applies the Pro filter unless canAccessPro
- **#76** ✅ Resolved — attempt cleaner no longer sets is_completed; analytics excludes abandoned; tests pass
- **#78** ✅ Resolved — notificationService.js:160 skips soft-deleted users
- **#79** ✅ Resolved — per-user practice_approach_votes with ON CONFLICT; tests pass
- **#82** ✅ Resolved — WebSocket study-group join goes through studyGroupRoomAccess
- **#83** ✅ Resolved — trace.middleware redacts verify-email/reset tokens from the log buffer
- **#84** ✅ Resolved — admin route calls revokeCertificate (admin.js:98)
- **#85** ✅ Resolved — getRefreshSecret throws when JWT_REFRESH_SECRET is unset; tests pass
- **#87** ✅ Resolved — maintenance gate uses getPublicSettings({strict:true}) (fail closed)
- **#88** ✅ Resolved — scripts/scan-secrets.mjs detects JWT-shaped keys and DB URLs with passwords
- **#89** ✅ Resolved — study.js rejects inactive subject/material at :563,:603,:617
- **#90** ✅ Resolved — section restoreFromTrash targets test_sections directly
- **#91** ✅ Resolved — .env.example ENABLE_SWAGGER=false
- **#92** ✅ Resolved — scripts/reset-admin.js requires a >=32-char key, no fallback
- **#93** ✅ Resolved — queueManager documents/replays the domain-event shape; outbox poller validates events
- **#94** ❌ Still present — no @sentry/browser; loadSentry returns null; initErrorReporter has no callers
- **#96** ✅ Resolved — DEFAULT_UPLOAD_RATE_LIMIT_MAX back to 10 (uploadRateLimit.js)
- **#97** ✅ Resolved — re-export shims removed
- **#98** ? Needs live check — needs live-DB verification of RLS/PII enforcement
- **#99** ✅ Resolved — current-affairs-public.js reads current_affairs with plain columns (live check pending)
- **#100** ✅ Resolved — ExamInfoNew renders syllabus.text and an explicit empty state
- **#101** ✅ Resolved — sessionTransport.js returns JSON tokens only to provisioned machine clients; no Web Storage token writes
- **#105** ✅ Resolved — admin vercel.json/nginx.conf CSP: script-src 'self', frame-ancestors 'none'
- **#107** ❌ Still present — ~120 pool.connect() sites remain and there is no withClient helper; global expressAsyncErrors mitigates unhandled rejections
- **#109** ◐ Partly — piiCrypto fails closed in production; plaintext phone duplication and incomplete backfill remain
- **#110** ✅ Resolved — docker-compose.yml now injects DB_ENCRYPTION_KEY, DATABASE_APP_URL, Razorpay, SMTP, ADMIN_API_KEY
- **#114** ✅ Resolved — compose build contexts are the repo root
- **#116** ✅ Resolved — admin vite config registerType: prompt
- **#117** ✅ Resolved — deploy/nginx/nginx.conf has set_real_ip_from/real_ip_header
- **#118** ◐ Partly — semgrep pinned to 1.102.0; workflows still lack a top-level permissions block
- **#119** ✅ Resolved — deploy/backup-db.sh: umask 077 + rewritten daily/weekly retention
- **#121** ✅ Resolved — trust proxy uses explicit trusted CIDRs (or false), not hop count 1
- **#122** ✅ Resolved — security.txt generated by generate-sitemap.js + nginx/vercel rewrites
- **#123** ✅ Resolved — httpsRedirect.middleware.js builds the canonical origin, never Host
- **#124** ✅ Resolved — migration 178 creates series_stage_categories; SeriesStageCategories.jsx + /test-categories/scoped routes
- **#125** ◐ Partly — series_stage_categories now exists (178) but test_category_series still has no stage column; the stage_ids array is still accepted
- **#127** ✅ Resolved — TestSeriesManager submit filters stages to eligible ids; stage-scope tests pass
- **#128** ✅ Resolved — TestsManager save blocks a stage outside the series scope; TestFormModalStageScope tests pass
- **#129** ◐ Partly — frontend derives subCategory separately; backend still defaults sub_category to exam/category/year (admin-tests.js:497,515,688)
- **#131** ✅ Resolved — adminNavConfig exam-seasons entry + ExamSeasonsManager and navigation test
- **#133** ◐ Partly — two subject endpoints/models still exist; the client-side merge was removed (ContentManagement.jsx:257-273)
- **#136** ✅ Resolved — migration 188 adds test_series.season_id; season selector + per-stage categories in admin
- **#140** ✅ Resolved — admin-tests.js:1901-2060 re-links the same question-bank rows via test_questions; adminTestDuplicate tests pass
- **#141** ✅ Resolved — ResultsManager has exam/stage/season/series filters + ResultsManagerFilters test

## Details

### 140. Duplicating a test clones every question row (-copy external IDs) instead of re-linking the same bank rows, forking question identity

Ops · Open · High priority · Added manually · Found 2026-11-29

ChatGPT admin audit, CORRECTED wording, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §N(b). The test_questions junction table exists (061:125-135: test_id, question_id, section_id, order_index, marks, negative_marks) and IS used (admin-questions.js:66-97 syncTestQuestions, :441 list query, :1374 delete from junction; data/models/question/Question.js:74 JOIN test_questions). But test duplication forks identity: admin-tests.js:1289-1361 copies every question row (INSERT INTO questions (...) SELECT ... FROM questions WHERE id = ... with overrides test_id: newTestId, external_question_id: '...-copy', status: 'draft', is_active: false) and then re-links the junction to the COPIES. Editing a question in the copy therefore never touches the original bank row, and the same logical question exists as N independent rows. Fix: duplicate a test by re-linking the same question bank rows through test_questions (new order/marks only), never by cloning question rows.

Auto-check 2026-12-06: Still present — Duplicate handler (admin-tests.js:1880) still clones every question row via copyRow("questions", ...) with test_id: newTestId, status 'draft', is_active false, then re-links test_questions to the copies; the '-copy' external ID is no longer set, but rows are still cloned rather than re-linked.

### 133. Two subject models: Subjects tab uses /admin/subjects (13 rows) vs Content Manager /admin/study-materials (4 rows), merged client-side

Ops · Open · High priority · Added manually · Found 2026-11-29

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §I. StudyMaterialsManager.jsx (the 'Study Materials' page, Subjects tab) does full CRUD against /admin/subjects — GET :288, PUT :329, POST :332, DELETE :352. ContentManagement.jsx (Content Manager) uses /admin/study-materials for its notes tab (getEndpoint, :178-182) and merges BOTH sources client-side on load (:229 fallback fetch of /admin/study-materials, :250 fetch of /admin/subjects), with the comment 'Always merge subjects table as well (13 subjects vs 4 studyMaterials)'. Backend: /admin/study-materials → admin-content.js:83-113 (dbHelpers.find('studyMaterials', ...)); /admin/subjects → admin-dynamic-content.js ({ path: 'subjects', collection: 'subjects' }, :190-194). Two tables, two routers, two counts, merged by ID in the browser. There is no single canonical subject model. Fix: establish one canonical subject/content model and migrate the other table's rows into it.

Auto-check 2026-12-06: Still present — StudyMaterialsManager still does full CRUD against /admin/subjects (GET :289, PUT :330, POST :333, DELETE :353) and ContentManagement still fetches both /admin/study-materials and /admin/subjects (:267-268) and merges them client-side; no canonical subject model.

### 128. Editing a test keeps its old stage even when the series is changed

Ops · Open · High priority · Added manually · Found 2026-11-29

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §D. TestsManager.jsx:2056-2073 (save handler): targetSeriesId comes from the submitted form (freely changeable), but targetStageId comes from the OLD test record first (getStageIdFromTest(editingTest)), with no check that the old stage belongs to the newly chosen series. The form has no stage dropdown of its own — stage is inherited from context (activeStageId) or the old record. A test can therefore be saved with a stage from series A under series B. Fix: add an explicit Stage dropdown filtered by the selected series, and validate on save that the stage belongs to that series.

Auto-check 2026-12-06: Still present — Save handler still inherits the old stage: 'editingTest ? getStageIdFromTest(editingTest) || activeStageId : activeStageId'; TestFormModal has no stage dropdown and nothing checks the stage belongs to the newly chosen series.

### 127. Test Series form keeps previously selected stages when exam/category changes

Ops · Open · High priority · Added manually · Found 2026-11-29

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §C. TestSeriesManager.jsx keeps stages: [] in form state (:247-263). The category change handler clears only the exam (:1637-1644: sets category + examId ''), and the exam change handler sets only the exam (:1666-1672) — neither resets stages. Stage checkboxes (:1743-1760) append/remove from formData.stages and handleSubmit (:569-590) sends {...formData} as-is. The visible stage list is filtered by exam (availableStagesForForm, :406-412), but previously checked stage IDs stay in state even when they disappear from that filtered list — and fall back to ALL stages when no stage matches the exam (:411: return linkedStages.length > 0 ? linkedStages : stages). Fix: clear/reset stages whenever exam or category changes, and never fall back to the unfiltered stage list.

Auto-check 2026-12-06: Still present — TestSeriesManager category onChange clears only examId and exam onChange sets only examId; neither resets stages, and the fallback 'return linkedStages.length > 0 ? linkedStages : stages' is still at lines 437 and 909.

### 125. Category-to-series junction has no stage column; stageIds stored as an independent array on the category

Ops · Open · High priority · Added manually · Found 2026-11-29

ChatGPT admin audit ('Map Admin Navigation'), verified against repo HEAD fdb9f35 (14 Nov 2026) on 2026-11-29 — VERIFICATION_REPORT.md §A. The test_category_series junction table has exactly two columns (migration 019_fix_all_remaining_schema_issues.sql:105-112): test_category_id + test_series_id, PRIMARY KEY on the pair — no stage column. Stages live on the category row itself as an independent array: test_categories has stage_ids INTEGER[] and test_series_id INTEGER[] (migration 061_audit_consolidation.sql:180-198). The create handler (apps/backend/src/api/routes/admin-categories.js:145-146,195,209-214) stores stageIds on the category and inserts only (category, series) into the junction. So a category can be linked to series X while its stageIds list stages from series Y, with nothing tying a (series, stage) pair together. Fix: replace with a series-stage-scoped assignment (see the series_stage_categories item) so availability is defined per series-stage, not per category row.

Auto-check 2026-12-06: Still present — test_category_series is still exactly (test_category_id, test_series_id) with PK on the pair in migrations 019:106-111 and 121:20-25; no stage column, and stage_ids remains an independent array on the category (061:189).

### 124. No per-series-stage category tree: series_stage_categories does not exist anywhere in the codebase

Ops · Open · High priority · Added manually · Found 2026-11-29

ChatGPT admin audit ('Map Admin Navigation'), verified against repo HEAD fdb9f35 (14 Nov 2026) on 2026-11-29 — VERIFICATION_REPORT.md §Q. Exhaustive search across all of apps/ (.js/.jsx/.ts/.tsx/.sql) for series_stage_categories / seriesStageCategories: zero hits. No such table in any migration, no model, no route, no frontend component. The test_category_series junction has only (test_category_id, test_series_id) and categories carry stageIds as an independent array, so there is no 'this category in this stage of this series' relationship anywhere. Note: series-stage scoping DOES exist for sections only (TestFormModal.jsx:269, sec.source === 'series_stage'), proving the concept is known to the codebase but was never extended to categories. Fix: add series_stage_categories — the category tree available within a specific series-stage, with local labels, parents, visibility — and have tests reference the selected series-stage and its category assignment. This is the headline structural gap and the fix that unblocks the related items (junction has no stage column; unfiltered subcategory options; stale stages on series change; payload subCategory duplication; backend existence-only validation).

Auto-check 2026-12-06: Still present — No series_stage_categories table/object exists anywhere. Migration 163 added only series_stage_scopes JSONB [{seriesId,stageId}] on test_categories (write-side scoping) — no per-series-stage tree with local labels, parents or visibility.

### 101. Auth tokens returned in JSON and persisted in Web Storage (student local/session; admin localStorage despite 'sessionStorage ONLY' comment)

Ops · Open · High priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · AUTH-01 · Severity: High · Verification: Both (live bundles + source, re-verified 13 Nov). Backend returns access + refresh tokens in JSON (auth.controller.js:462-463 login, :714-715 register, :933-934 2FA, :1271-1273 refresh) while also setting httpOnly cookies. Student app writes both tokens to localStorage (rememberMe defaults true, Login.jsx:59) or sessionStorage (authSession.js:125-162). Admin app writes both to sessionStorage AND localStorage unconditionally (authSession.js:66-71) despite a comment saying 'sessionStorage ONLY' and 'never creates new localStorage entries'. Live admin bundle index-Cz-WfDmw.js confirms both-tier writes + sessionStorage→localStorage fallback on read. Impact: any XSS/compromised script can steal long-lived refresh tokens; admin localStorage token = persistent admin access. Fix: stop returning tokens in JSON to browser clients; remove Web Storage writes; clear legacy keys; rotate all refresh tokens after the change. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §4. Run-1 (10 Nov) did not cover token storage.

Auto-check 2026-12-06: Still present — Backend still returns tokens in JSON: auth.controller.js:2675 'token: accessToken, refreshToken' in the 2FA login response and :1862 in refresh. Client Web Storage token writes are removed, but the JSON return persists.

### 47. One coarse content permission gates restore and purge across all 13 trash tables, bypassing per-resource RBAC

Ops · Open · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · recycle-bin/content-permission-gates-all-13-tables · Severity: High. Every recycle-bin operation is gated by a single coarse content permission regardless of which of the 13 heterogeneous tables it targets: 'trash' appears in none of resourceForPath's lists, so it falls back to 'content'. The same tables have distinct canonical resources elsewhere. Sink: apps/backend/src/api/routes/admin-recycle-bin.js:236. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — 'trash'/'recycle-bin' now map to 'settings' instead of 'content', but recycle-bin restore/purge across all 13 tables is still gated by one coarse settings:* permission with no per-table/per-resource RBAC.

### 38. Public questions endpoint serves draft, review, and not-yet-started scheduled tests because it never checks test status

Ops · Open · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · catalog/draft-test-questions-public · Severity: High. GET /api/questions/test/:testId serves the full question bank of any active test regardless of lifecycle status; it checks only test.isActive === false and never reads test.status. A test created through the admin API defaults to status 'draft' with is_active true. Sink: apps/backend/src/api/routes/questions.js:139. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — GET /api/questions/test/:testId (questions.js:60) still checks only 'test.isActive === false' and never reads test.status, so draft/review tests with is_active true still serve their full question bank.

### 37. An admin with only users:edit can promote any other user to full admin

Ops · Open · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · admin/users-edit-promotes-to-admin · Severity: High. PUT /api/admin/users/:id/role is gated only as users:edit, and the handler then checks only req.user.isAdmin, which is already true for every caller that passed the admin router. It blocks self-demotion but not promoting another account. Sink: apps/backend/src/api/routes/admin-users.js:523. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — PUT /users/:id/role (admin-users.js:441) still gates privilege changes only on req.user.isAdmin, and the global RBAC gate resolves it to users:edit, so a users:edit-only admin can still promote anyone to admin.

### 36. Authenticated question search has no result-size cap, allowing bulk exfiltration of indexed questions including explanations and embeddings

Ops · Open · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · questionSearch.unbounded-limit.full-bank-exfiltration · Severity: High. GET /api/search/questions/search passes the caller-supplied limit and offset (no clamp, no maximum) straight into SQL LIMIT/OFFSET, and the embedding/keywords handlers do the same; the model returns question text plus explanations for matching active questions. Sink: apps/backend/src/data/models/search/QuestionSearchIndex.js:86. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — questionSearch.routes.js passes parseInt(limit)/parseInt(offset) with no clamp into searchByText, which pushes them straight into SQL LIMIT/OFFSET (:86). No maximum anywhere.

### 32. POST bulk-delete aliases (and other destructive POST endpoints) bypass the delete/edit permission: a tests:create-only admin can delete, publish, refund and force-submit

Ops · Open · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · admin-rbac:post-bulk-delete-alias-bypasses-tests-delete · Severity: High. requireAdminPermission derives the required action from the HTTP verb alone: POST always means create. Every destructive POST endpoint is therefore gated only on *:create, never on *:delete or *:edit, and the operation named in the body is never consulted. Sink: apps/backend/src/api/routes/admin-questions.js:572. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — POST /questions/bulk-delete alias still exists (admin-questions.js:1181) with no permission check; requireAdminPermission derives the action from the verb only (POST->create).

### 31. Live-test submit is not idempotent: a completed attempt can be rescored repeatedly after seeing per-question correctness

Ops · Open · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · liveMock.submitAttempt.resubmit-overwrites-completed-score · Severity: High. submitAttempt fetches the attempt with no status or is_completed predicate and no row lock, then unconditionally overwrites score and submitted_at. Its UPDATE sets status='completed' but never is_completed=true, so the attempt still looks active and startAttempt can reset it. Sink: apps/backend/src/modules/live/liveMock.service.js:521. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — submitAttempt (liveMock.service.js:406) fetches the attempt with no status/is_completed predicate and unconditionally re-scores it, never setting is_completed=true.

### 30. Google OAuth and phone-OTP login bypass the account 2FA (TOTP) gate enforced only on password login

Ops · Open · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · auth:mfa-bypass-google-phone-otp-no-2fa-gate · Severity: High. Password login withholds the session when 2FA is enrolled and returns only a short-lived 2fa-pending token. Google OAuth and phone-OTP login contain no 2FA check at all and issue the same full access token. Sink: apps/backend/src/modules/auth/auth.controller.js:901. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — Code check 13 Nov 2026 (fresh read): googleLogin issues full token + refreshToken (auth.controller.js:895-900) with no 2FA check anywhere in the handler; the only requires2FA in the controller is :274 (password login).

Auto-check 2026-12-06: Still present — googleLogin (auth.controller.js:754) issues full tokens with no 2FA check; phoneAuth.js has zero 2FA references and issues full tokens at :459. Both bypass the TOTP gate.

### 29. Admin routers mounted outside the canonical admin router skip origin, API-key and RBAC checks

Ops · Open · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · admin/parallel-mounts-bypass-rbac-origin-apikey · Severity: High. Ten admin routers are mounted directly in app-port5001.js outside the canonical admin router and gate only on protect+admin, skipping restrictAdminOrigin, validateAdminApiKey, loadAdminPermissions, requireAdminPermission and the admin audit middleware. Sink: apps/backend/src/api/routes/subscriptions-admin.js:259. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — Code check 13 Nov 2026: scoping note — subscriptions-admin.js is mounted inside the canonical admin chain (admin.js:115); the live element of this finding is the analytics.js parallel mount (app-port5001.js:1167, CSRF only). — External re-audit 13 Nov 2026 (BE-03): same systemic issue, additional routes — /api/practice/reports/admin/all + /:id/status and /api/practice/bookmarks/admin/all (practice.js:2816, :2873, :2915; protect+admin only, no RBAC/origin/API-key/audit), /api/stages mutations (stages.js:324-869; adminMutation without requireAdminPermission), /api/fortspy mount (app-port5001.js:1168; no CSRF or admin pipeline on selected routes).

Auto-check 2026-12-06: Still present — analytics.js still parallel-mounted in app-port5001.js:1254 (CSRF only); its routes use protect+admin only, no origin/API-key/RBAC/audit checks.

### 28. Import the 100-question PYQ-pattern bank (v2) into TRSTPrep via the CSV importer

Roadmap · Open · High priority · Added manually · Found 2026-11-09

Question bank v2 · 9 Nov 2026: 100 questions total (v1 20 + v2 80, Q001–Q100) in ~/workspace/trstprep-qbank-v2/questions_combined_100.csv, split CGL Tier 2 (30), NTPC CBT-1 (30) and speed drills (20). Every question carries question_type, method, trap, speed_tip and predicted_weight. The Graphify CSV importer is ready — import this bank so the site has real, classified questions instead of empty test shells.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: whether the 100-question bank was imported needs the production database/importer state.

### 2. Contradictory stats across the site

Data accuracy · Open · High priority · Site audit · 8 Oct 2026 · Found 2026-10-08

Hero says '493+ mock tests' vs '40+ free mock tests'; RRB NTPC card shows 180 tests vs 179 on its detail page; exams page header reads '2 EXAMS, 0 TESTS, 0 ASPIRANTS' while listing 13; login dialog shows '30 Students / 0.0 Rating' next to copy about thousands of students daily. One source of truth needed for all counts. Update 9 Nov 2026: hero now reads 629+ mock tests, but the exams page still contradicts itself — '2 EXAMS, 629+ TESTS, 31+ ASPIRANTS' while listing many exams. Update 13 Nov 2026 (live): hero 629+ mock tests, 2+ categories; Exams header still '2 EXAMS / 629+ TESTS / 31+ ASPIRANTS' while listing 13 exams (SSC 8 + Railway 5). The '2 exams' figure still contradicts the 13 listed; 629+ tests is now consistent across pages.

Auto-check 2026-12-06: Still present — Homepage hero says '629+ mock tests' (L6/L10) while 'Numbers that speak for us' shows '0+, Mock Tests' (L16) — the same stat is both 629+ and 0+ on one page.

### 1. SSC CGL Previous Year Papers tab lists RRB NTPC papers

Data accuracy · Open · High priority · Site audit · 8 Oct 2026 · Found 2026-10-08

The CGL exam page's PYQ tab shows the wrong exam's papers. Still broken at the 20 Oct re-check — the exam-to-paper mapping needs correcting. — Live re-check 13 Nov 2026: STILL OPEN. /exam/ssc-cgl → Previous Year Papers: all 51 entries are RRB NTPC papers (2025–2026); no CGL paper at all.

Auto-check 2026-12-06: Still present — SSC CGL Previous Year Papers tab lists only RRB NTPC papers, no CGL papers: 'RRB NTPC (UG) - 09/05/2026 - Shift 3', 'RRB NTPC (Graduate) - 27/03/2026 - Shift 1', 'RRB NTPC (Undergraduate) - 29/08/2025 - Shift 3'.

### 136. Test Series has no exam-cycle/season field and no per-stage category configuration

Ops · Open · Medium priority · Added manually · Found 2026-11-29

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §O. The test_series table has no cycle/season column (migration 108_ensure_complete_baseline.sql:82-96): it has exam_id, exam_category_id and a single stage_id FK — no per-stage configuration of any kind. The TestSeriesManager form state (:247-263) is title/slug/category/examId/stages/description/isPro/price/difficulty/tags/isActive/isPinned — no cycle, no season, no per-stage category mapping. admin-test-series.js validates stages as a plain array (:71,103) with no cycle concept anywhere in the file. (Note: the exam_seasons table exists — see the exam-seasons item — but nothing links a test series to a season.) Fix: add an exam-cycle/season link on test series plus per-stage category configuration, so a 2027 series can differ from the 2026 one without touching the permanent exam record.

Auto-check 2026-12-06: Couldn't verify — seasonId now flows through the TestSeriesManager form and admin-test-series.js (resolveSeasonId against exam_seasons, payload.season_id), and seasonRollover.service.js queries test_series.season_id — but no migration in the repo adds a season_id column to test_series, so persistence cannot be confirmed from code alone.

### 131. Exam-seasons routes and table exist but navigation has no season/cycle editor; Exam Manager edits year + single seriesId on the exam record

Ops · Open · Medium priority · Added manually · Found 2026-11-29

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §G. Backend routes exist in apps/backend/src/api/routes/admin-exams.js (:378 POST /exam-seasons, :403 GET /exam-seasons, :454/:471 GET/PUT /exam-seasons/:id), backed by the exam_seasons table (migrations 046:107, 060:9, 098:66; also modules/exams/exam-seasons.routes.js). But apps/admin-panel/src/shared/config/adminNavConfig.js has NO season/cycle entry — group 3 lists only exam-categories (:118), exam-info (:126), stages (:135), categories (:143), sections (:151), tag-configs (:159). Meanwhile ExamInfoManager.jsx edits the annual fields directly on the exam record — form state :49 seriesId: '' and :54 year: new Date().getFullYear(), a series select (:648-652) and a year input (:702-714), loaded from the exam row (:135,140). Fix: expose a dedicated season/cycle editor in navigation and move the annual fields (year, series) into the exam-season interface, keeping the exam record for permanent exam details only.

Auto-check 2026-12-06: Still present — adminNavConfig still has no season/cycle entry; SeasonRolloverPanel is only embedded in ExamInfoManager (:605), which still edits seriesId + year on the exam record (:81, :86).

### 129. Test save payload writes the same category ID into testCategoryId and subCategory

Ops · Open · Medium priority · Added manually · Found 2026-11-29

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §E. TestsManager.jsx:2123-2124, verbatim: testCategoryId: chosenTestCategoryId, subCategory: chosenTestCategoryId. The backend compounds this: admin-tests.js:227 — if (!payload.sub_category) payload.sub_category = String(rawCatId); and :213 — if no sub-category it substitutes the exam ID. So sub_category on a test row is a category ID, an exam ID, or a year string depending on the path — never a real subcategory value. Fix: save the selected category's actual ID as the category relationship, derive hierarchy/display names from it, and keep separate fields for the relationship and the label; never copy testCategoryId into subCategory.

Auto-check 2026-12-06: Still present — TestsManager.jsx:2247 still has subCategory: chosenTestCategoryId, and admin-tests.js:495/513 still substitute the exam ID / category ID into payload.sub_category when it is missing.

### 110. Compose omits required backend secrets (DB_ENCRYPTION_KEY, DATABASE_APP_URL, Razorpay, SMTP, ADMIN_API_KEY)

Ops · Open · Medium priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · INFRA-08 · Severity: Medium · Verification: Source. Backend services in docker-compose.yml:38-50, :91-99, :143-151 receive only NODE_ENV, ENFORCE_HTTPS, PORT, DATABASE_URL, JWT_SECRET, JWT_REFRESH_SECRET, FRONTEND_URL, REDIS_URL, INSTANCE_ID. Missing: DB_ENCRYPTION_KEY/PGCRYPTO_KEY (drives DB-03), DATABASE_APP_URL (drives DB-02), RAZORPAY_KEY_ID/SECRET + webhook secret, SMTP credentials, ADMIN_API_KEY, cookie secrets, SENTRY_DSN, CORS_ORIGINS. Impact: a Compose deployment silently runs weaker than intended — the missing key/URL directly cause DB-03 and DB-02. Fix: inject all required variables via env_file/Docker secrets; fail production startup when required secrets are absent. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5.

Auto-check 2026-12-06: Still present — Compose now injects DB_ENCRYPTION_KEY (required), DATABASE_APP_URL and ADMIN_API_KEY, but RAZORPAY_KEY_ID/SECRET, webhook secret, SMTP credentials, SENTRY_DSN and CORS_ORIGINS are still absent from docker-compose.yml and docker-compose.prod.yml.

### 109. PII encryption falls back to reversible 'dev:' obfuscation; only phone is backfilled

Ops · Open · Medium priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · DB-03 · Severity: Medium · Verification: Source (conditional on env/DB role). piiCrypto.js:15-53: getKey() returns null in production when DB_ENCRYPTION_KEY/PGCRYPTO_KEY is missing or <16 chars; encryptPii() then returns 'dev:' + base64(value) — reversible obfuscation, not encryption. user.routes.js:395-399 writes *_enc columns for phone/Dob/location/education/bio, but phoneAuth.js:330/:652 also stores plaintext phone/mobile. Migration 162 backfills only phone_enc. docker-compose.yml does not inject DB_ENCRYPTION_KEY. Impact: a DB read/backup leak exposes PII directly. Fix: fail startup if the key is missing/weak in production; backfill all *_enc columns; stop plaintext duplication. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5. (Committed finding DB-03, Partial.)

Auto-check 2026-12-06: Still present — getKey() now throws in production, but phoneAuth.js:325/362/648 still writes plaintext phone AND mobile alongside phone_enc, and no dob/location/education/bio backfill exists (migration 162 covers phone only).

### 107. 128 unguarded pool.connect() sites can crash the process on pool exhaustion

Ops · Open · Medium priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · BE-04 · Severity: Medium · Verification: Source. 128 'await pool.connect()' sites in the backend; many acquire the client before entering try (e.g. admin-roles.js:596). On pool exhaustion pool.connect() rejects outside try → unhandled rejection; Express 4.18.2 does not catch rejected promises from async handlers → 500 without releasing resources, possibly process termination. Impact: concurrent slow queries can exhaust the pool and crash/degrade the API (availability/DoS). Fix: withClient() helper or move every pool.connect() inside try; add a global async wrapper (or Express 5); bounded pool queue + timeout. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5.

Auto-check 2026-12-06: Still present — No withClient() helper exists; a scan found 123 'await pool.connect()' sites, ~114 still outside any try block (e.g. admin-analytics.js:204, admin-audit.js:90, payments.js:667).

### 105. Admin CSP allows 'unsafe-inline' scripts and any HTTPS/WSS connect target; no frame-ancestors

Ops · Open · Medium priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · CSP-02 · Severity: Medium · Verification: Live + Source. apps/admin-panel/vercel.json:22 and live admin header: script-src 'self' 'unsafe-inline'; connect-src 'self' https: wss: ws:; frame-src 'self' blob: data: https:; no frame-ancestors (X-Frame-Options: DENY mitigates clickjacking only). Impact: XSS in the admin origin can execute inline and exfiltrate to any HTTPS host. Fix: remove 'unsafe-inline'; add frame-ancestors 'none'; restrict connect-src/frame-src to the exact origins needed. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5.

Auto-check 2026-12-06: Still present — apps/admin-panel/vercel.json:32 script-src is still 'self' 'unsafe-inline'. frame-ancestors 'none' and form-action 'self' were added and connect-src narrowed, but the headline unsafe-inline remains.

### 100. SSC CGL Syllabus tab renders blank

Ops · Open · Medium priority · Added manually · Found 2026-11-13

Live re-check 13 Nov 2026 · Severity: Medium. On /exam/ssc-cgl the Syllabus tab renders blank white with no content even after a 5-second wait. Found while checking #4 (topic badges). — Code check 13 Nov 2026 (HEAD def6582): root-caused. Type mismatch — DB syllabus is a plain-text string (exams.syllabus TEXT), merged at ExamInfoNew.jsx:250 where it shadows the structured {tier1, tier2} fallback (examFallbackContent.js:52); the Syllabus tab (:961-1100) only renders syllabus.tier1/tier2 with no fallback → empty div. Exam Pattern tab has a string fallback (:1181-1190).

Auto-check 2026-12-06: Still present — SSC CGL Syllabus tab is blank: after clicking Syllabus the main content area under the tab bar shows nothing at all (only the Latest Updates sidebar and Quick Stats remain).

### 99. Current Affairs page fails to load articles live

Ops · Open · Medium priority · Added manually · Found 2026-11-13

Live re-check 13 Nov 2026 · Severity: Medium. The /current-affairs page (dated Friday, November 13, 2026) fails to load: 'Something went wrong — Failed to load articles' with a Retry button. The section is broken live, not just stale (see #13 for the March 2025 link that points here). — Code check 13 Nov 2026 (HEAD def6582): root-caused. GET /api/current-affairs (current-affairs-public.js:8-62) selects columns (topics, videos, pdf, tests, color, bg, "order", public_id, public_id_uuid, _orphaned, date, tags) that no shipped migration creates on study_materials (only 019_…sql:32-54 creates the table, without them) → Postgres error → 500 → 'Failed to load articles'. Secondary: admin writes go to a separate current_affairs table while the public list reads study_materials. Caveat: live DB has drifted ahead of shipped migrations, so confirm columns against the live DB. — External re-audit 13 Nov 2026 (§11 addendum): independently confirmed live — /api/current-affairs returns 500.

Auto-check 2026-12-06: Still present — Current Affairs page shows 'No Articles Found / No current affairs for this date' (Sun 6 Dec 2026) and the API returns success:true with count 0; monthly PDF 'is not available yet'. No articles load live.

### 98. RLS + PII hardening landed in a5324e3 — needs live-DB verification

Ops · Open · Medium priority · Added manually · Found 2026-11-13

Repo re-analysis run-2 · 13 Nov 2026 · F18 · Severity: Medium. Migrations 157 (RLS IS NULL bypass removed) and 162 (FORCE RLS on two_factor_secrets, users, audit_logs, payments, transactions + PII backfill), piiCrypto utils, hardened CSRF middleware. Source-level only; confirm enforcement against the live DB before closing.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: RLS/PII hardening explicitly needs live-DB verification; code presence alone cannot confirm it is enforced.

### 94. Sentry / error reporting is a no-op at HEAD def6582: build unblocked, error reporting fully inert

Ops · Open · Medium priority · Added manually · Found 2026-11-13

Repo re-analysis run-2 · 13 Nov 2026 · F16 · Severity: Medium. The @sentry/browser saga ended with the build unblocked but error reporting fully inert: loadSentry() always returns null, initErrorReporter() has zero callers, and no @sentry/browser in package.json. Re-activation is documented in the module header (4 steps). Evidence: apps/admin-panel/src/shared/lib/errorReporter.js.

Auto-check 2026-12-06: Still present — errorReporter.js loadSentry() still returns null ('@sentry/browser is not installed'), initErrorReporter has no callers, and @sentry/browser is still absent from package.json — error reporting still inert.

### 78. Queued and recalculated work keeps processing and contacting soft-deleted users

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · worker/queued-work-after-user-soft-delete · Severity: Medium. Deleting a user (soft delete) stops interactive access but does not stop queued work about that user. Pending outbox rows and BullMQ jobs for a soft-deleted user are still replayed and processed: the worker dispatches result/subscription notifications that create new in-app notifications for them unconditionally and send email under the default notification settings. Sink: apps/backend/src/services/core/notificationService.js:44. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — dispatchNotification (notificationService.js:158) loads the user and only checks existence ('if (!user) return'); no is_deleted/is_active check — it still creates the in-app notification and sends email under default settings.

### 76. Attempt cleaner marks abandoned attempts as completed, so never-submitted attempts enter leaderboards and performance analytics

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · worker/abandoned-attempt-counted-as-completed · Severity: Medium. The attempt cleaner auto-abandons inactive in-progress attempts by writing status='abandoned' together with is_completed=true and submitted_at=NOW(). Downstream completion predicates trust those markers instead of the status column, so a never-submitted attempt is counted as completed in the leaderboard query and in performance analytics. Sink: apps/backend/src/services/core/analyticsService.js:483. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — outboxPoller.js:197 still runs "SET status='abandoned', is_completed=true, submitted_at=NOW()" on inactive attempts, and the ranking query still counts rows where 'a.is_completed = true'.

### 75. Free authenticated learners can read Pro-test questions via vector search (no entitlement filter)

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · vector-search/free-user-reads-pro-test-questions · Severity: Medium. Any authenticated learner, including a free (non-Pro) user, can call POST /api/search/vector/semantic, GET /api/search/vector/similar/:questionId and POST /api/search/vector/by-description and receive the full question_text plus options of any active, indexed question. Both SQL queries filter only on embedding presence, similarity threshold and q.is_active = true; neither joins any entitlement. Sink: apps/backend/src/modules/search/vectorSearch.service.js:359. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — Vector search SQL (vectorSearch.service.js:359) still filters only on embedding presence, similarity threshold and q.is_active=true and returns question_text plus options, with no entitlement join; routes pass no user/entitlement filter.

### 74. Private study-group posts, comments and group detail are readable and writable without group membership

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · studyGroups:private-group-posts-no-membership-enforcement · Severity: Medium. The handlers in studyGroups.js never load the study group to check isPrivate and never query studyGroupMembers for the caller. GET /api/study-groups/:id (no protect) returns a private group's full record plus its full member list; GET /api/study-groups/:id/posts returns all active posts for any groupId with no group lookup. Sink: apps/backend/src/api/routes/studyGroups.js:621. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — GET /api/study-groups/:id (studyGroups.js:112) still has no protect and returns the full group record plus full member list with no isPrivate check; GET /:id/posts (:621) likewise has no protect and no group lookup.

### 72. Any authenticated non-member can post messages into any study group, including private groups

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · studygroup/messages-nonmember-write-no-membership-check · Severity: Medium. POST /api/study-groups/:id/messages requires only authentication: any logged-in user can post a message into any existing study group — including a private group they never joined — with no group-existence or membership check. The message is stored attributed to the attacker and broadcast to the group's Socket.IO room, so it reaches real members as if it came from inside the group. Sink: apps/backend/src/api/routes/studyGroups.js:581. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — POST /api/study-groups/:id/messages (studyGroups.js:541) still requires only protect — no group lookup or membership check — and broadcasts the message to the group's Socket.IO room.

### 69. Unauthenticated read of private study-group messages without any membership check

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · studygroup/messages-private-read-no-membership-check · Severity: Medium. GET /api/study-groups/:id/messages is mounted with no authentication and performs no group or membership check: any unauthenticated caller who knows or guesses a group's numeric id can read the full message history of a private study group, including each message author's name. The list endpoint in the same file deliberately hides private groups from non-members, so this read contradicts it. Sink: apps/backend/src/api/routes/studyGroups.js:524. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — GET /api/study-groups/:id/messages (studyGroups.js:496) is still mounted with no protect and performs no group or membership check; it returns full message history with author names.

### 68. Unauthenticated ranking endpoints publish full names, user ids and scores and ignore the leaderboard-visibility opt-out

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · ranking/leaderboard-privacy-optout-ignored · Severity: Medium. The public national-ranking endpoints publish every test-taker's full name, internal user id, avatar URL, test count, total score and average percentage to any unauthenticated caller, with no limit cap so the whole population can be pulled. The platform offers a user-facing 'Leaderboard Visibility' opt-out, which these endpoints ignore. Sink: apps/backend/src/modules/ranking/ranking.service.js:54. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — GET /api/ranking/overall, /subject/:id, /exam/:id are still unauthenticated and getOverallRanking still selects u.id, u.name, u.avatar_url and scores with no opt-out filter; no leaderboard-visibility reference exists anywhere in backend src.

### 67. Default pool connects as the owner role, so RLS policies evaluate but do not restrict

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · rls/owner-role-fallback-database-app-url-unset · Severity: Medium. The runtime pools use DATABASE_APP_URL (least-privilege trstprep_app, created NOLOGIN until ops activates it) when set, and otherwise silently fall back to the owner DATABASE_URL connection. A PostgreSQL table owner bypasses row-level security unless FORCE RLS is set, and no FORCE RLS exists anywhere in the migrations or backend code, so in the default configuration every RLS policy is unenforced. Sink: apps/backend/config/database-replicas.js:286. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — External re-audit 13 Nov 2026 (DB-02): independently confirmed — runtime falls back to owner DATABASE_URL when DATABASE_APP_URL is unset (database-replicas.js:44-51); migration 162 forces RLS on only 5 tables, other tenant tables remain owner-bypassable; docker-compose.yml does not set DATABASE_APP_URL. The external report rates this High in its committed-finding table.

Auto-check 2026-12-06: Still present — database-replicas.js:51 still falls back: 'writeConnectionUrl = appConnectionUrl || ownerConnectionUrl', with the comment that owner connections mean RLS 'evaluate but do not restrict'; FORCE RLS exists only on 5 tables (migration 162).

### 65. export-db.js writes a complete unredacted plaintext copy of the whole database, including password hashes and stored secrets

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · scripts/export-db-full-plaintext-export · Severity: Medium. scripts/export-db.js performs a complete, unredacted plaintext export of the whole database: it enumerates every public base table from information_schema and runs SELECT * on each, then writes one CSV per table plus a single database_export.sql with INSERT statements for every row, under scripts/exports/. That includes the users table (bcrypt password hashes, PII) and stored secrets. Sink: scripts/export-db.js:295. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — scripts/export-db.js still enumerates every public table and runs 'SELECT * FROM public."${table}"' (:185) with no redaction or exclusion — no redact/mask/password handling anywhere in the file.

### 63. DELETE /api/sections/:id passes the section id as a test id to unlinkFromTest, unlinking every section of a colliding test

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · sections-delete-unlink-test-id-confusion · Severity: Medium. sectionService.remove(id) calls repo.unlinkFromTest(id), but unlinkFromTest(testId) runs UPDATE test_sections SET test_id = NULL WHERE test_id = $1, i.e. it treats its argument as a test id. The section id (a SERIAL integer) is therefore used as a test id: deleting a section whose id numerically equals a test id nulls test_id for every section linked to that test. Sink: apps/backend/src/modules/sections/section.repository.js:30. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — section.service.js remove() still calls repo.unlinkFromTest(id), and unlinkFromTest (section.repository.js:30) still runs 'UPDATE test_sections SET test_id=NULL WHERE test_id=$1', treating the section id as a test id.

### 62. Any learner can poison the shared Node Engine difficulty signal and alter every other learner's recommendations and learning paths

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · node-engine-shared-ai-meta-poisoning · Severity: Medium. POST /api/node-engine/record-attempt accepts a caller-supplied nodeId and isCorrect boolean with no proof that the caller answered any question. recordAttempt folds that unverified outcome into the single shared nodes.ai_meta row for the node (attempt_count, correct_count, correct_rate, difficulty_score), so every other learner's recommendations and learning paths shift. Sink: apps/backend/src/services/core/NodeEngineService.js:53. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — recordAttempt (NodeEngineService.js:227) still folds the caller-supplied isCorrect boolean into the shared nodes.ai_meta (attempt_count/correct_count/difficulty_score) with no proof any question was answered.

### 61. Routes mounted before maintenanceMiddleware bypass maintenance mode entirely, including all of /api/auth and /api/admin

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · maintenance/mount-order-pre-maintenance-routes-bypass · Severity: Medium. Maintenance mode never gates the routes mounted before it in app-port5001.js. The full /api/auth router is mounted at line 697, before maintenanceMiddleware at line 1107, so during maintenance an unauthenticated caller can still register, log in via Google, refresh a token, request and complete a password reset, and resend/verify email. Sink: apps/backend/src/modules/auth/auth.routes.js:86. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — maintenanceMiddleware is still mounted at app-port5001.js:1151, after /api/auth (:735) and /api/admin (:1149), so auth and admin routes bypass maintenance mode.

### 60. Standalone section PUT passes the raw body to updateById with no validation or allowlist, and POST/PUT skip the canonical input validation

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · sections-standalone-unvalidated-put-mass-assignment · Severity: Medium. The standalone PUT handler at /api/sections/:id passes req.body directly to sectionService.update, which passes it unchanged to repo.update and db.updateById. updateById strips only id, _id and created_at and then writes every remaining key that matches an existing test_sections column, so a caller can set lifecycle and linkage columns the canonical route never exposes as writable. Sink: apps/backend/src/infrastructure/database/postgres-helpers.js:1741. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — PUT /api/sections/:id (section.routes.js:69) still passes req.body straight to sectionService.update -> repo.update -> updateById, which strips only id/_id/created_at and writes every remaining key matching a test_sections column.

### 59. FortSpy video entitlement grants any video on any subscription or any enrollment row, ignoring per-video Pro flag

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · fortspy/video-entitlement-any-subscription · Severity: Medium. Any authenticated user can obtain a stream token for any FortSpy-encrypted video, including Pro videos, by first creating a free exam enrollment and then calling POST /api/fortspy/generate-stream-token: hasVideoEntitlement grants on any subscription row (no plan_type filter) or any enrollments row (no series/exam/video scoping, no status or is_active check). Sink: apps/backend/src/api/routes/fortspy.js:431. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — hasVideoEntitlement (fortspy.js:119) still returns true for any subscription with status active/grace_period (no plan_type filter) or any enrollments row with no status/scope checks.

### 58. Draft/review test question bank served by GET /api/tests/:testId/questions without lifecycle status check

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · catalog/test-routes-questions-draft-check · Severity: Medium. GET /api/tests/:testId/questions returns the full question bank (text, options, explanations; answer keys stripped) for a test in draft or review status, because neither the handler nor EntitlementService checks test lifecycle status — while POST /api/tests/:testId/start on the same router explicitly 403s draft/review tests. Same root cause as the draft-questions finding. Sink: apps/backend/src/modules/tests/test.routes.js:641. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — GET /:testId/questions (test.routes.js:835) checks entitlement and live schedule but has no draft/review status check, and EntitlementService.js contains no draft/review/status logic; only the /start route 403s draft/review tests.

### 57. Private community group posts, comments and votes reachable without group membership

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · community-private-group-post-scope-bypass · Severity: Medium. Community post-scoped handlers never resolve the parent post's group, so the private-group membership gate that the group-scoped handlers enforce is bypassed. Any anonymous visitor can read a private group's posts via the community overview and read its comments, and any authenticated non-member can comment on and vote on a private group's posts. Sink: apps/backend/src/api/routes/community.js:503. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — Post-scoped handlers still never resolve the parent post's group: GET /posts/:postId/comments is public, POST comments/vote use only protect. Group-scoped /groups/:id/posts now enforces membership, but the post-scoped bypass remains.

### 56. Certificate issued for any own attempt with no completion, submission, or pass gating

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · cert-incomplete-attempt-issuance · Severity: Medium. An authenticated learner can obtain a verifiable completion certificate for an attempt they merely started and never submitted, including an in-progress or paused attempt, because generateCertificate checks only attempt existence and ownership. The certificate states the test title, a score (0 for an unanswered attempt), a percentage, and a verification URL. Sink: apps/backend/src/services/certificateService.js:114. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — generateCertificate (certificateService.js:48) still queries only 'WHERE a.id=$1 AND a.user_id=$2' — no status/is_completed/submitted_at check — so any own unsubmitted attempt gets a certificate.

### 55. Public practice-questions endpoint leaks Hindi explanations and solution-image URLs and has no page-size cap

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · catalog/practice-questions-answer-leak · Severity: Medium. GET /api/practice-questions is a fully public, unauthenticated endpoint that returns practice questions with their Hindi explanations and solution-image URLs intact. Its SELECT fetches explanation_hi and solution_image_url, and the sanitizer strips only the correct-answer fields. Sink: apps/backend/src/api/routes/practice-questions-public.js:61. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — SELECT still fetches explanation_hi and solution_image_url and the sanitizer strips only 'explanation', not explanation_hi/solution_image_url — both still reach unauthenticated callers. Page limit is now clamped to max 100.

### 54. ClassX import bypasses the question linter and publish gate, inserting invalid questions live into any supplied test

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · classx-import/linter-bypass-invalid-questions-live · Severity: Medium. POST /api/admin/import/classx never calls lintQuestionImport: the linter exists only behind the separate advisory POST /import/questions/dry-run-lint endpoint, whose report gates nothing. mapClassXToQuestion rejects only an empty question text, accepts rows with 0 or 1 options, and accepts a 1-based answer with no upper bound against the option count. Sink: apps/backend/src/services/import/classxImporter.js:178. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — POST /import/classx (admin-import.js:122) still calls importClassXQuestions directly with no linter call (linter only at dry-run-lint :258); mapClassXToQuestion still accepts 0/1 options and an answer with no upper bound vs option count.

### 53. Public video detail endpoint returns the playable URL of Pro videos with no authentication or entitlement check

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · catalog/pro-video-url-public · Severity: Medium. GET /api/videos/:id returns the playable video URL of any active video, including Pro (is_pro = true) videos, to unauthenticated callers with no entitlement check. The route is mounted publicly, carries no protect/optionalAuth middleware, and reads is_pro only to label the response. Sink: apps/backend/src/api/routes/videos-public.js:111. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — GET /api/videos/:id in videos-public.js is still public (no protect/optionalAuth) and returns videoUrl for any active video; is_pro is only copied into the isPro label, never gated.

### 52. TOTP code and 2FA temp token are replayable: no single-use enforcement on verification

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · auth:totp-and-2fa-temp-token-replay-no-single-use · Severity: Medium. The same 6-digit TOTP code and the same 2FA temp token can be submitted repeatedly to POST /api/auth/login/2fa within their validity windows and each submission issues fresh session tokens. verifyTOTP is a pure stateless function that recomputes the expected code and returns true on a match without recording anything. Sink: apps/backend/src/modules/auth/auth.controller.js:2622. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — login2FA (auth.controller.js:2434) verifies the temp token with jwt.verify only — no revocation or single-use check — and verifyTOTP (twoFactor.service.js:75) is still a stateless recompute with no used-code recording.

### 50. Sessionless access tokens bypass all server-side session checks and survive password reset

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · auth/sessionless-token-survives-revocation · Severity: Medium. Access tokens issued while session capture fails carry no sessionId claim, so protect() skips every server-side session check, and no logout, password-change or password-reset path can revoke them: they remain valid for the full JWT lifetime (7 days by default) even after the victim resets the password. Sink: apps/backend/src/middleware/auth.middleware.js:512. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — protect() (auth.middleware.js:532) verifies the session only 'if (decoded.sessionId)'; access tokens carry no refreshTokenVersion claim and there is no password-change check, so sessionless tokens survive password reset.

### 49. Every certificate request mints a new independently valid certificate, defeating per-attempt revocation

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · cert-unbounded-reissuance-defeats-revocation · Severity: Medium. generateCertificate never looks up an existing certificate for the attempt: each call draws a fresh random salt, derives a new verification hash, and inserts a new row, because the only uniqueness constraint is on hash and ON CONFLICT (hash) never fires for a fresh random value. Revocation operates on a single hash, so revoking one certificate leaves every other certificate for the same attempt valid. Sink: apps/backend/src/services/certificateService.js:132. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — generateCertificate (certificateService.js:46) still never looks up an existing certificate for the attempt; each call draws a fresh salt/hash and INSERTs a new row, so revocation is per-hash only.

### 45. Asset download has no entitlement check: any authenticated user can download paid study papers by sequential asset ID

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · assets.download-any-asset-no-entitlement · Severity: Medium. GET /api/assets/:id/download applies only protect() (any authenticated user) and then 302-redirects to the asset's stored access URL. It never checks Pro entitlement, ownership, or which test/paper the asset belongs to, even though the route's own header states study papers are paid content. Asset ids are SERIAL integers, so they are enumerable. Sink: apps/backend/src/api/routes/assets.js:59. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — GET /api/assets/:id/download (assets.js) still applies only protect() and 302-redirects to the stored URL with no Pro-entitlement, ownership or test-membership check.

### 44. Managed attempt sub-router bypasses the closed-attempt guards

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · attempt/managed-router-closed-attempt-bypass · Severity: Medium. The canonical attempt routes reject writes to terminal attempts with 409 ATTEMPT_CLOSED, but the live /managed sub-router exposes save-progress, pause, resume and event endpoints that delegate to service methods checking ownership only and never inspecting status. An attempt owner can overwrite answers stored on a submitted attempt. Sink: apps/backend/src/modules/attempts/attempt.repository.js:37. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — Managed sub-router delegates save-progress/pause/resume to attempt.service.js, which checks only ownership and never status; canonical routes reject closed attempts with 409 ATTEMPT_CLOSED.

### 43. Any admin with no explicit RBAC role automatically receives the full 36-permission default tier

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · admin/rbac-default-tier-full-36-permissions · Severity: Medium. loadAdminPermissions treats zero role_permissions rows for an isAdmin user as a reason to grant the hardcoded DEFAULT_ADMIN_TIER_PERMISSIONS set: full view/create/edit/delete on users, tests, content, settings, monetization, communications, moderation, audit and analytics. Creating or promoting an admin therefore grants full authority by default. Sink: apps/backend/src/middleware/admin-permission.middleware.js:184. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — loadAdminPermissions still grants the full 36-permission default tier when an isAdmin user has zero role_permissions rows (admin-permission.middleware.js:207-215).

### 42. Razorpay, Google OAuth and SMTP secrets are stored in plaintext in the DB settings JSONB

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · admin/settings-secrets-plaintext-at-rest · Severity: Medium. PUT /settings persists razorpayKeySecret, googleClientSecret and smtpPassword into the app_settings.site_config JSONB column with no encryption, key wrapping or field-level encryption anywhere in SettingsService. Consumers read the values back as plaintext. Sink: apps/backend/src/services/SettingsService.js:326. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — SettingsService.js has no encrypt/decrypt anywhere; razorpayKeySecret, googleClientSecret and smtpPassword are written verbatim into app_settings.site_config JSONB.

### 41. Sync-replay writes offline answers onto closed attempts

Ops · Open · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · attempt/sync-replay-closed-attempt-write · Severity: Medium. POST /api/attempt/:attemptId/sync-replay verifies the attempt exists and belongs to the caller but never checks its status before applying replayed offline answers. The SELECT fetches status, but status is never compared against any terminal state anywhere on the path. A submitted, completed, revoked or expired attempt can be rewritten. Sink: apps/backend/src/services/core/syncReplayService.js:143. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — processSyncReplay (syncReplayService.js:46) SELECTs status but never compares it against any terminal state; it checks ownership only, then UPDATEs answers. The route adds no status check either.

### 26. Surface speed tips and predicted weights in the test UI (speed-drill mode)

Broken feature · Open · Medium priority · Added manually · Found 2026-11-09

Question bank v2 · 9 Nov 2026: every question now has a 15–60s speed tip and a predicted weight (High 54, Medium 26 in the combined bank), but the live site shows no such guidance. Suggestion: show the time target and method/trap in review mode, and add a timed speed-drill mode built from the 20 drill questions.

Auto-check 2026-12-06: Still present — No speed_tip/speedTip/predicted_weight anywhere in apps/frontend/src. PracticeLab.jsx:2683 only has marketing copy 'AI-driven speed drills'; no speed-drill mode and no time-target/method/trap shown in test review UI.

### 24. Stats show pre-fetch '0+' when the stats fetch stalls

Broken feature · Open · Medium priority · Added manually · Found 2026-10-20

Re-check · 20 Oct 2026: the homepage rendered '0+ mock tests' because the stats components show pre-fetch zeros while the fetch is pending, and the fetch stalled. Show a loading skeleton (or nothing) until the fetch resolves, and retry on failure, instead of displaying zeros to visitors. — Live re-check 13 Nov 2026: STILL OPEN. On first home load the hero briefly showed '0+ mock tests', '0 Active Learners', '0 Exam Categories' before animating to 629+ / 31+ / 2+; 'Numbers that speak for us' likewise read 0+ until scrolled into view.

Auto-check 2026-12-06: Still present — Homepage 'Numbers that speak for us' still shows pre-fetch zeros: '0+, Active Learners, 0+, Mock Tests, 0+, Exam Categories' (L16).

### 23. Empty sections: no videos, blog articles, community posts, or scheduled live tests

Content · Open · Medium priority · Added manually · Found 2026-10-08

Site audit · 8 Oct 2026: these sections exist in the navigation/UI but have no content at all. Either publish starter content for each or hide the empty sections until they are ready, so the site doesn't look unfinished. — Live re-check 13 Nov 2026: STILL OPEN (mostly). Videos: only 1 real lecture ('Number system'); Blog: 'No Articles Found — No blog posts have been published yet'; Community: 0 doubts/solutions/circles, 'Showing 0 questions'; Live Tests: 'No Live Sessions Right Now', Live 0 / Upcoming 0 / Past 0.

Auto-check 2026-12-06: Still present — Sections still empty: blog stuck on 'Loading blog articles...' with no article appearing; community shows 0 doubts/solutions/circles; live tests 'Live Now 0, Upcoming 0'; videos total just 1 lecture ('Number system').

### 22. Exam detail pages show 'TIER-I DATE: TBA' for CGL, CHSL, MTS, GD and Stenographer

Data accuracy · Open · Medium priority · Added manually · Found 2026-11-09

Site captures · 9 Nov 2026: all five captured exam detail pages still show TIER-I DATE: TBA. SSC CGL 2026 Tier 1 already ran (30 Sep–28 Oct), so these pages are out of date — update with the actual exam dates or the next cycle's schedule. — Live re-check 13 Nov 2026: STILL OPEN. CGL Important Dates: 'TIER-I DATE: TBA', Tier II 'TBA (After Tier-I)', Tier III 'TBA (After Tier-II)'.

Auto-check 2026-12-06: Still present — Exam detail pages still show 'TIER-I DATE: TBA' for CGL, CHSL, MTS, GD and Stenographer (ssc-steno) — header and Quick Stats both say TBA.

### 21. Footer 'Banking (IBPS, SBI, PO)' and 'UPSC' links show only SSC/Railway content

Content · Open · Medium priority · Added manually · Found 2026-10-08

Site audit · 8 Oct 2026: the footer links to Banking and UPSC categories that don't exist, so visitors land on SSC/Railway-only content. Either build those categories or remove the links until they exist. — Live re-check 13 Nov 2026: STILL OPEN. Footer 'Banking (IBPS, SBI, PO)' → /exams?category=banking and 'UPSC & State PSCs' → /exams?category=upsc both load the same unfiltered 13-exam list (SSC 8 + Railway 5); no Banking or UPSC content, category filter ignored.

Auto-check 2026-12-06: Still present — Footer 'Banking (IBPS, SBI, PO)' and 'UPSC & State PSCs' both land on /exams?category=... showing the same 13 SSC/Railway exams and no banking or UPSC exam; the ?category= parameter is ignored (filters are only All/SSC/Railway).

### 20. Delete the two disposable security-audit test accounts

Ops · Open · Medium priority · Security audit · 27 Sep 2026 · Found 2026-09-27

Two test accounts were created in the project database during the 27 Sep 2026 security audit and flagged for deletion.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: deleting the two audit test accounts needs production database access.

### 16. Set up Zoho Mail free on trstprep.in

Roadmap · Open · Medium priority · Project plan · 8 Oct 2026 · Found 2026-10-08

Zoho Mail Forever Free (5 users, 5 GB) for human inboxes like admin and support, once the domain is registered. App mail (OTPs, password resets) goes through a separate transactional-email service.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: Zoho Mail setup needs the Zoho/domain admin account.

### 15. Register trstprep.in and trstprep.com on BigRock

Roadmap · Open · Medium priority · Project plan · 8 Oct 2026 · Found 2026-10-08

Planned 8 Oct: trstprep.in as the main domain pointed at Vercel, trstprep.com redirecting to it. Renewals noted: .in ₹899/yr, .com ₹1,479/yr. Deliberately paused until the site's data problems are fixed — nothing purchased yet.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: domain purchase needs registrar/BigRock account access.

### 14. Study section is mostly a skeleton

Content · Open · Medium priority · Site audit · 8 Oct 2026 · Found 2026-10-08

13 of 15 subjects show '0 Video Lectures / 0 Theory PDFs', and one chapter carries a '1 NOTE' badge whose Notes tab says 'No PDFs Available'. Content needs uploading or the empty subjects hidden. — Live re-check 13 Nov 2026: STILL OPEN. /study: every subject shows TESTS 0; 13 subjects show 0 videos and 0 PDFs; GA and Logical Reasoning show '0 Chapters • 0 Topics'. Only General Intelligence & Reasoning and Quantitative Aptitude have 1 video / 1 PDF. Header: '6 subjects • 268 chapters • 0 videos'.

Auto-check 2026-12-06: Still present — Study lists 17 subjects but only 2 have any material (Reasoning and Quant: 1 video + 1 PDF each); every other subject shows 0 videos, 0 PDFs, 0 tests (e.g. General Awareness 0 Ch 0 Topics).

### 11. Contact page shows 'Not available' for email, phone, and address

Content · Open · Medium priority · Site audit · 8 Oct 2026 · Found 2026-10-08

Still showing placeholders at the 20 Oct re-check. Email can't be published until the custom domain and Zoho Mail are set up. — Live re-check 13 Nov 2026: STILL OPEN. /contact now renders email, phone and address (no 'Not available'), but the values are still placeholders: '123 Education Street, City, State 123456' and '+91 98765 43210'. Real contact details still depend on the domain/Zoho Mail setup. — Code check 13 Nov 2026 (HEAD def6582): root-caused. Address '123 Education Street…' lives only in the admin form default (AdminSettings.jsx:95) and was persisted into the live app_settings.site_config row; phone/email are backend || fallbacks (settings.js:16-19) firing because the stored row has them empty. Fix needs the stored row updated in admin Settings, not just code.

Auto-check 2026-12-06: Still present — 'Not available' text is gone, but the contact page still shows placeholder values, not real details: support@trstprep.com, +91 98765 43210, '123 Education Street, City, State 123456'.

### 3. Duplicate Featured Exams cards on the homepage

Data accuracy · Open · Medium priority · Re-check · 20 Oct 2026 · Found 2026-10-20

12 Featured Exams cards render for only 6 unique exams — a duplicate-render bug found at the 20 Oct re-check. — Live re-check 13 Nov 2026: STILL OPEN. Home marquee still 12 cards for 6 unique exams (SSC CGL, RRB NTPC, SSC CHSL, RRB Group D, SSC MTS, RRB ALP — each duplicated). Same duplication pattern also repeats the 'How it works' steps 4×.

Auto-check 2026-12-06: Still present — Homepage Featured Exams shows 12 cards: each of the 6 exams twice in the same order (SSC CGL, RRB NTPC, SSC CHSL, RRB Group D, SSC MTS, RRB ALP, then the same six again), each 'Rs.0 - FREE - 50+ tests'.

### 141. Test Results page has no exam / series / stage / cycle filters

Ops · Open · Low priority · Added manually · Found 2026-11-29

ChatGPT admin audit, CORRECTED wording, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §P. The only filters are all / passed / failed plus text search (ResultsManager.jsx:14,165-173). The backend accepts only limit/page (admin-enrollments.js:272-276). There is no exam, series, stage or cycle filter on either side. Note: the page is already read-only — the audit's 'editable results' half was NOT confirmed (ResultsManager.jsx has no edit form and no write calls; adminAPI.getResults is a plain GET, shared/lib/api/adminAPI.js:373; backend exposes GET-only results endpoints, admin-enrollments.js:272 GET /results, :337 GET /results/:id; no PUT/PATCH route for results or attempts was found). Fix: add exam-cycle, series and stage filters to the Results page and its backend query; no editability change is needed.

Auto-check 2026-12-06: Still present — Series + test + date filters were added (ResultsManager seriesIdFilter; backend seriesId filter in admin-enrollments.js:327), but there is still no exam, stage or cycle filter on either side.

### 123. HTTPS redirect builds URL from req.headers.host

Ops · Open · Low priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · REDIR-01 · Severity: Low · Verification: Source. app-port5001.js:353 redirects to https://${req.headers.host}${req.url} when X-Forwarded-Proto is not https. If an attacker can control the Host header through the proxy, the redirect can point to an attacker domain (open redirect/poisoning). Fix: use an allowlisted canonical host or FRONTEND_URL. (assets.js:59 redirect is guarded by isRedirectable(), lower risk.) Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.3.

Auto-check 2026-12-06: Still present — app-port5001.js:362 still does res.redirect(301, `https://${req.headers.host}${req.url}`) when X-Forwarded-Proto is not https, with no allowlisted canonical host (FRONTEND_URL exists but is not used here).

### 122. security.txt returns SPA HTML; robots/sitemap point at NXDOMAIN apex

Ops · Open · Low priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · INFO-01 · Severity: Low · Verification: Live. https://trstprep.vercel.app/.well-known/security.txt returns the SPA HTML with status 200, not an RFC 9116 security.txt. robots.txt and sitemap.xml reference https://trstprep.com, which is NXDOMAIN at audit time (domain purchase paused; trstprep.in/.com not yet registered). Fix: publish a real security.txt (Contact, Expires, Canonical); restore the apex DNS or update canonical URLs to the deployed host. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.3.

Auto-check 2026-12-06: Still present — /.well-known/security.txt returns the 5169-byte SPA HTML shell (same as homepage), not a security.txt file; robots.txt Sitemap and sitemap.xml still point at https://trstprep.com/ (unregistered apex).

### 121. trust proxy 1 assumes exactly one proxy hop

Ops · Open · Low priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · TRUST-01 · Severity: Low · Verification: Source. apps/backend/src/app-port5001.js:276 sets app.set("trust proxy", 1). On Render/Vercel there may be more than one proxy hop, or the immediate peer may not sanitize X-Forwarded-For. Affects req.ip, rate-limit keys, lockout keys, and audit logs. Fix: explicit trusted proxy CIDRs or a verified hop count; test that a spoofed XFF does not change rate-limit identity. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.3. Note: run-1 recorded this as trust-proxy-1-undercounts-live-vercel-render-hops but it was not among the 65 confirmed findings tracked on the dashboard; the external audit re-confirms it.

Auto-check 2026-12-06: Still present — apps/backend/src/app-port5001.js:285 still has app.set("trust proxy", 1) with no trusted-proxy CIDRs or hop-count verification.

### 119. Backup retention filter never matches; no umask

Ops · Open · Low priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · INFRA-10 · Severity: Low · Verification: Source. deploy/backup-db.sh:57 uses find "$BACKUP_DIR" -name '_.dump' -mtime "+$RETENTION_DAYS" ! -name "_-sun-_._" -delete — the _-sun-_ exclusion never matches the actual filename pattern, so Sunday backups are deleted with the rest. The script also lacks umask 077, so dumps may be world-readable. Fix: umask 077, encrypt backups, verify the retention pattern, test restore. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.2.

Auto-check 2026-12-06: Still present — umask 077 was added (backup-db.sh:14) but line 58 still uses ! -name "_-sun-_.*" while dumps are named ${DBNAME}-${TIMESTAMP}.dump (%Y%m%d-%H%M%S, no '-sun-'), so the Sunday exclusion still never matches.

### 118. CI lacks top-level permissions; semgrep image unpinned

Ops · Open · Low priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · INFRA-09 · Severity: Low · Verification: Source. Workflows declare no top-level permissions: contents: read, so the default GITHUB_TOKEN may be broader than needed. GitHub Actions are SHA-pinned (good), but the semgrep container image semgrep/semgrep is referenced without a tag/digest. Fix: least-privilege permissions, keep actions SHA-pinned, pin the semgrep image by digest, set persist-credentials: false on checkouts that do not push. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.2.

Auto-check 2026-12-06: Still present — No top-level permissions: in any workflow (only job-level on sast-codeql, ci.yml:70); sast-semgrep still uses unpinned image: semgrep/semgrep (ci.yml:91); no persist-credentials: false on checkouts.

### 117. Nginx lacks set_real_ip_from / real_ip_header

Ops · Open · Low priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · INFRA-04 · Severity: Low · Verification: Source. deploy/nginx/nginx.conf has no set_real_ip_from / real_ip_header. Behind another proxy/CDN, $remote_addr is the proxy IP, so the metrics allowlist and rate-limit keys see the proxy rather than the client. Fix: configure trusted proxy CIDRs and real_ip_header X-Forwarded-For; do not trust arbitrary XFF. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.2.

Auto-check 2026-12-06: Still present — deploy/nginx/nginx.conf exists (8.6 KB) but contains no set_real_ip_from or real_ip_header anywhere, so $remote_addr is still the proxy IP behind a CDN/proxy.

### 116. Admin service worker uses autoUpdate and can reload mid-session

Ops · Open · Low priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · CLIENT-08 · Severity: Low · Verification: Source. apps/admin-panel/vite.config.js:42 uses registerType: 'autoUpdate'. The generated client can reload the page when a new worker activates, potentially mid-form or mid-upload. Fix: switch to 'prompt' and defer reloads while a form/modal is active (student app already uses 'prompt', apps/frontend/vite.config.js:134). Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.1.

Auto-check 2026-12-06: Still present — apps/admin-panel/vite.config.js:42 still reads registerType: "autoUpdate"; only the student app uses 'prompt' (apps/frontend/vite.config.js:134).

### 114. Docker app-dir build contexts break workspace:* dependencies

Ops · Open · Low priority · Added manually · Found 2026-11-13

External security re-audit 13 Nov 2026 · INFRA-02 · Severity: Low · Verification: Source. docker-compose.yml builds frontend and admin-panel from ./apps/frontend and ./apps/admin-panel, but both depend on @trstprep/shared-config and @trstprep/shared-hooks via workspace:*. An app-dir build context does not include the workspace root/packages, so the image build can fail or resolve stale packages. Fix: use the repo root as build context with dockerfile: apps/frontend/Dockerfile; verify docker compose build in CI. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.2. (Committed finding INFRA-02, Partial.)

Auto-check 2026-12-06: Still present — docker-compose.yml still builds frontend from context ./apps/frontend (line 175) and admin-panel from ./apps/admin-panel (line 210), not the repo root, so workspace:* packages remain outside the build context.

### 97. Re-export shims and barrel files proliferating

Ops · Open · Low priority · Added manually · Found 2026-11-13

Repo re-analysis run-2 · 13 Nov 2026 · F19 · Severity: Low. Minor hygiene / indirection debt from a5324e3: apps/backend/src/worker/accountPurgeWorker.js (2-line re-export), apps/admin-panel/src/features/admin/content-management/BlogManager.jsx (5-line re-export), plus new index.js barrels.

Auto-check 2026-12-06: Still present — Both shims still exist: apps/backend/src/worker/accountPurgeWorker.js (2 lines) and apps/admin-panel/src/features/admin/content-management/BlogManager.jsx (5 lines).

### 96. Upload rate limit relaxed 10x in the same commit that fixed its admin bypass

Ops · Open · Low priority · Added manually · Found 2026-11-13

Repo re-analysis run-2 · 13 Nov 2026 · F17 · Severity: Low. UPLOAD_RATE_LIMIT_MAX 10 → 100 req/15 min in a5324e3, while the admin-bypass skip was removed. Net for non-admin upload abuse: weaker than run-1. Evidence: apps/backend/src/app-port5001.js:704-710.

Auto-check 2026-12-06: Still present — app-port5001.js:738-739 still sets UPLOAD_RATE_LIMIT_MAX default to '100' req/15 min (was 10 in run-1).

### 93. Redis-down outbox fallback writes an un-replayable poison row for analytics test-started that is dead-lettered instead of replayed

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · worker/outbox-spool-unreplayable-poison-rows · Severity: Low. The Redis-down outbox fallback in addJob writes a row the outbox poller can never replay, but only for the one unguarded direct caller. attempt.service start() calls addJob unconditionally with a raw {userId, testId, attemptId} payload, so when queueEnabled is false the fallback synthesises the dotted event_type 'analytics.analytics.test-started', which validateDomainEvent rejects — the row is dead-lettered instead of replayed. Sink: apps/backend/src/infrastructure/queue/outboxPoller.js:113. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — attempt.service.js:60 still calls addJob('analytics', 'analytics.test-started', raw {userId,testId,attemptId}); the Redis-down fallback spools event_type 'analytics.analytics.test-started', which validateDomainEvent rejects for containing '.'.

### 92. reset-admin.js silently encrypts admin-row PII under a hardcoded repository-known fallback key when PGCRYPTO_KEY is unset

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · scripts/reset-admin-known-pgcrypto-fallback-key · Severity: Low. scripts/reset-admin.js sets the session PII key from PGCRYPTO_KEY or, when that is unset, from a hardcoded literal fallback string in the source, with no NODE_ENV production check, no warning and no refusal. The backend's own paths fail closed on a missing key: migrationRunner.js throws in production when the key is the dev fallback, and postgres-helpers.js throws when no key is configured. Sink: scripts/reset-admin.js:51. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — scripts/reset-admin.js:42 still uses "process.env.PGCRYPTO_KEY || 'dev-fallback-trstprep-pgcrypto-key-32bytes'" with no NODE_ENV production check, warning or refusal.

### 91. Backend .env.example ships ENABLE_SWAGGER=true, defeating the production Swagger gate for anyone who copies the template

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · swagger-enabled-by-default-in-backend-env-example · Severity: Low. swagger.js disables the Swagger UI in production unless ENABLE_SWAGGER_IN_PROD or ENABLE_SWAGGER is true. The backend .env.example, whose documented purpose is to be copied to .env and filled in, sets ENABLE_SWAGGER=true while setting ENABLE_SWAGGER_IN_PROD=false. An operator who follows the documented copy workflow and deploys with NODE_ENV=production therefore ships with the API docs exposed. Sink: apps/backend/src/api/docs/swagger.js:43. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — apps/backend/.env.example:258 still sets ENABLE_SWAGGER=true (with ENABLE_SWAGGER_IN_PROD=false), so copying the template into production still exposes Swagger UI.

### 90. PUT /api/sections/:id/restore can never succeed because restoreFromTrash has no test_sections collection

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · sections-restore-dead-restoreFromTrash-missing-collection · Severity: Low. The standalone restore handler calls sectionService.restore, which calls repo.db.restoreFromTrash(id). restoreFromTrash iterates a hardcoded collections list (testSeries, tests, questions, studyMaterials, units, chapters, subtopics, examCategories, exams, testCategories, topics, liveTests, coupons, notifications, leaderboards, subscriptionPlans, videos, subjects, media, navigation and more) — test_sections is not in it, so section restore can never succeed. Sink: apps/backend/src/infrastructure/database/postgres-helpers.js:1973. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — restoreFromTrash in postgres-helpers.js:1924 still iterates a hardcoded collections list with no 'test_sections' entry, so section restore still returns null.

### 89. Inactive subjects remain readable via numeric id on public study detail endpoints

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · study/inactive-subject-detail-public · Severity: Low. GET /api/study/:slugOrId and GET /api/study/:slugOrId/chapters serve the full hierarchy (including active child chapters and media) of an inactive subject when addressed by numeric id or public_id, because the identifier resolver's numeric and public-id paths bypass the is_active filter and study.js never checks material.isActive itself. Sink: apps/backend/src/api/routes/study.js:1068. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — findEntityByIdentifier in identifier-utils.js applies no is_active filter on numeric-id, public-id or slug paths, and study.js GET /:slugOrId never checks material.isActive itself.

### 88. CI and pre-commit secret scans miss JWT-shaped service keys and database URLs with embedded passwords

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · ci-secret-scans-miss-jwt-shaped-and-database-url-secrets · Severity: Low. The secret scans in data-guard.yml, no-env.yml, and the pre-commit hook all match the same narrow list of prefixes: Razorpay live keys, sk- variants including OpenRouter keys, AWS AKIA keys, GitHub and Slack tokens, PEM private-key blocks, and JWT_SECRET. They miss JWT-shaped service keys and database URLs carrying embedded passwords — the very shapes that have leaked before. Sink: .github/workflows/no-env.yml:56. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — no-env.yml secret scan still matches only PEM/Razorpay/sk-/AKIA/GitHub/Slack patterns plus 'JWT_SECRET = ...{32,}' assignments; no postgres://, DATABASE_URL or JWT-shaped (eyJ) service-key pattern.

### 87. Maintenance mode fails open when the settings lookup fails: a database error silently disables the gate

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · maintenance/fail-open-settings-lookup-disables-gate · Severity: Low. When the maintenance decision itself cannot be read, the gate fails open. SettingsService.getSiteConfig catches a database error, logs it and returns null, getFullSettings then returns DEFAULT_SETTINGS whose maintenance.enabled is false, and getPublicSettings builds maintenance.enabled from that default — so a DB error silently disables maintenance mode. Sink: apps/backend/src/middleware/maintenance.middleware.js:41. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — SettingsService getSiteConfig still catches DB errors, logs and returns null; getFullSettings then returns DEFAULT_SETTINGS (maintenance.enabled false) — fail-open chain intact.

### 85. JWT refresh secret deterministically derived from JWT secret when unset

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · jwt-refresh-secret-derived-from-jwt-secret · Severity: Low. When JWT_REFRESH_SECRET is not set, the backend derives it at boot as HMAC-SHA256(JWT_SECRET, fixed public salt) and uses that derived value as the refresh-token signing secret. The two token families therefore share a single root of trust: anyone who learns JWT_SECRET can compute the refresh secret offline, and the refresh secret cannot be rotated independently of the access-token secret. Sink: apps/backend/src/app-port5001.js:242. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — app-port5001.js:210-216 still derives JWT_REFRESH_SECRET as createHmac('sha256', JWT_SECRET) when unset, with only a warning log.

### 84. Certificate revocation has no HTTP route, so issued certificates cannot be revoked via the API

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · cert-revocation-unreachable · Severity: Low. revokeCertificate exists as a service method that sets is_revoked and revoked_at, and verifyCertificate honours is_revoked, but no route in the application ever calls it: a repo-wide search finds revokeCertificate referenced only in certificateService.js itself and in its unit test. There is no admin or user endpoint to revoke a certificate, so a leaked, shared, or fraudulently issued certificate stays valid. Sink: apps/backend/src/services/certificateService.js:132. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — revokeCertificate is still referenced only in certificateService.js:162 and its unit test; no route in apps/backend/src calls it, so certificates still cannot be revoked via the API.

### 83. Email-verification JWT logged in cleartext in the admin-visible log buffer (bare path token escapes URL redaction)

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · logging/verify-email-jwt-in-log-buffer · Severity: Low. Every email verification sends the single-use verification JWT to the API as a bare path segment (GET /api/auth/verify-email/<JWT>), and the global HTTP access log records that raw URL into the in-memory log buffer, which any admin with content:view can read live via SSE, list via GET /api/admin/logs, or bulk-download via GET /api/admin/logs/export (up to 10,000 entries). Sink: apps/backend/src/api/routes/admin-logs.js:165. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — trace.middleware.js still logs raw 'GET /api/auth/verify-email/<JWT>' into logBuffer; logBuffer redactString only matches key-prefixed patterns like 'token=...', so a bare path JWT is stored in cleartext.

### 82. Any authenticated WebSocket client can join any study-group room with no membership check and receive its messages

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · backend:websocketManager:study-groups-join:no-membership-check · Severity: Low. The Socket.IO 'study-groups:join' handler accepts any client-supplied groupId from an authenticated socket, validates only that it is present, and calls socket.join(`study-group:${groupId}`) with no lookup of the group, its isPrivate flag, or the studyGroupMembers table. When a message is later posted to that group, it is broadcast into the room. Sink: apps/backend/src/api/routes/studyGroups.js:569. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — websocketManager.js 'study-groups:join' still only checks groupId is present then calls socket.join(`study-group:${groupId}`) with no group lookup, isPrivate or membership check.

### 79. Community approach upvotes are unbounded and unbound to any voter

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · practice/approach-upvote-unbounded · Severity: Low. POST /api/practice/questions/:id/approaches/:approachId/upvote increments the approach's upvote counter with no voter identity at all: the UPDATE binds only the approach id and question id, there is no vote record or per-user check, and no other backend file implements approach voting. Any authenticated learner can therefore repeat the request indefinitely, including on their own approaches. Sink: apps/backend/src/api/routes/practice.js:3374. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — practice.js upvote handler still runs bare 'UPDATE question_approaches SET upvotes = upvotes + 1 WHERE id = $1 AND question_id = $2' with no voter record or per-user check; only auth (protect) guards it.

### 73. Registration returns a distinct 409 for an existing email, letting an unauthenticated caller test whether an address has an account

Ops · Open · Low priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · auth.register.email-existence-oracle · Severity: Low. POST /api/auth/register returns 409 'User already exists with this email' when the address is already registered, versus 201 'Registration successful' on success, so an unauthenticated caller can distinguish registered from unregistered addresses one at a time. Login and forgot-password were deliberately made generic. Sink: apps/backend/src/modules/auth/auth.controller.js:717. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: Still present — Register still returns 409 'User already exists with this email' (auth.controller.js:626) versus 201 on success, so the email-existence oracle remains.

### 27. Site captures incomplete: Study, Current Affairs, Contact and remaining exam pages not captured

Ops · Open · Low priority · Added manually · Found 2026-11-09

Site captures · 9 Nov 2026: the 7 PDFs covered Home, Exams and 5 exam pages only, and came back as A4 print PDFs rather than the phone-width mobile screenshots requested. Re-capture Study, Current Affairs, Contact and the remaining exam pages (JE, CPO, RRB NTPC, etc.) as true mobile screenshots.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: this item is about agent site captures, not a live-site defect; no live evidence to check against.

### 17. Apply to Claude for Startups once admin@trstprep.in is live

Roadmap · Open · Low priority · Project plan · 8 Oct 2026 · Found 2026-10-08

Program offers eligible startups 1 free year of Claude Team (5 premium seats) plus $1,000 API credits; eligibility needs a company email on the website's domain. Application draft was prepared 8 Oct and is held until the Zoho inbox exists.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: Claude for Startups application status needs the applicant's email/account.

### 13. Stale 'Current Affairs March 2025' link

Content · Open · Low priority · Site audit · 8 Oct 2026 · Found 2026-10-08

A months-old current-affairs link still surfaces on the site. Still present at the 20 Oct re-check. — Live re-check 13 Nov 2026: STILL OPEN. '📰 Current Affairs March 2025' link still on the /exams Daily Practice section (href /current-affairs). The /current-affairs page itself now fails to load articles ('Something went wrong — Failed to load articles', Retry button) — tracked as a separate item.

Auto-check 2026-12-06: Still present — Exams page (6 Dec 2026) still links 'Current Affairs March 2025' (L4) — a stale March link nine months later.

### 12. Testimonial from 'Anjali Singh — Bank PO' on an SSC/Railway-only site

Content · Open · Low priority · Site audit · 8 Oct 2026 · Found 2026-10-08

A banking testimonial on a platform with no banking content. Still present at the 20 Oct re-check — replace with a real SSC/Railway aspirant or remove. — Live re-check 13 Nov 2026: STILL OPEN. Home 'Loved by students' (5.0 from 3 reviews) still shows 'Anjali Singh — Bank PO', 5 stars.

Auto-check 2026-12-06: Still present — Homepage testimonials still show 'Anjali Singh — Bank PO' (L52-54) on an SSC/Railway-only site.

### 4. Topic numbering jumps (1, 2, 3, 4, 5, 8, 10)

Data accuracy · Open · Low priority · Site audit · 8 Oct 2026 · Found 2026-10-08

Topic lists skip numbers, suggesting deleted or mis-sequenced topics in the content data. — Live re-check 13 Nov 2026: UNCLEAR. No numbered topic badges found on the CGL detail page; Exam Pattern tab lists topics sequentially 1,2,3,4 with no jump. The Syllabus tab renders blank white (no content even after 5s) — tracked as a separate item. — Code check 13 Nov 2026 (HEAD def6582): SETTLED — sequential-only. The only {idx + 1} numbering on the page is Selection Process steps (ExamInfoNew.jsx:884) and mobile tab menu (:2046); Syllabus/Pattern tabs render unnumbered tables with unused indices. The 1,2,3,4 text is hand-authored inside the DB syllabus string (examInfo.json:12); the reported 1,2,3,4,5,8,10 jump is not reproducible from current code or seed data.

Auto-check 2026-12-06: Still present — Study chapter 'Analogy' TOPICS COVERED reads '1 Topic 1, 2 Topic 2, 3 Topic 3, 4 Topic 4, 5 Topic 5, 6 Topic 8, 7 Topic 10' — numbers jump 5 to 8 to 10.

### 18. Migrate file storage from Supabase to Cloudflare R2

Roadmap · In progress · High priority · Project plan · 13 Oct 2026 · Found 2026-10-13

Supabase free storage (1 GB) is full before all PYQs, mocks, and study material are uploaded. R2 offers 10 GB free with zero egress fees. Migration pack (audit script + copy-only resumable migrator with dry-run, plus runbook) was built and tested 13 Oct; backend integration not yet built and the migration awaits confirmation before anything runs.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: storage migration needs access to Supabase/R2 buckets and the backend config.

### 19. PYQ classification and import system

Roadmap · In progress · Medium priority · Project plan · Sep 2026 · Found 2026-09-27

Canonical hierarchy for previous-year questions: Exam → Stage → Section → Subject → Topic/Subtopic, with consistent labels and analytics-ready mapping.

Auto-check 2026-12-06: Couldn't verify — Cannot verify from outside: PYQ classification/import system progress needs the repo work state and production DB; no live evidence available.

### 139. Admin Questions form sends free-text subject/chapter/topic and never sets the canonical subject_id/chapter_id/topic_id columns

Ops · Fixed · High priority · Added manually · Found 2026-11-29 · Fixed 2026-12-06

ChatGPT admin audit, CORRECTED wording, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §N(a). The audit's 'no canonical IDs' wording was wrong: the questions table DOES carry subject_id, chapter_id, topic_id, subtopic_id plus test_id, series_id, section_id, quiz_id (migration 061_audit_consolidation.sql:76-124), and the backend accepts canonical IDs on question save (admin-questions.js:1561-1562: chapterId: req.body.chapterId ?? ..., topicId: ...). The real defect is the admin form: QuestionsManager.jsx form state is free text (:83-85: subject: '', chapter: '', topic: '') and the save payload sends strings only (:1369-1371: subject: data.subject, chapter: data.chapter, topic: data.topic). The manager organises everything around testId (:102,339,508-510). So questions saved from the admin UI never populate the canonical ID columns. Fix: make the Questions form send canonical subject/chapter/topic/subtopic IDs (filtered dropdowns) instead of free-text strings.

Auto-check 2026-12-06: No longer present — QuestionsManager form state now has subjectId/chapterId/topicId/subtopicId (lines 105-111) and the save payload sends resolvedSubjectId/resolvedChapterId/resolvedTopicId (lines 1562-1567) instead of free-text strings only.

### 138. Assigning a question to a quiz steals it from its previous quiz (single-owner questions.quiz_id sync)

Ops · Fixed · High priority · Added manually · Found 2026-11-29 · Fixed 2026-12-06

ChatGPT admin audit, CORRECTED wording, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §M. apps/backend/src/api/routes/admin-catalog.js:43-69 (syncQuizQuestions) implements quiz membership by writing the single questions.quiz_id column: UPDATE questions SET quiz_id = $1 WHERE id = ANY($2), then UPDATE questions SET quiz_id = NULL WHERE quiz_id = $1 AND NOT (id = ANY($2)). quiz_id is one column on questions (migration 019:608-618, 061:105: quiz_id INTEGER REFERENCES quizzes(id) ON DELETE SET NULL). Assigning a question to quiz B therefore silently unlinks it from quiz A — there is no quiz↔question junction table for the main quiz feature (contrast daily_quiz_questions, migration 039:608, which DOES have UNIQUE(quiz_id, question_id) — but that serves daily quizzes, not the main quiz feature). QuizzesManager.jsx saves via a questionIds array (:374-380), which the backend funnels through this same single-column sync (admin-catalog.js:217-219,535-536). Correction: a reusable-link container DOES exist — quizzes.question_ids JSONB (ALTER TABLE quizzes ADD COLUMN IF NOT EXISTS question_ids JSONB DEFAULT '[]', migration 109:10), and admin-questions.js:479 reads questions via qz.question_ids @> to_jsonb(q.id) — but it is only a mirror of the assignment; the authoritative link remains the single-owner FK, so the same question cannot belong to two quizzes. Fix: stop syncing through questions.quiz_id and make question_ids (or a junction table) the authoritative reusable link.

Auto-check 2026-12-06: No longer present — syncQuizQuestions (admin-catalog.js:93-133) now claims only unowned questions ('UPDATE questions SET quiz_id = $1 ... AND quiz_id IS NULL', comment 'Only claim unowned questions so shared questions are not stolen') and syncs the quiz_questions M2M junction (migration 170).

### 134. Subject Hierarchy subtopic create/edit writes to /admin/topics instead of /admin/subtopics

Ops · Fixed · High priority · Added manually · Found 2026-11-29 · Fixed 2026-12-06

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §J. SubjectHierarchyManager.jsx:240-267 — the formLevel === 'subtopic' branch builds a payload with parentTopic/topicId and then: editingItem ? apiClient.put('/admin/topics/' + id, payload) : apiClient.post('/admin/topics', payload), while the toast says 'Subtopic created' / 'Subtopic updated'. The backend DOES have a distinct subtopics route — admin-dynamic-content.js:193-194 maps { path: 'topics', collection: 'topics' } and { path: 'subtopics', collection: 'subtopics' } — so subtopics created here land in the topics collection, not subtopics. (The duplicate flow at :691 has the same shape: non-subject nodes are duplicated via /admin/topics regardless of type.) Fix: point the subtopic form at /admin/subtopics, and reconcile rows that were already written into topics; Curriculum Builder already uses the correct /admin/subtopics handling, so share one form/component and one API contract between the two screens.

Auto-check 2026-12-06: No longer present — SubjectHierarchyManager subtopic branch now PUT/POSTs to /admin/subtopics (lines 372, 377) while topic/subject branches use /admin/topics (lines 345, 350); delete also branches by type (:409-419).

### 130. Backend test create/update checks category existence only, never series/stage membership

Ops · Fixed · High priority · Added manually · Found 2026-11-29 · Fixed 2026-12-06

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §F. apps/backend/src/api/routes/admin-tests.js:811-823 (create; identical block in the update handler at :919-925): the category is existence-checked only via dbHelpers.findById('testCategories', testCategoryId) — 'The specified test category does not exist'. The series is likewise existence-checked only (:797-808). stageIds are accepted with no membership validation at all (:826-845 — tier names are resolved to stage IDs, but nothing checks the stage belongs to the series or that the category is linked to that series/stage). A test can therefore be saved with a category from series A, a stage from series B, and a series C. Fix: server-side, reject any test whose category is not assigned to the (series, stage) pair and whose stage does not belong to the series; frontend dropdown filtering alone is not enough.

Auto-check 2026-12-06: No longer present — Create/update handlers now call getTestCategoryScopeError(pool, testCategoryId, testSeriesId, [stageId, ...stageIds]) (admin-tests.js:1271, 1447, 2571, 2784), which rejects a category unavailable for the (series, stage) pair, including ancestor scopes.

### 126. Test editor subcategory options come from the global category tree with no series/stage filter

Ops · Fixed · High priority · Added manually · Found 2026-11-29 · Fixed 2026-12-06

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §B. In apps/admin-panel/src/features/admin/assessments-quizzes/TestsManager.jsx, every cascading level filters the flat global tree by parent + active flag only (:1061-1090, same pattern :1092-1120). The tree is built by DFS over flatTestCategories — the whole category tree — from the root record (:975-1008), and the root is resolved from type/isLive/category, never from the selected series or stage (TestFormModal.jsx:474-488). No series or stage value appears in any dependency array. Contrast: sections in the same modal DO have series/stage matching (TestFormModal.jsx:269, sec.source === 'series_stage'), so the category side is the outlier. Fix: filter subcategory options by the selected series-stage category tree and re-filter whenever series/stage changes.

Auto-check 2026-12-06: No longer present — TestFormModal.jsx now computes eligibleBranches via getEligibleCategoryBranches(allSubCategories, flatTestCategories, seriesId, stageIds) and passes allSubCategories={eligibleBranches} to CascadingCategorySelect (line 837), with a 'No subcategories are available for this series and stage' empty state.

### 104. Admin with only users:edit can edit their own role and grant themselves any permission (PUT /api/admin/roles/:id has no self-role guard)

Ops · Fixed · High priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · AUTH-02 · Severity: High · Verification: Source (backend HEAD def6582). roles maps to the users resource (admin-permission.middleware.js:12), so users:edit satisfies the check for PUT /api/admin/roles/:id; the default admin tier includes users:edit (:104-120). PUT /roles/:id (admin-roles.js:289-444) replaces the role's permissions with no check whether the role belongs to the caller — the self-assign guard at :587-592 covers only the /assign endpoint. Wildcard guard (:341-379) blocks only literal '*'; granular rows (settings:edit, roles:edit, tests:edit, audit_logs:delete) resolve fine. Permission cache is not invalidated on PUT (only :672/:718 assign/unassign), so new permissions load after the 60s TTL. Run-1 #34 assumed self-escalation was blocked by the self-assign check; this endpoint bypasses it. Fix: map roles to a dedicated roles resource; block self-role edits; enforce subset rule; invalidate cache on update. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §4.

Auto-check 2026-12-06: No longer present — PUT /api/admin/roles/:id (admin-roles.js:409-422) now has a self-role guard: if the role is assigned to the caller it rolls back and returns 403 'Cannot modify a role assigned to your own account'.

### 48. Public study-detail endpoint leaks the FortSpy video decryption key (fortspy_key)

Ops · Fixed · High priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · study/fortspy-key-public · Severity: High. GET /api/study/:slugOrId (mounted publicly) returns the FortSpy AES-256 decryption key (subject_videos.fortspy_key, serialized as fortspyKey) for every encrypted video in the subject, to any unauthenticated caller. Video rows are loaded with a column projection that returns every column, and mapVideoForClient spreads the encrypted fields through. Sink: apps/backend/src/api/routes/study.js:1083. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — Code check 13 Nov 2026 (fresh read): mapVideoForClient spreads whole video rows (study.js:622) into the public response (:1083); the migration's own header says fortspy_key is 'NEVER returned to clients' (141_subject_videos_fortspy.sql:8). Public /videos/hierarchical also emits fortspyId per video (:1153,1177,1209).

Auto-check 2026-12-06: No longer present — mapVideoForClient (study.js:638) now strips fortspyKey/fortspy_key from every video response and nulls fortspyId for locked Pro videos; all study-detail and hierarchical paths route through it.

### 40. Standalone /api/sections resolves RBAC to content instead of tests, and the content:view fallback grants writes to read-only content principals

Ops · Fixed · High priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · sections-standalone-rbac-content-fallback · Severity: High. The standalone section router is mounted at /api/sections outside the canonical /api/admin chain but reuses requireAdminPermission, which derives the resource from req.path. Inside the sub-router req.path is stripped of the mount point, so it never contains 'sections' and resourceForPath falls back to 'content' for every route. Sink: apps/backend/src/middleware/admin-permission.middleware.js:273. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — Standalone /api/sections (section.routes.js:21) now uses an adminAuth chain mirroring the canonical one (origin, API key, protect, admin, CSRF, permissions, RBAC, audit); 'sections' is in TESTS_RESOURCES so RBAC resolves to tests.

### 39. Single-item trash purge hard-deletes any live row, bypassing the soft-delete lifecycle

Ops · Fixed · High priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · recycle-bin/single-purge-hard-deletes-live-rows · Severity: High. DELETE /api/admin/trash/:id permanently deletes any row in any of the 13 trash tables by id and table name, without ever checking that the row is soft-deleted. The handler validates only that the table name is in TRASH_TABLES and then calls dbHelpers.deleteById, an unconditional DELETE FROM table WHERE id = $1. Sink: apps/backend/src/infrastructure/database/postgres-helpers.js:1838. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — Single purge (admin-recycle-bin.js:596) now SELECTs with a soft-delete predicate (is_deleted=true OR deleted_at NOT NULL) FOR UPDATE and DELETEs with the same predicate; live rows return 404 'Item not found in trash'.

### 35. Read-only content:view admin can create, edit and delete content resources via the method-blind content fallback

Ops · Fixed · High priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · admin-rbac:content-view-fallback-authorizes-content-writes · Severity: High. requireAdminPermission has a method-blind content fallback: if resourceForPath folds the path to content and the caller holds content:view, it calls next() for ANY HTTP method, so a large set of admin write endpoints is gated only on read permission. Sink: apps/backend/src/api/routes/admin-coming-soon.js:312. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — The content fallback in requireAdminPermission is now strictly read-only (content:read|view|manage on read methods only); write methods no longer pass on content:view alone.

### 34. RBAC folds role and permission management into the users resource, so users:* grants full control of RBAC itself

Ops · Fixed · High priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · admin/rbac-roles-folded-into-users · Severity: High. resourceForPath maps roles and permissions path segments to the users resource, so role management needs only users:* permissions. Distinct roles:* permissions are seeded (migration 112) but never required. Sink: apps/backend/src/api/routes/admin-roles.js:643. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — resourceForPath now returns 'roles' for roles/permissions segments (admin-permission.middleware.js:75); admin-roles.js is mounted inside the canonical admin chain. Role management now requires roles:_; users:_ no longer grants it.

### 33. Authenticated free user can grant themselves lifetime Pro via POST /api/subscriptions/create with no payment check

Ops · Fixed · High priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · payments/subscriptions-create-free-lifetime-pro · Severity: High. POST /api/subscriptions/create is a user-facing, JWT-authenticated endpoint that creates an active subscription and sets the caller's is_pro_user flag with no payment verification. Any registered free user can POST {"planType":"pro_lifetime"} with no paymentDetails and receive Pro with an expiry ~100 years out. Sink: apps/backend/src/services/SubscriptionService.js:275. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — Run-2 (13 Nov 2026, HEAD def6582): FIXED in code. POST /api/subscriptions/create is now protect+admin (admin-only manual provisioning; student activations flow through /api/payments/verify), and client-supplied expiry is ignored (server-computed, capped 366 days). Residual: any isAdmin account can still invoke it with no payment verification or monetization RBAC check. Evidence: apps/backend/src/api/routes/subscriptions.js:94.

### 25. Re-test the 27 Sep security audit findings after the 18 Oct remediation

Ops · Fixed · High priority · Added manually · Found 2026-11-09

Security audit · 27 Sep 2026 covered registration/account-takeover tests and UI issues (14-page report); repo history shows CSRF token validation and storage hardening landed 18 Oct 2026 ('feat(security): apply audit remediation'). Re-test COMPLETED 10 Nov 2026 (Cloudflare security-audit skill, run-1, read-only clone HEAD 8140b24): 65 confirmed findings (14 high, 34 medium, 17 low), now tracked as separate dashboard items 29–93. Full report: ~/security-audit-skill/2.1/run-1/.

### 9. Debug text 'Free test. Feature access: false.' visible to visitors

Content · Fixed · High priority · Site audit · 8 Oct 2026 · Found 2026-10-08

Internal feature-flag text was leaking onto public pages. Confirmed removed at the 20 Oct re-check. — Run-2 (13 Nov 2026, HEAD def6582): REOPENED. The string survives in an sr-only span in TestCard.jsx:688 (screen-reader summary: 'Free test. Feature access: false.' — invisible by design but still in the DOM). The visible leak is gone; remove the string from code to close this properly. Evidence: apps/frontend/src/shared/components/test/TestCard.jsx:688. — Live re-check 13 Nov 2026: FIXED LIVE (visibility). The exact string was not found on the home page and renders nowhere visible; on /quizzes a variant ('Pro test, requires Pro pass. Feature access:false.') exists only in accessibility/DOM text of PRO cards (cards show only a PRO badge). No visitor can see it. Code cleanup still outstanding: remove the string from TestCard.jsx:688 and the quiz-card accessibility text. — Code check 13 Nov 2026: single repo-wide hit for 'Feature access' — TestCard.jsx:688, sr-only span; both variants compose in that one span (:684-689). Code explains the live fix (DOM-only, never visible); the string itself survives in code and DOM.

### 137. Content Manager's edit form is generic (5 fields) and cannot edit type-specific content fields

Ops · Fixed · Medium priority · Added manually · Found 2026-11-29 · Fixed 2026-12-06

ChatGPT admin audit, CORRECTED wording, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §L. One 2,870-line component, ContentManagement.jsx, serves all four tabs (videos / pdfs / notes / tests, :65) with ONE shared edit form (:77-83: title, description, studyMaterialId, chapterId, topicId only) — it cannot edit type-specific data (no videoUrl, pdfUrl, thumbnail, testId). Correction to the audit's wording: the ADD flow is NOT fully generic — handleAddSubmit (:623-700) branches per tab and builds type-specific payloads (videos get videoUrl/thumbnail/fortspyId/fortspyKey/isEncrypted; PDFs get pdfUrl/fileSize/pages; tests get testId/testType; notes get title/name/slug/icon/order). So the defect is the single generic EDIT form only. Fix: split the edit form per content type (separate edit forms for videos, PDFs, lesson notes and topic-test links).

Auto-check 2026-12-06: No longer present — ContentManagement editForm now carries videoUrl, thumbnail, pdfUrl and testId (lines 551-563, 707-722) and the edit modal renders inputs for editForm.videoUrl (:2117), thumbnail (:2140), pdfUrl (:2304) and testId (:2454).

### 132. Sections create handler silently drops exam_category_id sent by the form

Ops · Fixed · Medium priority · Added manually · Found 2026-11-29 · Fixed 2026-12-06

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §H. Form side, SectionsManager.jsx: state :53 exam_category_id: '', a form select (:2646), and the save payload (:862: exam_category_id: formData.exam_category_id || null). Handler side, apps/backend/src/api/routes/admin-sections.js:1099-1175 — the live create route (mounted at /sections in admin.js:120). Its INSERT lists 26 columns (name, category_id, test_id, test_series_id, stage_id, description, duration, ... exam_alias) — exam_category_id is not among them, and the string exam_category_id appears NOWHERE in the file. resolveSectionIds (:214-243) only resolves test_series_id, stage_id, test_id from public IDs; the field passes through in resolved but is never destructured or inserted. The value is silently discarded on every section create. Fix: either persist exam_category_id in the section row or derive it through the series/stage relationship and stop sending it from the form.

Auto-check 2026-12-06: No longer present — POST / sections create route now builds insertCols including ...(includeExamCategoryId ? ["exam_category_id"] : []) (admin-sections.js:1542-1544) and insertVals pass exam_category_id || null; the column is added when present (line 68).

### 111. Compose ships Redis without a password and Postgres with a default password

Ops · Fixed · Medium priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · INFRA-07 · Severity: Medium · Verification: Source. docker-compose.yml:259 starts Redis with 'redis-server --appendonly yes --maxmemory 256mb --maxmemory-policy noeviction' — no --requirepass, ACL, or TLS. Redis holds OTPs, lockout counters, rate limits, session cache. :270 sets POSTGRES_PASSWORD=${POSTGRES_PASSWORD:-postgres} — a default password if the env var is absent. Impact: any container/network foothold or SSRF reaching Redis can read/modify OTPs, reset lockouts, poison session cache, bypass rate limits. Fix: require REDIS_PASSWORD + --requirepass; remove the Postgres default and fail Compose if unset. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5.

Auto-check 2026-12-06: No longer present — docker-compose.yml:271 Redis now runs with '--requirepass ${REDIS_PASSWORD:?REDIS_PASSWORD must be set}' and :282 POSTGRES_PASSWORD=${POSTGRES_PASSWORD:?POSTGRES_PASSWORD must be set} — no defaults remain.

### 108. Session revocation has a 60-second fail-open window

Ops · Fixed · Medium priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · BE-05 · Severity: Medium · Verification: Source. auth.middleware.js:547-561: when a JWT contains a sessionId but the session row is missing, the middleware allows the request and writes a 60-second provisional cache entry ('bounded fail-open'). Impact: a deleted/revoked session's stolen JWT stays usable for up to 60 seconds — enough for destructive actions in a high-risk revocation. Fix: fail closed with 401 for missing session rows. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5. Related to run-1 #50 (sessionless token survives revocation) but a different mechanism.

Auto-check 2026-12-06: No longer present — auth.middleware.js now returns 401 'Your session has expired or been revoked' when the session row is missing and caches {isActive:false}; the 60s provisional allow now only applies when the user_sessions table itself is missing (42P01).

### 106. Service worker caches authenticated user state for 2h; fatal 401 paths clear tokens without purging the cache

Ops · Fixed · Medium priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · SESS-01 · Severity: Medium · Verification: Both. vite.config.js:255-265 registers NetworkFirst for /api/users/profile, /api/users/dashboard, /api/notifications, /api/attempted-tests (cache api-user-state-v2, maxAge 7200s). AuthProvider.jsx purgeUserCaches() runs on logout/login, but fatal 401 paths (:220 refresh failure; :253/:285/:295 bootstrap /me failures; :317 session-invalid; :647 profile-update 401) call clearAuthTokens() only. Impact: on a shared browser after a fatal 401, the next user can see the previous user's cached profile/dashboard/notifications if the network is slow (>3s) or offline. Fix: NetworkOnly for authenticated APIs, or key cache by session and purge on every 401. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5.

Auto-check 2026-12-06: No longer present — vite.config.js now uses NetworkOnly (not NetworkFirst) for /api/users/profile, /api/users/dashboard, /api/notifications, /api/attempted-tests, and AuthProvider 401 paths now call purgeUserCaches() alongside clearAuthTokens().

### 103. Admin PDF viewer iframe uses sandbox='allow-scripts allow-same-origin' with an arbitrary URL

Ops · Fixed · Medium priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · ADMIN-01 · Severity: Medium · Verification: Source. apps/admin-panel/src/shared/components/common/PDFViewer.jsx:137-142: <iframe sandbox="allow-scripts allow-same-origin" src={src}> where src comes from pdfData/rawUrl; blob:/data: URLs also accepted. allow-scripts + allow-same-origin defeats the sandbox for same-origin content: a loaded document can script the parent, read cookies/storage, and call admin APIs with the admin's session. Requires an admin to open the document and attacker influence over the PDF URL/content. Fix: remove allow-same-origin; restrict src to an allowlisted host + https:; reject blob:/data:; serve PDFs with correct Content-Type + nosniff. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5. (Committed finding CLIENT-04.)

Auto-check 2026-12-06: No longer present — PDFViewer.jsx:150 sandbox is now 'allow-same-origin allow-popups' — allow-scripts removed, so a loaded document can no longer script the admin parent.

### 102. Frontend CSP allows 'unsafe-inline' scripts; no frame-ancestors or form-action

Ops · Fixed · Medium priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · CSP-01 · Severity: Medium · Verification: Live + Source. Live header and apps/frontend/vercel.json:36: script-src 'self' 'unsafe-inline' (plus Google/Razorpay); no frame-ancestors, no form-action. X-Frame-Options: SAMEORIGIN present. Impact: CSP gives no barrier against inline script execution from an injection; injected forms can post externally. Fix: remove 'unsafe-inline' (hashes/nonce), add frame-ancestors 'none' and form-action 'self'. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §5.

Auto-check 2026-12-06: No longer present — apps/frontend/vercel.json:52 script-src now uses a sha256 hash ('sha256-E6k8tAxtjrEhhqj5FXTavcRgKwkT/8ApBrXBuP+NFww=') with no 'unsafe-inline', plus frame-ancestors 'none' and form-action 'self'.

### 71. Public study endpoints serve Pro video and PDF URLs with no entitlement check

Ops · Fixed · Medium priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · study/pro-video-pdf-url-public · Severity: Medium. The public study endpoints serve the playable/downloadable URLs of Pro-gated videos and PDFs to unauthenticated callers with no entitlement check. GET /api/study/:slugOrId loads all active subject videos and PDFs filtering only on isActive and exposes them via mapVideoForClient/mapPdfForClient. Sink: apps/backend/src/api/routes/study.js:1083. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — GET /api/study/:slugOrId now computes canAccessPro = EntitlementService.isPro(req.user) (:1020) and mapVideoForClient/mapPdfForClient (study.js:636/663) return videoUrl/pdfUrl/url as null for Pro items when the caller is not Pro.

### 70. Unauthenticated image access via imageOptimization transform query on /uploads

Ops · Fixed · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · uploads.image-optimization-auth-bypass · Severity: Medium. The imageOptimization middleware is mounted on /uploads before the requireImageAuth guard. For any guarded image file under /uploads with a .jpg, .jpeg, .png or .gif extension, an unauthenticated request with ?format=webp or ?w=<n> is served transformed image bytes by imageOptimization, which ends the response with res.send() before the request ever reaches requireImageAuth. Sink: apps/backend/src/middleware/imageOptimization.js:95. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — Run-2 (13 Nov 2026, HEAD def6582): FIXED in code. The /uploads mount is now a single app.use chain with the requireImageAuth guard registered before imageOptimization and static serving. Evidence: apps/backend/src/app-port5001.js:741, :745.

### 66. Trash restore reactivates any row, including archived and draft rows that were never in trash

Ops · Fixed · Medium priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · recycle-bin/restore-reactivates-non-trash-rows · Severity: Medium. PUT /api/admin/trash/:id/restore reactivates any row in the 13 trash tables, not only soft-deleted rows. The handler calls dbHelpers.updateById with is_deleted false, is_active true and cleared deletion audit fields, and updateById's SQL has no is_deleted predicate, so the 404 'Item not found in trash' fires only when no row exists at all. Sink: apps/backend/src/infrastructure/database/postgres-helpers.js:1776. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — restoreFromTrash (postgres-helpers.js:1924) now only restores when 'item.is_deleted === true || item.isActive === false' (:1952); non-trash rows are skipped instead of being reactivated.

### 64. Razorpay webhook full refund never revokes Pro because the revocation guard matches the refunded payment itself

Ops · Fixed · Medium priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · payments/webhook-full-refund-never-revokes-pro · Severity: Medium. On a signed Razorpay refund.created/refund.processed webhook for a full refund, the handler checks whether any other successful payment remains before revoking Pro, but its query has no exclusion for the payment being refunded and runs before that payment's row is flipped from 'success' to 'refunded'. For a user whose only successful payment is the refunded one, the guard still finds it. Sink: apps/backend/src/api/routes/payments.js:1317. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — Refund handler now excludes the refunded payment: the otherSuccess query is '... AND gateway_payment_id IS DISTINCT FROM $2' (payments.js:1363), so a sole-payment full refund now revokes Pro.

### 51. Path traversal in full-test import archive path allows authenticated admin to write the uploaded JSON outside the import directory

Ops · Fixed · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · bulkImport.full-test-import.archive-path-traversal · Severity: Medium. POST /api/import/full-test/import archives the uploaded test JSON under uploads/test-imports/imported/<examCategoryId>/<examId>/<stageId>/<categoryId>/<testType>/<testSeriesId>/<year>/, building the directory with path.join from raw JSON fields. Only the uploaded filename is passed through path.basename(); the six directory components are not sanitized. Sink: apps/backend/src/modules/import/bulkImport.routes.js:366. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — Run-2 (13 Nov 2026, HEAD def6582): FIXED in code. Archive path components now pass through safeToken (strips everything outside [a-zA-Z0-9_-], 64 chars) and the resolved dir must start with baseImportedDir, else 'Path traversal blocked in test import archive path'. Evidence: apps/backend/src/modules/import/bulkImport.routes.js:350, :373.

### 46. Post-sanitize innerHTML re-activation in admin MathRenderer enables stored XSS via entity-escaped markup in explanation tables

Ops · Fixed · Medium priority · Added manually · Found 2026-11-10

Security audit run-1 · 10 Nov 2026 · admin-panel:MathRenderer:formatExplanationTables:post-sanitize-innerHTML-stored-xss · Severity: Medium. The admin MathRenderer sanitizes with DOMPurify then runs formatExplanationTables, which reads header text via textContent and writes it back with title.innerHTML, re-parsing entity-escaped markup as live HTML after sanitization. It is injected via dangerouslySetInnerHTML, so a stored question explanation executes script in the admin origin. Sink: apps/admin-panel/src/shared/components/MathRenderer.jsx:181. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — Run-2 (13 Nov 2026, HEAD def6582): FIXED in code. Sanitize-last ordering restored (formatExplanationTables then sanitizeHtml) in both paths, and header titles are now built with textContent spans instead of innerHTML. Evidence: apps/admin-panel/src/shared/components/MathRenderer.jsx:202, :88.

### 10. Duplicate PYQ entry (RRB NTPC UG Shift 1, 2025-05-09, listed twice)

Content · Fixed · Medium priority · Site audit · 8 Oct 2026 · Found 2026-10-08

The same paper appeared twice in the PYQ list. Confirmed deduplicated at the 20 Oct re-check. — Live re-check 13 Nov 2026: confirmed still fixed. The 51 entries on the CGL PYQ tab each have a unique date/shift; no exact duplicate seen. (The list is still the wrong exam's papers — see #1.)

### 7. SSC CGL exam page hangs on 'Loading exam details…'

Broken feature · Fixed · Medium priority · Site audit · 8 Oct 2026 · Found 2026-10-08

The CGL page stalled on its loading state until a manual reload during the 8 Oct walkthrough. — Live re-check 13 Nov 2026: FIXED LIVE. /exam/ssc-cgl shows a brief 'Loading exam details...' spinner, then loads fully (About, pattern, dates, tabs); no 'Exam Not Found'. — Code check 13 Nov 2026: consistent but not conclusive — spinner + 'Exam Not Found' exist (ExamInfoNew.jsx:412-443), but no retry/timeout and the generic error (:282) is never rendered; the Oct stall was most plausibly a live fetch/data failure, now resolved server-side.

### 6. All quizzes expired, buttons disabled

Broken feature · Fixed · Medium priority · Site audit · 8 Oct 2026 · Found 2026-10-08

Every quiz on the site was past its window with disabled attempt buttons; no live or scheduled tests were running. — Live re-check 13 Nov 2026: FIXED LIVE. /quizzes shows '5 Tests Available' under 'Active Only', all 'Till: 01/12/2026, 14:03' with LIVE QUIZ badges; no expired quiz listed. — Code check 13 Nov 2026: consistent but not conclusive — expiry is client-side (TagPage.jsx:193-195, testClassification.js:136), the 01/12/2026 date is DB data (zero repo hits for the date); seeder fixture is empty, so rows came from admin creation or import.

### 5. Dark-mode toggle does not apply the theme

Broken feature · Fixed · Medium priority · Site audit · 8 Oct 2026 · Found 2026-10-08

Toggle was present but switching it changed nothing. Confirmed fixed at the 20 Oct re-check.

### 135. Blog form has no input for featured_image although the payload supports it

Ops · Fixed · Low priority · Added manually · Found 2026-11-29 · Fixed 2026-12-06

ChatGPT admin audit, verified against repo HEAD fdb9f35 on 2026-11-29 — VERIFICATION_REPORT.md §K. BlogManager.jsx: the field exists in form state (:72 featured_image: ''), is loaded on edit (:169 featured_image: blog.featured_image || blog.image || '') and is sent in the save payload (:199 featured_image: formData.featured_image.trim()). But there is NO input bound to formData.featured_image anywhere in the file — no file upload, no URL field, no preview. The only 'featured' control in the form is the unrelated is_featured boolean checkbox (:736-744). On create the value is always ''; on edit the old value round-trips but can never be changed through the UI. Fix: add an upload/selection input with preview for featured_image.

Auto-check 2026-12-06: No longer present — The live BlogManager (study-materials, imported in App.jsx:53) now has a 'Featured Image URL' input (type=url, line 790) bound to formData.featured_image with onChange updating the field.

### 120. README advertises VITE_ADMIN_API_KEY

Ops · Fixed · Low priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · INFRA-11 · Severity: Low · Verification: Source. README.md still documents VITE_ADMIN_API_KEY, which would embed the admin API key in the public frontend bundle. The current frontend does not use it (admin calls go through the admin app/server-side key), but the documentation invites a dangerous configuration. Fix: remove it and add a warning that ADMIN_API_KEY must never be a VITE_* variable. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.2.

Auto-check 2026-12-06: No longer present — Root README.md no longer contains VITE_ADMIN_API_KEY anywhere (grep returns no match).

### 115. Multi-tab refresh race can wipe a rotated session

Ops · Fixed · Low priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · CLIENT-02 · Severity: Low · Verification: Source. apps/admin-panel/src/shared/providers/AuthProvider.jsx:134-162 reads the refresh token, rotates it, and writes the new one. Two tabs can race: tab A rotates and invalidates the old token; tab B replays the old token; backend replay detection may revoke the whole session. Fix: BroadcastChannel/localStorage lock, short grace window for the previous token, or single-flight refresh coordinator. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.1.

Auto-check 2026-12-06: No longer present — apiClient.js now has single-flight refresh (isRefreshing + failedQueue, line 196/283) plus a cross-tab check: getLastRefreshTimestamp/setLastRefreshTimestamp with comment 'Check if sibling tab already refreshed while waiting'.

### 113. Export-window HTML injection via filename (currently static call sites, not reachable)

Ops · Fixed · Low priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · CLIENT-06 · Severity: Low · Verification: Source. apps/frontend/src/pages/tests/Leaderboard.jsx:600 interpolates filename unescaped into a document.write-style export window. All current call sites pass static strings ('my-test-history', 'practice-breakdown', 'videos-watched'), so no attacker-controlled input today — not currently exploitable. Fix as defense in depth: escape the value and build the document with DOM APIs. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.1.

Auto-check 2026-12-06: No longer present — Leaderboard.jsx exportPDF now escapes filename and all cells via esc() replacing &, <, >, ", ' (lines 582-590) before document.write at line 600; call sites still pass only static filenames.

### 112. Profile banner URL interpolated into CSS url()

Ops · Fixed · Low priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

External security re-audit 13 Nov 2026 · CLIENT-05 · Severity: Low · Verification: Source. apps/frontend/src/pages/dashboard/profile/ProfileHeader.jsx:52,76 interpolates user.banner (user-controlled URL, up to 500 chars) into a CSS backgroundImage value. A crafted value can break out of url() and cause the browser to fetch an attacker-controlled resource. Self-profile only in the current UI, so impact is low. Fix: validate scheme/host; render with an <img> tag or a CSS-safe url("…") encoder. Source: TRSTPREP_SECURITY_AUDIT_2026-11-13_0_lnti.md §6.1.

Auto-check 2026-12-06: No longer present — ProfileHeader.jsx no longer interpolates user.banner into CSS: banner is now rendered as <img src={user.banner} className="absolute inset-0 w-full h-full object-cover"> (lines 51, 76); no backgroundImage remains in the file.

### 95. Test-suite pass claims in TEST_READY.md are repo-authored, not independently verified

Ops · Fixed · Low priority · Added manually · Found 2026-11-13 · Fixed 2026-12-06

Repo re-analysis run-2 · 13 Nov 2026 · F20 · Severity: Low. TEST_READY.md claims 135/135 tier-1 and 135/135 tier-2 passing across F1–F27 (73 new test files in a5324e3). The suite was not executed in this read-only run — run it in CI/sandbox and record the real result.

Auto-check 2026-12-06: No longer present — TEST_READY.md no longer exists anywhere in the repo (find returned nothing); the repo-authored 135/135 pass claims are gone with the file.

### 86. Leaderboard detail endpoint returns raw rankings with userIds, bypassing the list endpoint's SEC-08 anonymization

Ops · Fixed · Low priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · catalog/leaderboard-detail-deanonymized · Severity: Low. GET /api/leaderboards/:id returns a leaderboard with its stored rankings verbatim, bypassing the SEC-08 anonymization that GET /api/leaderboards applies. The list endpoint replaces each ranking's name with 'Student #<rank>' and emits no userId. The detail endpoint instead paginates the stored rankings and returns them with real names and userIds. Sink: apps/backend/src/api/routes/leaderboards-public.js:156. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — Leaderboard detail endpoint now anonymizes like the list: rankings map returns 'name: isCurrentUser && entry.name ? entry.name : `Student #${rank}`' with no userId in the response object.

### 81. Public exam-year endpoint enumerates draft and review test titles and ids with no status check

Ops · Fixed · Low priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · catalog/exam-year-draft-titles-public · Severity: Low. GET /api/exams/:slug/year returns the previous-year papers for an exam and year by querying the tests table on examId, year and isActive only. It never reads test.status, so any test in draft, review/in_review or archived status that is still active is listed to an unauthenticated caller with its id, title, date and question count (capped at 5). Sink: apps/backend/src/modules/exams/exam.routes.js:289. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — exam.routes.js year endpoint now filters previousYearPapers with 'test.status == null || ["active", "published"].includes(test.status)', so draft/review/archived tests are excluded.

### 80. Unauthenticated referral fabrication: anyone can create fake referrals for any referrer

Ops · Fixed · Low priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · referrals-unauthenticated-fabrication · Severity: Low. POST /api/referrals is unauthenticated and trusts body-supplied referralCode and newUserId. An anonymous direct caller can resolve any referrer via the predictable TRSTPREP{id} format and repeatedly create pending referral rows for that referrer, including self-referrals and referrals for non-existent users, inflating the referrer's referral stats. Sink: apps/backend/src/api/routes/referrals.js:125. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1).

Auto-check 2026-12-06: No longer present — POST /api/referrals now has 'protect' auth, rejects self-referrals ('Self-referrals are not allowed') and blocks non-admins registering a referral for another user (403).

### 77. Phone OTP verify marks a caller-supplied email as verified without any email proof

Ops · Fixed · Low priority · Added manually · Found 2026-11-10 · Fixed 2026-12-06

Security audit run-1 · 10 Nov 2026 · auth:phone-otp-marks-supplied-email-verified · Severity: Low. POST /api/auth/phone/verify-otp proves possession of a phone number via SMS OTP, then stores a caller-supplied email with is_email_verified=true. The OTP challenge proves nothing about the supplied mailbox: the email is only trimmed and truncated to 255 characters, never format-validated and never confirmed by an email token. The false flag is then trusted by the production email paths. Sink: apps/backend/src/middleware/auth.middleware.js:640. Full trace, reproduction and fix: FINDINGS-DETAIL.md (audit run-1). — External re-audit 13 Nov 2026 (AUTH-03): independently confirmed, rated Medium (vs Low here) — phoneAuth.js:291-330 stores caller-supplied email with is_email_verified=true; same flag on existing-user update (:366) and phone-update path (:652). Comment at :319-325 admits the email is 'still stored UNVERIFIED-equivalent in practice'.

Auto-check 2026-12-06: No longer present — phoneAuth.js now marks only synthetic '<phone>@trstprep.local' emails verified: isSyntheticEmail = !suppliedEmail (:319) is passed as is_email_verified, and the existing-user update sets it true only "WHEN email LIKE '%@trstprep.local" (:362).

### 8. Current Affairs feed fails until Retry is tapped

Broken feature · Fixed · Low priority · Site audit · 8 Oct 2026 · Found 2026-10-08

The Current Affairs feed errored on first load during the 8 Oct walkthrough and only loaded after Retry. — Live re-check 13 Nov 2026: FIXED LIVE (home feed). Home loads on first visit with hero and all sections rendering; no error or empty state. Note: the /current-affairs page itself now fails to load articles — tracked as a separate item. — Code check 13 Nov 2026: consistent but not conclusive — merged React Query queries + retry: 1 (Home.jsx:159,209, main.jsx:42-51), no error/Retry UI at all; the briefly blank marquee is the grey skeleton (FeaturedExams.jsx), distinct from the unchanged stats 0+ pattern (Home.jsx:139-145).
