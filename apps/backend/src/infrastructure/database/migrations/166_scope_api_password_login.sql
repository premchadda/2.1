-- Scope the trusted server's password lookup and verified session identity.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'users' AND policyname = 'users_api_login_or_self'
  ) THEN
    CREATE POLICY users_api_login_or_self ON public.users
      FOR SELECT TO trstprep_app
      USING (
        id = (SELECT public.current_user_id_setting())
        OR email = NULLIF(current_setting('app.login_email', true), '')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'user_sessions' AND policyname = 'user_sessions_api_self'
  ) THEN
    CREATE POLICY user_sessions_api_self ON public.user_sessions
      FOR ALL TO trstprep_app
      USING (user_id::text = (SELECT public.current_user_id_setting())::text)
      WITH CHECK (user_id::text = (SELECT public.current_user_id_setting())::text);
  END IF;
END $$;

COMMIT;
