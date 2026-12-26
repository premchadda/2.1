# Content pipeline reference data

The tracked syllabus and sample exam source files are under
`content-pipeline/raw-sources/reference-data/`. The commands below assume the repository root. The reader scripts also work
from other directories when invoked by absolute path, because they resolve
the canonical source relative to their own file.

- `node scripts/import-syllabus.js --parse-only`: offline source validation;
  no dotenv configuration, database connection, or writes.
- `node scripts/parse_master_syllabus.js`: regenerate the existing parsed
  tree on disk.
- `node scripts/inspect-physics-node.js`: read-only source tree inspection.
- `python scripts/build_syllabus_brain.py`: generate the visualization in
  the same intended docs/visuals directory (created when missing).

The database importer now uses canonical `public.subject_*` relations and
resolves the predeclared exact curriculum subject names against active,
non-deleted subjects. Numeric IDs are not portable between reseeds. Missing
or ambiguous names require an operator-approved explicit mapping; the
importer aborts before any hierarchy write. It never fuzzy-matches or creates
a subject as a side effect.

An ordinary invocation without execution flags is a **read-only DB plan**
(requires an explicit authorized database connection; use parse-only when
only source validation is needed). Counts are prospective and may differ
from a real same-transaction duplicate reconciliation. A database execution
uses one transaction and rolls back on failure.

For an independently provisioned throwaway PostgreSQL instance with the
schema-only checkpoint and default migrations, seed the exact canonical
subject identities in that disposable database, set its generated loopback
DATABASE_URL and TRSTPREP_DISPOSABLE_BOOTSTRAP=1, and run:

```bash
node scripts/import-syllabus.js --rehearse
```

This explicitly guarded mode exercises writes and always rolls them back; it
refuses a remote endpoint or repository credential loading. Do not point it
at a tunneled/forwarded existing database. Never use the execute flag to
test the importer. A separate operator review of source, exact subject
mapping and backups is required for any real import.

Local disposable verification (2026-12-26): parser output hash unchanged;
JS offline validation read 3,094 nodes, Python visualization parsed 3,090
(the pre-existing parser implementations differ). With 13 synthetic subject
IDs 701–713, read-only planning succeeded (471 ms), and actual guarded rollback
rehearsal succeeded (5,214 ms): 104 units, 382 chapters, 1,223 new topics,
1 existing same-run topic, 1,349 subtopics. The read-only forecast counted
1,224 proposed topics because it does not materialize planned rows.
All duplicate checks returned zero; all four hierarchy tables had zero
persisted fixture rows after rollback. Missing canonical mapping failed with
zero writes. These timings are a single local fixture run, not production
import throughput.
