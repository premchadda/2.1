# Wave 4 — Database/query optimization evidence

Baseline: draft PR66 commit 568d6507a5e3a5252049a44a1047433a75692cba,
schema-only checkpoint through 182 and every default migration through 205.
This work applies to master plan §5.2, §6, §16.4 and upgrade targets 7/10/25.
All database measurements used fresh **real PostgreSQL 17.12** Debian packages
(previously verified official SHA256), vector/pg_cron/pgcrypto/uuid-ossp/
pg_stat_statements, synthetic provider roles, random loopback ports, and only
generated records. It is not a benchmark of production or an exact Supabase
service. Multiple other local workloads were active: compare paired medians
and p95 cautiously; n=5 is an exploratory distribution, not a production SLA.

## FTS: exact authorization, optional indexed acceleration

Migration 204's GIN is valid and ready but its restricted role query must
honor RLS; a non-leakproof FTS predicate cannot be reordered ahead of the
policy. The older 5,000-row probe measured owner 1.028 ms and restricted
910.423 ms; this is not an owner-index speedup for learners.

Forward migration **206** adds only a bounded SECURITY DEFINER candidate-ID
routine, with static English/simple dictionaries, strict non-null input
validation (up to 2,000 characters / 8,000 UTF-8 bytes), pinned search_path,
row_security=off fail-closed behavior, and no raw content, hidden counts or
answers returned. Every returned ID must satisfy the exact existing
can_read_question_search helper. Revoke PUBLIC, anon, authenticated and
service_role execution; grant only trstprep_app. No change to 204 raw-index
RLS, role grants, or leakproof properties.

The optional invoker query applies exactly the same question JOIN, RLS,
placement/entitlement predicates, difficulty/topic/subject/language filters,
rank and stable ID tie-break to candidates. Cap 128, fetch at most 129
authorized IDs: overflow runs the full exact invoker query. The definer
never performs caller-visible pagination/ranking. Candidate and page share
one statement snapshot. Owner/service paths retain the original exact query;
custom Hindi dictionary fallback remains unchanged. Empty later-page probes
evaluate the same filters, not a different dictionary. The upper limit is not
a raw match count and never appears in a public response.

**Critical measured iteration:** the initial UNION guard allowed PostgreSQL
to reorder the overflow join and scan all protected rows before the guard,
even for rare queries. It was not a performance fix. The final SQL uses a
correlated LATERAL LIMIT of 0 for the unused branch, and top offset+limit
after invoker filtering for the selected branch. EXPLAIN on real schema shows
PK candidate lookup and the overflow question_search_index Seq Scan
**never executed** for narrow search. The outer rank/offset/limit remains exact.
No security-barrier bypass or operator leakproof spoof.

### Real repeated SQL latency (1,000 synthetic questions, restricted role)

| Query | Old p50 / p95 ms | Final candidate p50 / p95 ms | Verdict |
|---|---:|---:|---|
| rare Hindi | 1342.609 / 1556.225 | 112.392 / 311.355 | 11.9x median, 5.0x p95 |
| Hindi miss | 1839.394 / 3284.825 | 34.770 / 124.270 | 52.9x median, 26.4x p95 |
| common English | 1176.311 / 4653.561 | 1671.620 / 2605.576 | exact overflow; median regresses, noisy p95 |

The rare final EXPLAIN ran in 33.479 ms (old 817.594 ms) and confirmed the
unused protected scan never executed. Common terms pay extra bounded
authorization work before exact fallback; **this is not a universal win**.
Cap 128 rather than the prototype's 1,024 limits duplicate authorization
work on frequent terms, while retaining the observed 35–47 entitled rare
Hindi candidates on the full 5,000-row mixed-entitlement fixture. A 1,024 cap might accelerate more mid-frequency terms, but repeats more
policy checks for common terms. Actual same 1,000-row English common query,
three trials each: 128 cap (129 authorized IDs, exact overflow) p50/p95
829.241/1857.433 ms; temporary 1,024 cap (1,000 IDs) p50/p95
1858.275/2774.258 ms. Both page outputs identical; the hypothetical function
change was rolled back. This bounded fixture supports the 128 cap. Do not
enable globally until representative
production-like vocabulary/distribution and provider p95 confirm the tradeoff.

