-- Adaptive question snapshots contain ungraded answer keys. Learners can read
-- their own attempt summaries, but only the runtime service may change
-- adaptive metadata/results. Keep ordinary attempt permissions unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE POLICY adaptive_attempts_client_insert_guard ON public.attempts
  AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (NOT COALESCE(
    metadata->>'adaptiveSession' = 'true' OR
    (metadata ? 'startingDifficulty'
      AND jsonb_typeof(metadata->'questionHistory') = 'array'
      AND jsonb_typeof(metadata->'difficultyHistory') = 'array'),
    false));

CREATE POLICY adaptive_attempts_client_update_guard ON public.attempts
  AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (NOT COALESCE(
    metadata->>'adaptiveSession' = 'true' OR
    (metadata ? 'startingDifficulty'
      AND jsonb_typeof(metadata->'questionHistory') = 'array'
      AND jsonb_typeof(metadata->'difficultyHistory') = 'array'),
    false))
  WITH CHECK (NOT COALESCE(
    metadata->>'adaptiveSession' = 'true' OR
    (metadata ? 'startingDifficulty'
      AND jsonb_typeof(metadata->'questionHistory') = 'array'
      AND jsonb_typeof(metadata->'difficultyHistory') = 'array'),
    false));

CREATE POLICY adaptive_attempts_client_delete_guard ON public.attempts
  AS RESTRICTIVE FOR DELETE TO anon, authenticated
  USING (NOT COALESCE(
    metadata->>'adaptiveSession' = 'true' OR
    (metadata ? 'startingDifficulty'
      AND jsonb_typeof(metadata->'questionHistory') = 'array'
      AND jsonb_typeof(metadata->'difficultyHistory') = 'array'),
    false));
-- Permit the runtime service to append/read normalized answers to owned
-- adaptive sessions under RLS. Existing standard answer policies are unchanged.
CREATE POLICY adaptive_answers_api_insert_own ON public.attempt_answers
  FOR INSERT TO trstprep_app
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = attempt_answers.attempt_id AND a.is_deleted IS NOT TRUE
      AND a.user_id = (SELECT public.current_user_id_setting())
      AND a.metadata->>'adaptiveSession' = 'true'));

CREATE POLICY adaptive_answers_api_select_own ON public.attempt_answers
  FOR SELECT TO trstprep_app
  USING (EXISTS (
    SELECT 1 FROM public.attempts a
    WHERE a.id = attempt_answers.attempt_id AND a.is_deleted IS NOT TRUE
      AND a.user_id = (SELECT public.current_user_id_setting())
      AND a.metadata->>'adaptiveSession' = 'true'));

-- Direct authenticated clients may not fabricate normalized adaptive answers.
-- Existing attempts of other modes retain their previous policies.
CREATE POLICY adaptive_answers_client_insert_guard ON public.attempt_answers
  AS RESTRICTIVE FOR INSERT TO anon, authenticated
  WITH CHECK (NOT EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)));

CREATE POLICY adaptive_answers_client_update_guard ON public.attempt_answers
  AS RESTRICTIVE FOR UPDATE TO anon, authenticated
  USING (NOT EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)))
  WITH CHECK (NOT EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)));

CREATE POLICY adaptive_answers_client_delete_guard ON public.attempt_answers
  AS RESTRICTIVE FOR DELETE TO anon, authenticated
  USING (NOT EXISTS (
    SELECT 1 FROM public.attempts a WHERE a.id = attempt_answers.attempt_id
      AND COALESCE(a.metadata->>'adaptiveSession' = 'true' OR
        (a.metadata ? 'startingDifficulty'
          AND jsonb_typeof(a.metadata->'questionHistory') = 'array'
          AND jsonb_typeof(a.metadata->'difficultyHistory') = 'array'), false)));
COMMIT;
