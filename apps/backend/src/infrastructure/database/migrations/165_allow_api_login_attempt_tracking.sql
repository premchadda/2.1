-- The server tracks and checks login attempts before authentication.
BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'login_attempts'
      AND policyname = 'login_attempts_api_read_failures'
  ) THEN
    CREATE POLICY login_attempts_api_read_failures
      ON public.login_attempts FOR SELECT TO trstprep_app
      USING (successful IS FALSE);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'login_attempts'
      AND policyname = 'login_attempts_api_record'
  ) THEN
    CREATE POLICY login_attempts_api_record
      ON public.login_attempts FOR INSERT TO trstprep_app
      WITH CHECK (successful IS NOT NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'login_attempts'
      AND policyname = 'login_attempts_api_clear_failures'
  ) THEN
    CREATE POLICY login_attempts_api_clear_failures
      ON public.login_attempts FOR DELETE TO trstprep_app
      USING (successful IS FALSE);
  END IF;
END $$;

COMMIT;
