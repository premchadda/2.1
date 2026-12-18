-- Drop unused JSONB GIN indexes on attempts and attempt_question_snapshots.
-- No backend query uses JSONB containment/existence operators (@>, ?, ?|, ?&)
-- on these columns; maintaining them slows every attempt start snapshot insert
-- (200 rows) and every attempt update/submit.
BEGIN;
SET LOCAL lock_timeout = '5s';

DROP INDEX IF EXISTS public.idx_attempts_answers_gin;
DROP INDEX IF EXISTS public.idx_attempts_marked_for_review_gin;
DROP INDEX IF EXISTS public.idx_attempts_section_scores_gin;
DROP INDEX IF EXISTS public.idx_attempts_section_timers_gin;
DROP INDEX IF EXISTS public.idx_attempts_section_times_gin;
DROP INDEX IF EXISTS public.idx_attempt_question_snapshots_metadata_gin;
DROP INDEX IF EXISTS public.idx_attempt_question_snapshots_options_gin;

COMMIT;
