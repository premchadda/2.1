-- Restore the explicit, opt-in schedule used by account erasure.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS deletion_requested boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deletion_date timestamptz;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app')
    AND NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'users'
        AND policyname = 'users_api_schedule_own_deletion'
    )
  THEN
    CREATE POLICY users_api_schedule_own_deletion ON public.users
      FOR UPDATE TO trstprep_app
      USING (
        id = (SELECT public.current_user_id_setting())
        AND current_setting('app.account_deletion_request', true) = 'true'
        AND deletion_requested IS NOT TRUE
      )
      WITH CHECK (
        id = (SELECT public.current_user_id_setting())
        AND current_setting('app.account_deletion_request', true) = 'true'
        AND is_active IS FALSE
        AND deletion_requested IS TRUE
        AND deletion_date = now() + interval '7 days'
      );
  END IF;
END $$;

COMMIT;
