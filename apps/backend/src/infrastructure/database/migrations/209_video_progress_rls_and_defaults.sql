-- Migration 209: Lock down public.video_progress with RLS + trstprep_app
-- policies (matching sibling 184/198 video_progress_session_totals), restore
-- moderator reply visibility parity for doubt_replies_api_visible_guard (208),
-- and tighten overly broad default EXECUTE privileges on future functions for
-- trstprep_app (147/201).
--
-- Strictly additive & idempotent. Safe to re-run.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. public.video_progress: enable RLS, revoke browser/public access, grant
--    DML to trstprep_app with owner-or-admin policies (mirrors 184 + 198).
DO $$
DECLARE
  direct_role TEXT;
  seq_name TEXT;
BEGIN
  IF to_regclass('public.video_progress') IS NULL THEN
    RAISE NOTICE '209: table public.video_progress does not exist — skipping';
    RETURN;
  END IF;

  ALTER TABLE public.video_progress ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON TABLE public.video_progress FROM PUBLIC;

  FOREACH direct_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = direct_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.video_progress FROM %I', direct_role);
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    RAISE NOTICE '209: role trstprep_app does not exist — skipping video_progress grants/policy';
    RETURN;
  END IF;

  GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.video_progress
    TO trstprep_app;

  SELECT pg_get_serial_sequence('public.video_progress', 'id') INTO seq_name;
  IF seq_name IS NOT NULL THEN
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO trstprep_app', seq_name);
  END IF;

  DROP POLICY IF EXISTS video_progress_owner_or_admin ON public.video_progress;
  CREATE POLICY video_progress_owner_or_admin
    ON public.video_progress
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

-- 2. doubt_replies_api_visible_guard (208): preserve hidden-doubt filtering for
--    learners while allowing active persisted admin moderators to inspect
--    replies on moderated/hidden doubts (matching doubts_api_visible_select_guard).
DO $$
BEGIN
  IF to_regclass('public.doubt_replies') IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public'
         AND tablename = 'doubt_replies'
         AND policyname = 'doubt_replies_api_visible_guard'
     ) THEN
    ALTER POLICY doubt_replies_api_visible_guard ON public.doubt_replies
      USING (
        (
          is_active IS TRUE AND is_deleted IS NOT TRUE
          AND EXISTS (
            SELECT 1 FROM public.doubts d
            WHERE d.id = doubt_replies.doubt_id
              AND d.is_active IS TRUE
              AND d.is_deleted IS NOT TRUE
              AND d.status IS DISTINCT FROM 'hidden'
          )
        )
        OR (SELECT EXISTS (
          SELECT 1 FROM public.users u
          WHERE u.id = public.current_user_id_setting()
            AND u.is_active IS TRUE
            AND u.is_deleted IS NOT TRUE
            AND u.role = 'admin'
            AND public.current_is_admin() IS TRUE
        ))
      );
  END IF;
END $$;

-- 3. Stop granting EXECUTE on every newly created function to trstprep_app by
--    default (reversing the 147/201 footgun). Existing functions keep their
--    current grants; future SECURITY DEFINER helpers must grant EXECUTE
--    explicitly.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'trstprep_app') THEN
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      REVOKE EXECUTE ON FUNCTIONS FROM trstprep_app;
  END IF;
END $$;

COMMIT;
