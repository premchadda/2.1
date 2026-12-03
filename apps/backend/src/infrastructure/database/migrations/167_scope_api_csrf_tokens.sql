-- Allow the trusted API to access only the current token's hashed key.
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RETURN;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'csrf_tokens' AND policyname = 'csrf_tokens_api_session_key'
  ) THEN
    CREATE POLICY csrf_tokens_api_session_key ON public.csrf_tokens
      FOR ALL TO trstprep_app
      USING (auth_token_hash = NULLIF(current_setting('app.csrf_token_hash', true), ''))
      WITH CHECK (auth_token_hash = NULLIF(current_setting('app.csrf_token_hash', true), ''));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'csrf_tokens' AND policyname = 'csrf_tokens_api_read_expired'
  ) THEN
    CREATE POLICY csrf_tokens_api_read_expired ON public.csrf_tokens
      FOR SELECT TO trstprep_app USING (expires_at < now());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'csrf_tokens' AND policyname = 'csrf_tokens_api_delete_expired'
  ) THEN
    CREATE POLICY csrf_tokens_api_delete_expired ON public.csrf_tokens
      FOR DELETE TO trstprep_app USING (expires_at < now());
  END IF;
END $$;

COMMIT;
