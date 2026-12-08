# Test question placement cutover

`test_questions` is the source of truth for membership, section, and order.
A question can belong to several tests. Removing it from one test retires
that placement, not the question or its other placements. Deliveries, counts,
scope filters and reorder operations consider only active junction rows.
Question-level marks remain defaults; placement-level marks override them.

Migration 187 performs the final direct-link backfill and materializes
historical order/section metadata where older writers supplied only a direct
pointer. It never activates a direct link when there is already a junction
row for the question. A stale direct pointer is recorded as retired
provenance so removing a placement does not release an existing paid or
live-test restriction. Historical attempt and published revision snapshots
are not rewritten.

## Rollout

1. Apply migrations using the normal staging migration runner before starting
   the new API. Allow retry if the migration cannot acquire its short
   database lock; do not bypass it.
2. Verify a legacy-only question, a reusable question in multiple tests, a
   removed placement, and explicit reattachment. Confirm per-test order,
   section, marks, learner access, and older attempts.
3. Deploy the API. In staging, verify admin imports, moves and removals, then
   verified paid/free and live practice/search responses.
4. Keep the old question columns and the deferred first-placement adapter
   through the rollback window. They are not consulted for membership by
   the new API. The adapter lets an older writer with no existing placement
   commit while an explicit junction write in the same transaction wins.
5. Retire that adapter and the compatibility columns only in a separately
   approved migration after all older writers and rollback targets have
   moved to junction-only writes.

The structural migration is additive. To roll back the API, leave migration
187 in place and restore the previous API build. Do not delete rows written
by the backfill or drop the compatibility adapter as part of the rollback.