The original candidate semantics passed 24 real full-schema equality checks
(page rows/rank, conditional page probes, mixed languages, filters, empty/
later pages, owner and common overflow) and actual ACL tests on free, Pro,
expired Pro, inactive, admin and guest identities. Initial GIN result:
35 free / 45 active Pro / 35 expired / 0 inactive / 47 admin / 0 guest rare
Hindi candidates. Free and expired never returned Pro-only term hits.
The final LATERAL revision separately passed all 24 actual full-schema 5,000-row
role/page/filter/dictionary/ACL comparisons, plus the 1,000-row rare/miss/
common equality and plan tests. On the 5,000-row full route fixture, paired
rare Hindi (n=3) p50/p95 were 8374.670/11009.977 ms before versus
132.098/210.865 ms after; miss p50/p95 6755.713/9147.478 ms before and
32.476/64.955 ms after. Common English overflow on the full 5,000-row fixture
(n=3) p50/p95 11888.285/14045.309 ms before and 11021.897/12367.513 ms after;
small, noisy difference, no general speed claim. Actual PostgreSQL force_generic_plan PREPARE tests
on the 1,000-row fixture passed rare and common exact page equality; for
rare, the fallback protected Seq Scan remained never executed. No claim of
parity outside these bounded synthetic
fixtures.

Rollout: **QUESTION_SEARCH_CANDIDATES_ENABLED=false** by default. Apply 206
normally; opt in to staging after the guarded tests pass and monitor p50/p95
by rare/miss/common workload; verify real connection role is trstprep_app.
Set flag false to roll back acceleration without schema rollback. No provider
settings or production flag changed. Keep common exact fallback.

### Real local bounded-pool queue bursts

100 synthetic indexed rows, 20% rare Hindi and 80% misses, ten real database
connections, transaction-local identity and actual queries, simultaneous
queued operations (no app admission limit). These are queue-inclusive
latencies under shared sandbox load, not product HTTP response targets.

| Concurrent queued operations | Old p50 / p95 ms | Candidate p50 / p95 ms | Old → candidate RPS |
|---:|---:|---:|---:|
| 1 | 439.753 / 439.753 | 69.820 / 69.820 | 2.3→14.3 |
| 10 | 747.620 / 1309.855 | 181.265 / 259.686 | 7.6→38.5 |
| 50 | 755.869 / 1259.710 | 282.952 / 450.492 | 36.5→96.4 |
| 100 | 1650.658 / 2452.102 | 534.277 / 1252.117 | 38.4→77.3 |
| 250 | 4164.456 / 9128.272 | 1759.665 / 3319.085 | 25.8→71.8 |
| 500 | 7735.723 / 15174.936 | 3845.060 / 6779.595 | 31.7→70.9 |
| 1,000 | 22188.448 / 41154.599 | 6878.534 / 12434.807 | 23.4→71.5 |

Zero query failures in these runs (both modes); 1,000 requests p95
improved 3.31x but still took 12.4 seconds queued locally. This test
intentionally queues all requests; the actual app's configured
PG_MAX_WAITING admission rejects many excess requests, and hosted network
RTT/resources differ. Neither this table nor the simulated original plan
is evidence of serving 1,000 simultaneous learners without HTTP 503s.

## Adaptive immutable snapshot transfer

Reuses the existing process-local 4 MiB / 8-entry / 120s prepared-snapshot
budget for pinned adaptive revisions. Exact revision id + test id + xmin are
rechecked from the DB under current RLS identity every hit; no cross-test or
unavailable row fallback. On hit DB returns only version metadata and the
server reconstructs a fresh parsed copy, so caller mutation cannot corrupt
cache. Updated/deleted rows invalidate the hit, and larger >2,000-placement
pools bypass caching before serialization; no partial/truncated snapshot.
Existing admin getTestRevision path stays unchanged.

Measured real PG17 with synthetic bilingual 100/1,000/5,000-placement payloads
(n=5 paired query + JS reconstruction trials; compact JSON row bytes are
transfer-payload approximations, not TCP packet bytes):

