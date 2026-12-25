-- Migration 198: Grant trstprep_app privileges and owner/admin RLS policy on
-- public.video_progress_session_totals (fixes migration 184 self-lockout when
-- DATABASE_APP_URL is active). Strictly idempotent.
SET LOCAL lock_timeout = '5s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RAISE NOTICE '198: role trstprep_app does not exist — skipping grants/policy';
    RETURN;
  END IF;

  IF to_regclass('public.video_progress_session_totals') IS NULL THEN
    RAISE NOTICE '198: table public.video_progress_session_totals does not exist — skipping';
    RETURN;
  END IF;

  GRANT SELECT, INSERT, UPDATE, DELETE
    ON public.video_progress_session_totals
    TO trstprep_app;

  DROP POLICY IF EXISTS video_progress_session_totals_owner_or_admin
    ON public.video_progress_session_totals;

  CREATE POLICY video_progress_session_totals_owner_or_admin
    ON public.video_progress_session_totals
    FOR ALL
    TO trstprep_app
    USING (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    )
    WITH CHECK (
      user_id = (SELECT public.current_user_id_setting())
      OR ((SELECT public.current_is_admin()) = true)
    );
END $$;
