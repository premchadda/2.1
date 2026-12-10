# Trstprep: trustworthy content and learner analysis

## Product promise

**Turn a wrong, slow, or skipped answer into one evidence-backed next step.**
A learner can see the original paper and source, exactly what changed in a related
question, the method or fact that transfers, a short drill, and what changed on a
later unseen variant. Accuracy, speed and weak-topic charts alone do not
differentiate Trstprep. [Adda247](https://www.adda247.com/ssc-cgl/mock-test)
already advertises section-level speed/accuracy, and
[Testbook](https://testbook.com/ssc-selection-post/test-series) advertises
recommendations based on weak and strong areas. Our differentiator should be
the evidence trail, not a claim that no competitor does analytics.

Example: an English passive-voice miss in a timed paper leads to **voice →
present-simple passive → subject–verb agreement**. Show two reviewed sibling
questions with the same rule, then a past-tense variation. Tell the learner
which part changed; later measure transfer on an unseen item. A wrong answer
alone cannot prove *why* they made the mistake: say “possible error” unless a
reviewed distractor tag or other evidence supports the explanation.

## Two chains, one question identity

- **Paper:** Exam → recruitment cycle → stage/paper → test sitting → section →
  placement → question. A sitting has an actual date/shift and a source; it is
  not the same thing as the recruitment year.
- **Content:** Group heading → subject → optional unit → chapter → topic →
  subtopic → method/fact → question. Legacy Parts stay intact until their
  dependencies are reviewed. Notes, PDFs, videos, and drills attach by stable
  content IDs. Keep section labels out of the content-subject list.
- **Cross-links:** Existing question families/variants + reviewed relation type
  and rationale. Distinguish exact repeat, equivalent presentation, changed
  values/entities, reversed target, new constraint, and combined method.
  A shared topic is navigation, not proof of a family relationship. A revision
  of an existing question is not a new exam appearance.

## Admin: one owner for each action

| Action | Owner and required behavior |
| --- | --- |
| Create / edit a taxonomy record | Curriculum Builder is the only writer; Hierarchy, Relations and resource views inspect or deep-link to the owner. Retain old URLs. Use saved IDs, not display names, and do not silently clear children or links. |
| Create / edit a question or test | Question Bank owns question content and immutable versions; Practice reuses it with practice settings. Test editor owns placements and scoped section rules; one placement change must not edit all copies of a shared question. |
| Upload | Use the existing validation/import flow. Preview rows, mappings, source rights, duplicates, option IDs, missing answers and link conflicts before committing. Import into draft, with row-level errors and idempotent retry. Uncertain matches go to review, not automatic relinking. |
| Review / publish | Show missing taxonomy, source confidence, scoring/timer problems, and unresolved links. Publish only authorised content, with a stable version that completed and in-progress attempts can still resolve. |
| Disable / restore | Disable future delivery at the intended scope (one placement vs the whole question), preview impacted tests/resources, keep history, and support restoration where allowed. |
| Delete | Prefer soft delete/archive. Show dependent papers, placements, resources, and attempts before confirming. Hard delete only after a separate reviewed dependency, backup, and retention check. Never delete a shared question just to unlink it from one test. |

## Order of work

1. **Save integrity (this patch).** Repair the Admin relationship query against
   the real chapter schema. Hydrate question taxonomy by ID and preserve a saved
   choice when catalogs aren't ready. Read exact section links separately from
   the picker suggestions and do not replace them on a title-only save. Keep
   the existing archived section links. No production migration.
2. **Round-trip the remaining forms before rearranging them.** Tests: preserve
   untouched timing and PYQ metadata. Quizzes: load canonical ordered membership
   and never overwrite it from failed/paginated lookups. Series: preserve
   out-of-scope saved stages until deliberately edited. Practice: reuse the
   Question Bank loader and serializer. Then consolidate Curriculum into one
   Builder and read-only views.
3. **Repair provenance without deleting any questions.** The 10 December audit
   found 135 active SSC Selection Post mocks (5,400 questions) flagged as PYQ
   and 1,100 active question rows linked to 11 deleted papers. Fix the catalog
   classification with a reviewed manifest and compare public counts. Keep
   mocks, PYP collections, stored papers and independently verified appearances
   distinct. Do not use private candidate response sheets as a reusable public
   corpus. This patch does not rewrite flags, relationships or historical data.
4. **Make existing analytics agree with saved results.** Replace the legacy
   question lookup and regrading in the analytics worker with graded answer
   rows and immutable delivery snapshots. Aggregate by stable topic ID with a
   safe replay/idempotency key, preserve skipped vs wrong, and distinguish
   author time target from observed time. Show sample size and “not recorded”
   instead of synthetic defaults. No calibration claims without learner data.
5. **Release one verified learner journey, then scale.** On isolated staging:
   create/upload a versioned paper, publish, attempt, refresh, submit, review,
   and verify the score/time/topics match the dashboard. Disable or unlink a
   placement and verify historical review still resolves. Add one reviewed
   related-question card for one eligible family before expanding to bank-wide
   matchers. Use Math, Reasoning, English and GK examples. Verify that no
   admin-only, unpublished or restricted question leaks to learners.

Do not hold the release for a graph rewrite, new database engine or predictions.
Measure whether learners succeed on unseen variants, not whether they memorize
exact repeats. Exam-trend claims need verified sittings, coverage and held-out
validation. No evidence is not a zero.
