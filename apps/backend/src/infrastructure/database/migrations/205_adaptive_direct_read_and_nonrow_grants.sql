-- 203 protects adaptive writes. An actual PostgreSQL replay showed browser
-- roles also inherited TRUNCATE/TRIGGER on these three tables; those
-- privileges are outside row-level policy enforcement. Keep normal row-level
-- grants, the backend role, and the owner/service role unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';

REVOKE TRUNCATE, TRIGGER ON TABLE
  public.attempts, public.attempt_answers, public.question_search_index
  FROM anon, authenticated;

-- Adaptive snapshots may contain ungraded answer keys. Direct browser roles
-- must not read modern or legacy adaptive attempts; the backend role retains
-- owner-scoped access and returns the API's redacted presentation.
CREATE POLICY adaptive_attempts_client_select_guard ON public.attempts
  AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (NOT COALESCE(
    metadata->>'adaptiveSession' = 'true' OR
    (metadata ? 'startingDifficulty'
      AND jsonb_typeof(metadata->'questionHistory') = 'array'
      AND jsonb_typeof(metadata->'difficultyHistory') = 'array'),
    false));

-- A hidden adaptive parent must fail closed. NOT EXISTS(adaptive parent)
-- would incorrectly pass once the new SELECT guard hides that parent.
-- Require a visible, explicitly nonadaptive parent for direct answer access.
CREATE POLICY adaptive_answers_client_select_guard ON public.attempt_answers
  AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND NOT COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)));

ALTER POLICY adaptive_answers_client_insert_guard ON public.attempt_answers
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND NOT COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)));

ALTER POLICY adaptive_answers_client_update_guard ON public.attempt_answers
  USING (EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND NOT COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND NOT COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)));

ALTER POLICY adaptive_answers_client_delete_guard ON public.attempt_answers
  USING (EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND NOT COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)));
COMMIT;
