# CI runner and keep-warm policy

## Build verification: checks preserved

The branch CI and standalone Data Guard, No env files and Security Scan
workflows retain their automatic triggers and existing check names. Branch
protection contexts are not verified in this checkout; do not remove or rename
standalone contexts without reviewing branch protection first.

Per matching push or pull request, the CI graph expands to **17 jobs**
(three app tests and three container scans included), plus independent Data Guard
(1), No env files (1) and Security Scan (2) jobs = **21 jobs** where all four
workflows match. For a PR to `develop`, Security Scan does not currently trigger
(as before), so 19 jobs are expected. `Build All` requires the success of every
job in the CI workflow, independent of artifact publication. The separate
Security Scan checks should remain required by branch protection where applicable.

Previously ten of these runner jobs performed a full frozen pnpm workspace
install. Seven now install only the root and needed application/dependency
workspace(s): the three test jobs, both Tear jobs, migration rehearsal and
health-only k6. The other three still do a full workspace install (CI lint,
application build and independent security audit/lint). Existing install lockfile
and supply-chain policy enforcement remain enabled. **No job is omitted merely
because paths did not change**: route, migration, lockfile, secret, SAST, Docker,
Tear and all app gates still run. Checkout credentials are no longer persisted;
No env files uses a shallow checkout since it checks the current Git index,
not historical objects. Superseded No env runs are canceled, and runner jobs
have generous timeouts rather than the hosted runner's multi-hour default.

A browser-level question surfaces fixture can be rehearsed via manual CI
workflow dispatch (select `browser_fixture`) inside the existing frontend test
job (no extra runner job), using pinned Playwright/headless Chromium.
It renders actual shared components with production styles at 375, 768 and
1280px, tests passage expand/collapse and Hindi, and blocks external requests.
This is a deterministic browser fixture, not a full authenticated application
or production journey. The local Vite fixture started, but the disposable environment lacks Chromium
and the official Playwright browser CDN was inaccessible; the full browser
assertions must pass in a manual hosted run before enabling this as a mandatory
PR gate. E2E runtime and browser download add cost only when opted in.
The k6 job remains **health-only** (real Express health route + disposable
Postgres, no learner login or performance-load claim).

The independent data-guard and secret scans and security lint still overlap
with CI. This is intentional until required check contexts can be verified.
Review branch rules before a future consolidation or conversion to reusable
manual-only jobs; do not infer success of a skipped check. Full pnpm store
caching stays enabled. Docker builds/scans may still dominate CPU minutes:
do not drop image scans or share untrusted PR artifacts to save time.
Actual hosted runner billing/time must be measured from subsequent workflow
job durations; local package-count savings are not a billing prediction.

## Keep Render backend warm

The `Keep Render Backend Warm` workflow uses two non-overlapping UTC cron
expressions, staggered by three minutes to avoid the top of the hour.
**Unset = existing round-the-clock behavior**, so deploying this patch does
not reduce learner access or increase off-hour cold starts. Scheduled jobs
continue to count if unchanged. No external monitor is configured.

An owner may set the repository Actions variable `TRSTPREP_KEEP_WARM_MODE`
in Settings > Secrets and variables > Actions > Variables:

| Value | Scheduled runner jobs/day | 30-day jobs | Consequence |
|---|---:|---:|---|
| unset or `always` | 144 | 4,320 | 10-minute pings all day (current policy) |
| `peak` | 60 | 1,800 | Only 06:30–11:29 and 17:30–22:29 IST; cold starts outside windows |
| `off` | 0 | 0 | Cold starts possible whenever service is idle |

An unrecognized setting intentionally behaves as always rather than silently
turning pings off. Manual workflow dispatch still pings in all modes.
Scheduled workflows can still be created for skipped periods, but a false
job-level condition avoids provisioning a runner. Even 1,800 jobs/month would
use at least 1,800 billed runner minutes *if* each job is billed with a
one-minute minimum; retries and other CI jobs increase that total. The current `premchadda/2.1` repository is public and [GitHub officially
documents standard hosted runners as free for public repositories](https://docs.github.com/en/billing/concepts/product-billing/github-actions).
The private-plan minute math is not a charge estimate for this repository.
Savings here are reduced runner work/queue pressure and potential Render idle
behavior, not assumed GitHub billing savings.
GitHub schedules are best effort, not a guarantee of uptime. Render's idle
behavior and current demand determine real cold-start impact.

If the maintainer explicitly approves peak mode, observe learner traffic,
cold starts and p95 test-start latency first; restore `always` if unacceptable.
No Render or Vercel deployment configuration is changed by this workflow.