| Placements | Old p50 / p95 ms | Cached p50 / p95 ms | Old / cached row bytes |
|---|---:|---:|---:|
| 100 | 19.981 / 38.082 | 10.656 / 19.694 | 164,960 / 181 |
| 1,000 | 70.341 / 118.596 | 29.720 / 65.548 | 1,649,961 / 181 |
| 5,000 | 354.229 / 1091.725 | 423.811 / 1002.742 (initial oversize bypass) | 8,261,961 / 8,261,971 |

5,000 exceeded the cache budget and was not cached. No speedup claimed;
final >2,000 precheck avoids repeated oversized serialization. Independent
final bypass rerun (n=5), 5000Q p50/p95 216.604/465.694 ms before and
277.167/357.491 ms after; row bytes 8,261,961 / 8,261,971, i.e.
no avoided transfer. Actual
in-place edit and delete never returned old cache content. Standard
adaptive selection/grade/authorization logic remains intact.

## Clone test placement N+1

The admin duplicate path previously inserted every placement in a separate
query inside the existing clone transaction. It now batches up to 1,000 rows
per parameterized UNNEST statement, preserving order, original marks/negative
marks and null/translated section IDs; no upsert/skip, transaction bypass,
or per-row failure swallow. Separate sections' ID mappings unchanged.
Real PG tests with admin identity compared complete inserted row projections:

| Rows | Old p50 / p95 ms | Batched p50 / p95 ms | SQL statements |
|---|---:|---:|---:|
| 50 | 293.242 / 546.691 | 12.170 / 28.430 | 50→1 |
| 100 | 158.541 / 420.266 | 10.805 / 16.453 | 100→1 |
| 1,000 | 934.421 / 1636.020 | 136.636 / 353.357 | 1,000→1 |

## Reproducibility and remaining work

Fresh caller-owned disposable PG17 cluster with matching extensions/roles,
explicit loopback maintenance URL, migration checkpoint and default runner:

    node scripts/install-bootstrap-baseline.mjs
    node scripts/run-migrations.mjs
    node scripts/verify-disposable-db.mjs
    # Set TRSTPREP_DISPOSABLE_BOOTSTRAP=1 and the unique generated URL.
    # For separate fresh fixture clusters, explicitly opt in:
    TRSTPREP_DB_SEARCH_BENCHMARK=1 TRSTPREP_DB_SEARCH_BURST=1 node scripts/benchmark-db-search.mjs
    TRSTPREP_DB_PLACEMENT_BENCHMARK=1 node scripts/benchmark-db-placements-revisions.mjs

The benchmark refuses nonempty user/question scopes, deliberately commits
synthetic rows to allow multi-connection tests; **destroy each caller-owned
throwaway cluster afterwards**. Never use a forwarded/tunneled production URL.
The 5,000-row benchmark is intentionally slow on the old protected scan;
optional burst phase uses a reduced synthetic index. Raw SQL plans and
measurements are retained in the local evidence package, no credentials.

Plan §5.2 current repo already batches analyticsService topic stats, wrong
questions, revision queue and other submit writes via UNNEST. Historical
passage reconstruction still has per-passage query loops for rare legacy
attempts; not changed without exact history/timestamp parity measurement.
Do not blindly increase production PG pool size, remove identity transaction
RTTs, move read-after-write to stale replicas, or cache unredacted exam
payloads globally. Actual burst tests are bounded pool SQL + identity
transactions, not app admission control, remote RTT, Redis/HTTP or Supabase
capacity. No deployment, production schema or data access.

Focused tests: 21 search tests including 206 static and statement contracts,
66 adaptive/history/cache/placement tests (including new regression tests);
8 affected duplicate/cache/candidate assertions including injected batch
FK failure (transaction propagation, no success audit);
real migration replay 194 expected default entries. Exact hosted image and
full integrated CI still required. PR66 separate fixture correction for Supabase PG non-superuser SET ROLE
uses only the verified pinned CI service container local provider admin,
modifies the preexisting creator SET option before the rollback-only fixture,
then restores and compares the exact membership and SET state in an EXIT
trap. The pinned provider self-GRANT segfault is avoided. Actual vanilla
PG17 distinct-superuser simulation restored ADMIN/INHERIT/SET options
exactly. No production membership changes.
