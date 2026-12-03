-- The API reads and writes frozen questions as the signed-in learner.
-- Raw snapshot answer keys remain inaccessible to direct authenticated clients.
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'attempt_question_snapshots'
      AND policyname = 'attempt_snapshots_api_select_own'
  ) THEN
    CREATE POLICY attempt_snapshots_api_select_own
      ON public.attempt_question_snapshots FOR SELECT TO trstprep_app
      USING (EXISTS (
        SELECT 1 FROM public.attempts a
        WHERE a.id = attempt_question_snapshots.attempt_id
          AND a.user_id = (SELECT public.current_user_id_setting())
      ));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'attempt_question_snapshots'
      AND policyname = 'attempt_snapshots_api_insert_own'
  ) THEN
    CREATE POLICY attempt_snapshots_api_insert_own
      ON public.attempt_question_snapshots FOR INSERT TO trstprep_app
      WITH CHECK (EXISTS (
        SELECT 1 FROM public.attempts a
        WHERE a.id = attempt_question_snapshots.attempt_id
          AND a.user_id = (SELECT public.current_user_id_setting())
      ));
  END IF;
END $$;

COMMIT;
